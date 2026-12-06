/**
 * Who a request is from: the Keycloak access token it carries, whose issuer is OIDC_ISSUER
 * (e.g. https://id.example.com/realms/deepdive), checked against the realm's keys (OIDC_JWKS_URL, else the issuer's
 * own: the API may reach Keycloak at another address than browsers do) and its audience (OIDC_AUDIENCE, default
 * deepdive-app). The caller: uid (Keycloak's user id; people kept their Firebase uids when they moved), email,
 * email_verified, exp, and the token's other claims.
 */
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';

export interface SignedIn { uid: string; email?: string; email_verified?: boolean; exp: number; [k: string]: any; }

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
const issuer = () => (process.env.OIDC_ISSUER || '').replace(/\/$/, '');

async function fromKeycloak(token: string): Promise<SignedIn> {
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(process.env.OIDC_JWKS_URL || `${issuer()}/protocol/openid-connect/certs`), { cacheMaxAge: 10 * 60 * 1000 });
  }
  const { payload } = await jwtVerify(token, jwks, { issuer: issuer(), audience: process.env.OIDC_AUDIENCE || 'deepdive-app' });
  if (!payload.sub) { throw new Error('no subject'); }
  return { ...payload, uid: payload.sub, email: payload.email as string | undefined,
           email_verified: payload.email_verified === true, exp: Number(payload.exp) } as SignedIn;
}

/** The sign-in a token stands for; rejects one that is not valid (expired, forged, from elsewhere). */
export async function verifySignIn(token: string): Promise<SignedIn> {
  if (!token) { throw new Error('no token'); }
  if (!issuer()) { throw new Error('OIDC_ISSUER is not set'); }
  let iss = '';
  try { iss = String(decodeJwt(token).iss || '').replace(/\/$/, ''); } catch { /* not a JWT: refused below */ }
  if (iss !== issuer()) { throw new Error('not a sign-in of this platform'); }
  return fromKeycloak(token);
}
