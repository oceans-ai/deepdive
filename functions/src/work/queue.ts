/**
 * Putting work in the queue, and a person's view of theirs (kinds.ts says how it is run). Written against the store,
 * so the API queues work on any store; the runner (runner.ts) takes it from Postgres.
 *
 *   GET  /v1/tasks                 the caller's work: waiting, running, and finished in the last day
 *   POST /v1/tasks/:id/cancel      waiting: taken out of the queue; running: asked to stop (at its next step)
 *   POST /v1/tasks/:id/retry       failed or cancelled: queued again (a new task, the same work)
 *   POST /v1/tasks/:id/move        { to: 'up' | 'down' | 'first' | 'last' }   one's own waiting work in another order
 *
 * Each task in the list carries its place in the queue and, when the platform has done that kind of work before, about
 * how long until it is done (estimateMs): the middle of its last runs' times, times the turns ahead of it.
 */
import { randomUUID } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from '../api/store';
import { handler } from '../api/http';
import { CostClass, Limits, limits, WORK_KINDS, WorkItem } from './kinds';

/** The limits in force, with what the installation's operators saved (kinds.ts limits). */
export async function limitsNow(store: Store): Promise<Limits> {
  return limits((await store.records.get('installation', 'processing').catch(() => null))?.limits);
}

const DAY = 24 * 3600e3;
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/');

export interface Queued { taskId: string; queued: true; position: number; existing?: boolean; }

/** Work queued for a person (or the same work already waiting or running: that one). */
export async function enqueue(store: Store, w: { type: string, uid: string, orgId: string, title?: string, projectId?: string | null,
                                                 assetId?: string | null, subject?: string | null, key?: string | null, input: any }): Promise<Queued> {
  const kind = WORK_KINDS[w.type];
  if (!kind) { throw new AccessError(500, `No such work: ${w.type}`); }
  if (w.key) {
    const same = (await store.records.list('work', { key: w.key })).filter(d => d.status === 'queued' || d.status === 'running');
    const waiting = same.find(d => d.status === 'queued');
    if (waiting) {
      // queued again before it started: the newer request's input (an upload that grew, say)
      await store.records.update('work', waiting.id, cur => cur?.status === 'queued' ? { input: { ...(cur.input || {}), ...(w.input || {}) } } : null);
      return { taskId: waiting.id, queued: true, position: await positionOf(store, waiting), existing: true };
    }
    if (same.length) { return { taskId: same[0].id, queued: true, position: 0, existing: true }; }
  }
  if (kind.cls !== 'light') {
    const mine = (await store.records.list('work', { uid: w.uid, status: 'queued' })).filter(d => d.cls !== 'light');
    if (mine.length >= (await limitsNow(store)).waitingPerUser) {
      throw new AccessError(429, `Your queue is full (${mine.length} waiting): try again when some of it has finished, or cancel some from the task list`);
    }
  }
  const now = Date.now(), id = randomUUID();
  const item: Omit<WorkItem, 'id'> = {
    type: w.type, title: w.title || kind.label, cls: kind.cls, pool: kind.pool, uid: w.uid, orgId: w.orgId || '',
    projectId: w.projectId || null, assetId: w.assetId || null, subject: w.subject || null, key: w.key || null, input: w.input || {},
    status: 'queued', rank: now, queuedMs: now, startedMs: null, finishedMs: null, leaseMs: null, runner: null, attempts: 0,
    progress: null, result: null, error: null,
  };
  await store.records.create('work', id, item);
  return { taskId: id, queued: true, position: await positionOf(store, { id, ...item }) };
}

/** About how many go before it: the same class's work waiting longer (people take turns, so it is a guide). */
export async function positionOf(store: Store, item: any): Promise<number> {
  if (item.status !== 'queued') { return 0; }
  const waiting = (await store.records.list('work', { status: 'queued', cls: item.cls }));
  return 1 + waiting.filter(d => d.id !== item.id && (d.uid === item.uid ? Number(d.rank) < Number(item.rank) : Number(d.queuedMs) < Number(item.queuedMs))).length;
}

/** Work that ended without running its own code to the end (cancelled while waiting, stopped by the runner): the
 *  record the app follows is told, so it doesn't wait on it. */
export async function subjectEnded(store: Store, item: any, error: string): Promise<void> {
  const subject = String(item?.subject || '');
  const [kind, id] = subject.split('/');
  if (item?.type === 'prepare-data-set' && /^projects\/[^/]+\/folders\/[^/]+$/.test(subject) && await store.dataSet(subject).catch(() => null)) {
    await store.updateDataSet(subject, { pipeline: { status: 'failed', error, at: store.now() } }).catch(() => null);
  }
  if (item?.type === 'analyse-layout' && kind === 'plant_layouts' && id) {
    await store.records.update('plant_layouts', id, cur => cur && ['queued', 'analysing'].includes(cur.status) ? { status: 'failed', error } : null).catch(() => null);
  }
  if (item?.type === 'read-standard' && kind === 'standard_documents' && id) {
    await store.records.update('standard_documents', id, cur => cur && ['queued', 'reading'].includes(cur.status) ? { status: 'failed', step: null, error } : null).catch(() => null);
  }
  if (item?.type === 'import-report' && kind === 'report_imports' && id) {
    await store.records.update('report_imports', id, cur => cur && ['queued', 'reading'].includes(cur.status) ? { status: 'failed', step: null, error } : null).catch(() => null);
  }
  if (item?.type === 'save-report-import' && kind === 'report_imports' && id) {
    await store.records.update('report_imports', id, cur => cur?.status === 'saving' ? { status: 'ready', step: null, error: `Saving stopped: ${error}` } : null).catch(() => null);
  }
  if (item?.type === 'propose-standard' && kind === 'standard_documents' && id) {
    await store.records.update('standard_documents', id, cur => cur?.proposal && ['queued', 'working'].includes(cur.proposal.status)
      ? { proposal: { ...cur.proposal, status: 'failed', step: null, error } } : null).catch(() => null);
  }
  if (item?.type === 'tile-model' && kind === 'models' && id) {
    // a report the tiler sends later is ignored (no report hash)
    await store.records.update('models', id, cur => cur?.tiling?.taskId === item.id && !['ready', 'failed'].includes(cur.tiling.status)
      ? { tiling: { ...cur.tiling, status: 'failed', error, finishedAt: store.now(), reportHash: null } } : null).catch(() => null);
  }
  if (item?.type === 'model-regions' && kind === 'models' && id) {
    await store.records.update('models', id, cur => cur?.regions3d?.taskId === item.id && !['ready', 'failed'].includes(cur.regions3d.status)
      ? { regions3d: { ...cur.regions3d, status: 'failed', error, finishedAt: store.now(), reportHash: null, step: null } } : null).catch(() => null);
  }
  if (item?.type === 'place-findings' && kind === 'models' && id) {
    await store.records.update('models', id, cur => cur?.findings3d?.taskId === item.id && !['ready', 'failed'].includes(cur.findings3d.status)
      ? { findings3d: { ...cur.findings3d, status: 'failed', error, finishedAt: store.now(), reportHash: null, step: null } } : null).catch(() => null);
  }
  if (['import-cameras', 'place-turbine-photos'].includes(item?.type) && kind === 'models' && id) {
    await store.records.update('models', id, cur => cur?.cameras?.taskId === item.id && !['ready', 'failed'].includes(cur.cameras.status)
      ? { cameras: { ...cur.cameras, status: 'failed', error, finishedAt: store.now(), reportHash: null, step: null } } : null).catch(() => null);
  }
  // the AI's work (the AI plan F4a): its record failed with the work (a report its service sends later is ignored: no report hash)
  if (item?.type === 'train-model' && kind === 'ai_models' && id) {
    const m = await store.records.update('ai_models', id, cur => cur && ['queued', 'training'].includes(cur.status)
      ? { status: 'failed', error, reportHash: null, progress: null, finishedAt: store.now() } : null).catch(() => null);
    if (m?.trainingSetId) {
      await store.records.update('ai_training_sets', m.trainingSetId, cur => cur?.training?.modelId === id ? { training: { ...cur.training, status: 'failed' } } : null).catch(() => null);
    }
  }
  if (item?.type === 'evaluate-model' && kind === 'ai_models' && id) {
    await store.records.update('ai_models', id, cur => cur?.comparison && ['queued', 'scoring'].includes(cur.comparison.status)
      ? { comparison: { ...cur.comparison, status: 'failed', error }, evalHash: null } : null).catch(() => null);
  }
  if (item?.type === 'training-set' && kind === 'ai_training_sets' && id) {
    await store.records.update('ai_training_sets', id, cur => cur && ['queued', 'building'].includes(cur.status) ? { status: 'failed', error } : null).catch(() => null);
  }
  if (item?.type === 'detect' && kind === 'ai_runs' && id) {
    await store.records.update('ai_runs', id, cur => cur && !['ready', 'failed'].includes(cur.status) ? { status: 'failed', error, reportHash: null, finishedAt: store.now() } : null).catch(() => null);
  }
  if (item?.type === 'reconstruct' && kind === 'models' && id) {
    // a report the service sends later is ignored (no report hash)
    await store.records.update('models', id, cur => cur?.reconstruction?.taskId === item.id && !['ready', 'failed'].includes(cur.reconstruction.status)
      ? { reconstruction: { ...cur.reconstruction, status: 'failed', error, finishedAt: store.now(), reportHash: null }, tiling: { status: 'failed', error: 'Not built' } } : null)
      .catch(() => null);
  }
}

/** The organisation a piece of work counts against: its inspection's or asset's. */
export const orgOf = (r: any) => String(r?.domain || r?.ownerOrg || '');

/** Work queued again (a retry): the record the app follows says it's waiting, as when it was first queued. */
export async function subjectQueued(store: Store, item: any, taskId: string): Promise<void> {
  const subject = String(item?.subject || '');
  const [kind, id] = subject.split('/');
  if (item?.type === 'prepare-data-set' && /^projects\/[^/]+\/folders\/[^/]+$/.test(subject) && await store.dataSet(subject).catch(() => null)) {
    await store.updateDataSet(subject, { pipeline: { status: 'queued', step: 'Waiting to start', at: store.now(), by: item.uid, taskId } }).catch(() => null);
  }
  if (item?.type === 'analyse-layout' && kind === 'plant_layouts' && id) {
    await store.records.update('plant_layouts', id, cur => cur ? { status: 'queued', error: null } : null).catch(() => null);
  }
  if (item?.type === 'read-standard' && kind === 'standard_documents' && id) {
    await store.records.update('standard_documents', id, cur => cur && !cur.removed ? { status: 'queued', step: 'Waiting to start', error: null, taskId } : null).catch(() => null);
  }
  if (item?.type === 'tile-model' && kind === 'models' && id) {
    await store.records.update('models', id, cur => cur ? { tiling: { ...(cur.tiling || {}), status: 'queued', jobId: null, taskId, error: null, reportHash: null } } : null)
      .catch(() => null);
  }
  if (item?.type === 'model-regions' && kind === 'models' && id) {
    await store.records.update('models', id, cur => cur?.regions3d ? { regions3d: { ...cur.regions3d, status: 'queued', jobId: null, taskId, error: null, reportHash: null } } : null).catch(() => null);
  }
  if (item?.type === 'place-findings' && kind === 'models' && id) {
    await store.records.update('models', id, cur => cur?.findings3d ? { findings3d: { ...cur.findings3d, status: 'queued', jobId: null, taskId, error: null, reportHash: null } } : null)
      .catch(() => null);
  }
  if (['import-cameras', 'place-turbine-photos'].includes(item?.type) && kind === 'models' && id) {
    await store.records.update('models', id, cur => cur?.cameras ? { cameras: { ...cur.cameras, status: 'queued', jobId: null, taskId, error: null, reportHash: null,
      step: 'Waiting to start' } } : null).catch(() => null);
  }
  if (item?.type === 'reconstruct' && kind === 'models' && id) {
    await store.records.update('models', id, cur => cur ? { reconstruction: { ...(cur.reconstruction || {}), status: 'queued', jobId: null, taskId, error: null,
      reportHash: null, step: 'Waiting to start', percent: 0 }, tiling: { status: 'waiting' } } : null).catch(() => null);
  }
}

/** The middle of the last runs' times of each kind of work (ms), from the work done lately. */
export async function typicalTimes(store: Store, types: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const type of Array.from(new Set(types))) {
    const took = (await store.records.list('work', { type, status: 'done' }))
      .filter(d => d.startedMs && d.finishedMs && !d.result?.replaced).sort((a, b) => Number(b.finishedMs) - Number(a.finishedMs)).slice(0, 20)
      .map(d => Number(d.finishedMs) - Number(d.startedMs)).sort((a, b) => a - b);
    if (took.length) { out.set(type, took[Math.floor(took.length / 2)]); }
  }
  return out;
}

/** What the task list shows of a piece of work. */
function shown(d: Doc, position: number, typical?: number, L: Limits = limits()) {
  let estimateMs: number | null = null, overdue = false;
  if (typical && d.status === 'queued') {
    estimateMs = typical * (Math.ceil(position / Math.max(1, L.running[d.cls as CostClass] || 1)) + 1);
  } else if (d.status === 'running') {
    // from its own progress when it says how far it has got, else from the kind's usual time
    const took = Date.now() - Number(d.startedMs || Date.now()), pct = Number(d.progress?.pct);
    // (past the usual time a guess is no use: "under a minute left" for an hour; the list says it is taking longer instead)
    estimateMs = pct >= 5 && pct < 100 ? Math.round(took * (100 - pct) / pct) : typical && took < typical ? typical - took : null;
    overdue = estimateMs == null && !!typical && took >= typical;
  }
  return { id: d.id, type: d.type, title: d.title, status: d.status, cls: d.cls, projectId: d.projectId || null, assetId: d.assetId || null,
           subject: d.subject || null, position, estimateMs, overdue, progress: d.progress || null, result: d.result ?? null, error: d.error || null,
           queuedMs: d.queuedMs, startedMs: d.startedMs || null, finishedMs: d.finishedMs || null, cancelling: !!d.cancel, attempts: d.attempts || 0 };
}

async function ownTask(store: Store, uid: string, id: string): Promise<Doc> {
  if (!okId(id)) { throw new AccessError(400, 'Say which task'); }
  const d = await store.records.get('work', id);
  if (!d || d.uid !== uid) { throw new AccessError(404, 'No such task'); }
  return d;
}

/** One's tasks, as the list shows them. */
export async function tasksOf(store: Store, uid: string) {
  const all = (await store.records.list('work', { uid }))
    .filter(d => d.status === 'queued' || d.status === 'running' || Date.now() - Number(d.finishedMs || 0) < DAY)
    .sort((a, b) => Number(b.queuedMs) - Number(a.queuedMs));
  const typical = await typicalTimes(store, all.filter(d => d.status === 'queued' || d.status === 'running').map(d => d.type));
  const L = await limitsNow(store);
  return Promise.all(all.map(async d => shown(d, await positionOf(store, d), typical.get(d.type), L)));
}

export function taskRoutes(store: Store): Router {
  const r = Router();
  r.get('/', handler(async (_req, res) => { res.json({ tasks: await tasksOf(store, res.locals.uid) }); }));
  r.post('/:id/cancel', handler(async (req, res) => {
    const d = await ownTask(store, res.locals.uid, req.params.id);
    if (d.status !== 'queued' && d.status !== 'running') { throw new AccessError(409, 'It has already finished'); }
    const before = await store.records.update('work', d.id, cur => cur.status === 'queued' ? { status: 'cancelled', finishedMs: Date.now(), error: 'Cancelled' }
                                                                : cur.status === 'running' ? { cancel: true } : null);
    if (before?.status === 'queued') { await subjectEnded(store, before, 'Cancelled'); }
    res.json(shown((await store.records.get('work', d.id))!, 0));
  }));
  r.post('/:id/retry', handler(async (req, res) => {
    const d = await ownTask(store, res.locals.uid, req.params.id);
    if (d.status !== 'failed' && d.status !== 'cancelled') { throw new AccessError(409, 'Only work that failed or was cancelled can be tried again'); }
    if (!WORK_KINDS[d.type]) { throw new AccessError(409, 'This kind of work can no longer be queued'); }
    const q = await enqueue(store, { type: d.type, uid: d.uid, orgId: d.orgId, title: d.title, projectId: d.projectId, assetId: d.assetId,
                                     subject: d.subject, key: d.key, input: d.input });
    if (!q.existing) { await subjectQueued(store, d, q.taskId); }
    res.json(q);
  }));
  r.post('/:id/move', handler(async (req, res) => {
    const d = await ownTask(store, res.locals.uid, req.params.id);
    const to = String(req.body?.to || '');
    if (!['up', 'down', 'first', 'last'].includes(to)) { throw new AccessError(400, 'Say where: up, down, first or last'); }
    if (d.status !== 'queued') { throw new AccessError(409, 'Only waiting work can be moved'); }
    const mine = (await store.records.list('work', { uid: res.locals.uid, status: 'queued' }))
      .sort((a, b) => Number(a.rank) - Number(b.rank) || Number(a.queuedMs) - Number(b.queuedMs));
    const at = mine.findIndex(x => x.id === d.id);
    const order = mine.filter(x => x.id !== d.id);
    const place = to === 'first' ? 0 : to === 'last' ? order.length : to === 'up' ? Math.max(0, at - 1) : Math.min(order.length, at + 1);
    order.splice(place, 0, mine[at]);
    // ranks rewritten in the new order (from the smallest one in use)
    const base = Math.min(...mine.map(x => Number(x.rank) || 0));
    for (let i = 0; i < order.length; i++) {
      if (Number(order[i].rank) !== base + i) {
        await store.records.update('work', order[i].id, cur => cur.status === 'queued' ? { rank: base + i } : null);
      }
    }
    res.json({ tasks: await tasksOf(store, res.locals.uid) });
  }));
  return r;
}
