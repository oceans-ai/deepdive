/**
 * Findings named by their PV module: a finding on an image placed on the asset's plant layout (images/{id}.layout,
 * functions/src/layouts.ts) is at the module under its centre, and covers the modules whose centres are inside it.
 *
 *   findings/{id}.module = { layoutId, version, id, row, string, station, x, y, ids, count, placement }   on the plant
 *                        | { layoutId, version, outside: true }                               off the panels
 *                        | null                                                               image not placed
 *     x, y   the module's centre in layout metres (the same place in another version of the layout, whose names may
 *            differ): findings of two inspections at the same x, y are on the same module
 *     placement  how surely the image was placed (its confidence: high, medium, low), so a module from a rough
 *            placement can be shown as probable
 *
 *     view   how far the finding is from its image's centre (0 at the centre, 1 at a corner): a view near the centre
 *            has the least lens distortion and lean of the panels
 *
 * Overlapping images see one defect several times: findings of one class on the same module in one inspection are one
 * defect. The primary view (one people marked, confirmed or reviewed, else the one nearest its image's centre) keeps
 * views: n; the others get duplicateOf: <primary id> and are left out of counts (asset summaries, the plant map).
 *
 * Kept up to date when a finding's shape or class changes (moduleOfFinding) and when its image is placed again or by
 * hand (modulesOnPlacement). The PV scan doesn't file hotspots that are off the panels (pvscan.ts uses offPanels).
 *
 * As job handlers (handlers.ts explains how they run), written against the store. A module is written only while the finding's shape is still the one it was worked out from, and the
 * groups are worked out from the findings as they are now, so late or repeated runs do no harm. Layout and structure
 * files are read through api/files.ts.
 */
import { Store } from '../api/store';
import { readFile } from '../api/files';
import { moduleTagId, namesOf, placeTags, Structure } from '../plantstructure';
import { Handler, plantTagIdsOf } from './handlers';
import { same } from './same';

type LayoutFile = { origin: number[], angle: number, moduleSize: number[], stations: { key: string, name: string }[], rows: any[][], modules: any[][], strings?: string[] };

/** Layout files by path (a version never changes), the last few kept. */
const files = new Map<string, Promise<{ f: LayoutFile, grid: ModuleGrid }>>();

export function layoutFile(path: string): Promise<{ f: LayoutFile, grid: ModuleGrid }> {
  if (!files.has(path)) {
    if (files.size >= 3) { files.delete(files.keys().next().value); }
    files.set(path, readFile(path).then(buf => {
      const f = JSON.parse(buf.toString()) as LayoutFile;
      return { f, grid: new ModuleGrid(f) };
    }).catch(e => { files.delete(path); throw e; }));
  }
  return files.get(path) as Promise<{ f: LayoutFile, grid: ModuleGrid }>;
}

/** Module centres in a grid, for finding the module at a point and the modules inside a shape. */
export class ModuleGrid {
  private cell: number;
  private grid = new Map<string, number[]>();
  private c: number; private s: number;
  constructor(private f: LayoutFile) {
    this.cell = Math.max(f.moduleSize[0], 1) * 2;
    const a = f.angle * Math.PI / 180;
    this.c = Math.cos(a); this.s = Math.sin(a);
    f.modules.forEach((m, i) => {
      const k = `${Math.floor(m[3] / this.cell)},${Math.floor(m[4] / this.cell)}`;
      if (!this.grid.has(k)) { this.grid.set(k, []); }
      (this.grid.get(k) as number[]).push(i);
    });
  }

  private near(x: number, y: number, r: number): number[] {
    const out: number[] = [];
    const n = Math.ceil(r / this.cell);
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    for (let dx = -n; dx <= n; dx++) { for (let dy = -n; dy <= n; dy++) { out.push(...(this.grid.get(`${cx + dx},${cy + dy}`) || [])); } }
    return out;
  }

  /** The module containing (x, y), else the nearest within `slack` metres of its outline, else -1. */
  at(x: number, y: number, slack = 0): number {
    let best = -1, bestD = Infinity;
    for (const i of this.near(x, y, this.f.moduleSize[0] + slack)) {
      const m = this.f.modules[i], px = x - m[3], py = y - m[4];
      const u = Math.abs(px * this.c + py * this.s) - this.f.moduleSize[0] / 2, v = Math.abs(-px * this.s + py * this.c) - this.f.moduleSize[1] / 2;
      const d = Math.hypot(Math.max(u, 0), Math.max(v, 0));
      if (d < bestD) { best = i; bestD = d; }
    }
    return bestD <= slack ? best : -1;
  }

  /** Modules whose centres are inside the polygon (layout metres). */
  inside(poly: number[][]): number[] {
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const r = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2;
    return this.near(cx, cy, r).filter(i => pointIn(poly, this.f.modules[i][3], this.f.modules[i][4]));
  }
}

function pointIn(poly: number[][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) { inside = !inside; }
  }
  return inside;
}

/** An image pixel (of the image at `scale` times the placed size) → layout metres, the lens's distortion (k1) taken
 *  out (as models/plant-layout.ts and services/thermal/utils/layout_place.py to_pixels). */
export function imageToLayout(p: any, u: number, v: number, scale = 1): [number, number] {
  const t = p.heading * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  let du = u / scale - p.w / 2, dv = v / scale - p.h / 2;
  if (p.k1) {
    const d2 = (p.w / 2) ** 2 + (p.h / 2) ** 2, u0 = du, v0 = dv;
    for (let i = 0; i < 6; i++) { const f = 1 + p.k1 * (du * du + dv * dv) / d2; du = u0 / f; dv = v0 / f; }
  }
  const right = du * p.gsd, up = -dv * p.gsd;
  return [p.x + right * c + up * s, p.y - right * s + up * c];
}

/** Whether an image's placement can name modules. */
export function placed(image: any): boolean {
  const p = image?.layout;
  return !!(p && p.layoutId && p.method && p.method !== 'none' && Number.isFinite(p.x) && p.gsd);
}

/** Plant structures (plantstructure.ts) by path and when they were built (a rebuild of the same version writes the
 *  same path again), the last few kept. */
const structures = new Map<string, Promise<Structure | null>>();
export function structureOf(layout: any): Promise<Structure | null> {
  const path = layout?.structure?.path;
  if (!path) { return Promise.resolve(null); }
  const at = layout.structure.at, key = `${path}|${at?.seconds ?? at?._seconds ?? at?.$time ?? at ?? ''}`;
  if (!structures.has(key)) {
    if (structures.size >= 3) { structures.delete(structures.keys().next().value as string); }
    structures.set(key, readFile(path).then(b => JSON.parse(b.toString()) as Structure).catch(() => { structures.delete(key); return null; }));
  }
  return structures.get(key)!;
}

/** The scale from the placed size to the image's medium copy (findings' pixels). */
function mediumScale(image: any): number {
  const w = Number(image.mediumFileSize?.width) || 0;
  return w && image.layout.w ? w / image.layout.w : 1;
}

/** The module a shape (medium copy pixels, flat x, y list) is on, or that it is off the panels. */
export async function moduleOf(store: Store, image: any, points: number[], known: number | null = null): Promise<any> {
  if (!placed(image) || !points?.length) { return null; }
  const p = image.layout;
  const layout = await store.records.get('plant_layouts', p.layoutId);
  if (!layout?.layoutPath) { return null; }
  const { f, grid } = await layoutFile(layout.layoutPath);
  const k = mediumScale(image);
  const poly: number[][] = [];
  for (let i = 0; i + 1 < points.length; i += 2) { poly.push(imageToLayout(p, points[i], points[i + 1], k)); }
  const cx = poly.reduce((a, q) => a + q[0], 0) / poly.length, cy = poly.reduce((a, q) => a + q[1], 0) / poly.length;
  // a small allowance for the placement's error: a hotspot drawn at a module's edge is still on it; a module the scan
  // found it on itself (known: it aligned the image to the modules first) is that one
  const main = known != null && f.modules[known] ? known : grid.at(cx, cy, Math.min(0.3, f.moduleSize[1] / 3));
  const covered = known != null ? [] : poly.length >= 3 ? grid.inside(poly) : [];
  if (main < 0 && !covered.length) { return { layoutId: p.layoutId, version: p.version, outside: true }; }
  const i = main >= 0 ? main : covered[0];
  const m = f.modules[i], row = f.rows[m[1]] || [];
  const ids = Array.from(new Set([m[0], ...covered.map(j => f.modules[j][0])]));
  const n = points.length / 2;
  const u = points.filter((_, j) => j % 2 === 0).reduce((a, b) => a + b, 0) / n / k, v = points.filter((_, j) => j % 2 === 1).reduce((a, b) => a + b, 0) / n / k;
  const view = Math.round(Math.min(1, Math.hypot(u - p.w / 2, v - p.h / 2) / Math.hypot(p.w / 2, p.h / 2)) * 1000) / 1000;
  // its names in the customer's terms and its places in the asset's tag trees (plantstructure.ts), when built for this version
  const st = await structureOf(layout).catch(() => null);
  const named = st && st.version === Number(layout.version) && st.modules.length === f.modules.length;
  const x = Math.round((m[3] + f.origin[0]) * 1000) / 1000, y = Math.round((m[4] + f.origin[1]) * 1000) / 1000;
  const places = named && st ? placeTags(layout.assetId, st, f, i) : null;
  return {
    ...(named && st && places ? { names: namesOf(st, f, i), places, tagIds: [places.station, places.tracker, places.table, places.bj, places.string].filter(Boolean),
                  tag: moduleTagId(layout.assetId, x, y) } : {}),
    layoutId: p.layoutId, version: p.version, id: m[0], row: row[0] ?? null,
    string: m[5] != null && m[5] >= 0 ? f.strings?.[m[5]] ?? null : null, station: f.stations?.[row[1]]?.name ?? null,
    x, y, areas: areaTagsAt(await areaTagsOf(store, layout.assetId), x, y),
    ids: ids.slice(0, 40), count: ids.length, placement: p.confidence || null, view,
  };
}

/**
 * The plant tags an image placed on the layout is at: for every module its frame covers (the placement's corners in
 * layout metres), its station, tracker, table, junction box and string, and the areas drawn by hand that hold it; and
 * the tag of the module at its centre, where one was made (something attached to it). Not every module's own tag: an
 * image shows a hundred. So an image is at the tables, strings and stations it shows, as its findings are at theirs.
 */
export async function imagePlantTags(store: Store, image: any): Promise<string[]> {
  if (!placed(image)) { return []; }
  const p = image.layout;
  const layout = await store.records.get('plant_layouts', p.layoutId);
  if (!layout?.layoutPath) { return []; }
  const { f, grid } = await layoutFile(layout.layoutPath);
  const w = Number(p.w) || 0, h = Number(p.h) || 0;
  if (!w || !h) { return []; }
  const frame = [[0, 0], [w, 0], [w, h], [0, h]].map(([u, v]) => imageToLayout(p, u, v, 1));
  const covered = grid.inside(frame).slice(0, 2000);
  if (!covered.length) { return []; }
  const st = await structureOf(layout).catch(() => null);
  const named = st && st.version === Number(layout.version) && st.modules.length === f.modules.length;
  const out = new Set<string>();
  const areas = await areaTagsOf(store, layout.assetId);
  for (const i of covered) {
    if (named && st) {
      const pl = placeTags(layout.assetId, st, f, i);
      [pl.station, pl.tracker, pl.table, pl.bj, pl.string].forEach(t => { if (t) { out.add(t); } });
    }
    const m = f.modules[i];
    if (areas.length) { areaTagsAt(areas, m[3] + f.origin[0], m[4] + f.origin[1]).forEach(t => out.add(t)); }
  }
  // the module at its centre, where it has a tag already
  const c = imageToLayout(p, w / 2, h / 2, 1), i = grid.at(c[0], c[1], 0);
  if (i >= 0) {
    const m = f.modules[i];
    const tid = moduleTagId(layout.assetId, Math.round((m[3] + f.origin[0]) * 1000) / 1000, Math.round((m[4] + f.origin[1]) * 1000) / 1000);
    if (await store.records.get('asset_tags', tid).catch(() => null)) { out.add(tid); }
  }
  // only tags that are there (a layout's structure may be built for another version)
  const ids = [...out];
  const there = await Promise.all(ids.map(id => store.records.get('asset_tags', id).then(t => !!t && !t.deleted).catch(() => false)));
  return ids.filter((_, k) => there[k]).sort();
}

// ---- areas drawn by hand on the plant layout (a block, a zone): they hold the modules inside them

/** A tag's areas drawn on a plant layout (layout metres: the modules' x, y as findings record them). */
const areasOf = (t: any): any[] => (t?.placements || []).filter((p: any) => p.refType === 'layout' && p.area).map((p: any) => p.area);

/** The tags whose areas on the plant layout hold a point (layout metres). */
export function areaTagsAt(tags: any[], x: number, y: number): string[] {
  return tags.filter(t => areasOf(t).some(a => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h)).map(t => t.id).sort();
}

/** The asset's tags with areas on the plant layout, kept a few seconds (a scan names many findings at once). */
const areaCache = new Map<string, { at: number, tags: Promise<any[]> }>();
function areaTagsOf(store: Store, assetId: string): Promise<any[]> {
  const hit = areaCache.get(assetId);
  if (hit && Date.now() - hit.at < 5000) { return hit.tags; }
  const tags = store.records.list('asset_tags', { assetId }).then(list => list.filter(t => areasOf(t).length)).catch(() => []);
  areaCache.set(assetId, { at: Date.now(), tags });
  if (areaCache.size > 20) { areaCache.delete(areaCache.keys().next().value as string); }
  return tags;
}

/** The asset's findings on modules: which areas hold each, as the areas are now (a tag drawn, moved or removed). How many
 *  changed. */
export async function refreshAreas(store: Store, assetId: string): Promise<number> {
  areaCache.delete(assetId);
  const tags = await areaTagsOf(store, assetId);
  let n = 0;
  for (const f of await store.records.list('findings', { assetId })) {
    if (!f.module || f.module.outside || f.module.x == null || f.deleted) { continue; }
    await store.records.update('findings', f.id, now => {
      const m = now.module;
      if (!m || m.outside || m.x == null) { return null; }
      const areas = areaTagsAt(tags, m.x, m.y), was: string[] = m.areas || [];
      if (same(areas, was)) { return null; }
      const excluded: string[] = now.excludedTagIds || [];
      const assetTagIds = Array.from(new Set([...(now.assetTagIds || []).filter((t: string) => !was.includes(t)), ...areas])).filter(t => !excluded.includes(t));
      n++;
      return { module: { ...m, areas }, assetTagIds };
    });
  }
  return n;
}

/** A tag's areas on the plant layout drawn, moved or taken off (or the tag removed): the findings inside follow. */
export const areasChanged: Handler = {
  name: 'areas-changed', kind: 'asset_tags', on: ['create', 'update', 'delete'],
  async run(store, c) {
    if (same(areasOf(c.before), areasOf(c.after))) { return; }
    const assetId = (c.after || c.before)?.assetId;
    if (assetId) { await refreshAreas(store, assetId); }
  },
};

/** Where a finding is on the plant: its module, or (a piece of equipment the scan judged: thermal.pv.pattern
 *  'component') that equipment, which isn't off the panels in the sense of a hotspot on the ground. */
async function placeOfFinding(store: Store, image: any, f: any): Promise<any> {
  if (f.component) {
    return placed(image) ? { layoutId: image.layout.layoutId, version: image.layout.version, component: f.component.name, outside: false } : null;
  }
  // the visual scan's own module (scanModule: it aligned the image to the modules, the placement alone is decimetres
  // out on visual photos), until a person changes the finding
  const s = f.scanModule, own = s && placed(image) && s.layoutId === image.layout.layoutId && s.version === image.layout.version
                                 && (Number(f.rev) || 0) <= 1 ? Number(s.index) : null;
  return moduleOf(store, image, f.geometry?.points || [], own).catch(() => null);
}

/** A module's own tag, made the first time something attaches to it (under its table's tag). */
async function ensureModuleTag(store: Store, f: any, module: any): Promise<void> {
  const asset = (await store.asset(f.assetId)) || {};
  await store.records.transaction(async tx => {
    const t = await tx.get('asset_tags', module.tag);
    if (t) {
      const parentId = module.places?.table || null;
      if (t.name !== module.id || (t.parentId ?? null) !== parentId || t.plant?.key !== module.id) {
        tx.update('asset_tags', module.tag, { name: module.id, parentId, plant: { ...(t.plant || {}), key: module.id }, updatedAt: store.now() });
      }
      return;
    }
    tx.set('asset_tags', module.tag, {
      assetId: f.assetId, domain: asset.domain || null, companyId: asset.companyId || null, name: module.id, nameKey: `plant module ${String(module.id).toLowerCase()}`,
      kind: 'component', parentId: module.places?.table || null, code: '', description: '', streams: [{ type: 'findings' }], source: 'plant',
      plant: { layoutId: module.layoutId, level: 'module', key: module.id, x: module.x, y: module.y },
      createdAt: store.now(), updatedAt: store.now(),
    });
  });
}

/** Whether a box (medium copy pixels [x0, y0, x1, y1]) on a placed image is off every module (a hotspot outside the plant). */
export async function offPanels(store: Store, image: any, box: number[]): Promise<boolean> {
  const m = await moduleOf(store, image, [box[0], box[1], box[2], box[1], box[2], box[3], box[0], box[3]]);
  return !!m?.outside;
}

const shapeKey = (f: any) => JSON.stringify([f?.imageId, f?.geometry?.points || null]);
const groupKey = (f: any) => f?.module && !f.module.outside && f.module.id ? JSON.stringify([f.projectId, f.module.layoutId, f.module.id, f.defectClass || '']) : null;

/** Whether people stand behind a finding (marked it, confirmed it, reviewed it): it is the defect's primary view. */
function byPeople(f: any): boolean {
  return (f.origin !== 'thermal-scan' && f.confidence == null) || f.aiStatus === 'accepted' || (f.reviewStatus || 'unreviewed') !== 'unreviewed';
}

/** The findings of one class on one module in one inspection: one defect, its primary view and the others. */
export async function regroup(store: Store, f: any): Promise<void> {
  if (!groupKey(f)) { return; }
  const db = store.records;
  const group = (await db.list('findings', { 'module.id': f.module.id })).filter(x =>
    !x.deleted && x.projectId === f.projectId && x.module?.layoutId === f.module.layoutId && (x.defectClass || '') === (f.defectClass || ''));
  if (!group.length) { return; }
  const order = group.slice().sort((a, b) => Number(byPeople(b)) - Number(byPeople(a))
    || (Number(a.module?.view ?? 1) - Number(b.module?.view ?? 1)) || a.id.localeCompare(b.id));
  const primary = order[0];
  for (const d of group) {
    const want = d.id === primary.id ? { duplicateOf: null, views: group.length } : { duplicateOf: primary.id, views: group.length };
    if ((d.duplicateOf ?? null) !== want.duplicateOf || d.views !== want.views) {
      await db.update('findings', d.id, now => (now.duplicateOf ?? null) === want.duplicateOf && now.views === want.views ? null : want);   // gone meanwhile: nothing
    }
  }
}

/** A finding that left a group (moved, reclassified, removed): it is no longer a view of the others. */
async function leave(store: Store, before: any, id: string, stillExists: boolean): Promise<void> {
  if (stillExists) { await store.records.update('findings', id, now => (now.duplicateOf ?? null) === null && now.views === 1 ? null : { duplicateOf: null, views: 1 }); }
  if (groupKey(before)) {
    const other = (await store.records.list('findings', { 'module.id': before.module.id })).find(d => d.id !== id && groupKey(d) === groupKey(before));
    if (other) { await regroup(store, other); }
  }
}

/** Give a finding its place on the plant, while its shape is still the one it was worked out from; its tags follow its
 *  place: the module's own (made now: something attaches to it), its table, tracker, station, string and junction box,
 *  in place of those of where it was before. Whether it changed. */
async function applyModule(store: Store, id: string, from: any, module: any): Promise<boolean> {
  if (module?.tag) { await ensureModuleTag(store, from, module).catch(e => console.error('moduleOfFinding: module tag', e?.message || e)); }
  let changed = false;
  await store.records.update('findings', id, now => {
    if (shapeKey(now) !== shapeKey(from) || now.deleted) { return null; }      // changed since: its own run works it out
    if (same(now.module, module) && now.module !== undefined) { return null; }
    const old = plantTagIdsOf(now.module), next = plantTagIdsOf(module), excluded: string[] = now.excludedTagIds || [];
    const assetTagIds = Array.from(new Set([...(now.assetTagIds || []).filter((t: string) => !old.includes(t)), ...next])).filter(t => !excluded.includes(t));
    changed = true;
    return { module, assetTagIds };
  });
  return changed;
}

/** A layout's findings given their modules again, with the names and tags of its structure as built now (after the
 *  structure is built again: plantstructure.ts rebuildStructure). How many changed. */
export async function renameModules(store: Store, layoutId: string): Promise<number> {
  let n = 0;
  const images = new Map<string, any>();
  for (const f of await store.records.list('findings', { 'module.layoutId': layoutId })) {
    if (f.deleted || f.module?.outside || f.kind === 'video') { continue; }
    if (!images.has(f.imageId)) { images.set(f.imageId, await store.records.get('images', String(f.imageId || '-'))); }
    const image = images.get(f.imageId);
    if (!image) { continue; }
    if (await applyModule(store, f.id, f, await placeOfFinding(store, image, f))) { n++; }
  }
  return n;
}

/** A finding's module, when it is new or its shape changed; then its group (one defect seen in several images). */
export const moduleOfFinding: Handler = {
  name: 'module-of-finding', kind: 'findings', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const before = c.before;
    const f = await store.records.get('findings', c.id);             // as it is now
    if (!f) { if (before) { await leave(store, before, c.id, false); } return; }
    if (f.deleted) { if (before && !before.deleted) { await leave(store, before, c.id, false); } return; }
    if (f.kind === 'video') { return; }
    if (!before || shapeKey(before) !== shapeKey(f) || f.module === undefined) {
      const image = await store.records.get('images', String(f.imageId || '-'));
      const module = image ? await placeOfFinding(store, image, f) : null;
      // written: this runs again with the module, and groups it then
      if (await applyModule(store, c.id, f, module)) { return; }
    }
    // grouped by module and class: when either changed, or someone confirmed or reviewed a view (it may become primary)
    const changed = !before || groupKey(before) !== groupKey(f) || byPeople(before) !== byPeople(f);
    if (!changed) { return; }
    if (before && groupKey(before) && groupKey(before) !== groupKey(f)) { await leave(store, before, c.id, !groupKey(f)); }
    await regroup(store, f);
  },
};

// placed again (even at the same pose: findings filed before the layout get their modules then)
const poseKey = (im: any) => JSON.stringify(im?.layout ? [im.layout.layoutId, im.layout.version, im.layout.method, im.layout.x, im.layout.y, im.layout.heading,
                                                          im.layout.gsd, im.layout.at?.seconds ?? im.layout.at?._seconds ?? im.layout.at?.$time ?? null] : null);

/** An image placed (again, or by hand): its findings' modules, from the image as it is now. */
export const modulesOnPlacement: Handler = {
  name: 'modules-on-placement', kind: 'images', on: ['update'],
  async run(store, c) {
    if (poseKey(c.before) === poseKey(c.after)) { return; }
    const image = await store.records.get('images', c.id);
    if (!image) { return; }
    for (const f of await store.records.list('findings', { imageId: c.id })) {
      if (f.deleted || f.kind === 'video') { continue; }
      await applyModule(store, f.id, f, await placeOfFinding(store, image, f));
    }
  },
};

export const PLANT_HANDLERS: Handler[] = [moduleOfFinding, modulesOnPlacement, areasChanged];
