/**
 * Report templates kept and applied (the reports plan, R2; decisions 2026-11-11). Three levels:
 *
 *   organisation  an organisation's templates (several per kind): brand and structure, changed by its administrators.
 *                 Saved as a draft; publishing makes a new version (html_template_versions, never changed), which is
 *                 what reports use. Retired templates aren't chosen for new reports; old reports keep theirs.
 *                 Each says where it applies: by default, industries, asset types, standards (asset class
 *                 profiles), sites, assets.
 *   site          a site's version of an organisation template: its own structure, the organisation template's
 *                 brand always (the brand can't be changed below the organisation). Kept by those who contribute at
 *                 the site; draft and publish as above.
 *   inspection    an inspection's choice of template, and its own changes to the structure for this customer
 *                 (structure only; in use as saved). Kept by those who may change the inspection.
 *
 * The template an inspection's report uses is the most specific one: its own choice, then a template assigned to
 * its asset, its site's version or a template assigned to its site, one linked to its standard (the inspection's
 * profile), its asset type, its industry, the organisation's default, and else the built-in starter. Ties: the latest
 * published. The organisation is the one reporting: the inspection's (its domain), not the asset owner's.
 *
 *   GET    /v1/orgs/:orgId/templates?kind=&retired=1     the organisation's templates and site versions (its people)
 *   POST   /v1/orgs/:orgId/templates/import-word?name=   (the .docx)   a new draft from a Word file (R7c)
 *   POST   /v1/orgs/:orgId/templates   { starter | copyOf | wizard | template, title?, kind? }   a new draft (administrators);
 *                                     wizard: { kind, audience, sections, cover, primary, title } (reports/recipes.ts)
 *   GET    /v1/templates/:id                             the template: its draft and what is published
 *   PUT    /v1/templates/:id           { template }      the draft saved (a site version or inspection: body and
 *                                                        title only)
 *   DELETE /v1/templates/:id                             never published (or an inspection's): removed
 *   POST   /v1/templates/:id/publish   { note? }         the draft as the next version
 *   GET    /v1/templates/:id/versions
 *   POST   /v1/templates/:id/retire    { retired }       retired, or back in use
 *   PUT    /v1/templates/:id/applies   { default, industries, assetTypes, standards, siteIds, assetIds }
 *   POST   /v1/templates/:id/images?name=  (the image)  an image for the template (PNG, JPEG, SVG; 5 MB): its path,
 *                                        under the organisation's templates/<orgId>/
 *   GET    /v1/templates/:id/image-link?path=   a link to show one of its images in the editor
 *   POST   /v1/sites/:siteId/templates { parentId }      a site version of a published organisation template
 *   GET    /v1/inspections/:id/template?kind=            the template the inspection uses, why, and the others it
 *                                                        could use
 *   PUT    /v1/inspections/:id/template { parentId, body? }   the inspection's choice (and its own structure)
 *   DELETE /v1/inspections/:id/template                  back to what applies
 */
import * as express from 'express';
import { Router } from 'express';
import { randomBytes } from 'crypto';
import { readLink, writeFile } from './files';
import { AccessError, can, canEditAsset, canEditProject, canReadProject, isStaffIn } from '../access';
import { STARTERS, STARTER_OF } from '../reports/starters';
import { templateFromAnswers } from '../reports/recipes';
import { importDocx } from '../reports/docx-import';
import { classOfAsset, PACK_LIST, packOfClass, packsOf } from '../packs';
import { COLLECTIONS, knownField } from '../reports/fields';
import { BLOCK_TYPES_IN_CONTENT, Block, Brand, ReportTemplate, TemplateError, TemplateKind, imagePrefix, imagesOf, normaliseTemplate } from '../reports/template';
import { handler } from './http';
import { Doc, Store } from './store';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9_.@-]{1,120}$/.test(v);
const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;
const kindOf = (v: any): TemplateKind => (v === 'daily' ? 'daily' : 'inspection');
const isBlock = (t: Doc) => t.kind === 'block';

/** asset: standard blocks only (api/content-blocks.ts). */
export type Level = 'organisation' | 'site' | 'inspection' | 'asset';
export interface Applies { default: boolean, industries: string[], assetTypes: string[], standards: string[], siteIds: string[], assetIds: string[] }
const NO_APPLIES: Applies = { default: false, industries: [], assetTypes: [], standards: [], siteIds: [], assetIds: [] };

function checked(raw: any): ReportTemplate {
  try { return normaliseTemplate(raw); } catch (e: any) {
    if (e instanceof TemplateError) { throw bad(`The template isn't usable: ${e.message}`); }
    throw e;
  }
}
/** Structure only (a site version, an inspection's): the blocks, checked as a template's would be. */
function bodyOf(raw: any, title: string): Block[] { return checked({ title: title || 'x', body: raw }).body; }
/** A standard block's body: no contents list and no standard blocks inside it. */
export function blockBodyOf(raw: any, title: string): Block[] {
  const body = bodyOf(raw, title);
  const walk = (list: Block[]) => list.forEach(b => {
    if (!BLOCK_TYPES_IN_CONTENT.includes(b.type)) { throw bad(`A standard block can't hold a ${b.type === 'toc' ? 'contents list' : 'standard block'}`); }
    if (b.type === 'repeat' || b.type === 'box') { walk(b.blocks); }
    if (b.type === 'columns') { b.columns.forEach(c => walk(c.blocks)); }
  });
  walk(body);
  return body;
}

/** The organisation reporting on an inspection: its own (domain), else the owner's. */
export const reportingOrg = (project: any): string | null => project?.domain || project?.companyId || project?.ownerOrg || null;

// ---------- who may

async function mayAdminister(orgId: string, uid: string) { return can(uid, 'administer', { orgId }); }

async function assertMayChange(store: Store, t: Doc, uid: string) {
  if (t.level === 'organisation') {
    if (!(await mayAdminister(t.orgId, uid))) { throw new AccessError(403, 'Only the organisation\'s administrators change its templates'); }
    return;
  }
  if (t.level === 'site') {
    const site = await store.records.get('sites', t.siteId);
    if (!site || !(await can(uid, 'contribute', { site })) || !(await isStaffIn(t.orgId, uid))) {
      throw new AccessError(403, isBlock(t) ? 'Only the site\'s team change its standard blocks' : 'Only the site\'s team change its version of a template');
    }
    return;
  }
  if (t.level === 'asset') {
    const asset = await store.records.get('assets', t.assetId);
    if (!asset || !(await canEditAsset(asset, uid)) || !(await isStaffIn(t.orgId, uid))) {
      throw new AccessError(403, 'Only the asset\'s team change its standard blocks');
    }
    return;
  }
  const project = await store.project(t.projectId);
  if (!(await canEditProject(project, uid))) { throw new AccessError(403, 'Only the inspection\'s team change its template'); }
}

async function assertMayRead(store: Store, t: Doc, uid: string) {
  if (t.level === 'inspection') {
    if (!(await canReadProject(await store.project(t.projectId), uid))) { throw new AccessError(404, 'Not found'); }
    return;
  }
  if (!(await isStaffIn(t.orgId, uid)) && !(await mayAdminister(t.orgId, uid))) { throw new AccessError(404, 'Not found'); }
}

async function template(store: Store, id: string): Promise<Doc> {
  const t = okId(id) ? await store.records.get('html_templates', id) : null;
  if (!t) { throw new AccessError(404, 'Not found'); }
  return t;
}

// ---------- what a template is, put together

const versionId = (id: string, n: number) => `${id}__v${n}`;

async function published(store: Store, t: Doc, n?: number): Promise<Doc | null> {
  const v = n || t.version;
  return v ? store.records.get('html_template_versions', versionId(t.id, v)) : null;
}

/** A template as a report would use it: the organisation template's draft or a published version; a site version's
 *  or inspection's structure, with the brand of the organisation template above it (its latest published one). */
export async function contentOf(store: Store, t: Doc, which: 'draft' | 'published' = 'published', n?: number, depth = 0): Promise<{ template: ReportTemplate, version: number | null }> {
  if (depth > 3) { throw new AccessError(409, 'Templates nested too deep'); }
  const own = which === 'draft' || t.level === 'inspection' ? { content: t.content, version: null as number | null } : await (async () => {
    const v = await published(store, t, n);
    return { content: v?.content, version: v?.version ?? null };
  })();
  if (!own.content) { throw new AccessError(409, `"${t.title}" has no published version yet`); }
  if (isBlock(t)) {
    // a standard block: its body, in the organisation's brand (to preview it as it will look)
    return { template: { ...normaliseTemplate({ title: own.content.title || t.title || 'Block', body: [] }), brand: await orgBrand(store, t.orgId),
                         kind: 'block', title: own.content.title || t.title, body: own.content.body || [] }, version: own.version };
  }
  if (t.level === 'organisation') { return { template: own.content as ReportTemplate, version: own.version }; }
  const parent = await store.records.get('html_templates', t.parentId);
  if (!parent) { throw new AccessError(409, 'The template it was made from is gone'); }
  const above = await contentOf(store, parent, 'published', undefined, depth + 1);
  const body = own.content.body ?? above.template.body;
  // a daily template's extra fields are structure too: a site's or an inspection's version may have its own
  const extraFields = own.content.extraFields ?? above.template.extraFields;
  return { template: { ...above.template, title: t.title || above.template.title, body, ...(extraFields ? { extraFields } : {}) }, version: own.version };
}

/** The organisation's brand: its default inspection template's (published), else its latest, else the starter's. */
export async function orgBrand(store: Store, orgId: string): Promise<Brand> {
  const all = (await store.records.list('html_templates', { orgId }))
    .filter(t => t.level === 'organisation' && t.kind === 'inspection' && t.version && t.status !== 'retired')
    .sort((a, b) => Number(!!b.applies?.default) - Number(!!a.applies?.default) || +new Date(b.publishedAt || 0) - +new Date(a.publishedAt || 0));
  for (const t of all) {
    const v = await published(store, t);
    if (v?.content?.brand) { return v.content.brand; }
  }
  return STARTERS[0].template.brand;
}

/** A saved template to preview or report with: for those who may read it. */
export async function templateForRender(store: Store, id: string, uid: string, which: 'draft' | 'published', n?: number): Promise<{ template: ReportTemplate, orgId: string }> {
  const t = await template(store, id);
  await assertMayRead(store, t, uid);
  if (which === 'draft') { await assertMayChange(store, t, uid); }
  return { template: (await contentOf(store, t, which, n)).template, orgId: t.orgId };
}

/** A template's images must be its organisation's own (templates/<orgId>/…, uploaded with POST /v1/templates/:id/images). */
function ownImages(t: ReportTemplate | { body: any }, orgId: string) {
  const full = (t as any).brand ? t as ReportTemplate : { brand: { cover: [], coverFoot: [], header: [], footer: [] }, body: (t as any).body || [] } as any;
  const bad = imagesOf(full).filter(p => !p.startsWith(imagePrefix(orgId)) || p.includes('..'));
  if (bad.length) { throw new AccessError(400, `Images must be uploaded to this organisation's templates (${bad[0].slice(0, 60)})`); }
}

function summary(t: Doc) {
  return { ...(t.importNotes?.length ? { importNotes: t.importNotes } : {}), ...(isBlock(t) ? { key: t.key, category: t.category || '', references: t.references || '', assetId: t.assetId || undefined } : {}), id: t.id, orgId: t.orgId, kind: t.kind, level: t.level, title: t.title, description: t.description || '', status: t.status, version: t.version || 0,
           changedSincePublished: !!t.draftChanged, applies: t.level === 'organisation' ? { ...NO_APPLIES, ...(t.applies || {}) } : undefined,
           siteId: t.siteId || undefined, parentId: t.parentId || undefined, basedOn: t.basedOn || null,
           publishedAt: t.publishedAt || null, updatedAt: t.updatedAt || null };
}

// ---------- the organisation's templates

export async function list(store: Store, orgId: string, uid: string, q: any) {
  if (!okId(orgId) || (!(await isStaffIn(orgId, uid)) && !(await mayAdminister(orgId, uid)))) { throw new AccessError(404, 'Not found'); }
  const kind = q?.kind ? kindOf(q.kind) : null;
  const all = (await store.records.list('html_templates', { orgId })).filter(t => t.level !== 'inspection' && (kind ? t.kind === kind : !isBlock(t))
    && (q?.retired === '1' || t.status !== 'retired'));
  return all.sort((a, b) => String(a.title).localeCompare(String(b.title))).map(summary);
}

/**
 * A template from a Word file (R7c: reports/docx-import.ts): a Word template with placeholders, or a finished report.
 * Its sections as blocks, in the organisation's brand; its pictures stored as the template's images; notes on what
 * didn't come in kept with it until it is first saved.
 */
export async function importWord(store: Store, orgId: string, uid: string, name: any, body: any) {
  if (!okId(orgId) || !(await mayAdminister(orgId, uid))) { throw new AccessError(403, 'Only the organisation\'s administrators add templates'); }
  if (!Buffer.isBuffer(body) || !body.length) { throw bad('The Word file (.docx)'); }
  if (body.length > 40 * 1024 * 1024) { throw new AccessError(413, 'Word files up to 40 MB'); }
  const JSZip = require('jszip');
  let zip: any;
  try { zip = await JSZip.loadAsync(body); } catch { throw bad('That isn\'t a Word file (.docx)'); }
  const document = await zip.file('word/document.xml')?.async('string');
  if (!document) { throw bad('That isn\'t a Word document (.docx)'); }
  const styles = await zip.file('word/styles.xml')?.async('string');
  const rels = await zip.file('word/_rels/document.xml.rels')?.async('string');
  const all = COLLECTIONS.map(c => c.key);
  let out;
  try { out = importDocx({ document, styles, rels, media: {} }, k => knownField(k, all)); } catch { throw bad('The Word document couldn\'t be read'); }
  // its pictures: the template's own images
  const folder = `${imagePrefix(orgId)}import-${randomBytes(4).toString('hex')}/`;
  const srcOf = new Map<string, string>();
  for (const img of out.images.slice(0, 40)) {
    const f = zip.file(`word/${img.target}`) || zip.file(img.target);
    const buf: Buffer | null = f ? await f.async('nodebuffer') : null;
    if (!buf || buf.length > 5 * 1024 * 1024) { continue; }
    const ext = img.target.split('.').pop()!.toLowerCase();
    const path = `${folder}${randomBytes(3).toString('hex')}-${img.target.split('/').pop()!.replace(/[^A-Za-z0-9._-]/g, '_')}`;
    await writeFile(path, buf, ext === 'png' ? 'image/png' : 'image/jpeg');
    srcOf.set(img.ref, path);
  }
  const blocks = out.blocks.map((b: any) => (b.type === 'image' && String(b.src).startsWith('docx:') ? (srcOf.get(b.src.slice(5)) ? { ...b, src: srcOf.get(b.src.slice(5)) } : null) : b)).filter(Boolean);
  const file = String(name || 'Word document').split('/').pop()!.replace(/\.docx$/i, '').slice(0, 120);
  const title = file.trim() || 'Imported template';
  const content = checked({ kind: 'inspection', title, description: `Imported from the Word file “${file}”`, brand: await orgBrand(store, orgId), body: blocks });
  ownImages(content, orgId);
  const id = await store.records.add('html_templates', {
    orgId, level: 'organisation', kind: 'inspection', title, description: content.description || '', status: 'draft', version: 0, content,
    applies: NO_APPLIES, basedOn: { word: file }, importNotes: out.notes, draftChanged: true,
    createdBy: uid, createdAt: store.now(), updatedBy: uid, updatedAt: store.now(),
  });
  return { id, notes: out.notes, placeholders: out.placeholders, blocks: blocks.length };
}

export async function create(store: Store, orgId: string, uid: string, b: any) {
  if (!okId(orgId) || !(await mayAdminister(orgId, uid))) { throw new AccessError(403, 'Only the organisation\'s administrators add templates'); }
  let content: ReportTemplate, basedOn: any, startApplies: any = NO_APPLIES;
  if (b?.starter) {
    const s = STARTER_OF.get(String(b.starter));
    if (!s) { throw bad(`No starter "${String(b.starter).slice(0, 40)}" (${STARTERS.map(x => x.key).join(', ')})`); }
    content = s.template; basedOn = { starter: s.key };
    // made for kinds of asset (a pressure vessel's): applies to them once published
    if (s.classes?.length) { startApplies = { ...NO_APPLIES, assetTypes: [...s.classes] }; }
  } else if (b?.copyOf) {
    const from = await template(store, String(b.copyOf));
    await assertMayRead(store, from, uid);
    if (from.orgId !== orgId) { throw new AccessError(404, 'Not found'); }
    content = (await contentOf(store, from, from.level === 'organisation' ? 'draft' : 'published')).template;
    basedOn = { templateId: from.id, version: from.version || null };
  } else if (b?.template) {
    content = checked(b.template); basedOn = null;
  } else if (b?.wizard && typeof b.wizard === 'object') {
    // the template wizard's answers (reports/recipes.ts): what it is for, who reads it, its sections, its look
    content = templateFromAnswers(b.wizard); basedOn = { wizard: { kind: content.kind, audience: b.wizard.audience === 'internal' ? 'internal' : 'client' } };
  } else { throw bad('A starter, a template to copy (copyOf), the wizard\'s answers, or a template'); }
  const title = typeof b?.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 160) : (b?.copyOf ? `${content.title} (copy)` : content.title);
  content = checked({ ...content, title, ...(b?.kind ? { kind: kindOf(b.kind) } : {}) });
  if (b?.template) { ownImages(content, orgId); }
  const id = await store.records.add('html_templates', {
    orgId, level: 'organisation', kind: content.kind, title, description: content.description || '', status: 'draft', version: 0, content,
    applies: startApplies, basedOn, draftChanged: true, createdBy: uid, createdAt: store.now(), updatedBy: uid, updatedAt: store.now(),
  });
  return { id };
}

/**
 * A draft made by the platform from the wizard's ready-made sections, changed (the standards assistant, S3: the
 * sections a document's reporting clause asks for, and what to write that none covers). Administrators only; the
 * template is checked as any other; it applies to nothing until someone says what it is for and publishes it.
 */
/** A template's content checked as the API checks any (throws a 400 naming the problem). */
export const checkedTemplate = (t: any): ReportTemplate => checked(t);

export async function addDraft(store: Store, orgId: string, uid: string, content: ReportTemplate, basedOn: any): Promise<{ id: string }> {
  if (!okId(orgId) || !(await mayAdminister(orgId, uid))) { throw new AccessError(403, 'Only the organisation\'s administrators add templates'); }
  const c = checked(content);
  const id = await store.records.add('html_templates', {
    orgId, level: 'organisation', kind: c.kind, title: c.title, description: c.description || '', status: 'draft', version: 0, content: c,
    applies: NO_APPLIES, basedOn, draftChanged: true, createdBy: uid, createdAt: store.now(), updatedBy: uid, updatedAt: store.now(),
  });
  return { id };
}

export async function get(store: Store, id: string, uid: string) {
  const t = await template(store, id);
  await assertMayRead(store, t, uid);
  const draft = await contentOf(store, t, 'draft').catch(() => null);
  return { ...summary(t), draft: draft?.template || null, brandFrom: t.level === 'organisation' ? null : t.parentId,
           mayChange: await assertMayChange(store, t, uid).then(() => true, () => false) };
}

export async function save(store: Store, id: string, uid: string, b: any) {
  const t = await template(store, id);
  await assertMayChange(store, t, uid);
  if (t.status === 'retired') { throw new AccessError(409, 'Retired: put it back in use first'); }
  const raw = b?.template;
  if (!raw || typeof raw !== 'object') { throw bad('The template'); }
  if (t.level === 'organisation' && !isBlock(t)) {
    const content = checked({ ...raw, kind: t.kind });
    ownImages(content, t.orgId);
    await store.records.update('html_templates', id, () => ({ content, title: content.title, description: content.description || '', draftChanged: true,
                                                              updatedBy: uid, updatedAt: store.now(), importNotes: null }));
    return { ok: true };
  }
  if (raw.brand !== undefined) {
    throw new AccessError(403, 'The brand (colours, fonts, logos, cover, header and footer) is the organisation\'s: change it in its template');
  }
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 160) : t.title;
  const content: any = isBlock(t) ? { title, body: blockBodyOf(raw.body, title) } : { title, body: raw.body === null ? null : bodyOf(raw.body, title) };
  if (t.kind === 'daily' && raw.extraFields !== undefined) {
    try { content.extraFields = normaliseTemplate({ title, kind: 'daily', extraFields: raw.extraFields }).extraFields || []; } catch (e: any) {
      if (e instanceof TemplateError) { throw bad(e.message); }
      throw e;
    }
  }
  if (content.body) { ownImages({ body: content.body }, t.orgId); }
  await store.records.update('html_templates', id, () => ({ content, title, draftChanged: true, updatedBy: uid, updatedAt: store.now() }));
  return { ok: true };
}

export async function publish(store: Store, id: string, uid: string, b: any) {
  const t = await template(store, id);
  await assertMayChange(store, t, uid);
  if (t.level === 'inspection') { throw bad('An inspection\'s template is in use as saved'); }
  if (t.status === 'retired') { throw new AccessError(409, 'Retired: put it back in use first'); }
  if (t.version && !t.draftChanged) { return { version: t.version, changed: false }; }
  const n = (t.version || 0) + 1;
  if (t.level === 'organisation' && !isBlock(t)) { checked(t.content); }
  await store.records.create('html_template_versions', versionId(id, n), {
    templateId: id, orgId: t.orgId, version: n, content: t.content, note: typeof b?.note === 'string' ? b.note.slice(0, 500) : '',
    ...(t.parentId ? { parentId: t.parentId } : {}), publishedBy: uid, publishedAt: store.now(),
  });
  await store.records.update('html_templates', id, () => ({ version: n, status: 'published', draftChanged: false, publishedAt: store.now(), publishedBy: uid }));
  return { version: n, changed: true };
}

export async function versions(store: Store, id: string, uid: string) {
  const t = await template(store, id);
  await assertMayRead(store, t, uid);
  return (await store.records.list('html_template_versions', { templateId: id })).sort((a, b) => b.version - a.version)
    .map(v => ({ version: v.version, note: v.note || '', publishedBy: v.publishedBy, publishedAt: v.publishedAt }));
}

export async function retire(store: Store, id: string, uid: string, b: any) {
  const t = await template(store, id);
  if (t.level === 'inspection') { throw bad('An inspection\'s template goes back to what applies instead (DELETE /v1/inspections/:id/template)'); }
  await assertMayChange(store, t, uid);
  const retired = b?.retired !== false;
  await store.records.update('html_templates', id, () => ({ status: retired ? 'retired' : (t.version ? 'published' : 'draft'),
                                                            retiredAt: retired ? store.now() : null, retiredBy: retired ? uid : null }));
  return { status: retired ? 'retired' : (t.version ? 'published' : 'draft') };
}

export async function remove(store: Store, id: string, uid: string) {
  const t = await template(store, id);
  await assertMayChange(store, t, uid);
  if (t.version) { throw new AccessError(409, 'Published templates are retired, not removed: reports made with them keep them'); }
  if (t.level !== 'inspection' && (await store.records.list('html_templates', { parentId: id })).length) {
    throw new AccessError(409, 'Site versions or inspections use it');
  }
  await store.records.remove('html_templates', id);
  return { ok: true };
}

const slugs = (v: any, what: string): string[] => {
  const list = Array.isArray(v) ? v.slice(0, 200).map((x: any) => String(x).trim()) : [];
  list.forEach(x => { if (!SLUG.test(x)) { throw bad(`${what}: "${x.slice(0, 40)}"`); } });
  return [...new Set(list)];
};
const ids = (v: any, what: string): string[] => {
  const list = Array.isArray(v) ? v.slice(0, 500).map(String) : [];
  list.forEach(x => { if (!okId(x)) { throw bad(`${what}: "${x.slice(0, 40)}"`); } });
  return [...new Set(list)];
};

export async function setApplies(store: Store, id: string, uid: string, b: any) {
  const t = await template(store, id);
  if (t.level !== 'organisation') { throw bad('Only organisation templates say where they apply (a site\'s version applies to its site)'); }
  await assertMayChange(store, t, uid);
  const known = ((await store.records.get('configuration', 'company'))?.industries || []) as string[];
  const industries = (Array.isArray(b?.industries) ? b.industries : []).slice(0, 50).map((x: any) => String(x));
  industries.forEach((x: string) => { if (!known.includes(x)) { throw bad(`Industry: "${x.slice(0, 60)}" (${known.join(', ')})`); } });
  const applies: Applies = { default: !!b?.default, industries: [...new Set(industries)] as string[], assetTypes: slugs(b?.assetTypes, 'Asset type'),
                             standards: slugs(b?.standards, 'Standard (a profile key)'), siteIds: ids(b?.siteIds, 'Site'), assetIds: ids(b?.assetIds, 'Asset') };
  await store.records.update('html_templates', id, () => ({ applies, updatedBy: uid, updatedAt: store.now() }));
  // one default per kind: the others stop being it
  if (applies.default) {
    for (const o of await store.records.list('html_templates', { orgId: t.orgId, level: 'organisation' })) {
      if (o.id !== id && o.kind === t.kind && o.applies?.default) {
        await store.records.update('html_templates', o.id, () => ({ applies: { ...o.applies, default: false } }));
      }
    }
  }
  return { applies };
}

export async function siteVersion(store: Store, siteId: string, uid: string, b: any) {
  const site = okId(siteId) ? await store.records.get('sites', siteId) : null;
  if (!site) { throw new AccessError(404, 'No such site'); }
  const parent = await template(store, String(b?.parentId || ''));
  if (parent.level !== 'organisation' || isBlock(parent) || !parent.version || parent.status === 'retired') { throw bad('A published organisation template to start from'); }
  if (!(await can(uid, 'contribute', { site })) || !(await isStaffIn(parent.orgId, uid))) {
    throw new AccessError(403, 'Only the site\'s team make its version of a template');
  }
  const title = typeof b?.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 160) : `${parent.title} · ${site.name || 'site'}`;
  const from = await contentOf(store, parent);
  const id = await store.records.add('html_templates', {
    orgId: parent.orgId, level: 'site', siteId, parentId: parent.id, kind: parent.kind, title, status: 'draft', version: 0,
    content: { title, body: from.template.body }, basedOn: { templateId: parent.id, version: parent.version }, draftChanged: true,
    createdBy: uid, createdAt: store.now(), updatedBy: uid, updatedAt: store.now(),
  });
  return { id };
}

// ---------- a template's images

const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml' };
const MAX_IMAGE = 5 * 1024 * 1024;

export async function addImage(store: Store, id: string, uid: string, name: any, body: any) {
  const t = await template(store, id);
  await assertMayChange(store, t, uid);
  const clean = String(name || '').split('/').pop()!.replace(/[^A-Za-z0-9._-]/g, '_').slice(-80);
  const ext = clean.split('.').pop()!.toLowerCase();
  if (!clean || !IMAGE_TYPES[ext]) { throw bad('A PNG, JPEG or SVG image (?name=logo.png)'); }
  if (!Buffer.isBuffer(body) || !body.length) { throw bad('The image'); }
  if (body.length > MAX_IMAGE) { throw new AccessError(413, 'Images up to 5 MB'); }
  const head = body.subarray(0, 512).toString('latin1');
  const looks = ext === 'png' ? head.startsWith('\x89PNG') : ext === 'svg' ? /<svg[\s>]/i.test(body.subarray(0, 4096).toString('utf8')) : head.startsWith('\xff\xd8');
  if (!looks) { throw bad(`That isn't a ${ext.toUpperCase()} image`); }
  if (ext === 'svg' && /<script|on[a-z]+\s*=|javascript:|<foreignObject/i.test(body.toString('utf8'))) { throw bad('SVG images without scripts or links'); }
  const path = `${imagePrefix(t.orgId)}${id}/${randomBytes(4).toString('hex')}-${clean}`;
  await writeFile(path, body, IMAGE_TYPES[ext]);
  return { path };
}

export async function imageLink(store: Store, id: string, uid: string, path: any) {
  const t = await template(store, id);
  await assertMayRead(store, t, uid);
  const p = String(path || '');
  if (!p.startsWith(imagePrefix(t.orgId)) || p.includes('..')) { throw new AccessError(404, 'Not found'); }
  return { url: await readLink(p, 3600) };
}

// ---------- the template an inspection uses

const RUNGS = ['inspection', 'asset', 'site', 'standard', 'asset type', 'industry', 'organisation default', 'starter'] as const;
type Rung = typeof RUNGS[number];

export interface Resolved {
  template: ReportTemplate;
  templateId: string | null;
  version: number | null;
  title: string;
  /** Why this one: what the inspection matched. */
  because: Rung;
  starter?: string;
}

async function inspectionOf(store: Store, id: string, uid: string, edit = false) {
  const project = okId(id) ? await store.project(id) : null;
  if (!project || !(await (edit ? canEditProject : canReadProject)(project, uid))) { throw new AccessError(project && edit ? 403 : 404, project && edit ? 'Only the inspection\'s team choose its template' : 'No such inspection'); }
  return project;
}

/** The templates that could apply to the inspection, most specific first (each once, at its best rung). */
export async function candidates(store: Store, project: Doc, kind: TemplateKind): Promise<{ t: Doc, because: Rung }[]> {
  const orgId = reportingOrg(project);
  if (!orgId) { return []; }
  const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
  const all = await store.records.list('html_templates', { orgId });
  const live = new Set(all.filter(t => t.level === 'organisation' && t.version && t.status !== 'retired').map(t => t.id));
  // a site's version goes with the organisation template it was made from: retired with it
  const usable = all.filter(t => t.kind === kind && t.version && t.status !== 'retired' && (t.level === 'organisation' || (t.level === 'site' && live.has(t.parentId))));
  const profileKey = project.profile?.key || null;
  const out: { t: Doc, because: Rung }[] = [];
  const add = (because: Rung, list: Doc[]) => list.sort((a, b) => +new Date(b.publishedAt || 0) - +new Date(a.publishedAt || 0))
    .forEach(t => { if (!out.some(o => o.t.id === t.id)) { out.push({ t, because }); } });
  const orgs = usable.filter(t => t.level === 'organisation');
  add('asset', orgs.filter(t => asset && t.applies?.assetIds?.includes(asset.id)));
  add('site', usable.filter(t => t.level === 'site' && asset?.siteId && t.siteId === asset.siteId));
  add('site', orgs.filter(t => asset?.siteId && t.applies?.siteIds?.includes(asset.siteId)));
  add('standard', orgs.filter(t => profileKey && t.applies?.standards?.includes(profileKey)));
  // its asset type: the older assetType or its class (pressure-vessel…)
  const types = [asset?.assetType, classOfAsset(asset)].filter(Boolean);
  add('asset type', orgs.filter(t => types.some(x => t.applies?.assetTypes?.includes(x))));
  add('industry', orgs.filter(t => asset?.industry && t.applies?.industries?.includes(asset.industry)));
  add('organisation default', orgs.filter(t => t.applies?.default));
  return out;
}

export async function resolveFor(store: Store, project: Doc, kind: TemplateKind = 'inspection'): Promise<Resolved> {
  const orgId = reportingOrg(project);
  const own = orgId ? (await store.records.list('html_templates', { orgId, level: 'inspection', projectId: project.id })).find(t => t.kind === kind) : null;
  if (own) {
    const parent = await store.records.get('html_templates', own.parentId);
    if (parent && parent.status !== 'retired') {
      const c = await contentOf(store, own).catch(() => null);
      if (c) { return { template: c.template, templateId: own.id, version: null, title: own.title, because: 'inspection' }; }
    }
  }
  for (const { t, because } of await candidates(store, project, kind)) {
    const c = await contentOf(store, t).catch(() => null);
    if (c) { return { template: c.template, templateId: t.id, version: c.version, title: t.title, because }; }
  }
  // the built-in starter: the asset's industry pack's (packs plan, P3), else the general one
  const asset = kind === 'inspection' && project.assetId ? await store.records.get('assets', project.assetId).catch(() => null) : null;
  // the one made for its kind of asset (a pressure vessel's), else its pack's: the first of the organisation's packs
  // that lists its kind (a flare: Oil & gas and process for a process organisation, Offshore for an offshore one)
  const cls = asset ? classOfAsset(asset) : null;
  const org = orgId ? await store.records.get('organisations', orgId).catch(() => null) : null;
  const pack = cls ? (PACK_LIST.find(p => packsOf(org).includes(p.key) && p.assetClasses.includes(cls)) || packOfClass(cls)).key : null;
  const s = (cls && STARTERS.find(x => x.template.kind === kind && x.classes?.includes(cls)))
    || (pack && STARTERS.find(x => x.template.kind === kind && x.pack === pack && !x.classes)) || STARTERS.find(x => x.template.kind === kind && !x.pack) || STARTERS[0];
  return { template: s.template, templateId: null, version: null, title: s.template.title, because: 'starter', starter: s.key };
}

export async function inspectionTemplate(store: Store, id: string, uid: string, q: any) {
  const project = await inspectionOf(store, id, uid);
  const kind = kindOf(q?.kind);
  const r = await resolveFor(store, project, kind);
  const orgId = reportingOrg(project);
  const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
  const usable = orgId ? (await store.records.list('html_templates', { orgId })).filter(t => t.kind === kind && t.version && t.status !== 'retired'
    && (t.level === 'organisation' || (t.level === 'site' && asset?.siteId && t.siteId === asset.siteId))) : [];
  const own = orgId ? (await store.records.list('html_templates', { orgId, level: 'inspection', projectId: id })).find(t => t.kind === kind) : null;
  return {
    templateId: r.templateId, version: r.version, title: r.title, because: r.because, starter: r.starter || null,
    own: own ? { id: own.id, parentId: own.parentId, changed: !!own.content?.body } : null,
    choices: usable.map(t => ({ id: t.id, title: t.title, level: t.level, version: t.version })),
    mayChoose: await canEditProject(project, uid),
  };
}

export async function chooseForInspection(store: Store, id: string, uid: string, b: any) {
  const project = await inspectionOf(store, id, uid, true);
  const orgId = reportingOrg(project);
  const parent = await template(store, String(b?.parentId || ''));
  const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
  if (parent.orgId !== orgId || !parent.version || parent.status === 'retired' || parent.level === 'inspection'
      || (parent.level === 'site' && parent.siteId !== asset?.siteId)) {
    throw bad('A published template of the organisation reporting (or of this inspection\'s site)');
  }
  const kind = parent.kind as TemplateKind;
  const content = { title: parent.title, body: b?.body === undefined || b?.body === null ? null : bodyOf(b.body, parent.title) };
  if (content.body) { ownImages({ body: content.body }, orgId!); }
  const own = (await store.records.list('html_templates', { orgId, level: 'inspection', projectId: id })).find(t => t.kind === kind);
  if (own) {
    await store.records.update('html_templates', own.id, () => ({ parentId: parent.id, title: parent.title, content, updatedBy: uid, updatedAt: store.now() }));
    return { id: own.id };
  }
  return { id: await store.records.add('html_templates', {
    orgId, level: 'inspection', projectId: id, parentId: parent.id, kind, title: parent.title, status: 'published', version: 0, content,
    basedOn: { templateId: parent.id, version: parent.version }, createdBy: uid, createdAt: store.now(), updatedBy: uid, updatedAt: store.now() }) };
}

export async function unchoose(store: Store, id: string, uid: string, q: any) {
  const project = await inspectionOf(store, id, uid, true);
  const orgId = reportingOrg(project);
  const kind = kindOf(q?.kind);
  for (const t of orgId ? await store.records.list('html_templates', { orgId, level: 'inspection', projectId: id }) : []) {
    if (t.kind === kind) { await store.records.remove('html_templates', t.id); }
  }
  return { ok: true };
}

export function templateLibraryRoutes(store: Store) {
  const orgs = Router(), templates = Router(), sites = Router(), inspections = Router();
  const uid = (res: any) => res.locals.uid;
  orgs.get('/:orgId/templates', handler(async (req, res) => { res.json(await list(store, req.params.orgId, uid(res), req.query)); }));
  orgs.post('/:orgId/templates/import-word', express.raw({ type: '*/*', limit: '45mb' }),
    handler(async (req, res) => { res.json(await importWord(store, req.params.orgId, uid(res), req.query.name, req.body)); }));
  orgs.post('/:orgId/templates', handler(async (req, res) => { res.json(await create(store, req.params.orgId, uid(res), req.body)); }));
  templates.get('/:id', handler(async (req, res) => { res.json(await get(store, req.params.id, uid(res))); }));
  templates.put('/:id', handler(async (req, res) => { res.json(await save(store, req.params.id, uid(res), req.body)); }));
  templates.delete('/:id', handler(async (req, res) => { res.json(await remove(store, req.params.id, uid(res))); }));
  templates.post('/:id/publish', handler(async (req, res) => { res.json(await publish(store, req.params.id, uid(res), req.body)); }));
  templates.get('/:id/versions', handler(async (req, res) => { res.json(await versions(store, req.params.id, uid(res))); }));
  templates.post('/:id/retire', handler(async (req, res) => { res.json(await retire(store, req.params.id, uid(res), req.body)); }));
  templates.post('/:id/images', express.raw({ type: '*/*', limit: '6mb' }), handler(async (req, res) => { res.json(await addImage(store, req.params.id, uid(res), req.query.name, req.body)); }));
  templates.get('/:id/image-link', handler(async (req, res) => { res.json(await imageLink(store, req.params.id, uid(res), req.query.path)); }));
  templates.put('/:id/applies', handler(async (req, res) => { res.json(await setApplies(store, req.params.id, uid(res), req.body)); }));
  sites.post('/:siteId/templates', handler(async (req, res) => { res.json(await siteVersion(store, req.params.siteId, uid(res), req.body)); }));
  inspections.get('/:id/template', handler(async (req, res) => { res.json(await inspectionTemplate(store, req.params.id, uid(res), req.query)); }));
  inspections.put('/:id/template', handler(async (req, res) => { res.json(await chooseForInspection(store, req.params.id, uid(res), req.body)); }));
  inspections.delete('/:id/template', handler(async (req, res) => { res.json(await unchoose(store, req.params.id, uid(res), req.query)); }));
  return { orgs, templates, sites, inspections };
}
