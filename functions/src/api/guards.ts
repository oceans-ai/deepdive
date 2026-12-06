/** The records a route works on, when the caller may read (or change) them: 404 when gone, 403 when not theirs. */
import { AccessError, canEditAsset, canEditProject, canReadAsset, canReadProject, historyView } from '../access';
import { Doc, Store } from './store';

export async function assetFor(store: Store, id: string, uid: string, edit: boolean): Promise<Doc> {
  const asset = id ? await store.records.get('assets', id) : null;
  if (!asset || !(await (edit ? canEditAsset(asset, uid) : canReadAsset(asset, uid)))) {
    throw new AccessError(asset ? 403 : 404, asset ? 'You can\'t change this asset' : 'Not found');
  }
  return asset;
}

export async function projectFor(store: Store, id: string, uid: string, edit: boolean): Promise<Doc> {
  const project = id ? await store.records.get('projects', id) : null;
  if (!project || !(await (edit ? canEditProject(project, uid) : canReadProject(project, uid)))) {
    throw new AccessError(project ? 403 : 404, project ? 'You can\'t change this inspection' : 'Not found');
  }
  return project;
}

const logged = new Map<string, number>();
/**
 * A history view (an engaged vendor's staff seeing an inspection that isn't theirs, through the engagement's history
 * setting: blueprint 14.12) recorded for the enterprise: who, which inspection, when; once an hour per person and
 * inspection (opening it, not each request).
 */
export async function noteHistoryView(store: Store, uid: string, project: Doc): Promise<void> {
  const key = `${uid}|${project.id}`;
  if ((logged.get(key) || 0) > Date.now() - 3600000) { return; }
  if (!(await historyView(uid, project))) { return; }
  logged.set(key, Date.now());
  await store.records.add('history_views', { uid, projectId: project.id, assetId: project.assetId || null,
    orgId: project.ownerOrg || project.domain || null, at: new Date() }).catch(() => null);
}

/** A person's name for "changed by" fields. */
export function nameOf(u: any): string {
  return u?.displayName || [u?.firstName || u?.fistName, u?.lastName].filter(Boolean).join(' ') || u?.email || '';
}
