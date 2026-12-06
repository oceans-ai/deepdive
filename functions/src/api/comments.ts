/**
 * Comments over HTTP (/v1/comments) on findings, images, videos, data sets and inspections; functions/src/activity.ts
 * notifies the people mentioned and records the history.
 *
 * Who may (as the security rules allowed the browser before):
 *   write one       anyone who can see the inspection, as themselves
 *   edit the text   its author
 *   resolve         its author, or people who may edit the inspection
 *   remove          its author, or the organisation's owners and admins
 */
import { Router } from 'express';
import { AccessError, canEditProject, canReadProject, isManagerOf } from '../access';
import { Store } from './store';
import { handler } from './http';

const TARGETS = ['finding', 'image', 'video', 'dataset', 'inspection'];
const bad = (message: string) => new AccessError(400, message);
const nameOf = (u: any) => u?.displayName || [u?.firstName || u?.fistName, u?.lastName].filter(Boolean).join(' ') || u?.email || '';

const textOf = (v: any) => {
  if (typeof v !== 'string' || !v.trim() || v.length > 10000) { throw bad('A comment is text (up to 10,000 characters)'); }
  return v.trim();
};
const mentionsOf = (v: any): string[] => {
  if (v === undefined || v === null) { return []; }
  if (!Array.isArray(v) || v.length > 50 || !v.every(x => typeof x === 'string' && x.length <= 128)) { throw bad('Mentions are people\'s ids'); }
  return Array.from(new Set(v));
};
const short = (v: any, max: number) => typeof v === 'string' && v.length <= max ? v : null;
function targetOf(t: any): any {
  if (!t || !TARGETS.includes(t.type) || !short(t.id, 300) || !t.id) { throw bad('Say what the comment is about'); }
  return { type: t.type, id: t.id, label: short(t.label, 300) || '', item: short(t.item, 300) };
}

export function commentsRoutes(store: Store): Router {
  const r = Router();
  const db = store.records;

  async function comment(id: string): Promise<any> {
    const c = await db.get('comments', id);
    if (!c) { throw new AccessError(404, 'This comment has been removed'); }
    return c;
  }

  // { projectId, target: {type, id, label, item?}, text, mentions?, parentId? }
  r.post('/', handler(async (req, res) => {
    const b = req.body || {}, uid = res.locals.uid;
    if (typeof b.projectId !== 'string' || !b.projectId) { throw bad('Say which inspection (projectId)'); }
    const project = await store.project(b.projectId);
    if (!(await canReadProject(project, uid))) { throw new AccessError(403, 'You do not have access to this inspection'); }
    let parentId: string | null = null;
    if (b.parentId) {
      const parent = await comment(String(b.parentId));
      if (parent.projectId !== b.projectId) { throw bad('Reply within the same inspection'); }
      parentId = parent.id;
    }
    const id = await db.add('comments', {
      domain: project.domain || null, assetId: project.assetId || null, projectId: b.projectId, target: targetOf(b.target), parentId,
      text: textOf(b.text), mentions: mentionsOf(b.mentions), authorId: uid, authorName: nameOf(await store.user(uid)),
      createdAt: store.now(), resolved: false,
    });
    res.status(201).json({ id });
  }));

  // { text, mentions? } (its author), or { resolved } (its author or the inspection's editors)
  r.patch('/:id', handler(async (req, res) => {
    const b = req.body || {}, uid = res.locals.uid;
    const c = await comment(req.params.id);
    if ('text' in b) {
      if ('resolved' in b) { throw bad('Change the text or resolve it, separately'); }
      if (c.authorId !== uid) { throw new AccessError(403, 'Only its author can change a comment'); }
      await db.update('comments', c.id, () => ({ text: textOf(b.text), mentions: mentionsOf(b.mentions), editedAt: store.now() }));
    } else if ('resolved' in b) {
      if (typeof b.resolved !== 'boolean') { throw bad('Resolved is true or false'); }
      if (c.authorId !== uid && !(await canEditProject(await store.project(c.projectId), uid))) {
        throw new AccessError(403, 'You can\'t resolve comments in this inspection');
      }
      const name = b.resolved ? nameOf(await store.user(uid)) : null;
      await db.update('comments', c.id, () => ({ resolved: b.resolved, resolvedBy: b.resolved ? uid : null, resolvedByName: name,
                                                 resolvedAt: b.resolved ? store.now() : null }));
    } else {
      throw bad('Nothing to change');
    }
    res.json({ ok: true });
  }));

  r.delete('/:id', handler(async (req, res) => {
    const uid = res.locals.uid;
    const c = await comment(req.params.id);
    if (c.authorId !== uid && !(await isManagerOf(c, uid))) { throw new AccessError(403, 'Only its author or a manager can remove a comment'); }
    await db.remove('comments', c.id);
    res.json({ ok: true });
  }));

  return r;
}
