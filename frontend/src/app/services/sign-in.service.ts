/**
 * Who is signed in, for the whole app: the organisation's Keycloak through OpenID Connect (Authorization Code with PKCE: the browser never sees a password or
 * a client secret). The rest of the app asks this service for the person (uid, email, name), a token for the platform
 * API, and to sign in or out.
 *
 * Keycloak: tokens are kept for this tab (sessionStorage) and refreshed a minute before they expire; a person's
 * Keycloak id is their Firebase uid (the users move with their ids), so records naming people mean the same people.
 */
import { Injectable, NgZone } from '@angular/core';
import { BehaviorSubject, Subject } from 'rxjs';
import { filter, take } from 'rxjs/operators';
import { oidcConfig } from './sign-in-config';

/** The signed-in person as the app uses them. */
export interface SignedInUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  providerData?: any[];
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

interface Tokens { access: string; refresh: string; id: string; expiresAt: number; refreshExpiresAt: number; }

const TOKENS = 'deepdive.oidc.tokens', PENDING = 'deepdive.oidc.pending', STEPPED_UP = 'deepdive.oidc.steppedUp';

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const a = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  a.forEach(b => s += String.fromCharCode(b));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function claimsOf(jwt: string): any {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(part + '==='.slice((part.length + 3) % 4)))));
  } catch { return {}; }
}

@Injectable({ providedIn: 'root' })
export class SignInService {
  /** undefined while it isn't known yet (a page load restoring the sign-in), then the person or null. */
  readonly user$ = new BehaviorSubject<SignedInUser | null | undefined>(undefined);
  /** each sign-in completed here (a second step too: the same person, a new sign-in) */
  readonly signedIn$ = new Subject<void>();
  private tokens: Tokens | null = null;
  private refreshTimer: any = null;
  private refreshing: Promise<void> | null = null;

  constructor(private zone: NgZone) {
    this.restore();
  }

  /** The signed-in person now (null when nobody is, or it isn't known yet). */
  get user(): SignedInUser | null {
    return this.user$.value || null;
  }

  /** The person once it is known. */
  whenKnown(): Promise<SignedInUser | null> {
    return this.user$.pipe(filter(u => u !== undefined), take(1)).toPromise() as Promise<SignedInUser | null>;
  }

  /** A token the platform API and the services accept ('' when nobody is signed in). */
  async idToken(): Promise<string> {
    const user = await this.whenKnown();
    return user ? user.getIdToken() : '';
  }

  /** Sign in: Keycloak's sign-in page, coming back to `returnTo`; `extra`: more
   *  for Keycloak's sign-in (an invitation's ticket: dd_invite, which signs a newcomer in to set up their account). */
  async signIn(returnTo = '/dashboard', extra: Record<string, string> = {}): Promise<void> {
    const oidc = oidcConfig();
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state, returnTo }));
    const q = new URLSearchParams({
      client_id: oidc.clientId, response_type: 'code', scope: 'openid email profile', redirect_uri: this.redirectUri(),
      state, code_challenge: challenge, code_challenge_method: 'S256', ...extra,
    });
    window.location.assign(`${oidc.issuer}/protocol/openid-connect/auth?${q.toString()}`);
  }

  /** Where an unfinished sign-in in this tab was going (a sign-in page left open restarts through /signin: keycloak theme js/fresh.js). */
  pendingReturnTo(): string | null {
    try { return JSON.parse(sessionStorage.getItem(PENDING) || 'null')?.returnTo || null; } catch { return null; }
  }

  /** Back from Keycloak's sign-in page (/auth/callback?code&state): the tokens; where to go next. */
  async completeSignIn(params: URLSearchParams): Promise<string> {
    const pending = JSON.parse(sessionStorage.getItem(PENDING) || 'null');
    sessionStorage.removeItem(PENDING);
    if (params.get('error')) { throw new Error(params.get('error_description') || params.get('error')); }
    if (!pending || params.get('state') !== pending.state || !params.get('code')) { throw new Error('This sign-in link has expired: sign in again'); }
    await this.tokenRequest({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: this.redirectUri(), code_verifier: pending.verifier });
    this.heading = pending.returnTo || '/dashboard';
    this.signedIn$.next();
    return this.heading;
  }

  /** Sign out (of Keycloak too: its session ends, so the next sign-in asks again). */
  async signOut(): Promise<void> {
    const oidc = oidcConfig(), id = this.tokens?.id;
    this.signingOut = true;           // a token refresh still on its way must not store its tokens again
    this.setTokens(null);
    const q = new URLSearchParams({ client_id: oidc.clientId, post_logout_redirect_uri: `${window.location.origin}/` });
    if (id) { q.set('id_token_hint', id); }
    window.location.assign(`${oidc.issuer}/protocol/openid-connect/logout?${q.toString()}`);
    // the page is leaving for Keycloak's sign-out: never resolve, so no caller reloads the page meanwhile (a reload
    // cancels that navigation, Keycloak's session stays, and the next page signs straight back in)
    return new Promise<void>(() => { });
  }

  /** Whether this sign-in had a second step (Keycloak's acr "mfa"), or came through a company's sign-in (its MFA counts). */
  hadSecondStep(): boolean {
    const c = this.tokens ? claimsOf(this.tokens.access) : {};
    return c.acr === 'mfa' || /^company-/.test(String(c.idp || ''));
  }

  /** The session's id in Keycloak (sid), or ''. */
  sessionId(): string { return this.tokens ? String(claimsOf(this.tokens.access).sid || '') : ''; }

  /** Ask for a second step (an authenticator app or a passkey): back to Keycloak, which asks only for that when already
   *  signed in, then back here. At most once a minute: if the API still refuses, the person sees why instead of a loop. */
  async stepUp(): Promise<boolean> {
    if (this.leaving) { return false; }
    const last = Number(sessionStorage.getItem(STEPPED_UP) || 0);
    if (Date.now() - last < 60000) { return false; }
    sessionStorage.setItem(STEPPED_UP, String(Date.now()));
    this.leaving = true;
    // back where they were; refused while still on the way in from a sign-in (its callback link is used up), where that was going
    const here = window.location.pathname.startsWith('/auth/') ? this.heading : window.location.pathname + window.location.search;
    await this.signIn(here || '/dashboard', { acr_values: 'mfa' });
    return true;
  }

  /** The API refused this sign-in under an organisation's policy (functions/src/api/security.ts). */
  refused(code: string, message: string): void {
    if (this.leaving) { return; }
    if (code === 'mfa-required') { this.stepUp(); }
    if (code === 'session-expired') { this.expire(message); }
  }

  /** The API refused calls from this network (an organisation's allowed networks: functions/src/ip-allow.ts): said once,
   *  at the top of the page, as nothing will load from here. */
  networkRefused(message: string): void {
    if (document.querySelector('[data-part=network-refused]')) { return; }
    const bar = document.createElement('div');
    bar.setAttribute('data-part', 'network-refused');
    bar.setAttribute('role', 'alert');
    bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:10000;padding:10px 16px;background:#7a1f1f;color:#fff;font:14px/1.4 system-ui,sans-serif;text-align:center';
    bar.textContent = `${message}. Connect through your organisation's network or VPN, or ask its administrators to add this network.`;
    document.body.appendChild(bar);
  }

  /** Sign out because the session ran out (idle too long, or signed in too long ago), saying so on the next sign-in. */
  expire(message = 'You were signed out'): void {
    if (this.leaving) { return; }
    this.leaving = true;
    try { localStorage.setItem('deepdive.signedOutBecause', message); } catch { }
    this.signOut();
  }
  private leaving = false;
  private signingOut = false;
  /** where the last sign-in was going */
  private heading = '/dashboard';

  // ---------- Keycloak

  private redirectUri(): string { return `${window.location.origin}/auth/callback`; }

  private restore(): void {
    let kept: Tokens | null = null;
    try { kept = JSON.parse(sessionStorage.getItem(TOKENS) || 'null'); } catch { }
    if (!kept || kept.refreshExpiresAt < Date.now()) { this.setTokens(null); return; }
    this.setTokens(kept);
    if (kept.expiresAt - Date.now() < 60000) { this.refresh().catch(() => this.setTokens(null)); }
  }

  private async tokenRequest(form: Record<string, string>): Promise<void> {
    const oidc = oidcConfig();
    const res = await fetch(`${oidc.issuer}/protocol/openid-connect/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: oidc.clientId, ...form }).toString(),
    });
    const t = await res.json().catch(() => ({}));
    if (!res.ok || !t.access_token) { throw new Error(t.error_description || t.error || 'Could not sign in'); }
    if (this.signingOut) { return; }
    const now = Date.now();
    this.setTokens({ access: t.access_token, refresh: t.refresh_token, id: t.id_token || this.tokens?.id || '',
                     expiresAt: now + (t.expires_in || 300) * 1000, refreshExpiresAt: now + (t.refresh_expires_in || 1800) * 1000 });
  }

  private refresh(): Promise<void> {
    if (!this.refreshing) {
      this.refreshing = this.tokenRequest({ grant_type: 'refresh_token', refresh_token: this.tokens?.refresh || '' })
        .finally(() => this.refreshing = null);
    }
    return this.refreshing;
  }

  private setTokens(t: Tokens | null): void {
    this.tokens = t;
    clearTimeout(this.refreshTimer);
    try { if (t) { sessionStorage.setItem(TOKENS, JSON.stringify(t)); } else { sessionStorage.removeItem(TOKENS); } } catch { }
    if (!t) { this.user$.next(null); return; }
    // refreshed a minute before it expires (outside Angular: a timer per page would keep it from settling)
    this.zone.runOutsideAngular(() => {
      this.refreshTimer = setTimeout(() => this.refresh().catch(() => this.zone.run(() => this.setTokens(null))), Math.max(5000, t.expiresAt - Date.now() - 60000));
    });
    const c = claimsOf(t.access), was = this.user;
    if (was && was.uid === c.sub) { return; }        // the same person, a new token
    this.user$.next({
      uid: c.sub, email: c.email || null, displayName: c.name || c.preferred_username || null, photoURL: c.picture || null,
      emailVerified: !!c.email_verified, providerData: [{ providerId: 'keycloak' }],
      getIdToken: async (force?: boolean) => {
        if (force || !this.tokens || this.tokens.expiresAt - Date.now() < 30000) { await this.refresh(); }
        return this.tokens?.access || '';
      },
    });
  }
}
