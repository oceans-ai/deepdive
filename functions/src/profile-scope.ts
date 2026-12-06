/**
 * Which profile applies to an asset (the user's decision, 2026-11-27): one active profile per kind of asset at each
 * level, the nearest level winning.
 *
 *   organisation  the default for every asset of its kinds (scope missing or { kind: 'org' })
 *   client        a service provider's client's own: { kind: 'client', id: <assets-company id> }, for that client's assets
 *   site          a site's own (a country's rules, an offshore site's regime): { kind: 'site', id: <site id> }
 *
 * At one level, two active profiles never cover the same kind of asset: saving one that would asks to replace the other
 * (it becomes inactive). An asset takes its site's profile for its kind, else its client's, else the organisation's;
 * an inspection records which and why. The same rule in the app: frontend/src/app/services/profile.service.ts.
 */
export type ScopeKind = 'org' | 'client' | 'site';
export interface Scope { kind: ScopeKind; id?: string | null; name?: string | null; }

export const scopeOf = (p: any): Scope => p?.scope?.kind === 'client' || p?.scope?.kind === 'site'
  ? { kind: p.scope.kind, id: String(p.scope.id || ''), name: p.scope.name || null } : { kind: 'org' };
export const sameScope = (a: Scope, b: Scope) => a.kind === b.kind && (a.kind === 'org' || a.id === b.id);
const classesOf = (p: any): string[] => Array.isArray(p?.assetClasses) ? p.assetClasses : [];

/** The other active profiles at the same level covering one of the same kinds of asset. */
export function clashes(profiles: any[], key: string, assetClasses: string[], scope: Scope): any[] {
  return profiles.filter(p => p.status === 'active' && !p.deleted && p.key !== key && sameScope(scopeOf(p), scope)
                              && classesOf(p).some(c => assetClasses.includes(c)));
}

const RANK: Record<ScopeKind, number> = { site: 0, client: 1, org: 2 };

/**
 * The profile for an asset of a kind among an organisation's profiles (active ones), and the level it came from. The
 * asset's client is its site's (siteClientId: a site belongs to one client), else its own: one rule with the app's
 * views (org-context.service.ts clientIdOf).
 */
export function profileForAsset(profiles: any[], asset: any, assetClass?: string | null, siteClientId?: string | null): { profile: any, from: ScopeKind } | null {
  const clientId = siteClientId || asset?.companyId || null;
  const cls = assetClass ?? asset?.assetClass ?? null;
  if (!cls) { return null; }
  const fits = profiles.filter(p => p.status === 'active' && !p.deleted && classesOf(p).includes(cls)).filter(p => {
    const s = scopeOf(p);
    return s.kind === 'org' || (s.kind === 'client' && !!clientId && s.id === clientId) || (s.kind === 'site' && !!asset?.siteId && s.id === asset.siteId);
  });
  // the nearest level; at one level (data from before the rule) the latest made
  const best = fits.sort((a, b) => RANK[scopeOf(a).kind] - RANK[scopeOf(b).kind]
                                   || String(b.createdAt?.$time || b.createdAt || '').localeCompare(String(a.createdAt?.$time || a.createdAt || '')))[0];
  return best ? { profile: best, from: scopeOf(best).kind } : null;
}
