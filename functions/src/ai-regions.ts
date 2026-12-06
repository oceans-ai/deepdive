/**
 * Where AI looks in an image (the AI plan, F4a part 2e; the user, 2026-11-18): only the parts that match the asset's
 * components, not the whole image, for every kind of asset; detection and training alike.
 *
 *   plan    an image placed on its plant's layout (images.layout: services/thermal/utils/layout_place.py): the
 *           layout's modules seen in it, as outlines in the image's medium-copy pixels (the same projection Review
 *           draws: models/plant-layout.ts layoutToImage, placedModuleCorners; the lens's distortion k1 and the
 *           share of a module's width seen, wf, included)
 *   model   a 3D model's components seen from each photo's camera (api/model-regions.ts, the photogrammetry service's
 *           model_regions.py): a turbine's blades, hub, nacelle and tower; any other model as a whole
 *
 * An image that isn't placed is looked at whole (`regions` null) and the run says how many were. An image placed
 * with no module in view has nothing of the asset to look at (`regions` []).
 */
import { Store } from './api/store';
import { layoutFile, placed } from './jobs/plantmodules';
import { readFile } from './api/files';

export interface Regions { source: 'plan' | 'model' | null, regions: number[][] | null, parts?: Record<string, number[][]> }

/** A layout point (metres from origin) → pixel of the image at `scale` times its placed size, with the lens's distortion. */
export function layoutToImage(p: any, x: number, y: number, scale = 1): [number, number] {
  const t = p.heading * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), dx = x - p.x, dy = y - p.y;
  let u = (dx * c - dy * s) / p.gsd, v = -(dx * s + dy * c) / p.gsd;
  if (p.k1) { const f = 1 + p.k1 * (u * u + v * v) / ((p.w / 2) ** 2 + (p.h / 2) ** 2); u *= f; v *= f; }
  return [(p.w / 2 + u) * scale, (p.h / 2 + v) * scale];
}

/** A module's corners (layout metres) as seen on a placed image: narrowed across the row to the share of its width seen. */
export function moduleCorners(f: any, x: number, y: number, p: any): [number, number][] {
  const a = f.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const hl = f.moduleSize[0] / 2, hs = f.moduleSize[1] / 2;
  const cs = [[-hl, -hs], [hl, -hs], [hl, hs], [-hl, hs]].map(([u, v]) => [x + u * c - v * s, y + u * s + v * c] as [number, number]);
  const wf = p.wf ?? 1, ac = p.across;
  if (wf >= 1 || !Array.isArray(ac)) { return cs; }
  return cs.map(([cx, cy]) => {
    const o = (cx - x) * ac[0] + (cy - y) * ac[1];
    return [cx - o * (1 - wf) * ac[0], cy - o * (1 - wf) * ac[1]] as [number, number];
  });
}

/** The layout's modules seen in a placed image: their outlines in its medium copy's pixels ([] when none is in view). */
export async function planRegions(store: Store, image: any): Promise<number[][] | null> {
  if (!placed(image)) { return null; }
  const p = image.layout;
  const W = Number(image.mediumFileSize?.width) || 0, H = Number(image.mediumFileSize?.height) || 0;
  if (!W || !H || !p.w) { return null; }
  const layout = await store.records.get('plant_layouts', p.layoutId);
  if (!layout?.layoutPath) { return null; }
  const { f } = await layoutFile(layout.layoutPath);
  const k = W / p.w;
  const reach = Math.hypot(p.w, p.h) / 2 * p.gsd + Math.hypot(f.moduleSize[0], f.moduleSize[1]);
  const out: number[][] = [];
  for (const m of f.modules) {
    if (Math.abs(m[3] - p.x) > reach || Math.abs(m[4] - p.y) > reach) { continue; }
    const px = moduleCorners(f, m[3], m[4], p).map(([x, y]) => layoutToImage(p, x, y, k));
    // in view: some of it inside the image
    if (px.every(([u]) => u < 0) || px.every(([u]) => u > W) || px.every(([, v]) => v < 0) || px.every(([, v]) => v > H)) { continue; }
    out.push(px.flatMap(([u, v]) => [Math.round(u * 10) / 10, Math.round(v * 10) / 10]));
  }
  return out;
}

/** The layout's modules wholly in a placed image, with their ids: { id, poly } in its medium copy's pixels (the checker's
 *  candidates on solar visual images: api/ai-checkers.ts). */
export async function planModules(store: Store, image: any): Promise<{ id: string, poly: number[] }[] | null> {
  if (!placed(image)) { return null; }
  const p = image.layout;
  const W = Number(image.mediumFileSize?.width) || 0, H = Number(image.mediumFileSize?.height) || 0;
  if (!W || !H || !p.w) { return null; }
  const layout = await store.records.get('plant_layouts', p.layoutId);
  if (!layout?.layoutPath) { return null; }
  const { f } = await layoutFile(layout.layoutPath);
  const k = W / p.w;
  const reach = Math.hypot(p.w, p.h) / 2 * p.gsd + Math.hypot(f.moduleSize[0], f.moduleSize[1]);
  const out: { id: string, poly: number[] }[] = [];
  for (const m of f.modules) {
    if (Math.abs(m[3] - p.x) > reach || Math.abs(m[4] - p.y) > reach) { continue; }
    const px = moduleCorners(f, m[3], m[4], p).map(([x, y]) => layoutToImage(p, x, y, k));
    if (px.some(([u, v]) => u < 1 || v < 1 || u > W - 1 || v > H - 1)) { continue; }
    out.push({ id: String(m[0]), poly: px.flatMap(([u, v]) => [Math.round(u * 10) / 10, Math.round(v * 10) / 10]) });
  }
  return out;
}

/** Regions files by path and when written, the last few kept. */
const regionFiles = new Map<string, Promise<any>>();
function regionsFile(path: string, at: any): Promise<any> {
  const key = `${path}|${at?.$time ?? at?.seconds ?? at ?? ''}`;
  if (!regionFiles.has(key)) {
    if (regionFiles.size >= 4) { regionFiles.delete(regionFiles.keys().next().value as string); }
    regionFiles.set(key, readFile(path).then(b => JSON.parse(b.toString())).catch(() => { regionFiles.delete(key); return null; }));
  }
  return regionFiles.get(key)!;
}

/** The asset's 3D models' parts seen in a photo (their cameras placed it): { parts } ({} when none is in view), or null. */
export async function modelRegions(store: Store, image: any): Promise<{ parts: Record<string, number[][]> } | null> {
  let assetId = image?.assetId || null;
  if (!assetId && image?.projectId) { assetId = (await store.records.get('projects', image.projectId).catch(() => null))?.assetId || null; }
  if (!assetId) { return null; }
  const models = (await store.records.list('models', { assetId })).filter((m: any) => !m.deleted && m.regions3d?.status === 'ready' && m.regions3d.path);
  // a model of the asset's components (a turbine's blades, hub, nacelle, tower) places a photo better than a whole
  // mesh: a photogrammetry model holds the ground, trees and fences around the asset too, and its regions would let
  // them all be looked at. A photo a components model places is looked at on those components only (none in view: not
  // at all); a whole mesh only for photos no components model places.
  const byKind: { parts: Record<string, number[][]> | null, whole: Record<string, number[][]> | null } = { parts: null, whole: null };
  for (const m of models) {
    const f = await regionsFile(m.regions3d.path, m.regions3d.finishedAt);
    const e = f?.images?.[image.id];
    if (!e) { continue; }
    const kind = m.kind === 'turbine' && m.turbine?.spec ? 'parts' : 'whole';
    const found = byKind[kind] = byKind[kind] || {};
    for (const [name, rects] of Object.entries(e.parts || {})) { found[name] = [...(found[name] || []), ...(rects as number[][])]; }
  }
  const found = byKind.parts || byKind.whole;
  return found ? { parts: found } : null;
}

/** Where AI looks in an image: the asset's components in view (the plan's, else a 3D model's), or the whole image
 *  (null) when nothing places it. */
export async function regionsOf(store: Store, image: any): Promise<Regions> {
  const plan = await planRegions(store, image).catch(() => null);
  if (plan) { return { source: 'plan', regions: plan }; }
  const model = await modelRegions(store, image).catch(() => null);
  if (model) { return { source: 'model', regions: Object.values(model.parts).flat(), parts: model.parts }; }
  return { source: null, regions: null };
}

function pointIn(poly: number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) { inside = !inside; }
  }
  return inside;
}

function distToEdges(poly: number[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const ax = poly[j], ay = poly[j + 1], bx = poly[i], by = poly[i + 1];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}

/** Whether a detection (its outline's points) is on the asset: its box's centre inside a region, or within `margin`
 *  pixels of one (the placement's error). */
export function onRegions(points: number[], regions: number[][], margin: number): boolean {
  const xs = points.filter((_, i) => i % 2 === 0), ys = points.filter((_, i) => i % 2 === 1);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return regions.some(r => r.length >= 6 && (pointIn(r, cx, cy) || distToEdges(r, cx, cy) <= margin));
}

/** The allowance for a placement's error: 1.5 % of the image's diagonal. */
export const marginOf = (w: number, h: number) => 0.015 * Math.hypot(w || 0, h || 0);
