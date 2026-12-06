/**
 * A person's personal data: erased everywhere, or handed to them (security review G2, G7; decided 2026-11-30; docs/PRIVACY.md).
 *
 * Erasure (an installation's operators, on a person's request or when the law asks):
 * - their account goes: the sign-in account (Keycloak), the profile and its photo, sessions, notifications,
 *   memberships and roles, qualifications, invitations to their email, problem reports, provisioning records;
 * - wherever their work is kept for others (comments, history, findings, recommendations, data sets…), their name and
 *   email beside their id become "Former user #n", and their full name in texts (history lines, notification titles,
 *   email subjects) too; the audit log's entries name them "Former user #n", their addresses cleared;
 * - kept as they are, under the legal obligation to keep signed records: a sealed inspection's report, its seal and
 *   its sealed history (their signature with their name; the issued PDF);
 * - the erasure register (operators only, every reading in the audit log) says which number they became, when, who
 *   erased them, and which sealed reports they signed: no name, no email.
 *
 *   POST /v1/operator/people/:uid/erase      { confirm: <their email> }   → { n, label, records, sealedReports }
 *   GET  /v1/operator/erasures                the register
 *   GET  /v1/operator/people/:uid/export      what the installation holds about them (a subject access request)
 *   GET  /v1/me/export                        one's own
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { handler } from './http';
import { requireOperator } from './operator';

const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9_.@:-]{3,128}$/.test(v);
async function db() { const { envDb } = require('../environment/env-db'); return envDb(); }

/** The fields that name an actor by id; their name and email siblings are rewritten. */
const ACTOR_KEYS = ['uid', 'id', 'by', 'byUid', 'userId', 'authorId', 'createdBy', 'updatedBy', 'lastUpdatedBy', 'deletedBy', 'linkedBy', 'assignedTo',
  'resolvedBy', 'confirmedBy', 'appliedBy', 'invitedBy', 'invited_by', 'proposedBy', 'decidedBy', 'raisedBy', 'reviewedBy', 'approvedBy', 'submittedBy',
  'requestedBy', 'editedBy', 'startedBy', 'nominatedBy', 'verifiedBy', 'addedBy', 'grantedBy', 'endedBy', 'cancelledBy', 'acceptedBy', 'declinedBy',
  'setBy', 'statusBy', 'sealedBy', 'withdrawnBy', 'successor', 'actor'];
const NAME_KEY = /^(name|displayName|actorName|.*Name)$/;
const EMAIL_KEY = /^(email|.*Email)$/;
/** Never changed: a sealed record keeps its signatures (and its fingerprint holds the report as sealed). */
const SEALED_KINDS = new Set(['seals', 'finding_versions']);

/** The record with the person's identity replaced: { changed, data }. */
export function scrub(data: any, uid: string, label: string, names: string[], emails: string[]): { changed: boolean, data: any } {
  let changed = false;
  const lowerEmails = emails.map(e => e.toLowerCase());
  const nameRe = names.length ? new RegExp(names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null;
  const text = (s: string) => {
    let t = s;
    if (nameRe) { t = t.replace(nameRe, label); }
    for (const e of emails) { t = t.split(e).join(label); }
    if (t !== s) { changed = true; }
    return t;
  };
  const walk = (v: any, parentKey = ''): any => {
    if (Array.isArray(v)) {
      // a list of their uid (mentions, members): kept (only an id); a list of emails: theirs dropped
      return v.map(x => walk(x, parentKey)).filter(x => !(typeof x === 'string' && lowerEmails.includes(x.toLowerCase()) && (changed = true)));
    }
    if (v && typeof v === 'object') {
      if (v.$time) { return v; }
      const mine = ACTOR_KEYS.some(k => v[k] === uid);
      const out: any = {};
      for (const [k, x] of Object.entries(v)) {
        // a map keyed by their uid (organisations.people): its name and email
        if (k === uid && x && typeof x === 'object' && !Array.isArray(x)) {
          const y: any = { ...(x as any) };
          for (const f of Object.keys(y)) {
            if (NAME_KEY.test(f) && typeof y[f] === 'string') { y[f] = label; changed = true; }
            if (EMAIL_KEY.test(f) && y[f]) { y[f] = null; changed = true; }
          }
          out[k] = walk(y, k);
          continue;
        }
        if (mine && typeof x === 'string' && (NAME_KEY.test(k) || EMAIL_KEY.test(k))) {
          if (NAME_KEY.test(k) && x !== label) { out[k] = label; changed = true; continue; }
          if (EMAIL_KEY.test(k)) { out[k] = null; changed = true; continue; }
        }
        // a field named after the actor field (raisedBy → raisedByName; createdBy → createdByName)
        if (typeof x === 'string' && /Name$/.test(k) && v[k.replace(/Name$/, '')] === uid) { out[k] = label; changed = true; continue; }
        out[k] = typeof x === 'string' ? text(x) : walk(x, k);
      }
      return out;
    }
    return v;
  };
  const out = walk(data);          // (walked first: it is what sets changed)
  return { changed, data: out };
}

async function nextNumber(store: Store): Promise<number> {
  let n = 0;
  await store.records.create('installation', 'erasure-counter', { n: 0 }).catch(() => null);
  await store.records.update('installation', 'erasure-counter', cur => { n = (Number(cur?.n) || 0) + 1; return { n }; });
  return n;
}

/** Which sealed reports they signed (the register says so; the reports keep their names). */
async function sealedSignedBy(uid: string): Promise<any[]> {
  const d = await db();
  const rows = (await d.query(`select id, data from records where kind = 'seals' and (data->'approvers' @> $1::jsonb or data->'reviewers' @> $1::jsonb or data->>'sealedBy' = $2)`,
                              [JSON.stringify([{ id: uid }]), uid])).rows;
  return rows.map((r: any) => ({ sealId: r.id, reportId: r.data.reportId || null, projectId: r.data.projectId || null, orgId: r.data.orgId || null,
                                 revision: r.data.revision || null, title: r.data.reportTitle || r.data.title || null, sealedAt: r.data.sealedAt || r.data.at || null }));
}

export async function erasePerson(store: Store, operatorUid: string, uid: string, confirm: string) {
  await requireOperator(store, operatorUid);
  if (!okId(uid)) { throw new AccessError(400, 'Which person (their id)'); }
  if (uid === operatorUid) { throw new AccessError(400, 'An operator can\'t erase themselves: another operator does'); }
  if (await store.records.get('operators', uid)) { throw new AccessError(409, 'This person is one of the installation\'s operators: remove them as operator first'); }
  const user: any = await store.records.get('users', uid);
  const kc = require('../identity/keycloak-admin');
  const kcUser: any = kc.keycloakConfigured() ? await kc.userOf(uid).catch(() => null) : null;
  const email = String(user?.email || kcUser?.email || '').toLowerCase();
  if (!user && !kcUser) { throw new AccessError(404, 'No such person'); }
  if (!email || String(confirm || '').trim().toLowerCase() !== email) { throw new AccessError(400, 'Confirm with the person\'s email address'); }
  const names = [user?.displayName, [user?.firstName, user?.lastName].filter(Boolean).join(' '), [kcUser?.firstName, kcUser?.lastName].filter(Boolean).join(' ')]
    .map(x => String(x || '').trim()).filter(x => x.length >= 4 && x.toLowerCase() !== email);
  const emails = [email].filter(Boolean);
  const n = await nextNumber(store);
  const label = `Former user #${n}`;
  const sealedReports = await sealedSignedBy(uid);
  const sealedReportIds = new Set(sealedReports.map(s => s.reportId).filter(Boolean));
  const d = await db();

  // 1. their own records, gone
  const { removeFile, pathOf } = require('./files');
  if (pathOf(user?.photoURL)) { await removeFile(pathOf(user.photoURL)).catch(() => null); }
  for (const q of await store.records.list('qualifications', { uid }).catch(() => [] as any[])) {
    if (pathOf(q.certificate || q.file)) { await removeFile(pathOf(q.certificate || q.file)).catch(() => null); }
  }
  const own = await d.query(`delete from records where
      (kind in ('users', 'operators') and id = $1)
   or (kind in ('session_activity', 'memberships', 'role_grants', 'qualifications', 'problem_reports', 'history_views', 'history_reveals', 'work', 'scim_users') and data->>'uid' = $1)
   or (kind in ('notifications', '3D_notification', 'history') and data->>'userId' = $1)
   or (kind in ('invitations', 'org_invites', 'prospective_members', 'scim_users') and lower(data->>'email') = $2)`, [uid, email]);

  // 2. their name and email wherever their work is kept for others (sealed records as they are)
  const like = [`%${uid}%`, ...emails.map(e => `%${e}%`), ...names.map(x => `%${x}%`)];
  const rows = (await d.query(`select kind, id, data from records where data::text ilike any($1::text[]) and kind <> all($2::text[])`,
                              [like, [...SEALED_KINDS]])).rows;
  let changed = 0;
  for (const r of rows) {
    if (r.kind === 'reports' && (sealedReportIds.has(r.id) || r.data?.sealed)) { continue; }      // a sealed report: as signed
    if (r.kind === 'installation' && /^seal-chain--/.test(r.id)) { continue; }
    const s = scrub(r.data, uid, label, names, emails);
    if (s.changed) {
      await d.query(`update records set data = $3 where kind = $1 and id = $2`, [r.kind, r.id, JSON.stringify(s.data)]);
      changed++;
    }
  }
  // 3. elsewhere: the audit log, sensors' corrections, the sign-in account
  const audit = await require('../audit').eraseActor(uid, label).catch(() => 0);
  await d.query(`update sensor_corrections set by = $2 where by = $1`, [uid, label]).catch(() => null);
  const signIn = kcUser ? await kc.deleteUser(uid).catch(() => false) : false;

  // 4. the register: their number, when, who, the sealed reports they signed (no name, no email)
  const entry = { n, label, at: new Date().toISOString(), by: operatorUid, records: { removed: own.rowCount || 0, changed, audit }, signInRemoved: !!signIn,
                  sealedReports, basis: sealedReports.length ? 'Sealed reports keep their signature and name: a legal obligation to keep signed records' : null };
  await store.records.create('erasures' as any, `erasure-${n}`, entry);
  return entry;
}

/** What the installation holds about a person: their own records, and where their name is on others' work. */
export async function exportPerson(store: Store, uid: string) {
  const d = await db();
  const user: any = await store.records.get('users', uid);
  const email = String(user?.email || '').toLowerCase();
  const own = (await d.query(`select kind, id, data from records where
      (kind in ('users', 'operators') and id = $1)
   or (kind in ('session_activity', 'memberships', 'role_grants', 'qualifications', 'problem_reports', 'work', 'scim_users', 'accountability', 'handovers') and data->>'uid' = $1)
   or (kind in ('notifications', 'history') and data->>'userId' = $1)
   or (kind in ('invitations', 'org_invites', 'prospective_members') and lower(data->>'email') = $2)
   order by kind, id limit 20000`, [uid, email])).rows.map((r: any) => ({ kind: r.kind, id: r.id, data: r.kind === 'users' ? (({ idToken, ...x }: any) => x)(r.data) : r.data }));
  const comments = (await d.query(`select id, data->>'projectId' as "projectId", data->>'text' as text, data->'createdAt' as at from records
                                   where kind = 'comments' and data->>'authorId' = $1 order by id limit 20000`, [uid])).rows;
  // their work kept for others: which records name them, by kind and field (the records belong to their organisations)
  const keys = ACTOR_KEYS.filter(k => !['id', 'uid'].includes(k));
  const refs = (await d.query(`select kind, count(*)::int as n from records where kind not in ('users', 'comments')
                               and (${keys.map((_k, i) => `data->>$${i + 2} = $1`).join(' or ')}) group by kind order by 2 desc`, [uid, ...keys])).rows;
  const audit = await (async () => {
    const { auditDb } = require('../audit');
    const a = await auditDb();
    return (await a.query(`select seq, at, action, outcome, method, path, ip, user_agent from audit_log where actor = $1 order by seq desc limit 5000`, [uid])).rows;
  })().catch(() => []);
  return { about: { uid, email: email || null, name: user?.displayName || null, exportedAt: new Date().toISOString() },
           note: 'Your own records in full; your comments; how many records of each kind name you as the one who did something (they belong to your organisations, which can give you them); your entries in the security audit log.',
           records: own, comments, namedIn: refs, auditLog: audit };
}

export function erasureRoutes(store: Store): Router {
  const r = Router();
  r.post('/v1/operator/people/:uid/erase', handler(async (req, res) => {
    res.json(await erasePerson(store, res.locals.uid, String(req.params.uid), String(req.body?.confirm || '')));
  }));
  // a person found by email (operators): who they are and where they belong, before an export or an erasure
  r.get('/v1/operator/people', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    const email = String(req.query?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) { throw new AccessError(400, 'Their email address'); }
    const d = await db();
    const u = (await d.query(`select id, data from records where kind = 'users' and lower(data->>'email') = $1 limit 1`, [email])).rows[0];
    if (!u) { return res.json({ person: null }); }
    const orgs = (await d.query(`select o.id, o.data->>'name' as name from records m join records o on o.kind = 'organisations' and o.id = m.data->>'orgId'
                                  where m.kind = 'memberships' and m.data->>'uid' = $1 and coalesce(m.data->>'status', 'active') <> 'ended'`, [u.id])).rows;
    res.json({ person: { uid: u.id, email: u.data.email, name: u.data.displayName || null, operator: !!(await store.records.get('operators', u.id)),
                         organisations: orgs, signedSealed: (await sealedSignedBy(u.id)).length } });
  }));
  r.get('/v1/operator/erasures', handler(async (_req, res) => {
    await requireOperator(store, res.locals.uid);
    const all = (await store.records.list('erasures' as any)).sort((a: any, b: any) => (b.n || 0) - (a.n || 0));
    res.json({ erasures: all });
  }));
  r.get('/v1/operator/people/:uid/export', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    if (!okId(req.params.uid)) { throw new AccessError(400, 'Which person (their id)'); }
    res.setHeader('Content-Disposition', `attachment; filename="deepdive-person-${req.params.uid}.json"`);
    res.json(await exportPerson(store, String(req.params.uid)));
  }));
  r.get('/v1/me/export', handler(async (_req, res) => {
    res.setHeader('Content-Disposition', 'attachment; filename="deepdive-my-data.json"');
    res.json(await exportPerson(store, res.locals.uid));
  }));
  return r;
}
