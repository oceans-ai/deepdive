/**
 * What reviewers do to an AI proposal, kept to learn from (the AI plan, step F1; docs/AI.md). A finding an engine
 * proposed carries `ai` (engine, model, version, confidence, what it proposed: api/airuns.ts); each review action on
 * it is one ai_feedback record:
 *
 *   accepted      confirmed as proposed (aiStatus accepted)
 *   reviewed      its review status set (reviewed, checked) without changing what was proposed
 *   reclassified  its class changed: from, to (and their standard classes)
 *   reshaped      its outline changed: iou, how much the outline still overlaps what was proposed (0 to 1, by their boxes)
 *   severity      its level changed: from, to
 *   rejected      said not to be there (the finding is removed)
 *   added         a person added a finding on an image an engine had looked at: a defect it missed
 *
 * Each carries what training needs to sort it: the organisation, the asset and its kind, the capture (visual,
 * thermal), the engine, model and version, the standard class (the shared catalogue: profiles' class keys), and who
 * and when. Training sets are built from these and the findings as they end up; only organisations that agree share
 * them beyond their own models (ai consent, the AI plan F1c).
 */
import { classOfAsset } from './packs';

export type FeedbackEvent = 'accepted' | 'reviewed' | 'reclassified' | 'reshaped' | 'severity' | 'rejected' | 'added';

/**
 * Why a finding the AI or a scan proposed is wrong (the reviewer's one tap; optional): what training makes of it
 * (ai-training.ts). Not a defect: the patch is background, a hard negative (what a model learns most from). Real but too
 * minor to report: not a negative (as one it would teach that real defects aren't there), an area left out of training.
 * A duplicate: nothing. A wrong class or outline is not "wrong": changed in place, it is a label of what it is.
 */
export const REJECT_REASONS: Record<string, { text: string, teaches: 'negative' | 'ignore' | 'nothing' }> = {
  'shadow': { text: 'Shadow', teaches: 'negative' },
  'background': { text: 'Ground, grass or road', teaches: 'negative' },
  'reflection': { text: 'Reflection or glare', teaches: 'negative' },
  'structure': { text: 'Frame, clamp or structure', teaches: 'negative' },
  'not-defect': { text: 'Something else, not a defect', teaches: 'negative' },
  'minor': { text: 'Real, but too minor to report', teaches: 'ignore' },
  'duplicate': { text: 'Duplicate of another finding', teaches: 'nothing' },
  // maintenance found nothing to fix there (api/maintenance.ts): the strongest "not a defect" there is
  'field-not-found': { text: 'No defect found on site (maintenance)', teaches: 'negative' },
};

/** Whether a finding was proposed by an engine (now, or before the provenance was recorded). */
export const proposedByAi = (f: any) => !!(f?.ai || f?.origin === 'ai' || f?.aiStatus);

function box(points: number[]): [number, number, number, number] | null {
  if (!Array.isArray(points) || points.length < 2) { return null; }
  const xs = points.filter((_, i) => i % 2 === 0), ys = points.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** How much two outlines overlap, by their boxes: intersection over union, 0 to 1. */
export function iou(a: number[], b: number[]): number {
  const p = box(a), q = box(b);
  if (!p || !q) { return 0; }
  const ix = Math.max(0, Math.min(p[2], q[2]) - Math.max(p[0], q[0])), iy = Math.max(0, Math.min(p[3], q[3]) - Math.max(p[1], q[1]));
  const inter = ix * iy, ua = (p[2] - p[0]) * (p[3] - p[1]) + (q[2] - q[0]) * (q[3] - q[1]) - inter;
  return ua > 0 ? Math.round(inter / ua * 1000) / 1000 : (inter > 0 ? 1 : 0);
}

/** The events a change to an AI-proposed finding makes (none when it wasn't proposed by one). */
export function eventsOf(f: any, c: any): { event: FeedbackEvent, from?: any, to?: any, iou?: number }[] {
  if (!proposedByAi(f)) { return []; }
  const out: { event: FeedbackEvent, from?: any, to?: any, iou?: number }[] = [];
  if ('defectClass' in c && c.defectClass !== f.defectClass) { out.push({ event: 'reclassified', from: f.defectClass, to: c.defectClass }); }
  if (c.geometry) {
    const before = f.ai?.proposed?.points || f.geometry?.points || [];
    const v = iou(before, c.geometry.points || []);
    if (v < 0.999) { out.push({ event: 'reshaped', iou: v }); }
  }
  if ('severity' in c && Number(c.severity) !== Number(f.severity)) { out.push({ event: 'severity', from: f.severity ?? null, to: c.severity }); }
  if (c.aiStatus === 'accepted' && f.aiStatus !== 'accepted') { out.push({ event: 'accepted' }); }
  if (c.reviewStatus && c.reviewStatus !== 'unreviewed' && c.reviewStatus !== f.reviewStatus && !out.length) { out.push({ event: 'reviewed', to: c.reviewStatus }); }
  return out;
}

/** The record of one event (what the finding was, what changed, who). */
export function feedbackRecord(f: any, asset: any, e: { event: FeedbackEvent, from?: any, to?: any, iou?: number, engineId?: string | null, reason?: string | null, note?: string | null }, by: { uid: string, name: string }, at: any) {
  return {
    domain: f.domain || null, orgId: f.domain || null, assetId: f.assetId || null, assetClass: classOfAsset(asset), projectId: f.projectId || null,
    imageId: f.imageId || null, findingId: f.id, modality: f.kind || (f.thermal ? 'thermal' : 'visual'),
    engineId: f.ai?.engineId || e.engineId || null, model: f.ai?.model || null, version: f.ai?.version || null, runId: f.ai?.runId || null, confidence: f.ai?.confidence ?? f.confidence ?? null,
    proposed: f.ai?.proposed || null, defectClass: f.defectClass || null, standardClassKey: f.standardClassKey || null,
    geometry: f.geometry || null, origin: f.origin || (e.event === 'added' ? 'workspace' : 'ai'), thermal: f.thermal || null,
    event: e.event, decision: e.event, ...(e.from !== undefined ? { from: e.from } : {}), ...(e.to !== undefined ? { to: e.to } : {}),
    ...(e.iou !== undefined ? { iou: e.iou } : {}), ...(e.reason ? { reason: e.reason } : {}), ...(e.note ? { note: e.note } : {}), by: by.uid, byName: by.name, at,
  };
}
