/**
 * References in other systems on every record, and the asset register kept in step with another system's
 * (integrations plan I2; docs/ASSET-REGISTER.md): SAP's functional locations and equipment, Maximo's locations and
 * assets, an asset register in a spreadsheet.
 *
 *   PUT  /v1/sites/:id/external-refs           { refs: [{ system, kind: floc | equipment | other, id }] }   its editors
 *   PUT  /v1/inspections/:id/external-refs     the same (an order or notification number)
 *   PUT  /v1/findings/:id/external-refs        the same (a notification raised for it)
 *        (assets and tags: api/maintenance.ts)
 *   GET  /v1/orgs/:orgId/external-refs?system=&id=     the organisation's records carrying that reference
 *   POST /v1/orgs/:orgId/asset-register        { system, sites?, assets?, tags?, dryRun? }   matched by this system's
 *        references: made when new, changed where different, the rest untouched (nothing removed: those not in the file
 *        are listed). Everything checked first: one error and nothing is changed. dryRun: what would happen.
 *
 *     sites   [{ ref, name, clientId?, lat?, lon?, siteType?, description?, refKind? }]
 *     assets  [{ ref, name, site (a site's ref) | siteId, assetClass?, lat?, lon?, refKind? }]
 *     tags    [{ ref, asset (an asset's ref) | assetId, name, kind?, parent (a tag's ref)?, code?, description?, refKind? }]
 *     refKind: floc (the default for sites and assets), equipment (the default for tags) or other
 */
import { Router } from 'express';
import { AccessError, can, canEditAsset, canEditInOrg, canEditProject, canReadAsset } from '../access';
import { ownerFor } from '../identity/teams';
import { changesDb } from '../changes';
import { nameKey, withIndustry } from './assets';
import { handler } from './http';
import { Doc, Store } from './store';

const fail = (status: number, m: string) => new AccessError(status, m);
const bad = (m: string) => fail(400, m);
const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9_.:@~-]{1,300}$/.test(v);
const text = (v: any, n: number) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, n);
const num = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const KINDS = ['floc', 'equipment', 'other'];
export const MAX_ITEMS = 5000;

function refsOf(b: any): any[] {
  if (!Array.isArray(b?.refs) || b.refs.length > 20) { throw bad('refs: a list (at most 20)'); }
  return b.refs.map((r: any) => {
    const system = text(r?.system, 60), id = text(r?.id, 120), kind = KINDS.includes(r?.kind) ? r.kind : null;
    if (!system || !id || !kind) { throw bad('Each ref: { system, kind: floc | equipment | other, id }'); }
    return { system, kind, id };
  });
}
/** The record's references with this one in it (others' kept). */
const withRef = (refs: any[] | undefined, system: string, kind: string, id: string) =>
  [...(refs || []).filter(r => !(r.system === system && r.id === id)), { system, kind, id }];
const refIn = (d: Doc, system: string) => (d.externalRefs || []).find((r: any) => r.system === system)?.id as string | undefined;

export function assetRegisterRoutes(store: Store): Router {
  const r = Router();

  // ---------- references on sites, inspections and findings
  const refRoute = (path: string, kind: 'sites' | 'projects' | 'findings', may: (d: Doc, uid: string) => Promise<boolean>) =>
    r.put(path, handler(async (req: any, res) => {
      const d = okId(req.params.id) ? await store.records.get(kind, req.params.id) : null;
      if (!d || d.deleted) { throw fail(404, 'Not found'); }
      if (!(await may(d, res.locals.uid))) { throw fail(403, 'Its editors set its references'); }
      const refs = refsOf(req.body);
      await store.records.update(kind, d.id, () => ({ externalRefs: refs }));
      res.json({ refs });
    }));
  refRoute('/v1/sites/:id/external-refs', 'sites', (d, uid) => can(uid, 'contribute', { site: d }));
  refRoute('/v1/inspections/:id/external-refs', 'projects', (d, uid) => canEditProject(d, uid));
  refRoute('/v1/findings/:id/external-refs', 'findings', async (d, uid) => canEditAsset(await store.records.get('assets', d.assetId), uid));

  // ---------- the organisation's records carrying a reference
  r.get('/v1/orgs/:orgId/external-refs', handler(async (req: any, res) => {
    const orgId = String(req.params.orgId), uid = res.locals.uid;
    const system = text(req.query.system, 60), id = text(req.query.id, 120);
    if (!system || !id) { throw bad('Which reference: ?system=&id='); }
    const db = await changesDb();
    const rows = (await db.query(`select kind, id, data from records where kind = any($1) and data @> $2::jsonb
      and (data->>'domain' = $3 or data->>'ownerOrg' = $3) limit 50`,
      [['sites', 'assets', 'asset_tags', 'projects', 'findings'], JSON.stringify({ externalRefs: [{ system, id }] }), orgId])).rows;
    const PUBLIC: Record<string, string> = { sites: 'site', assets: 'asset', asset_tags: 'tag', projects: 'inspection', findings: 'finding' };
    const out: any[] = [];
    for (const x of rows) {
      const d = { ...x.data, id: x.id };
      if (d.deleted) { continue; }
      const ok = x.kind === 'sites' ? await can(uid, 'view', { site: d })
        : await canReadAsset(await store.records.get('assets', x.kind === 'assets' ? x.id : d.assetId), uid);
      if (ok) { out.push({ kind: PUBLIC[x.kind], id: x.id, name: d.assetName || d.name || '', assetId: x.kind === 'assets' ? x.id : d.assetId || null }); }
    }
    res.json({ matches: out });
  }));

  // ---------- the asset register, in step with another system's
  r.post('/v1/orgs/:orgId/asset-register', handler(async (req: any, res) => {
    const orgId = String(req.params.orgId), uid = res.locals.uid, b = req.body || {};
    if (!(await store.records.get('organisations', orgId))) { throw fail(404, 'Not found'); }
    if (!(await canEditInOrg(orgId, uid))) { throw fail(403, 'Its editors keep its asset register'); }
    const system = text(b.system, 60);
    if (!system) { throw bad('system: the other system\'s name, e.g. SAP'); }
    const list = (k: string) => { const v = b[k] == null ? [] : b[k]; if (!Array.isArray(v) || v.length > MAX_ITEMS) { throw bad(`${k}: a list (at most ${MAX_ITEMS})`); } return v; };
    const sitesIn = list('sites'), assetsIn = list('assets'), tagsIn = list('tags');
    const errors: { kind: string, i: number, ref: string, why: string }[] = [];
    const err = (kind: string, i: number, ref: string, why: string) => { if (errors.length < 500) { errors.push({ kind, i, ref, why }); } };

    // what the organisation has with this system's references
    const db = await changesDb();
    const held = (await db.query(`select kind, id, data from records where kind = any($1) and data @> $2::jsonb
      and (data->>'domain' = $3 or data->>'ownerOrg' = $3) and coalesce(data->>'deleted', 'false') <> 'true'`,
      [['sites', 'assets', 'asset_tags'], JSON.stringify({ externalRefs: [{ system }] }), orgId])).rows.map((x: any) => ({ ...x.data, id: x.id, _kind: x.kind }));
    const byRef = (kind: string) => new Map<string, Doc>(held.filter((d: any) => d._kind === kind).map((d: any) => [refIn(d, system)!, d]).filter(([k]: any) => !!k) as any);
    const heldSites = byRef('sites'), heldAssets = byRef('assets'), heldTags = byRef('asset_tags');

    const refOf = (x: any, kind: string, i: number) => { const ref = text(x?.ref, 120); if (!ref) { err(kind, i, '', 'ref: its id in the other system'); } return ref; };
    const kindOf = (x: any, def: string, kind: string, i: number, ref: string) => {
      const k = x?.refKind == null ? def : x.refKind;
      if (!KINDS.includes(k)) { err(kind, i, ref, 'refKind: floc, equipment or other'); }
      return k;
    };
    const dup = (kind: string) => { const seen = new Set<string>(); return (ref: string, i: number) => { if (ref && seen.has(ref)) { err(kind, i, ref, 'The same ref twice in the file'); } seen.add(ref); }; };

    type Plan = { op: 'create' | 'update' | 'same', ref: string, id: string | null, set: any, refKind: string };
    // sites
    const sitePlans = new Map<string, Plan>(), dupSite = dup('site');
    for (const [i, x] of sitesIn.entries()) {
      const ref = refOf(x, 'site', i); dupSite(ref, i);
      const name = text(x?.name, 300); if (!name) { err('site', i, ref, 'name'); }
      const refKind = kindOf(x, 'floc', 'site', i, ref);
      const clientId = x?.clientId ? text(x.clientId, 300) : null;
      if (clientId && !(await store.records.get('assets-company' as any, clientId))) { err('site', i, ref, `No such client: ${clientId}`); }
      const want: any = { name, ...(x?.clientId !== undefined ? { clientId } : {}), ...(x?.lat !== undefined ? { latitude: num(x.lat) } : {}),
                          ...(x?.lon !== undefined ? { longitude: num(x.lon) } : {}), ...(x?.siteType !== undefined ? { siteType: text(x.siteType, 100) || null } : {}),
                          ...(x?.description !== undefined ? { description: text(x.description, 5000) } : {}) };
      const had = heldSites.get(ref);
      if (had && !(await can(uid, 'contribute', { site: had }))) { err('site', i, ref, 'You can\'t change this site'); }
      const set = had ? Object.fromEntries(Object.entries(want).filter(([k, v]) => (had as any)[k] !== v)) : want;
      sitePlans.set(ref, { op: !had ? 'create' : Object.keys(set).length ? 'update' : 'same', ref, id: had?.id || null, set, refKind });
    }
    const siteFor = async (x: any, i: number, ref: string): Promise<{ id: string | null, newRef: string | null, clientId: string | null } | null> => {
      if (x?.site) {
        const sref = text(x.site, 120);
        const p = sitePlans.get(sref), h = heldSites.get(sref);
        if (h && !(await can(uid, 'contribute', { site: h }))) { err('asset', i, ref, `You can't add assets to this site: ${sref}`); return null; }
        if (p) { return { id: p.id, newRef: p.id ? null : sref, clientId: p.set.clientId ?? h?.clientId ?? null }; }
        if (h) { return { id: h.id, newRef: null, clientId: h.clientId || null }; }
        err('asset', i, ref, `No site with ref ${sref}`); return null;
      }
      if (x?.siteId) {
        const s = okId(x.siteId) ? await store.records.get('sites', x.siteId) : null;
        if (!s || s.deleted || ![s.domain, s.ownerOrg].includes(orgId)) { err('asset', i, ref, `No such site here: ${x.siteId}`); return null; }
        if (!(await can(uid, 'contribute', { site: s }))) { err('asset', i, ref, `You can't add assets to this site: ${x.siteId}`); return null; }
        return { id: s.id, newRef: null, clientId: s.clientId || null };
      }
      return { id: null, newRef: null, clientId: null };
    };
    // assets
    const assetPlans = new Map<string, Plan & { siteRef: string | null, clientId: string | null }>(), dupAsset = dup('asset');
    for (const [i, x] of assetsIn.entries()) {
      const ref = refOf(x, 'asset', i); dupAsset(ref, i);
      const name = text(x?.name, 300); if (!name) { err('asset', i, ref, 'name'); }
      const refKind = kindOf(x, 'floc', 'asset', i, ref);
      const site = await siteFor(x, i, ref);
      const want: any = { assetName: name, ...(x?.assetClass !== undefined ? { assetClass: text(x.assetClass, 80) || null } : {}),
                          ...(site?.id && (x?.site || x?.siteId) ? { siteId: site.id } : {}),
                          ...(x?.lat !== undefined ? { latitude: num(x.lat) } : {}), ...(x?.lon !== undefined ? { longitude: num(x.lon) } : {}) };
      const had = heldAssets.get(ref);
      if (had && !(await canEditAsset(had, uid))) { err('asset', i, ref, 'You can\'t change this asset'); }
      const set = had ? Object.fromEntries(Object.entries(want).filter(([k, v]) => (had as any)[k] !== v)) : want;
      assetPlans.set(ref, { op: !had ? 'create' : Object.keys(set).length || site?.newRef ? 'update' : 'same', ref, id: had?.id || null, set, refKind,
                            siteRef: site?.newRef || null, clientId: site?.clientId ?? null });
    }
    // tags: each on an asset (of the file or held), under a parent of the same asset
    const tagPlans = new Map<string, Plan & { assetRef: string | null, assetId: string | null, parentRef: string | null, depth: number }>(), dupTag = dup('tag');
    for (const [i, x] of tagsIn.entries()) {
      const ref = refOf(x, 'tag', i); dupTag(ref, i);
      const name = text(x?.name, 200); if (!name) { err('tag', i, ref, 'name'); }
      const refKind = kindOf(x, 'equipment', 'tag', i, ref);
      let assetId: string | null = null, assetRef: string | null = null;
      if (x?.asset) {
        const aref = text(x.asset, 120), p = assetPlans.get(aref), h = heldAssets.get(aref);
        if (h && !(await canEditAsset(h, uid))) { err('tag', i, ref, `You can't change this asset: ${aref}`); }
        else if (p?.id || h) { assetId = (p?.id || h!.id); } else if (p) { assetRef = aref; } else { err('tag', i, ref, `No asset with ref ${aref}`); }
      } else if (x?.assetId) {
        const a = okId(x.assetId) ? await store.records.get('assets', x.assetId) : null;
        if (!a || a.deleted || ![a.domain, a.ownerOrg].includes(orgId)) { err('tag', i, ref, `No such asset here: ${x.assetId}`); }
        else if (!(await canEditAsset(a, uid))) { err('tag', i, ref, `You can't change this asset: ${x.assetId}`); } else { assetId = a.id; }
      } else { err('tag', i, ref, 'asset: the asset\'s ref (or assetId)'); }
      const want: any = { name, nameKey: nameKey(name), ...(x?.kind !== undefined ? { kind: text(x.kind, 50) || 'component' } : {}),
                          ...(x?.code !== undefined ? { code: text(x.code, 100) } : {}), ...(x?.description !== undefined ? { description: text(x.description, 5000) } : {}) };
      const had = heldTags.get(ref);
      if (had && assetId && had.assetId !== assetId) { err('tag', i, ref, 'This tag is on another asset: it can\'t move'); }
      const set = had ? Object.fromEntries(Object.entries(want).filter(([k, v]) => (had as any)[k] !== v)) : want;
      tagPlans.set(ref, { op: !had ? 'create' : Object.keys(set).length ? 'update' : 'same', ref, id: had?.id || null, set, refKind,
                          assetRef, assetId: assetId || had?.assetId || null, parentRef: x?.parent ? text(x.parent, 120) : null, depth: 0 });
    }
    // parents: in the file or held, on the same asset, no loops
    for (const [ref, t] of tagPlans) {
      const seen = new Set<string>([ref]);
      let p = t.parentRef, depth = 0;
      while (p) {
        if (seen.has(p)) { err('tag', -1, ref, 'Its parents go round in a loop'); break; }
        seen.add(p); depth++;
        const pp = tagPlans.get(p), ph = heldTags.get(p);
        if (!pp && !ph) { err('tag', -1, ref, `No tag with ref ${p} (its parent)`); break; }
        if (p === t.parentRef) {
          const parentAsset = pp ? (pp.assetId || pp.assetRef) : ph!.assetId, mine = t.assetId || t.assetRef;
          if (parentAsset !== mine) { err('tag', -1, ref, 'Its parent is on another asset'); break; }
        }
        p = pp ? pp.parentRef : null;
      }
      t.depth = depth;
      // a parent given that isn't the one it has: changed
      const had = heldTags.get(ref);
      if (had && t.parentRef && t.op === 'same') {
        const pid = tagPlans.get(t.parentRef)?.id ?? heldTags.get(t.parentRef)?.id ?? null;
        if (!pid || (had.parentId || null) !== pid) { t.op = 'update'; }
      }
    }

    // what isn't in the file (listed, never removed)
    const notInFile = {
      sites: [...heldSites].filter(([ref]) => !sitePlans.has(ref)).map(([ref, d]) => ({ ref, id: d.id, name: d.name || '' })).slice(0, 1000),
      assets: [...heldAssets].filter(([ref]) => !assetPlans.has(ref)).map(([ref, d]) => ({ ref, id: d.id, name: d.assetName || '' })).slice(0, 1000),
      tags: [...heldTags].filter(([ref]) => !tagPlans.has(ref)).map(([ref, d]) => ({ ref, id: d.id, name: d.name || '' })).slice(0, 1000),
    };
    const count = (m: Map<string, Plan>) => ({ create: [...m.values()].filter(p => p.op === 'create').length,
      update: [...m.values()].filter(p => p.op === 'update').length, same: [...m.values()].filter(p => p.op === 'same').length });
    const summary = { sites: count(sitePlans), assets: count(assetPlans), tags: count(tagPlans) };
    if (errors.length || b.dryRun) {
      res.status(errors.length && !b.dryRun ? 400 : 200).json({ dryRun: !!b.dryRun, done: false, summary, errors, notInFile,
        message: errors.length ? `${errors.length} problem${errors.length === 1 ? '' : 's'}: nothing changed` : 'Nothing changed (a dry run)' });
      return;
    }

    // apply: sites, assets, then tags parents first
    const now = new Date(), ids: Record<string, string> = {};
    for (const p of sitePlans.values()) {
      if (p.op === 'create') {
        const ownerOrg = await ownerFor(store, orgId, p.set.clientId || null);
        p.id = await store.records.add('sites', { clientId: null, latitude: null, longitude: null, ...p.set, domain: orgId, ...(ownerOrg ? { ownerOrg } : {}),
          users: [uid], createdBy: uid, createdDate: now, externalRefs: [{ system, kind: p.refKind, id: p.ref }], source: 'register' });
      } else if (p.op === 'update') {
        await store.records.update('sites', p.id!, cur => ({ ...p.set, externalRefs: withRef(cur.externalRefs, system, p.refKind, p.ref), lastUpdatedBy: uid }));
      }
      ids[`site:${p.ref}`] = p.id!;
    }
    for (const p of assetPlans.values()) {
      if (p.siteRef) { p.set.siteId = sitePlans.get(p.siteRef)!.id; }
      if (p.op === 'create') {
        const site = p.set.siteId ? await store.records.get('sites', p.set.siteId) : null;
        const companyId = site?.clientId || null;
        const data = await withIndustry(store, { ...p.set, ...(companyId ? { companyId } : {}) }, { domain: orgId });
        const ownerOrg = await ownerFor(store, orgId, companyId);
        p.id = await store.records.add('assets', { ...data, domain: orgId, ...(ownerOrg ? { ownerOrg } : {}), users: [uid], createdBy: uid, createdTime: now,
          externalRefs: [{ system, kind: p.refKind, id: p.ref }], source: 'register', deleted: false });
      } else if (p.op === 'update') {
        const had = heldAssets.get(p.ref)!;
        if ('assetClass' in p.set) { await withIndustry(store, p.set, had); }
        await store.records.update('assets', p.id!, cur => ({ ...p.set, externalRefs: withRef(cur.externalRefs, system, p.refKind, p.ref), lastUpdatedBy: uid }));
      }
      ids[`asset:${p.ref}`] = p.id!;
    }
    const tags = [...tagPlans.values()].sort((a, b2) => a.depth - b2.depth);
    for (const p of tags) {
      const assetId = p.assetId || assetPlans.get(p.assetRef!)!.id!;
      const parentId = p.parentRef ? (tagPlans.get(p.parentRef)?.id || heldTags.get(p.parentRef)?.id || null) : null;
      if (p.op === 'create') {
        const asset = await store.records.get('assets', assetId);
        p.id = await store.records.add('asset_tags', { kind: 'component', ...p.set, parentId, assetId, domain: asset?.domain || orgId, companyId: asset?.companyId || null,
          placements: [], streams: [{ type: 'findings' }], source: 'register', createdBy: uid, createdAt: now, updatedAt: now,
          externalRefs: [{ system, kind: p.refKind, id: p.ref }] });
      } else {
        const had = heldTags.get(p.ref)!;
        const parentChanged = p.parentRef !== null && (had.parentId || null) !== parentId;
        if (p.op === 'update' || parentChanged) {
          await store.records.update('asset_tags', p.id!, cur => ({ ...p.set, ...(parentChanged ? { parentId } : {}),
            externalRefs: withRef(cur.externalRefs, system, p.refKind, p.ref), updatedAt: now, updatedBy: uid }));
        }
      }
      ids[`tag:${p.ref}`] = p.id!;
    }
    res.json({ dryRun: false, done: true, summary, errors: [], ids, notInFile });
  }));

  return r;
}
