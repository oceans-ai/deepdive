/**
 * Data migrations (the safe-updates plan, M1; internal): numbered, forward-only changes to the data and its tables,
 * run once per installation, in order, when the API or the jobs worker starts, before either touches the data.
 *
 * - schema_migrations records each: its id, what it does, the version that ran it, when, how long, and, for one that
 *   works in batches, how far it got (progress), so a restart carries on where it stopped.
 * - One runs them at a time: a Postgres advisory lock. The other waits, then finds them done.
 * - A migration not in batches runs in one transaction: it is applied whole or not at all. One in batches commits each
 *   batch with its progress, so it can be stopped at any point and resumed.
 * - While they run the API answers "Updating your data (step n of m)" (gate.ts); when one fails it stops there,
 *   records why, and the API keeps saying so until it is fixed (rerun at the next start, or the backup restored).
 *
 * - Data a newer version has converted (a migration recorded here that this code doesn't know) is refused: this version
 *   doesn't start on it, and says which version did it and how to get back (M2).
 *
 * Writing one: migrations/list.ts, and the rules in docs/DATA-CHANGES.md (expand, migrate, contract).
 */
import { Pool, PoolClient } from 'pg';

export interface Ctx {
  /** The connection the migration runs on (inside its transaction unless it works in batches). */
  db: PoolClient;
  log(msg: string): void;
  /** Work through one kind of record in batches (keyset by id), committing each batch with how far it got. `change`
   *  returns the records to write back (by id), or nothing. Only for migrations marked batched. */
  eachRecord(kind: string, change: (rows: { id: string, data: any }[]) => Promise<{ id: string, data: any }[] | void>, size?: number): Promise<number>;
  /** The records, as the store has them (list, get, update by a change, create), on the migration's own connection:
   *  for a migration that reuses the app's code on a few records (an organisation's packs). Inside its transaction
   *  unless batched. */
  records: MigrationRecords;
}
/** The part of the store's records a migration may use (api/store.ts; the same shapes). */
export interface MigrationRecords {
  /** Those of a kind; where: fields equal to these values (as the store's list), else all. */
  list(kind: string, where?: Record<string, any>): Promise<any[]>;
  get(kind: string, id: string): Promise<any | null>;
  update(kind: string, id: string, change: (before: any) => any): Promise<any | null>;
  create(kind: string, id: string, data: any): Promise<void>;
}
function recordsOn(c: PoolClient): MigrationRecords {
  const { toStored } = require('../api/pg-store');
  const doc = (r: any) => ({ ...r.data, id: r.id });
  return {
    list: async (kind, where) => (where && Object.keys(where).length
      ? await c.query('select id, data from records where kind = $1 and data @> $2::jsonb order by id', [kind, JSON.stringify(toStored(where))])
      : await c.query('select id, data from records where kind = $1 order by id', [kind])).rows.map(doc),
    get: async (kind, id) => { const r = (await c.query('select id, data from records where kind = $1 and id = $2', [kind, id])).rows[0]; return r ? doc(r) : null; },
    update: async (kind, id, change) => {
      const r = (await c.query('select id, data from records where kind = $1 and id = $2 for update', [kind, id])).rows[0];
      if (!r) { return null; }
      const before = doc(r), set = change(before);
      if (set && Object.keys(set).length) {
        await c.query('update records set data = data || $3::jsonb, updated_at = now() where kind = $1 and id = $2', [kind, id, JSON.stringify(toStored(set))]);
      }
      return before;
    },
    create: async (kind, id, data) => { await c.query('insert into records (kind, id, data) values ($1, $2, $3::jsonb)', [kind, id, JSON.stringify(toStored(data))]); },
  };
}
export interface Migration {
  /** '0001-baseline': four digits, then a name; never renumbered, never removed once released. */
  id: string;
  description: string;
  /** Works through many records: commits batch by batch (Ctx.eachRecord) and resumes after a stop. */
  batched?: boolean;
  /** What it uses from elsewhere (table definitions it runs), so its fingerprint covers them too (released.json). */
  inputs?: () => string[];
  run(ctx: Ctx): Promise<void>;
}

export const LOCK = 727311;               // pg_advisory_lock key for migrations (schema.ts uses 727302)
const TABLE = `
create table if not exists schema_migrations (
  id text primary key,
  description text not null,
  version text,
  state text not null,                    -- running, done, failed
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  took_ms integer,
  progress jsonb,
  error text
);`;

export interface State { phase: 'waiting' | 'running' | 'done' | 'failed' | 'newer-data'; step: number; of: number; current: string | null; error: string | null;
                        /** newer-data: the version that converted the data, and this one */ newer?: { by: string, here: string } }
/** What this process's run is doing (the API's gate reads it). */
export const state: State = { phase: 'waiting', step: 0, of: 0, current: null, error: null };

const version = (): string => { try { return require('../version').platformVersion(); } catch { return ''; } };

/** The ids recorded as done, in order. */
export async function applied(db: Pool | PoolClient): Promise<string[]> {
  await db.query(TABLE);
  return (await db.query(`select id from schema_migrations where state = 'done' order by id`)).rows.map((r: any) => r.id);
}

/** Run every migration not done yet, in id order. Throws (after recording it) when one fails. */
export async function runMigrations(connectionString: string, list: Migration[], who = 'api', log = (m: string) => console.log(`migrations (${who}): ${m}`)): Promise<string[]> {
  const ids = list.map(m => m.id);
  if (ids.some((id, i) => !/^\d{4}-[a-z0-9-]+$/.test(id) || (i > 0 && id <= ids[i - 1]))) { throw new Error('migrations must be numbered 0001-name, in order, each once'); }
  const pool = new Pool({ connectionString, max: 2 });
  const lockHolder = await pool.connect();
  const ran: string[] = [];
  try {
    state.phase = 'waiting';
    await lockHolder.query('select pg_advisory_lock($1)', [LOCK]);
    // data a newer version has already converted (migrations this code doesn't know, run or tried): this version
    // mustn't touch it (the safe-updates plan, M2). It says which version did it, and how to get back.
    const known = new Set(ids);
    await lockHolder.query(TABLE);
    const unknown = (await lockHolder.query('select id, version, state from schema_migrations order by id')).rows.filter((r: any) => !known.has(r.id));
    if (unknown.length) {
      const vs: string[] = unknown.map((r: any) => String(r.version || '')).filter(Boolean);
      const sem = vs.filter(v => /^\d+\.\d+\.\d+/.test(v)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const by = sem.pop() || vs.pop() || 'a newer version';
      const why = `this installation's data was updated by deepdive ${by}, newer than this version (${version() || 'unknown'}). `
        + `Run deepdive ${by} again (./deepdive update), or restore the backup taken before that update (./deepdive restore)`;
      Object.assign(state, { phase: 'newer-data', error: why, newer: { by, here: version() }, current: null });
      log(`REFUSED: ${why} (unknown migrations: ${unknown.map((r: any) => r.id).join(', ')})`);
      throw Object.assign(new Error(why), { newerData: true });
    }
    const done = new Set(await applied(lockHolder));
    const todo = list.filter(m => !done.has(m.id));
    Object.assign(state, { phase: todo.length ? 'running' : 'done', step: 0, of: todo.length, current: null, error: null });
    if (todo.length) { log(`${todo.length} to run: ${todo.map(m => m.id).join(', ')}`); }
    for (const m of todo) {
      state.step += 1; state.current = m.description;
      const started = Date.now();
      await lockHolder.query(`insert into schema_migrations (id, description, version, state) values ($1, $2, $3, 'running')
                              on conflict (id) do update set state = 'running', error = null, version = excluded.version`, [m.id, m.description, version()]);
      const c = await pool.connect();
      try {
        const ctx: Ctx = {
          db: c, log: (msg: string) => log(`${m.id}: ${msg}`), records: recordsOn(c),
          eachRecord: async (kind, change, size = 500) => {
            if (!m.batched) { throw new Error(`${m.id}: eachRecord is for batched migrations`); }
            const prog = (await c.query('select progress from schema_migrations where id = $1', [m.id])).rows[0]?.progress || {};
            let after: string = prog[kind] ?? '';
            if (prog[`${kind}:done`]) { return 0; }
            let n = 0;
            for (;;) {
              const rows = (await c.query('select id, data from records where kind = $1 and id > $2 order by id limit $3', [kind, after, size])).rows;
              if (!rows.length) { break; }
              await c.query('begin');
              try {
                const out = (await change(rows)) || [];
                for (const r of out) { await c.query('update records set data = $3::jsonb, updated_at = now() where kind = $1 and id = $2', [kind, r.id, JSON.stringify(r.data)]); }
                after = rows[rows.length - 1].id; n += rows.length;
                await c.query(`update schema_migrations set progress = coalesce(progress, '{}'::jsonb) || jsonb_build_object($2::text, $3::text) where id = $1`, [m.id, kind, after]);
                await c.query('commit');
              } catch (e) { await c.query('rollback').catch(() => null); throw e; }
            }
            await c.query(`update schema_migrations set progress = coalesce(progress, '{}'::jsonb) || jsonb_build_object($2::text, $3::text) where id = $1`, [m.id, `${kind}:done`, 'yes']);
            return n;
          },
        };
        if (m.batched) { await m.run(ctx); }
        else {
          await c.query('begin');
          try { await m.run(ctx); await c.query('commit'); } catch (e) { await c.query('rollback').catch(() => null); throw e; }
        }
      } catch (e: any) {
        const why = String(e?.message || e).slice(0, 2000);
        await lockHolder.query(`update schema_migrations set state = 'failed', error = $2, finished_at = now(), took_ms = $3 where id = $1`, [m.id, why, Date.now() - started]);
        Object.assign(state, { phase: 'failed', error: `${m.id}: ${why}` });
        log(`${m.id} FAILED: ${why}`);
        throw Object.assign(new Error(`migration ${m.id} failed: ${why}`), { migration: m.id });
      } finally { c.release(); }
      await lockHolder.query(`update schema_migrations set state = 'done', finished_at = now(), took_ms = $2, error = null where id = $1`, [m.id, Date.now() - started]);
      ran.push(m.id);
      log(`${m.id} done (${Date.now() - started} ms): ${m.description}`);
    }
    Object.assign(state, { phase: 'done', current: null });
    return ran;
  } finally {
    await lockHolder.query('select pg_advisory_unlock($1)', [LOCK]).catch(() => null);
    lockHolder.release();
    await pool.end().catch(() => null);
  }
}
