/**
 * Moving an organisation from the older member roles to grants (platform plan, identity A3; blueprint section 14).
 *
 *  - The organisation (the workspace: its standards, templates, equipment, licence and counters stay its own) goes on
 *    grants: its staff become members (owner, admin: Organisation Admin and Inspector; engineer: Inspector; viewer:
 *    Viewer; standards reviewers also Standards Admin).
 *  - Each of its clients becomes an enterprise organisation, managed by it until the client claims it, and the
 *    OWNER (ownerOrg) of the client's sites, assets, campaigns and inspections, which stay in the workspace
 *    (domain). An engagement for all the workspace's staff gives them their access to it (their own
 *    organisation-wide roles, within its ceiling); the client's users become its members (Viewer). The workspace's
 *    own records get it as owner, written out, so every record on grants names its owner.
 *  - Inspection teams become grants on the inspection (owner: Inspection Lead; editor, project manager: Inspection
 *    Editor; approver: Inspection Approver; reviewer: Inspector; viewer: Viewer; project member: Technician), and an
 *    asset's listed users grants on the asset (Technician): for the owner's members directly, for the workspace's
 *    staff through the engagement, for anyone else through a guest membership of the owner (a guest is a member for
 *    those grants only, not the organisation's staff).
 *
 * Today's fields (roles, clientAccess, users, people) are left as they are, for the screens that still show them;
 * the checks no longer read them. Pending invitations are left to the invitations step (B2). Safe to run again:
 * every record it makes has an id of its own making and is made once.
 */
import { Doc, Store } from '../api/store';
import { allRoles, engagementIdOf, enterpriseIdOf, projectOrg, roleIdOf, STAFF_CEILING } from './teams';

const TEAM_ROLE: Record<string, string> = {
  owner: 'inspection-lead', editor: 'inspection-editor', 'project manager': 'inspection-editor', approver: 'inspection-approver',
  reviewer: 'inspector', viewer: 'viewer', 'project member': 'technician',
};
const ORG_ROLE: Record<string, string[]> = { owner: ['org-admin', 'inspector'], admin: ['org-admin', 'inspector'], engineer: ['inspector'], viewer: ['viewer'] };

export interface MoveReport {
  orgId: string;
  applied: boolean;
  kind: 'vendor' | 'enterprise';
  made: Record<string, number>;          // records made, by kind (or that would be, on a dry run)
  owned: Record<string, number>;         // sites, assets, campaigns, inspections given an owner
  enterprises: { id: string; name: string; client: string }[];
  guests: { uid: string; orgId: string; why: string }[];
  notes: string[];
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9._@-]/g, '_').slice(0, 200);

export async function moveToGrants(store: Store, orgId: string, opts: { apply: boolean; now?: Date }): Promise<MoveReport> {
  const db = store.records, now = opts.now || new Date();
  const org = await db.get('organisations', orgId);
  if (!org) { throw new Error(`No organisation ${orgId}`); }
  if (org.accessModel === 'grants') { throw new Error(`${orgId} is on grants already`); }
  const clients = await db.list('assets-company', { domain: orgId });
  const report: MoveReport = { orgId, applied: opts.apply, kind: clients.length ? 'vendor' : 'enterprise', made: {}, owned: {}, enterprises: [], guests: [], notes: [] };
  const writes: (() => Promise<any>)[] = [];
  const seen = new Set<string>();

  /** A record made once, with an id of our making (counted; written only when applying). */
  const make = (kind: any, id: string, data: any) => {
    const key = `${kind}/${id}`;
    if (seen.has(key)) { return; }
    seen.add(key);
    writes.push(async () => { if (!(await db.get(kind, id))) { await db.create(kind, id, data); report.made[kind] = (report.made[kind] || 0) + 1; } });
    if (!opts.apply) { report.made[kind] = (report.made[kind] || 0) + 1; }
  };
  const roleId = roleIdOf;
  const rolesFor = (org2: string) => {
    for (const r of allRoles()) {
      make('functional_roles', roleId(org2, r.key!), { ...r, orgId: org2, version: 1, pack: 'generic', migrated: true, createdAt: now });
    }
  };
  const membershipId = (org2: string, uid: string) => safe(`${org2}--${uid}`);
  const member = (org2: string, uid: string, type: 'employee' | 'guest', why?: string) => {
    if (type === 'guest' && !seen.has(`memberships/${membershipId(org2, uid)}`)) { report.guests.push({ uid, orgId: org2, why: why || '' }); }
    make('memberships', membershipId(org2, uid), { uid, orgId: org2, type, status: 'active', start: now, end: null, migrated: true, createdAt: now });
    return membershipId(org2, uid);
  };
  const grant = (org2: string, uid: string, roleKey: string, scope: { kind: string; id: string }, membership: string, engagementId?: string) =>
    make('role_grants', safe(`${org2}--${uid}--${roleKey}--${scope.kind}-${scope.id}`), {
      uid, orgId: org2, membershipId: membership, roleId: roleId(org2, roleKey), scope, start: now, end: null,
      engagementId: engagementId || null, grantedBy: 'migration', migrated: true, createdAt: now,
    });

  // ---- the workspace and its staff
  rolesFor(orgId);
  const roles: Record<string, string> = org.roles || {};
  const staff = Object.keys(roles).filter(u => ORG_ROLE[roles[u]]);
  for (const u of staff) {
    const m = member(orgId, u, 'employee');
    ORG_ROLE[roles[u]].forEach(k => grant(orgId, u, k, { kind: 'org', id: orgId }, m));
  }
  (org.standardsReviewers || []).filter((u: string) => staff.includes(u))
    .forEach((u: string) => grant(orgId, u, 'standards-admin', { kind: 'org', id: orgId }, membershipId(orgId, u)));
  Object.keys(roles).filter(u => !ORG_ROLE[roles[u]] && roles[u] !== 'client')
    .forEach(u => report.notes.push(`${u}: organisation role "${roles[u]}" isn't one of today's; left without a grant`));

  // ---- each client: an enterprise, owner of the client's records
  const ownerOf = new Map<string, string>();       // asset id -> owner org
  const engagementOf = new Map<string, string>();  // owner org -> engagement id
  for (const c of clients) {
    const ent = enterpriseIdOf(c.id);
    if (await db.get('organisations', ent)) {
      const existing = await db.get('organisations', ent);
      if (existing?.migratedFrom?.client !== c.id) { throw new Error(`An organisation ${ent} exists already: can't make client ${c.id} one`); }
    }
    const name = c.companyName || c.name || c.id;
    report.enterprises.push({ id: ent, name, client: c.id });
    make('organisations', ent, { name, kind: 'enterprise', managedBy: orgId, accessModel: 'grants', migratedFrom: { vendor: orgId, client: c.id },
                                 memberIds: [], roles: {}, createdAt: now });
    rolesFor(ent);
    // all the vendor's staff reach it with their own organisation-wide roles, within the ceiling
    const eng = engagementIdOf(ent, orgId);
    engagementOf.set(ent, eng);
    make('engagements', eng, { enterprise: ent, vendor: orgId, scopes: [{ kind: 'org', id: ent }], ceiling: STAFF_CEILING, allStaff: true, history: 'approved_full',
                               start: now, end: null, status: 'active', rosterApproval: false, migrated: true, createdAt: now });
    Object.keys(roles).filter(u => roles[u] === 'client' && (org.clientAccess?.[u] || []).includes(c.id))
      .forEach(u => grant(ent, u, 'viewer', { kind: 'org', id: ent }, member(ent, u, 'employee')));
    writes.push(() => db.update('assets-company', c.id, () => ({ enterpriseId: ent })));
  }
  Object.keys(roles).filter(u => roles[u] === 'client' && !(org.clientAccess?.[u] || []).length)
    .forEach(u => report.notes.push(`${u}: a client user with no clients; left without access`));

  // ---- ownership: sites, assets, campaigns, inspections of a client
  const entOf = (clientId: any) => clientId && clients.some(c => c.id === clientId) ? enterpriseIdOf(clientId) : null;
  // every record gets its owner written: a client's enterprise, else the workspace itself
  const own = (kind: any, rec: Doc, ent: string | null) => {
    ent = ent || orgId;
    if (rec.ownerOrg === ent) { return; }
    report.owned[kind] = (report.owned[kind] || 0) + 1;
    writes.push(() => db.update(kind, rec.id, () => ({ ownerOrg: ent })));
  };
  for (const s of await db.list('sites', { domain: orgId })) { own('sites', s, entOf(s.clientId)); }
  const assets = await db.list('assets', { domain: orgId });
  for (const a of assets) {
    const ent = entOf(a.companyId);
    ownerOf.set(a.id, ent || orgId);
    own('assets', a, ent);
  }
  for (const c of await db.list('campaign', { domain: orgId })) { own('campaign', c, entOf(c.companyId)); }
  const projects = await db.list('projects', { domain: orgId });
  for (const p of projects) {
    const ent = entOf(p.companyId) || (p.assetId && ownerOf.get(p.assetId) !== orgId ? ownerOf.get(p.assetId)! : null);
    own('projects', p, ent);
  }

  // ---- people on one asset or inspection: grants there
  const reach = (owner: string, uid: string, where: string): { membership: string; engagement?: string } => {
    if (owner === orgId) {
      return staff.includes(uid) ? { membership: membershipId(orgId, uid) } : { membership: member(orgId, uid, 'guest', where) };
    }
    if (Object.keys(roles).some(u => u === uid && roles[u] === 'client' && (org.clientAccess?.[u] || []).some((c: string) => safe(c) === owner))) {
      return { membership: membershipId(owner, uid) };
    }
    if (staff.includes(uid)) { return { membership: membershipId(orgId, uid), engagement: engagementOf.get(owner) }; }
    return { membership: member(owner, uid, 'guest', where) };
  };
  for (const a of assets) {
    const owner = ownerOf.get(a.id)!;
    for (const u of Array.from(new Set<string>(a.users || [])).filter(Boolean)) {
      const r = reach(owner, u, `listed on asset ${a.id}`);
      grant(owner, u, 'technician', { kind: 'asset', id: a.id }, r.membership, r.engagement);
    }
  }
  for (const p of projects) {
    const owner = (p.assetId && ownerOf.get(p.assetId)) || entOf(p.companyId) || orgId;
    for (const [u, who] of Object.entries<any>(p.people || {})) {
      const key = TEAM_ROLE[who?.role];
      if (!key) { if (who?.role) { report.notes.push(`${u} on inspection ${p.id}: team role "${who.role}" isn't one of today's; left without a grant`); } continue; }
      const r = reach(owner, u, `on inspection ${p.id}'s team`);
      grant(owner, u, key, { kind: 'inspection', id: p.id }, r.membership, r.engagement);
    }
  }

  // ---- last: the workspace on grants (its checks switch over once everything above is in place)
  writes.push(() => db.update('organisations', orgId, () => ({ accessModel: 'grants', kind: report.kind, movedToGrantsAt: now })));
  // the fields today's screens show (members, roles), written from the grants
  writes.push(() => projectOrg(store, orgId));
  report.enterprises.forEach(e => writes.push(() => projectOrg(store, e.id)));
  if (opts.apply) { for (const w of writes) { await w(); } }
  return report;
}
