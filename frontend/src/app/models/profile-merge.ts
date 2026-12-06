import { AssetProfile, DefectClass } from './profile';

/**
 * Taking a newer library version into an organisation's profile without losing the organisation's own changes:
 * a three-way comparison of the library version the profile was based on (base), the organisation's current
 * version (ours) and the new library version (theirs).
 *
 *   changed only by the library        the library's change is taken
 *   changed only by the organisation   the organisation's change is kept
 *   changed by both, differently       a conflict: the reviewer chooses per field
 *   added by the organisation          kept
 *   added by the library               added
 *   removed by the library             kept or retired (reviewer's choice; inspections may still use it)
 *   retired by the organisation        stays retired
 */
export type MergeOutcome = 'unchanged' | 'library' | 'ours' | 'both' | 'added-library' | 'added-ours' | 'removed-library' | 'conflict';

export interface MergeField { field: string; base: any; ours: any; theirs: any; choice: 'ours' | 'theirs'; }

export interface MergeItem {
  id: string;                      // class:{key} or section:{field}
  kind: 'class' | 'section';
  key: string;
  label: string;
  outcome: MergeOutcome;
  conflicts: MergeField[];         // fields both sides changed differently
  keep?: boolean;                  // removed-library: keep it (true) or retire it
}

export const SECTION_LABELS: Record<string, string> = {
  title: 'Title', summary: 'Summary', industry: 'Industry', assetClasses: 'Asset types', severityScale: 'Severity scale',
  components: 'Components', references: 'Informed by', report: 'Report sections', thermal: 'Thermal limits', inspectionTypes: 'Inspection types', retentionYears: 'Keep data for', note: 'Note',
};
const CLASS_FIELDS = ['name', 'description', 'components', 'methods', 'levels'];
export const FIELD_LABELS: Record<string, string> = { name: 'Name', description: 'Description', components: 'Components', methods: 'Applies to', levels: 'Own severity levels', value: 'Content' };

const text = (v: any) => JSON.stringify(v ?? null);
const same = (a: any, b: any) => text(a) === text(b);
const norm = (field: string, v: any) => field === 'components' || field === 'methods' ? [...(v || [])].sort() : field === 'levels' ? (v?.length ? v : null) : v ?? null;
const copy = <T>(v: T): T => v === undefined ? v : JSON.parse(JSON.stringify(v));

function threeWay(field: string, base: any, ours: any, theirs: any): { take: 'ours' | 'theirs' | 'conflict', changedByUs: boolean, changedByThem: boolean } {
  const [b, o, t] = [norm(field, base), norm(field, ours), norm(field, theirs)];
  const changedByUs = !same(b, o), changedByThem = !same(b, t);
  if (!changedByThem || same(o, t)) { return { take: 'ours', changedByUs, changedByThem }; }
  if (!changedByUs) { return { take: 'theirs', changedByUs, changedByThem }; }
  return { take: 'conflict', changedByUs, changedByThem };
}

/** What taking the library version would do, item by item. */
export function planMerge(base: AssetProfile | null, ours: AssetProfile, theirs: AssetProfile): MergeItem[] {
  base = base || ours;
  const items: MergeItem[] = [];
  Object.keys(SECTION_LABELS).forEach(field => {
    const r = threeWay(field, (base as any)[field], (ours as any)[field], (theirs as any)[field]);
    if (!r.changedByUs && !r.changedByThem) { return; }
    items.push({
      id: `section:${field}`, kind: 'section', key: field, label: SECTION_LABELS[field],
      outcome: r.take === 'conflict' ? 'conflict' : r.take === 'theirs' ? 'library' : r.changedByThem ? 'unchanged' : 'ours',
      conflicts: r.take === 'conflict' ? [{ field: 'value', base: (base as any)[field], ours: (ours as any)[field], theirs: (theirs as any)[field], choice: 'ours' }] : [],
    });
  });

  const byKey = (p: AssetProfile) => new Map((p?.defectClasses || []).map(d => [d.key, d] as [string, DefectClass]));
  const [b, o, t] = [byKey(base), byKey(ours), byKey(theirs)];
  const keys = [...(theirs.defectClasses || []).map(d => d.key), ...(ours.defectClasses || []).map(d => d.key).filter(k => !t.has(k))];
  keys.forEach(key => {
    const [bd, od, td] = [b.get(key), o.get(key), t.get(key)];
    const item: MergeItem = { id: `class:${key}`, kind: 'class', key, label: (od || td).name, outcome: 'unchanged', conflicts: [] };
    if (od && !td) {
      if (!bd) { item.outcome = 'added-ours'; } else if (od.retired) { item.outcome = 'ours'; } else { item.outcome = 'removed-library'; item.keep = true; }
    } else if (td && !od) {
      item.outcome = bd ? 'ours' : 'added-library';     // removed by the organisation earlier: stays removed
    } else {
      const ref = bd || od;                               // both added the same key: compare the two directly
      let byUs = !!od.retired !== !!(bd && bd.retired), byThem = false;
      CLASS_FIELDS.forEach(f => {
        const r = threeWay(f, (ref as any)[f], (od as any)[f], (td as any)[f]);
        byUs = byUs || r.changedByUs; byThem = byThem || (r.changedByThem && r.take !== 'ours');
        if (r.take === 'conflict') { item.conflicts.push({ field: f, base: (ref as any)[f], ours: (od as any)[f], theirs: (td as any)[f], choice: 'ours' }); }
      });
      item.outcome = item.conflicts.length ? 'conflict' : byUs && byThem ? 'both' : byThem ? 'library' : byUs ? 'ours' : 'unchanged';
    }
    items.push(item);
  });
  return items;
}

/** The merged profile content, following the plan (and the reviewer's choices in it). */
export function applyMerge(base: AssetProfile | null, ours: AssetProfile, theirs: AssetProfile, items: MergeItem[]): AssetProfile {
  base = base || ours;
  const out: any = copy(theirs);
  items.filter(i => i.kind === 'section').forEach(i => {
    if (i.outcome === 'ours' || (i.outcome === 'conflict' && i.conflicts[0].choice === 'ours')) { out[i.key] = copy((ours as any)[i.key]); }
  });
  const byKey = (p: AssetProfile) => new Map((p?.defectClasses || []).map(d => [d.key, d] as [string, DefectClass]));
  const [b, o, t] = [byKey(base), byKey(ours), byKey(theirs)];
  out.defectClasses = items.filter(i => i.kind === 'class').map(i => {
    const [bd, od, td] = [b.get(i.key), o.get(i.key), t.get(i.key)];
    if (i.outcome === 'added-ours') { return copy(od); }
    if (i.outcome === 'added-library') { return copy(td); }
    if (i.outcome === 'removed-library') { return i.keep ? copy(od) : { ...copy(od), retired: true }; }
    if (!od || !td) { return od ? copy(od) : null; }      // stays removed / stays retired
    const merged: any = { ...copy(td), retired: od.retired || undefined, addedFrom: od.addedFrom || undefined, changedFrom: od.changedFrom || undefined };
    const ref = bd || od;
    CLASS_FIELDS.forEach(f => {
      const r = threeWay(f, (ref as any)[f], (od as any)[f], (td as any)[f]);
      const conflict = i.conflicts.find(c => c.field === f);
      if (r.take === 'ours' || (conflict && conflict.choice === 'ours')) { merged[f] = copy((od as any)[f]); }
    });
    Object.keys(merged).forEach(k => merged[k] === undefined && delete merged[k]);
    return merged;
  }).filter(Boolean);
  return out;
}

/** One line for a version note, e.g. "kept 2 of your classes, took 3 library changes, 1 choice". */
export function mergeSummary(items: MergeItem[]): string {
  const n = (o: MergeOutcome[]) => items.filter(i => o.includes(i.outcome)).length;
  const parts = [
    n(['library', 'both']) && `${n(['library', 'both'])} library change${n(['library', 'both']) === 1 ? '' : 's'} taken`,
    n(['added-library']) && `${n(['added-library'])} added by the library`,
    n(['ours', 'added-ours', 'both']) && `${n(['ours', 'added-ours', 'both'])} of your changes kept`,
    n(['conflict']) && `${n(['conflict'])} decided by the reviewer`,
    items.filter(i => i.outcome === 'removed-library' && !i.keep).length && `${items.filter(i => i.outcome === 'removed-library' && !i.keep).length} retired`,
  ].filter(Boolean);
  return parts.join(', ');
}
