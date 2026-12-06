/**
 * 3D models' tiling and tile access (services/model-tiler does the work and serves the tiles; it reads and writes no
 * records).
 *
 *   POST /v1/models/:id/tiling          { engine?, options? }   tile the model's uploaded source (asset editors)
 *   GET  /v1/models/tiling-engines                              the engines that can be chosen (built-in and registered)
 *   GET  /v1/assets/:id/model-pass                              a tile pass for the asset's models (people who can see it)
 *   POST /v1/models/:id/tiling/report   { jobId, token, ... }   the tiler reports a job (no sign-in: the job's own token)
 *
 * Queued (the work queue, work/kinds.ts tile-model, heavy): the model's tiling says 'queued' with the task until the
 * runner starts it (tileModel), which holds its place until the tiler reports the job ready or failed.
 * Starting: the API records tiling {status 'queued', jobId, ...} and hands the tiler the job with the source, the
 * registered external engines (configuration/tiling) and where to report, with a token for this job only (its hash
 * kept on the record; cleared once the job ends). The tiler reports processing, ready (format, version, entry, stats)
 * or failed (error); a report for a job that has been replaced is ignored.
 *
 * Tile passes: the tiler serves a model's tiles to a request carrying a pass for it, signed with SERVICE_SECRET
 * (services.ts), valid for an hour:
 *   dtp1.<base64url JSON {u: uid, m: [model ids], e: expiry, seconds}>.<base64url HMAC-SHA256 of "pass:" + the middle part>
 * so the tiler needs no records to tell who may see a model.
 */
import { createHash, createHmac, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { apiBase, handler } from './http';
import { assetFor } from './guards';
import { serviceSecret, signed } from './services';
import { enqueue, orgOf } from '../work/queue';
import type { WorkContext } from '../work/runner';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const tilerUrl = () => (process.env.MODEL_TILER_URL || 'http://localhost:5012').replace(/\/$/, '');
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const PASS_SECONDS = 3600;
const STATUSES = ['processing', 'ready', 'failed'];


/** A signed pass to these models' tiles for an hour. */
export async function tilePass(uid: string, modelIds: string[], now = Date.now()): Promise<{ token: string, expiresAt: number }> {
  const e = Math.floor(now / 1000) + PASS_SECONDS;
  const body = b64url(Buffer.from(JSON.stringify({ u: uid, m: modelIds, e })));
  const sig = b64url(createHmac('sha256', await serviceSecret()).update(`pass:${body}`).digest());
  return { token: `dtp1.${body}.${sig}`, expiresAt: e * 1000 };
}


async function registeredEngines(store: Store): Promise<any[]> {
  const cfg = await store.records.get('configuration', 'tiling');
  return (cfg?.engines || []).filter((e: any) => e?.id && e?.url);
}

/** What a person may choose about a tiling: whether it is optimised for streaming. Nothing else reaches the tiler (security review A8). */
const tilingOptions = (o: any) => (o && typeof o.optimise === 'boolean' ? { optimise: o.optimise } : {});

/** Queued: a model's tiling (its source uploaded). */
export async function startTiling(store: Store, uid: string, _authorization: string, modelId: string, body: any, reportBase: string) {
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted) { throw fail(404, 'Not found'); }
  const asset = await assetFor(store, model.assetId, uid, true);
  if (!model.source?.path) { throw fail(400, 'Upload the model file first'); }
  const engines = await registeredEngines(store);
  const engine = String(body?.engine || 'auto');
  if (engine.startsWith('http:') && !engines.some(e => `http:${e.id}` === engine)) { throw fail(400, 'Unknown engine'); }
  const q = await enqueue(store, { type: 'tile-model', uid, orgId: orgOf(asset), assetId: model.assetId, subject: `models/${modelId}`, key: `tile:${modelId}`,
                                   title: `3D model: ${model.title || 'model'}`, input: { modelId, engine, options: tilingOptions(body?.options), reportBase } });
  if (!q.existing) {
    await store.records.update('models', modelId, cur => ({ tiling: { ...(cur.tiling || {}), status: 'queued', jobId: null, taskId: q.taskId, requestedEngine: engine,
      error: null, queuedAt: store.now(), requestedBy: uid, reportHash: null } }));
  }
  return { jobId: null, queued: q.position, taskId: q.taskId };
}

/** The queue's run: the job handed to the tiler, then held until the tiler reports it ready or failed. */
export async function tileModel(store: Store, uid: string, input: any, ctx: WorkContext) {
  const modelId = String(input?.modelId || '');
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted) { throw fail(404, 'This model has been removed'); }
  await assetFor(store, model.assetId, uid, true);
  if (!model.source?.path) { throw fail(400, 'The model has no uploaded file'); }
  const engines = await registeredEngines(store);
  const jobId = randomBytes(6).toString('hex'), token = randomBytes(24).toString('hex');
  await store.records.update('models', modelId, cur => ({ tiling: { ...(cur.tiling || {}), status: 'queued', jobId, taskId: ctx.item.id, requestedEngine: input.engine,
    error: null, reportHash: sha256(token) } }));
  const call = await signed({
    jobId, modelId, source: { path: model.source.path }, engine: input.engine || 'auto', options: tilingOptions(input.options), engines,
    report: { url: `${input.reportBase}/v1/models/${encodeURIComponent(modelId)}/tiling/report`, token },
  }, '');
  await axios.post(`${tilerUrl()}/jobs`, call.data, { headers: call.headers, timeout: 60000 }).catch(async (e: any) => {
    const status = e?.response?.status, message = e?.response?.data?.message;
    const passing = !status || status >= 502;
    if (!passing) {
      await store.records.update('models', modelId, cur => (cur.tiling?.jobId === jobId
        ? { tiling: { ...cur.tiling, status: 'failed', error: message || 'The tiler refused the job', finishedAt: store.now(), reportHash: null } } : null)).catch(() => null);
    }
    throw fail(passing ? 503 : 400, message || 'The tiler is not available');      // 503: the queue tries again
  });
  await ctx.progress('Sent to the tiler');
  for (;;) {
    ctx.check();
    await new Promise(r => setTimeout(r, 5000));
    const t = (await store.records.get('models', modelId))?.tiling;
    if (!t || t.jobId !== jobId) { return { replaced: true }; }               // removed, or tiled again meanwhile
    if (t.status === 'ready') { return { status: 'ready', format: t.format || null, engine: t.engine || null }; }
    if (t.status === 'failed') { throw fail(422, t.error || 'The tiling failed'); }
    await ctx.progress(t.status === 'processing' ? 'Tiling' : 'Waiting for the tiler');
  }
}

/** A tiler's report on a job: written when the token is the job's and the job is still the model's. */
export async function reportTiling(store: Store, modelId: string, body: any): Promise<boolean> {
  const status = String(body?.status || '');
  if (!STATUSES.includes(status) || typeof body?.jobId !== 'string' || typeof body?.token !== 'string') { throw fail(400, 'A job, its token and a status are required'); }
  let taken = false;
  await store.records.update('models', modelId, cur => {
    const t = cur?.tiling;
    if (!t || t.jobId !== body.jobId || !t.reportHash || t.reportHash !== sha256(body.token)) { return null; }
    taken = true;
    const next: any = { ...t, status };
    for (const k of ['engine', 'format', 'version', 'entry', 'stats', 'external']) { if (body[k] !== undefined) { next[k] = body[k]; } }
    if (status === 'processing' && !body.external) { next.startedAt = store.now(); }
    if (status === 'failed') { next.error = String(body.error || 'The tiling failed').slice(0, 300); }
    if (status !== 'processing') { next.finishedAt = store.now(); next.reportHash = null; }
    return { tiling: next };
  });
  return taken;
}

/** The route the tiler reports to: mounted before the sign-in check (it carries the job's token instead). */
export function tilingReportRoute(store: Store): Router {
  const r = Router();
  r.post('/v1/models/:id/tiling/report', handler(async (req, res) => {
    if (!(await reportTiling(store, req.params.id, req.body || {}))) { throw fail(403, 'Not this job'); }
    res.json({ ok: true });
  }));
  return r;
}

export function modelRoutes(store: Store): { models: Router, assets: Router } {
  const models = Router(), assets = Router();
  const auth = (req: any) => String(req.headers.authorization || '');
  models.get('/tiling-engines', handler(async (req, res) => {
    const r = await axios.get(`${tilerUrl()}/engines`, { headers: { authorization: auth(req) }, timeout: 30000 })
      .catch(() => { throw fail(502, 'The tiler is not available'); });
    const own = (r.data?.engines || []).filter((e: any) => !String(e.id).startsWith('http:'));
    const registered = (await registeredEngines(store)).map(e => ({ id: `http:${e.id}`, title: e.title || e.id }));
    res.json({ default: r.data?.default || 'auto', engines: [...own, ...registered] });
  }));
  models.post('/:id/tiling', handler(async (req, res) => {
    res.json(await startTiling(store, res.locals.uid, auth(req), req.params.id, req.body || {}, apiBase(req)));
  }));
  assets.get('/:id/model-pass', handler(async (req, res) => {
    await assetFor(store, req.params.id, res.locals.uid, false);
    const ids = (await store.records.list('models', { assetId: req.params.id })).filter(m => !m.deleted).map(m => m.id);
    res.json({ ...(await tilePass(res.locals.uid, ids)), models: ids });
  }));
  return { models, assets };
}
