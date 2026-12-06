/**
 * Who may do what, for HTTP functions and the platform API: every check asks the permission engine
 * (identity/permissions.ts: fixed permissions, granted at a scope of the asset tree; blueprint section 14).
 *
 * An organisation is checked on its stored grants alone (role_grants, with
 * their roles, memberships and engagements). Any other organisation is checked on today's records read as grants
 * (organisation roles, an asset's `users`, an inspection's `people`): the same answers as before.
 *
 * The API reads with full rights, so each route must check its caller.
 */
import { SignedIn, verifySignIn } from './sign-in';
import { AdminArea, administerAreas, allows, chainOf, current, Grant, Permission, permissionsAt, ScopeRef, time } from './identity/permissions';


export class AccessError extends Error {
  /** a code the app acts on (security.ts: mfa-required, session-expired) */
  code?: string;
  /** the help article that explains it (help/articles/<id>.md): the app's error message links it */
  help?: string;
  constructor(public status: number, message: string) { super(message); }
}

/** The help article an error points to (step 5: errors link to help): its own, else by what it is about. */
const HELP_FOR: [RegExp, string][] = [
  [/comes? with (Professional|Enterprise)|Professional and Enterprise|Enterprise:|edition/i, 'editions'],
  [/mail server|SMTP/i, 'operator-email'],
  [/Reviewing is for|Approving is for|sign its reports|author of a report|second signature|right to (review|approve)/i, 'formal-report'],
  [/daily report/i, 'daily-reports'],
  [/Lock the report|report is sealed|locked/i, 'seal-and-amend'],
  [/industry pack/i, 'admin-industry-packs'],
  [/qualification/i, 'admin-qualifications'],
  [/administrators|operators|don't have the right|You can't|Only the organisation|Only an organisation|not allowed|permission/i, 'admin-roles-permissions'],
];
export function helpFor(e: { help?: string, code?: string, message?: string }): string | null {
  if (e.help) { return e.help; }
  if (e.code === 'edition') { return 'editions'; }
  const m = String(e.message || '');
  return HELP_FOR.find(([re]) => re.test(m))?.[1] || null;
}

/** The verified caller of an HTTP request (Bearer ID token), or an AccessError(401). */
export async function callerOf(req: any): Promise<SignedIn> {
  const token = String(req.header('Authorization') || '').replace(/^Bearer /, '');
  if (!token) { throw new AccessError(401, 'Sign in first'); }
  return verifySignIn(token).catch(() => { throw new AccessError(401, 'Sign in again'); }) as any;   // a Keycloak sign-in (sign-in.ts)
}

/** Send an AccessError as JSON, anything else as a 500, logged. */
export function sendAccessError(res: any, e: any): void {
  if (e instanceof AccessError) {
    const help = e.status >= 400 && e.status !== 401 ? helpFor(e) : null;
    const x: any = e;
    res.status(e.status).json({ message: e.message, ...(e.code ? { code: e.code } : {}), ...(help ? { help } : {}),
                                ...(x.feature ? { feature: x.feature, needs: x.needs, ...(x.notInBuild ? { notInBuild: true } : {}) } : {}) });   // an edition's feature (features.ts)
    return;
  }
  // anything else is answered too: thrown from a request's handler it would go unhandled
  console.error('request failed', e?.code || '', e?.message || e);
  if (!res.headersSent) { res.status(500).json({ message: e?.message || 'The request failed' }); }
}

/** Where the records the checks need are read from: the platform API sets its store's (api/app.ts). */
export interface IdentitySource {
  org(id: string): Promise<any | null>;
  /** a person's stored grants (role_grants with uid) */
  grantsOf(uid: string): Promise<any[]>;
  /** a person's memberships (memberships with uid) */
  membershipsOf(uid: string): Promise<any[]>;
  record(kind: 'functional_roles' | 'memberships' | 'engagements' | 'assets' | 'sites' | 'projects', id: string): Promise<any | null>;
  /** the engagements an enterprise has made (engagements with enterprise) */
  engagementsOf(enterpriseId: string): Promise<any[]>;
  /** an asset's inspections (projects with assetId): the last approved ones, for history (14.12) */
  projectsOfAsset(assetId: string): Promise<any[]>;
  /** the inspections someone has revealed history on, after a blind first pass (history_reveals with uid) */
  revealsOf(uid: string): Promise<any[]>;
}
const unset = (): never => { throw new Error('No identity source: the API sets its store\'s (useIdentityFrom)'); };
const unsetSource: IdentitySource = { org: unset, grantsOf: unset, membershipsOf: unset, record: unset, engagementsOf: unset,
                                      projectsOfAsset: unset, revealsOf: unset };
let source: IdentitySource = unsetSource;
export function useIdentityFrom(s: IdentitySource): void { source = s; cache.clear(); }

/** The checks read from a store's records (the API's, the job worker's, a migration tool's: each process sets it). */
export function useStoreIdentity(store: { records: { get(kind: any, id: string): Promise<any>, list(kind: any, where?: any): Promise<any[]> } }): void {
  useIdentityFrom({
    org: id => store.records.get('organisations', id),
    grantsOf: uid => store.records.list('role_grants', { uid }),
    membershipsOf: uid => store.records.list('memberships', { uid }),
    record: (kind, id) => store.records.get(kind, id),
    engagementsOf: id => store.records.list('engagements', { enterprise: id }),
    projectsOfAsset: id => store.records.list('projects', { assetId: id }),
    revealsOf: uid => store.records.list('history_reveals', { uid }),
  });
}

// short-lived (5 s): roles and grants change, and a removed grant must stop working at once
const cache = new Map<string, Promise<any>>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (!cache.has(key)) {
    const p = load();
    cache.set(key, p);
    p.catch(() => cache.delete(key));
    setTimeout(() => cache.delete(key), 5000);
  }
  return cache.get(key)!;
}
/** Forget what was read about these (after a change through the API, so the next check sees it). */
export function forget(...keys: string[]): void { keys.forEach(k => cache.delete(k)); }

const orgOf = (orgId: any): Promise<any | null> =>
  typeof orgId === 'string' && orgId ? cached(`org:${orgId}`, () => source.org(orgId).then(o => o ? { ...o, id: orgId } : null)) : Promise.resolve(null);
/** Every organisation is on roles and grants (the older member roles were retired before 1.0: migration 0006). Kept
 *  for the callers that still ask: an organisation that exists is on grants. */
export const usesGrants = (org: any) => !!org;
/** Whether the organisation is on grants: whether it exists (read at most 5 s ago). */
export const onGrants = async (orgId: any): Promise<boolean> => usesGrants(await orgOf(orgId));

/** A person's stored grants as the engine reads them: with their role's permissions, membership and engagement. */
export function storedGrants(uid: string): Promise<Grant[]> {
  return cached(`grants:${uid}`, async () => {
    const rows = await source.grantsOf(uid);
    const out: Grant[] = [];
    for (const r of rows) {
      if (r.pending) { continue; }      // a vendor's staff member waiting for the enterprise's approval (engagements.ts)
      const [role, membership, engagement] = await Promise.all([
        r.roleId ? cached(`role:${r.roleId}`, () => source.record('functional_roles', r.roleId)) : null,
        r.membershipId ? cached(`membership:${r.membershipId}`, () => source.record('memberships', r.membershipId)) : null,
        r.engagementId ? cached(`engagement:${r.engagementId}`, () => source.record('engagements', r.engagementId)) : null,
      ]);
      if (!role || !membership || (r.engagementId && !engagement)) { continue; }   // dangling: gives nothing
      out.push({
        id: r.id, scope: r.scope, permissions: role.permissions || [], administerOnly: role.administerOnly, qualificationsFor: role.qualificationsFor || [], role: role.name,
        start: r.start, end: r.end, membership: { start: membership.start, end: membership.end, status: membership.status || 'active' },
        engagement: engagement ? { scopes: engagement.scopes || [], ceiling: engagement.ceiling || [], start: engagement.start, end: engagement.end,
                                   status: engagement.status || 'active', vendor: engagement.vendor, history: engagement.history,
                                   historyN: engagement.historyN, allStaff: !!engagement.allStaff, blindFirstPass: !!engagement.blindFirstPass, id: engagement.id } : null,
        source: 'stored',
      });
    }
    return out;
  });
}

/** The organisation that owns a record: its owner (ownerOrg), else its workspace (domain). */
export const ownerOf = (r: any): string | null => r ? (r.ownerOrg || r.domain || null) : null;

/** What a check is about: an organisation, or a record in one (a site, an asset, an inspection). */
export interface Target { orgId?: string | null; site?: any; asset?: any; project?: any; clientId?: string | null; inner?: ScopeRef[]; }

/** The target's scopes and the grants that count towards it. */
export async function resolve(uid: string, t: Target): Promise<{ chain: ScopeRef[]; grants: Grant[]; org: any }> {
  // the organisation that owns the record (ownerOrg: a client's records, owned by its enterprise, worked on in the
  // vendor's workspace, domain), else its workspace
  const orgId = t.orgId || ownerOf(t.site) || ownerOf(t.asset) || ownerOf(t.project) || null;
  const org = await orgOf(orgId);
  const assetId = t.asset?.id || t.project?.assetId || null;
  // the site above an asset
  let siteId = t.site?.id || t.asset?.siteId || null;
  if (org && !siteId && assetId && !t.asset) {
    siteId = (await cached(`asset:${assetId}`, () => source.record('assets', assetId)))?.siteId || null;
  }
  const chain = chainOf({
    orgId: orgId || undefined,
    clientId: null,
    siteId,
    assetId,
    inner: t.inner,
    inspectionId: t.project?.id || null,
  });
  // a record of no organisation: nobody's (work is always in an organisation: migration 0006 gave them one)
  let grants = org ? await storedGrants(uid) : [];
  // an engagement for all the vendor's staff: each reaches the enterprise with their own organisation-wide
  // permissions at the vendor, within the engagement's ceiling and scopes (joiners and leavers follow by themselves)
  if (org && orgId) {
    const engs = (await cached(`engagements:${orgId}`, () => source.engagementsOf(orgId)))
      .filter((e: any) => e.allStaff && current({ start: e.start, end: e.end, status: e.status || 'active' }));
    for (const e of engs) {
      const vendorGrants = grants.filter(g => g.scope.kind === 'org' && g.scope.id === e.vendor);
      const atVendor = permissionsAt(vendorGrants, [{ kind: 'org', id: e.vendor }]);
      const perms = Array.from(atVendor).filter(p => (e.ceiling || []).includes(p));
      // a permission needs a qualification when every role giving it at the vendor says so
      const qualificationsFor = perms.filter(p => vendorGrants.filter(g => g.permissions.includes(p)).every(g => (g.qualificationsFor || []).includes(p)));
      if (perms.length) {
        // at each of the engagement's scopes (the whole organisation, or the sites and assets it names)
        const scopes: ScopeRef[] = (e.scopes || []).length ? e.scopes : [{ kind: 'org', id: orgId }];
        grants = [...grants, ...scopes.map(scope => ({ scope, permissions: perms, qualificationsFor, role: 'Staff of an engaged vendor', source: 'stored' as const,
                               engagement: { scopes: e.scopes || [], ceiling: e.ceiling || [], start: e.start, end: e.end, status: e.status || 'active',
                                             vendor: e.vendor, history: e.history, historyN: e.historyN, allStaff: true, blindFirstPass: !!e.blindFirstPass, id: e.id } }))];
      }
    }
  }
  // a managed organisation (an enterprise its vendor set up, until it claims it): the vendor's administrators act
  // for it, administering it and managing access in it
  if (org?.managedBy && allows(grants, 'administer', [{ kind: 'org', id: org.managedBy }])) {
    grants = [...grants, { scope: { kind: 'org', id: orgId! }, permissions: ['administer', 'manage-access'], role: 'Acting for a managed organisation', source: 'stored' }];
  }
  if (org && t.project) { grants = await withHistory(grants, t.project, uid); }
  return { chain, grants, org };
}

/**
 * What an engaged vendor's staff may see of an inspection that isn't theirs (blueprint 14.12). A grant through an
 * engagement, above the inspection itself (being on its team always counts), gives: everything, for the vendor's own
 * work (its workspace's inspections, or one it performed); otherwise by the engagement's history setting, view only:
 * none; approved_full (approved inspections); approved_last_n (the asset's last N approved). Approved: its report
 * frozen (approvedAt). An engagement of all a vendor's staff (the move, a vendor's new clients) defaults to full.
 */
async function withHistory(grants: Grant[], p: any, uid: string): Promise<Grant[]> {
  const out: Grant[] = [];
  for (const g of grants) {
    const e = g.engagement;
    if (!e || g.scope.kind === 'inspection' || (e.vendor && (p.domain === e.vendor || p.performedBy === e.vendor))) { out.push(g); continue; }
    const rule = e.history || (e.allStaff ? 'approved_full' : 'approved_last_n');
    let seen = false;
    if (rule !== 'none' && p.approvedAt) {
      if (rule === 'approved_full') { seen = true; } else if (p.assetId) {
        const all = await cached(`asset-projects:${p.assetId}`, () => source.projectsOfAsset(p.assetId));
        const last = all.filter((x: any) => x.approvedAt && !x.deleted)
          .sort((a: any, b: any) => (time(b.inspectionDate) || time(b.approvedAt) || 0) - (time(a.inspectionDate) || time(a.approvedAt) || 0))
          .slice(0, Math.max(1, e.historyN || 3)).map((x: any) => x.id);
        seen = last.includes(p.id);
      }
    }
    // the blind first pass: hidden while they work on another inspection of the asset they haven't compared yet
    if (seen && e.blindFirstPass && p.assetId && await blindOnAsset(uid, p.assetId, p.id)) { seen = false; }
    if (seen && g.permissions.includes('view')) { out.push({ ...g, permissions: ['view'], history: true }); }
  }
  return out;
}

/** Someone working (on the team) on an unapproved inspection of the asset, other than `except`, they haven't revealed
 *  history on: earlier inspections stay hidden from them until they do (the blind first pass, blueprint 14.12). */
async function blindOnAsset(uid: string, assetId: string, except: string): Promise<boolean> {
  const teamOn = (await storedGrants(uid)).filter(g => g.scope.kind === 'inspection' && g.scope.id !== except).map(g => g.scope.id);
  if (!teamOn.length) { return false; }
  const reveals = await cached(`reveals:${uid}`, () => source.revealsOf(uid));
  for (const id of Array.from(new Set(teamOn))) {
    const pr = await cached(`project:${id}`, () => source.record('projects', id));
    if (pr && pr.assetId === assetId && !pr.approvedAt && !reveals.some((r: any) => r.projectId === id)) { return true; }
  }
  return false;
}

/** Whether someone works blind on this inspection now: through an engagement with the blind first pass, the
 *  inspection not approved and history not yet revealed on it (a finding they make now is made blind). */
export async function blindNow(uid: string, project: any): Promise<boolean> {
  if (!project || project.approvedAt) { return false; }
  const { grants } = await resolve(uid, { project });
  if (!grants.some(g => g.engagement?.blindFirstPass)) { return false; }
  const reveals = await cached(`reveals:${uid}`, () => source.revealsOf(uid));
  return !reveals.some((r: any) => r.projectId === project.id);
}

/** Whether someone holds the permission at the organisation through their own membership there: not acting for it
 *  (a managed organisation's vendor administrators), not through an engagement (claim.ts: its own administrator). */
export async function allowsOwn(uid: string, orgId: string, perm: Permission): Promise<boolean> {
  const own = (await storedGrants(uid)).filter(g => !g.engagement && g.scope.kind === 'org' && g.scope.id === orgId && !g.administerOnly?.length);
  return allows(own, perm, [{ kind: 'org', id: orgId }]) && !!(await membershipIn(orgId, uid));
}

/** Whether someone sees an inspection only through an engagement's history setting (a history view, recorded). */
export async function historyView(uid: string, project: any): Promise<boolean> {
  const { chain, grants } = await resolve(uid, { project });
  const seeing = grants.filter(g => g.permissions.includes('view') && allows([g], 'view', chain));
  return seeing.length > 0 && seeing.every(g => g.history);
}

/** Whether the person holds the permission at the target (administer can be asked for one area of the setup). */
export async function can(uid: string, perm: Permission, t: Target, area?: AdminArea): Promise<boolean> {
  if (!uid) { return false; }
  const { chain, grants } = await resolve(uid, t);
  return allows(grants, perm, chain, area);
}

/** Every permission the person holds at the target (administer: only when not limited to areas). */
export async function permissionsFor(uid: string, t: Target): Promise<Permission[]> {
  const { chain, grants } = await resolve(uid, t);
  return Array.from(permissionsAt(grants, chain));
}

/** The areas of the setup the person administers at the target in part (a Standards Admin: standards). */
export async function adminAreasFor(uid: string, t: Target): Promise<AdminArea[]> {
  const { chain, grants } = await resolve(uid, t);
  return administerAreas(grants, chain);
}

/** A person's active membership in the organisation (moved organisations), or null. */
export async function membershipIn(orgId: string, uid: string): Promise<any | null> {
  const all = await cached(`memberships:${uid}`, () => source.membershipsOf(uid));
  return all.find((m: any) => m.orgId === orgId && current({ start: m.start, end: m.end, status: m.status || 'active' })) || null;
}

export async function canReadAsset(asset: any, uid: string): Promise<boolean> {
  return !!asset && can(uid, 'view', { asset });
}

export async function canEditAsset(asset: any, uid: string): Promise<boolean> {
  return !!asset && can(uid, 'contribute', { asset });
}

export async function canReadProject(project: any, uid: string): Promise<boolean> {
  return !!project && can(uid, 'view', { project });
}

export async function canEditProject(project: any, uid: string): Promise<boolean> {
  return !!project && can(uid, 'contribute', { project });
}

/** The caller's role in the organisation as today's screens name it (admin, engineer or viewer, from their
 *  permissions), or null. Kept for the places that still show or follow those names; checks ask can(). */
export async function roleIn(orgId: any, uid: string): Promise<string | null> {
  const m = await membershipIn(orgId, uid);
  if (!m || m.type === 'guest') { return null; }
  const p = await permissionsFor(uid, { orgId });
  return p.includes('administer') ? 'admin' : p.includes('contribute') ? 'engineer' : 'viewer';
}

/** The organisation's own people: its members (not guests). */
export async function isStaffIn(orgId: any, uid: string): Promise<boolean> {
  if (!(await orgOf(orgId))) { return false; }
  const m = await membershipIn(orgId, uid);
  return !!m && m.type !== 'guest';                // a guest is a member for their grants only
}

/** People who may change the organisation's own records (equipment, templates, new assets): contribute there. */
export async function canEditInOrg(orgId: any, uid: string): Promise<boolean> {
  return !!orgId && can(uid, 'contribute', { orgId });
}

/** The administrators of the organisation that owns the record (today: owners and admins). */
export async function isManagerOf(record: any, uid: string): Promise<boolean> {
  const orgId = ownerOf(record);
  return !!orgId && can(uid, 'administer', { orgId });
}

/** The installation's operators (the operators table), never a fixed account (security review T11). */
export async function requirePlatformAdmin(uid: string): Promise<void> {
  const { envDb } = require('./environment/env-db');
  const db = await envDb();
  const ok = !!uid && (await db.query(`select 1 from records where kind = 'operators' and id = $1`, [uid])).rows.length > 0;
  if (!ok) { throw new AccessError(403, 'Only this installation\'s operators'); }
}
