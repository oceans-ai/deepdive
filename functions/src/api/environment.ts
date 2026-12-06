/**
 * Environmental data (step E1; docs/ENVIRONMENT.md): the installation's source, an organisation's fetch frequency and an
 * asset's data.
 *
 *   GET  /v1/operator/environment            (operators) the source, its limits, what is held, the last run
 *   PUT  /v1/operator/environment            (operators) { mode, baseUrl?, apiKey?, minHours?, backfillDays?, retentionYears?,
 *                                            nonCommercial? }   choosing the public API asks nonCommercial: true (its terms)
 *   POST /v1/operator/environment/test       (operators) { lat, lon }   one day at a place, as the source gives it
 *   POST /v1/operator/environment/run        (operators) fetch now (what is due, or everything with { all: true })
 *   GET  /v1/orgs/:orgId/environment         (its members) how often its data is fetched, what its tier allows
 *   PUT  /v1/orgs/:orgId/environment         (its administrators) { pullHours: 1 | 3 | 6 | 24 } (Professional, Enterprise)
 *   GET  /v1/assets/:id/environment?from=&to=&vars=   (those who may see the asset) its place, the data's credit, and its
 *                                            days: hourly values for up to 92 days, else each day's summary; the events
 *                                            in the range (weather events, disasters reported near it)
 *   GET  /v1/assets/:id/exposure?from=&to=   (those who may see the asset) what it went through between its inspections
 *                                            (exposure.ts): each gap's profile, and since the last inspection; with from and
 *                                            to, that span's (Compare, a defect since first seen)
 *   GET  /v1/assets/:id/environment/events?from=&to=   (those who may see the asset) its weather events and disasters
 *                                            only (the Timeline), the last year unless asked
 *   POST /v1/operator/environment/disasters  (operators) start reading GDACS now (else nightly); its progress on GET
 *   GET  /v1/orgs/:orgId/event-alerts?status=   (its staff) its assets hit by severe weather or a disaster since they were last
 *                                            inspected (environment/event-alerts.ts; Professional, Enterprise): open (and
 *                                            planned) by default, the assets the person can see
 *   GET  /v1/assets/:id/event-alerts         (its editors and the organisation's staff) its alerts, newest first
 *   PATCH /v1/event-alerts/:id               (its asset's editors) { status: open | acknowledged | dismissed, note? }
 *   POST /v1/orgs/:orgId/event-alerts/check  (its administrators) checked now (else after each fetch)
 *   GET  /v1/orgs/:orgId/exposure-fleet      (its staff) its placed assets ranked by what they went through in the last 12
 *                                            months, driver by driver (environment/fleet.ts; Professional, Enterprise)
 *   GET  /v1/assets/:id/exposure-rank        (those who may see the asset) its own rank among its organisation's assets
 *   GET  /v1/assets/:id/forecast             (those who may see the asset) the next 7 days, hourly (environment/forecast.ts;
 *                                            Professional, Enterprise): what the inspection form finds windows in
 *   GET  /v1/inspections/:id/conditions      (those who may see the inspection) the conditions each data set was captured in
 *                                            (environment/capture.ts), the days not held yet fetched first
 *
 * An organisation's own licensed provider (E2b; environment/providers.ts; Professional and Enterprise):
 *   GET    /v1/orgs/:orgId/weather-provider        (its members) the connectors, its provider (never the key), what it has given
 *   PUT    /v1/orgs/:orgId/weather-provider        (its administrators) { connector, label, attribution?, baseUrl?, user?, apiKey?,
 *                                                  custom?, historyDays?, enabled?, licensed: true }   the licence statement recorded
 *   POST   /v1/orgs/:orgId/weather-provider/test   (its administrators) the same body (or the saved provider): yesterday at its
 *                                                  first placed asset, or { lat, lon }: which measurements came, a sample
 *   POST   /v1/orgs/:orgId/weather-provider/run    (its administrators) fetch now
 *   DELETE /v1/orgs/:orgId/weather-provider        (its administrators) the provider removed, and all the data it gave
 *
 * The installation's licensed provider (E2c; the Operator page): the same five under /v1/operator/environment/provider, for
 * operators; used for every organisation's assets after their own provider and before Open-Meteo.
 */
import { Router } from 'express';
import { AccessError, can, canEditAsset, canReadAsset, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { requireOperator } from './operator';
import { editionTier } from './install-checks';
import { hint, seal } from '../secret-box';
import { cellOf, envDb } from '../environment/env-db';
import { ALLOWED_HOURS, envStatus, placeOf, pullDue, pullHoursOf, summarise } from '../environment/pull';
import { ATTRIBUTION, ENV_DEFAULTS, envSettings, EnvMode, fetchHourly } from '../environment/source';
import { ENV_VARIABLES } from '../environment/variables';
import { exposureBetween, exposureOf } from '../environment/exposure';
import { GDACS_CREDIT, pullDisasters } from '../environment/gdacs';
import { INSTALL_PROVIDER, layersOf, orgSource, readDays, readEvents } from '../environment/merge';
import { captureConditions } from '../environment/capture';
import { ALERT_LEVELS, alertLevelOf, RECOMMEND_LEVELS, recommendLevelOf } from '../environment/alert-levels';
import { api } from '../extensions';
import { projectFor } from './guards';

const fail = (status: number, m: string) => new AccessError(status, m);
const MODES: EnvMode[] = ['off', 'public', 'commercial', 'self-hosted'];
const NON_COMMERCIAL = 'This installation is used only to evaluate deepdive or for non-commercial purposes (personal, non-profit, education or public research). It is not used by a business, not even internally or at small scale, as Open-Meteo\'s free API requires.';
const okDay = (v: any) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/');

let disasterRun: Promise<any> | null = null;

async function operatorView(store: Store) {
  const s = await envSettings(store);
  const run = await store.records.get('installation', 'environment-run').catch(() => null);
  const gd = await store.records.get('installation', 'environment-gdacs').catch(() => null);
  return {
    disasters: { through: gd?.through || null, at: gd?.at || null, backfill: !!gd?.backfill, pending: (gd?.pending || []).map((p: any) => p.name || String(p.eventid)), reading: !!disasterRun, credit: GDACS_CREDIT },
    mode: s.mode, baseUrl: s.baseUrl || null, keyHint: s.key?.hint || null, minHours: s.minHours, backfillDays: s.backfillDays,
    retentionYears: s.retentionYears, declaration: s.declaration || null, nonCommercialWords: NON_COMMERCIAL, attribution: ATTRIBUTION,
    tier: await editionTier(store), allowedHours: ALLOWED_HOURS,
    held: s.mode === 'off' ? null : await envStatus().catch(() => null), lastRun: run || null,
    variables: ENV_VARIABLES.map(v => ({ key: v.key, label: v.label, unit: v.unit, group: v.group })),
  };
}

async function setOperator(store: Store, uid: string, b: any) {
  await requireOperator(store, uid);
  const cur = await envSettings(store);
  const mode = String(b?.mode || cur.mode) as EnvMode;
  if (!MODES.includes(mode)) { throw fail(400, `mode: ${MODES.join(', ')}`); }
  const next: any = { ...cur, mode, by: uid, at: new Date() };
  if (mode === 'public' && cur.mode !== 'public') {
    if (b?.nonCommercial !== true) { throw fail(400, 'Open-Meteo\'s free API is for evaluation and non-commercial use only, not for any business use, even internal: confirm that, or choose a subscription key or your own Open-Meteo server'); }
    next.declaration = { words: NON_COMMERCIAL, by: uid, at: new Date() };
  }
  if (mode === 'self-hosted') {
    const u = String(b?.baseUrl ?? cur.baseUrl ?? '').trim();
    if (!/^https?:\/\/[^\s]+$/.test(u)) { throw fail(400, 'The address of your Open-Meteo server (https://…)'); }
    next.baseUrl = u.replace(/\/$/, '');
  }
  if (typeof b?.apiKey === 'string' && b.apiKey.trim()) { next.key = { sealed: await seal(b.apiKey.trim()), hint: hint(b.apiKey.trim()) }; }
  if (mode === 'commercial' && !next.key) { throw fail(400, 'Your Open-Meteo subscription key'); }
  const n = (v: any, min: number, max: number, d: number) => v === undefined ? d : Math.min(max, Math.max(min, Math.round(Number(v)) || d));
  next.minHours = ALLOWED_HOURS.includes(Number(b?.minHours)) ? Number(b.minHours) : (cur.minHours ?? ENV_DEFAULTS.minHours);
  next.backfillDays = n(b?.backfillDays, 1, 365 * 30, cur.backfillDays ?? ENV_DEFAULTS.backfillDays);
  next.retentionYears = n(b?.retentionYears, 1, 50, cur.retentionYears ?? ENV_DEFAULTS.retentionYears);
  await store.records.transaction(async tx => { tx.set('installation', 'environment', next); });
  return operatorView(store);
}

export async function assetEnvironment(store: Store, uid: string, assetId: string, q: any, tagId?: string | null) {
  const asset = okId(assetId) ? await store.records.get('assets', assetId) : null;
  if (!asset || !(await canReadAsset(asset, uid))) { throw fail(asset ? 403 : 404, asset ? 'You can\'t see this asset' : 'Not found'); }
  const s = await envSettings(store);
  // at one of its tags (E4: tag-places.ts): the tag's place, its sensors on top
  let at: any = null;
  if (tagId) {
    const tag = okId(tagId) ? await store.records.get('asset_tags', tagId) : null;
    if (!tag || tag.deleted || tag.assetId !== asset.id) { throw fail(404, 'No such tag on this asset'); }
    const { tagPlaceOf } = require('../environment/tag-places');
    at = { tag, place: await tagPlaceOf(store, tag, asset) };
  }
  const place = at ? (at.place ? { lat: at.place.lat, lon: at.place.lon, from: at.place.from, tagId: at.place.tagId, tagName: at.place.tagName } : null) : await placeOf(store, asset);
  const to = okDay(q?.to) ? q.to : iso(new Date());
  const from = okDay(q?.from) ? q.from : iso(new Date(Date.now() - 6 * 86400000));
  if (from > to) { throw fail(400, 'from is after to'); }
  const span = (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86400000 + 1;
  if (span > 366 * 30) { throw fail(400, 'At most 30 years at a time'); }
  const vars = typeof q?.vars === 'string' && q.vars ? q.vars.split(',').filter((k: string) => ENV_VARIABLES.some(v => v.key === k)) : null;
  const L = await layersOf(store, asset, at?.place ? { chain: at.place.chain, assetSensors: !at.place.tagId } : undefined);   // sensors, then providers: its organisation's (E2b), the installation's (E2c)
  const layers = L.layers.map(l => l.source), own = L.own, inst = L.installation;
  const base = { source: (own || inst || L.layers.some(l => l.source.startsWith('sensors:'))) && s.mode === 'off' ? 'provider' : s.mode, own: own ? { label: own.label, attribution: own.attribution } : null,
                 installationProvider: inst ? { label: inst.label, attribution: inst.attribution } : null, sensors: L.layers.some(l => l.source.startsWith('sensors:')), attribution: s.mode === 'off' ? '' : ATTRIBUTION, variables: ENV_VARIABLES.filter(v => !vars || vars.includes(v.key)).map(v => ({ key: v.key, label: v.label, unit: v.unit, group: v.group })) };
  const atView = at ? { tagId: at.tag.id, tagName: at.tag.name } : null;
  if (!place) { return { ...base, at: atView, place: null, cell: null, resolution: null, days: [] }; }
  const c = cellOf(place.lat, place.lon);
  const db = await envDb();
  const meta = (await db.query(`select to_char(from_day, 'YYYY-MM-DD') as from_day, to_char(to_day, 'YYYY-MM-DD') as to_day, next_pull, pull_hours, last_error from env_cells where cell = $1`, [c.cell])).rows[0] || null;
  const hourly = span <= 92;
  const rows = await readDays(c.cell, layers, from, to);
  const pick = (o: any) => vars ? Object.fromEntries(Object.entries(o || {}).filter(([k]) => vars.includes(k))) : (o || {});
  const events = (await readEvents(c.cell, layers, from, to))
    .map((e: any) => ({ day: e.day, kind: e.kind, source: e.source, severity: e.severity, peak: e.peak, unit: e.unit, hours: e.hours, ...(e.details || {}) }));
  return {
    ...base, at: atView, disasterCredit: GDACS_CREDIT, events, place: { ...place, cell: c.cell, gridLat: c.lat, gridLon: c.lon }, cell: meta, resolution: hourly ? 'hourly' : 'daily', from, to,
    days: rows.map(r => ({ day: r.day, quality: r.quality, ...(hourly && r.data.v ? { v: pick(r.data.v) } : {}), s: pick(r.data.s || (r.data.v ? summarise(r.data.v) : {})),
                           ...(layers.length > 1 ? { from: pick(r.from) } : {}) })),
  };
}

export const LICENSED = (org: string, provider: string, installation = false) => installation
  ? `${org} holds a licence from ${provider} that allows its data to be fetched, stored and shown on this installation of deepdive, for the assets of every organisation on it, for as long as it is kept here. ${org} removes the provider, and its data, when the licence ends.`
  : `${org} holds a licence from ${provider} that allows its data to be fetched, stored and shown on this installation of deepdive for ${org}'s assets, for as long as it is kept here. ${org} removes the provider, and its data, when the licence ends.`;

export async function orgFor(store: Store, uid: string, orgId: string, admin: boolean) {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  const ok = org && (admin ? await can(uid, 'administer', { orgId: org.id }, 'organisation').catch(() => false) : await can(uid, 'view', { orgId: org.id }).catch(() => false));
  if (!org || !ok) { throw fail(org ? 403 : 404, admin ? 'The organisation\'s administrators choose its provider' : 'Not found'); }
  return org;
}

export function providerView(p: any) {
  if (!p) { return null; }
  const { key, ...rest } = p;
  return { ...rest, keyHint: key?.hint || null };
}

/** The organisation holding the installation's provider licence: as the operator gives it, else the one named when
 *  published standards were switched on. */
export async function installationHolder(store: Store, body: any, current: any): Promise<string> {
  const given = String(body?.holder ?? current?.holder ?? '').trim().slice(0, 160);
  if (given) { return given; }
  const ps: any = await store.records.get('installation', 'published-standards').catch(() => null);
  return String(ps?.by?.organisation || 'The organisation running this installation');
}

export interface ProviderScope { owner: string; name: string; current: any; save: (p: any) => Promise<void>; assets: () => Promise<any[]>; }

/** A licensed provider's open routes (reading it, removing it with its data), for an organisation (its assets) or the
 *  installation (every asset; owner '*'). */
function providerRoutes(store: Store, r: Router, base: string, scopeOf: (req: any, res: any, admin: boolean) => Promise<ProviderScope>) {
  r.get(base, handler(async (req, res) => {
    const sc = await scopeOf(req, res, false);
    const tier = await editionTier(store);
    // where the assets' data comes from without (or after) this provider: the operators' choices
    const env: any = (await store.records.get('installation', 'environment').catch(() => null)) || {};
    const OPEN: Record<string, string> = { public: 'Open-Meteo (free API, evaluation only)', commercial: 'Open-Meteo (subscription)', 'self-hosted': 'Open-Meteo (this installation\'s own server)' };
    const underneath = [...(sc.owner !== INSTALL_PROVIDER && env.provider?.enabled && tier !== 'community' ? [env.provider.label || 'the installation\'s provider'] : []),
                        ...(OPEN[env.mode] ? [OPEN[env.mode]] : [])];
    const allowed = await require('../features').featureAllowed(store, 'weather-providers');
    res.json({ tier, allowed, holder: sc.name, underneath, scope: sc.owner === INSTALL_PROVIDER ? 'installation' : 'organisation', connectors: allowed ? (await api('weatherConnectors')?.(store)) || [] : [], provider: providerView(sc.current),
               status: sc.current ? await orgStatus(sc.owner) : null, licenceWords: LICENSED(sc.name, '{provider}', sc.owner === INSTALL_PROVIDER),
               variables: ENV_VARIABLES.map(v => ({ key: v.key, label: v.label, unit: v.unit })) });
  }));
  // saving, testing and fetching now: the commercial module (weather-routes.ts; extensions.ts stand-ins without it)
  r.delete(base, handler(async (req, res) => {
    const sc = await scopeOf(req, res, true);
    const db = await envDb(), src = orgSource(sc.owner);
    const days = (await db.query('delete from env_days where source = $1', [src])).rowCount || 0;
    await db.query('delete from env_events where source = $1', [src]);
    await db.query('delete from env_org_cells where org = $1', [sc.owner]);
    await sc.save(null);
    res.json({ removed: true, days });
  }));
}

export const ORG_PROVIDER = '/v1/orgs/:orgId/weather-provider', INSTALLATION_PROVIDER = '/v1/operator/environment/provider';
/** An organisation's provider (its assets), as the routes here and the module's see it. */
export const orgProviderScope = (store: Store) => async (req: any, res: any, admin: boolean): Promise<ProviderScope> => {
  const org = await orgFor(store, res.locals.uid, req.params.orgId, admin);
  return { owner: org.id, name: org.name || org.id, current: org.weatherProvider || null,
           save: async (p: any) => { await store.records.update('organisations', org.id, () => ({ weatherProvider: p })); },
           assets: async () => (await store.records.list('assets', { domain: org.id })).filter(a => !a.deleted) };
};
/** The installation's provider (every asset; operators). */
export const installationProviderScope = (store: Store) => async (req: any, res: any): Promise<ProviderScope> => {
  await requireOperator(store, res.locals.uid);
  const env: any = (await store.records.get('installation', 'environment').catch(() => null)) || {};
  const holder = await installationHolder(store, req.body, env.provider);
  return { owner: INSTALL_PROVIDER, name: holder, current: env.provider || null,
           save: async (p: any) => { if (p) { p.holder = holder; } await store.records.transaction(async tx => { tx.set('installation', 'environment', { ...ENV_DEFAULTS, ...env, provider: p }); }); },
           assets: async () => (await store.records.list('assets', {})).filter(a => !a.deleted) };
};

/** What an organisation's (or the installation's) provider has given, for its card. */
async function orgStatus(orgId: string): Promise<{ cells: number, days: number, errors: number, lastError: string | null, newest: string | null, oldest: string | null }> {
  const db = await envDb();
  const a = (await db.query(`select count(*)::int as cells, count(*) filter (where last_error is not null)::int as errors, max(last_error) as last_error from env_org_cells where org = $1`, [orgId])).rows[0];
  const b = (await db.query(`select count(*)::int as days, to_char(min(day), 'YYYY-MM-DD') as oldest, to_char(max(day), 'YYYY-MM-DD') as newest from env_days where source = $1`, [orgSource(orgId)])).rows[0];
  return { cells: a.cells, errors: a.errors, lastError: a.last_error, days: b.days, oldest: b.oldest, newest: b.newest };
}

/** A module engine, when the feature is allowed (and so the module is there): null otherwise. */
async function engine(store: Store, feature: string, name: string): Promise<((...a: any[]) => any) | null> {
  return (await require('../features').featureAllowed(store, feature)) ? api(name) : null;
}

export function environmentRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/operator/environment', handler(async (_req, res) => { await requireOperator(store, res.locals.uid); res.json(await operatorView(store)); }));
  r.put('/v1/operator/environment', handler(async (req, res) => { res.json(await setOperator(store, res.locals.uid, req.body)); }));
  r.post('/v1/operator/environment/test', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    const lat = Number(req.body?.lat), lon = Number(req.body?.lon);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) { throw fail(400, 'lat and lon'); }
    const s = await envSettings(store);
    const day = iso(new Date(Date.now() - 5 * 86400000));
    try {
      const h = await fetchHourly(s, 'archive', lat, lon, day, day);
      res.json({ ok: true, day, grid: { lat: h.lat, lon: h.lon, elevation: h.elevation }, values: Object.keys(h.values).length,
                 sample: { temp: h.values.temp?.slice(0, 24), gust: h.values.gust?.slice(0, 24), precip: h.values.precip?.slice(0, 24) } });
    } catch (e: any) { res.json({ ok: false, error: String(e?.message || e).slice(0, 300) }); }
  }));
  r.post('/v1/operator/environment/run', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    const r = await pullDue(store, { force: req.body?.all === true });
    await (await engine(store, 'weather-alerts', 'checkEventAlerts'))?.(store).catch(() => null);
    res.json(r);
  }));
  r.get('/v1/orgs/:orgId/environment', handler(async (req, res) => {
    const org = await store.records.get('organisations', req.params.orgId);
    if (!org || !(await can(res.locals.uid, 'view', { orgId: org.id }).catch(() => false))) { throw fail(org ? 403 : 404, 'Not found'); }
    const s = await envSettings(store), tier = await editionTier(store);
    res.json({ tier, pullHours: await pullHoursOf(store, org, s), chosen: Number(org.environment?.pullHours) || 24, minHours: s.minHours,
               allowed: tier === 'community' ? [24] : ALLOWED_HOURS.filter(h => h >= s.minHours), source: s.mode,
               ownProvider: !!org.weatherProvider?.enabled && await require('../features').featureAllowed(store, 'weather-providers'), alertLevel: alertLevelOf(org), alertLevels: ALERT_LEVELS,
               recommendAfter: recommendLevelOf(org), recommendLevels: RECOMMEND_LEVELS });
  }));
  r.put('/v1/orgs/:orgId/environment', handler(async (req, res) => {
    const org = await store.records.get('organisations', req.params.orgId);
    if (!org || !(await can(res.locals.uid, 'administer', { orgId: org.id }, 'organisation'))) { throw fail(org ? 403 : 404, 'The organisation\'s administrators choose this'); }
    const s = await envSettings(store);
    // the level of event that raises an after-event alert (Professional, Enterprise)
    if (req.body?.alertLevel !== undefined) {
      const lv = String(req.body.alertLevel);
      if (!ALERT_LEVELS.includes(lv)) { throw fail(400, `alertLevel: ${ALERT_LEVELS.join(', ')}`); }
      await require('../features').requireFeature(store, 'weather-alerts');
      await store.records.update('organisations', org.id, cur => ({ environment: { ...(cur.environment || {}), alertLevel: lv } }));
      if (req.body?.pullHours === undefined) { res.json({ alertLevel: lv }); return; }
    }
    // after which events an inspection of the open defects is proposed (E6; Professional, Enterprise)
    if (req.body?.recommendAfter !== undefined) {
      const lv = String(req.body.recommendAfter);
      if (!RECOMMEND_LEVELS.includes(lv)) { throw fail(400, `recommendAfter: ${RECOMMEND_LEVELS.join(', ')}`); }
      await require('../features').requireFeature(store, 'weather-recommendations');
      await store.records.update('organisations', org.id, cur => ({ environment: { ...(cur.environment || {}), recommendAfter: lv } }));
      if (req.body?.pullHours === undefined) { res.json({ recommendAfter: lv }); return; }
    }
    const h = Number(req.body?.pullHours);
    if (!ALLOWED_HOURS.includes(h)) { throw fail(400, `pullHours: ${ALLOWED_HOURS.join(', ')}`); }
    if (h !== 24) { await require('../features').requireFeature(store, 'weather-hourly'); }
    if (h < s.minHours) { throw fail(400, `This installation fetches at most every ${s.minHours} hours`); }
    await store.records.update('organisations', org.id, cur => ({ environment: { ...(cur.environment || {}), pullHours: h } }));
    res.json({ pullHours: h });
  }));
  providerRoutes(store, r, ORG_PROVIDER, orgProviderScope(store));
  providerRoutes(store, r, INSTALLATION_PROVIDER, installationProviderScope(store));
  r.get('/v1/orgs/:orgId/event-alerts', handler(async (req, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw fail(403, 'The organisation\'s staff see its alerts'); }
    const tier = await editionTier(store);
    if (!(await require('../features').featureAllowed(store, 'weather-alerts'))) { res.json({ tier, alerts: [] }); return; }
    const st = String(req.query?.status || 'open');
    const want = st === 'open' ? ['open', 'planned'] : [st];
    const all = (await store.records.list('event_alerts', { domain: req.params.orgId })).filter((a: any) => want.includes(a.status))
      .sort((x: any, y: any) => String(y.lastDay).localeCompare(String(x.lastDay)));
    const out: any[] = [], seen = new Map<string, any>();
    for (const a of all.slice(0, 500)) {
      if (!seen.has(a.assetId)) { const as = await store.records.get('assets', a.assetId); seen.set(a.assetId, as && !as.deleted && await canReadAsset(as, res.locals.uid) ? as : null); }
      const as = seen.get(a.assetId);
      if (as) { out.push({ ...a, assetName: as.assetName || as.name || '', canDecide: await canEditAsset(as, res.locals.uid) }); }
      if (out.length >= 100) { break; }
    }
    res.json({ tier, alerts: out });
  }));
  r.get('/v1/assets/:id/event-alerts', handler(async (req, res) => {
    const asset = okId(req.params.id) ? await store.records.get('assets', req.params.id) : null;
    if (!asset || !(await canReadAsset(asset, res.locals.uid))) { throw fail(asset ? 403 : 404, asset ? 'You can\'t see this asset' : 'Not found'); }
    // for the people working on the asset, not its clients (as the "getting worse" alerts)
    const staff = await canEditAsset(asset, res.locals.uid) || (asset.domain && await isStaffIn(asset.domain, res.locals.uid));
    const tier = await editionTier(store);
    if (!staff || !(await require('../features').featureAllowed(store, 'weather-forecasts'))) { res.json({ tier, alerts: [] }); return; }
    res.json({ tier, alerts: (await store.records.list('event_alerts', { assetId: asset.id })).sort((x: any, y: any) => String(y.lastDay).localeCompare(String(x.lastDay))) });
  }));
  r.patch('/v1/event-alerts/:id', handler(async (req, res) => {
    const a = okId(req.params.id) ? await store.records.get('event_alerts', req.params.id) : null;
    if (!a) { throw fail(404, 'No such alert'); }
    const asset = await store.records.get('assets', a.assetId);
    if (!asset || !(await canEditAsset(asset, res.locals.uid))) { throw fail(403, 'Its asset\'s editors decide on its alerts'); }
    const status = String(req.body?.status || '');
    if (!['open', 'acknowledged', 'dismissed'].includes(status)) { throw fail(400, 'status: open, acknowledged or dismissed'); }
    const note = req.body?.note === undefined ? undefined : String(req.body.note || '').slice(0, 2000);
    await store.records.update('event_alerts', a.id, () => ({ status, ...(note !== undefined ? { note } : {}), decidedBy: res.locals.uid, decidedAt: store.now() }));
    res.json({ ok: true, status });
  }));
  r.post('/v1/orgs/:orgId/event-alerts/check', handler(async (req, res) => {
    if (!(await can(res.locals.uid, 'administer', { orgId: req.params.orgId }, 'organisation').catch(() => false))) { throw fail(403, 'Its administrators'); }
    // without after-event alerts (Community, or a build without the module): nothing raised
    const check = await engine(store, 'weather-alerts', 'checkEventAlerts');
    const after = check ? await check(store) : { raised: 0, updated: 0, closed: 0 };
    // ?forecast=1: the forecast warnings too, for this organisation's assets (E6)
    if (req.query.forecast) {
      const want = Array.isArray(req.body?.assetIds) ? new Set(req.body.assetIds.map(String)) : null;      // some of them only
      const ids = (await store.records.list('assets', { domain: req.params.orgId })).map((a: any) => a.id).filter((id: string) => !want || want.has(id));
      const warn = await engine(store, 'weather-forecasts', 'checkForecastWarnings');
      res.json({ ...after, forecast: warn ? await warn(store, ids) : null }); return;
    }
    res.json(after);
  }));
  // degradation against exposure (E6; environment/degradation.ts) [Enterprise]: the organisation's staff; the points of
  // assets the person can't see are kept in the numbers, without their names
  const degradationFor = async (orgId: string, uid: string, refresh: boolean, only?: (g: any) => boolean) => {
    const tier = await editionTier(store);
    if (!(await require('../features').featureAllowed(store, 'weather-wear'))) { return { tier, groups: [], needs: 'enterprise' }; }
    const d = await api('degradationOf')!(store, orgId, { refresh });
    const seen = new Map<string, boolean>();
    for (const id of new Set(d.groups.flatMap((g: any) => g.points.map((p: any) => p.assetId)))) {
      const a = await store.records.get('assets', id as string);
      seen.set(id as string, !!a && await canReadAsset(a, uid));
    }
    const groups = d.groups.filter((g: any) => !only || only(g)).map((g: any) => ({ ...g, points: g.points.map((p: any) => seen.get(p.assetId) ? p : { ...p, assetId: null, assetName: null, projectId: null }) }));
    return { tier, ...d, groups };
  };
  r.get('/v1/orgs/:orgId/degradation', handler(async (req, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw fail(403, 'The organisation\'s staff see this'); }
    res.json(await degradationFor(req.params.orgId, res.locals.uid, !!req.query.refresh));
  }));
  // an asset's own: the groups of the defect classes found on it, its points marked
  r.get('/v1/assets/:id/degradation', handler(async (req, res) => {
    const asset = okId(req.params.id) ? await store.records.get('assets', req.params.id) : null;
    if (!asset || !(await canReadAsset(asset, res.locals.uid))) { throw fail(asset ? 403 : 404, asset ? 'You can\'t see this asset' : 'Not found'); }
    if (!asset.domain || !(await isStaffIn(asset.domain, res.locals.uid))) { res.json({ tier: await editionTier(store), groups: [] }); return; }
    const classes = new Set((await store.records.list('findings', { assetId: asset.id })).filter((f: any) => !f.deleted)
      .flatMap((f: any) => [f.standardClassKey, String(f.defectClass || '').trim().toLowerCase()].filter(Boolean)));
    const d: any = await degradationFor(asset.domain, res.locals.uid, false, g => classes.has(g.classKey) || classes.has(String(g.defectClass || '').toLowerCase()));
    res.json({ ...d, assetId: asset.id, groups: (d.groups || []).filter((g: any) => g.drivers.length) });
  }));
  r.get('/v1/orgs/:orgId/exposure-fleet', handler(async (req, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw fail(403, 'The organisation\'s staff see this'); }
    const tier = await editionTier(store);
    if (!(await require('../features').featureAllowed(store, 'weather-exposure'))) { res.json({ tier, assets: {} }); return; }
    const f = await api('fleetExposure')!(store, req.params.orgId);
    // only the assets the person can see
    const seen: Record<string, any> = {};
    for (const [id, v] of Object.entries(f.assets)) {
      const a = await store.records.get('assets', id);
      if (a && await canReadAsset(a, res.locals.uid)) { seen[id] = v; }
    }
    res.json({ tier, ...f, assets: seen });
  }));
  r.get('/v1/assets/:id/exposure-rank', handler(async (req, res) => {
    const asset = okId(req.params.id) ? await store.records.get('assets', req.params.id) : null;
    if (!asset || !(await canReadAsset(asset, res.locals.uid))) { throw fail(asset ? 403 : 404, asset ? 'You can\'t see this asset' : 'Not found'); }
    const tier = await editionTier(store);
    if (!(await require('../features').featureAllowed(store, 'weather-exposure')) || !asset.domain) { res.json({ tier, rank: null }); return; }
    const f = await api('fleetExposure')!(store, asset.domain);
    // its own rank only: the others' are not named
    res.json({ tier, from: f.from, to: f.to, compared: f.compared, minAssets: f.minAssets, drivers: f.drivers, rank: f.assets[asset.id] || null });
  }));
  r.get('/v1/assets/:id/forecast', handler(async (req, res) => {
    const asset = okId(req.params.id) ? await store.records.get('assets', req.params.id) : null;
    if (!asset || !(await canReadAsset(asset, res.locals.uid))) { throw fail(asset ? 403 : 404, asset ? 'You can\'t see this asset' : 'Not found'); }
    const tier = await editionTier(store);
    if (!(await require('../features').featureAllowed(store, 'weather-forecasts'))) { res.json({ tier, source: null, time: [], values: {} }); return; }
    // ?tag=: at one of its tags with its own place (E4)
    let at: any = null;
    if (typeof req.query.tag === 'string' && req.query.tag) {
      const tag = okId(req.query.tag) ? await store.records.get('asset_tags', req.query.tag) : null;
      if (!tag || tag.deleted || tag.assetId !== asset.id) { throw fail(404, 'No such tag on this asset'); }
      at = await require('../environment/tag-places').tagPlaceOf(store, tag, asset);
    }
    try { res.json({ tier, ...(await api('forecastOf')!(store, asset, at ? { lat: at.lat, lon: at.lon } : null)), ...(at ? { at: { tagId: req.query.tag, from: at.from } } : {}) }); }
    catch (e: any) { res.json({ tier, error: `The forecast couldn't be fetched: ${String(e?.message || e).slice(0, 200)}`, time: [], values: {} }); }
  }));
  r.get('/v1/inspections/:id/conditions', handler(async (req, res) => {
    const project = await projectFor(store, okId(req.params.id) ? req.params.id : '', res.locals.uid, false);
    res.json(await captureConditions(store, project, { fetch: req.query?.fetch !== '0' }));
  }));
  r.get('/v1/assets/:id/environment', handler(async (req, res) => { res.json(await assetEnvironment(store, res.locals.uid, req.params.id, req.query)); }));
  // tags with their own place (E4; environment/tag-places.ts)
  r.get('/v1/tags/:id/environment', handler(async (req, res) => {
    const tag = okId(req.params.id) ? await store.records.get('asset_tags', req.params.id) : null;
    if (!tag || tag.deleted) { throw fail(404, 'No such tag'); }
    res.json(await assetEnvironment(store, res.locals.uid, tag.assetId, req.query, tag.id));
  }));
  r.get('/v1/assets/:id/places', handler(async (req, res) => {
    const asset = okId(req.params.id) ? await store.records.get('assets', req.params.id) : null;
    if (!asset || asset.deleted || !(await canReadAsset(asset, res.locals.uid))) { throw fail(asset ? 403 : 404, 'Not found'); }
    const layouts = (await store.records.list('plant_layouts', { assetId: asset.id })).filter((l: any) => !l.deleted && l.current?.geo).length;
    res.json({ ...(await require('../environment/tag-places').placesOfAsset(store, asset)), geoLayouts: layouts, canEdit: await canEditAsset(asset, res.locals.uid) });
  }));
  const tagToEdit = async (uid: string, id: string) => {
    const tag = okId(id) ? await store.records.get('asset_tags', id) : null;
    if (!tag || tag.deleted) { throw fail(404, 'No such tag'); }
    const asset = await store.records.get('assets', tag.assetId);
    if (!asset || !(await canEditAsset(asset, uid))) { throw fail(403, 'Its editors set where its tags are'); }
    return { tag, asset };
  };
  r.put('/v1/tags/:id/place', handler(async (req: any, res) => {
    const { tag } = await tagToEdit(res.locals.uid, req.params.id);
    if (req.body?.clear === true || req.body?.place === null) {
      await store.records.update('asset_tags', tag.id, () => ({ place: null }));
      return res.json({ place: null });
    }
    let p: any;
    try { p = require('../environment/tag-places').checkedPlace(req.body); } catch (e: any) { throw fail(400, e.message); }
    const place = { ...p, from: 'hand', setAt: new Date().toISOString(), setBy: res.locals.uid };
    await store.records.update('asset_tags', tag.id, () => ({ place }));
    require('../environment/pull').syncCells(store).catch(() => null);          // its cell fetched from the next pull
    res.json({ place });
  }));
  r.post('/v1/assets/:id/tag-places', handler(async (req: any, res) => {
    const asset = okId(req.params.id) ? await store.records.get('assets', req.params.id) : null;
    if (!asset || asset.deleted || !(await canEditAsset(asset, res.locals.uid))) { throw fail(asset ? 403 : 404, 'Its editors set where its tags are'); }
    const { checkedPlace } = require('../environment/tag-places');
    if (req.body?.fromLayout) {
      const out = await require('../environment/tag-places').placesFromLayout(store, asset, String(req.headers.authorization || ''));
      require('../environment/pull').syncCells(store).catch(() => null);
      return res.json(out);
    }
    // a CSV: tag (its name, code or id), lat, lon
    const { parseCsv } = require('../environment/sensors');
    const { header, rows } = parseCsv(String(req.body?.csv || ''));
    const col = (n: string[]) => header.findIndex((h: string) => n.includes(h.trim().toLowerCase()));
    const c = { tag: col(['tag', 'name', 'code', 'id']), lat: col(['lat', 'latitude']), lon: col(['lon', 'lng', 'long', 'longitude']) };
    if (c.tag < 0 || c.lat < 0 || c.lon < 0) { throw fail(400, 'A header row with tag, lat and lon'); }
    const tags = (await store.records.list('asset_tags', { assetId: asset.id })).filter(t => !t.deleted);
    const find = (k: string) => { const q = k.trim().toLowerCase(); return tags.find(t => t.id === k.trim()) || tags.find(t => String(t.code || '').toLowerCase() === q) || tags.find(t => String(t.name).toLowerCase() === q); };
    const ok: any[] = [], errors: any[] = [];
    rows.forEach((r: string[], i: number) => {
      const t = find(r[c.tag] || '');
      if (!t) { errors.push({ line: i + 2, why: `no tag "${r[c.tag]}" on this asset` }); return; }
      try { ok.push({ t, p: checkedPlace({ lat: r[c.lat], lon: r[c.lon] }) }); } catch (e: any) { errors.push({ line: i + 2, why: e.message }); }
    });
    if (req.body?.dryRun || errors.length) { return res.status(req.body?.dryRun ? 200 : 400).json({ set: 0, would: ok.length, errors: errors.slice(0, 200) }); }
    const now = new Date().toISOString();
    for (const x of ok) { await store.records.update('asset_tags', x.t.id, () => ({ place: { ...x.p, from: 'file', setAt: now, setBy: res.locals.uid } })); }
    require('../environment/pull').syncCells(store).catch(() => null);
    res.json({ set: ok.length, errors: [] });
  }));
  r.get('/v1/assets/:id/exposure', handler(async (req, res) => {
    const asset = okId(req.params.id) ? await store.records.get('assets', req.params.id) : null;
    if (!asset || !(await canReadAsset(asset, res.locals.uid))) { throw fail(asset ? 403 : 404, asset ? 'You can\'t see this asset' : 'Not found'); }
    // a range (Compare, a defect since first seen): that span's profile; else each gap between its inspections
    if (okDay(req.query?.from) && okDay(req.query?.to)) {
      if (String(req.query.from) > String(req.query.to)) { throw fail(400, 'from is after to'); }
      res.json(await exposureBetween(store, asset, String(req.query.from), String(req.query.to)));
      return;
    }
    res.json(await exposureOf(store, asset));
  }));
  r.get('/v1/assets/:id/environment/events', handler(async (req, res) => {
    const asset = okId(req.params.id) ? await store.records.get('assets', req.params.id) : null;
    if (!asset || !(await canReadAsset(asset, res.locals.uid))) { throw fail(asset ? 403 : 404, asset ? 'You can\'t see this asset' : 'Not found'); }
    const place = await placeOf(store, asset);
    if (!place) { res.json({ place: null, events: [] }); return; }
    const to = okDay(req.query?.to) ? String(req.query.to) : iso(new Date()), from = okDay(req.query?.from) ? String(req.query.from) : iso(new Date(Date.now() - 365 * 86400000));
    const L = await layersOf(store, asset);
    const events = (await readEvents(cellOf(place.lat, place.lon).cell, L.layers.map(l => l.source), from, to))
      .map((e: any) => ({ day: e.day, kind: e.kind, source: e.source, severity: e.severity, peak: e.peak, unit: e.unit, hours: e.hours, ...(e.details || {}) }));
    res.json({ from, to, events, credit: GDACS_CREDIT });
  }));
  // GDACS is slow (up to ten minutes a read): started here, its progress on the operator view
  r.post('/v1/operator/environment/disasters', handler(async (_req, res) => {
    await requireOperator(store, res.locals.uid);
    if (!disasterRun) {
      disasterRun = pullDisasters(store).catch(e => console.error('GDACS read failed', e)).finally(() => { disasterRun = null; });
    }
    res.json({ started: true });
  }));
  return r;
}
