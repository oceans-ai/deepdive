import { Condition, conditionOfFinding, CONDITIONS } from '../models/condition';
import { findingMethod, methodsOf, METHODS } from '../models/methods';
import { PlantLayoutFile } from '../models/plant-layout';
import { atTag, Change, changeOf, CHANGES } from './compare';

/**
 * Comparing an asset at any two dates (the timeline plan, B5; the asset's Compare tab). Each side is, for each kind of
 * data (inspection method: visual, thermal...), the latest inspection of that kind on or before its date; people can
 * choose another. A kind whose latest inspection on the later date is the same as on the earlier one was not
 * re-inspected in between: what it showed then is "not re-inspected", not "no change".
 *
 * What changed is said per tag (and on a solar plant per module): new, worse, no change, better, cleared, not
 * inspected before, not re-inspected (compare.ts changeOf); over several kinds, the most telling change (CHANGES rank).
 */

export interface KindSides { key: string; from: any | null; to: any | null; reinspected: boolean; chosen: { from: boolean, to: boolean }; }

/** What a change is called here (compare.ts names "not-now" for two inspections; across dates it is "not re-inspected"). */
export function changeLabel(c: Change): string { return c === 'not-now' ? 'Not re-inspected' : CHANGES[c].label; }

/** The order changes are shown in: what needs attention first. */
export const CHANGE_ORDER: Change[] = ['new', 'worse', 'not-before', 'better', 'cleared', 'not-now', 'same'];

const dateOf = (p: any) => String(p?.inspectionDate || '').slice(0, 10);

/** The latest inspection with a method on or before a date. */
export function latestOn(inspections: any[], method: string, date: string): any | null {
  return inspections.filter(p => dateOf(p) && dateOf(p) <= date && methodsOf(p).includes(method))
    .sort((a, b) => dateOf(a).localeCompare(dateOf(b)) || String(a.id).localeCompare(String(b.id))).pop() || null;
}

/** Each kind's inspection on each side (overrides: "from:thermal" → an inspection id chosen by people). */
export function sidesFor(inspections: any[], from: string, to: string, overrides: Record<string, string> = {}): KindSides[] {
  const kinds = METHODS.map(m => m.key).filter(k => inspections.some(p => methodsOf(p).includes(k)));
  return kinds.map(k => {
    const pick = (side: 'from' | 'to', date: string) => {
      const id = overrides[`${side}:${k}`];
      const own = id ? inspections.find(p => p.id === id && methodsOf(p).includes(k)) : null;
      return { p: own || latestOn(inspections, k, date), chosen: !!own };
    };
    const f = pick('from', from), t = pick('to', to);
    return { key: k, from: f.p, to: t.p, reinspected: !!t.p && t.p.id !== f.p?.id, chosen: { from: f.chosen, to: t.chosen } };
  }).filter(s => s.from || s.to);
}

/**
 * The default dates: up to the latest inspection, from the latest date some kind was re-inspected since (each kind's
 * one-before-last inspection, the latest of those), so at least one kind shows a real change; else the one before.
 */
export function defaultDates(inspections: any[]): { from: string, to: string } | null {
  const dated = inspections.filter(p => dateOf(p)).sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
  if (!dated.length) { return null; }
  const to = dateOf(dated[dated.length - 1]);
  const prior = METHODS.map(m => dated.filter(p => methodsOf(p).includes(m.key)))
    .filter(l => l.length > 1 && dateOf(l[l.length - 2]) < dateOf(l[l.length - 1])).map(l => dateOf(l[l.length - 2])).sort().pop();
  const before = dated.filter(p => dateOf(p) < to).pop();
  return { from: prior || (before ? dateOf(before) : to), to };
}

/** The most telling of several changes. */
export function topChange(changes: Change[]): Change {
  return changes.reduce((a, c) => (CHANGES[c].rank > CHANGES[a].rank ? c : a), 'none' as Change);
}

export interface SideData { items: any[]; findings: any[]; }

/** A tag's state on one side for one kind (inspected false when that side has no inspection of the kind). */
function sideAt(family: Set<string>, data: SideData | null, kind: string) {
  return data ? atTag(family, data.items, data.findings, kind) : { findings: [], items: [], inspected: false, condition: CONDITIONS.unknown, byMethod: [] };
}

export interface TagChange {
  tag: any;
  kinds: { key: string, change: Change, from: Condition, to: Condition, fromCount: number, toCount: number, inspectedFrom: boolean, inspectedTo: boolean }[];
  change: Change;
}

/**
 * The change at each tag, per kind and overall. data: each inspection's items and findings (by inspection id);
 * families: each tag's id and those inside it.
 */
export function tagChanges(tags: any[], families: (id: string) => Set<string>, sides: KindSides[], data: Map<string, SideData>): TagChange[] {
  return tags.map(tag => {
    const fam = families(tag.id);
    const kinds = sides.map(s => {
      const a = sideAt(fam, s.from ? data.get(s.from.id) || null : null, s.key);
      // not re-inspected: the later side is the earlier one again, so it tells nothing new
      const b = s.reinspected ? sideAt(fam, data.get(s.to.id) || null, s.key) : { ...a, inspected: false };
      return { key: s.key, change: changeOf(a, b), from: a.condition, to: s.reinspected ? b.condition : CONDITIONS.unknown,
               fromCount: a.findings.length, toCount: s.reinspected ? b.findings.length : 0, inspectedFrom: a.inspected, inspectedTo: s.reinspected && b.inspected };
    }).filter(k => k.change !== 'none');
    return { tag, kinds, change: topChange(kinds.map(k => k.change)) };
  }).filter(r => r.change !== 'none');
}

export interface ModuleChange { index: number; change: Change; kinds: { key: string, change: Change, from: Condition, to: Condition }[]; findings: { from: any[], to: any[] }; }

/**
 * The change at each module of a solar plant with a finding on either side. An inspection looked at a module when it
 * has findings of that kind on the module's row (as the plant trends count it, models/plant-trends.ts).
 */
export function moduleChanges(file: PlantLayoutFile, sides: KindSides[], findings: any[], moduleOf: (f: any) => number): ModuleChange[] {
  const out = new Map<number, ModuleChange>();
  sides.forEach(s => {
    const of = (p: any) => {
      const on = p ? findings.filter(f => f.projectId === p.id && findingMethod(f) === s.key && !f.deleted && !f.duplicateOf)
        .map(f => ({ f, i: moduleOf(f) })).filter(x => x.i >= 0) : [];
      const byModule = new Map<number, any[]>();
      on.forEach(x => (byModule.get(x.i) || byModule.set(x.i, []).get(x.i)).push(x.f));
      return { byModule, rows: new Set(on.map(x => file.modules[x.i][1])) };
    };
    const a = of(s.from), b = s.reinspected ? of(s.to) : null;
    const indices = new Set([...a.byModule.keys(), ...(b ? b.byModule.keys() : [])]);
    indices.forEach(i => {
      const row = file.modules[i][1];
      const state = (x: typeof a | null) => {
        const fs = x?.byModule.get(i) || [];
        const inspected = !!x && (fs.length > 0 || x.rows.has(row));
        return { inspected, condition: !inspected ? CONDITIONS.unknown : fs.length ? fs.map(conditionOfFinding).reduce((p, c) => (c.rank > p.rank ? c : p)) : CONDITIONS.none, fs };
      };
      const sa = state(a), sb = state(b);
      const change = changeOf(sa, sb);
      if (change === 'none') { return; }
      const m = out.get(i) || out.set(i, { index: i, change: 'none', kinds: [], findings: { from: [], to: [] } }).get(i);
      m.kinds.push({ key: s.key, change, from: sa.condition, to: sb.condition });
      m.findings.from.push(...sa.fs); m.findings.to.push(...sb.fs);
      m.change = topChange(m.kinds.map(k => k.change));
    });
  });
  return Array.from(out.values());
}

/** How many of each change. */
export function countChanges(list: { change: Change }[]): Record<string, number> {
  const n: Record<string, number> = {};
  list.forEach(x => n[x.change] = (n[x.change] || 0) + 1);
  return n;
}
