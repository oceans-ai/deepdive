/**
 * An offshore wind turbine's substructure and its subsea map (step D7; ../subsea.ts, ../subsea-map.ts).
 *
 *   GET /v1/assets/:id/substructure   { foundation, offshore, substructure }: those who can see the asset
 *   PUT /v1/assets/:id/substructure   { interface, tpBottom?, seabed, diameter, datum, boatLanding?, jTubes, anodes }:
 *       the asset's editors, an offshore turbine on a monopile, gravity base, suction bucket or tripod (a jacket
 *       foundation is described as a jacket: api/jacket-map.ts)
 *   GET /v1/assets/:id/subsea-map?inspection=<id>   the map (SVG) and its findings; for an offshore turbine only (one
 *       not offshore is refused); none drawn while its substructure isn't described
 *
 * Where a finding is: its Water depth or elevation, and its Clock position (12 o'clock north). Findings with no
 * elevation are not on this map (the tower's, the blades'...).
 */
import { findingFilter } from './client-view';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { handler } from './http';
import { assetFor, projectFor } from './guards';
import { liveFindings } from './templates';
import { Substructure, bearingOfClock, foundationOf, isOffshoreTurbine, substructureOf } from '../subsea';
import { SubseaItem, subseaMapSvg } from '../subsea-map';

const fail = (status: number, message: string) => new AccessError(status, message);
const num = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const MONOPILE_LIKE = ['monopile', 'gravity-base', 'suction-bucket', 'tripod'];

export interface SubseaMap {
  foundation: string, substructure: Substructure, items: (SubseaItem & { defectClass: string, severityLabel: string, evidenceId: string | null })[],
}

/** The map's data for an inspection of an offshore turbine (access checked by the caller); null when not one or not described. */
export async function subseaMapFor(store: Store, project: any, test: ((f: any) => boolean) | null = null): Promise<SubseaMap | null> {
  const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
  const foundation = foundationOf(asset);
  if (!isOffshoreTurbine(asset) || !MONOPILE_LIKE.includes(foundation) || !asset?.substructure) { return null; }
  const items: SubseaMap['items'] = [];
  for (const { f, ref } of liveFindings(await store.listFindings({ projectId: project.id }).catch(() => [])).filter(x => !test || test(x.f))) {
    const v = f.values || {}, e = num(v.elevation);
    if (e === null) { continue; }
    items.push({ id: f.id, ref, elevation: e, bearing: bearingOfClock(v.clockPosition), severity: typeof f.severity === 'number' ? f.severity : null,
                 label: f.defectClass || f.classKey || '', defectClass: f.defectClass || f.classKey || '', severityLabel: f.severityLabel || '', evidenceId: f.evidenceId || null });
  }
  return { foundation, substructure: asset.substructure, items };
}

export function subseaMapNote(m: SubseaMap): string {
  const no = m.items.filter(i => i.bearing === null).length;
  return [`Elevations in metres to ${m.substructure.datum}; clock positions with 12 o'clock north.`,
          ...(no ? [`${no} finding${no === 1 ? '' : 's'} without a clock position (at the right).`] : [])].join(' ');
}

export function subseaRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/assets/:id/substructure', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    res.json({ foundation: foundationOf(asset), offshore: isOffshoreTurbine(asset), substructure: asset.substructure || null });
  }));
  r.put('/v1/assets/:id/substructure', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, true);
    if (!isOffshoreTurbine(asset)) { throw fail(400, 'Not an offshore wind turbine: set its foundation in its details first'); }
    if (!MONOPILE_LIKE.includes(foundationOf(asset))) { throw fail(400, foundationOf(asset) === 'jacket' ? 'A jacket foundation is described as a jacket (Details › Jacket)' : 'A floating turbine\'s moorings are not mapped yet'); }
    let s: Substructure;
    try { s = substructureOf(req.body || {}); } catch (e: any) { throw fail(400, e.message); }
    await store.records.update('assets', asset.id, () => ({ substructure: s }));
    res.json({ ok: true, substructure: s });
  }));
  r.get('/v1/assets/:id/subsea-map', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    if (!isOffshoreTurbine(asset)) { throw fail(400, 'Not an offshore wind turbine'); }
    const inspection = String(req.query.inspection || '');
    if (!inspection) { throw fail(400, 'Which inspection'); }
    const project = await projectFor(store, inspection, res.locals.uid, false);
    if (project.assetId !== asset.id) { throw fail(400, 'That inspection is of another asset'); }
    const m = await subseaMapFor(store, project, await findingFilter(store, res.locals.uid, project));
    if (!m) { res.json({ foundation: foundationOf(asset), substructure: asset.substructure || null, items: [], svg: null }); return; }
    res.json({ ...m, svg: subseaMapSvg(m.substructure, m.foundation, m.items, { note: subseaMapNote(m) }) });
  }));
  return r;
}
