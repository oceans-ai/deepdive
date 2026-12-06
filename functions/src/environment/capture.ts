/**
 * The conditions an inspection's data was captured in (the weather plan, view 1: Review and the report; docs/ENVIRONMENT.md):
 * for each data set, when it was captured (its images' times), the weather in those hours at the asset (its layers of
 * sources: merge.ts), the 24 hours before, the events of the days before, and checks against the inspection's limits.
 *
 *   times    cameras record local time without a zone: the place's zone (tz-lookup; at sea, the nearest coast's, as
 *            crews keep shore time) turns them into UTC, unless the image says its offset (OffsetTimeOriginal)
 *   on site  values recorded with the data set (Review: its capture conditions, e.g. irradiance from a pyranometer) come
 *            before the weather data in the checks
 *   limits   the inspection's settings for its method (Setup: wind, gusts, rain, cloud, waves; thermal: irradiance),
 *            else, for thermal, the minimum irradiance of the PV rule set the asset's profile uses. None are in code:
 *            the organisation's procedure, its equipment's limits or the standard it holds decide them
 *   data     days not held yet (inspections before the backfill) are fetched from the installation's source when asked,
 *            and kept with their hourly values past the retention (env_days data.keep)
 */
import tzlookup = require('@photostructure/tz-lookup');
import type { Store } from '../api/store';
import { exifDate, exifDegrees } from '../jobs/evidence';
import { profileOf, pvSettings } from '../jobs/thermal';
import { cellOf, envDb } from './env-db';
import { placeOf, storeRange } from './pull';
import { envSettings } from './source';
import { layersOf, readDays, readEvents } from './merge';
import { ATTRIBUTION } from './source';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const r1 = (x: number | null) => x === null ? null : Math.round(x * 10) / 10;

/** A limit an inspection can set for its data's capture, by method (Setup: models/methods.ts METHOD_SETTINGS). */
export const CONDITION_LIMITS: { key: string, label: string, unit: string, measure: string, worst: 'max' | 'min', methods: string[] }[] = [
  { key: 'maxWind', label: 'Wind', unit: 'm/s', measure: 'wind', worst: 'max', methods: ['visual', 'thermal'] },
  { key: 'maxGust', label: 'Gusts', unit: 'm/s', measure: 'gust', worst: 'max', methods: ['visual', 'thermal'] },
  { key: 'maxRain', label: 'Rain', unit: 'mm/h', measure: 'precip', worst: 'max', methods: ['visual', 'thermal'] },
  { key: 'maxCloud', label: 'Cloud cover', unit: '%', measure: 'cloud', worst: 'max', methods: ['visual', 'thermal'] },
  { key: 'maxWave', label: 'Waves', unit: 'm', measure: 'wave', worst: 'max', methods: ['visual', 'thermal'] },
  { key: 'minIrradiance', label: 'Solar irradiance', unit: 'W/m²', measure: 'solar', worst: 'min', methods: ['thermal'] },
];
const METHOD_OF: Record<string, string> = { thermal: 'thermal', rgb: 'visual', video: 'visual' };

// ---------- times

/** The time zone at a place; at sea (tz-lookup's nautical zones) the nearest coast's, as crews keep shore time. */
export function zoneAt(lat: number, lon: number): string {
  const z = tzlookup(lat, lon);
  if (!/^Etc\//.test(z)) { return z; }
  const toRad = (x: number) => x * Math.PI / 180, toDeg = (x: number) => x * 180 / Math.PI;
  for (const km of [25, 50, 100, 200, 400]) {
    for (let b = 0; b < 360; b += 30) {
      const d = km / 6371, br = toRad(b), la = toRad(lat), lo = toRad(lon);
      const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(br));
      const lo2 = lo + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
      const zz = tzlookup(toDeg(la2), ((toDeg(lo2) + 540) % 360) - 180);
      if (!/^Etc\//.test(zz)) { return zz; }
    }
  }
  return z;
}

/** A zone's offset from UTC (minutes) at a moment. */
function offsetAt(zone: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(utcMs)).reduce((o: any, p) => (o[p.type] = p.value, o), {});
  return (Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - Math.floor(utcMs / 1000) * 1000) / 60000;
}

/** A local camera time (its digits read as if UTC) as the real UTC moment, in a zone (summer time included). */
export function localToUtc(localMs: number, zone: string): number {
  const first = localMs - offsetAt(zone, localMs) * 60000;
  return localMs - offsetAt(zone, first) * 60000;
}

/** An image's capture moment (UTC ms), and whether its own offset said so. */
function capturedAt(img: any, zone: string): { at: number, exact: boolean } | null {
  const m = img?.metaData || {};
  const local = exifDate(m.DateTimeOriginal || m.CreateDate);
  if (!local) { return null; }
  const off = /^([+-])(\d{2}):?(\d{2})$/.exec(String(m.OffsetTimeOriginal || m.OffsetTime || '').trim());
  if (off) { return { at: local.getTime() - (off[1] === '-' ? -1 : 1) * (+off[2] * 60 + +off[3]) * 60000, exact: true }; }
  return { at: localToUtc(local.getTime(), zone), exact: false };
}

// ---------- the conditions

/** The limits an inspection's data set is held to: its own settings, else (thermal) the PV rule set's irradiance. */
async function limitsOf(store: Store, project: any, method: string | null): Promise<{ key: string, label: string, unit: string, measure: string, worst: 'max' | 'min', limit: number, source: string }[]> {
  if (!method) { return []; }
  const own = project?.settings?.[method] || {};
  const out: any[] = [];
  let pv: any = undefined;
  for (const l of CONDITION_LIMITS.filter(x => x.methods.includes(method))) {
    const v = Number(own[l.key]);
    if (own[l.key] !== undefined && own[l.key] !== null && own[l.key] !== '' && Number.isFinite(v)) { out.push({ ...l, limit: v, source: 'the inspection\'s setting' }); continue; }
    if (l.key === 'minIrradiance' && method === 'thermal') {
      if (pv === undefined) { pv = await pvSettings(store, project, await profileOf(store, project).catch(() => null), false).catch(() => null); }
      const m = Number(pv?.minIrradiance);
      if (pv && Number.isFinite(m) && m > 0) { out.push({ ...l, limit: m, source: pv.ruleSet?.title || pv.source || 'the PV rule set' }); }
    }
  }
  return out;
}

/** The conditions of each of an inspection's data sets (fetching the days not held yet when `fetch`). */
export async function captureConditions(store: Store, project: any, opts: { fetch?: boolean } = {}): Promise<any> {
  const asset = project?.assetId ? await store.records.get('assets', project.assetId).catch(() => null) : null;
  const place = asset ? await placeOf(store, asset) : null;
  const sets = (await store.records.list('datasets' as any, { projectId: project.id }).catch(() => [] as any[])).filter((d: any) => !d.deletedDate && !d.deleted);
  if (!place) { return { place: null, sets: sets.map((d: any) => ({ path: d.id, name: d.name || String(d.id).split('/').pop(), state: 'no-place' })) }; }
  const { cell, lat: gLat, lon: gLon } = cellOf(place.lat, place.lon);
  const L = await layersOf(store, asset), layers = L.layers.map(l => l.source);
  const images = (await store.records.list('images', { projectId: project.id }).catch(() => [] as any[])).filter((i: any) => !i.deleted && !i.parentImgId);
  const s = await envSettings(store);
  const out: any[] = [];
  for (const d of sets) {
    const mine = images.filter((i: any) => i.folderPath === d.id);
    // the zone at the images' own place (their GPS), else the asset's
    const gps = mine.map((i: any) => ({ lat: exifDegrees(i.metaData?.GPSLatitude, i.metaData?.GPSLatitudeRef), lon: exifDegrees(i.metaData?.GPSLongitude, i.metaData?.GPSLongitudeRef) }))
      .filter(g => g.lat !== null && g.lon !== null && (g.lat || g.lon)) as { lat: number, lon: number }[];
    const at = gps.length ? { lat: gps.reduce((a, g) => a + g.lat, 0) / gps.length, lon: gps.reduce((a, g) => a + g.lon, 0) / gps.length } : place;
    // the weather where the photos were taken (their grid cell, E4), else the asset's
    const here = gps.length ? cellOf(at.lat, at.lon) : { cell, lat: gLat, lon: gLon };
    const zone = zoneAt(at.lat, at.lon);
    const times = mine.map((i: any) => capturedAt(i, zone)).filter(Boolean) as { at: number, exact: boolean }[];
    const method = METHOD_OF[d.dataType] || null;
    const base = { path: d.id, name: d.name || String(d.id).split('/').pop(), dataType: d.dataType || null, method, images: mine.length, zone };
    if (!times.length) { out.push({ ...base, state: 'no-times', note: 'Its images carry no capture time' }); continue; }
    const start = Math.min(...times.map(t => t.at)), end = Math.max(...times.map(t => t.at));
    const h0 = Math.floor(start / 3600000), h1 = Math.min(Math.floor(end / 3600000), h0 + 71);   // at most three days of hours
    const firstDay = iso(new Date((h0 - 24) * 3600000)), lastDay = iso(new Date(h1 * 3600000));
    // the days needed, fetched now if not held yet (hourly)
    let days = await readDays(here.cell, layers, firstDay, lastDay);
    const hourly = (day: string) => days.find(x => x.day === day)?.data?.v;
    const missing: string[] = [];
    for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) { if (!hourly(day)) { missing.push(day); } }
    let fetchError: string | null = null;
    if (missing.length && opts.fetch && s.mode !== 'off') {
      try { await storeRange(s, { cell: here.cell, lat: here.lat, lon: here.lon }, missing[0], missing[missing.length - 1], { keep: true, lenient: true }); }
      catch (e: any) { fetchError = String(e?.message || e).slice(0, 200); }
      days = await readDays(here.cell, layers, firstDay, lastDay);
    }
    // mark the capture days as kept (their hourly values outlive the retention)
    const db = await envDb();
    await db.query(`update env_days set data = data || '{"keep": true}'::jsonb where cell = $1 and day between $2 and $3 and source = 'open-meteo' and not data ? 'keep'`,
                   [here.cell, iso(new Date(h0 * 3600000)), lastDay]);
    const valueAt = (key: string, hour: number) => {
      const t = new Date(hour * 3600000), row = days.find(x => x.day === iso(t));
      const v = row?.data?.v?.[key]?.[t.getUTCHours()];
      return v === undefined ? null : v;
    };
    const series = (key: string, from: number, to: number) => { const xs: number[] = []; for (let h = from; h <= to; h++) { const v = valueAt(key, h); if (v !== null) { xs.push(v); } } return xs; };
    const capture = (key: string) => series(key, h0, h1);
    const has = capture('temp').length > 0;
    const max = (xs: number[]) => xs.length ? Math.max(...xs) : null, min = (xs: number[]) => xs.length ? Math.min(...xs) : null;
    const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    const sum = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) : null;
    const weather = has ? {
      temp: { min: r1(min(capture('temp'))), max: r1(max(capture('temp'))) }, wind: r1(max(capture('wind'))), gust: r1(max(capture('gust'))),
      rain: r1(sum(capture('precip'))), rainMaxHour: r1(max(capture('precip'))), rainBefore: r1(sum(series('precip', h0 - 24, h0 - 1))),
      cloud: { mean: r1(mean(capture('cloud'))), max: r1(max(capture('cloud'))) }, rh: r1(max(capture('rh'))),
      solar: { min: r1(min(capture('solar'))), max: r1(max(capture('solar'))) }, uv: r1(max(capture('uv'))), wave: r1(max(capture('wave'))),
      from: Object.fromEntries(['temp', 'wind', 'gust', 'precip', 'cloud', 'solar', 'wave'].map(k => [k, days.find(x => x.day === iso(new Date(h0 * 3600000)))?.from?.[k] || null])),
    } : null;
    // checks against the limits (the worst hour of the capture)
    const limits = await limitsOf(store, project, method);
    // what was measured on site (the data set's capture conditions, Review) comes before the weather model
    const RECORDED: Record<string, string> = { solar: 'irradiance', wind: 'wind' };
    const recorded = Object.fromEntries(Object.entries(d.conditions || {}).filter(([, v]) => v !== null && v !== '' && Number.isFinite(Number(v))).map(([k, v]) => [k, Number(v)]));
    const checks = limits.map(l => {
      const onSite = RECORDED[l.measure] && recorded[RECORDED[l.measure]] !== undefined ? recorded[RECORDED[l.measure]] : null;
      const xs = capture(l.measure);
      const value = onSite ?? (xs.length ? (l.worst === 'max' ? Math.max(...xs) : Math.min(...xs)) : null);
      return { key: l.key, label: l.label, unit: l.unit, limit: l.limit, worst: l.worst, value: r1(value), source: l.source, measured: onSite !== null ? 'on site' : 'weather data',
               ok: value === null ? null : l.worst === 'max' ? value <= l.limit : value >= l.limit };
    });
    const events = (await readEvents(cell, layers, iso(new Date((h0 - 72) * 3600000)), lastDay))
      .filter((e: any) => e.kind !== 'freeze-thaw')
      .map((e: any) => ({ day: e.day, kind: e.kind, severity: e.severity, label: e.details?.label || e.kind, peak: e.peak, unit: e.unit, name: e.details?.name || null }));
    const state = !has && !checks.some(c => c.value !== null) ? 'no-data' : checks.some(c => c.ok === false) ? 'outside' : checks.length && checks.every(c => c.ok !== null) ? 'within' : checks.length ? 'partly' : 'no-limits';
    out.push({ ...base, state, start: new Date(start).toISOString(), end: new Date(end).toISOString(), exactTimes: times.every(t => t.exact),
               timedImages: times.length, weather, checks, events, recorded,
               ...(has ? {} : { note: fetchError ? `The weather for those days couldn't be fetched: ${fetchError}` : s.mode === 'off' && !L.own && !L.installation ? 'This installation has no source of weather data' : 'No weather data for those days yet' }) });
  }
  const credits = [L.own?.attribution, L.installation?.attribution, s.mode !== 'off' ? ATTRIBUTION : null].filter(Boolean);
  return { place: { lat: place.lat, lon: place.lon, from: place.from, cell }, credits, sets: out,
           note: 'Hourly values at the asset\'s weather cell (about 11 km): the hour\'s mean, irradiance on a horizontal surface; the moment of capture and the modules\' plane can differ.' };
}
