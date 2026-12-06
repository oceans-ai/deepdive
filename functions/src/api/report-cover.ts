/**
 * An inspection's report cover details (the "initials" record): what the report templates fill the cover, header and
 * revision table with (templates.ts inspectionContext: report.title, documentNumber, projectNumber, contractNumber,
 * revision, date, author, checker, approver, the vendor's and the client's logos). The newest record is used.
 *
 *   GET    /v1/inspections/:id/initials          { cover: the newest record or null, mayEdit }   the inspection's people
 *   POST   /v1/inspections/:id/initials          { ...the cover's fields }   { id }
 *   PATCH  /v1/inspections/:id/initials/:iid     { ...fields }
 *   DELETE /v1/inspections/:id/initials/:iid
 *
 * Changed by those who may change the inspection. (Kept from the Word report API when it was retired before 1.0, 2026-12-03.)
 */
import { Router } from 'express';
import { AccessError, canEditProject } from '../access';
import { Store } from './store';
import { fromWire, handler } from './http';
import { projectFor } from './guards';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');

/** The cover's fields: text, a date, and the two logos ({ link, name }: stored under logos/, links.ts). */
const TEXTS = ['reportTitle', 'documentNumber', 'projectNumber', 'contractNumber', 'revision', 'date', 'author', 'checker', 'approver'];
const LOGOS = ['yourLogo', 'clientLogo'];

function coverFields(b: any): any {
  const d = fromWire(b || {});
  if (!d || typeof d !== 'object' || Array.isArray(d)) { throw bad('Fields'); }
  const out: any = {};
  for (const [k, v] of Object.entries<any>(d)) {
    if (TEXTS.includes(k)) {
      out[k] = v == null ? '' : typeof v === 'string' ? v.slice(0, 500) : v instanceof Date ? v : String(v).slice(0, 500);
    } else if (LOGOS.includes(k)) {
      const link = v?.link;
      if (v != null && (typeof link !== 'string' || !link.startsWith('logos/') || link.includes('..'))) { throw bad(`${k}: a stored logo (logos/…)`); }
      out[k] = v == null ? null : { link, name: typeof v.name === 'string' ? v.name.slice(0, 200) : '' };
    } else if (!['id', '_id', 'projectId', 'createdBy', 'createdTime', 'updatedBy'].includes(k)) {
      throw bad(`Unknown field: ${k.slice(0, 40)} (the cover's are ${[...TEXTS, ...LOGOS].join(', ')})`);
    }
  }
  return out;
}

/** The cover as the reports use it: the newest record. */
export async function getCover(store: Store, uid: string, projectId: string) {
  const project = await projectFor(store, projectId, uid, false);
  const created = (d: any) => new Date(d?.createdTime?.$time || d?.createdTime || 0).getTime() || 0;
  const all = await store.projectChildren(projectId, 'initials').catch(() => []);
  const cover = all.sort((a, b) => created(b) - created(a))[0] || null;
  return { cover, mayEdit: await canEditProject(project, uid) };
}

export async function addCover(store: Store, uid: string, projectId: string, b: any) {
  await projectFor(store, projectId, uid, true);
  const id = await store.addProjectChild(projectId, 'initials', { ...coverFields(b), projectId, createdBy: uid, createdTime: new Date() });
  return { id };
}

export async function updateCover(store: Store, uid: string, projectId: string, id: string, b: any) {
  await projectFor(store, projectId, uid, true);
  const d = coverFields(b);
  if (!Object.keys(d).length) { throw bad('Nothing to change'); }
  const before = okId(id) ? await store.updateProjectChild(projectId, 'initials', id, () => ({ ...d, updatedBy: uid })) : null;
  if (!before) { throw new AccessError(404, 'Not found'); }
  return { id };
}

export async function removeCover(store: Store, uid: string, projectId: string, id: string) {
  await projectFor(store, projectId, uid, true);
  if (!okId(id) || !(await store.projectChild(projectId, 'initials', id))) { throw new AccessError(404, 'Not found'); }
  await store.removeProjectChild(projectId, 'initials', id);
  return { ok: true };
}

export function reportCoverRoutes(store: Store): Router {
  const r = Router();
  const uid = (res: any): string => res.locals.uid;
  r.get('/:id/initials', handler(async (req, res) => { res.json(await getCover(store, uid(res), req.params.id)); }));
  r.post('/:id/initials', handler(async (req, res) => { res.status(201).json(await addCover(store, uid(res), req.params.id, req.body)); }));
  r.patch('/:id/initials/:iid', handler(async (req, res) => { res.json(await updateCover(store, uid(res), req.params.id, req.params.iid, req.body)); }));
  r.delete('/:id/initials/:iid', handler(async (req, res) => { res.json(await removeCover(store, uid(res), req.params.id, req.params.iid)); }));
  return r;
}
