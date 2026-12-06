/**
 * Projections (the timeline plan, B4): at the rate a measurement or a defect is changing, when it reaches its limit (or
 * warning), or the next severity level. Only from the inspections the viewer may project from (decided 2026-11-13: the
 * working team straight away; everyone else from inspections whose report is approved): functions/src/api/lifecycle.ts
 * projection-access.
 *
 * A straight line through the points (least squares). Two inspections give a rough one; nothing is projected beyond
 * ten years, nor from one inspection.
 */
const YEAR = 365.25 * 86400000;
const MAX_YEARS = 10;

export interface ProjectionAccess { id: string; date: string | null; working: boolean; approved: boolean; }

export interface Projection {
  state: 'reaches' | 'past' | 'not-heading' | 'too-few' | 'beyond' | 'hidden' | 'no-target';
  /** What it reaches: its limit, its warning, or the next severity level. */
  target?: string;
  /** When (YYYY-MM-DD) and in how many years from its latest point. */
  date?: string;
  years?: number;
  /** The latest inspection it is based on, and whether that is older than the latest there is (approved data only). */
  basedOn?: string;
  approvedOnly?: boolean;
  /** Two inspections only. */
  rough?: boolean;
  /** For a chart: the line from the latest point to where it reaches the target. */
  from?: { date: string, value: number };
  to?: { date: string, value: number };
}

/** The inspections the viewer may project from. */
export function allowedIds(access: ProjectionAccess[] | null): Set<string> | null {
  return access ? new Set(access.filter(a => a.working || a.approved).map(a => a.id)) : null;
}

function fit(points: { t: number, v: number }[]): { slope: number, at: (t: number) => number } | null {
  if (new Set(points.map(p => p.t)).size < 2) { return null; }
  const mx = points.reduce((a, p) => a + p.t, 0) / points.length, my = points.reduce((a, p) => a + p.v, 0) / points.length;
  const sxx = points.reduce((a, p) => a + (p.t - mx) ** 2, 0), sxy = points.reduce((a, p) => a + (p.t - mx) * (p.v - my), 0);
  if (!sxx) { return null; }
  const slope = sxy / sxx;
  return { slope, at: t => my + slope * (t - mx) };
}

const toT = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).getTime() / YEAR;
const toDate = (t: number) => new Date(t * YEAR).toISOString().slice(0, 10);

/**
 * When a measurement reaches its limit (or first its warning) at its rate. points: each inspection's value with its
 * inspection; worse: which way is worse; allowed: the inspections the viewer may project from (null: all).
 */
export function projectMeasurement(points: { date: string, value: number, projectId: string }[], worse: 'up' | 'down',
                                   limit: number | null, warn: number | null, allowed: Set<string> | null): Projection {
  if (limit === null) { return { state: 'no-target' }; }
  const use = points.filter(p => !allowed || allowed.has(p.projectId)).sort((a, b) => a.date.localeCompare(b.date));
  if (!use.length) { return { state: 'hidden' }; }
  const latest = use[use.length - 1], all = points.slice().sort((a, b) => a.date.localeCompare(b.date));
  const approvedOnly = latest.date < all[all.length - 1].date;
  const past = (v: number, l: number) => (worse === 'up' ? v >= l : v <= l);
  const base = { basedOn: latest.date, approvedOnly };
  if (past(latest.value, limit)) { return { state: 'past', target: 'limit', ...base }; }
  const f = fit(use.map(p => ({ t: toT(p.date), v: p.value })));
  if (!f) { return { state: 'too-few', ...base }; }
  const heading = worse === 'up' ? f.slope > 0 : f.slope < 0;
  if (!heading) { return { state: 'not-heading', ...base }; }
  // from the latest value at the fitted rate (the line through its own point, so the projection starts where it is now)
  const target = warn !== null && !past(latest.value, warn) ? { name: 'warning', v: warn } : { name: 'limit', v: limit };
  const reachLimit = (limit - latest.value) / f.slope, reachTarget = (target.v - latest.value) / f.slope;
  const years = target.name === 'warning' ? reachTarget : reachLimit;
  if (years > MAX_YEARS) { return { state: 'beyond', target: target.name, ...base, rough: use.length < 3 }; }
  const t0 = toT(latest.date);
  return { state: 'reaches', target: target.name, years, date: toDate(t0 + years), rough: use.length < 3, ...base,
           from: { date: latest.date, value: latest.value }, to: { date: toDate(t0 + reachLimit), value: limit } };
}

/**
 * When a defect reaches its next severity level at the rate its level has risen (a same-defect chain, oldest first).
 * maxLevel: the scale's highest level.
 */
export function projectLevel(steps: { date: string, level: number, projectId: string }[], maxLevel: number, allowed: Set<string> | null): Projection {
  const use = steps.filter(s => !allowed || allowed.has(s.projectId)).sort((a, b) => a.date.localeCompare(b.date));
  if (!use.length) { return { state: 'hidden' }; }
  const latest = use[use.length - 1], all = steps.slice().sort((a, b) => a.date.localeCompare(b.date));
  const base = { basedOn: latest.date, approvedOnly: latest.date < all[all.length - 1].date };
  if (latest.level >= maxLevel) { return { state: 'past', target: 'the highest level', ...base }; }
  const f = fit(use.map(s => ({ t: toT(s.date), v: s.level })));
  if (!f) { return { state: 'too-few', ...base }; }
  if (f.slope <= 0) { return { state: 'not-heading', ...base }; }
  const years = (latest.level + 1 - latest.level) / f.slope;
  if (years > MAX_YEARS) { return { state: 'beyond', target: `level ${latest.level + 1}`, ...base }; }
  return { state: 'reaches', target: `level ${latest.level + 1}`, years, date: toDate(toT(latest.date) + years), rough: use.length < 3, ...base };
}

/** "in about 1.4 years (Mar 2028)", "in about 8 months (Jul 2027)". */
export function whenText(p: Projection): string {
  if (p.years === undefined || !p.date) { return ''; }
  const m = Math.round(p.years * 12);
  const span = m < 1 ? 'within a month' : m < 18 ? `in about ${m} month${m === 1 ? '' : 's'}` : `in about ${Math.round(p.years * 10) / 10} years`;
  const d = new Date(`${p.date}T00:00:00Z`);
  return `${span} (${d.toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })})`;
}

/** One line for a projection, or '' when there is nothing to say. */
export function projectionText(p: Projection, what = 'it'): string {
  const based = p.approvedOnly ? ` Based on approved reports up to ${p.basedOn}.` : '';
  const rough = p.rough ? ' (rough: two inspections)' : '';
  const level = !!p.target && /^level /.test(p.target);
  const reach = level ? `becomes ${p.target}` : `reaches its ${p.target}`;
  switch (p.state) {
    case 'reaches': {
      // a projection from older (approved) data can land before today: said as what it would have done
      const today = new Date().toISOString().slice(0, 10);
      if (p.date && p.date < today) {
        const when = new Date(`${p.date}T00:00:00Z`).toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
        return `At its rate up to ${p.basedOn}, ${what} would have ${level ? `become ${p.target}` : `reached its ${p.target}`} around ${when}${rough}.${based}`;
      }
      return `At this rate ${what} ${reach} ${whenText(p)}${rough}.${based}`;
    }
    case 'past': return p.target && /^the /.test(p.target) ? `Already at ${p.target}.` : `Already past its ${p.target}.`;
    case 'not-heading': return `Not heading for its limit at this rate.${based}`;
    case 'beyond': return `Not within ten years at this rate.${based}`;
    case 'too-few': return 'More inspections are needed for a projection.';
    case 'hidden': return 'A projection shows once a report with this data is approved.';
    default: return '';
  }
}
