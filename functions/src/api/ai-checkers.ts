/**
 * The checker (relearning step 3, docs/AI.md "Relearning: find, then check"; services/ai-trainer/checker.py): for each
 * candidate a scan or the built-in AI found, on its crop, is it real, and what is it. Learnt per organisation and family
 * (pack and capture) from its reviewers' decisions on exactly those candidates; then every new scan's and AI run's
 * candidates are checked, and each finding says what the checker made of it (finding.check). It removes nothing:
 * reviewers decide; the checker's doubt orders and filters their work.
 *
 * With the family's fixed test set (ai-benchmarks.ts: images a second person checked), a checker never learns from
 * its images' candidates and is scored on them; a new one is put in use only when it beats the one in use there (on the
 * same version of the test set); otherwise it is kept, not in use, with why. Without one, a new checker is used on its
 * cross-validation, and says so.
 *
 *   GET    /v1/orgs/:orgId/ai/checkers           the families' examples (real / not) and the checkers learnt
 *   POST   /v1/orgs/:orgId/ai/checkers           { family } a checker learnt (administrators); queued
 *   DELETE /v1/orgs/:orgId/ai/checkers/:id       retired (the one before it, if ready, is used again)
 *   POST   /v1/inspections/:id/check             { imageIds?, engineId? } the inspection's candidates checked again (editors);
 *                                                 engineId: by the organisation's own classifier engine (ai-detect.ts classifierCall)
 *
 * Examples, each a candidate and its decision:
 *   real   a scan's or the AI's finding reviewed, checked or accepted (its class as it is now, so a reclassified one
 *          teaches its right class); one still standing on an image marked reviewed (every defect on it marked)
 *   not    a candidate marked wrong as not a defect (a shadow, ground, a reflection, a frame, something else); one
 *          marked wrong with no reason, at half weight; real but too minor, or a duplicate: not an example
 *
 * Fixed candidates on visual images (zonesOf): where the zero-shot AI can't find the defects (solar modules) or a
 * structure is best looked at piece by piece (a blade along its length, a tower), every module wholly in view of an
 * image placed on the plant layout, else patches along each part of the asset a 3D model places in it. They are learnt
 * from (a finding on one: that module or patch, real, as its class; one with no finding on an image marked reviewed:
 * not a defect, at half weight, a few an image) and checked (each with no finding on it, on images not yet reviewed:
 * those the checker is fairly sure of (FILE_AT) filed as proposals, origin 'checker', for review).
 */
import { randomBytes } from 'crypto';
import axios from 'axios';
import { Router } from 'express';
import { AccessError, can, canEditProject, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { serviceReadLink, serviceWriteLink } from './files';
import { aiLinks } from '../ai-images';
import { signed } from './services';
import { enqueue } from '../work/queue';
import type { WorkContext } from '../work/runner';
import { classOfAsset, packOfClass } from '../packs';
import { REJECT_REASONS } from '../ai-feedback';
import { projectFor } from './guards';
import { testImagesOf, testSetOf } from './ai-benchmarks';
import { planModules, regionsOf } from '../ai-regions';

const fail = (status: number, message: string) => new AccessError(status, message);
export const MIN_EACH = 10;                       // real and not-real examples a checker needs at least
const ORIGINS = ['thermal-scan', 'ai', 'visual-scan', 'checker'];
const MAX_ZONES = 150;                            // fixed candidates an image at most
const CLEAN_PER_IMAGE = 6;                        // clean modules or patches an image learnt from (as not a defect)
const FILE_AT = 0.7;                              // a module or patch filed as a proposal only when the checker is this sure
const REVIEWED = ['reviewed', 'checked'];
const MIN_TEST = 3;                               // real and not-real candidates on the test set to score a checker on it

function trainerBase(): string {
  const base = (process.env.AI_TRAINER_URL || '').replace(/\/$/, '');
  if (!base) { throw fail(422, 'The trainer is not set up on this installation (AI_TRAINER_URL)'); }
  return base;
}

const modalityOf = (x: any) => (x?.kind === 'thermal' || x?.modality === 'thermal' || (!x?.kind && x?.thermal)) ? 'thermal' : 'visual';
const familyOf = (assetClass: string | null, modality: string) => `${packOfClass(assetClass).key}-${modality}`;

/** A geometry's box [x0, y0, x1, y1] (in its image's medium copy pixels). */
function boxOf(g: any): number[] | null {
  const p = Array.isArray(g?.points) ? g.points.map(Number) : [];
  if (p.length < 4 || !p.every(Number.isFinite)) { return null; }
  const xs = p.filter((_: number, i: number) => i % 2 === 0), ys = p.filter((_: number, i: number) => i % 2 === 1);
  const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return b[2] - b[0] >= 1 && b[3] - b[1] >= 1 ? b : null;
}

/** Whether a point is inside a polygon ([x, y, ...]). */
function inside(poly: number[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) { hit = !hit; }
  }
  return hit;
}

const overlaps = (a: number[], b: number[]) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const rectOf = (b: number[]) => [b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]];

/** An image's fixed candidates: its modules wholly in view (placed on the plant layout), else patches along each part of
 *  the asset a 3D model places in it (a blade's, a tower's: squares about the part's width, kept where mostly on it). */
export async function zonesOf(store: Store, img: any): Promise<{ key: string, box: number[], poly: number[] }[]> {
  const mods = await planModules(store, img).catch(() => null);
  if (mods) {
    return mods.map(m => ({ key: `module:${m.id}`, poly: m.poly, box: boxOf({ points: m.poly })! })).filter(z => z.box).slice(0, MAX_ZONES);
  }
  const r = await regionsOf(store, img).catch(() => null);
  if (r?.source !== 'model' || !r.parts) { return []; }
  const out: { key: string, box: number[], poly: number[] }[] = [];
  for (const [part, polys] of Object.entries(r.parts)) {
    (polys as number[][]).forEach((poly, pi) => {
      const n = poly.length / 2;
      if (n < 3) { return; }
      let area = 0, per = 0, mx = 0, my = 0;
      for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
        area += poly[j] * poly[i + 1] - poly[i] * poly[j + 1];
        per += Math.hypot(poly[i] - poly[j], poly[i + 1] - poly[j + 1]);
        mx += poly[i] / n; my += poly[i + 1] / n;
      }
      // its main axis (the outline's spread), its length along it and width across
      let sxx = 0, syy = 0, sxy = 0;
      for (let i = 0; i < poly.length; i += 2) { const dx = poly[i] - mx, dy = poly[i + 1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ax = [Math.cos(th), Math.sin(th)], ac = [-ax[1], ax[0]];
      const along = (i: number) => (poly[i] - mx) * ax[0] + (poly[i + 1] - my) * ax[1], across = (i: number) => (poly[i] - mx) * ac[0] + (poly[i + 1] - my) * ac[1];
      const ts: number[] = [], ss: number[] = [];
      for (let i = 0; i < poly.length; i += 2) { ts.push(along(i)); ss.push(across(i)); }
      const width = per ? Math.abs(area / 2) / (per / 2) : 0;                 // a long thin part's width: its area over its length
      const side = Math.max(48, Math.min(200, 1.2 * width || 96));
      let k = 0;
      for (let t = Math.min(...ts) + side / 2; t <= Math.max(...ts) - side / 4; t += side) {
        for (let u = Math.min(...ss) + side / 2; u <= Math.max(...ss) + side / 4; u += side) {
          const cx = mx + t * ax[0] + u * ac[0], cy = my + t * ax[1] + u * ac[1];
          if (!inside(poly, cx, cy)) { continue; }
          const p = [cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2];
          out.push({ key: `${part}:${pi}:${k++}`, box: p, poly: rectOf(p) });
        }
      }
    });
  }
  return out.slice(0, MAX_ZONES);
}

/** What the scan or the AI measured of a candidate (checker.py measured). */
function featuresOf(x: any) {
  const t = x?.thermal || {}, pv = t.pv || {};
  return { deltaT: t.deltaT ?? null, areaPx: t.areaPx ?? null, pattern: pv.pattern ?? null, view: pv.view ?? null, seen: pv.views?.seen ?? null,
           confirmed: pv.views?.confirmed ?? null, edgeOnly: !!pv.edgeOnly, confidence: x?.ai?.confidence ?? x?.confidence ?? null,
           origin: x?.origin === 'ai' || x?.ai ? 'ai' : 'scan' };
}

/** The organisation's examples (unlinked: { family, imageId, box, label, weight, features }). */
export async function examplesOf(store: Store, orgId: string): Promise<any[]> {
  const assets = new Map<string, any>();
  const classOf = async (id: string | null) => {
    if (!id) { return null; }
    if (!assets.has(id)) { assets.set(id, await store.records.get('assets', id).catch(() => null)); }
    return classOfAsset(assets.get(id));
  };
  const reviewed = new Set<string>();
  for (const e of await store.records.list('evidence', { domain: orgId })) {
    if (e.source?.collection === 'images' && e.source.id && REVIEWED.includes(e.reviewStatus)) { reviewed.add(e.source.id); }
  }
  const out: any[] = [];
  const zones = new Map<string, Promise<{ key: string, box: number[], poly: number[] }[]>>();
  const imgs = new Map<string, any>();
  const imageOf = async (id: string) => { if (!imgs.has(id)) { imgs.set(id, await store.records.get('images', id).catch(() => null)); } return imgs.get(id); };
  const zonesAt = async (id: string) => {
    if (!zones.has(id)) { zones.set(id, (async () => { const im = await imageOf(id); return im && !im.deleted && !im.thermal ? zonesOf(store, im) : []; })()); }
    return zones.get(id)!;
  };
  const byImage = new Map<string, number[][]>();                    // every finding's box on an image (a module or patch with one isn't clean)
  const allFindings = await store.records.list('findings', { domain: orgId });
  for (const f of allFindings) { const b = !f.deleted && f.imageId ? boxOf(f.geometry) : null; if (b) { byImage.set(f.imageId, [...(byImage.get(f.imageId) || []), b]); } }
  // close-up crops of defects (a data set marked so, e.g. from another inspector's report): their reviewed findings are
  // real examples though drawn by hand, as the crop is what the checker is shown
  const sets = new Map<string, Promise<any>>();
  const closeUp = async (imageId: string) => {
    const im = await imageOf(imageId);
    const path = im?.folderPath || null;
    if (!path) { return false; }
    if (!sets.has(path)) { sets.set(path, store.dataSet(path).catch(() => null)); }
    return (await sets.get(path))?.closeUps === true;
  };
  for (const f of allFindings) {
    if (f.deleted || f.status === 'removed' || !f.imageId || (!ORIGINS.includes(f.origin) && !(await closeUp(f.imageId)))) { continue; }
    const label = f.standardClassKey || f.classKey;
    const box = boxOf(f.geometry);
    const decided = REVIEWED.includes(f.reviewStatus) || f.aiStatus === 'accepted' || reviewed.has(f.imageId);
    if (!label || !box || !decided) { continue; }
    // on a visual image with fixed candidates: the module or patch it is on, as the checker will be shown it
    let at = box;
    if (modalityOf(f) === 'visual') {
      const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
      const z = (await zonesAt(f.imageId)).find(z => inside(z.poly, cx, cy));
      if (z) { at = z.box; }
    }
    out.push({ id: f.id, family: familyOf(await classOf(f.assetId || null), modalityOf(f)), imageId: f.imageId, box: at, label: String(label), weight: 1, features: featuresOf(f),
               reference: f.thermal?.reference ?? null });
  }
  // clean modules and patches: on visual images marked reviewed, those with no finding on them, a few an image
  for (const id of reviewed) {
    const im = await imageOf(id);
    if (!im || im.deleted || im.thermal) { continue; }
    const taken = byImage.get(id) || [];
    const clean = (await zonesAt(id)).filter(z => !taken.some(b => overlaps(b, z.box)));
    const step = Math.max(1, Math.floor(clean.length / CLEAN_PER_IMAGE));
    const family = familyOf(await classOf(im.assetId || null), 'visual');
    clean.filter((_, i) => i % step === 0).slice(0, CLEAN_PER_IMAGE).forEach(z =>
      out.push({ id: `zone:${id}:${z.key}`, family, imageId: id, box: z.box, label: '__not__', weight: 0.5, features: { origin: 'zone' }, reference: null }));
  }
  for (const e of await store.records.list('ai_feedback', { orgId })) {
    if (e.event !== 'rejected' || !e.imageId) { continue; }
    const teaches = e.reason ? REJECT_REASONS[e.reason]?.teaches : 'negative';
    const box = boxOf(e.geometry);
    if (teaches !== 'negative' || !box) { continue; }
    out.push({ id: `fb:${e.findingId || randomBytes(4).toString('hex')}`, family: familyOf(e.assetClass || null, modalityOf(e)), imageId: e.imageId, box, label: '__not__',
               weight: e.reason ? 1 : 0.5, features: featuresOf(e), reference: e.thermal?.reference ?? null });
  }
  return out;
}

/** Where the trainer cuts a candidate from: its image's temperature map (thermal) or its original (visual). */
async function sourceOf(store: Store, imageId: string, family: string, cache: Map<string, any>): Promise<any | null> {
  if (!cache.has(imageId)) {
    const img = await store.records.get('images', imageId).catch(() => null);
    let src: any = null;
    if (img && !img.deleted) {
      const width = Number(img.mediumFileSize?.width) || null, height = Number(img.mediumFileSize?.height) || null;
      if (family.endsWith('-thermal')) {
        const t = img.thermal;
        if (t?.mapPath && t.width && t.height && width && height) {
          src = { mapUrl: await serviceReadLink(t.mapPath, 6 * 3600), mapWidth: Number(t.width), mapHeight: Number(t.height), width, height, reference: t.scan?.reference ?? null };
        }
      } else {
        const links = await aiLinks(img, 6 * 3600);
        if (links && width && height) { src = { imageUrl: links.url, width, height }; }
      }
    }
    cache.set(imageId, src);
  }
  return cache.get(imageId);
}

/** The family's checker in use: the one put in use (step 5), else (checkers from before) its latest ready not set aside. */
/** The kind of data (family) whose checker an organisation may use without Professional (decided 2026-12-01: the
 *  checker for one kind of data in every edition, on the customer's own CPU): its first one learnt; none yet: any. */
export async function freeFamily(store: Store, orgId: string): Promise<string | null> {
  const all = (await store.records.list('ai_checkers', { orgId })).filter((c: any) => !c.retired && c.status !== 'failed')
    .sort((a: any, b: any) => String(a.createdAt?.$time || a.createdAt || '').localeCompare(String(b.createdAt?.$time || b.createdAt || '')));
  return all[0]?.family || null;
}

/** Whether this organisation may learn or use a checker for this family: every family with Professional, else one. */
export async function checkerAllowed(store: Store, orgId: string, family: string): Promise<boolean> {
  if (await require('../features').featureAllowed(store, 'ai-checker-all')) { return true; }
  const free = await freeFamily(store, orgId);
  return !free || free === family;
}

export async function checkerInUse(store: Store, orgId: string, family: string): Promise<any | null> {
  if (!(await checkerAllowed(store, orgId, family))) { return null; }   // another kind of data than the free one: Professional (kept, not used)
  const ready = (await store.records.list('ai_checkers', { orgId })).filter((c: any) => c.family === family && c.status === 'ready' && !c.retired)
    .sort((a: any, b: any) => Number(b.version) - Number(a.version));
  return ready.find((c: any) => c.inUse === true) || ready.find((c: any) => c.inUse !== false) || null;
}

/** A checker scored on the family's test set: { version, n, accuracy, realRecall, notRecall }, or null when the test set has
 *  too few decided candidates to say. */
export async function scoreOnTestSet(store: Store, c: any): Promise<any | null> {
  const ts = await testSetOf(store, c.orgId, c.family);
  if (!ts || !c.path) { return null; }
  const on = new Set(ts.imageIds);
  const cache = new Map<string, any>(), items: any[] = [], truth = new Map<string, string>();
  for (const e of (await examplesOf(store, c.orgId)).filter(x => x.family === c.family && on.has(x.imageId))) {
    const src = await sourceOf(store, e.imageId, c.family, cache);
    if (!src) { continue; }
    items.push({ id: e.id, box: e.box, features: e.features, ...src, ...(e.reference != null ? { reference: e.reference } : {}) });
    truth.set(e.id, e.label);
  }
  const real = [...truth.values()].filter(l => l !== '__not__').length, not = truth.size - real;
  if (real < MIN_TEST || not < MIN_TEST) { return null; }
  const req = await signed({ model: await serviceReadLink(c.path, 3600), items }, '');
  const r = await axios.post(`${trainerBase()}/check/run`, req.data, { headers: req.headers, timeout: 1800e3, maxRedirects: 0, maxBodyLength: Infinity })
    .catch((e: any) => { throw fail(503, e?.response?.data?.message || 'The trainer is not available'); });
  let right = 0, realFound = 0, notFound = 0;
  for (const [id, v] of Object.entries<any>(r.data.results || {})) {
    const t = truth.get(id), isReal = t !== '__not__', said = Number(v.real) >= 0.5;
    if (isReal && said) { realFound++; if (!v.classKey || v.classKey === t) { right++; } }
    if (!isReal && !said) { notFound++; right++; }
  }
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return { version: ts.version, n: truth.size, real, notReal: not, accuracy: r3(right / truth.size), realRecall: r3(realFound / real), notRecall: r3(notFound / not), at: store.now() };
}

/** A checker ready: scored on the test set, and put in use if it beats the one in use there (or there is no test set). */
async function decideUse(store: Store, c: any): Promise<void> {
  const bench = await scoreOnTestSet(store, c).catch(() => null);
  const cur = await checkerInUse(store, c.orgId, c.family);
  const use = async (why: string) => {
    for (const o of (await store.records.list('ai_checkers', { orgId: c.orgId })).filter((x: any) => x.family === c.family && x.id !== c.id && x.inUse !== false)) {
      await store.records.update('ai_checkers', o.id, () => ({ inUse: false }));
    }
    await store.records.update('ai_checkers', c.id, () => ({ inUse: true, bench, why }));
  };
  if (!bench) { return use((await testSetOf(store, c.orgId, c.family)) ? 'its test set has too few decided candidates to score on: in use on its cross-validation'
                                                                       : 'no test set yet: in use on its cross-validation'); }
  if (!cur || cur.id === c.id) { return use(`in use: ${Math.round(bench.accuracy * 100)} % right on the test set v${bench.version}`); }
  const theirs = cur.bench?.version === bench.version ? cur.bench : await scoreOnTestSet(store, cur).catch(() => null);
  if (theirs && cur.bench?.version !== bench.version) { await store.records.update('ai_checkers', cur.id, () => ({ bench: theirs })); }
  if (!theirs || bench.accuracy > theirs.accuracy) {
    return use(`in use: ${Math.round(bench.accuracy * 100)} % right on the test set v${bench.version}, against ${theirs ? Math.round(theirs.accuracy * 100) + ' %' : 'no score'} of v${cur.version}`);
  }
  await store.records.update('ai_checkers', c.id, () => ({ inUse: false, bench,
    why: `kept, not in use: ${Math.round(bench.accuracy * 100)} % right on the test set v${bench.version}, not better than v${cur.version} in use (${Math.round(theirs.accuracy * 100)} %)` }));
}

/** The work: the family's checkers scored again on its test set (it was made or grown). */
export async function runScoreCheckers(store: Store, _uid: string, input: any, ctx: WorkContext) {
  let n = 0;
  for (const c of (await store.records.list('ai_checkers', { orgId: String(input?.orgId || '') })).filter((x: any) => x.family === input?.family && x.status === 'ready' && !x.retired)) {
    await ctx.progress(`Scoring v${c.version} on the test set`);
    const bench = await scoreOnTestSet(store, c);
    await store.records.update('ai_checkers', c.id, () => ({ bench }));
    n++;
  }
  return { scored: n };
}

/** The work: a checker learnt from the family's examples. */
export async function runTrainChecker(store: Store, _uid: string, input: any, ctx: WorkContext) {
  const c = await store.records.get('ai_checkers', String(input?.checkerId || ''));
  if (!c) { throw fail(404, 'This checker has been removed'); }
  await store.records.update('ai_checkers', c.id, () => ({ status: 'training', error: null }));
  await ctx.progress('Gathering the decisions');
  const cache = new Map<string, any>();
  const examples: any[] = [];
  const test = (await testImagesOf(store, c.orgId)).get(c.family) || new Set<string>();     // never learnt from
  for (const e of (await examplesOf(store, c.orgId)).filter(x => x.family === c.family && !test.has(x.imageId))) {
    const src = await sourceOf(store, e.imageId, c.family, cache);
    if (!src) { continue; }
    examples.push({ id: e.id, box: e.box, label: e.label, weight: e.weight, features: e.features, ...src, ...(e.reference != null ? { reference: e.reference } : {}) });
  }
  const real = examples.filter(e => e.label !== '__not__').length, not = examples.length - real;
  if (real < MIN_EACH || not < MIN_EACH) {
    await store.records.update('ai_checkers', c.id, () => ({ status: 'failed', error: `Too few decisions with a picture to cut from: ${real} real, ${not} not (${MIN_EACH} of each at least)` }));
    throw fail(422, 'Too few decisions');
  }
  await ctx.progress(`Learning from ${examples.length} decisions`);
  const path = `ai/checkers/${c.orgId}/${c.id}/checker.npz`;
  const body = { examples, upload: { url: await serviceWriteLink(path, 'application/octet-stream', 6 * 3600), contentType: 'application/octet-stream' } };
  const req = await signed(body, '');
  const r = await axios.post(`${trainerBase()}/check/train`, req.data, { headers: req.headers, timeout: 3600e3, maxRedirects: 0, maxBodyLength: Infinity })
    .catch((e: any) => { throw fail(e?.response?.status === 422 ? 422 : 503, e?.response?.data?.message || 'The trainer is not available'); })
    .catch(async (e: any) => { await store.records.update('ai_checkers', c.id, () => ({ status: 'failed', error: e.message })); throw e; });
  await store.records.update('ai_checkers', c.id, () => ({ status: 'ready', path, metrics: r.data.metrics || null, classes: r.data.classes || [], trainedAt: store.now() }));
  await ctx.progress('Scoring it on the test set');
  await decideUse(store, await store.records.get('ai_checkers', c.id));
  return { status: 'ready', ...(r.data.metrics || {}) };
}

/** The work: an inspection's candidates (scans' and the AI's, on these images or all) checked by their family's checker. */
export async function runCheckFindings(store: Store, _uid: string, input: any, ctx: WorkContext) {
  const project = await store.records.get('projects', String(input?.projectId || ''));
  if (!project) { throw fail(404, 'This inspection has been removed'); }
  const orgId = project.domain || null;
  if (!orgId) { return { checked: 0 }; }
  const assetClass = classOfAsset(project.assetId ? await store.records.get('assets', project.assetId).catch(() => null) : null);
  const only = Array.isArray(input?.imageIds) && input.imageIds.length ? new Set(input.imageIds.map(String)) : null;
  const list0 = async () => (await store.records.list('findings', { projectId: project.id }))
    .filter((f: any) => !f.deleted && ORIGINS.includes(f.origin) && f.imageId && (!only || only.has(f.imageId)) && boxOf(f.geometry));
  let findings = await list0();
  if (input?.settle) {        // an AI run's proposals become findings in the findings job: until their number holds
    for (let i = 0; i < 20; i++) {
      await new Promise(res => setTimeout(res, 3000));
      const again = await list0();
      if (again.length === findings.length) { break; }
      findings = again;
    }
  }
  // an organisation's own classifier engine: every candidate, on a link to its image, scored by it (no zones)
  if (input?.engineId) {
    const { classifierCall } = require('./ai-detect');
    const { aiLinks } = require('../ai-images');
    const call = await classifierCall(store, orgId, String(input.engineId));
    let scored = 0;
    const imgs = new Map<string, any>();
    for (let i = 0; i < findings.length; i += 200) {
      await ctx.progress(`${call.name}: ${Math.min(findings.length, i + 200)} of ${findings.length} candidates`);
      const items: any[] = [];
      for (const f of findings.slice(i, i + 200)) {
        if (!imgs.has(f.imageId)) { imgs.set(f.imageId, await store.records.get('images', f.imageId).catch(() => null)); }
        const img = imgs.get(f.imageId);
        // the original when it holds more (../ai-images.ts), by its public link; the box in the medium copy's pixels
        // (width, height), as detectors are given them: the engine scales it to the image it opens
        const links = img ? await aiLinks(img, 6 * 3600, true) : null;
        const width = Number(img?.mediumFileSize?.width) || null, height = Number(img?.mediumFileSize?.height) || null;
        if (!links || !width || !height) { continue; }
        items.push({ id: f.id, imageUrl: links.url, ...(links.fallbackUrl ? { fallbackUrl: links.fallbackUrl } : {}), width, height, box: boxOf(f.geometry), features: featuresOf(f) });
      }
      if (!items.length) { continue; }
      const r = await axios.post(call.url, JSON.stringify({ items }), { headers: call.headers, timeout: 1800e3, ...call.net, maxBodyLength: Infinity })
        .catch((e: any) => { throw fail(502, `${call.name}: ${e?.response?.data?.message || e?.message || 'did not answer'}`.slice(0, 300)); });
      for (const [id, v] of Object.entries<any>(r.data?.results || {})) {
        const real = Number(v?.real);
        if (!Number.isFinite(real) || real < 0 || real > 1) { continue; }
        await store.records.update('findings', id, (cur: any) => cur && !cur.deleted && cur.projectId === project.id
          ? { check: { real, classKey: typeof v.classKey === 'string' ? v.classKey.slice(0, 120) : null, engineId: input.engineId, engineName: call.name, at: store.now() } } : null);
        scored++;
      }
    }
    return { checked: scored };
  }
  const byFamily = new Map<string, any[]>();
  for (const f of findings) { const fam = familyOf(assetClass, modalityOf(f)); byFamily.set(fam, [...(byFamily.get(fam) || []), f]); }
  let checked = 0;
  for (const [family, list] of byFamily) {
    const checker = await checkerInUse(store, orgId, family);
    if (!checker?.path) { continue; }
    const model = await serviceReadLink(checker.path, 3600);
    const cache = new Map<string, any>();
    for (let i = 0; i < list.length; i += 500) {
      await ctx.progress(`Checking ${Math.min(list.length, i + 500)} of ${list.length} candidates (${family})`);
      const items: any[] = [];
      for (const f of list.slice(i, i + 500)) {
        const src = await sourceOf(store, f.imageId, family, cache);
        if (src) { items.push({ id: f.id, box: boxOf(f.geometry), features: featuresOf(f), ...src, ...(f.thermal?.reference != null ? { reference: f.thermal.reference } : {}) }); }
      }
      if (!items.length) { continue; }
      const req = await signed({ model, items }, '');
      const r = await axios.post(`${trainerBase()}/check/run`, req.data, { headers: req.headers, timeout: 1800e3, maxRedirects: 0, maxBodyLength: Infinity })
        .catch((e: any) => { throw fail(503, e?.response?.data?.message || 'The trainer is not available'); });
      for (const [id, v] of Object.entries<any>(r.data.results || {})) {
        await store.records.update('findings', id, (cur: any) => cur && !cur.deleted ? { check: { real: v.real, classKey: v.classKey || null, checkerId: checker.id,
                                                                                                      version: checker.version, at: store.now() } } : null);
        checked++;
      }
    }
  }
  // fixed candidates on the visual images not yet reviewed: each module or patch with no finding on it checked, those
  // likely real filed as proposals for review
  const evidence = new Map((await store.records.list('evidence', { projectId: project.id })).map((e: any) => [e.source?.id, e] as [string, any]));
  const images = (await store.records.list('images', { projectId: project.id }))
    .filter((im: any) => !im.deleted && !im.thermal && (!only || only.has(im.id)) && !['reviewed', 'checked'].includes(evidence.get(im.id)?.reviewStatus));
  const family = familyOf(assetClass, 'visual');
  const checker = images.length ? await checkerInUse(store, orgId, family) : null;
  let filed = 0;
  if (checker?.path) {
    const taken = new Map<string, number[][]>();
    for (const f of await store.records.list('findings', { projectId: project.id })) {
      const b = !f.deleted && f.imageId ? boxOf(f.geometry) : null;
      if (b) { taken.set(f.imageId, [...(taken.get(f.imageId) || []), b]); }
    }
    const names = new Map<string, string>();
    for (const d of await store.records.list('tags', { projectId: project.id })) {
      for (const c of d.tags || []) { if (c.profileClassKey && !names.has(c.profileClassKey)) { names.set(c.profileClassKey, String(c.tag)); } }
    }
    const model = await serviceReadLink(checker.path, 3600);
    const cache = new Map<string, any>();
    for (const [n, im] of images.entries()) {
      await ctx.progress(`Checking every module or patch: image ${n + 1} of ${images.length}`);
      const zs = (await zonesOf(store, im)).filter(z => !(taken.get(im.id) || []).some(b => overlaps(b, z.box)));
      const src = zs.length ? await sourceOf(store, im.id, family, cache) : null;
      if (!src) { continue; }
      const items = zs.map(z => ({ id: z.key, box: z.box, features: { origin: 'zone' }, ...src }));
      const req = await signed({ model, items }, '');
      const r = await axios.post(`${trainerBase()}/check/run`, req.data, { headers: req.headers, timeout: 1800e3, maxRedirects: 0, maxBodyLength: Infinity })
        .catch((e: any) => { throw fail(503, e?.response?.data?.message || 'The trainer is not available'); });
      const likely = Object.entries<any>(r.data.results || {}).filter(([, v]) => Number(v.real) >= FILE_AT && v.classKey);
      if (!likely.length) { continue; }
      // sealed while it ran: nothing filed into it (the security review of 2026-11-30, I2)
      const now = await store.records.get('projects', project.id).catch(() => null);
      if (now?.sealed && now.amendment?.status !== 'open') { break; }
      const ev = evidence.get(im.id) || {};
      const annotationId = await store.annotationFor(im.id, project.id);
      for (const [key, v] of likely) {
        const z = zs.find(x => x.key === key)!;
        const polygonId = randomBytes(8).toString('hex');
        await store.records.create('findings', `${annotationId}_${polygonId}`, {
          assetId: project.assetId || null, domain: orgId, companyId: project.companyId || null, projectId: project.id, inspectionDate: project.inspectionDate || null,
          imageId: im.id, annotationId, polygonId, kind: 'visual', method: 'visual', evidenceId: `images_${im.id}`,
          defectClass: names.get(v.classKey) || v.classKey, classKey: v.classKey, standardClassKey: v.classKey, severity: 1,
          geometry: { shape: 'polygon', points: z.poly }, note: '', rev: 1, inAnnotation: false, origin: 'checker', updatedVia: 'workspace', updatedBy: null,
          updatedByName: 'Checker', reviewStatus: 'unreviewed', status: 'open', manualTagIds: [], excludedTagIds: [], assetTagIds: ev.tagIds || [],
          confidence: v.real, zone: key, check: { real: v.real, classKey: v.classKey, checkerId: checker.id, version: checker.version, at: store.now() } });
        filed++;
      }
    }
  }
  return { checked, filed };
}

/** Queue the check of an inspection's candidates, when its organisation has a checker for any of its families. */
export async function queueCheck(store: Store, projectId: string, uid: string, imageIds: string[] | null = null, settle = false, engineId: string | null = null): Promise<string | null> {
  const project = await store.records.get('projects', projectId).catch(() => null);
  if (!project?.domain) { return null; }
  // no candidates checked into a sealed inspection (I2): asked for, refused; after an upload, quietly not run
  if (project.sealed && project.amendment?.status !== 'open') {
    if (settle) { return null; }
    require('./seals').assertOpen(project, { kind: 'new-finding' });
  }
  if (engineId) { await require('./ai-detect').classifierCall(store, project.domain, engineId); }    // there before it is queued
  else if (!(await store.records.list('ai_checkers', { orgId: project.domain })).some((c: any) => c.status === 'ready' && !c.retired)) { return null; }
  const q = await enqueue(store, { type: 'check-findings', uid, orgId: project.domain, projectId, assetId: project.assetId || null, subject: `projects/${projectId}`,
                                   key: `check-findings:${projectId}:${randomBytes(3).toString('hex')}`, title: engineId ? 'AI: your classifier on the candidates' : 'AI: checking the candidates',
                                   input: { projectId, imageIds, settle, ...(engineId ? { engineId } : {}) } });
  return q.taskId;
}

const view = (c: any) => { const { path, ...x } = c; void path; return x; };

export function aiCheckerRoutes(store: Store): Router {
  const r = Router();
  const staff = async (orgId: string, uid: string) => { if (!(await isStaffIn(orgId, uid))) { throw fail(403, 'The organisation\'s staff see its checkers'); } };
  const admin = async (orgId: string, uid: string) => {
    if (!(await can(uid, 'administer', { orgId }, 'organisation'))) { throw fail(403, 'The organisation\'s administrators make and retire checkers'); }
  };

  r.get('/v1/orgs/:orgId/ai/checkers', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    const fams = new Map<string, { family: string, real: number, notReal: number, classes: Record<string, number> }>();
    for (const e of await examplesOf(store, req.params.orgId)) {
      const f = fams.get(e.family) || { family: e.family, real: 0, notReal: 0, classes: {} };
      if (e.label === '__not__') { f.notReal++; } else { f.real++; f.classes[e.label] = (f.classes[e.label] || 0) + 1; }
      fams.set(e.family, f);
    }
    const checkers = (await store.records.list('ai_checkers', { orgId: req.params.orgId })).map(view)
      .sort((a: any, b: any) => String(a.family).localeCompare(String(b.family)) || Number(b.version) - Number(a.version));
    res.json({ families: [...fams.values()].sort((a, b) => a.family.localeCompare(b.family)), checkers, minEach: MIN_EACH });
  }));

  r.post('/v1/orgs/:orgId/ai/checkers', handler(async (req: any, res) => {
    const orgId = req.params.orgId, uid = res.locals.uid;
    await admin(orgId, uid);
    const family = String(req.body?.family || '');
    if (!/^[a-z]+-(thermal|visual)$/.test(family)) { throw fail(400, 'Which family: a pack and a capture, e.g. solar-thermal'); }
    // one kind of data in every edition; another with Professional (the teaser names it)
    if (!(await checkerAllowed(store, orgId, family))) { await require('../features').requireFeature(store, 'ai-checker-all'); }
    const ex = (await examplesOf(store, orgId)).filter(e => e.family === family);
    const real = ex.filter(e => e.label !== '__not__').length, not = ex.length - real;
    if (real < MIN_EACH || not < MIN_EACH) {
      throw fail(422, `Not enough decisions yet: ${real} real and ${not} marked not a defect (${MIN_EACH} of each at least). Review more of its candidates.`);
    }
    const all = await store.records.list('ai_checkers', { orgId });
    if (all.some((c: any) => c.family === family && ['queued', 'training'].includes(c.status))) { throw fail(409, 'One is being learnt for this family already'); }
    const version = 1 + Math.max(0, ...all.filter((c: any) => c.family === family).map((c: any) => Number(c.version) || 0));
    const id = randomBytes(10).toString('hex');
    await store.records.create('ai_checkers', id, { orgId, family, version, status: 'queued', counts: { real, notReal: not }, createdBy: uid, createdAt: store.now() });
    const q = await enqueue(store, { type: 'train-checker', uid, orgId, projectId: null, assetId: null, subject: `ai_checkers/${id}`, key: `train-checker:${id}`,
                                     title: `AI: learning the ${family} checker (v${version})`, input: { checkerId: id } });
    res.json({ id, version, taskId: q.taskId });
  }));

  // One put in use by hand (one kept for scoring lower than the one in use: { confirm: true }).
  r.put('/v1/orgs/:orgId/ai/checkers/:id/use', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    const c = await store.records.get('ai_checkers', req.params.id);
    if (!c || c.orgId !== req.params.orgId || c.status !== 'ready' || c.retired) { throw fail(404, 'No such checker ready to use'); }
    if (!(await checkerAllowed(store, c.orgId, c.family))) { await require('../features').requireFeature(store, 'ai-checker-all'); }
    const cur = await checkerInUse(store, c.orgId, c.family);
    if (cur && cur.id !== c.id && c.bench && cur.bench && cur.bench.version === c.bench.version && c.bench.accuracy <= cur.bench.accuracy && req.body?.confirm !== true) {
      throw fail(409, `v${c.version} scores ${Math.round(c.bench.accuracy * 100)} % on the test set, v${cur.version} in use ${Math.round(cur.bench.accuracy * 100)} %: confirm to use it anyway`);
    }
    for (const o of (await store.records.list('ai_checkers', { orgId: c.orgId })).filter((x: any) => x.family === c.family && x.id !== c.id)) {
      await store.records.update('ai_checkers', o.id, () => ({ inUse: false }));
    }
    await store.records.update('ai_checkers', c.id, () => ({ inUse: true, why: `put in use by hand${req.body?.confirm ? ' (scoring lower)' : ''}` }));
    res.json({ ok: true });
  }));

  r.delete('/v1/orgs/:orgId/ai/checkers/:id', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    const c = await store.records.get('ai_checkers', req.params.id);
    if (!c || c.orgId !== req.params.orgId) { throw fail(404, 'No such checker'); }
    await store.records.update('ai_checkers', c.id, () => ({ retired: true, inUse: false, retiredAt: store.now(), retiredBy: res.locals.uid }));
    res.json({ ok: true });
  }));

  r.post('/v1/inspections/:id/check', handler(async (req: any, res) => {
    const project = await projectFor(store, req.params.id, res.locals.uid, true);
    if (!(await canEditProject(project, res.locals.uid))) { throw fail(403, 'You can\'t check this inspection\'s candidates'); }
    const ids = Array.isArray(req.body?.imageIds) ? req.body.imageIds.map(String).slice(0, 5000) : null;
    const engineId = typeof req.body?.engineId === 'string' && req.body.engineId ? req.body.engineId : null;
    const taskId = await queueCheck(store, project.id, res.locals.uid, ids, false, engineId);
    if (!taskId) { throw fail(422, 'Your organisation has no checker learnt yet (Admin › AI › Your models)'); }
    res.json({ taskId });
  }));
  return r;
}
