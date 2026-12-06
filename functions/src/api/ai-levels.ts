/**
 * How good each family's AI is, measured on the organisation's own checked images (the user's decisions, 2026-11-24;
 * docs/AI.md "Levels"). The family's engine in use (its model in use, else the built-in first look) looks at the
 * images of its fixed test set (ai-benchmarks.ts: checked by a second person) quietly (ai-detect.ts startMeasureRuns),
 * and is scored against what people outlined there, on whole images:
 *
 *   found  of the defects people outlined, the share an AI proposal of the same class covers (any of it: at least a
 *          tenth of the smaller of the two boxes);
 *   right  of the AI's proposals, the share that cover a defect of the same class.
 *
 * Its level, against the organisation's bar (ai.levels.bar; default found 50 %, right 50 %, 20 checked images):
 *
 *   not-measured  no test set, fewer checked images than the bar asks, or not measured with the engine in use now;
 *   learning      measured, below the bar: it runs only when someone starts it (unless an administrator turned on
 *                 running on upload), its proposals are for training;
 *   assisting     measured, at or above the bar.
 *
 *   GET  /v1/orgs/:orgId/ai/levels                     each family's level, score and bar: its staff
 *   PUT  /v1/orgs/:orgId/ai/levels/bar                 { found, right, images }: administrators
 *   POST /v1/orgs/:orgId/ai/levels/:family/measure     measured again now: administrators
 *   PUT  /v1/orgs/:orgId/ai/levels/:family/run-on-upload { on }: the AI in use looks at new photos of the family by
 *                                                      itself (ai-detect.ts runOnUpload), whatever its level: administrators
 *   GET  /v1/inspections/:id/ai-levels                 the levels of this inspection's families: its people
 *   GET  /v1/orgs/:orgId/ai/field-outcomes             what maintenance found where findings were, by class, AI's and people's
 *
 * Measured again by itself when a test set grows (ai-benchmarks.ts) and when a model goes into use or stops (ai-models.ts).
 */
import { randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError, can, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { readFile } from './files';
import { gather, parseFamily, familyKey } from './ai-training';
import { boxOf, labelsOf } from '../ai-training-set';
import { marginOf, onRegions, regionsOf } from '../ai-regions';
import { testSetOf } from './ai-benchmarks';
import { modelsFor } from './ai-models';
import { projectFor } from './guards';
import { classOfAsset, packOfClass, packsOf } from '../packs';

const fail = (status: number, message: string) => new AccessError(status, message);
export const BAR = { found: 0.5, right: 0.5, images: 20 };
export type Level = 'not-measured' | 'learning' | 'assisting';
const levelId = (orgId: string, family: string) => `${orgId}~${family}`;

type Box = [number, number, number, number];
const xyxy = (pts: number[]): Box => { const [x, y, w, h] = boxOf(pts); return [x, y, x + w, y + h]; };
const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
/** One box covers the other: they share at least a tenth of the smaller one. */
export function covers(a: Box, b: Box): boolean {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const small = Math.min(area(a), area(b));
  return small > 0 && ix * iy >= 0.1 * small;
}

/** Found and right over images: { found, right, defects, proposals, perClass }. */
export function scoreOf(images: { preds: { classKey: string, box: Box }[], truths: { classKey: string, box: Box }[] }[]) {
  let defects = 0, hit = 0, proposals = 0, right = 0;
  const perClass: Record<string, { defects: number, found: number, proposals: number, right: number }> = {};
  const pc = (k: string) => perClass[k] || (perClass[k] = { defects: 0, found: 0, proposals: 0, right: 0 });
  for (const im of images) {
    for (const t of im.truths) {
      defects++; pc(t.classKey).defects++;
      if (im.preds.some(p => p.classKey === t.classKey && covers(p.box, t.box))) { hit++; pc(t.classKey).found++; }
    }
    for (const p of im.preds) {
      proposals++; pc(p.classKey).proposals++;
      if (im.truths.some(t => t.classKey === p.classKey && covers(p.box, t.box))) { right++; pc(p.classKey).right++; }
    }
  }
  return { found: defects ? hit / defects : null, right: proposals ? right / proposals : null, defects, proposals, perClass };
}

export const barOf = (org: any) => ({ ...BAR, ...(org?.ai?.levels?.bar || {}) });

/** A family's engine in use now (what a score must have been measured with to count). */
async function engineNow(store: Store, orgId: string, family: string): Promise<{ engineId: string, modelId: string | null }> {
  const f = parseFamily(family);
  const own = f ? await modelsFor(store, orgId, f.pack) : { inUse: [] as any[] };
  const m = f ? own.inUse.find((x: any) => x.modality === f.modality) : null;
  return m ? { engineId: 'builtin-trained', modelId: m.id } : { engineId: 'builtin-open-vocab', modelId: null };
}

/** A family's level from its measurement, its test set and the bar. */
export function levelOf(rec: any, testImages: number, bar: typeof BAR, now: { engineId: string, modelId: string | null }): { level: Level, why: string } {
  if (testImages < bar.images) {
    return { level: 'not-measured', why: `${testImages} checked image${testImages === 1 ? '' : 's'} in its test set; the bar asks for ${bar.images}` };
  }
  const s = rec?.score;
  if (!s || rec.status !== 'ready') { return { level: 'not-measured', why: rec?.status === 'measuring' ? 'Being measured' : 'Not measured yet' }; }
  if (rec.engine?.engineId !== now.engineId || (rec.engine?.model?.id || null) !== now.modelId) {
    return { level: 'not-measured', why: 'Measured with another engine than the one in use now' };
  }
  const ok = (s.found ?? 0) >= bar.found && (s.right ?? 0) >= bar.right;
  return { level: ok ? 'assisting' : 'learning', why: ok ? 'At or above the bar' : 'Below the bar' };
}

/** The family's engine in use measured on its test set now (a run per inspection of its images). */
export async function startMeasure(store: Store, uid: string, orgId: string, family: string, reportBase: string) {
  const f = parseFamily(family);
  if (!f) { throw fail(400, 'Which family'); }
  const ts = await testSetOf(store, orgId, family);
  if (!ts) { throw fail(422, 'This family has no test set yet: images checked by a second person make one (Admin › AI)'); }
  const measureId = randomBytes(10).toString('hex');
  const { startMeasureRuns } = require('./ai-detect');
  const { runIds, engine } = await startMeasureRuns(store, uid, orgId, { ...f, key: family }, ts.imageIds, measureId, reportBase);
  if (!runIds.length) { throw fail(422, 'Nothing to look for on its test images (their inspections have no classes of the catalogue)'); }
  const id = levelId(orgId, family);
  const prior = await store.records.get('ai_levels', id).catch(() => null);
  const rec = { orgId, family, status: 'measuring', measureId, runIds, engine, testSetVersion: ts.version, startedAt: store.now(), startedBy: uid,
                score: prior?.score || null, scoredWith: prior?.scoredWith || null, reportBase };
  if (prior) { await store.records.update('ai_levels', id, () => rec); } else { await store.records.create('ai_levels', id, rec); }
  return { measureId, runs: runIds.length, engine };
}

/** Measured again when it can be (a change that makes the score stale); never fails its caller. */
export async function remeasure(store: Store, uid: string, orgId: string, family: string, reportBase: string | null) {
  const prior = await store.records.get('ai_levels', levelId(orgId, family)).catch(() => null);
  const base = reportBase || prior?.reportBase;
  if (!base) { return null; }
  return startMeasure(store, uid, orgId, family, base).catch(() => null);
}

/** A measurement scored once all its runs have finished (each run's report calls it; the levels list too). */
export async function scoreMeasure(store: Store, measureId: string): Promise<boolean> {
  const recs = await store.records.list('ai_levels', { measureId });
  const rec = recs[0];
  if (!rec || rec.status !== 'measuring') { return false; }
  const runs = await Promise.all((rec.runIds || []).map((id: string) => store.records.get('ai_runs', id).catch(() => null)));
  if (runs.some((r: any) => r && !['ready', 'failed'].includes(r.status))) { return false; }
  const ready = runs.filter((r: any) => r?.status === 'ready' && r.resultsPath);
  if (!ready.length) {
    await store.records.update('ai_levels', rec.id, () => ({ status: 'failed', error: runs.map((r: any) => r?.error).filter(Boolean)[0] || 'The engine could not look at the images', finishedAt: store.now() }));
    return true;
  }
  const preds = new Map<string, { classKey: string, box: Box }[]>();
  for (const r of ready) {
    const got = await readFile(r.resultsPath).then(b => JSON.parse(b.toString())).catch(() => null);
    for (const it of got?.results || []) {
      if (!it?.imageId || it.error) { continue; }
      preds.set(it.imageId, (it.detections || []).filter((d: any) => Array.isArray(d.points) && d.points.length >= 4)
        .map((d: any) => ({ classKey: d.class, box: xyxy(d.points.map(Number)) })));
    }
  }
  // what people outlined on those images, on the asset (as trials do: a finding off its components wasn't asked for)
  const fam = (await gather(store, rec.orgId, rec.family)).families.get(rec.family);
  const cands = [...preds.keys()].map(id => fam?.candidates.get(id)).filter(Boolean) as any[];
  const settled = labelsOf(cands);
  const images: { preds: { classKey: string, box: Box }[], truths: { classKey: string, box: Box }[] }[] = [];
  for (const im of settled.images) {
    const img = await store.records.get('images', im.imageId).catch(() => null);
    const where = img ? await regionsOf(store, img) : { regions: null };
    if (where.regions && !where.regions.length) { continue; }
    const truths = settled.labels.filter(l => l.imageId === im.imageId && (!where.regions || onRegions(l.points, where.regions, marginOf(im.width, im.height))))
      .map(l => ({ classKey: l.classKey, box: xyxy(l.points) }));
    images.push({ preds: preds.get(im.imageId) || [], truths });
  }
  const score = { ...scoreOf(images), images: images.length };
  await store.records.update('ai_levels', rec.id, () => ({ status: 'ready', score, scoredWith: rec.engine, error: null, finishedAt: store.now() }));
  return true;
}

/** Each of the organisation's families with a test set or a measurement: its level, score and bar. */
export async function levelsOf(store: Store, orgId: string) {
  const org = await store.records.get('organisations', orgId).catch(() => null);
  const bar = barOf(org);
  const recs = await store.records.list('ai_levels', { orgId });
  for (const r of recs.filter((x: any) => x.status === 'measuring')) { await scoreMeasure(store, r.measureId).catch(() => null); }
  const fresh = new Map((await store.records.list('ai_levels', { orgId })).map((r: any) => [r.family, r] as [string, any]));
  const sets = await store.records.list('ai_benchmarks', { orgId });
  // every family of its packs (so running on upload can be set before anything is measured), and any measured
  const families = new Set<string>([...packsOf(org).flatMap(p => [familyKey(p, 'visual'), familyKey(p, 'thermal')]), ...fresh.keys(), ...sets.map((b: any) => b.family)]);
  const out: any[] = [];
  for (const family of families) {
    const r = fresh.get(family) || null;
    const ts = sets.find((b: any) => b.family === family);
    const n: number = Array.isArray(ts?.imageIds) ? ts!.imageIds.length : 0;
    const l = levelOf(r ? { ...r, engine: r.scoredWith || r.engine } : null, n, bar, await engineNow(store, orgId, family));
    out.push({ family, ...l, runOnUpload: !!org?.ai?.runOnUpload?.[family]?.on, status: r?.status || null, score: r?.score || null, engine: r?.scoredWith || null, measuredAt: r?.finishedAt || null,
               testSet: ts ? { version: ts.version, images: n } : null, error: r?.error || null });
  }
  return { bar, families: out.sort((a, b) => a.family.localeCompare(b.family)) };
}

/** The level of a family by its pack and capture (not-measured when it has none). */
export async function levelFor(store: Store, orgId: string | null, pack: string, modality: string) {
  if (!orgId) { return { family: familyKey(pack, modality), level: 'not-measured' as Level, why: 'Not measured yet', score: null }; }
  const all = await levelsOf(store, orgId);
  const family = familyKey(pack, modality);
  return all.families.find(f => f.family === family) || { family, level: 'not-measured' as Level, why: 'No test set yet', score: null, bar: all.bar };
}

export function aiLevelRoutes(store: Store, apiBase: (req: any) => string): Router {
  const r = Router();
  r.get('/v1/orgs/:orgId/ai/levels', handler(async (req: any, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw fail(403, 'The organisation\'s staff see its AI levels'); }
    res.json(await levelsOf(store, req.params.orgId));
  }));
  r.put('/v1/orgs/:orgId/ai/levels/bar', handler(async (req: any, res) => {
    if (!(await can(res.locals.uid, 'administer', { orgId: req.params.orgId }, 'organisation'))) { throw fail(403, 'Administrators set the bar'); }
    const b = req.body || {};
    const share = (v: any, what: string) => { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 1) { throw fail(400, `${what}: a share from 0 to 1`); } return n; };
    const images = Number(b.images);
    if (!Number.isInteger(images) || images < 1 || images > 10000) { throw fail(400, 'images: a whole number from 1'); }
    const bar = { found: share(b.found, 'found'), right: share(b.right, 'right'), images };
    await store.records.update('organisations', req.params.orgId, (cur: any) => ({ ai: { ...(cur.ai || {}), levels: { ...(cur.ai?.levels || {}), bar } } }));
    res.json({ bar });
  }));
  r.put('/v1/orgs/:orgId/ai/levels/:family/run-on-upload', handler(async (req: any, res) => {
    if (!(await can(res.locals.uid, 'administer', { orgId: req.params.orgId }, 'organisation'))) { throw fail(403, 'Administrators decide when the AI runs'); }
    if (!parseFamily(req.params.family)) { throw fail(400, 'Which family'); }
    if (typeof req.body?.on !== 'boolean') { throw fail(400, 'on: true or false'); }
    const setting = { on: req.body.on, by: res.locals.uid, at: store.now(), reportBase: apiBase(req) };
    await store.records.update('organisations', req.params.orgId, (cur: any) => ({ ai: { ...(cur.ai || {}), runOnUpload: { ...(cur.ai?.runOnUpload || {}), [req.params.family]: setting } } }));
    res.json({ family: req.params.family, on: setting.on });
  }));
  r.post('/v1/orgs/:orgId/ai/levels/:family/measure', handler(async (req: any, res) => {
    if (!(await can(res.locals.uid, 'administer', { orgId: req.params.orgId }, 'organisation'))) { throw fail(403, 'Administrators measure the AI'); }
    res.json(await startMeasure(store, res.locals.uid, req.params.orgId, req.params.family, apiBase(req)));
  }));
  // what maintenance found where findings were (maintenance.ts, the assess-and-decide plan step 5): by class, for the
  // AI's findings and people's; right on site = confirmed / (confirmed + no defect found)
  r.get('/v1/orgs/:orgId/ai/field-outcomes', handler(async (req: any, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw fail(403, 'The organisation\'s staff see these'); }
    const by: Record<string, any> = {};
    const all = [...await store.records.list('findings', { domain: req.params.orgId }), ...await store.records.list('findings', { ownerOrg: req.params.orgId })];
    const seen = new Set<string>();
    for (const f of all) {
      if (seen.has(f.id) || !f.field?.outcome || f.deleted) { continue; }
      seen.add(f.id);
      const cls = f.classKey || f.standardClassKey || String(f.defectClass || '').toLowerCase();
      const who = f.origin === 'ai' || f.ai?.engineId || f.aiStatus ? 'ai' : 'person';
      const row = by[cls] || (by[cls] = { classKey: cls, name: f.defectClass || cls, ai: {}, person: {} });
      row[who][f.field.outcome] = (row[who][f.field.outcome] || 0) + 1;
    }
    const rightOf = (o: any) => { const yes = (o.repaired || 0) + (o.replaced || 0) + (o['worse-than-reported'] || 0), no = o['no-defect-found'] || 0; return yes + no ? yes / (yes + no) : null; };
    res.json({ classes: Object.values(by).map((r: any) => ({ ...r, aiRight: rightOf(r.ai), personRight: rightOf(r.person) })).sort((a: any, b: any) => a.name.localeCompare(b.name)) });
  }));
  r.get('/v1/inspections/:id/ai-levels', handler(async (req: any, res) => {
    const project = await projectFor(store, req.params.id, res.locals.uid, false);
    const asset = project.assetId ? await store.records.get('assets', project.assetId).catch(() => null) : null;
    const pack = packOfClass(classOfAsset(asset)).key;
    const orgId = project.domain || null;
    const org = orgId ? await store.records.get('organisations', orgId).catch(() => null) : null;
    res.json({ levels: (await Promise.all(['visual', 'thermal'].map(m => levelFor(store, orgId, pack, m))))
                 .map(l => ({ ...l, runOnUpload: !!org?.ai?.runOnUpload?.[l.family]?.on })) });
  }));
  return r;
}
