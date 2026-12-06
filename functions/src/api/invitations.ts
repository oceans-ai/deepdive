/**
 * Invitations (platform plan, identity B2; blueprint 14.10): someone who manages access invites a person by email to
 * the organisation, with the type of membership and the roles they'll hold (each at a scope: the organisation, a
 * site, an asset, an inspection). Only what the inviter could grant themselves (no escalation), checked again when the
 * invitation is accepted.
 *
 * A person without an account gets one set up in Keycloak (no password) and Keycloak's own email to set their password
 * and accept the terms, coming back to the invitation in the app; someone who has an account gets the platform's
 * email. Either way the link holds a one-off token (kept here only as its hash), and the invitation opens only for the
 * signed-in person with that verified email.
 *
 *   POST   /v1/orgs/:orgId/invitations { email, type?: employee | contractor | guest, grants: [{ roleId, scope }], industries? }   { id, newAccount }
 *                                        (a guest: roles below the organisation only; industries: what the inviter puts
 *                                        on their profile, from configuration/company; an asset role also puts the asset
 *                                        and its industry there)
 *   GET    /v1/orgs/:orgId/invitations          the organisation's invitations (manage access)
 *   DELETE /v1/invitations/:id                  withdrawn (its inviter, or manage access there)
 *   GET    /v1/me/invitations                   the caller's pending invitations (by their verified email)
 *   GET    /v1/invitations/by-token/:token      one, to show before accepting
 *   POST   /v1/invitations/by-token/:token/accept | decline
 *   POST   /v1/invitations/:id/accept | decline   the same, signed in as the person it is for (a pending invitation shown
 *                                        in the app)
 *
 * Organisations on grants only; the others keep today's invitations until they move.
 */
import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError, forget, resolve } from '../access';
import { allows, current, FunctionalRole, ScopeRef, whyNotGrant } from '../identity/permissions';
import { clearInviteNote, createInvitedUser, findByEmail, inviteTicket, keycloakConfigured, sendSetupEmail } from '../identity/keycloak-admin';
import { projectOrg, projectTeam } from '../identity/teams';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';
import { targetOf } from './identity';
import { emailPage } from './email-look';
import { industryOfAsset } from './setup-guide';
import { PERMISSION_INFO } from '../identity/permissions';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const DAYS = 14;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');
const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
export interface Caller { uid: string; email?: string; email_verified?: boolean; name?: string; }

async function nameOfScope(store: Store, s: ScopeRef, org: Doc): Promise<string> {
  if (s.kind === 'org') { return org.name || org.id; }
  const r = await store.records.get(s.kind === 'site' ? 'sites' : s.kind === 'asset' ? 'assets' : 'projects', s.id);
  return r?.name || r?.assetName || s.id;
}
const nameOf = (u: any, fallback = '') => u?.displayName || [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.email || fallback;

/** The grants an invitation offers, checked against what `by` may grant now (to `to`, when known). */
async function checkedGrants(store: Store, by: string, to: string, org: Doc, grants: any[], byOperator = false): Promise<any[]> {
  if (!Array.isArray(grants) || !grants.length || grants.length > 20) { throw bad('The roles to give: grants [{ roleId, scope }] (1 to 20)'); }
  const out: any[] = [];
  for (const g of grants) {
    const role = okId(g?.roleId) ? await store.records.get('functional_roles', g.roleId) : null;
    if (!role || role.orgId !== org.id) { throw new AccessError(404, 'No such role in the organisation'); }
    const scope: ScopeRef = { kind: g?.scope?.kind, id: g?.scope?.id };
    const t = await targetOf(store, org.id, scope);
    // an operator bringing in an organisation's administrator holds no grants there (checked by operator.ts instead)
    if (!byOperator) {
      const { chain, grants: mine } = await resolve(by, t);
      const why = whyNotGrant(mine, by, to, role as unknown as FunctionalRole, chain);
      if (why) { throw new AccessError(403, why); }
    }
    out.push({ roleId: role.id, roleName: role.name, scope, scopeName: await nameOfScope(store, scope, org) });
  }
  return out;
}

export async function invite(store: Store, caller: Caller, orgId: string, body: any, opts: { byOperator?: boolean } = {}) {
  const b = fromWire(body || {});
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  const email = String(b.email || '').trim().toLowerCase();
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email) || email.length > 254) { throw bad('Enter a valid email address'); }
  if (email === String(caller.email || '').toLowerCase()) { throw bad('You can\'t invite yourself'); }
  // a guest: someone joining for an inspection, an asset or a site only (a member for those roles, not the staff)
  const type = b.type === 'contractor' ? 'contractor' : b.type === 'guest' ? 'guest' : 'employee';
  const grants = await checkedGrants(store, caller.uid, '', org, b.grants, !!opts.byOperator);
  if (type === 'guest' && grants.some(g => g.scope.kind === 'org')) { throw bad('A guest has no organisation-wide roles: invite them as an employee or contractor'); }
  // an invitation already waiting for them here is replaced
  for (const old of (await store.records.list('invitations', { orgId: org.id, email })).filter(i => i.status === 'pending')) {
    await store.records.update('invitations', old.id, () => ({ status: 'replaced', endedAt: new Date() }));
  }
  const inviter = await store.records.get('users', caller.uid);
  const token = randomBytes(32).toString('base64url');
  const link = `${appUrl()}/join/${token}`;
  let newAccount = false, keycloakUserId: string | null = null;
  if (keycloakConfigured()) {
    const user = await findByEmail(email);
    if (!user) {
      keycloakUserId = await createInvitedUser(email, { invitedTo: org.name || org.id, invitedBy: nameOf(inviter, caller.email || '') });
      newAccount = true;
    } else {
      keycloakUserId = user.id;
    }
  }
  // for their profile (onboarding): the industries chosen, and for asset roles, each asset and its industry
  const known: string[] = (await store.records.get('configuration', 'company'))?.industries || [];
  const chosen = (Array.isArray(b.industries) ? b.industries : []).map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 20);
  const unknown = known.length ? chosen.filter((x: string) => !known.includes(x)) : [];
  if (unknown.length) { throw bad(`Industries to choose from: ${known.join(', ')}`); }
  const profileAssets = Array.from(new Set(grants.filter(g => g.scope.kind === 'asset').map(g => g.scope.id)));
  const assetIndustries = (await Promise.all(profileAssets.map(a => store.records.get('assets', a)))).map(industryOfAsset).filter(Boolean) as string[];
  const profileIndustries = Array.from(new Set([...chosen, ...assetIndustries]));
  const id = await store.records.add('invitations', {
    orgId: org.id, orgName: org.name || org.id, email, type, grants, status: 'pending', tokenHash: hash(token), profileIndustries, profileAssets,
    expiresAt: new Date(Date.now() + DAYS * 86400000), invitedBy: caller.uid, invitedByName: nameOf(inviter, caller.email || ''),
    newAccount, keycloakUserId, byOperator: !!opts.byOperator, createdAt: new Date(),
  });
  // a newcomer's link carries the ticket that signs them in to set up their account (Keycloak's invitation step); without
  // the shared secret, Keycloak's own set-up email instead
  const ticket = newAccount && keycloakUserId ? inviteTicket(keycloakUserId, Date.now() / 1000 + DAYS * 86400) : null;
  if (newAccount && keycloakUserId && !ticket) {
    await sendSetupEmail(keycloakUserId, link, DAYS * 86400);
  } else {
    const roles = grants.map(g => `<li>${esc(g.roleName)}${g.scope.kind === 'org' ? '' : ` on ${esc(g.scopeName)}`}</li>`).join('');
    const href = ticket ? `${link}?t=${encodeURIComponent(ticket)}` : link;
    const who = esc(nameOf(inviter, caller.email || 'A colleague')), what = esc(org.name || org.id);
    await store.records.add('mail', { to: [email], message: {
      subject: `${nameOf(inviter, 'A colleague')} invited you to ${org.name || org.id} on deepdive`,
      html: emailPage({ title: `Join ${what} on deepdive`,
        body: `<p style="margin:0 0 10px;"><b>${who}</b> invited you to <b>${what}</b> on deepdive, as:</p><ul style="margin:0 0 6px;padding-left:20px;">${roles}</ul>`
        + (ticket ? '<p style="margin:0;">Set up your account (a password, the terms of use, your name), then accept the invitation.</p>'
                  : `<p style="margin:0;">Sign in with this email address (${esc(email)}) to accept it.</p>`),
        button: ticket ? 'Set up your account' : 'Open the invitation', href, small: `The link works for ${DAYS} days.` }),
    } });
  }
  return { id, newAccount };
}

async function byToken(store: Store, caller: Caller, token: string): Promise<Doc> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) { throw new AccessError(404, 'This invitation link isn\'t valid'); }
  const inv = (await store.records.list('invitations', { tokenHash: hash(token) }))[0];
  if (!inv) { throw new AccessError(404, 'This invitation link isn\'t valid'); }
  return forCaller(inv, caller);
}

/** By its id, for the signed-in person it is for (their verified email proves it as the link's token does). */
async function byId(store: Store, caller: Caller, id: string): Promise<Doc> {
  const inv = okId(id) ? await store.records.get('invitations', id) : null;
  if (!inv || String(caller.email || '').toLowerCase() !== inv.email) { throw new AccessError(404, 'Invitation not found'); }
  return forCaller(inv, caller);
}

function forCaller(inv: Doc, caller: Caller): Doc {
  if (String(caller.email || '').toLowerCase() !== inv.email) { throw new AccessError(403, `This invitation is for ${inv.email}: sign in with that email address`); }
  if (!caller.email_verified && process.env.API_LOCAL_EMAILS_VERIFIED !== 'true') { throw new AccessError(403, 'Verify your email address first'); }
  return inv;
}

const shown = (i: Doc) => ({
  id: i.id, orgId: i.orgId, orgName: i.orgName, email: i.email, type: i.type, status: i.status,
  expired: i.status === 'pending' && !current({ end: i.expiresAt }),
  grants: (i.grants || []).map((g: any) => ({ roleName: g.roleName, scope: g.scope, scopeName: g.scopeName })),
  invitedByName: i.invitedByName, createdAt: i.createdAt, expiresAt: i.expiresAt,
});

export async function showInvitation(store: Store, caller: Caller, token: string) { return shown(await byToken(store, caller, token)); }

export async function myInvitations(store: Store, caller: Caller) {
  const email = String(caller.email || '').toLowerCase();
  if (!email || (!caller.email_verified && process.env.API_LOCAL_EMAILS_VERIFIED !== 'true')) { return { invitations: [] }; }
  return { invitations: (await store.records.list('invitations', { email })).filter(i => i.status === 'pending' && current({ end: i.expiresAt })).map(shown) };
}

/** The Team tab's entries for an invitation (inspections.ts invite): gone once it is answered or withdrawn. */
async function unlist(store: Store, invitationId: string) {
  for (const p of await store.records.list('prospective_members', { invitationId })) { await store.records.remove('prospective_members', p.id); }
}

export async function respond(store: Store, caller: Caller, token: string, accept: boolean, opts: { byId?: boolean } = {}) {
  const inv = opts.byId ? await byId(store, caller, token) : await byToken(store, caller, token);
  if (inv.status !== 'pending') { throw new AccessError(409, `This invitation was ${inv.status} already`); }
  if (!current({ end: inv.expiresAt })) { throw new AccessError(410, 'This invitation has expired: ask for a new one'); }
  if (!accept) {
    await store.records.update('invitations', inv.id, () => ({ status: 'declined', uid: caller.uid, endedAt: new Date() }));
    await unlist(store, inv.id);
    return { ok: true };
  }
  const org = await store.records.get('organisations', inv.orgId);
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  // what the inviter may still grant (to this person, now known): a role they can't give any more is left out
  const given: any[] = [], skipped: string[] = [];
  for (const g of inv.grants || []) {
    try {
      if (inv.byOperator && !(await store.records.get('operators', inv.invitedBy))) { throw new Error('no longer an operator'); }
      given.push((await checkedGrants(store, inv.invitedBy, caller.uid, org, [g], !!inv.byOperator))[0]);
    } catch { skipped.push(g.roleName); }
  }
  if (!given.length) { throw new AccessError(409, 'Whoever invited you can\'t give these roles any more: ask them again'); }
  // their membership: made, or an earlier one (a guest's, an ended one) taken up again as this type
  const mid = `${inv.orgId}--${caller.uid}`.replace(/[^A-Za-z0-9._@-]/g, '_').slice(0, 200);
  const was = await store.records.get('memberships', mid);
  if (was) {
    await store.records.update('memberships', mid, () => ({ type: inv.type, status: 'active', end: null, ...(current({ start: was.start, end: was.end, status: was.status || 'active' }) ? {} : { start: new Date() }) }));
  } else {
    await store.records.create('memberships', mid, { uid: caller.uid, orgId: inv.orgId, type: inv.type, status: 'active', start: new Date(), end: null,
                                                     invitationId: inv.id, createdAt: new Date() });
  }
  for (const g of given) {
    await store.records.add('role_grants', { uid: caller.uid, orgId: inv.orgId, membershipId: mid, roleId: g.roleId, scope: g.scope, engagementId: null,
                                             start: new Date(), end: null, grantedBy: inv.invitedBy, invitationId: inv.id, createdAt: new Date() });
  }
  forget(`memberships:${caller.uid}`, `grants:${caller.uid}`, `membership:${mid}`);
  await projectOrg(store, inv.orgId);
  for (const g of given.filter(x => x.scope.kind === 'inspection')) { await projectTeam(store, g.scope.id); }
  // their profile, and their home organisation when they have none (staff, not contractors)
  const profile = await store.records.get('users', caller.uid);
  if (!profile) {
    await store.records.create('users', caller.uid, { email: inv.email, displayName: caller.name || '', ...(inv.type === 'employee' ? { domain: inv.orgId } : {}),
                                                      createdAt: new Date() }).catch(() => null);
  } else if (!profile.domain && inv.type === 'employee') {
    await store.records.update('users', caller.uid, () => ({ domain: inv.orgId }));
  }
  // the first tour of the app, for someone who hasn't had it (onboarding O3; frontend shared/tour.component.ts)
  await store.records.update('users', caller.uid, cur => cur.tourSeenAt ? null : { tour: 'pending' }).catch(() => null);
  // what the invitation puts on their profile: the industries the inviter chose (from the organisation's page), or an
  // asset's own industry and the asset itself (from the asset's page); never the whole organisation's
  const addIndustries: string[] = inv.profileIndustries || [], addAssets: string[] = (inv.profileAssets || []).filter((a: string) => given.some(g => g.scope.kind === 'asset' && g.scope.id === a));
  if (addIndustries.length || addAssets.length) {
    await store.records.update('users', caller.uid, cur => ({
      industries: Array.from(new Set([...(cur.industries || []), ...addIndustries])),
      assets: Array.from(new Set([...(cur.assets || []), ...addAssets])),
    })).catch(() => null);
  }
  await welcome(store, inv, org, given, caller).catch(e => console.warn('welcome email not queued', e?.message));
  await store.records.update('invitations', inv.id, () => ({ status: 'accepted', uid: caller.uid, endedAt: new Date(), skipped }));
  await unlist(store, inv.id);
  if (keycloakConfigured() && inv.keycloakUserId) { await clearInviteNote(inv.keycloakUserId).catch(e => console.warn('invitation note left on the account', e?.message)); }
  return { ok: true, orgId: inv.orgId, skipped };
}

/**
 * The welcome email once someone has joined (onboarding O3): the roles they hold and what each lets them do, who
 * invited them, and where to start, from what the roles allow.
 */
async function welcome(store: Store, inv: Doc, org: Doc, given: any[], caller: Caller) {
  const roles = (await Promise.all(given.map(g => store.records.get('functional_roles', g.roleId)))).filter(Boolean) as Doc[];
  const perms = new Set<string>(roles.flatMap(r => r.permissions || []));
  const roleList = given.map(g => {
    const r = roles.find(x => x.id === g.roleId);
    const can = (r?.permissions || []).map((k: string) => (PERMISSION_INFO as any)[k]?.label).filter(Boolean).join(', ').toLowerCase();
    return `<li><b>${esc(g.roleName || r?.name)}</b>${g.scope.kind === 'org' ? '' : ` on ${esc(g.scopeName)}`}${can ? `: ${esc(can)}` : ''}</li>`;
  }).join('');
  const start: string[] = [];
  if (perms.has('approve')) { start.push('Reports waiting for your signature are at the top of Home.'); }
  if (perms.has('contribute')) { start.push('Your inspections are on Home: open one to upload captures and mark findings in Review.'); }
  else if (perms.has('review')) { start.push('Open an inspection from Home to check its findings in Review.'); }
  if (perms.has('view') && !perms.has('contribute')) { start.push('Home shows the assets you can see and their condition.'); }
  if (perms.has('manage-access') || perms.has('administer')) { start.push('Admin, in the top bar, has the organisation\'s people, standards and equipment.'); }
  start.push('A short tour shows you around when you first open deepdive. For help on any screen, open ? › Help on this screen, or press F1.');
  const inviter = await store.records.get('users', inv.invitedBy);
  const who = inv.byOperator ? 'This installation\'s operator' : esc(inv.invitedByName || 'A colleague');
  const contact = !inv.byOperator && inviter?.email ? ` Questions? Ask ${who} (<a href="mailto:${esc(inviter.email)}" style="color:#4F20F9;">${esc(inviter.email)}</a>).` : '';
  const what = esc(org.name || org.id);
  await store.records.add('mail', { to: [inv.email], purpose: 'welcome', message: {
    subject: `Welcome to ${org.name || org.id} on deepdive`,
    html: emailPage({ title: `Welcome to ${what}`,
      body: `<p style="margin:0 0 10px;">${who} added you to <b>${what}</b>${caller.name ? `, ${esc(caller.name)}` : ''}. You are:</p>`
        + `<ul style="margin:0 0 14px;padding-left:20px;">${roleList}</ul>`
        + `<p style="margin:0 0 6px;"><b>Where to start</b></p><ul style="margin:0;padding-left:20px;">${start.map(x => `<li>${x}</li>`).join('')}</ul>`,
      button: 'Open deepdive', href: `${appUrl()}/dashboard/home`,
      small: `You'll get emails like this one for invitations, mentions and sign-offs.${contact}` }),
  } });
}

export async function listInvitations(store: Store, caller: Caller, orgId: string) {
  if (!okId(orgId)) { throw bad('Which organisation'); }
  const { chain, grants } = await resolve(caller.uid, { orgId });
  if (!allows(grants, 'manage-access', chain)) { throw new AccessError(403, 'Only people who manage access see its invitations'); }
  return { invitations: (await store.records.list('invitations', { orgId })).map(shown) };
}

export async function withdraw(store: Store, caller: Caller, id: string) {
  const inv = okId(id) ? await store.records.get('invitations', id) : null;
  if (!inv) { throw new AccessError(404, 'Not found'); }
  if (inv.invitedBy !== caller.uid) {
    const { chain, grants } = await resolve(caller.uid, { orgId: inv.orgId });
    if (!allows(grants, 'manage-access', chain)) { throw new AccessError(403, 'Only its inviter, or people who manage access, withdraw it'); }
  }
  if (inv.status === 'pending') { await store.records.update('invitations', id, () => ({ status: 'withdrawn', endedAt: new Date(), endedBy: caller.uid })); }
  await unlist(store, id);
  return { ok: true };
}

export function invitationRoutes(store: Store) {
  const orgs = Router(), invitations = Router(), me = Router();
  const caller = (res: any): Caller => res.locals.caller || { uid: res.locals.uid };
  orgs.post('/:orgId/invitations', handler(async (req, res) => { res.status(201).json(await invite(store, caller(res), req.params.orgId, req.body)); }));
  orgs.get('/:orgId/invitations', handler(async (req, res) => { res.json(await listInvitations(store, caller(res), req.params.orgId)); }));
  invitations.get('/by-token/:token', handler(async (req, res) => { res.json(await showInvitation(store, caller(res), req.params.token)); }));
  invitations.post('/by-token/:token/accept', handler(async (req, res) => { res.json(await respond(store, caller(res), req.params.token, true)); }));
  invitations.post('/by-token/:token/decline', handler(async (req, res) => { res.json(await respond(store, caller(res), req.params.token, false)); }));
  invitations.post('/:id/accept', handler(async (req, res) => { res.json(await respond(store, caller(res), req.params.id, true, { byId: true })); }));
  invitations.post('/:id/decline', handler(async (req, res) => { res.json(await respond(store, caller(res), req.params.id, false, { byId: true })); }));
  invitations.delete('/:id', handler(async (req, res) => { res.json(await withdraw(store, caller(res), req.params.id)); }));
  me.get('/invitations', handler(async (req, res) => { res.json(await myInvitations(store, caller(res))); }));
  return { orgs, invitations, me };
}
