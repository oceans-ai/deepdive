/**
 * Progression and its alerts (the AI plan, step F2; ../progression.ts does the sums; docs/AI.md).
 *
 * An asset is analysed (work kind `progression`, light, pool analysis; queued once per asset, again only after it ran)
 * when a defect is linked across visits, when a linked finding's level, outline or measurements change, or on request.
 * Each unusual step is an alert (kind ai_alerts, one per track, finding and measure: made again, not duplicated); an
 * open alert whose step is no longer unusual is resolved; one people acknowledged or dismissed keeps that.
 *
 *   GET   /v1/assets/:id/progression              its tracks, their steps, the asset's spread, the settings: the asset's people
 *   POST  /v1/assets/:id/progression/run          analysed again (queued): its editors
 *   GET   /v1/assets/:id/alerts?status=           its alerts: the asset's people
 *   GET   /v1/inspections/:id/alerts?status=      the alerts on its findings: the inspection's people
 *   GET   /v1/orgs/:orgId/alerts?status=open      the organisation's (the dashboard): its staff
 *   PATCH /v1/alerts/:id                          { status: open | acknowledged | dismissed, note? }: the asset's editors
 *   GET   /v1/orgs/:orgId/ai/progression          { sigma, minSamples, growthPct }: its staff
 *   PUT   /v1/orgs/:orgId/ai/progression          the same: its administrators
 */
import { findingFilterBy, seesAll } from './client-view';
import { Router } from 'express';
import { AccessError, canEditAsset, canReadAsset, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { assetFor, projectFor } from './guards';
import { classOfAsset, measurementsOf } from '../packs';
import { additionsOfAsset } from './modules';
import { enqueue, orgOf } from '../work/queue';
import { DEFAULT_SETTINGS, Settings, Step, spreadOf, stepsOf } from '../progression';
import type { WorkContext } from '../work/runner';

const fail = (status: number, message: string) => new AccessError(status, message);
const STATUSES = ['open', 'acknowledged', 'dismissed'];

export async function settingsOf(store: Store, orgId: string | null): Promise<Settings> {
  const o = orgId ? await store.records.get('organisations', orgId).catch(() => null) : null;
  return { ...DEFAULT_SETTINGS, ...(o?.ai?.progression || {}) };
}

/** An asset's tracks and their steps (findings linked as the same defect, at dated inspections). */
export async function tracksOf(store: Store, asset: any, shown: ((f: any) => Promise<boolean>) | null = null) {
  const projects = (await store.records.list('projects', { assetId: asset.id })).filter((p: any) => !p.deleted);
  const date = new Map(projects.map((p: any) => [p.id, String(p.inspectionDate || '')] as [string, string]));
  const dateOf = (id: string) => date.get(id) || '';
  const live = (await store.records.list('findings', { assetId: asset.id })).filter((f: any) => !f.deleted && f.defectId && date.has(f.projectId));
  const ok = shown ? await Promise.all(live.map(shown)) : null;
  const findings = ok ? live.filter((_, i) => ok[i]) : live;
  const byTrack = new Map<string, any[]>();
  for (const f of findings) { (byTrack.get(f.defectId) || byTrack.set(f.defectId, []).get(f.defectId)!).push(f); }
  const pack = measurementsOf(classOfAsset(asset), await additionsOfAsset(store, asset).catch(() => undefined as any));
  // repairs and replacements of each defect (maintenance.ts): growth is not measured across one (a repaired defect
  // that looks smaller hasn't shrunk; one that grows again starts from the repair)
  const repairs = new Map<string, string[]>();
  for (const r of await store.records.list('recommendations', { assetId: asset.id }).catch(() => [] as any[])) {
    if (!['repaired', 'replaced'].includes(r.outcome?.kind)) { continue; }
    const d = String(r.outcome.completedAt || '').slice(0, 10);
    (r.caseIds || []).forEach((c: string) => repairs.set(c, [...(repairs.get(c) || []), d]));
  }
  const across = (track: string, st: Step) => (repairs.get(track) || []).some(d => d > st.fromDate && d <= st.date);
  const tracks = [...byTrack.entries()].filter(([, fs]) => fs.length > 1).map(([track, fs]) => ({
    track, findings: fs.map(f => ({ id: f.id, projectId: f.projectId, date: dateOf(f.projectId), defectClass: f.defectClass || '', severity: f.severity ?? null,
                                     evidenceId: f.evidenceId || null })).sort((a, b) => a.date.localeCompare(b.date)),
    repairs: (repairs.get(track) || []).sort(),
    steps: stepsOf(track, fs, dateOf, pack).filter(st => !across(track, st)),
  }));
  return { tracks, steps: tracks.flatMap(t => t.steps) };
}

/** The asset analysed: its alerts made again (the work queue's run, or straight from a test). */
export async function analyseAsset(store: Store, assetId: string): Promise<{ steps: number, alerts: number, methodHits?: number, resolved: number }> {
  const asset = await store.records.get('assets', assetId);
  if (!asset || asset.deleted) { return { steps: 0, alerts: 0, resolved: 0 }; }
  const settings = await settingsOf(store, asset.domain || null);
  const { tracks, steps } = await tracksOf(store, asset);
  // unusual growth is Professional (features.ts); without it, none raised and those raised before are left as they are
  const progressionOn = await require('../features').featureAllowed(store, 'progression-alerts');
  // (which steps are unusual: the commercial module, extensions.ts api unusualSteps)
  const find = progressionOn ? require('../extensions').api('unusualSteps') : null;
  const unusual: any[] = find ? await find(store, steps, settings) : [];
  // each finding's image in Review (an alert opens it there)
  const evidenceOf = new Map(tracks.flatMap(t => t.findings).map(f => [f.id, f.evidenceId] as [string, string | null]));
  const keep = new Set<string>();
  for (const u of unusual) {
    const s = u.step;
    const id = `${assetId}__${s.track}__${s.findingId}__${s.measure}`.replace(/[^\w.-]/g, '_').slice(0, 300);
    keep.add(id);
    const body = { assetId, domain: asset.domain || null, projectId: s.projectId, findingId: s.findingId, evidenceId: evidenceOf.get(s.findingId) || null,
                   fromFindingId: s.fromFindingId, track: s.track,
                   measure: s.measure, label: s.label, unit: s.unit, from: s.from, to: s.to, change: s.change, ratePerYear: s.ratePerYear, years: s.years,
                   date: s.date, fromDate: s.fromDate, classKey: s.classKey, basis: u.basis, reason: u.reason, spread: u.spread || null };
    const cur = await store.records.get('ai_alerts', id);
    if (cur) {
      // made again: the numbers as they are now; a person's decision kept (a resolved one opens again)
      await store.records.update('ai_alerts', id, c => ({ ...body, status: c.status === 'resolved' ? 'open' : c.status, updatedAt: store.now() }));
    } else {
      await store.records.create('ai_alerts', id, { ...body, status: 'open', createdAt: store.now() });
    }
  }
  // the organisation's active methods (F3: api/ai-methods.ts): their hits at the asset's latest visit
  const { activeMethods, assetBasis } = require('./ai-methods');
  const { evaluate } = require('../ai-methods');
  const methods = await activeMethods(store, asset.domain || null, classOfAsset(asset));
  let methodHits = 0;
  if (methods.length) {
    const b = await assetBasis(store, asset);
    const evidence = new Map(b.findings.map((f: any) => [f.id, f.evidenceId || (f.imageId ? `images_${f.imageId}` : null)] as [string, string | null]));
    for (const m of methods) {
      for (const h of evaluate(m, b.findings, b.dateOf, b.pack, b.tagName, true)) {
        const id = `${assetId}__m_${m.id}__${h.subject}`.replace(/[^\w.:-]/g, '_').slice(0, 300);
        keep.add(id);
        methodHits++;
        const body = { assetId, domain: asset.domain || null, projectId: h.projectId, findingId: h.findingId, tagId: h.tagId,
                       evidenceId: h.findingId ? evidence.get(h.findingId) || null : null, source: 'method', methodId: m.id, methodName: m.name,
                       methodVersion: m.version, level: m.action?.level || 'warning', measure: m.scope?.measure || 'count', result: h.result,
                       date: h.date, basis: 'method', reason: h.reason };
        const cur = await store.records.get('ai_alerts', id);
        if (cur) { await store.records.update('ai_alerts', id, c => ({ ...body, status: c.status === 'resolved' ? 'open' : c.status, updatedAt: store.now() })); }
        else { await store.records.create('ai_alerts', id, { ...body, status: 'open', createdAt: store.now() }); }
      }
    }
  }
  let resolved = 0;
  for (const a of await store.records.list('ai_alerts', { assetId })) {
    if (!progressionOn && !a.methodId && !String(a.id).includes('__m_')) { continue; }
    if (!keep.has(a.id) && a.status === 'open') { await store.records.update('ai_alerts', a.id, () => ({ status: 'resolved', resolvedAt: store.now() })); resolved++; }
  }
  return { steps: steps.length, alerts: unusual.length, methodHits, resolved };
}

// which organisations have active methods (a finding's change then analyses its asset), kept a minute
const activeOrgs = new Map<string, { at: number, has: boolean }>();
/** Whether a finding's change should analyse its asset: it is linked across visits, or its organisation runs methods. */
export async function needsAnalysis(store: Store, f: any): Promise<boolean> {
  if (f?.defectId) { return true; }
  const org = f?.domain;
  if (!org) { return false; }
  const c = activeOrgs.get(org);
  if (c && Date.now() - c.at < 60e3) { return c.has; }
  const has = (await store.records.list('ai_methods', { orgId: org })).some((m: any) => m.status === 'active');
  activeOrgs.set(org, { at: Date.now(), has });
  return has;
}
export function forgetActiveMethods(orgId: string): void { activeOrgs.delete(orgId); }

/** Queued: the asset analysed again (once; a request while it waits joins it). */
export async function queueProgression(store: Store, uid: string, assetId: string) {
  const asset = assetId ? await store.records.get('assets', assetId) : null;
  if (!asset) { return null; }
  // one already running: a next run queued after it (so a change made meanwhile is measured too)
  const running = (await store.records.list('work', { key: `progression:${assetId}` })).some((d: any) => d.status === 'running');
  return enqueue(store, { type: 'progression', uid, orgId: orgOf(asset), assetId, subject: `assets/${assetId}`, key: `progression:${assetId}${running ? ':next' : ''}`,
                          title: `Progression of ${asset.assetName || 'an asset'}`, input: { assetId } });
}

export async function runProgression(store: Store, _uid: string, input: any, ctx: WorkContext) {
  await ctx.progress('Measuring the defects\' change between visits');
  return analyseAsset(store, String(input?.assetId || ''));
}

function alertView(a: any) {
  const { domain, ...rest } = a;
  void domain;
  return rest;
}

export function progressionRoutes(store: Store): Router {
  const r = Router();
  const statusOf = (q: any) => { const s = String(q || ''); return s && ['open', 'acknowledged', 'dismissed', 'resolved'].includes(s) ? s : null; };

  r.get('/v1/assets/:id/progression', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    // a client: only the findings people stood behind (client-view.ts)
    const { tracks, steps } = await tracksOf(store, asset, findingFilterBy(store, res.locals.uid));
    res.json({ tracks, spread: [...spreadOf(steps).values()], settings: await settingsOf(store, asset.domain || null) });
  }));
  // moved to the commercial module
  r.get('/v1/assets/:id/alerts', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    const st = statusOf(req.query.status);
    // the AI's alerts are for the people working on the asset, not its clients (client-view.ts)
    if (!(await canEditAsset(asset, res.locals.uid)) && !(asset.domain && await isStaffIn(asset.domain, res.locals.uid))) { res.json({ alerts: [] }); return; }
    res.json({ alerts: (await store.records.list('ai_alerts', { assetId: req.params.id })).filter((a: any) => !st || a.status === st).map(alertView) });
  }));
  r.get('/v1/inspections/:id/alerts', handler(async (req: any, res) => {
    const project = await projectFor(store, req.params.id, res.locals.uid, false);
    const st = statusOf(req.query.status);
    if (!(await seesAll(res.locals.uid, project))) { res.json({ alerts: [] }); return; }
    res.json({ alerts: (await store.records.list('ai_alerts', { projectId: project.id })).filter((a: any) => !st || a.status === st).map(alertView) });
  }));
  r.get('/v1/orgs/:orgId/alerts', handler(async (req: any, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw fail(403, 'The organisation\'s staff see its alerts'); }
    const st = statusOf(req.query.status) || 'open';
    const all = (await store.records.list('ai_alerts', { domain: req.params.orgId })).filter((a: any) => a.status === st);
    // only assets the person can see, newest first, with the asset's name
    const out: any[] = [];
    const seen = new Map<string, any>();
    for (const a of all.sort((x: any, y: any) => String(y.date).localeCompare(String(x.date))).slice(0, 500)) {
      if (!seen.has(a.assetId)) { const as = await store.records.get('assets', a.assetId); seen.set(a.assetId, as && await canReadAsset(as, res.locals.uid) ? as : null); }
      const as = seen.get(a.assetId);
      if (as) { out.push({ ...alertView(a), assetName: as.assetName || '' }); }
      if (out.length >= 100) { break; }
    }
    res.json({ alerts: out });
  }));
  r.patch('/v1/alerts/:id', handler(async (req: any, res) => {
    const a = await store.records.get('ai_alerts', req.params.id);
    if (!a) { throw fail(404, 'No such alert'); }
    const asset = await store.records.get('assets', a.assetId);
    if (!asset || !(await canEditAsset(asset, res.locals.uid))) { throw fail(403, 'Its asset\'s editors decide on its alerts'); }
    const status = String(req.body?.status || '');
    if (!STATUSES.includes(status)) { throw fail(400, `The status: ${STATUSES.join(', ')}`); }
    const note = req.body?.note === undefined ? undefined : String(req.body.note || '').slice(0, 2000);
    await store.records.update('ai_alerts', a.id, () => ({ status, ...(note !== undefined ? { note } : {}), decidedBy: res.locals.uid, decidedAt: store.now() }));
    res.json({ ok: true, status });
  }));
  r.get('/v1/orgs/:orgId/ai/progression', handler(async (req: any, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw fail(403, 'The organisation\'s staff see this'); }
    res.json(await settingsOf(store, req.params.orgId));
  }));
  // moved to the commercial module
  return r;
}
