/**
 * The event catalogue (integrations plan I1; docs/EVENTS.md): what happened on the platform that another system may
 * want to act on, told by webhook (pushed, signed: api/maintenance.ts deliverWebhook) and kept in a pull feed for
 * systems that take no inbound calls (OT networks):
 *
 *   GET /v1/orgs/:orgId/events?cursor=&types=&limit=      api/events.ts
 *
 * Raised by the jobs worker from the records' changes (jobs/events.ts), so an event comes whatever made the change (a
 * person in the app, an AI scan, an import, a script). Each event is one row per organisation that may see it, in its
 * own table beside the records (api_events), numbered in order: the number is the feed's cursor. A change handled twice
 * raises its event once (each has a key). Kept 30 days. Professional and Enterprise only (none are kept on Community).
 *
 * Every event, in the feed and in a webhook's body:
 *   { id: "evt_<n>", event: "<type>", at: ISO, orgId, assetId, data: { ... } }
 */
import { Pool } from 'pg';
import { ensureSchema } from './schema';
import { randomBytes } from 'crypto';
import { Store } from './api/store';

export const EVENT_TYPES = [
  { type: 'finding.created', label: 'A finding is made', note: 'By a person, an AI scan or an import; told to the organisation doing the inspection' },
  { type: 'finding.checked', label: 'A finding is checked', note: 'A second person checked it; told to the organisation doing the inspection and the asset\'s owner' },
  { type: 'inspection.sealed', label: 'An inspection is sealed', note: 'Its final report approved (or an amendment closed): a new revision' },
  { type: 'report.signed', label: 'A report is signed', note: 'An approver signed a report: one event per signature' },
  { type: 'recommendation.approved', label: 'A recommendation is approved', note: 'It is now a work request (the same body as work-request.approved)' },
  { type: 'weather.alert', label: 'Severe weather or a disaster near an asset', note: 'An alert raised to look at the asset; data.alert.forecast: weather to come to an asset with defects open; data.alert.recommendation: the inspection proposed after it' },
  { type: 'sensor.alarm', label: 'A sensor past its limit', note: 'Raised, escalated (a warning became an alarm) and cleared (data.state); docs/SENSOR-ALARMS.md' },
] as const;
export type EventType = typeof EVENT_TYPES[number]['type'];
export const EVENT_NAMES: string[] = EVENT_TYPES.map(e => e.type);

/** How long events are kept in the feed. */
export const KEEP_DAYS = 30;
/** The feed only hands out events at least this old, so one numbered earlier but written a moment later isn't skipped. */
export const SETTLE_MS = 2000;

let pool: Pool | null = null;
let ready: Promise<void> | null = null;
export const SCHEMA = `
create table if not exists api_events (
  seq bigserial primary key,
  key text not null unique,
  org text not null,
  type text not null,
  asset text,
  data jsonb not null,
  at timestamptz not null default now()
);
create index if not exists api_events_org on api_events (org, seq);
create index if not exists api_events_at on api_events (at);
`;

export async function eventsDb(): Promise<Pool> {
  if (!pool) {
    pool = new Pool({ connectionString: String(process.env.DATABASE_URL), max: 3 });
    ready = ensureSchema(pool, 'events', SCHEMA, 'api_events');
  }
  await ready;
  return pool;
}

let lastPrune = 0;
async function pruneNow(db: Pool) {
  if (Date.now() - lastPrune < 3600e3) { return; }
  lastPrune = Date.now();
  await db.query(`delete from api_events where at < now() - make_interval(days => $1)`, [KEEP_DAYS]).catch(() => 0);
}

let tierAt = 0, tier: string = 'community';
async function tierNow(store: Store): Promise<string> {
  if (Date.now() - tierAt > 30e3) {
    const { editionTier } = require('./api/install-checks');
    tier = await editionTier(store).catch(() => tier);
    tierAt = Date.now();
  }
  return tier;
}
/** The envelope of a stored event. */
export const envelope = (r: any) => ({ id: `evt_${r.seq}`, event: r.type, at: new Date(r.at).toISOString(), orgId: r.org, assetId: r.asset || null, data: r.data });

/**
 * Raise an event: one row for each organisation (a key per event and organisation, so a change handled twice raises it
 * once), and a signed call to each of that organisation's webhooks that wants it. Nothing on Community.
 * Returns how many organisations were told.
 */
export async function publish(store: Store, e: { type: EventType, key: string, orgIds: (string | null | undefined)[], assetId?: string | null, data: any, by?: string | null }): Promise<number> {
  if ((await tierNow(store)) === 'community') { return 0; }
  const db = await eventsDb();
  const orgs = Array.from(new Set(e.orgIds.filter(Boolean))) as string[];
  let told = 0;
  for (const org of orgs) {
    const r = (await db.query(`insert into api_events (key, org, type, asset, data) values ($1, $2, $3, $4, $5) on conflict (key) do nothing returning seq, at, org, type, asset, data`,
      [`${org}~${e.key}`, org, e.type, e.assetId || null, JSON.stringify(e.data)])).rows[0];
    if (!r) { continue; }                                         // raised already
    told++;
    const hooks = (await store.records.list('webhooks', { orgId: org })).filter((h: any) => !h.deleted && (h.events || []).includes(e.type));
    if (hooks.length) {
      const { enqueue } = require('./work/queue');
      const payload = envelope(r);
      for (const h of hooks) {
        await enqueue(store, { type: 'webhook', uid: e.by || 'system', orgId: org, assetId: e.assetId || null, subject: `webhooks/${h.id}`,
          title: `Telling ${new URL(h.url).hostname}: ${e.type}`, input: { hookId: h.id, delivery: randomBytes(8).toString('hex'), payload } })
          .catch((x: any) => console.warn('event webhook', e.type, x?.message || x));
      }
    }
  }
  pruneNow(db).catch(() => 0);
  return told;
}

/** The organisation's latest events the caller may see, newest first (for people to look at: Admin). */
export async function latestEvents(orgId: string, n: number, canSee: (assetId: string | null) => Promise<boolean>) {
  const db = await eventsDb();
  const rows = (await db.query(`select seq, org, type, asset, data, at from api_events where org = $1 order by seq desc limit $2`, [orgId, Math.min(200, n * 5)])).rows;
  const seen = new Map<string, boolean>(), out: any[] = [];
  for (const r of rows) {
    if (out.length >= n) { break; }
    const k = r.asset || '';
    if (!seen.has(k)) { seen.set(k, await canSee(r.asset || null)); }
    if (seen.get(k)) { out.push(envelope(r)); }
  }
  return out;
}

/**
 * A page of an organisation's feed after the cursor, the events the caller may see (on assets they can read), oldest
 * first. cursor 'now': none, and the cursor to start from from now on. The cursor handed back moves past events the
 * caller can't see too.
 */
export async function readFeed(o: { orgId: string, cursor: string | null, types: string[] | null, limit: number,
                                     canSee: (assetId: string | null) => Promise<boolean> }) {
  const db = await eventsDb();
  pruneNow(db).catch(() => 0);
  const settled = `at < now() - make_interval(secs => ${SETTLE_MS / 1000})`;
  if (o.cursor === 'now') {
    const last = (await db.query(`select coalesce(max(seq), 0) as seq from api_events where org = $1 and ${settled}`, [o.orgId])).rows[0].seq;
    return { events: [], cursor: String(last), more: false };
  }
  let after = 0;
  if (o.cursor) {
    const m = /^(?:evt_)?(\d{1,18})$/.exec(o.cursor);
    if (!m) { throw Object.assign(new Error('cursor: the cursor a page of the feed handed back, or now'), { status: 400 }); }
    after = Number(m[1]);
  }
  const out: any[] = [];
  const seen = new Map<string, boolean>();
  let cursor = after, more = false;
  for (let round = 0; round < 10 && out.length < o.limit; round++) {
    const rows = (await db.query(`select seq, key, org, type, asset, data, at from api_events where org = $1 and seq > $2 and ${settled}
      ${o.types ? 'and type = any($4)' : ''} order by seq limit $3`, o.types ? [o.orgId, cursor, o.limit + 1, o.types] : [o.orgId, cursor, o.limit + 1])).rows;
    if (!rows.length) { more = false; break; }
    for (const r of rows) {
      if (out.length >= o.limit) { more = true; break; }
      cursor = Number(r.seq);
      const k = r.asset || '';
      if (!seen.has(k)) { seen.set(k, await o.canSee(r.asset || null)); }
      if (seen.get(k)) { out.push(envelope(r)); }
    }
    if (rows.length <= o.limit && out.length < o.limit) { more = false; break; }
    more = true;
  }
  return { events: out, cursor: String(cursor), more };
}
