/**
 * The organisation's equipment register, the standard class lists and an asset's owner and inspections, through the
 * API instead of the browser's database SDK.
 *
 *   POST  /v1/orgs/:orgId/equipment          { ...the item }   { id }   the organisation's editors
 *   PATCH /v1/equipment/:id                  { ...fields }      its organisation stays
 *   POST  /v1/equipment/:id/retired          { retired }
 *   GET   /v1/standards/:name/classes        a standard class definition's classes (anyone signed in, as the rules)
 *   POST  /v1/assets/:id/owner               { uid }   the asset handed to someone on one of its inspections' teams; it
 *                                            joins their organisation (its creator or its organisation's managers)
 *   POST  /v1/assets/:id/inspections/link    { projectId }   an inspection becomes the asset's; its team join the
 *                                            asset's and its client's people (editors of both)
 */
import { Router } from 'express';
import { AccessError, canEditInOrg, isManagerOf } from '../access';
import { Store } from './store';
import { fromWire, handler } from './http';
import { assetFor, projectFor } from './guards';
import { additionsOf, EQUIPMENT_KINDS } from '../packs';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const FIXED = ['id', 'domain', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'];
const K = (k: string) => k as any;

function fields(b: any, own: any[] = []): any {
  const d = fromWire(b || {});
  if (!d || typeof d !== 'object' || Array.isArray(d)) { throw bad('Fields'); }
  const keys = Object.keys(d);
  if (keys.length > 100 || keys.some(k => !/^[A-Za-z][\w-]{0,80}$/.test(k))) { throw bad('Unknown fields'); }
  FIXED.forEach(k => delete d[k]);
  // a kind every pack knows (packs.ts EQUIPMENT_KINDS, industry packs P6)
  // and the organisation's own kinds (P7)
  const kinds = [...EQUIPMENT_KINDS, ...own];
  if ('kind' in d && !kinds.some(k => k.key === d.kind)) { throw bad(`The kind is one of ${kinds.map(k => k.label).join(', ')}`); }
  if (JSON.stringify(d).length > 200000) { throw bad('Too big to keep'); }
  return d;
}

async function editorIn(orgId: any, uid: string) {
  if (!okId(orgId)) { throw bad('Which organisation'); }
  if (!(await canEditInOrg(orgId, uid))) { throw new AccessError(403, 'You can\'t change the organisation\'s equipment'); }
}

export async function addEquipment(store: Store, uid: string, orgId: string, b: any) {
  await editorIn(orgId, uid);
  const own = additionsOf(await store.records.get('organisations', orgId)).equipmentKinds;
  return { id: await store.records.add('equipment', { ...fields(b, own), domain: orgId, createdBy: uid, createdAt: new Date() }) };
}

async function itemFor(store: Store, id: string, uid: string) {
  const e = okId(id) ? await store.records.get('equipment', id) : null;
  if (!e) { throw new AccessError(404, 'Not found'); }
  await editorIn(e.domain, uid);
  return e;
}

export async function updateEquipment(store: Store, uid: string, id: string, b: any) {
  const e = await itemFor(store, id, uid);
  const d = fields(b, additionsOf(await store.records.get('organisations', e.domain)).equipmentKinds);
  if (!Object.keys(d).length) { throw bad('Nothing to change'); }
  await store.records.update('equipment', id, () => ({ ...d, updatedBy: uid, updatedAt: new Date() }));
  return { id };
}

export async function retireEquipment(store: Store, uid: string, id: string, b: any) {
  await itemFor(store, id, uid);
  await store.records.update('equipment', id, () => ({ retired: !!b?.retired, updatedBy: uid, updatedAt: new Date() }));
  return { ok: true };
}

export async function standardClasses(store: Store, name: string) {
  if (!name || name.length > 100 || name.includes('/') || name.includes('..')) { throw bad('Which standard'); }
  return { classes: await store.standardClasses(name) };
}

export async function handAsset(store: Store, uid: string, assetId: string, b: any) {
  const asset = await assetFor(store, assetId, uid, true);
  if (!(asset.createdBy === uid || await isManagerOf(asset, uid))) { throw new AccessError(403, 'Only the asset\'s owner hands it over'); }
  const to = b?.uid;
  if (!okId(to)) { throw bad('Who to hand it to (uid)'); }
  const onTeam = (await store.records.list('projects', { assetId })).some(p => p.people?.[to]);
  if (!onTeam) { throw new AccessError(409, 'Hand it to someone on one of its inspections\' teams'); }
  const user = await store.records.get('users', to);
  await store.records.update('assets', assetId, cur => ({
    createdBy: to, transferBy: uid, domain: user?.domain || null, users: Array.from(new Set([...(cur.users || []), to])) }));
  return { ok: true };
}

export async function linkInspection(store: Store, uid: string, assetId: string, b: any) {
  const asset = await assetFor(store, assetId, uid, true);
  const project = await projectFor(store, String(b?.projectId || ''), uid, true);
  if (project.assetId && project.assetId !== assetId) { throw new AccessError(409, 'That inspection is of another asset'); }
  const team = Object.keys(project.people || {});
  await store.records.update('projects', project.id, () => ({ assetId }));
  await store.records.update('assets', assetId, cur => ({ users: Array.from(new Set([...(cur.users || []), ...team])) }));
  if (asset.companyId) {
    await store.records.update(K('assets-company'), asset.companyId, cur => ({ users: Array.from(new Set([...(cur.users || []), ...team])) }));
  }
  return { ok: true };
}

export function equipmentRoutes(store: Store) {
  const orgs = Router(), equipment = Router(), standards = Router(), assets = Router();
  const uid = (res: any): string => res.locals.uid;
  orgs.post('/:orgId/equipment', handler(async (req, res) => { res.status(201).json(await addEquipment(store, uid(res), req.params.orgId, req.body)); }));
  equipment.patch('/:id', handler(async (req, res) => { res.json(await updateEquipment(store, uid(res), req.params.id, req.body)); }));
  equipment.post('/:id/retired', handler(async (req, res) => { res.json(await retireEquipment(store, uid(res), req.params.id, req.body)); }));
  standards.get('/:name/classes', handler(async (req, res) => { res.json(await standardClasses(store, req.params.name)); }));
  assets.post('/:id/owner', handler(async (req, res) => { res.json(await handAsset(store, uid(res), req.params.id, req.body)); }));
  assets.post('/:id/inspections/link', handler(async (req, res) => { res.json(await linkInspection(store, uid(res), req.params.id, req.body)); }));
  return { orgs, equipment, standards, assets };
}
