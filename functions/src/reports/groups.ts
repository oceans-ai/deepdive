/**
 * Findings in groups, for report sections per group (the reports plan, R8 follow-up: the retired Word editor's
 * "one section per tag" and "from a saved view"): the report engine's `tags` and `views` collections. Each item
 * carries its findings (_findings: the findings' keys); a "for each finding", a findings table or a gallery inside a
 * repeat over them shows that group's findings only (reports/render.ts itemsOf).
 *
 * A saved view's filter (frontend/src/app/review/filters.ts ReviewFilter) is matched here for findings: its finding
 * parts (classes, conditions, AI detections, the day they were made) on the finding; its item parts (chosen items,
 * data sets, review state, capture days, tags, panels) on the finding's image.
 */
export interface GroupItem { name: string, findings: number, severe: number, moderate: number, minor: number, highest: string, _findings: string[], [k: string]: any }

const LEVEL = ['', 'Minor', 'Moderate', 'Severe'];
const condition = (f: any) => {
  const c = String(f?.condition || '');
  if (['minor', 'moderate', 'severe'].includes(c)) { return c; }
  const s = typeof f?.severity === 'number' ? f.severity : 0;
  return s >= 3 ? 'severe' : s === 2 ? 'moderate' : 'minor';
};
const dayOf = (v: any): string => {
  if (!v) { return ''; }
  const d = v instanceof Date ? v : typeof v?.toDate === 'function' ? v.toDate() : new Date(v?.$time || (v?.seconds ? v.seconds * 1000 : v));
  return isNaN(+d) ? '' : d.toISOString().slice(0, 10);
};

/** A group's counts from its findings (the report's finding items: severity as a number). */
export function groupOf(name: string, items: Record<string, any>[], extra: Record<string, any> = {}): GroupItem {
  const sev = (i: any) => (typeof i.severity === 'number' ? i.severity : 0);
  const severe = items.filter(i => sev(i) >= 3).length, moderate = items.filter(i => sev(i) === 2).length;
  const top = items.reduce((m, i) => Math.max(m, sev(i)), 0);
  return { name, findings: items.length, severe, moderate, minor: items.length - severe - moderate, highest: LEVEL[Math.min(3, top)] || '',
           _findings: items.map(i => i._key), ...extra };
}

/** Whether the saved view's filter keeps this finding (img: its image record, when the filter asks about images). */
export function inView(f: any, img: any | null, filter: any): boolean {
  if (!filter || typeof filter !== 'object') { return true; }
  if (Array.isArray(filter.classes) && filter.classes.length && !filter.classes.includes(f.defectClass)) { return false; }
  if (Array.isArray(filter.conditions) && filter.conditions.length && !filter.conditions.includes(condition(f))) { return false; }
  if (filter.ai === 'unconfirmed') {
    const detection = f.confidence != null || f.origin === 'thermal-scan' || f.origin === 'visual-scan';
    if (!(detection && f.aiStatus !== 'accepted')) { return false; }
  }
  if (filter.madeOn && dayOf(f.createdAt || f.createdTime || f.updatedAt) !== filter.madeOn) { return false; }
  if (filter.findings === 'without') { return false; }
  if (Array.isArray(filter.itemIds) && filter.itemIds.length && !filter.itemIds.includes(`images_${f.imageId}`)) { return false; }
  if (Array.isArray(filter.types) && filter.types.length && !filter.types.includes(img?.kind || 'image')) { return false; }
  if (Array.isArray(filter.dataSets) && filter.dataSets.length && !filter.dataSets.includes(img?.folderPath || '')) { return false; }
  if (Array.isArray(filter.review) && filter.review.length && !filter.review.includes(img?.reviewStatus || 'unreviewed')) { return false; }
  const day = dayOf(img?.capturedAt || img?.metaData?.DateTimeOriginal);
  if (filter.from && day && day < filter.from) { return false; }
  if (filter.to && day && day > filter.to) { return false; }
  if (filter.panels === 'none' && img?.panels !== 'none') { return false; }
  if (Array.isArray(filter.tagIds) && filter.tagIds.length) {
    const at = new Set<string>([...(img?.tagIds || []), ...(f.assetTagIds || []), ...(f.manualTagIds || [])]);
    if (!filter.tagIds.some((id: string) => at.has(id))) { return false; }
  }
  return true;
}

/** Whether a filter asks about the findings' images (they are read only then). */
export function needsImages(filter: any): boolean {
  return !!filter && ['types', 'dataSets', 'review', 'from', 'to', 'panels', 'tagIds'].some(k => (Array.isArray(filter[k]) ? filter[k].length : !!filter[k]));
}
