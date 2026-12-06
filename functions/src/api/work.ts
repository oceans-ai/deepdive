/**
 * What a person has to do in an organisation, for the top of Home (onboarding O3: a home that follows one's roles):
 *
 *   - inspections: the open ones they are on the team of (an inspection-scope grant, or today's team list), newest first;
 *   - toSign: frozen reports of open inspections they may sign now (qualifications.ts canApprove) and haven't signed;
 *   - waitingForRole: for those who manage access there, members who joined with no role yet (company sign-in);
 *   - aiToReview: AI proposals no one has accepted or reviewed yet in the open inspections they are on (ai-pending.ts),
 *     with the inspections that have the most;
 *   - recent: the last 30 days' milestones of the inspections they may see (started, approved, sealed), newest first.
 *
 *   GET  /v1/me/work?org=<orgId>
 *   POST /v1/me/tour       { }   the first tour seen (or skipped): not shown by itself again (users.tour, set on joining)
 */
import { Router } from 'express';
import { AccessError, can, canReadProject } from '../access';
import { pendingProposal } from '../ai-pending';
import { current } from '../identity/permissions';
import { Doc, Store } from './store';
import { handler } from './http';
import { canApprove } from './qualifications';

const live = (x: any) => current({ start: x.start, end: x.end, status: x.status || 'active' });
/** Items of each kind sent (Home scrolls through them). */
const MAX = 25;
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/');

async function inspectionsOf(store: Store, orgId: string): Promise<Doc[]> {
  const [own, owned] = await Promise.all([store.records.list('projects', { domain: orgId }), store.records.list('projects', { ownerOrg: orgId })]);
  const all = new Map<string, Doc>();
  [...own, ...owned].filter(p => !p.deleted).forEach(p => all.set(p.id, p));
  return Array.from(all.values());
}

const when = (p: Doc) => String(p.inspectionDate || '') || (p.createdDate ? new Date(p.createdDate).toISOString() : '');

export async function myWork(store: Store, uid: string, orgId: string) {
  if (!okId(orgId)) { throw new AccessError(400, 'Which organisation (org)'); }
  const [memberships, grants] = await Promise.all([store.records.list('memberships', { uid }), store.records.list('role_grants', { uid })]);
  const member = memberships.some(m => m.orgId === orgId && live(m));
  if (!member && !(await store.records.get('organisations', orgId))?.memberIds?.includes(uid)) { throw new AccessError(403, 'Not a member there'); }
  const onTeam = new Set(grants.filter(g => g.orgId === orgId && g.scope?.kind === 'inspection' && live(g)).map(g => g.scope.id));
  const projects = (await inspectionsOf(store, orgId)).filter(p => !p.approvedAt && !p.sealed);
  const assetName = new Map<string, string>();
  const nameOfAsset = async (id: string) => {
    if (!id) { return ''; }
    if (!assetName.has(id)) { assetName.set(id, (await store.records.get('assets', id))?.assetName || ''); }
    return assetName.get(id)!;
  };

  const mine = projects.filter(p => onTeam.has(p.id) || !!p.people?.[uid]).sort((a, b) => when(b).localeCompare(when(a)));
  const inspections: any[] = [];
  for (const p of mine.slice(0, MAX)) {
    inspections.push({ id: p.id, name: p.name || 'Inspection', asset: await nameOfAsset(p.assetId), date: p.inspectionDate || null });
  }

  // frozen reports waiting for a signature this person may give
  const toSign: any[] = [];
  for (const p of projects) {
    if (toSign.length >= MAX) { break; }
    if (!(await can(uid, 'approve', { project: p }).catch(() => false))) { continue; }
    const reports = (await store.records.list('reports', { 'reportData.projectId': p.id }))
      .filter(r => r.freeze && !r.sealed && !(r.approver || []).some((m: any) => m?.id === uid));
    for (const r of reports) {
      const check = await canApprove(store, uid, p, r).catch(() => ({ ok: false } as any));
      if (check.ok) {
        toSign.push({ reportId: r.id, projectId: p.id, name: r.reportData?.title || r.reportData?.reportName || p.name || 'Report',
                      inspection: p.name || '', asset: await nameOfAsset(p.assetId), tier: check.tier || null });
      }
    }
  }

  // people who joined with no role (company sign-in), for those who give roles
  let waitingForRole: any[] = [];
  if (await can(uid, 'manage-access', { orgId }).catch(() => false)) {
    const all = (await store.records.list('memberships', { orgId })).filter(live);
    const withRole = new Set((await store.records.list('role_grants', { orgId })).filter(live).map(g => g.uid));
    for (const m of all.filter(x => !withRole.has(x.uid)).slice(0, MAX)) {
      const u = await store.records.get('users', m.uid);
      waitingForRole.push({ uid: m.uid, name: u?.displayName || u?.email || m.uid, email: u?.email || null, since: m.start || m.createdAt || null });
    }
  }
  // AI proposals waiting for a person, in one's own open inspections
  const toReview: any[] = [];
  for (const p of mine.slice(0, 40)) {
    const n = (await store.records.list('findings', { projectId: p.id })).filter(f => !f.deleted && !f.duplicateOf && pendingProposal(f)).length;
    if (n) { toReview.push({ projectId: p.id, name: p.name || 'Inspection', asset: await nameOfAsset(p.assetId), count: n }); }
  }
  toReview.sort((a, b) => b.count - a.count);
  const aiToReview = { count: toReview.reduce((s, r) => s + r.count, 0), inspections: toReview.slice(0, 3) };

  // the last 30 days' milestones of the inspections one may see
  const since = Date.now() - 30 * 86400000;
  const t = (v: any) => { const d = new Date(v?.$time || (typeof v?.toDate === 'function' ? v.toDate() : v)); return isNaN(d.getTime()) ? 0 : d.getTime(); };
  const events: any[] = [];
  for (const p of await inspectionsOf(store, orgId)) {
    for (const [what, at] of [['sealed', p.sealedAt], ['approved', p.approvedAt], ['started', p.createdDate || p.createdAt]] as [string, any][]) {
      const ms = t(at);
      if (ms >= since) { events.push({ what, at: new Date(ms).toISOString(), project: p }); break; }
    }
  }
  events.sort((a, b) => b.at.localeCompare(a.at));
  const recent: any[] = [];
  for (const e of events) {
    if (recent.length >= MAX) { break; }
    if (!(await canReadProject(e.project, uid).catch(() => false))) { continue; }
    recent.push({ what: e.what, at: e.at, projectId: e.project.id, name: e.project.name || 'Inspection', asset: await nameOfAsset(e.project.assetId),
                  assetId: e.project.assetId || null });
  }
  return { inspections, toSign, waitingForRole, aiToReview, recent, more: { inspections: Math.max(0, mine.length - MAX) } };
}

export function workRoutes(store: Store) {
  const me = Router();
  me.post('/tour', handler(async (_req, res) => {
    await store.records.update('users', res.locals.uid, () => ({ tour: 'seen', tourSeenAt: new Date() }));
    res.json({ ok: true });
  }));
  me.get('/work', handler(async (req, res) => { res.json(await myWork(store, res.locals.uid, String(req.query.org || ''))); }));
  return me;
}
