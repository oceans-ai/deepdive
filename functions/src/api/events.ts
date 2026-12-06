/**
 * The event feed (integrations plan I1; events.ts, docs/EVENTS.md): the organisation's events in order, for systems
 * that take no inbound calls and so can't receive webhooks (OT networks, systems behind a firewall).
 *
 *   GET /v1/events/catalogue                              the event types
 *   GET /v1/orgs/:orgId/events?cursor=&types=&limit=      { events, cursor, more }   oldest first, at most limit (100;
 *        up to 500). cursor: the one the last page handed back (none: the oldest kept, 30 days; now: from now on).
 *        latest=N: the newest N (up to 50), newest first, no cursor: to look at.
 *        Only events on assets the caller may see. Its members and those who see it; Professional and Enterprise.
 */
import { Router } from 'express';
import { EVENT_TYPES, KEEP_DAYS } from '../events';
import { editionTier } from './install-checks';
import { handler } from './http';
import { Store } from './store';

export function eventRoutes(store: Store): Router {
  const r = Router();

  r.get('/v1/events/catalogue', handler(async (_req: any, res) => {
    res.json({ events: EVENT_TYPES, keepDays: KEEP_DAYS, tier: await editionTier(store) });
  }));

  // moved to the commercial module

  return r;
}
