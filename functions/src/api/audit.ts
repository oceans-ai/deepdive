/**
 * The security audit log, read (integrations plan I2; audit.ts; docs/AUDIT-LOG.md). Enterprise.
 *
 *   GET /v1/orgs/:orgId/audit?cursor=&outcome=done|denied&action=access.&actor=&since=&limit=&format=ndjson
 *       { entries: [{ id, seq, at, action, outcome, status, code, method, path, actor { id, name, kind }, ip, userAgent,
 *         repeats, orgIds }], cursor, more }   oldest first after the cursor (now: from now on); latest=N: the newest N
 *       format=ndjson: one entry a line (Splunk, Sentinel, Elastic), the next cursor in X-Next-Cursor
 *       its administrators and those who manage its access
 *   GET /v1/operator/audit                  the same for the whole installation (operators)
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { auditPage } from '../audit';
import { handler } from './http';
import { Store } from './store';

/** Answering a page of the audit log (an organisation's: the commercial module, Enterprise; the installation's: here). */
export function auditAnswer(store: Store) {
  return async (req: any, res: any, orgId: string | null) => {
    const q = req.query || {};
    const outcome = q.outcome ? String(q.outcome) : null;
    if (outcome && !['done', 'denied'].includes(outcome)) { throw new AccessError(400, 'outcome: done or denied'); }
    const latest = q.latest ? Math.max(1, Math.min(200, Number(q.latest) || 50)) : 0;
    let page: Awaited<ReturnType<typeof auditPage>>;
    try {
      page = await auditPage({ orgId, cursor: q.cursor ? String(q.cursor) : null, limit: latest || Math.max(1, Math.min(1000, Number(q.limit) || 200)),
        outcome, action: q.action ? String(q.action).slice(0, 60) : null, actor: q.actor ? String(q.actor).slice(0, 200) : null,
        since: q.since && !isNaN(+new Date(String(q.since))) ? String(q.since) : null, latest: !!latest });
    } catch (e: any) { if (e?.status === 400) { throw new AccessError(400, e.message); } throw e; }
    if (q.format === 'ndjson') {
      res.set('Content-Type', 'application/x-ndjson');
      if (page.cursor) { res.set('X-Next-Cursor', page.cursor); }
      res.set('X-More', page.more ? 'true' : 'false');
      res.send(page.entries.map(e => JSON.stringify(e)).join('\n') + (page.entries.length ? '\n' : ''));
      return;
    }
    res.json(page);
  };
}

export function auditRoutes(store: Store): Router {
  const r = Router();
  const answer = auditAnswer(store);

  // an organisation's audit log (Enterprise): the commercial module's (commercial/enterprise.ts); recording stays here

  r.get('/v1/operator/audit', handler(async (req: any, res) => {
    await require('./operator').requireOperator(store, res.locals.uid);
    await answer(req, res, null);
  }));

  return r;
}
