/**
 * A wind turbine's 3D model from its specification, and drone photos placed on it from what the drone recorded (step
 * D1): a turbine's blades are too plain for photogrammetry, so the model is drawn from a few numbers (the rotor's
 * diameter, the hub's height...) and each photo's camera comes from its GPS, gimbal angles and range finder, the
 * turbine's pose fitted to them (services/photogrammetry/turbine). The model is an ordinary 3D model then: tiled, seen
 * in Models & drawings, its findings placed through its cameras (model-findings.ts).
 *
 *   GET   /v1/assets/:id/turbine          the turbine itself, as the asset's Details give it: { type, sizes, tower, model
 *         (its turbine model: id, title, tiling status), modelsOn (3D models switched on for it) }
 *   PUT   /v1/assets/:id/turbine          { type?, sizes: {rotorDiameter, hubHeight, bladeLength?, ...}, tower?: {flanges,
 *         doorBearing} }   kept on the asset (asset.turbine: the turbine's facts, not a visit's pose); its turbine model
 *         made from them when it has none, made again (with all its visits) when the sizes changed, its tower set: the
 *         asset's editors. With 3D models switched off only the facts are kept
 *   POST  /v1/assets/:id/turbine-models   { title?, spec: {rotorDiameter, hubHeight, bladeLength?, ... yaw?, azimuth?,
 *         pitch?}, lat?, lon? }   the model made (the asset's editors): its mesh written by the service, tiled
 *   PATCH /v1/models/:id/turbine          { spec }   its specification changed (sizes, heading, blade A's azimuth,
 *         pitch): made again and tiled again; the photos' cameras kept (place them again for a new fit)
 *   POST  /v1/models/:id/turbine/photos   { dataSet, yaw?, azimuth? }   a data set's photos placed on it: queued
 *         (work/kinds.ts place-turbine-photos, light); yaw: the way the rotor faces when known (SCADA), azimuth: blade
 *         A's. When placed, the model is made again in the pose found, tiled, and the photos' findings placed on it
 *   POST  /v1/models/:id/turbine/align    { from: a photogrammetry model of the asset, yaw?, azimuth? }   that model's photos
 *         placed on the turbine through the cameras its build found (T2: photos without GPS; services/photogrammetry/
 *         turbine/align.py): the ground gives up, the hub's height the scale (fitted), the rotor's heading is in the
 *         photos' own frame. Queued as a placing (place-turbine-photos), on that inspection's visit
 *   GET   /v1/models/:id/turbine/checks   links to the model drawn over a few of the photos (those who see the asset);
 *         with each, the model alone on a clear layer and the photo, to nudge it
 *   POST  /v1/models/:id/turbine/nudge    { photo, dx, dy } | { photo, clear } | { clearAll }   a capture nudged by hand
 *         (D3): its gimbal corrected by how far the model was dragged on its check picture; the turbine kept where it
 *         was, the photos placed again (the asset's editors). Kept in turbine.nudges, and used by later placings
 *   GET   /v1/models/:id/turbine-overlay   a photogrammetry model: the turbine model whose photos were placed through it,
 *         drawn in its frame (the fit's frame.fromModel, inverted) to show over it: {visitId, title, projectId,
 *         positions, indices (base64 Float32 / Uint32)}; 404 when no turbine was fitted to it
 *   POST  /v1/models/:id/turbine/photos/report   { jobId, token, status, ... }   the service reports (the job's token)
 *
 * Visits: the rotor stands differently on each visit (and the nacelle may have turned), so each inspection's photos
 * are placed on a posed copy of the model of its own: a visit record (kind 'turbine', visitOf: the turbine model,
 * visitProject: its inspection) with its own mesh, tiles, cameras, fit, findings and parts in its photos. The turbine
 * model is the first inspection's; placing another inspection's photos (through the turbine model or any visit) makes
 * or reuses that inspection's visit. Its sizes and the tower are the turbine's: changed on all; the pose (yaw, azimuth,
 * pitch) is each visit's own. Deleting the turbine model deletes its visits.
 *
 * The model's record carries
 *   kind 'turbine'
 *   turbine {given (the numbers given), spec (the full specification the model was made with), site {lat, lon} (the
 *            tower's foot), fit {at, quality, notes, site {east, north, up, yawBias}, checks [{name, part, path}],
 *            fitPath, dataSet} (after photos were placed), version}
 *   cameras {status, path (cameras.json), dataSet, dataSetName, count, notes, summary {software: 'Drone', matched,
 *            photos}, ...}   as for a camera file (model-cameras.ts): what places findings
 */
import { MESH_Z_UP_AXIS } from '../mesh-axes';
import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { apiBase, handler } from './http';
import { assetFor, projectFor } from './guards';
import { modulesOfAsset, needModule } from './modules';
import { classOfAsset } from '../packs';
import { signed } from './services';
import { enqueue, orgOf } from '../work/queue';
import { readFile, readLink } from './files';
import { startTiling } from './models';
import { photosOf } from './reconstructions';
import type { WorkContext } from '../work/runner';
import { inspectionAccess } from './client-view';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const serviceUrl = () => (process.env.PHOTOGRAMMETRY_URL || '').replace(/\/$/, '');
const STATUSES = ['processing', 'ready', 'failed'];
/** The turbine's mesh is made with z up (geometry.py): shown upright as any z-up mesh tiled by Obj2Tiles. */
export const TURBINE_UP_AXIS = MESH_Z_UP_AXIS;
/** The numbers a specification takes, and their range (services/photogrammetry/turbine/geometry.py LIMITS). */
export const SPEC_LIMITS: Record<string, [number, number]> = {
  rotorDiameter: [5, 320], hubHeight: [5, 250], bladeLength: [2, 155], hubRadius: [0.2, 5], maxChord: [0.2, 12], rootDiameter: [0.2, 8],
  towerBaseDiameter: [0.3, 15], towerTopDiameter: [0.2, 10], overhang: [0, 20], tilt: [0, 10], cone: [-5, 10],
  nacelleLength: [1, 40], nacelleWidth: [0.5, 15], nacelleHeight: [0.5, 15], yaw: [-360, 360], azimuth: [-360, 360], pitch: [-10, 100],
};

/** The given numbers, checked: unknown keys dropped, empty ones left out. */
export function plainSpec(s: any): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, [lo, hi]] of Object.entries(SPEC_LIMITS)) {
    const v = s?.[k];
    if (v === undefined || v === null || v === '') { continue; }
    const n = Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi) { throw fail(400, `${k} must be between ${lo} and ${hi}`); }
    out[k] = n;
  }
  if (!out.rotorDiameter && !out.bladeLength) { throw fail(400, 'The rotor\'s diameter (or the blade\'s length) is needed'); }
  return out;
}

async function callService(path: string, data: any, timeout = 60000) {
  if (!serviceUrl()) { throw fail(422, 'Photogrammetry is not set up on this installation (PHOTOGRAMMETRY_URL)'); }
  const call = await signed(data, '');
  return axios.post(`${serviceUrl()}${path}`, call.data, { headers: call.headers, timeout }).then((r: any) => r.data).catch((e: any) => {
    const status = e?.response?.status, message = e?.response?.data?.message;
    throw fail(!status || status >= 502 ? 503 : 400, message || 'The photogrammetry service is not available');
  });
}

/** The model's mesh made by the service from the specification, recorded as its source and tiled. */
async function makeMesh(store: Store, uid: string, modelId: string, given: Record<string, number>, reportBase: string) {
  const version = randomBytes(4).toString('hex');
  const path = `models-source/${modelId}/turbine/mesh-${version}.zip`;
  const made = await callService('/turbine', { spec: given, out: { path } });
  await store.records.update('models', modelId, cur => ({
    turbine: { ...(cur.turbine || {}), given, spec: made.spec, version },
    source: { path, fileName: 'turbine.zip', sizeMB: made.sizeMB ?? null },
    tiling: { ...(cur.tiling || {}), status: 'uploaded' },
  }));
  return startTiling(store, uid, '', modelId, { engine: 'auto' }, reportBase);
}

/** What each visit poses for itself; the rest of a specification is the turbine's. */
export const POSE_KEYS = ['yaw', 'azimuth', 'pitch'];
const sizesOf = (g: any) => Object.fromEntries(Object.entries(g || {}).filter(([k]) => !POSE_KEYS.includes(k)));
const poseOf = (g: any) => Object.fromEntries(Object.entries(g || {}).filter(([k, v]) => POSE_KEYS.includes(k) && v !== null && v !== undefined && v !== ''));
/** The inspection whose photos a turbine model (or visit) holds. */
export const visitProjectOf = (m: any): string | null => String(m?.cameras?.dataSet || '').split('/')[1] || m?.visitProject || null;

/** The turbine model a record belongs to (itself, or the one it is a visit of), and all its visits. */
export async function turbineFamily(store: Store, model: any): Promise<{ root: any, visits: any[] }> {
  const root = model?.visitOf ? await store.records.get('models', model.visitOf) : model;
  if (!root || root.deleted) { throw fail(404, 'The turbine model this visit belongs to is gone'); }
  const visits = (await store.records.list('models', { assetId: root.assetId })).filter((m: any) => !m.deleted && m.visitOf === root.id);
  return { root, visits };
}

/** The record an inspection's photos go on: the turbine model while it holds none or that inspection's, else that
 *  inspection's visit (made: the turbine as it is, posed when the photos are placed). */
async function visitFor(store: Store, uid: string, root: any, visits: any[], projectId: string): Promise<any> {
  const had = visitProjectOf(root);
  if (!had || had === projectId) { return root; }
  const v = visits.find(m => visitProjectOf(m) === projectId);
  if (v) { return v; }
  const id = randomBytes(10).toString('hex');
  const { fit, nudges, ...turbine } = root.turbine || {};
  const rec = { assetId: root.assetId, type: '3D', pipeline: 'v2', kind: 'turbine', title: root.title, upAxis: root.upAxis || TURBINE_UP_AXIS,
                tiling: { status: 'waiting' }, projectId: null, visitOf: root.id, visitProject: projectId, createdBy: uid, createdTime: new Date(),
                turbine, ...(root.source ? { source: root.source } : {}) };
  await store.records.create('models', id, rec);
  return { id, ...rec };
}

async function turbineModel(store: Store, uid: string, modelId: string, edit: boolean) {
  const model = modelId ? await store.records.get('models', modelId) : null;
  if (!model || model.deleted || model.kind !== 'turbine') { throw fail(404, 'Not found'); }
  const asset = await assetFor(store, model.assetId, uid, edit);
  return { model, asset };
}

/** A wind turbine's classes (the Wind pack's): those whose turbine is described in Details. */
export const TURBINE_CLASSES = ['wind-turbine', 'floating-wind-turbine'];

/** The asset's turbine model (not a visit), or null. */
export async function rootTurbineOf(store: Store, assetId: string): Promise<any | null> {
  const ms = (await store.records.list('models', { assetId })).filter((m: any) => !m.deleted && m.kind === 'turbine' && !m.visitOf);
  const t = (m: any) => String(m.createdTime?.$time || m.createdTime?.toISOString?.() || m.createdTime || '');
  return ms.sort((a: any, b: any) => t(a).localeCompare(t(b)))[0] || null;
}

/** The turbine as the asset's Details give it (falling back on its model's for turbines described before). */
export async function turbineOfAsset(store: Store, uid: string, assetId: string) {
  const asset = await assetFor(store, assetId, uid, false);
  const root = await rootTurbineOf(store, asset.id);
  const t = asset.turbine || {};
  const sizes = t.sizes || (root ? sizesOf(root.turbine?.given) : null);
  return { type: t.type || null, sizes: sizes && Object.keys(sizes).length ? sizes : null, tower: root?.turbine?.tower || t.tower || null,
           model: root ? { id: root.id, title: root.title || null, status: root.tiling?.status || null, error: root.tiling?.error || null } : null,
           modelsOn: (await modulesOfAsset(store, asset)).includes('model-3d') };
}

/** The turbine's facts kept on the asset, and its model made from them (or made again, or its tower set). */
export async function setTurbineOfAsset(store: Store, uid: string, assetId: string, b: any, reportBase: string) {
  const asset = await assetFor(store, assetId, uid, true);
  if (!TURBINE_CLASSES.includes(classOfAsset(asset) || '')) { throw fail(400, 'Only a wind turbine is described by its sizes'); }
  const sizes = sizesOf(plainSpec(sizesOf(b?.sizes)));
  const type = typeof b?.type === 'string' && b.type.trim() ? b.type.trim().slice(0, 80) : null;
  const tower = b?.tower && typeof b.tower === 'object' ? b.tower : null;
  if (tower && 'flanges' in tower) {
    const top = Number(sizes.hubHeight) || 0;
    const fl = Array.isArray(tower.flanges) ? tower.flanges.map(Number) : null;
    if (!fl || fl.length > 30 || !fl.every((h: number) => Number.isFinite(h) && h > 0 && (!top || h < top))) {
      throw fail(400, `Flanges: heights above the tower's foot${top ? `, under the hub's ${top} m` : ''}`);
    }
  }
  const cur = asset.turbine || {};
  await store.records.update('assets', asset.id, () => ({ turbine: { ...cur, type, sizes, ...(tower ? { tower } : {}), at: new Date(), by: uid } }));
  if (!(await modulesOfAsset(store, asset)).includes('model-3d')) { return { made: 'kept', modelId: null, tilingTask: null }; }
  let root = await rootTurbineOf(store, asset.id), made = 'same', tilingTask: string | null = null;
  if (!root) {
    const r = await newTurbineModel(store, uid, asset.id, { title: type ? `${type} from its sizes` : 'Turbine from its sizes', spec: sizes }, reportBase);
    root = await store.records.get('models', r.modelId); made = 'new'; tilingTask = r.tilingTask;
  } else {
    const had = sizesOf(root.turbine?.given);
    const differs = Object.keys({ ...had, ...sizes }).some(k => Number(had[k] ?? NaN) !== Number(sizes[k] ?? NaN));
    if (differs) {
      // the sizes replace the turbine's (one taken away goes back to the reference turbine's, made from the rest)
      const r = await changeTurbine(store, uid, root.id, { spec: sizes }, reportBase, true);
      made = 'changed'; tilingTask = r.tilingTask;
    }
  }
  if (tower) { await require('./tower-map').setTower(store, root, tower); }
  return { made, modelId: root.id, tilingTask };
}

/** A new turbine model of the asset. */
export async function newTurbineModel(store: Store, uid: string, assetId: string, b: any, reportBase: string) {
  const asset = await assetFor(store, assetId, uid, true);
  await needModule(store, asset, 'model-3d');
  const given = plainSpec(b?.spec);
  const lat = Number(b?.lat ?? asset.latitude), lon = Number(b?.lon ?? asset.longitude);
  const placed = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
  const id = randomBytes(10).toString('hex');
  await store.records.create('models', id, {
    assetId: asset.id, type: '3D', pipeline: 'v2', kind: 'turbine', title: String(b?.title || 'Turbine model').trim().slice(0, 200),
    upAxis: TURBINE_UP_AXIS, tiling: { status: 'waiting' }, projectId: null, createdBy: uid, createdTime: new Date(),
    turbine: { given, site: placed ? { lat, lon } : null },
  });
  try {
    const t = await makeMesh(store, uid, id, given, reportBase);
    return { modelId: id, tilingTask: t?.taskId ?? null };
  } catch (e) {
    await store.records.update('models', id, () => ({ deleted: true })).catch(() => null);
    throw e;
  }
}

/** Its specification changed: the sizes (and its place) for the turbine and all its visits, each made again in its own
 *  pose and tiled again; a pose (yaw, azimuth, pitch) for this record only. */
export async function changeTurbine(store: Store, uid: string, modelId: string, b: any, reportBase: string, replace = false) {
  const { model } = await turbineModel(store, uid, modelId, true);
  const { root, visits } = await turbineFamily(store, model);
  // the sizes that differ from the turbine's (the form sends them all), and a pose
  const had = (k: string) => root.turbine?.given?.[k] ?? root.turbine?.spec?.[k];
  const sizes = replace ? sizesOf(b?.spec)
    : Object.fromEntries(Object.entries(sizesOf(b?.spec)).filter(([k, v]) => v !== null && v !== '' && Number(v) !== Number(had(k))));
  const pose = poseOf(b?.spec);
  const base = replace ? sizes : sizesOf({ ...(root.turbine?.given || {}), ...sizes });
  plainSpec(base);                                    // checked before anything changes
  const site = b?.lat !== undefined && b?.lon !== undefined ? { lat: Number(b.lat), lon: Number(b.lon) } : null;
  if (site && !(Number.isFinite(site.lat) && Number.isFinite(site.lon) && Math.abs(site.lat) <= 90 && Math.abs(site.lon) <= 180)) {
    throw fail(400, 'The tower\'s place: a latitude and a longitude');
  }
  const all = replace || Object.keys(sizes).length > 0 || !!site;
  let tilingTask: string | null = null;
  for (const m of [root, ...visits]) {
    if (!all && m.id !== model.id) { continue; }
    if (site) { await store.records.update('models', m.id, cur => ({ turbine: { ...(cur.turbine || {}), site } })); }
    // its own pose: as it stands now (its fit), the one given for this record
    const given = plainSpec({ ...base, ...poseOf(m.turbine?.spec || m.turbine?.given), ...(m.id === model.id ? pose : {}) });
    const t = await makeMesh(store, uid, m.id, given, reportBase);
    if (m.id === model.id) { tilingTask = t?.taskId ?? null; }
    // its findings onto the model as it is now (model-findings.ts): quietly nothing without placed photos
    await require('./model-findings').startPlacing(store, uid, m.id, reportBase, true).catch((e: any) => console.warn('placing findings', e?.message));
  }
  return { modelId, tilingTask, visits: all ? visits.length : 0 };
}

function givenPose(b: any): Record<string, number> {
  const given: Record<string, number> = {};
  for (const k of ['yaw', 'azimuth']) {
    if (b?.[k] !== undefined && b[k] !== null && b[k] !== '') {
      const n = Number(b[k]);
      if (!Number.isFinite(n)) { throw fail(400, `${k} must be a number of degrees`); }
      given[k] = ((n % 360) + 360) % 360;
    }
  }
  return given;
}

/** A photogrammetry model's photos placed on the turbine through its cameras (T2): queued, on that inspection's visit. */
export async function alignTurbine(store: Store, uid: string, modelId: string, b: any, reportBase: string) {
  const { model: asked, asset } = await turbineModel(store, uid, modelId, true);
  const from = b?.from ? await store.records.get('models', String(b.from)) : null;
  if (!from || from.deleted || from.assetId !== asked.assetId) { throw fail(404, 'Which photogrammetry model (one of this asset\'s)'); }
  const r = from.reconstruction;
  if (r?.status !== 'ready' || !r.cameras?.path || !from.source?.path || !r.dataSet) {
    throw fail(400, 'That model wasn\'t built from photos here, or isn\'t ready yet');
  }
  const projectId = String(r.dataSet).split('/')[1];
  await projectFor(store, projectId, uid, false);
  const set = await store.dataSet(r.dataSet).catch(() => null);
  const { root, visits } = await turbineFamily(store, asked);
  const model = await visitFor(store, uid, root, visits, projectId);
  if (!model.turbine?.site) { throw fail(400, 'Where the turbine stands is needed first: the asset\'s coordinates, or the tower\'s place on the model'); }
  const given = givenPose(b);
  if (['queued', 'processing'].includes(model.cameras?.status)) { return { taskId: model.cameras.taskId, existing: true, modelId: model.id }; }
  const uploadId = randomBytes(6).toString('hex');
  const q = await enqueue(store, { type: 'place-turbine-photos', uid, orgId: orgOf(asset), assetId: model.assetId, projectId,
                                   subject: `models/${model.id}`, key: `turbine:${model.id}:${uploadId}`,
                                   title: `Photos onto ${model.title || 'a turbine model'} (from ${from.title || 'a photogrammetry model'})`, input: { modelId: model.id, reportBase } });
  await store.records.update('models', model.id, () => ({ cameras: { status: 'queued', kind: 'photogrammetry', uploadId, dataSet: r.dataSet,
    dataSetName: set?.name || r.dataSetName || null, given, align: { modelId: from.id, title: from.title || null, cameras: r.cameras.path, mesh: from.source.path },
    taskId: q.taskId, queuedAt: store.now(), requestedBy: uid, step: 'Waiting to start', error: null } }));
  return { taskId: q.taskId, position: q.position, modelId: model.id };
}

/** A data set's photos to be placed on it: queued. */
export async function placeTurbinePhotos(store: Store, uid: string, modelId: string, b: any, reportBase: string) {
  const { model: asked, asset } = await turbineModel(store, uid, modelId, true);
  const dataSet = String(b?.dataSet || '');
  const m = /^projects\/([^/]+)\/folders\/[^/]+$/.exec(dataSet);
  if (!m || dataSet.includes('..')) { throw fail(400, 'Which data set (its path)'); }
  const project = await projectFor(store, m[1], uid, false);
  if (project.assetId !== asked.assetId) { throw fail(400, 'The photos must be from an inspection of this asset'); }
  const set = await store.dataSet(dataSet).catch(() => null);
  if (!set) { throw fail(404, 'No such data set'); }
  // the inspection's visit of the turbine (made when it has none yet)
  const { root, visits } = await turbineFamily(store, asked);
  const model = await visitFor(store, uid, root, visits, project.id);
  if (!model.turbine?.site) { throw fail(400, 'Where the turbine stands is needed first: the asset\'s coordinates, or the tower\'s place on the model'); }
  const given = givenPose(b);
  if (['queued', 'processing'].includes(model.cameras?.status)) { return { taskId: model.cameras.taskId, existing: true, modelId: model.id }; }
  const uploadId = randomBytes(6).toString('hex');
  const q = await enqueue(store, { type: 'place-turbine-photos', uid, orgId: orgOf(asset), assetId: model.assetId, projectId: project.id,
                                   subject: `models/${model.id}`, key: `turbine:${model.id}:${uploadId}`,
                                   title: `Photos onto ${model.title || 'a turbine model'}`, input: { modelId: model.id, reportBase } });
  await store.records.update('models', model.id, () => ({ cameras: { status: 'queued', kind: 'drone', uploadId, dataSet, dataSetName: set.name || null,
    given, taskId: q.taskId, queuedAt: store.now(), requestedBy: uid, step: 'Waiting to start', error: null } }));
  return { taskId: q.taskId, position: q.position, modelId: model.id };
}

/** The captures nudged by hand on a check picture, for this data set. */
function nudgesOf(model: any, dataSet: any): { names: string[], yaw: number, pitch: number, dataSet: string }[] {
  return (model?.turbine?.nudges || []).filter((n: any) => n && n.dataSet === dataSet && Array.isArray(n.names));
}

const DEG = 180 / Math.PI;
/**
 * A capture nudged by hand (D3): on a check picture, the model's layer dragged onto the photo by (dx, dy), fractions of
 * the picture's width and height (right and down). The capture's gimbal reading is corrected by the angles that moves
 * the model by (its camera turned the other way), the turbine kept where it was, and the photos placed again.
 * { photo, dx, dy } | { photo, clear: true } (that capture's nudges taken off) | { clearAll: true }.
 */
export async function nudgeCapture(store: Store, uid: string, modelId: string, b: any, reportBase: string) {
  const { model, asset } = await turbineModel(store, uid, modelId, true);
  const fit = model.turbine?.fit, c = model.cameras || {};
  if (['queued', 'processing'].includes(c.status)) { throw fail(409, 'The photos are being placed: wait for it to finish'); }
  if (!fit?.fitPath || c.status !== 'ready') { throw fail(400, 'Place a data set\'s photos on the model first'); }
  const ds = fit.dataSet || c.dataSet;
  let nudges = (model.turbine?.nudges || []).filter((n: any) => n?.dataSet === ds);
  let show: string[] = [];
  if (b?.clearAll === true) {
    nudges = [];
  } else {
    const name = String(b?.photo || '');
    const k = (fit.checks || []).find((x: any) => x.name === name);
    if (!k || !(Number(k.fx) > 0) || !(Number(k.width) > 0)) { throw fail(400, 'Which check picture (one drawn since nudging was added: place the photos again)'); }
    const doc = JSON.parse((await readFile(fit.fitPath)).toString('utf8'));
    const me = (doc.photos || []).find((p: any) => p.name === name);
    const names = me && me.capture !== undefined ? (doc.photos || []).filter((p: any) => p.capture === me.capture).map((p: any) => String(p.name)) : [name];
    const same = (n: any) => n.names.includes(name);
    if (b?.clear === true) {
      nudges = nudges.filter((n: any) => !same(n));
    } else {
      const dx = Number(b?.dx), dy = Number(b?.dy);
      if (![dx, dy].every(Number.isFinite) || Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) { throw fail(400, 'How far the model was moved: dx, dy, up to half the picture'); }
      const yaw = -Math.atan(dx * k.width / k.fx) * DEG, pitch = Math.atan(dy * k.height / k.fx) * DEG;
      const had = nudges.find(same);
      const next = { names, dataSet: ds, yaw: Math.round(((had?.yaw || 0) + yaw) * 1000) / 1000, pitch: Math.round(((had?.pitch || 0) + pitch) * 1000) / 1000, by: uid, at: store.now() };
      nudges = [...nudges.filter((n: any) => !same(n)), next];
    }
    show = [name];
  }
  const others = (model.turbine?.nudges || []).filter((n: any) => n?.dataSet !== ds);
  const uploadId = randomBytes(6).toString('hex');
  const projectId = String(ds).split('/')[1];
  const q = await enqueue(store, { type: 'place-turbine-photos', uid, orgId: orgOf(asset), assetId: model.assetId, projectId,
                                   subject: `models/${modelId}`, key: `turbine:${modelId}:${uploadId}`,
                                   title: `Photos onto ${model.title || 'a turbine model'} (nudged)`, input: { modelId, reportBase } });
  await store.records.update('models', modelId, cur => ({
    turbine: { ...(cur.turbine || {}), nudges: [...others, ...nudges] },
    cameras: { ...(cur.cameras || {}), status: 'queued', uploadId, taskId: q.taskId, queuedAt: store.now(), requestedBy: uid, step: 'Waiting to start', error: null,
               keep: { pose: fit.pose, corrections: fit.site }, show },
  }));
  return { taskId: q.taskId, position: q.position, nudges: nudges.length };
}

/** The queue's run: the job handed to the service, held until it reports; then the model made again in the pose
 *  found, tiled, and the findings placed. */
export async function runTurbinePhotos(store: Store, uid: string, input: any, ctx: WorkContext) {
  const modelId = String(input?.modelId || '');
  const { model } = await turbineModel(store, uid, modelId, true);
  const c = model.cameras || {};
  const projectId = String(c.dataSet || '').split('/')[1];
  const photos = await photosOf(store, projectId, c.dataSet);
  if (photos.length < 3) { throw fail(422, 'The data set has fewer than 3 photos'); }
  const jobId = randomBytes(6).toString('hex'), token = randomBytes(24).toString('hex');
  await store.records.update('models', modelId, cur => ({ cameras: { ...(cur.cameras || {}), status: 'queued', jobId, taskId: ctx.item.id, error: null,
    reportHash: sha256(token), step: 'Sent to the photogrammetry service' } }));
  await callService('/turbine-photos', {
    jobId, modelId, photos: photos.map(p => ({ path: p.path, name: p.name, ...(p.mediumPath ? { medium: p.mediumPath } : {}) })),
    spec: model.turbine?.given || {}, site: model.turbine.site, given: c.given || {},
    // captures nudged by hand (D3): their gimbal corrected; a nudge keeps the turbine where it was
    nudges: nudgesOf(model, c.dataSet).map(n => ({ names: n.names, yaw: n.yaw, pitch: n.pitch })),
    ...(c.keep ? { keep: c.keep } : {}), ...(c.show ? { show: c.show } : {}),
    // from a photogrammetry model of the flight (T2): its cameras and mesh, not the drone's records
    ...(c.align ? { align: { cameras: c.align.cameras, mesh: c.align.mesh } } : {}),
    out: { prefix: `models-source/${modelId}/cameras` },
    report: { url: `${input.reportBase}/v1/models/${encodeURIComponent(modelId)}/turbine/photos/report`, token },
  });
  await ctx.progress('Reading the photos\' positions');
  for (;;) {
    ctx.check();
    await new Promise(res => setTimeout(res, 2000));
    const cur = await store.records.get('models', modelId);
    if (!cur || cur.cameras?.jobId !== jobId) { return { replaced: true }; }
    if (cur.cameras.status === 'ready') {
      // the pose found: the model made again in it (its cameras are in the turbine's frame, which doesn't move)
      const pose = cur.turbine?.fit?.pose || {};
      const given = { ...(cur.turbine?.given || {}), ...pose };
      // a nudge keeps the turbine where it was: the model stands as it is
      const t = cur.cameras.keep ? null : await makeMesh(store, uid, modelId, plainSpec(given), input.reportBase);
      await require('./model-findings').startPlacing(store, uid, modelId, input.reportBase, true).catch((e: any) => console.warn('placing findings', e?.message));
      return { status: 'ready', photos: cur.cameras.count, onModel: cur.turbine?.fit?.quality?.onModel ?? null, tilingTask: t?.taskId ?? null };
    }
    if (cur.cameras.status === 'failed') { throw fail(422, cur.cameras.error || 'The photos could not be placed'); }
    await ctx.progress(cur.cameras.step || 'Placing the photos');
  }
}

const num = (v: any) => Number.isFinite(Number(v)) ? Number(v) : null;
const round = (v: any, d = 3) => num(v) === null ? null : Math.round(Number(v) * 10 ** d) / 10 ** d;

/** The service's report: written when the token is the job's and the job is still the model's. */
/**
 * A photogrammetry model without GPS stands any which way in its own frame; the turbine fitted through its cameras
 * (T2) knows which way is up there: the turbine's z axis (fit frame.fromModel maps the model's frame into the
 * turbine's, a similarity, so the model's direction onto z is its third row). Kept on that model as `level` {up: the
 * direction in the viewer's frame of its tiles (model-findings.ts viewerFrame), from: the turbine (visit) model, at}:
 * the 3D view turns it upright (dd-model-viewer level). None when its tiles' frame isn't known.
 */
export async function levelFromFit(store: Store, photoModelId: string, turbineModelId: string, fitPath: string): Promise<number[] | null> {
  const model = await store.records.get('models', photoModelId);
  const toViewer = model && !model.deleted ? require('./model-findings').viewerFrame(model) : null;
  if (!toViewer) { return null; }
  const M = JSON.parse((await readFile(fitPath)).toString('utf8'))?.frame?.fromModel;
  if (!Array.isArray(M) || M.length < 3 || !M[2].slice(0, 3).every((v: any) => Number.isFinite(Number(v)))) { return null; }
  const z = M[2].slice(0, 3).map(Number), n = Math.hypot(z[0], z[1], z[2]);
  if (!(n > 0)) { return null; }
  const up = toViewer(z.map((v: number) => v / n)).map((v: number) => Math.round(v * 1e6) / 1e6);
  await store.records.update('models', photoModelId, () => ({ level: { up, from: turbineModelId, at: store.now() } }));
  return up;
}

export async function reportTurbinePhotos(store: Store, modelId: string, b: any): Promise<boolean> {
  const status = String(b?.status || '');
  if (!STATUSES.includes(status) || typeof b?.jobId !== 'string' || typeof b?.token !== 'string') { throw fail(400, 'A job, its token and a status are required'); }
  const prefix = `models-source/${modelId}/cameras/`;
  const inside = (p: any) => typeof p === 'string' && p.startsWith(prefix) && !p.includes('..');
  let taken = false;
  await store.records.update('models', modelId, cur => {
    const c = cur?.cameras;
    if (!c || c.jobId !== b.jobId || !c.reportHash || c.reportHash !== sha256(b.token)) { return null; }
    taken = true;
    const next: any = { ...c, status };
    if (status === 'processing') {
      if (typeof b.step === 'string') { next.step = b.step.slice(0, 120); }
      return { cameras: next };
    }
    next.finishedAt = store.now(); next.reportHash = null; next.step = null;
    if (status === 'failed') { next.error = String(b.error || 'The photos could not be placed').slice(0, 300); return { cameras: next }; }
    if (b.path !== `${prefix}cameras.json` || !inside(b.fitPath)) { next.status = 'failed'; next.error = 'The service reported a file outside the model'; return { cameras: next }; }
    const notes = (Array.isArray(b.notes) ? b.notes : []).slice(0, 10).map((n: any) => String(n).slice(0, 300));
    const q = b.quality || {};
    const quality = { photos: num(q.photos), onModel: num(q.onModel), medianMissDeg: num(q.medianMissDeg), withRange: num(q.withRange),
                      rangeOffM: num(q.rangeOffM), ...(num(q.scale) ? { scale: num(q.scale) } : {}), byPart: Object.fromEntries(Object.entries(q.byPart || {}).filter(([k]) => /^(A|B|C|tower|nacelle)$/.test(k))
                        .map(([k, v]) => [k, num(v) || 0])) };
    Object.assign(next, { path: b.path, count: num(b.count) || 0, frame: { crs: null, offset: [0, 0, 0] }, notes, error: null,
      summary: { software: c.align ? 'Photogrammetry' : 'Drone', format: c.align ? 'opensfm' : 'drone-exif', matched: num(b.count) || 0, photos: (num(b.count) || 0) + (num(b.missing) || 0) } });
    const s = b.spec || {}, site = b.site || {};
    const fit = {
      at: store.now(), dataSet: c.dataSet, quality, notes, fitPath: b.fitPath,
      pose: { yaw: round(s.yaw, 2), azimuth: round(s.azimuth, 2) },
      site: { east: round(site.east), north: round(site.north), up: round(site.up), yawBias: round(site.yawBias),
              ...(num(site.scale) ? { scale: round(site.scale, 5) } : {}) },
      ...(c.align ? { from: { modelId: c.align.modelId, title: c.align.title || null } } : {}),
      checks: (Array.isArray(b.checks) ? b.checks : []).filter((k: any) => inside(k?.path)).slice(0, 12)
        .map((k: any) => ({ name: String(k.name || '').slice(0, 200), part: String(k.part || '').slice(0, 20), path: k.path,
          ...(inside(k.model) ? { model: k.model } : {}), width: num(k.width), height: num(k.height), fx: num(k.fx), capture: num(k.capture) })),
    };
    return { cameras: next, turbine: { ...(cur.turbine || {}), fit } };
  });
  if (taken && b.status === 'ready') {
    // fitted through a photogrammetry model's cameras: that model levelled from the fit
    const cur = await store.records.get('models', modelId);
    const from = cur?.turbine?.fit?.from?.modelId, fitPath = cur?.turbine?.fit?.fitPath;
    if (from && fitPath) { await levelFromFit(store, from, modelId, fitPath).catch((e: any) => console.warn('level from fit', e?.message || e)); }
  }
  return taken;
}


/** The 4 x 4 inverse of a similarity (scale, rotation, shift): rows. */
function invertSimilarity(M: number[][]): number[][] {
  const A = [0, 1, 2].map(i => M[i].slice(0, 3)), t = [0, 1, 2].map(i => M[i][3]);
  const s2 = A[0][0] ** 2 + A[1][0] ** 2 + A[2][0] ** 2;                 // the scale squared (a column's length)
  const B = [0, 1, 2].map(i => [0, 1, 2].map(j => A[j][i] / s2));        // A⁻¹ = Aᵀ / s²
  const u = [0, 1, 2].map(i => -(B[i][0] * t[0] + B[i][1] * t[1] + B[i][2] * t[2]));
  return [[...B[0], u[0]], [...B[1], u[1]], [...B[2], u[2]], [0, 0, 0, 1]];
}

/** An OBJ's triangles (polygons fanned): its vertices (x, y, z) and the corners' indexes. */
export function objTriangles(text: string): { v: number[], f: number[] } {
  const v: number[] = [], f: number[] = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('v ')) {
      const p = line.trim().split(/\s+/);
      v.push(Number(p[1]), Number(p[2]), Number(p[3]));
    } else if (line.startsWith('f ')) {
      const n = v.length / 3;
      const ix = line.trim().split(/\s+/).slice(1).map(c => { const k = parseInt(c, 10); return k < 0 ? n + k : k - 1; });
      for (let k = 1; k + 1 < ix.length; k++) { f.push(ix[0], ix[k], ix[k + 1]); }
    }
  }
  return { v, f };
}

/** A photogrammetry model: the turbine fitted through it, in its frame, to draw over it. */
export async function turbineOverlay(store: Store, uid: string, modelId: string) {
  const model = await store.records.get('models', modelId);
  if (!model || model.deleted) { throw fail(404, 'Not found'); }
  await assetFor(store, model.assetId, uid, false);
  const fitted = (await store.records.list('models', { assetId: model.assetId }))
    .filter((m: any) => !m.deleted && m.kind === 'turbine' && m.turbine?.fit?.from?.modelId === modelId && m.turbine.fit.fitPath && m.source?.path)
    .sort((a: any, b: any) => String(b.turbine.fit.at?.$time || b.turbine.fit.at || '').localeCompare(String(a.turbine.fit.at?.$time || a.turbine.fit.at || '')));
  const t = fitted[0];
  if (!t) { throw fail(404, 'No turbine model has been fitted to this one'); }
  const fit = JSON.parse((await readFile(t.turbine.fit.fitPath)).toString('utf8'));
  const M = fit?.frame?.fromModel;
  if (!Array.isArray(M) || M.length !== 4) { throw fail(409, 'Place the photos through this model again to show the turbine over it'); }
  const Minv = invertSimilarity(M);
  // the viewer shows a model in the frame its tiling made (as its findings are: model-findings.ts)
  const toViewer = require('./model-findings').viewerFrame(model);
  if (!toViewer) { throw fail(409, 'The turbine can be drawn only over a model tiled from its mesh (obj2tiles)'); }
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(await readFile(t.source.path));
  const objName = Object.keys(zip.files).find((n: string) => n.toLowerCase().endsWith('.obj'));
  if (!objName) { throw fail(409, 'The turbine model has no mesh'); }
  const { v, f } = objTriangles(await zip.file(objName).async('string'));
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i += 3) {
    const p = [0, 1, 2].map(r => Minv[r][0] * v[i] + Minv[r][1] * v[i + 1] + Minv[r][2] * v[i + 2] + Minv[r][3]);
    out.set(toViewer(p), i);
  }
  return { visitId: t.id, title: t.title || 'Turbine model', projectId: t.visitProject || t.projectId || null,
           positions: Buffer.from(out.buffer).toString('base64'), indices: Buffer.from(new Uint32Array(f).buffer).toString('base64'),
           triangles: f.length / 3 };
}

export function turbineReportRoute(store: Store): Router {
  const r = Router();
  r.post('/v1/models/:id/turbine/photos/report', handler(async (req, res) => {
    if (!(await reportTurbinePhotos(store, req.params.id, req.body || {}))) { throw fail(403, 'Not this job'); }
    res.json({ ok: true });
  }));
  return r;
}

export function turbineRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/assets/:id/turbine', handler(async (req: any, res) => { res.json(await turbineOfAsset(store, res.locals.uid, req.params.id)); }));
  r.put('/v1/assets/:id/turbine', handler(async (req: any, res) => { res.json(await setTurbineOfAsset(store, res.locals.uid, req.params.id, req.body || {}, apiBase(req))); }));
  r.post('/v1/assets/:id/turbine-models', handler(async (req: any, res) => { res.json(await newTurbineModel(store, res.locals.uid, req.params.id, req.body || {}, apiBase(req))); }));
  r.patch('/v1/models/:id/turbine', handler(async (req: any, res) => { res.json(await changeTurbine(store, res.locals.uid, req.params.id, req.body || {}, apiBase(req))); }));
  r.post('/v1/models/:id/turbine/photos', handler(async (req: any, res) => { res.json(await placeTurbinePhotos(store, res.locals.uid, req.params.id, req.body || {}, apiBase(req))); }));
  r.post('/v1/models/:id/turbine/align', handler(async (req: any, res) => { res.json(await alignTurbine(store, res.locals.uid, req.params.id, req.body || {}, apiBase(req))); }));
  r.post('/v1/models/:id/turbine/nudge', handler(async (req: any, res) => { res.json(await nudgeCapture(store, res.locals.uid, req.params.id, req.body || {}, apiBase(req))); }));
  r.get('/v1/models/:id/turbine-overlay', handler(async (req: any, res) => {
    res.json(await turbineOverlay(store, res.locals.uid, req.params.id));
  }));
  r.get('/v1/models/:id/turbine/checks', handler(async (req: any, res) => {
    const { model } = await turbineModel(store, res.locals.uid, req.params.id, false);
    const ds = model.turbine?.fit?.dataSet || model.cameras?.dataSet;
    // the checks are drawn on the photos of an inspection's data set: its people only (as the asset's other reads)
    if (ds && (await inspectionAccess(store, res.locals.uid)(String(ds).split('/')[1])) !== 'all') { res.json({ checks: [] }); return; }
    const checks = model.turbine?.fit?.checks || [];
    // for nudging (D3): the model alone on a clear layer, over the photo's own medium copy
    const photos = checks.some((k: any) => k.model) && ds ? await photosOf(store, String(ds).split('/')[1], ds).catch(() => []) : [];
    const mediumOf = new Map(photos.map(p => [p.name, p.mediumPath || p.path] as [string, string]));
    const nudged = new Set(nudgesOf(model, ds).flatMap(n => n.names));
    res.json({ checks: await Promise.all(checks.map(async (k: any) => ({ name: k.name, part: k.part, url: await readLink(k.path, 3600),
      ...(k.model && mediumOf.has(k.name) ? { layer: await readLink(k.model, 3600), photo: await readLink(mediumOf.get(k.name)!, 3600),
          width: k.width, height: k.height, fx: k.fx } : {}), nudged: nudged.has(k.name) }))),
      nudges: nudgesOf(model, ds).length });
  }));
  return r;
}
