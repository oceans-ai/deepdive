/**
 * An inspection's zoom grids, and where on a blade a photo looks as a person says it (step D3).
 *
 *   GET /v1/inspections/:id/zoom-grids   each grid (../zoom-grids.ts): its wide shot, where each zoom shot lies on it,
 *                                        the findings of all its shots drawn on it, where on a blade it looks (said by
 *                                        a person, else the turbine model's part): the inspection's people
 *   GET /v1/inspections/:id/blade-photos?dataSet=&offset=&image=   its photos not in a grid, 48 at a time, with their
 *                                        places and findings (the inspection's people); image: that one photo
 *   PUT /v1/images/:id/blade-place       {blade, bladeSide?, marks: [{x, y, d}, {x, y, d}]} | {part: 'tower', facing?,
 *                                        marks (d: heights above the tower's foot)} | {clear: true}: where on a
 *                                        blade a photo looks, said by a person: two points on the blade (x, y: 0–1 of the
 *                                        photo's width and height) and their distances from the root (m). Its findings,
 *                                        and on a grid's wide shot its zoom shots' findings, get their Blade, Distance
 *                                        from root and Blade side from it (blade-places.ts, 'photo': a person's values
 *                                        kept, the model's replaced): people who may edit the inspection
 *
 * A finding's distance from the root: its outline's middle (on the wide shot, for a zoom shot's finding) projected on
 * the line through the two marks, in proportion between their distances; how far its outline runs, from its ends.
 * No metadata needed: phone photos, ground cameras (Panoblade), drones that don't record their gimbal, photos the
 * automatic placement got wrong. Findings marked or moved later get theirs as they are saved (findings.ts).
 */
import { Router } from 'express';
import { AccessError, canEditProject } from '../access';
import { Store } from './store';
import { handler } from './http';
import { projectFor } from './guards';
import { pathOf, readLink, readFile } from './files';
import { liveFindings } from './templates';
import { checkedValues, classOfAsset } from '../packs';
import { additionsOfAsset } from './modules';
import { mergedPlace } from './blade-places';
import { Grid, gridsOf, onWide, roleOf } from '../zoom-grids';
import { findingFilter } from './client-view';

const fail = (status: number, message: string) => new AccessError(status, message);
const SIDES = ['Leading edge', 'Pressure side', 'Suction side', 'Trailing edge'];
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Where a photo looks: on a blade (its side; the marks' d: distances from the root), or on the tower (step D4: the
 *  way the side it shows faces; the marks' d: heights above the tower's foot). */
export interface BladePlace { part?: 'blade' | 'tower', blade?: 'A' | 'B' | 'C', bladeSide?: string | null, facing?: number | null, marks: { x: number, y: number, d: number }[] }

/** A place as given, checked. */
export function placeOf(b: any): BladePlace {
  const tower = b?.part === 'tower';
  if (!tower && !['A', 'B', 'C'].includes(b?.blade)) { throw fail(400, 'Which blade: A, B or C (or the tower)'); }
  if (!tower && b.bladeSide !== undefined && b.bladeSide !== null && b.bladeSide !== '' && !SIDES.includes(b.bladeSide)) { throw fail(400, `The side: one of ${SIDES.join(', ')}`); }
  const facing = tower && b.facing !== undefined && b.facing !== null && b.facing !== '' ? Number(b.facing) : null;
  if (facing !== null && (!Number.isFinite(facing) || facing < 0 || facing > 360)) { throw fail(400, 'The way it faces: a bearing from 0 to 360°'); }
  const max = tower ? 250 : 150, what = tower ? 'its height above the tower\'s foot (0–250 m)' : 'its distance from the root (0–150 m)';
  const marks = Array.isArray(b.marks) ? b.marks : [];
  const ok = (m: any) => [m?.x, m?.y, m?.d].every(v => typeof v === 'number' && Number.isFinite(v)) && m.x >= 0 && m.x <= 1 && m.y >= 0 && m.y <= 1 && m.d >= 0 && m.d <= max;
  if (marks.length !== 2 || !marks.every(ok)) { throw fail(400, `Two points on the ${tower ? 'tower' : 'blade'}, each with ${what}`); }
  if (Math.hypot(marks[0].x - marks[1].x, marks[0].y - marks[1].y) < 0.02 || Math.abs(marks[0].d - marks[1].d) < 0.1) {
    throw fail(400, tower ? 'The two points must be apart on the photo, at different heights' : 'The two points must be apart on the photo, at different distances from the root');
  }
  const m2 = marks.map((m: any) => ({ x: r4(m.x), y: r4(m.y), d: Math.round(m.d * 100) / 100 }));
  return tower ? { part: 'tower', facing: facing === null ? null : facing % 360, marks: m2 } : { part: 'blade', blade: b.blade, bladeSide: b.bladeSide || null, marks: m2 };
}

/** The distance from the root at a point of the photo (0–1; `aspect` its height over its width). */
export function distanceAt(p: BladePlace, x: number, y: number, aspect: number): number {
  const [a, b] = p.marks;
  const ux = b.x - a.x, uy = (b.y - a.y) * aspect;
  const t = ((x - a.x) * ux + (y - a.y) * aspect * uy) / (ux * ux + uy * uy);
  return Math.max(0, a.d + t * (b.d - a.d));
}

const pairs = (pts: number[]) => { const o: [number, number][] = []; for (let i = 0; i + 1 < (pts || []).length; i += 2) { o.push([pts[i], pts[i + 1]]); } return o; };
function shapePoints(g: any): [number, number][] {
  if (g?.shape === 'circle' && g.circle) { const { cx, cy, r } = g.circle; return [[cx - r, cy], [cx + r, cy], [cx, cy - r], [cx, cy + r]]; }
  return pairs(g?.points || []);
}

/** Where a finding is from its photo's place (its outline in that photo's normalised coordinates): its values. */
export function valuesFromPlace(p: BladePlace, pts: [number, number][], aspect: number): Record<string, any> | null {
  if (!pts.length) { return null; }
  const ds = pts.map(([x, y]) => distanceAt(p, x, y, aspect));
  const mid = (Math.min(...ds) + Math.max(...ds)) / 2;
  if (p.part === 'tower') {
    return { towerHeight: Math.round(Math.min(250, mid) * 10) / 10, ...(p.facing !== null && p.facing !== undefined ? { towerFacing: Math.round(p.facing) % 360 } : {}) };
  }
  return { blade: p.blade, distanceFromRoot: Math.round(Math.min(150, mid) * 10) / 10, ...(p.bladeSide ? { bladeSide: p.bladeSide } : {}) };
}

/** The photo whose place decides a finding's, and the finding's outline in that photo (0–1), or null. */
async function placeFor(store: Store, f: any, cache: Map<string, Grid[]>): Promise<{ place: BladePlace, pts: [number, number][], aspect: number } | null> {
  const img = f?.imageId ? await store.records.get('images', f.imageId) : null;
  if (!img || img.deleted) { return null; }
  const w = Number(img.mediumFileSize?.width) || 0, h = Number(img.mediumFileSize?.height) || 0;
  if (!w || !h) { return null; }
  const pts = shapePoints(f.geometry);
  if (img.bladePlace) { return { place: img.bladePlace, pts: pts.map(([x, y]) => [x / w, y / h]), aspect: h / w }; }
  if (roleOf(img) !== 'zoom' || !img.folderPath) { return null; }
  if (!cache.has(img.folderPath)) { cache.set(img.folderPath, gridsOf(await store.records.list('images', { projectId: img.projectId, folderPath: img.folderPath }))); }
  const grid = cache.get(img.folderPath)!.find(g => g.zooms.some(z => z.id === img.id));
  if (!grid?.wide.img.bladePlace) { return null; }
  const on = pts.map(([x, y]) => onWide(grid, img.id, x, y)).filter(Boolean) as [number, number][];
  return on.length ? { place: grid.wide.img.bladePlace, pts: on, aspect: grid.wide.h / grid.wide.w } : null;
}

/** A finding's place from its photo written into its values ('photo'); or the photo's values taken off it. */
export async function writePhotoPlace(store: Store, f: any, cache = new Map<string, Grid[]>(), ctx?: { cls: string | null, add: any }): Promise<boolean> {
  if (!f || f.deleted) { return false; }
  const at = await placeFor(store, f, cache);
  const raw = at ? valuesFromPlace(at.place, at.pts, at.aspect) || {} : {};
  let place: Record<string, any>;
  try {
    const c = ctx || await (async () => { const asset = await store.asset(f.assetId); return { cls: classOfAsset(asset), add: await additionsOfAsset(store, asset) }; })();
    place = checkedValues(c.cls, {}, raw, c.add);
  } catch { return false; }
  if (!mergedPlace(f.values, f.valuesFrom, place, 'photo')) { return false; }
  let did = false;
  await store.records.update('findings', f.id, cur => {
    const m = cur && !cur.deleted ? mergedPlace(cur.values, cur.valuesFrom, place, 'photo') : null;
    if (!m) { return null; }
    did = true;
    return m;
  });
  return did;
}

export function zoomGridRoutes(store: Store): Router {
  const r = Router();

  r.get('/v1/inspections/:id/zoom-grids', handler(async (req: any, res) => {
    const project = await projectFor(store, req.params.id, res.locals.uid, false);
    // a client: only findings people stood behind, and no photo held back (client-view.ts, photos.ts)
    const forCaller = await findingFilter(store, res.locals.uid, project);
    const { heldBack } = require('./photos');
    const images = (await store.records.list('images', { projectId: project.id })).filter(i => !i.deleted && !(forCaller && heldBack(i)));
    const bySet = new Map<string, any[]>();
    for (const i of images) { if (i.folderPath) { (bySet.get(i.folderPath) || bySet.set(i.folderPath, []).get(i.folderPath)!).push(i); } }
    const grids = [...bySet.values()].flatMap(gridsOf);
    if (!grids.length) { res.json({ grids: [] }); return; }
    const evidence = new Map((await store.records.list('evidence', { projectId: project.id })).filter(e => e.source?.id).map(e => [e.source.id, e.id] as [string, string]));
    const numbered = liveFindings(await store.listFindings({ projectId: project.id }).catch(() => [])).filter(n => !forCaller || forCaller(n.f));
    const byImage = new Map<string, { f: any, ref: string }[]>();
    for (const n of numbered) { if (n.f.imageId) { (byImage.get(n.f.imageId) || byImage.set(n.f.imageId, []).get(n.f.imageId)!).push(n); } }
    // what the turbine model's placement said each photo looks at (turbine-models.ts: turbine-fit.json)
    const partOf = await modelParts(store, project);
    const link = (u: any) => { const p = pathOf(u); return p ? readLink(p, 2 * 3600) : Promise.resolve(null); };
    const out: any[] = [];
    for (const g of grids) {
      const wide = g.wide;
      const findings: any[] = [];
      for (const { f, ref } of byImage.get(wide.id) || []) {
        const pts = shapePoints(f.geometry).map(([x, y]) => [r4(x / wide.w), r4(y / wide.h)]);
        if (pts.length) { findings.push(findingOut(f, ref, pts, wide.id, evidence)); }
      }
      for (const z of g.zooms) {
        for (const { f, ref } of byImage.get(z.id) || []) {
          const pts = shapePoints(f.geometry).map(([x, y]) => onWide(g, z.id, x, y)).filter(Boolean).map(p => [r4(p![0]), r4(p![1])]);
          if (pts.length) { findings.push(findingOut(f, ref, pts, z.id, evidence)); }
        }
      }
      const parts = g.zooms.map(z => partOf.get(String(z.img.fileName || ''))).filter(Boolean) as string[];
      const part = parts.length ? [...new Set(parts)].sort((a, b) => parts.filter(p => p === b).length - parts.filter(p => p === a).length)[0] : null;
      out.push({
        id: wide.id, dataSet: wide.img.folderPath, takenAt: wide.img.metaData?.DateTimeOriginal || null,
        wide: { imageId: wide.id, evidenceId: evidence.get(wide.id) || null, name: wide.img.fileName || '', w: wide.w, h: wide.h, url: await link(wide.img.mediumFileUrl) },
        zooms: await Promise.all(g.zooms.map(async (z, i) => ({ n: i + 1, imageId: z.id, evidenceId: evidence.get(z.id) || null, name: z.img.fileName || '', quad: z.quad,
          findings: (byImage.get(z.id) || []).length, thumb: await link(z.img.thumbFileUrl || z.img.mediumFileUrl) }))),
        findings, place: wide.img.bladePlace || null, part,
      });
    }
    out.sort((a, b) => String(a.takenAt || a.wide.name).localeCompare(String(b.takenAt || b.wide.name)));
    res.json({ grids: out });
  }));

  // the inspection's photos that are no grid's (a grid is placed by its wide shot), a page at a time, with their places
  r.get('/v1/inspections/:id/blade-photos', handler(async (req: any, res) => {
    const project = await projectFor(store, req.params.id, res.locals.uid, false);
    const images = (await store.records.list('images', { projectId: project.id })).filter(i => !i.deleted && i.mediumFileUrl && Number(i.mediumFileSize?.width) > 0);
    const sets = [...new Set(images.map(i => String(i.folderPath || '')))].filter(Boolean);
    const inGrid = new Set(sets.flatMap(ds => gridsOf(images.filter(i => i.folderPath === ds))).flatMap(g => [g.wide.id, ...g.zooms.map(z => z.id)]));
    const dataSet = String(req.query.dataSet || ''), one = String(req.query.image || '');
    const mine = images.filter(i => (one ? i.id === one : !inGrid.has(i.id)) && (!dataSet || i.folderPath === dataSet))
      .sort((a, b) => String(a.fileName || '').localeCompare(String(b.fileName || '')));
    const offset = Math.max(0, Number(req.query.offset) || 0), size = 48;
    const page = mine.slice(offset, offset + size);
    const evidence = new Map((await store.records.list('evidence', { projectId: project.id })).filter(e => e.source?.id).map(e => [e.source.id, e.id] as [string, string]));
    const numbered = liveFindings(await store.listFindings({ projectId: project.id }).catch(() => []));
    const ofPage = new Set(page.map(i => i.id));
    const link = (u: any) => { const p = pathOf(u); return p ? readLink(p, 2 * 3600) : Promise.resolve(null); };
    res.json({
      total: mine.length, offset, size, dataSets: sets,
      photos: await Promise.all(page.map(async i => {
        const w = Number(i.mediumFileSize.width), h = Number(i.mediumFileSize.height) || Math.round(w * 0.75);
        return { imageId: i.id, evidenceId: evidence.get(i.id) || null, name: i.fileName || '', w, h, dataSet: i.folderPath || null, place: i.bladePlace || null,
                 thumb: await link(i.thumbFileUrl || i.mediumFileUrl), url: await link(i.mediumFileUrl),
                 findings: numbered.filter(n => n.f.imageId === i.id && ofPage.has(i.id)).map(({ f, ref }) =>
                   findingOut(f, ref, shapePoints(f.geometry).map(([x, y]) => [r4(x / w), r4(y / h)]), i.id, evidence)) };
      })),
    });
  }));

  r.put('/v1/images/:id/blade-place', handler(async (req: any, res) => {
    const img = await store.records.get('images', req.params.id);
    if (!img || img.deleted || !img.projectId) { throw fail(404, 'No such photo'); }
    const project = await projectFor(store, img.projectId, res.locals.uid, false);
    if (!(await canEditProject(project, res.locals.uid))) { throw fail(403, 'You can\'t change this inspection'); }
    if (project.sealed) { throw fail(409, `This inspection is sealed (revision ${project.sealed.revision}): its findings can't be placed again`); }
    const place = req.body?.clear === true ? null : placeOf(req.body || {});
    await store.records.update('images', img.id, () => ({ bladePlace: place ? { ...place, by: res.locals.uid, at: store.now() } : null }));
    // its findings, and on a wide shot its grid's zoom shots' findings
    const ids = [img.id];
    if (roleOf(img) === 'wide' && img.folderPath) {
      const g = gridsOf(await store.records.list('images', { projectId: img.projectId, folderPath: img.folderPath })).find(x => x.wide.id === img.id);
      if (g) { ids.push(...g.zooms.map(z => z.id)); }
    }
    const asset = await store.asset(project.assetId);
    const ctx = { cls: classOfAsset(asset), add: await additionsOfAsset(store, asset) };
    const cache = new Map<string, Grid[]>();
    let written = 0;
    for (const id of ids) {
      for (const f of await store.records.list('findings', { projectId: img.projectId, imageId: id })) {
        if (await writePhotoPlace(store, f, cache, ctx)) { written++; }
      }
    }
    res.json({ ok: true, place, written });
  }));

  return r;
}

function findingOut(f: any, ref: string, pts: number[][], imageId: string, evidence: Map<string, string>) {
  return { id: f.id, ref, imageId, evidenceId: f.evidenceId || evidence.get(imageId) || null, severity: typeof f.severity === 'number' ? f.severity : null,
           severityLabel: f.severityLabel || '', defectClass: f.defectClass || f.classKey || '', shape: f.geometry?.shape || 'polygon', points: ([] as number[]).concat(...pts),
           distanceFromRoot: f.values?.distanceFromRoot ?? null, blade: f.values?.blade ?? null };
}

/** Photo name → the part (A, B, C, tower, nacelle) the turbine's placement found it looks at. */
async function modelParts(store: Store, project: any): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const models = (await store.records.list('models', { assetId: project.assetId }))
    .filter(m => !m.deleted && m.kind === 'turbine' && String(m.cameras?.dataSet || '').split('/')[1] === project.id && m.turbine?.fit?.fitPath);
  for (const m of models) {
    try {
      const doc = JSON.parse((await readFile(m.turbine.fit.fitPath)).toString('utf8'));
      for (const p of doc.photos || []) { if (p?.name && p.missDeg < 2 && !out.has(p.name)) { out.set(p.name, p.part); } }
    } catch { /* not readable: no parts */ }
  }
  return out;
}
