/**
 * Running an installation (platform plan, identity B1; blueprint 14.4 and 14.10): its operators, the first run, and
 * the organisations it holds. Whoever installs a copy (Oceans AI for the hosted service; a customer on their own
 * servers or cloud) becomes its first operator. Operators run the installation: they set organisations up and bring
 * in each one's first administrator; they are nobody's members and hold no grants, so they see no organisation's
 * data (emergency access, time-limited and recorded, comes with the ledger).
 *
 *   GET  /v1/setup                    { needed }: whether the installation has no operator yet (no sign-in)
 *   POST /v1/setup                    { code, email, name?, organisation?: { name, kind } }   (no sign-in; once)
 *        the setup code (SETUP_CODE, or printed in the API's log at start when it isn't set) proves the installer;
 *        they become the first operator, and with `organisation`, also its first administrator (a single-company
 *        installation). { ticket }: their sign-in to set up their account (as an invited newcomer's)
 *   POST /v1/setup/check              { code }   the installation check (api/install-checks.ts), before setting up
 *   POST /v1/setup  { code, email, name?, organisation?: { name, kind, packs? }, support?: { email, name?, url? }, edition? }
 *                                     the first run: its operator, their organisation with its packs, the support contact, the edition
 *   POST /v1/setup/test-mail          { code, to }   a test email; POST /v1/setup/test-mail/:id { code }: its state
 *   POST /v1/setup/mail/read          { code }   the mail server in use (no password) and the providers offered
 *   POST /v1/setup/mail/test          { code, to, ...settings? }   a test email now, through these settings (else the ones in use)
 *   PUT  /v1/setup/mail               { code, provider, host, port, security, user, password?, fromAddress, fromName }   saved
 *                                     (mail-settings.ts), sign-in's (Keycloak's) set the same
 *   GET  /v1/operator/me              { operator, edition }: anyone signed in (the edition: community, professional, enterprise)
 *   GET  /v1/operator/checks          the installation check, and the edition, for its operators
 *   PUT  /v1/operator/edition         { level: 'community' | 'professional' | 'enterprise' }   the installation's edition (a plain
 *                                     switch for now; licence keys come with the editions plan); who and when recorded
 *   POST /v1/operator/test-mail       { to }; GET /v1/operator/test-mail/:id: its state
 *   GET|PUT|DELETE /v1/operator/mail, POST /v1/operator/mail/test   the same for operators (DELETE: back to the installer's)
 *   GET /v1/operator/samples, POST|DELETE /v1/operator/samples/:key   the made-up sample organisations, one per industry
 *                                     (oil-gas, renewables): their states, one added (queued work), removed
 *   GET  /v1/operator/orgs            the organisations: names, kinds, how many members and administrators
 *   POST /v1/operator/orgs            { name, kind: enterprise | vendor, adminEmail }   a new organisation on grants, its
 *                                     first administrator invited
 *   POST /v1/operator/orgs/:orgId/admin { email }   an administrator invited, only while it has none
 *   /v1/operator/processing/...      the work queue across everyone, the runners and the limits (work/processing.ts)
 */
import { randomBytes, timingSafeEqual } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { current } from '../identity/permissions';
import { createInvitedUser, findByEmail, inviteTicket, keycloakConfigured } from '../identity/keycloak-admin';
import { allRoles, projectOrg, roleIdOf } from '../identity/teams';
import { Store } from './store';
import { forgetLimits } from '../rate-limits';
import { handler } from './http';
import { invite } from './invitations';
import { DEFAULT_PLAN, slug } from './orgs';
import { setPacks } from './packs';
import { PACK_LIST, PACK_OF } from '../packs';
import { saveSupport } from './my-account';
import { edition, editionTier, ensureEdition, runChecks, sendTestMail, testMailState } from './install-checks';
import { MAIL_PROVIDERS, mailSettings, resetMail, saveMail, settingsFrom, shown, testSend } from '../mail-settings';

const bad = (m: string) => new AccessError(400, m);
const K = (k: string) => k as any;
const okEmail = (e: any) => typeof e === 'string' && e.length <= 254 && /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(e);
const text = (v: any, n = 300) => (typeof v === 'string' ? v : '').trim().slice(0, n);

/** The mail server's routes, for /setup (with its code) and the Operator page (mail-settings.ts). */
async function mailForm(store: Store, b: any) {
  try { return await settingsFrom(store, b); } catch (e: any) { throw bad(e?.message || 'Check the mail server\'s settings'); }
}
async function mailTest(store: Store, b: any) {
  const to = String(b?.to || '').trim().toLowerCase();
  if (!okEmail(to)) { throw bad('Enter a valid email address to send the test to'); }
  const s = b?.host ? await mailForm(store, b) : await mailSettings(store, true);
  if (!s.host) { throw bad('No mail server set yet'); }
  return testSend(s, to);
}
const mailView = async (store: Store) => ({ mail: shown(await mailSettings(store, true)), providers: MAIL_PROVIDERS });

export async function isOperator(store: Store, uid: string): Promise<boolean> {
  return !!uid && !!(await store.records.get('operators', uid));
}

export async function requireOperator(store: Store, uid: string) {
  if (!(await isOperator(store, uid))) { throw new AccessError(403, 'Only this installation\'s operators'); }
}

/** Someone made an organisation's first administrator, who works in it too: an employee's membership, the Organisation
 *  Admin and Inspector roles across it, it as their home organisation (first-run setup, an organisation made from the
 *  welcome page: orgs.ts createOrg). */
export async function firstAdministrator(store: Store, orgId: string, uid: string, by: string): Promise<void> {
  const now = new Date();
  const mid = `${orgId}--${uid}`.replace(/[^A-Za-z0-9._@-]/g, '_');
  await store.records.create('memberships', mid, { uid, orgId, type: 'employee', status: 'active', start: now, end: null, createdAt: now });
  for (const key of ['org-admin', 'inspector']) {
    await store.records.add('role_grants', { uid, orgId, membershipId: mid, roleId: roleIdOf(orgId, key), scope: { kind: 'org', id: orgId },
                                             engagementId: null, start: now, end: null, grantedBy: by, createdAt: now });
  }
  await store.records.update('users', uid, () => ({ domain: orgId }));
  await projectOrg(store, orgId);
}

/** A new organisation on grants, with the default roles (and its allowance and usage, as today's organisations). */
export async function newGrantOrg(store: Store, name: string, kind: 'enterprise' | 'vendor', by: string, opts: { sample?: boolean, first?: boolean } = {}): Promise<string> {
  if (!opts.sample && !opts.first) { await require('../features').requireRoomForOrganisation(store); }   // one organisation below Enterprise (features.ts)
  let id = slug(name);
  while (await store.records.get('organisations', id)) { id = `${slug(name)}-${Math.random().toString(36).slice(2, 6)}`; }
  const now = new Date();
  await store.records.create('organisations', id, {
    name, kind, accessModel: 'grants', deploymentMode: kind === 'vendor' ? 'service-provider' : 'asset-owner', industryPreset: 'generic',
    industryPresets: ['generic'], packs: ['generic'], domains: [], roles: {}, clientAccess: {}, people: {}, memberIds: [], createdBy: by, createdAt: now,
    signingNeedsQualification: true,     // new organisations: signing needs a verified qualification (C4)
    setupGuide: { status: 'open', completed: [] },   // its owner's guided setup (api/setup-guide.ts)
  });
  for (const r of allRoles()) {
    await store.records.create('functional_roles', roleIdOf(id, r.key!), { ...r, orgId: id, version: 1, pack: 'generic', createdAt: now });
  }
  const plan = (await store.records.get('configuration', 'plans'))?.default || DEFAULT_PLAN;
  await store.records.transaction(async tx => {
    tx.set('domain_control', id, plan, { merge: true });
    tx.set(K('domain-users'), id, { usedStorage: 0, projects: 0, assets: 0, invitedUsers: 0 }, { merge: true });
  });
  return id;
}

async function adminsOf(store: Store, orgId: string): Promise<number> {
  return (await store.records.list('role_grants', { orgId }))
    .filter(g => g.roleId === roleIdOf(orgId, 'org-admin') && g.scope?.kind === 'org' && current({ start: g.start, end: g.end })).length;
}

// ---------- the first run

let setupCode = '';

/** The setup code: SETUP_CODE, else one made now and printed (only while the installation has no operator). */
export async function announceSetup(store: Store): Promise<void> {
  if ((await store.records.list('operators')).length) { return; }
  setupCode = (process.env.SETUP_CODE || '').trim();
  if (!setupCode) {
    setupCode = randomBytes(9).toString('base64url');
    console.log(`First run: open ${(process.env.APP_URL || '').replace(/\/$/, '')}/setup and enter the setup code ${setupCode}`);
  }
}

export async function setupNeeded(store: Store) {
  const needed = !(await store.records.list('operators')).length;
  // the industry packs to choose from for the first organisation (packs.ts)
  return needed ? { needed, packs: PACK_LIST.map(p => ({ key: p.key, name: p.name, summary: p.summary })) } : { needed };
}

/** Only before the installation has an operator, and only with its setup code. */
async function requireSetupCode(store: Store, b: any) {
  if ((await store.records.list('operators')).length) { throw new AccessError(409, 'This installation is set up already: sign in'); }
  const code = String(b?.code || '');
  if (!setupCode) { await announceSetup(store); }
  if (!setupCode || code.length !== setupCode.length || !timingSafeEqual(Buffer.from(code), Buffer.from(setupCode))) {
    throw new AccessError(403, 'That isn\'t the setup code');
  }
}

export async function setUp(store: Store, b: any) {
  await requireSetupCode(store, b);
  const email = String(b?.email || '').trim().toLowerCase();
  if (!okEmail(email)) { throw bad('Enter a valid email address'); }
  if (!keycloakConfigured()) { throw new AccessError(501, 'Sign-in (Keycloak) isn\'t set up for this installation'); }
  const name = text(b?.name, 200);
  if (b?.support?.email) { require('./my-account').supportFrom(b.support); }   // checked before anything is made
  const community = require('./legal').acceptedOceans('community', b?.acceptCommunityTerms, 'setup');
  const existing = await findByEmail(email);
  const uid = existing ? existing.id : await createInvitedUser(email, { invitedTo: 'this deepdive installation', invitedBy: 'its setup' });
  const now = new Date();
  await store.records.create('operators', uid, { uid, email, name, createdAt: now, createdBy: 'setup' });
  if (!(await store.records.get('users', uid))) { await store.records.create('users', uid, { email, displayName: name, createdAt: now }); }
  let orgId: string | null = null;
  if (b?.organisation) {
    const orgName = text(b.organisation.name, 200);
    if (!orgName) { throw bad('The organisation\'s name'); }
    // the first run's organisation: setup runs once, before there are operators, so it is never over the limit
    orgId = await newGrantOrg(store, orgName, b.organisation.kind === 'vendor' ? 'vendor' : 'enterprise', uid, { first: true });
    // a single-company installation: the installer is also the organisation's first administrator (and works in it)
    await firstAdministrator(store, orgId, uid, 'setup');
    // its industry packs (Admin › Industry packs later): the profiles, roles' names and words they bring
    const packs = Array.isArray(b.organisation.packs) ? b.organisation.packs.map(String).filter((k: string) => PACK_OF.has(k)) : [];
    if (packs.length) { await setPacks(store, uid, orgId, { packs }); }
  }
  await ensureEdition(store, uid);
  // made-up sample organisations to explore, when asked for (sample/sample-org.ts: queued; failing doesn't stop the setup):
  // those named, else those of the industries chosen for the organisation (else Oil & gas)
  if (b?.sample === true || Array.isArray(b?.samples)) {
    const s = require('../sample/sample-org');
    const keys: string[] = Array.isArray(b?.samples) ? b.samples.map(String).filter((k: string) => s.SAMPLES.some((x: any) => x.key === k))
      : s.samplesFor(Array.isArray(b?.organisation?.packs) && b.organisation.packs.length ? b.organisation.packs.map(String) : ['process']);
    for (const k of keys) { await s.addSample(store, uid, k).catch((e: any) => console.warn('sample organisation:', k, e?.message || e)); }
  }
  // the installation's support contact (Operator › Installation later; organisations may set their own)
  if (b?.support?.email) { await saveSupport(store, uid, b.support); }
  // its licence, when one was given (Professional, Enterprise); without one it runs Community (licence.ts)
  if (typeof b?.licence === 'string' && b.licence.trim()) {
    const accepted = require('./legal').acceptedOceans('licence', b?.acceptLicenceTerms, uid);
    await require('../licence').setLicence(store, uid, b.licence).catch((e: any) => { throw bad(e.message); });
    await recordOceansTerms(store, accepted);
    forgetLimits(); require('../ip-allow').forgetIpAllow();
  }
  // Oceans.ai's Community terms, accepted by the installer for the organisation that runs it (legal.ts; the user's decision,
  // 2026-12-02): checked before anything is made (below), recorded here. The installation's own terms for its users are
  // the operator's to publish (Operator › Terms and privacy).
  await recordOceansTerms(store, { ...community, by: uid });
  // "Keep me informed" (optional, ticked in the setup wizard): this installation's id and the email given go to Oceans.ai
  // for news of updates; never anything else, and setting up doesn't wait on it
  if (b?.keepInformed === true) { keepInformed(store, email).catch(() => null); }
  setupCode = '';
  // a newly set-up account signs in with its ticket (terms, password, name); one that has a password signs in as usual
  const ticket = existing ? null : inviteTicket(uid, Date.now() / 1000 + 3600);
  return { ticket, orgId, returnTo: orgId ? '/dashboard' : '/operator' };
}

/** Oceans.ai's download service (registry/src/index.js): "Keep me informed". */
const getUrl = () => (process.env.DEEPDIVE_GET_URL || 'https://get.oceansai.tech').replace(/\/$/, '');
const versionOf = (): string => { try { return require('../version').platformVersion(); } catch { return ''; } };

async function keepInformed(store: Store, email: string) {
  const { installationId, licenceState } = require('../licence');
  await require('axios').post(`${getUrl()}/register`, { installation: await installationId(store), email, version: versionOf(),
                                                       edition: (await licenceState(store)).tier }, { timeout: 10000, maxRedirects: 0 });
}

/** Oceans.ai's terms an operator accepted on this installation (installation/oceans-terms: the latest of each, and
 *  every acceptance): the Community terms, the licence's. ./deepdive upgrade reads it. */
export async function recordOceansTerms(store: Store, a: { which: string, version: number, by: string, at: string }) {
  await store.records.create('installation', 'oceans-terms', { [a.which]: a, history: [a] })
    .catch(() => store.records.update('installation', 'oceans-terms', (cur: any) => ({ [a.which]: a, history: [...(cur?.history || []), a].slice(-100) })));
}

// ---------- operators' own

export async function listOrgs(store: Store, uid: string) {
  await requireOperator(store, uid);
  const all = (await store.records.list('organisations')).filter((o: any) => !o.deleted);
  // the organisations that run here and the samples; a provider's clients (each on grants has an organisation it
  // manages behind it) are theirs, looked after in Admin › Clients and sites: a count on the provider's row
  const clients = new Map<string, number>();
  all.filter((o: any) => o.managedBy).forEach((o: any) => clients.set(o.managedBy, (clients.get(o.managedBy) || 0) + 1));
  const orgs = all.filter((o: any) => !o.managedBy);
  const out: any[] = [];
  for (const o of orgs) {
    out.push({ id: o.id, name: o.name || o.id, kind: o.kind || null, onGrants: true, managedBy: null,
               sample: o.sample || null, clients: clients.get(o.id) || 0,
               members: (o.memberIds || []).length, admins: await adminsOf(store, o.id), createdAt: o.createdAt || null });
  }
  return { organisations: out.sort((a, b) => String(a.name).localeCompare(b.name)) };
}

export async function createOrgAsOperator(store: Store, caller: any, b: any) {
  await requireOperator(store, caller.uid);
  const name = text(b?.name, 200);
  if (!name) { throw bad('A name'); }
  const email = String(b?.adminEmail || '').trim().toLowerCase();
  if (!okEmail(email)) { throw bad('The first administrator\'s email'); }
  const orgId = await newGrantOrg(store, name, b?.kind === 'vendor' ? 'vendor' : 'enterprise', caller.uid);
  const made = await inviteFirstAdmin(store, caller, orgId, email);
  return { orgId, invitationId: made.id, newAccount: made.newAccount };
}

/**
 * An operator's invitation of an administrator into an organisation that has none is in the audit log; the other
 * operators are told too, so no operator makes themselves an organisation's administrator unseen (security review T11).
 */
async function tellOperators(store: Store, uid: string, orgId: string, email: string) {
  const { esc } = require('./email-look');
  const [org, me] = await Promise.all([store.records.get('organisations', orgId), store.records.get('users', uid)]);
  const others = (await store.records.list('operators')).map(o => o.id).filter(id => id !== uid);
  const who = me?.displayName || me?.email || 'An operator';
  for (const id of others) {
    const u = await store.records.get('users', id);
    if (!u?.email) { continue; }
    await store.records.add('mail', { to: [u.email], message: {
      subject: `${who} invited an administrator into ${org?.name || orgId}`,
      html: `<b>${esc(who)}</b>, an operator of this installation, invited <b>${esc(email)}</b> as the administrator of <b>${esc(org?.name || orgId)}</b>, `
        + 'which had none. It is in the audit log. If nobody asked for this, look into it.' } });
  }
}

/** An administrator invited by an operator: only while the organisation has none (its first, or after the last left). */
export async function inviteFirstAdmin(store: Store, caller: any, orgId: string, email: string) {
  await requireOperator(store, caller.uid);
  if (!(await store.records.get('organisations', orgId))) { throw new AccessError(404, 'Organisation not found'); }
  if (await adminsOf(store, orgId)) { throw new AccessError(409, 'It has an administrator: they invite people now'); }
  return invite(store, caller, orgId, { email, type: 'employee', grants: [
    { roleId: roleIdOf(orgId, 'org-admin'), scope: { kind: 'org', id: orgId } },
    { roleId: roleIdOf(orgId, 'inspector'), scope: { kind: 'org', id: orgId } },
  ] }, { byOperator: true });
}

/** Guesses at the setup code slowed down (security review A12: /v1/setup comes before the rate limiter, since nobody is
 *  signed in yet): at most 20 calls a minute from one address, then refused until the minute is up. */
const setupCalls = new Map<string, { n: number, since: number }>();
function setupLimiter(req: any, res: any, next: any) {
  if (req.method === 'GET') { return next(); }
  const { clientIp } = require('../ip-allow');
  const ip = String(clientIp(req) || req.ip || 'unknown'), now = Date.now();
  const c = setupCalls.get(ip);
  if (!c || now - c.since > 60000) { setupCalls.set(ip, { n: 1, since: now }); if (setupCalls.size > 10000) { setupCalls.clear(); } return next(); }
  if (++c.n > 20) { res.set('Retry-After', String(Math.ceil((c.since + 60000 - now) / 1000))); return res.status(429).json({ code: 'rate-limited', message: 'Too many tries: wait a minute' }); }
  next();
}

export function setupRoutes(store: Store) {
  const r = Router();
  r.use(setupLimiter);
  r.get('/', handler(async (_req, res) => { res.json(await setupNeeded(store)); }));
  r.post('/', handler(async (req, res) => { res.status(201).json(await setUp(store, req.body)); }));
  r.post('/check', handler(async (req, res) => { await requireSetupCode(store, req.body); res.json({ checks: await runChecks(store) }); }));
  r.post('/test-mail', handler(async (req, res) => {
    await requireSetupCode(store, req.body);
    const to = String(req.body?.to || '').trim().toLowerCase();
    if (!okEmail(to)) { throw bad('Enter a valid email address'); }
    res.status(201).json(await sendTestMail(store, to));
  }));
  r.post('/test-mail/:id', handler(async (req, res) => { await requireSetupCode(store, req.body); res.json(await testMailState(store, req.params.id)); }));
  // the mail server, before the installation has operators (the setup code)
  r.post('/mail/read', handler(async (req, res) => { await requireSetupCode(store, req.body); res.json(await mailView(store)); }));
  r.post('/mail/test', handler(async (req, res) => { await requireSetupCode(store, req.body); res.json(await mailTest(store, req.body)); }));
  r.put('/mail', handler(async (req, res) => { await requireSetupCode(store, req.body); res.json(await saveMail(store, null, await mailForm(store, req.body))); }));
  return r;
}

export function operatorRoutes(store: Store) {
  const r = Router();
  const caller = (res: any) => res.locals.caller || { uid: res.locals.uid };
  // with the installation's edition (help labels what an edition has: frontend/src/app/help)
  r.get('/me', handler(async (_req, res) => { res.json({ operator: await isOperator(store, res.locals.uid), edition: await editionTier(store) }); }));
  r.get('/orgs', handler(async (_req, res) => { res.json(await listOrgs(store, res.locals.uid)); }));
  r.get('/checks', handler(async (_req, res) => {
    await requireOperator(store, res.locals.uid);
    res.json({ checks: await runChecks(store), edition: await edition(store) });
  }));
  // the licence (licence.ts): what it says, added, removed; the edition follows it
  r.get('/licence', handler(async (_req, res) => {
    await requireOperator(store, res.locals.uid);
    // and whether this build has the commercial module (extensions.ts): a build of the public source runs Community's code
    res.json({ ...(await require('../licence').licenceState(store)), commercial: require('../extensions').commercialIncluded() });
  }));
  r.put('/licence', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    const text = String(req.body?.licence || '');
    if (!text.trim()) { throw bad('The licence: the text Oceans.ai sent you'); }
    const accepted = require('./legal').acceptedOceans('licence', req.body?.acceptTerms, res.locals.uid);
    const l = await require('../licence').setLicence(store, res.locals.uid, text).catch((e: any) => { throw bad(e.message); });
    await recordOceansTerms(store, accepted);
    forgetLimits(); require('../ip-allow').forgetIpAllow();
    res.json({ ...l, commercial: require('../extensions').commercialIncluded() });
  }));
  // Oceans.ai's terms an operator accepts outside setup: the Community terms (an installation set up before they existed,
  // or a new version); what is accepted here and when
  r.get('/oceans-terms', handler(async (_req, res) => {
    await requireOperator(store, res.locals.uid);
    const rec: any = (await store.records.get('installation', 'oceans-terms').catch(() => null)) || {};
    const now = require('./legal').oceansTerms('community');
    res.json({ community: rec.community || null, current: { community: now?.version || null }, licence: rec.licence || null });
  }));
  // support from Oceans.ai (support-requests.ts): Community buys it, Professional asks for more; Enterprise has its agreement
  r.get('/support', handler(async (_req, res) => {
    await requireOperator(store, res.locals.uid);
    res.json(await require('./support-requests').overview(store, res.locals.uid));
  }));
  r.post('/support', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    res.json(await require('./support-requests').send(store, res.locals.uid, req.body));
  }));
  r.post('/oceans-terms', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    if (req.body?.which !== 'community') { throw bad('which: community'); }
    const a = require('./legal').acceptedOceans('community', req.body?.acceptTerms, res.locals.uid);
    await recordOceansTerms(store, a);
    res.json({ community: a });
  }));
  r.delete('/licence', handler(async (_req, res) => {
    await requireOperator(store, res.locals.uid);
    const l = await require('../licence').setLicence(store, res.locals.uid, null);
    forgetLimits(); require('../ip-allow').forgetIpAllow();
    res.json({ ...l, commercial: require('../extensions').commercialIncluded() });
  }));
  // the edition switch: development only (DEEPDIVE_DEV_EDITIONS=1, never on an installation); installations add a licence
  r.put('/edition', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    if (!require('../licence').devMode()) {   // never in an official image (licence.ts officialBuild)
      throw Object.assign(new AccessError(403, 'The edition follows the licence: add one on Operator › Installation, or contact Oceans.ai to upgrade'), { code: 'licence' });
    }
    const LEVELS: Record<string, string> = { community: 'Community', professional: 'Professional', enterprise: 'Enterprise' };
    const level = String(req.body?.level || '').toLowerCase();
    if (!LEVELS[level]) { throw bad(`level: ${Object.keys(LEVELS).join(', ')}`); }
    const cur = await edition(store);
    await store.records.transaction(async tx => { tx.set('installation', 'edition', { ...cur, level, label: LEVELS[level], by: res.locals.uid, at: new Date(),
                                                                                    history: [...((cur as any).history || []), { from: cur.level, to: level, by: res.locals.uid, at: new Date() }].slice(-20) }); });
    require('../licence').forgetLicence();
    forgetLimits();   // the API's limits follow the edition (rate-limits.ts)
    require('../ip-allow').forgetIpAllow();   // and the allowed networks (Enterprise)
    res.json({ edition: await edition(store) });
  }));
  r.post('/test-mail', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    const to = String(req.body?.to || '').trim().toLowerCase();
    if (!okEmail(to)) { throw bad('Enter a valid email address'); }
    res.status(201).json(await sendTestMail(store, to));
  }));
  r.get('/test-mail/:id', handler(async (req, res) => { await requireOperator(store, res.locals.uid); res.json(await testMailState(store, req.params.id)); }));
  // the made-up sample organisations, one per industry (sample/sample-org.ts): their states, one added (queued), removed
  r.get('/samples', handler(async (_req, res) => { await requireOperator(store, res.locals.uid); res.json(await require('../sample/sample-org').samplesState(store)); }));
  r.post('/samples/:key', handler(async (req: any, res) => { await requireOperator(store, res.locals.uid); res.status(201).json(await require('../sample/sample-org').addSample(store, res.locals.uid, req.params.key)); }));
  r.delete('/samples/:key', handler(async (req: any, res) => { await requireOperator(store, res.locals.uid); res.json(await require('../sample/sample-org').removeSample(store, req.params.key, req.query?.anyway === 'true')); }));
  // the installation's mail server (the Operator page's Email tab)
  r.get('/mail', handler(async (_req, res) => { await requireOperator(store, res.locals.uid); res.json(await mailView(store)); }));
  r.post('/mail/test', handler(async (req, res) => { await requireOperator(store, res.locals.uid); res.json(await mailTest(store, req.body)); }));
  r.put('/mail', handler(async (req, res) => { await requireOperator(store, res.locals.uid); res.json(await saveMail(store, res.locals.uid, await mailForm(store, req.body))); }));
  r.delete('/mail', handler(async (_req, res) => { await requireOperator(store, res.locals.uid); res.json(await resetMail(store)); }));
  r.post('/orgs', handler(async (req, res) => { res.status(201).json(await createOrgAsOperator(store, caller(res), req.body)); }));
  r.post('/orgs/:orgId/admin', handler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const made = await inviteFirstAdmin(store, caller(res), req.params.orgId, email);
    await tellOperators(store, res.locals.uid, req.params.orgId, email).catch(e => console.warn('telling the operators', e?.message || e));
    res.status(201).json(made);
  }));
  return r;
}
