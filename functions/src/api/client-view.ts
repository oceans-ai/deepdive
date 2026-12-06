/**
 * What a client sees of an inspection's findings (the user's decision, 2026-11-24): only those people have stood
 * behind, by the setting of the organisation doing the work (the inspection's workspace, organisations.clientView):
 *
 *   checked   (the default)  only findings a second person checked;
 *   serious                  checked for AI-made findings and the top severities, reviewed for the rest;
 *   reviewed                 any finding a person reviewed.
 *
 * Never a finding no person reviewed. "A client": someone who sees the inspection without working on it (not on its
 * team, no contribute there) and is not one of the workspace organisation's own people: an enterprise's people seeing
 * its vendor's work, a client of the organisation, an engaged vendor's history view. A sealed inspection shows what was
 * sealed (its final report was approved), whatever the setting.
 */
import { can, canReadProject, isStaffIn } from '../access';
import { classInfo } from '../jobs/findings';
import { Store } from './store';

export const CLIENT_VIEWS = ['checked', 'serious', 'reviewed'] as const;
export type ClientView = typeof CLIENT_VIEWS[number];
export const DEFAULT_CLIENT_VIEW: ClientView = 'checked';

export const clientViewOf = (org: any): ClientView => CLIENT_VIEWS.includes(org?.clientView) ? org.clientView : DEFAULT_CLIENT_VIEW;

/** Made by an AI engine or a scan (not drawn by a person), whatever happened to it since. */
export const aiMade = (f: any): boolean =>
  ['ai', 'scan', 'thermal-scan', 'checker'].includes(f?.origin) || !!f?.aiStatus || f?.confidence != null;

/** Whether one finding is for a client under this setting, `top` the lowest severity counted as serious for its class. */
export function forClient(f: any, view: ClientView, top: (f: any) => number): boolean {
  const s = f?.reviewStatus || 'unreviewed';
  if (s === 'checked') { return true; }
  if (s !== 'reviewed') { return false; }
  if (view === 'reviewed') { return true; }
  if (view === 'serious') { return !aiMade(f) && (Number(f.severity) || 0) < top(f); }
  return false;
}

/** The top severities of each class of an inspection: the highest level, and the one below it on a scale of four
 *  or more (e.g. "Assess or repair" and "Unacceptable"); a finding at or above is serious. */
export async function seriousFrom(store: Store, projectId: string): Promise<(f: any) => number> {
  const classes = await classInfo(store, projectId).catch(() => ({} as Record<string, any>));
  return (f: any) => {
    const levels = Object.keys(classes[f?.defectClass]?.levels || {}).map(Number).filter(n => n > 0);
    const max = levels.length ? Math.max(...levels) : 4;
    return levels.length >= 4 ? max - 1 : max;
  };
}

/** Who sees everything of the inspection: its team (contribute) and the workspace organisation's own people. */
export async function seesAll(uid: string, project: any): Promise<boolean> {
  if (!project) { return false; }
  if (await can(uid, 'contribute', { project })) { return true; }
  if (project.domain && await isStaffIn(project.domain, uid)) { return true; }
  return !!project.performedBy && await isStaffIn(project.performedBy, uid);
}

/** The findings of an inspection this person may see: null for all of them, else a test for each. */
export async function findingFilter(store: Store, uid: string, project: any): Promise<((f: any) => boolean) | null> {
  if (!project || project.sealed || await seesAll(uid, project)) { return null; }
  const org = project.domain ? await store.records.get('organisations', project.domain).catch(() => null) : null;
  const view = clientViewOf(org);
  const top = view === 'serious' ? await seriousFrom(store, project.id) : () => Infinity;
  return (f: any) => forClient(f, view, top);
}

/** findingFilter for findings of several inspections (an asset's): by each finding's inspection, worked out once. */
export function findingFilterBy(store: Store, uid: string) {
  const known = new Map<string, Promise<((f: any) => boolean) | null>>();
  return async (f: any): Promise<boolean> => {
    const id = f?.projectId || '';
    if (!known.has(id)) {
      known.set(id, (async () => {
        const project = id ? await store.project(id).catch(() => null) : null;
        // its own inspection read first: an engagement's history limit and the blind first pass hold at asset level (security review T4)
        if (project && !(await canReadProject(project, uid).catch(() => false))) { return () => false; }
        return findingFilter(store, uid, project);
      })());
    }
    const test = await known.get(id)!;
    return !test || test(f);
  };
}

/** How someone sees each inspection of an asset, worked out once per inspection: not at all ('none': not theirs, an
 *  engagement's history limit, the blind first pass), as a client ('client': only what people stood behind, no photo
 *  held back) or in full. For reads across an asset's inspections (UT history, Assess pictures). */
export function inspectionAccess(store: Store, uid: string) {
  const known = new Map<string, Promise<'none' | 'client' | 'all'>>();
  return (projectId: string): Promise<'none' | 'client' | 'all'> => {
    if (!known.has(projectId)) {
      known.set(projectId, (async () => {
        const project = projectId ? await store.project(projectId).catch(() => null) : null;
        if (!project || !(await canReadProject(project, uid).catch(() => false))) { return 'none' as const; }
        return (await findingFilter(store, uid, project)) ? 'client' as const : 'all' as const;
      })());
    }
    return known.get(projectId)!;
  };
}
