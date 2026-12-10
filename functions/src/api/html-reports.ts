/**
 * Formal reports from HTML templates (the reports plan, R4; decisions 2026-11-11): made from the template an
 * inspection uses, their wording edited (never their data), locked for review, reviewed and approved with the
 * signatures reports already have (report-signing.ts reviewed: qualifications, the T3 second signer), sealed with the
 * inspection (seals.ts), and issued as the final PDF.
 *
 * They are `reports` records with engine 'html', so everything reports already do applies: sealing when locked
 * (frozen) and approved, change requests and amendments, the next revision superseding the last.
 *
 *   draft      the template's copy (taken when the report is made: later template changes don't alter it; "use the
 *              latest version" takes the template's newest, keeping the wording edits) with the inspection's data as
 *              it is now; marked DRAFT
 *   locked     the data taken as it is (a snapshot): what reviewers and approvers sign; unlocking clears their
 *              signatures (they signed what it was)
 *   sealed     approved and locked: the inspection is sealed, and the final PDF is issued: PDF/A, no watermark, its
 *              revision, issue date and verification link and QR code; its SHA-256 recorded on the report and seal.
 *              The revision it replaces gets a copy marked SUPERSEDED (its issued PDF is kept as it was)
 *
 * Wording: the report's headings and text blocks (in its sections; the cover, header and footer are the brand's).
 * The placeholders in them stay: the data in a report changes only where it comes from.
 * Certificate signatures (PAdES) can be added later at issue: the PDF's hash is the point they would sign.
 *
 *   POST   /v1/inspections/:id/html-reports    { name?, templateId? }    a report (the template the inspection uses)
 *   GET    /v1/inspections/:id/html-reports
 *   GET    /v1/html-reports/:id                the report, its wording, signatures, what the caller may do
 *   PUT    /v1/html-reports/:id/texts          { texts: { blockId: html | null } }
 *   PUT    /v1/html-reports/:id/details        { name?, distribution? }
 *   PUT    /v1/html-reports/:id/arrangement    { body }   its sections arranged: blocks moved (inside the lists they
 *                                              repeat in), removed, standard blocks added; nothing else changed
 *   POST   /v1/html-reports/:id/template-latest
 *   POST   /v1/html-reports/:id/lock           { lock }
 *   GET    /v1/html-reports/:id/pdf?which=draft|final    { pdf (base64), pages, warnings } | { pdf, hash, superseded }
 *   POST   /v1/html-reports/:id/issue          the final PDF again, when issuing it failed at sealing
 *   DELETE /v1/html-reports/:id                a report not sealed
 *   GET    /v1/verify/:code                    (no sign-in) what was issued under a verification code, and whether
 *                                              it is current
 */
import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError, can, canEditProject, canReadProject, ownerOf } from '../access';
import { cleanRichText } from '../reports/sanitise';
import { qrDataUri } from '../reports/qr';
import { ReportContext, renderReport } from '../reports/render';
import { Block, ReportTemplate, TemplateError, normaliseTemplate } from '../reports/template';
import { expandContent, usableFor } from './content-blocks';
import { verifyDaily } from './daily-html';
import { applyBrandKit, kitFor } from './brand-kits';
import { readFile, writeFile } from './files';
import { handler } from './http';
import { canApprove } from './qualifications';
import { fingerprint } from './seals';
import { contentOf, reportingOrg, resolveFor } from './template-library';
import { filesFor, htmlToPdf, inspectionContext } from './templates';
import { putImagesIn } from './report-media';
import { Doc, Store } from './store';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(v);
const text = (v: any, n = 300) => (typeof v === 'string' ? v : '').trim().slice(0, n);
const appUrl = () => (process.env.APP_URL || 'http://localhost:4200').replace(/\/$/, '');
const TOKEN = /\{\{\s*([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*){0,3})\s*\}\}/g;
const tokens = (s: string) => new Set([...String(s || '').matchAll(TOKEN)].map(m => m[1]));
const day = (d: any) => { const x = d ? new Date(d?.$time || d) : null; return x && !isNaN(+x) ? x.toISOString().slice(0, 10) : null; };

async function reportOf(store: Store, id: string): Promise<Doc> {
  const r = okId(id) ? await store.records.get('reports', id) : null;
  if (!r || r.engine !== 'html') { throw new AccessError(404, 'Not found'); }
  return r;
}
async function projectOf(store: Store, r: Doc): Promise<Doc> {
  const p = await store.project(r.reportData?.projectId);
  if (!p) { throw new AccessError(404, 'Its inspection is gone'); }
  return p;
}
async function readable(store: Store, id: string, uid: string) {
  const r = await reportOf(store, id);
  const project = await projectOf(store, r);
  if (!(await canReadProject(project, uid))) { throw new AccessError(404, 'Not found'); }
  return { r, project };
}
async function changeable(store: Store, id: string, uid: string) {
  const { r, project } = await readable(store, id, uid);
  if (!(await canEditProject(project, uid))) { throw new AccessError(403, 'Only the inspection\'s team change its reports'); }
  if (r.sealed) { throw new AccessError(409, 'This report is sealed: raise a change request to amend the inspection'); }
  return { r, project };
}

// ---------- the report's wording

function walk(list: Block[], fn: (b: Block, within: string | null, section: string) => void, within: string | null = null, sec = { h: '' }) {
  for (const b of list || []) {
    if (b.type === 'heading' && !within) { sec.h = b.text; }
    fn(b, within, sec.h);
    if (b.type === 'repeat') { walk(b.blocks, fn, b.source, sec); }
    if (b.type === 'box') { walk(b.blocks, fn, within, sec); }
    if (b.type === 'columns') { b.columns.forEach(c => walk(c.blocks, fn, within, sec)); }
  }
}

/** The template with the report's wording in it. */
export function withTexts(content: ReportTemplate, texts: Record<string, string>): ReportTemplate {
  const t: ReportTemplate = JSON.parse(JSON.stringify(content));
  walk(t.body, b => {
    const v = texts?.[b.id];
    if (typeof v !== 'string') { return; }
    if (b.type === 'text') { b.html = v; }
    if (b.type === 'heading') { b.text = v; }
  });
  return t;
}

/** The wording one can change: the headings and texts of the report's sections, in order. */
function wordingOf(content: ReportTemplate, texts: Record<string, string>) {
  const out: any[] = [];
  walk(content.body, (b, within, section) => {
    if (b.type !== 'text' && b.type !== 'heading') { return; }
    const original = b.type === 'text' ? b.html : b.text;
    out.push({ id: b.id, type: b.type, level: b.type === 'heading' ? b.level : null, section: b.type === 'heading' ? null : section, repeatsFor: within,
               original, current: typeof texts?.[b.id] === 'string' ? texts[b.id] : original, edited: typeof texts?.[b.id] === 'string',
               placeholders: [...tokens(original)] });
  });
  return out;
}

// ---------- what a report shows

/** Document control: the report's revisions (the inspection's seals, then this one), its signatures, distribution. */
async function documentControl(store: Store, r: Doc, project: Doc, mode: 'draft' | 'final' | 'superseded', issue?: { code: string, url: string, at: Date, revision: number }) {
  const users = new Map<string, any>();
  const nameOf = async (uid: string) => {
    if (!uid) { return ''; }
    if (!users.has(uid)) { users.set(uid, await store.records.get('users', uid)); }
    const u = users.get(uid);
    return u?.displayName || u?.email || '';
  };
  const marks = async (list: any[], role: string) => Promise.all((list || []).map(async (m: any) => ({
    role, name: m.name || await nameOf(m.id), organisation: m.orgName || '', qualification: m.qualification?.title || m.qualification?.name || m.qualification?.type || '',
    date: day(m.time) })));
  const approvals = [...await marks(r.reviewer, 'Reviewed'), ...await marks(r.approver, 'Approved')];
  const seals = (await store.records.list('seals', { projectId: project.id })).sort((a, b) => a.revision - b.revision);
  const revisions: any[] = [];
  for (const s of seals) {
    const rep = s.reportId ? await store.records.get('reports', s.reportId) : null;
    revisions.push({ rev: String(s.revision), date: day(s.sealedAt), description: s.amends ? `Amended (${s.amends.kind || 'change request'})` : 'First issue',
                     author: await nameOf(rep?.createdBy || rep?.uid), reviewer: (await marks(s.reviewers, '')).map(m => m.name).join(', '),
                     approver: (await marks(s.approvers, '')).map(m => m.name).join(', ') });
  }
  const revision = issue?.revision ?? r.sealed?.revision ?? r.revision ?? ((project.sealed?.revision || 0) + 1);
  if (!revisions.some(x => x.rev === String(revision))) {
    revisions.push({ rev: String(revision), date: day(new Date()), description: mode === 'draft' ? 'Draft' : '', author: await nameOf(r.createdBy || r.uid),
                     reviewer: approvals.filter(a => a.role === 'Reviewed').map(a => a.name).join(', '),
                     approver: approvals.filter(a => a.role === 'Approved').map(a => a.name).join(', ') });
  }
  const code = issue?.code || r.verifyCode || null, url = issue?.url || r.final?.verifyUrl || null;
  return {
    values: {
      'report.title': r.reportData?.name || '', 'report.revision': String(revision),
      'report.status': mode === 'draft' ? 'Draft' : mode === 'superseded' ? 'Superseded' : 'Final',
      'report.issued': mode === 'draft' ? null : day(issue?.at || r.final?.issuedAt),
      'report.verifyCode': mode === 'draft' ? null : code, 'report.verifyUrl': mode === 'draft' ? null : url,
      'report.qr': mode !== 'draft' && url ? qrDataUri(url) : null,
    },
    collections: { approvals, revisions, distribution: (r.reportData?.distribution || []).map((d: any) => ({ ...d })) },
  };
}

/** The report as HTML: its template with its wording, the data (its snapshot once locked), document control. */
export async function renderHtmlReport(store: Store, r: Doc, project: Doc, mode: 'draft' | 'final' | 'superseded', issue?: any) {
  // standard blocks put in place: the versions used when it was locked, else the latest
  const t = (await expandContent(store, withTexts(r.reportData.content, r.reportData.texts || {}), reportingOrg(project), project,
                                 r.reportData.snapshot ? r.reportData.contentUsed || {} : null)).template;
  const files = await filesFor(t, reportingOrg(project), '');
  const logo = t.brand.logo ? files[t.brand.logo] || null : null;
  const ctx: ReportContext = r.reportData.snapshot ? JSON.parse(JSON.stringify(r.reportData.snapshot)) : await inspectionContext(store, project, logo);
  ctx.files = files;
  const dc = await documentControl(store, r, project, mode, issue);
  // the report's own cover details win over the document control's number only where they were filled in
  for (const [k, v] of Object.entries(dc.values)) { if (k !== 'report.revision' || !ctx.values[k]) { ctx.values[k] = v; } }
  if (!r.reportData?.initialsRevision) { ctx.values['report.revision'] = dc.values['report.revision']; }
  ctx.collections = { ...ctx.collections, ...dc.collections };
  // the client's brand kit: as it was when the report was locked, else as it is now (brand-kits.ts)
  const branded = (await applyBrandKit(store, t, ctx, project, r.reportData.snapshot ? (r.reportData.brandKit ?? null) : undefined)).template;
  const out = renderReport(branded, ctx, { watermark: mode === 'draft' ? 'DRAFT' : mode === 'superseded' ? 'SUPERSEDED' : undefined });
  return { ...out, html: await putImagesIn(out.html, out.images) };
}

/** Whether the inspection's data changed since the report was locked (what reviewers and approvers would sign isn't it). */
export async function dataChangedSinceLock(store: Store, r: Doc): Promise<boolean> {
  // (any report locked with its data's fingerprint: HTML ones, and classic ones since the security review, I3)
  if (!r.freeze || r.sealed || !r.reportData?.dataHash) { return false; }
  return (await fingerprint(store, r.reportData.projectId, { reportData: null } as any, r.reportData.dataHashVersion || 1)).hash !== r.reportData.dataHash;
}

// ---------- making and changing reports

export async function generate(store: Store, uid: string, projectId: string, b: any) {
  const project = okId(projectId) ? await store.project(projectId) : null;
  if (!project || !(await canEditProject(project, uid))) { throw new AccessError(project ? 403 : 404, project ? 'Only the inspection\'s team make its reports' : 'Not found'); }
  if (project.sealed && project.amendment?.status !== 'open') {
    throw new AccessError(409, `This inspection is sealed (revision ${project.sealed.revision}): raise a change request to amend it`);
  }
  let chosen: { template: ReportTemplate, templateId: string | null, version: number | null, title: string, because: string, starter?: string };
  if (b?.templateId) {
    const t = okId(b.templateId) ? await store.records.get('html_templates', b.templateId) : null;
    const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
    if (!t || t.orgId !== reportingOrg(project) || !t.version || t.status === 'retired' || t.level === 'inspection'
        || (t.level === 'site' && t.siteId !== asset?.siteId)) { throw bad('A published template of the organisation reporting'); }
    const c = await contentOf(store, t);
    chosen = { template: c.template, templateId: t.id, version: c.version, title: t.title, because: 'chosen' };
  } else {
    chosen = await resolveFor(store, project, 'inspection');
  }
  const initials: any = (await store.projectChildren(project.id, 'initials').catch(() => [] as Doc[]))
    .sort((a, z) => +new Date(z.createdTime?.$time || z.createdTime || 0) - +new Date(a.createdTime?.$time || a.createdTime || 0))[0] || {};
  const name = text(b?.name, 200) || `${chosen.title} · ${project.name || 'inspection'}`;
  const id = await store.records.add('reports', {
    uid, createdBy: uid, createdDate: new Date(), engine: 'html', freeze: false, reportLocation: { status: 'draft' },
    ...(project.sealed ? { revision: project.amendment.revision } : {}),
    reportData: { projectId: project.id, name, initialsData: initials, initialsRevision: !!initials.revision,
                  template: { id: chosen.templateId, version: chosen.version, title: chosen.title, because: chosen.because, starter: chosen.starter || null },
                  content: chosen.template, texts: {}, distribution: [], snapshot: null },
  });
  return { id };
}

export async function list(store: Store, uid: string, projectId: string) {
  const project = okId(projectId) ? await store.project(projectId) : null;
  if (!project || !(await canReadProject(project, uid))) { throw new AccessError(404, 'Not found'); }
  return (await store.records.list('reports', { engine: 'html' })).filter(r => r.reportData?.projectId === projectId)
    .sort((a, b) => +new Date(b.createdDate?.$time || b.createdDate || 0) - +new Date(a.createdDate?.$time || a.createdDate || 0))
    .map(r => ({ id: r.id, name: r.reportData?.name, status: statusOf(r), revision: r.sealed?.revision || r.revision || null, template: r.reportData?.template?.title,
                 createdDate: r.createdDate, issuedAt: r.final?.issuedAt || null, supersededBy: r.supersededBy?.revision || null }));
}

function statusOf(r: Doc): string {
  if (r.supersededBy) { return 'superseded'; }
  if (r.sealed) { return r.final?.pdf ? 'issued' : 'sealed'; }
  if (r.freeze) { return (r.approver || []).length ? 'approved' : (r.reviewer || []).length ? 'reviewed' : 'in review'; }
  return 'draft';
}

export async function get(store: Store, uid: string, id: string) {
  const { r, project } = await readable(store, id, uid);
  const mayEdit = !r.sealed && !r.freeze && await canEditProject(project, uid);
  const mayTeam = await canEditProject(project, uid);
  const signedBy = (list: any[]) => (list || []).some((m: any) => m.id === uid);
  const approve = r.freeze && !r.sealed && !signedBy(r.approver) ? await canApprove(store, uid, project, r) : null;
  const mayReview = !!r.freeze && !r.sealed && !signedBy(r.reviewer) && await can(uid, 'review', { project });
  const tplId = r.reportData?.template?.id;
  const latest = tplId ? (await store.records.get('html_templates', tplId))?.version || null : null;
  const dc = await documentControl(store, r, project, r.sealed ? 'final' : 'draft');
  const changed = await dataChangedSinceLock(store, r);
  return {
    dataChanged: changed,
    id: r.id, projectId: project.id, name: r.reportData?.name, status: statusOf(r), frozen: !!r.freeze, sealed: r.sealed || null,
    revision: dc.values['report.revision'], supersededBy: r.supersededBy || null,
    final: r.final ? { issuedAt: r.final.issuedAt || null, hash: r.final.pdfHash || null, verifyCode: r.verifyCode || null, verifyUrl: r.final.verifyUrl || null,
                       failed: r.final.status === 'failed' ? r.final.message || 'Issuing failed' : null } : null,
    template: { ...(r.reportData?.template || {}), latestVersion: latest },
    body: r.reportData.content.body, standardBlocks: await standardBlocksIn(store, r, project),
    wording: wordingOf(r.reportData.content, r.reportData.texts || {}),
    distribution: r.reportData?.distribution || [], approvals: dc.collections.approvals, lockedAt: r.reportData?.snapshotAt || null,
    may: { edit: mayEdit, lock: mayTeam && !r.freeze && !r.sealed, unlock: mayTeam && !!r.freeze && !r.sealed, review: mayReview,
           approve: !!approve?.ok, approveWhy: approve && !approve.ok ? approve.why : null, remove: mayTeam && !r.sealed,
           issue: mayTeam && !!r.sealed && !r.final?.pdf },
  };
}

/** The standard blocks in a report: what each content block is (the block used, its level and version). */
async function standardBlocksIn(store: Store, r: Doc, project: Doc) {
  const t = r.reportData.content as ReportTemplate;
  const { used } = await expandContent(store, t, reportingOrg(project), project, r.reportData.snapshot ? r.reportData.contentUsed || {} : null);
  return used;
}

/** JSON with its keys in order (records come back from the database with their keys reordered). */
function canonical(v: any): string {
  if (Array.isArray(v)) { return `[${v.map(canonical).join(',')}]`; }
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** Each block of a body: its own settings (without the blocks inside it) and the collections it repeats in. */
function shapeOf(body: Block[]) {
  const out = new Map<string, { own: string, scope: string, type: string }>();
  const dup: string[] = [];
  const walkIn = (list: Block[], scope: string[]) => list.forEach(b => {
    // the blocks inside are compared on their own; a table's or a details table's columns are its settings
    const { blocks, ...rest } = b as any;
    if (b.type === 'columns') { rest.columns = b.columns.map(c => c.width ?? null); }
    if (out.has(b.id)) { dup.push(b.id); }
    out.set(b.id, { own: canonical(rest),
                    scope: scope.join('/'), type: b.type });
    if (b.type === 'repeat') { walkIn(b.blocks, [...scope, b.source]); }
    if (b.type === 'box') { walkIn(b.blocks, scope); }
    if (b.type === 'columns') { b.columns.forEach(c => walkIn(c.blocks, scope)); }
  });
  walkIn(body, []);
  return { out, dup };
}

/** Blocks that only lay out others (or space and page breaks): added, and their layout changed, when arranging. */
const LAYOUT_BLOCKS = new Set(['columns', 'box', 'spacer', 'page-break']);

/** A report's sections arranged (decisions 2026-11-11: its structure, not its data): its blocks moved, inside the
 *  lists they repeat in (a finding's details stay inside "for each finding"), removed, and standard blocks and layout
 *  blocks (columns, box, space, page break) added. Other blocks' own settings don't change here (that is the
 *  template's, or the inspection's version of it); layout blocks' do (column widths, a box's frame, a space's height). */
export async function arrange(store: Store, uid: string, id: string, b: any) {
  const { r, project } = await changeable(store, id, uid);
  if (r.freeze) { throw new AccessError(409, 'Locked for review: unlock it to arrange its sections'); }
  let body: Block[];
  try { body = normaliseTemplate({ title: 'x', body: b?.body }).body; } catch (e: any) {
    if (e instanceof TemplateError) { throw bad(`The sections aren't usable: ${e.message}`); }
    throw e;
  }
  const before = shapeOf(r.reportData.content.body || []).out;
  const { out: after, dup } = shapeOf(body);
  if (dup.length) { throw bad('A block is in the report twice'); }
  const usable = await usableFor(store, project);
  for (const [bid, x] of after) {
    const was = before.get(bid);
    if (!was) {
      if (LAYOUT_BLOCKS.has(x.type)) { continue; }
      if (x.type !== 'content') { throw bad('Only standard blocks and layout blocks (columns, box, space, page break) are added here: other blocks are the template\'s (or the inspection\'s version of it)'); }
      const c: any = JSON.parse(x.own);
      if (!usable.some(t => (c.blockId ? t.id === c.blockId : t.key === c.key))) { throw bad('A standard block this inspection\'s reports can use (published)'); }
      continue;
    }
    if (was.type !== x.type) { throw bad('A block\'s settings are the template\'s: only its place changes here'); }
    if (was.own !== x.own && !LAYOUT_BLOCKS.has(x.type)) { throw bad('A block\'s settings are the template\'s: only its place changes here'); }
    if (was.scope !== x.scope) { throw bad('A block that repeats for each finding (or each member…) stays inside what it repeats for'); }
  }
  const texts = Object.fromEntries(Object.entries(r.reportData.texts || {}).filter(([k]) => after.has(k)));
  await store.records.update('reports', id, cur => ({ reportData: { ...cur.reportData, content: { ...cur.reportData.content, body }, texts, arranged: true },
                                                     editedDate: new Date(), editedBy: uid }));
  return { ok: true };
}

export async function saveTexts(store: Store, uid: string, id: string, b: any) {
  const { r } = await changeable(store, id, uid);
  if (r.freeze) { throw new AccessError(409, 'Locked for review: unlock it to change its wording'); }
  const given = b?.texts && typeof b.texts === 'object' ? b.texts : null;
  if (!given) { throw bad('texts: { block id: wording }'); }
  const blocks = new Map(wordingOf(r.reportData.content, {}).map(w => [w.id, w]));
  const texts = { ...(r.reportData.texts || {}) };
  for (const [bid, v] of Object.entries(given)) {
    const w = blocks.get(bid);
    if (!w) { throw bad(`No heading or text "${String(bid).slice(0, 40)}" in this report`); }
    if (v === null) { delete texts[bid]; continue; }
    const val = w.type === 'text' ? cleanRichText(String(v)).slice(0, 100_000) : text(v, 300);
    const lost = w.placeholders.filter((p: string) => !tokens(val).has(p));
    if (lost.length) { throw new AccessError(400, `Keep the details that come from the data ({{${lost[0]}}}): they change only where they come from`); }
    if (val === w.original) { delete texts[bid]; } else { texts[bid] = val; }
  }
  await store.records.update('reports', id, cur => ({ reportData: { ...cur.reportData, texts }, editedDate: new Date(), editedBy: uid }));
  return { ok: true, edited: Object.keys(texts).length };
}

export async function saveDetails(store: Store, uid: string, id: string, b: any) {
  const { r } = await changeable(store, id, uid);
  if (r.freeze) { throw new AccessError(409, 'Locked for review: unlock it to change it'); }
  const set: any = {};
  if (b?.name !== undefined) { const n = text(b.name, 200); if (!n) { throw bad('A name'); } set.name = n; }
  if (b?.distribution !== undefined) {
    if (!Array.isArray(b.distribution)) { throw bad('distribution: a list'); }
    set.distribution = b.distribution.slice(0, 100).map((d: any) => ({ name: text(d?.name, 120), organisation: text(d?.organisation, 160), email: text(d?.email, 254),
                                                                       copies: text(d?.copies, 40) })).filter((d: any) => d.name || d.organisation || d.email);
  }
  await store.records.update('reports', id, cur => ({ reportData: { ...cur.reportData, ...set }, editedDate: new Date(), editedBy: uid }));
  return { ok: true };
}

export async function useLatest(store: Store, uid: string, id: string) {
  const { r } = await changeable(store, id, uid);
  if (r.freeze) { throw new AccessError(409, 'Locked for review: unlock it first'); }
  const tid = r.reportData?.template?.id;
  const t = tid ? await store.records.get('html_templates', tid) : null;
  if (!t?.version) { throw new AccessError(409, 'Made from a starting template: there is no newer version'); }
  if (t.version === r.reportData.template.version && t.level !== 'inspection') { return { changed: false, version: t.version }; }
  const c = await contentOf(store, t);
  const ids = new Set(wordingOf(c.template, {}).map(w => w.id));
  const texts = Object.fromEntries(Object.entries(r.reportData.texts || {}).filter(([k]) => ids.has(k)));
  await store.records.update('reports', id, cur => ({ reportData: { ...cur.reportData, content: c.template, texts,
    template: { ...cur.reportData.template, version: c.version } } }));
  return { changed: true, version: c.version, keptEdits: Object.keys(texts).length, droppedEdits: Object.keys(r.reportData.texts || {}).length - Object.keys(texts).length };
}

export async function lock(store: Store, uid: string, id: string, b: any) {
  const { r, project } = await changeable(store, id, uid);
  const { freeze } = require('./report-signing');
  if (b?.lock !== false) {
    if (r.freeze) { return { locked: true }; }
    const t = withTexts(r.reportData.content, r.reportData.texts || {});
    const files = await filesFor(t, reportingOrg(project), '');
    const snapshot = await inspectionContext(store, project, t.brand.logo ? files[t.brand.logo] || null : null);
    // the standard blocks' versions as they are now: kept with the data
    const contentUsed = (await expandContent(store, t, reportingOrg(project), project)).used;
    // the data's fingerprint as locked: approval waits while it differs (changed since: unlock and lock again)
    const { hash: dataHash, version: dataHashVersion } = await fingerprint(store, project.id, { reportData: null } as any);
    // the client's brand kit as it is now: kept with the data
    const brandKit = await kitFor(store, project);
    await store.records.update('reports', id, cur => ({ reportData: { ...cur.reportData, snapshot, snapshotAt: new Date().toISOString(), dataHash, dataHashVersion, contentUsed, brandKit },
                                                       reportLocation: { status: 'in-review' } }));
    const out = await freeze(store, uid, id, { freeze: true });
    return { locked: true, ...(out.sealed ? { sealed: out.sealed } : {}) };
  }
  if (!r.freeze) { return { locked: false }; }
  await freeze(store, uid, id, { freeze: false });
  // they signed what it was: changed, it is reviewed and approved again
  await store.records.update('reports', id, cur => ({ reviewer: [], approver: [], reportData: { ...cur.reportData, snapshot: null, snapshotAt: null, dataHash: null, contentUsed: null, brandKit: null },
                                                     reportLocation: { status: 'draft' } }));
  return { locked: false };
}

export async function pdf(store: Store, uid: string, id: string, which: any) {
  const { r, project } = await readable(store, id, uid);
  if (which === 'final') {
    if (!r.final?.pdf) { throw new AccessError(409, 'Not issued yet'); }
    const path = r.supersededBy && r.final.supersededPdf ? r.final.supersededPdf : r.final.pdf;
    const data = await readFile(path);
    return { pdf: data.toString('base64'), hash: r.final.pdfHash, superseded: !!r.supersededBy, name: `${r.reportData?.name || 'report'} rev ${r.final.revision}` };
  }
  if (!(await canEditProject(project, uid)) && !r.freeze) { throw new AccessError(403, 'The draft is the team\'s until it is locked for review'); }
  const out = await renderHtmlReport(store, r, project, 'draft');
  const made = await htmlToPdf(out.html, '');
  return { pdf: made.pdf.toString('base64'), pages: made.pages, warnings: out.warnings, advice: out.advice || [] };
}

export async function remove(store: Store, uid: string, id: string) {
  const { r } = await changeable(store, id, uid);
  if (r.freeze && (r.approver || []).length) { throw new AccessError(409, 'Approved: unlock it first'); }
  await store.records.remove('reports', id);
  return { ok: true };
}

// ---------- issuing the final PDF (when the inspection is sealed with the report: report-signing.ts sealIfReady)

/** The final PDF: PDF/A, its revision, issue date, verification link and QR code; stored, its hash recorded. The
 *  report it replaces gets a copy marked SUPERSEDED. Failing doesn't undo the seal: it can be issued again. */
export async function issue(store: Store, id: string, revision: number, previousId?: string | null) {
  const r = await store.records.get('reports', id);
  if (!r || r.engine !== 'html') { return; }
  try {
    const project = await projectOf(store, r);
    const code = r.verifyCode || randomBytes(12).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 16).toUpperCase();
    const url = `${appUrl()}/verify/${code}`, at = new Date();
    const out = await renderHtmlReport(store, { ...r, verifyCode: code }, project, 'final', { code, url, at, revision });
    const made = await htmlToPdf(out.html, '', 'pdf/a-3b');
    const path = `reports/${id}/final-r${revision}.pdf`;
    await writeFile(path, made.pdf, 'application/pdf');
    const hash = createHash('sha256').update(made.pdf).digest('hex');
    await store.records.update('reports', id, () => ({
      verifyCode: code, reportLocation: { status: 'final', pdf: path },
      final: { pdf: path, pdfHash: hash, revision, verifyUrl: url, issuedAt: at.toISOString(), pages: made.pages, pdfa: 'PDF/A-3b',
               signature: null /* certificate signatures (PAdES) would sign this file here */ } }));
    if (r.sealed?.sealId) { await require('./seals').attestIssue(store, r.sealed.sealId, hash, code, path).catch((e: any) => console.warn('issue not attested', e?.message || e)); }
    if (previousId && previousId !== id) { await supersede(store, previousId, revision).catch(e => console.error('superseded copy', e?.message || e)); }
  } catch (e: any) {
    console.error('issuing report', id, e?.message || e);
    await store.records.update('reports', id, cur => ({ final: { ...(cur.final || {}), status: 'failed', message: String(e?.message || e).slice(0, 300) } })).catch(() => null);
  }
}

async function supersede(store: Store, id: string, byRevision: number) {
  const r = await store.records.get('reports', id);
  if (!r || r.engine !== 'html' || !r.final?.pdf) { return; }
  const project = await projectOf(store, r);
  const out = await renderHtmlReport(store, r, project, 'superseded',
    { code: r.verifyCode, url: r.final.verifyUrl, at: new Date(r.final.issuedAt), revision: r.final.revision });
  const made = await htmlToPdf(out.html, '', 'pdf/a-3b');
  const path = `reports/${id}/final-r${r.final.revision}-superseded.pdf`;
  await writeFile(path, made.pdf, 'application/pdf');
  await store.records.update('reports', id, cur => ({ final: { ...cur.final, supersededPdf: path, supersededByRevision: byRevision } }));
}

export async function issueAgain(store: Store, uid: string, id: string) {
  const { r, project } = await readable(store, id, uid);
  if (!(await canEditProject(project, uid))) { throw new AccessError(403, 'Only the inspection\'s team'); }
  if (!r.sealed) { throw new AccessError(409, 'Not sealed yet'); }
  if (r.final?.pdf) { return { issued: true }; }
  await issue(store, id, r.sealed.revision, null);
  const after = await store.records.get('reports', id);
  if (!after?.final?.pdf) { throw new AccessError(502, after?.final?.message || 'Issuing failed'); }
  return { issued: true };
}

// ---------- verification (no sign-in)

async function recordCheck(store: Store, r: Doc) {
  const sealId = r.sealed?.sealId;
  const seal = sealId ? await store.records.get('seals', sealId).catch(() => null) : null;
  if (!seal) { return { sealed: false }; }
  const { verifySeal, verifyIssue } = require('./seals');
  const v = await verifySeal(store, { ...seal, id: sealId });
  const pdf = await verifyIssue(store, sealId, r.final?.pdfHash || '');
  return { sealed: true, revision: seal.revision, intact: v.ok && pdf !== false, fingerprint: v.fingerprint, signature: v.signature, chain: v.chain,
           pdf, problems: [...v.why, ...(pdf === false ? ['The PDF\'s hash is not the one its seal attests'] : [])] };
}

export async function verify(store: Store, code: string) {
  const c = String(code || '').toUpperCase();
  if (!/^[A-Z0-9]{8,32}$/.test(c)) { throw new AccessError(404, 'No report was issued with this code'); }
  const r = (await store.records.list('reports', { verifyCode: c }))[0];
  if (!r?.final?.pdf) {
    // a daily report (daily-html.ts) issued with it
    const daily = await verifyDaily(store, c);
    if (daily) { return daily; }
    throw new AccessError(404, 'No report was issued with this code');
  }
  const project = await store.project(r.reportData?.projectId);
  const org = project ? await store.records.get('organisations', reportingOrg(project) || ownerOf(project) || '') : null;
  const next = r.supersededBy?.reportId ? await store.records.get('reports', r.supersededBy.reportId) : null;
  const snap = r.reportData?.snapshot?.values || {};
  return {
    title: r.reportData?.name || '', documentNumber: snap['report.documentNumber'] || null, revision: r.final.revision, issuedAt: r.final.issuedAt,
    issuedBy: org?.name || null, status: r.supersededBy ? 'superseded' : 'current', sha256: r.final.pdfHash, pages: r.final.pages || null,
    supersededBy: r.supersededBy ? { revision: r.supersededBy.revision, issuedAt: next?.final?.issuedAt || null, verifyCode: next?.verifyCode || null } : null,
    // the record behind it, checked now (I5): the seal still matches the inspection, is signed and chained, and attests this PDF
    record: await recordCheck(store, r),
  };
}

export function htmlReportRoutes(store: Store) {
  const inspections = Router(), reports = Router(), open = Router();
  const uid = (res: any) => res.locals.uid;
  inspections.post('/:id/html-reports', handler(async (req, res) => { res.json(await generate(store, uid(res), req.params.id, req.body)); }));
  inspections.get('/:id/html-reports', handler(async (req, res) => { res.json(await list(store, uid(res), req.params.id)); }));
  reports.get('/:id', handler(async (req, res) => { res.json(await get(store, uid(res), req.params.id)); }));
  reports.put('/:id/texts', handler(async (req, res) => { res.json(await saveTexts(store, uid(res), req.params.id, req.body)); }));
  reports.put('/:id/details', handler(async (req, res) => { res.json(await saveDetails(store, uid(res), req.params.id, req.body)); }));
  reports.put('/:id/arrangement', handler(async (req, res) => { res.json(await arrange(store, uid(res), req.params.id, req.body)); }));
  reports.post('/:id/template-latest', handler(async (req, res) => { res.json(await useLatest(store, uid(res), req.params.id)); }));
  reports.post('/:id/lock', handler(async (req, res) => { res.json(await lock(store, uid(res), req.params.id, req.body)); }));
  reports.get('/:id/pdf', handler(async (req, res) => { res.json(await pdf(store, uid(res), req.params.id, req.query.which)); }));
  reports.post('/:id/issue', handler(async (req, res) => { res.json(await issueAgain(store, uid(res), req.params.id)); }));
  reports.delete('/:id', handler(async (req, res) => { res.json(await remove(store, uid(res), req.params.id)); }));
  open.get('/seal-key', handler(async (_req, res) => { res.json(await require('./seals').sealPublicKey()); }));   // to check seals oneself
  open.get('/:code', handler(async (req, res) => { res.json(await verify(store, req.params.code)); }));
  return { inspections, reports, open };
}
