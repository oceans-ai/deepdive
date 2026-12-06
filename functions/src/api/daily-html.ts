/**
 * Daily reports on the report engine (the reports plan, R6b; decisions 2026-11-12): written in a form, drawn by the
 * inspection's daily template (template-library.ts resolveFor 'daily'), reviewed, approved, and fixed on approval
 * like formal reports (the data and the template kept, a PDF, a verification code and QR).
 *
 *   GET    /v1/inspections/:id/daily                     the template, its extra fields, the reports, what the
 *                                                        caller may do (engine: html, the only one since the classic
 *                                                        daily reports were retired before 1.0)
 *   POST   /v1/inspections/:id/daily                     a new daily report (the next number, today, the last
 *                                                        one's details carried over)
 *   PUT    /v1/inspections/:id/daily/:rid                { the form's fields }   while a draft or sent back
 *   POST   /v1/inspections/:id/daily/:rid/preview        { format: html | pdf }   drawn (DRAFT until approved)
 *   POST   /v1/inspections/:id/daily/:rid/submit         the author sends it for review (the reviewer is told)
 *   POST   /v1/inspections/:id/daily/:rid/review         the reviewer: reviewed (the approver is told)
 *   POST   /v1/inspections/:id/daily/:rid/send-back      { comment }   the reviewer or the approver: back to its
 *                                                        author, with why
 *   POST   /v1/inspections/:id/daily/:rid/approve        the approver: fixed and issued (PDF, code, QR), emailed
 *
 * Flow: draft → sent for review → reviewed → approved; sent back from review or approval → the author changes it and
 * sends it again. Only the reviewer and the approver named on it review and approve it. An approved report doesn't
 * change. (The classic daily reports, from HTML templates copied into each inspection, were retired before 1.0.)
 */
import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError, can, canEditProject, canReadProject } from '../access';
import { qrDataUri } from '../reports/qr';
import { renderReport } from '../reports/render';
import { ReportTemplate } from '../reports/template';
import { expandContent } from './content-blocks';
import { dailyContext, dailyStatus, dayOf } from './daily-context';
import { pathOf, writeFile } from './files';
import { nameOf } from './guards';
import { handler } from './http';
import { applyBrandKit, kitFor } from './brand-kits';
import { putImagesIn } from './report-media';
import { reportingOrg, resolveFor } from './template-library';
import { filesFor, htmlToPdf } from './templates';
import { Doc, Store } from './store';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(v);
const appUrl = () => (process.env.APP_URL || 'http://localhost:4200').replace(/\/$/, '');
const text = (v: any, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const esc = (v: any) => text(v, 2000).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' } as any)[c]);

/** The form's fields a writer sets (the rest is the server's: number, workflow, approval). */
const SHORT = ['projectName', 'projectLocation', 'clientName', 'projectDescription', 'revision', 'workPermitNo', 'workSite', 'location',
               'personnelName', 'personnelCompany', 'position'];
const LONG = ['weatherConditions', 'dailyProgressAchieved', 'next24HourPlanning', 'comments', 'safetyIncidents', 'nearMisses', 'safetyNotes'];

async function inspection(store: Store, id: string, uid: string) {
  const project = okId(id) ? await store.project(id) : null;
  if (!project || !(await canReadProject(project, uid))) { throw new AccessError(404, 'Not found'); }
  return project;
}
async function reportOf(store: Store, project: Doc, rid: string) {
  const d = okId(rid) ? await store.projectChild(project.id, 'daily-reports', rid) : null;
  if (!d || d.engine !== 'html') { throw new AccessError(404, 'Not found'); }
  return d;
}
const stage = (d: Doc) => (d.isApproved ? 'approved' : d.isReviewed ? 'reviewed' : d.sendForReview ? 'review' : 'draft');

/** May this person write, review or approve the inspection's daily reports: by the permissions their roles give there
 *  (add data to write, review, approve: Admin › People and roles). */
async function mayDaily(_store: Store, project: Doc, uid: string, step: 'write' | 'review' | 'approve'): Promise<boolean> {
  if (step === 'write') { return canEditProject(project, uid); }
  return can(uid, step, { project }).catch(() => false);
}

/** What the caller may do with a daily report. */
async function mayOf(project: Doc, d: Doc, uid: string, store?: Store) {
  const writer = store ? await mayDaily(store, project, uid, 'write') : await canEditProject(project, uid);
  const s = stage(d);
  return {
    edit: writer && s === 'draft', submit: writer && s === 'draft',
    review: s === 'review' && d.reviewer === uid, approve: s === 'reviewed' && d.approver === uid,
    sendBack: (s === 'review' && d.reviewer === uid) || (s === 'reviewed' && d.approver === uid),
    remove: writer && s === 'draft' && !d.returned, email: writer && s === 'approved',
  };
}

async function templateOf(store: Store, project: Doc, d: Doc | null): Promise<{ template: ReportTemplate, templateId: string | null, version: number | null, title: string, because: string }> {
  if (d?.snapshot?.template) { return { template: d.snapshot.template, templateId: d.snapshot.templateId || null, version: d.snapshot.version ?? null, title: d.snapshot.title || '', because: 'fixed' }; }
  const r = await resolveFor(store, project, 'daily');
  return { template: r.template, templateId: r.templateId, version: r.version, title: r.title, because: r.because };
}

function summary(d: Doc) {
  return { id: d.id, number: d.reportNumber ?? null, date: dayOf(d.reportDate), status: dailyStatus(d), stage: stage(d),
           reviewer: d.reviewer || null, approver: d.approver || null, createdBy: d.createdBy || null,
           returned: d.returned || null, pdf: d.reportLocation?.pdf || null, verifyCode: d.verifyCode || null };
}

export async function overview(store: Store, uid: string, id: string) {
  const project = await inspection(store, id, uid);
  const engine = 'html';
  const writer = await mayDaily(store, project, uid, 'write');
  const t = await templateOf(store, project, null);
  const all = (await store.projectChildren(project.id, 'daily-reports')).filter(d => d.engine === 'html');
  // reviewers and approvers see the reports named to them; the team sees all
  const mine = writer ? all : all.filter(d => d.reviewer === uid || d.approver === uid || d.createdBy === uid);
  const reports = await Promise.all(mine.sort((a, b) => (Number(b.reportNumber) || 0) - (Number(a.reportNumber) || 0))
    .map(async d => ({ ...summary(d), may: await mayOf(project, d, uid, store) })));
  const uids = [...new Set(mine.flatMap(d => [d.reviewer, d.approver, d.createdBy]).filter(u => typeof u === 'string' && u))] as string[];
  const people = Object.fromEntries(await Promise.all(uids.map(async u => [u, nameOf(await store.records.get('users', u).catch(() => null)) || ''])));
  return { engine, mayWrite: writer, template: { title: t.title, because: t.because, templateId: t.templateId, version: t.version, extraFields: t.template.extraFields || [] },
           reports, people };
}

export async function get(store: Store, uid: string, id: string, rid: string) {
  const project = await inspection(store, id, uid);
  const d = await reportOf(store, project, rid);
  const t = await templateOf(store, project, d);
  // the findings made that day, to mark those needing immediate attention
  const all = await store.listFindings({ projectId: project.id }).catch(() => [] as Doc[]);
  const day = dayOf(d.reportDate);
  const ctx = await dailyContext(store, project, d, t.template, null);
  const items = (ctx.collections.findings || []).filter((i: any) => {
    const f = all.find(x => x.id === i._key);
    return day && dayOf(f?.createdAt || f?.createdTime || f?.updatedAt) === day;
  }).map((i: any) => ({ id: i._key, ref: i.ref, class: i.class, severityLabel: i.severityLabel, location: i.location }));
  const team = Object.keys(project.people || {});
  // the reviewer and approver are chosen among those who may (mayDaily: their roles' permissions, or team roles)
  const people = await Promise.all(team.map(async u => ({ uid: u, name: nameOf(await store.records.get('users', u).catch(() => null)) || u,
                                                         review: await mayDaily(store, project, u, 'review'), approve: await mayDaily(store, project, u, 'approve') })));
  const { snapshot, ...rest } = d;
  return { report: { ...rest, ...summary(d) }, may: await mayOf(project, d, uid, store), template: { title: t.title, because: t.because, extraFields: t.template.extraFields || [] },
           findingsOfDay: items, team: people, findingsLink: ctx.values['day.findingsLink'] || null };
}

export async function create(store: Store, uid: string, id: string, b: any) {
  const project = await inspection(store, id, uid);
  {
    if (!(await mayDaily(store, project, uid, 'write'))) {
      throw new AccessError(403, 'Daily reports are written by the inspection\'s team in the roles your organisation chose (Admin › Organisation)');
    }
  }
  const all = await store.projectChildren(project.id, 'daily-reports');
  const number = all.reduce((n, d) => Math.max(n, Number(d.reportNumber) || 0), Number(project.reportNumber) || 0) + 1;
  const last = all.filter(d => d.engine === 'html').sort((a, z) => (Number(z.reportNumber) || 0) - (Number(a.reportNumber) || 0))[0];
  const keep = Object.fromEntries(['projectName', 'projectLocation', 'clientName', 'projectDescription', 'workPermitNo', 'workSite', 'location',
    'personnelName', 'personnelCompany', 'position', 'reviewer', 'approver'].map(k => [k, last?.[k] ?? '']));
  const date = dayOf(b?.date) || new Date().toISOString().slice(0, 10);
  const rid = await store.addProjectChild(project.id, 'daily-reports', {
    ...keep, ...(b?.copyCrew && last ? { crew: last.crew || [] } : { crew: [] }), timeLogs: [], attention: [], extra: {},
    engine: 'html', reportNumber: number, reportDate: date, projectId: project.id, createdBy: uid, createdTime: new Date(),
    sendForReview: false, isReviewed: false, isApproved: false });
  await store.records.update('projects', project.id, () => ({ reportNumber: number }));
  return { id: rid, number };
}

export async function save(store: Store, uid: string, id: string, rid: string, b: any) {
  const project = await inspection(store, id, uid);
  const d = await reportOf(store, project, rid);
  if (!(await mayOf(project, d, uid, store)).edit) { throw new AccessError(stage(d) === 'draft' ? 403 : 409, stage(d) === 'draft' ? 'Only the inspection\'s team' : 'Sent for review: it changes only when sent back'); }
  const set: any = {};
  for (const k of SHORT) { if (b?.[k] !== undefined) { set[k] = text(b[k], 300); } }
  for (const k of LONG) { if (b?.[k] !== undefined) { set[k] = text(b[k], 20000); } }
  if (b?.date !== undefined) {
    const day = dayOf(b.date);
    if (!day) { throw bad('The day (YYYY-MM-DD)'); }
    if (day > new Date().toISOString().slice(0, 10)) { throw bad('A daily report is for a day that has begun'); }
    set.reportDate = day;
  }
  for (const k of ['reviewer', 'approver']) {
    if (b?.[k] === undefined) { continue; }
    if (b[k] === null || b[k] === '') { set[k] = ''; continue; }
    if (typeof b[k] !== 'string' || !project.people?.[b[k]]) { throw bad(`The ${k}: someone on the inspection's team`); }
    set[k] = b[k];
  }
  if (b?.timeLogs !== undefined) {
    if (!Array.isArray(b.timeLogs)) { throw bad('timeLogs: a list'); }
    set.timeLogs = b.timeLogs.slice(0, 200).map((r: any) => ({ time: text(r?.time, 20), description: text(r?.description, 1000), comment: text(r?.comment, 1000) }));
  }
  if (b?.crew !== undefined) {
    if (!Array.isArray(b.crew)) { throw bad('crew: a list'); }
    set.crew = b.crew.slice(0, 200).map((c: any) => {
      const h = c?.hours === '' || c?.hours == null ? null : Number(c.hours);
      if (h !== null && (!isFinite(h) || h < 0 || h > 24)) { throw bad('Hours: 0 to 24'); }
      return { name: text(c?.name, 160), company: text(c?.company, 160), role: text(c?.role, 160), hours: h };
    });
  }
  if (b?.attention !== undefined) {
    if (!Array.isArray(b.attention)) { throw bad('attention: a list'); }
    const findings = new Set((await store.listFindings({ projectId: project.id })).map(f => f.id));
    set.attention = b.attention.slice(0, 50).map((a: any) => {
      if (!findings.has(a?.findingId)) { throw bad('A finding of this inspection'); }
      return { findingId: a.findingId, note: text(a?.note, 500) };
    });
  }
  if (b?.extra !== undefined) {
    if (!b.extra || typeof b.extra !== 'object' || Array.isArray(b.extra)) { throw bad('extra: the template\'s own fields') ; }
    const t = await templateOf(store, project, d);
    const defs = new Map((t.template.extraFields || []).map(x => [x.key, x]));
    const extra: any = {};
    for (const [k, v] of Object.entries(b.extra)) {
      const x = defs.get(k);
      if (!x || v === null || v === '') { continue; }
      if (x.type === 'number') { const n = Number(v); if (!isFinite(n)) { throw bad(`${x.label}: a number`); } extra[k] = n; }
      else if (x.type === 'yesno') { extra[k] = v === true || v === 'yes'; }
      else if (x.type === 'date') { const day = dayOf(v); if (!day) { throw bad(`${x.label}: a date`); } extra[k] = day; }
      else if (x.type === 'choice') { if (!x.options?.includes(String(v))) { throw bad(`${x.label}: one of ${x.options?.join(', ')}`); } extra[k] = String(v); }
      else { extra[k] = text(v, x.type === 'long' ? 20000 : 300); }
    }
    set.extra = extra;
  }
  await store.updateProjectChild(project.id, 'daily-reports', rid, () => ({ ...set, updatedBy: uid, updatedAt: new Date() }));
  return { ok: true };
}

async function draw(store: Store, project: Doc, d: Doc, mode: 'draft' | 'final', issue?: { code: string, url: string }) {
  const t = await templateOf(store, project, d);
  const org = reportingOrg(project);
  const template = (await expandContent(store, t.template, org, project, d.snapshot ? d.snapshot.contentUsed || {} : null)).template;
  const files = await filesFor(template, org, '');
  const logo = template.brand.logo ? files[template.brand.logo] || null : null;
  const ctx = d.snapshot?.context ? JSON.parse(JSON.stringify(d.snapshot.context)) : await dailyContext(store, project, d, template, logo);
  ctx.files = files;
  if (logo) { ctx.values['org.logo'] = logo; }
  if (issue) { Object.assign(ctx.values, { 'report.verifyCode': issue.code, 'report.verifyUrl': issue.url, 'report.qr': qrDataUri(issue.url) }); }
  // the client's brand kit: as kept when approved, else as it is now (brand-kits.ts)
  const kit = d.snapshot ? (d.snapshot.brandKit ?? null) : await kitFor(store, project);
  const branded = (await applyBrandKit(store, template, ctx, project, kit)).template;
  const out = renderReport(branded, ctx, { watermark: mode === 'draft' ? 'DRAFT' : undefined });
  return { html: await putImagesIn(out.html, out.images), warnings: out.warnings, template, ctx, t, kit };
}

export async function preview(store: Store, uid: string, id: string, rid: string, b: any) {
  const project = await inspection(store, id, uid);
  const d = await reportOf(store, project, rid);
  if (!(await canEditProject(project, uid)) && d.reviewer !== uid && d.approver !== uid) { throw new AccessError(404, 'Not found'); }
  const out = await draw(store, project, d, d.isApproved ? 'final' : 'draft', d.isApproved && d.verifyCode ? { code: d.verifyCode, url: `${appUrl()}/verify/${d.verifyCode}` } : undefined);
  if (b?.format !== 'pdf') { return { html: out.html, warnings: out.warnings }; }
  const { pdf, pages } = await htmlToPdf(out.html, '');
  return { pdf: pdf.toString('base64'), pages, warnings: out.warnings };
}

async function tell(store: Store, to: string | null | undefined, subject: string, body: string) {
  const u = to ? await store.records.get('users', to).catch(() => null) : null;
  if (!u?.email) { return; }
  await store.records.add('mail', { to: [u.email], message: { subject, html: `Dear ${esc(nameOf(u) || u.email)},<br><br>${body}<br><br>Kind regards,<br>The deepdive team` } });
}
const linkTo = (project: Doc) => `${appUrl()}/dashboard/projects/${encodeURIComponent(project.id)}/daily-reports`;
const what = (project: Doc, d: Doc) => `daily report No ${esc(d.reportNumber)} (${esc(dayOf(d.reportDate))}) of ${esc(project.name || 'the inspection')}`;

export async function submit(store: Store, uid: string, id: string, rid: string) {
  const project = await inspection(store, id, uid);
  const d = await reportOf(store, project, rid);
  if (!(await mayOf(project, d, uid, store)).submit) { throw new AccessError(409, 'Only a draft is sent for review, by the inspection\'s team'); }
  if (!d.reviewer || !d.approver) { throw bad('Name its reviewer and approver first'); }
  // named among those who may (their roles' permissions, or their team role as the organisation chose)
  if (!(await mayDaily(store, project, d.reviewer, 'review'))) { throw bad('Its reviewer must be someone who may review daily reports here'); }
  if (!(await mayDaily(store, project, d.approver, 'approve'))) { throw bad('Its approver must be someone who may approve daily reports here'); }
  if (!dayOf(d.reportDate)) { throw bad('The day it is for'); }
  await store.updateProjectChild(project.id, 'daily-reports', rid, () => ({ sendForReview: true, isReviewed: false, submittedAt: new Date(), submittedBy: uid }));
  const me = nameOf(await store.records.get('users', uid).catch(() => null)) || 'A colleague';
  await tell(store, d.reviewer, `Please review ${`daily report No ${d.reportNumber}`} of ${project.name || 'an inspection'}`,
    `<b>${esc(me)}</b> sent ${what(project, d)} for your review.<br><br><a href="${linkTo(project)}">Open it in deepdive</a>`);
  return { ok: true };
}

export async function review(store: Store, uid: string, id: string, rid: string) {
  const project = await inspection(store, id, uid);
  const d = await reportOf(store, project, rid);
  if (!(await mayOf(project, d, uid, store)).review) { throw new AccessError(403, 'Only its reviewer, once it is sent for review'); }
  await store.updateProjectChild(project.id, 'daily-reports', rid, () => ({ isReviewed: true, reviewDate: new Date().toISOString(), reviewedBy: uid }));
  const me = nameOf(await store.records.get('users', uid).catch(() => null)) || 'The reviewer';
  await tell(store, d.approver, `Please approve daily report No ${d.reportNumber} of ${project.name || 'an inspection'}`,
    `<b>${esc(me)}</b> reviewed ${what(project, d)}: it is ready for your approval.<br><br><a href="${linkTo(project)}">Open it in deepdive</a>`);
  return { ok: true };
}

export async function sendBack(store: Store, uid: string, id: string, rid: string, b: any) {
  const project = await inspection(store, id, uid);
  const d = await reportOf(store, project, rid);
  if (!(await mayOf(project, d, uid, store)).sendBack) { throw new AccessError(403, 'Only its reviewer (in review) or approver (once reviewed)'); }
  const comment = text(b?.comment, 2000).trim();
  if (!comment) { throw bad('Say what needs changing'); }
  const by = d.isReviewed ? 'approver' : 'reviewer';
  const entry = { by: uid, as: by, at: new Date().toISOString(), comment };
  await store.updateProjectChild(project.id, 'daily-reports', rid, cur => ({ sendForReview: false, isReviewed: false, reviewDate: null,
    returned: entry, history: [...(Array.isArray(cur.history) ? cur.history : []), { ...entry, what: 'sent back' }].slice(-50) }));
  const me = nameOf(await store.records.get('users', uid).catch(() => null)) || `The ${by}`;
  await tell(store, d.createdBy, `Daily report No ${d.reportNumber} sent back`,
    `<b>${esc(me)}</b> (${by}) sent ${what(project, d)} back to you:<br><br><i>${esc(comment)}</i><br><br><a href="${linkTo(project)}">Open it in deepdive</a>`);
  return { ok: true };
}

/** Approved: fixed (the day's data and the template kept), issued as a PDF with a verification code and QR, emailed
 *  with the PDF to its author, reviewer and approver. */
export async function approve(store: Store, uid: string, id: string, rid: string) {
  const project = await inspection(store, id, uid);
  const d = await reportOf(store, project, rid);
  if (!(await mayOf(project, d, uid, store)).approve) { throw new AccessError(403, 'Only its approver, once it is reviewed'); }
  const at = new Date();
  const approved = { ...d, isApproved: true, approveDate: at.toISOString(), approvedBy: uid };
  const code = randomBytes(12).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 16).toUpperCase();
  const url = `${appUrl()}/verify/${code}`;
  const t = await templateOf(store, project, null);
  const org = reportingOrg(project);
  const { used } = await expandContent(store, t.template, org, project);
  const drawn = await draw(store, project, approved, 'final', { code, url });
  const context = JSON.parse(JSON.stringify({ ...drawn.ctx, files: undefined }));
  const made = await htmlToPdf(drawn.html, '', 'pdf/a-3b');
  const path = `reports/daily-reports/${rid}.pdf`;
  await writeFile(path, made.pdf, 'application/pdf');
  const hash = createHash('sha256').update(made.pdf).digest('hex');
  let fixed = false;
  await store.updateProjectChild(project.id, 'daily-reports', rid, cur => (stage(cur) !== 'reviewed' ? null : (fixed = true) && {
    isApproved: true, approveDate: at.toISOString(), approvedBy: uid, verifyCode: code,
    snapshot: { template: t.template, templateId: t.templateId, version: t.version, title: t.title, contentUsed: used, context, brandKit: drawn.kit || null },
    reportLocation: { status: 'Approved', message: 'Approved and issued', timestamp: at.toUTCString().slice(5, 16), pdf: path },
    final: { pdf: path, pdfHash: hash, verifyUrl: url, issuedAt: at.toISOString(), pages: made.pages, pdfa: 'PDF/A-3b' },
    history: [...(Array.isArray(cur.history) ? cur.history : []), { by: uid, as: 'approver', at: at.toISOString(), what: 'approved' }].slice(-50) }));
  if (!fixed) { throw new AccessError(409, 'It changed meanwhile: open it again'); }
  await dailyEmail(store, project.id, { ...d, reportLocation: { pdf: path } }, false).catch(e => console.error('daily report email', e?.message || e));
  return { ok: true, pdf: path, verifyCode: code };
}

/** A daily report issued with this code (verification, no sign-in): html-reports.ts verify asks here when no formal
 *  report has it. */
export async function verifyDaily(store: Store, code: string) {
  const d = (await store.records.list('project-daily-reports' as any, { verifyCode: code }))[0];
  if (!d?.final?.pdf) { return null; }
  const project = await store.project(d.projectId);
  const org = project ? await store.records.get('organisations', reportingOrg(project) || '') : null;
  return { title: `Daily report No ${d.reportNumber} · ${project?.name || ''}`.trim(), documentNumber: null, revision: 0, issuedAt: d.final.issuedAt,
           issuedBy: org?.name || null, status: 'current', sha256: d.final.pdfHash, pages: d.final.pages || null, supersededBy: null, day: dayOf(d.reportDate) };
}

/** Email a daily report (its PDF attached): to its editor, reviewer and approver; or, explicitly, to the people it
 *  names (its team members, other addresses) with those three copied. */
export async function dailyEmail(store: Store, projectId: string, dpr: Doc, explicit: boolean) {
  const pdf = dpr.reportLocation?.pdf;
  if (!pdf) { throw new AccessError(409, 'Make the PDF first'); }
  const [project, people] = await Promise.all([store.records.get('projects', projectId),
    Promise.all([dpr.createdBy, dpr.reviewer, dpr.approver].map((u: any) => typeof u === 'string' && u ? store.records.get('users', u) : null))]);
  const asset = project?.assetId ? await store.records.get('assets', project.assetId) : null;
  const [editor, reviewer, approver] = people;
  const three = people.map(p => p?.email).filter(Boolean) as string[];
  let to = three, cc: string[] = [];
  if (explicit) {
    cc = three;
    to = Array.isArray(dpr.non_member_emails) ? [...dpr.non_member_emails] : [];
    for (const u of Array.isArray(dpr.project_member_ids) ? dpr.project_member_ids : []) {
      const p = typeof u === 'string' ? await store.records.get('users', u) : null;
      if (p?.email) { to.push(p.email); }
    }
  }
  if (!to.length) { throw new AccessError(409, 'Nobody to send it to'); }
  const v = { editor: editor?.displayName || editor?.email || '', reviewer: reviewer?.displayName || reviewer?.email || '', approver: approver?.displayName || approver?.email || '',
              asset: asset?.assetName || '', inspection: project?.name || '', projectDate: project?.inspectionDate || '', dprDate: dpr.reportDate || '',
              approvedOn: new Date().toISOString().slice(0, 10) };
  const html = `<html><body>Dear Project Members,<br><br>${esc(v.editor)} has submitted a daily report for <b>${esc(v.asset)}</b>, and project inspection ${esc(v.inspection)} and it has been approved.`
    + '<br><br>Please find attached the PDF copy of the report. The report has been digitally approved.'
    + `<br><br>Asset Name: ${esc(v.asset)}<br><br>Inspection Name: ${esc(v.inspection)}<br><br>Date of inspection: ${esc(v.projectDate)}<br><br>Date of Report: ${esc(v.dprDate)}`
    + `<br><br>Report of: ${esc(v.editor)}<br><br>Report Reviewer: ${esc(v.reviewer)}<br><br>Report Approver: ${esc(v.approver)}<br><br>Date of Approval: ${esc(v.approvedOn)}`
    + `<br><br>To see the online version you may sign in to deepdive. If you do not have access, you may ask ${esc(v.editor)} to add you.`
    + '<br><br>Best regards<br>The deepdive team</body></html>';
  await store.records.add('mail', { to, ...(cc.length ? { cc } : {}), message: {
    subject: `Daily progress report for ${v.asset} - ${v.inspection} - ${v.dprDate} by ${v.editor}`, html,
    attachments: [{ filename: `${dpr.reportNumber || 'daily-report'}.pdf`, mimeType: 'application/pdf', path: pathOf(pdf) || pdf }] } });
  return { status: 'success', to: to.length };
}

export async function emailDaily(store: Store, uid: string, projectId: string, rid: string) {
  const project = await store.records.get('projects', projectId);
  if (!(await canEditProject(project, uid))) { throw new AccessError(project ? 403 : 404, project ? 'You can\'t send this inspection\'s daily reports' : 'Not found'); }
  const dpr = okId(rid) ? await store.projectChild(projectId, 'daily-reports', rid) : null;
  if (!dpr) { throw new AccessError(404, 'Not found'); }
  return dailyEmail(store, projectId, dpr, true);
}

export function dailyHtmlRoutes(store: Store) {
  const r = Router();
  const uid = (res: any) => res.locals.uid;
  r.get('/:id/daily', handler(async (req, res) => { res.json(await overview(store, uid(res), req.params.id)); }));
  r.post('/:id/daily', handler(async (req, res) => { res.json(await create(store, uid(res), req.params.id, req.body)); }));
  r.get('/:id/daily/:rid', handler(async (req, res) => { res.json(await get(store, uid(res), req.params.id, req.params.rid)); }));
  r.put('/:id/daily/:rid', handler(async (req, res) => { res.json(await save(store, uid(res), req.params.id, req.params.rid, req.body)); }));
  r.post('/:id/daily/:rid/preview', handler(async (req, res) => { res.json(await preview(store, uid(res), req.params.id, req.params.rid, req.body)); }));
  r.post('/:id/daily/:rid/submit', handler(async (req, res) => { res.json(await submit(store, uid(res), req.params.id, req.params.rid)); }));
  r.post('/:id/daily/:rid/review', handler(async (req, res) => { res.json(await review(store, uid(res), req.params.id, req.params.rid)); }));
  r.post('/:id/daily/:rid/send-back', handler(async (req, res) => { res.json(await sendBack(store, uid(res), req.params.id, req.params.rid, req.body)); }));
  r.post('/:id/daily/:rid/approve', handler(async (req, res) => { res.json(await approve(store, uid(res), req.params.id, req.params.rid)); }));
  // sent (again) to its team and the people it names (the Send dialog: email-template.component.ts)
  r.post('/:id/daily-reports/:rid/email', handler(async (req, res) => { res.json(await emailDaily(store, uid(res), req.params.id, req.params.rid)); }));
  return r;
}
