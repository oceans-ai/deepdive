/**
 * Detection runs on the platform's detector contract (the AI plan, F4a; docs/AI.md): an inspection's images sent to a
 * detector engine (the built-in open-vocabulary one, or an organisation's own) to look for the inspection's defect
 * classes; what it finds comes back as AI proposals on the images (annotations: their findings follow, with where they
 * came from), for reviewers to confirm or correct. Their corrections are what the trained models learn from.
 *
 *   POST /v1/inspections/:id/detect      { engineId?, scope: image|dataSet|all|images, imageId?, dataSet?, imageIds?, classes?: [keys] }
 *        queued (work kind detect, heavy, pool ai): the inspection's editors. Classes: the inspection's own that match
 *        the catalogue (by their profile class), those asked for when given
 *   POST /v1/ai/detect/report            the engine reports (the run's own token): processing {done, total}; ready
 *        {results, model, version}; failed {error}
 *   GET  /v1/inspections/:id/detect-runs its runs, newest first: its people
 *
 * The run's record (ai_runs): { projectId, engineId, status, total, done, found, unread (images the engine couldn't
 * look at: a run that read none has failed), model, version, error, taskId, jobId }.
 * A run again replaces its engine's earlier proposals on those images that no one has confirmed; people's own and
 * confirmed ones stay.
 *
 * The organisation's own models (F4a part 2c, api/ai-models.ts): engine `builtin-trained` runs the family's model in use
 * on the images of its capture (run.models), through the built-in detector, at its validation-best confidence. Each run
 * (of any engine) also starts a trial of the family's candidate on the same images: a shadow run (shadow, trialOf,
 * pairedRunId) whose results go to storage (ai/trials/), never shown as proposals; api/ai-trials.ts scores them.
 *
 *   GET  /v1/inspections/:id/ai-models   the organisation's models in use, and on trial, for this inspection's kind of
 *        asset: its people
 *
 * Only the asset is looked at (F4a part 2e, ../ai-regions.ts): each image's regions (the plan's modules in view) go
 * with it (images[].regions, in its pixels; engines mask the rest), detections off them are dropped, and an image with
 * none of the asset in view is not sent (run.regions {plan, model, whole, none}). An image that isn't placed is looked at whole.
 */
import { assertOpen } from './seals';
import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError, canEditProject } from '../access';
import { Store } from './store';
import { handler } from './http';
import { projectFor } from './guards';
import { writeFile } from './files';
import { signed } from './services';
import { enqueue, orgOf } from '../work/queue';
import { backgroundOf, promptOf, visualBackgroundOf } from '../ai-prompts';
import { calibrationOf, forRun } from '../ai-calibration';
import { queueCheck } from './ai-checkers';
import { aiLinks } from '../ai-images';
import { authHeaders } from './ai-engines';
import { classOfAsset, packOfClass } from '../packs';
import { modelLinks, modelsFor, thresholdOf } from './ai-models';
import { marginOf, onRegions, regionsOf } from '../ai-regions';
import type { WorkContext } from '../work/runner';
import { guarded } from '../net-guard';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
export const BUILTIN_DETECTOR = 'builtin-open-vocab';
/** The organisation's own trained models, run by the built-in detector. */
export const BUILTIN_TRAINED = 'builtin-trained';
const builtIn = (id: string) => id === BUILTIN_DETECTOR || id === BUILTIN_TRAINED;
const modelName = (m: any) => `${m.family} v${m.version}`;

/** The inspection's classes that match the catalogue: { key, name (the inspection's), prompts, modalities }. */
async function classesOf(store: Store, projectId: string, only: string[] | null) {
  const pack = await packOf(store, await store.records.get('projects', projectId).catch(() => null));
  const out = new Map<string, { key: string, name: string }>();
  for (const d of await store.records.list('tags', { projectId })) {
    for (const c of d.tags || []) {
      const key = c.profileClassKey || (c.local ? c.rollsUpTo : null);
      if (!key || c.status === 'inactive' || out.has(key) || (only && !only.includes(key))) { continue; }
      out.set(key, { key, name: String(c.tag || key) });
    }
  }
  return [...out.values()].map(c => ({ ...c, ...promptOf(c.key, c.name, pack) })).filter(c => c.modalities.length);
}

/** The engine a run goes to: its address and headers (the built-in's signed like any service call). */
async function engineCall(store: Store, orgId: string | null, engineId: string): Promise<{ url: string, net: any, headers: (body: any) => Promise<{ data: string, headers: any }> }> {
  if (builtIn(engineId)) {
    const base = (process.env.AI_DETECTOR_URL || '').replace(/\/$/, '');
    if (!base) { throw fail(422, 'The built-in detector is not set up on this installation (AI_DETECTOR_URL)'); }
    return { url: `${base}/detect`, net: { maxRedirects: 0 }, headers: (b: any) => signed(b, '') };
  }
  const e = okId(engineId) ? await store.records.get('ai_engines', engineId) : null;
  if (!e || e.deleted || e.orgId !== orgId || e.kind !== 'detector' || e.enabled === false) { throw fail(400, 'No such detector engine'); }
  const h = await authHeaders(e);
  // an organisation's own engine: connected through the checked lookup, never redirected (net-guard.ts)
  return { url: `${String(e.endpoint).replace(/\/$/, '')}/detect`, net: guarded('engines'), headers: async (b: any) => ({ data: JSON.stringify(b), headers: { 'content-type': 'application/json', ...h } }) };
}

/**
 * An organisation's own classifier engine (Admin › AI › Engines, kind classifier): its address for classifying the
 * candidates (the classifier contract, v1, docs/AI.md: POST <endpoint>/classify { items: [{ id, imageUrl, fallbackUrl?,
 * width, height, box, features }] } → { results: { id: { real: 0..1, classKey? } } }) and its sealed key's headers.
 */
export async function classifierCall(store: Store, orgId: string | null, engineId: string): Promise<{ url: string, headers: Record<string, string>, name: string, net: any }> {
  const e = okId(engineId) ? await store.records.get('ai_engines', engineId) : null;
  if (!e || e.deleted || e.orgId !== orgId || e.kind !== 'classifier' || e.enabled === false) { throw fail(400, 'No such classifier engine'); }
  return { url: `${String(e.endpoint).replace(/\/$/, '')}/classify`, headers: { 'content-type': 'application/json', ...(await authHeaders(e)) }, name: e.name, net: guarded('engines') };
}

const thermalOf = (img: any, set: any) => set?.dataType === 'thermal' || img?.camera === 'thermal' || !!img?.thermal;

/** The pack of an inspection's asset (what its model families are of). */
async function packOf(store: Store, project: any): Promise<string> {
  const asset = project?.assetId ? await store.records.get('assets', project.assetId).catch(() => null) : null;
  return packOfClass(classOfAsset(asset)).key;
}

/** Each image's capture (visual, thermal), by its data set. */
async function modalitiesOf(store: Store, images: any[]): Promise<Map<string, string>> {
  const sets = new Map<string, any>(), out = new Map<string, string>();
  for (const img of images) {
    if (img.folderPath && !sets.has(img.folderPath)) { sets.set(img.folderPath, await store.dataSet(img.folderPath).catch(() => null)); }
    out.set(img.id, thermalOf(img, sets.get(img.folderPath)) ? 'thermal' : 'visual');
  }
  return out;
}

const modelRef = (m: any) => ({ id: m.id, family: m.family, modality: m.modality, version: m.version, classes: (m.classes || []).map((c: any) => c.key) });

export async function startDetect(store: Store, uid: string, projectId: string, b: any, reportBase: string) {
  const project = await projectFor(store, projectId, uid, true);
  if (!(await canEditProject(project, uid))) { throw fail(403, 'You can\'t run AI on this inspection'); }
  assertOpen(project, { kind: 'new-finding' });   // no new proposals in a sealed inspection (I2)
  const engineId = String(b?.engineId || BUILTIN_DETECTOR);
  const scope = ['image', 'dataSet', 'all', 'images'].includes(b?.scope) ? b.scope : 'all';
  let images = (await store.records.list('images', { projectId })).filter((i: any) => !i.deleted && i.mediumFileUrl);
  if (scope === 'image') { images = images.filter((i: any) => i.id === b?.imageId); }
  if (scope === 'images') { const ids = new Set(Array.isArray(b?.imageIds) ? b.imageIds.map(String) : []); images = images.filter((i: any) => ids.has(i.id)); }
  if (scope === 'dataSet') { images = images.filter((i: any) => i.folderPath === b?.dataSet); }
  if (!images.length) { throw fail(400, 'No images to look at'); }
  if (images.length > 5000) { throw fail(400, 'At most 5,000 images at a time'); }
  const only = Array.isArray(b?.classes) && b.classes.length ? b.classes.map(String) : null;
  let classes = await classesOf(store, projectId, only);
  if (!classes.length) { throw fail(400, 'This inspection has no defect classes that match the catalogue to look for'); }
  await engineCall(store, project.domain || null, engineId);            // the engine is there before it is queued
  const modality = await modalitiesOf(store, images);
  const own = await modelsFor(store, project.domain || null, await packOf(store, project));
  let models: any[] | null = null;
  if (engineId === BUILTIN_TRAINED) {
    // the family's model in use for each capture; images of a capture without one are left out
    const caps = new Set(own.inUse.map((m: any) => m.modality));
    images = images.filter((i: any) => caps.has(modality.get(i.id)));
    if (!own.inUse.length) { throw fail(400, 'None of your models is in use for this kind of asset yet (Admin › AI › Your models)'); }
    if (!images.length) { throw fail(400, `Your models in use are for ${[...caps].join(' and ')} images: none here`); }
    const keys = new Set(own.inUse.flatMap((m: any) => (m.classes || []).map((c: any) => c.key)));
    classes = classes.filter(c => keys.has(c.key));
    if (!classes.length) { throw fail(400, 'Your models in use look for none of this inspection\'s classes'); }
    models = own.inUse.map(modelRef);
  }
  const runId = randomBytes(10).toString('hex');
  await store.records.create('ai_runs', runId, { projectId, assetId: project.assetId || null, domain: project.domain || null, engineId, status: 'queued',
    total: images.length, done: 0, found: 0, classes: classes.map(c => c.key), ...(models ? { models } : {}), createdBy: uid, createdAt: store.now() });
  const q = await enqueue(store, { type: 'detect', uid, orgId: orgOf(project), projectId, assetId: project.assetId || null, subject: `ai_runs/${runId}`,
                                   key: `detect:${runId}`, title: `AI: looking for ${classes.length} classes in ${images.length} image${images.length === 1 ? '' : 's'}`,
                                   input: { runId, imageIds: images.map((i: any) => i.id), reportBase } });
  await store.records.update('ai_runs', runId, () => ({ taskId: q.taskId }));
  // the candidates on trial look at the same images, quietly
  let trials = 0;
  for (const c of own.trials) {
    const mine = images.filter((i: any) => modality.get(i.id) === c.modality);
    const keys = new Set((c.classes || []).map((x: any) => x.key));
    const cls = classes.filter(x => keys.has(x.key));
    if (!mine.length || !cls.length || models?.some(x => x.id === c.id)) { continue; }
    const tid = randomBytes(10).toString('hex');
    await store.records.create('ai_runs', tid, { projectId, assetId: project.assetId || null, domain: project.domain || null, engineId: BUILTIN_TRAINED, status: 'queued',
      shadow: true, trialOf: c.id, pairedRunId: runId, models: [modelRef(c)], total: mine.length, done: 0, found: 0, classes: cls.map(x => x.key), createdBy: uid, createdAt: store.now() });
    const tq = await enqueue(store, { type: 'detect', uid, orgId: orgOf(project), projectId, assetId: project.assetId || null, subject: `ai_runs/${tid}`,
                                      key: `detect:${tid}`, title: `AI: trial of ${modelName(c)} (${mine.length} image${mine.length === 1 ? '' : 's'})`,
                                      input: { runId: tid, imageIds: mine.map((i: any) => i.id), reportBase } });
    await store.records.update('ai_runs', tid, () => ({ taskId: tq.taskId }));
    trials++;
  }
  return { runId, taskId: q.taskId, images: images.length, classes: classes.map(c => c.name), trials, ...(models ? { models: models.map(m => `${m.family} v${m.version}`) } : {}) };
}

/** New photos of an inspection looked at by the AI in use, when the organisation runs it on upload for their family
 *  (ai-levels.ts runOnUpload; media/prepare.ts asks once a photo is ready). One run for all the photos ready and not
 *  yet looked at this way, by the person who uploaded them; again while more come. */
export async function runOnUpload(store: Store, _uid: string, input: any) {
  const projectId = String(input?.projectId || ''), modality = input?.modality === 'thermal' ? 'thermal' : 'visual';
  const project = await store.records.get('projects', projectId).catch(() => null);
  if (!project || project.deleted) { return { skipped: 'no inspection' }; }
  const pack = await packOf(store, project);
  const org = project.domain ? await store.records.get('organisations', project.domain).catch(() => null) : null;
  const setting = org?.ai?.runOnUpload?.[`${pack}-${modality}`];
  if (!setting?.on) { return { skipped: 'not on' }; }
  let runs = 0;
  for (let round = 0; round < 5; round++) {
    const all = (await store.records.list('images', { projectId })).filter((i: any) => !i.deleted && i.mediumFileUrl && i.upload?.state === 'prepared' && !i.aiOnUpload);
    const mod = await modalitiesOf(store, all);
    const fresh = all.filter((i: any) => mod.get(i.id) === modality);
    if (!fresh.length) { break; }
    const own = await modelsFor(store, project.domain || null, pack);
    const engineId = own.inUse.some((m: any) => m.modality === modality) ? BUILTIN_TRAINED : BUILTIN_DETECTOR;
    const by = fresh[0].upload?.by || setting.by;
    const ids = fresh.map((i: any) => i.id);
    await store.records.updateMany('images', ids, { aiOnUpload: true });
    const ok = await startDetect(store, by, projectId, { engineId, scope: 'images', imageIds: ids }, input.reportBase || setting.reportBase || '')
      .then(() => true).catch((e: any) => { console.warn('AI on upload', projectId, e?.message || e); return false; });
    // not started (no classes to look for, say): the photos left as they were, for a later upload or a run by hand
    if (!ok) { await store.records.updateMany('images', ids, { aiOnUpload: false }); break; }
    runs++;
  }
  return { runs };
}

/** A family's engine in use measured on its test images (ai-levels.ts): a quiet run per inspection of them (shadow,
 *  measureId), its results kept in storage, never shown as proposals. The engine: the family's model in use, else the
 *  built-in first look. The runs' ids, or none (nothing to look for). */
export async function startMeasureRuns(store: Store, uid: string, orgId: string, family: { pack: string, modality: string, key: string },
                                       imageIds: string[], measureId: string, reportBase: string): Promise<{ runIds: string[], engine: any }> {
  const own = await modelsFor(store, orgId, family.pack);
  const model = own.inUse.find((m: any) => m.modality === family.modality) || null;
  const engine = model ? { engineId: BUILTIN_TRAINED, model: modelRef(model) } : { engineId: BUILTIN_DETECTOR, model: null };
  const byProject = new Map<string, string[]>();
  for (const id of imageIds) {
    const img = await store.records.get('images', id).catch(() => null);
    if (!img || img.deleted || !img.projectId) { continue; }
    byProject.set(img.projectId, [...(byProject.get(img.projectId) || []), id]);
  }
  const runIds: string[] = [];
  for (const [projectId, ids] of byProject) {
    const project = await store.records.get('projects', projectId).catch(() => null);
    if (!project) { continue; }
    let classes = await classesOf(store, projectId, null);
    if (model) { const keys = new Set((model.classes || []).map((c: any) => c.key)); classes = classes.filter(c => keys.has(c.key)); }
    if (!classes.length) { continue; }
    const id = randomBytes(10).toString('hex');
    await store.records.create('ai_runs', id, { projectId, assetId: project.assetId || null, domain: project.domain || null, engineId: engine.engineId, status: 'queued',
      shadow: true, measureId, family: family.key, ...(model ? { models: [modelRef(model)] } : {}), total: ids.length, done: 0, found: 0,
      classes: classes.map(c => c.key), createdBy: uid, createdAt: store.now() });
    const q = await enqueue(store, { type: 'detect', uid, orgId: orgOf(project), projectId, assetId: project.assetId || null, subject: `ai_runs/${id}`,
                                     key: `detect:${id}`, title: `AI: measuring ${model ? modelName(model) : 'the first look'} on checked images (${ids.length})`,
                                     input: { runId: id, imageIds: ids, reportBase } });
    await store.records.update('ai_runs', id, () => ({ taskId: q.taskId }));
    runIds.push(id);
  }
  return { runIds, engine };
}

/** The queue's run: the images and classes sent to the engine, held until it reports ready or failed. */
export async function runDetect(store: Store, uid: string, input: any, ctx: WorkContext) {
  const run = await store.records.get('ai_runs', String(input?.runId || ''));
  if (!run) { throw fail(404, 'This run has been removed'); }
  const project = await store.records.get('projects', run.projectId);
  const classes = await classesOf(store, run.projectId, run.classes);
  const sets = new Map<string, any>();
  const images: any[] = [];
  const counts = { plan: 0, model: 0, whole: 0, none: 0 };
  for (const id of input.imageIds || []) {
    const img = await store.records.get('images', id);
    if (!img || img.deleted || img.projectId !== run.projectId) { continue; }
    const links = await aiLinks(img, 6 * 3600, !builtIn(run.engineId));   // the original, when it holds more
    if (!links) { continue; }
    if (img.folderPath && !sets.has(img.folderPath)) { sets.set(img.folderPath, await store.dataSet(img.folderPath).catch(() => null)); }
    // only the asset's components in view are looked at; an image with none of them is not sent
    const where = await regionsOf(store, img);
    if (where.regions && !where.regions.length) { counts.none++; continue; }
    counts[where.regions ? (where.source || 'plan') : 'whole']++;
    // the built-in detector reads by the store's inside address; an organisation's engine, outside, by the public one.
    // width and height: the medium copy's, the pixels regions and results are in (the original is scaled to them)
    images.push({ ...(where.regions ? { regions: where.regions } : {}), id: img.id, url: links.url, ...(links.fallbackUrl ? { fallbackUrl: links.fallbackUrl } : {}), width: Number(img.mediumFileSize?.width) || null, height: Number(img.mediumFileSize?.height) || null,
                  modality: thermalOf(img, sets.get(img.folderPath)) ? 'thermal' : 'visual' });
  }
  // the built-in detector as this organisation's reviewers have adjusted it (ai-calibration.ts): floors, background learnt
  const pack = await packOf(store, project);
  const cal = run.engineId === BUILTIN_DETECTOR ? forRun(await calibrationOf(store, project?.domain || null), pack, classes.map(c => c.key)) : { floors: {}, learnt: {} };
  await store.records.update('ai_runs', run.id, () => ({ regions: counts, calibration: cal }));
  if (!images.length) { throw fail(422, counts.none ? 'None of these images shows the asset (no module of the plan in view)' : 'The images are no longer there'); }
  const jobId = randomBytes(6).toString('hex'), token = randomBytes(24).toString('hex');
  await store.records.update('ai_runs', run.id, () => ({ status: 'queued', jobId, reportHash: sha256(token), taskId: ctx.item.id, error: null, total: images.length }));
  const call = await engineCall(store, project?.domain || null, run.engineId);
  // the organisation's own models: their files by link, each at the confidence that did best on validation
  let models: any[] | undefined;
  if (run.engineId === BUILTIN_TRAINED) {
    models = [];
    for (const ref of run.models || []) {
      const m = await store.records.get('ai_models', ref.id);
      if (!m || m.status !== 'ready') { continue; }
      models.push({ id: m.id, modality: m.modality, threshold: thresholdOf(m), files: await modelLinks(m) });
    }
    if (!models.length) { throw fail(422, 'Its model is no longer there'); }
  }
  const body = { jobId, model: run.engineId, classes: classes.map(c => ({ key: c.key, name: c.name, prompts: c.prompts, modalities: c.modalities, minConfidence: c.minConfidence, maxArea: c.maxArea,
                                                                         ...((cal.floors as any)[c.key] ? { floors: (cal.floors as any)[c.key] } : {}) })),
                 background: backgroundOf(pack), visualBackground: visualBackgroundOf(pack), learnedBackground: cal.learnt,
                 images, ...(models ? { models } : {}), context: { assetClass: null, inspectionId: run.projectId },
                 callback: { url: `${input.reportBase}/v1/ai/detect/report`, token } };
  const req = await call.headers(body);
  await axios.post(call.url, req.data, { headers: req.headers, timeout: 60000, ...call.net }).catch((e: any) => {
    const status = e?.response?.status;
    throw fail(!status || status >= 502 ? 503 : 400, e?.response?.data?.message || 'The detector is not available');
  });
  for (;;) {
    ctx.check();
    await new Promise(res => setTimeout(res, 3000));
    const cur = await store.records.get('ai_runs', run.id);
    if (!cur || cur.jobId !== jobId) { return { replaced: true }; }
    if (cur.status === 'ready') {
      // its proposals checked by the organisation's checker, if it has one (ai-checkers.ts; they become findings meanwhile)
      if (!run.shadow) { await queueCheck(store, run.projectId, uid, input.imageIds || null, true).catch(() => null); }
      return { status: 'ready', found: cur.found, images: cur.total };
    }
    if (cur.status === 'failed') { throw fail(422, cur.error || 'The detector failed'); }
    await ctx.progress(`Looking at the images (${cur.done || 0} of ${cur.total || images.length})`);
  }
}

/** One image's detections written as AI proposals on it (its findings follow: jobs/findings.ts), replacing its engine's unconfirmed ones. */
async function annotate(store: Store, run: any, item: any, classes: Map<string, { name: string }>, model: string, version: string): Promise<number> {
  // the organisation's own model that looked at it: named by its family and version
  const own = item?.modelId ? (run.models || []).find((m: any) => m.id === item.modelId) : null;
  if (own) { model = own.family; version = String(own.version); }
  const img = okId(item?.imageId) ? await store.records.get('images', item.imageId) : null;
  if (!img || img.projectId !== run.projectId) { return 0; }
  const where = await regionsOf(store, img);
  const margin = marginOf(Number(img.mediumFileSize?.width), Number(img.mediumFileSize?.height));
  const dets = (Array.isArray(item.detections) ? item.detections : []).filter((d: any) => classes.has(d?.class) && Array.isArray(d.points) && d.points.length >= 6
    && d.points.every((v: any) => Number.isFinite(Number(v))))
    // off the asset's components: dropped (whatever the engine did with the regions)
    .filter((d: any) => !where.regions || onRegions(d.points.map(Number), where.regions, margin)).slice(0, 200);
  const set = img.folderPath ? await store.dataSet(img.folderPath).catch(() => null) : null;
  const field = thermalOf(img, set) ? 'thermalPolygons' : 'polygons';
  const made = dets.map((d: any) => {
    const pts = d.points.map((v: any) => Math.round(Number(v) * 10) / 10);
    return {
      id: randomBytes(16).toString('hex'), tag: classes.get(d.class)!.name, sensitive: '1', hasContext: false, aiEngineGenerated: true, verifiedAnnotations: false,
      confidence: Number(d.confidence) || 0, polygon: { points: pts.map(String), closedType: d.shape === 'rectangle' ? 'rectangle' : 'polygon' },
      ai: { engineId: run.engineId, model, version, runId: run.id, confidence: Number(d.confidence) || 0, ...(own ? { modelId: own.id } : {}),
            proposed: { defectClass: classes.get(d.class)!.name, classKey: d.class, shape: d.shape || 'polygon', points: pts } },
    };
  });
  const existing = (await store.records.list('annotations', { imageId: img.id }))[0];
  const mine = (p: any) => p?.aiEngineGenerated && !p.verifiedAnnotations && p.ai?.engineId === run.engineId;
  if (!existing) {
    if (made.length) { await store.records.add('annotations', { imageId: img.id, projectId: run.projectId, isAIDetection: true, [field]: made }); }
  } else {
    await store.records.update('annotations', existing.id, cur => ({ [field]: [...(Array.isArray(cur[field]) ? cur[field] : []).filter((p: any) => !mine(p)), ...made] }));
  }
  return made.length;
}

export async function reportDetect(store: Store, b: any): Promise<boolean> {
  const runs = typeof b?.jobId === 'string' ? await store.records.list('ai_runs', { jobId: b.jobId }) : [];
  const run = runs[0];
  if (!run || !run.reportHash || typeof b?.token !== 'string' || run.reportHash !== sha256(b.token)) { return false; }
  const status = String(b.status || '');
  if (status === 'processing') {
    await store.records.update('ai_runs', run.id, c => c.jobId === run.jobId ? { status: 'processing', done: Number(b.done) || 0, total: Number(b.total) || c.total } : null);
    return true;
  }
  if (status === 'failed') {
    await store.records.update('ai_runs', run.id, () => ({ status: 'failed', error: String(b.error || 'The detector failed').slice(0, 300), reportHash: null, finishedAt: store.now() }));
    if (run.measureId) { await require('./ai-levels').scoreMeasure(store, run.measureId).catch((e: any) => console.warn('measure', e?.message || e)); }
    return true;
  }
  if (status !== 'ready') { throw fail(400, 'A status: processing, ready or failed'); }
  const classes = new Map((await classesOf(store, run.projectId, run.classes)).map(c => [c.key, { name: c.name }] as [string, { name: string }]));
  const model = String(b.model || run.engineId).slice(0, 200), version = String(b.version ?? '').slice(0, 50);
  if (run.shadow) {
    // a trial: what it found kept for scoring (api/ai-trials.ts), not shown
    const results: any[] = [];
    for (const it of (Array.isArray(b.results) ? b.results : []).slice(0, 5000)) {
      const img = okId(it?.imageId) ? await store.records.get('images', it.imageId) : null;
      const where = img ? await regionsOf(store, img) : { regions: null };
      const margin = marginOf(Number(img?.mediumFileSize?.width), Number(img?.mediumFileSize?.height));
      results.push({ imageId: String(it?.imageId || ''), error: it?.error ? String(it.error).slice(0, 200) : undefined,
        detections: (Array.isArray(it?.detections) ? it.detections : []).filter((d: any) => classes.has(d?.class) && Array.isArray(d.points) && d.points.length >= 6)
          .filter((d: any) => !where.regions || onRegions(d.points.map(Number), where.regions, margin)).slice(0, 200)
          .map((d: any) => ({ class: d.class, confidence: Number(d.confidence) || 0, shape: d.shape || 'polygon', points: d.points.map((v: any) => Math.round(Number(v) * 10) / 10) })) });
    }
    // a measuring run's (ai-levels.ts), or a trial's
    const path = run.measureId ? `ai/measures/${run.domain || 'none'}/${run.measureId}/${run.id}.json` : `ai/trials/${run.domain || 'none'}/${run.trialOf}/${run.id}.json`;
    await writeFile(path, JSON.stringify({ runId: run.id, pairedRunId: run.pairedRunId || null, modelId: run.trialOf || null, measureId: run.measureId || null, results }));
    const read = results.filter((r: any) => !r.error);
    await store.records.update('ai_runs', run.id, () => ({ status: read.length || !results.length ? 'ready' : 'failed', resultsPath: path, done: read.length, unread: results.length - read.length,
      found: read.reduce((n: number, r: any) => n + r.detections.length, 0), model, version, reportHash: null, finishedAt: store.now(),
      ...(read.length || !results.length ? {} : { error: `The engine couldn't look at the images (${results.length})` }) }));
    if (run.measureId) { await require('./ai-levels').scoreMeasure(store, run.measureId).catch((e: any) => console.warn('measure', e?.message || e)); }
    return true;
  }
  let found = 0, images = 0, unread = 0;
  for (const item of (Array.isArray(b.results) ? b.results : []).slice(0, 5000)) {
    // an image the engine couldn't read or look at says so (its earlier proposals stay)
    if (item?.error) { unread++; continue; }
    found += await annotate(store, run, item, classes, model, version);
    images++;
  }
  if (!images && unread) {
    await store.records.update('ai_runs', run.id, () => ({ status: 'failed', error: `The engine couldn't look at the images (${unread})`, unread, reportHash: null, finishedAt: store.now() }));
    return true;
  }
  await store.records.update('ai_runs', run.id, () => ({ status: 'ready', found, done: images, unread, model, version, reportHash: null, finishedAt: store.now() }));
  return true;
}

export function aiDetectRoutes(store: Store, apiBase: (req: any) => string): Router {
  const r = Router();
  r.post('/v1/inspections/:id/detect', handler(async (req: any, res) => { res.json(await startDetect(store, res.locals.uid, req.params.id, req.body || {}, apiBase(req))); }));
  r.get('/v1/inspections/:id/ai-models', handler(async (req: any, res) => {
    const project = await projectFor(store, req.params.id, res.locals.uid, false);
    const own = await modelsFor(store, project.domain || null, await packOf(store, project));
    const v = (m: any) => ({ ...modelRef(m), name: modelName(m), threshold: thresholdOf(m), test: m.metrics?.test?.map50 ?? null });
    res.json({ inUse: own.inUse.map(v), trials: own.trials.map(v) });
  }));
  r.get('/v1/inspections/:id/detect-runs', handler(async (req: any, res) => {
    const project = await projectFor(store, req.params.id, res.locals.uid, false);
    const runs = (await store.records.list('ai_runs', { projectId: project.id })).sort((a: any, b: any) => String(b.createdAt?.$time || b.createdAt).localeCompare(String(a.createdAt?.$time || a.createdAt)));
    res.json({ runs: runs.slice(0, 50).map(({ reportHash, jobId, ...x }: any) => { void reportHash; void jobId; return x; }) });
  }));
  return r;
}

/** The engine's report: a route without the user's sign-in (the run's own token is the check). */
export function aiDetectReportRoute(store: Store): Router {
  const r = Router();
  r.post('/v1/ai/detect/report', handler(async (req: any, res) => {
    if (!(await reportDetect(store, req.body || {}))) { throw fail(403, 'Not this run'); }
    res.json({ ok: true });
  }));
  return r;
}
