/**
 * 3D models built from an inspection's photos (photogrammetry, the plan's step C). services/photogrammetry does the
 * work (OpenDroneMap behind its own engine contract) and reads and writes no records; this API checks who may, sends
 * the job what it needs and writes what is reported.
 *
 *   POST /v1/inspections/:id/reconstructions    { dataSet | dataSets: [paths] | all: true, title?, preset?, capture?,
 *        groundControl? }   { modelId, taskId,
 *        position, groundControl? }   a model built from a data set's photos (its JPEG and TIFF images): those who
 *        may change the inspection, with 3D models on for its asset's kind. groundControl {fileName, text, crs?}:
 *        points surveyed on the ground and marked on the photos (ODM's gcp_list.txt or a table: ../ground-control.ts),
 *        read before queuing (a file that can't be used is refused with why), stored with the model
 *        (models-source/{id}/ground-control/gcp_list.txt, the build's photo names) and sent with the job
 *   GET  /v1/models/:id/reconstruction/files/:name   a link to one of its outputs (cameras, orthophoto, report,
 *        pointCloud): those who can see the asset
 *   POST /v1/models/:id/reconstruction/report   { jobId, token, status, ... }   the service reports a job (its token)
 *
 * The model's record (models/{id}, pipeline v2, projectId: the inspection) carries
 *   reconstruction {status: queued|processing|ready|failed, engine, preset, capture, dataSet, imageCount, step,
 *                   percent, quality, cameras: {path, count, frame}, files: {name: {path, sizeMB}}, view (a structure's
 *                   first view: a direction in the mesh's frame), error, taskId,
 *                   jobId, reportHash, queuedAt, startedAt, finishedAt}
 * and, once built, its source (the textured mesh, zipped), which the tiler then tiles as any uploaded model
 * (models.ts startTiling), so it shows in the viewer like the others.
 *
 * A thermal data set builds a thermal model (its photos' own colours as the texture). Dual cameras often write their
 * position only on the visual image (senseFly's Duet T), so for a thermal data set paired with a visual one each
 * photo's visual twin goes with the job (`positions`) and the service places photos without GPS where their twin was.
 *
 * Several data sets (2026-11-17: each upload makes its own): `dataSets`, or `all` the inspection's data sets of the
 * first one's kind (visual, or thermal; the two don't mix in one model). Their photos go to the engine together, named
 * uniquely across the sets in the same order every time (findings are placed through those names: model-findings.ts).
 * The model keeps `reconstruction.dataSets` (and `dataSet`, the first, as before).
 *
 * Queued (the work queue, work/kinds.ts reconstruct, heavy): the runner starts it (reconstructModel), which holds
 * its place until the service reports it ready or failed, then queues the tiling.
 */
import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { apiBase, handler } from './http';
import { assetFor, projectFor } from './guards';
import { signed } from './services';
import { enqueue, orgOf } from '../work/queue';
import { needModule } from './modules';
import { pathOf, readLink, writeFile } from './files';
import { GroundControlError, gcpListText, readGroundControl } from '../ground-control';
import { startTiling } from './models';
import { MESH_Z_UP_AXIS } from '../mesh-axes';
import { captureOf, sameCapture } from '../cameras';
import { TAKEN_BACK, type WorkContext } from '../work/runner';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const serviceUrl = () => (process.env.PHOTOGRAMMETRY_URL || '').replace(/\/$/, '');
export const PRESETS = ['fast', 'standard', 'high'];
export const CAPTURES = ['nadir', 'structure'];
const MIN_IMAGES = 5, MAX_IMAGES = 3000;
const PHOTO = /\.(jpe?g|tiff?)$/i;
const STATUSES = ['processing', 'ready', 'failed'];
const FILES = ['cameras', 'orthophoto', 'report', 'pointCloud'];

/** A data set's photos the engine can take: their stored paths, with names unique in the job. */
export async function photosOf(store: Store, projectId: string, dataSet: string, seen = new Set<string>())
  : Promise<{ path: string, name: string, original: string, id: string, medium: number | null, mediumPath: string | null, folder: string }[]> {
  const items = (await store.records.list('images', { projectId, folderPath: dataSet })).filter(i => i.deleted !== true);
  const out: { path: string, name: string, original: string, id: string, medium: number | null, mediumPath: string | null, folder: string }[] = [];
  for (const i of items) {
    const path = pathOf(i.fileUrl);
    const name0 = String(i.fileName || path?.split('/').pop() || '');
    if (!path || !PHOTO.test(name0)) { continue; }
    let name = name0.replace(/[^A-Za-z0-9._-]/g, '_').slice(-120), n = 1;
    while (seen.has(name.toLowerCase())) { name = name0.replace(/(\.[^.]+)$/, `_${++n}$1`).replace(/[^A-Za-z0-9._-]/g, '_'); }
    seen.add(name.toLowerCase());
    out.push({ path, name, original: name0, id: i.id, medium: Number(i.mediumFileSize?.width) || null, mediumPath: pathOf(i.mediumFileUrl) || null, folder: dataSet });
  }
  return out;
}

/** The photos of several data sets, in their order, named uniquely across them (the same names every time). */
export async function photosOfSets(store: Store, projectId: string, sets: string[]) {
  const seen = new Set<string>();
  const out: Awaited<ReturnType<typeof photosOf>> = [];
  for (const s of sets) { out.push(...await photosOf(store, projectId, s, seen)); }
  return out;
}

/** The data sets a model was built from (or its cameras matched to): several, else the one. */
export function setsOf(r: any): string[] {
  return Array.isArray(r?.dataSets) && r.dataSets.length ? r.dataSets.map(String) : r?.dataSet ? [String(r.dataSet)] : [];
}

const kindOfSet = (set: any) => set?.dataType === 'thermal' ? 'thermal' : 'visual';

/** A photo's capture: its name without the camera and extension (a visual twin named plainly is its own capture). */
const captureName = (name: string) => captureOf(name)?.capture || name.replace(/\.[^.]+$/, '').toUpperCase();

/** For a thermal data set paired with a visual one: each thermal photo's visual twin, [{name, path}] (name: the
 *  thermal photo's name in the job, path: its twin's stored file), for photos the thermal camera didn't place. */
async function twinsOf(store: Store, projectId: string, set: any, photos: { path: string, name: string }[]) {
  if (!set?.pairedWith) { return []; }
  const visual: { path: string, name: string }[] = await photosOf(store, projectId, String(set.pairedWith)).catch(() => []);
  const byCapture = new Map<string, string>(visual.map(v => [captureName(v.name), v.path] as [string, string]));
  const out: { name: string, path: string }[] = [];
  for (const p of photos) {
    const c = captureName(p.name);
    const path = byCapture.get(c) || visual.find(v => sameCapture(captureName(v.name), c))?.path;
    if (path) { out.push({ name: p.name, path }); }
  }
  return out;
}

/** The data sets asked for (one, several, or all of the first one's kind) and their photos, checked. */
async function setsAskedFor(store: Store, uid: string, projectId: string, b: any) {
  const project = await projectFor(store, projectId, uid, true);
  if (!project.assetId) { throw fail(400, 'This inspection is not part of an asset'); }
  const asset = await assetFor(store, project.assetId, uid, false);
  await needModule(store, asset, 'model-3d');
  // which data sets: one, several, or all of the first one's kind
  const asked: string[] = Array.isArray(b?.dataSets) ? b.dataSets.map(String) : b?.dataSet ? [String(b.dataSet)] : [];
  if (b?.all !== true && !asked.length) { throw fail(400, 'Which data set (its path), or which data sets'); }
  if (asked.length > 50) { throw fail(400, 'At most 50 data sets in one model'); }
  for (const p of asked) {
    if (!p.startsWith(`projects/${projectId}/folders/`) || p.includes('..') || p.length > 1000) { throw fail(400, 'Which data set (its path)'); }
  }
  const PHOTO_TYPES = ['rgb', 'thermal', 'other'];
  const sets: { path: string, set: any }[] = [];
  for (const p of [...new Set(asked)]) {
    const set = await store.dataSet(p).catch(() => null);
    if (!set) { throw fail(404, 'No such data set'); }
    if (set.dataType && !PHOTO_TYPES.includes(set.dataType)) { throw fail(400, 'A 3D model is built from data sets of visual or thermal photos'); }
    sets.push({ path: p, set });
  }
  if (b?.all === true) {
    const kind = sets.length ? kindOfSet(sets[0].set) : (b?.camera === 'thermal' ? 'thermal' : 'visual');
    const all = (await store.records.list('datasets' as any, { projectId })).filter((d: any) => !d.deleted && !d.deletedBy && (!d.dataType || PHOTO_TYPES.includes(d.dataType)) && kindOfSet(d) === kind);
    for (const d of all.sort((x: any, y: any) => String(x.id).localeCompare(String(y.id)))) {
      if (!sets.some(s => s.path === d.id)) { sets.push({ path: d.id, set: d }); }
    }
    if (!sets.length) { throw fail(400, 'This inspection has no data set of photos'); }
  }
  if (new Set(sets.map(s => kindOfSet(s.set))).size > 1) { throw fail(400, 'Visual and thermal photos can\'t be built into one model: choose data sets of one kind'); }
  const set = sets[0].set, dataSet = sets[0].path, dataSets = sets.map(s => s.path);
  const photos = await photosOfSets(store, projectId, dataSets);
  const what = dataSets.length > 1 ? `these ${dataSets.length} data sets have` : 'this data set has';
  if (photos.length < MIN_IMAGES) { throw fail(400, `At least ${MIN_IMAGES} photos are needed (${what} ${photos.length})`); }
  if (photos.length > MAX_IMAGES) { throw fail(400, `At most ${MAX_IMAGES} photos at a time (${what} ${photos.length})`); }
  return { project, asset, set, dataSet, dataSets, photos };
}

/** A sample of the photos looked at before a build: is a decent model likely? (services/photogrammetry/assess.py) */
export async function assessPhotos(store: Store, uid: string, projectId: string, b: any) {
  const { set, dataSets, photos } = await setsAskedFor(store, uid, projectId, b);
  if (!serviceUrl()) { throw fail(422, 'Photogrammetry is not set up on this installation (PHOTOGRAMMETRY_URL)'); }
  // the originals (the user, 2026-11-19: processing is always on the originals; assess.py looks at them at 1,024 px)
  // in flight order (the file names a drone gives), so each photo is paired with the one taken after it
  const ordered = [...photos].sort((x, y) => x.original.localeCompare(y.original, undefined, { numeric: true }));
  const call = await signed({ images: ordered.map(p => ({ path: p.path, name: p.name })), thermal: set.dataType === 'thermal' }, '');
  const r = await axios.post(`${serviceUrl()}/assess`, call.data, { headers: call.headers, timeout: 180000 }).catch((e: any) => {
    throw fail(e?.response?.status === 400 ? 400 : 503, e?.response?.data?.message || 'The photogrammetry service is not available');
  });
  return { ...r.data, photos: photos.length, dataSets: dataSets.length };
}

/** Queued: a model built from a data set's photos. */
export async function startReconstruction(store: Store, uid: string, projectId: string, b: any, reportBase: string) {
  const { project, asset, set, dataSet, dataSets, photos } = await setsAskedFor(store, uid, projectId, b);
  const preset = PRESETS.includes(b?.preset) ? b.preset : 'fast';
  const capture = CAPTURES.includes(b?.capture) ? b.capture : 'nadir';
  let gcp: ReturnType<typeof readGroundControl> | null = null;
  if (b?.groundControl) {
    const text = String(b.groundControl.text || '');
    if (text.length > 1024 * 1024) { throw fail(400, 'A ground control file is at most 1 MB'); }
    try {
      gcp = readGroundControl(text, String(b.groundControl.fileName || 'gcp_list.txt'), b.groundControl.crs ? String(b.groundControl.crs) : null, photos);
    } catch (e: any) {
      throw fail(400, e instanceof GroundControlError ? e.message : 'The ground control file could not be read');
    }
  }
  const id = randomBytes(10).toString('hex');
  let groundControl: any = null;
  if (gcp) {
    const path = `models-source/${id}/ground-control/gcp_list.txt`;
    await writeFile(path, gcpListText(gcp), 'text/plain');
    groundControl = { path, fileName: String(b.groundControl.fileName || 'gcp_list.txt').slice(0, 200), crs: gcp.crs, format: gcp.format, ...gcp.summary };
  }
  const title = String(b?.title || (dataSets.length > 1 ? `${dataSets.length} data sets (3D model)` : `${set.name || 'Data set'} (3D model)`)).trim().slice(0, 200);
  await store.records.create('models', id, {
    assetId: asset.id, projectId, type: '3D', pipeline: 'v2', title, upAxis: MESH_Z_UP_AXIS, createdBy: uid, createdTime: new Date(),
    tiling: { status: 'waiting' },
    reconstruction: { status: 'queued', engine: 'odm', preset, capture, dataSet, dataSets, dataSetName: dataSets.length > 1 ? `${dataSets.length} data sets` : set.name || null, imageCount: photos.length,
                      camera: set.dataType === 'thermal' ? 'thermal' : 'visual', groundControl,
                      requestedBy: uid, queuedAt: store.now(), step: 'Waiting to start', percent: 0 },
  });
  const q = await enqueue(store, { type: 'reconstruct', uid, orgId: orgOf(project) || orgOf(asset), assetId: asset.id, projectId, subject: `models/${id}`,
                                   key: `recon:${id}`, title: `3D model from ${dataSets.length > 1 ? `${dataSets.length} data sets` : set.name || 'a data set'}`, input: { modelId: id, reportBase } });
  await store.records.update('models', id, cur => ({ reconstruction: { ...cur.reconstruction, taskId: q.taskId } }));
  return { modelId: id, taskId: q.taskId, position: q.position, groundControl };
}

/** The queue's run: the job handed to the service, held until it is reported ready or failed, then tiled. */
export async function reconstructModel(store: Store, uid: string, input: any, ctx: WorkContext) {
  const modelId = String(input?.modelId || '');
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted) { throw fail(404, 'This model has been removed'); }
  const project = await projectFor(store, model.projectId, uid, true);
  const r = model.reconstruction || {};
  if (!serviceUrl()) { throw fail(422, 'Photogrammetry is not set up on this installation (PHOTOGRAMMETRY_URL)'); }
  // this work run again after the platform restarted: the service may still be building (or have built) its job,
  // so it is waited on, not sent again (a second build beside the first, its reports refused)
  const own = r.jobId && r.taskId === ctx.item.id;
  if (own && (['ready', 'failed'].includes(r.status) || (r.reportHash && await serviceHas(r.jobId)))) {
    await ctx.progress(r.step || 'Waiting for the service', Number(r.percent) || null);
    return waitFor(store, uid, modelId, r.jobId, input, ctx);
  }
  const sets = setsOf(r);
  const photos = await photosOfSets(store, project.id, sets);
  if (photos.length < MIN_IMAGES) { throw fail(422, 'The data sets no longer have enough photos'); }
  // a thermal data set paired with a visual one: its photos placed where their visual twins were
  const positions: { name: string, path: string }[] = [];
  for (const p of sets) {
    const set = await store.dataSet(p).catch(() => null);
    if (set?.dataType === 'thermal') { positions.push(...await twinsOf(store, project.id, set, photos.filter(x => x.folder === p))); }
  }
  const jobId = randomBytes(6).toString('hex'), token = randomBytes(24).toString('hex');
  await store.records.update('models', modelId, cur => ({ reconstruction: { ...(cur.reconstruction || {}), status: 'queued', jobId, taskId: ctx.item.id,
    error: null, reportHash: sha256(token), step: 'Sent to the photogrammetry service', percent: 0 } }));
  const call = await signed({
    jobId, modelId, images: photos.map(p => ({ path: p.path, name: p.name })), ...(positions.length ? { positions } : {}),
    ...(r.groundControl?.path ? { gcp: r.groundControl.path } : {}), engine: r.engine || 'odm', options: { preset: r.preset, capture: r.capture,
      // the language model has the whole GPU (a model that fits only on its own): photogrammetry uses the processor
      ...(await require('./llm').gpuForOthers(store).catch(() => true) ? {} : { noGpu: true }) },
    out: { prefix: `models-source/${modelId}/reconstruction` },
    report: { url: `${input.reportBase}/v1/models/${encodeURIComponent(modelId)}/reconstruction/report`, token },
  }, '');
  await axios.post(`${serviceUrl()}/jobs`, call.data, { headers: call.headers, timeout: 60000 }).catch(async (e: any) => {
    const status = e?.response?.status, message = e?.response?.data?.message;
    const passing = !status || status >= 502;
    if (!passing) {
      await store.records.update('models', modelId, cur => (cur.reconstruction?.jobId === jobId
        ? { reconstruction: { ...cur.reconstruction, status: 'failed', error: message || 'The service refused the job', finishedAt: store.now(), reportHash: null } } : null))
        .catch(() => null);
    }
    throw fail(passing ? 503 : 400, message || 'The photogrammetry service is not available');      // 503: the queue tries again
  });
  await ctx.progress('Sent to the photogrammetry service');
  return waitFor(store, uid, modelId, jobId, input, ctx);
}

/** Whether the service has this job queued or running (false when it can't be asked). */
async function serviceHas(jobId: string): Promise<boolean> {
  const ask = await signed({}, '');
  const r = await axios.post(`${serviceUrl()}/jobs/${encodeURIComponent(jobId)}/status`, ask.data, { headers: ask.headers, timeout: 15000 }).catch(() => null);
  return ['queued', 'running'].includes(r?.data?.state);
}

/** Held until the service reports the job ready or failed, then the model tiled. */
async function waitFor(store: Store, uid: string, modelId: string, jobId: string, input: any, ctx: WorkContext) {
  for (;;) {
    try { ctx.check(); } catch (e) {
      // cancelled (or past its time): the service stops the engine too; taken back by the queue, the next run waits on it
      if ((e as any)?.message !== TAKEN_BACK) {
        const stop = await signed({}, '');
        await axios.post(`${serviceUrl()}/jobs/${jobId}/cancel`, stop.data, { headers: stop.headers, timeout: 15000 }).catch(() => null);
      }
      throw e;
    }
    await new Promise(res => setTimeout(res, 5000));
    const cur = (await store.records.get('models', modelId))?.reconstruction;
    if (!cur || cur.jobId !== jobId) { return { replaced: true }; }
    if (cur.status === 'ready') {
      const t = await startTiling(store, uid, '', modelId, { engine: 'auto' }, input.reportBase);
      // the findings already marked on its photos, onto it (model-findings.ts)
      await require('./model-findings').startPlacing(store, uid, modelId, input.reportBase, true).catch((e: any) => console.warn('placing findings', e?.message));
      return { status: 'ready', images: cur.quality?.imagesUsed ?? null, tilingTask: t.taskId };
    }
    if (cur.status === 'failed') { throw fail(422, cur.error || 'The model could not be built'); }
    await ctx.progress(cur.step || 'Waiting for the service', Number.isFinite(Number(cur.percent)) && cur.percent ? Number(cur.percent) : null);   // pct: the bar and the time left
  }
}

/** The service's report on a job: written when the token is the job's and the job is still the model's. */
export async function reportReconstruction(store: Store, modelId: string, b: any): Promise<boolean> {
  const status = String(b?.status || '');
  if (!STATUSES.includes(status) || typeof b?.jobId !== 'string' || typeof b?.token !== 'string') { throw fail(400, 'A job, its token and a status are required'); }
  let taken = false;
  await store.records.update('models', modelId, cur => {
    const r = cur?.reconstruction;
    if (!r || r.jobId !== b.jobId || !r.reportHash || r.reportHash !== sha256(b.token)) { return null; }
    taken = true;
    const next: any = { ...r, status };
    const prefix = `models-source/${modelId}/reconstruction/`;
    const inside = (p: any) => typeof p === 'string' && p.startsWith(prefix) && !p.includes('..');
    if (status === 'processing') {
      if (!r.startedAt) { next.startedAt = store.now(); }
      if (typeof b.step === 'string') { next.step = b.step.slice(0, 120); }
      if (Number.isFinite(Number(b.percent))) { next.percent = Math.max(0, Math.min(100, Math.round(Number(b.percent)))); }
      return { reconstruction: next };
    }
    next.finishedAt = store.now(); next.reportHash = null;
    if (status === 'failed') {
      next.error = String(b.error || 'The model could not be built').slice(0, 300);
      return { reconstruction: next, tiling: { status: 'failed', error: 'Not built' } };
    }
    if (!inside(b.source?.path) || (b.cameras && !inside(b.cameras.path))) { next.status = 'failed'; next.error = 'The service reported files outside the model'; return { reconstruction: next }; }
    next.step = 'Built'; next.percent = 100;
    next.engine = String(b.engine || r.engine || 'odm').slice(0, 40);
    next.quality = plainQuality(b.quality);
    // where a structure is first seen from (the cameras' side), a direction in the mesh's frame
    next.view = Array.isArray(b.view) && b.view.length === 3 && b.view.every((v: any) => Number.isFinite(Number(v))) ? b.view.map(Number) : null;
    next.cameras = b.cameras ? { path: b.cameras.path, count: Number(b.cameras.count) || 0, frame: plainFrame(b.cameras.frame) } : null;
    next.files = Object.fromEntries(Object.entries(b.files || {}).filter(([k, v]: any) => FILES.includes(k) && inside(v?.path))
      .map(([k, v]: any) => [k, { path: v.path, sizeMB: Number(v.sizeMB) || null }]));
    return { reconstruction: next, source: { path: b.source.path, fileName: 'mesh.zip', sizeMB: Number(b.source.sizeMB) || null }, tiling: { status: 'uploaded' } };
  });
  return taken;
}

function plainQuality(q: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const k of ['imagesGiven', 'imagesThinnedTo', 'placedFromTwins', 'imagesUsed', 'points', 'reprojectionErrorPx', 'gsdCm', 'areaM2', 'gcpErrorM', 'seconds']) {
    const v = q?.[k];
    out[k] = v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v);
  }
  for (const k of ['engine', 'preset', 'capture', 'densityLoweredTo']) { out[k] = typeof q?.[k] === 'string' ? q[k].slice(0, 60) : null; }
  return out;
}

function plainFrame(f: any): Record<string, any> {
  const off = Array.isArray(f?.offset) && (f.offset.length === 2 || f.offset.length === 3) && f.offset.every((v: any) => Number.isFinite(Number(v))) ? f.offset.map(Number) : null;
  return { crs: typeof f?.crs === 'string' ? f.crs.slice(0, 120) : null, offset: off };
}

/** The route the service reports to: mounted before the sign-in check (it carries the job's token instead). */
export function reconstructionReportRoute(store: Store): Router {
  const r = Router();
  r.post('/v1/models/:id/reconstruction/report', handler(async (req, res) => {
    if (!(await reportReconstruction(store, req.params.id, req.body || {}))) { throw fail(403, 'Not this job'); }
    res.json({ ok: true });
  }));
  return r;
}


export function reconstructionRoutes(store: Store): Router {
  const r = Router();
  r.post('/v1/inspections/:id/reconstructions', handler(async (req: any, res) => {
    res.json(await startReconstruction(store, res.locals.uid, req.params.id, req.body || {}, apiBase(req)));
  }));
  r.post('/v1/inspections/:id/reconstructions/assess', handler(async (req: any, res) => {
    res.json(await assessPhotos(store, res.locals.uid, req.params.id, req.body || {}));
  }));
  r.get('/v1/models/:id/reconstruction/files/:name', handler(async (req: any, res) => {
    const model = await store.records.get('models', req.params.id);
    if (!model || model.deleted) { throw fail(404, 'Not found'); }
    await assetFor(store, model.assetId, res.locals.uid, false);
    const rec = model.reconstruction || {};
    const name = String(req.params.name);
    const path = name === 'cameras' ? rec.cameras?.path : FILES.includes(name) ? rec.files?.[name]?.path : null;
    if (!path) { throw fail(404, 'This model has no such file'); }
    res.json({ url: await readLink(path, 3600) });
  }));
  return r;
}
