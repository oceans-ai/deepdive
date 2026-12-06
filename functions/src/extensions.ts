/**
 * The commercial module's way in (the edition plan, step 4, decided 2026-12-01; docs/EDITIONS.md): the paid features'
 * server code lives in a separate, private repository, checked out at functions/src/commercial (ignored by this one).
 * The official images are built with it; a build of this public source has none, and runs Community.
 *
 * The module's index exports `extensions: Extension[]`. Each gives what this code picks up where it would have had
 * the feature's code itself:
 *   routes   mounted on the API (api/app.ts), each given the store; openRoutes before the sign-in check
 *   crons    scheduled jobs (jobs/worker.ts)
 *   work     background work handlers by type (work/runs.ts)
 *   start    long-running services started by the jobs worker (the MQTT intake)
 *   features the keys (features.ts) whose code it holds: without the module they are refused even with a licence
 *
 * The module may use this code's own modules (store, access, features, …): that is the documented boundary. This
 * code never imports the module's files, only this loader.
 */
import type { Router } from 'express';
import type { Store } from './api/store';

export interface Extension {
  name: string;
  features?: string[];
  routes?: (store: Store) => Router;
  /** routes needing no sign-in (e.g. a gateway trading its one-time code): mounted before the sign-in check */
  openRoutes?: (store: Store) => Router;
  crons?: { name: string, cron: string, tz: string, run: (store: Store) => Promise<any> }[];
  work?: Record<string, (store: Store, item: any, ctx: any) => Promise<any>>;
  /** long-running services the jobs worker starts (e.g. the MQTT intake); each checks the licence as it goes */
  start?: (store: Store) => Promise<any>;
  /** functions the platform calls when the module is there (e.g. startTraining after a training set is made) */
  api?: Record<string, (...args: any[]) => any>;
}

let loaded: Extension[] | null = null;

/** The commercial module's extensions; none when this build has no module (a build of the public source). */
export function extensions(): Extension[] {
  if (loaded) { return loaded; }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const m = require('./commercial');
    loaded = Array.isArray(m?.extensions) ? m.extensions : [];
  } catch (e: any) {
    if (e?.code !== 'MODULE_NOT_FOUND' || !String(e?.message || '').includes('commercial')) { console.error('commercial module failed to load:', e?.message || e); }
    loaded = [];
  }
  return loaded!;
}

/** A function the module provides (Extension.api); null in a build without it. */
export function api(name: string): ((...args: any[]) => any) | null {
  for (const x of extensions()) { if (x.api?.[name]) { return x.api[name]; } }
  return null;
}

/** Whether this build has the code of a feature the commercial module holds. */
export function hasCode(feature: string): boolean {
  return extensions().some(x => (x.features || []).includes(feature));
}

/** Where each module feature's routes are: in a build without the module, they answer as the feature's edition check
 *  does (403, code 'edition', notInBuild), so the app shows its teaser instead of meeting a missing route. A path may
 *  name its method ("PUT /path") where open code keeps the path's other methods. */
export const STAND_INS: Record<string, string[]> = {
  'data-export': ['/v1/orgs/:orgId/data-export', '/v1/orgs/:orgId/data-export/*'],
  'what-changed': ['/v1/orgs/:orgId/changes'],
  'edge-gateways': ['/v1/orgs/:orgId/gateways', '/v1/gateways/:id', '/v1/gateways/:id/*'],
  'mqtt': ['/v1/orgs/:orgId/mqtt', '/v1/orgs/:orgId/mqtt/*'],
  'standards-assistant': ['/v1/orgs/:orgId/standard-documents', '/v1/standard-documents/:id', '/v1/standard-documents/:id/*',
                          '/v1/admin/standard-documents', '/v1/admin/standard-documents/:id/*'],
  'change-requests': ['/v1/inspections/:id/change-requests', '/v1/change-requests/:id/decide'],
  'scim': ['POST /v1/orgs/:orgId/scim/token'],   // its settings and turning it off stay open
  'brand-kits': ['PUT /v1/orgs/:orgId/brand-kits/:key', 'POST /v1/orgs/:orgId/brand-kits/:key/logo'],   // reading and removing stay open
  'recommendations': ['POST /v1/assets/:id/recommendations', 'PATCH /v1/recommendations/:id', 'POST /v1/recommendations/:id/decide',
                      'POST /v1/recommendations/:id/status', 'POST /v1/maintenance/updates', 'POST /v1/maintenance/updates/:id/link'],   // listing stays open
  'ai-training': ['POST /v1/orgs/:orgId/ai/training-sets', 'POST /v1/orgs/:orgId/ai/models', 'POST /v1/orgs/:orgId/ai/models/:id/use'],
  'ai-relearning': ['PUT /v1/orgs/:orgId/ai/learning', 'POST /v1/orgs/:orgId/ai/test-sets'],
  'event-feed': ['GET /v1/orgs/:orgId/events'],   // work-request webhooks stay open
  'sensor-feeds': ['POST /v1/orgs/:orgId/readings'],   // a sensor's own readings stay open
  'progression-alerts': ['POST /v1/assets/:id/progression/run', 'PUT /v1/orgs/:orgId/ai/progression'],   // reading them stays open
  'sso': ['POST /v1/orgs/:orgId/sso/domains', 'POST /v1/orgs/:orgId/sso/domains/:domain/verify', 'PUT /v1/orgs/:orgId/sso/provider'],   // signing in, removing stay open
  'audit-log': ['GET /v1/orgs/:orgId/audit'],   // recording stays open
  'engagements': ['POST /v1/orgs/:orgId/engagements', 'POST /v1/engagements/:id/staff', 'PATCH /v1/engagements/:id'],   // existing ones, ending: open
  'handovers': ['POST /v1/orgs/:orgId/handovers'],   // one under way finishes in open code
  'weather-providers': ['PUT /v1/orgs/:orgId/weather-provider', 'POST /v1/orgs/:orgId/weather-provider/test', 'POST /v1/orgs/:orgId/weather-provider/run',
                        'PUT /v1/operator/environment/provider', 'POST /v1/operator/environment/provider/test', 'POST /v1/operator/environment/provider/run'],   // reading, removing stay open
  'operations': ['/v1/assets/:id/channels', '/v1/channels/:id', '/v1/orgs/:orgId/ot-events', '/v1/assets/:id/operations', '/v1/findings/:id/operations'],
};
/** The same for routes needing no sign-in (mounted before the sign-in check). */
export const OPEN_STAND_INS: Record<string, string[]> = {
  'edge-gateways': ['/v1/gateways/enrol'],
  'scim': ['/scim/v2/:orgId', '/scim/v2/:orgId/*'],
};

/** The stand-ins for the module features this build lacks (mounted by api/app.ts where the module's routes would be). */
export function standIns(store: Store, open = false): Router {
  const { Router: R } = require('express');
  const { handler } = require('./api/http');
  const r = R();
  for (const [key, paths] of Object.entries(open ? OPEN_STAND_INS : STAND_INS)) {
    if (hasCode(key)) { continue; }
    for (const spec of paths) {
      // "PUT /path" answers that method only (the path's other methods are open code's); a bare path, every method
      const [m, p] = spec.includes(' ') ? spec.split(' ') : ['all', spec];
      (r as any)[m.toLowerCase()](p, handler(async () => { await require('./features').requireFeature(store, key); }));
    }
  }
  return r;
}

/** Whether this build includes the commercial module at all (Operator › Installation, /v1/version). */
export function commercialIncluded(): boolean { return extensions().length > 0; }
