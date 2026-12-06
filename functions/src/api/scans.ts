/**
 * Scanning data sets (pvscan.ts and rulesets.ts describe the PV and per-image scans and judging again), written
 * against the store; the platform API serves them.
 *
 *   POST /v1/inspections/:id/scan          { dataSetPath }                  the data set scanned (PV, visual or limits)
 *   POST /v1/inspections/:id/rescan        { imageIds? }                    the inspection's thermal images again (limits changed)
 *   POST /v1/inspections/:id/rejudge       { dataSetPath, use, apply }      a scanned data set judged again under a rule set
 *
 * The thermal service is called with the caller's own token. Scan findings replace the scan's unconfirmed ones;
 * findings people confirmed or edited stay.
 */
import { assertNotSealed, assertOpen } from './seals';
import { randomUUID } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { nameOf, projectFor } from './guards';
import { moduleOn } from './modules';
import { currentLayout, placeImagesOf } from './plantlayouts';
import { boxOf, num, overlap, profileOf, pvSettings, scanImage } from '../jobs/thermal';
import { dropPolygons } from '../jobs/findings';
import { offPanels, placed } from '../jobs/plantmodules';
import { isZoomImage, thermalSet } from '../cameras';
import { judge, projection, ruleSetOf, ruleSetProblems, withInspectionSettings } from '../rulesets';
import { progressOn, streamedCall } from './streamed';
import { enqueue, orgOf } from '../work/queue';
import { queueCheck } from './ai-checkers';

const fail = (status: number, message: string) => new AccessError(status, message);
const base = () => (process.env.THERMAL_MAP_URL || 'http://localhost:5003/temperature_map/').replace(/temperature_map\/?$/, '');
const pvUrl = () => process.env.THERMAL_PV_SCAN_URL || `${base()}pv_scan/`;
const visualUrl = () => process.env.THERMAL_VISUAL_SCAN_URL || `${base()}visual_scan/`;

const dataSetIn = (projectId: string, path: string) => {
  if (!path.startsWith(`projects/${projectId}/folders/`) || path.split('/').length !== 4) { throw fail(400, 'A data set of the inspection is required'); }
};

// ---------- classes the scans file under

const PV_NAMES: Record<string, string> = { 'hot-spot': 'Hot spot', 'bypass-diode': 'Bypass diode', 'module-offline': 'Module offline',
                                           'equipment-overheating': 'Equipment overheating' };
const LEVELS = [{ level: 1, title: 'Monitor', label: 'Monitor', condition: 'minor' },
                { level: 2, title: 'Thermal abnormality', label: 'Thermal abnormality', condition: 'moderate' },
                { level: 3, title: 'Safety-relevant abnormality', label: 'Safety-relevant abnormality', condition: 'severe' }];

/** The inspection class found by `pick`, else `added` put in its classes (as they are now: scans at once add it once). */
async function classIn(store: Store, projectId: string, pick: (active: any[]) => any, added: any): Promise<{ name: string, levels: any[] }> {
  const doc = (await store.records.list('tags', { projectId }))[0];
  const active = (classes: any[]) => (classes || []).filter(c => c.status !== 'deleted');
  const found = pick(active(doc?.tags));
  if (found) { return { name: found.tag, levels: found.levels || [] }; }
  if (!doc) { await store.records.add('tags', { projectId, tags: [added] }); return { name: added.tag, levels: added.levels }; }
  let use: any = added;
  await store.records.update('tags', doc.id, now => {
    const there = pick(active(now.tags));
    if (there) { use = there; return null; }
    return { tags: [...(now.tags || []), added] };
  });
  return { name: use.tag, levels: use.levels || [] };
}

const pvClassFor = (store: Store, projectId: string, key: string) => {
  const name = PV_NAMES[key] || key;
  return classIn(store, projectId, a => a.find(c => c.profileClassKey === key) || a.find(c => String(c.tag).toLowerCase() === name.toLowerCase()),
    { id: randomUUID(), tag: name, sensitivity: true, status: 'active', aiTag: false, levels: LEVELS, methods: ['thermal'],
      description: 'Added by the PV thermography scan', local: true, localReason: 'Found by the PV thermography scan', created_at: new Date() });
};

const visualClassFor = (store: Store, projectId: string, pattern: string) => {
  const name = pattern === 'vegetation' ? 'Vegetation' : 'Visual anomaly';
  return classIn(store, projectId, a => (pattern === 'vegetation' && (a.find(c => c.profileClassKey === 'vegetation') || a.find(c => /^vegetation/i.test(String(c.tag)))))
      || a.find(c => String(c.tag).toLowerCase() === name.toLowerCase()),
    { id: randomUUID(), tag: name, sensitivity: true, status: 'active', aiTag: false, levels: LEVELS, methods: ['visual'],
      description: pattern === 'vegetation' ? 'Plants growing over the modules' : 'To classify: a module unlike its neighbours, found by the visual scan. Change it to the defect seen.',
      local: true, localReason: 'Found by the visual module scan', created_at: new Date() });
};

/** The scan's unconfirmed findings on an image taken away (and out of its annotation); the boxes of those that stay. */
async function replaceScanFindings(store: Store, imageId: string, mine: (f: Doc) => boolean, kind: 'thermal' | 'visual'): Promise<number[][]> {
  const existing = (await store.records.list('findings', { imageId })).filter(mine);
  const replace = existing.filter(f => f.aiStatus !== 'accepted' && (f.reviewStatus || 'unreviewed') === 'unreviewed' && (Number(f.rev) || 0) <= 1
                                       && (kind === 'visual' || f.origin === 'thermal-scan'));
  for (const f of replace) { await store.records.remove('findings', f.id); }
  for (const id of Array.from(new Set(replace.map(f => f.annotationId).filter(Boolean)))) {
    await dropPolygons(store, id, kind, replace.filter(f => f.annotationId === id).map(f => f.polygonId)).catch(() => null);
  }
  return existing.filter(f => !replace.includes(f)).map(f => boxOf(f.geometry));
}

const setScan = (store: Store, imageId: string, scan: any) =>
  store.records.update('images', imageId, now => now.thermal ? { thermal: { ...now.thermal, scan } } : null);

// ---------- PV thermography

/** A scan finding's other views (the same module abnormal in overlapping images: services/thermal module_scan
 *  otherViews), in each image's medium copy pixels: one defect, shown on each image that sees it, a label on each for
 *  training (ai-training-set), its review the finding's. */
function viewsOf(views: { image: string, bbox: number[] }[], images: Map<string, any>): { imageId: string, geometry: any }[] {
  const out: { imageId: string, geometry: any }[] = [];
  for (const v of views) {
    const im = images.get(v.image), t = im?.thermal;
    if (!im || !t?.width || !t?.height || !Array.isArray(v.bbox)) { continue; }
    const w = Number(t.width), h = Number(t.height);
    const mw = Number(im.mediumFileSize?.width) || 1280, mh = Number(im.mediumFileSize?.height) || Math.round(1280 * h / w);
    const b = [v.bbox[0] * mw / w, v.bbox[1] * mh / h, v.bbox[2] * mw / w, v.bbox[3] * mh / h].map(n => Math.round(n * 100) / 100);
    out.push({ imageId: v.image, geometry: { shape: 'rectangle', points: [b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]] } });
  }
  return out;
}

/** When an image was taken, for ordering a flight: its EXIF time, else its file name (DJI names carry the time). */
function takenAt(image: any): string {
  const m = image.metaData || {};
  const exif = m.DateTimeOriginal || m.CreateDate;
  return exif ? String(exif) : String(image.fileName || '');
}

/** File one image's PV abnormalities (off the panels of a placed image: not filed, counted in stats.outside). */
export async function fileImage(store: Store, project: any, imageId: string, image: any, result: any, ruleSet: any, stats?: { outside: number },
                                others?: Map<string, any>): Promise<number> {
  const t = image.thermal;
  const evidence: any = (await store.records.get('evidence', `images_${imageId}`)) || {};
  const w = Number(t.width), h = Number(t.height);
  const mw = Number(image.mediumFileSize?.width) || 1280, mh = Number(image.mediumFileSize?.height) || Math.round(1280 * h / w);
  const kx = mw / w, ky = mh / h;
  const kept = await replaceScanFindings(store, imageId, f => f.kind === 'thermal', 'thermal');
  const list: any[] = result?.findings || [];
  let filed = 0;
  const annotationId = list.length ? await store.annotationFor(imageId, image.projectId) : null;
  for (const f of list.sort((a, b) => b.level - a.level || b.deltaT - a.deltaT).slice(0, 50)) {
    const box = [f.bbox[0] * kx, f.bbox[1] * ky, f.bbox[2] * kx, f.bbox[3] * ky].map((n: number) => Math.round(n * 100) / 100);
    if (kept.some(k => overlap(k, box) > 0.5)) { continue; }
    // a hotspot off the panels (ground, racking) isn't filed; equipment judged on its own limit is
    if (f.pattern !== 'component' && placed(image) && await offPanels(store, image, box).catch(() => false)) { if (stats) { stats.outside++; } continue; }
    const cls = await pvClassFor(store, image.projectId, f.classKey || 'hot-spot');
    const have = new Set((cls.levels || []).map((l: any) => Number(l.level)));
    const severity = have.size && !have.has(Number(f.level)) ? Math.max(...Array.from(have).filter((l: any) => l <= f.level) as number[], 0) || 0 : Number(f.level);
    const polygonId = randomUUID();
    await store.records.create('findings', `${annotationId}_${polygonId}`, {
      assetId: project.assetId, domain: project.domain || null, companyId: project.companyId || null, projectId: image.projectId,
      inspectionDate: project.inspectionDate || null, imageId, annotationId, polygonId, kind: 'thermal', method: 'thermal', evidenceId: `images_${imageId}`,
      defectClass: cls.name, severity, ...(f.component ? { component: f.component } : {}),
      geometry: { shape: 'rectangle', points: [box[0], box[1], box[2], box[1], box[2], box[3], box[0], box[3]] },
      ...(f.otherViews?.length && others ? { otherViews: viewsOf(f.otherViews, others) } : {}),
      note: '', rev: 1, inAnnotation: false, origin: 'thermal-scan', updatedVia: 'workspace', updatedBy: null, updatedByName: 'PV thermography scan',
      reviewStatus: 'unreviewed', status: 'open', manualTagIds: [], excludedTagIds: [], assetTagIds: evidence.tagIds || [], confidence: null,
      thermal: {
        max: f.tmax, mean: f.tmean, deltaT: f.deltaT, reference: result.reference, areaPx: f.area,
        pv: { deltaTProjected: f.deltaTProjected ?? null, pattern: f.pattern, patternText: f.patternText, action: f.action, actionText: f.actionText,
              byModule: !!f.byModule, views: f.views || null, moduleReference: f.byModule ? f.reference ?? null : null,
              view: f.view ?? null, edgeOnly: !!f.edgeOnly,
              rule: f.rule, note: f.note || null, source: `${ruleSet.title}${ruleSet.version ? ' v' + ruleSet.version : ''}${ruleSet.custom ? ' (adjusted)' : ''}`,
              ruleSet },
      },
      createdBy: null, createdAt: store.now(), updatedAt: store.now(),
    });
    filed++;
  }
  await setScan(store, imageId, { at: store.now(), method: 'pv', pending: false, found: filed, reference: result?.reference ?? null, flags: result?.flags || [],
    reason: (result?.flags || []).find((x: string) => x.includes('not scanned')) || null, candidates: (result?.candidates || []).slice(0, 300), ruleSet });
  return filed;
}

/** Scan a data set: a visual one module by module, a thermal one by PV thermography (or the per-image limits scan when
 *  its inspection isn't PV). onlyIds: some images only (the data set's summary stays). */
export async function scanDataSetOf(store: Store, projectId: string, path: string, project: any, uid: string, authorization: string,
                                    onlyIds: string[] | null = null): Promise<any> {
  const db = store.records;
  const set0 = (await store.dataSet(path)) || {} as any;
  if (!thermalSet(set0, project)) { return scanVisualSetOf(store, projectId, path, project, uid, authorization, onlyIds); }
  const listImages = async () => (await db.list('images', { projectId, folderPath: path }))
    .filter(d => d.thermal?.mapPath && !d.deleted && (!onlyIds || onlyIds.includes(d.id)));
  let images = await listImages();
  if (!images.length) { throw fail(422, 'No temperatures in this data set yet: read them first'); }
  // on an asset with a plant layout (and the PV module scan on), the data set is placed on it first (hotspots outside
  // the plant left out, findings named by module)
  const layout = project.assetId && await moduleOn(store, project.assetId, 'pv-scan') ? await currentLayout(store, project.assetId) : null;
  if (layout && images.some(d => d.layout?.layoutId !== layout.id)) {
    await placeImagesOf(store, projectId, path, project, layout, uid, authorization).catch(e => console.error('scanDataSet: placing first', e?.message || e));
    images = await listImages();
  }
  const byName = nameOf(await store.user(uid));
  const profile = await profileOf(store, project);
  const pv = await pvSettings(store, project, profile, !!layout);
  const settings = pv ? withInspectionSettings(pv, project) : null;
  if (!settings) {      // not PV: the per-image limits scan
    let found = 0;
    for (const d of images) { found += (await scanImage(store, d.id)).found; }
    await store.updateDataSet(path, { scan: { method: 'limits', at: store.now(), by: uid, byName, images: images.length, found } });
    return { method: 'limits', images: images.length, found };
  }
  const problems = ruleSetProblems(settings, (profile?.severityScale?.levels || []).map((l: any) => Number(l.level)));
  if (problems.length) { throw fail(422, `The profile's thermal rule set can't be used yet: ${problems.join('; ')}`); }
  const ruleSet = ruleSetOf(settings, profile);
  const conditions = ((await store.dataSet(path)) as any)?.conditions || {};
  // placed on the plant layout: judged module by module (services/thermal/utils/module_scan.py)
  const placedOn = (d: Doc) => layout && d.layout?.layoutId === layout.id && d.layout?.method !== 'none' ? d.layout : null;
  const body: any = { images: images.map(d => ({ id: d.id, mapPath: d.thermal.mapPath, width: d.thermal.width, height: d.thermal.height,
                                                 takenAt: takenAt(d), placement: placedOn(d) })),
                      settings, irradiance: num(conditions.irradiance), wind: num(conditions.wind) };
  if (layout && images.some(placedOn)) { body.layoutPath = layout.data.layoutPath; body.extractPath = layout.data.extractPath || null; }
  const r = await streamedCall(pvUrl(), body, authorization, progressOn(store, path))
    .catch((e: any) => { throw fail(502, e?.response?.data?.data?.message || 'The thermal service could not scan the data set'); });
  let found = 0;
  const stats = { outside: 0 };
  const byId = new Map(images.map(d => [d.id, d] as [string, any]));
  for (const d of images) { found += await fileImage(store, project, d.id, d, r.data.images?.[d.id], ruleSet, stats, byId); }
  const summary = r.data.summary || {};
  if (onlyIds) { return { method: 'pv', images: images.length, found, outsidePlant: stats.outside, summary }; }
  const notScanned = images.filter(d => !r.data.images?.[d.id]?.maskFound).map(d => ({ id: d.id, fileName: d.fileName || '' }));
  await queueCheck(store, projectId, uid, images.map(d => d.id)).catch(() => null);     // its candidates checked (ai-checkers.ts), with a checker
  await store.updateDataSet(path, { scan: { ...summary, ruleSet, at: store.now(), by: uid, byName, found, notScanned, outsidePlant: stats.outside,
    flaggedImages: images.filter(d => (r.data.images?.[d.id]?.flags || []).length).map(d => ({ id: d.id, fileName: d.fileName || '', flags: r.data.images[d.id].flags })) } });
  return { method: 'pv', images: images.length, found, outsidePlant: stats.outside, summary };
}

// ---------- the visual module scan
//
// For visual data sets placed on the asset's plant layout (services/thermal/utils/visual_scan.py): each module is
// compared with the modules around it, and those that look unlike them are filed as findings for a person to classify
// (origin 'visual-scan', class "Visual anomaly" to change to the defect seen; plants over a module under the profile's
// Vegetation class). Confirming or correcting one, or marking it wrong (ai_feedback), is what later trains a
// classifier. Each image keeps the scan's alignment of it to the modules it shows (images/{id}.visualAlign), with the
// placement it was found for. The data set keeps the summary (scan, method 'visual'); findings carry the explanation in visual.

async function fileVisualImage(store: Store, project: any, imageId: string, image: any, result: any): Promise<number> {
  const evidence: any = (await store.records.get('evidence', `images_${imageId}`)) || {};
  const kept = await replaceScanFindings(store, imageId, f => f.origin === 'visual-scan', 'visual');
  const list: any[] = result?.findings || [];
  let filed = 0;
  const annotationId = list.length ? await store.annotationFor(imageId, image.projectId) : null;
  for (const f of list.sort((a, b) => b.score - a.score).slice(0, 50)) {
    if (kept.some(k => overlap(k, f.bbox) > 0.5)) { continue; }
    const cls = await visualClassFor(store, image.projectId, f.pattern);
    const polygonId = randomUUID();
    await store.records.create('findings', `${annotationId}_${polygonId}`, {
      assetId: project.assetId, domain: project.domain || null, companyId: project.companyId || null, projectId: image.projectId,
      inspectionDate: project.inspectionDate || null, imageId, annotationId, polygonId, kind: 'visual', method: 'visual', evidenceId: `images_${imageId}`,
      defectClass: cls.name, severity: 1, geometry: { shape: 'polygon', points: f.polygon },
      // the module the scan judged (on the image aligned to the modules): its module (plantmodules.ts), not the placement's
      ...(image.layout?.layoutId && f.module?.index != null ? { scanModule: { layoutId: image.layout.layoutId, version: image.layout.version, index: f.module.index } } : {}),
      note: '', rev: 1, inAnnotation: false, origin: 'visual-scan', updatedVia: 'workspace', updatedBy: null, updatedByName: 'Visual module scan',
      reviewStatus: 'unreviewed', status: 'open', manualTagIds: [], excludedTagIds: [], assetTagIds: evidence.tagIds || [], confidence: null,
      visual: { pattern: f.pattern, patternText: f.patternText, score: f.score, others: f.others || [], tone: f.tone, vegetation: f.veg,
                patchShare: f.patchShare, edges: f.edges, neighbours: f.neighbours, views: f.views || null, view: f.view ?? null,
                edgeOnly: !!f.edgeOnly, note: f.note || null },
      createdBy: null, createdAt: store.now(), updatedAt: store.now(),
    });
    filed++;
  }
  return filed;
}

/** Scan a visual data set's modules (placed on the asset's plant layout first when it isn't). */
export async function scanVisualSetOf(store: Store, projectId: string, path: string, project: any, uid: string, authorization: string,
                                      onlyIds: string[] | null = null): Promise<any> {
  const db = store.records;
  if (!(await moduleOn(store, project.assetId, 'pv-scan'))) { throw fail(403, 'The PV module scan is switched off for this kind of asset: an administrator can switch it on under Admin › Organisation › Industry packs'); }
  const layout = project.assetId ? await currentLayout(store, project.assetId) : null;
  if (!layout) { throw fail(422, 'Visual images are scanned module by module on the plant layout: this asset has none confirmed yet'); }
  const list = async () => (await db.list('images', { projectId, folderPath: path }))
    .filter(d => !d.deleted && !d.parentImgId && !d.videoId && !isZoomImage(d as any) && (d.fileUrl || d.mediumFileUrl) && (!onlyIds || onlyIds.includes(d.id)));
  let docs = await list();
  if (!docs.length) { throw fail(422, 'This data set has no images'); }
  if (docs.some(d => d.layout?.layoutId !== layout.id)) {
    await placeImagesOf(store, projectId, path, project, layout, uid, authorization).catch(e => console.error('visual scan: placing first', e?.message || e));
    docs = await list();
  }
  const placedOn = (d: Doc) => d.layout?.layoutId === layout.id && d.layout?.method !== 'none' ? d.layout : null;
  // the originals: at the medium copy's size a module is some 20 by 40 pixels, too few to see a frame or a mark
  const body = { layoutPath: layout.data.layoutPath,
                 images: docs.map(d => ({ id: d.id, imageUrl: d.fileUrl || d.mediumFileUrl, placement: placedOn(d) })) };
  const r = await streamedCall(visualUrl(), body, authorization, progressOn(store, path))
    .catch((e: any) => { throw fail(502, e?.response?.data?.data?.message || 'The thermal service could not scan the images'); });
  let found = 0;
  for (const d of docs) { found += await fileVisualImage(store, project, d.id, d, r.data.images?.[d.id]); }
  // each image's alignment to the modules it shows, kept with the placement it was found for (placed again, it no longer applies)
  for (const d of docs) {
    const al = r.data.images?.[d.id]?.align, p = placedOn(d);
    if (!al || !p) { continue; }
    await db.update('images', d.id, () => ({ visualAlign: { ...al, layoutId: p.layoutId, version: p.version ?? null,
      pose: { x: p.x, y: p.y, heading: p.heading, gsd: p.gsd }, at: store.now() } })).catch(() => null);
  }
  const summary = r.data.summary || {};
  if (!onlyIds) {
    await store.updateDataSet(path, { scan: { method: 'visual', ...summary, found, at: store.now(), by: uid, byName: nameOf(await store.user(uid)) } });
  }
  await queueCheck(store, projectId, uid, docs.map((d: any) => d.id)).catch(() => null);      // its modules checked (ai-checkers.ts), with a checker
  return { method: 'visual', images: docs.length, found, summary };
}

// ---------- the requests

export async function scanDataSet(store: Store, uid: string, authorization: string, projectId: string, path: string) {
  dataSetIn(projectId, path);
  const project = await projectFor(store, projectId, uid, true);
  assertOpen(project, { kind: 'new-finding' });   // no new findings in a sealed inspection (I2)
  return scanDataSetOf(store, projectId, path, project, uid, authorization);
}

/** Queued: a data set's scan (work/kinds.ts scan-data-set). */
export async function queueScan(store: Store, uid: string, projectId: string, path: string) {
  dataSetIn(projectId, path);
  const project = await projectFor(store, projectId, uid, true);
  assertOpen(project, { kind: 'new-finding' });   // (I2)
  const set = await store.dataSet(path);
  if (!set) { throw new AccessError(404, 'This data set has been removed'); }
  return enqueue(store, { type: 'scan-data-set', uid, orgId: orgOf(project), projectId, assetId: project.assetId || null, subject: path,
                          key: `scan:${path}`, title: `Scanning ${set.name || 'a data set'}`, input: { projectId, path } });
}

/** The inspection's thermal images scanned again (limits changed): PV data set by data set, else each image. */
export async function rescanThermal(store: Store, uid: string, authorization: string, projectId: string, imageIds: any) {
  const project = await projectFor(store, projectId, uid, true);
  assertNotSealed(project, 'scanning again');
  const wanted: string[] | null = Array.isArray(imageIds) ? imageIds : null;
  const images = (await store.records.list('images', { projectId })).filter(d => d.thermal?.mapPath && !d.deleted && (!wanted || wanted.includes(d.id)));
  let found = 0, scanned = 0; const reasons = new Set<string>();
  const layout = project.assetId && await moduleOn(store, project.assetId, 'pv-scan') ? await currentLayout(store, project.assetId) : null;
  if (await pvSettings(store, project, await profileOf(store, project), !!layout)) {
    const sets = new Map<string, string[]>();
    images.forEach(d => { const p = d.folderPath || ''; sets.set(p, [...(sets.get(p) || []), d.id]); });
    for (const [path, ids] of Array.from(sets.entries())) {
      if (!path.startsWith('projects/')) { reasons.add('not in a data set: scan its data set'); continue; }
      const r = await scanDataSetOf(store, projectId, path, project, uid, authorization, wanted ? ids : null);
      scanned += ids.length; found += r.found || 0;
    }
    return { scanned, found, reasons: Array.from(reasons), method: 'pv' };
  }
  for (const d of images) {
    const r = await scanImage(store, d.id);
    scanned++; found += r.found; if (r.reason) { reasons.add(r.reason); }
  }
  return { scanned, found, reasons: Array.from(reasons) };
}

/** A scanned data set judged again under a rule set: the profile's (use 'profile') or the library's latest
 *  ('library:<key>'). apply: false says what it would file; true files it. */
export async function rejudgeDataSet(store: Store, uid: string, projectId: string, path: string, use: string, apply: boolean) {
  dataSetIn(projectId, path);
  const project = await projectFor(store, projectId, uid, apply);
  if (apply) { assertNotSealed(project, 'judging the data set again'); }
  const profile = await profileOf(store, project);
  let settings: any, ruleSet: any;
  if (use.startsWith('library:')) {
    const key = use.slice(8);
    const latest = (await store.records.list('thermal_rule_sets', { key })).sort((a, b) => b.version - a.version)[0];
    if (!latest) { throw fail(404, 'No such rule set'); }
    settings = { ...latest.settings, ruleSet: { key, version: latest.version, title: latest.title, source: latest.source, custom: false } };
    ruleSet = ruleSetOf(settings, null);
  } else {
    settings = profile?.thermal?.pv;
    ruleSet = ruleSetOf(settings, profile);
  }
  const problems = ruleSetProblems(settings, (profile?.severityScale?.levels || []).map((l: any) => Number(l.level)));
  if (problems.length) { throw fail(422, `This rule set can't be used yet: ${problems.join('; ')}`); }
  const set = ((await store.dataSet(path)) || {}) as any;
  if (!set.scan || set.scan.method === 'limits') { throw fail(422, 'Scan the data set first'); }
  const images = (await store.records.list('images', { projectId, folderPath: path })).filter(d => d.thermal?.scan?.candidates && !d.deleted);
  const p = projection(settings, num(set.conditions?.irradiance));
  const counts: Record<string, number> = {};
  const judged = images.map(d => {
    const list = judge(d.thermal.scan.candidates, settings, p.factor, ruleSet);
    list.forEach(f => counts[f.action] = (counts[f.action] || 0) + 1);
    return { d, list };
  });
  const found = judged.reduce((n, j) => n + j.list.length, 0);
  if (!apply) { return { ruleSet, found, counts, irradiance: p.irradiance, irradianceSource: p.source }; }
  let filed = 0;
  for (const j of judged) {
    filed += await fileImage(store, project, j.d.id, j.d, { reference: j.d.thermal.scan.reference, findings: j.list,
      flags: j.d.thermal.scan.flags || [], candidates: j.d.thermal.scan.candidates, maskFound: true }, ruleSet);
  }
  await store.updateDataSet(path, { scan: { ...set.scan, ruleSet, counts, found: filed, irradiance: p.irradiance, irradianceSource: p.source,
    projectionFactor: p.factor !== 1 ? Math.round(p.factor * 1000) / 1000 : null, rejudgedAt: store.now(), rejudgedBy: uid } });
  return { ruleSet, found: filed, counts };
}

export function scansRoutes(store: Store): Router {
  const r = Router();
  const auth = (req: any) => String(req.headers.authorization || '');
  // queued (the work queue): the task says when it's done
  r.post('/:id/scan', handler(async (req, res) => { res.json(await queueScan(store, res.locals.uid, req.params.id, String(req.body?.dataSetPath || ''))); }));
  r.post('/:id/rescan', handler(async (req, res) => { res.json(await rescanThermal(store, res.locals.uid, auth(req), req.params.id, req.body?.imageIds)); }));
  r.post('/:id/rejudge', handler(async (req, res) => {
    res.json(await rejudgeDataSet(store, res.locals.uid, req.params.id, String(req.body?.dataSetPath || ''), String(req.body?.use || 'profile'), !!req.body?.apply));
  }));
  return r;
}
