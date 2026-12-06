/**
 * Trends on a solar plant's modules (the timeline plan, B3b; the plant map's Trend colouring): each module's ΔT and
 * severity inspection by inspection, its rate, whether it is getting worse, recurring or past its limit, and the same
 * rolled up by the plant's hierarchy (PDT, BJ, string: models/plant-layout.ts PlantStructure; stations and rows
 * without one).
 *
 * An inspection "looked at" a module when it has findings on the module's row: a module abnormal before and clean in a
 * later inspection that looked at it counts as clean then (ΔT 0), so a fault fixed shows as improving, while a row not
 * flown again tells nothing (compare's "not re-inspected", B5).
 */
import { conditionOfFinding } from './condition';
import { PlantLayoutFile, PlantStructure } from './plant-layout';

export interface ModulePoint { projectId: string; date: string; dt: number | null; rank: number; abnormal: boolean; }
export interface ModuleTrend {
  index: number;
  points: ModulePoint[];
  /** ΔT change per year (least squares over the inspections that looked at it), or the severity's when no ΔT. */
  slope: number | null;
  unit: 'K/year' | 'levels/year';
  trend: 'worse' | 'better' | 'flat' | 'none';
  /** How strong (1 to 3), for the colour. */
  step: number;
  /** Abnormal in this many inspections in a row (2 or more: recurring). */
  recurring: number;
  pastLimit: boolean;
  latestDt: number | null;
}
export interface GroupTrend {
  key: string; name: string; level: string; indices: number[];
  worse: number; better: number; recurring: number; past: number;
  /** Getting worse less improving, of the modules with any finding (−1 to 1). */
  net: number;
  dates: string[]; worstDt: (number | null)[]; abnormal: number[];
  worstSlope: number | null;
  /** Getting worse and reaching the limit within two years at their rate (B4 will say more, for those who may see it). */
  soon: number;
}
export interface Level { key: string; label: string; of: (i: number) => string; }

const YEAR = 365.25 * 86400000;

export function slopeOf(points: { date: string, v: number }[]): number | null {
  const xs = points.map(p => new Date(`${p.date}T00:00:00Z`).getTime() / YEAR), ys = points.map(p => p.v);
  if (new Set(xs).size < 2) { return null; }
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0), sxy = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0);
  return sxx ? sxy / sxx : null;
}

const dtOf = (f: any): number | null => {
  const v = f.thermal?.deltaT ?? f.values?.deltaT ?? f.thermal?.pv?.deltaT;
  return v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v);
};

/**
 * Each module's trend from the asset's findings (not deleted, one view per defect). indexOf: a finding's module, or −1.
 * limit: the ΔT that is past the limit (Admin › Measurement limits); without one, a severe finding is.
 */
export function moduleTrends(file: PlantLayoutFile, findings: any[], indexOf: (f: any) => number, limit: number | null): Map<number, ModuleTrend> {
  const on = findings.filter(f => !f.deleted && !f.duplicateOf).map(f => ({ f, i: indexOf(f) })).filter(x => x.i >= 0);
  // the inspections, oldest first, and the rows each looked at
  const dates = new Map<string, string>();
  on.forEach(({ f }) => { if (f.inspectionDate && !dates.has(f.projectId)) { dates.set(f.projectId, String(f.inspectionDate).slice(0, 10)); } });
  const inspections = Array.from(dates.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  const rowsOf = new Map<string, Set<number>>();
  on.forEach(({ f, i }) => (rowsOf.get(f.projectId) || rowsOf.set(f.projectId, new Set()).get(f.projectId)!).add(file.modules[i][1]));
  const byModule = new Map<number, Map<string, any[]>>();
  on.forEach(({ f, i }) => {
    const m = byModule.get(i) || byModule.set(i, new Map()).get(i)!;
    (m.get(f.projectId) || m.set(f.projectId, []).get(f.projectId)!).push(f);
  });
  const out = new Map<number, ModuleTrend>();
  byModule.forEach((per, index) => {
    const row = file.modules[index][1];
    const points: ModulePoint[] = [];
    inspections.forEach(([pid, date]) => {
      const fs = per.get(pid);
      if (fs) {
        const dts = fs.map(dtOf).filter((v): v is number => v !== null);
        points.push({ projectId: pid, date, dt: dts.length ? Math.max(...dts) : null, abnormal: true,
                      rank: Math.max(...fs.map(f => conditionOfFinding(f).rank)) });
      } else if (rowsOf.get(pid)?.has(row)) {
        points.push({ projectId: pid, date, dt: 0, rank: 0, abnormal: false });       // looked at, nothing found
      }
    });
    const withDt = points.filter(p => p.dt !== null);
    const useDt = withDt.filter(p => p.abnormal && p.dt).length > 0;
    const slope = useDt ? slopeOf(withDt.map(p => ({ date: p.date, v: p.dt as number }))) : slopeOf(points.map(p => ({ date: p.date, v: p.rank })));
    const worseAt = useDt ? 1 : 0.3, strong = useDt ? [3, 6] : [0.6, 1.2];
    const trend: ModuleTrend['trend'] = slope === null ? 'flat' : slope > worseAt ? 'worse' : slope < -worseAt ? 'better' : 'flat';
    const a = Math.abs(slope || 0);
    let run = 0, best = 0;
    points.forEach(p => { run = p.abnormal ? run + 1 : 0; best = Math.max(best, run); });
    const last = points[points.length - 1];
    const pastLimit = !!last?.abnormal && (limit !== null && last.dt !== null ? last.dt >= limit : last.rank >= 3);
    out.set(index, { index, points, slope, unit: useDt ? 'K/year' : 'levels/year', trend, step: a > strong[1] ? 3 : a > strong[0] ? 2 : 1,
                     recurring: best, pastLimit, latestDt: last?.dt ?? null });
  });
  return out;
}

/** The plant's levels for roll-ups: its structure's PDT, BJ and string (where named), else its stations and rows. */
export function levelsOf(file: PlantLayoutFile, s: PlantStructure | null): Level[] {
  if (s && s.modules?.length === file.modules.length) {
    const levels: Level[] = [];
    if (s.pdts?.length) { levels.push({ key: 'pdt', label: 'PDT', of: i => s.pdts[s.tables[file.modules[i][1]]?.[0]] || '' }); }
    if (s.bjs?.length) { levels.push({ key: 'bj', label: 'BJ', of: i => s.modules[i]?.[3] >= 0 ? s.bjs[s.modules[i][3]] || '' : '' }); }
    if (s.strings?.length) { levels.push({ key: 'string', label: 'String', of: i => s.modules[i]?.[2] >= 0 ? s.strings[s.modules[i][2]] || '' : '' }); }
    if (levels.length) { return levels; }
  }
  const levels: Level[] = [];
  if ((file.stations || []).length > 1) { levels.push({ key: 'station', label: 'Station', of: i => file.stations[file.rows[file.modules[i][1]]?.[1]]?.name || '' }); }
  levels.push({ key: 'row', label: 'Row', of: i => String(file.rows[file.modules[i][1]]?.[0] ?? '') });
  return levels;
}

/** The short name of a level's key ("PDT-02/BJ-2/S-03": "S-03"). */
export const shortName = (k: string) => (k || '').split('/').pop() || k;

/** A group's roll-up from its modules' trends. */
export function groupTrend(key: string, level: string, indices: number[], trends: Map<number, ModuleTrend>, limit: number | null): GroupTrend {
  const ts = indices.map(i => trends.get(i)).filter((t): t is ModuleTrend => !!t);
  const worse = ts.filter(t => t.trend === 'worse').length, better = ts.filter(t => t.trend === 'better').length;
  const dates = Array.from(new Set(ts.flatMap(t => t.points.map(p => p.date)))).sort();
  const worstDt = dates.map(d => { const v = ts.map(t => t.points.find(p => p.date === d)?.dt).filter((x): x is number => x !== null && x !== undefined); return v.length ? Math.max(...v) : null; });
  const abnormal = dates.map(d => ts.filter(t => t.points.some(p => p.date === d && p.abnormal)).length);
  const soon = limit === null ? 0 : ts.filter(t => t.trend === 'worse' && t.unit === 'K/year' && !t.pastLimit && t.latestDt !== null
                                                  && t.latestDt + (t.slope || 0) * 2 >= limit).length;
  return { key, name: shortName(key), level, indices, worse, better, recurring: ts.filter(t => t.recurring >= 2).length, past: ts.filter(t => t.pastLimit).length,
           net: ts.length ? (worse - better) / Math.max(4, ts.length) : 0, dates, worstDt, abnormal,
           worstSlope: slopeOf(dates.map((d, i) => ({ date: d, v: worstDt[i] })).filter(p => p.v !== null) as any), soon };
}

/** The groups one level down from a group (all of the plant's at the top), worst first. */
export function childGroups(levels: Level[], depth: number, within: number[], trends: Map<number, ModuleTrend>, limit: number | null): GroupTrend[] {
  const level = levels[depth];
  if (!level) { return []; }
  const by = new Map<string, number[]>();
  within.forEach(i => { const k = level.of(i); if (k) { (by.get(k) || by.set(k, []).get(k)!).push(i); } });
  return Array.from(by.entries()).map(([k, idx]) => groupTrend(k, level.label, idx, trends, limit))
    .sort((a, b) => b.past - a.past || b.net - a.net || b.worse - a.worse || a.key.localeCompare(b.key, undefined, { numeric: true }));
}
