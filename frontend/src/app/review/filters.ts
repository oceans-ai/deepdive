import { conditionOfFinding } from '../models/condition';

/**
 * Filters over an inspection's data (evidence records and their findings), used by the review workspace's filter
 * bar, saved views (saved_views) and the report builder's sections. Every part is optional; an item passes when it
 * meets all parts given. Finding parts (classes, conditions, ai) are met when one finding on the item meets them all.
 */
export interface ReviewFilter {
  types?: string[];                 // evidence kinds: image, snapshot, frame, video
  dataSets?: string[];              // folder paths ('' = not in a data set)
  tagIds?: string[];                // the item or one of its findings is at one of these tags
  review?: string[];                // unreviewed, reviewed, checked (of the item)
  findings?: 'with' | 'without';
  classes?: string[];               // defect class names
  conditions?: string[];            // minor, moderate, severe (what a finding counts as)
  ai?: 'unconfirmed';               // an AI detection or thermal-scan hotspot nobody has confirmed yet
  panels?: 'none';                  // placed on the plant layout with no panels in view (to check and delete)
  from?: string; to?: string;       // capture day, YYYY-MM-DD
  madeOn?: string;                  // findings recorded that day, YYYY-MM-DD (a daily report's link: ?day=)
  itemIds?: string[];               // a fixed selection (e.g. a report group from before)
}

export const KIND_WORDS: Record<string, string> = { image: 'Images', snapshot: 'Snapshots', frame: 'Video frames', video: 'Videos' };
export const REVIEW_WORDS: Record<string, string> = { unreviewed: 'Not reviewed', reviewed: 'Reviewed', checked: 'Checked' };
export const CONDITION_WORDS: Record<string, string> = { minor: 'Minor', moderate: 'Moderate', severe: 'Severe' };

export function isEmpty(f: ReviewFilter): boolean {
  return !f || !Object.keys(f).some(k => { const v = (f as any)[k]; return Array.isArray(v) ? v.length : !!v; });
}

/** Found by the AI or the thermal scan (to be confirmed by people). */
export function isDetection(f: any): boolean { return f.confidence != null || f.origin === 'thermal-scan' || f.origin === 'visual-scan'; }

/** Does this finding meet the filter's finding parts? */
export function findingMatches(f: any, filter: ReviewFilter): boolean {
  if (filter.classes?.length && !filter.classes.includes(f.defectClass)) { return false; }
  if (filter.conditions?.length && !filter.conditions.includes(conditionOfFinding(f).key)) { return false; }
  if (filter.ai === 'unconfirmed' && !(isDetection(f) && f.aiStatus !== 'accepted')) { return false; }
  if (filter.madeOn && findingDay(f) !== filter.madeOn) { return false; }
  return true;
}

/** The day a finding was recorded (YYYY-MM-DD, UTC as the daily reports count them). */
export function findingDay(f: any): string {
  const v = f?.createdAt || f?.createdTime || f?.updatedAt;
  const d = v?.toDate ? v.toDate() : v ? new Date(v.$time || v.seconds * 1000 || v) : null;
  return d && !isNaN(+d) ? d.toISOString().slice(0, 10) : '';
}

function hasFindingParts(filter: ReviewFilter): boolean {
  return !!(filter.classes?.length || filter.conditions?.length || filter.ai || filter.madeOn);
}

function day(e: any): string {
  const d = e.capturedAt?.toDate ? e.capturedAt.toDate() : null;
  if (!d) { return ''; }
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Does this item (evidence record), with its findings, pass the filter? */
export function itemMatches(e: any, findings: any[], filter: ReviewFilter): boolean {
  if (!filter) { return true; }
  if (filter.itemIds?.length && !filter.itemIds.includes(e.id)) { return false; }
  if (filter.types?.length && !filter.types.includes(e.kind)) { return false; }
  if (filter.dataSets?.length && !filter.dataSets.includes(e.folderPath || '')) { return false; }
  if (filter.review?.length && !filter.review.includes(e.reviewStatus || 'unreviewed')) { return false; }
  if (filter.from && day(e) && day(e) < filter.from) { return false; }
  if (filter.to && day(e) && day(e) > filter.to) { return false; }
  if (filter.panels === 'none' && e.panels !== 'none') { return false; }
  if (filter.findings === 'with' && !findings.length) { return false; }
  if (filter.findings === 'without' && (findings.length || e.kind === 'video')) { return false; }
  if (filter.tagIds?.length) {
    const at = new Set<string>([...(e.tagIds || []), ...findings.flatMap(f => f.assetTagIds || [])]);
    if (!filter.tagIds.some(id => at.has(id))) { return false; }
  }
  if (hasFindingParts(filter) && !findings.some(f => findingMatches(f, filter))) { return false; }
  return true;
}

/** Findings by image id, for itemMatches. */
export function findingsByImage(findings: any[]): Map<string, any[]> {
  const m = new Map<string, any[]>();
  (findings || []).forEach(f => m.set(f.imageId, [...(m.get(f.imageId) || []), f]));
  return m;
}

/** The items that pass, with their findings. */
export function applyFilter(items: any[], findings: any[], filter: ReviewFilter): any[] {
  const by = findingsByImage(findings);
  return (items || []).filter(e => itemMatches(e, by.get(e.source?.id) || [], filter));
}

/** Short words for the chips of a filter, e.g. ["Severe", "Not reviewed", "Blade A"]. */
export function chips(filter: ReviewFilter, names: { tags: Record<string, string>, dataSets: Record<string, string> }): { key: string, value: any, text: string }[] {
  const out: { key: string, value: any, text: string }[] = [];
  const add = (key: string, values: any[], word: (v: any) => string) => (values || []).forEach(v => out.push({ key, value: v, text: word(v) }));
  add('types', filter.types, v => KIND_WORDS[v] || v);
  add('dataSets', filter.dataSets, v => v ? (names.dataSets[v] || v.split('/').pop()) : 'Not in a data set');
  add('tagIds', filter.tagIds, v => names.tags[v] || 'Tag');
  add('review', filter.review, v => REVIEW_WORDS[v] || v);
  add('classes', filter.classes, v => v);
  add('conditions', filter.conditions, v => CONDITION_WORDS[v] || v);
  if (filter.findings) { out.push({ key: 'findings', value: filter.findings, text: filter.findings === 'with' ? 'With findings' : 'Without findings' }); }
  if (filter.ai) { out.push({ key: 'ai', value: filter.ai, text: 'AI, not confirmed' }); }
  if (filter.panels) { out.push({ key: 'panels', value: filter.panels, text: 'No panels in view' }); }
  if (filter.from) { out.push({ key: 'from', value: filter.from, text: `From ${filter.from}` }); }
  if (filter.to) { out.push({ key: 'to', value: filter.to, text: `To ${filter.to}` }); }
  if (filter.madeOn) { out.push({ key: 'madeOn', value: filter.madeOn, text: `Findings of ${filter.madeOn}` }); }
  if (filter.itemIds?.length) { out.push({ key: 'itemIds', value: null, text: `${filter.itemIds.length} chosen items` }); }
  return out;
}

/** The filter without one chip. */
export function withoutChip(filter: ReviewFilter, c: { key: string, value: any }): ReviewFilter {
  const f: any = { ...filter };
  if (Array.isArray(f[c.key]) && c.key !== 'itemIds') { f[c.key] = f[c.key].filter((v: any) => v !== c.value); } else { delete f[c.key]; }
  return f;
}
