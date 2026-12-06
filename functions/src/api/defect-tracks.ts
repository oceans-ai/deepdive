/**
 * The same defect at an earlier visit, suggested (../defect-tracks.ts; the AI plan, step F1).
 *
 *   GET /v1/findings/:id/earlier                 its candidates at the asset's earlier inspections: those who can see
 *                                                its inspection (only inspections they can see are looked in)
 *   GET /v1/inspections/:id/track-suggestions    every finding's: { suggestions: [{ findingId, candidates }] }
 *
 * Confirming one is linking them as the same defect (POST /v1/defects/same: api/defects.ts).
 */
import { findingFilterBy } from './client-view';
import { Router } from 'express';
import { AccessError, canReadProject } from '../access';
import { Store } from './store';
import { handler } from './http';
import { projectFor } from './guards';
import { candidatesFor } from '../defect-tracks';

const fail = (status: number, message: string) => new AccessError(status, message);

async function context(store: Store, uid: string, project: any) {
  const projects = (await store.records.list('projects', { assetId: project.assetId })).filter((p: any) => !p.deleted);
  const seen: any[] = [];
  for (const p of projects) { if (p.id === project.id || await canReadProject(p, uid).catch(() => false)) { seen.push(p); } }
  const date = new Map(seen.map(p => [p.id, String(p.inspectionDate || '')] as [string, string]));
  const shown = findingFilterBy(store, uid);          // a client: only findings people stood behind (client-view.ts)
  const live = (await store.records.list('findings', { assetId: project.assetId })).filter((f: any) => !f.deleted && date.has(f.projectId));
  const ok = await Promise.all(live.map(shown));
  const all = live.filter((_, i) => ok[i]);
  return { all, dateOf: (id: string) => date.get(id) || null, shown };
}

export function defectTrackRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/findings/:id/earlier', handler(async (req: any, res) => {
    const f = await store.records.get('findings', req.params.id);
    if (!f || f.deleted) { throw fail(404, 'No such finding'); }
    const project = await projectFor(store, f.projectId, res.locals.uid, false);
    if (!project.assetId) { res.json({ candidates: [] }); return; }
    const { all, dateOf, shown } = await context(store, res.locals.uid, project);
    if (!(await shown(f))) { throw fail(404, 'No such finding'); }
    res.json({ candidates: candidatesFor(f, all, dateOf) });
  }));
  r.get('/v1/inspections/:id/track-suggestions', handler(async (req: any, res) => {
    const project = await projectFor(store, req.params.id, res.locals.uid, false);
    if (!project.assetId) { res.json({ suggestions: [] }); return; }
    const { all, dateOf } = await context(store, res.locals.uid, project);
    const suggestions = all.filter(f => f.projectId === project.id)
      .map(f => ({ findingId: f.id, candidates: candidatesFor(f, all, dateOf) })).filter(s => s.candidates.length);
    res.json({ suggestions });
  }));
  return r;
}
