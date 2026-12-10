/**
 * Data sets and the items in them, over HTTP:
 *   /v1/datasets      an inspection's data sets (what was captured or delivered together: one upload, one flight):
 *                     made, named and described, typed, paired (a thermal and a visual camera's sets), removed
 *   /v1/items         images and videos moved to another data set or removed (kept as deleted, as the classic
 *                     screens do), named by their evidence records
 *   /v1/inspections   the inspection methods its data covers
 *
 * A data set is named by its path (projects/{id}/folders/{set}): images and videos keep it as folderPath. Who may:
 * people who may edit the inspection.
 *
 * A data set's source (dataSource): where its data came from, one of its asset's pack's (packs.ts DataSource with a
 * data type: ROV video, drone video, visual or thermal images…); its type follows the source (industry packs P6).
 */
import { assertOpen } from './seals';
import { Router } from 'express';
import { AccessError, canEditProject, canReadProject, isStaffIn } from '../access';
import { Store } from './store';
import { handler, plainJson } from './http';
import { classOfAsset, dataSetSourcesOf } from '../packs';
import { additionsOfAsset } from './modules';

const DATA_TYPES = ['rgb', 'thermal', 'video', 'xray', 'paut', 'other'];   // paut: PAUT / UT scan images (1.0.3)
/** The inspection method of a data set's type (frontend review/data-types.ts; other: any). */
const TYPE_METHOD: Record<string, string> = { rgb: 'visual', video: 'visual', thermal: 'thermal', xray: 'xray', paut: 'paut' };
/** A finding's method as recorded, else as older findings were read (thermal by kind, the rest visual). */
const findingMethodOf = (f: any) => f?.method || (f?.kind === 'thermal' ? 'thermal' : 'visual');
const CONDITIONS = ['ambientTemp', 'irradiance', 'wind', 'humidity', 'emissivity', 'reflectedTemp', 'distance'];
const MAX_ITEMS = 2000;
const bad = (message: string) => new AccessError(400, message);
const nameOf = (u: any) => u?.displayName || [u?.firstName || u?.fistName, u?.lastName].filter(Boolean).join(' ') || u?.email || '';
const equipmentName = (e: any) => e?.name || [e?.make, e?.model].filter(Boolean).join(' ') + (e?.serial ? ` (${e.serial})` : '');

/** The inspection a data set path belongs to (projects/{id}/folders/{set}, possibly nested), or a 400. */
function projectOfPath(path: any): string {
  const m = typeof path === 'string' ? /^projects\/([^/]+)(\/folders\/[^/]+)+$/.exec(path) : null;
  if (!m || path.length > 1000) { throw bad('Say which data set (its path)'); }
  return m[1];
}

const textOf = (v: any, max: number, what: string) => {
  if (typeof v !== 'string' || v.length > max) { throw bad(`${what} must be text (up to ${max} characters)`); }
  return v.trim();
};

export function dataSetRoutes(store: Store): { datasets: Router, items: Router, inspections: Router } {
  const db = store.records;

  async function editableProject(projectId: string, uid: string): Promise<any> {
    const project = await store.project(projectId);
    if (!project) { throw new AccessError(404, 'This inspection has been removed'); }
    if (!(await canEditProject(project, uid))) { throw new AccessError(403, 'You can\'t change this inspection\'s data'); }
    // a sealed inspection's data sets and items stay as sealed (removing an image removes its findings: I1)
    assertOpen(project, { kind: 'finding' });
    return project;
  }

  /** A data source of the inspection's asset's pack, and the data type it makes; a 400 for any other. */
  async function sourceFor(projectId: string, key: any): Promise<{ dataSource: string | null, dataType?: string }> {
    if (key === null || key === '') { return { dataSource: null }; }
    const project = await store.project(projectId);
    const asset = project?.assetId ? await db.get('assets', project.assetId) : null;
    const list = dataSetSourcesOf(classOfAsset(asset), await additionsOfAsset(store, asset));
    const d = list.find(x => x.key === key);
    if (!d) { throw bad(`The source is one of ${list.map(x => x.label).join(', ')}`); }
    return { dataSource: d.key, dataType: d.dataType };
  }

  async function editableSet(path: any, uid: string): Promise<{ path: string, projectId: string, set: any }> {
    const projectId = projectOfPath(path);
    await editableProject(projectId, uid);
    const set = await store.dataSet(path);
    if (!set) { throw new AccessError(404, 'This data set has been removed'); }
    return { path, projectId, set };
  }

  /** A data set's equipment from the register: kept uses stay as they were, new ones are copied from the register
   *  (the caller must be able to see each item there, as the rules let them). */
  async function equipmentOf(current: any[], ids: any, uid: string): Promise<any[]> {
    if (!Array.isArray(ids) || ids.length > 50 || !ids.every(x => typeof x === 'string' && x && !x.includes('/'))) { throw bad('Equipment is a list of register ids'); }
    const keep = (current || []).filter(u => ids.includes(u.id));
    const add: any[] = [];
    for (const id of ids.filter(i => !keep.some(u => u.id === i))) {
      const e = await db.get('equipment', id);
      if (!e || !(await isStaffIn(e.domain, uid))) { throw bad('Some of the equipment is not in your register'); }
      add.push(JSON.parse(JSON.stringify({ id: e.id, kind: e.kind, name: equipmentName(e), make: e.make, model: e.model, serial: e.serial || null,
                                           owner: e.owner || null, specs: e.specs || {}, sensors: e.sensors || [], calibration: e.calibration || null, linkedBy: 'hand' })));
    }
    return [...keep, ...add];
  }

  /** Items (by evidence id) of one inspection the caller may edit: their image or video records. */
  async function editableItems(ids: any, uid: string): Promise<{ kind: 'images' | 'videos', id: string, projectId: string }[]> {
    const list = Array.isArray(ids) ? Array.from(new Set(ids.filter((x: any) => typeof x === 'string' && x && !x.includes('/')))) as string[] : [];
    if (!list.length || list.length > MAX_ITEMS) { throw bad(`Say which items (up to ${MAX_ITEMS})`); }
    const evidence = await Promise.all(list.map(id => db.get('evidence', id)));
    if (evidence.some(e => !e || !['images', 'videos'].includes(e.source?.collection))) { throw new AccessError(404, 'Some of the items have been removed'); }
    const projects = new Set(evidence.map(e => e!.projectId));
    if (projects.size > 1) { throw bad('Choose items of one inspection'); }
    await editableProject(evidence[0]!.projectId, uid);
    return evidence.map(e => ({ kind: e!.source.collection, id: e!.source.id, projectId: e!.projectId }));
  }

  async function removeItems(items: { kind: 'images' | 'videos', id: string }[], uid: string): Promise<void> {
    const at = new Date().toISOString();
    for (const kind of ['images', 'videos'] as const) {
      const ids = items.filter(i => i.kind === kind).map(i => i.id);
      if (ids.length) { await db.updateMany(kind, ids, { deleted: true, deletedDate: at, deletedBy: uid }); }
    }
  }

  // ---------- /v1/datasets ----------
  const datasets = Router();

  async function readableSet(path: any, uid: string): Promise<{ path: string, projectId: string, set: any }> {
    const projectId = projectOfPath(path);
    if (!(await canReadProject(await store.project(projectId), uid))) { throw new AccessError(403, 'You do not have access to this inspection'); }
    const set = await store.dataSet(path);
    if (!set) { throw new AccessError(404, 'Not found'); }
    return { path, projectId, set };
  }

  // One data set: ?path=
  datasets.get('/', handler(async (req, res) => {
    const { set } = await readableSet(req.query.path, res.locals.uid);
    res.json(plainJson(set));
  }));

  // Its images (not removed), with where they were placed on the plant layout: ?path=
  datasets.get('/images', handler(async (req, res) => {
    const { path, projectId } = await readableSet(req.query.path, res.locals.uid);
    const items = (await db.list('images', { projectId, folderPath: path })).filter(i => i.deleted !== true);
    res.json({ images: items.map(i => plainJson({ id: i.id, layout: i.layout || null, mediumFileSize: i.mediumFileSize || null })) });
  }));

  // A new data set: { projectId, name, note?, dataType?, dataSource?, source?, closeUps? }; its path. closeUps: close-up
  // crops of defects (e.g. from another inspector's report): learnt from by the checker, never by a detector (ai-training.ts)
  datasets.post('/', handler(async (req, res) => {
    const b = req.body || {}, uid = res.locals.uid;
    if (typeof b.projectId !== 'string' || !b.projectId || b.projectId.includes('/')) { throw bad('Say which inspection (projectId)'); }
    await editableProject(b.projectId, uid);
    const name = textOf(b.name, 200, 'The name');
    if (!name) { throw bad('A data set needs a name'); }
    if (b.dataType !== undefined && b.dataType !== null && !DATA_TYPES.includes(b.dataType)) { throw bad(`The type is one of ${DATA_TYPES.join(', ')}`); }
    const src = b.dataSource !== undefined ? await sourceFor(b.projectId, b.dataSource) : null;
    const dataType = src?.dataType || b.dataType;
    const path = await store.addDataSet(b.projectId, {
      name, kind: 'dataset', source: b.source === 'device' ? 'device' : 'upload', note: b.note ? textOf(b.note, 5000, 'The note') : '',
      ...(dataType ? { dataType } : {}), ...(src?.dataSource ? { dataSource: src.dataSource } : {}), ...(b.closeUps === true ? { closeUps: true } : {}),
      createdAt: new Date(), createdBy: uid, createdByName: nameOf(await store.user(uid)),
    });
    res.status(201).json({ path });
  }));

  // Change one: { path, name?, note?, dataType?, dataSource? (null: none), conditions?, equipment? (register ids) }.
  datasets.patch('/', handler(async (req, res) => {
    const b = req.body || {}, uid = res.locals.uid;
    const unknown = Object.keys(b).filter(k => !['path', 'name', 'note', 'dataType', 'dataSource', 'conditions', 'equipment', 'closeUps'].includes(k));
    if (unknown.length) { throw bad(`These can't be changed here: ${unknown.join(', ')}`); }
    const { path, set: current } = await editableSet(b.path, uid);
    const set: any = { updatedAt: new Date(), updatedBy: uid };
    if ('name' in b) { set.name = textOf(b.name, 200, 'The name'); if (!set.name) { throw bad('A data set needs a name'); } }
    if ('note' in b) { set.note = textOf(b.note, 5000, 'The note'); }
    if ('closeUps' in b) {
      if (typeof b.closeUps !== 'boolean') { throw bad('closeUps: true or false'); }
      set.closeUps = b.closeUps;
    }
    if ('dataType' in b) {
      if (!DATA_TYPES.includes(b.dataType)) { throw bad(`The type is one of ${DATA_TYPES.join(', ')}`); }
      set.dataType = b.dataType;
    }
    // a new type that isn't its source's: the source no longer says where the data came from
    if ('dataType' in b && !('dataSource' in b) && current.dataSource) {
      const was = await sourceFor(projectOfPath(path), current.dataSource).catch(() => null);
      if (!was || was.dataType !== b.dataType) { set.dataSource = null; }
    }
    if ('dataSource' in b) {
      const src = await sourceFor(projectOfPath(path), b.dataSource);
      if (src.dataType && 'dataType' in b && b.dataType !== src.dataType) { throw bad('The type follows the source: leave it out, or give the source\'s'); }
      set.dataSource = src.dataSource;
      if (src.dataType) { set.dataType = src.dataType; }
    }
    if ('conditions' in b) {
      const c = b.conditions || {};
      if (typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some(k => !CONDITIONS.includes(k) || typeof c[k] !== 'number' || !Number.isFinite(c[k]))) {
        throw bad(`Conditions are numbers for ${CONDITIONS.join(', ')}`);
      }
      set.conditions = c;
    }
    if ('equipment' in b) { set.equipment = await equipmentOf(current.equipment, b.equipment, uid); }
    if (Object.keys(set).length === 2) { throw bad('Nothing to change'); }
    await store.updateDataSet(path, set);
    // a new type of data (photos found to be PAUT scans): the findings marked on its items were marked with the old
    // type's method and take the new one, so the classes they offer and their method agree (1.0.3)
    const from = TYPE_METHOD[current.dataType || 'rgb'], to = set.dataType ? TYPE_METHOD[set.dataType] : undefined;
    let moved = 0;
    if (from && to && from !== to) {
      const items = (await db.list('images', { projectId: projectOfPath(path), folderPath: path })).map((i: any) => i.id);
      for (const imageId of items) {
        const fs = (await db.list('findings', { imageId })).filter((f: any) => !f.deleted && findingMethodOf(f) === from);
        for (const f of fs) { await db.update('findings', f.id, () => ({ method: to, ...(to === 'thermal' ? { kind: 'thermal' } : from === 'thermal' ? { kind: 'visual' } : {}) })); moved++; }
      }
    }
    res.json({ ok: true, ...(moved ? { findingsMoved: moved } : {}) });
  }));

  // A thermal data set and the visual one captured with it: { thermal, visual } (paths of one inspection).
  datasets.post('/pair', handler(async (req, res) => {
    const uid = res.locals.uid;
    const th = await editableSet(req.body?.thermal, uid), vi = await editableSet(req.body?.visual, uid);
    if (th.projectId !== vi.projectId || th.path === vi.path) { throw bad('Pair two data sets of the same inspection'); }
    await store.updateDataSets([{ path: th.path, set: { pairedWith: vi.path, camera: 'thermal' } }, { path: vi.path, set: { pairedWith: th.path, camera: 'visual' } }]);
    res.json({ ok: true });
  }));

  // Remove a data set and its items (kept as deleted): { path }.
  datasets.post('/delete', handler(async (req, res) => {
    const uid = res.locals.uid;
    const { path, projectId } = await editableSet(req.body?.path, uid);
    const items = await store.itemsIn(projectId, path);
    await removeItems(items, uid);
    await store.updateDataSet(path, { deletedDate: new Date().toISOString(), deletedBy: uid });
    res.json({ ok: true, items: items.length });
  }));

  // ---------- /v1/items ----------
  const items = Router();

  // Move items to another data set of their inspection: { ids (evidence), to (a data set's path) }.
  items.post('/move', handler(async (req, res) => {
    const uid = res.locals.uid;
    const list = await editableItems(req.body?.ids, uid);
    const to = await editableSet(req.body?.to, uid);
    if (to.projectId !== list[0].projectId) { throw bad('Move items within their inspection'); }
    if (to.set.deletedDate) { throw bad('That data set has been removed'); }
    for (const kind of ['images', 'videos'] as const) {
      const ids = list.filter(i => i.kind === kind).map(i => i.id);
      if (ids.length) { await db.updateMany(kind, ids, { folderPath: to.path, movedBy: uid }); }
    }
    res.json({ ok: true, moved: list.length });
  }));

  // Remove items (kept as deleted): { ids (evidence) }.
  items.post('/delete', handler(async (req, res) => {
    const list = await editableItems(req.body?.ids, res.locals.uid);
    await removeItems(list, res.locals.uid);
    res.json({ ok: true, deleted: list.length });
  }));

  // ---------- /v1/inspections ----------
  const inspections = Router();

  // The inspection's images (not removed): id, data set, and whether their temperatures have been read.
  inspections.get('/:id/images', handler(async (req, res) => {
    if (!(await canReadProject(await store.project(req.params.id), res.locals.uid))) { throw new AccessError(403, 'You do not have access to this inspection'); }
    const items = (await db.list('images', { projectId: req.params.id })).filter(i => i.deleted !== true);
    res.json({ images: items.map(i => ({ id: i.id, folderPath: i.folderPath || null, temperatures: !!i.thermal?.mapPath })) });
  }));

  // People who can be mentioned or assigned in the inspection: its members and its organisation's staff (not its
  // clients), named from their user records; for the inspection's people.
  inspections.get('/:id/people', handler(async (req, res) => {
    const project = await store.project(req.params.id);
    if (!(await canReadProject(project, res.locals.uid))) { throw new AccessError(403, 'You do not have access to this inspection'); }
    const uids = new Set<string>(Object.keys(project.people || {}).filter(u => project.people[u]?.role));
    if (project.domain) {
      const roles = (await db.get('organisations', project.domain))?.roles || {};
      Object.keys(roles).filter(u => ['owner', 'admin', 'engineer', 'viewer'].includes(roles[u])).forEach(u => uids.add(u));
    }
    const people = (await Promise.all(Array.from(uids).map(async uid => ({ uid, name: nameOf(await store.user(uid)) }))))
      .filter(p => p.name).sort((a, b) => a.name.localeCompare(b.name));
    res.json({ people });
  }));

  // The inspection methods its data covers, added to what it has: { methods }.
  inspections.post('/:id/methods', handler(async (req, res) => {
    const methods = req.body?.methods;
    if (!Array.isArray(methods) || !methods.length || methods.length > 10 || !methods.every((m: any) => typeof m === 'string' && /^[a-z0-9_-]{1,40}$/.test(m))) {
      throw bad('Methods are short keys (visual, thermal, ...)');
    }
    await editableProject(req.params.id, res.locals.uid);
    await db.update('projects', req.params.id, cur => {
      const all = Array.from(new Set([...(cur.methods || []), ...methods]));
      return all.length === (cur.methods || []).length ? null : { methods: all };
    });
    res.json({ ok: true });
  }));

  return { datasets, items, inspections };
}
