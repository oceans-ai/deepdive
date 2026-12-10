/**
 * An asset's lifecycle (the timeline plan, step B1, 2026-11-13): its events and its schedule (schedule.ts).
 *
 * Lifecycle events (asset_events): commissioning, maintenance, repair, replacement, modification, storm, incident,
 * decommissioning, other; a date (and an end date for work over days), a title, a note, the tags it concerns. A
 * maintenance event done for a maintenance item of the schedule names it (scheduleKey): it counts as that item's last
 * time. Commissioning starts the schedule before the first inspection.
 *
 *   GET    /v1/assets/:id/events                       the asset's people
 *   POST   /v1/assets/:id/events   { type, date, endDate?, title, note?, tagIds?, scheduleKey? }   its editors
 *   PATCH  /v1/events/:id          (the same fields)   its editors
 *   DELETE /v1/events/:id          its editors
 *   live: {type: 'asset', assetId, kind: 'events'}
 *
 *   GET    /v1/assets/:id/schedule                     each item: how often, where from, last time, next due
 *   PUT    /v1/assets/:id/schedule  { [itemKey]: months | 0 | null }   the asset's own intervals (0: not needed, null:
 *                                                      the organisation's or profile's again); its editors
 *   GET    /v1/orgs/:orgId/schedules                   for each asset class the organisation has: the items, the
 *                                                      profile's interval and the organisation's (its staff)
 *   PUT    /v1/orgs/:orgId/schedules  { assetClass, months: { [itemKey]: months | 0 | null } }   who keeps the
 *                                                      organisation's standards
 *
 * Measurement limits (limits.ts; B3):
 *   GET    /v1/assets/:id/limits         the asset's condition measurements (which way is worse), its class's limits
 *                                        (the profile's or the organisation's), and its tags' own limits and nominals
 *   PUT    /v1/tags/:id/limits           { limits?: { [key]: { limit, warn? } | null }, nominals?: { [key]: number | null } }
 *                                        its asset's editors
 *   GET    /v1/orgs/:orgId/limits        for each asset class the organisation has: the profile's and its own (its staff)
 *   PUT    /v1/orgs/:orgId/limits        { assetClass, limits: { [key]: { limit, warn?, relativeTo? } | null } }
 *                                        who keeps the organisation's standards
 *
 * Projections (B4; decided 2026-11-13): the working team sees them straight away; everyone else only from data reviewed
 * and approved. A projection is worked out only from the inspections the caller may project from:
 *   GET    /v1/assets/:id/projection-access   { inspections: [{ id, date, working, approved }] }
 *     working   on the inspection's team (a role on it, or the older people list), or staff of the organisation doing it
 *               (performedBy, or its own organisation when that is a vendor)
 *     approved  its final report approved (the inspection sealed: seals.ts)
 */
import { randomUUID } from 'crypto';
import { Router } from 'express';
import { AccessError, isStaffIn } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { assetFor } from './guards';
import { keepsStandards } from './profiles';
import { duesOf, profilesOfAsset, scheduleOf, soonest } from '../schedule';
import { checkedLimit, classLimits } from '../limits';
import { measurementsOf } from '../packs';
import { additionsOfAsset } from './modules';
import { teamGrants } from '../identity/teams';

export const EVENT_TYPES = ['commissioning', 'maintenance', 'repair', 'replacement', 'modification', 'storm', 'incident', 'decommissioning', 'other'];
const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const text = (v: any, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, max);
const isDate = (v: any) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(`${v}T00:00:00Z`).getTime());

async function eventFields(store: Store, asset: Doc, b: any, partial: boolean): Promise<any> {
  const out: any = {};
  if (!partial || 'type' in b) {
    if (!EVENT_TYPES.includes(b?.type)) { throw bad(`type: one of ${EVENT_TYPES.join(', ')}`); }
    out.type = b.type;
  }
  if (!partial || 'date' in b) {
    if (!isDate(b?.date)) { throw bad('date: YYYY-MM-DD'); }
    out.date = b.date;
  }
  if ('endDate' in (b || {})) {
    if (b.endDate !== null && b.endDate !== '' && !isDate(b.endDate)) { throw bad('endDate: YYYY-MM-DD'); }
    out.endDate = b.endDate || null;
  }
  if (!partial || 'title' in b) {
    out.title = text(b?.title, 200);
    if (!out.title) { throw bad('A title is needed'); }
  }
  if ('note' in (b || {})) { out.note = text(b.note, 5000); }
  if ('tagIds' in (b || {})) {
    const ids: string[] = Array.isArray(b.tagIds) ? b.tagIds.filter(okId).slice(0, 200) : [];
    if (ids.length) {
      const tags = new Set((await store.records.list('asset_tags', { assetId: asset.id })).map(t => t.id));
      if (ids.some(i => !tags.has(i))) { throw bad('A tag is not one of this asset\'s'); }
    }
    out.tagIds = ids;
  }
  if ('scheduleKey' in (b || {})) {
    if (b.scheduleKey) {
      const items = await scheduleOf(store, asset);
      if (!items.some(i => i.source === 'maintenance' && i.key === b.scheduleKey)) { throw bad('scheduleKey: one of the asset\'s maintenance items'); }
    }
    out.scheduleKey = b.scheduleKey || null;
  }
  if (out.endDate && out.date && out.endDate < out.date) { throw bad('The end date is before the start'); }
  return out;
}

async function eventFor(store: Store, id: string, uid: string): Promise<{ ev: Doc, asset: Doc }> {
  if (!okId(id)) { throw bad('Say which event'); }
  const ev = await store.records.get('asset_events', id);
  if (!ev || ev.deleted) { throw new AccessError(404, 'No such event'); }
  return { ev, asset: await assetFor(store, ev.assetId, uid, true) };
}

/** The asset's schedule with each item's last time and next due date. */
export async function assetSchedule(store: Store, asset: Doc) {
  const [items, projects, events] = await Promise.all([
    scheduleOf(store, asset),
    store.records.list('projects', { assetId: asset.id }).then(l => l.filter(p => !p.deleted && !p.deletedDate && !p.deletedBy)),
    store.records.list('asset_events', { assetId: asset.id }).then(l => l.filter(e => !e.deleted)),
  ]);
  const dues = duesOf(items, projects, events);
  const commissioned = events.filter(e => e.type === 'commissioning' && e.date).map(e => String(e.date)).sort()[0] || null;
  return { items: dues, nextDue: soonest(dues), commissioned };
}

function monthsMap(v: any): Record<string, number | null> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) { throw bad('Give months for each item: { itemKey: months }'); }
  const out: Record<string, number | null> = {};
  for (const [k, x] of Object.entries(v)) {
    if (!/^[a-z0-9-]{1,80}$/.test(k)) { throw bad(`No such item: ${k}`); }
    if (x === null || x === '') { out[k] = null; continue; }
    const n = Number(x);
    if (!Number.isInteger(n) || n < 0 || n > 600) { throw bad(`${k}: whole months from 0 (not needed) to 600`); }
    out[k] = n;
  }
  return out;
}

const merged = (cur: any, change: Record<string, number | null>) => {
  const next = { ...(cur || {}) };
  Object.entries(change).forEach(([k, v]) => { if (v === null) { delete next[k]; } else { next[k] = v; } });
  return next;
};

/** The asset's condition measurements: those with a way that is worse (packs.ts), and the outline's length and area. */
async function conditionMeasurements(store: Store, asset: Doc) {
  const add = await additionsOfAsset(store, asset);
  const ms = measurementsOf(asset.assetClass, add).filter(m => m.type === 'number' && m.worse)
    .map(m => ({ key: m.key, label: m.label, unit: m.unit || '', worse: m.worse, decimals: m.decimals ?? 1 }));
  return [...ms, { key: 'outlineLength', label: 'Length (from the outline)', unit: 'mm', worse: 'up', decimals: 0 },
                 { key: 'outlineArea', label: 'Area (from the outline)', unit: 'mm²', worse: 'up', decimals: 0 }];
}

export function lifecycleRoutes(store: Store): { assets: Router, events: Router, orgs: Router, tags: Router } {
  const assets = Router(), events = Router(), orgs = Router(), tags = Router();
  const uid = (res: any) => res.locals.uid;

  assets.get('/:id/events', handler(async (req, res) => {
    const asset = await assetFor(store, req.params.id, uid(res), false);
    const list = (await store.records.list('asset_events', { assetId: asset.id })).filter(e => !e.deleted)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    res.json({ events: list });
  }));
  assets.post('/:id/events', handler(async (req, res) => {
    const asset = await assetFor(store, req.params.id, uid(res), true);
    const f = await eventFields(store, asset, req.body || {}, false);
    const id = randomUUID().replace(/-/g, '').slice(0, 20);
    await store.records.create('asset_events', id, { tagIds: [], note: '', endDate: null, scheduleKey: null, ...f, assetId: asset.id,
      domain: asset.domain || null, companyId: asset.companyId || null, deleted: false, createdBy: uid(res), createdAt: new Date() });
    res.json({ id });
  }));
  events.patch('/:id', handler(async (req, res) => {
    const { ev, asset } = await eventFor(store, req.params.id, uid(res));
    const f = await eventFields(store, asset, req.body || {}, true);
    if ((f.endDate || ev.endDate) && (f.date || ev.date) > (f.endDate ?? ev.endDate ?? '9999')) { throw bad('The end date is before the start'); }
    await store.records.update('asset_events', ev.id, () => ({ ...f, updatedBy: uid(res), updatedAt: new Date() }));
    res.json({ id: ev.id });
  }));
  events.delete('/:id', handler(async (req, res) => {
    const { ev } = await eventFor(store, req.params.id, uid(res));
    await store.records.update('asset_events', ev.id, () => ({ deleted: true, deletedBy: uid(res), deletedAt: new Date() }));
    res.json({ ok: true });
  }));

  assets.get('/:id/schedule', handler(async (req, res) => {
    const asset = await assetFor(store, req.params.id, uid(res), false);
    res.json(await assetSchedule(store, asset));
  }));
  assets.put('/:id/schedule', handler(async (req, res) => {
    const asset = await assetFor(store, req.params.id, uid(res), true);
    const change = monthsMap(req.body);
    const known = new Set((await scheduleOf(store, asset)).map(i => i.key));
    const unknown = Object.keys(change).filter(k => !known.has(k));
    if (unknown.length) { throw bad(`Not in this asset's schedule: ${unknown.join(', ')}`); }
    await store.records.update('assets', asset.id, cur => ({ schedule: merged(cur.schedule, change) }));
    res.json(await assetSchedule(store, (await store.records.get('assets', asset.id))!));
  }));

  orgs.get('/:orgId/schedules', handler(async (req, res) => {
    const orgId = req.params.orgId;
    if (!okId(orgId)) { throw bad('Which organisation'); }
    if (!(await isStaffIn(orgId, uid(res)))) { throw new AccessError(403, 'Only the organisation\'s staff'); }
    const org = await store.records.get('organisations', orgId);
    if (!org) { throw new AccessError(404, 'Organisation not found'); }
    // the asset classes its assets have, and those its profiles cover
    const classes = new Set<string>();
    (await store.records.list('assets', { domain: orgId })).filter(a => !a.deleted && a.assetClass).forEach(a => classes.add(a.assetClass));
    (await store.records.list('asset_profiles', { domain: orgId })).forEach(p => (p.assetClasses || []).forEach((c: string) => classes.add(c)));
    const out: any[] = [];
    for (const cls of Array.from(classes).sort()) {
      const probe: any = { assetClass: cls, domain: orgId, id: '' };
      const items = await scheduleOf(store, probe, org);
      if (!items.length) { continue; }
      const { own, library } = await profilesOfAsset(store, probe);
      out.push({ assetClass: cls, profile: (own || library) ? { key: (own || library)!.key, title: (own || library)!.title } : null,
                 items: items.map(i => ({ key: i.key, title: i.title, source: i.source, basis: i.basis, draft: i.draft,
                                          defaultMonths: i.defaultMonths, orgMonths: (org.schedules?.[cls] || {})[i.key] ?? null })) });
    }
    res.json({ classes: out });
  }));
  orgs.put('/:orgId/schedules', handler(async (req, res) => {
    const org = await keepsStandards(store, req.params.orgId, uid(res));
    const cls = text(req.body?.assetClass, 80);
    if (!cls) { throw bad('Which asset class (assetClass)'); }
    const change = monthsMap(req.body?.months);
    const known = new Set((await scheduleOf(store, { assetClass: cls, domain: org.id, id: '' } as any, org)).map(i => i.key));
    const unknown = Object.keys(change).filter(k => !known.has(k));
    if (unknown.length) { throw bad(`Not in this asset class's schedule: ${unknown.join(', ')}`); }
    await store.records.update('organisations', org.id, cur => ({ schedules: { ...(cur.schedules || {}), [cls]: merged((cur.schedules || {})[cls], change) } }));
    res.json({ ok: true });
  }));

  // ---------- who may see projections from which inspections (B4)
  assets.get('/:id/projection-access', handler(async (req, res) => {
    const me = uid(res);
    const asset = await assetFor(store, req.params.id, me, false);
    const projects = (await store.records.list('projects', { assetId: asset.id })).filter(p => !p.deleted && !p.deletedDate && !p.deletedBy);
    const kinds = new Map<string, string>();
    const kindOf = async (orgId: string) => {
      if (!kinds.has(orgId)) { kinds.set(orgId, String((await store.records.get('organisations', orgId).catch(() => null))?.kind || '')); }
      return kinds.get(orgId)!;
    };
    const out: any[] = [];
    for (const p of projects) {
      let working = !!(p.people && p.people[me]);
      if (!working) { working = (await teamGrants(store, p).catch(() => [] as Doc[])).some(g => g.uid === me); }
      if (!working) {
        const doing = p.performedBy || (p.domain && (await kindOf(p.domain)) === 'vendor' ? p.domain : null);
        working = !!doing && await isStaffIn(doing, me).catch(() => false);
      }
      out.push({ id: p.id, date: p.inspectionDate || null, working, approved: !!p.sealed });
    }
    res.json({ inspections: out });
  }));

  // ---------- measurement limits
  assets.get('/:id/limits', handler(async (req, res) => {
    const asset = await assetFor(store, req.params.id, uid(res), false);
    const own = (await store.records.list('asset_tags', { assetId: asset.id })).filter(t => t.limits || t.nominals)
      .map(t => ({ id: t.id, limits: t.limits || {}, nominals: t.nominals || {} }));
    // PEC readings (issue #4) as a series of their own: the wall as a share of the nominal, never mixed with the measured wall
    const pec = (await store.records.list('ut_readings', { assetId: asset.id }).catch(() => [] as Doc[])).some(r => !r.deleted && String(r.method || '').toUpperCase() === 'PEC');
    const ms = await conditionMeasurements(store, asset);
    res.json({ measurements: pec ? [...ms, { key: 'pecWallPercent', label: 'PEC wall (% of nominal)', unit: '%', worse: 'down', decimals: 1 }] : ms,
               limits: await classLimits(store, asset), tags: own });
  }));
  tags.put('/:id/limits', handler(async (req, res) => {
    const id = req.params.id;
    if (!okId(id)) { throw bad('Say which tag'); }
    const tag = await store.records.get('asset_tags', id);
    if (!tag) { throw new AccessError(404, 'No such tag'); }
    const asset = await assetFor(store, tag.assetId, uid(res), true);
    const known = new Set((await conditionMeasurements(store, asset)).map(m => m.key));
    const allKnown = new Set([...known, 'nominalThickness', 'wallThickness']);
    const limits: Record<string, any> = {}, nominals: Record<string, any> = {};
    for (const [k, v] of Object.entries(req.body?.limits || {})) {
      if (!known.has(k)) { throw bad(`No condition measurement ${k} here`); }
      try { limits[k] = checkedLimit(v, k, false); } catch (e: any) { throw bad(e.message); }
    }
    for (const [k, v] of Object.entries(req.body?.nominals || {})) {
      if (!allKnown.has(k)) { throw bad(`No measurement ${k} here`); }
      if (v !== null && v !== '' && !Number.isFinite(Number(v))) { throw bad(`${k}: a number`); }
      nominals[k] = v === null || v === '' ? null : Number(v);
    }
    const put = (cur: any, ch: Record<string, any>) => { const n = { ...(cur || {}) }; Object.entries(ch).forEach(([k, v]) => v === null ? delete n[k] : n[k] = v); return n; };
    await store.records.update('asset_tags', id, cur => ({ limits: put(cur.limits, limits), nominals: put(cur.nominals, nominals) }));
    const t = (await store.records.get('asset_tags', id))!;
    res.json({ id, limits: t.limits || {}, nominals: t.nominals || {} });
  }));
  orgs.get('/:orgId/limits', handler(async (req, res) => {
    const orgId = req.params.orgId;
    if (!okId(orgId)) { throw bad('Which organisation'); }
    if (!(await isStaffIn(orgId, uid(res)))) { throw new AccessError(403, 'Only the organisation\'s staff'); }
    const org = await store.records.get('organisations', orgId);
    if (!org) { throw new AccessError(404, 'Organisation not found'); }
    const classes = new Set<string>();
    (await store.records.list('assets', { domain: orgId })).filter(a => !a.deleted && a.assetClass).forEach(a => classes.add(a.assetClass));
    (await store.records.list('asset_profiles', { domain: orgId })).forEach(p => (p.assetClasses || []).forEach((c: string) => classes.add(c)));
    const out: any[] = [];
    for (const cls of Array.from(classes).sort()) {
      const probe: any = { assetClass: cls, domain: orgId, id: '' };
      const ms = await conditionMeasurements(store, probe);
      const profile = await classLimits(store, probe, null);
      const mine = (org.limits || {})[cls] || {};
      const rows = ms.filter(m => profile[m.key] || mine[m.key] || !m.key.startsWith('outline'))
        .map(m => ({ ...m, profile: profile[m.key] || null, own: mine[m.key] || null }));
      if (rows.length) { out.push({ assetClass: cls, measurements: rows }); }
    }
    res.json({ classes: out });
  }));
  orgs.put('/:orgId/limits', handler(async (req, res) => {
    const org = await keepsStandards(store, req.params.orgId, uid(res));
    const cls = text(req.body?.assetClass, 80);
    if (!cls) { throw bad('Which asset class (assetClass)'); }
    const known = new Set((await conditionMeasurements(store, { assetClass: cls, domain: org.id, id: '' } as any)).map(m => m.key));
    const change: Record<string, any> = {};
    for (const [k, v] of Object.entries(req.body?.limits || {})) {
      if (!known.has(k)) { throw bad(`No condition measurement ${k} for this asset class`); }
      try { change[k] = checkedLimit(v, k); } catch (e: any) { throw bad(e.message); }
    }
    await store.records.update('organisations', org.id, cur => {
      const all = { ...(cur.limits || {}) }, mine = { ...(all[cls] || {}) };
      Object.entries(change).forEach(([k, v]) => v === null ? delete mine[k] : mine[k] = v);
      all[cls] = mine;
      return { limits: all };
    });
    res.json({ ok: true });
  }));

  return { assets, events, orgs, tags };
}
