/**
 * An asset's own sensors (step E3; docs/ENVIRONMENT.md): on the asset or one of its tags, each measuring
 *
 *   weather    one of the core measurements (variables.ts: air temperature, wind, rain, humidity, irradiance…), in its
 *              unit (a factor turns the sensor's own into it): the asset's top source for it (merge.ts: on-site first),
 *              so its conditions, exposure and capture checks use it
 *   condition  anything else, named with its unit (vibration, strain, a corrosion probe's loss): charted on the asset
 *
 * Readings come in batches (the API, from a person or a service account; a CSV file), are kept raw for rawDays()
 * (sensor-store.ts: then read back from the archive)
 * (sensor_raw: one per sensor and moment, sending one again replaces it) and as hourly summaries for good
 * (sensor_hours: min, max, mean, sum, n). How many sensors an organisation may have depends on the edition.
 */
import type { Store } from '../api/store';
import { editionTier } from '../api/install-checks';
import { envDb } from './env-db';
import { ENV_VARIABLES } from './variables';
import { markDays, rawDays, rawFromArchive } from './sensor-store';

export const MAX_BATCH = 10000;
export const ALLOWANCE: Record<string, number> = { community: 5, professional: 500, enterprise: Infinity };

/** A moment from an ISO time (a zone, else UTC) or epoch seconds or milliseconds. */
export function momentOf(t: any): Date | null {
  if (t === null || t === undefined || t === '') { return null; }
  if (typeof t === 'number' || /^\d{9,13}(\.\d+)?$/.test(String(t).trim())) { const n = Number(t); return new Date(n > 1e12 ? n : n * 1000); }
  const s = String(t).trim();
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** A sensor checked: what it measures and in which unit. */
export function sensorFrom(b: any, cur: any = {}): any {
  const name = String(b?.name ?? cur.name ?? '').trim().slice(0, 120);
  if (!name) { throw new Error('A name'); }
  const measure = b?.measure !== undefined ? (b.measure ? String(b.measure) : null) : (cur.measure ?? null);
  const v = measure ? ENV_VARIABLES.find(x => x.key === measure) : null;
  if (measure && !v) { throw new Error(`measure: one of ${ENV_VARIABLES.map(x => x.key).join(', ')}, or none for a condition sensor`); }
  const label = String(b?.label ?? cur.label ?? '').trim().slice(0, 120);
  const unit = v ? v.unit : String(b?.unit ?? cur.unit ?? '').trim().slice(0, 30);
  if (!v && !label) { throw new Error('What a condition sensor measures (label), e.g. Vibration'); }
  const factor = b?.factor !== undefined ? Number(b.factor) : (cur.factor ?? 1);
  if (!Number.isFinite(factor) || factor === 0) { throw new Error('factor: a number, not 0 (the sensor\'s unit into the measurement\'s)'); }
  const { checkedSensorLimits } = require('./sensor-alarms');
  const limits = b?.limits !== undefined ? checkedSensorLimits(b.limits) : (cur.limits ?? null);
  const measurement = b?.measurement !== undefined ? (b.measurement ? String(b.measurement).slice(0, 80) : null) : (cur.measurement ?? null);
  const source = b?.source !== undefined ? (b.source ? String(b.source).trim().slice(0, 300) : null) : (cur.source ?? null);
  return { name, measure: v ? v.key : null, kind: v ? 'weather' : 'condition', label: v ? v.label : label, unit, factor, limits, measurement, source,
           tagId: b?.tagId !== undefined ? (b.tagId || null) : (cur.tagId ?? null), serial: String(b?.serial ?? cur.serial ?? '').trim().slice(0, 120),
           note: String(b?.note ?? cur.note ?? '').trim().slice(0, 2000) };
}

/** The allowance as sent to the app: no limit is null (JSON has no Infinity: it would arrive as null and read as 0). */
export function allowanceWire(a: { tier: string, allowed: number, used: number } | null) {
  return a ? { ...a, allowed: Number.isFinite(a.allowed) ? a.allowed : null } : null;
}

/** How many more sensors the organisation may have. */
export async function allowanceLeft(store: Store, orgId: string): Promise<{ tier: string, allowed: number, used: number }> {
  const tier = await editionTier(store);
  const used = (await store.records.list('sensors', { domain: orgId })).filter(s => !s.deleted).length;
  return { tier, allowed: ALLOWANCE[tier] ?? 5, used };
}

/** A batch of readings kept (each in the sensor's unit, times the sensor's factor); the hours they touch summarised again. */
/**
 * How readings may arrive. An import (a CSV a person uploads) may name times without an offset (taken as UTC, as the
 * upload screen says) and go back any distance; whatever else sends them (the API, gateways, MQTT, feeds) gives each
 * time its offset (or epoch numbers) and stays within SENSOR_MAX_AGE_DAYS (default 400) of now.
 */
export type IngestFrom = 'import' | 'live';
export const maxAgeDays = () => Math.max(1, Number(process.env.SENSOR_MAX_AGE_DAYS) || 400);
const hasOffset = (t: any) => typeof t === 'number' || /^\d{9,13}(\.\d+)?$/.test(String(t).trim()) || /([zZ]|[+-]\d\d:?\d\d)$/.test(String(t).trim());

/**
 * A batch of readings kept (each in the sensor's unit, times the sensor's factor); the hours they touch summarised
 * again. A moment already held with another value is a correction: the value before is kept in sensor_corrections
 * (who, when, by which way), never lost.
 */
export async function ingest(sensor: any, readings: any[], kept?: [number, number][], from: IngestFrom = 'live', by: string | null = null): Promise<{ accepted: number, corrected: number, rejected: { i: number, why: string }[], hours: number, from: string | null, to: string | null }> {
  if (!Array.isArray(readings)) { throw new Error('readings: a list of { t, v } (or [t, v])'); }
  if (readings.length > MAX_BATCH) { throw new Error(`At most ${MAX_BATCH} readings at a time`); }
  const rejected: { i: number, why: string }[] = [];
  const rows = new Map<number, number>();
  const now = Date.now() + 10 * 60000;            // a little clock drift allowed, the future not
  const oldest = from === 'import' ? -Infinity : Date.now() - maxAgeDays() * 86400000;
  readings.forEach((r, i) => {
    const when = Array.isArray(r) ? r[0] : r?.t;
    const t = momentOf(when), raw = Array.isArray(r) ? r[1] : r?.v;
    const v = raw === null || raw === '' || raw === undefined ? NaN : Number(raw);
    if (!t) { rejected.push({ i, why: 'no time' }); return; }
    if (from !== 'import' && !hasOffset(when)) { rejected.push({ i, why: 'a time without its offset (add Z or +hh:mm)' }); return; }
    if (t.getTime() > now) { rejected.push({ i, why: 'in the future' }); return; }
    if (t.getTime() < oldest) { rejected.push({ i, why: `older than ${maxAgeDays()} days (import a CSV for history)` }); return; }
    if (!Number.isFinite(v)) { rejected.push({ i, why: 'not a number' }); return; }
    rows.set(t.getTime(), Math.round(v * (sensor.factor || 1) * 1e6) / 1e6);
  });
  if (!rows.size) { return { accepted: 0, corrected: 0, rejected, hours: 0, from: null, to: null }; }
  const db = await envDb();
  const ts = [...rows.keys()].sort((a, b) => a - b);
  let corrected = 0;
  for (let i = 0; i < ts.length; i += 1000) {
    const part = ts.slice(i, i + 1000);
    // the values they replace kept first (one snapshot: the statement sees the rows as they were)
    const r = await db.query(`with incoming as (select to_timestamp(x / 1000.0) as t, y as v from unnest($2::float8[], $3::float8[]) as u(x, y)),
                      before as (insert into sensor_corrections (sensor, t, was, now_v, by, via)
                                 select $1, r.t, r.v, i.v, $4, $5 from incoming i join sensor_raw r on r.sensor = $1 and r.t = i.t where r.v <> i.v returning 1)
                    insert into sensor_raw (sensor, t, v) select $1, t, v from incoming
                    on conflict (sensor, t) do update set v = excluded.v where sensor_raw.v <> excluded.v
                    returning (select count(*) from before) as corrected`, [sensor.id, part, part.map(t => rows.get(t)), by, from]);
    corrected += Number(r.rows[0]?.corrected || 0);
  }
  if (kept) { ts.forEach(t => kept.push([t, rows.get(t)!])); }
  await markDays(db, sensor.domain, ts);
  const hours = [...new Set(ts.map(t => Math.floor(t / 3600000)))];
  await db.query(`insert into sensor_hours (sensor, hour, min, max, mean, sum, n)
                  select sensor, date_trunc('hour', t), min(v), max(v), avg(v), sum(v), count(*) from sensor_raw
                  where sensor = $1 and date_trunc('hour', t) = any($2::timestamptz[]) group by sensor, date_trunc('hour', t)
                  on conflict (sensor, hour) do update set min = excluded.min, max = excluded.max, mean = excluded.mean, sum = excluded.sum, n = excluded.n`,
                 [sensor.id, hours.map(h => new Date(h * 3600000).toISOString())]);
  return { accepted: rows.size, corrected, rejected: rejected.slice(0, 100), hours: hours.length, from: new Date(ts[0]).toISOString(), to: new Date(ts[ts.length - 1]).toISOString() };
}

/**
 * Readings received for a sensor, however they came (the API, a CSV, many sensors at once, MQTT): kept, the sensor's
 * latest noted, and checked against its limits (sensor-alarms.ts).
 */
export async function receive(store: Store, sensor: any, readings: any[], from: IngestFrom = 'live', by: string | null = null) {
  const kept: [number, number][] = [];
  const out = await ingest(sensor, readings, kept, from, by);
  if (out.accepted) {
    await noteLatest(store, sensor);
    const { checkReadings } = require('./sensor-alarms');
    const a = await checkReadings(store, sensor, kept).catch((e: any) => { console.warn('sensor alarms', sensor.id, e?.message || e); return null; });
    if (a && (a.raised || a.cleared)) { return { ...out, alarms: a }; }
  }
  return out;
}

/** The sensor's latest reading and how many it has, on its record (its list shows them). */
export async function noteLatest(store: Store, s: any): Promise<void> {
  const db = await envDb();
  const last = (await db.query(`select t, v from sensor_raw where sensor = $1 order by t desc limit 1`, [s.id])).rows[0];
  const n = (await db.query(`select coalesce(sum(n), 0)::int as n from sensor_hours where sensor = $1`, [s.id])).rows[0]?.n || 0;
  await store.records.update('sensors', s.id, () => ({ last: last ? { t: new Date(last.t).toISOString(), v: last.v } : null, count: n }));
}

/** A sensor's readings between two moments: raw (up to 7 days, while kept), else hourly. */
export async function series(sensorId: string, from: Date, to: Date, resolution: 'raw' | 'hour' | 'auto' = 'auto'): Promise<any> {
  const db = await envDb();
  const kept = Date.now() - rawDays() * 86400000;
  const raw = resolution === 'raw' || (resolution === 'auto' && to.getTime() - from.getTime() <= 7 * 86400000);
  if (raw) {
    const r = (await db.query(`select extract(epoch from t) * 1000 as t, v from sensor_raw where sensor = $1 and t between $2 and $3 order by t limit 200000`, [sensorId, from, to])).rows;
    const points: [string, number][] = r.map((x: any) => [new Date(Number(x.t)).toISOString(), x.v]);
    if (from.getTime() < kept && to.getTime() - from.getTime() <= 31 * 86400000) {
      // days past retention: from the archive (sensor-store.ts), what the database no longer has
      const sensor = (await db.query(`select id, data->>'domain' as domain from records where kind = 'sensors' and id = $1`, [sensorId])).rows[0];
      const have = new Set(points.map(p => p[0]));
      const old = sensor ? (await rawFromArchive(db, sensor, from, to)).filter(p => !have.has(p[0])) : [];
      if (old.length) { return { resolution: 'raw', points: [...old, ...points].sort((a, b) => a[0].localeCompare(b[0])), archived: old.length }; }
    }
    if (points.length || resolution === 'raw' || from.getTime() >= kept) { return { resolution: 'raw', points }; }
    // asked for any: none raw so long ago (before the archive), so the hours
  }
  const r = (await db.query(`select hour, min, max, mean, sum, n from sensor_hours where sensor = $1 and hour between $2 and $3 order by hour`, [sensorId, from, to])).rows;
  return { resolution: 'hour', points: r.map((x: any) => ({ t: new Date(x.hour).toISOString(), min: x.min, max: x.max, mean: x.mean, sum: x.sum, n: x.n })) };
}

/** The asset's weather sensors' hours as env_days-like days (merge.ts: the top layer), by day: { v: { key: [24] } }. */
export async function sensorDays(key: string, fromDay: string, toDay: string): Promise<Map<string, any>> {
  // 'sensors:<assetId>' (on the asset itself) or 'sensors:<assetId>:<tagId>' (on one of its tags: E4, tag-places.ts)
  const [assetId, tagId = ''] = key.split(':');
  const db = await envDb();
  const sensors = (await db.query(`select id, data->>'measure' as m from records where kind = 'sensors' and data->>'assetId' = $1 and data->>'measure' is not null
                                   and coalesce(data->>'tagId', '') = $2 and coalesce((data->>'deleted')::boolean, false) = false`, [assetId, tagId])).rows;
  const out = new Map<string, any>();
  if (!sensors.length) { return out; }
  const sums = new Set(ENV_VARIABLES.filter(v => v.sum).map(v => v.key));
  const rows = (await db.query(`select sensor, hour, mean, sum from sensor_hours where sensor = any($1) and hour >= $2::date and hour < ($3::date + 1) order by hour`,
                               [sensors.map((s: any) => s.id), fromDay, toDay])).rows;
  const measureOf = new Map(sensors.map((s: any) => [s.id, s.m]));
  for (const r of rows) {
    const h = new Date(r.hour), day = h.toISOString().slice(0, 10), m = measureOf.get(r.sensor)!;
    const d = out.get(day) || { v: {} };
    (d.v[m] = d.v[m] || new Array(24).fill(null))[h.getUTCHours()] = Math.round((sums.has(m) ? r.sum : r.mean) * 1000) / 1000;
    out.set(day, d);
  }
  return out;
}

/** Parse a CSV of readings: a time column, then one column per sensor (its name or id), or long rows (time, sensor, value). */
export function parseCsv(text: string): { header: string[], rows: string[][], shape: 'wide' | 'long' } {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  const sep = (lines[0] || '').includes(';') && !(lines[0] || '').includes(',') ? ';' : lines[0]?.includes('\t') ? '\t' : ',';
  // a value in double quotes may hold the separator ("Drivetrain (main bearing, gearbox)") and doubled quotes
  const split = (l: string) => {
    const out: string[] = [];
    let cur = '', q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') { q = false; } else { cur += ch; } }
      else if (ch === '"' && !cur.trim()) { q = true; cur = ''; }
      else if (ch === sep) { out.push(cur.trim()); cur = ''; }
      else { cur += ch; }
    }
    out.push(cur.trim());
    return out;
  };
  const header = split(lines[0] || '');
  const rows = lines.slice(1).map(split);
  const long = header.length === 3 && /^(sensor|sensor_?id|name)$/i.test(header[1]) && /^(value|v|reading)$/i.test(header[2]);
  return { header, rows, shape: long ? 'long' : 'wide' };
}
