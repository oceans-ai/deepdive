/**
 * 3D models' viewer settings, labels and screenshots, an inspection's model settings (its alignment to the asset's
 * model, its measurements) and making an inspection's model the asset's baseline, through the API instead of the
 * browser's database SDK.
 *
 *   PUT    /v1/models/:id/labels             { labels: [...], replace? }   labels added (same id or title: changed)
 *   POST   /v1/models/:id/screens            { fileUrl }   a screenshot added
 *   PUT    /v1/models/:id/screens            { screens: [{ fileUrl, title }] }
 *   PATCH  /v1/models/:id/view               { modelOptions?, orientation?, rcFile?, orientationLocked? }   how it is shown
 *   PATCH  /v1/inspections/:id/model-view    { modelOptions?, orientation?, rcFile?, aligned? }   the inspection's model
 *   POST   /v1/inspections/:id/measurements  { key, points }   { id }   distances or angles measured on its model
 *   PATCH  /v1/inspections/:id/measurements/:mid   { key, points }
 *   POST   /v1/assets/:id/models/baseline    { projectId }   the inspection's model becomes a model of the asset
 *
 * Models: the asset's editors. An inspection's: those who may change it.
 */
import { randomUUID } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from './store';
import { assertOpen } from './seals';
import { fromWire, handler } from './http';
import { assetFor, projectFor } from './guards';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const text = (v: any, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);

function fileRef(v: any, folders: string[], what: string): string {
  const s = text(v, 3000);
  if (/^https?:\/\//.test(s)) { return s; }
  if (!s || s.includes('..') || !folders.some(f => s.startsWith(`${f}/`))) { throw bad(`Which stored file (${what})`); }
  return s;
}

/** A free-form value (viewer options, points) under a size, with no lists in lists (the database can't keep them). */
function plain(v: any, what: string, max = 200000): any {
  const d = fromWire(v);
  const json = JSON.stringify(d ?? null);
  if (json.length > max) { throw bad(`${what} is too big`); }
  const nested = (x: any, inList: boolean): boolean => Array.isArray(x) ? (inList || x.some(y => nested(y, true)))
    : x && typeof x === 'object' ? Object.values(x).some(y => nested(y, false)) : false;
  if (nested(d, false)) { throw bad(`${what} can't hold lists in lists`); }
  return d;
}

async function modelFor(store: Store, id: string, uid: string): Promise<Doc> {
  const m = okId(id) ? await store.records.get('models', id) : null;
  if (!m || m.deleted) { throw new AccessError(404, 'Not found'); }
  await assetFor(store, m.assetId, uid, true);
  return m;
}

export async function putModelLabels(store: Store, uid: string, id: string, b: any) {
  await modelFor(store, id, uid);
  if (!Array.isArray(b?.labels) || b.labels.length > 20000) { throw bad('labels: a list'); }
  const given = b.labels.map((l: any) => {
    if (!l || typeof l !== 'object') { throw bad('A label'); }
    const title = text(l.title, 300).trim();
    if (!title) { throw bad('A label has a title'); }
    return plain({ ...l, id: okId(l.id) ? l.id : randomUUID(), title }, 'A label', 50000);
  });
  await store.updateLabels(`models/${id}/annotations/labels`, labels => {
    if (b.replace) { return given; }
    const key = (l: any) => String(l.title || '').trim().toLowerCase();
    return [...labels.filter(l => !given.some((g: any) => g.id === l.id || key(g) === key(l))), ...given];
  });
  return { ids: given.map((g: any) => g.id) };
}

const screen = (s: any) => {
  if (!s || typeof s !== 'object') { throw bad('A screenshot: { fileUrl, title }'); }
  return { fileUrl: fileRef(s.fileUrl, ['baseFiles'], 'fileUrl'), title: text(s.title, 300) };
};

export async function addModelScreen(store: Store, uid: string, id: string, b: any) {
  await modelFor(store, id, uid);
  const s = screen({ fileUrl: b?.fileUrl, title: '' });
  await store.records.update('models', id, cur => (cur.screens || []).some((x: any) => x?.fileUrl === s.fileUrl) ? null : { screens: [...(cur.screens || []), s] });
  return { ok: true };
}

export async function setModelScreens(store: Store, uid: string, id: string, b: any) {
  await modelFor(store, id, uid);
  if (!Array.isArray(b?.screens) || b.screens.length > 500) { throw bad('screens: a list'); }
  const screens = b.screens.map(screen);
  await store.records.update('models', id, () => ({ screens }));
  return { ok: true };
}

/** How a model is shown (its viewer options, orientation, RC file): the changes to make, from the request. */
function viewChanges(cur: any, b: any): any {
  const set: any = {};
  if (b?.modelOptions !== undefined) { set.modelOptions = b.modelOptions === null ? null : plain(b.modelOptions, 'modelOptions'); }
  if (b?.orientation !== undefined) { set.modelOptions = { ...(set.modelOptions ?? cur.modelOptions ?? {}), orientation: plain(b.orientation, 'orientation', 20000) }; }
  if (b?.rcFile !== undefined) { set.rcFile = b.rcFile === null ? null : fileRef(b.rcFile, ['baseFiles'], 'rcFile'); }
  return set;
}

export async function setModelView(store: Store, uid: string, id: string, b: any) {
  await modelFor(store, id, uid);
  await store.records.update('models', id, cur => {
    const set = viewChanges(cur, b);
    if (b?.orientationLocked !== undefined) { set.orientationLocked = !!b.orientationLocked; }
    if (!Object.keys(set).length) { throw bad('Fields: modelOptions, orientation, rcFile, orientationLocked'); }
    return set;
  });
  return { ok: true };
}

export async function setInspectionModelView(store: Store, uid: string, id: string, b: any) {
  await projectFor(store, id, uid, true);
  await store.records.update('projects', id, cur => {
    const set = viewChanges(cur, b);
    if (b?.aligned !== undefined) { set.isAligned = !!b.aligned; }
    if (!Object.keys(set).length) { throw bad('Fields: modelOptions, orientation, rcFile, aligned'); }
    return { ...set, lastUpdatedBy: uid };
  });
  return { ok: true };
}

function measurement(b: any): any {
  if (!/^[A-Za-z][\w-]{0,40}$/.test(String(b?.key || ''))) { throw bad('Which measurement (key: distances, angles, ...)'); }
  if (!Array.isArray(b?.points)) { throw bad('points: a list'); }
  return { [b.key]: plain(b.points, 'points', 500000) };
}

export async function addMeasurement(store: Store, uid: string, projectId: string, b: any) {
  assertOpen(await projectFor(store, projectId, uid, true), { kind: 'new-measurement' });
  return { id: await store.addProjectChild(projectId, 'measurements', { ...measurement(b), projectId, createdBy: uid, createdAt: new Date() }) };
}

export async function updateMeasurement(store: Store, uid: string, projectId: string, mid: string, b: any) {
  assertOpen(await projectFor(store, projectId, uid, true), { kind: 'measurement', id: mid });
  const set = measurement(b);
  const before = okId(mid) ? await store.updateProjectChild(projectId, 'measurements', mid, () => ({ ...set, updatedBy: uid })) : null;
  if (!before) { throw new AccessError(404, 'Not found'); }
  return { id: mid };
}

export async function baselineFrom(store: Store, uid: string, assetId: string, b: any) {
  await assetFor(store, assetId, uid, true);
  const project = await projectFor(store, String(b?.projectId || ''), uid, false);
  if (project.assetId !== assetId) { throw bad('That inspection is of another asset'); }
  if (!project.tilesUrl && !project.gltfUrl) { throw new AccessError(409, 'The inspection has no model yet'); }
  const id = await store.records.add('models', {
    assetId, createdBy: uid, createdTime: new Date(), tileStatus: 'success', tilesUrl: project.tilesUrl || null, gltfUrl: project.gltfUrl || null,
    modelOptions: project.modelOptions || null, size: project.size || null, ownModel: !!project.ownModel, fromProjectId: project.id });
  return { id };
}

export function model3dRoutes(store: Store) {
  const models = Router(), inspections = Router(), assets = Router();
  const uid = (res: any): string => res.locals.uid;
  models.put('/:id/labels', handler(async (req, res) => { res.json(await putModelLabels(store, uid(res), req.params.id, req.body)); }));
  models.post('/:id/screens', handler(async (req, res) => { res.json(await addModelScreen(store, uid(res), req.params.id, req.body)); }));
  models.put('/:id/screens', handler(async (req, res) => { res.json(await setModelScreens(store, uid(res), req.params.id, req.body)); }));
  models.patch('/:id/view', handler(async (req, res) => { res.json(await setModelView(store, uid(res), req.params.id, req.body)); }));
  inspections.patch('/:id/model-view', handler(async (req, res) => { res.json(await setInspectionModelView(store, uid(res), req.params.id, req.body)); }));
  inspections.post('/:id/measurements', handler(async (req, res) => { res.status(201).json(await addMeasurement(store, uid(res), req.params.id, req.body)); }));
  inspections.patch('/:id/measurements/:mid', handler(async (req, res) => { res.json(await updateMeasurement(store, uid(res), req.params.id, req.params.mid, req.body)); }));
  assets.post('/:id/models/baseline', handler(async (req, res) => { res.status(201).json(await baselineFrom(store, uid(res), req.params.id, req.body)); }));
  return { models, inspections, assets };
}
