/**
 * The installation's licence (the edition plan, decided 2026-12-01; docs/EDITIONS.md): Professional and Enterprise are
 * unlocked by a licence file Oceans.ai signs; without a valid one an installation runs Community, the free edition.
 *
 * A licence is one line of text:  deepdive-licence-1.<payload, base64url JSON>.<Ed25519 signature, base64url>
 *   payload { id, kid, edition: 'professional' | 'enterprise', kind: 'subscription' | 'evaluation',
 *             customer: { name, email? }, issued: 'YYYY-MM-DD', expires: 'YYYY-MM-DD',
 *             installation?: <the installation id it is for>, limits?: { organisations?: n } }
 *   A trial is an evaluation licence Oceans.ai issues by hand, on request, with a near expiry (no self-serve trials).
 *
 * - Signed with Oceans.ai's private key (kept by Oceans.ai, never in this repository); checked here with its public key.
 * - Expired: still honoured for GRACE_DAYS (the Operator page warns), then Community. Nothing is deleted either way.
 * - installation: when the licence names one, it holds only on that installation (Operator › Installation shows its id).
 * - Development (DEEPDIVE_DEV_EDITIONS=1, never set by the installer): a development key, derived from a fixed phrase,
 *   signs test licences, and the old edition switch still works for the checks; neither unlocks a real installation.
 *
 * Kept in installation/licence: { text, payload, addedBy, addedAt }.
 */
import { createHash, createPublicKey, createPrivateKey, sign, verify, randomUUID } from 'crypto';
import { Store } from './api/store';

export type Tier = 'community' | 'professional' | 'enterprise';
export const GRACE_DAYS = 14;
const PREFIX = 'deepdive-licence-1';

/** Oceans.ai's licence keys (raw Ed25519 public keys, base64), by key id: a new one is added before the old is retired. */
const KEYS: Record<string, string> = {
  'oceans-2026-12': 'LU6mAUOPAENBpD2y+K9lHk4W1vgtdOLIVOc3mju5VFs=',
};
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
/** An official image (built with the commercial module: deploy/platform/Dockerfile writes lib/build.json). There
 *  the development switch and key never work, whatever the environment says (the revenue review of 2026-12-01). */
export function officialBuild(): boolean {
  try { return !!require('fs').existsSync(require('path').join(__dirname, 'build.json')) && !!JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'build.json'), 'utf8')).official; }
  catch { return false; }
}
/** Development: the edition switch and development licences (the dev stack; a build of the public source), never in an official image. */
export const devMode = () => process.env.DEEPDIVE_DEV_EDITIONS === '1' && process.env.NODE_ENV !== 'production' && !officialBuild();
/** The development key: its seed from a fixed phrase, so the checks can sign test licences (development only). */
const devSeed = () => createHash('sha256').update('deepdive development licence key: never valid on an installation').digest();
export function devPublicKey(): string {
  const pub = createPublicKey(createPrivateKey({ key: Buffer.concat([PKCS8, devSeed()]), format: 'der', type: 'pkcs8' }));
  return pub.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
}
const b64u = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export interface LicencePayload {
  id: string; kid: string; edition: 'professional' | 'enterprise'; kind: 'subscription' | 'evaluation';
  customer: { name: string, email?: string }; issued: string; expires: string; installation?: string | null;
  limits?: { organisations?: number };
}

/** A licence signed with the development key (development and the checks only). */
export function devLicence(p: Partial<LicencePayload>): string {
  const payload: LicencePayload = { id: randomUUID(), kid: 'dev', edition: 'professional', kind: 'evaluation', customer: { name: 'Development' },
                                    issued: new Date().toISOString().slice(0, 10), expires: new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10), ...p } as LicencePayload;
  const body = b64u(Buffer.from(JSON.stringify(payload)));
  const key = createPrivateKey({ key: Buffer.concat([PKCS8, devSeed()]), format: 'der', type: 'pkcs8' });
  return `${PREFIX}.${body}.${b64u(sign(null, Buffer.from(`${PREFIX}.${body}`), key))}`;
}

/** The licence read and checked: its payload, or why it isn't one. */
export function readLicence(text: string): { ok: true, payload: LicencePayload } | { ok: false, why: string } {
  const t = String(text || '').trim().replace(/\s+/g, '');
  const parts = t.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) { return { ok: false, why: 'Not a deepdive licence: it starts deepdive-licence-1.' }; }
  let payload: LicencePayload;
  try { payload = JSON.parse(unb64u(parts[1]).toString('utf8')); } catch { return { ok: false, why: 'The licence is damaged: copy it again, whole' }; }
  const raw = payload?.kid === 'dev' ? (devMode() ? devPublicKey() : null) : KEYS[payload?.kid];
  if (!raw) { return { ok: false, why: payload?.kid === 'dev' ? 'A development licence: not valid on an installation' : 'Signed with a key this version of deepdive doesn\'t know: update deepdive, or ask for a new licence' }; }
  const key = createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(raw, 'base64')]), format: 'der', type: 'spki' });
  if (!verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), key, unb64u(parts[2]))) { return { ok: false, why: 'The licence\'s signature doesn\'t match: it was changed, or copied in part' }; }
  if (!['professional', 'enterprise'].includes(payload.edition)) { return { ok: false, why: 'The licence names no edition this version knows' }; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(payload.expires))) { return { ok: false, why: 'The licence has no expiry date' }; }
  return { ok: true, payload };
}

/** This installation's own id (made once): a licence may name it. */
export async function installationId(store: Store): Promise<string> {
  // (its own field: a record's id is the store's)
  const cur: any = await store.records.get('installation', 'identity').catch(() => null);
  if (cur?.installationId) { return cur.installationId; }
  const id = `inst-${randomUUID()}`;
  await store.records.create('installation', 'identity', { installationId: id, at: new Date().toISOString() })
    .catch(() => store.records.update('installation', 'identity', c => (c?.installationId ? null : { installationId: id })));
  return ((await store.records.get('installation', 'identity').catch(() => null)) as any)?.installationId || id;
}

export interface LicenceState {
  tier: Tier;
  /** none | valid | grace (expired, still honoured) | expired | wrong-installation | invalid */
  state: 'none' | 'valid' | 'grace' | 'expired' | 'wrong-installation' | 'invalid';
  licence: (Omit<LicencePayload, 'kid'> & { daysLeft: number }) | null;
  why: string | null;
  installation: string;
  /** development: the edition switch in use */
  dev?: boolean;
  /** development: the edition switch may be used (DEEPDIVE_DEV_EDITIONS=1) */
  devSwitch: boolean;
}

/** Whole days from today (UTC) to that date: 0 on the day itself, -1 the day after. */
const daysUntil = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) / 86400e3);

let cached: { at: number, state: LicenceState } | null = null;
export function forgetLicence() { cached = null; }

/** What the installation runs as now, and why (cached for a minute; forgetLicence when it changes). */
export async function licenceState(store: Store): Promise<LicenceState> {
  // (development: read every time, the checks set the edition in the database directly)
  if (cached && !devMode() && Date.now() - cached.at < 60000) { return cached.state; }
  const installation = await installationId(store);
  const rec: any = await store.records.get('installation', 'licence').catch(() => null);
  let state: LicenceState = { tier: 'community', state: 'none', licence: null, why: null, installation, devSwitch: devMode() };
  if (rec?.text) {
    const r = readLicence(rec.text);
    if (!r.ok) { state = { ...state, state: 'invalid', why: r.why }; }
    else {
      const p = r.payload, left = daysUntil(p.expires);
      const { kid, ...shown } = p;
      const licence = { ...shown, daysLeft: left };
      if (p.installation && p.installation !== installation) { state = { ...state, state: 'wrong-installation', licence, why: 'The licence is for another installation' }; }
      else if (left >= 0) { state = { ...state, tier: p.edition, state: 'valid', licence }; }
      else if (left >= -GRACE_DAYS) { state = { ...state, tier: p.edition, state: 'grace', licence, why: `Expired: ${GRACE_DAYS + left} days left before this installation runs Community` }; }
      else { state = { ...state, state: 'expired', licence, why: 'Expired: this installation runs Community until a new licence is added' }; }
    }
  } else if (devMode()) {
    // development: the old switch (installation/edition), so the checks can set an edition without a licence
    const e: any = await store.records.get('installation', 'edition').catch(() => null);
    const level = String(e?.level || '').toLowerCase();
    if (level === 'professional' || level === 'enterprise') { state = { ...state, tier: level as Tier, dev: true }; }
  }
  cached = { at: Date.now(), state };
  return state;
}

/** A licence added (checked first; the reason when it isn't valid here), or removed (null). */
export async function setLicence(store: Store, uid: string, text: string | null): Promise<LicenceState> {
  if (text === null) {
    await store.records.remove('installation', 'licence').catch(() => null);
  } else {
    const r = readLicence(text);
    if (!r.ok) { throw Object.assign(new Error(r.why), { status: 400 }); }
    const inst = await installationId(store);
    if (r.payload.installation && r.payload.installation !== inst) { throw Object.assign(new Error(`The licence is for another installation (${r.payload.installation}); this one is ${inst}`), { status: 400 }); }
    if (daysUntil(r.payload.expires) < -GRACE_DAYS) { throw Object.assign(new Error(`The licence expired on ${r.payload.expires}`), { status: 400 }); }
    const rec = { text: String(text).trim().replace(/\s+/g, ''), payload: (({ kid, ...x }) => x)(r.payload), addedBy: uid, addedAt: new Date().toISOString() };
    await store.records.create('installation', 'licence', rec).catch(() => store.records.update('installation', 'licence', () => rec));
  }
  forgetLicence();
  return licenceState(store);
}
