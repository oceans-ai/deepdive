/**
 * Thermal data: temperature maps, limits and the hotspot scan.
 *
 * Temperature maps. The thermal service (services/thermal, /temperature_map/) reads each radiometric image once with
 * its camera's library (DJI SDK for DJI R-JPEG, flyr for FLIR, or a radiometric TIFF export from any camera), using
 * the data set's capture conditions where the camera allows (emissivity, distance, humidity, reflected temperature),
 * and stores the result next to the image:
 *   Storage thermal/{imageId}.i16   little-endian Int16, row by row from the top left, °C x 100 (-32768: no reading)
 *   images/{id}.thermal = { mapPath, width, height, min, max, mean, median, reader, conditions, at, scan? }
 * The review workspace reads the map directly (temperature under the pointer, statistics of any shape, palette on a
 * fixed scale); this file scans it.
 *
 * Limits, most specific first: a tag the image is at (asset_tags/{id}.thermal), the profile component that tag is
 * (profile.components[].thermal), the inspection's settings (projects/{id}.settings.thermal, older: maxTemperature), the profile
 * (profile.thermal). Each may give
 *   maxTemp     °C: hotter than this is a hotspot
 *   maxDeltaT   K above the image's reference (its median temperature): more than this is a hotspot
 *   minAreaPx   smaller spots (in map pixels) are ignored; bands: [{ level, minDeltaT }] severity from the
 *               temperature difference; hotspotClass: the profile class key hotspots are filed under
 *
 * The scan (when a map is made or remade, or on request with rescanThermal) finds connected areas beyond the limits
 * and files each as a finding to confirm (unless more than 30% of the image is beyond the limit: then the limit is
 * wrong for it and the scan says so) (kind 'thermal', origin 'thermal-scan', with its temperatures and the limit
 * used); findingToAnnotation writes them into the annotation for the classic screens. Rescanning replaces the scan's
 * unconfirmed findings and keeps confirmed or edited ones (and doesn't add a spot they already cover).
 *
 * Written against the store (the scan on map is a job handler: handlers.ts explains how they run). Temperature maps
 * are read through api/files.ts.
 */
import { randomUUID } from 'crypto';
import { Store } from '../api/store';
import { moduleOn } from '../api/modules';
import { readFile } from '../api/files';
import { offPanels, placed } from './plantmodules';
import { Handler } from './handlers';

export const MAP_SCALE = 100;
export const NO_DATA = -32768;

export interface Limits {
  maxTemp?: number | null; maxDeltaT?: number | null; minAreaPx?: number; bands?: { level: number, minDeltaT: number }[];
  hotspotClass?: string | null; source: string;
}

/** More of the image than this beyond the limit means the limit is wrong for it, not that it is all hotspot. */
const MAX_SHARE = 0.3;

export const DEFAULT_BANDS = [{ level: 1, minDeltaT: 0 }, { level: 2, minDeltaT: 10 }, { level: 3, minDeltaT: 20 }];

async function readMap(path: string): Promise<Int16Array> {
  const buf = await readFile(path);
  return new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 2));
}

/** Median of the readings (°C). */
function median(data: Int16Array): number {
  const vals: number[] = [];
  const step = Math.max(1, Math.floor(data.length / 50000));     // a sample is enough for a reference
  for (let i = 0; i < data.length; i += step) { if (data[i] !== NO_DATA) { vals.push(data[i]); } }
  vals.sort((a, b) => a - b);
  return vals.length ? vals[Math.floor(vals.length / 2)] / MAP_SCALE : 0;
}

interface Spot { x0: number; y0: number; x1: number; y1: number; count: number; max: number; sum: number; }

/** Connected areas (4-neighbour) of map pixels hotter than a threshold (°C). */
function spots(data: Int16Array, w: number, h: number, threshold: number, minArea: number): Spot[] {
  const t = Math.round(threshold * MAP_SCALE);
  const seen = new Uint8Array(w * h);
  const out: Spot[] = [];
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || data[i] === NO_DATA || data[i] <= t) { continue; }
    const s: Spot = { x0: w, y0: h, x1: 0, y1: 0, count: 0, max: -Infinity, sum: 0 };
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const j = stack.pop() as number, x = j % w, y = (j - x) / w, v = data[j];
      s.count++; s.sum += v; s.max = Math.max(s.max, v);
      s.x0 = Math.min(s.x0, x); s.y0 = Math.min(s.y0, y); s.x1 = Math.max(s.x1, x); s.y1 = Math.max(s.y1, y);
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1]) {
        if (k >= 0 && !seen[k] && data[k] !== NO_DATA && data[k] > t) { seen[k] = 1; stack.push(k); }
      }
    }
    if (s.count >= minArea) { out.push(s); }
  }
  return out;
}

export const num = (v: any) => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? null : Number(v);

function pick(o: any, source: string): Limits | null {
  if (!o) { return null; }
  const l: Limits = { maxTemp: num(o.maxTemp), maxDeltaT: num(o.maxDeltaT), source };
  return l.maxTemp != null || l.maxDeltaT != null ? l : null;
}

export async function profileOf(store: Store, project: any): Promise<any> {
  if (!project?.profile?.key || !project.domain) { return null; }
  return (await store.records.get('asset_profiles', `${project.domain}__${project.profile.key}__v${project.profile.version}`)) || null;
}

/** The limits for an image (see the top of this file), with the profile's scan settings. */
export async function limitsFor(store: Store, project: any, profile: any, tagIds: string[]): Promise<Limits | null> {
  const tags = tagIds.length ? (await store.records.list('asset_tags', { assetId: project.assetId })).filter(d => tagIds.includes(d.id)) : [];
  const nameKey = (s: any) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  // strictest of the tags' own limits, then of their components'
  const strictest = (list: (Limits | null)[]): Limits | null => (list.filter(Boolean) as Limits[]).sort((a, b) =>
    (a.maxTemp ?? Infinity) - (b.maxTemp ?? Infinity) || (a.maxDeltaT ?? Infinity) - (b.maxDeltaT ?? Infinity))[0] || null;
  const base = profile?.thermal || {};
  const found = strictest(tags.map(t => pick(t.thermal, `tag ${t.name}`)))
    || strictest(tags.map(t => pick((profile?.components || []).find((c: any) => nameKey(c.name) === t.nameKey)?.thermal, `component ${t.name}`)))
    || pick({ maxTemp: project.settings?.thermal?.maxTemp ?? project.maxTemperature, maxDeltaT: project.settings?.thermal?.maxDeltaT }, 'inspection normal range')
    || pick(base, 'profile');
  if (!found) { return null; }
  return { ...found, minAreaPx: num(base.minAreaPx) ?? 4, bands: Array.isArray(base.bands) && base.bands.length ? base.bands : DEFAULT_BANDS,
           hotspotClass: base.hotspotClass || null };
}

/** The inspection class hotspots are filed under: the profile's hotspot class, else "Hotspot" (added if missing, to
 *  the classes as they are now: scans of several images at once add it once). */
async function hotspotClass(store: Store, projectId: string, key: string | null): Promise<{ name: string, levels: any[] }> {
  const pick = (classes: any[]) => {
    const active = (classes || []).filter(c => c.status !== 'deleted');
    return (key && active.find(c => c.profileClassKey === key)) || active.find(c => /^hot ?spot/i.test(c.tag));
  };
  const doc = (await store.records.list('tags', { projectId }))[0];
  const found = pick(doc?.tags);
  if (found) { return { name: found.tag, levels: found.levels || [] }; }
  const levels = [{ level: 1, title: 'Minor', label: 'Minor', condition: 'minor' }, { level: 2, title: 'Moderate', label: 'Moderate', condition: 'moderate' },
                  { level: 3, title: 'Severe', label: 'Severe', condition: 'severe' }];
  const added = { id: randomUUID(), tag: 'Hotspot', sensitivity: true, status: 'active', aiTag: false, levels, description: 'Added by the thermal scan', methods: ['thermal'],
                  local: true, localReason: 'Hotspots found by the thermal scan', created_at: new Date() };
  if (!doc) { await store.records.add('tags', { projectId, tags: [added] }); return { name: added.tag, levels }; }
  let use: any = added;
  await store.records.update('tags', doc.id, now => {
    const there = pick(now.tags);
    if (there) { use = there; return null; }                     // added meanwhile
    return { tags: [...(now.tags || []), added] };
  });
  return { name: use.tag, levels: use.levels || [] };
}

function levelFor(bands: { level: number, minDeltaT: number }[], deltaT: number, levels: any[]): number {
  const have = new Set((levels || []).map((l: any) => Number(l.level)));
  const band = [...bands].sort((a, b) => b.minDeltaT - a.minDeltaT).find(b => deltaT >= b.minDeltaT && (!have.size || have.has(Number(b.level))));
  return band ? Number(band.level) : 0;
}

export const overlap = (a: number[], b: number[]) => {   // boxes [x0, y0, x1, y1]: share of the smaller covered
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) { return 0; }
  return (w * h) / Math.max(1, Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1])));
};

export const boxOf = (g: any): number[] => {
  const xs = (g?.points || []).filter((_: any, i: number) => i % 2 === 0).map(Number), ys = (g?.points || []).filter((_: any, i: number) => i % 2 === 1).map(Number);
  return xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : [0, 0, 0, 0];
};

/** Scan one image's temperature map; returns how many hotspots it filed (or null when it can't scan). */
export async function scanImage(store: Store, imageId: string, forMap: number | null = null): Promise<{ found: number, reason?: string }> {
  const db = store.records;
  const image: any = await db.get('images', imageId);
  const t = image?.thermal;
  if (!image || image.deleted || !t?.mapPath) { return { found: 0, reason: 'no temperature map' }; }
  const project: any = await store.project(image.projectId);
  if (!project?.assetId) { return { found: 0, reason: 'not part of an asset' }; }
  const evidence: any = (await db.get('evidence', `images_${imageId}`)) || {};
  const profile = await profileOf(store, project);
  const limits = await limitsFor(store, project, profile, evidence.tagIds || []);
  const record = (found: number, reason?: string) => setScan(store, imageId, { at: store.now(), found, reason: reason || null, limits: limits || null,
                                                                            ...(forMap != null ? { forMap } : {}) });
  if (!limits) { await record(0, 'no thermal limits set'); return { found: 0, reason: 'no thermal limits set' }; }
  if (placed(image) && image.layout.modules === 0) {                     // placed on the plant layout, no modules in view
    await record(0, 'no modules of the plant layout in view');
    return { found: 0, reason: 'no modules of the plant layout in view' };
  }

  const data = await readMap(t.mapPath);
  const w = Number(t.width), h = Number(t.height);
  const reference = num(t.median) ?? median(data);
  const thresholds = [limits.maxTemp, limits.maxDeltaT != null ? reference + limits.maxDeltaT : null].filter(v => v != null) as number[];
  const threshold = Math.min(...thresholds);
  const found = spots(data, w, h, threshold, limits.minAreaPx || 4);

  // scale from map pixels to the medium copy's (where findings are stored)
  const mw = Number(image.mediumFileSize?.width) || 1280, mh = Number(image.mediumFileSize?.height) || Math.round(1280 * h / w);
  const kx = mw / w, ky = mh / h;
  const existing = (await db.list('findings', { imageId })).filter(f => f.kind === 'thermal');
  const replace = existing.filter(f => f.origin === 'thermal-scan' && f.aiStatus !== 'accepted' && (f.reviewStatus || 'unreviewed') === 'unreviewed' && (Number(f.rev) || 0) <= 1);
  const kept = existing.filter(f => !replace.includes(f)).map(f => boxOf(f.geometry));
  for (const f of replace) { await db.remove('findings', f.id); }      // findingToAnnotation takes them out of the annotation

  // a limit below most of the image (e.g. a normal range under the day's temperatures) isn't a hotspot: say so
  const t100 = Math.round(threshold * MAP_SCALE);
  let over = 0, valid = 0;
  for (let i = 0; i < data.length; i++) { if (data[i] !== NO_DATA) { valid++; if (data[i] > t100) { over++; } } }
  if (valid && over / valid > MAX_SHARE) {
    const reason = `${Math.round(100 * over / valid)}% of the image is beyond the limit (${limits.source}): check the limit`;
    await record(0, reason);
    return { found: 0, reason };
  }

  const cls = await hotspotClass(store, image.projectId, limits.hotspotClass || null);
  const annotationId = await store.annotationFor(imageId, image.projectId);
  let filed = 0;
  for (const s of found.sort((a, b) => b.max - a.max).slice(0, 50)) {
    const box = [s.x0 * kx, s.y0 * ky, (s.x1 + 1) * kx, (s.y1 + 1) * ky].map(n => Math.round(n * 100) / 100);
    if (kept.some(k => overlap(k, box) > 0.5)) { continue; }
    // on an image placed on the plant layout, a hotspot off the panels (a road, soil, an inverter) isn't filed
    if (placed(image) && await offPanels(store, image, box).catch(() => false)) { continue; }
    const max = s.max / MAP_SCALE, mean = Math.round((s.sum / s.count)) / MAP_SCALE;
    const deltaT = Math.round((max - reference) * 10) / 10;
    const polygonId = randomUUID();
    await db.create('findings', `${annotationId}_${polygonId}`, {
      assetId: project.assetId, domain: project.domain || null, companyId: project.companyId || null, projectId: image.projectId,
      inspectionDate: project.inspectionDate || null, imageId, annotationId, polygonId, kind: 'thermal', method: 'thermal', evidenceId: `images_${imageId}`,
      defectClass: cls.name, severity: levelFor(limits.bands || DEFAULT_BANDS, deltaT, cls.levels),
      geometry: { shape: 'rectangle', points: [box[0], box[1], box[2], box[1], box[2], box[3], box[0], box[3]] },
      note: '', rev: 1, inAnnotation: false, origin: 'thermal-scan', updatedVia: 'workspace', updatedBy: null, updatedByName: 'Thermal scan',
      reviewStatus: 'unreviewed', status: 'open', manualTagIds: [], excludedTagIds: [], assetTagIds: evidence.tagIds || [], confidence: null,
      thermal: { max, mean, deltaT, reference: Math.round(reference * 10) / 10, areaPx: s.count,
                 limit: { maxTemp: limits.maxTemp ?? null, maxDeltaT: limits.maxDeltaT ?? null, source: limits.source } },
      createdBy: null, createdAt: store.now(), updatedAt: store.now(),
    });
    filed++;
  }
  await record(filed);
  return { found: filed };
}

/** Record the scan's outcome on the image, keeping its map as it is now. */
export async function setScan(store: Store, imageId: string, scan: any): Promise<void> {
  await store.records.update('images', imageId, now => now.thermal ? { thermal: { ...now.thermal, scan } } : null);
}

/** A stored time in milliseconds: a Firestore Timestamp (or its JSON), Postgres's {$time}, a Date or a string. */
export function timeMs(v: any): number {
  if (!v) { return 0; }
  if (typeof v.toMillis === 'function') { return v.toMillis(); }
  if (v.seconds != null || v._seconds != null) { return Number(v.seconds ?? v._seconds) * 1000 + Math.round(Number(v.nanoseconds ?? v._nanoseconds ?? 0) / 1e6); }
  const d = new Date(typeof v === 'object' && v.$time ? v.$time : v);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

/** The asset's plant layout in use (confirmed, not replaced or deleted), or null. */
export async function currentLayout(store: Store, assetId: string): Promise<{ id: string, data: any } | null> {
  const d = (await store.records.list('plant_layouts', { assetId })).find(x => x.layoutPath && x.status !== 'replaced' && !x.deleted);
  return d ? { id: d.id, data: d } : null;
}

/** The PV thermography settings an inspection uses (rulesets.ts explains them), or null when it isn't a PV one. */
export async function pvSettings(store: Store, project: any, profile: any, hasLayout: boolean): Promise<any> {
  // the PV module scan switched off for the asset's class: its thermal images are scanned image by image (packs P5)
  if (!(await moduleOn(store, project?.assetId, 'pv-scan'))) { return null; }
  if (profile?.thermal?.pv) { return profile.thermal.pv; }
  const solar = (profile?.assetClasses || []).some((c: string) => /solar/.test(c)) || hasLayout;
  if (!solar) { return null; }
  const lib = (await store.records.list('thermal_rule_sets', { key: 'pv-iea-t13' }))
    .sort((a: any, b: any) => (b.version || 0) - (a.version || 0))[0];
  if (!lib?.settings) { return null; }
  return { ...lib.settings, method: lib.key, source: lib.source,
           ruleSet: { key: lib.key, version: lib.version, title: lib.title, source: lib.source, licence: lib.licence || '', custom: false } };
}

const CLAIM_MS = 10 * 60 * 1000;

/** A temperature map was made or remade: scan it (from the image as it is now). */
export const scanThermalOnMap: Handler = {
  name: 'scan-thermal-on-map', kind: 'images', on: ['create', 'update'],
  async run(store, c) {
    const before = c.before?.thermal, after = c.after?.thermal;
    if (!after?.mapPath || timeMs(before?.at) === timeMs(after.at)) { return; }
    const image: any = await store.records.get('images', c.id);
    const t = image?.thermal;
    if (!t?.mapPath || image.deleted) { return; }
    const made = timeMs(t.at), scanned = timeMs(t.scan?.at);
    if (scanned && scanned >= made && !t.scan?.pending && t.scan?.forMap == null) { return; }   // scanned since (this run is late)
    const project: any = await store.project(image.projectId);
    // on an asset with a plant layout, the data set is placed first and then scanned on its modules (functions/src/pipeline.ts)
    if (project?.assetId && await moduleOn(store, project.assetId, 'pv-scan') && await currentLayout(store, project.assetId)) {
      if (t.scan?.pending && t.scan.method === 'layout') { return; }
      await setScan(store, c.id, { at: store.now(), method: 'layout', pending: true, found: 0,
                                   reason: 'the data set is scanned once it is placed on the plant layout' });
      return;
    }
    // PV thermography judges a whole data set (functions/src/pvscan.ts): someone scans it once its maps are made
    if (await pvSettings(store, project, await profileOf(store, project), false)) {
      if (t.scan?.pending && t.scan.method === 'pv') { return; }
      await setScan(store, c.id, { at: store.now(), method: 'pv', pending: true, found: 0,
                                   reason: 'scan the data set (PV thermography compares its images)' });
      return;
    }
    // one scan per map: runs for the same map (repeated, or two changes in quick succession) would each replace the
    // scan's findings and file the same hotspots twice. The first claims it; a claim left by a run that died lapses.
    let claimed = false;
    await store.records.update('images', c.id, now => {
      const th = now.thermal, sc = th?.scan;
      if (!th?.mapPath || timeMs(th.at) !== made) { return null; }            // remade since: that run scans it
      if (sc?.forMap === made && (!sc.running || Date.now() - Number(sc.claimedAt || 0) < CLAIM_MS)) { return null; }
      claimed = true;
      return { thermal: { ...th, scan: { ...(sc || {}), running: true, forMap: made, claimedAt: Date.now() } } };
    });
    if (claimed) { await scanImage(store, c.id, made); }
  },
};

export const THERMAL_HANDLERS: Handler[] = [scanThermalOnMap];
