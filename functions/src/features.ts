/**
 * What each feature needs (the edition plan, decided 2026-12-01; docs/EDITIONS.md): one list, read by the API's checks
 * (requireFeature, featureAllowed) and by the app's teasers (GET /v1/features; shared/upsell.component.ts), so a
 * feature is never gated without its teaser, nor teased without being gated.
 *
 * `gated: false` marks a feature of a paid edition that is not checked yet (the build's step 3 moves it): the app
 * shows no teaser for it, and the API lets it through, until it is.
 *
 *   GET /v1/features?org=<orgId>   { tier, operator, client, features: { key: { needs, allowed, label, teaser, help } },
 *                                    roomForOrganisation (one more organisation fits) }
 */
import { Router } from 'express';
import { AccessError, isStaffIn } from './access';
import { Store } from './api/store';
import { handler } from './api/http';

export type Edition = 'community' | 'professional' | 'enterprise';
export interface Feature { needs: Edition; label: string; teaser: string; help: string; gated: boolean; inModule?: boolean }

const P = 'professional', E = 'enterprise';
export const FEATURES: Record<string, Feature> = {
  // weather (environment-data plan, E2–E6)
  'weather-hourly': { needs: P, gated: true, inModule: true, label: 'Weather every 1, 3 or 6 hours', teaser: 'Weather at your assets every hour, not once a day.', help: 'operator-environment' },
  'weather-providers': { needs: P, gated: true, inModule: true, label: 'Licensed weather providers', teaser: 'Use your own licensed weather provider before Open-Meteo.', help: 'weather-provider' },
  'weather-alerts': { needs: P, gated: true, inModule: true, label: 'After-event alerts', teaser: 'Know which assets severe weather or a disaster hit since their last inspection.', help: 'weather-alerts' },
  'weather-recommendations': { needs: P, gated: true, inModule: true, label: 'Inspections proposed after severe weather', teaser: 'Get an inspection proposed for open defects after a storm.', help: 'weather-alerts' },
  'weather-forecasts': { needs: P, gated: true, inModule: true, label: 'Forecast warnings and windows', teaser: 'See storms coming at assets with open defects, and good days to inspect.', help: 'weather-alerts' },
  'weather-exposure': { needs: P, gated: true, inModule: true, label: 'Exposure ranking', teaser: 'See which assets have lived hardest over the last 12 months.', help: 'exposure-ranking' },
  'weather-wear': { needs: E, gated: true, inModule: true, label: 'Weather and wear', teaser: 'Learn which weather your own defects go with, from your history.', help: 'weather-and-wear' },
  // sensors, plant data and integration (integrations plan I1–I4)
  'sensors-many': { needs: P, gated: true, label: 'More sensors', teaser: 'Up to 500 sensors per organisation (Enterprise: no limit).', help: 'asset-sensors' },
  'sensor-feeds': { needs: P, gated: true, inModule: true, label: 'Readings for many sensors at once', teaser: 'Send readings for many sensors in one call, by their tags in your systems.', help: 'sensor-feeds-intake' },
  'mqtt': { needs: P, gated: true, inModule: true, label: 'MQTT intake', teaser: 'Take readings straight from your own MQTT broker.', help: 'mqtt-intake' },
  'operations': { needs: P, gated: true, inModule: true, label: 'Operating states and alarm logs', teaser: 'Bring in your assets\' operating states and alarms from their control systems.', help: 'operations-channels' },
  'event-feed': { needs: P, gated: true, inModule: true, label: 'The event feed', teaser: 'Every kind of event by webhook and feed, not only work requests.', help: 'webhooks-events' },
  'edge-gateways': { needs: E, gated: true, inModule: true, label: 'deepdive Edge gateways', teaser: 'Read your plant\'s historians and control systems, outbound only.', help: 'edge-gateways' },
  'audit-log': { needs: E, gated: true, inModule: true, label: 'The audit log', teaser: 'See who changed access and settings, from where, and what was refused.', help: 'admin-audit-log' },
  'data-export': { needs: E, gated: true, inModule: true, label: 'Data export', teaser: 'Your data written to your own storage every day or hour.', help: 'data-export' },
  'what-changed': { needs: E, gated: true, inModule: true, label: 'What changed', teaser: 'An API listing every change, for your own systems to stay in step.', help: 'public-api' },
  'allowed-networks': { needs: E, gated: true, inModule: true, label: 'Allowed networks', teaser: 'Let your organisation be reached only from your own networks.', help: 'allowed-networks' },
  // moved in step 3 (gated: false until then)
  'ai-training': { needs: P, gated: true, inModule: true, label: 'Training on your own findings', teaser: 'Train AI on your own reviewed findings, and keep it learning.', help: 'ai-training' },
  'ai-relearning': { needs: P, gated: true, inModule: true, label: 'Test sets and learning by itself', teaser: 'Measure each model on a fixed test set, and let AI relearn as your corrections come in.', help: 'ai-checker' },
  // calibration is in every edition, and the checker for one kind of data (decided 2026-12-01: adoption first)
  'ai-checker-all': { needs: P, gated: true, label: 'Checkers for every kind of data', teaser: 'A checker for each kind of data you inspect, not just one.', help: 'ai-checker' },
  'progression-alerts': { needs: P, gated: true, inModule: true, label: 'Progression alerts', teaser: 'Be told when a defect grows faster than usual.', help: 'progression-alerts' },
  'recommendations': { needs: P, gated: true, inModule: true, label: 'Recommendations and repairs', teaser: 'Decide what to do about defects, send the work, record what was done.', help: 'recommendations' },
  'change-requests': { needs: P, gated: true, inModule: true, label: 'Amending sealed reports', teaser: 'Correct a sealed report through a change request and a new revision.', help: 'seal-and-amend' },
  'standards-assistant': { needs: P, gated: true, inModule: true, label: 'The standards assistant', teaser: 'Turn your own standards and procedures into profiles, read for you.', help: 'admin-standards-documents' },
  'brand-kits': { needs: P, gated: true, inModule: true, label: 'Brand kits', teaser: 'Reports in your clients\' brands, co-branded with yours.', help: 'admin-brand-kits' },
  'sso': { needs: P, gated: true, inModule: true, label: 'Company sign-in', teaser: 'Your people sign in with your company\'s identity provider.', help: 'admin-company-sign-in' },
  'scim': { needs: E, gated: true, inModule: true, label: 'SCIM provisioning', teaser: 'Your identity system adds people, gives roles and removes leavers.', help: 'admin-company-sign-in' },
  'engagements': { needs: E, gated: true, inModule: true, label: 'Engagements', teaser: 'Several vendors on your assets, each seeing only what you allow.', help: 'admin-engagements' },
  'qualifications': { needs: E, gated: true, inModule: true, label: 'Qualifications enforcement', teaser: 'Only qualified people sign, by the tier of the work.', help: 'admin-qualifications' },
  'handovers': { needs: E, gated: true, inModule: true, label: 'Handovers', teaser: 'Hand an Accountable Owner\'s responsibilities over when they move or leave.', help: 'admin-handovers' },
  'white-label': { needs: E, gated: false, label: 'White label', teaser: 'deepdive under your own name and address.', help: 'editions' },
  'several-organisations': { needs: E, gated: true, label: 'Several organisations', teaser: 'Run several organisations, each with its own administrators, on one installation (Professional: as an add-on).', help: 'operator-organisations' },
};

const RANK: Record<Edition, number> = { community: 0, professional: 1, enterprise: 2 };

async function tierNow(store: Store): Promise<Edition> {
  const { editionTier } = require('./api/install-checks');
  return editionTier(store).catch(() => 'community' as Edition);
}

/** Whether the installation's edition has this feature (an ungated one: always). */
export async function featureAllowed(store: Store, key: string): Promise<boolean> {
  const f = FEATURES[key];
  if (!f) { throw new Error(`Unknown feature ${key}`); }
  // its code in the commercial module (extensions.ts): a build without the module hasn't it, whatever the licence
  if (f.inModule && !require('./extensions').hasCode(key)) { return false; }
  return !f.gated || RANK[await tierNow(store)] >= RANK[f.needs];
}

/** A feature whose code this build lacks (the public source: no commercial module). */
export function notInBuild(key: string): boolean {
  const f = FEATURES[key];
  return !!f?.inModule && !require('./extensions').hasCode(key);
}

/** Refused (403, code 'edition', the feature and the edition it needs) unless the installation's edition has it. */
export async function requireFeature(store: Store, key: string): Promise<void> {
  if (await featureAllowed(store, key)) { return; }
  const f = FEATURES[key];
  const needs = f.needs === 'professional' ? 'Professional and Enterprise' : 'Enterprise';
  const why = notInBuild(key) && RANK[await tierNow(store)] >= RANK[f.needs]
    ? `${f.label}: not part of this build of deepdive (the official images from Oceans.ai include it)` : `${f.label}: with ${needs}`;
  throw Object.assign(new AccessError(403, why), { code: 'edition', feature: key, needs: f.needs, ...(notInBuild(key) ? { notInBuild: true } : {}) });
}

/** The organisations that count: an installation's own (not the made-up samples, not the client organisations a vendor
 *  manages for its clients, not deleted ones). */
export async function countedOrganisations(store: Store): Promise<number> {
  return (await store.records.list('organisations')).filter((o: any) => !o.deleted && !o.sample && !o.managedBy).length;
}

/** Refused (403, code 'edition', feature several-organisations) when one more organisation doesn't fit: Community one;
 *  Professional one, or the number its licence gives (extra organisations, an add-on); Enterprise the number its
 *  licence gives (none: no limit). */
export async function requireRoomForOrganisation(store: Store): Promise<void> {
  const n = await countedOrganisations(store);
  const tier = await tierNow(store);
  const { licenceState } = require('./licence');
  const max = tier === 'community' ? 1 : (Number((await licenceState(store).catch(() => null))?.licence?.limits?.organisations) || (tier === 'enterprise' ? 0 : 1));
  if (!max || n < max) { return; }
  const f = FEATURES['several-organisations'];
  const why = tier === 'community' ? `${f.label}: with Enterprise, or Professional with extra organisations`
    : `This installation's licence is for ${max} organisation${max === 1 ? '' : 's'}: contact Oceans.ai for more`;
  throw Object.assign(new AccessError(403, why), { code: 'edition', feature: 'several-organisations', needs: 'enterprise' });
}

export function featureRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/features', handler(async (req: any, res) => {
    const tier = await tierNow(store);
    const uid = res.locals.uid;
    const { isOperator } = require('./api/operator');
    const operator = await isOperator(store, uid).catch(() => false);
    const org = typeof req.query?.org === 'string' && req.query.org ? String(req.query.org) : null;
    // a client (a guest of the organisation, not its staff) sees no teasers: they aren't the ones who buy
    const client = org ? !(await isStaffIn(org, uid).catch(() => false)) && !operator : false;
    const features: Record<string, any> = {};
    for (const [k, f] of Object.entries(FEATURES)) {
      if (!f.gated) { continue; }
      const missing = notInBuild(k);
      features[k] = { needs: f.needs, allowed: !missing && RANK[tier] >= RANK[f.needs], label: f.label, teaser: f.teaser, help: f.help, ...(missing ? { notInBuild: true } : {}) };
    }
    // whether one more organisation fits (Operator › Organisations; a client taking over its organisation)
    const roomForOrganisation = await requireRoomForOrganisation(store).then(() => true, () => false);
    res.json({ tier, operator, client, features, roomForOrganisation });
  }));
  return r;
}
