/**
 * Standard blocks of content (the reports plan; decisions 2026-11-11): sections an organisation writes once and puts
 * into its report templates and reports (a scope of work, the method, safety rules, a disclaimer, the defect
 * classes and the standards they follow, a site's access rules, an asset's history). Richer than the old platform's
 * report blocks: a block is made of the same blocks as a template (headings, text, details tables, tables of
 * findings, images, columns, boxes, finding images…), with placeholders ({{site.name}}), in the organisation's brand.
 *
 * Kept as templates of kind 'block' (template-library.ts: the same editor, drafts, published versions, retiring,
 * images), at three levels:
 *   organisation  kept by its administrators
 *   site          kept by the site's team
 *   asset         kept by the asset's team
 * A block has a key (its kind: "safety-rules"). A template or a report names a block either by its id (that block)
 * or by its key: then the nearest one for the inspection is used, the asset's, else the site's, else the
 * organisation's. So "Site safety rules" in a template becomes each site's own. Published versions only; a draft
 * isn't used.
 *
 * In reports, standard blocks are put in place when the report is shown (the latest published version while it is
 * a draft) and fixed when it is locked: the versions used are kept with its snapshot. Their wording isn't changed in
 * the report (they are the organisation's standard text); a report's sections can be arranged and standard blocks
 * added (html-reports.ts arrange).
 *
 *   GET    /v1/orgs/:orgId/content-blocks?siteId=&assetId=&retired=1    the organisation's blocks (its people)
 *   POST   /v1/orgs/:orgId/content-blocks    { level, siteId?, assetId?, title, key?, category?, description?,
 *                                              references?, body?, copyOf? }     a new draft
 *   PUT    /v1/content-blocks/:id/details    { title?, key?, category?, description?, references? }
 *   GET    /v1/inspections/:id/content-blocks     the blocks the inspection's reports can use (published), nearest
 *                                                 first for each key
 * and, as templates: GET/PUT/DELETE /v1/templates/:id, POST /v1/templates/:id/publish, /retire, /images.
 */
import { Router } from 'express';
import { AccessError, can, canEditAsset, canReadProject, isStaffIn } from '../access';
import { Block, CONTENT_KEY, ReportTemplate } from '../reports/template';
import { handler } from './http';
import { blockBodyOf, reportingOrg } from './template-library';
import { Doc, Store } from './store';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9_.@-]{1,120}$/.test(v);
const text = (v: any, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'block';
type BlockLevel = 'organisation' | 'site' | 'asset';
const LEVEL_RANK: Record<string, number> = { asset: 0, site: 1, organisation: 2 };

export const CATEGORIES = ['Introduction', 'Scope and method', 'Safety', 'Defect classes and standards', 'Site', 'Asset', 'Findings', 'Conclusions',
  'Disclaimer', 'Appendix', 'Other'];

function view(t: Doc, extra: any = {}) {
  return { id: t.id, key: t.key, title: t.title, level: t.level, siteId: t.siteId || null, assetId: t.assetId || null, category: t.category || '',
           description: t.description || '', references: t.references || '', status: t.status, version: t.version || 0,
           changedSincePublished: !!t.draftChanged, publishedAt: t.publishedAt || null, updatedAt: t.updatedAt || null, ...extra };
}

async function mayMake(store: Store, orgId: string, uid: string, level: BlockLevel, siteId?: string, assetId?: string): Promise<Doc | null> {
  if (level === 'organisation') {
    if (!(await can(uid, 'administer', { orgId }))) { throw new AccessError(403, 'Only the organisation\'s administrators keep its standard blocks'); }
    return null;
  }
  if (!(await isStaffIn(orgId, uid))) { throw new AccessError(403, 'Only the organisation\'s people keep its standard blocks'); }
  if (level === 'site') {
    const site = okId(siteId) ? await store.records.get('sites', siteId!) : null;
    if (!site) { throw new AccessError(404, 'No such site'); }
    if (!(await can(uid, 'contribute', { site }))) { throw new AccessError(403, 'Only the site\'s team keep its standard blocks'); }
    return site;
  }
  const asset = okId(assetId) ? await store.records.get('assets', assetId!) : null;
  if (!asset) { throw new AccessError(404, 'No such asset'); }
  if (!(await canEditAsset(asset, uid))) { throw new AccessError(403, 'Only the asset\'s team keep its standard blocks'); }
  return asset;
}

async function blockOf(store: Store, id: string): Promise<Doc> {
  const t = okId(id) ? await store.records.get('html_templates', id) : null;
  if (!t || t.kind !== 'block') { throw new AccessError(404, 'No such block'); }
  return t;
}

/** Whether the caller may change a block (template-library.ts says the same for its other routes). */
async function mayChange(store: Store, t: Doc, uid: string): Promise<boolean> {
  return mayMake(store, t.orgId, uid, t.level, t.siteId, t.assetId).then(() => true, () => false);
}

export async function list(store: Store, orgId: string, uid: string, q: any) {
  if (!okId(orgId) || (!(await isStaffIn(orgId, uid)) && !(await can(uid, 'administer', { orgId })))) { throw new AccessError(404, 'Not found'); }
  const all = (await store.records.list('html_templates', { orgId })).filter(t => t.kind === 'block' && (q?.retired === '1' || t.status !== 'retired')
    && (!q?.siteId || t.level === 'organisation' || t.siteId === q.siteId) && (!q?.assetId || t.level !== 'asset' || t.assetId === q.assetId));
  const names = new Map<string, string>();
  for (const t of all) {
    const kind = t.level === 'site' ? 'sites' as const : t.level === 'asset' ? 'assets' as const : null;
    const id: string | null = t.level === 'site' ? t.siteId : t.level === 'asset' ? t.assetId : null;
    if (kind && id && !names.has(id)) { const d = await store.records.get(kind, id); names.set(id, d?.name || d?.assetName || id); }
  }
  const out: any[] = [];
  for (const t of all.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || String(a.title).localeCompare(String(b.title)))) {
    out.push(view(t, { where: t.level === 'organisation' ? 'Organisation' : names.get(t.siteId || t.assetId) || '', mayChange: await mayChange(store, t, uid) }));
  }
  return { blocks: out, categories: CATEGORIES };
}

export async function create(store: Store, orgId: string, uid: string, b: any) {
  const level: BlockLevel = b?.level === 'site' ? 'site' : b?.level === 'asset' ? 'asset' : 'organisation';
  if (!okId(orgId)) { throw new AccessError(404, 'Not found'); }
  const where = await mayMake(store, orgId, uid, level, b?.siteId, b?.assetId);
  let title = text(b?.title, 160), body: Block[] = [];
  if (b?.copyOf) {
    const from = await blockOf(store, String(b.copyOf));
    if (from.orgId !== orgId) { throw new AccessError(404, 'No such block'); }
    body = from.content?.body || [];
    title = title || from.title;
  } else if (b?.body) {
    body = blockBodyOf(b.body, title || 'Block');
  }
  if (!title) { throw bad('A title'); }
  const key = b?.key !== undefined && b.key !== null && b.key !== '' ? String(b.key) : (b?.copyOf ? (await blockOf(store, String(b.copyOf))).key : slug(title));
  if (!CONTENT_KEY.test(key)) { throw bad('A key of lower-case letters, digits and dashes (safety-rules)'); }
  const same = (await store.records.list('html_templates', { orgId })).find(t => t.kind === 'block' && t.key === key && t.level === level
    && (level === 'organisation' || (level === 'site' ? t.siteId === b.siteId : t.assetId === b.assetId)) && t.status !== 'retired');
  if (same) { throw new AccessError(409, `There is already a block "${same.title}" with this key here: change it instead`); }
  if (!body.length) { body = [{ id: `b${Date.now().toString(36)}`, type: 'heading', text: title, level: 1, numbered: true }, { id: `b${Date.now().toString(36)}t`, type: 'text', html: '<p></p>' }]; }
  const id = await store.records.add('html_templates', {
    orgId, kind: 'block', level, ...(level === 'site' ? { siteId: where!.id } : {}), ...(level === 'asset' ? { assetId: where!.id, siteId: where!.siteId || null } : {}),
    key, title, category: CATEGORIES.includes(b?.category) ? b.category : 'Other', description: text(b?.description, 1000),
    references: text(b?.references, 500), status: 'draft', version: 0, content: { title, body }, draftChanged: true,
    createdBy: uid, createdAt: store.now(), updatedBy: uid, updatedAt: store.now(),
  });
  return { id, key };
}

export async function details(store: Store, id: string, uid: string, b: any) {
  const t = await blockOf(store, id);
  if (!(await mayChange(store, t, uid))) { throw new AccessError(403, 'Only those who keep this block change it'); }
  const set: any = { updatedBy: uid, updatedAt: store.now() };
  if (b?.title !== undefined) {
    if (!text(b.title, 160)) { throw bad('A title'); }
    set.title = text(b.title, 160); set.content = { ...(t.content || {}), title: set.title }; set.draftChanged = true;
  }
  if (b?.key !== undefined) {
    if (!CONTENT_KEY.test(b.key)) { throw bad('A key of lower-case letters, digits and dashes (safety-rules)'); }
    set.key = b.key;
  }
  if (b?.category !== undefined) { set.category = CATEGORIES.includes(b.category) ? b.category : 'Other'; }
  if (b?.description !== undefined) { set.description = text(b.description, 1000); }
  if (b?.references !== undefined) { set.references = text(b.references, 500); }
  await store.records.update('html_templates', id, () => set);
  return { ok: true };
}

/** The published blocks an inspection's reports can use: its organisation's, its site's, its asset's. */
export async function usableFor(store: Store, project: Doc): Promise<Doc[]> {
  const orgId = reportingOrg(project);
  if (!orgId) { return []; }
  const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
  return (await store.records.list('html_templates', { orgId })).filter(t => t.kind === 'block' && t.version && t.status !== 'retired'
    && (t.level === 'organisation' || (t.level === 'site' && !!asset?.siteId && t.siteId === asset.siteId)
        || (t.level === 'asset' && !!asset && t.assetId === asset.id)));
}

/** The nearest of the blocks with a key: the asset's, the site's, the organisation's. */
function nearest(list: Doc[], key: string): Doc | null {
  return list.filter(t => t.key === key).sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level])[0] || null;
}

export async function forInspection(store: Store, id: string, uid: string) {
  const project = okId(id) ? await store.project(id) : null;
  if (!project || !(await canReadProject(project, uid))) { throw new AccessError(404, 'No such inspection'); }
  const all = await usableFor(store, project);
  const keys = [...new Set(all.map(t => t.key))];
  const used = new Set(keys.map(k => nearest(all, k)!.id));
  return { blocks: all.sort((a, b) => String(a.category || '').localeCompare(String(b.category || '')) || LEVEL_RANK[a.level] - LEVEL_RANK[b.level])
    .map(t => view(t, { nearest: used.has(t.id) })) };
}

/** Which block version a content block of a report used (kept with a locked report's snapshot). */
export type Used = Record<string, { blockId: string, version: number, title: string, level: string }>;

/**
 * A template with its standard blocks put in place: each content block replaced by the blocks of the block it
 * names (by id, or the nearest with its key for the inspection; for a preview without an inspection, the
 * organisation's), their ids prefixed with the content block's (so the same block twice stays apart). `fixed`: the
 * versions a locked report used. Blocks not found stay, and the renderer says so.
 */
export async function expandContent(store: Store, t: ReportTemplate, orgId: string | null, project: Doc | null, fixed?: Used | null): Promise<{ template: ReportTemplate, used: Used }> {
  const used: Used = {};
  let any = false;
  const scan = (list: Block[]) => list.forEach(b => {
    if (b.type === 'content') { any = true; }
    if (b.type === 'repeat' || b.type === 'box') { scan(b.blocks); }
    if (b.type === 'columns') { b.columns.forEach(c => scan(c.blocks)); }
  });
  [t.body, t.brand.cover, t.brand.coverFoot, t.brand.header, t.brand.footer].forEach(scan);
  if (!any || !orgId) { return { template: t, used }; }
  const pool = project ? await usableFor(store, project)
    : (await store.records.list('html_templates', { orgId })).filter(x => x.kind === 'block' && x.version && x.status !== 'retired' && x.level === 'organisation');
  const versions = new Map<string, Doc | null>();
  const versionOf = async (blockId: string, n: number) => {
    const k = `${blockId}__v${n}`;
    if (!versions.has(k)) { versions.set(k, await store.records.get('html_template_versions', k)); }
    return versions.get(k) || null;
  };
  const renew = (list: Block[], prefix: string): Block[] => list.map(b => {
    const c: any = { ...b, id: `${prefix}-${b.id}`.slice(0, 40) };
    if (c.blocks) { c.blocks = renew(c.blocks, prefix); }
    if (c.columns && b.type === 'columns') { c.columns = b.columns.map(col => ({ ...col, blocks: renew(col.blocks, prefix) })); }
    return c;
  });
  const expand = async (list: Block[]): Promise<Block[]> => {
    const out: Block[] = [];
    for (const b of list) {
      if (b.type === 'content') {
        let doc: Doc | null = null, n = 0;
        const pinned = fixed?.[b.id];
        if (pinned) {
          doc = await store.records.get('html_templates', pinned.blockId); n = pinned.version;
        } else {
          doc = b.blockId ? pool.find(x => x.id === b.blockId) || null : b.key ? nearest(pool, b.key) : null;
          n = doc?.version || 0;
        }
        const v = doc && doc.orgId === orgId && n ? await versionOf(doc.id, n) : null;
        if (!v?.content?.body) { out.push(b); continue; }
        used[b.id] = { blockId: doc!.id, version: n, title: doc!.title, level: doc!.level };
        out.push(...renew(v.content.body, b.id));
        continue;
      }
      const c: any = { ...b };
      if (b.type === 'repeat' || b.type === 'box') { c.blocks = await expand(b.blocks); }
      if (b.type === 'columns') { c.columns = await Promise.all(b.columns.map(async col => ({ ...col, blocks: await expand(col.blocks) }))); }
      out.push(c);
    }
    return out;
  };
  const brand = { ...t.brand, cover: await expand(t.brand.cover), coverFoot: await expand(t.brand.coverFoot), header: await expand(t.brand.header),
                  footer: await expand(t.brand.footer) };
  return { template: { ...t, brand, body: await expand(t.body) }, used };
}

export function contentBlockRoutes(store: Store) {
  const orgs = Router(), blocks = Router(), inspections = Router();
  const uid = (res: any) => res.locals.uid;
  orgs.get('/:orgId/content-blocks', handler(async (req, res) => { res.json(await list(store, req.params.orgId, uid(res), req.query)); }));
  orgs.post('/:orgId/content-blocks', handler(async (req, res) => { res.json(await create(store, req.params.orgId, uid(res), req.body)); }));
  blocks.put('/:id/details', handler(async (req, res) => { res.json(await details(store, req.params.id, uid(res), req.body)); }));
  inspections.get('/:id/content-blocks', handler(async (req, res) => { res.json(await forInspection(store, req.params.id, uid(res))); }));
  return { orgs, blocks, inspections };
}
