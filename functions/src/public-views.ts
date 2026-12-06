/**
 * The public API's shapes (integrations plan I1; docs/API.md, /v1/openapi.json): what an integration sees of sites,
 * assets, tags, inspections and findings, in the reads (api/public-reads.ts) and the events (jobs/events.ts) alike.
 * Fields are only ever added to these; the records behind them may change shape freely.
 */
import { Doc, Store } from './api/store';
import { ownerOf } from './access';

export const isoOf = (t: any): string | null => {
  if (t == null || t === '') { return null; }
  const d = new Date(t?.$time || (t?._seconds != null ? t._seconds * 1000 : null) || (t?.seconds != null ? t.seconds * 1000 : null) || t);
  return isNaN(+d) ? null : d.toISOString();
};
const num = (v: any) => { const n = Number(v); return v != null && v !== '' && isFinite(n) ? n : null; };
const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');
const tagsOf = (f: any) => Array.from(new Set<string>([...(f.assetTagIds || []), ...(f.manualTagIds || [])])).filter(id => !(f.excludedTagIds || []).includes(id));

export function siteView(s: Doc) {
  return { id: s.id, name: s.name || s.siteName || '', type: s.siteType || null, clientId: s.clientId || s.companyId || null,
           ownerOrgId: ownerOf(s), location: num(s.latitude) != null && num(s.longitude) != null ? { lat: num(s.latitude), lon: num(s.longitude) } : null,
           description: s.description || '', externalRefs: s.externalRefs || [] };
}

export function assetView(a: Doc) {
  return { id: a.id, name: a.assetName || a.name || '', assetClass: a.assetClass || a.assetType || null, industry: a.industry || null,
           siteId: a.siteId || null, clientId: a.companyId || null, ownerOrgId: a.ownerOrg || a.domain || null, workspaceOrgId: a.domain || null,
           location: num(a.latitude) != null && num(a.longitude) != null ? { lat: num(a.latitude), lon: num(a.longitude) } : null,
           externalRefs: a.externalRefs || [], createdAt: isoOf(a.createdAt || a.createdDate),
           link: appUrl() ? `${appUrl()}/dashboard/assets/${a.id}` : null };
}
/** The short form inside other shapes (events, findings). */
export function assetRef(a: Doc | null, id?: string | null) {
  if (!a) { return id ? { id, name: '' } : null; }
  return { id: a.id, name: a.assetName || a.name || '', assetClass: a.assetClass || a.assetType || null, siteId: a.siteId || null, externalRefs: a.externalRefs || [] };
}

export function tagView(t: Doc) {
  return { id: t.id, name: t.name || '', code: t.code || null, kind: t.kind || null, parentId: t.parentId || null, externalRefs: t.externalRefs || [] };
}

export function inspectionView(p: Doc) {
  const status = p.amendment?.status === 'open' ? 'amending' : p.sealed ? 'sealed' : 'in-progress';
  return { id: p.id, name: p.name || p.projectName || '', assetId: p.assetId || null, date: isoOf(p.inspectionDate)?.slice(0, 10) || null,
           endDate: isoOf(p.inspectionEndDate)?.slice(0, 10) || null, type: p.inspectionTypeTitle || p.inspectionType || p.projectType || null,
           methods: p.methods || [], status, sealed: p.sealed ? { revision: p.sealed.revision, at: isoOf(p.sealed.at), reportId: p.sealed.reportId || null } : null,
           workspaceOrgId: p.domain || null, ownerOrgId: p.ownerOrg || p.domain || null, reportNumber: p.reportNumber != null && p.reportNumber !== '' ? String(p.reportNumber) : null,
           externalRefs: p.externalRefs || [],
           profile: p.profile?.key ? { key: p.profile.key, version: p.profile.version ?? null, title: p.profile.title || null } : null,
           link: appUrl() ? `${appUrl()}/dashboard/projects/${p.id}` : null };
}
/** The short form inside other shapes (events). */
export const inspectionRef = (p: any) => p ? { id: p.id, name: p.name || p.projectName || '', date: isoOf(p.inspectionDate)?.slice(0, 10) || null } : null;

/** A finding, with its tags named (a cache of tags may be passed for many findings). */
export async function findingView(store: Store, f: Doc, tagCache?: Map<string, Doc | null>) {
  const ids = tagsOf(f).slice(0, 20);
  const tags = (await Promise.all(ids.map(async id => {
    if (tagCache?.has(id)) { return tagCache.get(id); }
    const t = await store.records.get('asset_tags', id).catch(() => null);
    tagCache?.set(id, t);
    return t;
  }))).filter(Boolean) as Doc[];
  return { id: f.id, inspectionId: f.projectId || null, assetId: f.assetId || null, defectClass: f.defectClass || null, severity: f.severity ?? null,
           kind: f.kind || null, origin: f.origin || null, reviewStatus: f.reviewStatus || 'unreviewed', status: f.status || 'open',
           confidence: f.confidence ?? null, imageId: f.imageId || null, note: f.note || '', values: f.values || {},
           tags: tags.map(t => ({ id: t.id, name: t.name || '', externalRefs: t.externalRefs || [] })), externalRefs: f.externalRefs || [],
           createdAt: isoOf(f.createdAt), updatedAt: isoOf(f.updatedAt),
           link: appUrl() && f.projectId ? `${appUrl()}/dashboard/projects/${f.projectId}/review?${f.imageId ? `item=${encodeURIComponent(f.imageId)}&` : ''}finding=${encodeURIComponent(f.id)}` : null };
}

/** A page of a list: sorted by id, after the cursor (the last id handed back), at most limit. */
export function pageOf<T extends { id: string }>(all: T[], q: any): { items: T[], cursor: string | null, more: boolean } {
  const limit = Math.max(1, Math.min(500, Number(q?.limit) || 100));
  const after = typeof q?.cursor === 'string' && q.cursor ? q.cursor : null;
  const sorted = all.slice().sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const from = after ? sorted.findIndex(x => x.id > after) : 0;
  const rest = from < 0 ? [] : sorted.slice(from);
  const items = rest.slice(0, limit);
  return { items, cursor: items.length ? items[items.length - 1].id : after, more: rest.length > limit };
}
