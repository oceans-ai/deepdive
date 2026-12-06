/**
 * The nacelle map of an inspection of a wind turbine (step D5; the drawing: ../nacelle-map.ts).
 *
 *   GET /v1/assets/:id/nacelle-map?inspection=<id>   the map (SVG) and its findings: those who can see the asset and the
 *       inspection
 *
 * Where a finding is on the nacelle, the first known of:
 *   1. its place on the turbine's 3D model (findings_place.py `where`, part 'nacelle': its face and place on it; part
 *      'hub': the spinner, by its nearest blade root);
 *   2. its measurement Where on the nacelle (given, or written from the model).
 */
import { findingFilter } from './client-view';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { handler } from './http';
import { assetFor, projectFor } from './guards';
import { readFile } from './files';
import { liveFindings } from './templates';
import { NACELLE_INSIDE, NACELLE_OUTSIDE } from '../packs';
import { NacelleItem, NacelleSpec, nacelleMapSvg, nacelleOf } from '../nacelle-map';

const fail = (status: number, message: string) => new AccessError(status, message);
const num = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const stamp = (v: any) => +new Date(v?.$time || (typeof v?.toDate === 'function' ? v.toDate() : v) || 0) || 0;
const PLACES = new Set([...NACELLE_OUTSIDE, ...NACELLE_INSIDE]);

export interface NacelleMap {
  nacelle: NacelleSpec, nacelleFrom: 'model' | 'reference', modelId: string | null,
  items: (NacelleItem & { defectClass: string, severityLabel: string, evidenceId: string | null })[],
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

export async function nacelleMapFor(store: Store, project: any, test: ((f: any) => boolean) | null = null): Promise<NacelleMap> {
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
  const items: NacelleMap['items'] = [];
  for (const { f, ref } of liveFindings(await store.listFindings({ projectId: project.id }).catch(() => [])).filter(x => !test || test(x.f))) {
    const base = { id: f.id, ref, severity: typeof f.severity === 'number' ? f.severity : null, label: f.defectClass || f.classKey || '',
                   defectClass: f.defectClass || f.classKey || '', severityLabel: f.severityLabel || '', evidenceId: f.evidenceId || null };
    const w = where.get(f.id);
    const v = f.values || {};
    const given = typeof v.nacelleLocation === 'string' && PLACES.has(v.nacelleLocation) && f.valuesFrom?.nacelleLocation !== 'model' ? v.nacelleLocation : null;
    if ((w?.part === 'nacelle' || w?.part === 'hub') && PLACES.has(w.zone) && !given) {
      items.push({ ...base, location: w.zone, alongM: num(w.alongM), acrossM: num(w.acrossM), upM: num(w.upM), nearBlade: w.nearBlade || null, source: 'model' });
      continue;
    }
    if (given || (typeof v.nacelleLocation === 'string' && PLACES.has(v.nacelleLocation))) {
      const from = f.valuesFrom?.nacelleLocation;
      items.push({ ...base, location: v.nacelleLocation, source: from === 'model' ? 'model' : from === 'photo' ? 'photo' : 'given' });
    }
  }
  return model ? { nacelle: nacelleOf(model.turbine.spec), nacelleFrom: 'model', modelId: model.id, items }
               : { nacelle: nacelleOf({}), nacelleFrom: 'reference', modelId: null, items };
}

export function nacelleMapNote(m: NacelleMap): string {
  return m.nacelleFrom === 'model' ? 'Nacelle to the turbine model\'s sizes. Left and right as seen from behind the nacelle, looking towards the hub.'
    : 'The nacelle\'s sizes are not known: a reference turbine\'s. Left and right as seen from behind the nacelle, looking towards the hub.';
}

export function nacelleMapRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/assets/:id/nacelle-map', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    const inspection = String(req.query.inspection || '');
    if (!inspection) { throw fail(400, 'Which inspection'); }
    const project = await projectFor(store, inspection, res.locals.uid, false);
    if (project.assetId !== asset.id) { throw fail(400, 'That inspection is of another asset'); }
    const m = await nacelleMapFor(store, project, await findingFilter(store, res.locals.uid, project));
    res.json({ ...m, svg: nacelleMapSvg(m.nacelle, m.items, { note: nacelleMapNote(m) }) });
  }));
  return r;
}
