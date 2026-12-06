/**
 * Migration 0006 (list.ts): every organisation on roles and grants, before the older member-roles model's code is
 * removed (decided 2026-12-03, both in 1.0), and no work left without an organisation (decided the same day: work is
 * always in an organisation).
 *
 *  1. An organisation still on member roles (made before grants: the welcome page before 2026-12-03, the dev seed,
 *     older installations) goes on grants: identity/migrate.ts moveToGrants, as `migrate-main --all` did by hand. One
 *     that can't be moved (a client's organisation id taken) is logged and left: the operator sorts it out.
 *  2. Invitations of the older model still pending can't be accepted any more: marked expired, to be sent again.
 *  3. Sites, assets and inspections that belong to no organisation (made by someone without one) go to their maker's
 *     organisation, else to one made for them (named after them, on grants, they its administrator).
 *
 * Safe to run twice: each step only touches what is still in the old shape. Its code is in its fingerprint (inputs),
 * with moveToGrants's: a change to either is a new migration.
 */
import { MigrationRecords } from './runner';

const safe = (s: string) => String(s).replace(/[^A-Za-z0-9._@-]/g, '_').slice(0, 120);
const live = (d: any) => d && !d.deleted;
const noOrg = (d: any) => !d.domain && !d.ownerOrg;

export async function organisationsOnGrants({ records, log }: { records: MigrationRecords, log: (m: string) => void }): Promise<void> {
  const store: any = { records };
  const { moveToGrants } = require('../identity/migrate');
  const { allRoles, projectOrg, roleIdOf } = require('../identity/teams');
  const now = new Date();

  // 1. organisations still on member roles
  for (const o of await records.list('organisations')) {
    if (!live(o) || o.accessModel === 'grants') { continue; }
    try {
      const r = await moveToGrants(store, o.id, { apply: true, now });
      log(`${o.id}: on grants (${Object.entries(r.made).map(([k, n]) => `${n} ${k}`).join(', ') || 'nothing new'})`);
    } catch (e: any) {
      log(`${o.id}: not moved, left as it is (${e?.message || e}): move it by hand (docs/IDENTITY.md)`);
    }
  }

  // 2. the older model's invitations still pending
  let expired = 0;
  for (const i of await records.list('org_invites', { status: 'pending' })) {
    await records.update('org_invites', i.id, () => ({ status: 'expired', expiredAt: now, expiredBy: '0006-organisations-on-grants' }));
    expired++;
  }
  if (expired) { log(`${expired} older invitations expired: send them again (Admin › People)`); }

  // 3. work that belongs to no organisation: its maker's, else one made for them
  const homes = new Map<string, string | null>();
  const homeOf = async (uid: string | null): Promise<string | null> => {
    if (!uid) { return null; }
    if (homes.has(uid)) { return homes.get(uid)!; }
    const u = await records.get('users', uid);
    const own = u?.domain ? await records.get('organisations', u.domain) : null;
    let id: string | null = own && live(own) ? own.id : null;
    if (!id && u) {
      id = `personal-${safe(uid)}`;
      if (!(await records.get('organisations', id))) {
        const name = `${u.displayName || u.email || 'Personal'}'s organisation`.slice(0, 200);
        await records.create('organisations', id, {
          name, kind: 'enterprise', accessModel: 'grants', deploymentMode: 'asset-owner', industryPreset: 'generic', industryPresets: ['generic'],
          packs: ['generic'], domains: [], roles: {}, clientAccess: {}, people: {}, memberIds: [], createdBy: '0006-organisations-on-grants',
          createdAt: now, signingNeedsQualification: true, setupGuide: { status: 'open', completed: [] },
        });
        for (const r of allRoles()) {
          await records.create('functional_roles', roleIdOf(id, r.key), { ...r, orgId: id, version: 1, pack: 'generic', createdAt: now });
        }
        const mid = safe(`${id}--${uid}`);
        await records.create('memberships', mid, { uid, orgId: id, type: 'employee', status: 'active', start: now, end: null, createdAt: now });
        for (const key of ['org-admin', 'inspector']) {
          await records.create('role_grants', safe(`${id}--${uid}--${key}`), { uid, orgId: id, membershipId: mid, roleId: roleIdOf(id, key),
            scope: { kind: 'org', id }, engagementId: null, start: now, end: null, grantedBy: '0006-organisations-on-grants', createdAt: now });
        }
        await records.update('users', uid, () => ({ domain: id }));
        await projectOrg(store, id);
        log(`${id}: made for ${u.email || uid}, whose work belonged to no organisation`);
      }
    }
    homes.set(uid, id);
    return id;
  };
  const moved: Record<string, number> = {};
  const give = async (kind: string, d: any, maker: string | null) => {
    const org = await homeOf(maker);
    if (!org) { log(`${kind}/${d.id}: belongs to no organisation and its maker is unknown: left (give it one by hand)`); return null; }
    await records.update(kind, d.id, cur => noOrg(cur) ? { domain: org, ownerOrg: org } : null);
    moved[kind] = (moved[kind] || 0) + 1;
    return org;
  };
  const assetOrg = new Map<string, string>();
  for (const s of (await records.list('sites')).filter(x => live(x) && noOrg(x))) { await give('sites', s, s.createdBy || null); }
  for (const a of (await records.list('assets')).filter(x => live(x) && noOrg(x))) {
    const org = await give('assets', a, a.createdBy || (Array.isArray(a.users) ? a.users[0] : null) || null);
    if (org) { assetOrg.set(a.id, org); }
  }
  for (const p of (await records.list('projects')).filter(x => live(x) && noOrg(x))) {
    const ofAsset = p.assetId ? assetOrg.get(p.assetId) || (await records.get('assets', p.assetId))?.ownerOrg || null : null;
    if (ofAsset) { await records.update('projects', p.id, cur => noOrg(cur) ? { domain: ofAsset, ownerOrg: ofAsset } : null); moved.projects = (moved.projects || 0) + 1; continue; }
    const owner = Object.entries<any>(p.people || {}).find(([, x]) => x?.role === 'owner')?.[0] || null;
    await give('projects', p, p.createdBy || owner);
  }
  if (Object.keys(moved).length) { log(`given an organisation: ${Object.entries(moved).map(([k, n]) => `${n} ${k}`).join(', ')}`); }
}
