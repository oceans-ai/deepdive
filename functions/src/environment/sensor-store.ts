/**
 * Where sensors' readings are kept over the years (integrations plan I3; docs/SENSOR-STORAGE.md):
 *
 *   raw        sensor_raw (one row per sensor and moment), kept RAW_DAYS: 90 days on plain Postgres, two years when the
 *              database has TimescaleDB, where sensor_raw becomes a hypertable (7-day chunks) compressed after 7 days
 *              (by sensor, in time order: about a tenth of the space). SENSOR_RAW_DAYS sets it; TIMESERIES=off keeps
 *              plain tables even where TimescaleDB is installed
 *   hourly     sensor_hours (min, max, mean, sum, n), kept for good: charts, conditions and exposure read these
 *   archive    every complete day of an organisation's raw readings written once to the platform's file store as a
 *              gzip CSV (sensor-archive/<org>/<yyyy>/<mm>/<yyyy-mm-dd>.csv.gz: sensor,t,v), and written again when late
 *              readings for that day arrive (sensor_archive_days: dirty). Raw rows are removed after RAW_DAYS only from
 *              days safely archived; past that, a sensor's raw readings are read back from the archive
 *
 * The jobs worker archives the days due and prunes every night (jobs/worker.ts sensor-archive).
 */
import { gunzipSync, gzipSync } from 'zlib';
import type { Pool } from 'pg';
import type { Store } from '../api/store';

export const ARCHIVE_PREFIX = 'sensor-archive';
let mode: { engine: 'postgres' | 'timescaledb', version: string | null } | null = null;

/** The raw readings' retention in days. */
export function rawDays(): number {
  const n = Number(process.env.SENSOR_RAW_DAYS);
  return Number.isFinite(n) && n >= 7 ? Math.round(n) : mode?.engine === 'timescaledb' ? 730 : 90;
}

export const STORE_SCHEMA = `
create table if not exists sensor_archive_days (
  org text not null,
  day date not null,
  dirty boolean not null default true,
  archived_at timestamptz,
  rows integer,
  bytes integer,
  key text,
  primary key (org, day)
);
create index if not exists sensor_archive_dirty on sensor_archive_days (dirty, day);
`;

/** TimescaleDB where the database has it: sensor_raw a compressed hypertable. Called once with the tables made. */
export async function setUpTimeseries(db: Pool): Promise<void> {
  mode = { engine: 'postgres', version: null };
  if (process.env.TIMESERIES === 'off') { return; }
  const avail = (await db.query(`select default_version, installed_version from pg_available_extensions where name = 'timescaledb'`).catch(() => ({ rows: [] }))).rows[0];
  if (!avail) { return; }
  try {
    await db.query(`create extension if not exists timescaledb`);
    await db.query(`select create_hypertable('sensor_raw', 't', chunk_time_interval => interval '7 days', migrate_data => true, if_not_exists => true)`);
    await db.query(`alter table sensor_raw set (timescaledb.compress, timescaledb.compress_segmentby = 'sensor', timescaledb.compress_orderby = 't')`);
    await db.query(`select add_compression_policy('sensor_raw', interval '7 days', if_not_exists => true)`);
    const v = (await db.query(`select extversion from pg_extension where extname = 'timescaledb'`)).rows[0]?.extversion || null;
    mode = { engine: 'timescaledb', version: v };
  } catch (e: any) {
    console.warn('sensor readings: TimescaleDB is there but could not be used, plain tables kept:', e?.message || e);
  }
}

/** The days a batch of readings touched, marked to be archived (again). */
export async function markDays(db: Pool, orgId: string | null | undefined, times: number[]): Promise<void> {
  if (!orgId || !times.length) { return; }
  const days = [...new Set(times.map(t => new Date(t).toISOString().slice(0, 10)))];
  await db.query(`insert into sensor_archive_days (org, day, dirty) select $1, d::date, true from unnest($2::text[]) as u(d)
                  on conflict (org, day) do update set dirty = true`, [orgId, days]);
}

const keyOf = (org: string, day: string) => `${ARCHIVE_PREFIX}/${org.replace(/[^A-Za-z0-9._-]/g, '_')}/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.csv.gz`;
const parse = (buf: Buffer) => gunzipSync(buf).toString('utf8').split('\n').slice(1).filter(Boolean).map(l => { const [s, t, v] = l.split(','); return { s, t, v: Number(v) }; });

/** One organisation's day written to the archive: what is in the database, with what an earlier archive held that it no longer does. */
export async function archiveDay(db: Pool, orgId: string, day: string): Promise<{ rows: number, bytes: number, key: string }> {
  const files = require('../api/files');
  const key = keyOf(orgId, day);
  const live = (await db.query(`select id from records where kind = 'sensors' and data->>'domain' = $1 and coalesce((data->>'deleted')::boolean, false) = false`, [orgId])).rows.map((r: any) => r.id);
  const rows = live.length ? (await db.query(`select sensor, t, v from sensor_raw where sensor = any($1) and t >= $2::date and t < ($2::date + 1) order by sensor, t`, [live, day])).rows : [];
  const merged = new Map<string, { s: string, t: string, v: number }>();
  if (await files.fileExists(key).catch(() => false)) {
    const alive = new Set(live);
    for (const r of parse(await files.readFile(key))) { if (alive.has(r.s)) { merged.set(`${r.s}|${r.t}`, r); } }   // removed sensors dropped
  }
  for (const r of rows) { const t = new Date(r.t).toISOString(); merged.set(`${r.sensor}|${t}`, { s: r.sensor, t, v: r.v }); }
  const list = [...merged.values()].sort((a, b) => a.s.localeCompare(b.s) || a.t.localeCompare(b.t));
  const body = gzipSync(Buffer.from(['sensor,t,v', ...list.map(r => `${r.s},${r.t},${r.v}`)].join('\n') + '\n'));
  if (list.length) { await files.writeFile(key, body, 'application/gzip'); } else { await files.removeFile(key).catch(() => null); }
  await db.query(`update sensor_archive_days set dirty = false, archived_at = now(), rows = $3, bytes = $4, key = $5 where org = $1 and day = $2`,
                 [orgId, day, list.length, list.length ? body.length : 0, list.length ? key : null]);
  return { rows: list.length, bytes: body.length, key };
}

/** Every complete day waiting to be archived (oldest first, up to `max`), then the raw rows past retention from days archived. */
export async function archiveAndPrune(store: Store | null, max = 500): Promise<{ archived: number, rows: number, pruned: number }> {
  const { envDb } = require('./env-db');
  const db: Pool = await envDb();
  await seedOnce(db);
  const due = (await db.query(`select org, to_char(day, 'YYYY-MM-DD') as day from sensor_archive_days where dirty and day < current_date order by day limit $1`, [max])).rows;
  let rows = 0;
  for (const d of due) {
    const r = await archiveDay(db, d.org, d.day).catch((e: any) => { console.warn('sensor archive', d.org, d.day, e?.message || e); return null; });
    rows += r?.rows || 0;
  }
  const pruned = (await db.query(`delete from sensor_raw r using records s where s.kind = 'sensors' and s.id = r.sensor and r.t < now() - make_interval(days => $1)
                                  and exists (select 1 from sensor_archive_days a where a.org = s.data->>'domain' and a.day = (r.t at time zone 'UTC')::date and not a.dirty)`,
                                 [rawDays()])).rowCount || 0;
  return { archived: due.length, rows, pruned };
}

/** The days already in sensor_raw before the archive existed, marked once. */
async function seedOnce(db: Pool) {
  const any = (await db.query(`select 1 from sensor_archive_days limit 1`)).rows.length;
  if (any) { return; }
  await db.query(`insert into sensor_archive_days (org, day, dirty)
                  select distinct s.data->>'domain', (h.hour at time zone 'UTC')::date, true from sensor_hours h join records s on s.kind = 'sensors' and s.id = h.sensor
                  where s.data->>'domain' is not null on conflict do nothing`);
}

/** A sensor's raw readings from the archive, for days past retention. */
export async function rawFromArchive(db: Pool, sensor: any, from: Date, to: Date): Promise<[string, number][]> {
  if (!sensor.domain) { return []; }
  const files = require('../api/files');
  const days = (await db.query(`select to_char(day, 'YYYY-MM-DD') as day, key from sensor_archive_days where org = $1 and day between $2::date and $3::date and key is not null order by day`,
                               [sensor.domain, from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)])).rows;
  const out: [string, number][] = [];
  for (const d of days) {
    const rows = parse(await files.readFile(d.key).catch(() => gzipSync('sensor,t,v\n')));
    for (const r of rows) { if (r.s === sensor.id) { const t = Date.parse(r.t); if (t >= from.getTime() && t <= to.getTime()) { out.push([r.t, r.v]); } } }
  }
  return out;
}

/** A removed sensor's days marked again, so their archive files are written without it. */
export async function forgetInArchive(db: Pool, sensor: any): Promise<void> {
  if (!sensor.domain) { return; }
  await db.query(`update sensor_archive_days set dirty = true where org = $1 and key is not null and day in (select distinct (hour at time zone 'UTC')::date from sensor_hours where sensor = $2)`,
                 [sensor.domain, sensor.id]);
}

/**
 * Whether this installation would gain from TimescaleDB (the Operator page): plain Postgres is right until the raw
 * readings kept (the last week's rate over the retention) or the table's size near what it handles comfortably. Then
 * it is recommended, and the operator decides and licenses it (Timescale License: free to run yourself, not to offer
 * as a hosted database). SENSOR_ADVICE_ROWS and SENSOR_ADVICE_GB set the levels.
 */
export function timeseriesAdvice(engine: string, perDay: number, tableBytes: number) {
  const maxRows = Number(process.env.SENSOR_ADVICE_ROWS) || 500_000_000, maxBytes = (Number(process.env.SENSOR_ADVICE_GB) || 50) * 1e9;
  const projectedRows = Math.round(perDay * rawDays());
  const share = Math.max(projectedRows / maxRows, tableBytes / maxBytes);
  const level = engine === 'timescaledb' ? 'in-use' : share >= 1 ? 'recommended' : share >= 0.5 ? 'approaching' : 'not-needed';
  return { level, perDay: Math.round(perDay), projectedRows, tableBytes, share: Math.round(share * 100) / 100, rowsLevel: maxRows, bytesLevel: maxBytes };
}

/** How readings are kept (the Operator page). */
export async function storageInfo(): Promise<any> {
  const { envDb } = require('./env-db');
  const db: Pool = await envDb();
  const size = async (q: string) => (await db.query(q).catch(() => ({ rows: [{}] }))).rows[0] || {};
  const raw = await size(`select count(*)::bigint as n, min(t) as first from sensor_raw`);
  const hours = await size(`select count(*)::bigint as n from sensor_hours`);
  const archive = await size(`select count(*) filter (where key is not null)::int as days, coalesce(sum(bytes), 0)::bigint as bytes, count(*) filter (where dirty)::int as waiting, max(archived_at) as last from sensor_archive_days`);
  let compression: any = null;
  if (mode?.engine === 'timescaledb') {
    const c = await size(`select coalesce(sum(before_compression_total_bytes), 0)::bigint as before, coalesce(sum(after_compression_total_bytes), 0)::bigint as after,
                          count(*) filter (where compression_status = 'Compressed')::int as compressed, count(*)::int as chunks from chunk_compression_stats('sensor_raw')`);
    compression = { chunks: c.chunks || 0, compressed: c.compressed || 0, before: Number(c.before || 0), after: Number(c.after || 0) };
  }
  const rate = await size(`select coalesce(sum(n), 0)::bigint as n from sensor_hours where hour > now() - interval '7 days'`);
  const bytes = await size(`select pg_total_relation_size('sensor_raw')::bigint as b`);
  const advice = timeseriesAdvice(mode?.engine || 'postgres', Number(rate.n || 0) / 7, Number(bytes.b || 0));
  return { engine: mode?.engine || 'postgres', version: mode?.version || null, rawDays: rawDays(), raw: { rows: Number(raw.n || 0), first: raw.first || null, bytes: Number(bytes.b || 0) },
           hours: { rows: Number(hours.n || 0) }, compression, advice,
           archive: { days: archive.days || 0, bytes: Number(archive.bytes || 0), waiting: archive.waiting || 0, last: archive.last || null } };
}
