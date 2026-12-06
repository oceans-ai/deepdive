/**
 * What an asset went through between its inspections (step E2; docs/ENVIRONMENT.md): an exposure profile for each gap
 * between two inspections, before the first (up to a year) and since the last, from its weather cell's days and events.
 * Kept forever (records kind 'exposure', id <inspection id> for the gap ending at it; the open gap since the last
 * inspection is worked out when asked), so it outlives the hourly values; it is what links an asset's degradation to
 * what it was exposed to (step E6).
 *
 *   rain        total mm; wet hours (≥ 0.1 mm); intense-rain hours (≥ 10 mm/h); the most in an hour
 *   wind        the highest gust; gale hours (≥ 17.2 m/s) and storm hours (≥ 24.5 m/s)
 *   temperature lowest and highest; frost days; freeze-thaw cycles; hot days (≥ 35 °C)
 *   wetness     time of wetness: hours with humidity ≥ 80 % above 0 °C (as ISO 9223 counts it for corrosion)
 *   sun         solar energy (kWh/m²); UV dose (the sum of hourly UV index)
 *   dust        dust days (an hour ≥ 300 µg/m³ or PM10 day mean ≥ 150); the most dust; the mean sulphur dioxide
 *   sea         the highest waves; hours of waves ≥ 4 m (where there is sea)
 *   events      each kind's count (storms, heavy rain, dust episodes, disasters reported near…), the worst ones listed
 *   coverage    days with data of the days in the gap; days known only from daily summaries (hourly counts then partial)
 */
import type { Store } from '../api/store';
import { cellOf, envDb } from './env-db';
import { placeOf } from './pull';
import { layersOf, PUBLIC_SOURCE, readDays, readEvents } from './merge';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const r1 = (x: number) => Math.round(x * 10) / 10;
const dateOf = (p: any): string | null => {
  const raw = p?.inspectionDate || p?.createdDate;
  if (!raw) { return null; }
  const d = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : (() => { try { return new Date(raw?.$time || raw).toISOString().slice(0, 10); } catch { return null; } })();
  return d;
};

/** The profile of a cell between two days (from excluded, to included), with an organisation's own provider's data first. */
export async function profile(cell: string, from: string, to: string, layers: string[] | null = null): Promise<any> {
  const rows = await readDays(cell, layers, from, to, true);              // providers first (E2b, E2c)
  const ev = await readEvents(cell, layers, from, to, true);
  const p: any = { rain: { totalMm: 0, wetHours: 0, intenseHours: 0, maxMmPerHour: null }, wind: { maxGust: null, galeHours: 0, stormHours: 0 },
                   temperature: { min: null, max: null, frostDays: 0, freezeThaw: 0, hotDays: 0 }, wetness: { hours: 0 },
                   sun: { kWhPerM2: 0, uvDose: 0 }, dust: { days: 0, max: null, so2Mean: null }, sea: { maxWave: null, hoursOver4m: 0 } };
  const mx = (a: number | null, b: number) => a === null ? b : Math.max(a, b);
  const mn = (a: number | null, b: number) => a === null ? b : Math.min(a, b);
  let summaryOnly = 0, so2Sum = 0, so2N = 0;
  for (const r of rows) {
    const v = r.data.v, s = r.data.s || {};
    if (s.precip) { p.rain.totalMm += s.precip.sum || 0; }
    if (s.gust) { p.wind.maxGust = mx(p.wind.maxGust, s.gust.max); }
    if (s.temp) {
      p.temperature.min = mn(p.temperature.min, s.temp.min); p.temperature.max = mx(p.temperature.max, s.temp.max);
      if (s.temp.min < 0) { p.temperature.frostDays++; }
      if (s.temp.min < 0 && s.temp.max > 0) { p.temperature.freezeThaw++; }
      if (s.temp.max >= 35) { p.temperature.hotDays++; }
    }
    if (s.dust) { p.dust.max = mx(p.dust.max, s.dust.max); }
    if ((s.dust && s.dust.max >= 300) || (s.pm10 && s.pm10.mean >= 150)) { p.dust.days++; }
    if (s.so2) { so2Sum += s.so2.mean; so2N++; }
    if (s.wave) { p.sea.maxWave = mx(p.sea.maxWave, s.wave.max); }
    if (s.solar) { p.sun.kWhPerM2 += (s.solar.mean || 0) * (s.solar.n || 24) / 1000; }
    if (!v) { summaryOnly++; continue; }
    (v.precip || []).forEach((x: number | null) => { if (x === null) { return; } if (x >= 0.1) { p.rain.wetHours++; } if (x >= 10) { p.rain.intenseHours++; } p.rain.maxMmPerHour = mx(p.rain.maxMmPerHour, x); });
    (v.gust || []).forEach((x: number | null) => { if (x === null) { return; } if (x >= 17.2) { p.wind.galeHours++; } if (x >= 24.5) { p.wind.stormHours++; } });
    (v.rh || []).forEach((x: number | null, h: number) => { if (x !== null && x >= 80 && (v.temp?.[h] ?? 0) > 0) { p.wetness.hours++; } });
    (v.uv || []).forEach((x: number | null) => { if (x !== null) { p.sun.uvDose += x; } });
    (v.wave || []).forEach((x: number | null) => { if (x !== null && x >= 4) { p.sea.hoursOver4m++; } });
  }
  p.rain.totalMm = r1(p.rain.totalMm); p.sun.kWhPerM2 = r1(p.sun.kWhPerM2); p.sun.uvDose = r1(p.sun.uvDose);
  p.dust.so2Mean = so2N ? r1(so2Sum / so2N) : null;
  const counts: Record<string, number> = {};
  ev.forEach((e: any) => counts[e.kind] = (counts[e.kind] || 0) + 1);
  const rank: Record<string, number> = { severe: 3, high: 2, moderate: 1, minor: 0 };
  const worst = ev.filter((e: any) => e.kind !== 'freeze-thaw' && e.kind !== 'gale')
    .sort((a: any, b: any) => rank[b.severity] - rank[a.severity] || (b.peak || 0) - (a.peak || 0)).slice(0, 10)
    .map((e: any) => ({ day: e.day, kind: e.kind, label: e.details?.label || e.kind, severity: e.severity, peak: e.peak, unit: e.unit,
                        ...(e.source === 'gdacs' ? { name: e.details?.name, distanceKm: e.details?.distanceKm, report: e.details?.report } : {}) }));
  const days = Math.max(0, Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86400000));
  return { ...p, events: { counts, worst }, coverage: { days, withData: rows.length, summaryOnly } };
}

/** Each gap between an asset's inspections, kept; the open gap since the last worked out now. */
export async function exposureOf(store: Store, asset: any, opts: { refresh?: boolean } = {}): Promise<any> {
  const place = await placeOf(store, asset);
  if (!place) { return { place: null, gaps: [] }; }
  const { cell } = cellOf(place.lat, place.lon);
  const db = await envDb();
  const L = await layersOf(store, asset), layers = L.layers.map(l => l.source);
  const source = layers.length > 1 ? layers.filter(x => x !== PUBLIC_SOURCE).join(',') : null;      // what the kept periods were worked out with
  const held = (await db.query(`select to_char(min(day), 'YYYY-MM-DD') as first, to_char(max(day), 'YYYY-MM-DD') as last from env_days where cell = $1
                                and source = any($2)`, [cell, layers])).rows[0];
  if (!held?.first) { return { place, cell, gaps: [] }; }
  const projects = (await store.records.list('projects', { assetId: asset.id })).filter(p => !p.deleted && !p.deletedBy && !p.deletedDate && dateOf(p))
    .sort((a, b) => dateOf(a)!.localeCompare(dateOf(b)!));
  const gaps: any[] = [];
  let prev: any = null;
  for (const p of projects) {
    const to = dateOf(p)!, from = prev ? dateOf(prev)! : addDays(to, -365);
    if (to <= held.first) { prev = p; continue; }        // before any data
    const kept = await store.records.get('exposure', p.id).catch(() => null);
    // kept once the gap is final (ended more than 8 days before the newest data), else worked out again
    const final = addDays(to, 8) < held.last;
    let prof = kept && !opts.refresh && kept.cell === cell && kept.from === from && kept.final && (kept.source || null) === source ? kept.profile : null;
    if (!prof) {
      prof = await profile(cell, from, to, layers);
      const rec = { assetId: asset.id, projectId: p.id, previousId: prev?.id || null, cell, source, from, to, final, profile: prof, at: new Date() };
      await store.records.transaction(async tx => { tx.set('exposure', p.id, rec); });
    }
    gaps.push({ projectId: p.id, name: p.name || 'Inspection', previousId: prev?.id || null, previousName: prev?.name || null, from, to, final, profile: prof });
    prev = p;
  }
  const since = prev ? dateOf(prev)! : addDays(held.last, -365);
  gaps.push({ projectId: null, name: prev ? 'Since the last inspection' : 'The last year', previousId: prev?.id || null, previousName: prev?.name || null,
              from: since, to: held.last, final: false, open: true, profile: await profile(cell, since, held.last, layers) });
  const first = L.own || L.installation;
  return { place, cell, source: first ? { label: first.label, attribution: first.attribution } : null,
           sources: [L.own, L.installation].filter(Boolean).map(l => ({ label: l!.label, attribution: l!.attribution })), gaps };
}

/** What an asset went through between two days (from excluded, to included): Compare, a defect since first seen. */
export async function exposureBetween(store: Store, asset: any, from: string, to: string): Promise<any> {
  const place = await placeOf(store, asset);
  if (!place) { return { place: null, profile: null }; }
  const { cell } = cellOf(place.lat, place.lon);
  const L = await layersOf(store, asset);
  const first = L.own || L.installation;
  return { place, cell, from, to, source: first ? { label: first.label, attribution: first.attribution } : null, profile: await profile(cell, from, to, L.layers.map(l => l.source)) };
}

/** Every asset's kept gaps brought up to date (the jobs worker, nightly): those not final yet are worked out again. */
export async function refreshExposure(store: Store): Promise<number> {
  let n = 0;
  for (const a of (await store.records.list('assets', {})).filter(x => !x.deleted)) {
    if ((await exposureOf(store, a)).gaps.length) { n++; }
  }
  return n;
}
