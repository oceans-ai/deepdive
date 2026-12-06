/**
 * The work runner (kinds.ts): takes queued work from Postgres when it fits the limits, runs it, and keeps a lease on
 * it while it runs. Started by the jobs worker (jobs/worker.ts); several runners can share the queue (each choice is
 * made under one lock), and WORK_POOLS (comma separated) limits a runner to some pools (none: all of them).
 *
 * A runner that stops (a restart, a crash) stops renewing its leases: after LEASE_MS another runner puts that work
 * back in the queue (or fails it when it has been tried enough), so nothing waits for ever on a runner that's gone.
 */
import { cpus, hostname, totalmem } from 'os';
import { randomBytes } from 'crypto';
import { Pool } from 'pg';
import { Store } from '../api/store';
import { BEAT_MS, CostClass, LEASE_MS, limits, passing, WORK_KINDS, WorkItem } from './kinds';
import { subjectEnded } from './queue';
import { RUNS } from './runs';

export interface WorkContext {
  item: WorkItem;
  /** Asked to stop (cancelled, or past its time). */
  stopped(): boolean;
  /** Throws when asked to stop: call between steps. */
  check(): void;
  progress(text: string, pct?: number | null): Promise<void>;
}

export class Stopped extends Error { constructor(message: string) { super(message); } }
/** The stop when another runner has the work now: this one leaves it (and what it started) alone. */
export const TAKEN_BACK = 'Taken back by the queue';

const LOCK = 7713001;              // the advisory lock each choice is made under
const TICK_MS = 2000;

export interface WorkRunner { stop(): Promise<void>; /** Choose and start what fits now (tests). */ tick(): Promise<void>; running(): number; }

export async function startWorkRunner(pool: Pool, store: Store): Promise<WorkRunner> {
  const me = `${hostname()}-${process.pid}-${randomBytes(3).toString('hex')}`;
  const pools = String(process.env.WORK_POOLS || '').split(',').map(s => s.trim()).filter(Boolean);
  const serves = (p: string) => !pools.length || pools.includes(p);
  const running = new Map<string, { stop: string | null, done: Promise<void> }>();
  let stopping = false;

  // while this runner still has it (once taken back, another runner's run is not written over)
  const setMine = (id: string, fields: any) =>
    pool.query(`update records set data = data || $2::jsonb, updated_at = now() where kind = 'work' and id = $1 and data->>'runner' = $3`,
               [id, JSON.stringify(fields), me]);

  /** This runner's sign of life, with its machine (the operators' Processing card), every half minute. */
  let told = 0;
  async function signOfLife(): Promise<void> {
    if (Date.now() - told < BEAT_MS) { return; }
    told = Date.now();
    const info = { host: hostname(), cores: cpus().length, memGB: Math.round(totalmem() / 1024 ** 3 * 10) / 10, pools, beatMs: Date.now(), running: running.size };
    await pool.query(`insert into records (kind, id, data) values ('work_runners', $1, $2::jsonb)
                      on conflict (kind, id) do update set data = excluded.data, updated_at = now()`, [me, JSON.stringify(info)]);
    // runners silent for ten minutes have stopped
    await pool.query(`delete from records where kind = 'work_runners' and (data->>'beatMs')::bigint < $1`, [Date.now() - 600e3]);
  }

  /** Finished work is kept a week (the task list shows a day of it). */
  let swept = 0;
  async function sweep(): Promise<void> {
    if (Date.now() - swept < 3600e3) { return; }
    swept = Date.now();
    await pool.query(`delete from records where kind = 'work' and data->>'status' in ('done', 'failed', 'cancelled')
                      and (data->>'finishedMs')::bigint < $1`, [Date.now() - 7 * 24 * 3600e3]);
  }

  /** Work whose runner has gone: back in the queue, or failed when tried enough. */
  async function reap(): Promise<void> {
    const r = await pool.query(`select id, data from records where kind = 'work' and data->>'status' = 'running' and (data->>'leaseMs')::bigint < $1`,
                               [Date.now() - LEASE_MS]);
    for (const row of r.rows) {
      if (running.has(row.id)) { continue; }
      const d = row.data, kind = WORK_KINDS[d.type];
      const again = !d.cancel && kind && Number(d.attempts || 0) <= kind.retries;
      const upd = await pool.query(`update records set data = data || $2::jsonb, updated_at = now()
                                    where kind = 'work' and id = $1 and data->>'status' = 'running' and (data->>'leaseMs')::bigint < $3`,
        [row.id, JSON.stringify(again ? { status: 'queued', runner: null, leaseMs: null, progress: { text: 'Waiting to start again (the platform restarted)' } }
                                      : { status: d.cancel ? 'cancelled' : 'failed', finishedMs: Date.now(), runner: null,
                                          error: d.cancel ? 'Cancelled' : 'Stopped before it finished (the platform restarted)' }),
         Date.now() - LEASE_MS]);
      if (upd.rowCount && !again) { await subjectEnded(store, { ...d, id: row.id }, d.cancel ? 'Cancelled' : 'Stopped before it finished (the platform restarted)'); }
    }
  }

  /** The next piece of work that fits, marked running for this runner (or null). */
  async function claim(): Promise<WorkItem | null> {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('select pg_advisory_xact_lock($1)', [LOCK]);
      // the operators' settings (their Processing card): limits saved there, pools paused
      const set = (await c.query(`select data from records where kind = 'installation' and id = 'processing'`)).rows[0]?.data || {};
      const L = limits(set.limits);
      const paused = new Set<string>(Array.isArray(set.paused) ? set.paused : []);
      const run = (await c.query(`select data->>'cls' as cls, data->>'pool' as pool, data->>'uid' as uid, data->>'orgId' as org
                                  from records where kind = 'work' and data->>'status' = 'running'`)).rows;
      const waiting = (await c.query(`select id, data from records where kind = 'work' and data->>'status' = 'queued'
                                      order by (data->>'queuedMs')::bigint limit 2000`)).rows
        .map((x: any) => ({ ...x.data, id: x.id }) as WorkItem)
        .filter(w => RUNS[w.type] && WORK_KINDS[w.type] && serves(w.pool) && !paused.has(w.pool) && !(Number(w.notBeforeMs) > Date.now()));
      if (!waiting.length) { await c.query('commit'); return null; }
      const count = (f: (x: any) => boolean) => run.filter(f).length;
      const fits = (w: WorkItem) => {
        const cls = w.cls as CostClass;
        return count(x => x.cls === cls) < (L.running[cls] ?? 1)
          && (L.pools[w.pool] == null || count(x => x.pool === w.pool) < L.pools[w.pool])
          && count(x => x.cls === cls && x.uid === w.uid) < (L.perUser[cls] ?? 1)
          && (!w.orgId || count(x => x.cls === cls && x.org === w.orgId) < (L.perOrg[cls] ?? 1));
      };
      // people take turns: whoever started work least recently goes first, then whoever has waited longest
      const uids = Array.from(new Set(waiting.map(w => w.uid)));
      const last = new Map<string, number>((await c.query(
        `select data->>'uid' as uid, max((data->>'startedMs')::bigint) as at from records
         where kind = 'work' and data->>'uid' = any($1::text[]) and data ? 'startedMs' and data->>'startedMs' is not null group by 1`, [uids])).rows
        .map((x: any) => [x.uid, Number(x.at) || 0]));
      const first = new Map<string, number>();
      waiting.forEach(w => { if (!first.has(w.uid)) { first.set(w.uid, Number(w.queuedMs)); } });
      uids.sort((a, b) => (last.get(a) || 0) - (last.get(b) || 0) || (first.get(a)! - first.get(b)!));
      // what an operator moved to the front goes first (oldest first), when it fits
      let pick: WorkItem | null = waiting.filter(w => w.priority).find(fits) || null;
      for (const uid of pick ? [] : uids) {
        const theirs = waiting.filter(w => w.uid === uid).sort((a, b) => Number(a.rank) - Number(b.rank) || Number(a.queuedMs) - Number(b.queuedMs));
        pick = theirs.find(fits) || null;
        if (pick) { break; }
      }
      if (!pick) { await c.query('commit'); return null; }
      const now = Date.now();
      const fields = { status: 'running', startedMs: now, leaseMs: now, runner: me, attempts: Number(pick.attempts || 0) + 1, progress: null, cancel: false, priority: false };
      await c.query(`update records set data = data || $2::jsonb, updated_at = now() where kind = 'work' and id = $1`, [pick.id, JSON.stringify(fields)]);
      await c.query('commit');
      return { ...pick, ...fields } as WorkItem;
    } catch (e) {
      await c.query('rollback').catch(() => null);
      throw e;
    } finally { c.release(); }
  }

  function start(item: WorkItem): void {
    const kind = WORK_KINDS[item.type];
    const state = { stop: null as string | null, done: Promise.resolve() };
    const ctx: WorkContext = {
      item,
      stopped: () => !!state.stop,
      check: () => { if (state.stop) { throw new Stopped(state.stop); } },
      progress: async (text, pct = null) => { await setMine(item.id, { progress: { text, pct } }).catch(() => null); },
    };
    const timer = setTimeout(() => { state.stop = `Stopped: it ran longer than ${Math.round(kind.timeoutMs / 60000)} minutes`; }, kind.timeoutMs);
    // the lease renewed, and a cancel asked for noticed
    const beat = setInterval(async () => {
      const r = await pool.query(`update records set data = data || $2::jsonb, updated_at = now() where kind = 'work' and id = $1 and data->>'runner' = $3
                                  returning data->>'cancel' as cancel`, [item.id, JSON.stringify({ leaseMs: Date.now() }), me]).catch(() => null);
      if (r && !r.rowCount) { state.stop = TAKEN_BACK; }
      if (r?.rows[0]?.cancel === 'true') { state.stop = 'Cancelled'; }
    }, BEAT_MS);
    state.done = (async () => {
      let end: any;
      try {
        const result = await RUNS[item.type](store, item, ctx);
        end = state.stop ? { status: state.stop === 'Cancelled' ? 'cancelled' : 'failed', error: state.stop } : { status: 'done', result: result ?? null, error: null };
      } catch (e: any) {
        const stop = e instanceof Stopped ? e.message : state.stop;
        if (!stop && passing(e) && Number(item.attempts) <= kind.retries) {
          end = { status: 'queued', runner: null, leaseMs: null, notBeforeMs: Date.now() + 30e3 * Number(item.attempts),
                  progress: { text: `Waiting to try again (${e?.message || 'a service was unavailable'})` } };
        } else {
          end = { status: stop === 'Cancelled' ? 'cancelled' : 'failed', error: stop || e?.message || 'It failed' };
          if (!(e instanceof Stopped) && !stop) { console.error('work', item.type, item.id, e?.status || e?.code || '', e?.message || e); }
        }
      } finally { clearTimeout(timer); clearInterval(beat); }
      if (end.status !== 'queued') { end.finishedMs = Date.now(); }
      const ended = await setMine(item.id, end).catch(e => { console.error('work: could not record the end of', item.id, e?.message || e); return null; });
      if (ended?.rowCount && (end.status === 'failed' || end.status === 'cancelled')) { await subjectEnded(store, item, end.error); }
      running.delete(item.id);
      tick().catch(() => null);
    })();
    running.set(item.id, state);
  }

  let ticking: Promise<void> | null = null;
  async function tick(): Promise<void> {
    if (ticking) { return ticking; }
    ticking = (async () => {
      if (stopping) { return; }
      await sweep().catch(e => console.error('work: could not clear old work', e?.message || e));
      await signOfLife().catch(e => console.error('work: could not record its sign of life', e?.message || e));
      await reap();
      for (let n = 0; n < 50 && !stopping; n++) {
        const item = await claim();
        if (!item) { break; }
        start(item);
      }
    })().catch(e => console.error('work: could not choose work', e?.message || e)).finally(() => { ticking = null; });
    return ticking;
  }

  // a runner of this machine from before (a restart: the same host, a process that is gone) no longer counts
  await pool.query(`delete from records where kind = 'work_runners' and data->>'host' = $1`, [hostname()]).catch(() => null);
  const timer = setInterval(() => { tick(); }, TICK_MS);
  await tick();
  return {
    tick,
    running: () => running.size,
    // work under way is left to finish within a minute; what doesn't is taken back by another runner once its lease ends
    async stop() {
      stopping = true; clearInterval(timer);
      await pool.query(`delete from records where kind = 'work_runners' and id = $1`, [me]).catch(() => null);
      await Promise.race([Promise.all(Array.from(running.values()).map(s => s.done)), new Promise(r => setTimeout(r, 60e3))]);
    },
  };
}
