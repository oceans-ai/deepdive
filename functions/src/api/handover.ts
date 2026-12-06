/**
 * Leavers and handover (platform plan, identity D3; blueprint 14.7): a person's identity is global, their memberships
 * end. Leaving ends a membership (access ends with it) and never deletes the person; their past signatures keep the
 * name, organisation, role and qualification they signed with.
 *
 *   Planned    someone who manages access (or the person themself) starts a handover: leaving on a date, or moving
 *              inside the company (no exit). The handover pack is built from the records: the scopes they are
 *              Accountable Owner of; open items (inspections not yet approved that they work on, their signatures on
 *              reports not yet sealed, open change requests on their scopes, deputy slots they hold); their recent
 *              decisions with the notes they gave. A successor is named per scope (checked: one of the organisation's
 *              own people, a contractor only where it allows them, a valid qualification where signing needs one);
 *              accountability moves only when the successor accepts (with the scope's deputies and their place on its
 *              open inspections). On the date, the membership ends, unless a scope still waits for its successor:
 *              then the exit is held (they keep access) until it is accepted, and the administrators are told.
 *   Unplanned  the membership ends at once (removed by an administrator, or by the company's identity system): what
 *              they were accountable for is vacant and falls to the next Accountable Owner up (accountability.ts).
 *   Both       a T3 signature they gave on a report not yet sealed is removed (that slot is signed afresh by someone
 *              else); deputy slots they held become empty (flagged on the scope); a scope handed to them and not yet
 *              accepted goes back to waiting; with no organisation left, their sign-in sessions end.
 *
 *   POST   /v1/orgs/:orgId/handovers              { uid, kind?: leaving | moving, leaveOn?, note? }   start one
 *   GET    /v1/orgs/:orgId/handovers              the organisation's open ones (manage-access), else one's own
 *   GET    /v1/handovers/:id                      its handover pack
 *   PUT    /v1/handovers/:id/successor            { scope, uid }   name a successor for a scope (the person, or who
 *                                                 manages access); they are told
 *   POST   /v1/handovers/:id/accept               { scope }        the successor accepts: accountability moves
 *   POST   /v1/handovers/:id/decline              { scope, note? } the successor declines; the scope waits again
 *   DELETE /v1/handovers/:id                      cancelled (before it is done)
 *   GET    /v1/me/handovers                       scopes handed to me to accept, and my own handover
 */
import { Router } from 'express';
import { AccessError, can, forget, membershipIn } from '../access';
import { current, ScopeRef, time } from '../identity/permissions';
import * as kc from '../identity/keycloak-admin';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const live = (x: any) => current({ start: x.start, end: x.end, status: x.status || 'active' });
const sameScope = (a: any, b: any) => !!a && !!b && a.kind === b.kind && a.id === b.id;
export const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
export const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');
export const OPEN = ['open', 'held'];
const acc = () => require('./accountability');

export async function orgFor(store: Store, orgId: any): Promise<Doc> {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  return org;
}

export const nameOf = async (store: Store, uid: string | null) => {
  if (!uid) { return null; }
  const u = await store.records.get('users', uid);
  return u?.displayName || u?.email || uid;
};

export async function mail(store: Store, uids: string[], subject: string, html: string) {
  for (const u of Array.from(new Set(uids.filter(Boolean)))) {
    const p = await store.records.get('users', u);
    if (p?.email) { await store.records.add('mail', { to: [p.email], message: { subject, html } }); }
  }
}

export async function adminsOf(store: Store, orgId: string): Promise<string[]> {
  const roles = (await store.records.list('functional_roles', { orgId })).filter(r => r.key === 'org-admin').map(r => r.id);
  return (await store.records.list('role_grants', { orgId })).filter(g => roles.includes(g.roleId) && g.scope?.kind === 'org' && live({ start: g.start, end: g.end })).map(g => g.uid);
}

export const managesAccess = (store: Store, uid: string, orgId: string) => can(uid, 'manage-access', { orgId });

/** The organisation's inspections (its own, or a client's it owns), with the site and asset each is under. */
async function inspectionsOf(store: Store, orgId: string): Promise<Doc[]> {
  const [own, owned] = await Promise.all([store.records.list('projects', { domain: orgId }), store.records.list('projects', { ownerOrg: orgId })]);
  const all = new Map<string, Doc>();
  [...own, ...owned].filter(p => !p.deleted).forEach(p => all.set(p.id, p));
  return Array.from(all.values());
}

/** Whether an inspection is under a scope (the organisation; a site; an asset). */
async function under(store: Store, p: Doc, scope: ScopeRef, sites: Map<string, string | null>): Promise<boolean> {
  if (scope.kind === 'org') { return true; }
  if (!p.assetId) { return false; }
  if (scope.kind === 'asset') { return p.assetId === scope.id; }
  if (!sites.has(p.assetId)) { sites.set(p.assetId, (await store.records.get('assets', p.assetId))?.siteId || null); }
  return sites.get(p.assetId) === scope.id;
}

/** The person's inspection-scope grants (their places on inspection teams) in this organisation. */
async function teamGrants(store: Store, orgId: string, uid: string): Promise<Doc[]> {
  return (await store.records.list('role_grants', { uid })).filter(g => g.orgId === orgId && g.scope?.kind === 'inspection' && live({ start: g.start, end: g.end }));
}

/** The scopes the person is Accountable Owner of in the organisation now. */
export async function accountableScopes(store: Store, orgId: string, uid: string): Promise<Doc[]> {
  await acc().sync(store, orgId);
  return (await store.records.list('accountability', { orgId })).filter(r => r.uid === uid && !r.end);
}

/** Can this person be a scope's successor: one of the organisation's own people (accountability.ts), with a valid
 *  qualification where its signing needs one and the accountable role signs. */
async function whyNotSuccessor(store: Store, orgId: string, h: Doc, to: string): Promise<string | null> {
  if (to === h.uid) { return 'Someone else takes over'; }
  const why = await acc().whyNotAccountable(store, orgId, to);
  if (why) { return why; }
  const org = await store.records.get('organisations', orgId);
  const role = (await store.records.list('functional_roles', { orgId })).find(r => r.accountable && !r.retired && r.key === 'accountable-owner')
    || (await store.records.list('functional_roles', { orgId })).find(r => r.accountable && !r.retired);
  const signs = (role?.permissions || []).some((p: string) => p === 'approve' || p === 'approve-critical');
  if (signs && (role?.qualificationsFor || []).includes('approve') && await require('./qualifications').qualificationEnforced(store, org)) {
    const { qualificationFor } = require('./qualifications');
    if (!(await qualificationFor(store, to, 'T2', null))) { return 'They need a valid, verified qualification to sign, as the Accountable Owner here does'; }
  }
  return null;
}

/** The handover pack: what the person is accountable for, their open items, their recent decisions. */
export async function packOf(store: Store, h: Doc) {
  const orgId = h.orgId, uid = h.uid;
  const [person, org, projects, grants, crs] = await Promise.all([
    store.records.get('users', uid), store.records.get('organisations', orgId), inspectionsOf(store, orgId), teamGrants(store, orgId, uid),
    store.records.list('change_requests', {}),
  ]);
  const onTeam = new Set(grants.map(g => g.scope.id));
  const sites = new Map<string, string | null>();
  const scopes: any[] = [];
  for (const s of h.scopes || []) {
    scopes.push({ ...s, scopeName: await acc().scopeName(store, s.scope), successorName: await nameOf(store, s.successor || null) });
  }
  const mine = projects.filter(p => onTeam.has(p.id) || !!p.people?.[uid]);
  const open = mine.filter(p => !p.approvedAt && !p.sealed);
  const reports = (await Promise.all(open.map(p => store.records.list('reports', { 'reportData.projectId': p.id })))).flat();
  const signatures = reports.filter(r => !r.sealed && (r.approver || []).some((m: any) => m.id === uid))
    .map(r => ({ reportId: r.id, projectId: r.reportData?.projectId || r.projectId, tier: (r.approver || []).find((m: any) => m.id === uid)?.tier || 'T2' }));
  const accountableFor = (h.scopes || []).map((s: any) => s.scope);
  const changeRequests: any[] = [];
  for (const cr of crs.filter(c => c.status === 'open')) {
    const p = projects.find(x => x.id === cr.projectId);
    if (!p) { continue; }
    for (const s of accountableFor) { if (await under(store, p, s, sites)) { changeRequests.push({ id: cr.id, projectId: p.id, projectName: p.name || p.projectName || p.id, raisedAt: cr.raisedAt }); break; } }
  }
  const deputyFor = (await store.records.list('accountability', {})).filter(r => !r.end && (r.deputies || []).some((d: any) => d.uid === uid))
    .map(r => ({ id: r.id, orgId: r.orgId, scope: r.scope }));
  const decisions = crs.filter(c => c.decidedBy === uid).sort((a, b) => (time(b.decidedAt) || 0) - (time(a.decidedAt) || 0)).slice(0, 10)
    .map(c => ({ id: c.id, projectId: c.projectId, status: c.status, kind: c.kind || null, note: c.note || '', decidedAt: c.decidedAt }));
  return {
    id: h.id, orgId, orgName: org?.name || orgId, uid, name: person?.displayName || person?.email || uid, kind: h.kind, leaveOn: h.leaveOn || null,
    status: h.status, note: h.note || '', startedAt: h.startedAt, startedBy: h.startedBy, heldSince: h.heldSince || null, heldBecause: h.heldBecause || null,
    doneAt: h.doneAt || null,
    scopes, waiting: scopes.filter(s => !s.acceptedAt && !s.settled).length,
    openItems: {
      inspections: open.map(p => ({ id: p.id, name: p.name || p.projectName || p.id, assetId: p.assetId || null })),
      signatures, changeRequests, deputyFor,
    },
    decisions,
  };
}

export async function handoverFor(store: Store, id: string): Promise<Doc> {
  const h = okId(id) ? await store.records.get('handovers', id) : null;
  if (!h) { throw new AccessError(404, 'Handover not found'); }
  return h;
}

async function maySee(store: Store, uid: string, h: Doc): Promise<boolean> {
  return h.uid === uid || (h.scopes || []).some((s: any) => s.successor === uid) || managesAccess(store, uid, h.orgId);
}


export async function list(store: Store, uid: string, orgId: string) {
  await orgFor(store, orgId);
  const all = (await store.records.list('handovers', { orgId })).filter(h => OPEN.includes(h.status));
  const mayAll = await managesAccess(store, uid, orgId);
  for (const h of all) { await settle(store, h.id); }
  const shown = (await store.records.list('handovers', { orgId })).filter(h => OPEN.includes(h.status) && (mayAll || h.uid === uid));
  return { handovers: await Promise.all(shown.map(h => packOf(store, h))), mayStart: mayAll };
}

export async function get(store: Store, uid: string, id: string) {
  const h = await handoverFor(store, id);
  if (!(await maySee(store, uid, h))) { throw new AccessError(403, 'Not your handover'); }
  return packOf(store, h);
}

const scopeIn = (h: Doc, s: any) => {
  const i = (h.scopes || []).findIndex((x: any) => sameScope(x.scope, s));
  if (i < 0) { throw new AccessError(404, 'That scope isn\'t in the handover'); }
  return i;
};

export async function nominate(store: Store, uid: string, id: string, body: any) {
  const h = await handoverFor(store, id);
  if (!OPEN.includes(h.status)) { throw new AccessError(409, `The handover is ${h.status}`); }
  if (h.uid !== uid && !(await managesAccess(store, uid, h.orgId))) { throw new AccessError(403, 'The person leaving, or those who manage access, name successors'); }
  const b = fromWire(body || {});
  const i = scopeIn(h, b.scope);
  if (h.scopes[i].acceptedAt) { throw new AccessError(409, 'That scope was taken over already'); }
  if (!okId(b.uid)) { throw bad('Who takes over (uid)'); }
  const why = await whyNotSuccessor(store, h.orgId, h, b.uid);
  if (why) { throw new AccessError(409, why); }
  await store.records.update('handovers', id, cur => ({ scopes: cur.scopes.map((s: any, j: number) => j === i
    ? { ...s, successor: b.uid, nominatedBy: uid, nominatedAt: new Date(), declinedAt: null, declineNote: null } : s) }));
  const [who, where] = await Promise.all([nameOf(store, h.uid), acc().scopeName(store, h.scopes[i].scope)]);
  await mail(store, [b.uid], `${who} is handing ${where} over to you`,
             `<b>${esc(who)}</b> is ${h.kind === 'moving' ? 'moving on' : 'leaving'} and you are named to take over as Accountable Owner of <b>${esc(where)}</b>. `
             + `It moves to you when you accept, with its deputies and its open inspections.${appUrl() ? `<br><br><a href="${appUrl()}/dashboard/home">Accept or decline</a>` : ''}`);
  return packOf(store, await handoverFor(store, id));
}

export async function accept(store: Store, uid: string, id: string, body: any) {
  const h = await handoverFor(store, id);
  if (!OPEN.includes(h.status)) { throw new AccessError(409, `The handover is ${h.status}`); }
  const i = scopeIn(h, fromWire(body || {}).scope);
  const s = h.scopes[i];
  if (s.successor !== uid) { throw new AccessError(403, 'Only the named successor accepts'); }
  if (s.acceptedAt) { return packOf(store, h); }
  const why = await whyNotSuccessor(store, h.orgId, h, uid);          // still: they may have changed meanwhile
  if (why) { throw new AccessError(409, why); }
  // accountability moves (its deputies with it), recorded as a handover
  await acc().transfer(store, s.nominatedBy || h.startedBy, h.orgId, s.scope, uid, 'handover');
  // their place on the scope's open inspections: the successor takes it too
  const membership = await membershipIn(h.orgId, uid);
  const projects = await inspectionsOf(store, h.orgId);
  const sites = new Map<string, string | null>();
  for (const g of await teamGrants(store, h.orgId, h.uid)) {
    const p = projects.find(x => x.id === g.scope.id);
    if (!p || p.approvedAt || p.sealed || !(await under(store, p, s.scope, sites))) { continue; }
    const has = (await teamGrants(store, h.orgId, uid)).some(x => x.scope.id === p.id && x.roleId === g.roleId);
    if (!has && membership) {
      await store.records.add('role_grants', { uid, orgId: h.orgId, membershipId: membership.id, roleId: g.roleId, scope: g.scope, start: new Date(), end: null,
                                               grantedBy: s.nominatedBy || h.startedBy, via: `handover:${id}`, createdAt: new Date() });
      const { projectTeam } = require('../identity/teams');
      await projectTeam(store, p.id).catch(() => null);
    }
  }
  forget(`grants:${uid}`);
  await store.records.update('handovers', id, cur => ({ scopes: cur.scopes.map((x: any, j: number) => j === i ? { ...x, acceptedAt: new Date(), acceptedBy: uid } : x) }));
  const [who, where] = await Promise.all([nameOf(store, uid), acc().scopeName(store, s.scope)]);
  await mail(store, [h.uid, s.nominatedBy || '', h.startedBy].filter(x => x !== uid), `${who} took over ${where}`,
             `<b>${esc(who)}</b> accepted and is now the Accountable Owner of <b>${esc(where)}</b>.`);
  await settle(store, id);
  return packOf(store, await handoverFor(store, id));
}

export async function decline(store: Store, uid: string, id: string, body: any) {
  const h = await handoverFor(store, id);
  const b = fromWire(body || {});
  const i = scopeIn(h, b.scope);
  const s = h.scopes[i];
  if (s.successor !== uid || s.acceptedAt) { throw new AccessError(403, 'Only the named successor declines, before accepting'); }
  const note = String(b.note || '').slice(0, 500);
  await store.records.update('handovers', id, cur => ({ scopes: cur.scopes.map((x: any, j: number) => j === i
    ? { ...x, successor: null, declinedBy: uid, declinedAt: new Date(), declineNote: note } : x) }));
  const [who, where] = await Promise.all([nameOf(store, uid), acc().scopeName(store, s.scope)]);
  await mail(store, [h.uid, s.nominatedBy || '', h.startedBy], `${who} declined to take over ${where}`,
             `<b>${esc(who)}</b> declined to take over <b>${esc(where)}</b>${note ? `: “${esc(note)}”` : ''}. Name someone else.`);
  return { ok: true };
}

export async function cancel(store: Store, uid: string, id: string) {
  const h = await handoverFor(store, id);
  if (!OPEN.includes(h.status)) { throw new AccessError(409, `The handover is ${h.status}`); }
  if (h.uid !== uid && !(await managesAccess(store, uid, h.orgId))) { throw new AccessError(403, 'Those who manage access cancel a handover'); }
  await store.records.update('handovers', id, () => ({ status: 'cancelled', cancelledBy: uid, cancelledAt: new Date() }));
  return { ok: true };
}

/** Scopes handed to me to accept; my own handovers under way. */
export async function mine(store: Store, uid: string) {
  const all = (await store.records.list('handovers', {})).filter(h => OPEN.includes(h.status));
  const toAccept: any[] = [];
  for (const h of all) {
    for (const s of (h.scopes || []).filter((x: any) => x.successor === uid && !x.acceptedAt)) {
      toAccept.push({ handoverId: h.id, orgId: h.orgId, from: await nameOf(store, h.uid), scope: s.scope, scopeName: await acc().scopeName(store, s.scope), leaveOn: h.leaveOn || null });
    }
  }
  const own = await Promise.all(all.filter(h => h.uid === uid).map(h => packOf(store, h)));
  return { toAccept, own };
}

/**
 * Where a handover stands: the person's current accountabilities brought in (one added meanwhile), a scope someone
 * else was named for meanwhile settled; when every scope is taken over, a move is done, and a leaver leaves on their
 * day; a leaver whose day has come with scopes still waiting is held (keeps access) and the administrators are told.
 */
export async function settle(store: Store, id: string): Promise<void> {
  let h = await store.records.get('handovers', id);
  if (!h || !OPEN.includes(h.status)) { return; }
  const now = await accountableScopes(store, h.orgId, h.uid);
  const scopes = (h.scopes || []).map((s: any) => s.acceptedAt || now.some(r => sameScope(r.scope, s.scope)) ? s : { ...s, settled: true });
  for (const r of now) {
    if (!scopes.some((s: any) => sameScope(s.scope, r.scope))) { scopes.push({ scope: r.scope, accountabilityId: r.id, successor: null }); }
  }
  await store.records.update('handovers', id, () => ({ scopes }));
  h = { ...h, scopes };
  const waiting = scopes.filter((s: any) => !s.acceptedAt && !s.settled);
  if (h.kind === 'moving') {
    if (!waiting.length && scopes.length) { await store.records.update('handovers', id, () => ({ status: 'done', doneAt: new Date() })); }
    return;
  }
  const due = (time(h.leaveOn) || Infinity) <= Date.now();
  if (!due) { return; }
  if (waiting.length) {
    if (h.status !== 'held') {
      await store.records.update('handovers', id, () => ({ status: 'held', heldSince: new Date() }));
      const who = await nameOf(store, h.uid);
      await mail(store, [h.uid, ...(await adminsOf(store, h.orgId))], `${who}'s leaving is held until their successors accept`,
                 `<b>${esc(who)}</b>'s leaving day has come, but ${waiting.length} scope${waiting.length === 1 ? '' : 's'} they are Accountable Owner of `
                 + `${waiting.length === 1 ? 'has' : 'have'} no successor who has accepted. They keep their access until then.${appUrl() ? `<br><br><a href="${appUrl()}/dashboard/organisation">See the handover</a>` : ''}`);
    }
    return;
  }
  try {
    const { endMembership } = require('../identity/teams');
    await endMembership(store, h.startedBy, h.orgId, h.uid);
  } catch (e: any) {
    // e.g. the organisation's last administrator: held, with the reason
    await store.records.update('handovers', id, () => ({ status: 'held', heldSince: h!.heldSince || new Date(), heldBecause: e?.message || String(e) }));
    return;
  }
  await acc().sync(store, h.orgId, h.startedBy);
  await store.records.update('users', h.uid, cur => cur.domain === h!.orgId ? { domain: null, isDomainOwner: false } : null);
  await afterExit(store, h.orgId, h.uid, h.startedBy);
  await store.records.update('handovers', id, () => ({ status: 'done', doneAt: new Date() }));
}

/** Every handover under way (the API server does this every few minutes: leaving days come by themselves). */
export async function settleAll(store: Store): Promise<void> {
  for (const h of (await store.records.list('handovers', {})).filter(x => OPEN.includes(x.status))) {
    await settle(store, h.id).catch(e => console.warn('handover', h.id, e?.message || e));
  }
}

/**
 * After someone's membership ended (planned or not): their T3 signatures on reports not yet sealed removed (signed
 * afresh by someone else); deputy slots they held that they no longer reach flagged empty; scopes handed to them and
 * not accepted waiting again; their sign-in sessions ended when no organisation is left.
 */
export async function afterExit(store: Store, orgId: string, uid: string, by: string | null): Promise<void> {
  forget(`memberships:${uid}`, `grants:${uid}`);
  const who = await nameOf(store, uid);
  // T3 signatures on unsealed reports
  for (const p of await inspectionsOf(store, orgId)) {
    if (p.sealed && p.amendment?.status !== 'open') { continue; }
    const reports = await store.records.list('reports', { 'reportData.projectId': p.id });
    for (const r of reports) {
      const mark = (r.approver || []).find((m: any) => m.id === uid);
      if (r.sealed || !mark || mark.tier !== 'T3') { continue; }
      await store.records.update('reports', r.id, cur => ({ approver: (cur.approver || []).filter((m: any) => m.id !== uid),
                                                             reopened: [...(cur.reopened || []), { uid, name: who, at: new Date(), why: 'left the organisation', mark }] }));
    }
  }
  // deputy slots
  for (const r of (await store.records.list('accountability', {})).filter(x => !x.end && (x.deputies || []).some((d: any) => d.uid === uid))) {
    const still = (await membershipIn(r.orgId, uid)) || (await can(uid, 'view', await require('./identity').targetOf(store, r.orgId, r.scope)).catch(() => false));
    if (still) { continue; }
    await store.records.update('accountability', r.id, cur => ({ deputies: (cur.deputies || []).filter((d: any) => d.uid !== uid),
                                                                 deputyGaps: [...(cur.deputyGaps || []), { uid, name: who, at: new Date() }] }));
    const [owner, where] = await Promise.all([Promise.resolve(r.uid), acc().scopeName(store, r.scope)]);
    await mail(store, [owner], `${who} is no longer a deputy for ${where}`, `<b>${esc(who)}</b> has left and is no longer your deputy for <b>${esc(where)}</b>. Name another deputy if you need one.`);
  }
  // scopes handed to them, not accepted
  for (const h of (await store.records.list('handovers', {})).filter(x => OPEN.includes(x.status) && (x.scopes || []).some((s: any) => s.successor === uid && !s.acceptedAt))) {
    await store.records.update('handovers', h.id, cur => ({ scopes: cur.scopes.map((s: any) => s.successor === uid && !s.acceptedAt ? { ...s, successor: null, successorLeft: true } : s) }));
    await mail(store, [h.uid, h.startedBy], `${who} can't take over: they have left`, `<b>${esc(who)}</b> was named as a successor but has left. Name someone else.`);
  }
  // an unplanned exit while a handover was under way: it ends with it
  for (const h of (await store.records.list('handovers', { orgId })).filter(x => x.uid === uid && OPEN.includes(x.status))) {
    await store.records.update('handovers', h.id, () => ({ status: 'ended-early', endedAt: new Date(), endedBy: by }));
  }
  // with no organisation left, their sign-in sessions end
  const left = (await store.records.list('memberships', { uid })).filter(live);
  if (!left.length && kc.keycloakConfigured()) { await kc.endSessions(uid).catch(e => console.warn('end sessions', e?.message)); }
}

export function handoverRoutes(store: Store) {
  const orgs = Router(), items = Router(), me = Router();
  const uid = (res: any): string => res.locals.uid;
  // starting a handover (Enterprise): the commercial module's (commercial/enterprise.ts)
  orgs.get('/:orgId/handovers', handler(async (req, res) => { res.json(await list(store, uid(res), req.params.orgId)); }));
  items.get('/:id', handler(async (req, res) => { res.json(await get(store, uid(res), req.params.id)); }));
  items.put('/:id/successor', handler(async (req, res) => { res.json(await nominate(store, uid(res), req.params.id, req.body)); }));
  items.post('/:id/accept', handler(async (req, res) => { res.json(await accept(store, uid(res), req.params.id, req.body)); }));
  items.post('/:id/decline', handler(async (req, res) => { res.json(await decline(store, uid(res), req.params.id, req.body)); }));
  items.delete('/:id', handler(async (req, res) => { res.json(await cancel(store, uid(res), req.params.id)); }));
  me.get('/handovers', handler(async (req, res) => { res.json(await mine(store, uid(res))); }));
  return { orgs, items, me };
}
