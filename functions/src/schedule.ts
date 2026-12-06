/**
 * How often an asset's data is due (the timeline plan, step B1, 2026-11-13).
 *
 *   profile        each asset class profile's `schedule` (profiles/library: drafted from the standards it references,
 *                  `draft` until industry experts review it): items of a source (`inspection`: an inspection of these
 *                  inspection types, else of these methods; `maintenance`: a maintenance event of the item's key) and
 *                  how many months apart. The organisation's own profile's schedule, else the library's (as the new
 *                  inspection form takes the inspection types)
 *   organisation   organisations.schedules: { [assetClass]: { [itemKey]: months | 0 } }   (0: not needed)
 *   asset          assets.schedule: { [itemKey]: months | 0 }; an asset with only the older inspectionIntervalMonths
 *                  has every inspection item at that interval
 *
 * Each item's next due date: its last time (the latest inspection that counts, or maintenance event) plus its months;
 * before the first, the asset's commissioning plus its months; without either, not yet known.
 */
import { profileForAsset } from './profile-scope';
import { Doc, Store } from './api/store';

export interface ScheduleItem {
  key: string; title: string; source: 'inspection' | 'maintenance'; everyMonths: number; basis: string | null; draft: boolean;
  inspectionTypes: string[]; methods: string[];
  /** Where the interval comes from. */
  from: 'profile' | 'organisation' | 'asset';
  /** The profile's own interval (the default). */
  defaultMonths: number;
  /** Set to "not needed" here (an override of 0). */
  off: boolean;
}

export interface Due extends ScheduleItem {
  last: string | null; lastId: string | null; lastName: string | null;
  /** Every time it was done, oldest first (the timeline's lanes). */
  done: { date: string, id: string, name: string }[];
  base: 'last' | 'commissioning' | null;
  nextDue: string | null;
}

export function addMonths(date: string, months: number): string | null {
  const d = new Date(`${String(date).slice(0, 10)}T00:00:00Z`);
  if (isNaN(d.getTime())) { return null; }
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));                      // 31 Jan + 1 month: 28 (or 29) Feb, not 3 Mar
  return d.toISOString().slice(0, 10);
}

/** The organisation's profile for the asset (its site's, client's or the organisation's, for its class), and the
 *  library's of the same key. */
export async function profilesOfAsset(store: Store, asset: Doc): Promise<{ own: Doc | null, library: Doc | null }> {
  const cls = String(asset?.assetClass || '');
  if (!cls) { return { own: null, library: null }; }
  // the one for this asset: its site's, else its client's, else the organisation's (profile-scope.ts)
  const siteClient = asset.siteId ? (await store.records.get('sites', asset.siteId).catch(() => null))?.clientId || null : null;
  const own = profileForAsset(await store.records.list('asset_profiles', { domain: asset.domain || '' }), asset, cls, siteClient)?.profile || null;
  // the library's: the organisation's profile's key, else the class's own profile (its key the class's name, else the
  // one whose first class it is, else the shortest key), each at its latest version
  const all = (await store.records.list('profile_library', own?.key ? { key: own.key } : {})).filter(p => own?.key || (p.assetClasses || []).includes(cls));
  const latest = new Map<string, Doc>();
  all.forEach(p => { const k = String(p.key); if (!latest.has(k) || Number(p.version || 0) > Number(latest.get(k)!.version || 0)) { latest.set(k, p); } });
  const rank = (p: Doc) => (p.key === cls ? 0 : (p.assetClasses || [])[0] === cls ? 1 : 2);
  const lib = Array.from(latest.values()).sort((a, b) => rank(a) - rank(b) || String(a.key).length - String(b.key).length)[0] || null;
  return { own, library: lib };
}

const months = (v: any): number | null => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isInteger(n) || n < 0 || n > 600 ? null : n;
};

/** The asset's schedule: the profile's items, with the organisation's and then the asset's intervals over them. */
export async function scheduleOf(store: Store, asset: Doc, org?: Doc | null): Promise<ScheduleItem[]> {
  const { own, library } = await profilesOfAsset(store, asset);
  const from = own?.schedule?.length ? own : library;
  const items: any[] = from?.schedule || [];
  const typeMethods = new Map<string, string[]>((from?.inspectionTypes || []).map((t: any) => [t.key, t.methods || []]));
  const o = org !== undefined ? org : (asset.domain ? await store.records.get('organisations', asset.domain).catch(() => null) : null);
  const byOrg = (o?.schedules || {})[asset.assetClass] || {};
  const byAsset = asset.schedule || {};
  const legacy = months(asset.inspectionIntervalMonths);
  return items.map(x => {
    const a = months(byAsset[x.key]), g = months(byOrg[x.key]);
    // the asset's single "every N months" (Details) is for assets whose profile has no schedule (the summary's fallback,
    // summaries.ts): with a schedule it doesn't override the organisation's and profile's intervals; the asset's own
    // interval for an item is set on its Schedule panel (asset.schedule). Every asset has it (the form and the import
    // fill in 12), so it overrode every schedule before.
    const legacyHere = null as number | null;
    void legacy;
    const every = a ?? legacyHere ?? g ?? Number(x.everyMonths);
    return {
      key: x.key, title: x.title, source: x.source, basis: x.basis || null, draft: !!x.draft,
      inspectionTypes: x.inspectionTypes || [],
      methods: x.methods?.length ? x.methods : Array.from(new Set((x.inspectionTypes || []).flatMap((k: string) => typeMethods.get(k) || []))),
      everyMonths: every, defaultMonths: Number(x.everyMonths), off: every === 0,
      from: a !== null || legacyHere !== null ? 'asset' : g !== null ? 'organisation' : 'profile',
    } as ScheduleItem;
  });
}

/**
 * Does this inspection count for the item: an inspection with a type counts for the items listing that type (a blade
 * inspection is not the tower's visual); one without a type (older inspections) by the item's lead method (thermal
 * when the item uses it, else its first), so an untyped thermal flight counts for thermography and an untyped visual
 * one for the visual inspection.
 */
export function counts(item: ScheduleItem, p: any): boolean {
  if (item.source !== 'inspection') { return false; }
  if (p.inspectionTypeKey) { return item.inspectionTypes.includes(p.inspectionTypeKey); }
  const ms: string[] = Array.isArray(p.methods) && p.methods.length ? p.methods : [p.projectType === 'thermal' ? 'thermal' : 'visual'];
  const lead = item.methods.includes('thermal') ? 'thermal' : item.methods[0] || 'visual';
  return ms.includes(lead);
}

/** Each item's last time and next due date. projects: the asset's inspections (not deleted); events: its lifecycle events. */
export function duesOf(items: ScheduleItem[], projects: Doc[], events: Doc[]): Due[] {
  const commissioned = events.filter(e => e.type === 'commissioning' && e.date).map(e => String(e.date)).sort()[0] || null;
  return items.map(item => {
    const done: { date: string, id: string, name: string }[] = [];
    if (item.source === 'inspection') {
      projects.filter(p => p.inspectionDate && counts(item, p))
        .forEach(p => done.push({ date: String(p.inspectionEndDate || p.inspectionDate).slice(0, 10), id: p.id, name: p.name || '' }));
    } else {
      events.filter(e => e.type === 'maintenance' && e.scheduleKey === item.key && e.date)
        .forEach(e => done.push({ date: String(e.endDate || e.date).slice(0, 10), id: e.id, name: e.title || '' }));
    }
    done.sort((a, b) => a.date.localeCompare(b.date));
    const l = done[done.length - 1] || null;
    const base = l ? 'last' : commissioned ? 'commissioning' : null;
    const from = l ? l.date : commissioned;
    return { ...item, last: l?.date || null, lastId: l?.id || null, lastName: l?.name || null, done, base,
             nextDue: item.off || !from ? null : addMonths(from, item.everyMonths) };
  });
}

/** The soonest due date of these (the asset's next due), or null. */
export function soonest(dues: Due[]): string | null {
  return dues.map(d => d.nextDue).filter(Boolean).sort()[0] as string || null;
}
