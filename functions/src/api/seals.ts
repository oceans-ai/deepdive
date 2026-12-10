/**
 * Sealed inspections (blueprint 14.8; decisions recorded 2026-11-09): reports can be generated as drafts until the
 * final review and approval; approving the final report (freezing a report an approver has signed) SEALS the
 * inspection as a revision: its findings, classes, measurements and report content are fingerprinted and recorded, and
 * the API refuses changes to them. Changes after that go through a change request and an amendment, which reopens
 * only the items it names (change-requests.ts); the sealed version of each item changed is kept.

 */
import { findingFilter } from './client-view';
import { createHash } from 'crypto';
import { AccessError } from '../access';
import { Doc, Store } from './store';

export type ItemKind = 'finding' | 'new-finding' | 'class' | 'new-class' | 'measurement' | 'new-measurement' | 'readings' | 'report';
export interface Item { kind: ItemKind; id?: string; label?: string; }

/** Whether a change to this item of the inspection may go ahead: always before it is sealed; once sealed, only for an
 *  item the open amendment names. Throws 409 otherwise. */
export function assertOpen(project: Doc | null, item: Item): void {
  if (!project?.sealed) { return; }
  const a = project.amendment;
  const named = (a?.items || []).some((x: Item) => x.kind === item.kind && (!x.id || x.id === item.id));
  if (a && a.status === 'open' && named) { return; }
  throw new AccessError(409, `This inspection is sealed (revision ${project.sealed.revision}): raise a change request to amend it`);
}

/** A change across many findings at once (scanning again, judging a data set again, clearing findings off the panels)
 *  never goes ahead on a sealed inspection, even in an amendment: an amendment names the findings it changes. */
export function assertNotSealed(project: Doc | null, what: string): void {
  if (!project?.sealed) { return; }
  throw new AccessError(409, `This inspection is sealed (revision ${project.sealed.revision}): ${what} would change its findings. Raise a change request and amend the findings it names`);
}

/** Whether the inspection is in an amendment and this item is in it (so its sealed version should be kept). */
export function inAmendment(project: Doc | null): number | null {
  return project?.sealed && project.amendment?.status === 'open' ? project.amendment.revision : null;
}

/** The sealed version of a finding kept the first time an amendment changes it (finding_versions). */
export async function keepSealedVersion(store: Store, project: Doc, finding: Doc): Promise<void> {
  if (!inAmendment(project)) { return; }
  const id = `${finding.id}--r${project.sealed.revision}`;
  if (await store.records.get('finding_versions', id)) { return; }
  const { id: _, ...snapshot } = finding;
  await store.records.create('finding_versions', id, { findingId: finding.id, projectId: project.id, revision: project.sealed.revision,
                                                       snapshot, keptAt: new Date() }).catch(() => null);
}

const canon = (v: any): any => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' && !(v instanceof Date)
  ? Object.keys(v).sort().reduce((o: any, k) => { o[k] = canon(v[k]); return o; }, {}) : v instanceof Date ? v.toISOString() : v;

/** The fingerprint's version a seal (or a lock) was made with: 1 before the security review of 2026-11-30. */
export const FINGERPRINT_VERSION = 2;

/**
 * The fingerprint of what is sealed: everything the inspection itself holds. Version 1: its findings, classes,
 * measurements and the report's content. Version 2 (the security review of 2026-11-30, I4) also: each finding's
 * values, status, provenance (origin, aiStatus, its AI's engine), tags, picture and defect; the UT readings; the
 * images and videos it holds. What belongs to the asset and may change later (CML limits, the thickness rules) is
 * kept in the seal as a snapshot (limitsOf), covered by its signature.
 */
export async function fingerprint(store: Store, projectId: string, report: Doc, version = FINGERPRINT_VERSION): Promise<{ hash: string; counts: Record<string, number>; version: number }> {
  const [findings, tags, measurements] = await Promise.all([
    store.records.list('findings', { projectId }), store.records.list('tags', { projectId }), store.projectChildren(projectId, 'measurements').catch(() => [] as Doc[]),
  ]);
  const keep = (f: Doc) => ({ id: f.id, rev: f.rev ?? null, defectClass: f.defectClass ?? null, severity: f.severity ?? null, geometry: f.geometry ?? null,
                              measurements: f.measurements ?? null, note: f.note ?? null, thermal: f.thermal ?? null, reviewStatus: f.reviewStatus ?? null,
                              ...(version >= 2 ? { values: f.values ?? null, status: f.status ?? null, origin: f.origin ?? null, aiStatus: f.aiStatus ?? null,
                                                   engine: f.ai?.engineId ?? null, tags: [...(f.assetTagIds || []), ...(f.manualTagIds || [])].sort(),
                                                   imageId: f.imageId ?? null, defectId: f.defectId ?? null } : {}) });
  const body: any = {
    findings: findings.filter(f => !f.deleted).map(keep).sort((a, b) => a.id.localeCompare(b.id)),
    classes: tags.flatMap(t => t.tags || []).map((c: any) => ({ id: c.id, tag: c.tag, status: c.status, levels: c.levels ?? null })).sort((a: any, b: any) => String(a.id).localeCompare(String(b.id))),
    measurements: (measurements as Doc[]).map(m => ({ ...m })).sort((a, b) => a.id.localeCompare(b.id)),
    report: report?.reportData ?? null,
  };
  if (version >= 2) {
    const [readings, images, videos] = await Promise.all([store.records.list('ut_readings', { projectId }), store.records.list('images', { projectId }),
                                                         store.records.list('videos', { projectId })]);
    body.readings = readings.filter((r: Doc) => !r.deleted).map((r: Doc) => ({ id: r.id, tagId: r.tagId ?? null, value: r.value ?? null, points: r.points ?? null,
                                                                              method: r.method ?? null, note: r.note ?? null,
                                                                              // PEC's own values (#4): only when there, so earlier seals verify as they were
                                                                              ...(r.pec ? { pec: r.pec } : {}) })).sort((a: any, b: any) => a.id.localeCompare(b.id));
    body.items = [...images, ...videos].filter((x: Doc) => !x.deleted).map((x: Doc) => ({ id: x.id, file: x.upload?.path || x.fileUrl || null,
                                                                                          fingerprint: x.fingerprint ?? null })).sort((a: any, b: any) => a.id.localeCompare(b.id));
  }
  const c = canon(body);
  return { hash: createHash('sha256').update(JSON.stringify(c)).digest('hex'), version,
           counts: { findings: c.findings.length, classes: c.classes.length, measurements: c.measurements.length, ...(version >= 2 ? { readings: c.readings.length, items: c.items.length } : {}) } };
}

/** What the asset's CMLs and the organisation's thickness rules were when the inspection was sealed (I4): kept in the
 *  seal, so the sealed record keeps the limits its remaining life was worked out with, whatever changes later. */
async function limitsOf(store: Store, project: Doc): Promise<any> {
  const readings = (await store.records.list('ut_readings', { projectId: project.id })).filter((r: Doc) => !r.deleted);
  const tagIds = [...new Set(readings.map((r: Doc) => r.tagId).filter(Boolean))] as string[];
  const cmls: any[] = [];
  for (const id of tagIds.sort()) {
    const t = await store.records.get('asset_tags', id).catch(() => null);
    if (t) { cmls.push({ tagId: id, name: t.name ?? null, nominal: t.nominals?.wallThickness ?? null, tmin: t.limits?.wallThickness?.limit ?? null,
                         warn: t.limits?.wallThickness?.warn ?? null }); }
  }
  const org = await store.records.get('organisations', project.ownerOrg || project.domain || '').catch(() => null);
  return { cmls, thicknessRules: org?.thicknessRules ? canon({ ...org.thicknessRules }) : null };
}

// ---------- the seals' chain and signature (I5)

/** A value as the store keeps it (a time as {"$time": ISO text}), so a seal hashes the same before and after it is read back. */
const stored = (v: any): any => v instanceof Date ? { $time: v.toISOString() } : v && typeof v.toDate === 'function' ? { $time: v.toDate().toISOString() }
  : Array.isArray(v) ? v.map(stored) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, stored(x)])) : v;
const sealContent = (s: Doc) => {
  // (its issued PDF is attested on its own, after: issue; legacy fields written later: pdfHash, verifyCode, pdf)
  const { signature: _s, id: _i, check: _c, issue: _x, pdfHash: _h, verifyCode: _v, pdf: _p, ...rest } = s;
  void _s; void _i; void _c; void _x; void _h; void _v; void _p;
  return createHash('sha256').update(JSON.stringify(canon(stored(rest)))).digest('hex');
};

/** The installation's seal key (Ed25519, from its SECRETS_KEY; else its SERVICE_SECRET, as the secret box): its seals are
 *  signed with it, and anyone with its public key (GET /v1/verify/seal-key) can check them. */
async function sealKey() {
  const { createPrivateKey, createPublicKey, hkdfSync } = require('crypto');
  const { serviceSecret } = require('./services');
  const base = process.env.SECRETS_KEY || await serviceSecret();
  const seed = Buffer.from(hkdfSync('sha256', Buffer.from(base, 'utf8'), Buffer.from('deepdive-seal-key'), Buffer.from('v1'), 32));
  const priv = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const pub = createPublicKey(priv);
  const raw = pub.export({ format: 'der', type: 'spki' }) as Buffer;
  return { priv, pub, keyId: createHash('sha256').update(raw).digest('hex').slice(0, 16), publicKey: raw.toString('base64') };
}
export async function sealPublicKey() { const k = await sealKey(); return { keyId: k.keyId, algorithm: 'Ed25519', spki: k.publicKey }; }

/** The issued PDF of a sealed revision, attested: its hash signed with the seal's (the verify page checks it, I5). */
export async function attestIssue(store: Store, sealId: string, pdfHash: string, verifyCode: string, pdf: string) {
  const seal = await store.records.get('seals', sealId);
  if (!seal) { return; }
  const k = await sealKey();
  const { sign } = require('crypto');
  const value = sign(null, Buffer.from(`${sealContent(seal)}:${pdfHash}`, 'utf8'), k.priv).toString('base64');
  await store.records.update('seals', sealId, () => ({ issue: { pdfHash, verifyCode, pdf, at: new Date().toISOString(), signature: { keyId: k.keyId, value } } }));
}

/** Whether an issued PDF's hash is the one its seal attests. */
export async function verifyIssue(store: Store, sealId: string, pdfHash: string): Promise<boolean | null> {
  const seal = await store.records.get('seals', sealId).catch(() => null);
  if (!seal?.issue?.signature) { return null; }
  const k = await sealKey();
  const { verify } = require('crypto');
  return seal.issue.pdfHash === pdfHash && seal.issue.signature.keyId === k.keyId
    && verify(null, Buffer.from(`${sealContent(seal)}:${pdfHash}`, 'utf8'), k.pub, Buffer.from(seal.issue.signature.value, 'base64'));
}

/** A seal checked: its fingerprint still matches what the inspection holds, its signature, its link to the one before. */
export async function verifySeal(store: Store, seal: Doc): Promise<{ ok: boolean; fingerprint: boolean; signature: boolean | null; chain: boolean | null; why: string[] }> {
  const why: string[] = [];
  const report = seal.reportId ? await store.records.get('reports', seal.reportId).catch(() => null) : null;
  const now = await fingerprint(store, seal.projectId, { reportData: report?.reportData ?? null } as any, seal.fingerprintVersion || 1);
  // an inspection amended since: its newer seal holds what it is now; this one's fingerprint stands for its revision
  const project = await store.records.get('projects', seal.projectId).catch(() => null);
  if (!project) { why.push('The inspection it sealed is gone'); }
  const current = !project?.sealed || project.sealed.sealId === seal.id;
  const fp = !!project && (!current || now.hash === seal.hash);
  if (project && !fp) { why.push('What the inspection holds no longer matches what was sealed'); }
  let signature: boolean | null = null, chain: boolean | null = null;
  if (seal.signature) {
    const { verify } = require('crypto');
    const k = await sealKey();
    signature = seal.signature.keyId === k.keyId && verify(null, Buffer.from(sealContent(seal), 'hex'), k.pub, Buffer.from(seal.signature.value, 'base64'));
    if (!signature) { why.push('Its signature doesn\'t match the seal\'s record'); }
    if (seal.prev) {
      const prev = await store.records.get('seals', seal.prev.id).catch(() => null);
      chain = !!prev && sealContent(prev) === seal.prev.content;
      if (!chain) { why.push('The seal before it in the chain is missing or changed'); }
    } else { chain = true; }
  }
  return { ok: fp && signature !== false && chain !== false, fingerprint: fp, signature, chain, why };
}

/** Every seal checked (the installation check; the verify page checks one). */
export async function verifyAllSeals(store: Store) {
  const seals = await store.records.list('seals');
  const bad: any[] = [];
  for (const s of seals) { const v = await verifySeal(store, s); if (!v.ok) { bad.push({ id: s.id, projectId: s.projectId, revision: s.revision, why: v.why }); } }
  return { seals: seals.length, signed: seals.filter((s: Doc) => s.signature).length, bad };
}

/**
 * Seal the inspection with this report (approved: an approver has signed it): revision 1, or the next one when it
 * closes an amendment. The seal records who signed, when, and the fingerprint; the inspection carries the seal and is
 * approved (what engaged vendors may see of history: 14.12).
 */
export async function sealWith(store: Store, uid: string, project: Doc, report: Doc): Promise<{ revision: number }> {
  const revision = project.amendment?.status === 'open' ? project.amendment.revision : (project.sealed?.revision || 0) + 1;
  // claimed under the inspection's row lock: two approvers signing at once seal it once (I10)
  await store.records.update('projects', project.id, (cur: Doc) => {
    const at = cur?.sealing?.at ? new Date(cur.sealing.at.$time || cur.sealing.at).getTime() : 0;
    if ((cur?.sealed?.revision || 0) >= revision || (cur?.sealing?.revision === revision && Date.now() - at < 120e3)) {
      throw new AccessError(409, 'This inspection is being sealed, or is sealed already');
    }
    return { sealing: { revision, by: uid, at: new Date() } };
  });
  const { hash, counts, version } = await fingerprint(store, project.id, report);
  const limits = await limitsOf(store, project);
  // the seal's record, then its place in the installation's chain (under the chain's row lock) and its signature
  const seal: any = {
    projectId: project.id, assetId: project.assetId || null, orgId: project.ownerOrg || project.domain || null, revision, reportId: report.id,
    approvers: report.approver || [], reviewers: report.reviewer || [], sealedBy: uid, sealedAt: new Date().toISOString(), hash, counts, fingerprintVersion: version, limits,
    amends: project.amendment?.status === 'open' ? { revision: project.sealed?.revision || null, requestIds: project.amendment.requestIds || [], kind: project.amendment.kind } : null,
  };
  const { randomBytes } = require('crypto');
  const sealId = randomBytes(10).toString('hex');
  // one chain per organisation (removing an organisation whole takes its chain with it; a single seal removed breaks it)
  const chainId = `seal-chain--${seal.orgId || 'none'}`;
  if (!(await store.records.get('installation' as any, chainId).catch(() => null))) {
    await store.records.create('installation' as any, chainId, { head: null, orgId: seal.orgId }).catch(() => null);
  }
  await store.records.update('installation' as any, chainId, (cur: Doc) => {
    seal.prev = cur?.head || null;
    return { head: { id: sealId, content: sealContent(seal), at: new Date() } };
  });
  const k = await sealKey();
  const { sign } = require('crypto');
  seal.signature = { keyId: k.keyId, algorithm: 'Ed25519', value: sign(null, Buffer.from(sealContent(seal), 'hex'), k.priv).toString('base64') };
  await store.records.create('seals', sealId, stored(seal));
  await store.records.update('reports', report.id, () => ({ sealed: { revision, sealId, at: new Date() } }));
  // the report of the revision before is superseded by this one
  if (project.sealed?.reportId && project.sealed.reportId !== report.id) {
    await store.records.update('reports', project.sealed.reportId, () => ({ supersededBy: { reportId: report.id, revision, at: new Date() } })).catch(() => null);
  }
  await store.records.update('projects', project.id, () => ({
    sealed: { revision, sealId, reportId: report.id, at: new Date(), by: uid }, approvedAt: new Date(), approvedReportId: report.id, sealing: null,
    ...(project.amendment?.status === 'open' ? { amendment: { ...project.amendment, status: 'sealed', sealedAt: new Date() } } : {}),
  }));
  return { revision };
}

/**
 * What someone sees of findings while an amendment is open (decided 2026-11-09): those working on it (who may add
 * data to the inspection) see it as it is being changed; everyone else sees the sealed revision: a changed finding
 * as it was sealed, a finding added in the amendment not at all, one removed in it still there. A reader for one
 * person: each finding as they see it, or null (not shown); read again every 10 s (an amendment opens and closes).
 * A client sees only the findings people stood behind, by the workspace's setting (client-view.ts).
 */
export function sealedReader(store: Store, uid: string) {
  const { can } = require('../access');
  const known = new Map<string, { at: number; info: Promise<any> }>();
  const info = (projectId: string) => {
    const hit = known.get(projectId);
    if (hit && hit.at > Date.now() - 10000) { return hit.info; }
    const p = (async () => {
      const project = projectId ? await store.records.get('projects', projectId) : null;
      if (!project?.sealed || project.amendment?.status !== 'open') { return null; }
      if (await can(uid, 'contribute', { project })) { return null; }        // working on the amendment
      const versions = (await store.records.list('finding_versions', { projectId })).filter(v => v.revision === project.sealed.revision);
      return { revision: project.amendment.revision, versions: new Map<string, any>(versions.map(v => [v.findingId, v.snapshot])) };
    })();
    known.set(projectId, { at: Date.now(), info: p });
    return p;
  };
  // what a client sees (client-view.ts): only findings people stood behind, by the workspace's setting
  const filters = new Map<string, { at: number; test: Promise<((f: any) => boolean) | null> }>();
  const clientTest = (projectId: string) => {
    const hit = filters.get(projectId);
    if (hit && hit.at > Date.now() - 10000) { return hit.test; }
    const test = (async () => findingFilter(store, uid, projectId ? await store.records.get('projects', projectId).then(p => p && { ...p, id: projectId }) : null))();
    filters.set(projectId, { at: Date.now(), test });
    return test;
  };
  const one = async (f: Doc): Promise<Doc | null> => {
    const i = await info(f.projectId);
    const test = await clientTest(f.projectId);
    if (test && !test(f)) { return null; }
    if (!i) { return f; }
    if (f.amendmentRevision === i.revision) { return null; }
    const sealed = i.versions.get(f.id);
    return sealed ? { ...sealed, id: f.id } : f;
  };
  /** The findings removed in the amendment, as they were sealed (for a whole inspection's list). */
  const removed = async (projectId: string, present: Set<string>): Promise<Doc[]> => {
    const i = await info(projectId);
    if (!i) { return []; }
    return (Array.from(i.versions.entries()) as [string, any][]).filter(([id]) => !present.has(id)).map(([id, s]) => ({ ...s, id }));
  };
  return { one, removed };
}
