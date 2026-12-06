/**
 * Measurement limits (the timeline plan, B3, 2026-11-13): the value a measurement must not pass, and an earlier warning,
 * for trends (how close each tag is) and projections (B4: when it will get there).
 *
 *   profile        `limits: [{ key, limit, warn?, relativeTo?: 'nominal', basis, draft }]`: drafted from the standards
 *                  the profile references ("informed by"), for industry experts to review. relativeTo 'nominal': limit
 *                  and warn are percentages of the tag's nominal value (wall thickness: 80 % of nominal)
 *   organisation   organisations.limits: { [assetClass]: { [key]: { limit, warn?, relativeTo? } } }
 *   tag            asset_tags.limits: { [key]: { limit, warn? } } (absolute), and asset_tags.nominals: { [key]: value }
 *
 * The tag's own wins, then the organisation's, then the profile's. Which way is worse is the measurement's (packs.ts
 * `worse`): a limit is a floor for measurements worse going down (wall thickness, burial depth), a ceiling otherwise.
 */
import { Doc, Store } from './api/store';
import { profilesOfAsset } from './schedule';

export interface LimitDef { key: string; limit: number; warn: number | null; relativeTo: 'nominal' | null; basis: string | null; draft: boolean;
                            from: 'profile' | 'organisation'; }

const num = (v: any): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** The asset class's limits: the profile's, with the organisation's over them. */
export async function classLimits(store: Store, asset: Doc, org?: Doc | null): Promise<Record<string, LimitDef>> {
  const { own, library } = await profilesOfAsset(store, asset);
  const from = own?.limits?.length ? own : library;
  const out: Record<string, LimitDef> = {};
  (from?.limits || []).forEach((l: any) => {
    const limit = num(l.limit);
    if (!l?.key || limit === null) { return; }
    out[l.key] = { key: l.key, limit, warn: num(l.warn), relativeTo: l.relativeTo === 'nominal' ? 'nominal' : null, basis: l.basis || null,
                   draft: !!l.draft, from: 'profile' };
  });
  const o = org !== undefined ? org : (asset.domain ? await store.records.get('organisations', asset.domain).catch(() => null) : null);
  Object.entries(((o?.limits || {})[asset.assetClass] || {}) as Record<string, any>).forEach(([key, l]) => {
    const limit = num(l?.limit);
    if (limit === null) { return; }
    out[key] = { key, limit, warn: num(l.warn), relativeTo: l.relativeTo === 'nominal' ? 'nominal' : null, basis: out[key]?.basis || null, draft: false,
                 from: 'organisation' };
  });
  return out;
}

/** A limit as given (an organisation's or a tag's), checked: { limit, warn?, relativeTo? } or null (removed). */
export function checkedLimit(v: any, what: string, relativeAllowed = true): any {
  if (v === null) { return null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) { throw new Error(`${what}: { limit, warn? }`); }
  const limit = num(v.limit), warn = num(v.warn);
  if (limit === null) { throw new Error(`${what}: a number for the limit`); }
  if (v.warn !== undefined && v.warn !== null && v.warn !== '' && warn === null) { throw new Error(`${what}: a number for the warning`); }
  const relativeTo = relativeAllowed && v.relativeTo === 'nominal' ? 'nominal' : null;
  if (relativeTo && !(limit > 0 && limit <= 200)) { throw new Error(`${what}: a percentage of nominal from 0 to 200`); }
  return { limit, warn, relativeTo };
}
