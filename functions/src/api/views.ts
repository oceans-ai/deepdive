/**
 * Saved views over HTTP (/v1/views): named filters of the review workspace (frontend/src/app/review/filters.ts), for
 * one inspection or for all of the organisation's; reports build sections from them.
 *
 * Who may (as the security rules allowed the browser before):
 *   save one for an inspection    people who may edit it (filed under the inspection's organisation)
 *   save one for all inspections  the organisation's owners, admins and engineers
 *   remove                        its author, or the organisation's owners and admins
 */
import { Router } from 'express';
import { AccessError, canEditInOrg, canEditProject, isManagerOf } from '../access';
import { Store } from './store';
import { handler } from './http';

const bad = (message: string) => new AccessError(400, message);
const nameOf = (u: any) => u?.displayName || [u?.firstName || u?.fistName, u?.lastName].filter(Boolean).join(' ') || u?.email || '';

export function viewsRoutes(store: Store): Router {
  const r = Router();
  const db = store.records;

  // { domain, projectId (null: all inspections), name, filter }
  r.post('/', handler(async (req, res) => {
    const b = req.body || {}, uid = res.locals.uid;
    if (typeof b.domain !== 'string' || !b.domain) { throw bad('Say which organisation (domain)'); }
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!name || name.length > 200) { throw bad('A view needs a name (up to 200 characters)'); }
    if (!b.filter || typeof b.filter !== 'object' || Array.isArray(b.filter) || JSON.stringify(b.filter).length > 20000) { throw bad('A view needs its filter'); }
    const projectId = b.projectId === null || b.projectId === undefined ? null : String(b.projectId);
    if (projectId) {
      const project = await store.project(projectId);
      if (!(await canEditProject(project, uid)) || (project.domain || null) !== b.domain) {
        throw new AccessError(403, 'You can\'t save views for this inspection');
      }
    } else if (!(await canEditInOrg(b.domain, uid))) {
      throw new AccessError(403, 'Only the organisation\'s staff can save views for all inspections');
    }
    const id = await db.add('saved_views', { domain: b.domain, projectId, name, filter: b.filter, createdBy: uid,
                                             createdByName: nameOf(await store.user(uid)), createdAt: store.now() });
    res.status(201).json({ id });
  }));

  r.delete('/:id', handler(async (req, res) => {
    const uid = res.locals.uid;
    const v = await db.get('saved_views', req.params.id);
    if (!v) { throw new AccessError(404, 'This view has been removed'); }
    if (v.createdBy !== uid && !(await isManagerOf(v, uid))) { throw new AccessError(403, 'Only its author or a manager can remove a view'); }
    await db.remove('saved_views', v.id);
    res.json({ ok: true });
  }));

  return r;
}
