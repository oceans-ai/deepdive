/**
 * Where environmental data is kept: its own tables beside the records (so a year of hourly weather never weighs on the
 * records' queries), in the API's Postgres (DATABASE_URL).
 *
 *   env_cells   a weather grid cell (0.1°, about 11 km): every placed asset in it shares its data; its centre, what
 *               range is held, when it is next fetched and how often (the most frequent its organisations may have)
 *   env_days    one row per cell, day and source: data = { v: { key: [24 hourly values, UTC] }, s: { key: { min, max,
 *               mean, sum?, n } } }, quality 'preliminary' (the last 7 days: fetched again) or 'final'. After the
 *               installation's retention the hourly values (v) are dropped and the day's summary (s) kept.
 */
import { Pool } from 'pg';
import { ensureSchema } from '../schema';

let pool: Pool | null = null;
let ready: Promise<void> | null = null;

export const ENV_SCHEMA = `
create table if not exists env_cells (
  cell text primary key,
  lat double precision not null,
  lon double precision not null,
  from_day date,
  to_day date,
  next_pull timestamptz,
  pull_hours integer not null default 24,
  last_error text,
  updated_at timestamptz not null default now()
);
create table if not exists env_days (
  cell text not null,
  day date not null,
  source text not null,
  quality text not null,
  data jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (cell, day, source)
);
create table if not exists env_events (
  cell text not null,
  day date not null,
  kind text not null,
  source text not null,
  ref text not null default '',
  severity text not null,
  peak double precision,
  unit text,
  hours integer,
  details jsonb,
  primary key (cell, day, kind, source, ref)
);
create index if not exists env_events_day on env_events (day);
create table if not exists env_org_cells (
  cell text not null,
  org text not null,
  lat double precision not null,
  lon double precision not null,
  from_day date not null,
  to_day date,
  next_pull timestamptz,
  pull_hours integer not null default 24,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (cell, org)
);
create table if not exists sensor_raw (
  sensor text not null,
  t timestamptz not null,
  v double precision not null,
  primary key (sensor, t)
);
create table if not exists sensor_corrections (
  sensor text not null,
  t timestamptz not null,
  was double precision not null,
  now_v double precision not null,
  by text,
  via text not null,
  at timestamptz not null default now()
);
create index if not exists sensor_corrections_sensor on sensor_corrections (sensor, t);
create table if not exists sensor_hours (
  sensor text not null,
  hour timestamptz not null,
  min double precision, max double precision, mean double precision, sum double precision, n integer not null,
  primary key (sensor, hour)
);
create table if not exists mqtt_status (
  org text primary key,
  data jsonb not null,
  at timestamptz not null default now()
);
create table if not exists env_forecasts (
  cell text primary key,
  fetched_at timestamptz not null default now(),
  data jsonb not null
);
create table if not exists env_tracks (
  event text primary key,
  episode text not null,
  zones jsonb not null,
  fetched_at timestamptz not null default now()
);
`;

export async function envDb(): Promise<Pool> {
  if (!pool) {
    pool = new Pool({ connectionString: String(process.env.DATABASE_URL), max: 4 });
    const p = pool;
    ready = ensureSchema(p, 'environment', ENV_SCHEMA, 'env_tracks').then(async () => {
      // the readings' archive and, where the database has it, TimescaleDB (sensor-store.ts)
      const { STORE_SCHEMA, setUpTimeseries } = require('./sensor-store');
      await ensureSchema(p, 'sensor-store', STORE_SCHEMA, 'sensor_archive_days');
      await setUpTimeseries(p);
    });
  }
  await ready;
  return pool;
}

/** The 0.1° cell a place is in, and its centre (what is asked of the provider). */
export function cellOf(lat: number, lon: number): { cell: string, lat: number, lon: number } {
  const a = Math.round(lat * 10), b = Math.round(lon * 10);
  return { cell: `${a}_${b}`, lat: a / 10, lon: b / 10 };
}
