/**
 * Change requests and amendments of a sealed inspection (blueprint 14.8; decisions recorded 2026-11-09):
 *
 *   - anyone who can see the inspection raises a change request: what it concerns (findings, classes, measurements,
 *     the report's wording) and why;
 *   - the Accountable Owner (of the asset, else its site, else the organisation) accepts or declines it, with a note, saying whether it changes data or only the report's wording;
 *   - accepting opens the amendment (the next revision), which reopens only the items named; the sealed version of each
 *     item changed is kept (seals.ts);
 *   - the new revision is sealed like the first (findings, data: reviewed and approved again; wording: one approver's
 *     signature): its report supersedes the one before, which stays visible; whoever asked and the team are told.
 *
 *   POST /v1/inspections/:id/change-requests     { reason, items: [{ kind, id?, label? }], wordingOnly? }
 *   GET  /v1/inspections/:id/change-requests     the requests, its seals (revisions) and the amendment open, if any
 *   POST /v1/change-requests/:id/decide          { accept, note?, kind?: data | wording }   its Accountable Owner
 */
import { Router } from 'express';
import { AccessError, canReadProject, ownerOf } from '../access';
import { ItemKind } from './seals';
import { Doc, Store } from './store';
import { handler } from './http';

export const bad = (m: string) => new AccessError(400, m);
export const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
export const KINDS: ItemKind[] = ['finding', 'new-finding', 'class', 'new-class', 'measurement', 'new-measurement', 'readings', 'report'];   // (readings: I12)
export const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');
export const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);

export async function readable(store: Store, uid: string, id: string): Promise<Doc> {
  const p = okId(id) ? await store.records.get('projects', id) : null;
  if (!p || !(await canReadProject(p, uid))) { throw new AccessError(p ? 403 : 404, p ? 'You can\'t see this inspection' : 'Not found'); }
  return p;
}

/** Who is accountable for the inspection's asset: its Accountable Owner, else its site's, else the organisation's
 *  (the nearest; blueprint 14.6; accountability.ts), and their deputies (told, but not deciding). */
export async function accountableFor(store: Store, project: Doc): Promise<string[]> {
  return (await accountableWithDeputies(store, project)).uids;
}

export async function accountableWithDeputies(store: Store, project: Doc): Promise<{ uids: string[]; deputies: string[] }> {
  const org = ownerOf(project);
  if (!org) { return { uids: [], deputies: [] }; }
  const { accountableAt } = require('./accountability');
  return accountableAt(store, org, project.assetId || null);
}

export async function mayDecide(store: Store, uid: string, project: Doc): Promise<boolean> {
  return (await accountableFor(store, project)).includes(uid);
}

export async function list(store: Store, uid: string, projectId: string) {
  const project = await readable(store, uid, projectId);
  const [requests, seals] = await Promise.all([store.records.list('change_requests', { projectId }), store.records.list('seals', { projectId })]);
  // Professional (features.ts): without it, requests made before stay readable; an amendment already open can still finish
  const locked = !(await require('../features').featureAllowed(store, 'change-requests'));
  return {
    sealed: project.sealed || null, amendment: project.amendment || null, mayDecide: !locked && await mayDecide(store, uid, project), locked,
    requests: requests.sort((a, b) => String(b.raisedAt?.toISOString?.() || b.raisedAt).localeCompare(String(a.raisedAt?.toISOString?.() || a.raisedAt))),
    revisions: seals.sort((a, b) => a.revision - b.revision).map(s => ({ revision: s.revision, reportId: s.reportId, sealedAt: s.sealedAt, sealedBy: s.sealedBy,
                                                                         hash: s.hash, counts: s.counts, amends: s.amends })),
  };
}

export async function tell(store: Store, uids: string[], subject: string, html: string, project: Doc) {
  for (const u of Array.from(new Set(uids.filter(Boolean)))) {
    const p = await store.records.get('users', u);
    if (p?.email) {
      await store.records.add('mail' as any, { to: [p.email], message: { subject, html: html
        + (appUrl() ? `<br><br><a href="${appUrl()}/dashboard/projects/${project.id}/reports">Open the inspection</a>` : '') } });
    }
  }
}

/** The amendment sealed as its revision: its requests are done; the team and whoever asked are told that this
 *  revision's report supersedes the one before (still visible). */
export async function closeAmendment(store: Store, uid: string, project: Doc, revision: number, report: Doc): Promise<void> {
  const ids: string[] = project.amendment?.requestIds || [];
  const requests = (await Promise.all(ids.map(i => store.records.get('change_requests', i)))).filter(Boolean) as Doc[];
  for (const r of requests) { await store.records.update('change_requests', r.id, () => ({ status: 'done', doneAt: new Date(), revision })); }
  const why = requests.map(r => `<li>${esc(r.reason)}</li>`).join('');
  await tell(store, [...Object.keys(project.people || {}), ...requests.map(r => r.raisedBy)], `Revision ${revision}: ${project.name}`,
             `The report of <b>${esc(project.name)}</b> has a new revision, <b>${revision}</b>, which supersedes revision ${revision - 1} (still kept).`
             + `<br><br>What changed and why:<ul>${why}</ul>`, project);
}

export function changeRequestRoutes(store: Store) {
  const inspections = Router(), requests = Router();
  const uid = (res: any): string => res.locals.uid;
  inspections.get('/:id/change-requests', handler(async (req, res) => { res.json(await list(store, uid(res), req.params.id)); }));
  // raising and deciding (Professional) are the commercial module's (commercial/change-requests.ts)
  return { inspections, requests };
}
