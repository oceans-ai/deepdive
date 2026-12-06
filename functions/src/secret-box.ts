/**
 * Secrets kept in records (an AI engine's API key: api/ai-engines.ts): sealed with AES-256-GCM under a key derived
 * from the installation's SECRETS_KEY (else its SERVICE_SECRET), so the database alone never reveals them. Sealed
 * values are written as "v1.<iv>.<tag>.<data>" (base64url); they are opened only to make the call they are for and
 * are never sent to a browser (screens see whether a key is set and its last four characters).
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';
import { serviceSecret } from './api/services';

async function key(): Promise<Buffer> {
  const base = process.env.SECRETS_KEY || await serviceSecret();
  return Buffer.from(hkdfSync('sha256', Buffer.from(base, 'utf8'), Buffer.from('deepdive-secret-box'), Buffer.from('v1'), 32));
}

const b64 = (b: Buffer) => b.toString('base64url');

export async function seal(plain: string): Promise<string> {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', await key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', b64(iv), b64(c.getAuthTag()), b64(data)].join('.');
}

export async function open(sealed: string): Promise<string> {
  const [v, iv, tag, data] = String(sealed || '').split('.');
  if (v !== 'v1' || !iv || !tag || data === undefined) { throw new Error('Not a sealed secret'); }
  const d = createDecipheriv('aes-256-gcm', await key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
}

/** What a screen may see of a secret: that it is set, and its last four characters. */
export function hint(plain: string): string { return plain.length > 8 ? `…${plain.slice(-4)}` : '…'; }
