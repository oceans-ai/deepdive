/**
 * An inspection's defect classes (the `tags` records of the inspection, each holding a list), through the API
 * instead of the browser's database SDK. For those who may
 * change the inspection. An inspection made from a profile follows the profile's change policy (its current version):
 * locked, its classes can't be added to or changed (a class's status still can); proposals only, a new class can't
 * be kept to the inspection. Jobs then raise proposals and list kept classes (jobs/proposals.ts), as for any change.
 *
 *   POST   /v1/inspections/:id/classes            { tag, description?, levels?, methods?, chart?, sensitivity?,
 *                                                  aiTag?, color?, scope?: { local, localReason?, rollsUpTo? } }   { id }
 *   PATCH  /v1/inspections/:id/classes/:classId   { the same, and status }   only the fields given change
 *   DELETE /v1/inspections/:id/classes/:classId
 */
import { randomUUID } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from './store';
import { assertOpen } from './seals';
import { fromWire, handler } from './http';
import { projectFor } from './guards';

const bad = (m: string) => new AccessError(400, m);
const text = (v: any, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const TAG_COLOURS = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#008080'];
const STATUSES = ['active', 'de-active', 'deleted'];

type Policy = 'open' | 'proposals' | 'locked';

/** The change policy of the profile the inspection was made from (its current version), or null. */
export async function policyFor(store: Store, project: Doc): Promise<Policy | null> {
  const key = project.profile?.key;
  if (!key || !project.domain) { return null; }
  const active = (await store.records.list('asset_profiles', { domain: project.domain, key })).filter(p => p.status === 'active');
  const p = active.sort((a, b) => (b.version || 0) - (a.version || 0))[0];
  if (!p) { return null; }
  return p.changePolicy || (p.locked ? 'locked' : 'open');
}

/** A class's fields from a request, checked; partial: only those given. */
function classFields(b: any, partial: boolean): any {
  const d = fromWire(b || {});
  const out: any = {};
  const has = (k: string) => !partial || d[k] !== undefined;
  if (has('tag')) {
    out.tag = text(d.tag, 200).trim();
    if (!out.tag) { throw bad('A class has a name (tag)'); }
  }
  if (d.description !== undefined) { out.description = text(d.description, 5000); }
  if (d.levels !== undefined) {
    if (!Array.isArray(d.levels) || d.levels.length > 20 || d.levels.some((l: any) => !l || typeof l !== 'object')) { throw bad('levels: a list'); }
    // the older screens name a level by its title, the newer by its label: both kept
    out.levels = d.levels.map((l: any) => ({ ...l, ...(l.title !== undefined && l.label === undefined ? { label: l.title } : {}) }));
  }
  if (d.methods !== undefined) {
    if (!Array.isArray(d.methods) || d.methods.length > 10 || d.methods.some((m: any) => typeof m !== 'string' || m.length > 40)) { throw bad('methods: a list of names'); }
    out.methods = d.methods;
  }
  if (d.chart !== undefined) { out.chart = d.chart === null ? null : text(d.chart, 200); }
  if (d.sensitivity !== undefined) { out.sensitivity = !!d.sensitivity; }
  if (d.aiTag !== undefined) { out.aiTag = !!d.aiTag; }
  if (d.color !== undefined) {
    if (!/^#[0-9a-f]{3,8}$/i.test(String(d.color))) { throw bad('color: #rrggbb'); }
    out.color = d.color;
  }
  if (d.status !== undefined) {
    if (!STATUSES.includes(d.status)) { throw bad(`status: ${STATUSES.join(', ')}`); }
    out.status = d.status;
  }
  if (d.scope !== undefined) {
    const s = d.scope || {};
    out.local = !!s.local;
    out.localReason = s.local ? text(s.localReason, 2000) : '';
    out.rollsUpTo = s.local ? (s.rollsUpTo ? text(s.rollsUpTo, 200) : null) : null;
  }
  if (JSON.stringify(out).length > 50000) { throw bad('The class is too big'); }
  return out;
}

/** Whether the policy lets these fields change: a locked profile only lets a class's status change. */
function allowed(policy: Policy | null, fields: any, adding: boolean): void {
  if (policy === 'locked' && (adding || Object.keys(fields).some(k => !['status', 'sensitivity', 'color'].includes(k)))) {
    throw new AccessError(409, 'Its profile is locked by your standards reviewers: classes can\'t be added or changed');
  }
  if (policy === 'proposals' && fields.local) {
    throw new AccessError(409, 'Its profile takes proposals only: a class can\'t be kept to this inspection');
  }
}

export async function addClass(store: Store, uid: string, projectId: string, b: any) {
  const project = await projectFor(store, projectId, uid, true);
  assertOpen(project, { kind: 'new-class' });
  const fields = classFields(b, false);
  allowed(await policyFor(store, project), fields, true);
  const records = await store.records.list('tags', { projectId });
  const id = randomUUID();
  const make = (existing: any[]) => {
    const active = existing.filter(t => t.status !== 'de-active' && t.status !== 'deleted').length;
    return { id, status: 'active', sensitivity: false, aiTag: false, description: '', levels: [], color: TAG_COLOURS[active % TAG_COLOURS.length],
             ...fields, uuid: uid, created_at: new Date() };
  };
  if (!records.length) {
    await store.records.add('tags', { projectId, tags: [make([])] });
  } else {
    await store.records.update('tags', records[0].id, cur => ({ tags: [...(cur.tags || []), make(cur.tags || [])] }));
  }
  return { id };
}

/** The tags record holding the class. */
async function holderOf(store: Store, projectId: string, classId: string): Promise<Doc> {
  const rec = (await store.records.list('tags', { projectId })).find(r => (r.tags || []).some((t: any) => t.id === classId));
  if (!rec) { throw new AccessError(404, 'No such class'); }
  return rec;
}

export async function updateClass(store: Store, uid: string, projectId: string, classId: string, b: any) {
  const project = await projectFor(store, projectId, uid, true);
  assertOpen(project, { kind: 'class', id: classId });
  const fields = classFields(b, true);
  if (!Object.keys(fields).length) { throw bad('Nothing to change'); }
  allowed(await policyFor(store, project), fields, false);
  const rec = await holderOf(store, projectId, classId);
  await store.records.update('tags', rec.id, cur => ({
    tags: (cur.tags || []).map((t: any) => t.id === classId ? { ...t, ...fields, lastModifiedBy: uid } : t),
  }));
  return { ok: true };
}

export async function removeClass(store: Store, uid: string, projectId: string, classId: string) {
  assertOpen(await projectFor(store, projectId, uid, true), { kind: 'class', id: classId });
  const rec = await holderOf(store, projectId, classId);
  await store.records.update('tags', rec.id, cur => ({ tags: (cur.tags || []).filter((t: any) => t.id !== classId) }));
  return { ok: true };
}

export function classRoutes(store: Store) {
  const inspections = Router();
  const uid = (res: any): string => res.locals.uid;
  inspections.post('/:id/classes', handler(async (req, res) => { res.status(201).json(await addClass(store, uid(res), req.params.id, req.body)); }));
  inspections.patch('/:id/classes/:classId', handler(async (req, res) => { res.json(await updateClass(store, uid(res), req.params.id, req.params.classId, req.body)); }));
  inspections.delete('/:id/classes/:classId', handler(async (req, res) => { res.json(await removeClass(store, uid(res), req.params.id, req.params.classId)); }));
  return { inspections };
}
