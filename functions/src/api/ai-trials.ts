/**
 * Trials (the AI plan, F4a part 2c; docs/AI.md): a candidate model runs quietly beside each detection run on its kind of
 * asset (api/ai-detect.ts: a shadow run, its results kept in storage, never shown as proposals). Once reviewers have
 * dealt with those images, both are scored against what they confirmed: the candidate's detections and the proposals of
 * the engine in use (those confirmed, and those rejected: ai_feedback), at IoU 0.5 by class.
 *
 * Only images that are settled count (every finding on them reviewed or accepted, or the image marked reviewed with
 * none), and none the candidate was trained on. Reviewers start from the engine in use's proposals, which leans the
 * comparison its way: a candidate that still does better is better.
 */
import { Store } from './store';
import { readFile } from './files';
import { gather } from './ai-training';
import { boxOf, labelsOf } from '../ai-training-set';
import { marginOf, onRegions, regionsOf } from '../ai-regions';

type Box = [number, number, number, number];
interface Pred { classKey: string, confidence: number, box: Box }
interface Truth { classKey: string, box: Box }

const xyxy = (pts: number[]): Box => { const [x, y, w, h] = boxOf(pts); return [x, y, x + w, y + h]; };
function iou(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy, u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return u > 0 ? inter / u : 0;
}

/** Hits, false alarms and misses over images: predictions matched to truths of their class, the most confident first. */
export function tally(images: { preds: Pred[], truths: Truth[] }[]) {
  let tp = 0, fp = 0, fn = 0;
  for (const im of images) {
    const used = new Set<number>();
    for (const p of [...im.preds].sort((a, b) => b.confidence - a.confidence)) {
      let best = 0, bj = -1;
      im.truths.forEach((t, j) => { if (t.classKey === p.classKey && !used.has(j)) { const v = iou(p.box, t.box); if (v > best) { best = v; bj = j; } } });
      if (best >= 0.5) { used.add(bj); tp++; } else { fp++; }
    }
    fn += im.truths.length - used.size;
  }
  const precision = tp + fp ? tp / (tp + fp) : null, recall = tp + fn ? tp / (tp + fn) : null;
  const f1 = precision !== null && recall !== null && precision + recall ? 2 * precision * recall / (precision + recall) : null;
  const r = (v: number | null) => v === null ? null : Math.round(v * 1000) / 1000;
  return { hits: tp, falseAlarms: fp, missed: fn, precision: r(precision), recall: r(recall), f1: r(f1) };
}

const proposalsOf = (polys: any[], runId: string): Pred[] => (Array.isArray(polys) ? polys : [])
  .filter((p: any) => p?.ai?.runId === runId && p.ai.proposed?.classKey && Array.isArray(p.ai.proposed.points) && p.ai.proposed.points.length >= 4)
  .map((p: any) => ({ classKey: p.ai.proposed.classKey, confidence: Number(p.ai.confidence) || 0, box: xyxy(p.ai.proposed.points.map(Number)) }));

export async function trialOf(store: Store, m: any) {
  const runs = (await store.records.list('ai_runs', { trialOf: m.id })).filter((r: any) => r.status === 'ready' && r.resultsPath)
    .sort((a: any, b: any) => String(b.createdAt?.$time || b.createdAt).localeCompare(String(a.createdAt?.$time || a.createdAt)));
  const base = { modelId: m.id, version: m.version, runs: runs.length, images: 0, truths: 0, candidate: null as any, current: null as any, engines: [] as string[] };
  if (!runs.length) { return { ...base, reason: 'No trial runs yet: it runs beside each detection run on this kind of asset' }; }
  // its detections by image (the latest run's), and the run it went beside
  const preds = new Map<string, Pred[]>(), paired = new Map<string, any>();
  for (const r of runs) {
    const got = await readFile(r.resultsPath).then(b => JSON.parse(b.toString())).catch(() => null);
    for (const item of got?.results || []) {
      if (!item?.imageId || item.error || preds.has(item.imageId)) { continue; }
      preds.set(item.imageId, (item.detections || []).filter((d: any) => Array.isArray(d.points) && d.points.length >= 4)
        .map((d: any) => ({ classKey: d.class, confidence: Number(d.confidence) || 0, box: xyxy(d.points.map(Number)) })));
      paired.set(item.imageId, r.pairedRunId);
    }
  }
  // what reviewers settled on those images (none it learnt from)
  const set = await store.records.get('ai_training_sets', m.trainingSetId);
  const learnt = new Set<string>(set?.path ? ((await readFile(set.path).then(b => JSON.parse(b.toString())).catch(() => null))?.images || []).map((i: any) => i.imageId) : []);
  const fam = (await gather(store, m.orgId, m.family)).families.get(m.family);
  const cands = [...preds.keys()].filter(id => !learnt.has(id)).map(id => fam?.candidates.get(id)).filter(Boolean) as any[];
  const settled = labelsOf(cands);
  // only what is on the asset (F4a part 2e): a finding off its components is not one the models were asked to find
  const images: typeof settled.images = [], labels: typeof settled.labels = [];
  for (const im of settled.images) {
    const img = await store.records.get('images', im.imageId).catch(() => null);
    const where = img ? await regionsOf(store, img) : { regions: null };
    if (where.regions && !where.regions.length) { continue; }
    images.push(im);
    labels.push(...settled.labels.filter(l => l.imageId === im.imageId && (!where.regions || onRegions(l.points, where.regions, marginOf(im.width, im.height)))));
  }
  if (!images.length) { return { ...base, reason: `${preds.size} image${preds.size === 1 ? '' : 's'} looked at; none reviewed yet` }; }
  const truths = new Map<string, Truth[]>();
  labels.forEach(l => truths.set(l.imageId, [...(truths.get(l.imageId) || []), { classKey: l.classKey, box: xyxy(l.points) }]));
  // the engine in use's proposals on them: those kept (confirmed or not) and those rejected
  const rejected = new Map<string, Pred[]>();
  for (const e of await store.records.list('ai_feedback', { orgId: m.orgId })) {
    if (e.event !== 'rejected' || !e.imageId || !e.runId || paired.get(e.imageId) !== e.runId || !e.proposed?.classKey || !Array.isArray(e.proposed.points)) { continue; }
    rejected.set(e.imageId, [...(rejected.get(e.imageId) || []), { classKey: e.proposed.classKey, confidence: Number(e.confidence) || 0, box: xyxy(e.proposed.points.map(Number)) }]);
  }
  const engines = new Set<string>();
  const cand: { preds: Pred[], truths: Truth[] }[] = [], cur: { preds: Pred[], truths: Truth[] }[] = [];
  for (const im of images) {
    const t = truths.get(im.imageId) || [];
    const runId = paired.get(im.imageId);
    const run = runId ? await store.records.get('ai_runs', runId) : null;
    if (run) { engines.add(run.model || run.engineId); }
    const ann = (await store.records.list('annotations', { imageId: im.imageId }))[0];
    const kept = runId && ann ? [...proposalsOf(ann.polygons, runId), ...proposalsOf(ann.thermalPolygons, runId)] : [];
    cand.push({ preds: preds.get(im.imageId) || [], truths: t });
    cur.push({ preds: [...kept, ...(rejected.get(im.imageId) || [])], truths: t });
  }
  return { ...base, images: images.length, truths: labels.length, candidate: tally(cand), current: tally(cur), engines: [...engines] };
}
