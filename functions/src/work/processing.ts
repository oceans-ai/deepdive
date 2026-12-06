/**
 * The installation's operators' view of the work queue (the Processing card on /operator; the work queue plan, step A
 * slice 5): what runs and waits across everyone, the runners and their machines, and the limits.
 *
 * Operators see no organisation's data: each piece of work shows its kind ("Preparing a data set"), its organisation's
 * name, its class, pool and times, never its title or who queued it.
 *
 *   GET  /v1/operator/processing                      the whole picture (see `overview`)
 *   PUT  /v1/operator/processing/limits               { running?, perUser?, perOrg?, pools?, waitingPerUser? }   saved (the
 *                                                     whole set: what is left out goes back to the defaults)
 *   POST /v1/operator/processing/pools/:pool          { paused }   a pool paused (nothing new starts in it) or resumed
 *   POST /v1/operator/processing/tasks/:id/cancel     any waiting or running work stopped
 *   POST /v1/operator/processing/tasks/:id/front      waiting work started before the rest (still within the limits)
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from '../api/store';
import { handler } from '../api/http';
import { CostClass, DEFAULT_LIMITS, limits, RunnerInfo, suggestedFor, WORK_KINDS } from './kinds';
import { subjectEnded, typicalTimes } from './queue';

const CLASSES: CostClass[] = ['light', 'medium', 'heavy'];
const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/');

async function settingsOf(store: Store): Promise<{ limits: any, paused: string[] }> {
  const s = await store.records.get('installation', 'processing').catch(() => null);
  return { limits: s?.limits || {}, paused: Array.isArray(s?.paused) ? s!.paused : [] };
}

async function saveSettings(store: Store, uid: string, change: (cur: { limits: any, paused: string[] }) => any): Promise<void> {
  const cur = await settingsOf(store);
  const next = { ...cur, ...change(cur), updatedAt: store.now(), updatedBy: uid };
  if (await store.records.get('installation', 'processing')) { await store.records.update('installation', 'processing', () => next); }
  else { await store.records.create('installation', 'processing', next); }
}

/** A whole number in 0..max (0: nothing of that class runs), or the field left out. */
function count(v: any, what: string, max = 200): number | undefined {
  if (v === undefined || v === null || v === '') { return undefined; }
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > max) { throw bad(`${what}: a whole number from 0 to ${max}`); }
  return n;
}

function byClass(v: any, what: string): Record<string, number> | undefined {
  if (v === undefined || v === null) { return undefined; }
  if (typeof v !== 'object' || Array.isArray(v)) { throw bad(`${what}: light, medium and heavy`); }
  const out: Record<string, number> = {};
  for (const c of CLASSES) { const n = count(v[c], `${what} (${c})`); if (n !== undefined) { out[c] = n; } }
  return out;
}

/** The limits an operator saves, checked. */
export function checkedLimits(b: any): any {
  const out: any = {};
  for (const k of ['running', 'perUser', 'perOrg'] as const) { const x = byClass(b?.[k], k); if (x && Object.keys(x).length) { out[k] = x; } }
  if (b?.pools !== undefined && b.pools !== null) {
    if (typeof b.pools !== 'object' || Array.isArray(b.pools)) { throw bad('pools: a number for each pool'); }
    const pools: Record<string, number> = {};
    for (const [k, v] of Object.entries(b.pools)) {
      if (!/^[a-z0-9-]{1,40}$/.test(k)) { throw bad(`No such pool: ${k}`); }
      const n = count(v, `pools (${k})`);
      if (n !== undefined) { pools[k] = n; }
    }
    if (Object.keys(pools).length) { out.pools = pools; }
  }
  const w = count(b?.waitingPerUser, 'waitingPerUser', 1000);
  if (w) { out.waitingPerUser = w; }
  return out;
}

const poolsKnown = () => Array.from(new Set(Object.values(WORK_KINDS).map(k => k.pool))).filter(p => p !== 'check');

export async function overview(store: Store) {
  const set = await settingsOf(store);
  const L = limits(set.limits);
  const active = [...(await store.records.list('work', { status: 'running' })), ...(await store.records.list('work', { status: 'queued' }))];
  const runners = (await store.records.list('work_runners', {})).filter(r => Date.now() - Number(r.beatMs) < 120e3) as unknown as (RunnerInfo & { id: string })[];
  const orgIds = Array.from(new Set(active.map(d => String(d.orgId || '')).filter(Boolean)));
  const names = new Map<string, string>();
  for (const id of orgIds) { const o = await store.records.get('organisations', id).catch(() => null); names.set(id, o?.name || id); }
  const typical = await typicalTimes(store, Array.from(new Set(active.map(d => d.type))));
  const classes = Object.fromEntries(CLASSES.map(c => [c, {
    running: active.filter(d => d.cls === c && d.status === 'running').length, waiting: active.filter(d => d.cls === c && d.status === 'queued').length, limit: L.running[c],
  }]));
  const pools = Array.from(new Set([...poolsKnown(), ...active.map(d => d.pool), ...set.paused])).map(p => ({
    pool: p, running: active.filter(d => d.pool === p && d.status === 'running').length, waiting: active.filter(d => d.pool === p && d.status === 'queued').length,
    paused: set.paused.includes(p), limit: L.pools[p] ?? null,
  }));
  const orgs = orgIds.map(id => ({
    orgId: id, name: names.get(id),
    running: Object.fromEntries(CLASSES.map(c => [c, active.filter(d => d.orgId === id && d.cls === c && d.status === 'running').length])),
    waiting: active.filter(d => d.orgId === id && d.status === 'queued').length,
  })).sort((a, b) => b.waiting - a.waiting);
  // each machine counted once (several runners can share one)
  const machines = Array.from(new Map(runners.map(r => [r.host, r])).values());
  const cores = machines.reduce((a, r) => a + Number(r.cores || 0), 0), memGB = machines.reduce((a, r) => a + Number(r.memGB || 0), 0);
  const shown = (d: Doc) => ({
    id: d.id, kind: WORK_KINDS[d.type]?.label || d.type, cls: d.cls, pool: d.pool, status: d.status, org: names.get(String(d.orgId || '')) || null,
    queuedMs: d.queuedMs, startedMs: d.startedMs || null, attempts: d.attempts || 0, priority: !!d.priority, cancelling: !!d.cancel,
    pct: d.progress?.pct ?? null, typicalMs: typical.get(d.type) ?? null,
  });
  return {
    limits: L, saved: set.limits, defaults: DEFAULT_LIMITS, paused: set.paused,
    classes, pools, orgs,
    runners: runners.map(r => ({ id: r.id, host: r.host, cores: r.cores, memGB: r.memGB, pools: r.pools?.length ? r.pools : null, running: r.running,
                                 seenSecondsAgo: Math.round((Date.now() - Number(r.beatMs)) / 1000) })),
    machine: runners.length ? { cores, memGB: Math.round(memGB * 10) / 10 } : null,
    suggested: runners.length ? suggestedFor(cores, memGB) : null,
    tasks: [...active.filter(d => d.status === 'running').sort((a, b) => Number(a.startedMs) - Number(b.startedMs)),
            ...active.filter(d => d.status === 'queued').sort((a, b) => Number(!!b.priority) - Number(!!a.priority) || Number(a.queuedMs) - Number(b.queuedMs))]
      .slice(0, 200).map(shown),
  };
}

export function processingRoutes(store: Store, requireOperator: (uid: string) => Promise<void>): Router {
  const r = Router();
  const op = (fn: (req: any, res: any) => Promise<any>) => handler(async (req, res) => { await requireOperator(res.locals.uid); res.json(await fn(req, res)); });
  r.get('/', op(async () => overview(store)));
  r.put('/limits', op(async (req, res) => {
    const saved = checkedLimits(req.body || {});
    await saveSettings(store, res.locals.uid, () => ({ limits: saved }));
    return overview(store);
  }));
  r.post('/pools/:pool', op(async (req, res) => {
    const pool = String(req.params.pool);
    if (!Object.values(WORK_KINDS).some(k => k.pool === pool)) { throw bad(`No such pool: ${pool}`); }
    const paused = !!req.body?.paused;
    await saveSettings(store, res.locals.uid, cur => ({ paused: paused ? Array.from(new Set([...cur.paused, pool])) : cur.paused.filter(p => p !== pool) }));
    return overview(store);
  }));
  r.post('/tasks/:id/cancel', op(async req => {
    const id = req.params.id;
    if (!okId(id)) { throw bad('Say which work'); }
    const before = await store.records.update('work', id, cur => cur?.status === 'queued' ? { status: 'cancelled', finishedMs: Date.now(), error: 'Cancelled by the platform\'s operator' }
                                                                : cur?.status === 'running' ? { cancel: true } : null);
    if (!before) { throw new AccessError(404, 'No such work'); }
    if (before.status === 'queued') { await subjectEnded(store, before, 'Cancelled by the platform\'s operator'); }
    else if (before.status !== 'running') { throw new AccessError(409, 'It has already finished'); }
    return overview(store);
  }));
  r.post('/tasks/:id/front', op(async req => {
    const id = req.params.id;
    if (!okId(id)) { throw bad('Say which work'); }
    const before = await store.records.update('work', id, cur => cur?.status === 'queued' ? { priority: true } : null);
    if (!before) { throw new AccessError(404, 'No such work'); }
    if (before.status !== 'queued') { throw new AccessError(409, 'Only waiting work can be moved to the front'); }
    return overview(store);
  }));
  return r;
}
