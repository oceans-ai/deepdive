/**
 * Who may do what (platform blueprint, section 14): fixed permissions, granted through an organisation's functional
 * roles at a scope of the asset tree, to a person with an active membership (or, for a vendor's staff, through an
 * active engagement). The code asks for permissions only, never for role names.
 *
 * Pure functions: the grants a person holds come from identity/source.ts (stored grants); access.ts asks here. (The
 * older member roles, read as grants until every organisation was moved, were retired before 1.0: migration 0006.)
 *
 *   Scope tree   org > client (today's client records, until A3 makes them organisations) > site (a Sites
 *                record) > asset > area > unit > floc (the plant's tag tree) > inspection. A grant applies to its
 *                scope and everything below it.
 */

export const PERMISSIONS = ['view', 'contribute', 'review', 'approve', 'approve-critical', 'manage-access', 'administer'] as const;
export type Permission = typeof PERMISSIONS[number];

/** What each permission lets someone do, in the words the screens use (the "tasks" a role is made of). */
export const PERMISSION_INFO: Record<Permission, { label: string; description: string }> = {
  view: { label: 'See the data', description: 'Assets, inspections, findings, reports and their history in scope' },
  contribute: { label: 'Add and edit data', description: 'Upload captures, add observations and measurements, draft reports' },
  review: { label: 'Review and correct', description: 'Accept, correct or reject observations and AI proposals; check drafts' },
  approve: { label: 'Approve and sign', description: 'Sign reports, assessments and engineering changes (with a valid qualification)' },
  'approve-critical': { label: 'Second signature on critical items', description: 'One of the two signers on safety and regulatory items' },
  'manage-access': { label: 'Invite people and give roles', description: 'Within their own scope, and only what they hold themselves' },
  administer: { label: 'Run the organisation\'s settings', description: 'Roles, standards and the organisation\'s setup; no signing from this' },
};

export const SCOPE_KINDS = ['org', 'client', 'site', 'asset', 'area', 'unit', 'floc', 'inspection'] as const;
export type ScopeKind = typeof SCOPE_KINDS[number];
export interface ScopeRef { kind: ScopeKind; id: string; }

/** Where administer is limited to some areas of the organisation's setup (Standards Admin: 'standards'). */
export type AdminArea = 'standards' | 'roles' | 'organisation' | 'sso';

/** A functional role: an organisation's named bundle of permissions (versioned; see packs.ts). */
export interface FunctionalRole {
  id?: string;
  orgId?: string;
  key?: string;                       // the pack's key (accountable-owner, inspector, ...), kept when renamed
  name: string;
  permissions: Permission[];
  administerOnly?: AdminArea[];       // administer limited to these areas
  qualificationsFor?: Permission[];   // permissions that also need a valid qualification (checked when signing: C4)
  accountable?: boolean;              // the Accountable Owner role (14.6)
  version?: number;
}

/** A permission bundle someone holds at a scope, as the engine reads it. */
export interface Grant {
  id?: string;
  scope: ScopeRef;
  permissions: Permission[];
  administerOnly?: AdminArea[];
  qualificationsFor?: Permission[];   // of its permissions, those that also need a valid qualification (C4)
  role?: string;                      // the role's name, for messages and the record of who did what
  start?: any;
  end?: any;
  /** for a vendor's staff: the engagement it comes through (its ceiling, scopes and dates) */
  engagement?: { scopes: ScopeRef[]; ceiling: Permission[]; start?: any; end?: any; status?: string;
                 /** for 14.12: whose staff, what of the assets' history they see */
                 vendor?: string; history?: string; historyN?: number; allStaff?: boolean; blindFirstPass?: boolean; id?: string } | null;
  /** given only through an engagement's history setting (view, read-only): a history view, recorded */
  history?: boolean;
  /** the membership it rests on */
  membership?: { start?: any; end?: any; status?: string } | null;
  source: 'stored' | 'legacy';
}

const key = (s: ScopeRef) => `${s.kind}:${s.id}`;

export function time(v: any): number | null {
  if (v === null || v === undefined || v === '') { return null; }
  if (v instanceof Date) { return v.getTime(); }
  if (typeof v?.toDate === 'function') { return v.toDate().getTime(); }
  if (typeof v === 'object' && v.$time) { return Date.parse(v.$time); }
  const t = typeof v === 'number' ? v : Date.parse(String(v));
  return isNaN(t) ? null : t;
}

/** Between its start and end (an open end runs on), and not ended. */
export function current(x: { start?: any; end?: any; status?: string } | null | undefined, now = Date.now()): boolean {
  if (!x) { return true; }
  if (x.status && x.status !== 'active') { return false; }
  const s = time(x.start), e = time(x.end);
  return (s === null || s <= now) && (e === null || now < e);
}

/**
 * The permissions a grant gives at the end of `chain` (the target's scopes, from the organisation down): nothing when
 * the grant, its membership or its engagement isn't current, or its scope isn't on the chain; through an engagement,
 * only what the engagement allows and only at or below the engagement's scopes.
 */
export function given(g: Grant, chain: ScopeRef[], now = Date.now()): Permission[] {
  const keys = chain.map(key);
  const at = keys.indexOf(key(g.scope));
  if (at < 0 || !current(g, now) || !current(g.membership, now)) { return []; }
  let perms = g.permissions;
  if (g.engagement) {
    const e = g.engagement;
    if (!current(e, now)) { return []; }
    const top = Math.min(...e.scopes.map(s => keys.indexOf(key(s))).map(i => i < 0 ? Infinity : i));
    if (!(top <= at)) { return []; }               // the grant's scope must be inside the engagement's
    perms = perms.filter(p => e.ceiling.includes(p));
  }
  return perms;
}

/** Every permission held at the target. Administer counts only when it isn't limited to areas of the setup (those
 *  are in administerAreas). */
export function permissionsAt(grants: Grant[], chain: ScopeRef[], now = Date.now()): Set<Permission> {
  const out = new Set<Permission>();
  grants.forEach(g => given(g, chain, now).forEach(p => { if (!(p === 'administer' && g.administerOnly?.length)) { out.add(p); } }));
  return out;
}

/** The areas of the setup someone administers at the target only in part (a Standards Admin: standards). */
export function administerAreas(grants: Grant[], chain: ScopeRef[], now = Date.now()): AdminArea[] {
  const out = new Set<AdminArea>();
  grants.filter(g => g.administerOnly?.length && given(g, chain, now).includes('administer')).forEach(g => g.administerOnly!.forEach(a => out.add(a)));
  return Array.from(out).sort();
}

/** Whether the grants allow this permission at the target; administer can be asked for one area of the setup. */
export function allows(grants: Grant[], perm: Permission, chain: ScopeRef[], area?: AdminArea, now = Date.now()): boolean {
  return grants.some(g => {
    if (!given(g, chain, now).includes(perm)) { return false; }
    if (perm === 'administer' && g.administerOnly?.length) { return !!area && g.administerOnly.includes(area); }
    return true;
  });
}

/**
 * Whether someone may grant (or take away) a role at a scope (14.2, "no escalation"):
 *   - an Organisation Admin (administer, not limited to an area, at the organisation) may grant any of the
 *     organisation's roles anywhere in it, but never to themselves: being an admin gives no signing rights;
 *   - anyone else needs manage-access there, and every permission the role gives, there.
 * Returns why not, or null.
 */
export function whyNotGrant(granterGrants: Grant[], granterUid: string, toUid: string, role: FunctionalRole,
                            chain: ScopeRef[], now = Date.now()): string | null {
  const orgChain = chain.slice(0, 1);
  const admin = granterGrants.some(g => g.scope.kind === 'org' && !g.administerOnly?.length && given(g, orgChain, now).includes('administer'));
  if (admin) {
    return granterUid === toUid ? 'You can\'t grant roles to yourself' : null;
  }
  if (!allows(granterGrants, 'manage-access', chain, undefined, now)) { return 'You don\'t manage access here'; }
  const held = permissionsAt(granterGrants, chain, now);
  // administer limited to areas is checked area by area below; in full it must be held in full
  const missing = role.permissions.filter(p => !(p === 'administer' && role.administerOnly?.length) && !held.has(p));
  if (missing.length) { return `You can only grant what you hold yourself (not ${missing.join(', ')})`; }
  if (role.administerOnly?.length && !role.administerOnly.every(a => allows(granterGrants, 'administer', chain, a, now))) {
    return 'You can only grant what you hold yourself';
  }
  return null;
}

/** Separation of duties (14.2): the author of an item never approves it; a T3 item's two signers differ. */
export function whyNotSign(uid: string, item: { authors?: string[]; signers?: string[] }, secondSigner = false): string | null {
  if ((item.authors || []).includes(uid)) { return 'The author of an item can\'t approve it'; }
  if (secondSigner && (item.signers || []).includes(uid)) { return 'The second signature must be someone else\'s'; }
  return null;
}

/** The scopes above and including a target, from its organisation down. */
export function chainOf(t: { orgId?: string; clientId?: string | null; siteId?: string | null; assetId?: string | null; inner?: ScopeRef[];
                              inspectionId?: string | null }): ScopeRef[] {
  const c: ScopeRef[] = [];
  if (t.orgId) { c.push({ kind: 'org', id: t.orgId }); }
  if (t.clientId) { c.push({ kind: 'client', id: t.clientId }); }
  if (t.siteId) { c.push({ kind: 'site', id: t.siteId }); }
  if (t.assetId) { c.push({ kind: 'asset', id: t.assetId }); }
  (t.inner || []).forEach(s => c.push(s));              // areas, units, a FLOC (the plant's tag tree), top down
  if (t.inspectionId) { c.push({ kind: 'inspection', id: t.inspectionId }); }
  return c;
}
