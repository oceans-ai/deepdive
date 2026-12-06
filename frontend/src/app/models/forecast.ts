/**
 * Forecast inspection windows (functions/src/environment/forecast.ts gives the hours): the daylight hours, in a run of
 * at least `minHours`, within an inspection's capture limits for a method (models/methods.ts CAPTURE_LIMITS: none are
 * built in; thermal's irradiance falls back on the PV rule set's, as in capture.ts).
 */
export interface CaptureLimit { key: string; label: string; unit: string; measure: string; worst: 'max' | 'min'; limit: number; source: string; }

const DEFS: { key: string, label: string, unit: string, measure: string, worst: 'max' | 'min', methods: string[] }[] = [
  { key: 'maxWind', label: 'wind', unit: 'm/s', measure: 'wind', worst: 'max', methods: ['visual', 'thermal'] },
  { key: 'maxGust', label: 'gusts', unit: 'm/s', measure: 'gust', worst: 'max', methods: ['visual', 'thermal'] },
  { key: 'maxRain', label: 'rain', unit: 'mm/h', measure: 'precip', worst: 'max', methods: ['visual', 'thermal'] },
  { key: 'maxCloud', label: 'cloud', unit: '%', measure: 'cloud', worst: 'max', methods: ['visual', 'thermal'] },
  { key: 'maxWave', label: 'waves', unit: 'm', measure: 'wave', worst: 'max', methods: ['visual', 'thermal'] },
  { key: 'minIrradiance', label: 'irradiance', unit: 'W/m²', measure: 'solar', worst: 'min', methods: ['thermal'] },
];
/** The sun clearly up: the hours a drone or camera inspection can be flown. */
export const DAYLIGHT_WM2 = 50;

/** A method's limits from the inspection's settings (and the PV rule set's irradiance for thermal). */
export function captureLimits(method: string, settings: any, pv?: { minIrradiance?: number | null, title?: string } | null): CaptureLimit[] {
  const own = settings?.[method] || {};
  const out: CaptureLimit[] = [];
  for (const d of DEFS.filter(x => x.methods.includes(method))) {
    const raw = own[d.key], v = Number(raw);
    if (raw !== undefined && raw !== null && raw !== '' && Number.isFinite(v)) { out.push({ ...d, limit: v, source: 'this inspection' }); continue; }
    if (d.key === 'minIrradiance' && method === 'thermal' && pv?.minIrradiance) { out.push({ ...d, limit: Number(pv.minIrradiance), source: pv.title || 'the PV rule set' }); }
  }
  return out;
}

export interface Window { start: string; end: string; hours: number; worst: Record<string, number | null>; }

/** The runs of daylight hours within every limit (none without limits). `time`: hour starts, UTC ISO. */
export function windowsOf(fc: { time: string[], values: Record<string, (number | null)[]> }, limits: CaptureLimit[], minHours = 2): Window[] {
  if (!limits.length || !fc?.time?.length) { return []; }
  const now = Date.now();
  const ok = fc.time.map((t, i) => Date.parse(t) + 3600000 > now && hourOk(fc, i, limits));
  const out: Window[] = [];
  for (let i = 0; i < ok.length; i++) {
    if (!ok[i]) { continue; }
    let j = i;
    while (j + 1 < ok.length && ok[j + 1] && Date.parse(fc.time[j + 1]) - Date.parse(fc.time[j]) === 3600000) { j++; }
    const hours = j - i + 1;
    if (hours >= minHours) {
      const worst: Record<string, number | null> = {};
      limits.forEach(l => {
        const xs = fc.time.slice(i, j + 1).map((_, k) => fc.values[l.measure]?.[i + k]).filter((x): x is number => x !== null && x !== undefined);
        worst[l.measure] = xs.length ? (l.worst === 'max' ? Math.max(...xs) : Math.min(...xs)) : null;
      });
      out.push({ start: fc.time[i], end: new Date(Date.parse(fc.time[j]) + 3600000).toISOString(), hours, worst });
    }
    i = j;
  }
  return out;
}

/** A daylight hour within every limit (a measurement the forecast doesn't give, e.g. waves inland, doesn't count against it). */
export function hourOk(fc: { values: Record<string, (number | null)[]> }, i: number, limits: CaptureLimit[]): boolean {
  if (!((fc.values.solar?.[i] ?? 0) > DAYLIGHT_WM2)) { return false; }
  return limits.every(l => {
    const series = fc.values[l.measure];
    if (!series) { return true; }
    const v = series[i];
    if (v === null || v === undefined) { return false; }
    return l.worst === 'max' ? v <= l.limit : v >= l.limit;
  });
}

export interface ForecastDay { day: string; label: string; daylight: number; within: number; wind: number | null; gust: number | null; rain: number; cloud: number | null; solar: number | null; wave: number | null; }

/** Day by day in the place's local time: its daylight hours, how many within the limits, its weather. */
export function forecastDays(fc: { time: string[], values: Record<string, (number | null)[]> }, limits: CaptureLimit[], zone: string): ForecastDay[] {
  const byDay = new Map<string, number[]>();
  const dayOf = (t: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
  fc.time.forEach((t, i) => { const d = dayOf(t); (byDay.get(d) || byDay.set(d, []).get(d)!).push(i); });
  const v = (k: string, i: number) => fc.values[k]?.[i] ?? null;
  return [...byDay.entries()].map(([day, idx]) => {
    const light = idx.filter(i => (v('solar', i) ?? 0) > DAYLIGHT_WM2);
    const nums = (k: string, set = idx) => set.map(i => v(k, i)).filter((x): x is number => x !== null);
    const max = (xs: number[]) => xs.length ? Math.max(...xs) : null;
    const cloud = nums('cloud', light);
    return { day, label: new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }),
             // only the hours still to come can be inspected in (today's gone by don't count)
             daylight: light.length, within: limits.length ? light.filter(i => Date.parse(fc.time[i]) + 3600000 > Date.now() && hourOk(fc, i, limits)).length : 0,
             wind: max(nums('wind', light)), gust: max(nums('gust', light)), rain: Math.round(nums('precip').reduce((a, b) => a + b, 0) * 10) / 10,
             cloud: cloud.length ? Math.round(cloud.reduce((a, b) => a + b, 0) / cloud.length) : null, solar: max(nums('solar', light)), wave: max(nums('wave', light)) };
  });
}
