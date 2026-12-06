/**
 * Findings over HTTP (/v1/findings). The review workspace marks, edits, reviews and removes findings here instead of
 * writing the database itself; the record is the one functions/src/findings.ts describes, and the triggers there
 * still write each change into the image's annotation for the classic canvas, AI and reports.
 *
 * Who may do what (as the security rules allowed the browser before):
 *   read            the inspection's people, or the asset's (a single finding)
 *   mark, change, remove, reject   people who may edit the inspection
 *   tags (link, unlink)            people who may edit the inspection or the asset
 *
 * The server sets what the browser shouldn't: measurements (from the geometry and the image's scale), rev (one more
 * for each change of shape, class, severity or note), who changed it and when.
 */
import { checkedValues, classOfAsset } from '../packs';
import { additionsOfAsset } from './modules';
import { Router } from 'express';
import { randomUUID } from 'crypto';
import { AccessError, blindNow, canEditAsset, canEditProject, canReadAsset, canReadProject } from '../access';
import { assertOpen, inAmendment, keepSealedVersion, sealedReader } from './seals';
import { measureGeometry, scaleOfEvidence } from '../imagescale';
import { Store } from './store';
import { handler, plainJson } from './http';
import { writePhotoPlace } from './zoom-grids';
import { eventsOf, feedbackRecord, REJECT_REASONS } from '../ai-feedback';
import { classInfo } from '../jobs/findings';

const SHAPES = ['rectangle', 'polygon', 'line', 'point', 'circle'];
const REVIEW = ['unreviewed', 'reviewed', 'checked'];
const CONTENT = ['geometry', 'defectClass', 'severity', 'note', 'values'];

const bad = (message: string) => new AccessError(400, message);
const num = (v: any) => typeof v === 'number' && Number.isFinite(v);

function geometryOf(g: any): any {
  if (!g || typeof g !== 'object' || !SHAPES.includes(g.shape)) { throw bad('A shape is required (rectangle, polygon, line, point or circle)'); }
  const points = Array.isArray(g.points) ? g.points : [];
  if (points.length > 20000 || !points.every(num)) { throw bad('The shape\'s points are not valid'); }
  const out: any = { shape: g.shape, points };
  if (g.shape === 'circle') {
    const c = g.circle || {};
    if (![c.cx, c.cy, c.r].every(num) || c.r < 0) { throw bad('A circle needs a centre and a radius'); }
    out.circle = { cx: c.cx, cy: c.cy, r: c.r };
  }
  return out;
}

/** What a finding's class and severity stand for in its inspection's classes: its class key (what AI and reports
 *  group by), its standard class, its severity's label and condition. Set when the finding is marked or changed, not
 *  only when it comes back through its image's annotation (which skips a finding changed since). */
async function classFields(store: Store, projectId: string, defectClass: string, severity: any) {
  const c = (await classInfo(store, projectId).catch(() => ({} as any)))[defectClass];
  const level = c?.levels[Number(severity) || 0];
  return { classKey: c?.classKey || null, standardClassKey: c?.standardClassKey || null, severityLabel: level?.label || '', condition: level?.condition || null };
}

const text = (v: any, max: number, what: string) => {
  if (typeof v !== 'string' || v.length > max) { throw bad(`${what} must be text (up to ${max} characters)`); }
  return v;
};
const severityOf = (v: any) => {
  const n = Number(v ?? 0);
  if (!Number.isInteger(n) || n < 0 || n > 100) { throw bad('Severity must be a level number'); }
  return n;
};
const temps = (v: any) => {
  if (v === undefined || v === null) { return null; }
  if (typeof v !== 'object' || Array.isArray(v) || JSON.stringify(v).length > 5000) { throw bad('Temperatures are not valid'); }
  return v;
};

/** The fields a change may set, checked; anything else in the body is refused. */
function changesOf(body: any): any {
  const allowed = ['geometry', 'defectClass', 'severity', 'note', 'reviewStatus', 'aiStatus', 'assignedTo', 'assignedToName', 'thermal', 'values'];
  const unknown = Object.keys(body || {}).filter(k => !allowed.includes(k));
  if (unknown.length) { throw bad(`These can't be changed here: ${unknown.join(', ')}`); }
  const c: any = {};
  if ('geometry' in body) { c.geometry = geometryOf(body.geometry); }
  if ('defectClass' in body) { c.defectClass = text(body.defectClass, 200, 'The class'); }
  if ('severity' in body) { c.severity = severityOf(body.severity); }
  if ('note' in body) { c.note = text(body.note, 10000, 'The note'); }
  if ('reviewStatus' in body) {
    if (!REVIEW.includes(body.reviewStatus)) { throw bad('Review status is unreviewed, reviewed or checked'); }
    c.reviewStatus = body.reviewStatus;
  }
  if ('aiStatus' in body) {
    if (body.aiStatus !== 'accepted') { throw bad('An AI detection can be accepted (or rejected, separately)'); }
    c.aiStatus = 'accepted';
  }
  if ('assignedTo' in body) { c.assignedTo = body.assignedTo === null ? null : text(body.assignedTo, 128, 'The person'); }
  if ('assignedToName' in body) { c.assignedToName = body.assignedToName === null ? null : text(body.assignedToName, 200, 'The name'); }
  if ('thermal' in body) { c.thermal = temps(body.thermal); }
  // measurements (the industry packs, P2): checked against the asset's pack in the route
  if ('values' in body) {
    if (!body.values || typeof body.values !== 'object' || Array.isArray(body.values) || Object.keys(body.values).length > 60) { throw bad('Measurements: { key: value }'); }
    c.values = body.values;
  }
  if (!Object.keys(c).length) { throw bad('Nothing to change'); }
  return c;
}

const nameOf = (u: any) => u?.displayName || [u?.firstName || u?.fistName, u?.lastName].filter(Boolean).join(' ') || u?.email || '';

export function findingsRoutes(store: Store): Router {
  const db = store.records;
  const r = Router();

  const who = async (uid: string) => ({ uid, name: nameOf(await store.user(uid)) });
  const stamp = (by: { uid: string, name: string }) => ({ updatedVia: 'workspace', updatedBy: by.uid, updatedByName: by.name, updatedAt: store.now() });

  async function readable(projectId: any, uid: string): Promise<void> {
    if (typeof projectId !== 'string' || !projectId) { throw bad('Say which inspection (projectId)'); }
    if (!(await canReadProject(await store.project(projectId), uid))) { throw new AccessError(403, 'You do not have access to this inspection'); }
  }

  /** The finding, if the caller may edit its inspection (or, with `orAsset`, its asset). */
  async function editable(id: string, uid: string, orAsset = false): Promise<any> {
    const f = await db.get('findings', id);
    if (!f) { throw new AccessError(404, 'This finding has been removed'); }
    const project = await store.project(f.projectId);
    if (!(await canEditProject(project, uid)) && !(orAsset && await canEditAsset(await store.asset(f.assetId), uid))) {
      throw new AccessError(403, 'You can\'t change findings of this inspection');
    }
    // sealed: only in an amendment that names it, its sealed version kept (seals.ts)
    assertOpen(project, { kind: 'finding', id: f.id });
    await keepSealedVersion(store, project, f);
    return f;
  }

  /** Note who removed it (the history records it), then remove it. */
  async function removeFinding(id: string, by: { uid: string, name: string }): Promise<void> {
    await db.update('findings', id, () => ({ deletedBy: by.uid, deletedByName: by.name, ...stamp(by) }));
    await db.remove('findings', id);
  }

  async function scaleFor(f: any): Promise<any> {
    return scaleOfEvidence(f.evidenceId ? await db.get('evidence', f.evidenceId) : null);
  }

  // An inspection's findings, or one image's.
  r.get('/', handler(async (req, res) => {
    await readable(req.query.projectId, res.locals.uid);
    const imageId = typeof req.query.imageId === 'string' ? req.query.imageId : undefined;
    // an amendment open: as it was sealed, for those not working on it (seals.ts)
    const seen = sealedReader(store, res.locals.uid);
    const raw = await store.listFindings({ projectId: String(req.query.projectId), imageId });
    const shown = (await Promise.all(raw.map(seen.one))).filter(Boolean) as any[];
    if (!imageId) { shown.push(...await seen.removed(String(req.query.projectId), new Set(raw.map((f: any) => f.id)))); }
    res.json({ findings: shown.map(plainJson) });
  }));

  r.get('/:id', handler(async (req, res) => {
    const f = await db.get('findings', req.params.id);
    if (!f || !(await canReadAsset(await store.asset(f.assetId), res.locals.uid))) { throw new AccessError(404, 'Not found'); }
    // its own inspection too: an engagement's history limit and the blind first pass (security review T4)
    if (f.projectId && !(await canReadProject(await store.project(f.projectId), res.locals.uid))) { throw new AccessError(404, 'Not found'); }
    const seen = await sealedReader(store, res.locals.uid).one(f);
    if (!seen) { throw new AccessError(404, 'Not found'); }
    res.json(plainJson(seen));
  }));

  // Mark a finding on an image: { evidenceId, geometry, defectClass, severity?, thermal?, method? }. Reviewed by its maker.
  r.post('/', handler(async (req, res) => {
    const b = req.body || {};
    const evidence = typeof b.evidenceId === 'string' && b.evidenceId ? await db.get('evidence', b.evidenceId) : null;
    if (!evidence || evidence.source?.collection !== 'images') { throw bad('Say which image (evidenceId)'); }
    const by = await who(res.locals.uid);
    const project = await store.project(evidence.projectId);
    if (!(await canEditProject(project, by.uid))) { throw new AccessError(403, 'You can\'t mark findings in this inspection'); }
    assertOpen(project, { kind: 'new-finding' });
    // made before the inspector saw earlier inspections (the blind first pass): independent confirmation (14.12)
    const madeBlind = await blindNow(by.uid, project);
    const geometry = geometryOf(b.geometry);
    const thermal = temps(b.thermal);
    const method = b.method === undefined || b.method === null ? (thermal ? 'thermal' : 'visual') : text(b.method, 64, 'The method');
    const annotationId = await store.annotationFor(evidence.source.id, evidence.projectId);
    const polygonId = randomUUID();
    const id = `${annotationId}_${polygonId}`;
    await db.create('findings', id, {
      assetId: evidence.assetId, domain: evidence.domain || null, companyId: evidence.companyId || null,
      projectId: evidence.projectId, inspectionDate: evidence.inspectionDate || null,
      imageId: evidence.source.id, annotationId, polygonId, kind: thermal || method === 'thermal' ? 'thermal' : 'visual', evidenceId: evidence.id,
      ...(thermal ? { thermal } : {}), method,
      defectClass: text(b.defectClass ?? '', 200, 'The class'), severity: severityOf(b.severity), geometry, note: '', rev: 1,
      ...(await classFields(store, evidence.projectId, String(b.defectClass ?? ''), severityOf(b.severity))),
      measurements: measureGeometry(geometry, scaleOfEvidence(evidence)),
      // drawn by a person: their own judgement, so reviewed by them from the start (an AI proposal waits for someone's
      // review; "checked" stays for a second person)
      inAnnotation: false, origin: 'workspace', reviewStatus: 'reviewed', reviewedBy: by.uid, reviewedAt: store.now(), status: 'open',
      manualTagIds: [], excludedTagIds: [], assetTagIds: evidence.tagIds || [],
      createdBy: by.uid, createdAt: store.now(), ...stamp(by), ...(madeBlind ? { madeBlind: true } : {}),
      ...(inAmendment(project) ? { amendmentRevision: inAmendment(project) } : {}),
    });
    // added on an image an engine looked at: a defect it missed, kept to learn from (ai-feedback.ts)
    const looked = (await db.list('annotations', { imageId: evidence.source.id })).flatMap((a: any) => [...(a.polygons || []), ...(a.thermalPolygons || [])])
      .find((p: any) => p?.ai || p?.aiEngineGenerated);
    if (looked) {
      const made = await db.get('findings', id);
      await db.add('ai_feedback', feedbackRecord(made, await store.asset(evidence.assetId).catch(() => null), { event: 'added', engineId: looked.ai?.engineId || null }, by, store.now()))
        .catch(err => console.warn('ai feedback', err?.message));
    }
    // on a photo said to look at a blade (D3): its place on the blade
    await writePhotoPlace(store, await db.get('findings', id)).catch(e => console.warn('photo place', e?.message || e));
    // a new finding: its asset analysed when its organisation runs methods (the AI plan F3)
    if (await require('./progression').needsAnalysis(store, { domain: evidence.domain || project.domain }).catch(() => false)) {
      await require('./progression').queueProgression(store, by.uid, evidence.assetId).catch((e: any) => console.warn('progression', e?.message));
    }
    res.status(201).json({ id, madeBlind });
  }));

  // Change a finding: any of geometry, defectClass, severity, note, reviewStatus, aiStatus, assignedTo(Name), thermal.
  r.patch('/:id', handler(async (req, res) => {
    const by = await who(res.locals.uid);
    const f = await editable(req.params.id, by.uid);
    const c = changesOf(req.body);
    if (c.geometry) { c.measurements = measureGeometry(c.geometry, await scaleFor(f)); }
    if (c.thermal) { c.thermal = { ...(f.thermal || {}), ...c.thermal }; }
    if (c.values) {
      const asset = await store.asset(f.assetId);
      const add = await additionsOfAsset(store, asset);    // the organisation's own measurements too (packs P7)
      const typed = Object.keys(c.values);
      try { c.values = checkedValues(classOfAsset(asset), f.values || {}, c.values, add); } catch (e: any) { throw bad(e.message); }
      // values the turbine's model wrote (blade-places.ts) become the person's when they change them
      if (f.valuesFrom && typed.some(k => k in f.valuesFrom)) { c.valuesFrom = Object.fromEntries(Object.entries(f.valuesFrom).filter(([k]) => !typed.includes(k))); }
    }
    if ('reviewStatus' in c) { c.reviewedBy = by.uid; c.reviewedAt = store.now(); }
    if ('defectClass' in c || 'severity' in c) {
      Object.assign(c, await classFields(store, f.projectId, c.defectClass ?? f.defectClass ?? '', 'severity' in c ? c.severity : f.severity));
    }
    // an AI proposal's review, kept to learn from (ai-feedback.ts)
    const events = eventsOf(f, c);
    const content = CONTENT.some(k => k in c);
    const before = await db.update('findings', f.id, cur => ({ ...c, ...(content ? { rev: (Number(cur.rev) || 0) + 1 } : {}), ...stamp(by) }));
    if (!before) { throw new AccessError(404, 'This finding has been removed'); }
    if (events.length) {
      const asset = await store.asset(f.assetId).catch(() => null);
      for (const e of events) { await db.add('ai_feedback', feedbackRecord(f, asset, e, by, store.now())).catch(err => console.warn('ai feedback', err?.message)); }
    }
    if (c.geometry) { await writePhotoPlace(store, await db.get('findings', f.id)).catch(e => console.warn('photo place', e?.message || e)); }
    // what is measured changed: the asset analysed again when it is linked across visits or its organisation runs
    // methods (the AI plan F2, F3)
    if ((c.geometry || c.values || 'severity' in c || c.thermal || 'defectClass' in c) && await require('./progression').needsAnalysis(store, f).catch(() => false)) {
      await require('./progression').queueProgression(store, by.uid, f.assetId).catch((e: any) => console.warn('progression', e?.message));
    }
    res.json({ ok: true, ...(content ? { rev: (Number(before.rev) || 0) + 1 } : {}) });
  }));

  // Put the finding at a tag, or take it off one: { tagId, action: 'link' | 'unlink' }. A tag chosen by hand is
  // dropped on unlink; one from the image's link is excluded for this finding only.
  r.post('/:id/tags', handler(async (req, res) => {
    const by = await who(res.locals.uid);
    const tagId = text(req.body?.tagId, 128, 'The tag');
    const action = req.body?.action;
    if (!tagId || !['link', 'unlink'].includes(action)) { throw bad('Say which tag, and link or unlink'); }
    const f = await editable(req.params.id, by.uid, true);
    await db.update('findings', f.id, cur => {
      const manual: string[] = cur.manualTagIds || [], excluded: string[] = cur.excludedTagIds || [];
      return action === 'link'
        ? { manualTagIds: Array.from(new Set([...manual, tagId])), excludedTagIds: excluded.filter(t => t !== tagId), updatedBy: by.uid }
        : { manualTagIds: manual.filter(t => t !== tagId), excludedTagIds: Array.from(new Set([...excluded, tagId])), updatedBy: by.uid };
    });
    res.json({ ok: true });
  }));

  r.delete('/:id', handler(async (req, res) => {
    const by = await who(res.locals.uid);
    const f = await editable(req.params.id, by.uid);
    await removeFinding(f.id, by);
    res.json({ ok: true });
  }));

  // An AI detection (or a scan's finding) people say is wrong: kept for training (ai_feedback) with why, if they said
  // (ai-feedback.ts REJECT_REASONS; a note too), removed from the inspection.  { reason?, note? }
  r.post('/:id/reject', handler(async (req, res) => {
    const by = await who(res.locals.uid);
    const reason = req.body?.reason == null || req.body.reason === '' ? null : String(req.body.reason);
    if (reason && !REJECT_REASONS[reason]) { throw bad(`reason: one of ${Object.keys(REJECT_REASONS).join(', ')}`); }
    const note = typeof req.body?.note === 'string' && req.body.note.trim() ? req.body.note.trim().slice(0, 500) : null;
    const f = await editable(req.params.id, by.uid);
    await db.add('ai_feedback', feedbackRecord(f, await store.asset(f.assetId).catch(() => null), { event: 'rejected', reason, note }, by, store.now()));
    await removeFinding(f.id, by);
    res.json({ ok: true });
  }));

  // Re-measure an image's findings after its scale changed: { evidenceId }.
  r.post('/remeasure', handler(async (req, res) => {
    const evidence = typeof req.body?.evidenceId === 'string' && req.body.evidenceId ? await db.get('evidence', req.body.evidenceId) : null;
    if (!evidence || evidence.source?.collection !== 'images') { throw bad('Say which image (evidenceId)'); }
    const project = await store.project(evidence.projectId);
    if (!(await canEditProject(project, res.locals.uid))) { throw new AccessError(403, 'You can\'t change findings of this inspection'); }
    assertOpen(project, { kind: 'measurement' });   // (a sealed inspection's measurements stay: I1)
    res.json({ changed: await store.remeasure(evidence.source.id, scaleOfEvidence(evidence)) });
  }));

  return r;
}
