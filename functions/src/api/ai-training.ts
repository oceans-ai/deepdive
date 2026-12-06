/**
 * An organisation's training data (the AI plan, F4a part 2; docs/AI.md; the rules: ../ai-training-set.ts): what its
 * reviewers have confirmed, by model family (a pack and a capture: solar-thermal, solar-visual, ...), and the training
 * sets made from it (versioned, kept as COCO in storage, what a model version was trained and scored on).
 *
 *   GET    /v1/orgs/:orgId/ai/training                 its families (classes, labels and images that could be used)
 *                                                       and its training sets: its staff
 *   POST   /v1/orgs/:orgId/ai/training-sets            { family }: a new version of that family's set, made as work
 *                                                       (kind training-set): its administrators
 *   GET    /v1/orgs/:orgId/ai/training-sets/:id        one set, with a link to its COCO file: its administrators
 *   DELETE /v1/orgs/:orgId/ai/training-sets/:id        retired (kept: models trained on it still say so)
 *   PUT    /v1/orgs/:orgId/ai/learning                 { auto, minCorrections }: when learning starts by itself: its
 *                                                       administrators
 *
 * Learning by itself: each family counts the corrections since its latest set (labels new since it: findings newly
 * reviewed or accepted; labels changed: class or outline; AI proposals rejected). Once
 * they reach the organisation's threshold (default 25), a new set is made (checked hourly, jobs/worker.ts) and a model
 * trained on it when it has enough labels (api/ai-models.ts).
 *
 * The record (ai_training_sets): { orgId, family, pack, modality, version, status (queued, building, ready, failed,
 * retired), classes [{key, name}], counts {images, labels, background, splits, perClass}, skipped, path, consent
 * (the organisation's shared-training consent when it was made), createdBy, createdAt, builtAt }.
 */
import { REJECT_REASONS } from '../ai-feedback';
import { CAL, calibrationOf } from '../ai-calibration';
import { testImagesOf, testSetOf } from './ai-benchmarks';
import { Router } from 'express';
import { AccessError, can, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { pathOf, readLink, writeFile } from './files';
import { classOfAsset, packOfClass, PACK_OF } from '../packs';
import { catalogue, CatalogueProfile } from './ai-catalogue';
import { changedSince, cocoOf, countsOf, Label, labelsOf, LabelImage, REVIEWED, signatureOf, outlineOf } from '../ai-training-set';
import { readFile } from './files';
import type { WorkContext } from '../work/runner';
import { marginOf, onRegions, regionsOf } from '../ai-regions';

const fail = (status: number, message: string) => new AccessError(status, message);
export const MODALITIES = ['visual', 'thermal'];
export const LEARNING_DEFAULTS = { auto: true, minCorrections: 25 };
export const learningOf = (org: any) => ({ ...LEARNING_DEFAULTS, ...(org?.ai?.learning || {}) });
const ms = (t: any) => { const d = new Date(t?.$time || t); return isNaN(+d) ? 0 : +d; };

/** A family's key: its pack and capture. */
export const familyKey = (pack: string, modality: string) => `${pack}-${modality}`;
export function parseFamily(v: any): { pack: string, modality: string } | null {
  const m = /^([a-z0-9-]+)-(visual|thermal)$/.exec(String(v || ''));
  return m && PACK_OF.has(m[1]) ? { pack: m[1], modality: m[2] } : null;
}

/** The catalogue's classes for a pack (its library profiles' for its kinds of asset): key -> name. */
function classesOfPack(cat: CatalogueProfile[], pack: string): Map<string, string> {
  const kinds = PACK_OF.get(pack)?.assetClasses || [];
  const out = new Map<string, string>();
  cat.filter(p => p.assetClasses.some(a => kinds.includes(a))).forEach(p => p.classes.forEach(c => { if (!out.has(c.key)) { out.set(c.key, c.name); } }));
  return out;
}

/** Where an organisation's finding goes in the catalogue: what its administrators set for its class, else its standard class. */
function catalogueKey(f: any, map: Record<string, Record<string, string | null>>): string | null {
  const key = f.classKey || null;
  for (const set of Object.values(map || {})) {
    if (key && Object.prototype.hasOwnProperty.call(set, key)) { return set[key]; }
  }
  return f.standardClassKey || key;
}

const modalityOf = (f: any) => f.kind === 'thermal' || (f.thermal && f.kind !== 'visual') ? 'thermal' : 'visual';

interface Gathered {
  families: Map<string, { pack: string, modality: string, classes: Map<string, string>, own: Map<string, string>, candidates: Map<string, { image: LabelImage, findings: { f: any, classKey: string | null }[] }> }>,
  /** AI proposals rejected, by family: when. */
  rejected: Map<string, number[]>,
}

/** Everything of an organisation that could be a label: its images with findings, and its images marked reviewed. */
export async function gather(store: Store, orgId: string, only: string | null = null): Promise<Gathered> {
  const org = await store.records.get('organisations', orgId);
  const cat = await catalogue(store);
  const map = org?.ai?.catalogueMap || {};
  const assets = new Map<string, any>(), images = new Map<string, any>(), sets = new Map<string, any>();
  const assetOf = async (id: string | null) => {
    if (!id) { return null; }
    if (!assets.has(id)) { assets.set(id, await store.records.get('assets', id).catch(() => null)); }
    return assets.get(id);
  };
  const imageOf = async (id: string) => {
    if (!images.has(id)) { images.set(id, await store.records.get('images', id).catch(() => null)); }
    return images.get(id);
  };
  const setOf = async (path: string | null) => {
    if (!path) { return null; }
    if (!sets.has(path)) { sets.set(path, await store.dataSet(path).catch(() => null)); }
    return sets.get(path);
  };
  // AI proposals rejected: counted as corrections; with their reasons, what they teach (below)
  const rejected = new Map<string, number[]>();
  const rejections: any[] = [];
  for (const e of await store.records.list('ai_feedback', { orgId })) {
    if (e.event === 'rejected') {
      const k = familyKey(packOfClass(e.assetClass || null).key, e.modality === 'thermal' ? 'thermal' : 'visual');
      if (!only || k === only) { rejected.set(k, [...(rejected.get(k) || []), ms(e.at)]); rejections.push(e); }
    }
  }
  const reviewed = new Set<string>();
  for (const e of await store.records.list('evidence', { domain: orgId })) {
    if (e.source?.collection === 'images' && e.source.id && REVIEWED.includes(e.reviewStatus)) { reviewed.add(e.source.id); }
  }
  const out: Gathered = { families: new Map(), rejected };
  const familyFor = (pack: string, modality: string) => {
    const k = familyKey(pack, modality);
    if (only && k !== only) { return null; }
    if (!out.families.has(k)) { out.families.set(k, { pack, modality, classes: classesOfPack(cat, pack), own: new Map(), candidates: new Map() }); }
    return out.families.get(k)!;
  };
  const candidateOf = async (fam: NonNullable<ReturnType<typeof familyFor>>, imageId: string, assetId: string | null, projectId: string | null) => {
    if (fam.candidates.has(imageId)) { return fam.candidates.get(imageId)!; }
    const img = await imageOf(imageId);
    // close-up crops of defects (a data set marked so): the whole picture is the defect, which would teach a detector
    // that every picture is one; the checker learns from them instead (ai-checkers.ts)
    if (img && (await setOf(img.folderPath || null))?.closeUps === true) { return null; }
    const path = img && !img.deleted ? pathOf(img.mediumFileUrl) : null;
    const width = Number(img?.mediumFileSize?.width), height = Number(img?.mediumFileSize?.height);
    if (!path || !width || !height) { return null; }
    const c = { image: { imageId, path, width, height, projectId: projectId || img.projectId || null, assetId, dataSet: img.folderPath || null, reviewed: reviewed.has(imageId) }, findings: [] as any[] };
    fam.candidates.set(imageId, c);
    return c;
  };
  const viewed: { f: any, fam: any, classKey: string | null }[] = [];
  for (const f of await store.records.list('findings', { domain: orgId })) {
    if (!f.imageId || f.deleted || f.status === 'removed') { continue; }
    const asset = await assetOf(f.assetId || null);
    const fam = familyFor(packOfClass(classOfAsset(asset)).key, modalityOf(f));
    if (!fam) { continue; }
    const c = await candidateOf(fam, f.imageId, f.assetId || null, f.projectId || null);
    if (!c) { continue; }
    // the catalogue's class it goes to; else (matched to none: "own models only", or a class the catalogue doesn't
    // have) the organisation's own class (its profile's key, as running a model reads it back: ai-detect.ts classesOf),
    // learnt by its own models only (the user's decision, 2026-11-30)
    const key = catalogueKey(f, map);
    const own = !(key && fam.classes.has(key)) && f.classKey ? String(f.classKey) : null;
    if (own && !fam.own.has(own)) { fam.own.set(own, String(f.defectClass || own)); }
    const classKey = key && fam.classes.has(key) ? key : own;
    c.findings.push({ f, classKey });
    if (Array.isArray(f.otherViews) && f.otherViews.length) { viewed.push({ f, fam, classKey }); }
  }
  // proposals marked wrong, by why (ai-feedback.ts REJECT_REASONS): not a defect, a hard negative on its image; real
  // but too minor, an area left out; no reason given (before reasons, or skipped), as before: nothing more
  for (const e of rejections) {
    const teaches = REJECT_REASONS[e.reason]?.teaches;
    const outline = teaches === 'negative' || teaches === 'ignore' ? outlineOf(e.geometry) : null;
    if (!outline || !e.imageId) { continue; }
    const fam = familyFor(packOfClass(e.assetClass || null).key, e.modality === 'thermal' ? 'thermal' : 'visual');
    const c = fam ? await candidateOf(fam, e.imageId, e.assetId || null, e.projectId || null) : null;
    if (!c) { continue; }
    const key = teaches === 'negative' ? 'hardNegatives' : 'ignore';
    (c.image as any)[key] = [...((c.image as any)[key] || []), outline];
  }
  // a finding's other views (the same defect in overlapping images: scans.ts viewsOf): a label on each of those images
  // too, under the finding's review (an image showing the defect without it would teach that it isn't there); not where
  // the image has its own finding of the defect already (an AI proposal grouped with it, a person's mark on the module)
  for (const { f, fam, classKey } of viewed) {
    for (const v of f.otherViews) {
      if (!v?.imageId || !v.geometry) { continue; }
      const c = await candidateOf(fam, v.imageId, f.assetId || null, f.projectId || null);
      if (!c || c.findings.some(x => (x.f.viewOf || x.f.duplicateOf || x.f.id) === f.id || x.f.duplicateOf === f.id
                                     || (f.module?.id && x.f.module?.id === f.module.id && x.f.defectClass === f.defectClass))) { continue; }
      c.findings.push({ f: { ...f, imageId: v.imageId, geometry: v.geometry, viewOf: f.id }, classKey });
    }
  }
  // reviewed images with no findings: clean examples
  for (const id of reviewed) {
    const img = await imageOf(id);
    if (!img || img.deleted) { continue; }
    const project = img.projectId ? await store.records.get('projects', img.projectId).catch(() => null) : null;
    const asset = await assetOf(project?.assetId || null);
    const set = await setOf(img.folderPath || null);
    const modality = set?.dataType === 'thermal' || img.camera === 'thermal' || img.thermal ? 'thermal' : 'visual';
    const fam = familyFor(packOfClass(classOfAsset(asset)).key, modality);
    if (fam) { await candidateOf(fam, id, project?.assetId || null, img.projectId || null); }
  }
  return out;
}

/** A family's latest set made (not failed): what the corrections are counted from. */
async function latestSet(store: Store, orgId: string, family: string): Promise<any | null> {
  return (await store.records.list('ai_training_sets', { orgId })).filter((s: any) => s.family === family && (s.status === 'ready' || s.status === 'retired') && s.labelsPath)
    .sort((a: any, b: any) => Number(b.version) - Number(a.version))[0] || null;
}

/** The corrections since the family's latest set: labels new or changed since it, AI proposals rejected after it. */
async function correctionsOf(store: Store, orgId: string, family: string, labels: Label[], rejected: number[]) {
  const last = await latestSet(store, orgId, family);
  const before = last ? await readFile(last.labelsPath).then(b => JSON.parse(b.toString())).catch(() => null) : null;
  const { added, changed } = changedSince(last ? before || {} : null, labels);
  const after = last ? ms(last.builtAt) : 0;
  const rej = rejected.filter(t => t > after).length;
  return { since: last ? { id: last.id, version: last.version } : null, added, changed, rejected: rej, total: added + changed + rej };
}

/** The families' labels as they stand (nothing written), with their corrections since their latest set. */
export async function familiesOf(store: Store, orgId: string) {
  const g = await gather(store, orgId);
  const out: any[] = [];
  for (const [key, fam] of g.families.entries()) {
    const { images, labels, skipped } = labelsOf([...fam.candidates.values()]);
    if (!images.length) { continue; }
    const per = new Map<string, number>();
    labels.forEach(l => per.set(l.classKey, (per.get(l.classKey) || 0) + 1));
    out.push({ family: key, pack: fam.pack, modality: fam.modality, images: images.length, labels: labels.length, skipped,
               classes: [...per.entries()].map(([k, n]) => ({ key: k, name: fam.classes.get(k) || fam.own.get(k) || k, labels: n, ...(fam.classes.has(k) ? {} : { own: true }) })).sort((a, b) => b.labels - a.labels),
               corrections: await correctionsOf(store, orgId, key, labels, g.rejected.get(key) || []) });
  }
  return out.sort((a, b) => b.labels - a.labels);
}

/** What training needs at least (the paid training's own checks), and what a good pilot wants. */
export const READY_MINIMUM = { labels: 0, real: 0, notReal: 0, checked: 10 };
export const READY_PILOT = { labels: 100, real: 30, notReal: 30, checked: 20 };

export async function readinessOf(store: Store, orgId: string) {
  const { MIN_TRAIN_LABELS } = require('./ai-models');
  const { MIN_EACH, examplesOf } = require('./ai-checkers');
  const { checkedByFamily } = require('./ai-benchmarks');
  const minimum = { ...READY_MINIMUM, labels: MIN_TRAIN_LABELS, real: MIN_EACH, notReal: MIN_EACH };
  const [fams, examples, checked] = await Promise.all([familiesOf(store, orgId), examplesOf(store, orgId).catch(() => [] as any[]), checkedByFamily(store, orgId).catch(() => new Map())]);
  const dec = new Map<string, { real: number, notReal: number }>();
  for (const e of examples) { const d = dec.get(e.family) || { real: 0, notReal: 0 }; if (e.label === '__not__') { d.notReal++; } else { d.real++; } dec.set(e.family, d); }
  const keys = new Set<string>([...fams.map((f: any) => f.family), ...dec.keys(), ...(checked as Map<string, string[]>).keys()]);
  const families = [...keys].map(family => {
    const f: any = fams.find((x: any) => x.family === family) || { family, pack: null, modality: null, labels: 0, images: 0, classes: [] };
    const d = dec.get(family) || { real: 0, notReal: 0 };
    const have = { labels: f.labels || 0, images: f.images || 0, real: d.real, notReal: d.notReal, checked: ((checked as Map<string, string[]>).get(family) || []).length };
    const short = (k: keyof typeof minimum, of: typeof minimum) => Math.max(0, of[k] - (have as any)[k]);
    // two things can be trained: a model of its own (from outlined findings, scored on images a second person checked),
    // and a checker (from the decisions on the AI's proposals: real, or not a defect); each has its own readiness
    const model: string[] = [], checker: string[] = [];
    if (short('labels', minimum)) { model.push(`review ${short('labels', minimum)} more outlined findings`); }
    if (short('checked', minimum)) { model.push(`have a second person check ${short('checked', minimum)} more images (Review › Checked)`); }
    if (short('real', minimum)) { checker.push(`confirm ${short('real', minimum)} more AI proposals as real defects`); }
    if (short('notReal', minimum)) { checker.push(`mark ${short('notReal', minimum)} more AI proposals as not a defect`); }
    const readyModel = !model.length, readyChecker = !checker.length;
    const good = readyModel && (['labels', 'checked'] as const).every(k => (have as any)[k] >= READY_PILOT[k])
      && (readyChecker ? (['real', 'notReal'] as const).every(k => (have as any)[k] >= READY_PILOT[k]) : true);
    return { family, pack: f.pack || null, modality: f.modality || null, classes: (f.classes || []).slice(0, 4), have,
             ready: readyModel, readyChecker, good, missing: model, missingChecker: checker };
  }).sort((a, b) => Number(b.ready) - Number(a.ready) || Number(b.readyChecker) - Number(a.readyChecker) || b.have.labels - a.have.labels);
  return { families, minimum, pilot: READY_PILOT };
}



/** The queue's run: a family's training set made and kept. */
export async function buildTrainingSet(store: Store, _uid: string, input: any, ctx: WorkContext) {
  const rec = await store.records.get('ai_training_sets', String(input?.setId || ''));
  if (!rec) { throw fail(404, 'This training set has been removed'); }
  await store.records.update('ai_training_sets', rec.id, () => ({ status: 'building' }));
  await ctx.progress('Gathering reviewed findings');
  const g = await gather(store, rec.orgId, rec.family);
  const fam = g.families.get(rec.family);
  const testSet = (await testImagesOf(store, rec.orgId)).get(rec.family) || null;     // its fixed test set (ai-benchmarks.ts): the test side
  const all = labelsOf(fam ? [...fam.candidates.values()] : [], testSet);
  // only the asset is learnt from (F4a part 2e, ../ai-regions.ts): each image's regions kept with it (the trainer masks
  // the rest); a label off them, and an image with none of the asset in view, left out
  await ctx.progress('Finding the asset in each image');
  const skipped: Record<string, number> = { ...all.skipped, offAsset: 0, noAsset: 0 };
  const images: LabelImage[] = [];
  for (const im of all.images) {
    const img = await store.records.get('images', im.imageId).catch(() => null);
    const where = img ? await regionsOf(store, img) : { regions: null };
    if (where.regions && !where.regions.length) { skipped.noAsset++; continue; }
    images.push(where.regions ? { ...im, regions: where.regions } : im);
  }
  const byImage = new Map(images.map(im => [im.imageId, im] as [string, LabelImage]));
  const labels = all.labels.filter(l => {
    const im = byImage.get(l.imageId);
    if (!im) { return false; }
    if (im.regions && !onRegions(l.points, im.regions, marginOf(im.width, im.height))) { skipped.offAsset++; return false; }
    return true;
  });
  if (!images.length) {
    await store.records.update('ai_training_sets', rec.id, () => ({ status: 'failed', error: 'No reviewed images for this family yet', builtAt: store.now() }));
    return { images: 0 };
  }
  const used = [...new Set(labels.map(l => l.classKey))].sort();
  // the organisation's own classes (not the catalogue's) are marked: never part of shared training
  const classes = used.map(k => ({ key: k, name: fam!.classes.get(k) || fam!.own.get(k) || k, ...(fam!.classes.has(k) ? {} : { own: true }) }));
  const coco = cocoOf(rec.family, classes, images, labels);
  const path = `ai/training/${rec.orgId}/${rec.id}/coco.json`, labelsPath = `ai/training/${rec.orgId}/${rec.id}/labels.json`;
  await writeFile(path, JSON.stringify(coco));
  // each label as it was learnt: the next corrections are counted from these
  await writeFile(labelsPath, JSON.stringify(Object.fromEntries(all.labels.map(l => [l.findingId, signatureOf(l)]))));
  const counts = countsOf(images, labels);
  const ts = testSet ? await testSetOf(store, rec.orgId, rec.family) : null;
  await store.records.update('ai_training_sets', rec.id, () => ({ status: 'ready', classes, counts, skipped, path, labelsPath, builtAt: store.now(),
                                                                  testSet: ts ? { version: ts.version, images: ts.imageIds.length } : null }));
  // made by itself: trained by itself too (a model to be approved before it is used: F4a part 2c)
  if (rec.trigger === 'auto') {
    // training is the commercial module's (Professional): without it, a set made by itself waits (extensions.ts api)
    const startTraining = require('../extensions').api('startTraining');
    if (!startTraining) { await store.records.update('ai_training_sets', rec.id, () => ({ training: { status: 'not started', reason: 'Training your own models: with Professional' } })); return { images: counts.images, labels: counts.labels }; }
    await startTraining(store, rec.createdBy, rec.orgId, rec.id, {}, rec.reportBase || '', 'auto')
      .catch(async (e: any) => store.records.update('ai_training_sets', rec.id, () => ({ training: { status: 'not started', reason: String(e?.message || e).slice(0, 300) } })));
  }
  return { images: counts.images, labels: counts.labels };
}

export function aiTrainingRoutes(store: Store, apiBase: (req: any) => string = () => ''): Router {
  const r = Router();
  const staff = async (orgId: string, uid: string) => { if (!(await isStaffIn(orgId, uid))) { throw fail(403, 'The organisation\'s staff see its training data'); } };
  const admin = async (orgId: string, uid: string) => {
    if (!(await can(uid, 'administer', { orgId }, 'organisation'))) { throw fail(403, 'The organisation\'s administrators make and remove training sets'); }
  };
  const setOf = async (orgId: string, id: string) => {
    const s = await store.records.get('ai_training_sets', id);
    if (!s || s.orgId !== orgId) { throw fail(404, 'No such training set'); }
    return s;
  };

  // Training readiness (every edition; decided 2026-12-01): per family, how its reviewed data compares with what
  // training needs (the paid training's own minimums) and with what a good pilot wants. Counts only: nothing trained.
  //   GET /v1/orgs/:orgId/ai/readiness  { families: [{ family, pack, modality, have: {...}, ready, good, missing: [...] }], minimum, pilot }
  r.get('/v1/orgs/:orgId/ai/readiness', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    res.json(await readinessOf(store, req.params.orgId));
  }));

  r.get('/v1/orgs/:orgId/ai/training', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    const sets = (await store.records.list('ai_training_sets', { orgId: req.params.orgId }))
      .sort((a: any, b: any) => String(a.family).localeCompare(String(b.family)) || Number(b.version) - Number(a.version));
    const org = await store.records.get('organisations', req.params.orgId);
    res.json({ families: await familiesOf(store, req.params.orgId), sets, learning: learningOf(org) });
  }));

  // Learning between training runs (ai-calibration.ts): what the built-in detector has learnt from the reviews, and
  // the switch for it (organisations.ai.calibrate; on unless turned off).  PUT { calibrate: boolean }
  r.get('/v1/orgs/:orgId/ai/calibration', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    const org = await store.records.get('organisations', req.params.orgId);
    const on = org?.ai?.calibrate !== false;
    res.json({ on, families: on ? await calibrationOf(store, req.params.orgId) : {}, settings: CAL });
  }));
  r.put('/v1/orgs/:orgId/ai/calibration', handler(async (req: any, res) => { 
    await admin(req.params.orgId, res.locals.uid);
    if (typeof req.body?.calibrate !== 'boolean') { throw fail(400, 'calibrate: true or false'); }
    await store.records.update('organisations', req.params.orgId, (o: any) => ({ ai: { ...(o?.ai || {}), calibrate: req.body.calibrate } }));
    res.json({ on: req.body.calibrate });
  }));



  r.get('/v1/orgs/:orgId/ai/training-sets/:id', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    const s = await setOf(req.params.orgId, req.params.id);
    res.json({ ...s, link: s.path && s.status !== 'failed' ? await readLink(s.path, 3600) : null });
  }));

  r.delete('/v1/orgs/:orgId/ai/training-sets/:id', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    const s = await setOf(req.params.orgId, req.params.id);
    if (['queued', 'building'].includes(s.status)) { throw fail(409, 'It is being made: wait for it'); }
    await store.records.update('ai_training_sets', s.id, () => ({ status: 'retired', retiredBy: res.locals.uid, retiredAt: store.now() }));
    res.json({ ok: true });
  }));
  return r;
}
