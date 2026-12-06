/**
 * Asset summaries for dashboards, kept on the asset record (assets/{id}.summary) so the app's existing asset
 * list carries them; site, client and organisation figures are added up from these in the app.
 *
 * summary
 *   inspections                 number of inspections (not deleted)
 *   lastInspectionDate, lastInspectionId
 *   intervalMonths              inspection interval (asset.inspectionIntervalMonths, default 12)
 *   nextDue                     the soonest due date of the asset's schedule (schedule.ts: each item's last time plus
 *                               its interval; before the first, commissioning plus it); without a schedule, last
 *                               inspection + interval as before
 *   schedule: [{ key, title, source, everyMonths, from, draft, last, lastId, nextDue }]   each item (the timeline plan, B1)
 *   latestIds                   the latest inspection of each type (its inspection type, e.g. external, internal, a
 *                               UT campaign; else its method: visual, thermal): together they are the asset's current
 *                               state, so a thermal survey or a UT campaign doesn't hide the visual one or the reverse
 *   latest: { minor, moderate, severe, total }   findings in those inspections, by severity
 *   condition                   'none' | 'minor' | 'moderate' | 'severe' | 'unknown' (no inspection yet)
 *   trend: [{ projectId, date, type, name, minor, moderate, severe }]   per inspection, oldest first
 *   updatedAt
 *
 * Recalculated when a finding changes and when an inspection is added, changed or deleted. As job handlers
 * (handlers.ts explains how they run), written against the store.
 * Severity: what the inspection's profile scale says a level counts as; without a profile, 1 minor, 2 moderate,
 * 3 or more severe, and findings without one count as minor (frontend/src/app/models/condition.ts does the same).
 */
import { pendingProposal } from '../ai-pending';
import { Store } from '../api/store';
import { Handler } from './handlers';
import { same as sameContent } from './same';
import { duesOf, scheduleOf, soonest } from '../schedule';

// what a finding counts as: its profile scale's condition when it has one, otherwise by level number;
// findings that count as 'none' are not counted
const bucket = (f: any): string | null => ['none', 'minor', 'moderate', 'severe'].includes(f.condition)
  ? (f.condition === 'none' ? null : f.condition)
  : (Number(f.severity) >= 3 ? 'severe' : Number(f.severity) === 2 ? 'moderate' : 'minor');

function addMonths(date: string, months: number): string | null {
  const d = new Date(`${date}T00:00:00Z`);
  if (isNaN(d.getTime())) { return null; }
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

/** An asset's summary from its inspections and findings as they are now, or null when the asset is gone. */
async function summaryOf(store: Store, assetId: string): Promise<any | null> {
  const db = store.records;
  const asset = await store.asset(assetId);
  if (!asset) { return null; }
  const projects = (await db.list('projects', { assetId }))
    .filter(p => !p.deleted && !p.deletedDate && !p.deletedBy)
    .sort((a, b) => String(a.inspectionDate || '').localeCompare(String(b.inspectionDate || '')));
  // other views of a defect already counted (overlapping images: functions/src/plantmodules.ts) are left out
  // nor an AI proposal no one accepted yet (../ai-pending.ts)
  const findings = (await db.list('findings', { assetId })).filter(f => !f.duplicateOf && !pendingProposal(f));

  const trend = projects.map(p => {
    const counts: any = { projectId: p.id, date: p.inspectionDate || null, type: p.projectType || 'visual', name: p.name || '',
                          minor: 0, moderate: 0, severe: 0 };
    findings.filter(f => f.projectId === p.id).forEach(f => { const b = bucket(f); if (b) { counts[b]++; } });
    return counts;
  });
  const last = trend[trend.length - 1];
  const intervalMonths = Number(asset.inspectionIntervalMonths) || 12;
  // the type: the inspection's own (its profile's inspection type: a UT campaign doesn't hide the last external
  // inspection's findings, nor a tower visual the blade inspection's), else its method (older, untyped inspections)
  // an untyped one holding UT readings and no findings (a campaign made with Custom) is a thickness inspection
  const withUt = new Set((await db.list('ut_readings', { assetId })).map((r: any) => r.projectId));
  const found = new Set(findings.map((f: any) => f.projectId));
  const kindOf = new Map(projects.map(p => [p.id, p.inspectionTypeKey || ((p.hasThickness || withUt.has(p.id)) && !found.has(p.id) ? 'thickness' : p.projectType || 'visual')] as [string, string]));
  const latestOfType = new Map<string, any>();
  trend.forEach(t => latestOfType.set(kindOf.get(t.projectId)!, t));          // oldest first, so the last one of each type stays
  const current = Array.from(latestOfType.values());
  const sum = (k: string) => current.reduce((n, t) => n + t[k], 0);
  const latest = { minor: sum('minor'), moderate: sum('moderate'), severe: sum('severe'), total: sum('minor') + sum('moderate') + sum('severe') };
  const condition = !last ? 'unknown' : latest.severe ? 'severe' : latest.moderate ? 'moderate' : latest.minor ? 'minor' : 'none';
  // the schedule (schedule.ts): each item's next due date; the asset's is the soonest
  const events = (await db.list('asset_events', { assetId })).filter(e => !e.deleted);
  const dues = duesOf(await scheduleOf(store, asset), projects, events);
  const schedule = dues.map(d => ({ key: d.key, title: d.title, source: d.source, everyMonths: d.everyMonths, from: d.from, draft: d.draft,
                                    last: d.last, lastId: d.lastId, nextDue: d.nextDue }));
  return {
    inspections: projects.length,
    lastInspectionDate: last?.date || null, lastInspectionId: last?.projectId || null,
    intervalMonths, nextDue: dues.length ? soonest(dues) : (last?.date ? addMonths(last.date, intervalMonths) : null), schedule,
    latestIds: current.map(t => t.projectId), latest, condition, trend,
  };
}

/** Work out an asset's summary and keep it on the asset. Runs for one asset can overlap, and one that read the records
 *  before a change may write after a run that read them after it: so after writing, the summary is worked out again,
 *  and written again when the records changed meanwhile (the last write is then always from the records as they are). */
export async function recomputeAssetSummary(store: Store, assetId: string): Promise<void> {
  if (!assetId) { return; }
  let summary = await summaryOf(store, assetId);
  for (let i = 0; i < 5 && summary; i++) {
    const s = summary;
    // unchanged: not written again (a write would wake everything that follows the asset)
    await store.records.update('assets', assetId, now => {
      const { updatedAt, ...was } = now.summary || {};
      return sameContent(was, s) ? null : { summary: { ...s, updatedAt: store.now() } };
    });
    const again = await summaryOf(store, assetId);
    if (sameContent(again, summary)) { return; }
    summary = again;
  }
}

const RELEVANT = ['assetId', 'inspectionDate', 'inspectionEndDate', 'projectType', 'name', 'deleted', 'deletedDate', 'deletedBy', 'inspectionTypeKey', 'methods'];
const same = (a: any, b: any) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** A finding made, changed or removed: its asset's summary. */
export const summariseOnFinding: Handler = {
  name: 'summarise-on-finding', kind: 'findings', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const b = c.before, a = c.after;
    // only what the summary counts (not every review field)
    if (b && a && ['assetId', 'projectId', 'condition', 'severity', 'duplicateOf'].every(k => same(b[k], a[k]))) { return; }
    for (const id of new Set([b?.assetId, a?.assetId].filter(Boolean))) { await recomputeAssetSummary(store, id); }
  },
};

/** An inspection added, changed (in what the summary uses) or deleted: its asset's summary, and the old asset's when moved. */
export const summariseOnInspection: Handler = {
  name: 'summarise-on-inspection', kind: 'projects', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const b = c.before, a = c.after;
    if (b && a && RELEVANT.every(k => same(b[k], a[k]))) { return; }
    for (const id of new Set([b?.assetId, a?.assetId].filter(Boolean))) { await recomputeAssetSummary(store, id); }
  },
};

/** The asset's inspection interval, schedule or class changed (not on summary writes). */
export const summariseOnAssetInterval: Handler = {
  name: 'summarise-on-asset-interval', kind: 'assets', on: ['update'],
  async run(store, c) {
    if (['inspectionIntervalMonths', 'schedule', 'assetClass'].every(k => same(c.before?.[k], c.after?.[k]))) { return; }
    await recomputeAssetSummary(store, c.id);
  },
};

/** A lifecycle event added, changed or removed (api/lifecycle.ts): its asset's schedule. */
export const summariseOnEvent: Handler = {
  name: 'summarise-on-event', kind: 'asset_events', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const b = c.before, a = c.after;
    if (b && a && ['assetId', 'type', 'date', 'endDate', 'scheduleKey', 'deleted'].every(k => same(b[k], a[k]))) { return; }
    for (const id of new Set([b?.assetId, a?.assetId].filter(Boolean))) { await recomputeAssetSummary(store, id); }
  },
};

/** The organisation's schedule intervals changed: its assets of the classes changed. */
export const summariseOnOrgSchedule: Handler = {
  name: 'summarise-on-org-schedule', kind: 'organisations', on: ['update'],
  async run(store, c) {
    const b = c.before?.schedules || {}, a = c.after?.schedules || {};
    if (same(b, a)) { return; }
    const classes = new Set(Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).filter(k => !same(a[k], b[k])));
    const assets = (await store.records.list('assets', { domain: c.id })).filter(x => !x.deleted && classes.has(x.assetClass));
    for (const x of assets) { await recomputeAssetSummary(store, x.id); }
  },
};

/** A profile published (the library) or changed (an organisation's) whose schedule differs: assets of its classes
 *  (the library's: every organisation's; an organisation's: its own). */
const onProfile = (name: string, kind: string): Handler => ({
  name, kind, on: ['create', 'update'],
  async run(store, c) {
    const a = c.after;
    if (!a || same(c.before?.schedule, a.schedule) && same(c.before?.inspectionTypes, a.inspectionTypes)) { return; }
    const classes = new Set<string>(a.assetClasses || []);
    const assets = (await store.records.list('assets', kind === 'asset_profiles' && a.domain ? { domain: a.domain } : {}))
      .filter(x => !x.deleted && classes.has(x.assetClass));
    for (const x of assets) { await recomputeAssetSummary(store, x.id); }
  },
});

export const SUMMARY_HANDLERS: Handler[] = [summariseOnFinding, summariseOnInspection, summariseOnAssetInterval, summariseOnEvent, summariseOnOrgSchedule,
  onProfile('summarise-on-library-profile', 'profile_library'), onProfile('summarise-on-org-profile', 'asset_profiles')];
