/**
 * Maintenance, both ways (the assess-and-decide plan, steps 3 and 4; docs/MAINTENANCE.md): a generic API any
 * maintenance system (CMMS) can use, named connectors later (the user's decision, 2026-11-24).
 *
 * Out: an approved recommendation (recommendations.ts) is a work request: pulled by the maintenance system, or pushed
 * to it by a signed webhook (the asset owner's and the workspace's, each their own); acknowledged with its own work
 * order number. Assets and tags carry the maintenance
 * system's references (functional location, equipment number) so it knows where the work is.
 *
 *   PUT  /v1/assets/:id/external-refs        { refs: [{ system, kind: floc | equipment | other, id }] }: the asset's editors
 *   PUT  /v1/tags/:id/external-refs          the same, for an asset tag: its asset's editors
 *   GET  /v1/orgs/:orgId/work-requests       ?status=approved,sent,...&since=ISO: those on assets the caller sees
 *   GET  /v1/work-requests/:id
 *   POST /v1/work-requests/:id/ack           { system, workOrder }: taken into the maintenance system (approved → sent)
 *   GET  /v1/orgs/:orgId/webhooks            the organisation's (administrators), secrets never shown again
 *   POST /v1/orgs/:orgId/webhooks            { url, events? } → { id, secret } (once); DELETE /v1/webhooks/:id
 *   PUT  /v1/webhooks/:id                    { events }; POST /v1/webhooks/:id/test: a signed "ping"
 *        events: the work requests', and on Professional and Enterprise the event catalogue's (events.ts, docs/EVENTS.md)
 *
 * Webhook calls: POST url, JSON { event, at, workRequest }, headers X-DeepDive-Event, X-DeepDive-Delivery,
 * X-DeepDive-Timestamp, X-DeepDive-Signature: sha256=<HMAC-SHA256 of "<timestamp>.<body>" with the secret>. Retried by
 * the work queue; each attempt kept (webhook_deliveries). Only https, and never to a private or local address, unless
 * the installation allows it (WEBHOOKS_ALLOW_PRIVATE=1: local development).
 *
 * In: what maintenance did, from the maintenance system (its service account) or recorded in the app.
 *
 *   POST /v1/maintenance/updates   { workRequestId? | system + workOrder, orgId (when neither matches), status?,
 *                                    outcome?, completedAt?, notes?, severityFound?, hours?, parts?, idempotencyKey? }
 *        matched: applied to its recommendation; not matched: kept for a person to link (202); the same update twice
 *        (its idempotency key, else its contents): applied once
 *   GET  /v1/orgs/:orgId/maintenance/updates?status=unmatched     its staff
 *   POST /v1/maintenance/updates/:id/link   { workRequestId }      a person links one that didn't match
 *
 *   outcome   repaired · replaced · no-defect-found (on site, nothing to fix) · worse-than-reported · deferred · other
 *   status    in-progress · done · deferred (a reason in notes); repaired, replaced and no-defect-found are done
 *
 * Applied: the recommendation's status and outcome; a repair or replacement becomes an event in the asset's lifecycle
 * (at the defects' tags), which moves its schedule on; Assess then flags a defect seen again after its repair.
 */
import { createHmac, randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError, can, canReadAsset, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { assetFor } from './guards';
import { enqueue } from '../work/queue';
import { EVENT_NAMES, EVENT_TYPES } from '../events';
import { checkAddress, guarded, privateAllowed } from '../net-guard';

/** A decision's history kept whole (security review I14: was trimmed to 100): past 1,000 events, its first and the latest. */
export const keptHistory = (h: any[]) => (h.length > 1000 ? [h[0], ...h.slice(-999)] : h);

const axios = require('axios');
export const fail = (status: number, message: string) => new AccessError(status, message);
export const bad = (m: string) => fail(400, m);
export const text = (v: any, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
export const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(v);
export const OUTCOMES = ['repaired', 'replaced', 'no-defect-found', 'worse-than-reported', 'deferred', 'other'] as const;
const WORK_EVENTS = ['work-request.approved', 'work-request.updated'];
// the event catalogue (events.ts): Professional and Enterprise
const EVENTS = [...WORK_EVENTS, ...EVENT_NAMES];
const ACTION_LABEL: Record<string, string> = { none: 'No action (record only)', monitor: 'Monitor', repair: 'Repair', replace: 'Replace',
  inspect: 'Inspect further', assess: 'Engineering assessment', 'make-safe': 'Make safe now' };
const day = (t: any) => { const d = new Date(t?.$time || t); return isNaN(+d) ? null : d.toISOString().slice(0, 10); };

function refsOf(b: any): any[] {
  if (!Array.isArray(b?.refs) || b.refs.length > 20) { throw bad('refs: a list (at most 20)'); }
  return b.refs.map((r: any) => {
    const system = text(r?.system, 60), id = text(r?.id, 120), kind = ['floc', 'equipment', 'other'].includes(r?.kind) ? r.kind : null;
    if (!system || !id || !kind) { throw bad('Each ref: { system, kind: floc | equipment | other, id }'); }
    return { system, kind, id };
  });
}

/** A recommendation as the maintenance system sees it. */
export async function workRequestOf(store: Store, rec: any) {
  const asset = await store.records.get('assets', rec.assetId).catch(() => null);
  const site = asset?.siteId ? await store.records.get('sites', asset.siteId).catch(() => null) : null;
  const tagIds = new Set<string>();
  for (const fid of rec.findingIds || []) {
    const f = await store.records.get('findings', fid).catch(() => null);
    [...(f?.assetTagIds || []), ...(f?.manualTagIds || [])].forEach((t: string) => tagIds.add(t));
  }
  const tags = (await Promise.all([...tagIds].slice(0, 50).map(id => store.records.get('asset_tags', id).catch(() => null)))).filter(Boolean) as any[];
  const app = (process.env.APP_URL || '').replace(/\/$/, '');
  const u = rec.urgency || {};
  return {
    id: rec.id, status: rec.status, action: rec.action, actionLabel: ACTION_LABEL[rec.action] || rec.action, method: rec.method || null,
    urgency: u, dueDate: u.kind === 'by' ? u.date : u.kind === 'immediate' ? day(rec.decidedAt) : null, critical: !!rec.critical,
    reason: rec.reason || '', scope: rec.scope || '',
    asset: { id: rec.assetId, name: asset?.assetName || asset?.name || '', assetClass: asset?.assetClass || null, externalRefs: asset?.externalRefs || [],
             site: site ? { id: site.id, name: site.name || site.siteName || '' } : null },
    location: { text: (rec.cases || []).map((c: any) => c.placeText).filter(Boolean).join('; '),
                tags: tags.map(t => ({ id: t.id, name: t.name || '', externalRefs: t.externalRefs || [] })) },
    defects: (rec.cases || []).map((c: any) => ({ ...c })),
    proposedBy: rec.proposedByName || null, proposedAt: rec.proposedAt || null, decidedBy: rec.decidedByName || null, decidedAt: rec.decidedAt || null,
    qualification: rec.qualification?.name || null, external: rec.external || null, outcome: rec.outcome || null,
    link: app ? `${app}/dashboard/assets/${rec.assetId}/assess` : null,
  };
}

// ---------- webhooks
/** The address is not this installation's own network, a private one, or a local one (unless allowed: development). */
export async function safeUrl(url: string): Promise<URL> {
  return safeAddress(url, ['https:'], 'A webhook', 'an https address');
}

/**
 * An address the platform calls out to (a webhook, a customer's storage, a customer's MQTT broker), checked: one of
 * the protocols (their plain forms only with WEBHOOKS_ALLOW_PRIVATE=1, for local development) and never a private or
 * local address, so a customer can't point the platform at the installation's own network.
 */
export async function safeAddress(url: string, protocols: string[], what: string, wanted: string, plain: Record<string, string> = { 'https:': 'http:' }): Promise<URL> {
  // the plain forms (http, mqtt, ws) only where private addresses are allowed: local development
  const allowed = privateAllowed('webhooks') ? [...protocols, ...protocols.map(p => plain[p]).filter(Boolean)] : protocols;
  try { return await checkAddress(url, 'webhooks', allowed, what, wanted); } catch (e: any) { throw bad(e.message); }
}

/** Each of the organisation's webhooks that wants this event gets it (work queue: retried). */
export async function emitWorkRequest(store: Store, rec: any, event: string, uid: string) {
  // the asset's owner's and the workspace's (a vendor working on it): each organisation's own webhooks
  const orgs = Array.from(new Set([rec.ownerOrg, rec.domain].filter(Boolean))) as string[];
  const hooks = (await Promise.all(orgs.map(orgId => store.records.list('webhooks', { orgId })))).flat()
    .filter((h: any) => !h.deleted && (h.events || WORK_EVENTS).includes(event));
  if (!hooks.length) { return 0; }
  const payload = { event, at: new Date().toISOString(), workRequest: await workRequestOf(store, rec) };
  for (const h of hooks) {
    await enqueue(store, { type: 'webhook', uid, orgId: h.orgId, assetId: rec.assetId, subject: `webhooks/${h.id}`, title: `Telling ${new URL(h.url).hostname}: ${event}`,
                           input: { hookId: h.id, delivery: randomBytes(8).toString('hex'), payload } });
  }
  return hooks.length;
}

/** The work queue's run: one webhook call, signed; failures thrown so the queue retries. */
export async function deliverWebhook(store: Store, input: any) {
  const h = await store.records.get('webhooks', String(input?.hookId || ''));
  if (!h || h.deleted) { return { skipped: 'removed' }; }
  const body = JSON.stringify(input.payload), ts = Math.floor(Date.now() / 1000).toString();
  const sig = createHmac('sha256', h.secret).update(`${ts}.${body}`).digest('hex');
  let code: number | null = null, error: string | null = null;
  try {
    await safeUrl(h.url);
    const r = await axios.post(h.url, body, { timeout: 15000, ...guarded('webhooks'), validateStatus: () => true,
      headers: { 'content-type': 'application/json', 'X-DeepDive-Event': input.payload.event, 'X-DeepDive-Delivery': input.delivery,
                 'X-DeepDive-Timestamp': ts, 'X-DeepDive-Signature': `sha256=${sig}`, 'user-agent': 'deepdive-Webhooks/1' } });
    code = r.status;
    if (r.status < 200 || r.status >= 300) { error = `Answered ${r.status}`; }
  } catch (e: any) { error = e?.message || 'Not delivered'; }
  await store.records.create('webhook_deliveries', `${h.id}-${input.delivery}-${Date.now()}`, { hookId: h.id, orgId: h.orgId, event: input.payload.event,
    workRequestId: input.payload.workRequest?.id || input.payload.data?.workRequest?.id || null, eventId: input.payload.id || null, delivery: input.delivery, code, error, at: new Date() });
  if (error) { throw new Error(error); }
  return { code };
}

export function maintenanceRoutes(store: Store): Router {
  const r = Router();
  const recOf = async (id: string) => { const rec = okId(id) ? await store.records.get('recommendations', id) : null; if (!rec || rec.deleted) { throw fail(404, 'No such work request'); } return rec; };
  const DECIDED = ['approved', 'sent', 'in-progress', 'done', 'deferred'];

  r.put('/v1/assets/:id/external-refs', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, true);
    const refs = refsOf(req.body);
    await store.records.update('assets', asset.id, () => ({ externalRefs: refs }));
    res.json({ refs });
  }));
  r.put('/v1/tags/:id/external-refs', handler(async (req: any, res) => {
    const tag = okId(req.params.id) ? await store.records.get('asset_tags', req.params.id) : null;
    if (!tag) { throw fail(404, 'No such tag'); }
    await assetFor(store, tag.assetId, res.locals.uid, true);
    const refs = refsOf(req.body);
    await store.records.update('asset_tags', tag.id, () => ({ externalRefs: refs }));
    res.json({ refs });
  }));

  r.get('/v1/orgs/:orgId/work-requests', handler(async (req: any, res) => {
    const orgId = req.params.orgId, uid = res.locals.uid;
    if (!(await can(uid, 'view', { orgId }))) { throw fail(403, 'You can\'t see this organisation\'s work'); }
    const wanted = String(req.query.status || 'approved,sent,in-progress,deferred').split(',').filter(s => DECIDED.includes(s));
    const since = req.query.since ? +new Date(String(req.query.since)) : 0;
    const all = [...await store.records.list('recommendations', { ownerOrg: orgId }), ...await store.records.list('recommendations', { domain: orgId })];
    const seen = new Set<string>(), out: any[] = [];
    for (const rec of all) {
      if (seen.has(rec.id) || rec.deleted || !wanted.includes(rec.status)) { continue; }
      seen.add(rec.id);
      const changed = +new Date(rec.statusAt?.$time || rec.statusAt || rec.decidedAt?.$time || rec.decidedAt || 0);
      if (since && changed < since) { continue; }
      if (!(await canReadAsset(await store.records.get('assets', rec.assetId), uid))) { continue; }
      out.push(await workRequestOf(store, rec));
    }
    res.json({ workRequests: out.slice(0, 1000) });
  }));
  r.get('/v1/work-requests/:id', handler(async (req: any, res) => {
    const rec = await recOf(req.params.id);
    await assetFor(store, rec.assetId, res.locals.uid, false);
    if (!DECIDED.includes(rec.status)) { throw fail(404, 'No such work request'); }
    res.json(await workRequestOf(store, rec));
  }));
  r.post('/v1/work-requests/:id/ack', handler(async (req: any, res) => {
    const uid = res.locals.uid, rec = await recOf(req.params.id);
    await assetFor(store, rec.assetId, uid, true);
    const system = text(req.body?.system, 60), workOrder = text(req.body?.workOrder, 120);
    if (!system || !workOrder) { throw bad('system and workOrder'); }
    if (!DECIDED.includes(rec.status)) { throw fail(409, 'Not approved'); }
    if (rec.external && (rec.external.system !== system || rec.external.workOrder !== workOrder)) { throw fail(409, `Taken already as ${rec.external.system} ${rec.external.workOrder}`); }
    const at = new Date();
    await store.records.update('recommendations', rec.id, (cur: any) => ({ external: { system, workOrder, at, by: uid },
      ...(cur.status === 'approved' ? { status: 'sent', statusAt: at, history: keptHistory([...(cur.history || []), { event: 'sent', by: uid, at, note: `${system} ${workOrder}`, source: 'api' }]) } : {}) }));
    res.json(await workRequestOf(store, await store.records.get('recommendations', rec.id)));
  }));

  // the events a webhook may ask for on this installation: work requests always, the catalogue on Professional and Enterprise
  const eventsHere = async () => (await require('../features').featureAllowed(store, 'event-feed')) ? EVENTS : WORK_EVENTS;
  const eventsOf = async (v: any) => {
    const here = await eventsHere();
    if (v == null || (Array.isArray(v) && !v.length)) { return here; }
    if (!Array.isArray(v)) { throw bad('events: a list'); }
    const unknown = v.filter((e: any) => !EVENTS.includes(e));
    if (unknown.length) { throw bad(`No such event: ${unknown.join(', ')}`); }
    if (v.some((e: any) => !here.includes(e))) { throw fail(403, 'Events beyond work requests come with Professional and Enterprise'); }
    return Array.from(new Set(v as string[]));
  };
  r.get('/v1/orgs/:orgId/webhooks', handler(async (req: any, res) => {
    if (!(await can(res.locals.uid, 'administer', { orgId: req.params.orgId }, 'organisation'))) { throw fail(403, 'Administrators see the webhooks'); }
    const hooks = (await store.records.list('webhooks', { orgId: req.params.orgId })).filter((h: any) => !h.deleted);
    const deliveries = await store.records.list('webhook_deliveries', { orgId: req.params.orgId });
    const here = await eventsHere();
    res.json({ webhooks: hooks.map(({ secret, ...h }: any) => { void secret; const mine = deliveries.filter((d: any) => d.hookId === h.id)
      .sort((a: any, b: any) => +new Date(b.at?.$time || b.at) - +new Date(a.at?.$time || a.at)); return { ...h, last: mine[0] || null, failed: mine.slice(0, 20).filter((d: any) => d.error).length }; }),
      events: here, catalogue: [
        { type: 'work-request.approved', label: 'A work request (a recommendation approved)', note: 'For maintenance systems (docs/MAINTENANCE.md)' },
        { type: 'work-request.updated', label: 'A work request changed', note: 'Sent, in progress, deferred, done' },
        ...EVENT_TYPES].map(e => ({ ...e, available: here.includes(e.type) })) });
  }));
  r.post('/v1/orgs/:orgId/webhooks', handler(async (req: any, res) => {
    const orgId = req.params.orgId, uid = res.locals.uid;
    if (!(await can(uid, 'administer', { orgId }, 'organisation'))) { throw fail(403, 'Administrators add webhooks'); }
    const url = (await safeUrl(String(req.body?.url || ''))).toString();
    const events = await eventsOf(req.body?.events);
    const id = randomBytes(8).toString('hex'), secret = randomBytes(24).toString('hex');
    await store.records.create('webhooks', id, { orgId, url, events, secret, createdBy: uid, createdAt: new Date(), deleted: false });
    res.status(201).json({ id, url, events, secret });
  }));
  /** The events a webhook asks for, changed. */
  r.put('/v1/webhooks/:id', handler(async (req: any, res) => {
    const h = okId(req.params.id) ? await store.records.get('webhooks', req.params.id) : null;
    if (!h || h.deleted) { throw fail(404, 'No such webhook'); }
    if (!(await can(res.locals.uid, 'administer', { orgId: h.orgId }, 'organisation'))) { throw fail(403, 'Administrators change webhooks'); }
    const events = await eventsOf(req.body?.events);
    await store.records.update('webhooks', h.id, () => ({ events, updatedAt: new Date(), updatedBy: res.locals.uid }));
    res.json({ id: h.id, url: h.url, events });
  }));
  /** A test call (event "ping"), signed like the others: to see the receiver checks the signature. */
  r.post('/v1/webhooks/:id/test', handler(async (req: any, res) => {
    const h = okId(req.params.id) ? await store.records.get('webhooks', req.params.id) : null;
    if (!h || h.deleted) { throw fail(404, 'No such webhook'); }
    if (!(await can(res.locals.uid, 'administer', { orgId: h.orgId }, 'organisation'))) { throw fail(403, 'Administrators test webhooks'); }
    const delivery = randomBytes(8).toString('hex');
    await enqueue(store, { type: 'webhook', uid: res.locals.uid, orgId: h.orgId, subject: `webhooks/${h.id}`, title: `Testing ${new URL(h.url).hostname}`,
      input: { hookId: h.id, delivery, payload: { id: `ping_${delivery}`, event: 'ping', at: new Date().toISOString(), orgId: h.orgId, assetId: null, data: { webhookId: h.id } } } });
    res.status(202).json({ delivery });
  }));
  r.delete('/v1/webhooks/:id', handler(async (req: any, res) => {
    const h = okId(req.params.id) ? await store.records.get('webhooks', req.params.id) : null;
    if (!h || h.deleted) { throw fail(404, 'No such webhook'); }
    if (!(await can(res.locals.uid, 'administer', { orgId: h.orgId }, 'organisation'))) { throw fail(403, 'Administrators remove webhooks'); }
    await store.records.update('webhooks', h.id, () => ({ deleted: true, deletedAt: new Date(), deletedBy: res.locals.uid }));
    res.json({ ok: true });
  }));

  // a maintenance system reporting what was done, and linking it (Professional): the commercial module's (commercial/maintenance.ts)
  r.get('/v1/orgs/:orgId/maintenance/updates', handler(async (req: any, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw fail(403, 'The organisation\'s staff see these'); }
    const st = String(req.query.status || '');
    res.json({ updates: (await store.records.list('maintenance_updates', { orgId: req.params.orgId })).filter((x: any) => !st || x.status === st) });
  }));
  return r;
}
