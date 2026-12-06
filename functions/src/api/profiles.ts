/**
 * An organisation's asset class profiles and the decisions on what inspection teams propose, through the API instead
 * of the browser's database SDK. For those who keep the
 * organisation's standards: its owners and admins, and engineers it names as standards reviewers (managesStandards
 * in the rules).
 *
 *   POST /v1/orgs/:orgId/profiles      { profile, previousVersion, changeNote?, basedOn?, proposal?: { id, classKey, note? } }
 *                                      a new version of a profile (asset_profiles/{orgId}__{key}__v{n}); the version
 *                                      it replaces is marked superseded and a proposal it settles accepted, in one
 *                                      write. previousVersion is the version the change was made to (null for a new
 *                                      profile): when another has been saved since, 409. { version }
 *   POST /v1/profiles/:id/policy       { policy: open | proposals | locked }   on the current version
 *   POST /v1/profiles/:id/scope        { scope: { kind: org | client | site, id? }, replace? }   which assets it is for
 *                                      (profile-scope.ts: the organisation's, a client's, a site's); on the current version
 *   POST /v1/profiles/:id/active       { active: boolean, replace? }   switched off (inactive), or on again
 * One active profile per kind of asset at each level: a save, scope or switch that would make two is refused (409,
 * with clashes) unless replace: true, which makes the others inactive.
 *   POST /v1/proposals/:id/decide      { status: rejected | merged, note?, classKey? }   the profile doesn't change
 *   POST /v1/orgs/:orgId/adopt-classes { items: [{ projectId, tagId }], classKey }   classes kept to inspections now
 *                                      count under the standard's class
 */
import { Router } from 'express';
import { AccessError, roleIn, can } from '../access';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';
import { nameOf } from './guards';
import { clashes, Scope, scopeOf } from '../profile-scope';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const text = (v: any, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const POLICIES = ['open', 'proposals', 'locked'];
const CONTENT = ['key', 'title', 'industry', 'assetClasses', 'summary', 'components', 'severityScale', 'defectClasses', 'references', 'report',
                 'thermal', 'retentionYears', 'note', 'levelMap', 'inspectionTypes', 'schedule', 'limits'];

/** Throws unless the caller keeps the organisation's standards. */
export async function keepsStandards(store: Store, orgId: any, uid: string): Promise<Doc> {
  if (!okId(orgId)) { throw bad('Which organisation'); }
  const org = await store.records.get('organisations', orgId);
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  // its administrators (a Standards Admin: administer for standards only), or an engineer named a standards reviewer
  const reviewer = (org.standardsReviewers || []).includes(uid) && (await roleIn(orgId, uid)) === 'engineer';
  if (!(reviewer || await can(uid, 'administer', { orgId }, 'standards'))) {
    throw new AccessError(403, 'Only your standards reviewers change the organisation\'s profiles');
  }
  return org;
}

const policyOf = (p: any) => p?.changePolicy || (p?.locked ? 'locked' : 'open');
const decision = (uid: string, status: string, note: any, extra: any = {}) =>
  ({ status, decidedBy: uid, decidedAt: new Date(), decisionNote: text(note, 2000), ...extra });

/**
 * A thermal rule set from a template of a standard (its values not supplied, e.g. IEC TS 62446-3): the organisation's
 * declaration that it holds a licensed copy, and of which edition. Who made it and when are set here, kept while the
 * edition stays the same; a declaration not made is cleared.
 */
async function stampDeclaration(store: Store, content: any, previous: any, uid: string, orgId: string): Promise<void> {
  const rs = content?.thermal?.pv?.ruleSet;
  if (!rs || typeof rs !== 'object') { return; }
  if (/-template$/.test(String(rs.key || ''))) { rs.template = true; }
  const d = rs.declaration, edition = text(d?.edition, 160).trim();
  if (!(d?.holdsLicence === true && edition)) { rs.declaration = null; return; }
  const prev = previous?.thermal?.pv?.ruleSet?.declaration;
  if (prev?.holdsLicence && prev.edition === edition && prev.by) { rs.declaration = { ...prev }; return; }
  const [who, org] = await Promise.all([store.records.get('users', uid).catch(() => null), store.records.get('organisations', orgId).catch(() => null)]);
  rs.declaration = { holdsLicence: true, edition, by: uid, byName: nameOf(who) || null, at: new Date().toISOString(), org: org?.name || orgId };
}

export async function saveVersion(store: Store, uid: string, orgId: string, body: any) {
  await keepsStandards(store, orgId, uid);
  const b = fromWire(body || {});
  const p = b.profile;
  if (!p || typeof p !== 'object') { throw bad('profile is missing'); }
  if (!/^[a-z0-9-]{2,60}$/.test(String(p.key || ''))) { throw bad('profile key: lower-case letters, digits and dashes'); }
  if (!text(p.title).trim()) { throw bad('A profile has a title'); }
  const classes: any[] = Array.isArray(p.defectClasses) ? p.defectClasses : [];
  if (new Set(classes.map(c => c?.key)).size !== classes.length) { throw bad('Defect class keys repeat'); }
  const content: any = {};
  CONTENT.forEach(k => content[k] = p[k] ?? null);
  if (JSON.stringify(content).length > 900000) { throw bad('The profile is too big'); }
  const basedOn = b.basedOn && typeof b.basedOn === 'object' ? { key: text(b.basedOn.key, 60), version: Number(b.basedOn.version) || 0 } : null;
  const proposal = b.proposal && okId(b.proposal.id) ? b.proposal : null;
  if (proposal) {
    const pr = await store.records.get('profile_proposals', proposal.id);
    if (!pr || pr.domain !== orgId) { throw new AccessError(404, 'No such proposal'); }
    if (pr.status !== 'open') { throw new AccessError(409, 'The proposal has been decided already'); }
  }
  const versions = await store.records.list('asset_profiles', { domain: orgId, key: p.key });
  const latest = versions.sort((x, y) => (y.version || 0) - (x.version || 0))[0] || null;
  if ((latest?.version ?? null) !== (b.previousVersion ?? null)) {
    throw new AccessError(409, `Someone saved version ${latest?.version} of this profile meanwhile: reload and make the change again`);
  }
  const previous = latest;
  const version = (latest?.version || 0) + 1;
  // its level: as asked, else as the version before (the organisation's by default); one active per kind there
  const scope = b.scope ? await checkedScope(store, orgId, b.scope) : scopeOf(previous);
  const all = await store.records.list('asset_profiles', { domain: orgId });
  const other = clashes(all, p.key, Array.isArray(content.assetClasses) ? content.assetClasses : [], scope);
  if (other.length && !b.replace) { throw clashError(other, scope); }
  const sameBase = previous?.basedOn && basedOn && previous.basedOn.version === basedOn.version;
  const subVersion = sameBase ? (previous.subVersion ?? previous.version - 1) + 1 : 0;
  await stampDeclaration(store, content, previous, uid, orgId);
  const id = `${orgId}__${p.key}__v${version}`;
  await store.records.transaction(async tx => {
    if (await tx.get('asset_profiles', id)) { throw new AccessError(409, 'That version exists already'); }
    const prop = proposal ? await tx.get('profile_proposals', proposal.id) : null;
    if (proposal && prop?.status !== 'open') { throw new AccessError(409, 'The proposal has been decided already'); }
    tx.set('asset_profiles', id, {
      ...JSON.parse(JSON.stringify(content)), version, subVersion, domain: orgId, status: 'active', basedOn, scope,
      locked: policyOf(previous) === 'locked', changePolicy: previous ? policyOf(previous) : 'open', changeNote: text(b.changeNote, 2000),
      createdBy: uid, createdAt: new Date() });
    if (previous && previous.status === 'active') { tx.update('asset_profiles', previous.id, { status: 'superseded', supersededAt: new Date() }); }
    other.forEach(o => tx.update('asset_profiles', o.id, { status: 'inactive', replacedBy: { key: p.key, version }, inactiveAt: new Date(), inactiveBy: uid }));
    if (proposal) {
      tx.update('profile_proposals', proposal.id, decision(uid, 'accepted', proposal.note, { resultVersion: version, resultClassKey: text(proposal.classKey, 200) || null }));
    }
  });
  return { version, id };
}

/** A scope checked: a client or site of the organisation, named. */
async function checkedScope(store: Store, orgId: string, s: any): Promise<Scope> {
  const kind = s?.kind;
  if (kind === 'org' || !kind) { return { kind: 'org' }; }
  if (kind !== 'client' && kind !== 'site') { throw bad('scope.kind: org, client or site'); }
  const id = okId(s.id) ? s.id : null;
  const rec = id ? await store.records.get(kind === 'client' ? 'assets-company' : 'sites', id) : null;
  if (!rec || rec.deleted || (rec.domain && rec.domain !== orgId)) { throw bad(`scope.id: one of the organisation's ${kind === 'client' ? 'clients' : 'sites'}`); }
  return { kind, id, name: rec.name || rec.companyName || rec.siteName || null };
}

function clashError(other: any[], scope: Scope): AccessError {
  const where = scope.kind === 'org' ? 'for all assets' : `for ${scope.name || 'that ' + scope.kind}`;
  const e: any = new AccessError(409, `${other.map(o => o.title).join(', ')} already ${other.length === 1 ? 'is' : 'are'} the profile ${where} for these kinds of asset: replace ${other.length === 1 ? 'it' : 'them'}?`);
  e.code = 'profile-clash';
  return e;
}

/** Which assets a profile is for (its current version), one active per kind at that level. */
export async function setScope(store: Store, uid: string, id: string, b: any) {
  const p = okId(id) ? await store.records.get('asset_profiles', id) : null;
  if (!p) { throw new AccessError(404, 'No such profile'); }
  await keepsStandards(store, p.domain, uid);
  if (p.status !== 'active' && p.status !== 'inactive') { throw new AccessError(409, 'Only the current version\'s scope is set'); }
  const scope = await checkedScope(store, p.domain, b?.scope);
  const other = p.status === 'active' ? clashes(await store.records.list('asset_profiles', { domain: p.domain }), p.key, p.assetClasses || [], scope) : [];
  if (other.length && !b?.replace) { throw clashError(other, scope); }
  await store.records.transaction(async tx => {
    tx.update('asset_profiles', id, { scope, scopedBy: uid, scopedAt: new Date() });
    other.forEach(o => tx.update('asset_profiles', o.id, { status: 'inactive', replacedBy: { key: p.key, version: p.version }, inactiveAt: new Date(), inactiveBy: uid }));
  });
  return { ok: true, scope, replaced: other.map(o => o.title) };
}

/** A profile switched off (inactive: no asset takes it) or on again (refused, or replacing, where another is active). */
export async function setActive(store: Store, uid: string, id: string, b: any) {
  const p = okId(id) ? await store.records.get('asset_profiles', id) : null;
  if (!p) { throw new AccessError(404, 'No such profile'); }
  await keepsStandards(store, p.domain, uid);
  if (p.status !== 'active' && p.status !== 'inactive') { throw new AccessError(409, 'Only the current version is switched on or off'); }
  const on = b?.active === true;
  const other = on ? clashes(await store.records.list('asset_profiles', { domain: p.domain }), p.key, p.assetClasses || [], scopeOf(p)) : [];
  if (other.length && !b?.replace) { throw clashError(other, scopeOf(p)); }
  await store.records.transaction(async tx => {
    tx.update('asset_profiles', id, on ? { status: 'active', inactiveAt: null, replacedBy: null } : { status: 'inactive', inactiveAt: new Date(), inactiveBy: uid });
    other.forEach(o => tx.update('asset_profiles', o.id, { status: 'inactive', replacedBy: { key: p.key, version: p.version }, inactiveAt: new Date(), inactiveBy: uid }));
  });
  return { ok: true, active: on };
}

export async function setPolicy(store: Store, uid: string, id: string, b: any) {
  const p = okId(id) ? await store.records.get('asset_profiles', id) : null;
  if (!p) { throw new AccessError(404, 'No such profile'); }
  await keepsStandards(store, p.domain, uid);
  if (p.status !== 'active') { throw new AccessError(409, 'Only the current version\'s policy is set'); }
  if (!POLICIES.includes(b?.policy)) { throw bad(`policy: ${POLICIES.join(', ')}`); }
  await store.records.update('asset_profiles', id, () => ({ changePolicy: b.policy, locked: b.policy === 'locked', lockedBy: uid, lockedAt: new Date() }));
  return { ok: true };
}

export async function decide(store: Store, uid: string, id: string, b: any) {
  const pr = okId(id) ? await store.records.get('profile_proposals', id) : null;
  if (!pr) { throw new AccessError(404, 'No such proposal'); }
  await keepsStandards(store, pr.domain, uid);
  if (!['rejected', 'merged'].includes(b?.status)) { throw bad('status: rejected or merged (accepting makes a new version)'); }
  const classKey = b.classKey ? text(b.classKey, 200) : null;
  if (b.status === 'merged' && !classKey) { throw bad('Merged into which class (classKey)'); }
  await store.records.update('profile_proposals', id, cur => {
    if (cur.status !== 'open') { throw new AccessError(409, 'The proposal has been decided already'); }
    return decision(uid, b.status, b.note, b.status === 'merged' ? { mergedInto: classKey } : { rollsUpTo: classKey });
  });
  return { ok: true };
}

export async function adoptClasses(store: Store, uid: string, orgId: string, b: any) {
  await keepsStandards(store, orgId, uid);
  const classKey = text(b?.classKey, 200);
  if (!classKey) { throw bad('Which standard class (classKey)'); }
  const items: any[] = Array.isArray(b?.items) ? b.items : [];
  if (!items.length || items.length > 500 || items.some(i => !okId(i?.projectId) || !okId(i?.tagId))) { throw bad('items: [{ projectId, tagId }]'); }
  let changed = 0;
  for (const item of items) {
    const project = await store.records.get('projects', item.projectId);
    if (!project || project.domain !== orgId) { continue; }    // only the organisation's own inspections
    for (const rec of await store.records.list('tags', { projectId: item.projectId })) {
      if (!(rec.tags || []).some((t: any) => t.id === item.tagId)) { continue; }
      await store.records.update('tags', rec.id, cur => ({
        tags: (cur.tags || []).map((t: any) => t.id === item.tagId ? { ...t, profileClassKey: classKey, local: false, rollsUpTo: null, localReason: '' } : t),
      }));
      changed++;
    }
  }
  return { changed };
}

export function profileRoutes(store: Store) {
  const orgs = Router(), profiles = Router(), proposals = Router();
  const uid = (res: any): string => res.locals.uid;
  orgs.post('/:orgId/profiles', handler(async (req, res) => { res.status(201).json(await saveVersion(store, uid(res), req.params.orgId, req.body)); }));
  orgs.post('/:orgId/adopt-classes', handler(async (req, res) => { res.json(await adoptClasses(store, uid(res), req.params.orgId, req.body)); }));
  profiles.post('/:id/policy', handler(async (req, res) => { res.json(await setPolicy(store, uid(res), req.params.id, req.body)); }));
  profiles.post('/:id/scope', handler(async (req, res) => { res.json(await setScope(store, uid(res), req.params.id, req.body)); }));
  profiles.post('/:id/active', handler(async (req, res) => { res.json(await setActive(store, uid(res), req.params.id, req.body)); }));
  proposals.post('/:id/decide', handler(async (req, res) => { res.json(await decide(store, uid(res), req.params.id, req.body)); }));
  return { orgs, profiles, proposals };
}
