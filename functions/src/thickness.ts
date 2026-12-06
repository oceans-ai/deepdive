/**
 * Thickness assessment (Oil & gas and process, step 2, 2026-11-22): from the UT readings at each condition monitoring
 * location (CML: an asset tag of kind 'cml'), its corrosion rates, remaining life and when it should next be measured.
 *
 *   a reading      one per CML and inspection (ut_readings): the minimum of the points measured there, on the
 *                  inspection's date
 *   nominal, tmin  the CML's nominal wall thickness (asset_tags.nominals.wallThickness) and its minimum required
 *                  thickness (asset_tags.limits.wallThickness.limit: the trends' limit too)
 *   long-term rate (first − latest) / years between them; the first is the earliest reading, or the nominal at the
 *                  asset's commissioning date when the organisation says so (baseline 'nominal')
 *   short-term     (previous − latest) / years between them
 *   remaining life (latest − tmin) / the governing rate (the higher of the two, or the one the organisation chose)
 *   next           the latest reading's date + the lesser of (fraction × remaining life) and the longest interval
 *
 * The rules are the organisation's settings (orgs.thicknessRules). The defaults are drafts, written as common practice
 * informed by the inspection codes, not taken from them: `confirmed` stays false until the organisation confirms them
 * against the codes and editions it works to, and the screens and reports say so.
 */
export interface ThicknessRules {
  /** The share of the remaining life to the next measurement. */
  fraction: number;
  /** The longest interval, in years. */
  maxYears: number;
  /** With no corrosion rate yet (one reading, or the thickness grew): the next measurement this soon, to find one. */
  noRateYears?: number;
  /** Which rate governs: the higher of the two, or only one of them. */
  rate: 'max' | 'long' | 'short';
  /** The first value: the earliest reading, or the nominal at commissioning (when both are known). */
  baseline: 'first' | 'nominal';
  confirmed: boolean;
  basis: string;
  /** Who confirmed them against their licensed copies of the codes, and when (set by the server). */
  confirmedBy?: string | null;
  confirmedByName?: string | null;
  confirmedAt?: string | null;
}
export const DEFAULT_RULES: ThicknessRules = {
  fraction: 0.5, maxYears: 10, noRateYears: 2, rate: 'max', baseline: 'first', confirmed: false,
  basis: 'Draft, as common practice: the next measurement at half the remaining life, at most 10 years, by the higher of the '
    + 'long-term and short-term rates. Confirm against the codes and editions you work to (e.g. API 510, API 570, API 653).',
};

export function checkedRules(b: any): ThicknessRules {
  const n = (v: any, lo: number, hi: number, what: string) => {
    const x = Number(v);
    if (!Number.isFinite(x) || x < lo || x > hi) { throw new Error(`${what}: between ${lo} and ${hi}`); }
    return x;
  };
  if (!['max', 'long', 'short'].includes(b?.rate)) { throw new Error('The rate: max, long or short'); }
  if (!['first', 'nominal'].includes(b?.baseline)) { throw new Error('The first value: first or nominal'); }
  const basis = String(b?.basis || '').trim().slice(0, 500) || DEFAULT_RULES.basis;
  // confirming them: against the codes and editions the organisation holds, named in the basis
  if (b?.confirmed === true && basis === DEFAULT_RULES.basis) { throw new Error('To confirm them, name the codes and editions you checked them against (the basis)'); }
  return { fraction: n(b?.fraction, 0.05, 1, 'The share of the remaining life'), maxYears: n(b?.maxYears, 0.25, 50, 'The longest interval (years)'),
           noRateYears: b?.noRateYears === undefined || b?.noRateYears === null ? DEFAULT_RULES.noRateYears : n(b.noRateYears, 0.25, 50, 'With no rate yet, the next measurement (years)'),
           rate: b.rate, baseline: b.baseline, confirmed: b?.confirmed === true, basis };
}
export function rulesOf(org: any): ThicknessRules {
  const r = org?.thicknessRules;
  if (!r) { return { ...DEFAULT_RULES }; }
  try {
    const out = checkedRules(r);
    return out.confirmed ? { ...out, confirmedBy: r.confirmedBy || null, confirmedByName: r.confirmedByName || null, confirmedAt: dateOf(r.confirmedAt) } : out;
  } catch { return { ...DEFAULT_RULES }; }
}

export interface Reading { tagId: string; projectId: string; date: string; value: number; points?: number[] }
export interface CmlState {
  tagId: string;
  nominal: number | null; tmin: number | null;
  readings: { date: string; value: number; projectId: string }[];
  first: { date: string; value: number; from: 'reading' | 'nominal' } | null;
  previous: { date: string; value: number } | null;
  latest: { date: string; value: number; projectId: string } | null;
  longRate: number | null; shortRate: number | null; rate: number | null;
  remainingLife: number | null;
  next: string | null;
  /** What to look at (security review I11): above-nominal (a reading over the nominal: a wrong nominal or reading),
   *  growth (a rate shows the wall thicker: a measurement to check; not used as a rate), close-readings (readings under
   *  90 days apart: no rate from them), no-rate (the next measurement set to find one, noRateYears). */
  flags: ('above-nominal' | 'growth' | 'close-readings' | 'no-rate')[];
  /** below-tmin: at or under its minimum; due: its next date has passed; no-tmin: no minimum given; one-reading: no rate yet; ok. */
  state: 'below-tmin' | 'due' | 'no-tmin' | 'one-reading' | 'no-reading' | 'ok';
}

const YEAR = 365.25 * 86400000;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const day = (v: any): string | null => {
  const t = new Date(v?.$time || v?._seconds * 1000 || v || NaN);
  return Number.isFinite(t.getTime()) ? t.toISOString().slice(0, 10) : null;
};
export const dateOf = day;
const years = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / YEAR;
const addYears = (d: string, y: number) => new Date(new Date(d).getTime() + y * YEAR).toISOString().slice(0, 10);

/**
 * One CML's state as of a date (readings after it left out: an inspection's view of its own time), by the rules.
 * Rates are mm/year, positive for loss; remaining life in years.
 */
export function assessCml(tag: any, readings: Reading[], rules: ThicknessRules, commissioned: any = null, asOf: string | null = null,
                          today = new Date().toISOString().slice(0, 10)): CmlState {
  const nominal = Number.isFinite(Number(tag?.nominals?.wallThickness)) && tag?.nominals?.wallThickness !== null ? Number(tag.nominals.wallThickness) : null;
  const lim = tag?.limits?.wallThickness?.limit;
  const tmin = lim !== null && lim !== undefined && Number.isFinite(Number(lim)) ? Number(lim) : null;
  const pts = readings.filter(r => r.tagId === tag.id && r.date && (!asOf || r.date <= asOf))
    .sort((a, b) => a.date.localeCompare(b.date)).map(r => ({ date: r.date, value: r.value, projectId: r.projectId }));
  const out: CmlState = { tagId: tag.id, nominal, tmin, readings: pts, first: null, previous: null, latest: null,
                          longRate: null, shortRate: null, rate: null, remainingLife: null, next: null, state: 'no-reading', flags: [] };
  if (!pts.length) { return out; }
  const latest = pts[pts.length - 1];
  out.latest = latest;
  const comm = day(commissioned);
  out.first = rules.baseline === 'nominal' && nominal !== null && comm && comm < pts[0].date
    ? { date: comm, value: nominal, from: 'nominal' } : { date: pts[0].date, value: pts[0].value, from: 'reading' };
  const prev = pts.length > 1 ? pts[pts.length - 2] : out.first.from === 'nominal' ? out.first : null;
  out.previous = prev ? { date: prev.date, value: prev.value } : null;
  // a rate only across 90 days or more (closer readings give noise, not a rate); a negative one (the wall thicker) is
  // flagged and not used
  const MIN_YEARS = 90 / 365.25;
  const rate = (a: { date: string, value: number } | null) => {
    if (!a) { return null; }
    const y = years(a.date, latest.date);
    if (y <= 0) { return null; }
    if (y < MIN_YEARS) { if (!out.flags.includes('close-readings')) { out.flags.push('close-readings'); } return null; }
    return r3((a.value - latest.value) / y);
  };
  out.longRate = out.first.date !== latest.date ? rate(out.first) : null;
  out.shortRate = rate(prev);
  if ((out.longRate !== null && out.longRate < 0) || (out.shortRate !== null && out.shortRate < 0)) { out.flags.push('growth'); }
  if (nominal !== null && pts.some(p => p.value > nominal)) { out.flags.push('above-nominal'); }
  const rates = (rules.rate === 'long' ? [out.longRate] : rules.rate === 'short' ? [out.shortRate] : [out.longRate, out.shortRate])
    .filter((x): x is number => x !== null && x >= 0);
  out.rate = rates.length ? Math.max(...rates) : null;
  if (tmin !== null) {
    if (latest.value <= tmin) { out.remainingLife = 0; }
    else if (out.rate !== null && out.rate > 0) { out.remainingLife = r2((latest.value - tmin) / out.rate); }
  }
  // the next measurement: a share of the remaining life, at most the longest interval; with no rate yet, soon enough to
  // find one (noRateYears), never silently the longest (security review I11)
  const noRate = out.rate === null;          // (a measured rate of 0: no loss, the longest interval is right)
  if (noRate) { out.flags.push('no-rate'); }
  const interval = out.remainingLife !== null ? Math.min(rules.fraction * out.remainingLife, rules.maxYears)
    : noRate ? Math.min(rules.noRateYears ?? DEFAULT_RULES.noRateYears!, rules.maxYears) : rules.maxYears;
  out.next = addYears(latest.date, interval);
  out.state = tmin !== null && latest.value <= tmin ? 'below-tmin'
    : out.next <= (asOf || today) ? 'due'
    : tmin === null ? 'no-tmin'
    : out.rate === null ? 'one-reading' : 'ok';
  return out;
}

/** Every CML of an asset, and the one that governs (the shortest remaining life, else the earliest next date). */
export function assess(cmls: any[], readings: Reading[], rules: ThicknessRules, commissioned: any = null, asOf: string | null = null) {
  const states = cmls.map(t => assessCml(t, readings, rules, commissioned, asOf));
  const withLife = states.filter(s => s.remainingLife !== null).sort((a, b) => a.remainingLife! - b.remainingLife!);
  const withNext = states.filter(s => s.next).sort((a, b) => a.next!.localeCompare(b.next!));
  return { cmls: states, governing: (withLife[0] || withNext[0] || null)?.tagId || null, next: withNext[0]?.next || null,
           belowTmin: states.filter(s => s.state === 'below-tmin').length };
}

/** A reading's points checked: numbers in mm (0 < t ≤ 500), up to 100 of them; its value is the least. */
export function checkedPoints(v: any): number[] {
  const list = (Array.isArray(v) ? v : String(v ?? '').split(/[;,\s]+/)).map((x: any) => String(x).trim()).filter(Boolean);
  if (!list.length) { throw new Error('No reading'); }
  if (list.length > 100) { throw new Error('Up to 100 points at one CML'); }
  return list.map((x: string) => {
    const n = Number(x);
    if (!Number.isFinite(n) || n <= 0 || n > 500) { throw new Error(`"${x.slice(0, 20)}" is not a thickness in mm`); }
    return Math.round(n * 1000) / 1000;
  });
}
