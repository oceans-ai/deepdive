/**
 * Fetching environmental data for every placed asset (the jobs worker's hourly "environment-pull"; the Operator page's
 * "Fetch now"; docs/ENVIRONMENT.md):
 *
 *   places   an asset's own latitude/longitude, else its site's; an asset without either has none yet
 *   cells    placed assets grouped by 0.1° cell (env-db.ts): a wind farm's turbines share one series
 *   how often   each cell as often as the most frequent of its assets' organisations may (Community: daily; Professional
 *            and Enterprise: their choice of 1, 3, 6 or 24 hours), never more often than the operator's ceiling
 *   what     a new cell: back to backfillDays; then each time the days since, and the last 7 days again (preliminary
 *            until then); today's hours so far from the forecast service (later hours left empty)
 *   kept     a row per cell and day: 24 hourly values per measurement and the day's summary; after the retention the
 *            hourly values go and the summary stays (prune)
 */
import type { Store } from '../api/store';
import { cellOf, envDb } from './env-db';
import { envSettings, EnvSettings, fetchHourly, Hourly } from './source';
import { ENV_VARIABLES } from './variables';
import { dayEvents } from './events';

const PRELIMINARY_DAYS = 7;
const CHUNK_DAYS = 366;
const CELLS_PER_RUN = 40;
const num = (v: any): number | null => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const today = () => iso(new Date());

/** The hours an organisation's data may be fetched every, by its tier and choice, within the operator's ceiling. */
export const ALLOWED_HOURS = [1, 3, 6, 24];
export async function pullHoursOf(store: Store, org: any, s: EnvSettings): Promise<number> {
  const want = (await require('../features').featureAllowed(store, 'weather-hourly')) ? Number(org?.environment?.pullHours) || 24 : 24;
  return Math.max(ALLOWED_HOURS.includes(want) ? want : 24, s.minHours || 1);
}

/** Where an asset is: its own place, else its site's; null without either. */
export async function placeOf(store: Store, a: any, sites?: Map<string, any>): Promise<{ lat: number, lon: number, from: 'asset' | 'site' } | null> {
  const la = num(a?.latitude), lo = num(a?.longitude);
  if (la !== null && lo !== null) { return { lat: la, lon: lo, from: 'asset' }; }
  if (!a?.siteId) { return null; }
  const site = sites ? sites.get(a.siteId) : await store.records.get('sites', a.siteId).catch(() => null);
  const sl = num(site?.latitude), so = num(site?.longitude);
  return sl !== null && so !== null ? { lat: sl, lon: so, from: 'site' } : null;
}

/** Every placed asset's cell made or brought up to date: how often, and from when. */
export async function syncCells(store: Store): Promise<{ placed: number, unplaced: number, cells: number }> {
  const s = await envSettings(store);
  const db = await envDb();
  const [assets, sites, orgs] = await Promise.all([store.records.list('assets', {}), store.records.list('sites', {}), store.records.list('organisations', {})]);
  const siteMap = new Map(sites.map(x => [x.id, x]));
  const orgMap = new Map(orgs.map(x => [x.id, x]));
  const cells = new Map<string, { lat: number, lon: number, hours: number }>();
  let placed = 0, unplaced = 0;
  for (const a of assets.filter(x => !x.deleted)) {
    const p = await placeOf(store, a, siteMap);
    if (!p) { unplaced++; continue; }
    placed++;
    const c = cellOf(p.lat, p.lon);
    const hours = await pullHoursOf(store, orgMap.get(a.domain || a.ownerOrg), s);
    const cur = cells.get(c.cell);
    cells.set(c.cell, { lat: c.lat, lon: c.lon, hours: Math.min(hours, cur?.hours ?? 24) });
  }
  // tags with their own place (E4: tag-places.ts): their cells too, as often as their asset's organisation may
  const assetMap = new Map(assets.map(a => [a.id, a]));
  for (const t of await require('./tag-places').placedTags(store)) {
    const a = assetMap.get(t.tag.assetId);
    if (!a || a.deleted) { continue; }
    const c = cellOf(t.lat, t.lon);
    const hours = await pullHoursOf(store, orgMap.get(a.domain || a.ownerOrg), s);
    const cur = cells.get(c.cell);
    cells.set(c.cell, { lat: c.lat, lon: c.lon, hours: Math.min(hours, cur?.hours ?? 24) });
  }
  const from = addDays(today(), -s.backfillDays);
  for (const [cell, c] of cells) {
    await db.query(`insert into env_cells (cell, lat, lon, from_day, next_pull, pull_hours) values ($1, $2, $3, $4, now(), $5)
                    on conflict (cell) do update set pull_hours = excluded.pull_hours, updated_at = now(),
                      from_day = least(env_cells.from_day, excluded.from_day)`, [cell, c.lat, c.lon, from, c.hours]);
  }
  return { placed, unplaced, cells: cells.size };
}

/** A service's hourly values split into UTC days. */
function byDay(h: Hourly, into: Map<string, Record<string, (number | null)[]>>): void {
  h.time.forEach((t, i) => {
    const day = String(t).slice(0, 10), hour = Number(String(t).slice(11, 13));
    if (!day || !(hour >= 0 && hour < 24)) { return; }
    const row = into.get(day) || {};
    for (const [k, arr] of Object.entries(h.values)) {
      (row[k] = row[k] || new Array(24).fill(null))[hour] = num(arr[i]);
    }
    into.set(day, row);
  });
}

/** A day's summary of each measurement: min, max, mean, the sum where it means something, how many hours. */
export function summarise(v: Record<string, (number | null)[]>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const def of ENV_VARIABLES) {
    const xs = (v[def.key] || []).filter((x): x is number => x !== null);
    if (!xs.length) { continue; }
    const sum = xs.reduce((a, b) => a + b, 0);
    out[def.key] = { min: Math.min(...xs), max: Math.max(...xs), mean: Math.round(sum / xs.length * 1000) / 1000, n: xs.length,
                     ...(def.sum ? { sum: Math.round(sum * 1000) / 1000 } : {}) };
  }
  return out;
}

/** One cell's days fetched and kept. */
export async function pullCell(s: EnvSettings, cell: { cell: string, lat: number, lon: number, from_day: string, to_day: string | null }): Promise<number> {
  const fromDay = String(cell.from_day).slice(0, 10);
  const start = cell.to_day ? (addDays(String(cell.to_day).slice(0, 10), -PRELIMINARY_DAYS) > fromDay ? addDays(String(cell.to_day).slice(0, 10), -PRELIMINARY_DAYS) : fromDay) : fromDay;
  return storeRange(s, cell, start, today());
}

/**
 * A cell's days from `start` to `end` fetched from the installation's source and kept, with their weather events.
 * `keep`: the days an inspection was captured on (capture.ts), their hourly values kept past the retention; `lenient`:
 * air and sea failing (older days than those services hold) leave those measurements out rather than failing.
 */
export async function storeRange(s: EnvSettings, cell: { cell: string, lat: number, lon: number }, start: string, end: string,
                                 opts: { keep?: boolean, lenient?: boolean } = {}): Promise<number> {
  const db = await envDb();
  const t = today();
  if (end > t) { end = t; }
  const days = new Map<string, Record<string, (number | null)[]>>();
  // weather: history from the archive (up to 3 days ago), the last days and today from the forecast service
  const archiveEnd = addDays(t, -3) < end ? addDays(t, -3) : end;
  for (let a = start; a <= archiveEnd; a = addDays(a, CHUNK_DAYS)) {
    const b = addDays(a, CHUNK_DAYS - 1) < archiveEnd ? addDays(a, CHUNK_DAYS - 1) : archiveEnd;
    byDay(await fetchHourly(s, 'archive', cell.lat, cell.lon, a, b), days);
  }
  if (end > addDays(t, -3)) {
    const recent = start > addDays(t, -2) ? start : addDays(t, -2);
    byDay(await fetchHourly(s, 'weather', cell.lat, cell.lon, recent, end), days);
  }
  // air quality and the sea: their services cover history and today alike
  for (const api of ['air', 'marine'] as const) {
    for (let a = start; a <= end; a = addDays(a, CHUNK_DAYS)) {
      const b = addDays(a, CHUNK_DAYS - 1) < end ? addDays(a, CHUNK_DAYS - 1) : end;
      try { byDay(await fetchHourly(s, api, cell.lat, cell.lon, a, b), days); } catch (e) { if (api === 'air' && !opts.lenient) { throw e; } }   // no sea inland: fine
    }
  }
  // today: only the hours gone by (the forecast service also gives those to come)
  const hourNow = new Date().getUTCHours();
  const todayRow = days.get(t);
  if (todayRow) { Object.values(todayRow).forEach(arr => arr.forEach((_, h) => { if (h > hourNow) { arr[h] = null; } })); }
  let n = 0;
  for (const [day, v] of days) {
    if (day < start || day > end) { continue; }
    for (const k of Object.keys(v)) { if (v[k].every(x => x === null)) { delete v[k]; } }   // e.g. no sea here
    if (!Object.keys(v).length) { continue; }
    const quality = day < addDays(t, -PRELIMINARY_DAYS) ? 'final' : 'preliminary';
    await db.query(`insert into env_days (cell, day, source, quality, data, fetched_at) values ($1, $2, 'open-meteo', $3, $4::jsonb, now())
                    on conflict (cell, day, source) do update set quality = excluded.quality, fetched_at = now(),
                      data = excluded.data || (case when env_days.data ? 'keep' then '{"keep": true}'::jsonb else '{}'::jsonb end)`,
                   [cell.cell, day, quality, JSON.stringify({ v, s: summarise(v), ...(opts.keep ? { keep: true } : {}) })]);
    // the day's weather events (worked out again while the day is preliminary; today's only once it is over)
    if (day < t) {
      await db.query(`delete from env_events where cell = $1 and day = $2 and source = 'weather'`, [cell.cell, day]);
      for (const e of dayEvents(v)) {
        await db.query(`insert into env_events (cell, day, kind, source, severity, peak, unit, hours, details) values ($1, $2, $3, 'weather', $4, $5, $6, $7, $8::jsonb)`,
                       [cell.cell, day, e.kind, e.severity, e.peak, e.unit, e.hours, JSON.stringify({ label: e.label })]);
      }
    }
    n++;
  }
  return n;
}

/** The cells due (or all, forced) fetched; a few dozen a run, so a big backfill spreads over the hours. */
export async function pullDue(store: Store, opts: { force?: boolean, cells?: string[] } = {}): Promise<{ cells: number, days: number, errors: string[] }> {
  const s = await envSettings(store);
  // organisations' own providers (E2b), whatever the installation's source
  // (their adapters are in the commercial module: extensions.ts api pullOrgsDue)
  const ownPull = (await require('../features').featureAllowed(store, 'weather-providers')) ? require('../extensions').api('pullOrgsDue') : null;
  const own = ownPull ? await ownPull(store, { force: opts.force }).catch((e: any) => ({ cells: 0, days: 0, errors: [`own providers: ${e?.message || e}`] }))
                      : { cells: 0, days: 0, errors: [] as string[] };
  if (s.mode === 'off') { return own; }
  await syncCells(store);
  const db = await envDb();
  const due = (await db.query(`select cell, lat, lon, to_char(from_day, 'YYYY-MM-DD') as from_day, to_char(to_day, 'YYYY-MM-DD') as to_day, pull_hours
                               from env_cells where ($1 or next_pull <= now()) and ($2::text[] is null or cell = any($2))
                               order by next_pull nulls first limit $3`, [!!opts.force, opts.cells || null, CELLS_PER_RUN])).rows;
  let days = 0;
  const errors: string[] = [];
  for (const c of due) {
    try {
      days += await pullCell(s, c);
      await db.query(`update env_cells set to_day = $2, next_pull = now() + make_interval(hours => pull_hours), last_error = null, updated_at = now() where cell = $1`, [c.cell, today()]);
    } catch (e: any) {
      const msg = String(e?.message || e).slice(0, 300);
      errors.push(`${c.cell}: ${msg}`);
      await db.query(`update env_cells set next_pull = now() + interval '1 hour', last_error = $2, updated_at = now() where cell = $1`, [c.cell, msg]);
    }
  }
  await prune(s);
  await store.records.transaction(async tx => { tx.set('installation', 'environment-run', { at: new Date(), cells: due.length, days, errors: errors.slice(0, 10), own: { cells: own.cells, days: own.days, errors: own.errors.length } }); });
  return { cells: due.length, days, errors: [...errors, ...own.errors], own: { cells: own.cells, days: own.days } } as any;
}

/** Hourly values past the retention dropped (but an inspection's capture days'); their days' summaries kept. */
export async function prune(s: EnvSettings): Promise<number> {
  const db = await envDb();
  // an inspection's capture days keep theirs (capture.ts: the conditions it was captured in)
  const r = await db.query(`update env_days set data = data - 'v' where data ? 'v' and not data ? 'keep' and day < (current_date - make_interval(years => $1))`, [Math.max(1, s.retentionYears || 2)]);
  return r.rowCount || 0;
}

/** For the Operator page: what is held. */
export async function envStatus(): Promise<{ cells: number, days: number, hourlyDays: number, mb: number, errors: number, oldest: string | null, newest: string | null }> {
  const db = await envDb();
  const a = (await db.query(`select count(*)::int as cells, count(*) filter (where last_error is not null)::int as errors from env_cells`)).rows[0];
  const b = (await db.query(`select count(*)::int as days, count(*) filter (where data ? 'v')::int as hourly, to_char(min(day), 'YYYY-MM-DD') as oldest,
                                    to_char(max(day), 'YYYY-MM-DD') as newest, pg_total_relation_size('env_days') as bytes from env_days`)).rows[0];
  return { cells: a.cells, errors: a.errors, days: b.days, hourlyDays: b.hourly, oldest: b.oldest, newest: b.newest, mb: Math.round(Number(b.bytes) / 1048576 * 10) / 10 };
}
