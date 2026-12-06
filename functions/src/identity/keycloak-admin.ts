/**
 * The platform API's own access to Keycloak's admin interface (platform plan, identity B2): find a person by email, set
 * up an account for someone invited who has none, and have Keycloak send them its set-up email (their password set on
 * Keycloak's own pages, then on to the invitation). Uses the realm's confidential client (client credentials), whose
 * service account may manage users and nothing else.
 *
 *   KEYCLOAK_ADMIN_URL (as the API reaches Keycloak), KEYCLOAK_REALM, KEYCLOAK_ADMIN_CLIENT_ID,
 *   KEYCLOAK_ADMIN_CLIENT_SECRET (a secret), KEYCLOAK_APP_CLIENT_ID (the app's client, for the email's way back;
 *   default deepdive-app)
 *
 * Not set: invitations go by the platform's own email only (people who have an account sign in with it).
 */

const env = (k: string) => (process.env[k] || '').trim();
export const keycloakConfigured = () => !!(env('KEYCLOAK_ADMIN_URL') && env('KEYCLOAK_REALM') && env('KEYCLOAK_ADMIN_CLIENT_ID') && env('KEYCLOAK_ADMIN_CLIENT_SECRET'));
const base = () => `${env('KEYCLOAK_ADMIN_URL').replace(/\/$/, '')}`;
const realm = () => encodeURIComponent(env('KEYCLOAK_REALM'));

let held: { token: string; until: number } | null = null;

async function token(): Promise<string> {
  if (held && held.until > Date.now()) { return held.token; }
  const res = await fetch(`${base()}/realms/${realm()}/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env('KEYCLOAK_ADMIN_CLIENT_ID'), client_secret: env('KEYCLOAK_ADMIN_CLIENT_SECRET') }).toString(),
  });
  const t: any = await res.json().catch(() => ({}));
  if (!res.ok || !t.access_token) { throw new Error(`Keycloak: no admin token (${res.status} ${t.error || ''})`); }
  held = { token: t.access_token, until: Date.now() + Math.max(10, (t.expires_in || 60) - 30) * 1000 };
  return held.token;
}

async function admin(method: string, path: string, body?: any): Promise<Response> {
  const res = await fetch(`${base()}/admin/realms/${realm()}${path}`, {
    method, headers: { Authorization: `Bearer ${await token()}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok && res.status !== 404 && res.status !== 409) { throw new Error(`Keycloak: ${method} ${path} ${res.status} ${(await res.text()).slice(0, 300)}`); }
  return res;
}

/** The realm's mail server (password resets, account set-up): the installation's (mail-settings.ts). */
export async function setRealmSmtp(smtp: Record<string, string>): Promise<void> {
  const res = await admin('PUT', '', { smtpServer: smtp });
  if (!res.ok) { throw new Error(`Keycloak: the mail server not set (${res.status})`); }
}

/** Whether the API can reach Keycloak as its admin client, and whether the realm can send its own emails (password
 *  resets, account set-up): for the installation check. */
export async function realmStatus(): Promise<{ reachable: boolean; smtp: boolean; error?: string }> {
  try {
    const res = await admin('GET', '');
    const r: any = await res.json().catch(() => ({}));
    return { reachable: res.ok, smtp: !!r?.smtpServer?.host };
  } catch (e: any) { return { reachable: false, smtp: false, error: String(e?.message || e).slice(0, 200) }; }
}

export interface KeycloakUser { id: string; email: string; enabled: boolean; emailVerified: boolean; firstName?: string; lastName?: string; }

/** The person with this email (exact), or null. */
export async function findByEmail(email: string): Promise<KeycloakUser | null> {
  const res = await admin('GET', `/users?email=${encodeURIComponent(email)}&exact=true&briefRepresentation=true`);
  const list: any[] = res.ok ? await res.json() : [];
  return list.find(u => String(u.email || '').toLowerCase() === email.toLowerCase()) || null;
}

/**
 * An account for someone invited (no password yet: they set it from Keycloak's email). The email isn't verified until
 * they follow that email's link. `note`: what the set-up email tells them they were invited to (user attributes, read
 * by the email's template; dropped when the realm keeps no unmanaged attributes).
 */
export async function createInvitedUser(email: string, note: { invitedTo: string; invitedBy: string }): Promise<string> {
  const res = await admin('POST', '/users', {
    username: email, email, enabled: true, emailVerified: false, requiredActions: ['UPDATE_PASSWORD'],      // the terms: accepted in the app, recorded by the API (legal.ts)
    attributes: { invitedTo: [note.invitedTo], invitedBy: [note.invitedBy] },
  });
  if (res.status === 409) {
    const u = await findByEmail(email);
    if (u) { return u.id; }
    throw new Error('Keycloak: that email is taken by an account with another username');
  }
  const id = (res.headers.get('location') || '').split('/').pop() || '';
  if (!id) { throw new Error('Keycloak: the new account has no id'); }
  return id;
}

/** Keycloak's own email to set up an account (verify the email, set a password), coming back to `redirectUri`. */
export async function sendSetupEmail(userId: string, redirectUri: string, lifespanSeconds: number): Promise<void> {
  const q = new URLSearchParams({ client_id: env('KEYCLOAK_APP_CLIENT_ID') || 'deepdive-app', redirect_uri: redirectUri, lifespan: String(lifespanSeconds) });
  await admin('PUT', `/users/${encodeURIComponent(userId)}/execute-actions-email?${q.toString()}`, ['VERIFY_EMAIL', 'UPDATE_PASSWORD']);
}

/** The invitation's note taken off the account once the invitation is answered (later emails are no invitation). */
export async function clearInviteNote(userId: string): Promise<void> {
  const res = await admin('GET', `/users/${encodeURIComponent(userId)}`);
  if (!res.ok) { return; }
  const u: any = await res.json();
  const { invitedTo, invitedBy, ...attributes } = u.attributes || {};
  if (!invitedTo && !invitedBy) { return; }
  await admin('PUT', `/users/${encodeURIComponent(userId)}`, { ...u, attributes });
}

/**
 * The ticket an invitation email carries for a newly set-up account: Keycloak's "deepdive invitation link" step
 * (dev/keycloak/invitation, InvitationAuthenticator) signs them in with it until they have a password, so they set
 * it, accept the terms and give their name in one sign-in that ends in the app. HMAC-SHA256 with the secret shared
 * with Keycloak (INVITE_TICKET_SECRET here, DD_INVITE_SECRET there); null when there is none (Keycloak's own set-up
 * email then).
 */
export function inviteTicket(userId: string, expiresAtSeconds: number): string | null {
  const secret = env('INVITE_TICKET_SECRET');
  if (!secret) { return null; }
  const { createHmac } = require('crypto');
  const body = Buffer.from(JSON.stringify({ u: userId, x: Math.floor(expiresAtSeconds) })).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

// ---------- company sign-in (identity D1; api/sso.ts): Keycloak Organizations and identity providers

export interface KeycloakOrganization { id: string; alias: string; name: string; domains?: { name: string; verified?: boolean; autoRedirect?: boolean; identityProviderAlias?: string }[]; }

/** The Keycloak organization for an enterprise (by alias), made or brought up to date with its verified domains. */
export async function ensureOrganization(alias: string, name: string, domains: string[], knownId?: string | null): Promise<KeycloakOrganization> {
  let found: any = null;
  if (knownId) {
    const r = await admin('GET', `/organizations/${encodeURIComponent(knownId)}`);
    found = r.ok ? await r.json() : null;
  }
  if (!found) {                // its search matches names: list them and find it by alias
    const list: any[] = await (await admin('GET', '/organizations?first=0&max=10000&briefRepresentation=false')).json().catch(() => []);
    found = (Array.isArray(list) ? list : []).find(o => o.alias === alias) || null;
  }
  // a domain's company sign-in and its redirect (Keycloak 26.8: on the domain, set by upsertCompanyIdp) kept as they were
  const kept = new Map(((found?.domains || []) as any[]).map(d => [d.name, d]));
  const body = { name, alias, enabled: true, domains: domains.map(d => ({ name: d, verified: true, autoRedirect: !!kept.get(d)?.autoRedirect,
                                                                           ...(kept.get(d)?.identityProviderAlias ? { identityProviderAlias: kept.get(d).identityProviderAlias } : {}) })) };
  if (!found) {
    const res = await admin('POST', '/organizations', body);
    if (res.status === 409) { throw new Error('Keycloak: one of these domains belongs to another organisation'); }
    const id = (res.headers.get('location') || '').split('/').pop() || '';
    return { id, alias, name, domains: body.domains };
  }
  const res = await admin('PUT', `/organizations/${encodeURIComponent(found.id)}`, { ...found, ...body });
  if (res.status === 409) { throw new Error('Keycloak: one of these domains belongs to another organisation'); }
  return { ...found, ...body };
}

export async function removeOrganization(id: string): Promise<void> { await admin('DELETE', `/organizations/${encodeURIComponent(id)}`); }

/**
 * The company's identity provider (OpenID Connect, from its discovery address), linked to its Keycloak organization:
 * people whose email is in the organization's domain are sent to it from the sign-in page. Its client secret stays in
 * Keycloak (not given again: the one there is kept).
 */
export async function upsertCompanyIdp(p: { alias: string; displayName: string; discoveryUrl: string; clientId: string; clientSecret?: string;
                                             organizationId: string; domain: string; enabled: boolean }): Promise<void> {
  const imported = await admin('POST', '/identity-provider/import-config', { providerId: 'oidc', fromUrl: p.discoveryUrl });
  if (!imported.ok) { throw new Error('The discovery address could not be read (it should end in /.well-known/openid-configuration)'); }
  const config = await imported.json();
  const existing = await admin('GET', `/identity-provider/instances/${encodeURIComponent(p.alias)}`);
  const before: any = existing.ok ? await existing.json() : null;
  const rep = {
    ...(before || {}), alias: p.alias, displayName: p.displayName, providerId: 'oidc', enabled: p.enabled, trustEmail: true,
    firstBrokerLoginFlowAlias: 'first broker login', hideOnLogin: true,
    config: {
      ...(before?.config || {}), ...config, clientId: p.clientId, clientAuthMethod: 'client_secret_post', syncMode: 'IMPORT',
      defaultScope: 'openid email profile', validateSignature: 'true', useJwksUrl: 'true', pkceEnabled: 'true', pkceMethod: 'S256',
      ...(p.clientSecret ? { clientSecret: p.clientSecret } : {}),
      'kc.org.domain': p.domain, 'kc.org.broker.redirect.mode.email-matches': 'true',
    },
  };
  if (!before && !p.clientSecret) { throw new Error('The client secret your company gave'); }
  const res = before ? await admin('PUT', `/identity-provider/instances/${encodeURIComponent(p.alias)}`, rep)
                     : await admin('POST', '/identity-provider/instances', rep);
  if (!res.ok) { throw new Error(`Keycloak: the identity provider wasn't saved (${res.status})`); }
  const linked: any[] = await (await admin('GET', `/organizations/${encodeURIComponent(p.organizationId)}/identity-providers`)).json().catch(() => []);
  if (!(Array.isArray(linked) ? linked : []).some(i => i.alias === p.alias)) {
    const l = await admin('POST', `/organizations/${encodeURIComponent(p.organizationId)}/identity-providers`, p.alias);
    if (!l.ok && l.status !== 409) { throw new Error(`Keycloak: the identity provider wasn't linked (${l.status})`); }
    // linking sets kc.org on it; the domain and redirect settings again, in case linking reset them
    const now: any = await (await admin('GET', `/identity-provider/instances/${encodeURIComponent(p.alias)}`)).json();
    await admin('PUT', `/identity-provider/instances/${encodeURIComponent(p.alias)}`,
                { ...now, config: { ...now.config, 'kc.org.domain': p.domain, 'kc.org.broker.redirect.mode.email-matches': 'true' } });
  }
  // Keycloak 26.8 sends people to the company's sign-in by their email's domain only where the organization's domain
  // says so: its provider (identityProviderAlias) and autoRedirect, on while the provider is (the provider's kc.org.domain
  // and kc.org.broker.redirect.mode.email-matches above no longer do it; kept for older Keycloaks)
  const org: any = await (await admin('GET', `/organizations/${encodeURIComponent(p.organizationId)}`)).json().catch(() => null);
  if (org && Array.isArray(org.domains) && org.domains.some((d: any) => d.name === p.domain && (!!d.autoRedirect !== p.enabled || d.identityProviderAlias !== p.alias))) {
    const r = await admin('PUT', `/organizations/${encodeURIComponent(org.id)}`,
                          { ...org, domains: org.domains.map((d: any) => d.name === p.domain ? { ...d, autoRedirect: p.enabled, identityProviderAlias: p.alias } : d) });
    if (!r.ok) { throw new Error(`Keycloak: the sign-in redirect for ${p.domain} wasn't set (${r.status})`); }
  }
}

export async function removeIdp(alias: string): Promise<void> { await admin('DELETE', `/identity-provider/instances/${encodeURIComponent(alias)}`); }

/** The Keycloak organizations a person belongs to (company sign-in makes them members of their company's). */
export async function organizationsOf(userId: string): Promise<KeycloakOrganization[]> {
  const res = await admin('GET', `/organizations/members/${encodeURIComponent(userId)}/organizations`);
  const list: any = res.ok ? await res.json().catch(() => []) : [];
  return Array.isArray(list) ? list : [];
}

/** Which identity providers the person's account is linked to (how they came in). */
export async function linkedProviders(userId: string): Promise<string[]> {
  const res = await admin('GET', `/users/${encodeURIComponent(userId)}/federated-identity`);
  const list: any = res.ok ? await res.json().catch(() => []) : [];
  return (Array.isArray(list) ? list : []).map((x: any) => x.identityProvider);
}

/** A person's credentials in Keycloak (password, otp, webauthn, webauthn-passwordless): their types and labels only. */
export async function credentialsOf(userId: string): Promise<{ id: string; type: string; userLabel?: string; createdDate?: number }[]> {
  const res = await admin('GET', `/users/${encodeURIComponent(userId)}/credentials`);
  const list: any = res.ok ? await res.json().catch(() => []) : [];
  return (Array.isArray(list) ? list : []).map((c: any) => ({ id: c.id, type: c.type, userLabel: c.userLabel, createdDate: c.createdDate }));
}

/** Remove a person's credentials of these types (their second steps: a lost phone or key); how many went. */
export async function removeCredentials(userId: string, types: string[]): Promise<number> {
  const gone = (await credentialsOf(userId)).filter(c => types.includes(c.type));
  for (const c of gone) { await admin('DELETE', `/users/${encodeURIComponent(userId)}/credentials/${encodeURIComponent(c.id)}`); }
  return gone.length;
}

/** End all of a person's sign-in sessions (they left their last organisation): their next request signs in again. */
export async function endSessions(userId: string): Promise<void> { await admin('POST', `/users/${encodeURIComponent(userId)}/logout`); }

// ---------- one's own account, through the app (onboarding O4; api/my-account.ts)

/** A person's Keycloak account: email, names, whether verified, and when it was made. */
export async function userOf(userId: string): Promise<any | null> {
  const res = await admin('GET', `/users/${encodeURIComponent(userId)}`);
  return res.ok ? res.json().catch(() => null) : null;
}

/** Their names in Keycloak (what sign-in pages and tokens show). */
export async function setNames(userId: string, firstName: string, lastName: string): Promise<void> {
  const u = await userOf(userId);
  if (!u) { throw new Error('Keycloak: no such account'); }
  await admin('PUT', `/users/${encodeURIComponent(userId)}`, { ...u, firstName, lastName });
}

/** Their sign-in sessions: where and since when, and the last time each was used. */
export async function sessionsOf(userId: string): Promise<{ id: string; ipAddress?: string; start?: number; lastAccess?: number; clients?: any }[]> {
  const res = await admin('GET', `/users/${encodeURIComponent(userId)}/sessions`);
  const list: any = res.ok ? await res.json().catch(() => []) : [];
  return Array.isArray(list) ? list : [];
}

/** End one session (signed out there). */
export async function endSession(sessionId: string): Promise<void> { await admin('DELETE', `/sessions/${encodeURIComponent(sessionId)}`); }

/** Remove one credential (a second step), by id. */
export async function removeCredential(userId: string, credentialId: string): Promise<void> {
  await admin('DELETE', `/users/${encodeURIComponent(userId)}/credentials/${encodeURIComponent(credentialId)}`);
}

/** Whether this is their password now (a sign-in with it through the API's own confidential client, never the app's:
 *  security review A12; `otp` when they have a code step).
 *  'ok', 'wrong', or 'otp' (it needs their authenticator code too). */
export async function checkPassword(username: string, password: string, otp?: string): Promise<'ok' | 'wrong' | 'otp'> {
  const res = await fetch(`${base()}/realms/${realm()}/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: env('KEYCLOAK_ADMIN_CLIENT_ID'), client_secret: env('KEYCLOAK_ADMIN_CLIENT_SECRET'), username, password,
                                scope: 'openid', ...(otp ? { totp: otp } : {}) }).toString(),
  });
  if (res.ok) { return 'ok'; }
  const e: any = await res.json().catch(() => ({}));
  return /otp|totp/i.test(String(e.error_description || '')) && !otp ? 'otp' : 'wrong';
}

/** A new password, as the realm's password policy allows; the policy's reason when it doesn't. */
export async function setPassword(userId: string, value: string): Promise<string | null> {
  const res = await fetch(`${base()}/admin/realms/${realm()}/users/${encodeURIComponent(userId)}/reset-password`, {
    method: 'PUT', headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'password', value, temporary: false }),
  });
  if (res.ok) { return null; }
  const e: any = await res.json().catch(() => ({}));
  return String(e.error_description || e.errorMessage || e.error || `Keycloak: ${res.status}`);
}

// ---------- service accounts (api/service-accounts.ts): a confidential client per account, client credentials only ----------
// The API's admin client has manage-clients for these; it only ever creates, reads or removes clients named svc-….

const SVC = /^svc-[a-z0-9-]{4,60}$/;

/** A new client for a service account: client credentials only, its tokens for the app (audience deepdive-app).
 *  Returns its internal id, the user its tokens stand for (their subject) and its secret. */
export async function createServiceClient(clientId: string, name: string, description: string): Promise<{ internalId: string; uid: string; secret: string }> {
  if (!SVC.test(clientId)) { throw new Error('A service account client is named svc-…'); }
  const created = await admin('POST', '/clients', {
    clientId, name: name.slice(0, 200), description: description.slice(0, 250), enabled: true, protocol: 'openid-connect', publicClient: false,
    serviceAccountsEnabled: true, standardFlowEnabled: false, implicitFlowEnabled: false, directAccessGrantsEnabled: false,
    frontchannelLogout: false, fullScopeAllowed: false,
    protocolMappers: [{ name: 'audience', protocol: 'openid-connect', protocolMapper: 'oidc-audience-mapper', consentRequired: false,
                        config: { 'included.client.audience': 'deepdive-app', 'id.token.claim': 'false', 'access.token.claim': 'true' } }],
  });
  if (created.status === 409) { throw new Error('A client of that name exists already'); }
  const internalId = (created.headers.get('location') || '').split('/').pop() || '';
  if (!internalId) { throw new Error('Keycloak: the new client has no id'); }
  const user: any = await (await admin('GET', `/clients/${encodeURIComponent(internalId)}/service-account-user`)).json();
  const secret: any = await (await admin('GET', `/clients/${encodeURIComponent(internalId)}/client-secret`)).json();
  if (!user?.id || !secret?.value) { throw new Error('Keycloak: the new client has no service account or secret'); }
  return { internalId, uid: user.id, secret: secret.value };
}

/** A new secret for a service account's client (the old one stops working at once). */
export async function newServiceSecret(internalId: string, clientId: string): Promise<string> {
  const c: any = await (await admin('GET', `/clients/${encodeURIComponent(internalId)}`)).json().catch(() => null);
  if (!c || c.clientId !== clientId || !SVC.test(c.clientId)) { throw new Error('Not a service account client'); }
  const s: any = await (await admin('POST', `/clients/${encodeURIComponent(internalId)}/client-secret`)).json();
  if (!s?.value) { throw new Error('Keycloak: no new secret'); }
  return s.value;
}

/** A service account's client removed (no new tokens; its user goes with it). */
export async function removeServiceClient(internalId: string, clientId: string): Promise<void> {
  const r = await admin('GET', `/clients/${encodeURIComponent(internalId)}`);
  if (r.status === 404) { return; }
  const c: any = await r.json().catch(() => null);
  if (!c || c.clientId !== clientId || !SVC.test(c.clientId)) { throw new Error('Not a service account client'); }
  await admin('DELETE', `/clients/${encodeURIComponent(internalId)}`);
}

/** A person's sign-in account removed for good (erasure.ts; security review G2): credentials, sessions, links to
 *  company sign-in, attributes. Their sessions end first. Nothing when there is none. */
export async function deleteUser(id: string): Promise<boolean> {
  if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) { return false; }
  await admin('POST', `/users/${encodeURIComponent(id)}/logout`).catch(() => null);
  const r = await admin('DELETE', `/users/${encodeURIComponent(id)}`);
  return r.ok;
}
