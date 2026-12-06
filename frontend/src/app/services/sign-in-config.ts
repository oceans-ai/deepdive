/**
 * How people sign in, and so which platform API the app talks to: the organisation's Keycloak (OIDC, its own sign-in
 * page); the API at environment.keycloak.apiUrl, or environment.apiUrl.
 */
import { environment } from '../../environments/environment';

export interface OidcConfig { issuer: string; clientId: string; }

export function oidcConfig(): OidcConfig {
  const k: any = (environment as any).keycloak;
  return { issuer: String(k.issuer).replace(/\/$/, ''), clientId: k.clientId };
}

/** The platform API's address. */
export function platformApiUrl(): string {
  const env: any = environment;
  return String(env.keycloak?.apiUrl || env.apiUrl || '').replace(/\/$/, '');
}
