/**
 * The security audit log (integrations plan I2; docs/AUDIT-LOG.md): who did what to an organisation's access and
 * settings, from where, and what was refused, for its security people and their monitoring (Splunk, Microsoft
 * Sentinel, Elastic: they pull GET /v1/orgs/:orgId/audit, api/audit.ts).
 *
 * Written by the API for every call that:
 *   - changes access or settings: roles, grants, members, invitations, service accounts, sign-in security, SSO, SCIM,
 *     allowed networks, webhooks, engagements, handovers, accountability, qualifications, signing settings, the
 *     operator's settings;
 *   - signs, seals, issues or locks a report, or raises a change request;
 *   - removes anything (every DELETE, and the deletion routes);
 *   - takes data out in bulk: the findings export, the sealed report, the asset register, what changed;
 *   - is refused: 401, 403, 429 (bad or expired tokens, MFA, networks, scopes, limits); the same refusal again within
 *     a minute counts on the first (repeats), as does reading what changed again within ten minutes.
 * Never a request's body (it may hold secrets): the method, the path, the outcome, who and from where.
 * In its own table (audit_log), numbered in order: the number is the cursor. Since the security review of 2026-11-30
 * (I6) it is evidence: append-only (a trigger refuses changes and removals), each entry chained to the one before by
 * a hash (checked by the installation check: verifyAuditChain), written before a change it records is let through
 * (an audited change is refused while the log can't be written), and kept: nothing is removed unless the installation
 * sets AUDIT_KEEP_DAYS, and then an entry records where the kept chain starts. AUDIT_LOG=off is ignored in production.
 */
import { Pool } from 'pg';
import { ensureSchema } from './schema';
import { clientIp } from './ip-allow';
import { Store } from './api/store';

export const KEEP_DAYS = Number(process.env.AUDIT_KEEP_DAYS) || 0;    // 0: kept (I6)
const OFF = () => process.env.AUDIT_LOG === 'off' && process.env.NODE_ENV !== 'production';
const S = '[^/]+';
const re = (s: string) => new RegExp(`^${s}/?$`);

/** What is written, and the action's name: [pattern, method (null: any but GET), action]. First match. */
const AUDITED: [RegExp, string | null, string][] = [
  [re(`/v1/orgs/${S}/(grants|staff)(/${S})?`), null, 'access.grant'],
  [re(`/v1/grants/${S}`), null, 'access.grant'],
  [re(`/v1/orgs/${S}/roles(/.*)?`), null, 'access.role'],
  [re(`/v1/roles/${S}(/.*)?`), null, 'access.role'],
  [re(`/v1/orgs/${S}/(members|people)(/.*)?`), null, 'access.member'],
  [re(`/v1/orgs/${S}/(invites|invitations)(/.*)?`), null, 'access.invitation'],
  [re(`/v1/(invites|invitations)(/.*)?`), null, 'access.invitation'],
  [re(`/v1/orgs/${S}/service-accounts(/.*)?`), null, 'access.service-account'],
  [re(`/v1/service-accounts/${S}(/.*)?`), null, 'access.service-account'],
  [re(`/v1/orgs/${S}/(security|sso|scim)(/.*)?`), null, 'security.sign-in'],
  [re(`/v1/orgs/${S}/members/${S}/mfa`), null, 'security.mfa-reset'],
  [re(`/v1/orgs/${S}/ip-allow`), null, 'security.networks'],
  [re(`/v1/operator/orgs/${S}/ip-allow`), null, 'security.networks'],
  [re(`/v1/orgs/${S}/webhooks`), null, 'integration.webhook'],
  [re(`/v1/orgs/${S}/data-export(/.*)?`), null, 'integration.data-export'],
  [re(`/v1/orgs/${S}/mqtt(/.*)?`), null, 'integration.mqtt'],
  [re(`/v1/orgs/${S}/gateways`), 'POST', 'integration.gateway'],
  [re(`/v1/gateways/(enrol|${S}/enrolment|${S}|${S}/certificate|${S}/certificate/rotate)`), null, 'integration.gateway'],
  [re(`/v1/webhooks/${S}(/.*)?`), null, 'integration.webhook'],
  [re(`/v1/orgs/${S}/(engagements|handovers|accountability|accountability-settings|deputies|owner|successor|qualifications|qualification-types|signing-settings|client-view|claim)(/.*)?`), null, 'governance'],
  [re(`/v1/(engagements|handovers|accountability|qualifications)/${S}(/.*)?`), null, 'governance'],
  [re(`/v1/reports/${S}/(reviewed|freeze|final|status)`), null, 'report.sign'],
  [re(`/v1/html-reports/${S}/(lock|issue)`), null, 'report.issue'],
  [re(`/v1/inspections/${S}/change-requests`), null, 'report.change-request'],
  [re(`/v1/change-requests/${S}(/.*)?`), null, 'report.change-request'],
  // personal data: erasing someone, reading the erasure register, a person's data taken out (security review G2, G7)
  [re(`/v1/operator/people/${S}/erase`), 'POST', 'privacy.erase'],
  [re(`/v1/operator/erasures(/.*)?`), 'GET', 'privacy.erasure-register'],
  [re(`/v1/operator/people/${S}/export`), 'GET', 'privacy.export'],
  [re(`/v1/operator/people`), 'GET', 'privacy.lookup'],
  [re(`/v1/me/export`), 'GET', 'privacy.export'],
  [re(`/v1/operator(/.*)?`), null, 'operator.setting'],
  [re(`/v1/deletion(/.*)?`), null, 'data.delete'],
  [re(`/v1/inspections/${S}/findings-export`), 'POST', 'data.export'],
  [re(`/v1/inspections/${S}/reports/final`), 'GET', 'data.export'],
  [re(`/v1/orgs/${S}/asset-register`), 'POST', 'data.register'],
  [re(`/v1/orgs/${S}/changes`), 'GET', 'data.changes'],
  [re(`/v1/me/(sessions|second-steps)(/.*)?`), null, 'security.own-sign-in'],
  // accepting the terms of use and privacy notice (legal.ts), and the Oceans.ai terms an operator accepts (operator.ts)
  [re(`/v1/legal/accept`), 'POST', 'legal.accept'],
  [re(`/v1/operator/oceans-terms`), 'POST', 'legal.accept'],
  // the standards an inspection's record is judged by (the security review of 2026-11-30, I7)
  [re(`/v1/orgs/${S}/(thickness-rules|profiles|adopt-classes|packs|schedules|standards-values|standard-values)(/.*)?`), null, 'standards.setting'],
  [re(`/v1/(profiles|asset-profiles)/${S}(/.*)?`), null, 'standards.setting'],
  [re(`/v1/orgs/${S}`), 'PATCH', 'organisation.setting'],
  [re(`/v1/datasets/delete`), null, 'data.delete'],
  [re(`/v1/items/(delete|move)`), null, 'data.delete'],
  [re(`/v1/images/${S}/annotations/remove`), null, 'data.delete'],
];

export function actionOf(method: string, path: string): string | null {
  for (const [p, m, action] of AUDITED) {
    if ((m ? method === m : method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') && p.test(path)) { return action; }
  }
  return method === 'DELETE' ? 'data.delete' : null;
}

export const SCHEMA = `
create table if not exists audit_log (
  seq bigserial primary key,
  at timestamptz not null default now(),
  orgs text[] not null default '{}',
  actor text,
  actor_name text,
  actor_kind text,
  ip text,
  method text not null,
  path text not null,
  action text not null,
  status integer not null,
  outcome text not null,
  code text,
  repeats integer not null default 0,
  user_agent text
);
create index if not exists audit_log_orgs on audit_log using gin (orgs);
create index if not exists audit_log_at on audit_log (at);
alter table audit_log add column if not exists prev_hash text;
alter table audit_log add column if not exists hash text;
alter table audit_log add column if not exists pii_salt text;
alter table audit_log add column if not exists pii_digest text;
create or replace function audit_log_guard() returns trigger as $$
begin
  if TG_OP = 'DELETE' then
    if current_setting('deepdive.audit_prune', true) = 'on' then return OLD; end if;
    raise exception 'the audit log is append-only';
  end if;
  if (NEW.seq, NEW.at, NEW.orgs, NEW.actor, NEW.actor_kind, NEW.method, NEW.path, NEW.action, NEW.status, NEW.outcome,
      NEW.code, NEW.prev_hash, NEW.hash, NEW.pii_digest) is distinct from (OLD.seq, OLD.at, OLD.orgs, OLD.actor, OLD.actor_kind,
      OLD.method, OLD.path, OLD.action, OLD.status, OLD.outcome, OLD.code, OLD.prev_hash, OLD.hash, OLD.pii_digest) then
    raise exception 'audit log entries are not changed (only counted again)';
  end if;
  -- an entry's personal details (name, address, browser) may only be cleared, with their salt, on an entry whose chain
  -- holds their digest (retention and erasure, security review G2/G6): never changed to something else
  if (NEW.actor_name, NEW.ip, NEW.user_agent, NEW.pii_salt) is distinct from (OLD.actor_name, OLD.ip, OLD.user_agent, OLD.pii_salt) then
    if OLD.pii_digest is null or NEW.pii_salt is not null
       or (NEW.ip is not null and NEW.ip is distinct from OLD.ip) or (NEW.user_agent is not null and NEW.user_agent is distinct from OLD.user_agent)
       or (NEW.actor_name is not null and NEW.actor_name is distinct from OLD.actor_name and NEW.actor_name !~ '^Former user #[0-9]+$') then
      raise exception 'an audit entry''s personal details are only cleared';
    end if;
  end if;
  return NEW;
end $$ language plpgsql;
drop trigger if exists audit_log_guard on audit_log;
create trigger audit_log_guard before update or delete on audit_log for each row execute function audit_log_guard();
`;
let pool: Pool | null = null, ready: Promise<void> | null = null;
export async function auditDb(): Promise<Pool> {
  if (!pool) {
    pool = new Pool({ connectionString: String(process.env.DATABASE_URL), max: 3 });
    ready = ensureSchema(pool, 'audit', SCHEMA, 'audit_log');
  }
  await ready;
  return pool;
}
let lastPrune = 0;
/** Only when the installation sets AUDIT_KEEP_DAYS: the entries older removed, an entry first recording the hash the kept
 *  chain starts from (so it can still be checked). */
function prune(db: Pool) {
  if (!KEEP_DAYS || Date.now() - lastPrune < 3600e3) { return; }
  lastPrune = Date.now();
  (async () => {
    const last = (await db.query(`select seq, hash from audit_log where at < now() - make_interval(days => $1) order by seq desc limit 1`, [KEEP_DAYS])).rows[0];
    if (!last) { return; }
    await chained(db, { actor: null, actorName: 'deepdive', actorKind: 'system', ip: null, method: 'SYSTEM', path: '/audit/prune', action: 'audit.pruned',
                        status: 200, outcome: 'done', code: `before ${last.seq}: ${last.hash || ''}`, userAgent: null }, []);
    const c = await db.connect();
    try {
      await c.query('begin'); await c.query(`set local deepdive.audit_prune = 'on'`);
      await c.query('delete from audit_log where seq <= $1', [last.seq]); await c.query('commit');
    } catch (e) { await c.query('rollback').catch(() => null); throw e; } finally { c.release(); }
  })().catch(e => console.warn('audit prune', e?.message || e));
}

/** An entry's hash: the one before's, and everything it says (not its repeats, counted later). */
function entryHash(prev: string, e: { at: string, orgs: string[], actor: any, actor_name: any, actor_kind: any, ip: any, method: string, path: string,
                                      action: string, status: number, outcome: string, code: any, user_agent: any, pii_digest?: any }): string {
  const { createHash } = require('crypto');
  // since the personal details went into their own digest (pii_digest, below): the chain holds the digest, so they can
  // be cleared later (an address after AUDIT_ADDRESS_DAYS, a name on erasure) without breaking it
  if (e.pii_digest) {
    return createHash('sha256').update(prev + '|2|' + JSON.stringify([e.at, [...(e.orgs || [])], e.actor ?? null, e.actor_kind ?? null,
      e.method, e.path, e.action, Number(e.status), e.outcome, e.code ?? null, e.pii_digest])).digest('hex');
  }
  return createHash('sha256').update(prev + '|' + JSON.stringify([e.at, [...(e.orgs || [])], e.actor ?? null, e.actor_name ?? null, e.actor_kind ?? null,
    e.ip ?? null, e.method, e.path, e.action, Number(e.status), e.outcome, e.code ?? null, e.user_agent ?? null])).digest('hex');
}
/** The digest of an entry's personal details, with its salt (cleared with them). */
function piiDigest(salt: string, e: { actor_name: any, ip: any, user_agent: any }): string {
  const { createHash } = require('crypto');
  return createHash('sha256').update(salt + '|' + JSON.stringify([e.actor_name ?? null, e.ip ?? null, e.user_agent ?? null])).digest('hex');
}

/** Written at the end of the chain, under a lock (one at a time across the installation's processes). */
async function chained(db: Pool, e: any, orgs: string[]): Promise<number> {
  const c = await db.connect();
  try {
    await c.query('begin');
    await c.query('select pg_advisory_xact_lock(7316102)');
    const prev = (await c.query('select hash from audit_log where hash is not null order by seq desc limit 1')).rows[0]?.hash || '';
    const at = new Date().toISOString();
    const row = { at, orgs, actor: e.actor, actor_name: e.actorName, actor_kind: e.actorKind, ip: e.ip, method: e.method, path: String(e.path).slice(0, 500),
                  action: e.action, status: e.status, outcome: e.outcome, code: e.code, user_agent: e.userAgent };
    const salt = require('crypto').randomBytes(16).toString('hex');
    const pii_digest = piiDigest(salt, row);
    const hash = entryHash(prev, { ...row, pii_digest });
    const seq = Number((await c.query(`insert into audit_log (at, orgs, actor, actor_name, actor_kind, ip, method, path, action, status, outcome, code, user_agent, prev_hash, hash, pii_salt, pii_digest)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) returning seq`,
      [at, orgs, row.actor, row.actor_name, row.actor_kind, row.ip, row.method, row.path, row.action, row.status, row.outcome, row.code, row.user_agent, prev || null, hash,
       salt, pii_digest])).rows[0].seq);
    await c.query('commit');
    return seq;
  } catch (x) { await c.query('rollback').catch(() => null); throw x; } finally { c.release(); }
}

/** The chain checked, oldest first (the installation check): each entry's hash, and its link to the one before. */
export async function verifyAuditChain(limit = 500000): Promise<{ ok: boolean, entries: number, from: number | null, brokenAt: number | null, why: string | null }> {
  const db = await auditDb();
  const rows = (await db.query(`select * from audit_log where hash is not null order by seq limit $1`, [limit])).rows;
  let prev: string | null = null;
  for (const r of rows) {
    if (prev !== null && (r.prev_hash || '') !== prev) { return { ok: false, entries: rows.length, from: Number(rows[0].seq), brokenAt: Number(r.seq), why: 'an entry before it is missing or changed' }; }
    const h = entryHash(r.prev_hash || '', { ...r, at: new Date(r.at).toISOString() });
    if (h !== r.hash) { return { ok: false, entries: rows.length, from: Number(rows[0].seq), brokenAt: Number(r.seq), why: 'it was changed' }; }
    // its personal details, while they are kept (their salt with them), still those its digest was made of
    if (r.pii_digest && r.pii_salt && piiDigest(r.pii_salt, r) !== r.pii_digest) {
      return { ok: false, entries: rows.length, from: Number(rows[0].seq), brokenAt: Number(r.seq), why: 'its name, address or browser was changed' };
    }
    prev = r.hash;
  }
  return { ok: true, entries: rows.length, from: rows.length ? Number(rows[0].seq) : null, brokenAt: null, why: null };
}

// ---------- which organisations an entry concerns
const names = new Map<string, { at: number, v: any }>();
async function cached<T>(key: string, get: () => Promise<T>): Promise<T> {
  const hit = names.get(key);
  if (hit && Date.now() - hit.at < 60e3) { return hit.v; }
  const v = await get().catch(() => null as any);
  if (names.size > 5000) { names.clear(); }
  names.set(key, { at: Date.now(), v });
  return v;
}
async function orgsOf(store: Store, path: string, uid: string | null, account: any): Promise<string[]> {
  const out = new Set<string>();
  const m = /^\/v1\/(?:operator\/)?orgs\/([^/]+)/.exec(path);
  if (m) { out.add(decodeURIComponent(m[1])); }
  const byRecord: [RegExp, string, (d: any) => string | null][] = [
    [/^\/v1\/service-accounts\/([^/]+)/, 'service_accounts', d => d?.orgId], [/^\/v1\/grants\/([^/]+)/, 'role_grants', d => d?.orgId],
    [/^\/v1\/roles\/([^/]+)/, 'functional_roles', d => d?.orgId], [/^\/v1\/webhooks\/([^/]+)/, 'webhooks', d => d?.orgId],
    [/^\/v1\/(?:inspections|projects)\/([^/]+)/, 'projects', d => d?.domain || d?.ownerOrg], [/^\/v1\/assets\/([^/]+)/, 'assets', d => d?.domain || d?.ownerOrg],
    [/^\/v1\/reports\/([^/]+)/, 'reports', d => d?.domain], [/^\/v1\/engagements\/([^/]+)/, 'engagements', d => d?.clientOrg || d?.orgId],
  ];
  for (const [r, kind, org] of byRecord) {
    const x = r.exec(path);
    if (x) { const o = await cached(`${kind}/${x[1]}`, async () => org(await store.records.get(kind as any, decodeURIComponent(x[1])))); if (o) { out.add(o); } }
  }
  if (account?.orgId) { out.add(account.orgId); }
  if (!out.size && uid) {
    // a person's refusal or own sign-in settings: their organisations
    const ms = await cached(`m/${uid}`, () => store.records.list('memberships', { uid }));
    (ms || []).filter((x: any) => x.status !== 'ended' && !x.end).forEach((x: any) => out.add(x.orgId));
  }
  return [...out].filter(Boolean).slice(0, 20);
}

// ---------- writing
const recent = new Map<string, { seq: Promise<number>, at: number }>();
async function write(store: Store, e: any) {
  // the same refusal again within a minute (a feed polled: within ten): counted on the first. Checked and claimed
  // before anything is awaited, so a repeat arriving while the first is written counts on it
  const polled = e.action === 'data.changes';
  const keyed = e.outcome === 'denied' || polled;
  const key = keyed ? `${e.actor || e.ip}|${e.code}|${e.method}|${e.path.replace(/\/[A-Za-z0-9_-]{16,}/g, '/:id')}` : '';
  const hit = keyed ? recent.get(key) : undefined;
  let claim: ((seq: number) => void) | null = null;
  if (keyed && !(hit && Date.now() - hit.at < (polled ? 600e3 : 60e3))) {
    if (recent.size > 10000) { recent.clear(); }
    recent.set(key, { seq: new Promise<number>(r => { claim = r; }), at: Date.now() });
  }
  const db = await auditDb();
  prune(db);
  if (keyed && !claim) {
    const seq = await hit!.seq;
    if (seq) { await db.query('update audit_log set repeats = repeats + 1 where seq = $1', [seq]); }
    return;
  }
  try {
    const orgs = await orgsOf(store, e.path, e.actor, e.account);
    const seq = await chained(db, e, orgs);
    if (claim) { (claim as any)(seq); }
  } catch (x) {
    if (claim) { (claim as any)(0); }
    throw x;
  }
}

/** The API's middleware: put first (after CORS), so refusals before sign-in are seen too. */
export function auditTrail(store: Store) {
  return async (req: any, res: any, next: any) => {
    if (OFF() || !String(req.path).startsWith('/v1/')) { next(); return; }
    // a change it records is let through only while it can be written (I6: fail closed)
    const pathNow = (req.originalUrl || req.url || '').split('?')[0];
    if (actionOf(req.method, pathNow) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      try { await (await auditDb()).query('select 1'); }
      catch { res.status(503).json({ message: 'The audit log can\'t be written just now: changes it records are refused until it can', code: 'audit-unavailable' }); return; }
    }
    // the refusal's code (mfa-required, ip-not-allowed, insufficient-scope, rate-limited…), as the answer is written
    const json = res.json.bind(res);
    res.json = (b: any) => { if (res.statusCode >= 400 && b && typeof b === 'object') { res.locals.refusalCode = b.code || null; } return json(b); };
    res.on('finish', () => {
      const path = (req.originalUrl || req.url || '').split('?')[0];
      const status = res.statusCode;
      const denied = status === 401 || status === 403 || status === 429;
      const action = actionOf(req.method, path);
      if (!denied && (status >= 400 || !action)) { return; }       // not audited, or a failed change (it changed nothing)
      const account = res.locals?.service || null, uid = res.locals?.uid || null;
      const operatorPath = path.startsWith('/v1/operator/');
      write(store, {
        actor: uid, account, actorName: account ? `${account.name} (service account)` : res.locals?.caller?.name || res.locals?.caller?.email || null,
        actorKind: account ? 'service-account' : uid ? (operatorPath ? 'operator' : 'person') : null,
        ip: clientIp(req), method: req.method, path, action: action || 'call', status,
        outcome: denied ? 'denied' : 'done', code: denied ? (res.locals?.refusalCode || (status === 401 ? 'unauthenticated' : status === 429 ? 'rate-limited' : null)) : null,
        userAgent: String(req.get('user-agent') || '').slice(0, 200),
      }).catch(e => console.warn('audit log', e?.message || e));
    });
    next();
  };
}

/** A page of an organisation's entries after the cursor, oldest first (or newest first: latest). */
export async function auditPage(o: { orgId: string | null, cursor: string | null, limit: number, outcome?: string | null, action?: string | null,
                                     actor?: string | null, since?: string | null, latest?: boolean }) {
  const db = await auditDb();
  const where: string[] = [], args: any[] = [];
  const arg = (v: any) => { args.push(v); return `$${args.length}`; };
  if (o.orgId) { where.push(`orgs @> array[${arg(o.orgId)}]::text[]`); }
  if (o.outcome) { where.push(`outcome = ${arg(o.outcome)}`); }
  if (o.action) { where.push(`action like ${arg(o.action.replace(/[%_]/g, '') + '%')}`); }
  if (o.actor) { where.push(`actor = ${arg(o.actor)}`); }
  if (o.since) { where.push(`at >= ${arg(new Date(o.since))}`); }
  if (o.latest) {
    const rows = (await db.query(`select * from audit_log ${where.length ? 'where ' + where.join(' and ') : ''} order by seq desc limit ${arg(o.limit)}`, args)).rows;
    return { entries: rows.map(view), cursor: null as string | null, more: false };
  }
  if (o.cursor === 'now') {
    const last = (await db.query(`select coalesce(max(seq), 0) as seq from audit_log where at < now() - interval '2 seconds'`)).rows[0].seq;
    return { entries: [], cursor: String(last), more: false };
  }
  if (o.cursor && !/^\d{1,18}$/.test(o.cursor)) { throw Object.assign(new Error('cursor: the cursor a page handed back, or now'), { status: 400 }); }
  where.push(`seq > ${arg(Number(o.cursor || 0))}`, `at < now() - interval '2 seconds'`);
  const rows = (await db.query(`select * from audit_log where ${where.join(' and ')} order by seq limit ${arg(o.limit + 1)}`, args)).rows;
  const page = rows.slice(0, o.limit);
  return { entries: page.map(view), cursor: page.length ? String(page[page.length - 1].seq) : String(o.cursor || 0), more: rows.length > o.limit };
}
const view = (r: any) => ({ id: `aud_${r.seq}`, seq: Number(r.seq), at: new Date(r.at).toISOString(), action: r.action, outcome: r.outcome, status: r.status,
  code: r.code || null, method: r.method, path: r.path, actor: r.actor ? { id: r.actor, name: r.actor_name || null, kind: r.actor_kind || null } : null,
  ip: r.ip || null, userAgent: r.user_agent || null, repeats: r.repeats || 0, orgIds: r.orgs || [] });

/**
 * Entries' addresses and browsers cleared after AUDIT_ADDRESS_DAYS (90 by default; security review G6), with their
 * salt: the chain still holds their digest. How many were cleared.
 */
export async function clearOldAddresses(): Promise<number> {
  const days = Math.max(1, Number(process.env.AUDIT_ADDRESS_DAYS) || 90);
  const db = await auditDb();
  const r = await db.query(`update audit_log set ip = null, user_agent = null, pii_salt = null
                            where pii_digest is not null and pii_salt is not null and at < now() - make_interval(days => $1)`, [days]);
  return r.rowCount || 0;
}

/** A person erased (erasure.ts): their name in the log replaced by "Former user #n", their addresses cleared. */
export async function eraseActor(uid: string, label: string): Promise<number> {
  const db = await auditDb();
  const r = await db.query(`update audit_log set actor_name = $2, ip = null, user_agent = null, pii_salt = null where actor = $1 and pii_digest is not null`, [uid, label]);
  return r.rowCount || 0;
}

