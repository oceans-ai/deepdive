/**
 * Trends per tag (the timeline plan, B3): each condition measurement at each tag across the inspections that measured
 * it, its rate of change, and how it stands against its limit (functions/src/limits.ts gives the limits).
 *
 * A finding's value: its measurement (values[key]), metal loss worked out from the wall and nominal thickness, ΔT from
 * the thermal scan, and the length and area of its outline. At a tag and an inspection, the worst value of its findings
 * counts (the lowest wall thickness, the highest ΔT).
 */
export interface MeasureDef { key: string; label: string; unit: string; worse: 'up' | 'down'; decimals: number; }
export interface LimitDef { limit: number; warn: number | null; relativeTo?: 'nominal' | null; basis?: string | null; draft?: boolean; from?: string; }
export interface TrendPoint { date: string; value: number; projectId: string; findingId: string; }
export interface Trend {
  tagId: string; key: string; def: MeasureDef; points: TrendPoint[];
  /** Change per year (least squares over the points; null with fewer than two dates). */
  ratePerYear: number | null;
  /** Getting worse (the rate's sign against the measurement's worse way). */
  worsening: boolean | null;
  limit: { value: number, warn: number | null, from: string, basis: string | null, draft: boolean } | null;
  /** The latest value against the limit. */
  state: 'past-limit' | 'past-warning' | 'ok' | 'no-limit';
}

const YEAR = 365.25 * 86400000;

/** A finding's value of a measurement, or null. */
export function valueOf(f: any, key: string): number | null {
  const n = (v: any) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  if (key === 'outlineLength') { return n(f.measurements?.lengthMm); }
  if (key === 'outlineArea') { return n(f.measurements?.areaMm2); }
  if (key === 'deltaT') { return n(f.values?.deltaT) ?? n(f.thermal?.deltaT); }
  if (key === 'metalLoss') {
    const given = n(f.values?.metalLoss);
    if (given !== null) { return given; }
    const w = n(f.values?.wallThickness), nom = n(f.values?.nominalThickness);
    return w !== null && nom ? Math.round((nom - w) / nom * 1000) / 10 : null;
  }
  return n(f.values?.[key]);
}

/** Change per year by least squares, or null with fewer than two dates. */
export function ratePerYear(points: { date: string, value: number }[]): number | null {
  const xs = points.map(p => new Date(`${p.date}T00:00:00Z`).getTime() / YEAR), ys = points.map(p => p.value);
  if (new Set(xs).size < 2) { return null; }
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0), sxy = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0);
  return sxx ? sxy / sxx : null;
}

/** The limit at a tag: the tag's own (absolute), else the class's (a percentage of the tag's nominal when relative). */
export function limitAt(key: string, classLimit: LimitDef | undefined, tagOwn: { limits: any, nominals: any } | undefined,
                        nominalFromFindings: number | null): Trend['limit'] {
  const own = tagOwn?.limits?.[key];
  if (own && Number.isFinite(Number(own.limit))) {
    return { value: Number(own.limit), warn: own.warn ?? null, from: 'this tag', basis: null, draft: false };
  }
  if (!classLimit) { return null; }
  if (classLimit.relativeTo === 'nominal') {
    const nominal = Number(tagOwn?.nominals?.[key] ?? (key === 'wallThickness' ? tagOwn?.nominals?.nominalThickness : null) ?? nominalFromFindings);
    if (!Number.isFinite(nominal) || !nominal) { return null; }
    return { value: nominal * classLimit.limit / 100, warn: classLimit.warn !== null ? nominal * classLimit.warn / 100 : null,
             from: `${classLimit.from === 'organisation' ? 'organisation' : 'profile'}: ${classLimit.limit} % of nominal ${nominal}`,
             basis: classLimit.basis || null, draft: !!classLimit.draft };
  }
  return { value: classLimit.limit, warn: classLimit.warn, from: classLimit.from === 'organisation' ? 'organisation' : 'profile',
           basis: classLimit.basis || null, draft: !!classLimit.draft };
}

const past = (v: number, l: number, worse: 'up' | 'down') => (worse === 'up' ? v > l : v < l);

/** Every tag × measurement with values, from the asset's findings. dateOf: an inspection's date. */
export function trendsOf(findings: any[], dateOf: (projectId: string) => string | null, defs: MeasureDef[],
                         classLimits: Record<string, LimitDef>, tagLimits: { id: string, limits: any, nominals: any }[]): Trend[] {
  const own = new Map(tagLimits.map(t => [t.id, t]));
  const out: Trend[] = [];
  const byTag = new Map<string, any[]>();
  findings.forEach(f => (f.assetTagIds || []).forEach((t: string) => byTag.set(t, [...(byTag.get(t) || []), f])));
  byTag.forEach((fs, tagId) => {
    defs.forEach(def => {
      const at = new Map<string, TrendPoint>();          // the worst value at each inspection
      fs.forEach(f => {
        const v = valueOf(f, def.key), date = dateOf(f.projectId);
        if (v === null || !date) { return; }
        const cur = at.get(f.projectId);
        if (!cur || past(v, cur.value, def.worse)) { at.set(f.projectId, { date, value: v, projectId: f.projectId, findingId: f.id }); }
      });
      if (!at.size) { return; }
      const points = Array.from(at.values()).sort((a, b) => a.date.localeCompare(b.date));
      const rate = ratePerYear(points);
      const nominal = def.key === 'wallThickness'
        ? fs.map(f => Number(f.values?.nominalThickness)).filter(n => Number.isFinite(n) && n > 0).pop() ?? null : null;
      const limit = limitAt(def.key, classLimits[def.key], own.get(tagId), nominal);
      const latest = points[points.length - 1].value;
      const state: Trend['state'] = !limit ? 'no-limit' : past(latest, limit.value, def.worse) || latest === limit.value ? 'past-limit'
        : limit.warn !== null && (past(latest, limit.warn, def.worse) || latest === limit.warn) ? 'past-warning' : 'ok';
      out.push({ tagId, key: def.key, def, points, ratePerYear: rate,
                 worsening: rate === null || rate === 0 ? null : (def.worse === 'up' ? rate > 0 : rate < 0), limit, state });
    });
  });
  const order = { 'past-limit': 0, 'past-warning': 1, 'ok': 2, 'no-limit': 3 };
  return out.sort((a, b) => order[a.state] - order[b.state] || Number(b.worsening) - Number(a.worsening) || b.points.length - a.points.length);
}

/** Same-defect chains (functions/src/api/defects.ts: findings sharing a defectId), with two or more inspections, oldest first. */
export function defectHistories(findings: any[], dateOf: (projectId: string) => string | null): { defectId: string, steps: any[] }[] {
  const chains = new Map<string, any[]>();
  findings.filter(f => f.defectId).forEach(f => chains.set(f.defectId, [...(chains.get(f.defectId) || []), f]));
  return Array.from(chains.entries())
    .map(([defectId, fs]) => ({ defectId, steps: fs.map(f => ({ f, date: dateOf(f.projectId) || '' })).sort((a, b) => a.date.localeCompare(b.date)) }))
    .filter(c => new Set(c.steps.map(s => s.f.projectId)).size >= 2);
}
