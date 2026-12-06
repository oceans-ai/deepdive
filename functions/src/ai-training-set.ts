/**
 * Training sets from reviewed findings (the AI plan, F4a part 2; docs/AI.md): what an organisation's reviewers have
 * confirmed, as labelled images a detector can be trained on.
 *
 * A model family is a pack and a capture (solar-thermal, solar-visual, wind-visual, ...): one detector per family, its
 * classes the shared catalogue's (an organisation's own class names go to the catalogue class they map to, so its
 * models and a shared one speak the same classes).
 *
 * Which findings are labels: only those a person reviewed (or checked) or accepted. Anything else, drawn by hand or
 * proposed by a scan or an engine, waits for review: learning only from what was confirmed keeps relearning to what
 * reviewers settled (the user's decision, 2026-11-17).
 *
 * Which images:
 *   - an image whose findings of the family's classes are all labels;
 *   - an image marked reviewed (or checked) with none: a clean example (the model learns what is not a defect);
 *   - an image with a finding still waiting is left out (the model would learn that the defect isn't there), and so
 *     is one with a defect marked as a line or a point (no outline).
 * Each label has a weight: checked (a second person) or confirmed by maintenance 1; reviewed or accepted 0.8. A finding
 * maintenance found nothing at is no label (its patch teaches "not a defect" instead).
 *
 * Split: train, val (choosing when to stop) and test (held out: the scores a model is promoted on). Fixed by a hash of
 * the image's data set (overlapping photos of one flight would otherwise sit on both sides), or of the image when the
 * family has fewer than 5 data sets; the same image is on the same side in every version, so no model is scored on
 * what an earlier one learnt from.
 */
import { createHash } from 'crypto';

export type Split = 'train' | 'val' | 'test';
export const REVIEWED = ['reviewed', 'checked'];

export interface LabelImage {
  imageId: string, path: string, width: number, height: number, projectId: string | null, assetId: string | null, dataSet: string | null,
  reviewed: boolean, split?: Split,
  /** The defects labelled in it (a finding's id, its main view's for a view or a grouped duplicate): images sharing one
   *  go to the same side of the split, so a defect seen in several images isn't trained on and tested on at once. */
  defects?: string[],
  /** Everything on it is marked (its image reviewed or checked): what isn't marked isn't there, so the trainer may take
   *  "nothing here" examples from it. An image not complete gives its labels only. */
  complete?: boolean,
  /** Patches people said are not defects (a proposal marked wrong as a shadow, ground, a reflection, a frame...): hard
   *  negatives, the trainer's "nothing here" examples first (any image). Outlines in the image's pixels. */
  hardNegatives?: number[][],
  /** Real defects too minor to report (a proposal marked wrong as such): left out of training, never "nothing here". */
  ignore?: number[][],
  /** Where AI looks in it (../ai-regions.ts): the asset's components in view; absent: the whole image. */
  regions?: number[][],
}
export interface Label { imageId: string, classKey: string, points: number[], weight: number, findingId: string, source: string }

/** The finding's weight as a label: how far it was confirmed (0: not a label, it waits for review). */
export function weightOf(f: any): number {
  // confirmed by maintenance (api/maintenance.ts): as good as a second person's check
  if (['repaired', 'replaced', 'worse-than-reported'].includes(f.field?.outcome)) { return 1; }
  if (f.reviewStatus === 'checked') { return 1; }
  if (f.reviewStatus === 'reviewed' || f.aiStatus === 'accepted') { return 0.8; }
  return 0;
}

/** A finding's outline as polygon points in the image's pixels (a box for a rectangle; none for a point or a line). */
export function outlineOf(g: any): number[] | null {
  const pts = Array.isArray(g?.points) ? g.points.map(Number) : [];
  if (!pts.every(Number.isFinite)) { return null; }
  if (g?.shape === 'circle' && g.circle && pts.length < 6) {
    const { cx, cy, r } = g.circle;
    return Array.from({ length: 16 }, (_, i) => [cx + r * Math.cos(i * Math.PI / 8), cy + r * Math.sin(i * Math.PI / 8)]).flat().map(v => Math.round(v * 10) / 10);
  }
  if (g?.shape === 'line' || g?.shape === 'point' || pts.length < 6) { return null; }
  return pts;
}

export function boxOf(pts: number[]): [number, number, number, number] {
  const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2 === 1);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0];
}

/** Shoelace area of a polygon. */
export function areaOf(pts: number[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i += 2) {
    const j = (i + 2) % pts.length;
    a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
  }
  return Math.abs(a) / 2;
}

const bucket = (s: string) => parseInt(createHash('sha256').update(s).digest('hex').slice(0, 8), 16) / 0xffffffff;

/** Train 80%, val 10%, test 10%, by a fixed hash. */
export function splitOf(key: string): Split {
  const v = bucket(key);
  return v < 0.8 ? 'train' : v < 0.9 ? 'val' : 'test';
}

/** Each image's side: by its data set when the family has at least 5, else by itself, images that share a defect
 *  (the same one seen in overlapping images) together, by the first of them. With the family's fixed test set
 *  (api/ai-benchmarks.ts), its images are the test side and nothing else is: the others train 85 %, val 15 %. */
export function assignSplits(images: LabelImage[], testSet: Set<string> | null = null): void {
  const sets = new Set(images.map(i => i.dataSet).filter(Boolean));
  const bySet = sets.size >= 5;
  const parent = new Map<string, string>(images.map(i => [i.imageId, i.imageId] as [string, string]));
  const root = (x: string): string => { let r = x; while (parent.get(r) !== r) { r = parent.get(r)!; } parent.set(x, r); return r; };
  const firstWith = new Map<string, string>();
  for (const i of images) {
    for (const d of i.defects || []) {
      const o = firstWith.get(d);
      if (!o) { firstWith.set(d, i.imageId); continue; }
      const [a, b] = [root(o), root(i.imageId)];
      if (a !== b) { parent.set(a < b ? b : a, a < b ? a : b); }
    }
  }
  images.forEach(i => { i.split = splitOf(bySet && i.dataSet ? `set:${i.dataSet}` : `img:${root(i.imageId)}`); });
  if (testSet?.size) {
    images.forEach(i => {
      if (testSet.has(i.imageId)) { i.split = 'test'; return; }
      const v = bucket(bySet && i.dataSet ? `set:${i.dataSet}` : `img:${root(i.imageId)}`);
      i.split = v < 0.85 ? 'train' : 'val';
    });
  }
}

/**
 * The images and labels of one family from its candidate images: each with its findings (already the family's
 * capture) and the catalogue key each finding's class maps to (none: not one of the family's classes).
 */
export function labelsOf(candidates: { image: LabelImage, findings: { f: any, classKey: string | null }[] }[], testSet: Set<string> | null = null): { images: LabelImage[], labels: Label[], skipped: Record<string, number> } {
  const images: LabelImage[] = [], labels: Label[] = [];
  const skipped: Record<string, number> = { waiting: 0, shape: 0 };
  for (const c of candidates) {
    // not one maintenance found nothing at (its patch is a hard negative instead: ai_feedback field-not-found)
    const mine = c.findings.filter(x => x.classKey && !x.f.deleted && x.f.field?.outcome !== 'no-defect-found');
    const weights = mine.map(x => weightOf(x.f));
    if (weights.some(w => w === 0)) { skipped.waiting++; continue; }
    if (!mine.length && !c.image.reviewed && !c.image.hardNegatives?.length) { continue; }
    const outlines = mine.map(x => outlineOf(x.f.geometry));
    // a defect marked as a line or a point has no outline to learn: the image is left out (as a clean example it would teach that nothing is there)
    if (outlines.some(o => !o)) { skipped.shape++; continue; }
    const made: Label[] = mine.map((x, i) => ({ imageId: c.image.imageId, classKey: x.classKey!, points: outlines[i]!, weight: weights[i], findingId: x.f.id,
                                                source: x.f.origin || 'annotation' }));
    const defects = Array.from(new Set(mine.map(x => String(x.f.viewOf || x.f.duplicateOf || x.f.id))));
    images.push({ ...c.image, complete: !!c.image.reviewed, ...(defects.length ? { defects } : {}) });
    labels.push(...made);
  }
  assignSplits(images, testSet);
  return { images, labels, skipped };
}

/** The set as COCO (what detector training reads): categories are the catalogue keys, files are storage paths. */
export function cocoOf(family: string, classes: { key: string, name: string }[], images: LabelImage[], labels: Label[]) {
  const ids = new Map(images.map((im, i) => [im.imageId, i + 1] as [string, number]));
  const cats = new Map(classes.map((c, i) => [c.key, i + 1] as [string, number]));
  return {
    info: { description: `deepdive training set: ${family}`, version: '1' },
    categories: classes.map(c => ({ id: cats.get(c.key), name: c.key, title: c.name })),
    images: images.map(im => ({ id: ids.get(im.imageId), file_name: im.path, width: im.width, height: im.height, split: im.split, imageId: im.imageId,
                                projectId: im.projectId, assetId: im.assetId, dataSet: im.dataSet, reviewed: im.reviewed, complete: !!im.complete,
                                ...(im.hardNegatives?.length ? { hardNegatives: im.hardNegatives.map(p => boxOf(p).map(v => Math.round(v * 10) / 10)) } : {}),
                                ...(im.ignore?.length ? { ignore: im.ignore.map(p => boxOf(p).map(v => Math.round(v * 10) / 10)) } : {}),
                                ...(im.regions ? { regions: im.regions } : {}) })),
    annotations: labels.filter(l => cats.has(l.classKey) && ids.has(l.imageId)).map((l, i) => ({
      id: i + 1, image_id: ids.get(l.imageId), category_id: cats.get(l.classKey), segmentation: [l.points], bbox: boxOf(l.points).map(v => Math.round(v * 10) / 10),
      area: Math.round(areaOf(l.points)), iscrowd: 0, weight: l.weight, findingId: l.findingId, source: l.source,
    })),
  };
}

/** Counts by split and class, for the record and the screens. */
export function countsOf(images: LabelImage[], labels: Label[]) {
  const side = new Map(images.map(i => [i.imageId, i.split!] as [string, Split]));
  const splits: Record<Split, { images: number, labels: number }> = { train: { images: 0, labels: 0 }, val: { images: 0, labels: 0 }, test: { images: 0, labels: 0 } };
  images.forEach(i => splits[i.split!].images++);
  const perClass: Record<string, Record<Split, number>> = {};
  labels.forEach(l => {
    const s = side.get(l.imageId);
    if (!s) { return; }
    splits[s].labels++;
    (perClass[l.classKey] ||= { train: 0, val: 0, test: 0 })[s]++;
  });
  const labelled = new Set(labels.map(l => l.imageId));
  return { images: images.length, labels: labels.length, background: images.filter(i => !labelled.has(i.imageId)).length, splits, perClass };
}

/** A label as it was learnt: its class and its box (to a pixel), so a change to either counts as a correction. */
export function signatureOf(l: Label): string {
  return `${l.classKey}|${boxOf(l.points).map(v => Math.round(v)).join(',')}`;
}

/** How many labels are new or changed since a set's: { findingId: signature } (none: every label is new). */
export function changedSince(before: Record<string, string> | null, labels: Label[]): { added: number, changed: number } {
  let added = 0, changed = 0;
  for (const l of labels) {
    const s = before?.[l.findingId];
    if (s === undefined) { added++; } else if (s !== signatureOf(l)) { changed++; }
  }
  return { added, changed };
}
