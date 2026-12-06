/**
 * A jacket's structure and its map (step D6; ../jacket.ts, ../jacket-map.ts).
 *
 *   GET   /v1/assets/:id/jacket          { jacket, members: [names] }: those who can see the asset
 *   PUT   /v1/assets/:id/jacket          { legs, levels: [{name, elevation}], seabed, datum, topSpacing, bottomSpacing,
 *                                        bracing }: the asset's editors; kept on the asset (`jacket`)
 *   GET   /v1/assets/:id/jacket-map?inspection=<id>&faces=Row A,Row 1   the map (SVG) and its findings: those who can
 *                                        see the asset and the inspection
 *
 * Where a finding is: its measurements Member or node (the map's names, case and spaces aside), Face and Water depth or
 * elevation (Offshore pack). On its member at its elevation, else the member's middle; its face at its elevation; its
 * elevation alone (the "face?" column). Findings with none of these are counted.
 */
import { findingFilter } from './client-view';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { handler } from './http';
import { assetFor, projectFor } from './guards';
import { liveFindings } from './templates';
import { ALL_FACES, Jacket, facesOf, jacketOf, membersOf, placeOnJacket } from '../jacket';
import { JacketItem, jacketMapSvg } from '../jacket-map';

const fail = (status: number, message: string) => new AccessError(status, message);
const num = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);

export interface JacketMap {
  jacket: Jacket, items: (JacketItem & { defectClass: string, severityLabel: string, evidenceId: string | null })[], unplaced: number,
}

/** The map's data for an inspection of a jacket (its access checked by the caller); null when the jacket is not described. */
export async function jacketMapFor(store: Store, project: any, test: ((f: any) => boolean) | null = null): Promise<JacketMap | null> {
  const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
  if (!asset?.jacket) { return null; }
  const jacket = asset.jacket as Jacket, members = membersOf(jacket);
  const items: JacketMap['items'] = [];
  let unplaced = 0;
  for (const { f, ref } of liveFindings(await store.listFindings({ projectId: project.id }).catch(() => [])).filter(x => !test || test(x.f))) {
    const v = f.values || {};
    const at = placeOnJacket(jacket, members, { member: typeof v.jacketMember === 'string' ? v.jacketMember : undefined,
                                                face: typeof v.jacketFace === 'string' ? v.jacketFace : undefined, elevation: num(v.elevation) });
    if (!at) { unplaced++; continue; }
    items.push({ id: f.id, ref, ...at, severity: typeof f.severity === 'number' ? f.severity : null, label: f.defectClass || f.classKey || '',
                 defectClass: f.defectClass || f.classKey || '', severityLabel: f.severityLabel || '', evidenceId: f.evidenceId || null });
  }
  return { jacket, items, unplaced };
}

export function jacketMapNote(m: JacketMap): string {
  const parts = [`Elevations in metres to ${m.jacket.datum}; members named as on this map.`];
  const noFace = m.items.filter(i => i.face === null).length;
  if (noFace) { parts.push(`${noFace} finding${noFace === 1 ? '' : 's'} with an elevation but no face or member (at the right).`); }
  if (m.unplaced) { parts.push(`${m.unplaced} finding${m.unplaced === 1 ? '' : 's'} without a place on the jacket.`); }
  return parts.join(' ');
}

export function jacketRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/assets/:id/jacket', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    const j = asset.jacket || null;
    res.json({ jacket: j, members: j ? [...new Set(membersOf(j).map(m => m.id))] : [] });
  }));
  r.put('/v1/assets/:id/jacket', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, true);
    let j: Jacket;
    try { j = jacketOf(req.body || {}); } catch (e: any) { throw fail(400, e.message); }
    await store.records.update('assets', asset.id, () => ({ jacket: j }));
    res.json({ ok: true, jacket: j, members: [...new Set(membersOf(j).map(m => m.id))] });
  }));
  r.get('/v1/assets/:id/jacket-map', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    const inspection = String(req.query.inspection || '');
    if (!inspection) { throw fail(400, 'Which inspection'); }
    const project = await projectFor(store, inspection, res.locals.uid, false);
    if (project.assetId !== asset.id) { throw fail(400, 'That inspection is of another asset'); }
    const m = await jacketMapFor(store, project, await findingFilter(store, res.locals.uid, project));
    if (!m) { res.json({ jacket: null, items: [], unplaced: 0, svg: null }); return; }
    const faces = String(req.query.faces || '').split(',').map(f => f.trim()).filter(f => ALL_FACES.includes(f) && facesOf(m.jacket).includes(f));
    res.json({ ...m, svg: jacketMapSvg(m.jacket, membersOf(m.jacket), m.items, { faces, note: jacketMapNote(m) }) });
  }));
  return r;
}
