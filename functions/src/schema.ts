/**
 * The start-up schema of each part (the records and their triggers, the jobs' outbox, the change log, the audit log,
 * events, environmental data, …): tables, indexes and triggers made if missing.
 *
 * Run only when that part's SQL changed since it last ran in this database (the first start, or the first after an
 * update that changed it): its hash is kept in schema_applied. On every other start nothing is run, because even an
 * "if not exists" index or column, and replacing a trigger, take a lock on their table that waits for every open
 * transaction on it: run on each start, the API and the jobs worker (started together by an update, or restarted while
 * the other is busy) could deadlock with each other or with live writes, and the API then failed to start.
 *
 * When it does run: in one transaction, one part at a time across every process (an advisory lock), retried a few times
 * if Postgres still reports a deadlock or a lock it could not take in time.
 */
import { createHash } from 'crypto';
import type { Pool } from 'pg';

const LOCK = 727302;
const RETRY = ['40P01', '55P03'];   // deadlock detected, lock not available

/** Make `name`'s schema (`sql`) if it changed since it last ran here, or if its `table` is missing. */
export async function ensureSchema(db: Pool, name: string, sql: string, table: string): Promise<void> {
  const hash = createHash('sha256').update(sql).digest('hex');
  const done = async (c: { query: Pool['query'] }) => {
    const r = await c.query(`select (select hash from schema_applied where name = $1) as hash, to_regclass($2) is not null as present`, [name, table]);
    return r.rows[0].hash === hash && r.rows[0].present;
  };
  for (let attempt = 1; ; attempt++) {
    const c = await db.connect();
    try {
      await c.query(`create table if not exists schema_applied (name text primary key, hash text not null, at timestamptz not null default now())`);
      if (await done(c)) { return; }
      await c.query('begin');
      await c.query(`set local lock_timeout = '30s'`);
      await c.query('select pg_advisory_xact_lock($1)', [LOCK]);
      if (!(await done(c))) {
        await c.query(sql);
        await c.query(`insert into schema_applied (name, hash) values ($1, $2) on conflict (name) do update set hash = excluded.hash, at = now()`, [name, hash]);
      }
      await c.query('commit');
      return;
    } catch (e: any) {
      await c.query('rollback').catch(() => null);
      if (!RETRY.includes(e?.code) || attempt >= 5) { throw e; }
      console.warn(`schema ${name}: ${e.message}; trying again (${attempt})`);
      await new Promise(r => setTimeout(r, 1000 * attempt));
    } finally {
      c.release();
    }
  }
}
