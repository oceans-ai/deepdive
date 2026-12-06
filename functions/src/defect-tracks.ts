/**
 * The same defect at an earlier visit, suggested (the AI plan, step F1: defect tracks; progression, F2, measures
 * along them). A finding is matched with the asset's findings at earlier inspections that have the same standard class
 * (else the same class name) and are at the same place, whichever way the place is known:
 *
 *   a solar module            the same module                                                   0.9
 *   a blade                   the same blade, within 1.5 m along it (the same side +0.2,
 *                             the chord within 15 % +0.1)                                       0.6 – 0.9
 *   the tower                 within 1 m up it (facing within 20° +0.3)                         0.5 – 0.8
 *   the nacelle               the same place on it                                              0.6
 *   a jacket member           the same member (within 1 m of elevation +0.2)                    0.6 – 0.8
 *   a substructure            within 1 m of elevation and 1 hour of clock position              0.7
 *   a tag                     a tag in common (+0.1 with a place above; 0.4 alone, 0.5 when one is from an old
 *                             report: it has no finer place)
 *
 * Only suggestions of 0.5 or more, best first, at most three a finding, not ones already in its chain. People confirm
 * them (they become the "same defect" chain: api/defects.ts linkSameDefect); nothing is linked by itself.
 */
export interface Candidate { findingId: string, projectId: string, inspectionDate: string | null, defectClass: string, score: number, why: string[] }

const n = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const low = (s: any) => String(s || '').trim().toLowerCase();
const angle = (a: number, b: number) => Math.abs(((a - b) % 360 + 540) % 360 - 180);

/** How well an earlier finding is the same defect as this one (0 to 1), and why. */
export function matchScore(f: any, g: any): { score: number, why: string[] } {
  const sameClass = f.standardClassKey && g.standardClassKey ? f.standardClassKey === g.standardClassKey : low(f.defectClass) === low(g.defectClass);
  if (!sameClass || !low(f.defectClass)) { return { score: 0, why: [] }; }
  const a = f.values || {}, b = g.values || {};
  let place = 0;
  const why: string[] = [];
  if (f.module?.id && g.module?.id && f.module.id === g.module.id) { place = Math.max(place, 0.9); why.push(`the same module (${f.module.id})`); }
  if (a.blade && a.blade === b.blade && n(a.distanceFromRoot) !== null && n(b.distanceFromRoot) !== null) {
    const d = Math.abs(n(a.distanceFromRoot)! - n(b.distanceFromRoot)!);
    if (d <= 1.5) {
      let s = 0.6;
      if (a.bladeSide && a.bladeSide === b.bladeSide) { s += 0.2; }
      if (n(a.chordPosition) !== null && n(b.chordPosition) !== null && Math.abs(n(a.chordPosition)! - n(b.chordPosition)!) <= 15) { s += 0.1; }
      if (s > place) { place = s; }
      why.push(`blade ${a.blade}, ${Math.round(d * 10) / 10} m apart${a.bladeSide && a.bladeSide === b.bladeSide ? `, ${low(a.bladeSide)}` : ''}`);
    }
  }
  if (n(a.towerHeight) !== null && n(b.towerHeight) !== null && Math.abs(n(a.towerHeight)! - n(b.towerHeight)!) <= 1) {
    let s = 0.5;
    if (n(a.towerFacing) !== null && n(b.towerFacing) !== null && angle(n(a.towerFacing)!, n(b.towerFacing)!) <= 20) { s += 0.3; }
    if (s > place) { place = s; }
    why.push(`the tower, ${Math.round(Math.abs(n(a.towerHeight)! - n(b.towerHeight)!) * 10) / 10} m apart`);
  }
  if (a.nacelleLocation && a.nacelleLocation === b.nacelleLocation) { place = Math.max(place, 0.6); why.push(`the same place on the nacelle (${a.nacelleLocation})`); }
  if (a.jacketMember && low(a.jacketMember) === low(b.jacketMember)) {
    let s = 0.6;
    if (n(a.elevation) !== null && n(b.elevation) !== null && Math.abs(n(a.elevation)! - n(b.elevation)!) <= 1) { s += 0.2; }
    if (s > place) { place = s; }
    why.push(`the same member (${a.jacketMember})`);
  } else if (n(a.elevation) !== null && n(b.elevation) !== null && n(a.clockPosition) !== null && n(b.clockPosition) !== null
             && Math.abs(n(a.elevation)! - n(b.elevation)!) <= 1 && angle(n(a.clockPosition)! * 30, n(b.clockPosition)! * 30) <= 30) {
    place = Math.max(place, 0.7); why.push('the same elevation and clock position');
  }
  const tags = (f.assetTagIds || []).filter((t: string) => (g.assetTagIds || []).includes(t));
  if (tags.length) { why.push('a tag in common'); }
  // a finding from an old report has no finer place than its part: a part in common is enough to suggest it
  const fromReport = f.origin === 'report-import' || g.origin === 'report-import';
  const score = place ? Math.min(1, place + (tags.length ? 0.1 : 0)) : (tags.length ? (fromReport ? 0.5 : 0.4) : 0);
  return { score: Math.round(score * 100) / 100, why };
}

/** The best earlier findings for one finding (others: the asset's findings at other inspections). */
export function candidatesFor(f: any, others: any[], dateOf: (projectId: string) => string | null): Candidate[] {
  const mine = dateOf(f.projectId) || '';
  const chain = f.defectId || null;
  return others
    .filter(g => g.id !== f.id && g.projectId !== f.projectId && !g.deleted && g.status !== 'rejected'
            && (dateOf(g.projectId) || '') < mine && !(chain && (g.defectId === chain || g.id === chain)))
    .map(g => ({ g, ...matchScore(f, g) }))
    .filter(x => x.score >= 0.5)
    .sort((x, y) => y.score - x.score || String(dateOf(y.g.projectId) || '').localeCompare(String(dateOf(x.g.projectId) || '')))
    .slice(0, 3)
    .map(x => ({ findingId: x.g.id, projectId: x.g.projectId, inspectionDate: dateOf(x.g.projectId), defectClass: x.g.defectClass || '', score: x.score, why: x.why }));
}
