/**
 * Report import (2026-12-02; docs/REPORT-IMPORT.md): an old inspection report (PDF or Word) read into what the
 * platform keeps, in every edition. Two kinds now (others on request, as a paid service):
 *
 *   thickness   a UT survey's readings, into an inspection's thickness readings (api/thickness.ts saveReadings)
 *   findings    a visual inspection's findings, each on its own photograph from the report (else on its page), in an
 *               "Imported report" data set of the inspection, as findings to review (origin report-import)
 *
 * The report is read page by page (services/documents, mode report: each page's text, tables, picture and
 * photographs); its readings or findings are found (report-import.ts: tables by rules, the rest by the language model,
 * llm-client.ts), and nothing is saved until someone has looked at them beside the pages and chosen the inspection.
 *
 *   GET    /v1/assets/:assetId/report-imports              the asset's imports (newest first)
 *   POST   /v1/assets/:assetId/report-imports  { kind }     a new import, before its file
 *   PUT    /v1/report-imports/:id/file?name=   (PDF/.docx)  its file; then it is read (work import-report)
 *   GET    /v1/report-imports/:id                           the import; when read, what was found and links to its pages
 *   POST   /v1/report-imports/:id/read                      read again (after a failure, or with a language model now)
 *   POST   /v1/report-imports/:id/save  { projectId, readings | findings, texts? }   into that inspection (work save-report-import);
 *                                                     texts: the report's words kept besides (photo captions; its
 *                                                     recommendations, conclusions and notes), on the photograph or page
 *                                                     they're on (the image's importedReport.texts; Review shows them)
 *   POST   /v1/report-imports/:id/region { page, box }       the text inside a box drawn on a page
 *   POST   /v1/report-imports/:id/add-item { page, photo? | box?, title, description, className?, level? }   one added by hand
 *   POST   /v1/report-imports/:id/look-again { pages, hint? } the language model asked again about those pages
 *   POST   /v1/report-imports/:id/remove-items { findings?, readings? }   found items taken out before saving (indexes)
 *   POST   /v1/report-imports/:id/reviewed                  its saved findings still to review marked reviewed
 *   GET    /v1/report-imports/:id/later                     the same defects at later visits, suggested (to confirm)
 *   DELETE /v1/report-imports/:id                           the import and its files (what was saved stays)
 *
 * Who: whoever may add inspections to the asset (inspections.ts assetToAddTo); reading the list, whoever may see it.
 * Kept apart: files under report-imports/<orgId>/<id>/; the report is read by the documents service and the
 * organisation's own or the installation's language model only.
 */
import * as express from 'express';
import { Router } from 'express';
import { randomBytes } from 'crypto';
import { AccessError } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { assetFor, nameOf, projectFor } from './guards';
import { assetToAddTo } from './inspections';
import { readFile, readLink, removeFolder, writeFile } from './files';
import { signed } from './services';
import { enqueue } from '../work/queue';
import { LONG_CALL_MS, longCall } from '../http';
import type { WorkContext } from '../work/runner';
import { profilesOfAsset } from '../schedule';
import { assertOpen } from './seals';
import * as ri from '../report-import';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const text = (v: any, n: number) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const serviceUrl = () => (process.env.DOCUMENTS_URL || 'http://localhost:5020/').replace(/\/?$/, '/');
const K = 'report_imports';
export const KINDS = ['thickness', 'findings'] as const;
export const MAX_MB = 60;
const folderOf = (d: Doc) => `report-imports/${d.orgId}/${d.id}/`;

function view(d: Doc): any {
  const { readPath, resultPath, ...rest } = d;
  void readPath; void resultPath;
  return { ...rest, file: d.file ? { fileName: d.file.fileName, format: d.file.format, sizeMB: d.file.sizeMB } : null };
}

async function importFor(store: Store, uid: string, id: string, edit: boolean): Promise<Doc> {
  const d = id ? await store.records.get(K, id) : null;
  if (!d) { throw fail(404, 'Not found'); }
  if (edit) { await assetToAddTo(store, uid, d.assetId); } else { await assetFor(store, d.assetId, uid, false); }
  return { ...d, id };
}

export async function listImports(store: Store, uid: string, assetId: string) {
  await assetFor(store, assetId, uid, false);
  const all = await store.records.list(K, { assetId });
  return { imports: all.filter(d => !d.removed).map(view).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))), maxMB: MAX_MB };
}

export async function createImport(store: Store, uid: string, assetId: string, b: any) {
  const { asset } = await assetToAddTo(store, uid, assetId);
  const kind = String(b?.kind || '');
  if (!(KINDS as readonly string[]).includes(kind)) { throw fail(400, `kind: ${KINDS.join(', ')}`); }
  const user = (await store.user(uid)) || {};
  const id = randomBytes(10).toString('hex');
  const rec = { orgId: asset.domain || asset.ownerOrg || '', assetId, kind, status: 'waiting-file', createdAt: store.now(), createdBy: uid, createdByName: nameOf(user) };
  await store.records.create(K, id, rec);
  return view({ id, ...rec });
}

const formatOf = (buf: Buffer): 'pdf' | 'docx' | null =>
  buf.subarray(0, 4).toString('latin1') === '%PDF' ? 'pdf' : buf.subarray(0, 2).toString('latin1') === 'PK' ? 'docx' : null;

export async function putFile(store: Store, uid: string, id: string, name: any, body: any) {
  const d = await importFor(store, uid, id, true);
  if (!Buffer.isBuffer(body) || !body.length) { throw fail(400, 'The file is empty'); }
  const format = formatOf(body);
  if (!format) { throw fail(415, 'Only PDF and Word (.docx) reports can be imported'); }
  if (d.file) { throw fail(409, 'The import has its file already: start a new one'); }
  const fileName = text(name, 200) || `report.${format}`;
  const path = `${folderOf(d)}source.${format}`;
  await writeFile(path, body, format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  await store.records.update(K, id, () => ({ file: { path, fileName, format, sizeMB: Math.round(body.length / 1e4) / 100 } }));
  return queueRead(store, uid, id);
}

export async function queueRead(store: Store, uid: string, id: string) {
  const d = await importFor(store, uid, id, true);
  if (!d.file?.path) { throw fail(422, 'The import has no file to read'); }
  if (['saving', 'saved'].includes(d.status)) { throw fail(409, 'The import has been saved'); }
  const q = await enqueue(store, { type: 'import-report', uid, orgId: d.orgId, assetId: d.assetId, subject: `${K}/${id}`, key: `import-report:${id}`,
                                   title: `Reading ${d.file.fileName}`, input: { importId: id } });
  if (!q.existing) { await store.records.update(K, id, () => ({ status: 'queued', step: 'Waiting to start', error: null, taskId: q.taskId })); }
  return { ...q, import: view((await store.records.get(K, id))!) };
}

/** The asset's profile's classes and severity scale, for the model to choose from. */
async function classesFor(store: Store, assetId: string) {
  const asset = await store.records.get('assets', assetId);
  const { own } = asset ? await profilesOfAsset(store, asset) : { own: null };
  const levels = (own?.severityScale?.levels || []).map((l: any) => ({ level: Number(l.level), label: String(l.label || '') }));
  return (own?.defectClasses || []).filter((c: any) => !c.retired).map((c: any) => ({ name: String(c.name || ''), levels })).filter((c: any) => c.name);
}

/** The work (work/kinds.ts import-report): the report read page by page, then what it says found in it. */
export async function readImport(store: Store, uid: string, input: any, ctx?: WorkContext) {
  const id = String(input?.importId || '');
  const d = await importFor(store, uid, id, true);
  if (!d.file?.path) { return { skipped: 'no file' }; }
  const step = (t: string, pct: number) => Promise.all([ctx?.progress(t, pct), store.records.update(K, id, () => ({ status: 'reading', step: t, error: null }))]);
  const out = `${folderOf(d)}read.json`;
  try {
    await step('Reading its pages', 5);
    const call = await signed({ path: d.file.path, out, fileName: d.file.fileName, mode: 'report' }, '');
    try {
      await axios.post(`${serviceUrl()}read/`, call.data, { headers: call.headers, timeout: LONG_CALL_MS, ...longCall });
    } catch (e: any) {
      throw fail(e?.response?.status === 422 ? 422 : 502, e?.response?.status === 422 ? text(e.response.data?.data?.message, 300) || 'The report could not be read'
                                                                                     : 'The documents service could not be reached');
    }
    const read: ri.ReportRead & { warnings?: string[] } = JSON.parse((await readFile(out)).toString('utf8'));
    const notes: string[] = [...(read.warnings || [])];
    await step('Looking for a language model', 30);
    const lm = await require('../llm-client').languageModel(store, d.orgId);
    const ask = (p: { system: string, user: string }, max = 1500) => require('../llm-client').ask(lm, p.system, p.user, max);
    const jsonIn = require('../llm-client').jsonIn;
    let details = ri.detailsByRules(read);
    // questions sized to the model's context (a small model takes 4096 tokens: smaller groups of pages, shorter answers)
    const room = lm ? require('../llm-client').budget(lm) : { answer: 3000, chars: 6000 };
    if (lm) {
      await step(`Reading its details (${lm.name})`, 35);
      try { details = ri.detailsFrom(jsonIn(await ask(ri.detailsPrompt(read, room.chars), 600)), details, ri.detailsPrompt(read, room.chars).user); } catch (e: any) { notes.push(`The report's details: ${lm.name} couldn't be asked`); }
    }
    let readings: ri.Reading[] = [], findings: ri.Finding[] = [], method = 'rules';
    const groups = ri.chunks(read, room.chars);
    if (d.kind === 'thickness') {
      readings = ri.readingsFromTables(read);
      if (!readings.length && lm) {
        method = 'model';
        for (const [i, g] of groups.entries()) {
          await step(`Looking for readings (pages ${g[0].page ?? 1}–${g[g.length - 1].page ?? 1})`, 40 + Math.round(55 * i / groups.length));
          try { readings.push(...ri.readingsFrom(jsonIn(await ask(ri.readingsPrompt(g), room.answer)), g)); } catch { notes.push(`Pages ${g[0].page ?? 1}–${g[g.length - 1].page ?? 1}: ${lm.name} couldn't be asked`); }
        }
      } else if (!readings.length) {
        notes.push('No table of readings was recognised, and no language model is set up to look further');
      }
    } else {
      const classes = await classesFor(store, d.assetId);
      // the report's photo log and condition headings by rules; the model for the pages they say nothing about
      findings = ri.findingsByRules(read, classes);
      const done = new Set(findings.map(f => f.page));
      const rest = ri.chunks({ ...read, pageItems: read.pageItems.filter(p => !done.has(p.page)) }, room.chars);
      if (lm && rest.length) {
        method = findings.length ? 'rules+model' : 'model';
        for (const [i, g] of rest.entries()) {
          await step(`Looking for findings (pages ${g[0].page ?? 1}–${g[g.length - 1].page ?? 1})`, 40 + Math.round(55 * i / rest.length));
          try { findings.push(...ri.findingsFrom(jsonIn(await ask(ri.findingsPrompt(g, classes), room.answer)), g, classes)); } catch { notes.push(`Pages ${g[0].page ?? 1}–${g[g.length - 1].page ?? 1}: ${lm.name} couldn't be asked`); }
        }
        findings.sort((x, y) => (x.page ?? 0) - (y.page ?? 0));
      } else if (!lm && rest.length) {
        if (!findings.length) { throw fail(422, 'No photo log or condition headings were recognised, and finding the rest of a report\'s findings needs a language model: ask your installation\'s operators to choose one (Operator › Language model)'); }
        notes.push('Findings from the report\'s photo captions and condition headings only: no language model is set up to read the rest');
      }
    }
    // what the report says besides: its recommendations, conclusions and notes (rules; the model for pages that speak
    // of them where rules found none), kept for the reviewer to keep or leave out
    await step('Looking for its recommendations and notes', 96);
    // (not a finding's own recommended action or words again)
    const ofFinding = (t: string) => findings.some(f => (f.action && ri.sameFinding(f.action, t, 0.8)) || ri.sameFinding(f.description, t, 0.8));
    const remarks = ri.remarksByRules(read).filter(x => !ofFinding(x.text));
    if (lm) {
      const had = new Set(remarks.map(x => x.page));
      const more = ri.chunks({ ...read, pageItems: read.pageItems.filter(p => ri.speaksOfRemarks(p) && !had.has(p.page)) }, room.chars).slice(0, 3);
      for (const g of more) {
        try {
          for (const x of ri.remarksFrom(jsonIn(await ask(ri.remarksPrompt(g), room.answer)), g)) { if (!ofFinding(x.text) && !remarks.some(o => ri.sameFinding(o.text, x.text, 0.8))) { remarks.push(x); } }
        } catch { notes.push(`Recommendations on pages ${g[0].page ?? 1}–${g[g.length - 1].page ?? 1}: ${lm.name} couldn't be asked`); }
      }
      remarks.sort((x, y) => (x.page ?? 0) - (y.page ?? 0));
    }
    const result = { version: 1, kind: d.kind, details, readings, findings, remarks, notes, method, model: lm ? `${lm.name} (${lm.model})` : null,
                     pages: read.pageItems.map(p => ({ page: p.page, image: p.image || null, photos: p.photos, captions: ri.photoTexts(p), hasText: !!(p.words || []).length })) };
    const resultPath = `${folderOf(d)}result.json`;
    await writeFile(resultPath, JSON.stringify(result));
    const summary = { pages: read.pages, readings: readings.length, findings: findings.length, remarks: remarks.length, photos: read.pageItems.reduce((n, p) => n + p.photos.length, 0),
                      method, model: result.model, notes: notes.slice(0, 10) };
    await store.records.update(K, id, () => ({ status: 'ready', step: null, error: null, readPath: out, resultPath, summary, details }));
    return summary;
  } catch (e: any) {
    await store.records.update(K, id, () => ({ status: 'failed', step: null, error: text(e?.message, 300) || 'The report could not be read' }));
    if (e instanceof AccessError) { return { failed: e.message }; }
    throw e;
  }
}

export async function getImport(store: Store, uid: string, id: string) {
  const d = await importFor(store, uid, id, false);
  let result: any = null;
  if (d.resultPath) {
    try { result = JSON.parse((await readFile(d.resultPath)).toString('utf8')); } catch { result = null; }
  }
  if (result) {
    const base = folderOf(d);
    for (const p of result.pages || []) {
      p.imageUrl = p.image ? await readLink(base + p.image, 3600) : null;
      for (const ph of p.photos || []) { ph.url = await readLink(base + ph.file, 3600); }
    }
    // how each reading would be matched to the asset's CMLs (the thickness import's preview)
    if (d.kind === 'thickness') {
      const tags = await store.records.list('asset_tags', { assetId: d.assetId });
      const { matchTag } = require('./thickness');
      for (const r of result.readings || []) { const t = matchTag(tags, r.cml, 'cml'); r.match = t ? { id: t.id, name: t.name } : null; }
    }
  }
  return { import: view(d), result, fileUrl: d.file?.path ? await readLink(d.file.path, 3600) : null };
}

/** What the reviewer saves: the readings or findings as they left them, into an inspection of the asset. */
export async function queueSave(store: Store, uid: string, id: string, b: any) {
  const d = await importFor(store, uid, id, true);
  if (d.status !== 'ready') { throw fail(409, d.status === 'saved' ? 'The import has been saved' : 'The report hasn\'t been read yet'); }
  const project = await projectFor(store, text(b?.projectId, 120), uid, true);
  if (project.assetId !== d.assetId) { throw fail(400, 'The inspection is of another asset'); }
  assertOpen(project, { kind: d.kind === 'thickness' ? 'readings' : 'new-finding' });
  let items: any[];
  if (d.kind === 'thickness') {
    items = (Array.isArray(b?.readings) ? b.readings : []).slice(0, 5000).map((r: any) => ({
      cml: text(r?.cml, 120), component: text(r?.component, 120), readings: Array.isArray(r?.readings) ? r.readings.slice(0, 50) : [],
      nominal: r?.nominal ?? null, tmin: r?.tmin ?? null, page: Number.isInteger(r?.page) ? r.page : null }));
    if (!items.length) { throw fail(400, 'No readings to save'); }
    // checked now, as saving would (nothing written)
    const { saveReadings } = require('./thickness');
    await saveReadings(store, uid, project.id, { dryRun: true, rows: items });
  } else {
    const tags = await store.records.list('tags', { projectId: project.id });
    const classes = new Map<string, Set<number>>();
    tags.forEach(t => (t.tags || []).forEach((c: any) => classes.set(c.tag, new Set((c.levels || []).map((l: any) => Number(l.level))))));
    items = (Array.isArray(b?.findings) ? b.findings : []).slice(0, 2000).map((f: any, i: number) => {
      const cls = text(f?.className, 160), level = Number(f?.level);
      if (!classes.has(cls)) { throw fail(400, `Finding ${i + 1}: choose one of the inspection's classes`); }
      if (!classes.get(cls)!.has(level)) { throw fail(400, `Finding ${i + 1}: choose a level of ${cls}`); }
      return { className: cls, level, page: Number.isInteger(f?.page) ? f.page : null, photo: Number.isInteger(f?.photo) ? f.photo : null,
               tagId: typeof f?.tagId === 'string' && f.tagId ? f.tagId.slice(0, 120) : null, newTag: text(f?.newTag, 120) || null, box: boxOf(f?.box),
               title: text(f?.title, 160), description: text(f?.description, 1000), location: text(f?.location, 200), action: text(f?.action, 400),
               severityText: text(f?.severityText, 120) };
    });
    if (!items.length) { throw fail(400, 'No findings to save'); }
    const tagIds = new Set((await store.records.list('asset_tags', { assetId: d.assetId })).filter(t => !t.deleted).map(t => t.id));
    const bad = items.findIndex(f => f.tagId && !tagIds.has(f.tagId));
    if (bad >= 0) { throw fail(400, `Finding ${bad + 1}: no such part of this asset`); }
  }
  const texts = textsOf(b?.texts, d.kind);
  const q = await enqueue(store, { type: 'save-report-import', uid, orgId: d.orgId, assetId: d.assetId, projectId: project.id, subject: `${K}/${id}`,
                                   key: `save-report-import:${id}`, title: `Saving ${d.file?.fileName || 'a report'}`, input: { importId: id, projectId: project.id, items, texts } });
  if (!q.existing) { await store.records.update(K, id, () => ({ status: 'saving', step: 'Waiting to start', error: null, taskId: q.taskId })); }
  return { ...q, import: view((await store.records.get(K, id))!) };
}

export const TEXT_KINDS = ['caption', ...ri.REMARK_KINDS] as const;
/** The report's words the reviewer keeps besides its findings or readings: photo captions and its recommendations,
 *  conclusions and notes, each on its page (a caption on its photograph). Captions with the findings kind only. */
function textsOf(v: any, kind: string): { page: number | null, photo: number | null, kind: string, text: string }[] {
  return (Array.isArray(v) ? v : []).slice(0, 3000).map((t: any) => ({
    page: Number.isInteger(t?.page) ? t.page : null, photo: kind === 'findings' && Number.isInteger(t?.photo) && t.photo >= 1 ? t.photo : null,
    kind: (TEXT_KINDS as readonly string[]).includes(t?.kind) ? t.kind : 'note', text: text(t?.text, 2000) }))
    .filter(t => t.text && (t.kind !== 'caption' || t.photo));
}

async function until<T>(f: () => Promise<T | null | undefined>, ms: number): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await f().catch(() => null);
    if (v) { return v; }
    await new Promise(r => setTimeout(r, 1000));
  }
  return null;
}

/** The work (work/kinds.ts save-report-import): the report's pages (and photographs) into an "Imported report" data
 *  set of the inspection, then the readings or the findings on them. */
export async function saveImport(store: Store, uid: string, input: any, ctx?: WorkContext) {
  const id = String(input?.importId || ''), projectId = String(input?.projectId || '');
  const d = await importFor(store, uid, id, true);
  const project = await projectFor(store, projectId, uid, true);
  const items: any[] = Array.isArray(input?.items) ? input.items : [];
  const texts: any[] = Array.isArray(input?.texts) ? input.texts : [];
  const step = (t: string, pct: number) => Promise.all([ctx?.progress(t, pct), store.records.update(K, id, () => ({ status: 'saving', step: t }))]);
  try {
    const result = JSON.parse((await readFile(d.resultPath)).toString('utf8'));
    const base = folderOf(d), short = id.slice(0, 8);
    // the photographs the findings are on in one data set, the report's pages in another, so Review shows photos with
    // photos and the pages stay one click away as evidence
    const set = `projects/${projectId}/folders/report-${short}`, pagesSet = `${set}-pages`;
    const user = (await store.user(uid)) || {};
    const fileName = d.file?.fileName || 'report';
    for (const [path, name, pages] of [[set, `Report photos: ${fileName}`, false], [pagesSet, `Report pages: ${fileName}`, true]] as [string, string, boolean][]) {
      if (!(await store.dataSet(path).catch(() => null))) {
        await store.records.create('datasets' as any, path, { name: name.slice(0, 120), kind: 'dataset', dataType: 'rgb', projectId, createdAt: new Date(),
                                                              importedReport: { importId: id, pages } });
      }
    }
    // the inspection says where its data came from (Activities, Timeline, Compare show it)
    await store.records.update('projects', projectId, cur => cur?.importedReport ? null : { importedReport: { importId: id, fileName,
      reportNumber: result.details?.reportNumber || null, reportDate: result.details?.date || null, company: result.details?.company || null, at: store.now() } });
    // the pages, and the photographs the findings are on, as the data set's images
    const imageOf = new Map<string, string>();
    const pages: any[] = result.pages || [];
    // (and those whose captions are kept: the report's words stay with the photograph they're under)
    const wanted = new Set([...items.filter(f => f.photo), ...texts.filter(t => t.photo)].map(f => `${f.page}:${f.photo}`));
    const textsAt = (key: string) => texts.filter(t => (t.photo ? `${t.page}:${t.photo}` : `${t.page}`) === key).map(t => ({ kind: t.kind, text: t.text }));
    let n = 0;
    for (const p of pages) {
      const files: { key: string, file: string, name: string }[] = [];
      if (p.image) { files.push({ key: `${p.page}`, file: p.image, name: `Page ${p.page ?? 1}` }); }
      (p.photos || []).forEach((ph: any, k: number) => { if (wanted.has(`${p.page}:${k + 1}`)) { files.push({ key: `${p.page}:${k + 1}`, file: ph.file, name: `Page ${p.page ?? 1}, photograph ${k + 1}` }); } });
      for (const f of files) {
        const imgId = `${projectId}_ri${short}_${f.key.replace(':', '_')}`, path = `images/projects/${imgId}.jpg`;
        if (!(await store.records.get('images', imgId).catch(() => null))) {
          const data = await readFile(base + f.file);
          await writeFile(path, data, 'image/jpeg');
          await store.records.create('images', imgId, { projectId, assetId: d.assetId, folderPath: f.key.includes(':') ? set : pagesSet, deleted: false, domain: project.domain || d.orgId,
            fileName: `${f.name} of ${d.file?.fileName || 'the report'}.jpg`, importedReport: { importId: id, page: p.page, photo: f.key.includes(':') ? Number(f.key.split(':')[1]) : null,
                                                                                                   ...(textsAt(f.key).length ? { texts: textsAt(f.key) } : {}) },
            ...(result.details?.date ? { metaData: { DateTimeOriginal: `${result.details.date.replace(/-/g, ':')} 12:00:00` } } : {}),
            uploadStartedAt: new Date(), upload: { state: 'stored', path, contentType: 'image/jpeg', size: data.length, by: uid, at: store.now(), storedAt: store.now() } });
        }
        imageOf.set(f.key, imgId);
      }
      if (++n % 10 === 0) { await step(`Adding the report's pages (${n} of ${pages.length})`, 5 + Math.round(45 * n / Math.max(1, pages.length))); }
    }
    // a part named in the review that the asset doesn't have yet: made once, as a component
    const made = new Map<string, string>();
    const partNamed = async (name: string): Promise<string> => {
      const key = name.trim().toLowerCase();
      if (made.has(key)) { return made.get(key)!; }
      const have = (await store.records.list('asset_tags', { assetId: d.assetId })).find(t => !t.deleted && String(t.name || '').trim().toLowerCase() === key);
      const tid = have ? have.id : (await require('./assets').addTag(store, uid, d.assetId, { name: name.trim(), kind: 'component' })).id;
      made.set(key, tid);
      return tid;
    };
    let saved = 0;
    if (d.kind === 'thickness') {
      await step('Saving the readings', 60);
      const { saveReadings } = require('./thickness');
      await saveReadings(store, uid, projectId, { rows: items.map(r => ({ cml: r.cml, component: r.component, readings: r.readings, nominal: r.nominal, tmin: r.tmin,
                                                                          note: `From ${d.file?.fileName || 'the imported report'}${r.page ? `, page ${r.page}` : ''}` })) });
      saved = items.length;
    } else {
      for (const [i, f] of items.entries()) {
        await step(`Adding finding ${i + 1} of ${items.length}`, 50 + Math.round(48 * i / items.length));
        const imgId = (f.photo && imageOf.get(`${f.page}:${f.photo}`)) || imageOf.get(`${f.page}`);
        if (!imgId) { continue; }
        // its box: the whole photograph, else the page inside its margins (coordinates on the medium copy)
        const img: any = await until(async () => { const r = await store.records.get('images', imgId); return r?.mediumFileSize?.width ? r : null; }, 180e3);
        if (!img) { throw new Error(`Page ${f.page ?? 1}: its picture wasn't prepared`); }
        const W = Number(img.mediumFileSize.width), H = Number(img.mediumFileSize.height), m = f.photo ? 0.02 : 0.06;
        // a box the reviewer drew on the page, else the whole photograph, else the page inside its margins
        const b = !f.photo && Array.isArray(f.box) ? f.box : [m, m, 1 - m, 1 - m];
        const [x0, y0, x1, y1] = [b[0] * W, b[1] * H, b[2] * W, b[3] * H].map(z => String(Math.round(z * 10) / 10));
        const ann = `${imgId}-ri${i + 1}`;
        await store.records.create('annotations', ann, { imageId: imgId, projectId, polygons: [{ id: 'p1', tag: f.className, sensitive: String(f.level), rev: 1, note: '',
          polygon: { points: [x0, y0, x1, y0, x1, y1, x0, y1], closedType: 'polygon' } }] });
        const fid = `${ann}_p1`;
        if (!(await until(() => store.records.get('findings', fid), 120e3))) { throw new Error(`Finding ${i + 1} wasn't made`); }
        const note = [f.title && f.title !== f.description ? f.title : '', f.description, f.location ? `Where: ${f.location}` : '',
                      f.severityText ? `Severity in the report: ${f.severityText}` : '', f.action ? `Recommended: ${f.action}` : ''].filter(Boolean).join('\n');
        let tagId = f.tagId as string | null;
        if (!tagId && f.newTag) { tagId = await partNamed(f.newTag); }
        await store.records.update('findings', fid, (cur: any) => ({ note, reviewStatus: 'unreviewed', origin: 'report-import',
          ...(tagId ? { manualTagIds: [...new Set([...(cur?.manualTagIds || []), tagId])], assetTagIds: [...new Set([...(cur?.assetTagIds || []), tagId])] } : {}),
          reportImport: { importId: id, fileName: d.file?.fileName || null, page: f.page, photo: f.photo, reportDate: result.details?.date || null,
                          action: f.action || null, severityText: f.severityText || null } }));
        saved++;
      }
    }
    await store.records.update(K, id, () => ({ status: 'saved', step: null, error: null,
      saved: { projectId, dataSet: set, pagesDataSet: pagesSet, partsAdded: made.size, texts: texts.length,
              remarks: texts.filter(t => t.kind !== 'caption').slice(0, 300), at: store.now(), by: uid, byName: nameOf(user), [d.kind === 'thickness' ? 'readings' : 'findings']: saved } }));
    return { saved, dataSet: set };
  } catch (e: any) {
    await store.records.update(K, id, () => ({ status: 'ready', step: null, error: `Saving stopped: ${text(e?.message, 260)}` }));
    throw e;
  }
}

/** A box on a page as fractions [x0, y0, x1, y1] (at least 1 % each way), or null. */
function boxOf(b: any): number[] | null {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((v: any) => Number.isFinite(Number(v)))) { return null; }
  const [x0, y0, x1, y1] = b.map((v: any) => Math.max(0, Math.min(1, Number(v))));
  return x1 - x0 >= 0.01 && y1 - y0 >= 0.01 ? [x0, y0, x1, y1].map(v => Math.round(v * 10000) / 10000) : null;
}

async function resultOf(d: Doc) { return JSON.parse((await readFile(d.resultPath)).toString('utf8')); }
async function readOf(d: Doc): Promise<ri.ReportRead> { return JSON.parse((await readFile(d.readPath)).toString('utf8')); }
const ready = (d: Doc) => { if (d.status !== 'ready' || !d.resultPath || !d.readPath) { throw fail(409, 'Only what was found before saving can be changed'); } };

/** The text inside a box drawn on a page: { page, box } → { text } (the page's text layer; none on a scanned page). */
export async function regionText(store: Store, uid: string, id: string, b: any) {
  const d = await importFor(store, uid, id, true);
  ready(d);
  const box = boxOf(b?.box);
  const pg = (await readOf(d)).pageItems.find(p => p.page === Number(b?.page));
  if (!pg || !box) { throw fail(400, 'Which page, and a box on it'); }
  return { text: ri.textInBox(pg, box) };
}

/** A finding the reviewer adds by hand: on a photograph of a page, or in a box drawn on it. Added to what was found. */
export async function addItem(store: Store, uid: string, id: string, b: any) {
  const d = await importFor(store, uid, id, true);
  ready(d);
  if (d.kind !== 'findings') { throw fail(400, 'Readings are added in the table'); }
  const result = await resultOf(d);
  const pg = (result.pages || []).find((p: any) => p.page === Number(b?.page));
  if (!pg) { throw fail(400, 'Which page'); }
  const photo = Number.isInteger(b?.photo) && b.photo >= 1 && b.photo <= (pg.photos || []).length ? b.photo : null;
  const item: ri.Finding & { added: string, box?: number[] | null } = { page: pg.page, photo, box: photo ? null : boxOf(b?.box),
    title: text(b?.title, 160) || 'Finding', description: text(b?.description, 1000), location: '', className: text(b?.className, 160),
    level: Number.isInteger(b?.level) ? b.level : null, severityText: '', action: '', added: 'hand' };
  result.findings = [...(result.findings || []), item];
  await writeFile(d.resultPath, JSON.stringify(result));
  await store.records.update(K, id, cur => ({ summary: { ...(cur?.summary || {}), findings: result.findings.length } }));
  return { finding: item, index: result.findings.length - 1 };
}

/** The language model asked again about some pages, with the reviewer's hint: what it finds that isn't in the list yet,
 *  checked as before (on the page, recording a defect), added as found on a second look. */
export async function lookAgain(store: Store, uid: string, id: string, b: any) {
  const d = await importFor(store, uid, id, true);
  ready(d);
  if (d.kind !== 'findings') { throw fail(400, 'Look again is for findings'); }
  const lm = await require('../llm-client').languageModel(store, d.orgId);
  if (!lm) { throw fail(422, 'No language model is set up: ask your installation\'s operators to choose one (Operator › Language model)'); }
  const want = new Set((Array.isArray(b?.pages) ? b.pages : []).map(Number).slice(0, 10));
  const read = await readOf(d);
  const pages = read.pageItems.filter(p => want.has(Number(p.page)));
  if (!pages.length) { throw fail(400, 'Which pages'); }
  const hint = text(b?.hint, 300);
  const room = require('../llm-client').budget(lm);
  const classes = await classesFor(store, d.assetId);
  const result = await resultOf(d);
  // already in the list: the same words, or the same finding in other words (a model asked again rewords what it saw)
  const have = (f: any) => (result.findings || []).some((g: any) => g.page === f.page && (g.description === f.description || (f.photo && g.photo === f.photo && g.title === f.title)
    || ri.sameFinding(`${f.title} ${f.description}`, `${g.title} ${g.description}`)));
  const found: any[] = [];
  for (const g of ri.chunks({ ...read, pageItems: pages }, room.chars)) {
    const pr = ri.findingsPrompt(g, classes, hint);
    const answer = await require('../llm-client').ask(lm, pr.system, pr.user, room.answer);
    for (const f of ri.findingsFrom(require('../llm-client').jsonIn(answer), g, classes)) {
      // not on a photograph a finding already has (the model rarely says which; the list may have one there)
      const taken = (n: number) => (result.findings || []).some((x: any) => x.page === f.page && x.photo === n) || found.some(x => x.page === f.page && x.photo === n);
      if (f.photo && taken(f.photo)) { f.photo = null; }
      // else on a free photograph whose caption says the same
      if (!f.photo) {
        const caps = ri.photoTexts(g.find(p => p.page === f.page)!);
        const n = caps.findIndex((c, i) => c && !taken(i + 1) && ri.sameFinding(c, `${f.title} ${f.description}`));
        if (n >= 0) { f.photo = n + 1; }
      }
      if (!have(f) && !found.some(x => x.page === f.page && (x.description === f.description || ri.sameFinding(x.description, f.description)))) { found.push({ ...f, added: 'second-look', hint: hint || null }); }
    }
  }
  result.findings = [...(result.findings || []), ...found];
  await writeFile(d.resultPath, JSON.stringify(result));
  await store.records.update(K, id, cur => ({ summary: { ...(cur?.summary || {}), findings: result.findings.length } }));
  return { found, model: `${lm.name} (${lm.model})` };
}

/** Found items the person doesn't want, taken out of what was found before saving: { findings?: [index], readings?: [index] }. */
export async function removeItems(store: Store, uid: string, id: string, b: any) {
  const d = await importFor(store, uid, id, true);
  if (d.status !== 'ready' || !d.resultPath) { throw fail(409, 'Only what was found before saving can be removed'); }
  const result = JSON.parse((await readFile(d.resultPath)).toString('utf8'));
  const drop = (list: any[], idx: any) => { const gone = new Set((Array.isArray(idx) ? idx : []).map(Number)); return (list || []).filter((_: any, i: number) => !gone.has(i)); };
  result.findings = drop(result.findings, b?.findings);
  result.readings = drop(result.readings, b?.readings);
  await writeFile(d.resultPath, JSON.stringify(result));
  await store.records.update(K, id, cur => ({ summary: { ...(cur?.summary || {}), findings: result.findings.length, readings: result.readings.length } }));
  return { findings: result.findings.length, readings: result.readings.length };
}

/** The imported findings marked as reviewed by the caller (those still to review), once someone has gone through them. */
export async function reviewImported(store: Store, uid: string, id: string) {
  const d = await importFor(store, uid, id, true);
  if (d.status !== 'saved' || !d.saved?.projectId) { throw fail(409, 'The import hasn\'t been saved'); }
  await projectFor(store, d.saved.projectId, uid, true);
  const mine = (await store.records.list('findings', { projectId: d.saved.projectId })).filter(f => f.reportImport?.importId === id && !f.deleted);
  let n = 0;
  for (const f of mine.filter(f => (f.reviewStatus || 'unreviewed') === 'unreviewed')) {
    await store.records.update('findings', f.id, () => ({ reviewStatus: 'reviewed', reviewedBy: uid, reviewedAt: store.now() }));
    n++;
  }
  return { reviewed: n, of: mine.length };
}

/** The same defects at the asset's later visits, suggested for the imported findings (defect-tracks.ts: the same class
 *  at a part in common); people confirm each (POST /v1/defects/same). */
export async function laterLinks(store: Store, uid: string, id: string) {
  const d = await importFor(store, uid, id, false);
  if (!d.saved?.projectId) { return { suggestions: [] }; }
  const { canReadProject } = require('../access');
  const { candidatesFor } = require('../defect-tracks');
  const projects = (await store.records.list('projects', { assetId: d.assetId })).filter((p: any) => !p.deleted);
  const seen: any[] = [];
  for (const p of projects) { if (await canReadProject(p, uid).catch(() => false)) { seen.push(p); } }
  const date = new Map(seen.map(p => [p.id, String(p.inspectionDate || '')] as [string, string]));
  const all = (await store.records.list('findings', { assetId: d.assetId })).filter((f: any) => !f.deleted && date.has(f.projectId));
  const imported = all.filter(f => f.reportImport?.importId === id);
  const later = all.filter(f => f.projectId !== d.saved.projectId && (date.get(f.projectId) || '') > (date.get(d.saved.projectId) || ''));
  const out: any[] = [];
  for (const g of later) {
    const c = candidatesFor(g, imported, (p: string) => date.get(p) || null).filter((x: any) => !(g.defectId && imported.find(f => f.id === x.findingId)?.defectId === g.defectId));
    if (c.length) {
      out.push({ findingId: g.id, projectId: g.projectId, inspectionDate: date.get(g.projectId) || null, defectClass: g.defectClass || '', severityLabel: g.severityLabel || '',
                 imported: c.map((x: any) => ({ ...x, severityLabel: imported.find(f => f.id === x.findingId)?.severityLabel || '' })) });
    }
  }
  return { suggestions: out.slice(0, 200) };
}

export async function removeImport(store: Store, uid: string, id: string) {
  const d = await importFor(store, uid, id, true);
  if (d.status === 'saving') { throw fail(409, 'The import is being saved'); }
  await removeFolder(folderOf(d)).catch(() => null);
  if (d.status === 'saved') {
    // the record of what was saved where is kept; the report's working files go
    await store.records.update(K, id, () => ({ removed: { by: uid, at: store.now() }, readPath: null, resultPath: null, file: null }));
  } else {
    await store.records.remove(K, id);
  }
  return { removed: true };
}

export function reportImportRoutes(store: Store) {
  const r = Router();
  const uid = (res: any) => res.locals.uid as string;
  r.get('/v1/assets/:assetId/report-imports', handler(async (req, res) => { res.json(await listImports(store, uid(res), req.params.assetId)); }));
  r.post('/v1/assets/:assetId/report-imports', handler(async (req, res) => { res.json(await createImport(store, uid(res), req.params.assetId, req.body)); }));
  r.put('/v1/report-imports/:id/file', express.raw({ type: '*/*', limit: `${MAX_MB}mb` }),
    handler(async (req, res) => { res.json(await putFile(store, uid(res), req.params.id, req.query.name, req.body)); }));
  r.get('/v1/report-imports/:id', handler(async (req, res) => { res.json(await getImport(store, uid(res), req.params.id)); }));
  r.post('/v1/report-imports/:id/read', handler(async (req, res) => { res.json(await queueRead(store, uid(res), req.params.id)); }));
  r.post('/v1/report-imports/:id/save', handler(async (req, res) => { res.json(await queueSave(store, uid(res), req.params.id, req.body)); }));
  r.post('/v1/report-imports/:id/region', handler(async (req, res) => { res.json(await regionText(store, uid(res), req.params.id, req.body)); }));
  r.post('/v1/report-imports/:id/add-item', handler(async (req, res) => { res.json(await addItem(store, uid(res), req.params.id, req.body)); }));
  r.post('/v1/report-imports/:id/look-again', handler(async (req, res) => { res.json(await lookAgain(store, uid(res), req.params.id, req.body)); }));
  r.post('/v1/report-imports/:id/remove-items', handler(async (req, res) => { res.json(await removeItems(store, uid(res), req.params.id, req.body)); }));
  r.post('/v1/report-imports/:id/reviewed', handler(async (req, res) => { res.json(await reviewImported(store, uid(res), req.params.id)); }));
  r.get('/v1/report-imports/:id/later', handler(async (req, res) => { res.json(await laterLinks(store, uid(res), req.params.id)); }));
  r.delete('/v1/report-imports/:id', handler(async (req, res) => { res.json(await removeImport(store, uid(res), req.params.id)); }));
  return r;
}
