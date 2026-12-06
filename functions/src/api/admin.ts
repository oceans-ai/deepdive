/**
 * Repairs for the installation's operators: derived records made again from what they come from (evidence from images
 * and videos, findings from outlines, tags from labels, assets' summaries; report groups as saved views). The jobs
 * worker keeps them up to date as things change; these remake them where something went wrong. Each is safe to run
 * again. (One-off conversions of older data are data migrations now: functions/src/migrations.)
 *
 *   POST /v1/admin/backfill/evidence     { projectId? }   evidence records for images and videos (one inspection, or all)
 *   POST /v1/admin/backfill/findings                       findings made again from every annotation
 *   POST /v1/admin/backfill/label-tags                     tags from every drawing's, model's and layout's labels, and
 *                                                          placements on drawings, models and layouts no longer there dropped
 *   POST /v1/admin/backfill/summaries                      every asset's summary
 *   POST /v1/admin/backfill/views                          report groups (projects/{id}/image_groups) as saved views
 *
 * They run inside the request (the API server has no request time limit).
 */
import { Router } from 'express';
import { requirePlatformAdmin } from '../access';
import { Store } from './store';
import { handler } from './http';
import { syncEvidence, syncLabels, refOfLabels, REF_COLLECTION, RefType } from '../jobs/evidence';
import { syncAnnotationFindings } from '../jobs/findings';
import { recomputeAssetSummary } from '../jobs/summaries';

const K = (k: string) => k as any;
const refIdsOf = (placements: any[]) => Array.from(new Set((placements || []).map((p: any) => p.refId)));

export async function backfillEvidence(store: Store, projectId: string | null): Promise<Record<string, number>> {
  const counts: Record<string, number> = { images: 0, videos: 0 };
  for (const kind of ['images', 'videos'] as const) {
    for (const d of await store.records.list(kind, projectId ? { projectId } : {})) { await syncEvidence(store, kind, d.id); counts[kind]++; }
  }
  return counts;
}

export async function backfillFindings(store: Store): Promise<{ annotations: number, findings: number }> {
  let annotations = 0, findings = 0;
  for (const a of await store.records.list('annotations')) { findings += await syncAnnotationFindings(store, a.id, a); annotations++; }
  return { annotations, findings };
}

export async function backfillLabelTags(store: Store): Promise<{ refs: number, created: number, updated: number, cleaned: number }> {
  let created = 0, updated = 0, refs = 0;
  for (const l of await store.allLabels()) {
    const r = refOfLabels(l.id);
    if (!r) { continue; }
    const out = await syncLabels(store, r.refType, r.refId);
    created += out.created; updated += out.updated; refs++;
  }
  // placements on drawings, models or layouts that no longer exist; refIds for tags made before it existed
  let cleaned = 0;
  for (const t of await store.records.list('asset_tags')) {
    const placements = t.placements || [];
    const exists = await Promise.all(placements.map(async (p: any) =>
      !!(await store.records.get(K(REF_COLLECTION[p.refType as RefType] || 'models'), p.refId))));
    const kept = placements.filter((_: any, i: number) => exists[i]);
    // refIds is how "the tags placed on this drawing or model" is found: needed when there are placements (a plant's tags
    // without any don't need it)
    if (kept.length !== placements.length || (kept.length && !Array.isArray(t.refIds))) {
      await store.records.update('asset_tags', t.id, () => ({ placements: kept, refIds: refIdsOf(kept) }));
      cleaned++;
    }
  }
  return { refs, created, updated, cleaned };
}

export async function backfillSummaries(store: Store): Promise<{ assets: number }> {
  const assets = await store.records.list('assets');
  for (const a of assets) { await recomputeAssetSummary(store, a.id); }
  return { assets: assets.length };
}

/** Report groups (hand-picked images) as saved views of the same images, keeping the group's id for its narration. */
export async function backfillViews(store: Store): Promise<{ groups: number }> {
  let groups = 0;
  for (const project of await store.records.list('projects')) {
    for (const g of await store.projectChildren(project.id, 'image_groups')) {
      await store.records.transaction(async tx => {
        tx.set('saved_views', `group_${project.id}_${g.id}`, {
          domain: project.domain || null, projectId: project.id, name: g.groupName || 'Report group',
          filter: { itemIds: (g.images || []).map((id: string) => `images_${id}`) }, legacyGroupId: g.id,
          createdBy: g.createdBy || project.createdBy || null, createdByName: 'Converted from a report group', createdAt: new Date(),
        }, { merge: true });
      });
      groups++;
    }
  }
  return { groups };
}

export function adminRoutes(store: Store): Router {
  const r = Router();
  const admin = (fn: (req: any) => Promise<any>) => handler(async (req, res) => { await requirePlatformAdmin(res.locals.uid); res.json(await fn(req)); });
  r.post('/backfill/evidence', admin(req => backfillEvidence(store, req.body?.projectId ? String(req.body.projectId) : null)));
  r.post('/backfill/findings', admin(() => backfillFindings(store)));
  r.post('/backfill/label-tags', admin(() => backfillLabelTags(store)));
  r.post('/backfill/summaries', admin(() => backfillSummaries(store)));
  r.post('/backfill/views', admin(() => backfillViews(store)));
  return r;
}
