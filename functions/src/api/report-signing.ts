/**
 * Locking, signing and sealing an inspection's report (reports made from HTML templates: html-reports.ts). Kept apart
 * from html-reports.ts, which locks through freeze(); the app signs through POST /v1/reports/:id/reviewed.
 *
 *   POST /v1/reports/:id/reviewed   { type: reviewer | approver }   the caller has reviewed / approved it (locked first)
 *
 * A report locked and signed by its approvers seals the inspection (seals.ts; qualifications.ts; blueprint 14.8).
 * (The Word reports' routes that lived beside these were retired before the first release, 2026-12-03.)
 */
import { Router } from 'express';
import { AccessError, can, canEditProject, ownerOf } from '../access';
import { sealWith } from './seals';
import { canApprove, whyNotSeal } from './qualifications';
import { closeAmendment } from './change-requests';
import { Doc, Store } from './store';
import { handler } from './http';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');

/** The report, when the caller may change it: its author, or those who may change its inspection. */
async function reportFor(store: Store, id: string, uid: string): Promise<Doc> {
  const r = okId(id) ? await store.records.get('reports', id) : null;
  if (!r) { throw new AccessError(404, 'Not found'); }
  const pid = r.reportData?.projectId || r.projectId;
  const project = pid ? await store.records.get('projects', pid) : null;
  // its author only while they may still change its inspection: taken off the inspection, they lose the report too
  // (security review T10); a report of no inspection stays its author's
  if (!pid && (r.uid === uid || r.createdBy === uid)) { return r; }
  if (!(await canEditProject(project, uid))) { throw new AccessError(project ? 403 : 404, project ? 'You can\'t change this report' : 'Not found'); }
  return r;
}

export async function freeze(store: Store, uid: string, id: string, b: any) {
  const before = await reportFor(store, id, uid);
  const on = !!b?.freeze;
  if (!on && before.sealed) { throw new AccessError(409, 'This report is sealed: raise a change request to amend the inspection'); }
  if (on && !before.sealed && (before.approver || []).length) {
    const pid = before.reportData?.projectId || before.projectId;
    const pr = pid ? await store.records.get('projects', pid) : null;
    // a data amendment is reviewed and approved again; a wording one needs its approver's signature only
    if (pr?.amendment?.status === 'open' && pr.amendment.kind !== 'wording' && !(before.reviewer || []).length) {
      throw new AccessError(409, 'A data amendment is reviewed and approved again before it is sealed');
    }
    // a safety / regulatory inspection: two different T3 signatures (qualifications.ts)
    const why = pr && !(pr.sealed && pr.amendment?.status !== 'open') ? await whyNotSeal(store, pr, before) : null;
    if (why) { throw new AccessError(409, why); }
  }
  await store.records.update('reports', id, () => ({ freeze: on }));
  const sealed = await sealIfReady(store, uid, id);
  return sealed ? { ok: true, sealed } : { ok: true };
}

/**
 * Seal the inspection with this report when it is ready: frozen and signed by its approvers (in either order: frozen
 * then signed, as the report screen does, or signed then frozen), a data amendment reviewed too, a T3 inspection with
 * two T3 signatures (seals.ts, qualifications.ts; blueprint 14.8). Nothing when it isn't ready yet.
 */
async function sealIfReady(store: Store, uid: string, id: string): Promise<{ revision: number } | null> {
  const r = await store.records.get('reports', id);
  const projectId = r?.reportData?.projectId || r?.projectId;
  const project = projectId ? await store.records.get('projects', projectId) : null;
  if (!r?.freeze || r.sealed || !(r.approver || []).length || !project) { return null; }
  const amending = project.amendment?.status === 'open';
  if (project.sealed && !amending) { return null; }
  if (amending && project.amendment.kind !== 'wording' && !(r.reviewer || []).length) { return null; }
  if (await whyNotSeal(store, project, r)) { return null; }
  const previous = project.sealed?.reportId || null;
  const { revision } = await sealWith(store, uid, project, { ...r, id });
  if (amending) { await closeAmendment(store, uid, project, revision, { ...r, id }); }
  // its final PDF issued now (html-reports.ts; the one it replaces marked superseded)
  await require('./html-reports').issue(store, id, revision, previous);
  return { revision };
}

export async function reviewed(store: Store, uid: string, id: string, b: any) {
  const r = okId(id) ? await store.records.get('reports', id) : null;
  if (!r) { throw new AccessError(404, 'Not found'); }
  const type = b?.type;
  if (!['reviewer', 'approver'].includes(type)) { throw bad('type: reviewer or approver'); }
  if (b?.userId && b.userId !== uid) { throw new AccessError(403, 'You mark your own review'); }
  const project = r.reportData?.projectId ? await store.records.get('projects', r.reportData.projectId) : null;
  if (!project) { throw new AccessError(404, 'Its inspection is gone'); }
  // reviewed and approved as locked: what is signed doesn't change under it
  if (!r.freeze) { throw new AccessError(409, 'Lock the report for review first'); }
  if (r.sealed) { throw new AccessError(409, 'This report is sealed'); }
  if (await require('./html-reports').dataChangedSinceLock(store, r)) {
    throw new AccessError(409, 'The inspection\'s data changed after the report was locked: unlock it and lock it again, so it shows what is signed');
  }
  let mark: any = { id: uid, time: new Date() };
  if (type === 'approver') {
    // signing (qualifications.ts; blueprint 14.3): the right to approve at its tier, a valid qualification where
    // the organisation asks for one, not the report's author, and (T3) a second signer who isn't the first
    const check = await canApprove(store, uid, project, r);
    if (!check.ok) { throw new AccessError(403, check.why || 'You can\'t approve this report'); }
    // as it was when signed: who (name, organisation), the role and the qualification relied on (blueprint 14.7)
    const [me, org] = await Promise.all([store.records.get('users', uid), store.records.get('organisations', ownerOf(project) || '')]);
    mark = { ...mark, name: me?.displayName || me?.email || null, orgName: org?.name || null, tier: check.tier, role: check.role,
             qualification: check.qualification, ...(check.qualification ? {} : { unqualified: true }) };
  } else if (!(await can(uid, 'review', { project }))) {
    throw new AccessError(403, 'You don\'t have the right to review here');
  }
  await store.records.update('reports', id, cur => (cur[type] || []).some((x: any) => x?.id === uid) ? null
    : { [type]: [...(cur[type] || []), mark] });
  // signed after it was locked: that seals it, once it is ready (an approver's signature, or a data amendment's review
  // given after the approver signed)
  const sealed = await sealIfReady(store, uid, id);
  return { ok: true, ...(mark.tier ? { tier: mark.tier, qualification: mark.qualification || null } : {}), ...(sealed ? { sealed } : {}) };
}

export function reportSigningRoutes(store: Store): Router {
  const reports = Router();
  reports.post('/:id/reviewed', handler(async (req, res) => { res.json(await reviewed(store, res.locals.uid, req.params.id, req.body)); }));
  return reports;
}
