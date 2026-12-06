/**
 * Methods people define (the AI plan, step F3; docs/AI.md): an organisation's own rules for spotting what matters
 * across its data sets and visits, tried against its history before they run.
 *
 * A method:
 *   scope        kinds of asset; defect classes (standard keys or names; none: any); tag words (a finding at a tag whose
 *                name holds one; none: any); the measure it looks at (severity, areaMm2, lengthMm, deltaT, values.<key>)
 *   calculation  value       the latest visit's value                       (each finding)
 *                change      the change since the visit before, the worse way (each defect linked across visits)
 *                rate        that change a year, the worse way              (the same)
 *                spread      that rate against the asset's own spread: how many standard deviations above its mean
 *                count       findings in scope at the latest visit against the visit before: how many more (the asset,
 *                            or each tag when tag words are given)
 *   limit        op (>, >=, <, <=) and a value: a hit when the calculation's result passes it
 *   action       an alert, at a level (info, warning, critical)
 *
 * evaluate() gives every hit on one asset, at its latest visit (running) or at every visit (trying it on history).
 */
import { Step, measuresOf, spreadOf, stepsOf } from './progression';

export const CALCULATIONS = ['value', 'change', 'rate', 'spread', 'count'];
export const OPS = ['>', '>=', '<', '<='];
export const LEVELS = ['info', 'warning', 'critical'];

export interface Method {
  id?: string, name: string, description?: string,
  scope: { assetClasses: string[], defectClasses: string[], tagWords: string[], measure: string },
  calculation: 'value' | 'change' | 'rate' | 'spread' | 'count',
  limit: { op: '>' | '>=' | '<' | '<=', value: number },
  action: { kind: 'alert', level: 'info' | 'warning' | 'critical' },
}

export interface Hit { subject: string, findingId: string | null, tagId: string | null, projectId: string, date: string, result: number, reason: string }

const passes = (v: number, l: Method['limit']) => l.op === '>' ? v > l.value : l.op === '>=' ? v >= l.value : l.op === '<' ? v < l.value : v <= l.value;
const low = (s: any) => String(s || '').trim().toLowerCase();
const r2 = (v: number) => Math.round(v * 100) / 100;

/** A method as given, checked (throws a message for a person). */
export function methodOf(b: any): Method {
  const fail = (m: string) => { throw new Error(m); };
  const name = String(b?.name || '').trim().slice(0, 120);
  if (!name) { fail('A method has a name'); }
  const list = (v: any, what: string) => {
    if (v === undefined || v === null) { return []; }
    if (!Array.isArray(v) || v.length > 50) { fail(`${what}: a list`); }
    return [...new Set(v.map((x: any) => String(x).trim()).filter(Boolean))].map(x => (x as string).slice(0, 120)) as string[];
  };
  const s = b?.scope || {};
  const measure = String(s.measure || '').trim();
  const calculation = b?.calculation;
  if (!CALCULATIONS.includes(calculation)) { fail(`The calculation: ${CALCULATIONS.join(', ')}`); }
  if (calculation !== 'count' && !/^(severity|areaMm2|lengthMm|deltaT|values\.[A-Za-z][\w-]{0,60})$/.test(measure)) {
    fail('The measure: severity, areaMm2, lengthMm, deltaT or values.<a measurement>');
  }
  const op = b?.limit?.op, value = Number(b?.limit?.value);
  if (!OPS.includes(op) || !Number.isFinite(value)) { fail(`The limit: ${OPS.join(' ')} and a number`); }
  const level = b?.action?.level || 'warning';
  if (!LEVELS.includes(level)) { fail(`The level: ${LEVELS.join(', ')}`); }
  const assetClasses = list(s.assetClasses, 'Kinds of asset');
  if (!assetClasses.length) { fail('At least one kind of asset'); }
  return { name, description: String(b?.description || '').slice(0, 2000), calculation,
           scope: { assetClasses, defectClasses: list(s.defectClasses, 'Defect classes'), tagWords: list(s.tagWords, 'Tag words'), measure: calculation === 'count' ? (measure || '') : measure },
           limit: { op, value }, action: { kind: 'alert', level } };
}

/** Whether a finding is in a method's scope (its class; its tags, when tag words are given). */
export function inScope(m: Method, f: any, tagName: (id: string) => string): boolean {
  const classes = m.scope.defectClasses.map(low);
  if (classes.length && !classes.includes(low(f.standardClassKey)) && !classes.includes(low(f.defectClass))) { return false; }
  if (m.scope.tagWords.length) {
    const names = [...(f.assetTagIds || []), ...(f.manualTagIds || [])].map(t => low(tagName(t)));
    if (!m.scope.tagWords.some(w => names.some(n => n.includes(low(w))))) { return false; }
  }
  return true;
}

/**
 * Every hit on one asset. findings: its findings (live); dateOf: an inspection's date; pack: the asset's pack
 * measurements; latestOnly: only at its latest visit (running), else at every visit (trying it on history).
 */
export function evaluate(m: Method, findings: any[], dateOf: (projectId: string) => string, pack: any[], tagName: (id: string) => string,
                         latestOnly: boolean): Hit[] {
  const mine = findings.filter(f => dateOf(f.projectId) && inScope(m, f, tagName));
  const dates = [...new Set(findings.map(f => dateOf(f.projectId)).filter(Boolean))].sort();
  const latest = dates[dates.length - 1] || '';
  const at = (d: string) => !latestOnly || d === latest;
  const unit = (k: string) => k;
  const hits: Hit[] = [];
  if (m.calculation === 'value') {
    for (const f of mine) {
      const d = dateOf(f.projectId);
      if (!at(d)) { continue; }
      const v = measuresOf(f, pack).find(x => x.m.key === m.scope.measure);
      if (v && passes(v.v, m.limit)) {
        hits.push({ subject: f.id, findingId: f.id, tagId: null, projectId: f.projectId, date: d, result: v.v,
                    reason: `${m.name}: ${v.m.label} ${v.v}${v.m.unit ? ' ' + v.m.unit : ''} ${m.limit.op} ${m.limit.value}` });
      }
    }
    return hits;
  }
  if (m.calculation === 'count') {
    // findings in scope by visit: the asset as a whole, or each tag that holds one of the words
    const groups = new Map<string, { tagId: string | null, label: string, byDate: Map<string, { n: number, projectId: string }> }>();
    for (const f of mine) {
      const keys = m.scope.tagWords.length
        ? [...(f.assetTagIds || []), ...(f.manualTagIds || [])].filter(t => m.scope.tagWords.some(w => low(tagName(t)).includes(low(w))))
        : ['*'];
      for (const k of new Set(keys)) {
        const g = groups.get(k) || groups.set(k, { tagId: k === '*' ? null : k, label: k === '*' ? 'the asset' : tagName(k), byDate: new Map() }).get(k)!;
        const d = dateOf(f.projectId), c = g.byDate.get(d) || { n: 0, projectId: f.projectId };
        c.n++; g.byDate.set(d, c);
      }
    }
    for (const [k, g] of groups) {
      for (let i = 1; i < dates.length; i++) {
        if (!at(dates[i])) { continue; }
        const now = g.byDate.get(dates[i]), before = g.byDate.get(dates[i - 1]);
        if (!now) { continue; }
        const more = now.n - (before?.n || 0);
        if (passes(more, m.limit)) {
          hits.push({ subject: `count:${k}`, findingId: null, tagId: g.tagId, projectId: now.projectId, date: dates[i], result: more,
                      reason: `${m.name}: ${now.n} at ${g.label} (${before?.n || 0} at the visit before, ${more >= 0 ? '+' : ''}${more})` });
        }
      }
    }
    return hits;
  }
  // along defects linked across visits
  const byTrack = new Map<string, any[]>();
  for (const f of mine.filter(f => f.defectId)) { (byTrack.get(f.defectId) || byTrack.set(f.defectId, []).get(f.defectId)!).push(f); }
  const steps: Step[] = [...byTrack.entries()].flatMap(([t, fs]) => stepsOf(t, fs, dateOf, pack)).filter(s => s.measure === m.scope.measure);
  const spread = m.calculation === 'spread' ? spreadOf(steps).get(`${m.scope.measure}|*`) : null;
  for (const s of steps) {
    if (!at(s.date)) { continue; }
    let result: number;
    let what: string;
    if (m.calculation === 'change') { result = s.worse * s.years; what = `${s.label} ${s.from} → ${s.to}${s.unit ? ' ' + unit(s.unit) : ''}`; }
    else if (m.calculation === 'rate') { result = s.worse; what = `${s.label} ${r2(s.worse)}${s.unit ? ' ' + s.unit : ''} a year the worse way`; }
    else {
      if (!spread || spread.n < 3 || !(spread.sd > 0)) { continue; }      // no spread to judge by yet
      result = r2((s.worse - spread.mean) / spread.sd);
      what = `${s.label} ${r2(s.worse)}${s.unit ? ' ' + s.unit : ''} a year, ${result} standard deviations from this asset's usual ${r2(spread.mean)}`;
    }
    if (passes(result, m.limit)) {
      hits.push({ subject: s.findingId, findingId: s.findingId, tagId: null, projectId: s.projectId, date: s.date, result: r2(result), reason: `${m.name}: ${what}` });
    }
  }
  return hits;
}
