/**
 * The guided setup of a new organisation (onboarding O2; frontend workspace/setup-guide.component.ts): its owner's
 * first steps, the organisation, its sites (and clients), its assets, its team. Where they are is kept on the
 * organisation (setupGuide: { status: open | skipped | done, completed: steps done }); organisations made from now on
 * start `open`, older ones have none and never see it. Only its owners and admins change it.
 *
 * Assets from a spreadsheet: rows of { client?, site?, asset, assetClass, assetType } (the app reads the file and
 * matches each row's type to an asset class); clients and sites are found by name or made, and an asset already at
 * that site with that name is left alone. A dry run says what it would make.
 *
 *   PATCH /v1/orgs/:orgId/setup-guide     { status?, completed? }
 *   POST  /v1/orgs/:orgId/import-assets   { rows, dryRun? }   -> { clients, sites, assets, existing, errors }
 */
import { Router } from 'express';
import { AccessError, canEditInOrg, isManagerOf } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { saveClient, saveSite } from './account';
import { createAsset } from './assets';

export const GUIDE_STEPS = ['organisation', 'sites', 'assets', 'team'];

/** The industry (people's profiles: configuration/company industries) each word set belongs to; as the app's guide. */
export const INDUSTRY_OF: Record<string, string> = {
  solar: 'Renewable energy', 'offshore-wind': 'Renewable energy', 'offshore-oil-gas': 'Offshore oil and gas', maritime: 'Maritime',
  infrastructure: 'Infrastructure', 'process-plant': 'Oil and gas and process',
};
/** Each asset class's word set (as the app's ASSET_CLASSES, frontend/src/app/models/hierarchy.ts). */
const CLASS_PRESET: Record<string, string> = {
  'wind-turbine': 'offshore-wind', 'offshore-substation': 'offshore-wind', 'met-mast': 'offshore-wind',
  'solar-block': 'solar', 'inverter-station': 'solar',
  platform: 'offshore-oil-gas', jacket: 'offshore-oil-gas', flare: 'offshore-oil-gas', pipeline: 'offshore-oil-gas', riser: 'offshore-oil-gas', 'subsea-structure': 'offshore-oil-gas',
  'process-unit': 'process-plant', 'storage-tank': 'process-plant', 'pressure-vessel': 'process-plant', 'piping-system': 'process-plant',
  vessel: 'maritime', bridge: 'infrastructure', 'telecom-tower': 'infrastructure', building: 'infrastructure',
};
/** An asset's industry: its own (the asset form's), else its class's. */
export const industryOfAsset = (a: any): string | null => (typeof a?.industry === 'string' && a.industry.trim()) || INDUSTRY_OF[CLASS_PRESET[a?.assetClass]] || null;
const STATUSES = ['open', 'skipped', 'done'];
const bad = (m: string) => new AccessError(400, m);
const text = (v: any, n = 200) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, n);
const key = (v: string) => v.toLowerCase().replace(/\s+/g, ' ');
const MAX_ROWS = 1000;

export async function setGuide(store: Store, uid: string, orgId: string, b: any) {
  const org = typeof orgId === 'string' && orgId ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  if (!(await isManagerOf({ domain: orgId }, uid))) { throw new AccessError(403, 'Only the organisation\'s owners and admins set it up'); }
  const set: any = { ...(org.setupGuide || { status: 'open', completed: [] }) };
  if (b?.status !== undefined) {
    if (!STATUSES.includes(b.status)) { throw bad(`status: ${STATUSES.join(', ')}`); }
    set.status = b.status;
  }
  if (b?.completed !== undefined) {
    if (!Array.isArray(b.completed) || !b.completed.every((s: any) => GUIDE_STEPS.includes(s))) { throw bad(`completed: of ${GUIDE_STEPS.join(', ')}`); }
    set.completed = GUIDE_STEPS.filter(s => b.completed.includes(s));
  }
  set.updatedAt = new Date(); set.updatedBy = uid;
  await store.records.update('organisations', orgId, () => ({ setupGuide: set }));
  return { setupGuide: set };
}

interface Row { n: number; client: string; site: string; asset: string; assetClass: string | null; assetType: string; }

function rowsOf(b: any): { rows: Row[], errors: { row: number, error: string }[] } {
  if (!Array.isArray(b?.rows)) { throw bad('rows: a list'); }
  if (b.rows.length > MAX_ROWS) { throw bad(`At most ${MAX_ROWS} rows at a time`); }
  const rows: Row[] = [], errors: { row: number, error: string }[] = [];
  b.rows.forEach((r: any, i: number) => {
    const row = { n: i + 1, client: text(r?.client), site: text(r?.site), asset: text(r?.asset, 120), assetClass: text(r?.assetClass, 80) || null,
                  assetType: text(r?.assetType, 80) || 'other' };
    if (!row.asset) { errors.push({ row: i + 1, error: 'No asset name' }); return; }
    rows.push(row);
  });
  return { rows, errors };
}

export async function importAssets(store: Store, uid: string, orgId: string, b: any) {
  const org = typeof orgId === 'string' && orgId ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  if ((await store.records.get('users', uid))?.domain !== orgId || !(await canEditInOrg(orgId, uid))) {
    throw new AccessError(403, 'Only people who work in the organisation add its assets');
  }
  const { rows, errors } = rowsOf(b);
  const dry = !!b?.dryRun;
  const serviceProvider = org.deploymentMode === 'service-provider';

  const clients = new Map<string, string>(), sites = new Map<string, string>(), assets = new Set<string>();
  (await store.records.list('assets-company', { domain: orgId })).filter((c: Doc) => !c.deleted)
    .forEach((c: Doc) => clients.set(key(text(c.companyName)), c.id));
  (await store.records.list('sites', { domain: orgId })).filter((s: Doc) => !s.deleted)
    .forEach((s: Doc) => sites.set(`${s.clientId || ''}|${key(text(s.name))}`, s.id));
  (await store.records.list('assets', { domain: orgId })).filter((a: Doc) => !a.deleted)
    .forEach((a: Doc) => assets.add(`${a.siteId || ''}|${key(text(a.assetName))}`));

  const made = { clients: 0, sites: 0, assets: 0, existing: 0 };
  for (const r of rows) {
    try {
      // a client only where the organisation works for clients
      let clientId: string | null = null;
      if (serviceProvider && r.client) {
        clientId = clients.get(key(r.client)) || null;
        if (!clientId) {
          clientId = dry ? `new-client:${key(r.client)}` : (await saveClient(store, uid, null, { companyName: r.client })).id;
          clients.set(key(r.client), clientId); made.clients++;
        }
      }
      let siteId: string | null = null;
      if (r.site) {
        const sk = `${clientId || ''}|${key(r.site)}`;
        siteId = sites.get(sk) || null;
        if (!siteId) {
          siteId = dry ? `new-site:${sk}` : (await saveSite(store, uid, null, { name: r.site, clientId })).id;
          sites.set(sk, siteId); made.sites++;
        }
      }
      const ak = `${siteId || ''}|${key(r.asset)}`;
      if (assets.has(ak)) { made.existing++; continue; }
      if (!dry) {
        await createAsset(store, uid, { assetName: r.asset, assetClass: r.assetClass, assetType: r.assetType, siteId, companyId: clientId,
                                        companyName: r.client && serviceProvider ? r.client : '', inspectionIntervalMonths: 12, source: 'spreadsheet' });
      }
      assets.add(ak); made.assets++;
    } catch (e: any) {
      errors.push({ row: r.n, error: String(e?.message || e).slice(0, 200) });
    }
  }
  return { ...made, errors, dryRun: dry };
}

export function setupGuideRoutes(store: Store) {
  const r = Router();
  const uid = (res: any) => res.locals.uid;
  r.patch('/:orgId/setup-guide', handler(async (req, res) => { res.json(await setGuide(store, uid(res), req.params.orgId, req.body)); }));
  r.post('/:orgId/import-assets', handler(async (req, res) => { res.json(await importAssets(store, uid(res), req.params.orgId, req.body)); }));
  return r;
}
