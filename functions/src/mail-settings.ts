/**
 * The installation's mail server (decided 2026-11-30: one per installation; Microsoft and Google sign-in (OAuth) later):
 * the platform's emails (jobs/mail.ts) and sign-in's (Keycloak: password resets, account set-up) go through the same
 * one. Set by the installer (.env SMTP_*: the first value), then on /setup's Email step and the Operator page's Email
 * tab, any time, without a restart. Saving it sets Keycloak's too.
 *
 *   record installation/mail: { provider, host, port, security: starttls | tls | none, user, password (sealed: secret-box.ts),
 *                               passwordHint, fromAddress, fromName, updatedAt, updatedBy }
 *
 * With no record, the installer's settings (.env): SMTP_HOST, SMTP_PORT, SMTP_SECURE (true, tls or ssl: TLS from the
 * start; starttls; else as the server offers), SMTP_USER, SMTP_PASSWORD, MAIL_FROM. SMTP_HOST=outbox is the local
 * outbox (deploy/compose.yaml): emails kept on the machine until a mail server is set.
 */
import { Store } from './api/store';
import { hint, open, seal } from './secret-box';

export type Security = 'starttls' | 'tls' | 'none';
export interface MailSettings {
  provider: string; host: string; port: number; security: Security; user: string; password: string;
  fromAddress: string; fromName: string; source: 'platform' | 'installer' | 'none'; outbox: boolean;
  passwordHint?: string | null; updatedAt?: any; updatedBy?: string | null;
}

/** The providers offered, with what each needs (help/articles/email-providers.md says where to find each). */
export const MAIL_PROVIDERS = [
  { key: 'microsoft-365', name: 'Microsoft 365 (Exchange Online)', host: 'smtp.office365.com', port: 587, security: 'starttls',
    user: 'The mailbox\'s address', password: 'Its password (or an app password)',
    note: 'SMTP AUTH must be switched on for the mailbox (Microsoft 365 admin centre › the user › Mail › Manage email apps). Microsoft is phasing out password sign-in for sending; signing in with Microsoft is coming.' },
  { key: 'google', name: 'Google Workspace or Gmail', host: 'smtp.gmail.com', port: 587, security: 'starttls',
    user: 'The Google account\'s address', password: 'An app password (Google account › Security › 2-Step Verification › App passwords)',
    note: 'Google needs an app password here, not the account\'s own. Signing in with Google is coming.' },
  { key: 'amazon-ses', name: 'Amazon SES', host: 'email-smtp.eu-west-1.amazonaws.com', port: 587, security: 'starttls',
    user: 'The SMTP user name (SES › SMTP settings), not an access key', password: 'Its SMTP password',
    note: 'Use your region\'s address (email-smtp.<region>.amazonaws.com). The sender\'s address or domain must be verified in SES.' },
  { key: 'sendgrid', name: 'SendGrid', host: 'smtp.sendgrid.net', port: 587, security: 'starttls', fixedUser: 'apikey',
    user: 'apikey (as it is)', password: 'An API key with Mail Send', note: 'The sender must be a verified sender or on an authenticated domain.' },
  { key: 'mailgun', name: 'Mailgun', host: 'smtp.mailgun.org', port: 587, security: 'starttls',
    user: 'The domain\'s SMTP login', password: 'Its SMTP password', note: 'For a domain in Mailgun\'s EU region: smtp.eu.mailgun.org.' },
  { key: 'brevo', name: 'Brevo', host: 'smtp-relay.brevo.com', port: 587, security: 'starttls',
    user: 'The SMTP login (Brevo › SMTP & API)', password: 'An SMTP key', note: 'The sender must be a verified sender or domain.' },
  { key: 'own', name: 'Your own mail server', host: '', port: 587, security: 'starttls',
    user: 'Its user name (if it asks for one)', password: 'Its password', note: 'Ask your IT team for the server\'s address, port and encryption.' },
];

const K = 'installation' as any, ID = 'mail';
const SECURITIES: Security[] = ['starttls', 'tls', 'none'];

function fromEnv(): MailSettings {
  const host = (process.env.SMTP_HOST || '').trim();
  const s = String(process.env.SMTP_SECURE || '').toLowerCase();
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(process.env.MAIL_FROM || '');
  return {
    provider: host === 'outbox' ? 'outbox' : host ? 'own' : '', host, port: Number(process.env.SMTP_PORT || 587),
    security: ['true', 'tls', 'ssl'].includes(s) ? 'tls' : s === 'starttls' ? 'starttls' : 'none',
    user: process.env.SMTP_USER || '', password: process.env.SMTP_PASSWORD || '',
    fromAddress: m ? m[2] : (process.env.MAIL_FROM || 'no-reply@localhost'), fromName: m && m[1] ? m[1] : 'deepdive',
    source: host ? 'installer' : 'none', outbox: host === 'outbox',
  };
}

let held: { at: number, v: MailSettings } | null = null;

/** The mail server in use: the one set on the platform, else the installer's (read at most 15 s ago). */
export async function mailSettings(store: Store, fresh = false): Promise<MailSettings> {
  if (!fresh && held && Date.now() - held.at < 15e3) { return held.v; }
  const r: any = await store.records.get(K, ID).catch(() => null);
  let v: MailSettings;
  if (r?.host) {
    v = { provider: r.provider || 'own', host: r.host, port: Number(r.port) || 587, security: SECURITIES.includes(r.security) ? r.security : 'starttls',
          user: r.user || '', password: r.password ? await open(r.password).catch(() => '') : '', fromAddress: r.fromAddress, fromName: r.fromName || 'deepdive',
          source: 'platform', outbox: false, passwordHint: r.passwordHint || null, updatedAt: r.updatedAt || null, updatedBy: r.updatedBy || null };
  } else {
    v = fromEnv();
  }
  held = { at: Date.now(), v };
  return v;
}

/** What a screen sees: everything but the password (whether one is set, and its last characters). */
export function shown(s: MailSettings) {
  const { password, ...rest } = s;
  return { ...rest, hasPassword: !!password, passwordHint: s.passwordHint ?? (password ? hint(password) : null) };
}

/** A transport for these settings (nodemailer). */
export function transportOf(s: MailSettings) {
  const nodemailer = require('nodemailer');
  return nodemailer.createTransport({
    host: s.host, port: s.port, secure: s.security === 'tls', requireTLS: s.security === 'starttls',
    auth: s.user ? { user: s.user, pass: s.password || '' } : undefined,
    connectionTimeout: 15e3, greetingTimeout: 15e3, socketTimeout: 30e3,
  });
}

export const fromOf = (s: MailSettings) => `${(s.fromName || 'deepdive').replace(/[<>"]/g, '')} <${s.fromAddress}>`;

const okHost = (h: string) => /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i.test(h);
const okAddress = (a: string) => a.length <= 254 && (/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(a) || /^[^\s@<>"]+@localhost$/.test(a));

/** Settings from a form: checked, the password kept when none is given (the one stored). */
export async function settingsFrom(store: Store, b: any): Promise<MailSettings> {
  const bad = (m: string) => Object.assign(new Error(m), { status: 400 });
  const provider = String(b?.provider || 'own');
  if (!MAIL_PROVIDERS.some(p => p.key === provider)) { throw bad('Choose a provider'); }
  const host = String(b?.host || '').trim(), port = Number(b?.port), security = String(b?.security || 'starttls') as Security;
  if (!okHost(host)) { throw bad('The server\'s address: a name like smtp.example.com'); }
  if (!Number.isInteger(port) || port < 1 || port > 65535) { throw bad('The port: a number such as 587 or 465'); }
  if (!SECURITIES.includes(security)) { throw bad('Encryption: STARTTLS, TLS or none'); }
  const fromAddress = String(b?.fromAddress || '').trim();
  if (!okAddress(fromAddress)) { throw bad('The sender\'s address: an email address the account may send as'); }
  const fixed = MAIL_PROVIDERS.find(p => p.key === provider)?.fixedUser;
  const user = fixed || String(b?.user || '').trim().slice(0, 300);
  const cur = await mailSettings(store, true);
  const password = typeof b?.password === 'string' && b.password ? b.password.slice(0, 2000)
    : (cur.source === 'platform' && cur.user === user && cur.host === host ? cur.password : '');
  if (user && !password) { throw bad('The password (or key) for this user'); }
  return { provider, host, port, security, user, password, fromAddress, fromName: String(b?.fromName || 'deepdive').trim().slice(0, 100) || 'deepdive',
           source: 'platform', outbox: false };
}

/** A test email sent now through these settings: delivered to the server, or its reply in plain words. */
export async function testSend(s: MailSettings, to: string): Promise<{ ok: boolean, response?: string, error?: string, hint?: string, code?: string }> {
  const { framed } = require('./api/email-look');
  try {
    const info = await transportOf(s).sendMail({
      from: fromOf(s), to, subject: 'deepdive: test email',
      text: `This is a test email from deepdive, sent through ${s.host}. It reached you, so deepdive can send email.`,
      html: framed(`<p>This is a test email from deepdive, sent through <b>${require('./api/email-look').esc(s.host)}</b>.</p><p>It reached you, so deepdive can send email.</p>`),
    });
    return { ok: true, response: String(info?.response || 'accepted').slice(0, 300) };
  } catch (e: any) {
    const code = String(e?.code || ''), rc = Number(e?.responseCode) || 0, msg = String(e?.response || e?.message || e).slice(0, 400);
    const provider = MAIL_PROVIDERS.find(p => p.key === s.provider);
    const hint_ = code === 'EAUTH' || rc === 535 || rc === 534 ? `The server refused the user name or password.${provider?.note ? ' ' + provider.note : ''}`
      : ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS'].includes(code) ? `deepdive couldn't reach ${s.host} on port ${s.port}: check the address, and that a firewall lets this machine out on that port.${s.security === 'tls' && s.port === 587 ? ' Port 587 usually wants STARTTLS, not TLS.' : s.security !== 'tls' && s.port === 465 ? ' Port 465 usually wants TLS.' : ''}`
      : rc === 550 || rc === 553 || rc === 554 || /sender|from address|not owned|not verified/i.test(msg) ? `The server won't send as ${s.fromAddress}: use an address this account may send as (a verified sender).`
      : rc === 530 ? 'The server wants encryption or a sign-in first: try STARTTLS, and a user name and password.'
      : 'The server didn\'t accept the email.';
    return { ok: false, error: msg, hint: hint_, code: code || (rc ? String(rc) : undefined) };
  }
}

/** Sign-in's emails through the same server (Keycloak's realm settings). */
export async function applyToSignIn(s: MailSettings): Promise<{ ok: boolean, error?: string }> {
  try {
    const { keycloakConfigured, setRealmSmtp } = require('./identity/keycloak-admin');
    if (!keycloakConfigured()) { return { ok: false, error: 'Sign-in (Keycloak) is not set up for the API' }; }
    await setRealmSmtp({
      host: s.host, port: String(s.port), from: s.fromAddress, fromDisplayName: s.fromName || 'deepdive',
      ssl: String(s.security === 'tls'), starttls: String(s.security === 'starttls'),
      ...(s.user ? { auth: 'true', user: s.user, password: s.password } : { auth: 'false' }),
    });
    return { ok: true };
  } catch (e: any) { return { ok: false, error: String(e?.message || e).slice(0, 300) }; }
}

/** Saved, and sign-in's set to the same. */
export async function saveMail(store: Store, uid: string | null, s: MailSettings) {
  const prev: any = await store.records.get(K, ID).catch(() => null);
  const sealed = s.password ? await seal(s.password) : null;
  const data = { provider: s.provider, host: s.host, port: s.port, security: s.security, user: s.user, password: sealed,
                 passwordHint: s.password ? hint(s.password) : null, fromAddress: s.fromAddress, fromName: s.fromName, updatedAt: store.now(), updatedBy: uid };
  if (prev) { await store.records.update(K, ID, () => data); } else { await store.records.create(K, ID, data); }
  held = null;
  const signIn = await applyToSignIn(s);
  return { mail: shown(await mailSettings(store, true)), signIn };
}

/** Back to the installer's settings (.env): the platform's removed, sign-in set to those. */
export async function resetMail(store: Store) {
  await store.records.remove(K, ID).catch(() => null);
  held = null;
  const s = await mailSettings(store, true);
  return { mail: shown(s), signIn: s.host ? await applyToSignIn(s) : { ok: true } };
}

/** At the API's start: sign-in's mail server set to the platform's, if one was saved (a restart keeps them the same). */
export async function syncSignInMail(store: Store): Promise<void> {
  const s = await mailSettings(store, true);
  if (s.source === 'platform') {
    const r = await applyToSignIn(s);
    if (!r.ok) { console.warn('sign-in mail server not set:', r.error); }
  }
}
