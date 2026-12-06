/**
 * Weather events at a weather cell, worked out from its hourly data by thresholds (step E2; docs/ENVIRONMENT.md), kept
 * forever in env_events beside the days (even after the hourly values are pruned). Reanalysis cells are ~10–30 km: a
 * local extreme (hail, a dust devil, a downburst) can be missed or smoothed; sensors and reported events fill that in.
 *
 *   kind          when (any hour of the day unless said)                       severity
 *   gale          gust ≥ 17.2 m/s (Beaufort 8)                                  minor
 *   storm         gust ≥ 24.5 m/s (Beaufort 10)                                 moderate; ≥ 28.5 high; ≥ 32.7 severe
 *   heavy-rain    ≥ 10 mm in an hour, or ≥ 50 mm in the day                     moderate; ≥ 20 mm/h high; ≥ 30 mm/h severe
 *   heavy-snow    ≥ 10 cm of snow in the day                                    moderate; ≥ 30 cm high
 *   heat          ≥ 35 °C                                                       moderate; ≥ 40 °C high
 *   hard-frost    ≤ -15 °C                                                      moderate; ≤ -25 °C high
 *   freeze-thaw   the day both below and above 0 °C                             minor (counted)
 *   dust          dust ≥ 300 µg/m³ in an hour, or PM10 ≥ 150 µg/m³ day mean     moderate; dust ≥ 1000 high (a dust storm)
 *   high-waves    waves ≥ 6 m                                                   moderate; ≥ 9 m high
 */
export type Severity = 'minor' | 'moderate' | 'high' | 'severe';
export interface EnvEvent { kind: string; severity: Severity; peak: number; unit: string; hours: number; label: string; }

const hoursOver = (xs: (number | null)[] | undefined, t: number) => (xs || []).filter(x => x !== null && (x as number) >= t).length;
const hoursUnder = (xs: (number | null)[] | undefined, t: number) => (xs || []).filter(x => x !== null && (x as number) <= t).length;
const maxOf = (xs: (number | null)[] | undefined) => Math.max(-Infinity, ...((xs || []).filter(x => x !== null) as number[]));
const minOf = (xs: (number | null)[] | undefined) => Math.min(Infinity, ...((xs || []).filter(x => x !== null) as number[]));
const sumOf = (xs: (number | null)[] | undefined) => (xs || []).reduce((a: number, x) => a + (x || 0), 0);
const meanOf = (xs: (number | null)[] | undefined) => { const v = (xs || []).filter(x => x !== null) as number[]; return v.length ? sumOf(v) / v.length : NaN; };
const r1 = (x: number) => Math.round(x * 10) / 10;

export const EVENT_LABELS: Record<string, string> = {
  gale: 'Gale', storm: 'Storm', 'heavy-rain': 'Heavy rain', 'heavy-snow': 'Heavy snow', heat: 'Heat', 'hard-frost': 'Hard frost',
  'freeze-thaw': 'Freeze-thaw cycle', dust: 'Dust episode', 'high-waves': 'High waves',
};

/** A day's events from its 24 hourly values. */
export function dayEvents(v: Record<string, (number | null)[]>): EnvEvent[] {
  const out: EnvEvent[] = [];
  const add = (kind: string, severity: Severity, peak: number, unit: string, hours: number) =>
    out.push({ kind, severity, peak: r1(peak), unit, hours, label: EVENT_LABELS[kind] });
  const gust = maxOf(v.gust);
  if (gust >= 24.5) { add('storm', gust >= 32.7 ? 'severe' : gust >= 28.5 ? 'high' : 'moderate', gust, 'm/s', hoursOver(v.gust, 24.5)); }
  else if (gust >= 17.2) { add('gale', 'minor', gust, 'm/s', hoursOver(v.gust, 17.2)); }
  const rainH = maxOf(v.precip), rainDay = sumOf(v.precip);
  if (rainH >= 10 || rainDay >= 50) {
    add('heavy-rain', rainH >= 30 ? 'severe' : rainH >= 20 ? 'high' : 'moderate', rainH >= 10 ? rainH : rainDay, rainH >= 10 ? 'mm/h' : 'mm/day', hoursOver(v.precip, 10));
  }
  const snow = sumOf(v.snowfall);
  if (snow >= 10) { add('heavy-snow', snow >= 30 ? 'high' : 'moderate', snow, 'cm/day', hoursOver(v.snowfall, 1)); }
  const tMax = maxOf(v.temp), tMin = minOf(v.temp);
  if (tMax >= 35) { add('heat', tMax >= 40 ? 'high' : 'moderate', tMax, '°C', hoursOver(v.temp, 35)); }
  if (tMin <= -15) { add('hard-frost', tMin <= -25 ? 'high' : 'moderate', tMin, '°C', hoursUnder(v.temp, -15)); }
  if (Number.isFinite(tMin) && Number.isFinite(tMax) && tMin < 0 && tMax > 0) { add('freeze-thaw', 'minor', tMin, '°C', hoursUnder(v.temp, 0)); }
  const dust = maxOf(v.dust), pm10 = meanOf(v.pm10);
  if (dust >= 300 || pm10 >= 150) { add('dust', dust >= 1000 ? 'high' : 'moderate', dust >= 300 ? dust : pm10, dust >= 300 ? 'µg/m³ dust' : 'µg/m³ PM10 mean', hoursOver(v.dust, 300)); }
  const wave = maxOf(v.wave);
  if (wave >= 6) { add('high-waves', wave >= 9 ? 'high' : 'moderate', wave, 'm', hoursOver(v.wave, 6)); }
  return out;
}
