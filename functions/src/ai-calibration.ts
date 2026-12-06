/**
 * Learning between training runs (relearning step 2, docs/AI.md "Relearning: find, then check"): the built-in
 * open-vocabulary detector adjusted for each organisation from what its reviewers decided about its proposals, with no
 * model trained. Per family (pack and capture) and class:
 *
 *   floor       the confidence below which its proposals are dropped. Raised where most of what it proposes is wrong:
 *               to the lowest confidence above which at least half of the decided proposals were right (to the cap when
 *               none is). Lowered a little where nearly everything near the floor was right (the lowest proposals
 *               decided mostly confirmed): a step under the lowest seen, so it looks just below and learns what is there;
 *               never more than DROP under the pack's starting floor. Unchanged with fewer than MIN_DECISIONS decisions.
 *   background  phrases for what reviewers keep saying it boxed instead of a defect (a reason given by at least
 *               REASON_MIN and REASON_SHARE of the family's rejections: shadows, ground, reflections, frames), sent as
 *               background (a box matching one best is dropped); not one a class of the pack is looked for by.
 *
 * Only proposals of runs started since the pack's phrases last changed count (ai-prompts.ts PROMPTS_SINCE).
 *
 * Decisions: each proposal's last word (ai_feedback by finding): confirmed, reviewed, reshaped or graded as it was, right;
 * reclassified or marked wrong, wrong for the class it was proposed as; marked wrong as real but too minor, or a
 * duplicate, neither (a real defect). A proposal still standing on an image marked reviewed (every defect on it marked)
 * is right too: reviewers mark the wrong ones and leave the right. A class is adjusted only on a fair picture (at least
 * MIN_BASIS decisions confirmed or made on images reviewed): marking wrong ones alone would raise every floor. Stateless: worked out from the feedback each time, the latest KEEP per class.
 * An organisation can turn it off (organisations.ai.calibrate false).
 */
import { Store } from './api/store';
import { classOfAsset, packOfClass } from './packs';
import { backgroundOf, promptOf, promptsOfPack, PROMPTS_SINCE, visualBackgroundOf } from './ai-prompts';

export const BUILTIN = 'builtin-open-vocab';
export const CAL = { MIN_BASIS: 3, MIN_DECISIONS: 8, TARGET: 0.5, GOOD: 0.7, LOW_BUCKET: 10, STEP: 0.02, DROP: 0.1, CAP: 0.6, MIN_ABOVE: 5, KEEP: 300, REASON_MIN: 5, REASON_SHARE: 0.2 };

/** What each reason for "not a defect" says the detector boxed: phrases to send as background. */
const PHRASES: Record<string, string[]> = {
  shadow: ['shadow', 'dark shadow'],
  background: ['grass', 'bare ground', 'road'],
  reflection: ['sun reflection', 'bright glare'],
  structure: ['metal frame', 'mounting clamp', 'steel structure'],
};

export interface Decision { conf: number, ok: boolean, at: number, fair?: boolean }
export interface ClassCalibration { base: number, floor: number, decisions: number, right: number, precision: number | null, why: string }
export interface FamilyCalibration { classes: Record<string, ClassCalibration>, background: string[], reasons: Record<string, number>, rejected: number }

const round2 = (v: number) => Math.round(v * 100) / 100;
const precisionOf = (ds: Decision[]) => ds.length ? ds.filter(d => d.ok).length / ds.length : null;

/** A class's floor from its decisions (and the pack's starting floor). */
export function floorFrom(base: number, all: Decision[]): ClassCalibration {
  const ds = all.slice().sort((a, b) => b.at - a.at).slice(0, CAL.KEEP);
  const right = ds.filter(d => d.ok).length, precision = precisionOf(ds);
  const out = (floor: number, why: string): ClassCalibration =>
    ({ base, floor: round2(Math.min(CAL.CAP, Math.max(base - CAL.DROP, floor))), decisions: ds.length, right, precision: precision == null ? null : round2(precision), why });
  if (ds.length < CAL.MIN_DECISIONS) { return out(base, `fewer than ${CAL.MIN_DECISIONS} decisions: as it starts`); }
  if (ds.filter(d => d.ok || d.fair).length < CAL.MIN_BASIS) {
    return out(base, 'only proposals marked wrong so far: as it starts until images are marked reviewed (every defect on them marked)');
  }
  const byConf = ds.slice().sort((a, b) => a.conf - b.conf);
  if (precision! < CAL.TARGET) {
    // the lowest confidence above which at least half were right (and enough of them to say so)
    for (const d of byConf) {
      const above = byConf.filter(x => x.conf >= d.conf);
      if (above.length < CAL.MIN_ABOVE) { break; }
      if (precisionOf(above)! >= CAL.TARGET) { return out(Math.max(base, d.conf), `mostly wrong below ${round2(d.conf)}: raised`); }
    }
    return out(CAL.CAP, 'mostly wrong at every confidence: raised to the cap');
  }
  const low = byConf.slice(0, CAL.LOW_BUCKET);
  if (precisionOf(low)! >= CAL.GOOD) { return out(low[0].conf - CAL.STEP, 'nearly all right near the floor: lowered a step'); }
  return out(Math.max(base - CAL.DROP, byConf[0].conf), 'mostly right: kept where it is');
}

/** Each proposal's last word (one decision per finding), by family and class. */
function decisionsOf(feedback: any[], started: Map<string, number>, reviewed: Set<string>, standing: any[]): { by: Map<string, Map<string, Decision[]>>, reasons: Map<string, Map<string, number>>, rejected: Map<string, number> } {
  const last = new Map<string, any[]>();
  for (const e of feedback) {
    if (e.engineId !== BUILTIN || !e.findingId || !e.proposed?.classKey || e.event === 'added') { continue; }
    const since = Date.parse(PROMPTS_SINCE[packOfClass(e.assetClass || null).key] || '') || 0;
    if (since && !((started.get(e.runId) || 0) >= since)) { continue; }        // proposed by phrases no longer in use
    last.set(e.findingId, [...(last.get(e.findingId) || []), e]);
  }
  const by = new Map<string, Map<string, Decision[]>>(), reasons = new Map<string, Map<string, number>>(), rejected = new Map<string, number>();
  const decided = new Set<string>();
  for (const es of last.values()) {
    const e0 = es[0], fam = familyOf(e0), key = String(e0.proposed.classKey);
    const at = Math.max(...es.map(e => ms(e.at)));
    const rej = es.find(e => e.event === 'rejected');
    if (rej && (rej.reason === 'minor' || rej.reason === 'duplicate')) { continue; }      // a real defect: neither
    const ok = !rej && !es.some(e => e.event === 'reclassified');
    const conf = Number(e0.confidence);
    if (!Number.isFinite(conf)) { continue; }
    if (!by.has(fam)) { by.set(fam, new Map()); }
    by.get(fam)!.set(key, [...(by.get(fam)!.get(key) || []), { conf, ok, at, fair: reviewed.has(e0.imageId) }]);
    decided.add(e0.findingId);
    if (rej) {
      rejected.set(fam, (rejected.get(fam) || 0) + 1);
      if (rej.reason) { if (!reasons.has(fam)) { reasons.set(fam, new Map()); } reasons.get(fam)!.set(rej.reason, (reasons.get(fam)!.get(rej.reason) || 0) + 1); }
    }
  }
  // proposals still standing on images marked reviewed: right, as they were proposed
  for (const s of standing) {
    if (decided.has(s.findingId) || !reviewed.has(s.imageId)) { continue; }
    const since = Date.parse(PROMPTS_SINCE[packOfClass(s.assetClass || null).key] || '') || 0;
    if (since && !((started.get(s.runId) || 0) >= since)) { continue; }
    const fam = familyOf(s);
    if (!by.has(fam)) { by.set(fam, new Map()); }
    by.get(fam)!.set(s.classKey, [...(by.get(fam)!.get(s.classKey) || []), { conf: s.conf, ok: true, at: s.at, fair: true }]);
  }
  return { by, reasons, rejected };
}

function ms(t: any): number {
  if (!t) { return 0; }
  if (typeof t.toMillis === 'function') { return t.toMillis(); }
  const v = t.$time || t; const n = new Date(v).getTime();
  return Number.isFinite(n) ? n : 0;
}

export const familyOf = (e: { assetClass?: string | null, modality?: string | null }) =>
  `${packOfClass(e.assetClass || null).key}-${e.modality === 'thermal' ? 'thermal' : 'visual'}`;

/** Background phrases a family's rejections call for (not those a class of the pack is looked for by, nor ones sent already). */
export function backgroundFrom(pack: string, modality: string, reasons: Map<string, number> | undefined, rejected: number): string[] {
  if (!reasons || !rejected) { return []; }
  const have = new Set([...backgroundOf(pack), ...(modality === 'visual' ? visualBackgroundOf(pack) : [])].map(p => p.toLowerCase()));
  const classWords = promptsOfPack(pack).join(' ').toLowerCase();
  const out: string[] = [];
  for (const [reason, n] of reasons) {
    if (n < CAL.REASON_MIN || n / rejected < CAL.REASON_SHARE) { continue; }
    for (const p of PHRASES[reason] || []) {
      const word = p.split(' ').pop()!;
      if (!have.has(p) && !classWords.includes(word)) { out.push(p); }
    }
  }
  return out;
}

/** An organisation's calibration, by family (`${pack}-${capture}`); {} when it is turned off. */
export async function calibrationOf(store: Store, orgId: string | null): Promise<Record<string, FamilyCalibration>> {
  if (!orgId) { return {}; }
  const org = await store.records.get('organisations', orgId).catch(() => null);
  if (org?.ai?.calibrate === false) { return {}; }
  const feedback = await store.records.list('ai_feedback', { orgId });
  // the built-in detector's proposals still standing (to count as right where their image is reviewed)
  const assets = new Map<string, any>();
  const standing: any[] = [];
  for (const f of await store.records.list('findings', { domain: orgId })) {
    if (f.deleted || f.ai?.engineId !== BUILTIN || !f.ai?.proposed?.classKey || !Number.isFinite(Number(f.ai?.confidence))) { continue; }
    if (f.assetId && !assets.has(f.assetId)) { assets.set(f.assetId, await store.records.get('assets', f.assetId).catch(() => null)); }
    standing.push({ findingId: f.id, imageId: f.imageId, runId: f.ai.runId, classKey: String(f.ai.proposed.classKey), conf: Number(f.ai.confidence),
                    at: ms(f.createdAt), assetClass: classOfAsset(assets.get(f.assetId)), modality: f.kind || (f.thermal ? 'thermal' : 'visual') });
  }
  const started = new Map<string, number>();
  for (const id of new Set([...feedback.map((e: any) => e.runId), ...standing.map(s => s.runId)].filter(Boolean))) {
    const run = await store.records.get('ai_runs', String(id)).catch(() => null);
    if (run) { started.set(String(id), ms(run.createdAt)); }
  }
  const reviewed = new Set<string>();
  for (const e of await store.records.list('evidence', { domain: orgId })) {
    if (e.source?.collection === 'images' && e.source.id && ['reviewed', 'checked'].includes(e.reviewStatus)) { reviewed.add(e.source.id); }
  }
  const { by, reasons, rejected } = decisionsOf(feedback, started, reviewed, standing);
  const out: Record<string, FamilyCalibration> = {};
  for (const [fam, classes] of by) {
    const i = fam.lastIndexOf('-'), pack = fam.slice(0, i), modality = fam.slice(i + 1);
    const cs: Record<string, ClassCalibration> = {};
    for (const [key, ds] of classes) { cs[key] = floorFrom(Number(promptOf(key, key, pack).minConfidence) || 0.25, ds); }
    out[fam] = { classes: cs, background: backgroundFrom(pack, modality, reasons.get(fam), rejected.get(fam) || 0),
                 reasons: Object.fromEntries(reasons.get(fam) || []), rejected: rejected.get(fam) || 0 };
  }
  return out;
}

/** What a detection run sends for it: per class, its floor by capture; background phrases learnt, by capture. */
export function forRun(cal: Record<string, FamilyCalibration>, pack: string, keys: string[]) {
  const floors: Record<string, Record<string, number>> = {}, learnt: Record<string, string[]> = {};
  for (const modality of ['visual', 'thermal']) {
    const fam = cal[`${pack}-${modality}`];
    if (!fam) { continue; }
    for (const k of keys) {
      const c = fam.classes[k];
      if (c && c.floor !== c.base) { (floors[k] = floors[k] || {})[modality] = c.floor; }
    }
    if (fam.background.length) { learnt[modality] = fam.background; }
  }
  return { floors, learnt };
}

