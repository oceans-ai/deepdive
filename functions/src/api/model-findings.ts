/**
 * Findings on the 3D model (step C5): the findings marked on a model's photos placed on it through its cameras
 * (services/photogrammetry/findings_place.py: a ray from the photo's camera through each point of the shape, where it
 * first meets the mesh). For a model with cameras: built here (reconstruction.cameras) or uploaded with its camera
 * file (cameras, C4b), and a mesh it can be read from (an OBJ, zipped or not).
 *
 *   POST /v1/models/:id/findings/place   placed (again): those who can change the asset or the model's inspection;
 *                                        also queued by itself when a build or a camera import is ready
 *   GET  /v1/models/:id/findings         the placed findings, in the viewer's frame, with their class and severity:
 *                                        those who can see the model's inspection
 *   POST /v1/models/:id/findings/report  the service reports (the job's own token)
 *   GET  /v1/inspections/:id/findings-on-models   which of the asset's models each of the inspection's findings is on
 *                                        { onModels: { findingId: [{ modelId, title }] } }: its people (Review's "On the
 *                                        3D model")
 *
 * The model's record carries findings3d {status: queued|processing|ready|failed, path, placed, notPlaced, count,
 * error, taskId, jobId, reportHash, queuedAt, finishedAt}; the placements (findings3d.json) are in the mesh's frame and
 * turned into the viewer's when read: a model tiled from its OBJ by Obj2Tiles is seen in (x, -z, y) (3D Tiles' y-up
 * turn of the OBJ's coordinates, measured in dd-model-viewer); other tilings are not supported yet.
 */
import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError, canEditProject } from '../access';
import { time } from '../identity/permissions';
import { Store } from './store';
import { handler } from './http';
import { assetFor, projectFor } from './guards';
import { signed } from './services';
import { enqueue, orgOf } from '../work/queue';
import { readFile } from './files';
import { findingFilter } from './client-view';
import { photosOfSets, setsOf } from './reconstructions';
import type { WorkContext } from '../work/runner';
import { writeBladePlaces } from './blade-places';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const serviceUrl = () => (process.env.PHOTOGRAMMETRY_URL || '').replace(/\/$/, '');
const STATUSES = ['processing', 'ready', 'failed'];

/** What a model's findings are placed with: its cameras, the data set they are of, its mesh. */
export function basisOf(model: any): { cameras: string | null, dataSet: string | null, dataSets: string[], mesh: string | null } {
  const imported = model?.cameras?.status === 'ready' ? model.cameras : null;
  const built = model?.reconstruction?.status === 'ready' ? model.reconstruction : null;
  // a model built from several data sets (reconstructions.ts): their photos, named across them as the build named them
  const dataSets = imported ? setsOf(imported) : setsOf(built);
  return {
    cameras: imported?.path || built?.cameras?.path || null,
    dataSet: dataSets[0] || null, dataSets,
    mesh: model?.source?.path || null,
  };
}

/** Queued: the model's findings placed (again). `auto`: after a build or camera import, quietly skipped without cameras. */
export async function startPlacing(store: Store, uid: string, modelId: string, reportBase: string, auto = false) {
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted) { throw fail(404, 'Not found'); }
  const asset = await assetFor(store, model.assetId, uid, false);
  const b = basisOf(model);
  if (!b.cameras || !b.dataSet || !b.mesh) {
    if (auto) { return null; }
    throw fail(400, 'This model has no cameras matched to a data set of photos: add its camera file first');
  }
  const projectId = String(b.dataSet).split('/')[1];
  if (!auto) {
    const project = await projectFor(store, projectId, uid, false);
    if (!(await canEditProject(project, uid))) { await assetFor(store, model.assetId, uid, true); }
  }
  // where the model's parts are in its photos (F4a part 2e: AI looks only there), with each placement
  await require('./model-regions').startRegions(store, uid, modelId, reportBase, true).catch((e: any) => console.warn('model regions', e?.message));
  if (['queued', 'processing'].includes(model.findings3d?.status)) { return { taskId: model.findings3d.taskId, existing: true }; }
  const q = await enqueue(store, { type: 'place-findings', uid, orgId: orgOf(asset), assetId: model.assetId, projectId, subject: `models/${modelId}`,
                                   key: `place:${modelId}:${randomBytes(4).toString('hex')}`, title: `Findings onto ${model.title || 'a 3D model'}`,
                                   input: { modelId, reportBase } });
  await store.records.update('models', modelId, cur => ({ findings3d: { ...(cur.findings3d || {}), status: 'queued', taskId: q.taskId, queuedAt: store.now(), error: null } }));
  return { taskId: q.taskId, position: q.position };
}

/** The queue's run: the findings on the model's photos sent to the service, held until it reports. */
export async function placeModelFindings(store: Store, uid: string, input: any, ctx: WorkContext) {
  const modelId = String(input?.modelId || '');
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted) { throw fail(404, 'This model has been removed'); }
  const b = basisOf(model);
  if (!b.cameras || !b.dataSet || !b.mesh) { throw fail(422, 'This model has no cameras matched to a data set of photos'); }
  if (!serviceUrl()) { throw fail(422, 'Photogrammetry is not set up on this installation (PHOTOGRAMMETRY_URL)'); }
  const projectId = String(b.dataSet).split('/')[1];
  const photos = await photosOfSets(store, projectId, b.dataSets);
  const byImage = new Map(photos.map(p => [p.id, p] as [string, typeof p]));
  const findings = (await store.records.list('findings', { projectId }))
    .filter(f => f.imageId && byImage.has(f.imageId) && Array.isArray(f.geometry?.points) && byImage.get(f.imageId)!.medium)
    .map(f => {
      const p = byImage.get(f.imageId)!;
      return { id: f.id, image: p.name, width: p.medium, shape: f.geometry.shape, points: f.geometry.points, ...(f.geometry.circle ? { circle: f.geometry.circle } : {}) };
    });
  const jobId = randomBytes(6).toString('hex'), token = randomBytes(24).toString('hex');
  const path = `models-source/${modelId}/findings3d.json`;
  await store.records.update('models', modelId, cur => ({ findings3d: { ...(cur.findings3d || {}), status: 'queued', jobId, taskId: ctx.item.id, error: null,
    reportHash: sha256(token), count: findings.length } }));
  const call = await signed({
    jobId, modelId, mesh: b.mesh, cameras: b.cameras, findings, out: { path },
    // a turbine's model (turbine-models.ts): each finding's place on it too (its blade, distance from the root, side)
    ...(model.kind === 'turbine' && model.turbine?.spec ? { turbine: model.turbine.spec } : {}),
    report: { url: `${input.reportBase}/v1/models/${encodeURIComponent(modelId)}/findings/report`, token },
  }, '');
  await axios.post(`${serviceUrl()}/place-findings`, call.data, { headers: call.headers, timeout: 60000 }).catch((e: any) => {
    const status = e?.response?.status, message = e?.response?.data?.message;
    throw fail(!status || status >= 502 ? 503 : 400, message || 'The photogrammetry service is not available');
  });
  for (;;) {
    ctx.check();
    await new Promise(res => setTimeout(res, 2000));
    const cur = (await store.records.get('models', modelId))?.findings3d;
    if (!cur || cur.jobId !== jobId) { return { replaced: true }; }
    if (cur.status === 'ready') {
      // a turbine's: each finding's place on its blade into its measurements (D3)
      const w = model.kind === 'turbine' ? await writeBladePlaces(store, modelId).catch(e => { console.error('blade places not written', e?.message || e); return null; }) : null;
      return { status: 'ready', placed: cur.placed, notPlaced: cur.notPlaced, ...(w ? { valuesWritten: w.written, ...(w.sealed ? { sealed: true } : {}) } : {}) };
    }
    if (cur.status === 'failed') { throw fail(422, cur.error || 'The findings could not be placed'); }
    await ctx.progress(cur.step || 'Placing the findings');
  }
}

export async function reportPlacing(store: Store, modelId: string, b: any): Promise<boolean> {
  const status = String(b?.status || '');
  if (!STATUSES.includes(status) || typeof b?.jobId !== 'string' || typeof b?.token !== 'string') { throw fail(400, 'A job, its token and a status are required'); }
  let taken = false;
  await store.records.update('models', modelId, cur => {
    const r = cur?.findings3d;
    if (!r || r.jobId !== b.jobId || !r.reportHash || r.reportHash !== sha256(b.token)) { return null; }
    taken = true;
    const next: any = { ...r, status };
    if (status === 'processing') { next.step = typeof b.step === 'string' ? b.step.slice(0, 120) : r.step; return { findings3d: next }; }
    next.finishedAt = store.now(); next.reportHash = null; next.step = null;
    if (status === 'failed') { next.error = String(b.error || 'The findings could not be placed').slice(0, 300); return { findings3d: next }; }
    if (b.path !== `models-source/${modelId}/findings3d.json`) { next.status = 'failed'; next.error = 'The service reported a file outside the model'; return { findings3d: next }; }
    Object.assign(next, { path: b.path, placed: Number(b.placed) || 0, notPlaced: Number(b.notPlaced) || 0, error: null });
    return { findings3d: next };
  });
  return taken;
}

/** The viewer's frame of a point in the mesh's, by how the model was tiled; null when not known. */
export function viewerFrame(model: any): ((p: number[]) => number[]) | null {
  const t = model?.tiling || {};
  if (t.status === 'ready' && t.engine === 'obj2tiles') { return p => [p[0], -p[2], p[1]]; }
  return null;
}

export async function modelFindings(store: Store, uid: string, modelId: string) {
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted) { throw fail(404, 'Not found'); }
  await assetFor(store, model.assetId, uid, false);
  const r = model.findings3d || {};
  const b = basisOf(model);
  const base = { status: r.status || null, placed: [] as any[], notPlaced: r.notPlaced || 0, canPlace: !!(b.cameras && b.dataSet && b.mesh),
                 supported: !!viewerFrame(model), finishedAt: r.finishedAt || null, error: r.error || null, newer: 0 };
  if (r.status !== 'ready' || !r.path || !b.dataSet) { return base; }
  const projectId = String(b.dataSet).split('/')[1];
  let project: any;
  try { project = await projectFor(store, projectId, uid, false); } catch { return { ...base, status: 'hidden' }; }      // its inspection's people only
  const toViewer = viewerFrame(model);
  const doc = JSON.parse((await readFile(r.path)).toString('utf8'));
  // a client: only the findings people stood behind (client-view.ts)
  const forCaller = await findingFilter(store, uid, project);
  const live = new Map((await store.records.list('findings', { projectId })).filter(f => !forCaller || forCaller(f)).map(f => [f.id, f] as [string, any]));
  const at = time(r.finishedAt) || 0;
  const placed = (doc.placed || []).filter((p: any) => live.has(p.id) && toViewer).map((p: any) => {
    const f = live.get(p.id);
    return { id: p.id, point: toViewer!(p.point), polygon: p.polygon ? p.polygon.map(toViewer!) : null, image: p.image, distanceM: p.distanceM,
             where: p.where || null,
             defectClass: f.defectClass || '', severity: f.severity ?? null, status: f.status || null, kind: f.kind || null,
             imageId: f.imageId, evidenceId: f.evidenceId || null, projectId };
  });
  // findings marked or changed since: placed again on request
  const newer = Array.from(live.values()).filter(f => (time(f.updatedAt) || time(f.createdAt) || 0) > at).length;
  return { ...base, placed, newer };
}

// a model's placements, read once per placing (by its file and when it finished)
const placementsCache = new Map<string, Promise<string[]>>();
function placedIds(path: string, at: number): Promise<string[]> {
  const key = `${path}|${at}`;
  if (!placementsCache.has(key)) {
    if (placementsCache.size > 200) { placementsCache.clear(); }
    placementsCache.set(key, readFile(path).then(b => (JSON.parse(b.toString('utf8')).placed || []).map((p: any) => String(p.id)))
      .catch(e => { placementsCache.delete(key); throw e; }));
  }
  return placementsCache.get(key)!;
}

/** For Review: the models of the inspection's asset each of its findings is placed on (and can be shown on). */
export async function findingsOnModels(store: Store, uid: string, projectId: string) {
  const project = await projectFor(store, projectId, uid, false);
  const out: Record<string, { modelId: string, title: string }[]> = {};
  if (!project.assetId) { return { onModels: out }; }
  const forCaller = await findingFilter(store, uid, project);
  const seen = forCaller ? new Set((await store.records.list('findings', { projectId })).filter(forCaller).map(f => f.id)) : null;
  for (const m of await store.records.list('models', { assetId: project.assetId })) {
    const r = m.findings3d;
    if (m.deleted || r?.status !== 'ready' || !r.path || !viewerFrame(m)) { continue; }
    if (String(basisOf(m).dataSet || '').split('/')[1] !== projectId) { continue; }
    for (const id of await placedIds(r.path, time(r.finishedAt) || 0).catch(() => [] as string[])) {
      if (seen && !seen.has(id)) { continue; }
      (out[id] = out[id] || []).push({ modelId: m.id, title: m.title || 'Model' });
    }
  }
  return { onModels: out };
}

export function modelFindingsReportRoute(store: Store): Router {
  const r = Router();
  r.post('/v1/models/:id/findings/report', handler(async (req, res) => {
    if (!(await reportPlacing(store, req.params.id, req.body || {}))) { throw fail(403, 'Not this job'); }
    res.json({ ok: true });
  }));
  return r;
}

export function modelFindingsRoutes(store: Store, apiBase: (req: any) => string): Router {
  const r = Router();
  r.get('/v1/models/:id/findings', handler(async (req: any, res) => { res.json(await modelFindings(store, res.locals.uid, req.params.id)); }));
  r.get('/v1/inspections/:id/findings-on-models', handler(async (req: any, res) => { res.json(await findingsOnModels(store, res.locals.uid, req.params.id)); }));
  r.post('/v1/models/:id/findings/place', handler(async (req: any, res) => { res.json(await startPlacing(store, res.locals.uid, req.params.id, apiBase(req))); }));
  return r;
}
