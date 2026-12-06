/**
 * An organisation's own models (the AI plan, F4a part 2b; docs/AI.md): a detector fine-tuned on one of its training
 * sets by the built-in trainer (services/ai-trainer; AI_TRAINER_URL), each a numbered version of its family (a pack and
 * a capture), kept with what it learnt from and how it scored.
 *
 *   GET    /v1/orgs/:orgId/ai/models               its models, newest first: its staff
 *   POST   /v1/orgs/:orgId/ai/models               { trainingSetId, params?: {epochs, batch, imageSize} }: trained as
 *                                                   work (kind train-model, heavy, pool ai): its administrators
 *   GET    /v1/orgs/:orgId/ai/models/:id           one, with its scores: its staff
 *   DELETE /v1/orgs/:orgId/ai/models/:id           retired (kept: findings it proposed still say which it was)
 *   POST   /v1/ai/train/report                     the trainer reports (the model's own token)
 *
 *   POST   /v1/orgs/:orgId/ai/models/:id/use       { confirm? }: the family's model in use from now on (F4a part 2c): a
 *                                                   candidate once compared with the one in use on the same test images
 *                                                   (confirm when it scores lower); an earlier one to go back to: admins
 *   POST   /v1/orgs/:orgId/ai/models/:id/stop      no longer used (detection falls back to the first look): admins
 *   POST   /v1/orgs/:orgId/ai/models/:id/compare   compared again with the model in use: admins
 *   GET    /v1/orgs/:orgId/ai/models/:id/trial     how it did beside the engine in use on images reviewed since: staff
 *
 * The record (ai_models): { orgId, family, pack, modality, version, status (queued, training, ready, failed, retired),
 * stage (candidate: trained, not yet used; active: the family's model in use, one at a time; previous: used before, to
 * go back to), comparison (the model in use scored on this one's test images: {status, againstId, againstVersion,
 * against, candidate}), history [{event, at, by, replaced?}], trainingSetId, trainingSetVersion, classes, params,
 * trigger (person, auto), progress, metrics {val, test, history, bestEpoch, base, images, seconds}, path, files,
 * model, version, error, taskId, createdBy, createdAt, trainedAt }.
 *
 * A model starts from the family's latest ready model when its classes are the same (it learns on from it) and neither it
 * nor any model it learnt on from trained on one of the new set's test images, else from
 * the COCO-pretrained weights (and from those when the previous model is of another kind). The model's files go to storage through upload links: the trainer holds no keys.
 * A set made by itself (enough corrections: api/ai-training.ts) is trained by itself too, when it has enough labels.
 */
import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError, can, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { readFile, serviceReadLink, serviceWriteLink } from './files';
import { aiLinksOf } from '../ai-images';
import { signed } from './services';
import { enqueue } from '../work/queue';
import type { WorkContext } from '../work/runner';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** Labels a set needs in train before a model is trained on it. */
export const MIN_TRAIN_LABELS = Number(process.env.AI_MIN_TRAIN_LABELS) || 10;
const FILES: Record<string, string> = { 'model.safetensors': 'application/octet-stream', 'config.json': 'application/json',
                                        'preprocessor_config.json': 'application/json', 'metrics.json': 'application/json' };
const START_FILES = ['model.safetensors', 'config.json', 'preprocessor_config.json'];
const SIZES = [320, 480, 576, 640, 800];   // RF-DETR medium learnt at 576

export function trainerBase(): string {
  const base = (process.env.AI_TRAINER_URL || '').replace(/\/$/, '');
  if (!base) { throw fail(422, 'The trainer is not set up on this installation (AI_TRAINER_URL)'); }
  return base;
}

export function paramsOf(p: any) {
  const int = (v: any, lo: number, hi: number, d: number, what: string) => {
    if (v === undefined || v === null || v === '') { return d; }
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) { throw fail(400, `${what}: a whole number from ${lo} to ${hi}`); }
    return n;
  };
  const imageSize = int(p?.imageSize, 320, 800, 576, 'imageSize');
  if (!SIZES.includes(imageSize)) { throw fail(400, `imageSize: one of ${SIZES.join(', ')}`); }
  return { epochs: int(p?.epochs, 1, 300, 50, 'epochs'), batch: int(p?.batch, 1, 32, 4, 'batch'), imageSize };
}


/** The family's latest ready model with the same classes: what a new one learns on from. */
async function startingModel(store: Store, m: any, testIds: Set<string> = new Set()): Promise<any | null> {
  const keys = (m.classes || []).map((c: any) => c.key).join('|');
  const ready = (await store.records.list('ai_models', { orgId: m.orgId }))
    .filter((x: any) => x.id !== m.id && x.family === m.family && x.status === 'ready' && (x.classes || []).map((c: any) => c.key).join('|') === keys && x.files?.['model.safetensors'])
    .sort((a: any, b: any) => Number(b.version) - Number(a.version));
  // not one that learnt from (or learnt on from a model that learnt from) any of this set's test images: the new
  // model would be scored on pictures it had seen, e.g. after a fixed test set was made from images trained on before
  for (const x of ready) {
    if (!testIds.size || !(await learntFromAny(store, x, testIds))) { return x; }
  }
  return null;
}

/** Whether a model, or any it learnt on from, had one of these images on the train or val side of its set. */
async function learntFromAny(store: Store, model: any, ids: Set<string>): Promise<boolean> {
  const seen = new Set<string>();
  for (let x = model; x && !seen.has(x.id); x = x.startedFrom?.id ? await store.records.get('ai_models', x.startedFrom.id) : null) {
    seen.add(x.id);
    const set = x.trainingSetId ? await store.records.get('ai_training_sets', x.trainingSetId) : null;
    if (!set?.path) { return true; }                       // can't tell what it learnt from: not learnt on from
    const coco = JSON.parse((await readFile(set.path)).toString());
    if ((coco.images || []).some((im: any) => im.split !== 'test' && ids.has(im.imageId))) { return true; }
  }
  return false;
}

/** The queue's run: the set's images and labels sent to the trainer, held until it reports ready or failed. */
export async function runTraining(store: Store, _uid: string, input: any, ctx: WorkContext) {
  const m = await store.records.get('ai_models', String(input?.modelId || ''));
  if (!m) { throw fail(404, 'This model has been removed'); }
  const set = await store.records.get('ai_training_sets', m.trainingSetId);
  if (!set?.path) { throw fail(422, 'Its training set is gone'); }
  await ctx.progress('Reading the training set');
  const coco = JSON.parse((await readFile(set.path)).toString());
  const cats = new Map<number, string>((coco.categories || []).map((c: any) => [c.id, c.name] as [number, string]));
  const anns = new Map<number, any[]>();
  for (const a of coco.annotations || []) {
    const list = anns.get(a.image_id) || [];
    list.push({ class: cats.get(a.category_id), bbox: a.bbox, weight: a.weight ?? 1 });
    anns.set(a.image_id, list);
  }
  const images: any[] = [];
  for (const im of coco.images || []) {
    const links = await aiLinksOf(store, im.imageId, im.file_name, 24 * 3600);   // the original, when it holds more
    images.push({ id: im.imageId, url: links.url, ...(links.fallbackUrl ? { fallbackUrl: links.fallbackUrl } : {}), width: im.width, height: im.height, split: im.split, annotations: anns.get(im.id) || [],
                  complete: im.complete !== false, hardNegatives: im.hardNegatives || [], ignore: im.ignore || [],     // (sets before 2026-11-19: complete)
                  ...(im.regions ? { regions: im.regions } : {}) });
  }
  const upload: Record<string, { url: string, contentType: string }> = {};
  for (const [name, type] of Object.entries(FILES)) { upload[name] = { url: await serviceWriteLink(`${m.path}${name}`, type, 24 * 3600), contentType: type }; }
  const from = await startingModel(store, m, new Set((coco.images || []).filter((im: any) => im.split === 'test').map((im: any) => im.imageId)));
  const init = from ? Object.fromEntries(await Promise.all(START_FILES.map(async n => [n, await serviceReadLink(`${from.path}${n}`, 24 * 3600)] as [string, string]))) : null;
  const jobId = randomBytes(6).toString('hex'), token = randomBytes(24).toString('hex');
  await store.records.update('ai_models', m.id, () => ({ status: 'queued', jobId, reportHash: sha256(token), taskId: ctx.item.id, error: null,
                                                         startedFrom: from ? { id: from.id, version: from.version } : null }));
  const base = trainerBase();
  const body = { jobId, family: m.family, classes: m.classes, images, params: m.params, init, upload, callback: { url: `${input.reportBase}/v1/ai/train/report`, token } };
  const req = await signed(body, '');
  await axios.post(`${base}/train`, req.data, { headers: req.headers, timeout: 120000, maxRedirects: 0, maxBodyLength: Infinity }).catch((e: any) => {
    const status = e?.response?.status;
    throw fail(!status || status >= 502 ? 503 : 400, e?.response?.data?.message || 'The trainer is not available');
  });
  for (;;) {
    try { ctx.check(); } catch (e) {
      const c = await signed({}, '');
      await axios.post(`${base}/jobs/${jobId}/cancel`, c.data, { headers: c.headers, timeout: 15000 }).catch(() => null);
      throw e;
    }
    await new Promise(res => setTimeout(res, 5000));
    const cur = await store.records.get('ai_models', m.id);
    if (!cur || cur.jobId !== jobId) { return { replaced: true }; }
    if (cur.status === 'ready') { return { status: 'ready', map50: cur.metrics?.val?.map50 ?? null }; }
    if (cur.status === 'failed') { throw fail(422, cur.error || 'Training failed'); }
    const p = cur.progress || {};
    await ctx.progress(p.stage === 'training' ? `Training: epoch ${p.epoch} of ${p.epochs}${p.best !== undefined ? `, best val AP50 ${Math.round(p.best * 100)} %` : ''}`
      : p.stage === 'fetching' ? `Fetching the images (${p.done || 0} of ${p.total || images.length})` : 'Starting');
  }
}

export async function reportTraining(store: Store, b: any): Promise<boolean> {
  if (typeof b?.jobId === 'string') {
    const c = (await store.records.list('ai_models', { evalJobId: b.jobId }))[0];
    if (c) { return reportComparison(store, c, b); }
  }
  const m = typeof b?.jobId === 'string' ? (await store.records.list('ai_models', { jobId: b.jobId }))[0] : null;
  if (!m || !m.reportHash || typeof b?.token !== 'string' || m.reportHash !== sha256(b.token)) { return false; }
  const status = String(b.status || '');
  const done = (s: string) => store.records.update('ai_training_sets', m.trainingSetId, cur => cur?.training?.modelId === m.id ? { training: { ...cur.training, status: s } } : null);
  if (status === 'processing') {
    const p = Object.fromEntries(['stage', 'done', 'total', 'epoch', 'epochs', 'loss', 'valMap50', 'best', 'bestEpoch'].filter(k => b[k] !== undefined).map(k => [k, b[k]]));
    await store.records.update('ai_models', m.id, c => c.jobId === m.jobId ? { status: 'training', progress: p } : null);
    return true;
  }
  if (status === 'failed') {
    await store.records.update('ai_models', m.id, () => ({ status: 'failed', error: String(b.error || 'Training failed').slice(0, 400), reportHash: null, finishedAt: store.now() }));
    await done('failed');
    return true;
  }
  if (status !== 'ready') { throw fail(400, 'A status: processing, ready or failed'); }
  const files = typeof b.files === 'object' && b.files ? Object.fromEntries(Object.entries(b.files).filter(([k]) => k in FILES).map(([k, v]) => [k, Number(v) || 0])) : {};
  if (!files['model.safetensors']) {
    await store.records.update('ai_models', m.id, () => ({ status: 'failed', error: 'The trainer sent no model', reportHash: null, finishedAt: store.now() }));
    await done('failed');
    return true;
  }
  const mt = b.metrics || {};
  const metrics = { val: mt.val || null, test: mt.test || null, valFrom: mt.valFrom || 'val', history: (mt.history || []).slice(0, 300), bestEpoch: mt.bestEpoch ?? null, epochs: mt.epochs ?? null,
                    base: mt.base || null, baseModel: mt.baseModel || null, images: mt.images || null, seconds: mt.seconds ?? null, device: mt.device || null };
  // the trainer learns on from the previous model only when it is the same kind (a base changed since starts afresh)
  await store.records.update('ai_models', m.id, (cur: any) => ({ status: 'ready', metrics, files, model: String(b.model || '').slice(0, 200), modelVersion: String(b.version ?? '').slice(0, 50),
                                                        startedFrom: metrics.base === 'previous' ? (cur?.startedFrom ?? null) : null,
                                                        progress: null, reportHash: null, trainedAt: store.now() }));
  await done('ready');
  // a candidate is compared with the family's model in use on its own held-out test images
  const ready = await store.records.get('ai_models', m.id);
  if (ready) { await queueComparison(store, ready, ready.reportBase || '', ready.createdBy || '').catch(() => null); }
  return true;
}

const keysOf = (m: any) => (m?.classes || []).map((c: any) => c.key).join('|');

/** The family's model in use (stage active), if any. */
export async function inUse(store: Store, orgId: string, family: string): Promise<any | null> {
  if (!(await require('../features').featureAllowed(store, 'ai-training'))) { return null; }   // own models: Professional (kept, not used)
  return (await store.records.list('ai_models', { orgId })).find((x: any) => x.family === family && x.stage === 'active' && x.status === 'ready') || null;
}

/** The models in use, and the candidates on trial (the latest ready candidate newer than the one in use), of a pack. */
export async function modelsFor(store: Store, orgId: string | null, pack: string): Promise<{ inUse: any[], trials: any[] }> {
  if (!orgId || !(await require('../features').featureAllowed(store, 'ai-training'))) { return { inUse: [], trials: [] }; }   // own models: Professional
  const all = (await store.records.list('ai_models', { orgId })).filter((x: any) => x.pack === pack && x.status === 'ready');
  const out = { inUse: [] as any[], trials: [] as any[] };
  for (const modality of ['thermal', 'visual']) {
    const fam = all.filter((x: any) => x.modality === modality);
    const active = fam.find((x: any) => x.stage === 'active') || null;
    if (active) { out.inUse.push(active); }
    const cand = fam.filter((x: any) => x.stage === 'candidate' && (!active || Number(x.version) > Number(active.version)))
      .sort((a: any, b: any) => Number(b.version) - Number(a.version))[0];
    if (cand) { out.trials.push(cand); }
  }
  return out;
}

/** A model's files as links for the installation's own services. */
export async function modelLinks(m: any, seconds = 6 * 3600): Promise<Record<string, string>> {
  return Object.fromEntries(await Promise.all(START_FILES.map(async n => [n, await serviceReadLink(`${m.path}${n}`, seconds)] as [string, string])));
}

/** The confidence a model detects at: the one that did best on validation. */
export const thresholdOf = (m: any) => Number(m?.metrics?.val?.at?.threshold) || 0.3;

/** Queues the comparison of a candidate with the family's model in use (or says why there is none). */
export async function queueComparison(store: Store, m: any, reportBase: string, uid: string) {
  if (m.status !== 'ready' || m.stage === 'active') { return null; }
  const active = await inUse(store, m.orgId, m.family);
  const none = (reason: string) => store.records.update('ai_models', m.id, () => ({ comparison: { status: 'none', reason } }));
  if (!active) { await none('No model of this family is in use yet: detection is the open-vocabulary first look'); return null; }
  if (active.id === m.id) { return null; }
  if (keysOf(active) !== keysOf(m)) { await none(`v${active.version}, in use, looks for other classes: compare them on their trials`); return null; }
  if (!m.metrics?.test?.truths) { await none('Its training set has no held-out test images with defects'); return null; }
  if (!reportBase) { await none('Where the trainer reports to is not known (PLATFORM_API_URL)'); return null; }
  await store.records.update('ai_models', m.id, () => ({ comparison: { status: 'queued', againstId: active.id, againstVersion: active.version } }));
  const q = await enqueue(store, { type: 'evaluate-model', uid: uid || m.createdBy, orgId: m.orgId, projectId: null, assetId: null, subject: `ai_models/${m.id}`,
                                   key: `evaluate-model:${m.id}:${active.id}`, title: `AI: comparing ${m.family} v${m.version} with v${active.version}`,
                                   input: { modelId: m.id, againstId: active.id, reportBase } });
  await store.records.update('ai_models', m.id, (cur: any) => ({ comparison: { ...(cur.comparison || {}), taskId: q.taskId } }));
  return q;
}

/** The queue's run: the model in use sent to the trainer with the candidate's test images, held until it reports. */
export async function runComparison(store: Store, _uid: string, input: any, ctx: WorkContext) {
  const m = await store.records.get('ai_models', String(input?.modelId || ''));
  const against = await store.records.get('ai_models', String(input?.againstId || ''));
  if (!m || !against) { throw fail(404, 'A model has been removed'); }
  const set = await store.records.get('ai_training_sets', m.trainingSetId);
  if (!set?.path) { throw fail(422, 'Its training set is gone'); }
  await ctx.progress('Reading the test images');
  const coco = JSON.parse((await readFile(set.path)).toString());
  const cats = new Map<number, string>((coco.categories || []).map((c: any) => [c.id, c.name] as [number, string]));
  const anns = new Map<number, any[]>();
  for (const a of coco.annotations || []) { anns.set(a.image_id, [...(anns.get(a.image_id) || []), { class: cats.get(a.category_id), bbox: a.bbox, weight: a.weight ?? 1 }]); }
  const images: any[] = [];
  for (const im of (coco.images || []).filter((x: any) => x.split === 'test')) {
    const links = await aiLinksOf(store, im.imageId, im.file_name, 6 * 3600);
    images.push({ id: im.imageId, url: links.url, ...(links.fallbackUrl ? { fallbackUrl: links.fallbackUrl } : {}), width: im.width, height: im.height, split: 'test', annotations: anns.get(im.id) || [],
                  ...(im.regions ? { regions: im.regions } : {}) });
  }
  if (!images.length) { throw fail(422, 'Its training set has no test images'); }
  const jobId = randomBytes(6).toString('hex'), token = randomBytes(24).toString('hex');
  await store.records.update('ai_models', m.id, (cur: any) => ({ evalJobId: jobId, evalHash: sha256(token),
    comparison: { ...(cur.comparison || {}), status: 'scoring', againstId: against.id, againstVersion: against.version, taskId: ctx.item.id } }));
  const base = trainerBase();
  const body = { jobId, classes: m.classes, images, model: await modelLinks(against), threshold: thresholdOf(against), callback: { url: `${input.reportBase}/v1/ai/train/report`, token } };
  const req = await signed(body, '');
  await axios.post(`${base}/evaluate`, req.data, { headers: req.headers, timeout: 120000, maxRedirects: 0, maxBodyLength: Infinity }).catch((e: any) => {
    const status = e?.response?.status;
    throw fail(!status || status >= 502 ? 503 : 400, e?.response?.data?.message || 'The trainer is not available');
  });
  for (;;) {
    try { ctx.check(); } catch (e) {
      const c = await signed({}, '');
      await axios.post(`${base}/jobs/${jobId}/cancel`, c.data, { headers: c.headers, timeout: 15000 }).catch(() => null);
      throw e;
    }
    await new Promise(res => setTimeout(res, 3000));
    const cur = await store.records.get('ai_models', m.id);
    if (!cur || cur.evalJobId !== jobId) { return { replaced: true }; }
    if (cur.comparison?.status === 'ready') { return { status: 'ready', against: cur.comparison.against?.map50 ?? null, candidate: cur.comparison.candidate?.map50 ?? null }; }
    if (cur.comparison?.status === 'failed') { throw fail(422, cur.comparison.error || 'The comparison failed'); }
    await ctx.progress(`Scoring v${against.version} on v${m.version}'s test images`);
  }
}

async function reportComparison(store: Store, c: any, b: any): Promise<boolean> {
  if (!c.evalHash || typeof b?.token !== 'string' || c.evalHash !== sha256(b.token)) { return false; }
  const status = String(b.status || '');
  if (status === 'processing') { return true; }
  if (status === 'failed') {
    await store.records.update('ai_models', c.id, (cur: any) => ({ evalHash: null, comparison: { ...(cur.comparison || {}), status: 'failed', error: String(b.error || 'The comparison failed').slice(0, 300) } }));
    return true;
  }
  if (status !== 'ready') { throw fail(400, 'A status: processing, ready or failed'); }
  const e = b.evaluation || {};
  await store.records.update('ai_models', c.id, (cur: any) => ({ evalHash: null, comparison: { ...(cur.comparison || {}), status: 'ready', at: store.now(),
    against: { map50: e.map50 ?? null, perClass: e.perClass || null, at: e.at || null, images: e.images ?? null },
    candidate: { map50: cur.metrics?.test?.map50 ?? null, perClass: cur.metrics?.test?.perClass || null, at: cur.metrics?.test?.at || null } } }));
  return true;
}

/** Whether the candidate scored lower than the model it was compared with, on the same test images. */
export const worseThan = (m: any) => m.comparison?.status === 'ready' && Number(m.comparison.candidate?.map50 ?? 0) < Number(m.comparison.against?.map50 ?? 0);

/** The family's model in use from now on (the one before kept to go back to). */
export async function use(store: Store, m: any, uid: string, confirm: boolean) {
  if (m.status !== 'ready') { throw fail(409, 'Only a trained model can be used'); }
  if (m.stage === 'active') { throw fail(409, 'It is in use already'); }
  const active = await inUse(store, m.orgId, m.family);
  if (m.stage === 'candidate' && active) {
    const compared = m.comparison?.status === 'ready' && m.comparison.againstId === active.id;
    const comparable = keysOf(active) === keysOf(m) && !!m.metrics?.test?.truths;
    if (comparable && !compared) {
      if (!['queued', 'scoring'].includes(m.comparison?.status) || m.comparison?.againstId !== active.id) { await queueComparison(store, m, m.reportBase || '', uid); }
      throw fail(409, `It is being compared with v${active.version} on the same test images first: try again when that is done`);
    }
    if (compared && worseThan(m) && !confirm) {
      throw fail(409, `It scores lower than v${active.version} on the same test images (${Math.round(m.comparison.candidate.map50 * 100)} % against ${Math.round(m.comparison.against.map50 * 100)} %): confirm to use it anyway`);
    }
  }
  const at = store.now();
  if (active) {
    await store.records.update('ai_models', active.id, (cur: any) => ({ stage: 'previous', history: [...(cur.history || []), { event: 'replaced', at, by: uid, replacedBy: m.id }].slice(-50) }));
  }
  await store.records.update('ai_models', m.id, (cur: any) => ({ stage: 'active', usedAt: at, usedBy: uid,
    history: [...(cur.history || []), { event: cur.stage === 'previous' ? 'used again' : 'used', at, by: uid, replaced: active?.id || null, confirmedLower: !!(confirm && worseThan(cur)) }].slice(-50) }));
  return { ok: true, replaced: active ? { id: active.id, version: active.version } : null };
}

const view = ({ reportHash, jobId, ...x }: any) => { void reportHash; void jobId; return x; };

export function aiModelRoutes(store: Store, apiBase: (req: any) => string): Router {
  const r = Router();
  const staff = async (orgId: string, uid: string) => { if (!(await isStaffIn(orgId, uid))) { throw fail(403, 'The organisation\'s staff see its models'); } };
  const admin = async (orgId: string, uid: string) => {
    if (!(await can(uid, 'administer', { orgId }, 'organisation'))) { throw fail(403, 'The organisation\'s administrators train and retire its models'); }
  };
  const modelOf = async (orgId: string, id: string) => {
    const m = await store.records.get('ai_models', id);
    if (!m || m.orgId !== orgId) { throw fail(404, 'No such model'); }
    return m;
  };

  r.get('/v1/orgs/:orgId/ai/models', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    const all = (await store.records.list('ai_models', { orgId: req.params.orgId }))
      .sort((a: any, b: any) => String(a.family).localeCompare(String(b.family)) || Number(b.version) - Number(a.version));
    res.json({ models: all.map(({ metrics, evalHash, evalJobId, ...m }: any) => ({ ...view(m), worse: worseThan({ ...m, metrics }), scores: metrics ? { val: metrics.val?.map50 ?? null, test: metrics.test?.map50 ?? null,
      at: metrics.val?.at || null, testAt: metrics.test?.at || null, bestEpoch: metrics.bestEpoch, epochs: metrics.epochs, base: metrics.base, seconds: metrics.seconds } : null })),
      minTrainLabels: MIN_TRAIN_LABELS, trainer: !!process.env.AI_TRAINER_URL });
  }));


  r.get('/v1/orgs/:orgId/ai/models/:id', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    const { evalHash, evalJobId, ...m } = await modelOf(req.params.orgId, req.params.id);
    void evalHash; void evalJobId;
    res.json(view(m));
  }));


  r.post('/v1/orgs/:orgId/ai/models/:id/stop', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    const m = await modelOf(req.params.orgId, req.params.id);
    if (m.stage !== 'active') { throw fail(409, 'It is not in use'); }
    await store.records.update('ai_models', m.id, (cur: any) => ({ stage: 'previous', history: [...(cur.history || []), { event: 'stopped', at: store.now(), by: res.locals.uid }].slice(-50) }));
    await require('./ai-levels').remeasure(store, res.locals.uid, req.params.orgId, m.family, apiBase(req));   // the first look's level again
    res.json({ ok: true });
  }));

  r.post('/v1/orgs/:orgId/ai/models/:id/compare', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    const m = await modelOf(req.params.orgId, req.params.id);
    if (m.status !== 'ready') { throw fail(409, 'Only a trained model can be compared'); }
    const q = await queueComparison(store, m, apiBase(req) || m.reportBase || '', res.locals.uid);
    res.json({ queued: !!q, comparison: (await store.records.get('ai_models', m.id))?.comparison || null });
  }));

  r.get('/v1/orgs/:orgId/ai/models/:id/trial', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    const { trialOf } = await import('./ai-trials');
    res.json(await trialOf(store, await modelOf(req.params.orgId, req.params.id)));
  }));

  r.delete('/v1/orgs/:orgId/ai/models/:id', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    const m = await modelOf(req.params.orgId, req.params.id);
    if (['queued', 'training'].includes(m.status)) { throw fail(409, 'It is being trained: cancel its work first'); }
    if (m.stage === 'active') { throw fail(409, 'It is in use: stop using it first'); }
    await store.records.update('ai_models', m.id, () => ({ status: 'retired', retiredBy: res.locals.uid, retiredAt: store.now() }));
    res.json({ ok: true });
  }));
  return r;
}

/** The trainer's report: a route without the user's sign-in (the model's own token is the check). */
export function aiTrainReportRoute(store: Store): Router {
  const r = Router();
  r.post('/v1/ai/train/report', handler(async (req: any, res) => {
    if (!(await reportTraining(store, req.body || {}))) { throw fail(403, 'Not this model'); }
    res.json({ ok: true });
  }));
  return r;
}
