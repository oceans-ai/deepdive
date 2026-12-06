/**
 * The cameras of a 3D model built elsewhere (step C4b): Pix4D, Agisoft Metashape, RealityCapture/RealityScan and
 * COLMAP camera files, read by the photogrammetry service (services/photogrammetry/camera_import.py) into the
 * platform's camera format, matched to a data set's photos and put in the model's frame. This API checks who may, sends
 * the job what it needs and writes what is reported; the service reads and writes no records.
 *
 *   POST /v1/models/:id/cameras         { fileName, size, dataSet?, software?, swapP?, shift? }   where to upload the
 *        camera file (models-source/{id}/cameras/upload/…): the asset's editors, on a model they uploaded (one
 *        built here has its own cameras). dataSet: the photos the model was built from (a data set of one of the
 *        asset's inspections), to match the cameras to; software: who made a COLMAP export; swapP: a COLMAP export
 *        from Metashape before 2.3.0 build 21778; shift: the shift the model was exported with, when its files don't
 *        say (Metashape)
 *   POST /v1/models/:id/cameras/stored  the file is stored: queued to be read (work/kinds.ts import-cameras, light)
 *   GET  /v1/models/:id/cameras/file    a link to the cameras (cameras.json): those who can see the asset
 *   POST /v1/models/:id/cameras/report  { jobId, token, status, ... }   the service reports (the job's own token)
 *
 * The model's record carries
 *   cameras {status: uploading|queued|processing|ready|failed, fileName, sizeMB, source, software, swapP, shift,
 *            dataSet, dataSetName, step, path, count, frame {crs, offset}, notes, summary {software, format, inFile,
 *            matched, photos, ambiguous, cameraOnly, alignment {lined, how, over, assumed}}, error, taskId, jobId,
 *            reportHash, requestedBy, queuedAt, finishedAt}
 * (a model built here keeps its cameras under reconstruction.cameras).
 */
import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { apiBase, handler } from './http';
import { assetFor, projectFor } from './guards';
import { signed } from './services';
import { enqueue, orgOf } from '../work/queue';
import { fileExists, readLink, writeLink } from './files';
import { MULTIPART_FROM, multipartFor } from './multipart';
import { photosOf } from './reconstructions';
import type { WorkContext } from '../work/runner';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const serviceUrl = () => (process.env.PHOTOGRAMMETRY_URL || '').replace(/\/$/, '');
const MB = 1024 * 1024;
const MAX_SIZE = 5 * 1024 * MB;
const SOFTWARE = ['Pix4D', 'Agisoft Metashape', 'RealityCapture', 'RealityScan', 'COLMAP', 'Other'];
const STATUSES = ['processing', 'ready', 'failed'];
const safeName = (n: any) => String(n || 'cameras').replace(/[^\w.-]+/g, '_').slice(-120) || 'cameras';

async function editableModel(store: Store, uid: string, modelId: string) {
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted) { throw fail(404, 'Not found'); }
  const asset = await assetFor(store, model.assetId, uid, true);
  return { model, asset };
}

/** Where to upload a model's camera file. */
export async function newCameraFile(store: Store, uid: string, modelId: string, b: any) {
  const { model } = await editableModel(store, uid, modelId);
  if (model.reconstruction) { throw fail(400, 'This model was built here: it has its cameras already'); }
  const size = Number(b?.size);
  if (!Number.isFinite(size) || size <= 0) { throw fail(400, 'The file\'s size is required'); }
  if (size > MAX_SIZE) { throw fail(400, 'A camera file is at most 5 GB (zip the camera files without the photos and point clouds)'); }
  let dataSet: string | null = null, dataSetName: string | null = null;
  if (b?.dataSet) {
    dataSet = String(b.dataSet);
    const m = /^projects\/([^/]+)\/folders\/[^/]+$/.exec(dataSet);
    if (!m || dataSet.includes('..')) { throw fail(400, 'Which data set (its path)'); }
    const project = await projectFor(store, m[1], uid, false);
    if (project.assetId !== model.assetId) { throw fail(400, 'The photos must be from an inspection of this asset'); }
    const set = await store.dataSet(dataSet).catch(() => null);
    if (!set) { throw fail(404, 'No such data set'); }
    dataSetName = set.name || null;
  }
  const software = SOFTWARE.includes(b?.software) ? b.software : null;
  const shift = Array.isArray(b?.shift) && [2, 3].includes(b.shift.length) && b.shift.every((v: any) => Number.isFinite(Number(v))) ? b.shift.map(Number) : null;
  const fileName = String(b?.fileName || 'cameras').slice(0, 200);
  const path = `models-source/${modelId}/cameras/upload/${safeName(fileName)}`;
  const uploadId = randomBytes(6).toString('hex');      // each upload its own task (a replacement while the last one finishes)
  await store.records.update('models', modelId, () => ({ cameras: { status: 'uploading', uploadId, fileName, sizeMB: Math.round(size / 104857.6) / 10, source: path,
    software, swapP: !!b?.swapP, shift, dataSet, dataSetName, requestedBy: uid, pendingSize: size } }));
  if (size >= MULTIPART_FROM) {
    const mp = await multipartFor(path, 'application/octet-stream', size, uid);
    return { modelId, path, signed: true, multipart: { token: mp.token, partSize: mp.partSize, parts: mp.parts } };
  }
  return { modelId, path, signed: true, uploadUrl: await writeLink(path, 'application/octet-stream', 6 * 3600, size) };
}

/** The camera file is stored: queued to be read. */
export async function cameraFileStored(store: Store, uid: string, modelId: string, reportBase: string) {
  const { model, asset } = await editableModel(store, uid, modelId);
  const c = model.cameras;
  if (!c?.source || c.status !== 'uploading') { throw fail(400, 'This model has no camera file waiting'); }
  if (!(await fileExists(c.source))) { throw fail(400, 'The file has not arrived'); }
  const q = await enqueue(store, { type: 'import-cameras', uid, orgId: orgOf(asset), assetId: model.assetId, subject: `models/${modelId}`, key: `cams:${modelId}:${c.uploadId || 'x'}`,
                                   title: `Cameras for ${model.title || 'a 3D model'}`, input: { modelId, reportBase } });
  await store.records.update('models', modelId, cur => ({ cameras: { ...(cur.cameras || {}), status: 'queued', taskId: q.taskId, queuedAt: store.now(),
    step: 'Waiting to start', error: null, pendingSize: null } }));
  return { taskId: q.taskId, position: q.position };
}

/** The queue's run: the job handed to the service, held until it reports the cameras ready or failed. */
export async function importModelCameras(store: Store, uid: string, input: any, ctx: WorkContext) {
  const modelId = String(input?.modelId || '');
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted) { throw fail(404, 'This model has been removed'); }
  await assetFor(store, model.assetId, uid, true);
  const c = model.cameras || {};
  if (!serviceUrl()) { throw fail(422, 'Photogrammetry is not set up on this installation (PHOTOGRAMMETRY_URL)'); }
  const projectId = c.dataSet ? String(c.dataSet).split('/')[1] : null;
  const photos = projectId ? (await photosOf(store, projectId, c.dataSet)).map(p => p.name) : [];
  const jobId = randomBytes(6).toString('hex'), token = randomBytes(24).toString('hex');
  await store.records.update('models', modelId, cur => ({ cameras: { ...(cur.cameras || {}), status: 'queued', jobId, taskId: ctx.item.id, error: null,
    reportHash: sha256(token), step: 'Sent to the photogrammetry service' } }));
  const call = await signed({
    jobId, modelId, source: c.source, software: c.software && c.software !== 'Other' ? c.software : null, swapP: !!c.swapP, photos,
    mesh: model.source?.path || null, ...(c.shift ? { shift: c.shift } : {}),
    out: { prefix: `models-source/${modelId}/cameras` },
    report: { url: `${input.reportBase}/v1/models/${encodeURIComponent(modelId)}/cameras/report`, token },
  }, '');
  await axios.post(`${serviceUrl()}/cameras`, call.data, { headers: call.headers, timeout: 60000 }).catch((e: any) => {
    const status = e?.response?.status, message = e?.response?.data?.message;
    throw fail(!status || status >= 502 ? 503 : 400, message || 'The photogrammetry service is not available');
  });
  await ctx.progress('Reading the camera file');
  for (;;) {
    ctx.check();
    await new Promise(res => setTimeout(res, 2000));
    const cur = (await store.records.get('models', modelId))?.cameras;
    if (!cur || cur.jobId !== jobId) { return { replaced: true }; }
    if (cur.status === 'ready') {
      // the findings marked on its photos, onto it (model-findings.ts)
      await require('./model-findings').startPlacing(store, uid, modelId, input.reportBase, true).catch((e: any) => console.warn('placing findings', e?.message));
      return { status: 'ready', cameras: cur.count, matched: cur.summary?.matched ?? null };
    }
    if (cur.status === 'failed') { throw fail(422, cur.error || 'The camera file could not be read'); }
    await ctx.progress(cur.step || 'Reading the camera file');
  }
}

const num = (v: any) => Number.isFinite(Number(v)) ? Number(v) : null;

function plainSummary(s: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const k of ['inFile', 'matched', 'photos', 'ambiguous', 'cameraOnly']) { if (s?.[k] !== undefined) { out[k] = num(s[k]); } }
  for (const k of ['software', 'format']) { if (typeof s?.[k] === 'string') { out[k] = s[k].slice(0, 60); } }
  const a = s?.alignment;
  if (a && typeof a === 'object') {
    out.alignment = { lined: typeof a.lined === 'boolean' ? a.lined : null, how: typeof a.how === 'string' ? a.how.slice(0, 300) : null,
                      over: num(a.over), assumed: !!a.assumed };
  }
  return out;
}

/** The service's report: written when the token is the job's and the job is still the model's. */
export async function reportCameras(store: Store, modelId: string, b: any): Promise<boolean> {
  const status = String(b?.status || '');
  if (!STATUSES.includes(status) || typeof b?.jobId !== 'string' || typeof b?.token !== 'string') { throw fail(400, 'A job, its token and a status are required'); }
  let taken = false;
  await store.records.update('models', modelId, cur => {
    const c = cur?.cameras;
    if (!c || c.jobId !== b.jobId || !c.reportHash || c.reportHash !== sha256(b.token)) { return null; }
    taken = true;
    const next: any = { ...c, status };
    if (status === 'processing') {
      if (typeof b.step === 'string') { next.step = b.step.slice(0, 120); }
      return { cameras: next };
    }
    next.finishedAt = store.now(); next.reportHash = null; next.step = null;
    if (status === 'failed') { next.error = String(b.error || 'The camera file could not be read').slice(0, 300); return { cameras: next }; }
    const path = String(b.path || '');
    if (path !== `models-source/${modelId}/cameras/cameras.json`) { next.status = 'failed'; next.error = 'The service reported a file outside the model'; return { cameras: next }; }
    const off = Array.isArray(b.frame?.offset) && b.frame.offset.every((v: any) => Number.isFinite(Number(v))) ? b.frame.offset.slice(0, 3).map(Number) : null;
    Object.assign(next, {
      path, count: num(b.count) || 0, frame: { crs: typeof b.frame?.crs === 'string' ? b.frame.crs.slice(0, 4000) : null, offset: off },
      notes: (Array.isArray(b.notes) ? b.notes : []).slice(0, 10).map((n: any) => String(n).slice(0, 300)),
      summary: plainSummary(b.summary), error: null,
    });
    return { cameras: next };
  });
  return taken;
}

export function modelCameraReportRoute(store: Store): Router {
  const r = Router();
  r.post('/v1/models/:id/cameras/report', handler(async (req, res) => {
    if (!(await reportCameras(store, req.params.id, req.body || {}))) { throw fail(403, 'Not this job'); }
    res.json({ ok: true });
  }));
  return r;
}


export function modelCameraRoutes(store: Store): Router {
  const r = Router();
  r.post('/v1/models/:id/cameras', handler(async (req: any, res) => { res.json(await newCameraFile(store, res.locals.uid, req.params.id, req.body || {})); }));
  r.post('/v1/models/:id/cameras/stored', handler(async (req: any, res) => { res.json(await cameraFileStored(store, res.locals.uid, req.params.id, apiBase(req))); }));
  r.get('/v1/models/:id/cameras/file', handler(async (req: any, res) => {
    const model = await store.records.get('models', req.params.id);
    if (!model || model.deleted) { throw fail(404, 'Not found'); }
    await assetFor(store, model.assetId, res.locals.uid, false);
    const path = model.cameras?.status === 'ready' ? model.cameras.path : model.reconstruction?.cameras?.path;
    if (!path) { throw fail(404, 'This model has no cameras'); }
    res.json({ url: await readLink(path, 3600) });
  }));
  return r;
}
