import { createHmac, timingSafeEqual } from 'crypto';

/** True when a webhook call is deepdive's: its signature matches and its timestamp is recent (Node). Pass the raw body. */
export function verifyWebhook(secret: string, headers: Record<string, string | string[] | undefined>, body: string | Buffer, toleranceSeconds = 300): boolean {
  const h = (k: string) => { const v = headers[k] ?? headers[k.toLowerCase()]; return Array.isArray(v) ? v[0] : v || ''; };
  const ts = h('x-deepdive-timestamp'), sig = h('x-deepdive-signature');
  if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > toleranceSeconds || !sig.startsWith('sha256=')) { return false; }
  const expected = createHmac('sha256', secret).update(`${ts}.`).update(body).digest();
  const given = Buffer.from(sig.slice(7), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
