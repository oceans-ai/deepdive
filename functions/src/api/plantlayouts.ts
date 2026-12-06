/**
 * PV plant layouts and images placed on them (layouts.ts describes the records and the flow), written against the
 * store; the platform API serves them.
 *
 *   POST /v1/layouts/:id/analyse        { settings? }   read the drawing (again): a draft to review (the layout service)
 *   POST /v1/layouts/:id/confirm                         the draft becomes the asset's layout
 *   POST /v1/layouts/:id/discard-draft                   back to its confirmed version
 *   POST /v1/layouts/:id/structure      { naming?, import? }   names for reports and tags (plantstructure.ts)
 *   POST /v1/inspections/:id/placement  { dataSetPath }  place a data set's nadir images on the asset's layout
 *   POST /v1/inspections/:id/placement/adjust  { dataSetPath, dx, dy, turn } | { dataSetPath, reset: true }
 *   POST /v1/images/:id/placement       { x, y, heading } | { reset: true }   one image by hand, or back to automatic
 *
 * The layout and thermal services are called with the caller's own token (they check it themselves).
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { assetFor, nameOf, projectFor } from './guards';
import { needModuleOf } from './modules';
import { copyFile } from './files';
import { aiPath } from '../ai-images';
import { captureOf, isZoomImage, sameCapture, thermalSet } from '../cameras';
import { plantStructureRequest, rebuildStructure } from '../plantstructure';
import { LONG_CALL_MS, longCall } from '../http';
import { progressOn, streamedCall } from './streamed';
import { signed } from './services';
import { enqueue, orgOf } from '../work/queue';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const placeUrl = () => process.env.THERMAL_PLACE_URL
  || (process.env.THERMAL_MAP_URL || 'http://localhost:5003/temperature_map/').replace(/temperature_map\/?$/, 'place_on_layout/');
const serviceUrl = () => (process.env.PLANT_LAYOUT_URL || 'http://localhost:5006/').replace(/\/?$/, '/');

async function layoutFor(store: Store, id: string, uid: string, edit: boolean): Promise<Doc> {
  if (!id) { throw fail(400, 'A layout is required'); }
  const layout = await store.records.get('plant_layouts', id);
  if (!layout) { throw fail(404, 'No such layout'); }
  await assetFor(store, layout.assetId, uid, edit);
  return layout;
}

/** An asset's layout in use: the confirmed one not replaced (it may have a draft under review), or null. */
export async function currentLayout(store: Store, assetId: string): Promise<{ id: string, data: any } | null> {
  const d = (await store.records.list('plant_layouts', { assetId })).find(x => x.layoutPath && x.status !== 'replaced' && !x.deleted);
  return d ? { id: d.id, data: d } : null;
}

const MAX_IMAGES = 1500;
// what the service reads from an image's metadata to place its view (services/plant-layout/layout/georef.py image_pose)
const POSE_KEYS = ['GPSLatitude', 'GPSLatitudeRef', 'GPSLongitude', 'GPSLongitudeRef', 'RelativeAltitude', 'FlightYawDegree', 'GimbalYawDegree',
  'GimbalPitchDegree', 'FocalLength', 'FocalLengthIn35mmFormat', 'FOV'];

/** The asset's inspection images with GPS, as the layout service takes them (it reads no records of its own). */
async function imagesWithGps(store: Store, assetId: string): Promise<any[]> {
  const out: any[] = [];
  if (!assetId) { return out; }
  for (const p of (await store.records.list('projects', { assetId })).filter(x => !x.deleted)) {
    for (const im of await store.records.list('images', { projectId: p.id })) {
      if (im.deleted || !im.metaData?.GPSLatitude) { continue; }
      const m = im.metaData, th = im.thermal || {};
      const meta: any = {};
      for (const k of POSE_KEYS) { if (m[k] != null) { meta[k] = m[k]; } }
      out.push({ id: im.id, projectId: p.id, file: im.fileName || '', meta,
                 w: Math.trunc(Number(m.ExifImageWidth || m.ImageWidth || th.width || 0)) || 0,
                 h: Math.trunc(Number(m.ExifImageHeight || m.ImageHeight || th.height || 0)) || 0 });
      if (out.length >= MAX_IMAGES) { return out; }
    }
  }
  return out;
}

/** Queued: the layout's drawing read (work/kinds.ts analyse-layout); the layout says 'queued' until it starts. */
export async function queueAnalyse(store: Store, uid: string, id: string, settings: any) {
  const layout = await layoutFor(store, id, uid, true);
  if (!layout.source?.path) { throw fail(422, 'The drawing has not been uploaded yet'); }
  if (layout.status === 'analysing') { throw fail(409, 'The drawing is being read already'); }
  const asset = await store.records.get('assets', layout.assetId);
  const q = await enqueue(store, { type: 'analyse-layout', uid, orgId: orgOf(asset), assetId: layout.assetId, subject: `plant_layouts/${id}`, key: `analyse:${id}`,
                                   title: `Plant layout: ${layout.source?.fileName || layout.title || 'drawing'}`, input: { layoutId: id, settings: settings || null } });
  if (!q.existing) { await store.records.update('plant_layouts', id, () => ({ status: 'queued', error: null })); }
  return q;
}

/** `again`: from the queue (a run tried again finds the layout still 'analysing' from the first). */
export async function analyseLayout(store: Store, uid: string, authorization: string, id: string, settings: any, again = false) {
  const layout = await layoutFor(store, id, uid, true);
  if (!layout.source?.path) { throw fail(422, 'The drawing has not been uploaded yet'); }
  if (layout.status === 'analysing' && !again) { throw fail(409, 'The drawing is being read already'); }
  const [images, asset] = await Promise.all([imagesWithGps(store, layout.assetId), store.records.get('assets', layout.assetId)]);
  await store.records.update('plant_layouts', id, () => ({ status: 'analysing', error: null }));
  const failed = (error: string) => store.records.update('plant_layouts', id, () => ({ status: 'failed', error })).catch(() => null);
  const call = await signed(
    { layoutId: id, layout: { assetId: layout.assetId, source: layout.source, extractPath: layout.extractPath || null, settings: layout.settings || null },
      settings: settings || null, images, asset: { latitude: asset?.latitude ?? null, longitude: asset?.longitude ?? null } }, authorization);
  const r = await axios.post(`${serviceUrl()}analyse/`, call.data,
    { headers: call.headers, timeout: LONG_CALL_MS, maxBodyLength: Infinity, maxContentLength: Infinity, ...longCall })
    .catch(async (e: any) => {
      const unreadable = e?.response?.status === 422;
      const message = e?.response?.data?.data?.message;
      await failed(unreadable && message ? message : 'The drawing could not be read');
      throw fail(unreadable ? 422 : 502, message || 'The layout service could not read the drawing');
    });
  const d = r.data || {};
  await store.records.update('plant_layouts', id, () => ({ status: 'review', analysis: d.analysis, settings: d.settings || {}, analysedAt: store.now(),
                                                            extractPath: d.extractPath || null }));
  return { success: true, summary: d.analysis?.summary };
}

export async function confirmLayout(store: Store, uid: string, id: string): Promise<{ version: number, path: string }> {
  const layout = await layoutFor(store, id, uid, true);
  const a = layout.analysis;
  if (layout.status !== 'review' || !a?.draftPath) { throw fail(422, 'There is no draft to confirm: read the drawing first'); }
  if (!a.crs?.geo) { throw fail(422, 'Say where the drawing is first (its coordinate system, or control points)'); }
  const version = (Number(layout.version) || 0) + 1;
  const path = `plant-layouts/${id}/v${version}.json`;
  await copyFile(a.draftPath, path);
  const user = (await store.user(uid)) || {};
  const s = a.summary || {};
  let confirmed = false;
  await store.records.update('plant_layouts', id, cur => {
    if (cur.status !== 'review' || (Number(cur.version) || 0) + 1 !== version) { return null; }      // confirmed meanwhile
    confirmed = true;
    return {
      status: 'ready', version, layoutPath: path, confirmedAt: store.now(), confirmedBy: uid, confirmedByName: nameOf(user),
      current: { modules: s.modules || 0, rows: s.rows || 0, stations: s.stations || 0, pattern: s.pattern || null, moduleSize: a.moduleSize || null,
                 geo: a.crs.geo, settings: layout.settings || {} },
    };
  });
  if (!confirmed) { throw fail(409, 'This draft was confirmed a moment ago'); }
  // one layout per asset: an earlier one is kept, marked replaced
  for (const d of (await store.records.list('plant_layouts', { assetId: layout.assetId, status: 'ready' })).filter(d => d.id !== id)) {
    await store.records.update('plant_layouts', d.id, () => ({ status: 'replaced', replacedBy: id }));
  }
  // its structure and tags (plantstructure.ts): named by its rule, from the spreadsheet already read for it
  await rebuildStructure(store, id).catch(e => console.error('confirmPlantLayout: structure', e?.message || e));
  return { version, path };
}

export async function discardDraft(store: Store, uid: string, id: string): Promise<{ version: number }> {
  const layout = await layoutFor(store, id, uid, true);
  if (!layout.layoutPath) { throw fail(422, 'This layout has not been confirmed: upload another file instead'); }
  await store.records.update('plant_layouts', id, cur => ({ status: 'ready', settings: cur.current?.settings || {}, error: null }));
  return { version: layout.version };
}

const dataSetIn = (projectId: string, path: string) => {
  if (!path.startsWith(`projects/${projectId}/folders/`) || path.split('/').length !== 4) { throw fail(400, 'A data set of the inspection is required'); }
};

/**
 * Place a data set's images on the layout (services/thermal/utils/layout_place.py): each nadir image from its GPS and
 * heading, fitted to the modules seen in its temperatures (or its pixels), with one GPS correction per flight; a dual
 * camera's thermal images start from their visual twins. Images placed by hand on the same layout version are kept.
 */
export async function placeImagesOf(store: Store, projectId: string, path: string, project: any, layout: { id: string, data: any }, uid: string, authorization: string)
    : Promise<{ layoutId: string, version: number, summary: any }> {
  const db = store.records;
  const docs = (await db.list('images', { projectId, folderPath: path }))
    .filter(d => !d.deleted && !d.parentImgId && !d.videoId && !isZoomImage(d as any));        // not snapshots, video frames or zoom close-ups
  const keep = (d: Doc) => d.layout?.method === 'manual' && d.layout?.layoutId === layout.id && d.layout?.version === layout.data.version;
  const todo = docs.filter(d => !keep(d));
  if (!docs.length) { throw fail(422, 'This data set has no images'); }
  const META = ['GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef', 'GimbalPitchDegree', 'GimbalYawDegree', 'FlightYawDegree',
                'RelativeAltitude', 'FocalLength', 'FocalLengthIn35mmFormat', 'FOV', 'DateTimeOriginal', 'CreateDate'];
  const set = (await store.dataSet(path)) || {} as any;
  const isThermal = thermalSet(set, project);
  // a dual camera's thermal images start from their visual twins (the same capture) placed on this layout
  const twins: { capture: string, placement: any }[] = [];
  if (isThermal && set.pairedWith) {
    for (const o of await db.list('images', { projectId, folderPath: set.pairedWith })) {
      const c = o.capture ? { capture: o.capture, camera: o.camera } : captureOf(o.fileName);
      if (!o.deleted && c && c.camera === 'wide' && o.layout?.layoutId === layout.id && o.layout?.version === layout.data.version) {
        const l = o.layout;
        twins.push({ capture: c.capture, placement: { id: o.id, x: l.x, y: l.y, heading: l.heading, method: l.method, confidence: l.confidence || null } });
      }
    }
  }
  const images = todo.map(im => {
    const m = im.metaData || {}, t = im.thermal || {};
    const cap = im.capture ? { capture: im.capture, camera: im.camera } : captureOf(im.fileName);
    const camera = cap?.camera || (isThermal ? 'thermal' : 'wide');
    const visual = camera !== 'thermal';
    const meta: any = {};
    META.forEach(k => { if (m[k] !== undefined && m[k] !== null) { meta[k] = m[k]; } });
    const own = { width: Number(m.ExifImageWidth || m.ImageWidth || im.mediumFileSize?.width || 0), height: Number(m.ExifImageHeight || m.ImageHeight || im.mediumFileSize?.height || 0) };
    // modules are found in a thermal image's temperatures, in a visual image's pixels (its original, when it holds
    // more than the medium copy: processing is always on the originals; the engine works at a size of its own)
    const surface = t.mapPath ? { surface: 'thermal', mapPath: t.mapPath, mapWidth: Number(t.width), mapHeight: Number(t.height),
                                  width: Number(t.width) || own.width, height: Number(t.height) || own.height }
      : (visual && !t.width && aiPath(im).path) ? { surface: 'rgb', imageUrl: aiPath(im).path, ...own }
      : { surface: null, ...own };
    const twin = camera === 'thermal' && cap?.capture ? twins.find(x => sameCapture(x.capture, cap.capture))?.placement : null;
    return { id: im.id, metaData: meta, takenAt: String(m.DateTimeOriginal || m.CreateDate || im.fileName || ''), ...surface,
             camera, ...(cap?.capture ? { capture: cap.capture } : {}), ...(twin ? { twin } : {}) };
  });
  let r: any = { data: { images: {}, flights: [], summary: { images: 0 } } };
  const adjust = set.placement?.adjust || null;
  if (images.length) {
    r = await streamedCall(placeUrl(), { layoutPath: layout.data.layoutPath, images, adjust }, authorization, progressOn(store, path))
      .catch((e: any) => {
        console.error('placeDataSet: thermal service', e?.code || '', e?.response?.status || '', e?.message || e);
        throw fail(e?.response?.status === 422 ? 422 : 502, e?.response?.data?.data?.message || 'The thermal service could not place the images');
      });
  }
  const user = (await store.user(uid)) || {};
  const base = { layoutId: layout.id, version: layout.data.version, at: store.now(), by: 'auto' };
  for (let i = 0; i < todo.length; i += 400) {
    const part = todo.slice(i, i + 400);
    await db.transaction(async tx => {
      part.forEach(d => tx.update('images', d.id, { layout: { ...base, ...(r.data.images?.[d.id] || { method: 'none', reason: 'not placed' }) } }));
    });
  }
  const summary = { ...(r.data.summary || {}), manual: docs.length - todo.length };
  await store.updateDataSet(path, { placement: { ...(set.placement || {}), layoutId: layout.id, version: layout.data.version, summary, flights: r.data.flights || [], adjust,
    at: store.now(), by: uid, byName: nameOf(user) } });
  return { layoutId: layout.id, version: layout.data.version, summary };
}

/** Queued: a data set placed on the plant layout (work/kinds.ts place-data-set). */
export async function queuePlacement(store: Store, uid: string, projectId: string, path: string) {
  dataSetIn(projectId, path);
  const project = await projectFor(store, projectId, uid, true);
  if (project.assetId) { await needModuleOf(store, project.assetId, 'plant-layout'); }
  const layout = project.assetId ? await currentLayout(store, project.assetId) : null;
  if (!layout) { throw fail(422, 'The asset has no confirmed plant layout: add one under References → 2D drawings'); }
  const set = await store.dataSet(path);
  if (!set) { throw fail(404, 'This data set has been removed'); }
  return enqueue(store, { type: 'place-data-set', uid, orgId: orgOf(project), projectId, assetId: project.assetId || null, subject: path,
                          key: `place:${path}`, title: `Placing ${set.name || 'a data set'} on the layout`, input: { projectId, path } });
}

export async function placeDataSet(store: Store, uid: string, authorization: string, projectId: string, path: string) {
  dataSetIn(projectId, path);
  const project = await projectFor(store, projectId, uid, true);
  if (project.assetId) { await needModuleOf(store, project.assetId, 'plant-layout'); }
  const layout = project.assetId ? await currentLayout(store, project.assetId) : null;
  if (!layout) { throw fail(422, 'The asset has no confirmed plant layout: add one under References → 2D drawings'); }
  return placeImagesOf(store, projectId, path, project, layout, uid, authorization);
}

export async function adjustDataSet(store: Store, uid: string, authorization: string, projectId: string, path: string, body: any) {
  dataSetIn(projectId, path);
  const project = await projectFor(store, projectId, uid, true);
  const layout = project.assetId ? await currentLayout(store, project.assetId) : null;
  if (!layout) { throw fail(422, 'The asset has no confirmed plant layout'); }
  const set = (await store.dataSet(path)) || {} as any;
  const was = set.placement?.adjust || { dx: 0, dy: 0, turn: 0 };
  const num = (v: any) => Number.isFinite(Number(v)) ? Number(v) : 0;
  const adjust = body?.reset ? null : { dx: was.dx + num(body?.dx), dy: was.dy + num(body?.dy), turn: was.turn + num(body?.turn) };
  if (adjust && (Math.hypot(adjust.dx, adjust.dy) > 50 || Math.abs(adjust.turn) > 20)) { throw fail(422, 'That moves the images more than 50 m or turns them more than 20°'); }
  await store.updateDataSet(path, { placement: { ...(set.placement || {}), adjust } });
  const r = await placeImagesOf(store, projectId, path, project, layout, uid, authorization);
  return { ...r, adjust };
}

export async function placeImage(store: Store, uid: string, imageId: string, body: any) {
  const im = await store.records.get('images', String(imageId || '-'));
  if (!im || im.deleted) { throw fail(404, 'No such image'); }
  await projectFor(store, im.projectId, uid, true);
  const was = im.layout;
  if (!was?.layoutId || was.method === 'none') { throw fail(422, 'Place the data set on the layout first'); }
  if (body?.reset) {
    if (!was.auto) { throw fail(422, 'This image was not moved by hand'); }
    await store.records.update('images', im.id, () => ({ layout: { ...was.auto, at: store.now() } }));
    return { layout: was.auto };
  }
  const x = Number(body?.x), y = Number(body?.y), heading = Number(body?.heading);
  if (![x, y, heading].every(Number.isFinite)) { throw fail(400, 'x, y and heading are required'); }
  if (Math.hypot(x - was.x, y - was.y) > 25) { throw fail(422, 'That is more than 25 m from where the image was placed'); }
  const user = (await store.user(uid)) || {};
  const auto = was.method === 'manual' ? was.auto : (({ at, ...rest }: any) => rest)(was);
  const layout = { ...was, x, y, heading, method: 'manual', confidence: 'high', reason: null, auto: auto || null, by: uid, byName: nameOf(user), at: store.now() };
  await store.records.update('images', im.id, () => ({ layout }));
  return { layout: { ...layout, at: null } };
}

export function plantLayoutRoutes(store: Store): { layouts: Router, inspections: Router, images: Router } {
  const layouts = Router(), inspections = Router(), images = Router();
  const auth = (req: any) => String(req.headers.authorization || '');
  // queued (the work queue): the layout's record, or the task, says when it's done
  layouts.post('/:id/analyse', handler(async (req, res) => { res.json(await queueAnalyse(store, res.locals.uid, req.params.id, req.body?.settings)); }));
  layouts.post('/:id/confirm', handler(async (req, res) => { res.json(await confirmLayout(store, res.locals.uid, req.params.id)); }));
  layouts.post('/:id/discard-draft', handler(async (req, res) => { res.json(await discardDraft(store, res.locals.uid, req.params.id)); }));
  layouts.post('/:id/structure', handler(async (req, res) => { res.json(await plantStructureRequest(store, res.locals.uid, req.params.id, req.body || {})); }));
  inspections.post('/:id/placement', handler(async (req, res) => { res.json(await queuePlacement(store, res.locals.uid, req.params.id, String(req.body?.dataSetPath || ''))); }));
  inspections.post('/:id/placement/adjust', handler(async (req, res) => {
    res.json(await adjustDataSet(store, res.locals.uid, auth(req), req.params.id, String(req.body?.dataSetPath || ''), req.body || {}));
  }));
  images.post('/:id/placement', handler(async (req, res) => { res.json(await placeImage(store, res.locals.uid, req.params.id, req.body || {})); }));
  return { layouts, inspections, images };
}
