/**
 * The event catalogue raised from the records' changes (events.ts explains the catalogue; docs/EVENTS.md). Handlers
 * run once or more for a change (handlers.ts): each event has a key, so it is raised once.
 *
 *   finding.created          findings: made (not removed)                 the inspection's organisation
 *   finding.checked          findings: reviewStatus became checked        the inspection's organisation and the asset's owner
 *   inspection.sealed        seals: made                                   the inspection's organisation and the asset's owner
 *   report.signed            reports: an approver added                   the inspection's organisation
 *   recommendation.approved  recommendations: status became approved      the asset's owner and the workspace
 *   weather.alert            event_alerts: made                            the asset's owner
 *   sensor.alarm             sensor_alarms: raised, escalated, cleared      the asset's owner
 */
import { Doc, Store } from '../api/store';
import { ownerOf } from '../access';
import { publish } from '../events';
import { Handler, RecordChange } from './handlers';
import { assetRef, findingView, inspectionRef, isoOf } from '../public-views';

const app = () => (process.env.APP_URL || '').replace(/\/$/, '');
const iso = isoOf;

async function assetOf(store: Store, id: string | null | undefined) {
  const a = id ? await store.records.get('assets', id).catch(() => null) : null;
  return { doc: a as Doc | null, view: assetRef(a, id) };
}
/** The organisation doing the inspection (its workspace), else its owner's. */
const workspaceOf = (p: any): string | null => p ? (p.domain || ownerOf(p)) : null;
const inspectionView = inspectionRef;

async function nameOf(store: Store, uid: any): Promise<string | null> {
  if (!uid) { return null; }
  const u = await store.user(uid).catch(() => null);
  return u?.displayName || u?.name || u?.email || null;
}

async function findingEvent(store: Store, f: Doc, type: 'finding.created' | 'finding.checked', key: string) {
  const project = f.projectId ? await store.project(f.projectId).catch(() => null) : null;
  const asset = await assetOf(store, f.assetId || project?.assetId);
  const orgs = type === 'finding.checked' ? [workspaceOf(project), ownerOf(asset.doc)] : [workspaceOf(project) || f.domain || ownerOf(asset.doc)];
  const by = type === 'finding.checked' ? f.reviewedBy : (f.createdBy || f.updatedBy);
  await publish(store, { type, key, orgIds: orgs, assetId: asset.view?.id || null, by: by || null, data: {
    finding: await findingView(store, f), asset: asset.view, inspection: inspectionView(project),
    ...(type === 'finding.checked' ? { checkedBy: await nameOf(store, f.reviewedBy), checkedAt: iso(f.reviewedAt) } : { createdAt: iso(f.createdAt) || new Date().toISOString() }),
  } });
}

const findingCreated: Handler = {
  name: 'event-finding-created', kind: 'findings', on: ['create'],
  async run(store, c: RecordChange) {
    const f = c.after!;
    if (f.deleted) { return; }
    await findingEvent(store, { ...f, id: c.id }, 'finding.created', `finding.created:${c.id}`);
    if (f.reviewStatus === 'checked') { await findingEvent(store, { ...f, id: c.id }, 'finding.checked', `finding.checked:${c.id}:${iso(f.reviewedAt) || 'made'}`); }
  },
};

const findingChecked: Handler = {
  name: 'event-finding-checked', kind: 'findings', on: ['update'],
  async run(store, c: RecordChange) {
    const f = c.after!;
    if (f.deleted || f.reviewStatus !== 'checked' || c.before?.reviewStatus === 'checked') { return; }
    await findingEvent(store, { ...f, id: c.id }, 'finding.checked', `finding.checked:${c.id}:${iso(f.reviewedAt) || iso(f.updatedAt) || ''}`);
  },
};

const inspectionSealed: Handler = {
  name: 'event-inspection-sealed', kind: 'seals', on: ['create'],
  async run(store, c: RecordChange) {
    const s = c.after!;
    const project = s.projectId ? await store.project(s.projectId).catch(() => null) : null;
    const asset = await assetOf(store, s.assetId || project?.assetId);
    await publish(store, { type: 'inspection.sealed', key: `inspection.sealed:${c.id}`, orgIds: [workspaceOf(project), s.orgId, ownerOf(asset.doc)],
      assetId: asset.view?.id || null, by: s.sealedBy || null, data: {
        inspection: inspectionView(project), asset: asset.view, revision: s.revision, reportId: s.reportId || null, sealedAt: iso(s.sealedAt),
        fingerprint: s.hash || null, counts: s.counts || null, amends: s.amends ? { revision: s.amends.revision, kind: s.amends.kind || null } : null,
        link: app() && s.projectId ? `${app()}/dashboard/projects/${s.projectId}/reports` : null } });
  },
};

const reportSigned: Handler = {
  name: 'event-report-signed', kind: 'reports', on: ['update'],
  async run(store, c: RecordChange) {
    const before = new Set((c.before?.approver || []).map((m: any) => m?.id));
    const added = (c.after?.approver || []).filter((m: any) => m?.id && !before.has(m.id));
    if (!added.length) { return; }
    const r = c.after!;
    const projectId = r.reportData?.projectId || r.projectId;
    const project = projectId ? await store.project(projectId).catch(() => null) : null;
    const asset = await assetOf(store, project?.assetId);
    for (const m of added) {
      await publish(store, { type: 'report.signed', key: `report.signed:${c.id}:${m.id}:${iso(m.time) || ''}`, orgIds: [workspaceOf(project) || r.domain],
        assetId: asset.view?.id || null, by: m.id, data: {
          report: { id: c.id, title: r.reportData?.title || r.title || r.reportData?.reportTitle || '' }, inspection: inspectionView(project), asset: asset.view,
          signer: { name: m.name || await nameOf(store, m.id), orgName: m.orgName || null, tier: m.tier || null, role: m.role || null,
                    qualification: m.qualification?.name || m.qualification?.type || null },
          signedAt: iso(m.time), approvers: (r.approver || []).length } });
    }
  },
};

const recommendationApproved: Handler = {
  name: 'event-recommendation-approved', kind: 'recommendations', on: ['create', 'update'],
  async run(store, c: RecordChange) {
    const rec = c.after!;
    if (rec.deleted || rec.status !== 'approved' || c.before?.status === 'approved') { return; }
    const { workRequestOf } = require('../api/maintenance');
    await publish(store, { type: 'recommendation.approved', key: `recommendation.approved:${c.id}:${iso(rec.decidedAt) || iso(rec.statusAt) || ''}`,
      orgIds: [rec.ownerOrg, rec.domain], assetId: rec.assetId || null, by: rec.decidedBy || null,
      data: { workRequest: await workRequestOf(store, { ...rec, id: c.id }) } });
  },
};

const weatherAlert: Handler = {
  name: 'event-weather-alert', kind: 'event_alerts', on: ['create'],
  async run(store, c: RecordChange) {
    const al = c.after!;
    const asset = await assetOf(store, al.assetId);
    await publish(store, { type: 'weather.alert', key: `weather.alert:${c.id}`, orgIds: [al.domain || ownerOf(asset.doc)], assetId: al.assetId || null, data: {
      alert: { id: c.id, severity: al.severity || null, headline: al.headline || '', firstDay: al.firstDay || null, lastDay: al.lastDay || null,
               status: al.status || 'open', events: (al.events || []).slice(0, 20),
               // E6: a warning of weather to come (to defects open), and the inspection proposed after an event
               forecast: !!al.forecast, ...(al.forecast ? { openDefects: al.openDefects ?? null, related: (al.related || []).slice(0, 20) } : {}),
               recommendation: al.recommendation || null },
      asset: asset.view, lastInspection: al.lastInspection || null,
      link: app() && al.assetId ? `${app()}/dashboard/assets/${al.assetId}` : null } });
  },
};

const sensorAlarm: Handler = {
  name: 'event-sensor-alarm', kind: 'sensor_alarms', on: ['create', 'update'],
  async run(store, c: RecordChange) {
    const a = c.after!, b = c.before;
    const state = !b ? 'raised' : b.active && !a.active ? 'cleared' : b.level !== a.level && a.active ? 'escalated' : null;
    if (!state) { return; }
    const asset = await assetOf(store, a.assetId);
    const { alarmView } = require('../environment/sensor-alarms');
    const v = alarmView({ ...a, id: c.id });
    await publish(store, { type: 'sensor.alarm', key: `sensor.alarm:${c.id}:${state}:${a.level}`, orgIds: [a.domain || ownerOf(asset.doc)], assetId: a.assetId || null, data: {
      state, alarm: v, sensor: { id: a.sensorId, name: a.sensorName, source: a.source || null, label: a.label || '', unit: a.unit || '', tagId: a.tagId || null },
      asset: asset.view, link: app() && a.assetId ? `${app()}/dashboard/assets/${a.assetId}` : null } });
  },
};

export const EVENT_HANDLERS: Handler[] = [findingCreated, findingChecked, inspectionSealed, reportSigned, recommendationApproved, weatherAlert, sensorAlarm];
