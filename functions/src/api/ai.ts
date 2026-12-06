/**
 * An inspection's summary and taking a class's marks off its images (the old AI engine's two jobs that outlived it:
 * the engine itself, services/diveintegration and its /v1/ai/runs, was retired 2026-11-27; AI now runs through the
 * built-in detectors and the organisation's trained models, ai-detect.ts):
 *
 *   POST /v1/inspections/:id/summary              its summary made again (project-summary)
 *   POST /v1/inspections/:id/class-cleanup { tagName }   a class taken off: its marks taken off the images
 */
import { assertOpen } from './seals';
import { Router } from 'express';
import { AccessError, canEditProject } from '../access';
import { Store } from './store';
import { handler } from './http';

const fail = (status: number, m: string) => new AccessError(status, m);
const K = (k: string) => k as any;
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');

/** The inspection's summary (project-summary), as the old AI engine made it: annotated images, findings by class, the highest
 *  severity of each with its level's details. */
export async function projectSummary(store: Store, projectId: string) {
  const project = await store.records.get('projects', projectId);
  if (!project) { return null; }
  const annotations = await store.records.list('annotations', { projectId });
  const tagsDocs = await store.records.list('tags', { projectId });
  const classes: any[] = tagsDocs.flatMap(t => Array.isArray(t.tags) ? t.tags : []).filter(c => c?.tag && c.status === 'active');
  const count: Record<string, number> = {}, highest: Record<string, number> = {};
  let none = 0;
  for (const a of annotations) {
    const polys = Array.isArray(a.polygons) ? a.polygons : [];
    if (!polys.length) { none++; continue; }
    for (const p of polys) {
      const tag = String(p?.tag || '').trim();
      if (!tag) { continue; }
      count[tag] = (count[tag] || 0) + 1;
      if (typeof p.sensitive === 'number' && (highest[tag] === undefined || p.sensitive > highest[tag])) { highest[tag] = p.sensitive; }
    }
  }
  const active = new Set(classes.map(c => String(c.tag).trim()));
  const features: Record<string, number> = {};
  Object.keys(count).filter(t => active.has(t)).forEach(t => features[t] = count[t]);
  const severityFeatures = Object.keys(highest).map(t => {
    const lvl = (classes.find(c => String(c.tag).trim() === t)?.levels || []).find((l: any) => l?.level === highest[t]);
    return lvl ? { [t]: { total: count[t], highest_level: highest[t], action: lvl.action ?? null, color: lvl.color ?? null, title: lvl.title ?? lvl.label ?? null } } : null;
  }).filter(Boolean);
  const doc: any = { features, annotatedImages: annotations.length - none, annotations: Object.values(features).reduce((s, n) => s + n, 0),
                     assetId: project.assetId || '', images: annotations.length, unAnnotatedImages: none, updatedAt: new Date() };
  if (features.context !== undefined) { doc.context = features.context; delete doc.features.context; }
  if (severityFeatures.length) { doc.severityFeatures = severityFeatures; }
  const there = await store.records.get(K('project-summary'), projectId);
  if (there) { await store.records.update(K('project-summary'), projectId, () => doc); } else { await store.records.create(K('project-summary'), projectId, doc); }
  return doc;
}

/** A class taken off an inspection: its marks taken off the inspection's images , then
 *  the summary made again. */
export async function cleanupClass(store: Store, uid: string, projectId: string, tagName: any) {
  const project = okId(projectId) ? await store.records.get('projects', projectId) : null;
  if (!(await canEditProject(project, uid))) { throw fail(project ? 403 : 404, project ? 'You can\'t change this inspection\'s classes' : 'Not found'); }
  const tag = String(tagName || '').trim();
  if (!tag) { throw fail(400, 'Which class (tagName)'); }
  assertOpen(project, { kind: 'class' });   // (a sealed inspection's findings stay: I1)
  let changed = 0;
  for (const a of await store.records.list('annotations', { projectId })) {
    const polys = Array.isArray(a.polygons) ? a.polygons : [];
    const kept = polys.filter((p: any) => String(p?.tag || '').trim() !== tag);
    if (kept.length !== polys.length) { await store.records.update('annotations', a.id, () => ({ polygons: kept })); changed++; }
  }
  await projectSummary(store, projectId);
  return { images: changed };
}

export function summaryRoutes(store: Store): Router {
  const r = Router();
  r.post('/:id/summary', handler(async (req, res) => {
    const project = await store.project(req.params.id);
    if (!(await canEditProject(project, res.locals.uid))) { throw new AccessError(project ? 403 : 404, project ? 'You can\'t change this inspection' : 'Not found'); }
    res.json(await projectSummary(store, req.params.id));
  }));
  r.post('/:id/class-cleanup', handler(async (req, res) => { res.json(await cleanupClass(store, res.locals.uid, req.params.id, req.body?.tagName)); }));
  return r;
}
