/**
 * Recommendations (the assess-and-decide plan, step 2; docs/ASSESS.md): what to do about a defect, or several that one
 * job deals with, proposed from Assess and decided by someone who may approve on the asset.
 *
 *   action    none (record only) · monitor · repair · replace · inspect (further inspection: which method) ·
 *             assess (engineering assessment) · make-safe (now)
 *   urgency   immediate · by (a date) · next-outage (the next planned maintenance) · next-inspection
 *   reason    why: prefilled in Assess from what the class's level says (the profile's action)
 *   status    proposed → approved → sent (to maintenance) → in-progress → done; deferred (with why, from approved, sent
 *             or in progress, and back to approved); rejected (when decided); cancelled (by its proposer before a decision)
 *
 * Who: anyone who may add data on the asset proposes; anyone who may approve there decides (an Accountable Owner, a
 * named engineer, or anyone given the role: the user's decision). A critical one (make safe now, or one of its findings
 * at its class's highest level) is decided with the second-signature permission, by someone other than its proposer;
 * when the organisation asks for qualifications to sign, the decider needs one valid today for the tier
 * (qualifications.ts). A client sees the decided ones only (approved and after), never proposals or rejections.
 *
 *   GET   /v1/assets/:id/recommendations              the asset's, newest first: its people (clients: decided ones)
 *   POST  /v1/assets/:id/recommendations              { caseIds, action, method?, urgency: { kind, date? }, reason, scope? }: its editors
 *   PATCH /v1/recommendations/:id                     the same fields, while proposed: its editors
 *   POST  /v1/recommendations/:id/decide              { decision: approve | reject, note? }
 *   POST  /v1/recommendations/:id/status              { status, note? }: sent, in-progress, done, deferred (note), approved
 *                                                     (from deferred), cancelled (proposed, by its proposer): its editors
 */
import { Router } from 'express';
import { AccessError, can, canEditAsset, isStaffIn, ownerOf } from '../access';
import { Store } from './store';
import { handler } from './http';
import { assetFor } from './guards';
import { casesOf } from './assess';
import { qualificationFor } from './qualifications';

/** A decision's history kept whole (security review I14: was trimmed to 100): past 1,000 events, its first and the latest. */
export const keptHistory = (h: any[]) => (h.length > 1000 ? [h[0], ...h.slice(-999)] : h);

export const fail = (status: number, message: string) => new AccessError(status, message);
export const bad = (m: string) => fail(400, m);
export const ACTIONS = ['none', 'monitor', 'repair', 'replace', 'inspect', 'assess', 'make-safe'] as const;
export const URGENCIES = ['immediate', 'by', 'next-outage', 'next-inspection'] as const;
const DECIDED = ['approved', 'sent', 'in-progress', 'done', 'deferred'];
export const NEXT: Record<string, string[]> = {
  approved: ['sent', 'in-progress', 'done', 'deferred'], sent: ['in-progress', 'done', 'deferred'], 'in-progress': ['done', 'deferred'],
  deferred: ['approved'], proposed: ['cancelled'],
};
export const text = (v: any, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

export function fieldsOf(b: any, partial: boolean): any {
  const out: any = {};
  if (!partial || 'action' in b) {
    if (!(ACTIONS as readonly string[]).includes(b.action)) { throw bad(`action: one of ${ACTIONS.join(', ')}`); }
    out.action = b.action;
  }
  if ('method' in b || (!partial && b.action === 'inspect')) { out.method = text(b.method, 100) || null; }
  if (!partial || 'urgency' in b) {
    const u = b.urgency || {};
    if (!(URGENCIES as readonly string[]).includes(u.kind)) { throw bad(`urgency.kind: one of ${URGENCIES.join(', ')}`); }
    if (u.kind === 'by' && !/^\d{4}-\d{2}-\d{2}$/.test(String(u.date || ''))) { throw bad('urgency.date: YYYY-MM-DD'); }
    out.urgency = { kind: u.kind, date: u.kind === 'by' ? u.date : null };
  }
  if (!partial || 'reason' in b) { out.reason = text(b.reason, 4000); if (!out.reason) { throw bad('Say why (reason)'); } }
  if ('scope' in b) { out.scope = text(b.scope, 500); }
  return out;
}

export const view = (r: any) => { const { reportHash, ...x } = r; void reportHash; return x; };

/** Whether this person may decide this recommendation now, and as what. */
export async function canDecide(store: Store, uid: string, rec: any): Promise<{ ok: boolean, why: string | null, critical: boolean, qualification: any }> {
  const project = rec.projectId ? await store.records.get('projects', rec.projectId) : null;
  const asset = await store.records.get('assets', rec.assetId);
  const critical = rec.critical === true;
  const out = { ok: false, why: null as string | null, critical, qualification: null as any };
  const orgId = ownerOf(project || asset);
  if (!orgId) { return { ...out, why: 'This asset belongs to no organisation' }; }
  const target = project ? { project: { ...project, id: rec.projectId } } : { asset };
  const permission = critical ? 'approve-critical' : 'approve';
  if (!(await can(uid, permission, target))) {
    return { ...out, why: critical ? 'A critical recommendation is decided by someone with the second-signature permission' : 'You don\'t have the right to approve here' };
  }
  if (critical && rec.proposedBy === uid) { return { ...out, why: 'A critical recommendation is decided by someone other than its proposer' }; }
  const org = orgId ? await store.records.get('organisations', orgId) : null;
  out.qualification = await qualificationFor(store, uid, critical ? 'T3' : 'T2', asset?.assetClass || null);
  if (!out.qualification && await require('./qualifications').qualificationEnforced(store, org)) {
    return { ...out, why: `Deciding needs a verified qualification valid today for ${critical ? 'T3' : 'T2'} work` };
  }
  return { ...out, ok: true };
}

/** The cases it covers, as they are now: their latest findings, inspection and whether any is at its class's top level. */
export async function casesFor(store: Store, uid: string, asset: any, caseIds: string[]) {
  const all = await casesOf(store, uid, asset);
  const picked = caseIds.map(id => all.cases.find(c => c.id === id));
  if (!picked.length || picked.some(c => !c)) { throw bad('caseIds: cases of this asset (Assess)'); }
  const cases = picked as any[];
  const findingIds = cases.map(c => c.latestFindingId).filter(Boolean);   // a UT case (assess.ts utCases) has none
  const latest = cases.reduce((a, b) => (b.lastSeen > a.lastSeen ? b : a));
  // at its class's highest level (as the signing tier counts it: qualifications.ts tierOf)
  let top = false;
  for (const c of cases) {
    const tags = await store.records.list('tags', { projectId: c.latestProjectId });
    const cls = tags.flatMap((t: any) => t.tags || []).find((x: any) => x.tag === c.defectClass);
    const levels = (cls?.levels || []).map((l: any) => Number(l.level)).filter((n: number) => Number.isFinite(n));
    if (levels.length >= 2 && c.severity >= Math.max(...levels)) { top = true; }
  }
  return { cases, findingIds, projectId: latest.latestProjectId, top,
           summary: cases.map(c => ({ caseId: c.id, defectClass: c.defectClass, condition: c.condition, severityLabel: c.severityLabel, placeText: c.placeText })) };
}

export async function listFor(store: Store, uid: string, asset: any) {
  const all = (await store.records.list('recommendations', { assetId: asset.id })).filter((r: any) => !r.deleted);
  // a client: the decided ones only (the people working on it see proposals and rejections too)
  const staff = (await canEditAsset(asset, uid)) || (!!asset.domain && await isStaffIn(asset.domain, uid));
  return all.filter((r: any) => staff || DECIDED.includes(r.status))
    .sort((a: any, b: any) => String(b.proposedAt?.$time || b.proposedAt).localeCompare(String(a.proposedAt?.$time || a.proposedAt))).map(view);
}

export function recommendationRoutes(store: Store): Router {
  const r = Router();

  r.get('/v1/assets/:id/recommendations', handler(async (req: any, res) => {
    const uid = res.locals.uid;
    const asset = await assetFor(store, req.params.id, uid, false);
    // what this person may do (the screens show only those buttons; the calls check again): propose and move ones on
    // (its editors), decide (canDecide, with why not), withdraw (its proposer)
    // Professional (features.ts): without it, those made before stay readable and nothing can be done with them
    const on = await require('../features').featureAllowed(store, 'recommendations');
    const mayEdit = on && await assetFor(store, req.params.id, uid, true).then(() => true, () => false);
    const list = await listFor(store, uid, asset);
    if (!on) { res.json({ recommendations: list.map((rec: any) => ({ ...rec, may: { edit: false, decide: false, withdraw: false } })), mayPropose: false, locked: true }); return; }
    const recommendations = await Promise.all(list.map(async (rec: any) => {
      if (rec.status !== 'proposed') { return { ...rec, may: { edit: mayEdit } }; }
      const d = await canDecide(store, uid, { ...rec, id: rec.id }).catch(() => ({ ok: false, why: null }) as any);
      return { ...rec, may: { edit: mayEdit, decide: d.ok, whyNot: d.ok ? null : d.why, withdraw: rec.proposedBy === uid } };
    }));
    res.json({ recommendations, mayPropose: mayEdit });
  }));

  // proposing, changing, deciding and moving one on (Professional) are the commercial module's (commercial/recommendations.ts)
  return r;
}
