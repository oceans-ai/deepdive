/**
 * A fixed test set per family (relearning step 5, docs/AI.md "Relearning"): images a second person checked (every
 * defect on them marked and looked over twice), frozen by version, never trained on, the yardstick every new model and
 * checker is scored on. Training sets put them on the test side and nowhere else (ai-training-set assignSplits), so
 * models are compared on the same images (ai-models queueComparison); checkers leave them out and are scored on their
 * candidates, a new one put in use only when it beats the one in use there (ai-checkers.ts).
 *
 *   GET  /v1/orgs/:orgId/ai/test-sets            each family's test set, and its checked images not in it yet
 *   POST /v1/orgs/:orgId/ai/test-sets            { family } made, or grown by the images checked since (a new version:
 *                                                scores on different versions don't compare); administrators
 *
 * Models trained before a test set was made may have learnt from some of its images: their scores on it flatter them
 * (said so where they are shown).
 */
import { Router } from 'express';
import { AccessError, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { classOfAsset, packOfClass } from '../packs';

const fail = (status: number, message: string) => new AccessError(status, message);
export const benchId = (orgId: string, family: string) => `${orgId}~${family}`;

/** A family's test set ({ version, imageIds, frozenAt, ... }), or null. */
export async function testSetOf(store: Store, orgId: string | null, family: string): Promise<any | null> {
  if (!orgId) { return null; }
  const b = await store.records.get('ai_benchmarks', benchId(orgId, family)).catch(() => null);
  return b && Array.isArray(b.imageIds) && b.imageIds.length ? b : null;
}

/** Each family's test-set images, as sets (for training sets and checkers). */
export async function testImagesOf(store: Store, orgId: string): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  for (const b of await store.records.list('ai_benchmarks', { orgId })) {
    if (Array.isArray(b.imageIds)) { out.set(b.family, new Set(b.imageIds)); }
  }
  return out;
}

/** The organisation's images checked by a second person, by family. */
export async function checkedByFamily(store: Store, orgId: string): Promise<Map<string, string[]>> {
  const assets = new Map<string, any>(), sets = new Map<string, any>();
  const out = new Map<string, string[]>();
  for (const e of await store.records.list('evidence', { domain: orgId })) {
    if (e.reviewStatus !== 'checked' || e.source?.collection !== 'images' || !e.source.id) { continue; }
    const img = await store.records.get('images', e.source.id).catch(() => null);
    if (!img || img.deleted) { continue; }
    const aid = img.assetId || e.assetId || null;
    if (aid && !assets.has(aid)) { assets.set(aid, await store.records.get('assets', aid).catch(() => null)); }
    if (img.folderPath && !sets.has(img.folderPath)) { sets.set(img.folderPath, await store.dataSet(img.folderPath).catch(() => null)); }
    const thermal = sets.get(img.folderPath)?.dataType === 'thermal' || img.camera === 'thermal' || !!img.thermal;
    const family = `${packOfClass(classOfAsset(aid ? assets.get(aid) : null)).key}-${thermal ? 'thermal' : 'visual'}`;
    out.set(family, [...(out.get(family) || []), img.id]);
  }
  return out;
}

export function aiTestSetRoutes(store: Store, onChanged: (orgId: string, family: string, uid: string, req: any) => Promise<void> = async () => undefined): Router {
  const r = Router();
  const staff = async (orgId: string, uid: string) => { if (!(await isStaffIn(orgId, uid))) { throw fail(403, 'The organisation\'s staff see its test sets'); } };

  r.get('/v1/orgs/:orgId/ai/test-sets', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    const checked = await checkedByFamily(store, req.params.orgId);
    const sets = await store.records.list('ai_benchmarks', { orgId: req.params.orgId });
    const families = new Set([...checked.keys(), ...sets.map((b: any) => b.family)]);
    res.json({ families: [...families].sort().map(family => {
      const b = sets.find((x: any) => x.family === family) || null;
      const inIt = new Set(b?.imageIds || []);
      return { family, testSet: b ? { version: b.version, images: b.imageIds.length, frozenAt: b.frozenAt, byName: b.byName || null } : null,
               checked: (checked.get(family) || []).length, notYetIn: (checked.get(family) || []).filter(id => !inIt.has(id)).length };
    }) });
  }));

  return r;
}
