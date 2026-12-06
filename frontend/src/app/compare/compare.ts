import { Condition, conditionOf, CONDITIONS } from '../models/condition';
import { findingMethod, METHODS } from '../models/methods';
import { areaText, lengthText } from '../review/geometry';

/**
 * Comparing two inspections of an asset (the inspection's Compare tab): what changed at each tag between an earlier
 * inspection (A) and a later one (B).
 */
export type Change = 'new' | 'worse' | 'same' | 'better' | 'cleared' | 'not-before' | 'not-now' | 'none';

export const CHANGES: Record<Change, { label: string, colour: string, rank: number }> = {
  new: { label: 'New', colour: '#d03b3b', rank: 6 },
  worse: { label: 'Worse', colour: '#ec835a', rank: 5 },
  'not-before': { label: 'Not inspected before', colour: '#5f6769', rank: 4 },
  better: { label: 'Better', colour: '#0ca30c', rank: 3 },
  cleared: { label: 'Cleared', colour: '#0ca30c', rank: 2 },
  'not-now': { label: 'Not inspected now', colour: '#5f6769', rank: 1 },
  same: { label: 'No change', colour: '#9aa3a6', rank: 0 },
  none: { label: 'No findings', colour: '#9aa3a6', rank: -1 },
};

/** The change at a tag from A to B: by the worst condition there, and whether each inspection looked at it. */
export function changeOf(a: { inspected: boolean, condition: Condition }, b: { inspected: boolean, condition: Condition }): Change {
  if (!a.inspected && !b.inspected) { return 'none'; }
  if (!a.inspected) { return 'not-before'; }
  if (!b.inspected) { return 'not-now'; }
  const ra = a.condition.rank, rb = b.condition.rank;
  if (rb > ra) { return ra <= CONDITIONS.none.rank ? 'new' : 'worse'; }
  if (rb < ra) { return rb <= CONDITIONS.none.rank ? 'cleared' : 'better'; }
  return rb <= CONDITIONS.none.rank ? 'none' : 'same';
}

/** The ids of a tag and the tags inside it (a finding or image at an inner tag is at the tag). */
export function tagFamily(tags: any[], id: string): Set<string> {
  const ids = new Set<string>();
  const add = (x: string) => { ids.add(x); tags.filter(t => t.parentId === x).forEach(t => add(t.id)); };
  add(id);
  return ids;
}

/**
 * One inspection's state at a tag (items carry `method`: compare-page sets it from their data sets). With a method,
 * only its findings and images count, so a tag with no images of that method is "not inspected" by it.
 */
export function atTag(family: Set<string>, items: any[], findings: any[], method = '') {
  const fs = findings.filter(f => (f.assetTagIds || []).some((id: string) => family.has(id)) && (!method || findingMethod(f) === method));
  const imageIds = new Set(fs.map(f => f.imageId));
  const its = items.filter(e => e.kind !== 'video' && (!method || !e.method || e.method === method)
    && ((e.tagIds || []).some((id: string) => family.has(id)) || imageIds.has(e.source?.id)));
  const inspected = its.length > 0 || fs.length > 0;
  return { findings: fs, items: its, inspected, condition: conditionOf(fs, inspected), byMethod: byMethod(fs, its) };
}

/**
 * The condition per inspection method, for the methods that have findings or images (with `method` set) there, in
 * METHODS order: a method with images and no findings is "No findings".
 */
export function byMethod(findings: any[], items: any[] = []): { key: string, condition: Condition, count: number, inspected: boolean }[] {
  return METHODS.map(m => ({ key: m.key, list: findings.filter(f => findingMethod(f) === m.key), seen: items.some(e => e.method === m.key) }))
    .filter(x => x.list.length || x.seen).map(x => ({ key: x.key, condition: conditionOf(x.list), count: x.list.length, inspected: true }));
}

/** The change per method from A to B (methods with findings or images in either). */
export function changesByMethod(a: ReturnType<typeof atTag>, b: ReturnType<typeof atTag>): { key: string, change: Change }[] {
  const keys = METHODS.map(m => m.key).filter(k => a.byMethod.some(x => x.key === k) || b.byMethod.some(x => x.key === k));
  const of = (s: ReturnType<typeof atTag>, k: string) => {
    const m = s.byMethod.find(x => x.key === k);
    return { inspected: !!m, condition: m?.condition || CONDITIONS.unknown };
  };
  return keys.map(k => ({ key: k, change: changeOf(of(a, k), of(b, k)) }));
}

/** "120 mm", "3,400 mm²", "≈ 2.1 m²" (a scale nobody measured) or '' from a finding's measurements. */
export function sizeOf(f: any): string {
  const m = f?.measurements || {};
  const about = m.scaleSource && m.scaleSource !== 'manual' ? '≈ ' : '';
  if (m.areaMm2) { return about + areaText(m.areaMm2); }
  if (m.lengthMm) { return about + lengthText(m.lengthMm); }
  return '';
}

/** A tag's UT between two points (compare.ts; the CMLs at it and inside it): each CML's reading on either side, the
 *  change (thinner, or at or below tmin: worse; a reading on one side only: not inspected before / now), in words. */
/** Less than this between two UT readings is within the measurement's scatter (one step of 0.1 mm, and a little). */
export const UT_NOISE_MM = 0.15;

export interface UtStep { cmls: { id: string, name: string, from: number | null, to: number | null, tmin: number | null }[]; change: Change; text: string; loss: number | null }

/** pick: a CML's readings (oldest first) → the one on the earlier side and the one on the later side. */
export function utStep(family: Set<string>, ut: any, pick: (readings: any[]) => { from: any | null, to: any | null }): UtStep | null {
  if (!ut?.cmls?.length) { return null; }
  const tminOf = new Map((ut.assessment?.cmls || []).map((a: any) => [a.tagId, a.tmin ?? null]));
  const cmls = ut.cmls.filter((c: any) => family.has(c.id)).map((c: any) => {
    const rs = (ut.readings || []).filter((r: any) => r.tagId === c.id).sort((x: any, y: any) => String(x.date).localeCompare(String(y.date)));
    const p = pick(rs);
    return { id: c.id, name: c.name, from: p.from?.value ?? null, to: p.to?.value ?? null, tmin: (tminOf.get(c.id) as number | null) ?? null };
  }).filter((c: any) => c.from !== null || c.to !== null);
  if (!cmls.length) { return null; }
  // thinner by more than one step of UT resolution (0.1 mm) is a change; less is the measurement's own scatter
  const changeOfCml = (c: any): Change => c.from === null ? 'not-before' : c.to === null ? 'not-now'
    : (c.tmin !== null && c.to <= c.tmin) || c.to < c.from - UT_NOISE_MM ? 'worse' : 'same';
  const changes = cmls.map(changeOfCml);
  const change = changes.reduce((w: Change, c: Change) => CHANGES[c].rank > CHANGES[w].rank ? c : w, 'same' as Change);
  const losses = cmls.filter((c: any) => c.from !== null && c.to !== null).map((c: any) => c.from - c.to);
  const loss = losses.length ? Math.max(...losses) : null;
  const mm = (v: number) => `${Math.round(v * 10) / 10}`;
  const one = cmls[0];
  const text = cmls.length === 1
    ? `UT ${one.from !== null ? mm(one.from) : '—'} → ${one.to !== null ? mm(one.to) : '—'} mm${one.from !== null && one.to !== null ? ` (${one.to - one.from <= 0 ? '−' : '+'}${mm(Math.abs(one.to - one.from))})` : ''}`
    : `UT at ${cmls.length} CMLs: ${changes.filter(c => c === 'worse').length} thinner${loss !== null && loss > UT_NOISE_MM ? `, most −${mm(loss)} mm` : ''}`;
  return { cmls, change, text, loss };
}

/** The worse of two changes (a tag's findings and its UT). */
export function worseChange(a: Change, b: Change | null | undefined): Change {
  return b && CHANGES[b].rank > CHANGES[a].rank ? b : a;
}
