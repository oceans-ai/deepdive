/**
 * Calls from the API to our services. The services that read no records trust what a call tells them (which image,
 * which files, where to report), so they take only calls the API has signed:
 *   X-DeepDive-Signature: t=<unix seconds>,s=<hex HMAC-SHA256 of "call:<t>.<body>" with SERVICE_SECRET>
 * accepted for 10 minutes (services/*\/service_auth.py checks it). The same secret signs tile passes (models.ts).
 * SERVICE_SECRET is shared by the API and the services: a made-up value locally (dev/api.env.local and
 * docker-compose.yml), Secret Manager `serviceSecret` when deployed. The person's sign-in is passed on as well.
 */
import { createHmac } from 'crypto';
import { AccessError } from '../access';

let secret: string | null = null;
export async function serviceSecret(): Promise<string> {
  // the installation's own (deploy/.env): no outside secret store (Google Secret Manager removed, security review A11)
  if (!secret) { secret = process.env.SERVICE_SECRET || process.env.SECRET_serviceSecret || ''; }
  if (!secret) { throw new AccessError(503, 'Calls to the services are not set up (SERVICE_SECRET)'); }
  return secret;
}

/** A body serialised once and the headers that sign it (send `data` as it is). */
export async function signed(body: any, authorization: string): Promise<{ data: string, headers: Record<string, string> }> {
  const data = JSON.stringify(body), t = Math.floor(Date.now() / 1000);
  const s = createHmac('sha256', await serviceSecret()).update(`call:${t}.${data}`).digest('hex');
  return { data, headers: { 'content-type': 'application/json', authorization, 'x-deepdive-signature': `t=${t},s=${s}` } };
}
