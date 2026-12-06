/**
 * The job worker on Postgres: runs the handlers (handlers.ts) for changes to records.
 *
 *   records ──(table trigger, same transaction)──▶ record_events (outbox) ──(dispatcher)──▶ pg-boss queues ──▶ handlers
 *
 * The outbox can't miss a change: it is written by the database in the change's own transaction. The dispatcher,
 * woken by NOTIFY (and every few seconds regardless), takes a batch of events (FOR UPDATE SKIP LOCKED, so several
 * workers can run), queues a job for each handler that follows that kind of change, then deletes the events. A crash
 * between the two queues a job again rather than losing it; handlers are safe to repeat. pg-boss runs the jobs, with
 * retries for a failed run.
 *
 *   node lib/jobs/worker.js   (DATABASE_URL; the API's Postgres)
 */
import '../http-agents';            // first: outgoing calls without Node's 5 s idle limit
import { Client, Pool } from 'pg';
import { applies, Handler, HANDLERS as TAG_HANDLERS, RecordChange } from './handlers';
import { ACTIVITY_HANDLERS, sendDigests } from './activity';
import { FINDINGS_HANDLERS } from './findings';
import { EVIDENCE_HANDLERS } from './evidence';
import { SUMMARY_HANDLERS } from './summaries';
import { PROPOSAL_HANDLERS } from './proposals';
import { PLANT_HANDLERS } from './plantmodules';
import { THERMAL_HANDLERS } from './thermal';
import { COUNTER_HANDLERS } from './counters';
import { MEDIA_HANDLERS } from '../media/prepare';
import { MAIL_HANDLERS } from './mail';
import { EVENT_HANDLERS } from './events';
import { sendWeeklyDue } from './reminders';
import { Store } from '../api/store';
import { pgStore } from '../api/pg-store';
import { ensureSchema } from '../schema';
import { useStoreIdentity } from '../access';
import { startWorkRunner } from '../work/runner';

const PgBoss = require('pg-boss');

export const JOBS_SCHEMA = `
create table if not exists record_events (
  seq bigserial primary key,
  kind text not null,
  id text not null,
  before jsonb,
  after jsonb,
  at timestamptz not null default now()
);
create or replace function records_outbox() returns trigger as $$
begin
  insert into record_events (kind, id, before, after) values (
    coalesce(new.kind, old.kind), coalesce(new.id, old.id),
    case when tg_op = 'INSERT' then null else old.data end,
    case when tg_op = 'DELETE' then null else new.data end);
  perform pg_notify('record_events', '');
  return null;
end $$ language plpgsql;
drop trigger if exists records_outbox on records;
create trigger records_outbox after insert or update or delete on records for each row execute function records_outbox();
`;

const BATCH = 200, POLL_MS = 5000;

/** Every handler the queue runs, by group. */
export const HANDLERS: Handler[] = [...TAG_HANDLERS, ...ACTIVITY_HANDLERS, ...FINDINGS_HANDLERS, ...EVIDENCE_HANDLERS,
  ...SUMMARY_HANDLERS, ...PROPOSAL_HANDLERS, ...PLANT_HANDLERS, ...THERMAL_HANDLERS, ...COUNTER_HANDLERS, ...MEDIA_HANDLERS, require('../api/photos').blurOnRequest, ...MAIL_HANDLERS,
  ...EVENT_HANDLERS];
/** A weather engine of the commercial module (alerts, forecast warnings), run when the licence allows it. */
async function weatherEngine(store: Store, feature: string, name: string): Promise<void> {
  if (!(await require('../features').featureAllowed(store, feature))) { return; }
  await require('../extensions').api(name)?.(store);
}
/** Jobs on a schedule (cron, time zone), in place of Cloud Scheduler. */
const SCHEDULED: { name: string, cron: string, tz: string, run: (store: Store) => Promise<any> }[] = [
  { name: 'daily-digest', cron: '0 7 * * *', tz: 'Europe/London', run: store => sendDigests(store) },
  { name: 'weekly-due-reminders', cron: '0 7 * * 1', tz: 'UTC', run: store => sendWeeklyDue(store) },
  // every asset an active method covers analysed each night (the AI plan F3: api/ai-methods.ts)
  { name: 'nightly-methods', cron: '30 2 * * *', tz: 'UTC', run: store => require('../api/ai-methods').analyseNightly(store) },
  // each organisation's model families with enough corrections since their latest training set get a new one (the AI plan F4a: api/ai-training.ts)
  // environmental data (docs/ENVIRONMENT.md): every hour, the cells due (daily, or more often in Professional and Enterprise)
  // then the assets hit by severe weather since (after-event alerts, environment/event-alerts.ts)
  { name: 'environment-pull', cron: '7 * * * *', tz: 'UTC', run: async store => {
    await require('../environment/pull').pullDue(store);
    await weatherEngine(store, 'weather-alerts', 'checkEventAlerts');
    // severe weather coming to assets with defects open (E6): every 3 hours, as the forecasts are fetched again
    if (new Date().getUTCHours() % 3 === 0) { await weatherEngine(store, 'weather-forecasts', 'checkForecastWarnings'); }
  } },
  // sensors' raw readings: each complete day archived to the file store, then those past retention dropped (sensor-store.ts)
  { name: 'sensor-archive', cron: '50 1 * * *', tz: 'UTC', run: () => require('../environment/sensor-store').archiveAndPrune(null) },
  // organisations' scheduled exports to their own storage, when due (data-export.ts; Enterprise)
  // how long personal data is kept: old emails cleared, deleted inspections and assets purged (retention.ts)
  { name: 'retention', cron: '20 3 * * *', tz: 'UTC', run: store => require('../retention').runRetention(store) },
  // disasters reported near assets (GDACS, slow: once a day), then what each asset went through between inspections
  { name: 'environment-disasters', cron: '40 3 * * *', tz: 'UTC', run: async store => {
    await require('../environment/gdacs').pullDisasters(store);
    await weatherEngine(store, 'weather-alerts', 'checkEventAlerts');
  } },
  { name: 'environment-exposure', cron: '10 4 * * *', tz: 'UTC', run: store => require('../environment/exposure').refreshExposure(store) },
  // the commercial module's (extensions.ts): data exports, …
  ...require('../extensions').extensions().flatMap((x: any) => x.crons || []),
];

export interface Worker {
  stop(): Promise<void>;
  /** Dispatch what is waiting now (tests). */ drain(): Promise<number>;
  /** Changes not yet dispatched plus jobs not yet done (tests: wait for the queue to be idle). */ pending(): Promise<number>;
}

/** Start the worker: the outbox, the dispatcher, and a queue per handler. */
export async function startWorker(connectionString: string, store: Store): Promise<Worker> {
  useStoreIdentity(store);              // the access checks some handlers make read this store
  const pool = new Pool({ connectionString, max: 8 });
  await ensureSchema(pool, 'jobs', JOBS_SCHEMA, 'record_events');
  const boss = new PgBoss({ connectionString, max: 10 });
  boss.on('error', (e: any) => console.error('jobs: queue error', e?.message || e));
  await boss.start();

  for (const h of HANDLERS) {
    // several at a time, checked for twice a second: a bulk change (a flight of images) mustn't hold up the next upload
    await boss.work(h.name, { teamSize: 8, teamConcurrency: 4, newJobCheckInterval: 500 }, async (job: any) => {
      const c: RecordChange = job.data;
      const id = (r: any) => r ? { ...r, id: c.id } : null;
      await h.run(store, { ...c, before: id(c.before), after: id(c.after) });
    });
  }

  for (const s of SCHEDULED) {
    await boss.schedule(s.name, s.cron, null, { tz: s.tz });
    await boss.work(s.name, async () => { await s.run(store); });
  }

  let draining: Promise<number> | null = null;
  const drainOnce = async (): Promise<number> => {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const r = await client.query('select seq, kind, id, before, after from record_events order by seq limit $1 for update skip locked', [BATCH]);
      // the batch's jobs queued in one insert (one send per job made dispatching the slow part)
      const jobs: any[] = [];
      for (const e of r.rows) {
        const change: RecordChange = { kind: e.kind, id: e.id, before: e.before, after: e.after };
        for (const h of HANDLERS) {
          if (applies(h, change)) { jobs.push({ name: h.name, data: change, retryLimit: 5, retryDelay: 5, retryBackoff: true }); }
        }
      }
      if (jobs.length) { await boss.insert(jobs); }
      if (r.rows.length) { await client.query('delete from record_events where seq = any($1::bigint[])', [r.rows.map((x: any) => x.seq)]); }
      await client.query('commit');
      return r.rows.length;
    } catch (e) {
      await client.query('rollback').catch(() => null);
      throw e;
    } finally { client.release(); }
  };
  const drain = async (): Promise<number> => {
    if (draining) { return draining; }
    draining = (async () => { let n = 0, got = 0; do { got = await drainOnce(); n += got; } while (got === BATCH); return n; })()
      .finally(() => { draining = null; });
    return draining;
  };

  const listener = new Client({ connectionString });
  await listener.connect();
  await listener.query('listen record_events');
  listener.on('notification', () => { drain().catch(e => console.error('jobs: dispatch failed', e?.message || e)); });
  const poll = setInterval(() => drain().catch(e => console.error('jobs: dispatch failed', e?.message || e)), POLL_MS);
  await drain();

  // the work queue's runner (work/runner.ts): long work, under the limits (WORK_RUNNER=off: none in this process)
  const runner = process.env.WORK_RUNNER === 'off' ? null : await startWorkRunner(pool, store);

  return {
    drain,
    async pending() {
      const r = await pool.query(`select (select count(*) from record_events) + (select count(*) from pgboss.job where state in ('created', 'retry', 'active')) as n`);
      return Number(r.rows[0].n);
    },
    async stop() { await runner?.stop(); clearInterval(poll); await listener.end().catch(() => null); await boss.stop({ graceful: true }).catch(() => null); await pool.end(); },
  };
}

if (require.main === module) {
  (async () => {
    const url = String(process.env.DATABASE_URL);
    // the data migrations first (migrations/; the API may be running them: then this waits for its lock); one that
    // failed is tried again every minute, so nothing here touches data a migration hasn't finished with
    const { runMigrations } = require('../migrations/runner');
    for (;;) {
      try { await runMigrations(url, require('../migrations/list').MIGRATIONS, 'jobs'); break; }
      catch (e: any) { console.error(`jobs worker waiting: ${e?.message || e}; trying again in a minute`); await new Promise(r => setTimeout(r, 60000)); }
    }
    const store = await pgStore(url);
    await startWorker(url, store);
    // the commercial module's long-running services (extensions.ts start: organisations' MQTT brokers, …);
    // MQTT_INTAKE=off: not in this process
    if (process.env.MQTT_INTAKE !== 'off') {
      for (const x of require('../extensions').extensions()) { if (x.start) { await x.start(store).catch((e: any) => console.error(`${x.name} could not start`, e?.message || e)); } }
    }
    console.log(`jobs worker: ${HANDLERS.map(h => h.name).join(', ')}; scheduled: ${SCHEDULED.map(s => `${s.name} (${s.cron} ${s.tz})`).join(', ')}`);
  })().catch(e => { console.error('the jobs worker could not start', e); process.exit(1); });
}
