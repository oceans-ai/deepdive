/**
 * Company sign-in (platform plan, identity D1; blueprint 14.7, 14.10; decisions recorded 2026-11-09): an enterprise
 * connects its own identity provider (Microsoft Entra ID, Okta, Google Workspace or any OpenID Connect provider) for
 * the email domains it has proved it owns. On the sign-in page, people with an email in those domains are sent to their
 * company's sign-in (Keycloak Organizations: identity-first, redirect when the email matches).
 *
 * Someone signing in that way for the first time, not invited, joins the organisation as an employee with no roles;
 * its administrators are told and give them roles (decided 2026-11-09). Their email must be in a verified domain.
 * With provisioning on (scim.ts, D2), only people the company's identity system provisioned join, with its roles.
 *
 * Domains are proved with a DNS TXT record (`_deepdive.<domain>` = `deepdive-verify=<token>`), or by an operator of the
 * installation (an on-premises install, or where DNS can't be reached). Public email domains are never accepted, and a
 * domain belongs to one organisation only.
 *
 *   GET    /v1/orgs/:orgId/sso                                      (administer: sso)
 *   POST   /v1/orgs/:orgId/sso/domains           { domain }         → the TXT record to add
 *   POST   /v1/orgs/:orgId/sso/domains/:domain/verify               DNS check (or { operator: true } by an operator)
 *   DELETE /v1/orgs/:orgId/sso/domains/:domain
 *   PUT    /v1/orgs/:orgId/sso/provider  { displayName, discoveryUrl, clientId, clientSecret?, enabled? }
 *   DELETE /v1/orgs/:orgId/sso/provider
 *   POST   /v1/me/sso-join                                          after signing in: joins (as above), idempotent
 *   GET    /v1/me/waiting                                           organisations where one is a member without a role
 *
 * The client secret goes to Keycloak only; the API keeps none of it.
 */
import { randomBytes } from 'crypto';
import { promises as dns } from 'dns';
import { Router } from 'express';
import { AccessError, can, forget, membershipIn } from '../access';
import { current } from '../identity/permissions';
import * as kc from '../identity/keycloak-admin';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';
import { isOperator } from './operator';
import { esc } from './email-look';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Email domains anyone can have an address at: never a company's. */
const PUBLIC = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.co.uk', 'ymail.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.de', 'mail.com', 'zoho.com', 'yandex.com', 'qq.com',
  '163.com', 'web.de', 'hey.com', 'fastmail.com', 'tutanota.com']);
const live = (x: any) => current({ start: x.start, end: x.end, status: x.status || 'active' });
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

async function orgFor(store: Store, orgId: any): Promise<Doc> {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  return org;
}

async function mayConfigure(store: Store, uid: string, orgId: string): Promise<Doc> {
  const org = await orgFor(store, orgId);
  if (!(await can(uid, 'administer', { orgId }, 'sso'))) { throw new AccessError(403, 'The organisation\'s administrators set up company sign-in'); }
  return org;
}

const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');
const publicIssuer = () => (process.env.OIDC_ISSUER || '').replace(/\/$/, '');
const idpAlias = (org: Doc) => `company-${slug(org.id)}`;
const kcAlias = (org: Doc) => `dd-${slug(org.id)}`;

function view(org: Doc) {
  const s = org.sso || {};
  const alias = s.provider ? idpAlias(org) : null;
  return {
    domains: (s.domains || []).map((d: any) => ({ name: d.name, verified: !!d.verified, verifiedAt: d.verifiedAt || null, by: d.by || null,
                                                    record: d.verified ? null : { name: `_deepdive.${d.name}`, type: 'TXT', value: `deepdive-verify=${d.token}` } })),
    provider: s.provider ? { displayName: s.provider.displayName, discoveryUrl: s.provider.discoveryUrl, clientId: s.provider.clientId, enabled: !!s.provider.enabled,
                             savedAt: s.provider.savedAt || null } : null,
    // what the company's identity provider needs to know about us
    redirectUri: alias && publicIssuer() ? `${publicIssuer()}/broker/${alias}/endpoint` : (publicIssuer() ? `${publicIssuer()}/broker/${idpAlias(org)}/endpoint` : null),
    active: !!(s.provider?.enabled && (s.domains || []).some((d: any) => d.verified) && s.kcOrgId),
    keycloak: kc.keycloakConfigured(),
  };
}

export async function get(store: Store, uid: string, orgId: string) { return view(await mayConfigure(store, uid, orgId)); }

export async function addDomain(store: Store, uid: string, orgId: string, body: any) {
  const org = await mayConfigure(store, uid, orgId);
  const domain = String(fromWire(body || {}).domain || '').trim().toLowerCase().replace(/^@/, '');
  if (!DOMAIN.test(domain)) { throw bad('A domain, like example.com'); }
  if (PUBLIC.has(domain)) { throw new AccessError(409, 'Anyone can have an address there: only a company\'s own domain'); }
  const all = await store.records.list('organisations', {});
  if (all.some(o => o.id !== orgId && (o.sso?.domains || []).some((d: any) => d.name === domain && d.verified))) {
    throw new AccessError(409, 'Another organisation has proved that domain');
  }
  if ((org.sso?.domains || []).some((d: any) => d.name === domain)) { return view(org); }
  const token = randomBytes(16).toString('hex');
  await store.records.update('organisations', orgId, cur => ({ sso: { ...(cur.sso || {}), domains: [...(cur.sso?.domains || []), { name: domain, token, verified: false, addedBy: uid, addedAt: new Date() }] } }));
  return view(await orgFor(store, orgId));
}

/** Whether the domain's TXT record carries the token. */
async function txtHas(domain: string, token: string): Promise<boolean> {
  try {
    const records = await dns.resolveTxt(`_deepdive.${domain}`);
    return records.some(r => r.join('').trim() === `deepdive-verify=${token}`);
  } catch { return false; }
}

export async function verifyDomain(store: Store, uid: string, orgId: string, domain: string, body: any) {
  const org = await mayConfigure(store, uid, orgId);
  const d = (org.sso?.domains || []).find((x: any) => x.name === domain);
  if (!d) { throw new AccessError(404, 'That domain isn\'t added'); }
  if (d.verified) { return view(org); }
  const byOperator = !!fromWire(body || {}).operator;
  if (byOperator) {
    if (!(await isOperator(store, uid))) { throw new AccessError(403, 'Only an operator of the installation confirms a domain by hand'); }
  } else if (!(await txtHas(domain, d.token))) {
    throw new AccessError(409, `The TXT record _deepdive.${domain} = deepdive-verify=${d.token} isn't there yet (DNS can take a while)`);
  }
  const all = await store.records.list('organisations', {});
  if (all.some(o => o.id !== orgId && (o.sso?.domains || []).some((x: any) => x.name === domain && x.verified))) {
    throw new AccessError(409, 'Another organisation has proved that domain');
  }
  await store.records.update('organisations', orgId, cur => ({ sso: { ...(cur.sso || {}),
    domains: (cur.sso?.domains || []).map((x: any) => x.name === domain ? { ...x, verified: true, verifiedAt: new Date(), by: byOperator ? 'operator' : 'dns', verifiedBy: uid } : x) } }));
  await pushToKeycloak(store, orgId);
  return view(await orgFor(store, orgId));
}

export async function removeDomain(store: Store, uid: string, orgId: string, domain: string) {
  await mayConfigure(store, uid, orgId);
  await store.records.update('organisations', orgId, cur => ({ sso: { ...(cur.sso || {}), domains: (cur.sso?.domains || []).filter((x: any) => x.name !== domain) } }));
  await pushToKeycloak(store, orgId);
  return view(await orgFor(store, orgId));
}

export async function setProvider(store: Store, uid: string, orgId: string, body: any) {
  const org = await mayConfigure(store, uid, orgId);
  const b = fromWire(body || {});
  const displayName = String(b.displayName || '').trim().slice(0, 100) || `${org.name || org.id} sign-in`;
  const discoveryUrl = String(b.discoveryUrl || '').trim();
  const clientId = String(b.clientId || '').trim().slice(0, 300);
  if (!/^https?:\/\/[^\s]+$/.test(discoveryUrl)) { throw bad('The provider\'s discovery address (…/.well-known/openid-configuration)'); }
  if (!clientId) { throw bad('The client ID your company gave'); }
  if (b.clientSecret !== undefined && typeof b.clientSecret !== 'string') { throw bad('The client secret'); }
  const enabled = b.enabled === undefined ? true : !!b.enabled;
  const provider = { displayName, discoveryUrl, clientId, enabled, savedBy: uid, savedAt: new Date() };
  await store.records.update('organisations', orgId, cur => ({ sso: { ...(cur.sso || {}), provider } }));
  await pushToKeycloak(store, orgId, b.clientSecret ? String(b.clientSecret).slice(0, 1000) : undefined);
  return view(await orgFor(store, orgId));
}

export async function removeProvider(store: Store, uid: string, orgId: string) {
  const org = await mayConfigure(store, uid, orgId);
  if (kc.keycloakConfigured() && org.sso?.provider) { await kc.removeIdp(idpAlias(org)); }
  await store.records.update('organisations', orgId, cur => ({ sso: { ...(cur.sso || {}), provider: null } }));
  return view(await orgFor(store, orgId));
}

/**
 * Keycloak brought in line with the organisation: its Keycloak organization with the verified domains (none: removed),
 * and the company's identity provider linked to it.
 */
async function pushToKeycloak(store: Store, orgId: string, clientSecret?: string): Promise<void> {
  if (!kc.keycloakConfigured()) { return; }
  const org = await orgFor(store, orgId);
  const s = org.sso || {};
  const domains = (s.domains || []).filter((d: any) => d.verified).map((d: any) => d.name);
  if (!domains.length) {
    if (s.provider) { await kc.removeIdp(idpAlias(org)); }
    if (s.kcOrgId) { await kc.removeOrganization(s.kcOrgId); }
    await store.records.update('organisations', orgId, cur => ({ sso: { ...(cur.sso || {}), kcOrgId: null } }));
    return;
  }
  let kcOrg: kc.KeycloakOrganization;
  try { kcOrg = await kc.ensureOrganization(kcAlias(org), org.name || org.id, domains, s.kcOrgId); } catch (e: any) { throw new AccessError(409, e.message); }
  if (kcOrg.id !== s.kcOrgId) { await store.records.update('organisations', orgId, cur => ({ sso: { ...(cur.sso || {}), kcOrgId: kcOrg.id } })); }
  if (s.provider) {
    try {
      await kc.upsertCompanyIdp({ alias: idpAlias(org), displayName: s.provider.displayName, discoveryUrl: s.provider.discoveryUrl, clientId: s.provider.clientId,
                                  clientSecret, organizationId: kcOrg.id, domain: domains[0], enabled: !!s.provider.enabled });
    } catch (e: any) { throw new AccessError(409, e.message); }
  }
}

/**
 * After signing in: someone who came in through their company's sign-in joins its organisation (an employee, no
 * roles) if they aren't a member already, their email in one of its verified domains; its administrators are told.
 */
export async function join(store: Store, caller: { uid: string; email?: string }) {
  if (!kc.keycloakConfigured()) { return { joined: [] }; }
  const [kcOrgs, providers] = await Promise.all([kc.organizationsOf(caller.uid), kc.linkedProviders(caller.uid)]);
  if (!kcOrgs.length || !providers.length) { return { joined: [] }; }
  const me = await store.records.get('users', caller.uid);
  const email = String(caller.email || me?.email || '').toLowerCase();
  const domain = email.split('@')[1] || '';
  const orgs = (await store.records.list('organisations', {})).filter(o => o.sso?.kcOrgId && kcOrgs.some(k => k.id === o.sso.kcOrgId));
  const joined: any[] = [];
  for (const org of orgs) {
    if (!providers.includes(idpAlias(org))) { continue; }                                   // came in through its sign-in
    if (!(org.sso.domains || []).some((d: any) => d.verified && d.name === domain)) { continue; }
    if (await membershipIn(org.id, caller.uid)) { continue; }
    // with provisioning on (scim.ts), only people the company's identity system provisioned join, with their groups' roles
    const { provisioned, join: scimJoin } = require('./scim');
    const prov = await provisioned(store, org.id, email);
    if (prov.on) {
      if (!prov.record) { continue; }
      await store.records.update('scim_users', prov.record.id, () => ({ uid: caller.uid }));
      await scimJoin(store, org, { ...prov.record, uid: caller.uid });
      joined.push({ orgId: org.id, name: org.name || org.id, provisioned: true });
      continue;
    }
    const id = `${org.id}--${caller.uid}`;
    const before = await store.records.get('memberships', id);
    if (before && live(before)) { continue; }
    const m = { uid: caller.uid, orgId: org.id, type: 'employee', status: 'active', start: new Date(), end: null, source: 'company-sign-in', createdAt: new Date() };
    if (before) { await store.records.update('memberships', id, () => m); } else { await store.records.create('memberships', id, m); }
    forget(`memberships:${caller.uid}`, `membership:${id}`);
    const { projectOrg } = require('../identity/teams');
    await projectOrg(store, org.id);
    if (!me?.domain) { await store.records.update('users', caller.uid, () => ({ domain: org.id })); }
    joined.push({ orgId: org.id, name: org.name || org.id });
    await tellAdmins(store, org, me?.displayName || email);
  }
  return { joined };
}

async function tellAdmins(store: Store, org: Doc, who: string) {
  const roles = (await store.records.list('functional_roles', { orgId: org.id })).filter(r => r.key === 'org-admin').map(r => r.id);
  const admins = (await store.records.list('role_grants', { orgId: org.id })).filter(g => roles.includes(g.roleId) && g.scope?.kind === 'org' && !g.end).map(g => g.uid);
  for (const u of Array.from(new Set(admins))) {
    const p = await store.records.get('users', u);
    if (!p?.email) { continue; }
    await store.records.add('mail', { to: [p.email], message: {
      subject: `${who} joined ${org.name || org.id} through company sign-in`,
      html: `<b>${esc(who)}</b> signed in through your company's sign-in and joined <b>${esc(org.name || org.id)}</b> on deepdive. They have no role yet: `
        + `give them one under Roles and people.${appUrl() ? `<br><br><a href="${appUrl()}/dashboard/organisation">Give them a role</a>` : ''}`,
    } });
  }
}

/** Organisations where the caller is a member with no current role (waiting for one). */
export async function waiting(store: Store, uid: string) {
  const ms = (await store.records.list('memberships', { uid })).filter(m => live(m) && m.type !== 'guest');
  const out: any[] = [];
  for (const m of ms) {
    const grants = (await store.records.list('role_grants', { uid })).filter(g => g.orgId === m.orgId && !g.pending && current({ start: g.start, end: g.end }));
    if (grants.length) { continue; }
    const org = await store.records.get('organisations', m.orgId);
    if (org) { out.push({ orgId: m.orgId, name: org.name || m.orgId, since: m.start, viaCompanySignIn: m.source === 'company-sign-in' }); }
  }
  return { waiting: out };
}

export function ssoRoutes(store: Store) {
  const orgs = Router(), me = Router();
  const uid = (res: any): string => res.locals.uid;
  const caller = (res: any) => res.locals.caller || { uid: res.locals.uid, email: res.locals.email };
  orgs.get('/:orgId/sso', handler(async (req, res) => { res.json(await get(store, uid(res), req.params.orgId)); }));
  orgs.delete('/:orgId/sso/domains/:domain', handler(async (req, res) => { res.json(await removeDomain(store, uid(res), req.params.orgId, req.params.domain)); }));
  // adding and proving a domain, and setting the provider (Professional), are the commercial module's (commercial/p3.ts)
  orgs.delete('/:orgId/sso/provider', handler(async (req, res) => { res.json(await removeProvider(store, uid(res), req.params.orgId)); }));
  me.post('/sso-join', handler(async (req, res) => { res.json(await join(store, caller(res))); }));
  me.get('/waiting', handler(async (req, res) => { res.json(await waiting(store, uid(res))); }));
  return { orgs, me };
}
