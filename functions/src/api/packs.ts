/**
 * Industry packs for organisations (packs.ts; decisions 2026-11-12).
 *
 *   GET  /v1/packs                    the packs: their word sets, asset classes, role names, qualification types,
 *                                     profiles, standards, equipment kinds and data sources
 *   GET  /v1/orgs/:orgId/packs        the organisation's packs (the main one first)
 *   PUT  /v1/orgs/:orgId/packs        { packs: [key, …] }   its administrators: its packs; its word sets follow them
 *                                     (with the general one); its roles take the main pack's names
 *   PUT  /v1/orgs/:orgId/modules      { assetClass, modules: [key, …] | null }   its administrators: the modules one
 *                                     of its asset classes has switched on (null: back to its pack's) (P5)
 *   GET  /v1/assets/:id/modules       the modules the asset has switched on (its owner organisation's choice for its
 *                                     class, else its pack's), and the additions that apply to it
 *   GET  /v1/orgs/:orgId/pack-additions   the organisation's own additions (P7: measurements, standards, equipment kinds,
 *   PUT  /v1/orgs/:orgId/pack-additions   data sources) on top of its packs; PUT: its administrators, the whole set
 *
 * Organisations made before packs get theirs once (backfillPacks): from their role pack and word sets. Those with the
 * Generic pack and process plant get the Oil & gas and process pack once it split out (splitProcessPack). These, and
 * ensureIndustries and fixAssetIndustries, ran at every start until 0.9; now each is a data migration, run once
 * (migrations/list.ts 0002–0005). Changing one changes a migration: write a new one instead (docs/DATA-CHANGES.md).
 */
import { Router } from 'express';
import { AccessError, can, isStaffIn } from '../access';
import { PACKS, QUALIFICATION_TYPES } from '../identity/packs';
import { classOfAsset, industryOfClass, INDUSTRIES, COMMON_MEASUREMENTS, additionsOf, checkedAdditions, MODULES, MODULE_KEYS, modulesOf, PACK_LIST, PACK_OF, packModulesOf, packsOf, wordSetsOf } from '../packs';
import { assetFor } from './guards';
import { additionsOfAsset, modulesOfAsset } from './modules';
import { handler } from './http';
import { addPack } from './identity';
import { Store } from './store';
import { MigrationRecords } from '../migrations/runner';

/** What the one-off conversions below need: the store, or a migration's records (migrations/runner.ts). */
type Recs = { records: MigrationRecords };

const bad = (m: string) => new AccessError(400, m);

export function listPacks() {
  return PACK_LIST.map(p => ({
    ...p, roleNames: (PACKS[p.roles]?.roles || []).filter(r => !['org-admin', 'standards-admin'].includes(String(r.key))).map(r => r.name),
    qualificationNames: (QUALIFICATION_TYPES[p.qualifications] || []).map(q => q.name),
    common: COMMON_MEASUREMENTS, moduleList: MODULES,
    defaults: Object.fromEntries(p.assetClasses.map(c => [c, packModulesOf(c)])),
    // the industry each of its kinds of asset is in, as this pack's (asset Details' Industry)
    classIndustry: Object.fromEntries(p.assetClasses.map(c => [c, industryOfClass(c, [p.key])])),
  }));
}

export async function orgPacks(store: Store, uid: string, orgId: string) {
  const org = await store.records.get('organisations', orgId);
  if (!org) { throw new AccessError(404, 'Not found'); }
  if (!(await isStaffIn(orgId, uid)) && !(await can(uid, 'administer', { orgId }))) { throw new AccessError(404, 'Not found'); }
  const packs = packsOf(org);
  const classes = PACK_LIST.filter(p => packs.includes(p.key)).flatMap(p => p.assetClasses);
  return { packs, mayChange: await can(uid, 'administer', { orgId }), modules: MODULES, additions: additionsOf(org),
           classModules: Object.fromEntries(classes.map(c => [c, { on: modulesOf(c, org), own: Array.isArray(org.classModules?.[c]), pack: packModulesOf(c) }])) };
}

/** The organisation's own additions, checked, the whole set (its administrators). */
export async function setAdditions(store: Store, uid: string, orgId: string, b: any) {
  const org = await store.records.get('organisations', orgId);
  if (!org) { throw new AccessError(404, 'Not found'); }
  if (!(await can(uid, 'administer', { orgId }))) { throw new AccessError(403, 'Only the organisation\'s administrators change its own additions'); }
  let packAdditions;
  try { packAdditions = checkedAdditions(b, packsOf(org)); } catch (e: any) { throw bad(e.message); }
  if (JSON.stringify(packAdditions).length > 200000) { throw bad('Too much to keep'); }
  await store.records.update('organisations', orgId, () => ({ packAdditions, packAdditionsBy: uid, packAdditionsAt: new Date() }));
  return { additions: packAdditions };
}

/** An organisation's own choice of modules for one asset class (null: its pack's again). */
export async function setModules(store: Store, uid: string, orgId: string, b: any) {
  const org = await store.records.get('organisations', orgId);
  if (!org) { throw new AccessError(404, 'Not found'); }
  if (!(await can(uid, 'administer', { orgId }))) { throw new AccessError(403, 'Only the organisation\'s administrators switch modules on or off'); }
  const cls = String(b?.assetClass || '');
  if (!PACK_LIST.some(p => p.assetClasses.includes(cls))) { throw bad('Which kind of asset?'); }
  let list: string[] | null = null;
  if (b?.modules !== null && b?.modules !== undefined) {
    if (!Array.isArray(b.modules)) { throw bad('modules: a list'); }
    list = [...new Set(b.modules.map(String))] as string[];
    const unknown = list.filter(k => !MODULE_KEYS.includes(k));
    if (unknown.length) { throw bad(`No module "${unknown[0].slice(0, 30)}" (${MODULE_KEYS.join(', ')})`); }
    const missing = list.map(k => MODULES.find(m => m.key === k)!).find(m => m.needs && !list!.includes(m.needs));
    if (missing) { throw bad(`${missing.name} needs ${MODULES.find(m => m.key === missing.needs)!.name}`); }
  }
  let saved: any = null;
  await store.records.update('organisations', orgId, (o: any) => {
    const own = { ...(o.classModules || {}) };
    if (list) { own[cls] = list; } else { delete own[cls]; }
    saved = { ...o, classModules: own };
    return { classModules: own };
  });
  return { assetClass: cls, modules: modulesOf(cls, saved), own: !!list };
}

export async function setPacks(store: Store, uid: string, orgId: string, b: any) {
  const org = await store.records.get('organisations', orgId);
  if (!org) { throw new AccessError(404, 'Not found'); }
  if (!(await can(uid, 'administer', { orgId }))) { throw new AccessError(403, 'Only the organisation\'s administrators choose its industry packs'); }
  const packs = Array.isArray(b?.packs) ? [...new Set(b.packs.map(String))] as string[] : [];
  if (!packs.length) { throw bad('At least one industry pack'); }
  const unknown = packs.filter(k => !PACK_OF.has(k));
  if (unknown.length) { throw bad(`No pack "${unknown[0].slice(0, 30)}" (${PACK_LIST.map(p => p.key).join(', ')})`); }
  const before = packsOf(org);
  // the word sets the packs bring, and any the organisation chose beyond them
  const own = (Array.isArray(org.industryPresets) ? org.industryPresets : []).filter((w: string) => !PACK_LIST.some(p => p.wordSets.includes(w)));
  const industryPresets = [...new Set([...wordSetsOf(packs), ...own])];
  await store.records.update('organisations', orgId, () => ({ packs, industryPresets, industryPreset: industryPresets[0] }));
  // the main pack's role names (the same roles: their permissions as the organisation has them)
  let roles: any = null;
  if (before[0] !== packs[0] || !org.rolePack) {
    roles = await addPack(store, uid, orgId, { pack: PACK_OF.get(packs[0])!.roles }).catch(e => ({ error: e?.message || String(e) }));
  }
  return { packs, industryPresets, roles };
}

/** Organisations without packs get them from what they have (once; idempotent). */
export async function backfillPacks(store: Recs): Promise<number> {
  let n = 0;
  for (const o of await store.records.list('organisations')) {
    if (Array.isArray(o.packs) && o.packs.length) { continue; }
    await store.records.update('organisations', o.id, () => ({ packs: packsOf(o) }));
    n++;
  }
  return n;
}

/**
 * The Oil & gas and process pack split out of Generic (2026-11-22): an organisation with the Generic pack that had
 * the process plant word set, or has assets of the kinds that moved, gets the new pack beside it (once: marked, so an
 * administrator who later takes it off keeps it off). Its main pack and role names stay as they were.
 */
/** The industries people and report templates choose from (configuration/company): the packs' added when missing. */
export async function ensureIndustries(store: Recs): Promise<string[]> {
  const cfg = await store.records.get('configuration', 'company');
  const had: string[] = Array.isArray(cfg?.industries) ? cfg!.industries : [];
  const missing = INDUSTRIES.filter(i => !had.includes(i));
  if (!missing.length) { return []; }
  if (cfg) { await store.records.update('configuration', 'company', () => ({ industries: [...had, ...missing] })); }
  else { await store.records.create('configuration', 'company', { industries: missing }); }
  return missing;
}

/**
 * Assets whose stored industry is not their kind of asset's (written before the industry was set by the server,
 * 2026-11-22): set as assets.ts withIndustry would. Returns how many changed.
 */
export async function fixAssetIndustries(store: Recs): Promise<number> {
  const orgs = new Map((await store.records.list('organisations')).map((o: any) => [o.id, o]));
  let n = 0;
  for (const a of await store.records.list('assets')) {
    const cls = classOfAsset(a);
    if (a.deleted || !cls) { continue; }
    const org = a.domain ? orgs.get(a.domain) : null;
    const want = industryOfClass(cls, org ? packsOf(org) : []);
    if (want && a.industry !== want) { await store.records.update('assets', a.id, () => ({ industry: want })); n++; }
  }
  return n;
}

export const MOVED_TO_PROCESS = ['process-unit', 'pressure-vessel', 'storage-tank', 'piping-system'];
export async function splitProcessPack(store: Recs): Promise<number> {
  const orgs = (await store.records.list('organisations')).filter((o: any) => !o.processSplit && Array.isArray(o.packs) && o.packs.includes('generic'));
  if (!orgs.length) { return 0; }
  const using = new Set<string>();
  for (const a of await store.records.list('assets')) {
    if (!a.deleted && MOVED_TO_PROCESS.includes(String(classOfAsset(a))) ) { [a.domain, a.ownerOrg].forEach(d => d && using.add(d)); }
  }
  let n = 0;
  for (const o of orgs) {
    const wants = !o.packs.includes('process') && (using.has(o.id) || (Array.isArray(o.industryPresets) && o.industryPresets.includes('process-plant')));
    await store.records.update('organisations', o.id, (cur: any) => {
      const packs: string[] = Array.isArray(cur.packs) ? cur.packs : [];
      if (!wants || packs.includes('process')) { return { processSplit: true }; }
      const at = packs.indexOf('generic');
      return { packs: [...packs.slice(0, at + 1), 'process', ...packs.slice(at + 1)], processSplit: true };
    });
    if (wants) { n++; }
  }
  return n;
}

export function packRoutes(store: Store) {
  const packs = Router(), orgs = Router();
  const uid = (res: any) => res.locals.uid;
  packs.get('/', handler(async (_req, res) => { res.json(listPacks()); }));
  orgs.get('/:orgId/packs', handler(async (req, res) => { res.json(await orgPacks(store, uid(res), req.params.orgId)); }));
  orgs.put('/:orgId/packs', handler(async (req, res) => { res.json(await setPacks(store, uid(res), req.params.orgId, req.body)); }));
  orgs.put('/:orgId/modules', handler(async (req, res) => { res.json(await setModules(store, uid(res), req.params.orgId, req.body)); }));
  orgs.get('/:orgId/pack-additions', handler(async (req, res) => { res.json({ additions: (await orgPacks(store, uid(res), req.params.orgId)).additions }); }));
  orgs.put('/:orgId/pack-additions', handler(async (req, res) => { res.json(await setAdditions(store, uid(res), req.params.orgId, req.body)); }));
  const assets = Router();
  assets.get('/:id/modules', handler(async (req, res) => {
    const asset = await assetFor(store, req.params.id, uid(res), false);
    res.json({ assetClass: classOfAsset(asset), modules: await modulesOfAsset(store, asset), additions: await additionsOfAsset(store, asset) });
  }));
  return { packs, orgs, assets };
}
