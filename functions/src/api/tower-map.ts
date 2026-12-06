/**
 * The tower map of an inspection of a wind turbine (step D4; the drawing: ../tower-map.ts).
 *
 *   GET   /v1/assets/:id/tower-map?inspection=<id>   the map (SVG) and its findings: those who can see the asset and
 *         the inspection
 *   PATCH /v1/models/:id/turbine/tower   { flanges?: [m], doorBearing?: ° | null }   the tower's flanges (heights of the
 *         joints between its sections) and the way its door faces: the asset's editors. Kept on the turbine model
 *         (turbine.tower), drawn on the map
 *
 * Where a finding is on the tower, the first known of:
 *   1. its place on the turbine's 3D model (findings_place.py `where`, part 'tower'): height, bearing, how far it runs;
 *   2. its measurements Height on tower and Faces (given, or written from the model or from where its photo looks).
 */
import { findingFilter } from './client-view';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { handler } from './http';
import { assetFor, projectFor } from './guards';
import { readFile } from './files';
import { liveFindings } from './templates';
import { TowerItem, TowerSpec, towerFromHeight, towerMapSvg, towerOf } from '../tower-map';

const fail = (status: number, message: string) => new AccessError(status, message);
const num = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const stamp = (v: any) => +new Date(v?.$time || (typeof v?.toDate === 'function' ? v.toDate() : v) || 0) || 0;

export interface TowerMap {
  tower: TowerSpec, towerFrom: 'model' | 'reference', modelId: string | null,
  items: (TowerItem & { defectClass: string, severityLabel: string, evidenceId: string | null })[],
}

const docs = new Map<string, Promise<any[]>>();
function placementsOf(path: string, at: string): Promise<any[]> {
  const key = `${path}|${at}`;
  if (!docs.has(key)) {
    if (docs.size > 100) { docs.clear(); }
    docs.set(key, readFile(path).then(b => JSON.parse(b.toString('utf8')).placed || []).catch(e => { docs.delete(key); throw e; }));
  }
  return docs.get(key)!;
}

export async function towerMapFor(store: Store, project: any, test: ((f: any) => boolean) | null = null): Promise<TowerMap> {
  const models = (await store.records.list('models', { assetId: project.assetId })).filter(m => !m.deleted && m.kind === 'turbine' && m.turbine?.spec);
  const ofThis = (m: any) => String(m.cameras?.dataSet || '').split('/')[1] === project.id;
  models.sort((a, b) => Number(ofThis(b)) - Number(ofThis(a)) || Number(!!a.visitOf) - Number(!!b.visitOf) || stamp(b.createdTime) - stamp(a.createdTime));
  const model = models[0] || null;
  const where = new Map<string, any>();
  for (const m of models.filter(ofThis)) {
    const r = m.findings3d;
    if (r?.status !== 'ready' || !r.path) { continue; }
    for (const p of await placementsOf(r.path, String(stamp(r.finishedAt))).catch(() => [])) {
      if (p?.where && !where.has(String(p.id))) { where.set(String(p.id), p.where); }
    }
  }
  const items: TowerMap['items'] = [];
  for (const { f, ref } of liveFindings(await store.listFindings({ projectId: project.id }).catch(() => [])).filter(x => !test || test(x.f))) {
    const base = { id: f.id, ref, severity: typeof f.severity === 'number' ? f.severity : null, label: f.defectClass || f.classKey || '',
                   defectClass: f.defectClass || f.classKey || '', severityLabel: f.severityLabel || '', evidenceId: f.evidenceId || null };
    const w = where.get(f.id);
    if (w?.part === 'tower' && num(w.heightM) !== null) {
      items.push({ ...base, heightM: Number(w.heightM), bearing: num(w.bearing), source: 'model',
                   spanM: Array.isArray(w.spanM) && w.spanM.length === 2 ? [Number(w.spanM[0]), Number(w.spanM[1])] : null });
      continue;
    }
    if (w?.part && w.part !== 'tower') { continue; }
    const v = f.values || {}, h = num(v.towerHeight);
    if (h === null) { continue; }
    const from = f.valuesFrom?.towerHeight;
    items.push({ ...base, heightM: h, bearing: num(v.towerFacing), spanM: null, source: from === 'model' ? 'model' : from === 'photo' ? 'photo' : 'given' });
  }
  let tower: TowerSpec, towerFrom: TowerMap['towerFrom'];
  if (model) { tower = towerOf(model.turbine.spec, model.turbine.tower || {}); towerFrom = 'model'; } else {
    const far = Math.max(0, ...items.map(i => i.heightM));
    tower = towerFromHeight(far > 0 ? Math.ceil(far * 1.15 / 10) * 10 : 80); towerFrom = 'reference';
  }
  return { tower, towerFrom, modelId: model?.id || null, items };
}

export function towerMapNote(m: TowerMap): string {
  const parts = [m.towerFrom === 'model' ? `Tower ${Math.round(m.tower.height * 10) / 10} m, from the turbine's model.`
    : 'The tower\'s height is not known: drawn to the highest finding.'];
  if (m.towerFrom === 'model' && !m.tower.flanges.length) { parts.push('Its flanges are not given.'); }
  const unknown = m.items.filter(i => i.bearing === null).length;
  if (unknown) { parts.push(`${unknown} finding${unknown === 1 ? '' : 's'} without the way it faces (at the right).`); }
  return parts.join(' ');
}

/** The tower's flanges and door changed ({ flanges?, doorBearing? }), checked against its height: the turbine's, so the
 *  same on all its visits (turbine-models.ts). The caller checks the right to change the asset. */
export async function setTower(store: Store, model: any, b: any): Promise<any> {
  const cur = model.turbine?.tower || {};
  const height = towerOf(model.turbine?.spec || {}).height;
  const next: any = { ...cur };
  if ('flanges' in b) {
    const fl = Array.isArray(b.flanges) ? b.flanges.map(Number) : null;
    if (!fl || fl.length > 30 || !fl.every((h: number) => Number.isFinite(h) && h > 0 && h < height)) { throw fail(400, `Flanges: heights above the foot, between 0 and ${Math.round(height * 10) / 10} m`); }
    next.flanges = [...new Set(fl.map((h: number) => Math.round(h * 100) / 100))].sort((x: any, y: any) => x - y);
  }
  if ('doorBearing' in b) {
    const d = b.doorBearing === null || b.doorBearing === '' ? null : Number(b.doorBearing);
    if (d !== null && (!Number.isFinite(d) || d < 0 || d > 360)) { throw fail(400, 'The door: a bearing from 0 to 360°'); }
    next.doorBearing = d === null ? null : d % 360;
  }
  const { root, visits } = await require('./turbine-models').turbineFamily(store, model);
  for (const m of [root, ...visits]) {
    await store.records.update('models', m.id, c => ({ turbine: { ...(c.turbine || {}), tower: next } }));
  }
  return next;
}

export function towerMapRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/assets/:id/tower-map', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    const inspection = String(req.query.inspection || '');
    if (!inspection) { throw fail(400, 'Which inspection'); }
    const project = await projectFor(store, inspection, res.locals.uid, false);
    if (project.assetId !== asset.id) { throw fail(400, 'That inspection is of another asset'); }
    const m = await towerMapFor(store, project, await findingFilter(store, res.locals.uid, project));
    res.json({ ...m, svg: towerMapSvg(m.tower, m.items, { note: towerMapNote(m) }) });
  }));
  r.patch('/v1/models/:id/turbine/tower', handler(async (req: any, res) => {
    const model = await store.records.get('models', req.params.id);
    if (!model || model.deleted || model.kind !== 'turbine') { throw fail(404, 'No such turbine model'); }
    await assetFor(store, model.assetId, res.locals.uid, true);
    res.json({ ok: true, tower: await setTower(store, model, req.body || {}) });
  }));
  return r;
}
