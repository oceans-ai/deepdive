/**
 * Client brand kits (the reports plan, R7; decisions 2026-11-12): a client's logo, colours and fonts, so reports made
 * for that client can look like theirs.
 *
 *   own kit      kept by an organisation's administrators: how reports others make for it look
 *   vendor kit   kept by a vendor's administrators for one of its clients (another organisation, or a client
 *                company of its own): used when the client has no kit of its own
 *
 * A template says whose brand its reports use (brand.use: ours, or the client's when there is a kit). Who runs the
 * installation decides the rest (installation/hosting, set by its operators): run by a service provider, reports
 * are co-branded (the template places the provider's logo); run by the client itself, reports are entirely the
 * client's (its kit applies whatever the template says; the provider's logo is left out).
 *
 *   GET    /v1/installation/hosting                     { hostedBy: service-provider | client }
 *   PUT    /v1/operator/hosting                         { hostedBy }   (operators)
 *   GET    /v1/orgs/:orgId/brand-kits                   its own kit and its clients' (with theirs, if they keep one)
 *   PUT    /v1/orgs/:orgId/brand-kits/:key              { name?, colours?, fonts? }   key: own | org-<orgId> | company-<id>
 *   POST   /v1/orgs/:orgId/brand-kits/:key/logo?name=   the logo (PNG, JPEG, SVG without scripts)
 *   GET    /v1/orgs/:orgId/brand-kits/:key/logo-link    a link to see it
 *   DELETE /v1/orgs/:orgId/brand-kits/:key
 */
import { Router } from 'express';
import { AccessError, can, isStaffIn } from '../access';
import { FONTS, ReportTemplate } from '../reports/template';
import { ReportContext } from '../reports/render';
import { readFile, readLink } from './files';
import { handler } from './http';
import { isOperator } from './operator';
import { Doc, Store } from './store';

export const bad = (m: string) => new AccessError(400, m);
export const HEX = /^#[0-9a-fA-F]{6}$/;
const KEY = /^(own|org-[A-Za-z0-9_.@-]{1,120}|company-[A-Za-z0-9_-]{1,120})$/;
export const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml' };
export const text = (v: any, n = 120) => (typeof v === 'string' ? v : '').trim().slice(0, n);

export interface Kit { id: string, name: string, logo: string | null, logoData?: string | null, colours: Record<string, string>, fonts: Record<string, string>, source: 'client' | 'vendor' }

export async function hosting(store: Store): Promise<'service-provider' | 'client'> {
  const h = await store.records.get('installation', 'hosting').catch(() => null);
  return h?.hostedBy === 'client' ? 'client' : 'service-provider';
}
export async function setHosting(store: Store, uid: string, b: any) {
  if (!(await isOperator(store, uid))) { throw new AccessError(403, 'Only this installation\'s operators'); }
  const hostedBy = b?.hostedBy === 'client' ? 'client' : b?.hostedBy === 'service-provider' ? 'service-provider' : null;
  if (!hostedBy) { throw bad('hostedBy: service-provider or client'); }
  const rec = { hostedBy, updatedAt: new Date(), updatedBy: uid };
  if (await store.records.get('installation', 'hosting')) { await store.records.update('installation', 'hosting', () => rec); }
  else { await store.records.create('installation', 'hosting', rec); }
  return { hostedBy };
}

const mayAdminister = (orgId: string, uid: string) => can(uid, 'administer', { orgId });

/** Who an inspection's reports are for: the asset's owner organisation, or (an asset the vendor holds itself) its
 *  client company. As api/templates.ts inspectionContext names the client. */
async function clientOf(store: Store, project: Doc): Promise<{ vendor: string | null, owner: string | null, key: string | null }> {
  const vendor = project.domain || null;
  const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
  const owner = asset?.ownerOrg || null;
  if (owner && owner !== vendor) { return { vendor, owner, key: `org-${owner}` }; }
  const company = owner ? (await store.records.list('assets-company', { enterpriseId: owner }))[0] || null : null;
  return { vendor, owner: null, key: company ? `company-${company.id}` : null };
}

function shape(d: Doc | null, source: 'client' | 'vendor'): Kit | null {
  if (!d) { return null; }
  return { id: d.id, name: d.name || '', logo: d.logo || null, colours: d.colours || {}, fonts: d.fonts || {}, source };
}

/** The kit for an inspection's reports: the client's own, else its vendor's for that client; with its logo as data. */
export async function kitFor(store: Store, project: Doc): Promise<Kit | null> {
  const c = await clientOf(store, project);
  let kit = c.owner ? shape(await store.records.get('brand_kits', `${c.owner}--own`), 'client') : null;
  if (!kit && c.vendor && c.key) { kit = shape(await store.records.get('brand_kits', `${c.vendor}--${c.key}`), 'vendor'); }
  if (kit?.logo) {
    const ext = kit.logo.split('.').pop()!.toLowerCase();
    kit.logoData = await readFile(kit.logo).then(b => `data:${TYPES[ext] || 'image/png'};base64,${b.toString('base64')}`).catch(() => null);
  }
  return kit;
}

/**
 * A template and its data in the client's brand, when it applies: the template asks for it (brand.use = client) or
 * the client runs the installation. The kit's colours and fonts replace the template's; its logo is the client's logo;
 * in a client-run installation the provider's logo is left out. `frozen`: the kit kept with a locked or approved
 * report (null: none applied then); undefined: as it is now.
 */
export async function applyBrandKit(store: Store, t: ReportTemplate, ctx: ReportContext, project: Doc, frozen?: Kit | null):
    Promise<{ template: ReportTemplate, kit: Kit | null }> {
  const host = await hosting(store);
  if (host !== 'client' && t.brand.use !== 'client') { return { template: t, kit: null }; }
  const kit = frozen !== undefined ? frozen : await kitFor(store, project);
  if (!kit) { return { template: t, kit: null }; }
  const fonts = Object.fromEntries(Object.entries(kit.fonts || {}).filter(([k, v]) => ['body', 'heading'].includes(k) && FONTS[v as string]));
  const colours = Object.fromEntries(Object.entries(kit.colours || {}).filter(([k, v]) => ['primary', 'accent', 'tableHead', 'tableHeadInk'].includes(k) && HEX.test(String(v))));
  const template: ReportTemplate = { ...t, brand: { ...t.brand, colours: { ...t.brand.colours, ...colours }, fonts: { ...t.brand.fonts, ...fonts } } };
  if (kit.logoData) { ctx.values['client.logo'] = kit.logoData; }
  if (host === 'client') {
    template.brand = { ...template.brand, logo: null };
    ctx.values['org.logo'] = null;
  }
  return { template, kit: { ...kit } };
}

// ---------- keeping kits

async function clientsOf(store: Store, orgId: string): Promise<{ key: string, name: string }[]> {
  const out = new Map<string, string>();
  const assets = await store.records.list('assets', { domain: orgId });
  for (const a of assets) {
    if (a.ownerOrg && a.ownerOrg !== orgId) { out.set(`org-${a.ownerOrg}`, ''); }
  }
  for (const e of await store.records.list('engagements', { vendor: orgId })) { if (e.enterprise) { out.set(`org-${e.enterprise}`, ''); } }
  for (const c of await store.records.list('assets-company', { enterpriseId: orgId })) { out.set(`company-${c.id}`, c.companyName || c.name || 'Client'); }
  const list: { key: string, name: string }[] = [];
  for (const [key, name] of out) {
    if (key.startsWith('org-')) { const o = await store.records.get('organisations', key.slice(4)).catch(() => null); list.push({ key, name: o?.name || key.slice(4) }); }
    else { list.push({ key, name }); }
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export async function list(store: Store, uid: string, orgId: string) {
  if (!(await isStaffIn(orgId, uid)) && !(await mayAdminister(orgId, uid))) { throw new AccessError(404, 'Not found'); }
  const own = shape(await store.records.get('brand_kits', `${orgId}--own`), 'client');
  const clients = await Promise.all((await clientsOf(store, orgId)).map(async c => {
    const theirs = c.key.startsWith('org-') ? await store.records.get('brand_kits', `${c.key.slice(4)}--own`) : null;
    return { ...c, kit: shape(await store.records.get('brand_kits', `${orgId}--${c.key}`), 'vendor'), theirs: !!theirs };
  }));
  // Professional (features.ts): without it, kits made before are shown and still used, not changed
  const locked = !(await require('../features').featureAllowed(store, 'brand-kits'));
  return { own, clients, mayChange: !locked && await mayAdminister(orgId, uid), locked, hostedBy: await hosting(store) };
}

export async function kitId(orgId: string, key: string, uid: string) {
  if (!KEY.test(key)) { throw bad('Which kit: own, org-<id> or company-<id>'); }
  if (!(await mayAdminister(orgId, uid))) { throw new AccessError(403, 'Only the organisation\'s administrators keep its brand kits'); }
  return `${orgId}--${key}`;
}

export async function logoLink(store: Store, uid: string, orgId: string, key: string) {
  if (!KEY.test(key) || (!(await isStaffIn(orgId, uid)) && !(await mayAdminister(orgId, uid)))) { throw new AccessError(404, 'Not found'); }
  const k = await store.records.get('brand_kits', `${orgId}--${key}`);
  if (!k?.logo) { throw new AccessError(404, 'No logo'); }
  return { url: await readLink(k.logo, 3600) };
}

export async function remove(store: Store, uid: string, orgId: string, key: string) {
  const id = await kitId(orgId, key, uid);
  await store.records.remove('brand_kits', id);
  return { ok: true };
}

export function brandKitRoutes(store: Store) {
  const orgs = Router(), installation = Router(), operator = Router();
  const uid = (res: any) => res.locals.uid;
  installation.get('/hosting', handler(async (_req, res) => { res.json({ hostedBy: await hosting(store) }); }));
  operator.put('/hosting', handler(async (req, res) => { res.json(await setHosting(store, uid(res), req.body)); }));
  orgs.get('/:orgId/brand-kits', handler(async (req, res) => { res.json(await list(store, uid(res), req.params.orgId)); }));
  // making or changing a kit, and its logo (Professional), are the commercial module's (commercial/brand-kits.ts)
  orgs.get('/:orgId/brand-kits/:key/logo-link', handler(async (req, res) => { res.json(await logoLink(store, uid(res), req.params.orgId, req.params.key)); }));
  orgs.delete('/:orgId/brand-kits/:key', handler(async (req, res) => { res.json(await remove(store, uid(res), req.params.orgId, req.params.key)); }));
  return { orgs, installation, operator };
}
