/**
 * Assets, their tags, and the labels that place tags on drawings and models, through the API instead of the
 * browser's database SDK (platform plan, step 3). Jobs then work out what follows (tags from labels: jobs/evidence.ts
 * syncLabels, as for labels written any other way).
 *
 *   POST   /v1/assets                     { assetName, ... }   a new asset, in the caller's organisation, listing them
 *   PATCH  /v1/assets/:id                 { ... }    anything but its organisation, its people and who made it
 *   POST   /v1/assets/:id/tags            { name, kind, parentId?, code?, description?, thermalMax?, thermalDelta? }
 *   PATCH  /v1/tags/:id                   { the same }
 *   POST   /v1/assets/:id/tags/from-profile   { profile: { key, version, components } }   the profile's components
 *                                         the asset hasn't got yet (by name), under their parents; how many were added
 *   POST   /v1/drawings/:id/labels        { id?, title, point: {x, y}, area? }   place or move a tag on a drawing
 *   DELETE /v1/drawings/:id/labels/:labelId
 *   PATCH  /v1/drawings/:id               { labelsFile?, levels?, title?, panelLayers? }
 *   POST   /v1/models/:id/labels          { id?, title, point3d: [x, y, z], polygon3d?: [[x, y, z], ...] }
 *   DELETE /v1/models/:id/labels/:labelId
 *   PATCH  /v1/models/:id                 { projectId?, upAxis?, title? }
 *
 * For those who may change the asset (a new asset: anyone outside an organisation, else its editors).
 */
import { randomUUID } from 'crypto';
import { Router } from 'express';
import { AccessError, canEditInOrg } from '../access';
import { ownerFor } from '../identity/teams';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';
import { assetFor, projectFor } from './guards';
import { checkedSpec, classOfAsset, industryOfClass, packsOf } from '../packs';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const num = (v: any) => typeof v === 'number' && Number.isFinite(v);
const text = (v: any, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
export const nameKey = (n: any) => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Fields of an asset no one changes through it: its organisation and people (organisation and sharing routes), who
 *  made it, and what the deletion route keeps. */
// (jacket, substructure: their own routes check them, api/jacket-map.ts and api/subsea-map.ts)
// (ownerOrg: worked out from its organisation and client, never sent: the security review of 2026-11-30, T2)
const ASSET_FIXED = ['id', 'domain', 'ownerOrg', 'users', 'createdBy', 'transferBy', 'deleted', 'deletedDate', 'deletedBy', 'memberIds', 'jacket', 'substructure'];
/** A wind turbine's foundation (step D7): offshore unless onshore; '' when not said. */
export const FOUNDATIONS = ['onshore', 'monopile', 'jacket', 'gravity-base', 'suction-bucket', 'tripod', 'floating'];

function assetFields(b: any): any {
  const data = fromWire(b || {});
  const keys = Object.keys(data);
  if (keys.length > 200 || keys.some(k => !/^[A-Za-z][\w-]{0,80}$/.test(k))) { throw bad('Unknown fields'); }
  ASSET_FIXED.forEach(k => delete data[k]);
  // its picture: one uploaded as an asset's (filelinks.ts asset-picture), or a web address (T1)
  if (data.assetsImage && typeof data.assetsImage === 'object' && typeof data.assetsImage.link === 'string' && data.assetsImage.link
      && !/^https?:\/\//.test(data.assetsImage.link) && !/^assets\/[A-Za-z0-9._-]+$/.test(data.assetsImage.link)) {
    throw bad('The asset\'s picture is one uploaded for it');
  }
  if ('foundation' in data && data.foundation !== '' && data.foundation !== null && !FOUNDATIONS.includes(data.foundation)) {
    throw bad(`The foundation: one of ${FOUNDATIONS.join(', ')}`);
  }
  return data;
}

/** Its industry: its kind of asset's (packs.ts industryOfClass), never typed (2026-11-22). */
export async function withIndustry(store: Store, data: any, had: any = null): Promise<any> {
  const cls = classOfAsset({ ...(had || {}), ...data });
  if (!cls) { delete data.industry; return data; }
  const domain = data.domain || had?.domain;
  const org = domain ? await store.records.get('organisations', domain) : null;
  data.industry = industryOfClass(cls, org ? packsOf(org) : []);
  return data;
}

/** Its specification (Details › Specification: design code, material, design pressure…) checked against its class's. */
function withSpec(data: any, had: any = null): any {
  if (!('spec' in data)) { return data; }
  try { data.spec = checkedSpec(classOfAsset({ ...(had || {}), ...data }), data.spec); } catch (e: any) { throw bad(e.message); }
  return data;
}

/** A site of this organisation's own (or none). */
async function siteOfOrg(store: Store, domain: string | null, siteId: any) {
  if (!siteId) { return; }
  const s = typeof siteId === 'string' ? await store.records.get('sites', siteId) : null;
  if (!s || s.deleted) { throw bad('No such site'); }
  if (!domain || s.domain !== domain) { throw new AccessError(403, 'That site is another organisation\'s'); }
}

export async function createAsset(store: Store, uid: string, b: any) {
  const data = withSpec(assetFields(b));
  if (!text(data.assetName).trim()) { throw bad('An asset has a name (assetName)'); }
  const u = await store.records.get('users', uid);
  const domain = u?.domain || u?.serviceAccount?.orgId || null;     // a service account's: its organisation's
  await withIndustry(store, data, { domain });
  if (!domain) { throw new AccessError(409, require('./account').NO_ORGANISATION); }      // work is always in an organisation
  if (!(await canEditInOrg(domain, uid))) { throw new AccessError(403, 'You can\'t add assets to this organisation'); }
  await siteOfOrg(store, domain, data.siteId);
  const ownerOrg = await ownerFor(store, domain, data.companyId);   // a client's enterprise (organisations on grants); only its own client
  const id = await store.records.add('assets', { ...data, domain, ...(ownerOrg ? { ownerOrg } : {}), users: [uid], createdBy: uid,
                                                 createdTime: data.createdTime || new Date() });
  return { id };
}

export async function updateAsset(store: Store, uid: string, id: string, b: any) {
  const data = assetFields(b);
  if (!Object.keys(data).length) { throw bad('Nothing to change'); }
  if ('assetName' in data && !text(data.assetName).trim()) { throw bad('An asset has a name (assetName)'); }
  const had = await assetFor(store, id, uid, true);
  // another site or client: of its own organisation; who owns it follows (T2, T3)
  if ('siteId' in data) { await siteOfOrg(store, had.domain || null, data.siteId); }
  if ('companyId' in data) {
    const owner = await ownerFor(store, had.domain || null, data.companyId || null);
    data.ownerOrg = owner || had.domain || null;
  }
  withSpec(data, had);
  if ('industry' in data || 'assetClass' in data) { await withIndustry(store, data, had); }
  await store.records.update('assets', id, cur => ({ ...data, lastUpdatedBy: uid, ...(cur.createdBy ? {} : { createdBy: uid }) }));
  return { id };
}

const nOrNull = (v: any) => v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v);

function tagFields(b: any, partial: boolean): any {
  const data: any = {};
  const has = (k: string) => !partial || b?.[k] !== undefined;
  if (has('name')) {
    data.name = text(b?.name, 200).trim();
    if (!data.name) { throw bad('A tag has a name'); }
    data.nameKey = nameKey(data.name);
  }
  if (has('kind')) { data.kind = text(b?.kind, 50) || 'component'; }
  if (has('parentId')) { data.parentId = b?.parentId ? text(b.parentId, 300) : null; if (data.parentId && !okId(data.parentId)) { throw bad('Which parent (parentId)'); } }
  if (has('code')) { data.code = text(b?.code, 100).trim(); }
  if (has('description')) { data.description = text(b?.description, 5000).trim(); }
  if (has('thermalMax') || has('thermalDelta')) {
    const max = nOrNull(b?.thermalMax), delta = nOrNull(b?.thermalDelta);
    // its own thermal limit, overriding the profile's (functions/src/thermal.ts)
    data.thermal = max == null && delta == null ? null : { maxTemp: max, maxDeltaT: delta };
  }
  return data;
}

/** A parent tag must be one of the same asset's. */
async function checkParent(store: Store, assetId: string, parentId: string | null, self?: string) {
  if (!parentId) { return; }
  if (parentId === self) { throw bad('A tag can\'t be under itself'); }
  const p = await store.records.get('asset_tags', parentId);
  if (!p || p.assetId !== assetId) { throw bad('The parent is another asset\'s tag'); }
}

export async function addTag(store: Store, uid: string, assetId: string, b: any) {
  const asset = await assetFor(store, assetId, uid, true);
  const data = tagFields(b, false);
  await checkParent(store, assetId, data.parentId);
  const id = await store.records.add('asset_tags', {
    ...data, assetId, domain: asset.domain || null, companyId: asset.companyId || null,
    placements: [], streams: [{ type: 'findings' }], source: 'manual', createdBy: uid, createdAt: new Date(), updatedAt: new Date(),
  });
  return { id };
}

export async function updateTag(store: Store, uid: string, id: string, b: any) {
  if (!okId(id)) { throw bad('Which tag'); }
  const tag = await store.records.get('asset_tags', id);
  if (!tag) { throw new AccessError(404, 'Not found'); }
  await assetFor(store, tag.assetId, uid, true);
  const data = tagFields(b, true);
  if (!Object.keys(data).length) { throw bad('Nothing to change'); }
  if ('parentId' in data) { await checkParent(store, tag.assetId, data.parentId, id); }
  await store.records.update('asset_tags', id, () => ({ ...data, updatedAt: new Date(), updatedBy: uid }));
  return { id };
}

export async function tagsFromProfile(store: Store, uid: string, assetId: string, b: any) {
  const asset = await assetFor(store, assetId, uid, true);
  const profile = b?.profile;
  const components: any[] = Array.isArray(profile?.components) ? profile.components : null as any;
  if (!components || !okId(profile.key) || components.length > 2000) { throw bad('Which profile (profile: key, version, components)'); }
  const existing = await store.records.list('asset_tags', { assetId });
  const idByKey = new Map<string, string>();
  existing.forEach(t => components.filter(c => nameKey(c.name) === t.nameKey).forEach(c => idByKey.set(c.key, t.id)));
  const made: { id: string, data: any }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null) => components.filter(c => (c.parent || null) === parent).forEach(c => {
    if (seen.has(c.key)) { return; }            // a loop in the profile's tree
    seen.add(c.key);
    if (!idByKey.has(c.key) && text(c.name, 200).trim()) {
      const id = randomUUID().replace(/-/g, '').slice(0, 20);
      idByKey.set(c.key, id);
      made.push({ id, data: {
        name: text(c.name, 200).trim(), nameKey: nameKey(c.name), kind: 'component', parentId: parent ? idByKey.get(parent) || null : null,
        code: text(c.code, 100), description: text(c.description, 5000), assetId, domain: asset.domain || null, companyId: asset.companyId || null,
        placements: [], streams: Array.isArray(c.streams) && c.streams.length ? c.streams : [{ type: 'findings' }],
        source: 'profile', profile: { key: profile.key, version: profile.version ?? null, componentKey: text(c.key, 200) },
        createdBy: uid, createdAt: new Date(), updatedAt: new Date(),
      } });
    }
    walk(c.key);
  });
  walk(null);
  for (let i = 0; i < made.length; i += 400) {
    await store.records.transaction(async tx => { made.slice(i, i + 400).forEach(m => tx.set('asset_tags', m.id, m.data)); });
  }
  return { added: made.length };
}

type Holder = 'technical-drawing' | 'models';
const labelsPath = (kind: Holder, id: string) => `${kind}/${id}/annotations/labels`;

/** A drawing or model the caller may change (its asset's editors). */
async function holderFor(store: Store, kind: Holder, id: string, uid: string): Promise<Doc> {
  if (!okId(id)) { throw bad('Which one (id)'); }
  const r = await store.records.get(kind, id);
  if (!r || r.deleted) { throw new AccessError(404, 'Not found'); }
  await assetFor(store, r.assetId, uid, true);
  return r;
}

const labelTitle = (b: any) => {
  const title = typeof b?.title === 'string' ? b.title.trim() : '';
  if (!title || title.length > 200) { throw bad('A tag needs a name (title, up to 200 characters)'); }
  return title;
};

export async function placeOnDrawing(store: Store, uid: string, drawingId: string, b: any) {
  const title = labelTitle(b);
  if (!b.point || !num(b.point.x) || !num(b.point.y)) { throw bad('Say where the tag is (point: x, y)'); }
  const a = b.area;
  if (a && !(num(a.x) && num(a.y) && num(a.w) && num(a.h))) { throw bad('An area needs x, y, w and h'); }
  await holderFor(store, 'technical-drawing', drawingId, uid);
  let id = '';
  await store.updateLabels(labelsPath('technical-drawing', drawingId), labels => {
    const key = title.toLowerCase();
    const existing = labels.find(l => (b.id && l.id === b.id) || String(l.title || '').trim().toLowerCase() === key);
    id = existing?.id || (okId(b.id) && b.id) || randomUUID();
    const next = { id, title, point: { x: b.point.x, y: b.point.y }, ...(a ? { area: { x: a.x, y: a.y, w: a.w, h: a.h } } : {}) };
    return [...labels.filter(l => l !== existing), next];
  });
  return { id };
}

export async function placeOnModel(store: Store, uid: string, modelId: string, b: any) {
  const title = labelTitle(b);
  const xyz = (p: any) => Array.isArray(p) && p.length === 3 && p.every(num);
  if (!xyz(b.point3d)) { throw bad('Say where the tag is (point3d: [x, y, z])'); }
  if (b.polygon3d && !(Array.isArray(b.polygon3d) && b.polygon3d.length <= 1000 && b.polygon3d.every(xyz))) { throw bad('An area is a list of [x, y, z] points (polygon3d)'); }
  await holderFor(store, 'models', modelId, uid);
  let id = '';
  await store.updateLabels(labelsPath('models', modelId), labels => {
    const key = title.toLowerCase();
    const existing = labels.find(l => (b.id && l.id === b.id) || String(l.title || '').trim().toLowerCase() === key);
    id = existing?.id || (okId(b.id) && b.id) || randomUUID();
    // Firestore can't keep lists in lists: an area's points are kept as {xyz: [x, y, z]}
    const next: any = { ...(existing || {}), id, title, point3d: b.point3d };
    if (b.polygon3d) { next.polygon3d = b.polygon3d.map((p: number[]) => ({ xyz: p })); } else { delete next.polygon3d; }
    return [...labels.filter(l => l !== existing), next];
  });
  return { id };
}

export async function removeLabel(store: Store, uid: string, kind: Holder, id: string, labelId: string) {
  await holderFor(store, kind, id, uid);
  await store.updateLabels(labelsPath(kind, id), labels => labels.some(l => l.id === labelId) ? labels.filter(l => l.id !== labelId) : null);
  return { ok: true };
}

export async function updateDrawing(store: Store, uid: string, id: string, b: any) {
  await holderFor(store, 'technical-drawing', id, uid);
  const set: any = {};
  if (b?.labelsFile !== undefined) { set.labelsFile = b.labelsFile === null ? null : fromWire(b.labelsFile); }
  if (b?.levels !== undefined) { set.levels = fromWire(b.levels); }
  if (b?.title !== undefined) { set.title = text(b.title, 300); }
  // a DXF's or KML's layers that are panels
  if (b?.panelLayers !== undefined) {
    if (b.panelLayers !== null && JSON.stringify(b.panelLayers).length > 200000) { throw bad('panelLayers is too big'); }
    set.panelLayers = fromWire(b.panelLayers);
  }
  if (!Object.keys(set).length) { throw bad('Fields: labelsFile, levels, title, panelLayers'); }
  await store.records.update('technical-drawing', id, () => ({ ...set, updatedBy: uid }));
  return { ok: true };
}

const UP_AXES = ['+x', '-x', '+y', '-y', '+z', '-z'];

export async function updateModel(store: Store, uid: string, id: string, b: any) {
  const model = await holderFor(store, 'models', id, uid);
  const set: any = {};
  if (b?.projectId !== undefined) {
    if (b.projectId !== null) {
      const project = await projectFor(store, String(b.projectId), uid, false);
      if (project.assetId && project.assetId !== model.assetId) { throw bad('That inspection is of another asset'); }
    }
    set.projectId = b.projectId;
  }
  if (b?.upAxis !== undefined) { if (b.upAxis !== null && !UP_AXES.includes(b.upAxis)) { throw bad(`upAxis: ${UP_AXES.join(', ')}`); } set.upAxis = b.upAxis; }
  if (b?.title !== undefined) { set.title = text(b.title, 200).trim(); }
  if (!Object.keys(set).length) { throw bad('Fields: projectId, upAxis, title'); }
  await store.records.update('models', id, () => set);
  return { ok: true };
}

export function assetRoutes(store: Store) {
  const assets = Router(), tags = Router(), drawings = Router(), models = Router();
  const uid = (res: any): string => res.locals.uid;
  assets.post('/', handler(async (req, res) => { res.status(201).json(await createAsset(store, uid(res), req.body)); }));
  assets.patch('/:id', handler(async (req, res) => { res.json(await updateAsset(store, uid(res), req.params.id, req.body)); }));
  assets.post('/:id/tags', handler(async (req, res) => { res.status(201).json(await addTag(store, uid(res), req.params.id, req.body)); }));
  assets.post('/:id/tags/from-profile', handler(async (req, res) => { res.json(await tagsFromProfile(store, uid(res), req.params.id, req.body)); }));
  tags.patch('/:id', handler(async (req, res) => { res.json(await updateTag(store, uid(res), req.params.id, req.body)); }));
  drawings.post('/:id/labels', handler(async (req, res) => { res.status(201).json(await placeOnDrawing(store, uid(res), req.params.id, req.body || {})); }));
  drawings.delete('/:id/labels/:labelId', handler(async (req, res) => { res.json(await removeLabel(store, uid(res), 'technical-drawing', req.params.id, req.params.labelId)); }));
  drawings.patch('/:id', handler(async (req, res) => { res.json(await updateDrawing(store, uid(res), req.params.id, req.body)); }));
  models.post('/:id/labels', handler(async (req, res) => { res.status(201).json(await placeOnModel(store, uid(res), req.params.id, req.body || {})); }));
  models.delete('/:id/labels/:labelId', handler(async (req, res) => { res.json(await removeLabel(store, uid(res), 'models', req.params.id, req.params.labelId)); }));
  models.patch('/:id', handler(async (req, res) => { res.json(await updateModel(store, uid(res), req.params.id, req.body)); }));
  return { assets, tags, drawings, models };
}
