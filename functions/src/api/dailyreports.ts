/**
 * A daily report's recipients and removing a draft: what the Send dialog and the daily list ask of the general routes
 * (email-template.component.ts, daily-tab.component.ts). Everything else about daily reports is in daily-html.ts.
 *
 *   PATCH  /v1/inspections/:id/daily-reports/:reportId     { project_member_ids?, non_member_emails? }   who it is sent to
 *   DELETE /v1/inspections/:id/daily-reports/:reportId     a draft never sent for review
 *
 * (The classic daily reports' routes, their templates and the organisation's library of them were retired before
 * 1.0, 2026-12-03.)
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { fromWire, handler } from './http';
import { projectFor } from './guards';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
/** Who a daily report is sent to: the only fields these routes change. */
const RECIPIENTS = ['project_member_ids', 'non_member_emails'];

async function childOf(store: Store, projectId: string, kind: 'daily-reports' | 'daily-report-template', id: string) {
  const doc = okId(id) ? await store.projectChild(projectId, kind, id) : null;
  if (!doc) { throw new AccessError(404, 'Not found'); }
  return doc;
}

export async function updateReport(store: Store, uid: string, projectId: string, id: string, b: any) {
  await projectFor(store, projectId, uid, true);
  const d = fromWire(b || {});
  if (!d || typeof d !== 'object' || Array.isArray(d)) { throw bad('Fields'); }
  const keys = Object.keys(d);
  if (!keys.length) { throw bad('Nothing to change'); }
  if (keys.some(k => !RECIPIENTS.includes(k))) { throw new AccessError(409, 'A daily report changes through its form: here only who it is sent to'); }
  const members = d.project_member_ids, others = d.non_member_emails;
  if (members !== undefined && !(Array.isArray(members) && members.length <= 200 && members.every((x: any) => typeof x === 'string' && okId(x)))) { throw bad('project_member_ids: a list of people'); }
  if (others !== undefined && !(Array.isArray(others) && others.length <= 200 && others.every((x: any) => typeof x === 'string' && x.length <= 254 && x.includes('@')))) { throw bad('non_member_emails: a list of email addresses'); }
  await childOf(store, projectId, 'daily-reports', id);
  await store.updateProjectChild(projectId, 'daily-reports', id, () => ({ ...d, updatedBy: uid }));
  return { id };
}

export async function removeReport(store: Store, uid: string, projectId: string, id: string) {
  await projectFor(store, projectId, uid, true);
  const cur = await childOf(store, projectId, 'daily-reports', id);
  if (cur.sendForReview || cur.isApproved || cur.isReviewed || cur.returned) {
    throw new AccessError(409, 'Only a draft never sent for review is removed');
  }
  await store.removeProjectChild(projectId, 'daily-reports', id);
  return { ok: true };
}

export function dailyReportRoutes(store: Store) {
  const inspections = Router();
  const uid = (res: any): string => res.locals.uid;
  inspections.patch('/:id/daily-reports/:rid', handler(async (req, res) => { res.json(await updateReport(store, uid(res), req.params.id, req.params.rid, req.body)); }));
  inspections.delete('/:id/daily-reports/:rid', handler(async (req, res) => { res.json(await removeReport(store, uid(res), req.params.id, req.params.rid)); }));
  return { inspections };
}
