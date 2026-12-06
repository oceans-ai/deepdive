/**
 * Progression along defect tracks (the AI plan, step F2; docs/AI.md). A track is the same defect at successive visits
 * as people linked it (api/defects.ts: defectId; suggested by defect-tracks.ts). Between each visit and the one before,
 * every measure that changed:
 *
 *   severity           its level (worse up)
 *   areaMm2, lengthMm  its outline's size, when both images have a scale (worse up)
 *   deltaT             a thermal finding's temperature difference (worse up)
 *   values.<key>       its condition measurements whose worse way the pack says (metal loss, wall thickness down…)
 *
 * with the change, the change per year (by the inspections' dates), and how far it went the worse way.
 *
 * The asset's own spread: for each measure (and standard class), the mean and standard deviation of its rate across
 * all the asset's steps. A step is unusual when it went the worse way faster than the mean plus k standard deviations
 * (k, minSamples: the organisation's settings, defaults 1 and 5). Below minSamples steps the spread isn't trusted and
 * simpler rules stand in: its level got worse; it grew by growthPct % or more (default 50) since the visit before.
 */
export interface Measure { key: string, label: string, unit: string, worse: 'up' | 'down' }
export interface Step {
  track: string, findingId: string, fromFindingId: string, projectId: string, fromProjectId: string, date: string, fromDate: string, years: number,
  measure: string, label: string, unit: string, from: number, to: number, change: number, ratePerYear: number, worse: number, classKey: string,
}
export interface Settings { sigma: number, minSamples: number, growthPct: number }
export const DEFAULT_SETTINGS: Settings = { sigma: 1, minSamples: 5, growthPct: 50 };

const num = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const yearsBetween = (a: string, b: string) => Math.max(0.05, (Date.parse(b) - Date.parse(a)) / (365.25 * 864e5));

/** The measures a finding has (value by key), with what each means. */
export function measuresOf(f: any, packMeasures: { key: string, label: string, unit?: string, worse?: string }[]): { m: Measure, v: number }[] {
  const out: { m: Measure, v: number }[] = [];
  const add = (key: string, label: string, unit: string, worse: 'up' | 'down', v: any) => { const n = num(v); if (n !== null) { out.push({ m: { key, label, unit, worse }, v: n }); } };
  add('severity', 'Severity level', '', 'up', f.severity);
  add('areaMm2', 'Area', 'mm²', 'up', f.measurements?.areaMm2);
  add('lengthMm', 'Length', 'mm', 'up', f.measurements?.lengthMm);
  add('deltaT', 'ΔT', 'K', 'up', f.thermal?.deltaT);
  for (const pm of packMeasures) {
    if (pm.worse !== 'up' && pm.worse !== 'down') { continue; }
    add(`values.${pm.key}`, pm.label, pm.unit || '', pm.worse, f.values?.[pm.key]);
  }
  return out;
}

/** The steps of one track: each finding against the one before it (findings in visit order; dateOf: an inspection's date). */
export function stepsOf(track: string, findings: any[], dateOf: (projectId: string) => string, packMeasures: any[]): Step[] {
  const ordered = [...findings].filter(f => dateOf(f.projectId)).sort((a, b) => dateOf(a.projectId).localeCompare(dateOf(b.projectId)));
  const out: Step[] = [];
  for (let i = 1; i < ordered.length; i++) {
    const a = ordered[i - 1], b = ordered[i];
    const da = dateOf(a.projectId), db = dateOf(b.projectId);
    if (!da || !db || da === db) { continue; }
    const before = new Map(measuresOf(a, packMeasures).map(x => [x.m.key, x] as [string, any]));
    for (const { m, v } of measuresOf(b, packMeasures)) {
      const p = before.get(m.key);
      if (!p) { continue; }
      const years = yearsBetween(da, db), change = v - p.v;
      out.push({ track, findingId: b.id, fromFindingId: a.id, projectId: b.projectId, fromProjectId: a.projectId, date: db, fromDate: da, years: Math.round(years * 100) / 100,
                 measure: m.key, label: m.label, unit: m.unit, from: p.v, to: v, change: round(change), ratePerYear: round(change / years),
                 worse: round((m.worse === 'up' ? 1 : -1) * change / years), classKey: b.standardClassKey || String(b.defectClass || '').toLowerCase() });
    }
  }
  return out;
}

const round = (v: number) => Math.round(v * 1000) / 1000;

export interface Spread { measure: string, classKey: string, n: number, mean: number, sd: number }

/** The asset's spread of each measure's rate the worse way (by measure and class; by measure alone too). */
export function spreadOf(steps: Step[]): Map<string, Spread> {
  const groups = new Map<string, number[]>();
  for (const s of steps) {
    for (const k of [`${s.measure}|${s.classKey}`, `${s.measure}|*`]) { (groups.get(k) || groups.set(k, []).get(k)!).push(s.worse); }
  }
  const out = new Map<string, Spread>();
  for (const [k, xs] of groups) {
    const [measure, classKey] = k.split('|');
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, xs.length - 1));
    out.set(k, { measure, classKey, n: xs.length, mean: round(mean), sd: round(sd) });
  }
  return out;
}

// Which steps are unusual (unusualSteps): the commercial module (progression-unusual.ts), since the protection plan, phase B.
