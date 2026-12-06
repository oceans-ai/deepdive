/**
 * Qualifications and signing (platform plan, identity C4; blueprint 14.2, 14.3, 12.4; decisions recorded 2026-11-09).
 *
 * Qualifications are records of a person's certificates: type, issuer, number, valid from, expiry, the certificate's
 * file. People add their own; someone who manages access in the organisation verifies them; only verified, unexpired
 * ones count. Types come from the organisation's pack (identity/packs.ts QUALIFICATION_TYPES) plus its own; each says
 * which tiers (T2, T3) and asset classes it covers.
 *
 * Signing (approving a report) on organisations on grants:
 *
 *   can_approve(person, inspection) =
 *        Approve (T2) / Approve-critical (T3) at the inspection, through a current membership or engagement
 *     ∧  a verified qualification valid today for the inspection's tier and asset class, where the organisation's
 *        "signing needs a qualification" is on and every role giving that permission asks for one
 *     ∧  person ≠ the report's author   ∧ (T3) the two signers differ
 *
 * An inspection is T2 unless someone who may approve marks it safety / regulatory (T3), or it has a finding at its
 * class's highest severity (of two or more levels). A T3 report is sealed only with two different T3 signatures.
 * Each signature records the tier, the role and the qualification it relied on (kept in the seal).
 *
 *   GET    /v1/orgs/:orgId/qualification-types                 the pack's and its own
 *   POST   /v1/orgs/:orgId/qualification-types  { name, tiers, assetClasses? }        (administer)
 *   GET    /v1/orgs/:orgId/qualifications                      all (manage access) or one's own
 *   POST   /v1/orgs/:orgId/qualifications  { type, issuer, number?, validFrom?, expires, file?, uid? }
 *                                                              one's own (waiting for verification); for someone
 *                                                              else by who manages access (verified by them)
 *   POST   /v1/qualifications/:id/verify  { accept, note? }    who manages access, not on their own
 *   DELETE /v1/qualifications/:id                              withdrawn (kept, for signatures that relied on it)
 *   GET    /v1/me/qualifications
 *   PATCH  /v1/orgs/:orgId/signing-settings  { qualifications }  signing needs a qualification (administer)
 *   GET    /v1/inspections/:id/signing                         its tier, why, and whether the caller may sign
 *   POST   /v1/inspections/:id/tier  { tier: T2 | T3, reason }  (approve there)
 */
import { PACK_OF, packsOf } from '../packs';
import { Router } from 'express';
import { AccessError, can, forget, membershipIn, ownerOf, resolve } from '../access';
import { given, Permission, time } from '../identity/permissions';
import { QUALIFICATION_TYPES, QualificationType } from '../identity/packs';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';
import { esc } from './email-look';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const text = (v: any, n: number) => String(v ?? '').trim().slice(0, n);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const TIERS = ['T2', 'T3'];

async function orgFor(store: Store, orgId: any): Promise<Doc> {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  return org;
}

/** The organisation's qualification types: the default pack's, its industry packs' (packs.ts), and its own. */
export function typesOf(org: Doc): QualificationType[] {
  const packs = packsOf(org).map(k => PACK_OF.get(k)?.qualifications).filter(Boolean) as string[];
  const all = [...QUALIFICATION_TYPES.generic, ...packs.flatMap(q => QUALIFICATION_TYPES[q] || []), ...(org.qualificationTypes || [])];
  return all.filter((t, i) => all.findIndex(x => x.key === t.key) === i);
}

export async function listTypes(store: Store, uid: string, orgId: string) {
  const org = await orgFor(store, orgId);
  if (!(await membershipIn(orgId, uid)) && !(await can(uid, 'manage-access', { orgId }))) { throw new AccessError(403, 'Not in the organisation'); }
  return { types: typesOf(org), own: (org.qualificationTypes || []).map((t: any) => t.key), signingNeedsQualification: await qualificationEnforced(store, org), enforcementLocked: !(await require('../features').featureAllowed(store, 'qualifications')) };
}

export async function addType(store: Store, uid: string, orgId: string, body: any) {
  const org = await orgFor(store, orgId);
  if (!(await can(uid, 'administer', { orgId }))) { throw new AccessError(403, 'The organisation\'s administrators add qualification types'); }
  const b = fromWire(body || {});
  const name = text(b.name, 120);
  const tiers = (Array.isArray(b.tiers) ? b.tiers : []).filter((t: any) => TIERS.includes(t));
  if (!name) { throw bad('A name'); }
  if (!tiers.length) { throw bad('Which tiers it covers: T2, T3'); }
  const assetClasses = (Array.isArray(b.assetClasses) ? b.assetClasses : []).map((x: any) => text(x, 60)).filter(Boolean).slice(0, 30);
  const key = `own-${slug(name)}`;
  if (typesOf(org).some(t => t.key === key || t.name.toLowerCase() === name.toLowerCase())) { throw new AccessError(409, 'There is a type of that name already'); }
  const type: QualificationType = { key, name, tiers, ...(assetClasses.length ? { assetClasses } : {}), ...(b.description ? { description: text(b.description, 500) } : {}) };
  await store.records.update('organisations', orgId, cur => ({ qualificationTypes: [...(cur.qualificationTypes || []), type] }));
  forget(`org:${orgId}`);
  return { type };
}

/** A qualification valid at `at` for the tier and asset class (verified, started, not expired, its type covering them). */
export function covers(q: Doc, type: QualificationType | undefined, tier: string, assetClass: string | null, at = Date.now()): boolean {
  if (q.status !== 'verified' || !type) { return false; }
  const from = time(q.validFrom), until = time(q.expires);
  if ((from !== null && from > at) || until === null || until <= at) { return false; }
  if (!type.tiers.includes(tier as any)) { return false; }
  return !type.assetClasses?.length || !assetClass || type.assetClasses.includes(assetClass);
}

const shown = async (store: Store, q: Doc, org: Doc) => {
  const [p, v] = await Promise.all([store.records.get('users', q.uid), q.verifiedBy ? store.records.get('users', q.verifiedBy) : null]);
  const type = typesOf(org).find(t => t.key === q.type);
  const until = time(q.expires);
  return { ...q, typeName: type?.name || q.typeName || q.type, tiers: type?.tiers || [], name: p?.displayName || p?.email || q.uid,
           verifiedByName: v ? (v.displayName || v.email) : null, expired: until !== null && until <= Date.now(),
           expiresSoon: until !== null && until > Date.now() && until - Date.now() < 60 * 86400000 };
};

export async function list(store: Store, uid: string, orgId: string) {
  const org = await orgFor(store, orgId);
  const manages = await can(uid, 'manage-access', { orgId });
  if (!manages && !(await membershipIn(orgId, uid))) { throw new AccessError(403, 'Not in the organisation'); }
  const all = (await store.records.list('qualifications', { orgId })).filter(q => q.status !== 'withdrawn' && (manages || q.uid === uid));
  return { qualifications: await Promise.all(all.map(q => shown(store, q, org))), mayVerify: manages };
}

export async function mine(store: Store, uid: string) {
  const all = (await store.records.list('qualifications', { uid })).filter(q => q.status !== 'withdrawn');
  const out: any[] = [];
  for (const q of all) { const org = await store.records.get('organisations', q.orgId); if (org) { out.push({ ...(await shown(store, q, org)), orgName: org.name }); } }
  return { qualifications: out };
}

export async function add(store: Store, uid: string, orgId: string, body: any) {
  const org = await orgFor(store, orgId);
  const b = fromWire(body || {});
  const who = b.uid && b.uid !== uid ? String(b.uid) : uid;
  const forOther = who !== uid;
  if (forOther && !(await can(uid, 'manage-access', { orgId }))) { throw new AccessError(403, 'Only who manages access records someone else\'s qualifications'); }
  if (!(await membershipIn(orgId, who))) { throw new AccessError(409, 'Only the organisation\'s people have their qualifications recorded here'); }
  const type = typesOf(org).find(t => t.key === b.type);
  if (!type) { throw bad('Which type of qualification (type)'); }
  const issuer = text(b.issuer, 200);
  if (!issuer) { throw bad('Who issued it (issuer)'); }
  const expires = time(b.expires), validFrom = b.validFrom ? time(b.validFrom) : null;
  if (expires === null) { throw bad('When it expires (expires)'); }
  if (b.validFrom && validFrom === null) { throw bad('From when it is valid (validFrom)'); }
  if (validFrom !== null && validFrom >= expires) { throw bad('It expires before it starts'); }
  const file = b.file ? text(b.file, 500) : null;
  if (file && (file.includes('..') || !/^(qualifications\/|https?:\/\/)/.test(file))) { throw bad('The certificate file'); }
  const id = await store.records.add('qualifications', {
    uid: who, orgId, type: type.key, typeName: type.name, issuer, number: text(b.number, 100) || null, validFrom: validFrom !== null ? new Date(validFrom) : null,
    expires: new Date(expires), file, status: forOther ? 'verified' : 'pending', addedBy: uid, addedAt: new Date(),
    ...(forOther ? { verifiedBy: uid, verifiedAt: new Date() } : {}),
  });
  if (!forOther) {
    // who verifies is told
    const me = await store.records.get('users', uid);
    const managers = (await store.records.list('role_grants', { orgId })).filter(g => g.scope?.kind === 'org' && !g.end).map(g => g.uid).filter(u => u !== uid);
    for (const m of Array.from(new Set(managers))) {
      if (!(await can(m, 'manage-access', { orgId }))) { continue; }
      const p = await store.records.get('users', m);
      if (p?.email) {
        await store.records.add('mail', { to: [p.email], message: { subject: `Qualification to verify: ${me?.displayName || me?.email || 'someone'}`,
          html: `${esc(me?.displayName || me?.email || 'Someone')} added <b>${esc(type.name)}</b> (issued by ${esc(issuer)}). Verify it on the Organisation page.` } });
      }
    }
  }
  return { id, status: forOther ? 'verified' : 'pending' };
}

export async function verify(store: Store, uid: string, id: string, body: any) {
  const q = okId(id) ? await store.records.get('qualifications', id) : null;
  if (!q) { throw new AccessError(404, 'Not found'); }
  if (!(await can(uid, 'manage-access', { orgId: q.orgId }))) { throw new AccessError(403, 'Only who manages access verifies qualifications'); }
  if (q.uid === uid) { throw new AccessError(403, 'Someone else verifies your own qualifications'); }
  const b = fromWire(body || {});
  const note = text(b.note, 1000);
  if (!b.accept && !note) { throw bad('Say why it isn\'t accepted (note)'); }
  await store.records.update('qualifications', id, () => ({ status: b.accept ? 'verified' : 'rejected', verifiedBy: uid, verifiedAt: new Date(), note: note || null }));
  const p = await store.records.get('users', q.uid);
  if (p?.email) {
    await store.records.add('mail', { to: [p.email], message: { subject: `Your ${q.typeName || 'qualification'} was ${b.accept ? 'verified' : 'not accepted'}`,
      html: b.accept ? `Your <b>${esc(q.typeName)}</b> is verified and counts for signing until it expires.` : `Your <b>${esc(q.typeName)}</b> wasn't accepted: ${esc(note)}` } });
  }
  return { ok: true };
}

export async function withdraw(store: Store, uid: string, id: string) {
  const q = okId(id) ? await store.records.get('qualifications', id) : null;
  if (!q) { throw new AccessError(404, 'Not found'); }
  if (q.uid !== uid && !(await can(uid, 'manage-access', { orgId: q.orgId }))) { throw new AccessError(403, 'Not yours'); }
  await store.records.update('qualifications', id, () => ({ status: 'withdrawn', withdrawnBy: uid, withdrawnAt: new Date() }));
  return { ok: true };
}

/** Whether signing needs a qualification here: the organisation's switch, on Enterprise (features.ts); kept, not applied, below it. */
export async function qualificationEnforced(store: Store, org: any): Promise<boolean> {
  return !!org?.signingNeedsQualification && await require('../features').featureAllowed(store, 'qualifications');
}

export async function signingSettings(store: Store, uid: string, orgId: string, body: any) {
  await orgFor(store, orgId);
  if (!(await can(uid, 'administer', { orgId }))) { throw new AccessError(403, 'The organisation\'s administrators decide this'); }
  const on = !!fromWire(body || {}).qualifications;
  if (on) { await require('../features').requireFeature(store, 'qualifications'); }   // turning it off: every edition
  await store.records.update('organisations', orgId, () => ({ signingNeedsQualification: on }));
  forget(`org:${orgId}`);
  return { signingNeedsQualification: on };
}

// ---------- tiers and signing

/** The inspection's tier: T3 when marked safety / regulatory, or with a finding at its class's highest severity. */
export async function tierOf(store: Store, project: Doc): Promise<{ tier: 'T2' | 'T3'; why: string; critical: string[] }> {
  const [findings, tags] = await Promise.all([store.records.list('findings', { projectId: project.id }), store.records.list('tags', { projectId: project.id })]);
  const top = new Map<string, number>();
  tags.flatMap(t => t.tags || []).forEach((c: any) => {
    const levels = (c.levels || []).map((l: any) => Number(l.level)).filter((n: number) => Number.isFinite(n));
    if (levels.length >= 2) { top.set(c.tag, Math.max(...levels)); }
  });
  const critical = findings.filter(f => !f.deleted && f.reviewStatus !== 'rejected' && top.has(f.defectClass) && Number(f.severity) >= top.get(f.defectClass)!).map(f => f.id);
  if (project.tier?.tier === 'T3') { return { tier: 'T3', why: `Marked safety / regulatory${project.tier.reason ? `: ${project.tier.reason}` : ''}`, critical }; }
  if (critical.length) { return { tier: 'T3', why: `${critical.length} ${critical.length === 1 ? 'finding is' : 'findings are'} at the highest severity`, critical }; }
  return { tier: 'T2', why: 'Engineering: one qualified approver', critical };
}

/** The person's qualification valid today for the tier (and asset class, when known), or null: verified by an
 *  organisation they still belong to; the one valid longest. */
export async function qualificationFor(store: Store, uid: string, tier: 'T2' | 'T3', assetClass: string | null): Promise<any | null> {
  const quals = (await store.records.list('qualifications', { uid })).filter(q => q.status === 'verified');
  for (const q of quals.sort((a, b) => (time(b.expires) ?? 0) - (time(a.expires) ?? 0))) {
    const qOrg = await store.records.get('organisations', q.orgId);
    if (!qOrg || !(await membershipIn(q.orgId, uid))) { continue; }
    const type = typesOf(qOrg).find(t => t.key === q.type);
    if (covers(q, type, tier, assetClass)) {
      return { id: q.id, type: q.type, name: type?.name || q.typeName, number: q.number || null, issuer: q.issuer, expires: q.expires, orgId: q.orgId };
    }
  }
  return null;
}

export interface SignCheck { ok: boolean; why: string | null; tier: 'T2' | 'T3'; permission: Permission; role: string | null;
                             qualification: any | null; needsQualification: boolean; }

/** Whether this person may sign (approve) this inspection's report now, and on what (blueprint 14.3 can_approve). */
export async function canApprove(store: Store, uid: string, project: Doc, report?: Doc | null): Promise<SignCheck> {
  const orgId = ownerOf(project);
  const { tier } = await tierOf(store, project);
  const permission: Permission = tier === 'T3' ? 'approve-critical' : 'approve';
  const out: SignCheck = { ok: false, why: null, tier, permission, role: null, qualification: null, needsQualification: false };
  if (!orgId) { return { ...out, why: 'This inspection belongs to no organisation' }; }
  const { chain, grants, org } = await resolve(uid, { project });
  const givers = grants.filter(g => !g.history && given(g, chain).includes(permission));
  if (!givers.length) {
    return { ...out, why: tier === 'T3' ? 'A safety / regulatory inspection is signed by people with the second-signature permission' : 'You don\'t have the right to approve here' };
  }
  out.role = givers.find(g => !(g.qualificationsFor || []).includes(permission))?.role || givers[0].role || null;
  out.needsQualification = await qualificationEnforced(store, org) && givers.every(g => (g.qualificationsFor || []).includes(permission));
  // the qualification it relies on: verified by an organisation they belong to, valid today for the tier and asset
  const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
  out.qualification = await qualificationFor(store, uid, tier, asset?.assetClass || null);
  if (out.needsQualification && !out.qualification) {
    return { ...out, why: `Signing needs a verified qualification valid today for ${tier} work${asset?.assetClass ? ' on this kind of asset' : ''}` };
  }
  const author = report?.uid || report?.createdBy || null;
  if (author && author === uid) { return { ...out, why: 'The author of a report can\'t approve it' }; }
  if (tier === 'T3' && (report?.approver || []).some((a: any) => a?.id === uid)) { return { ...out, why: 'The second signature must be someone else\'s' }; }
  return { ...out, ok: true };
}

/** Whether a report may be sealed now: a T3 inspection needs two different T3 signatures. */
export async function whyNotSeal(store: Store, project: Doc, report: Doc): Promise<string | null> {
  // a machine's guesses waiting for review are never sealed as the inspection's findings (the security review, I2)
  const { pendingProposal } = require('../ai-pending');
  const waiting = (await store.records.list('findings', { projectId: project.id })).filter((f: any) => !f.deleted && !f.deletedBy && !f.duplicateOf && pendingProposal(f)).length;
  if (waiting) { return `${waiting} finding${waiting === 1 ? '' : 's'} proposed by AI, the checker or the visual scan ${waiting === 1 ? 'waits' : 'wait'} for review: confirm or reject ${waiting === 1 ? 'it' : 'them'} in Review before sealing`; }
  const { tier } = await tierOf(store, project);
  if (tier !== 'T3') { return null; }
  const t3 = new Set((report.approver || []).filter((a: any) => a?.tier === 'T3').map((a: any) => a.id));
  return t3.size >= 2 ? null : 'A safety / regulatory inspection is sealed with two different signers who hold the second-signature permission';
}

async function readableProject(store: Store, uid: string, id: string): Promise<Doc> {
  const { canReadProject } = require('../access');
  const p = okId(id) ? await store.records.get('projects', id) : null;
  if (!p || !(await canReadProject(p, uid))) { throw new AccessError(p ? 403 : 404, p ? 'You can\'t see this inspection' : 'Not found'); }
  return p;
}

export async function signing(store: Store, uid: string, projectId: string, reportId?: string) {
  const project = await readableProject(store, uid, projectId);
  const report = reportId && okId(reportId) ? await store.records.get('reports', reportId) : null;
  const [t, check] = await Promise.all([tierOf(store, project), canApprove(store, uid, project, report)]);
  return { onGrants: true, tier: t.tier, why: t.why, critical: t.critical, marked: project.tier || null, mayMark: await can(uid, 'approve', { project }),
           sign: { ok: check.ok, why: check.why, role: check.role, qualification: check.qualification, needsQualification: check.needsQualification } };
}

export async function markTier(store: Store, uid: string, projectId: string, body: any) {
  const project = await readableProject(store, uid, projectId);
  if (!(await can(uid, 'approve', { project }))) { throw new AccessError(403, 'People who may approve the inspection set its tier'); }
  if (project.sealed && project.amendment?.status !== 'open') { throw new AccessError(409, 'It is sealed'); }
  const b = fromWire(body || {});
  if (!TIERS.includes(b.tier)) { throw bad('tier: T2 or T3'); }
  const reason = text(b.reason, 1000);
  if (b.tier === 'T3' && !reason) { throw bad('Why it is safety / regulatory (reason)'); }
  await store.records.update('projects', projectId, () => ({ tier: { tier: b.tier, reason: reason || null, by: uid, at: new Date() } }));
  return tierOf(store, { ...project, tier: { tier: b.tier, reason } });
}

export function qualificationRoutes(store: Store) {
  const orgs = Router(), items = Router(), me = Router(), inspections = Router();
  const uid = (res: any): string => res.locals.uid;
  orgs.get('/:orgId/qualification-types', handler(async (req, res) => { res.json(await listTypes(store, uid(res), req.params.orgId)); }));
  orgs.post('/:orgId/qualification-types', handler(async (req, res) => { res.status(201).json(await addType(store, uid(res), req.params.orgId, req.body)); }));
  orgs.get('/:orgId/qualifications', handler(async (req, res) => { res.json(await list(store, uid(res), req.params.orgId)); }));
  orgs.post('/:orgId/qualifications', handler(async (req, res) => { res.status(201).json(await add(store, uid(res), req.params.orgId, req.body)); }));
  orgs.patch('/:orgId/signing-settings', handler(async (req, res) => { res.json(await signingSettings(store, uid(res), req.params.orgId, req.body)); }));
  items.post('/:id/verify', handler(async (req, res) => { res.json(await verify(store, uid(res), req.params.id, req.body)); }));
  items.delete('/:id', handler(async (req, res) => { res.json(await withdraw(store, uid(res), req.params.id)); }));
  me.get('/qualifications', handler(async (req, res) => { res.json(await mine(store, uid(res))); }));
  inspections.get('/:id/signing', handler(async (req, res) => { res.json(await signing(store, uid(res), req.params.id, String(req.query.report || ''))); }));
  inspections.post('/:id/tier', handler(async (req, res) => { res.json(await markTier(store, uid(res), req.params.id, req.body)); }));
  return { orgs, items, me, inspections };
}
