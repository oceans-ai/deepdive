/**
 * Where a 3D model's components are in its photos (the AI plan, F4a part 2e: AI looks only at the asset): the model
 * seen from each photo's camera by the photogrammetry service (services/photogrammetry/model_regions.py), each part's
 * outline in the photo's medium-copy pixels (a turbine's blades, hub, nacelle and tower; any other model as a whole).
 * ../ai-regions.ts reads them: detection and training look only there.
 *
 *   POST /v1/models/:id/regions          seen again: those who can change the asset; also queued by itself with the
 *                                         model's findings placement (after a build, a camera import, turbine photos)
 *   POST /v1/models/:id/regions/report   the service reports (the job's own token)
 *
 * The model's record carries regions3d {status: queued|processing|ready|failed, path (models-source/{id}/regions.json),
 * images, inView, error, taskId, jobId, reportHash, queuedAt, finishedAt}.
 */
import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { handler } from './http';
import { assetFor } from './guards';
import { signed } from './services';
import { enqueue, orgOf } from '../work/queue';
import { photosOfSets } from './reconstructions';
import { basisOf } from './model-findings';
import type { WorkContext } from '../work/runner';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const serviceUrl = () => (process.env.PHOTOGRAMMETRY_URL || '').replace(/\/$/, '');
const STATUSES = ['processing', 'ready', 'failed'];
export const regionsPath = (modelId: string) => `models-source/${modelId}/regions.json`;

/** Queued: where the model's parts are in its photos. `auto`: quietly skipped when it has no cameras yet. */
export async function startRegions(store: Store, uid: string, modelId: string, reportBase: string, auto = false) {
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted) { throw fail(404, 'Not found'); }
  const asset = await assetFor(store, model.assetId, uid, !auto);
  const b = basisOf(model);
  const turbine = model.kind === 'turbine' && model.turbine?.spec ? model.turbine.spec : null;
  if (!b.cameras || !b.dataSet || (!b.mesh && !turbine)) {
    if (auto) { return null; }
    throw fail(400, 'This model has no cameras matched to a data set of photos: add its camera file first');
  }
  if (['queued', 'processing'].includes(model.regions3d?.status)) { return { taskId: model.regions3d.taskId, existing: true }; }
  const projectId = String(b.dataSet).split('/')[1];
  const q = await enqueue(store, { type: 'model-regions', uid, orgId: orgOf(asset), assetId: model.assetId, projectId, subject: `models/${modelId}`,
                                   key: `regions:${modelId}:${randomBytes(4).toString('hex')}`, title: `Where ${model.title || 'the 3D model'} is in its photos`,
                                   input: { modelId, reportBase } });
  await store.records.update('models', modelId, cur => ({ regions3d: { ...(cur.regions3d || {}), status: 'queued', taskId: q.taskId, queuedAt: store.now(), error: null } }));
  return { taskId: q.taskId, position: q.position };
}

/** The queue's run: the model, its cameras and its photos sent to the service, held until it reports. */
export async function runRegions(store: Store, _uid: string, input: any, ctx: WorkContext) {
  const modelId = String(input?.modelId || '');
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted) { throw fail(404, 'This model has been removed'); }
  const b = basisOf(model);
  const turbine = model.kind === 'turbine' && model.turbine?.spec ? model.turbine.spec : null;
  if (!b.cameras || !b.dataSet || (!b.mesh && !turbine)) { throw fail(422, 'This model has no cameras matched to a data set of photos'); }
  if (!serviceUrl()) { throw fail(422, 'Photogrammetry is not set up on this installation (PHOTOGRAMMETRY_URL)'); }
  const projectId = String(b.dataSet).split('/')[1];
  const photos: any[] = [];
  for (const p of await photosOfSets(store, projectId, b.dataSets)) {
    if (!p.medium) { continue; }
    const img = await store.records.get('images', p.id);
    photos.push({ image: p.name, imageId: p.id, width: p.medium, height: Number(img?.mediumFileSize?.height) || null });
  }
  const jobId = randomBytes(6).toString('hex'), token = randomBytes(24).toString('hex');
  await store.records.update('models', modelId, cur => ({ regions3d: { ...(cur.regions3d || {}), status: 'queued', jobId, taskId: ctx.item.id, error: null, reportHash: sha256(token) } }));
  const call = await signed({ jobId, modelId, mesh: turbine ? null : b.mesh, cameras: b.cameras, ...(turbine ? { turbine } : {}), photos, out: { path: regionsPath(modelId) },
                              report: { url: `${input.reportBase}/v1/models/${encodeURIComponent(modelId)}/regions/report`, token } }, '');
  await axios.post(`${serviceUrl()}/model-regions`, call.data, { headers: call.headers, timeout: 60000, maxBodyLength: Infinity }).catch((e: any) => {
    const status = e?.response?.status, message = e?.response?.data?.message;
    throw fail(!status || status >= 502 ? 503 : 400, message || 'The photogrammetry service is not available');
  });
  for (;;) {
    ctx.check();
    await new Promise(res => setTimeout(res, 2000));
    const cur = (await store.records.get('models', modelId))?.regions3d;
    if (!cur || cur.jobId !== jobId) { return { replaced: true }; }
    if (cur.status === 'ready') { return { status: 'ready', images: cur.images, inView: cur.inView }; }
    if (cur.status === 'failed') { throw fail(422, cur.error || 'The model could not be seen from its photos'); }
    await ctx.progress(cur.step || 'Seeing the model from its photos');
  }
}

export async function reportRegions(store: Store, modelId: string, b: any): Promise<boolean> {
  const status = String(b?.status || '');
  if (!STATUSES.includes(status) || typeof b?.jobId !== 'string' || typeof b?.token !== 'string') { throw fail(400, 'A job, its token and a status are required'); }
  let taken = false;
  await store.records.update('models', modelId, cur => {
    const r = cur?.regions3d;
    if (!r || r.jobId !== b.jobId || !r.reportHash || r.reportHash !== sha256(b.token)) { return null; }
    taken = true;
    const next: any = { ...r, status };
    if (status === 'processing') { next.step = typeof b.step === 'string' ? b.step.slice(0, 120) : r.step; return { regions3d: next }; }
    next.finishedAt = store.now(); next.reportHash = null; next.step = null;
    if (status === 'failed') { next.error = String(b.error || 'The model could not be seen from its photos').slice(0, 300); return { regions3d: next }; }
    if (b.path !== regionsPath(modelId)) { next.status = 'failed'; next.error = 'The service reported a file outside the model'; return { regions3d: next }; }
    Object.assign(next, { path: b.path, images: Number(b.images) || 0, inView: Number(b.inView) || 0, error: null });
    return { regions3d: next };
  });
  return taken;
}

export function modelRegionsRoutes(store: Store, apiBase: (req: any) => string): Router {
  const r = Router();
  r.post('/v1/models/:id/regions', handler(async (req: any, res) => { res.json(await startRegions(store, res.locals.uid, req.params.id, apiBase(req))); }));
  return r;
}

export function modelRegionsReportRoute(store: Store): Router {
  const r = Router();
  r.post('/v1/models/:id/regions/report', handler(async (req: any, res) => {
    if (!(await reportRegions(store, req.params.id, req.body || {}))) { throw fail(403, 'Not this job'); }
    res.json({ ok: true });
  }));
  return r;
}
