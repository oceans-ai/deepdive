/**
 * The platform API (platform plan, step 2: the data access layer). The browser reads and changes data through it
 * instead of the database itself, so the database can change underneath (step 3: Postgres) without changing the app.
 *
 *   /v1/findings   findings.ts
 *   /v1/evidence   evidence.ts (review status, scale, narration, tags of images and videos)
 *   /v1/comments   comments.ts
 *   /v1/views      views.ts (saved review filters)
 *   /v1/datasets, /v1/items, /v1/inspections   datasets.ts (data sets, moving and removing items, methods)
 *   /v1/inspections/:id/summary, /class-cleanup   ai.ts (an inspection's summary; a class's marks taken off)
 *   /v1/live       live.ts (live updates: a WebSocket, attached by server.ts; needs the API as its own server)
 *
 * Every request needs the caller's sign-in (Authorization: Bearer <token>); each route then checks what the caller may
 * do. Served by server.ts.
 */
import * as express from 'express';
import { AccessError, callerOf, sendAccessError, useStoreIdentity } from '../access';
import { summaryRoutes } from './ai';
import { commentsRoutes } from './comments';
import { dataSetRoutes } from './datasets';
import { evidenceRoutes } from './evidence';
import { layoutsRoutes } from './layouts';
import { tagsRoutes } from './tags';
import { orgsRoutes } from './orgs';
import { deletionRoutes } from './deletion';
import { defectsRoutes } from './defects';
import { libraryRoutes } from './library';
import { uploadsRoutes } from './uploads';
import { signedUploadRoutes } from './signed-uploads';
import { fileRoutes } from './filelinks';
import { reportsRoutes } from './reports';
import { templateRoutes } from './templates';
import { templateLibraryRoutes } from './template-library';
import { htmlReportRoutes } from './html-reports';
import { findingsExportRoutes } from './findings-export';
import { contentBlockRoutes } from './content-blocks';
import { adminRoutes } from './admin';
import { llmAdminRoutes, llmLauncherRoute } from './llm';
import { publishedStandardsRoutes } from './published-standards';
import { environmentRoutes } from './environment';
import { sensorRoutes } from './sensors';
import { sensorFeedRoutes } from './sensor-feeds';
import { gatewayTls } from './gateway-tls';
import { plantLayoutRoutes } from './plantlayouts';
import { temperatureRoutes } from './temperatures';
import { scansRoutes } from './scans';
import { pipelineRoutes } from './pipeline';
import { multipartRoutes } from './multipart';
import { taskRoutes } from '../work/queue';
import { processingRoutes } from '../work/processing';
import { lifecycleRoutes } from './lifecycle';
import { findingsRoutes } from './findings';
import { accountRoutes } from './account';
import { setupGuideRoutes } from './setup-guide';
import { workRoutes } from './work';
import { myAccountRoutes } from './my-account';
import { assetRoutes } from './assets';
import { inspectionRoutes } from './inspections';
import { classRoutes } from './classes';
import { profileRoutes } from './profiles';
import { dailyReportRoutes } from './dailyreports';
import { dailyHtmlRoutes } from './daily-html';
import { reportSigningRoutes } from './report-signing';
import { reportCoverRoutes } from './report-cover';
import { drawingRoutes } from './drawings';
import { model3dRoutes } from './models3d';
import { imageWorkRoutes } from './imagework';
import { equipmentRoutes } from './equipment';
import { identityRoutes } from './identity';
import { invitationRoutes } from './invitations';
import { announceSetup, operatorRoutes, requireOperator, setupRoutes } from './operator';
import { brandKitRoutes } from './brand-kits';
import { packRoutes } from './packs';
import { readinessRoutes } from './readiness';
import { engagementRoutes } from './engagements';
import { changeRequestRoutes } from './change-requests';
import { claimRoutes } from './claim';
import { accountabilityRoutes } from './accountability';
import { qualificationRoutes } from './qualifications';
import { refusal, securityRoutes } from './security';
import { ssoRoutes } from './sso';
import { handoverRoutes } from './handover';
import { scimSettingsRoutes } from './scim';
import { Store } from './store';
import { viewsRoutes } from './views';
import { modelRoutes, tilingReportRoute } from './models';
import { reconstructionReportRoute, reconstructionRoutes } from './reconstructions';
import { modelCameraReportRoute, modelCameraRoutes } from './model-cameras';
import { serviceAccountRoutes, serviceCaller } from './service-accounts';
import { modelFindingsReportRoute, modelFindingsRoutes } from './model-findings';
import { modelRegionsReportRoute, modelRegionsRoutes } from './model-regions';
import { turbineReportRoute, turbineRoutes } from './turbine-models';
import { bladeMapRoutes } from './blade-map';
import { zoomGridRoutes } from './zoom-grids';
import { towerMapRoutes } from './tower-map';
import { nacelleMapRoutes } from './nacelle-map';
import { jacketRoutes } from './jacket-map';
import { subseaRoutes } from './subsea-map';
import { schematicRoutes } from './schematics';
import { aiEngineRoutes } from './ai-engines';
import { aiCatalogueRoutes } from './ai-catalogue';
import { defectTrackRoutes } from './defect-tracks';
import { progressionRoutes } from './progression';
import { thicknessRoutes } from './thickness';
import { reportImportRoutes } from './report-imports';
import { standardsValuesRoutes } from './standards-values';
import { aiMethodRoutes } from './ai-methods';
import { aiTrainingRoutes } from './ai-training';
import { aiModelRoutes, aiTrainReportRoute } from './ai-models';
import { aiCheckerRoutes } from './ai-checkers';
import { aiTestSetRoutes } from './ai-benchmarks';
import { enqueue } from '../work/queue';
import { aiDetectReportRoute, aiDetectRoutes } from './ai-detect';
import { aiLevelRoutes, remeasure } from './ai-levels';
import { assessRoutes } from './assess';
import { recommendationRoutes } from './recommendations';
import { firstStepsRoutes } from './first-steps';
import { maintenanceRoutes } from './maintenance';
import { rateLimiter } from '../rate-limits';
import { apiLimitRoutes } from './api-limits';
import { eventRoutes } from './events';
import { refusedScopes } from '../scopes';
import { publicReadRoutes } from './public-reads';
import { networkRoutes } from './networks';
import { assetRegisterRoutes } from './asset-register';
import { auditRoutes } from './audit';
import { auditTrail } from '../audit';
import { changesDb } from '../changes';
import { apiBase } from './http';
import { clientIp, ipRefusal } from '../ip-allow';
import { CONTRACT_VERSION, contractOp, openApiDoc } from '../openapi';

/** This API's address for scripts and services (http.ts apiBase). */
export const apiBaseOf = apiBase;

export function createApi(store: Store): express.Express {
  // access checks read organisations from the same database as everything else here
  useStoreIdentity(store);
  const app = express();
  app.disable('x-powered-by');
  app.use(require('cors')({ origin: true, exposedHeaders: ['X-DeepDive-API', 'X-DeepDive-API-Version', 'Deprecation', 'Sunset', 'Link', 'Retry-After', 'RateLimit-Policy', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'X-Quota-Limit', 'X-Quota-Remaining', 'X-Quota-Reset', 'X-Content-SHA256', 'WWW-Authenticate', 'X-Next-Cursor', 'X-More'] }));
  // the security audit log: access and settings changed, removals, exports, refusals (audit.ts; docs/AUDIT-LOG.md)
  app.use(auditTrail(store));
  // the public API contract (openapi.ts; docs/API.md): served without sign-in; every answer says whether its route is
  // public (relied on) or internal (the app's own), and a public route on its way out says when it goes
  app.get('/v1/openapi.json', (req, res) => { res.json(openApiDoc(apiBaseOf(req))); });
  app.use('/v1', (req, res, next) => {
    const op = contractOp(req.method, req.baseUrl + req.path);
    res.set('X-DeepDive-API', op ? 'public' : 'internal');
    if (op) { res.set('X-DeepDive-API-Version', CONTRACT_VERSION); }
    if (op?.deprecated) {
      if (Date.now() > +new Date(op.deprecated.sunset)) {     // past its sunset: gone (docs/API.md)
        res.status(410).json({ code: 'gone', message: `This route was retired on ${op.deprecated.sunset}${op.deprecated.use ? `: use ${op.deprecated.use}` : ''}` });
        return;
      }
      res.set('Deprecation', 'true');
      res.set('Sunset', new Date(op.deprecated.sunset).toUTCString());
      if (op.deprecated.use) { res.set('Link', `<${op.deprecated.use}>; rel="successor-version"`); }
    }
    next();
  });
  app.use(llmLauncherRoute(store));              // the llm services' reports: signed, raw body kept
  // a detector's results can be large (thousands of images): their own limit, before the general one (ai-detect.ts)
  app.use('/v1/ai/detect/report', express.json({ limit: '50mb' }));
  // sensors' readings come in batches, and as CSV files (api/sensors.ts)
  app.use('/v1/sensors', express.json({ limit: '20mb' }));
  app.use(/^\/v1\/orgs\/[^/]+\/(readings|ot-events)$/i, express.json({ limit: '20mb' }));      // up to 50,000 readings by source tag (sensor-feeds.ts)
  app.use(/^\/v1\/assets\/[^/]+\/sensors\/csv$/i, express.text({ type: ['text/csv', 'text/plain', 'application/csv'], limit: '20mb' }));
  app.use(express.json({ limit: '2mb' }));
  app.get('/health', (_req, res) => { res.json({ ok: true }); });
  // the product, its version and edition, for the About page (no sign-in): version.ts
  app.get('/v1/version', (_req, res) => { require('../version').about(store).then((a: any) => res.json(a)).catch(() => res.json({ name: 'deepdive', version: require('../version').platformVersion() })); });
  // the model tiler reporting a job: no sign-in, the job's own token (models.ts)
  app.use(tilingReportRoute(store));
  // the photogrammetry service reporting a job: the job's own token (reconstructions.ts)
  app.use(reconstructionReportRoute(store));
  // ... and reporting a model's imported cameras (model-cameras.ts)
  app.use(modelCameraReportRoute(store));
  app.use(modelFindingsReportRoute(store));
  app.use(modelRegionsReportRoute(store));
  app.use(turbineReportRoute(store));
  // a detector engine reporting a run: the run's own token (ai-detect.ts)
  app.use(aiDetectReportRoute(store));
  app.use(aiTrainReportRoute(store));
  // a deepdive Edge gateway trading its one-time code for its credentials (no sign-in: the code; gateways.ts)
  // the commercial module's routes needing no sign-in (extensions.ts): a gateway's enrolment, …; stand-ins without it
  for (const x of require('../extensions').extensions()) { if (x.openRoutes) { app.use(x.openRoutes(store)); } }
  app.use(require('../extensions').standIns(store, true));
  // the first run (no sign-in: the setup code; once): operator.ts
  app.use('/v1/setup', setupRoutes(store));
  announceSetup(store).catch(e => console.warn('setup check', e?.message));
  // (organisations' industry packs, the industries list and assets' industries: data migrations 0002–0005 now)
  // a report's verification page asks here, without signing in (html-reports.ts)
  const hrep = htmlReportRoutes(store);
  app.use('/v1/verify', hrep.open);
  const legal = require('./legal').legalRoutes(store);
  app.use('/v1/legal', legal.open);
  const maps = require('../maps-settings').mapsRoutes(store);
  app.use('/v1/maps', maps.open);            // where the app's maps come from (maps-settings.ts)          // the terms of use and privacy notice, before signing in (legal.ts)
  // signed in: the caller's id is res.locals.uid
  app.use((req, res, next) => { callerOf(req).then(c => { res.locals.uid = c.uid; res.locals.caller = c; next(); }).catch(e => sendAccessError(res, e)); });
  // a gateway's token only through mutual TLS with its own certificate; the gateway address for gateways only (gateway-tls.ts)
  app.use(gatewayTls(store));
  // a service account's token (service-accounts.ts): refused at once once revoked; the policies for people don't apply
  app.use((req, res, next) => {
    serviceCaller(store, res.locals.caller).then(r => {
      if (r instanceof AccessError) { sendAccessError(res, r); return; }
      res.locals.service = r?.account || null;
      next();
    }).catch(e => sendAccessError(res, e));
  });
  // the networks calls may come from: an organisation's (Enterprise) and a service account's own (ip-allow.ts)
  app.use((req, res, next) => {
    const ip = clientIp(req);
    ipRefusal(store, res.locals.uid, res.locals.service, ip, req.path).then(r => {
      if (!r) { next(); return; }
      res.status(r.status).json({ code: r.code, message: r.message, ip });
    }).catch(e => { console.warn('ip allow-list', e?.message || e); next(); });
  });
  // rate limits per minute for everyone, a day's quota for an organisation's service accounts (rate-limits.ts)
  app.use(rateLimiter(store));
  // a service account's scopes: what its token may do, on top of its role (scopes.ts; docs/API-SCOPES.md)
  app.use((req, res, next) => {
    const need = refusedScopes(res.locals.service?.scopes, req.method, req.originalUrl.split('?')[0]);
    if (!need) { next(); return; }
    res.set('WWW-Authenticate', `Bearer error="insufficient_scope", scope="${need.join(' ')}"`);
    res.status(403).json({ code: 'insufficient-scope', message: `This service account's scopes don't allow this call: it needs ${need.join(' or ')}`, needed: need });
  });
  // the caller's organisations' MFA policy and session limits (security.ts); the app reads its own policy regardless
  const security = securityRoutes(store);
  app.use('/v1/me', security.me);
  app.use((req, res, next) => {
    if (res.locals.service) { next(); return; }
    refusal(store, res.locals.caller).then(r => r ? sendAccessError(res, r) : next()).catch(e => sendAccessError(res, e));
  });
  // the terms of use and privacy notice accepted (legal.ts): until then, the legal pages, accepting and /v1/me only
  app.use('/v1/legal', legal.signedIn);
  app.use(require('./legal').termsGate(store));
  // after the MFA and session refusal, like everything that reads or changes an organisation's data (security review T5)
  app.use(apiLimitRoutes(store));
  app.use(firstStepsRoutes(store));       // Home's first-steps checklist (first-steps.ts)
  app.use(require('./problems').problemRoutes(store));   // Report a problem (problems.ts)
  app.use(eventRoutes(store));
  app.use('/v1/orgs', security.orgs);
  app.use(require('./erasure').erasureRoutes(store));
  app.use(require('../features').featureRoutes(store));    // what each feature needs, for the app's teasers (features.ts)
  app.use(require('./photos').photoRoutes(store));      // photos that show people: the policy, the flag, the blur (photos.ts)   // erasing a person, their data handed to them (erasure.ts)
  app.use('/v1/findings', findingsRoutes(store));
  app.use(llmAdminRoutes(store));
  app.use(publishedStandardsRoutes(store));
  app.use(environmentRoutes(store));
  app.use(sensorRoutes(store));
  app.use(sensorFeedRoutes(store));
  app.use(reconstructionRoutes(store));
  app.use(modelCameraRoutes(store));
  app.use(modelFindingsRoutes(store, apiBaseOf));
  app.use(modelRegionsRoutes(store, apiBaseOf));
  app.use(aiDetectRoutes(store, apiBaseOf));
  app.use(aiLevelRoutes(store, apiBaseOf));
  app.use(assessRoutes(store));
  app.use(recommendationRoutes(store));
  app.use(maintenanceRoutes(store));
  app.use(publicReadRoutes(store));       // the public API's reads (public-reads.ts; docs/API.md)
  app.use(networkRoutes(store));          // allowed networks (networks.ts; ip-allow.ts)
  app.use(assetRegisterRoutes(store));    // references everywhere, the asset register in step (asset-register.ts)
  app.use(auditRoutes(store));            // the audit log, read (audit.ts)
  // the commercial module's routes (extensions.ts; step 4 of the edition plan): data export, …; none in a public build
  for (const x of require('../extensions').extensions()) { if (x.routes) { app.use(x.routes(store)); } }
  app.use(require('../extensions').standIns(store));
  changesDb().catch(e => console.warn('change log', e?.message || e));   // the change log kept from the start
  app.use(turbineRoutes(store));
  app.use(bladeMapRoutes(store));
  app.use(zoomGridRoutes(store));
  app.use(towerMapRoutes(store));
  app.use(nacelleMapRoutes(store));
  app.use(jacketRoutes(store));
  app.use(subseaRoutes(store));
  app.use(schematicRoutes(store));
  app.use(aiEngineRoutes(store));
  app.use(aiCatalogueRoutes(store));
  app.use(defectTrackRoutes(store));
  app.use(progressionRoutes(store));
  app.use(thicknessRoutes(store));
  app.use(reportImportRoutes(store));      // old reports read into readings and findings (report-imports.ts)
  app.use(standardsValuesRoutes(store));
  app.use(aiMethodRoutes(store));
  app.use(aiTrainingRoutes(store, apiBaseOf));
  app.use(aiModelRoutes(store, apiBaseOf));
  app.use(aiCheckerRoutes(store));
  app.use(aiTestSetRoutes(store, async (orgId, family, uid, req) => {
    await enqueue(store, { type: 'score-checkers', uid, orgId, projectId: null, assetId: null, subject: `ai_benchmarks/${orgId}~${family}`,
                           key: `score-checkers:${orgId}:${family}:${Date.now()}`, title: `AI: scoring the ${family} checkers on the test set`, input: { orgId, family } });
    // the engine in use measured on the grown test set (its level: ai-levels.ts)
    await remeasure(store, uid, orgId, family, apiBaseOf(req));
  }));
  const svc = serviceAccountRoutes(store, apiBaseOf);
  app.use('/v1/orgs', svc.orgs);
  app.use('/v1/service-accounts', svc.accounts);
  const models = modelRoutes(store);
  app.use('/v1/models', models.models);
  app.use('/v1/assets', models.assets);
  app.use('/v1/evidence', evidenceRoutes(store));
  app.use('/v1/comments', commentsRoutes(store));
  app.use('/v1/views', viewsRoutes(store));
  const sets = dataSetRoutes(store);
  app.use('/v1/datasets', sets.datasets);
  app.use('/v1/items', sets.items);
  app.use('/v1/inspections', sets.inspections);
  app.use('/v1/inspections', summaryRoutes(store));
  app.use('/v1/layouts', layoutsRoutes(store));
  app.use('/v1/tags', tagsRoutes(store));
  const orgs = orgsRoutes(store);
  app.use('/v1/orgs', orgs.orgs);
  app.use('/v1/inspections', orgs.people);
  const del = deletionRoutes(store);
  app.use('/v1/asset-items', del.items);
  app.use('/v1/deletion', del.deletion);
  app.use('/v1/inspections', del.inspections);
  app.use('/v1/assets', del.assets);
  const defects = defectsRoutes(store);
  app.use('/v1/defects', defects.defects);
  app.use('/v1/library', libraryRoutes(store));
  app.use('/v1/inspections', uploadsRoutes(store));
  app.use('/v1/inspections', signedUploadRoutes(store));
  app.use('/v1/uploads/multipart', multipartRoutes());           // big files in parts (multipart.ts)
  const fl = fileRoutes(store);
  app.use('/v1/files', fl.files);
  app.use('/v1/assets', fl.assets);
  app.use('/v1/models', fl.models);
  app.use('/v1/layouts', fl.layouts);
  app.use('/v1/templates', templateRoutes(store));
  const tlib = templateLibraryRoutes(store);
  app.use('/v1/templates', tlib.templates);
  app.use('/v1/orgs', tlib.orgs);
  app.use('/v1/sites', tlib.sites);
  app.use('/v1/inspections', tlib.inspections);
  app.use('/v1/inspections', hrep.inspections);
  app.use('/v1/inspections', dailyHtmlRoutes(store));
  app.use('/v1/inspections', findingsExportRoutes(store));
  const cblocks = contentBlockRoutes(store);
  app.use('/v1/orgs', cblocks.orgs);
  app.use('/v1/content-blocks', cblocks.blocks);
  app.use('/v1/inspections', cblocks.inspections);
  app.use('/v1/html-reports', hrep.reports);
  const reports = reportsRoutes(store);
  app.use('/v1/orgs', reports.orgs);
  app.use('/v1/admin', reports.admin);
  app.use('/v1/admin', adminRoutes(store));
  const plant = plantLayoutRoutes(store);
  app.use('/v1/layouts', plant.layouts);
  app.use('/v1/inspections', plant.inspections);
  app.use('/v1/images', plant.images);
  { const t = temperatureRoutes(store); app.use('/v1/images', t.images); app.use('/v1/inspections', t.inspections); }
  app.use('/v1/inspections', scansRoutes(store));
  const pipe = pipelineRoutes(store);
  app.use('/v1/tasks', taskRoutes(store));                  // the work queue (work/kinds.ts): one's tasks
  app.use('/v1/inspections', pipe.inspections);
  app.use('/v1/layouts', pipe.layouts);
  app.use('/v1/inspections', defects.inspections);
  const account = accountRoutes(store);
  app.use('/v1/people', account.people);
  app.use('/v1/me', account.me);
  app.use('/v1/notifications', account.notifications);
  app.use('/v1/clients', account.clients);
  app.use('/v1/sites', account.sites);
  app.use('/v1/orgs', account.orgs);
  const assetsR = assetRoutes(store);
  app.use('/v1/assets', assetsR.assets);
  app.use('/v1/tags', assetsR.tags);
  app.use('/v1/drawings', assetsR.drawings);
  app.use('/v1/models', assetsR.models);
  const insp = inspectionRoutes(store);
  app.use('/v1/assets', insp.assets);
  app.use('/v1/inspections', insp.inspections);
  app.use('/v1/inspection-invites', insp.invites);
  app.use('/v1/inspections', classRoutes(store).inspections);
  const prof = profileRoutes(store);
  app.use('/v1/orgs', prof.orgs);
  app.use('/v1/profiles', prof.profiles);
  app.use('/v1/proposals', prof.proposals);
  app.use('/v1/inspections', dailyReportRoutes(store).inspections);
  app.use('/v1/reports', reportSigningRoutes(store));
  app.use('/v1/inspections', reportCoverRoutes(store));
  const dr = drawingRoutes(store);
  app.use('/v1/assets', dr.assets);
  app.use('/v1/drawings', dr.drawings);
  app.use('/v1/link-images', dr.links);
  app.use('/v1/models', dr.models);
  app.use('/v1/inspections', dr.inspections);
  const m3 = model3dRoutes(store);
  app.use('/v1/models', m3.models);
  app.use('/v1/inspections', m3.inspections);
  app.use('/v1/assets', m3.assets);
  const iw = imageWorkRoutes(store);
  app.use('/v1/images', iw.images);
  app.use('/v1/inspections', iw.inspections);
  const eq = equipmentRoutes(store);
  app.use('/v1/orgs', eq.orgs);
  app.use('/v1/equipment', eq.equipment);
  app.use('/v1/standards', eq.standards);
  app.use('/v1/assets', eq.assets);
  app.use('/v1/activity-notifications', account.activity);
  const ids = identityRoutes(store);
  app.use('/v1/me', ids.me);
  app.use('/v1/orgs', ids.orgs);
  app.use('/v1/grants', ids.grants);
  app.use('/v1/roles', ids.roles);
  const inv = invitationRoutes(store);
  app.use('/v1/orgs', inv.orgs);
  app.use('/v1/invitations', inv.invitations);
  app.use('/v1/me', inv.me);
  { const lc = lifecycleRoutes(store); app.use('/v1/assets', lc.assets); app.use('/v1/events', lc.events); app.use('/v1/orgs', lc.orgs); app.use('/v1/tags', lc.tags); }   // lifecycle (B1), limits (B3)
  app.use('/v1/operator/processing', processingRoutes(store, uid => requireOperator(store, uid)));   // the work queue (work/processing.ts)
  app.use('/v1/operator', operatorRoutes(store));
  app.use('/v1/operator', legal.operator);
  app.use('/v1/operator', maps.operator);
  const kits = brandKitRoutes(store);
  app.use('/v1/operator', kits.operator);
  app.use('/v1/installation', kits.installation);
  app.use('/v1/orgs', kits.orgs);
  const pk = packRoutes(store);
  app.use('/v1/packs', pk.packs);
  app.use('/v1/orgs', pk.orgs);
  app.use('/v1/assets', pk.assets);
  app.use('/v1/orgs', readinessRoutes(store).orgs);
  app.use('/v1/orgs', setupGuideRoutes(store));
  app.use('/v1/me', workRoutes(store));
  { const a = myAccountRoutes(store); app.use('/v1/me', a.me); app.use('/v1/support', a.support); app.use('/v1/operator', a.operator); }   // onboarding O4            // onboarding O3: one's work for Home, the first tour   // onboarding O2: the guided setup, assets from a spreadsheet
  const eng = engagementRoutes(store);
  app.use('/v1/orgs', eng.orgs);
  app.use('/v1/engagements', eng.engagements);
  app.use('/v1/inspections', eng.inspections);
  app.use('/v1/vendors', eng.vendorList);
  app.use('/v1/orgs', claimRoutes(store).orgs);
  { const acc = accountabilityRoutes(store); app.use('/v1/orgs', acc.orgs); app.use('/v1/accountability', acc.items); }
  { const sso = ssoRoutes(store); app.use('/v1/orgs', sso.orgs); app.use('/v1/me', sso.me); }
  app.use('/v1/orgs', scimSettingsRoutes(store));
  { const h = handoverRoutes(store); app.use('/v1/orgs', h.orgs); app.use('/v1/handovers', h.items); app.use('/v1/me', h.me); }
  { const q = qualificationRoutes(store); app.use('/v1/orgs', q.orgs); app.use('/v1/qualifications', q.items); app.use('/v1/me', q.me); app.use('/v1/inspections', q.inspections); }
  const cr = changeRequestRoutes(store);
  app.use('/v1/inspections', cr.inspections);
  app.use('/v1/change-requests', cr.requests);
  app.use((_req, res) => { res.set('X-DeepDive-Route', 'none'); res.status(404).json({ message: 'Not found' }); });   // no such route (not a record)
  return app;
}
