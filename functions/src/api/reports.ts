/**
 * Emails people ask for, written against the store; the platform API serves them (emailDueList and sendDigestsNow are
 * wrappers over the same code until the app has moved off them):
 *
 *   POST /v1/orgs/:orgId/due-list/email   an owner or admin: the overdue and soon-due inspections, to them
 *   POST /v1/admin/digests                the platform administrator: the daily summaries, now (for testing)
 */
import { Router } from 'express';
import { AccessError, requirePlatformAdmin, can } from '../access';
import { Store } from './store';
import { handler } from './http';
import { sendDueEmail } from '../jobs/reminders';
import { sendDigests } from '../jobs/activity';

export async function emailDueList(store: Store, caller: { uid: string, email?: string }, orgId: string): Promise<{ count: number }> {
  const org = orgId ? await store.records.get('organisations', orgId) : null;
  if (!org || !(await can(caller.uid, 'administer', { orgId }))) { throw new AccessError(403, 'Only an owner or admin can do this'); }
  return { count: await sendDueEmail(store, orgId, [caller.email || ''].filter(Boolean)) };
}

export async function digestsNow(store: Store, uid: string): Promise<{ sent: number }> {
  await requirePlatformAdmin(uid);
  return { sent: await sendDigests(store) };
}

export function reportsRoutes(store: Store): { orgs: Router, admin: Router } {
  const orgs = Router(), admin = Router();
  orgs.post('/:orgId/due-list/email', handler(async (req, res) => { res.json(await emailDueList(store, res.locals.caller || { uid: res.locals.uid }, req.params.orgId)); }));
  admin.post('/digests', handler(async (_req, res) => { res.json(await digestsNow(store, res.locals.uid)); }));
  return { orgs, admin };
}
