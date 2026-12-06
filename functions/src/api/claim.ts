/**
 * Claiming a managed enterprise (platform plan, identity C2; blueprint 14.4): an enterprise its vendor set up (the move,
 * or a vendor's new client) is managed by the vendor, whose administrators act for it, until the client's own
 * administrator takes it over. The vendor's administrator (or an operator) invites that person; once they have
 * accepted, they take it over: the vendor's administrators stop acting for it, the vendor keeps only its engagement
 * (which the enterprise can now change or end), and the vendor is told.
 *
 *   POST /v1/orgs/:orgId/claim-invite  { email }   the client's administrator invited (Organisation Admin and
 *                                                   Inspector), by those acting for it or an operator; only while managed
 *   POST /v1/orgs/:orgId/claim                     the client's own administrator takes it over
 */
import { Router } from 'express';
import { AccessError, allowsOwn, can, forget } from '../access';
import { roleIdOf } from '../identity/teams';
import { Store } from './store';
import { handler } from './http';
import { invite } from './invitations';
import { isOperator } from './operator';
import { esc } from './email-look';

const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');

async function managedOrg(store: Store, orgId: string) {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  if (!org.managedBy) { throw new AccessError(409, 'It runs itself already'); }
  return org;
}

export async function claimInvite(store: Store, caller: any, orgId: string, b: any) {
  const org = await managedOrg(store, orgId);
  const operator = await isOperator(store, caller.uid);
  if (!operator && !(await can(caller.uid, 'administer', { orgId }))) { throw new AccessError(403, 'Those acting for it, or an operator, invite its administrator'); }
  const email = String(b?.email || '').trim().toLowerCase();
  return invite(store, caller, org.id, { email, type: 'employee', grants: [
    { roleId: roleIdOf(org.id, 'org-admin'), scope: { kind: 'org', id: org.id } },
    { roleId: roleIdOf(org.id, 'inspector'), scope: { kind: 'org', id: org.id } },
  ] }, { byOperator: operator });
}

export async function claim(store: Store, caller: any, orgId: string) {
  const org = await managedOrg(store, orgId);
  // its own administrator: administer in full through their own membership (not acting for it from the vendor)
  if (!(await allowsOwn(caller.uid, orgId, 'administer'))) { throw new AccessError(403, 'Its own administrator takes it over (not those acting for it)'); }
  // taken over, it becomes an organisation of its own that counts (features.ts): only when the installation has room
  await require('../features').requireRoomForOrganisation(store);
  const vendor = org.managedBy;
  await store.records.update('organisations', org.id, () => ({ managedBy: null, previouslyManagedBy: vendor, claimedBy: caller.uid, claimedAt: new Date() }));
  forget(`org:${org.id}`);
  // the vendor's administrators are told
  const admins = (await store.records.list('role_grants', { orgId: vendor })).filter(g => g.roleId === roleIdOf(vendor, 'org-admin') && !g.end).map(g => g.uid);
  for (const u of Array.from(new Set(admins))) {
    const p = await store.records.get('users', u);
    if (p?.email) {
      await store.records.add('mail' as any, { to: [p.email], message: {
        subject: `${org.name || org.id} has taken over its organisation on deepdive`,
        html: `<b>${esc(org.name || org.id)}</b> now runs its own organisation on deepdive. You no longer act for it; your staff keep working on its assets through your engagement, which it can now change.`,
      } });
    }
  }
  return { ok: true };
}

export function claimRoutes(store: Store) {
  const orgs = Router();
  const caller = (res: any) => res.locals.caller || { uid: res.locals.uid };
  orgs.post('/:orgId/claim-invite', handler(async (req, res) => { res.status(201).json(await claimInvite(store, caller(res), req.params.orgId, req.body)); }));
  orgs.post('/:orgId/claim', handler(async (req, res) => { res.json(await claim(store, caller(res), req.params.orgId)); }));
  return { orgs };
}
