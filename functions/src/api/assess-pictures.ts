/**
 * Other pictures of a defect's place (Assess, the evidence source "pictures"; docs/ASSESS.md): every picture of the
 * asset that shows where the defect is, whether anyone marked anything on it or not, from every visit. What a reviewer
 * needs to tell why: a hot spot's module seen in the visual pictures (soiling, shading, broken glass, nothing).
 *
 *   solar  the pictures placed on the plant layout (images/{id}.layout) that show the defect's module, each with the
 *          module's outline in its pixels (ai-regions.ts) and a crop around it; and the wide (visual) twin of each of the
 *          defect's thermal pictures (the same capture by the dual camera: cameras.ts), shown whole when not placed.
 *   wind   the photos whose place on the blade (or tower) a person said (zoom-grids.ts bladePlace marks) that reach the
 *          defect's distance from the root (its height), the spot between the marks boxed and cropped around; and the
 *          photos placed on the turbine's 3D model (each visit's: turbine-models.ts, cameras.json), the defect's place put
 *          on the model (turbine-frame.ts) and projected through each photo's camera: those it lands in, not behind the
 *          tower. A photo that sees the defect's side of the blade (or the tower's facing) first.
 */
import { Store } from './store';
import { fileExists, readFile, readLink, writeFile } from './files';
import { enqueue } from '../work/queue';
import { layoutFile, placed } from '../jobs/plantmodules';
import { layoutToImage, moduleCorners } from '../ai-regions';
import { captureOf, isZoomImage, sameCapture } from '../cameras';
import { bladeSpot, facesCamera, fullSpec, project, towerBetween, towerSpot } from '../turbine-frame';
import { photosOfSets, setsOf } from './reconstructions';
import { visitProjectOf } from './turbine-models';
import { inspectionAccess } from './client-view';

export interface Picture {
  imageId: string, projectId: string | null, date: string, camera: 'visual' | 'thermal' | 'zoom', how: 'placed' | 'model' | 'twin',
  outline: number[] | null, crop: [number, number, number, number] | null, width: number, height: number,
  withFinding: boolean, fileName: string, centred: number,
  /** The crop cut from the original picture (full resolution), when made: a link to it. */
  cropUrl?: string | null,
}

/** Where a picture's crop is kept: by the picture and the box (in its medium copy's pixels). */
const cropPath = (imageId: string, c: [number, number, number, number]) => `assess-crops/${imageId}/${c.join('-')}.jpg`;

/**
 * Each picture's crop from its original, when made (a link); those not made yet asked for in one job (the job worker
 * has the image tools): the page asks again a moment later. Returns whether some are being made.
 */
export async function withCrops(store: Store, pics: Picture[], who: { uid: string, orgId: string, assetId: string, caseId: string }): Promise<boolean> {
  const missing: { imageId: string, crop: [number, number, number, number], width: number }[] = [];
  for (const p of pics) {
    if (!p.crop) { continue; }
    const path = cropPath(p.imageId, p.crop);
    if (await fileExists(path).catch(() => false)) { p.cropUrl = await readLink(path); } else { p.cropUrl = null; missing.push({ imageId: p.imageId, crop: p.crop, width: p.width }); }
  }
  if (missing.length) {
    await enqueue(store, { type: 'crop-pictures', uid: who.uid, orgId: who.orgId, assetId: who.assetId, key: `crop-pictures:${who.caseId}`,
                           title: `Cropping ${missing.length} picture${missing.length === 1 ? '' : 's'} of a defect's place`, input: { items: missing } }).catch(() => null);
  }
  return missing.length > 0;
}

/** The job worker's run: each crop cut from the picture's original (scaled from its medium copy's pixels), at most 640 px. */
export async function makeCrops(store: Store, input: any) {
  const { execFile } = require('child_process'), fs = require('fs'), os = require('os'), nodePath = require('path');
  const run = (cmd: string, args: string[]) => new Promise<void>((res, rej) => execFile(cmd, args, (e: any) => (e ? rej(e) : res())));
  let made = 0;
  for (const it of (Array.isArray(input?.items) ? input.items : []).slice(0, 80)) {
    const im = await store.records.get('images', String(it.imageId || '')).catch(() => null);
    const path = cropPath(it.imageId, it.crop);
    if (!im || await fileExists(path).catch(() => false)) { continue; }
    const src = im.fileUrl || im.rawFileUrl;
    const W = Number(im.originalFileSize?.width) || 0, mw = Number(im.mediumFileSize?.width) || Number(it.width) || 0;
    if (!src || !W || !mw) { continue; }
    const k = W / mw, [x, y, w, h] = it.crop.map((v: number) => Math.round(v * k));
    const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'crop-'));
    try {
      const local = nodePath.join(dir, 'in'), out = nodePath.join(dir, 'out.jpg');
      fs.writeFileSync(local, await readFile(src));
      await run('convert', [local, '-auto-orient', '-crop', `${w}x${h}+${x}+${y}`, '+repage', '-resize', '640x640>', '-quality', '88', `jpg:${out}`]);
      await writeFile(path, fs.readFileSync(out), 'image/jpeg');
      made++;
    } catch (e: any) { console.warn('crop', it.imageId, e?.message || e); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  return { made };
}

const cameraOf = (im: any, set: any): 'visual' | 'thermal' | 'zoom' =>
  isZoomImage(im) ? 'zoom' : set?.dataType === 'thermal' || im?.camera === 'thermal' || captureOf(im?.fileName || '')?.camera === 'thermal' ? 'thermal' : 'visual';

/** A box around an outline, with room around it (four times its size, at least 60 pixels, never past the picture's edges). */
function cropAround(poly: number[], W: number, H: number): [number, number, number, number] {
  const xs = poly.filter((_, i) => i % 2 === 0), ys = poly.filter((_, i) => i % 2 === 1);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const side = Math.max((x1 - x0) * 4, (y1 - y0) * 4, 60);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const w = Math.min(W, side), h = Math.min(H, side);
  return [Math.round(Math.max(0, Math.min(W - w, cx - w / 2))), Math.round(Math.max(0, Math.min(H - h, cy - h / 2))), Math.round(w), Math.round(h)];
}

/** The wide (visual) twin of each of the defect's thermal pictures (the same capture by the dual camera), when not
 *  among the pictures already: shown whole. */
async function addTwins(out: Map<string, Picture>, images: any[], caseImageIds: Set<string>, setOf: (p: string | null) => Promise<any>, dateOf: (im: any) => string) {
  for (const id of caseImageIds) {
    const th = images.find((im: any) => im.id === id);
    const cap = captureOf(th?.fileName || '');
    if (!th || !cap || cap.camera !== 'thermal') { continue; }
    const set = await setOf(th.folderPath || null);
    const twin = images.find((im: any) => im.id !== th.id && !out.has(im.id) && (im.folderPath === th.folderPath || (set?.pairedWith && im.folderPath === set.pairedWith))
      && captureOf(im.fileName || '')?.camera === 'wide' && sameCapture(captureOf(im.fileName || '')!.capture, cap.capture));
    if (twin) {
      out.set(twin.id, { imageId: twin.id, projectId: twin.projectId, date: dateOf(twin), camera: 'visual', how: 'twin', outline: null, crop: null,
                         width: Number(twin.mediumFileSize?.width) || 0, height: Number(twin.mediumFileSize?.height) || 0,
                         withFinding: caseImageIds.has(twin.id), fileName: twin.fileName || '', centred: 1 });
    }
  }
}

/** An asset's pictures (by inspection: older images don't say their asset), their inspections' dates, their data sets. */
async function picturesOfAsset(store: Store, asset: any, uid: string) {
  // only the inspections the person sees (client-view.ts), and for a client no photo held back (photos.ts)
  const access = inspectionAccess(store, uid);
  const { heldBack } = require('./photos');
  const all = (await store.records.list('projects', { assetId: asset.id })).filter((p: any) => !p.deleted);
  const how = new Map(await Promise.all(all.map(async (p: any) => [p.id, await access(p.id)] as [string, string])));
  const projects = new Map(all.filter((p: any) => how.get(p.id) !== 'none').map((p: any) => [p.id, p] as [string, any]));
  const images = (await Promise.all([...projects.keys()].map(pid => store.records.list('images', { projectId: pid }))))
    .flat().filter((im: any) => !im.deleted && im.mediumFileUrl && !(how.get(im.projectId) === 'client' && heldBack(im)));
  const sets = new Map<string, any>();
  const setOf = async (path: string | null) => {
    if (!path) { return null; }
    if (!sets.has(path)) { sets.set(path, await store.dataSet(path).catch(() => null)); }
    return sets.get(path);
  };
  const dateOf = (im: any) => String(projects.get(im.projectId)?.inspectionDate || '').slice(0, 10);
  return { images, setOf, dateOf };
}

/** Wind: the photos whose place on a blade (or the tower) a person said with two marks (zoom-grids.ts bladePlace) that
 *  reach the defect's distance from the root (its height), give or take 3 m: the spot found between the marks, a small
 *  box drawn there and the photo cropped around it; a photo of another side of the blade after those of its side. */
export async function picturesOfTurbinePlace(store: Store, asset: any, place: Record<string, any>, caseImageIds: Set<string>, uid: string): Promise<Picture[]> {
  const onTower = place.blade === undefined && place.towerHeight !== undefined;
  const want = Number(onTower ? place.towerHeight : place.distanceFromRoot);
  if (!Number.isFinite(want)) { return []; }
  const { images, setOf, dateOf } = await picturesOfAsset(store, asset, uid);
  const out = new Map<string, Picture>(), otherSide = new Set<string>();
  for (const im of images) {
    const bp = im.bladePlace;
    const marks = Array.isArray(bp?.marks) ? bp.marks : [];
    if (marks.length < 2) { continue; }
    if (onTower ? bp.part !== 'tower' : (bp.part === 'tower' || bp.blade !== place.blade)) { continue; }
    const [a, b] = marks;
    if (a.d === b.d) { continue; }
    const lo = Math.min(a.d, b.d) - 3, hi = Math.max(a.d, b.d) + 3;
    if (want < lo || want > hi) { continue; }
    const W = Number(im.mediumFileSize?.width) || 0, H = Number(im.mediumFileSize?.height) || 0;
    if (!W || !H) { continue; }
    const t = (want - a.d) / (b.d - a.d);
    const u = (a.x + t * (b.x - a.x)) * W, v = (a.y + t * (b.y - a.y)) * H;
    const perM = Math.hypot((b.x - a.x) * W, (b.y - a.y) * H) / Math.abs(b.d - a.d);
    const half = Math.max(0.75 * perM, 8);
    const poly = [u - half, v - half, u + half, v - half, u + half, v + half, u - half, v + half].map(n => Math.round(n * 10) / 10);
    if (!onTower && bp.bladeSide && place.bladeSide && bp.bladeSide !== place.bladeSide) { otherSide.add(im.id); }
    out.set(im.id, { imageId: im.id, projectId: im.projectId, date: dateOf(im), camera: cameraOf(im, await setOf(im.folderPath || null)), how: 'placed',
                     outline: poly, crop: cropAround(poly, W, H), width: W, height: H, withFinding: caseImageIds.has(im.id), fileName: im.fileName || '',
                     centred: Math.round(Math.hypot((u - W / 2) / (W / 2), (v - H / 2) / (H / 2)) / Math.SQRT2 * 100) / 100 + (otherSide.has(im.id) ? 1 : 0) });
  }
  await placedByModels(store, asset, place, onTower, want, images, out, caseImageIds, setOf, dateOf);
  await addTwins(out, images, caseImageIds, setOf, dateOf);
  const rank = (x: Picture) => (x.camera === 'visual' ? 0 : x.camera === 'zoom' ? 1 : 2) * 2 + (x.how === 'twin' ? 1 : 0);
  return [...out.values()].sort((x, y) => y.date.localeCompare(x.date) || rank(x) - rank(y) || x.centred - y.centred).slice(0, 60);
}

/** cameras.json and fit files read lately (by path: a placing writes new files each time). */
const cameraFiles = new Map<string, any>();
async function camerasFile(path: string) {
  if (!cameraFiles.has(path)) {
    const doc = JSON.parse((await readFile(path)).toString('utf8'));
    cameraFiles.set(path, doc);
    if (cameraFiles.size > 20) { cameraFiles.delete(cameraFiles.keys().next().value as string); }
  }
  return cameraFiles.get(path);
}

/** Wind: the photos placed on the turbine's 3D model (each visit's posed copy) that the defect's place lands in. */
async function placedByModels(store: Store, asset: any, place: Record<string, any>, onTower: boolean, want: number, images: any[], out: Map<string, Picture>,
                              caseImageIds: Set<string>, setOf: (p: string | null) => Promise<any>, dateOf: (im: any) => string) {
  const models = (await store.records.list('models', { assetId: asset.id }).catch(() => [] as any[]))
    .filter((m: any) => !m.deleted && m.kind === 'turbine' && m.cameras?.status === 'ready' && m.cameras?.path && fullSpec(m.turbine?.spec));
  const byId = new Map(images.map((im: any) => [im.id, im] as [string, any]));
  for (const m of models) {
    const projectId = visitProjectOf(m);
    if (!projectId) { continue; }
    const pose = m.turbine?.fit?.pose || {};
    const spec = { ...m.turbine.spec, ...Object.fromEntries(Object.entries(pose).filter(([, v]) => v !== null && v !== undefined)) };
    const spot = onTower ? towerSpot(spec, want, place.towerFacing ?? null) : bladeSpot(spec, String(place.blade), want, place.bladeSide || null);
    if (!spot) { continue; }
    let doc: any;
    try { doc = await camerasFile(m.cameras.path); } catch { continue; }
    const names = new Map((await photosOfSets(store, projectId, setsOf(m.cameras)).catch(() => [] as any[])).map(p => [p.name, p.id] as [string, string]));
    // the photos the fit put on the model (looking at it within 2°, as its quality counts them): not those it missed
    let onModel: Set<string> | null = null;
    if (m.turbine?.fit?.fitPath) {
      try { onModel = new Set(((await camerasFile(m.turbine.fit.fitPath)).photos || []).filter((x: any) => Number(x.missDeg) < 2).map((x: any) => String(x.name))); } catch { /* no fit file: all */ }
    }
    for (const cam of doc?.cameras || []) {
      if (onModel && !onModel.has(cam.image)) { continue; }
      const im = byId.get(names.get(cam.image) || '');
      const ln = doc.lenses?.[cam.lens];
      if (!im || !ln || out.has(im.id)) { continue; }
      const W = Number(im.mediumFileSize?.width) || 0, H = Number(im.mediumFileSize?.height) || 0;
      const p = project(ln, cam, spot.point);
      if (!W || !H || !p || !(ln.width > 0) || !(ln.height > 0)) { continue; }
      const k = W / ln.width, u = p.u * k, v = p.v * k;
      if (u < 0.03 * W || u > 0.97 * W || v < 0.03 * H || v > 0.97 * H) { continue; }
      if (!onTower && towerBetween(spec, cam.position, spot.point)) { continue; }
      // pixels a metre there: a metre under half a percent of the photo's width shows too little to tell anything;
      // under 2 % (a photo of much of the turbine) it is offered after the close ones
      const perM = Number(ln.fx) / p.depth * k;
      if (perM < W / 200) { continue; }
      const half = Math.max((onTower ? 1 : spot.sizeM / 2) * perM, 8);
      const poly = [u - half, v - half, u + half, v - half, u + half, v + half, u - half, v + half].map(n => Math.round(n * 10) / 10);
      const seesSide = facesCamera(spot, cam.position);
      out.set(im.id, { imageId: im.id, projectId: im.projectId, date: dateOf(im), camera: cameraOf(im, await setOf(im.folderPath || null)), how: 'model',
                       outline: poly, crop: cropAround(poly, W, H), width: W, height: H, withFinding: caseImageIds.has(im.id), fileName: im.fileName || '',
                       centred: Math.round(Math.hypot((u - W / 2) / (W / 2), (v - H / 2) / (H / 2)) / Math.SQRT2 * 100) / 100 + (seesSide ? 0 : 1) + (perM < W / 50 ? 0.5 : 0) });
    }
  }
}

/** Solar: the pictures that show a module (its centre in layout coordinates as findings record it: moduleAt). */
export async function picturesOfModule(store: Store, asset: any, at: { x: number, y: number, layoutId: string | null },
                                       caseImageIds: Set<string>, uid: string): Promise<Picture[]> {
  const layouts = await store.records.list('plant_layouts', { assetId: asset.id }).catch(() => [] as any[]);
  const layout = layouts.find((l: any) => l.id === at.layoutId) || layouts.find((l: any) => l.layoutPath && l.status !== 'replaced' && !l.deleted);
  if (!layout?.layoutPath) { return []; }
  const { f } = await layoutFile(layout.layoutPath);
  const mx = at.x - f.origin[0], my = at.y - f.origin[1];
  const { images, setOf, dateOf } = await picturesOfAsset(store, asset, uid);
  const out = new Map<string, Picture>();
  for (const im of images) {
    if (!placed(im) || im.layout.layoutId !== layout.id) { continue; }
    const p = im.layout, W = Number(im.mediumFileSize?.width) || 0, H = Number(im.mediumFileSize?.height) || 0;
    if (!W || !H || !p.w) { continue; }
    const reach = Math.hypot(p.w, p.h) / 2 * p.gsd + Math.hypot(f.moduleSize[0], f.moduleSize[1]);
    if (Math.abs(mx - p.x) > reach || Math.abs(my - p.y) > reach) { continue; }
    const k = W / p.w;
    const px = moduleCorners(f, mx, my, p).map(([x, y]) => layoutToImage(p, x, y, k));
    // the module in view: its centre inside the picture
    const [cu, cv] = layoutToImage(p, mx, my, k);
    if (cu < 0 || cv < 0 || cu > W || cv > H) { continue; }
    const poly = px.flatMap(([u, v]) => [Math.round(u * 10) / 10, Math.round(v * 10) / 10]);
    out.set(im.id, { imageId: im.id, projectId: im.projectId, date: dateOf(im), camera: cameraOf(im, await setOf(im.folderPath || null)), how: 'placed',
                     outline: poly, crop: cropAround(poly, W, H), width: W, height: H, withFinding: caseImageIds.has(im.id), fileName: im.fileName || '',
                     // how far from the picture's centre (0 at the centre, 1 at a corner): the least distorted view first
                     centred: Math.round(Math.hypot((cu - W / 2) / (W / 2), (cv - H / 2) / (H / 2)) / Math.SQRT2 * 100) / 100 });
  }
  await addTwins(out, images, caseImageIds, setOf, dateOf);
  // the latest visit first; in a visit, visual before thermal, those placed before twins, the most centred first
  const rank = (x: Picture) => (x.camera === 'visual' ? 0 : x.camera === 'zoom' ? 1 : 2) * 2 + (x.how === 'placed' ? 0 : 1);
  return [...out.values()].sort((a, b) => b.date.localeCompare(a.date) || rank(a) - rank(b) || a.centred - b.centred).slice(0, 60);
}
