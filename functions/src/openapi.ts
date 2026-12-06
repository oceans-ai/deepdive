/**
 * The public API contract (integrations plan I1; docs/API.md): the routes scripts and systems may rely on, described as
 * OpenAPI 3.1 and served at GET /v1/openapi.json (no sign-in). Routes not in it are the app's own: they may change
 * without notice. Every answer says which it is (X-DeepDive-API: public | internal), and a public route on its way out
 * carries Deprecation and Sunset headers (docs/API.md: the deprecation policy).
 *
 * The routes are listed once here (OPERATIONS); dev/smoke/openapi_smoke.py checks each exists and answers in its shape,
 * and that docs/openapi.json is this document (write it with: node -e "require('./lib/openapi').writeDoc('../docs/openapi.json')").
 */
import { EVENT_NAMES } from './events';
import { ALL_SCOPES, SCOPE_AREAS } from './scopes';

export const CONTRACT_VERSION = '1.9.0';

type Schema = Record<string, any>;
const ref = (n: string): Schema => ({ $ref: `#/components/schemas/${n}` });
const str = (description?: string, extra: Schema = {}): Schema => ({ type: 'string', ...(description ? { description } : {}), ...extra });
const nstr = (description?: string): Schema => ({ type: ['string', 'null'], ...(description ? { description } : {}) });
const num = (description?: string): Schema => ({ type: ['number', 'null'], ...(description ? { description } : {}) });
const int = (description?: string): Schema => ({ type: 'integer', ...(description ? { description } : {}) });
const bool = (description?: string): Schema => ({ type: 'boolean', ...(description ? { description } : {}) });
const arr = (items: Schema, description?: string): Schema => ({ type: 'array', items, ...(description ? { description } : {}) });
const obj = (properties: Record<string, Schema>, required: string[] = [], description?: string): Schema =>
  ({ type: 'object', properties, ...(required.length ? { required } : {}), ...(description ? { description } : {}) });
const page = (item: string): Schema => obj({ items: arr(ref(item)), cursor: nstr('Pass as cursor for the next page'), more: bool('More after this page') }, ['items', 'cursor', 'more']);
const anyObj = (description?: string): Schema => ({ type: 'object', additionalProperties: true, ...(description ? { description } : {}) });

export const SCHEMAS: Record<string, Schema> = {
  Error: obj({ message: str(), code: str('A short code where one helps: rate-limited, quota-exceeded, insufficient-scope, …') }, ['message']),
  ExternalRef: obj({ system: str('The other system, e.g. SAP'), kind: str('', { enum: ['floc', 'equipment', 'other'] }), id: str() }, ['system', 'kind', 'id']),
  Location: { type: ['object', 'null'], properties: { lat: { type: 'number' }, lon: { type: 'number' } } },
  Site: obj({ id: str(), name: str(), type: nstr(), clientId: nstr('The client it is kept for'), ownerOrgId: nstr(), location: ref('Location'),
              description: str(), externalRefs: arr(ref('ExternalRef')) }, ['id', 'name']),
  Asset: obj({ id: str(), name: str(), assetClass: nstr('e.g. wind-turbine, pv-plant, flare'), industry: nstr(), siteId: nstr(), clientId: nstr(),
               ownerOrgId: nstr('The organisation that owns it'), workspaceOrgId: nstr('The organisation whose workspace holds it'),
               location: ref('Location'), externalRefs: arr(ref('ExternalRef')), createdAt: nstr(), link: nstr('In the app') }, ['id', 'name']),
  AssetRef: obj({ id: str(), name: str(), assetClass: nstr(), siteId: nstr(), externalRefs: arr(ref('ExternalRef')) }, ['id']),
  Tag: obj({ id: str(), name: str(), code: nstr(), kind: nstr('component, area, module, …'), parentId: nstr(), externalRefs: arr(ref('ExternalRef')) }, ['id', 'name']),
  Inspection: obj({ id: str(), name: str(), assetId: nstr(), date: nstr('YYYY-MM-DD'), endDate: nstr(), type: nstr(), methods: arr(str()),
                    status: str('', { enum: ['in-progress', 'sealed', 'amending'] }),
                    sealed: { type: ['object', 'null'], properties: { revision: int(), at: nstr(), reportId: nstr() } },
                    workspaceOrgId: nstr(), ownerOrgId: nstr(), reportNumber: nstr(), externalRefs: arr(ref('ExternalRef')),
                    profile: { type: ['object', 'null'], properties: { key: str(), version: num(), title: nstr() } }, link: nstr() }, ['id', 'name', 'status']),
  InspectionRef: obj({ id: str(), name: str(), date: nstr() }, ['id']),
  Finding: obj({ id: str(), inspectionId: nstr(), assetId: nstr(), defectClass: nstr(), severity: num('The level in the profile\'s scale'), kind: nstr('visual, thermal, …'),
                 origin: nstr('Who made it: workspace (a person), ai, scan, thermal-scan, checker, import'),
                 reviewStatus: str('', { enum: ['unreviewed', 'reviewed', 'checked'] }), status: str(), confidence: num(), imageId: nstr(), note: str(),
                 values: anyObj('Its measurements and place, by the profile\'s fields'),
                 tags: arr(obj({ id: str(), name: str(), externalRefs: arr(ref('ExternalRef')) })), externalRefs: arr(ref('ExternalRef')), createdAt: nstr(), updatedAt: nstr(), link: nstr() },
               ['id', 'reviewStatus']),
  FinalReport: obj({ inspectionId: str(), reportId: str(), revision: int(), issuedAt: nstr(), sha256: nstr('Of the PDF'), verifyCode: nstr('Checked at /verify'),
                     superseded: bool(), name: nstr(), pdf: str('Base64') }, ['inspectionId', 'reportId', 'pdf']),
  WorkRequest: anyObj('A recommendation approved, as a maintenance system sees it (docs/MAINTENANCE.md): id, status, action, actionLabel, urgency, dueDate, asset, location, defects, …'),
  MaintenanceUpdate: obj({ workRequestId: str(), system: str(), workOrder: str(), orgId: str('When neither of the above matches'),
                           status: str('', { enum: ['in-progress', 'done', 'deferred'] }),
                           outcome: str('', { enum: ['repaired', 'replaced', 'no-defect-found', 'worse-than-reported', 'deferred', 'other'] }),
                           completedAt: str(), notes: str(), severityFound: int(), hours: { type: 'number' }, parts: arr(str()), idempotencyKey: str() }),
  Sensor: obj({ id: str(), assetId: str(), tagId: nstr(), name: str(), measure: nstr(), kind: str(), label: str(), unit: str(), factor: { type: 'number' },
                serial: str(), note: str(), source: nstr('Its tag in the source system (historian, SCADA, MQTT topic): one sensor per tag in the organisation'),
                measurement: nstr('A condition measurement of the asset class: its limits apply'), limits: { oneOf: [ref('SensorLimits'), { type: 'null' }] },
                effectiveLimits: { type: ['object', 'null'], description: 'What its readings are checked against, and from where (sensor, tag, organisation, profile)' },
                alarm: { type: ['object', 'null'], description: '{ level: warning | alarm, alarmId } while past a limit' },
                last: { type: ['object', 'null'] }, count: int(), createdAt: { type: ['string', 'object', 'null'] } }, ['id', 'name']),
  SensorLimits: obj({ high: { type: 'number' }, highWarn: { type: 'number' }, low: { type: 'number' }, lowWarn: { type: 'number' },
                      deadband: { type: 'number', description: 'How far back inside before it clears' } }),
  SensorTemplateRow: obj({ name: str(), source: nstr('A pattern: {asset} is the asset\'s code, e.g. {asset}.GBX.VIB'), measure: nstr(), label: str(), unit: str(),
                           factor: { type: 'number' }, tag: nstr('A tag\'s name or code on each asset'), measurement: nstr(), limits: { oneOf: [ref('SensorLimits'), { type: 'null' }] },
                           serial: str(), note: str() }, ['name']),
  SensorTemplate: obj({ id: str(), orgId: str(), name: str(), assetClass: nstr(), model: str(), note: str(), sensors: arr(ref('SensorTemplateRow')),
                        appliedTo: arr(obj({ assetId: str(), assetName: str(), code: str(), at: str() })), updatedAt: { type: ['string', 'object', 'null'] } }, ['id', 'name', 'sensors']),
  MqttIntake: obj({ enabled: bool(), url: str('mqtts:// or wss://'), username: str(), passwordSet: bool(), passwordLast4: nstr(), clientId: str(),
                    topics: arr(str()), qos: int(), stripPrefix: str() }),
  Gateway: obj({ id: str(), orgId: str(), name: str(), note: str(), clientId: nstr(), serviceAccountId: nstr(), enrolled: bool(), enrolledAt: nstr(), enrolmentOpen: bool(),
                 enrolmentExpiresAt: nstr(), online: bool(), status: { type: ['object', 'null'], description: 'lastSeen, version, host, buffer, sent, connectors' },
                 connectors: arr(anyObj()), configVersion: str(), createdAt: nstr(),
                 certificate: { type: ['object', 'null'], description: 'Its mutual-TLS certificate: fingerprint, expiresAt, issuedAt, inUse' }, rotateRequested: bool() }, ['id', 'name']),
  Channel: obj({ id: str(), assetId: str(), tagId: nstr(), name: str(), kind: str('', { enum: ['state', 'alarms'] }), source: str(),
                 codes: { type: 'object', additionalProperties: obj({ label: nstr(), category: nstr(), severity: nstr(), tagId: nstr() }) } }, ['id', 'kind', 'source']),
  OtEvent: obj({ source: str('The channel\'s source tag'), t: { type: ['string', 'number'], description: 'ISO time or epoch' }, code: str('A state, or an alarm\'s code'),
                 text: str(), severity: str('', { enum: ['info', 'warning', 'fault', 'critical'] }), end: { type: ['string', 'number'] }, id: str('The source system\'s own id: kept once, cleared by it'),
                 cleared: bool('An alarm cleared at t') }, ['source', 't']),
  Operations: obj({ from: str(), to: str(), channels: arr(anyObj()), states: arr(obj({ channel: str(), code: str(), label: str(), category: str(), from: str(), to: str(), open: bool(), hours: { type: 'number' } })),
                    hours: { type: 'object', additionalProperties: { type: 'number' } }, availability: { type: ['number', 'null'] }, coverageHours: { type: 'number' },
                    alarms: arr(obj({ channel: str(), code: str(), label: str(), severity: nstr(), tagId: nstr(), from: str(), to: nstr() })),
                    topAlarms: arr(obj({ code: str(), label: str(), severity: nstr(), tagId: nstr(), count: int(), first: str(), last: str(), hours: { type: 'number' } })) }, ['states', 'alarms']),
  SensorAlarm: obj({ id: str(), sensorId: str(), assetId: str(), tagId: nstr(), sensorName: str(), source: nstr(), label: str(), unit: str(),
                     level: str('The highest reached', { enum: ['warning', 'alarm'] }), current: str('', { enum: ['ok', 'warning', 'alarm'] }),
                     direction: str('', { enum: ['above', 'below'] }), limit: { type: 'number' }, limitsFrom: nstr(),
                     status: str('', { enum: ['active', 'acknowledged', 'cleared', 'closed'] }), active: bool(), acknowledged: bool(), acknowledgedBy: nstr(), acknowledgedAt: nstr(), note: str(),
                     firstAt: str(), lastAt: str(), clearedAt: nstr(), peak: { type: 'number' }, peakAt: nstr(), last: { type: ['object', 'null'] } }, ['id', 'sensorId', 'status']),
  Readings: obj({ readings: arr({ oneOf: [obj({ t: { type: ['string', 'number'], description: 'ISO time or epoch ms' }, v: { type: 'number' } }, ['t', 'v']),
                                            { type: 'array', prefixItems: [{ type: ['string', 'number'] }, { type: 'number' }], minItems: 2, maxItems: 2 }] },
                                    'Up to 10,000; each time with its offset (or epoch), within SENSOR_MAX_AGE_DAYS (400); a moment sent again with another value is a correction, the value before kept') }, ['readings']),
  Event: obj({ id: str('evt_<n>'), event: str('', { enum: EVENT_NAMES }), at: str(), orgId: str(), assetId: nstr(),
               data: anyObj('By event (docs/EVENTS.md): finding, asset, inspection, workRequest, alert, signer, …') }, ['id', 'event', 'at', 'orgId', 'data']),
  Change: obj({ seq: int('Its number: the cursor after it'), kind: str('', { enum: ['site', 'asset', 'tag', 'inspection', 'finding'] }), id: str(),
                op: str('', { enum: ['upsert', 'delete'] }), at: str(),
                data: { description: 'upsert: the record as it is now (Site, Asset, Tag, Inspection or Finding); delete: null',
                        oneOf: [{ type: 'null' }, ref('Site'), ref('Asset'), ref('Tag'), ref('Inspection'), ref('Finding')] } }, ['seq', 'kind', 'id', 'op', 'at']),
  AuditEntry: obj({ id: str('aud_<n>'), seq: int('The cursor after it'), at: str(), action: str('access.grant, access.service-account, security.networks, data.export, data.delete, … (docs/AUDIT-LOG.md)'),
                    outcome: str('', { enum: ['done', 'denied'] }), status: int(), code: nstr('A refusal\'s code: unauthenticated, mfa-required, ip-not-allowed, insufficient-scope, rate-limited, …'),
                    method: str(), path: str(), actor: { type: ['object', 'null'], properties: { id: str(), name: nstr(), kind: nstr('person, service-account, operator') } },
                    ip: nstr(), userAgent: nstr(), repeats: int('The same refusal again within a minute'), orgIds: arr(str()) }, ['id', 'seq', 'at', 'action', 'outcome']),
  Webhook: obj({ id: str(), orgId: str(), url: str(), events: arr(str()), createdAt: { type: ['string', 'object'] },
                 last: { type: ['object', 'null'], description: 'Its last call: code, error, event, at' }, failed: int() }, ['id', 'url', 'events']),
};

type Op = {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, tag: string, summary: string, description?: string, scope: string,
  query?: Record<string, Schema>, body?: Schema, ok?: number, response: Schema, responseType?: string, deprecated?: { sunset: string, use?: string },
  /** The lowest edition it answers on (403 code edition below it). */
  edition?: 'professional' | 'enterprise',
};
const pageQuery = { limit: int('Up to 500 (100)'), cursor: str('The cursor the last page handed back') };

export const OPERATIONS: Op[] = [
  // who am I
  { method: 'get', path: '/v1/me/permissions', tag: 'Identity', summary: 'What the caller may do somewhere', scope: 'none (always answered)',
    query: { org: str(), site: str(), asset: str(), inspection: str() },
    response: obj({ permissions: arr(str()), administerOnly: arr(str()), scopes: { type: ['array', 'null'], items: str(), description: 'A service account\'s scopes; null: everything its role allows' } }, ['permissions']) },
  // reads
  { method: 'get', path: '/v1/orgs/{orgId}/sites', tag: 'Assets', summary: 'The organisation\'s sites', scope: 'read:assets', query: pageQuery, response: page('Site') },
  { method: 'get', path: '/v1/orgs/{orgId}/assets', tag: 'Assets', summary: 'The organisation\'s assets', scope: 'read:assets',
    query: { ...pageQuery, siteId: str(), assetClass: str() }, response: page('Asset') },
  { method: 'get', path: '/v1/assets/{assetId}', tag: 'Assets', summary: 'One asset', scope: 'read:assets', response: ref('Asset') },
  { method: 'get', path: '/v1/assets/{assetId}/tags', tag: 'Assets', summary: 'Its tags: components, areas, modules', scope: 'read:assets', query: pageQuery, response: page('Tag') },
  { method: 'put', path: '/v1/assets/{assetId}/external-refs', tag: 'Assets', summary: 'Its references in another system (functional location, equipment)', scope: 'write:assets',
    body: obj({ refs: arr(ref('ExternalRef'), 'At most 20; replaces them') }, ['refs']), response: obj({ refs: arr(ref('ExternalRef')) }) },
  { method: 'put', path: '/v1/tags/{tagId}/external-refs', tag: 'Assets', summary: 'A tag\'s references in another system', scope: 'write:assets',
    body: obj({ refs: arr(ref('ExternalRef')) }, ['refs']), response: obj({ refs: arr(ref('ExternalRef')) }) },
  { method: 'put', path: '/v1/sites/{siteId}/external-refs', tag: 'Assets', summary: 'A site\'s references in another system', scope: 'write:assets',
    body: obj({ refs: arr(ref('ExternalRef')) }, ['refs']), response: obj({ refs: arr(ref('ExternalRef')) }) },
  { method: 'put', path: '/v1/inspections/{inspectionId}/external-refs', tag: 'Inspections', summary: 'An inspection\'s references (an order or notification)', scope: 'write:inspections',
    body: obj({ refs: arr(ref('ExternalRef')) }, ['refs']), response: obj({ refs: arr(ref('ExternalRef')) }) },
  { method: 'put', path: '/v1/findings/{findingId}/external-refs', tag: 'Findings', summary: 'A finding\'s references (a notification raised for it)', scope: 'write:findings',
    body: obj({ refs: arr(ref('ExternalRef')) }, ['refs']), response: obj({ refs: arr(ref('ExternalRef')) }) },
  { method: 'get', path: '/v1/orgs/{orgId}/external-refs', tag: 'Assets', summary: 'The records carrying a reference', scope: 'read:assets',
    query: { system: str(), id: str() }, response: obj({ matches: arr(obj({ kind: str(), id: str(), name: str(), assetId: nstr() })) }) },
  { method: 'post', path: '/v1/orgs/{orgId}/asset-register', tag: 'Assets', summary: 'Keep the asset register in step with another system\'s', scope: 'write:assets',
    description: 'Sites, assets and tags matched by this system\'s references: made when new, changed where different; nothing removed (those not in the file are listed). '
      + 'Everything is checked first: one error and nothing changes. dryRun: what would happen. docs/ASSET-REGISTER.md.',
    body: obj({ system: str('e.g. SAP'), dryRun: bool(),
      sites: arr(obj({ ref: str(), name: str(), clientId: str(), lat: { type: 'number' }, lon: { type: 'number' }, siteType: str(), description: str(), refKind: str() }, ['ref', 'name'])),
      assets: arr(obj({ ref: str(), name: str(), site: str('A site\'s ref'), siteId: str(), assetClass: str(), lat: { type: 'number' }, lon: { type: 'number' }, refKind: str() }, ['ref', 'name'])),
      tags: arr(obj({ ref: str(), asset: str('An asset\'s ref'), assetId: str(), name: str(), kind: str(), parent: str('A tag\'s ref'), code: str(), description: str(), refKind: str() }, ['ref', 'name'])) }, ['system']),
    response: obj({ dryRun: bool(), done: bool(), summary: anyObj('Per kind: create, update, same'), errors: arr(obj({ kind: str(), i: int(), ref: str(), why: str() })),
                    ids: anyObj('kind:ref → id'), notInFile: anyObj('Records with this system\'s references not in the file'), message: str() }) },
  { method: 'get', path: '/v1/assets/{assetId}/inspections', tag: 'Inspections', summary: 'Its inspections, the latest first', scope: 'read:inspections', query: pageQuery, response: page('Inspection') },
  { method: 'get', path: '/v1/inspections/{inspectionId}', tag: 'Inspections', summary: 'One inspection', scope: 'read:inspections', response: ref('Inspection') },
  { method: 'get', path: '/v1/inspections/{inspectionId}/findings', tag: 'Findings', summary: 'Its findings, as the caller may see them',
    description: 'A client sees the findings people stood behind (checked by default); while an amendment is open, those not working on it see it as sealed.',
    scope: 'read:findings', query: pageQuery, response: page('Finding') },
  { method: 'get', path: '/v1/inspections/{inspectionId}/findings-export/columns', tag: 'Findings', summary: 'The columns its findings can be exported with', scope: 'read:findings',
    response: obj({ columns: arr(obj({ key: str(), label: str(), group: str(), type: str() })), count: int(), blind: bool() }) },
  { method: 'post', path: '/v1/inspections/{inspectionId}/findings-export', tag: 'Findings', summary: 'Its findings as a table', scope: 'read:findings',
    body: obj({ columns: arr(str(), 'Keys from the columns'), filter: obj({ minSeverity: { type: 'number' }, methods: arr(str()), statuses: arr(str()), reviews: arr(str()) }) }, ['columns']),
    response: obj({ name: str(), columns: arr(obj({ key: str(), label: str(), type: str() })), rows: arr(arr({})) }) },
  { method: 'get', path: '/v1/inspections/{inspectionId}/reports/final', tag: 'Reports', summary: 'The sealed report', scope: 'read:reports',
    description: 'Its revision, fingerprint and verify code, and the PDF (base64). ?format=pdf: the PDF file itself (X-Content-SHA256).',
    query: { format: str('pdf: the file', { enum: ['json', 'pdf'] }) }, response: ref('FinalReport') },
  { method: 'get', path: '/v1/orgs/{orgId}/changes', tag: 'Changes', summary: 'What changed: sites, assets, tags, inspections, findings', scope: 'read:assets', edition: 'enterprise',
    description: 'Every change after the cursor, oldest first, each record as it is now (removals: op delete). Start with the lists and cursor=now; kept 90 days. '
      + 'Enterprise. A service account with scopes gets the kinds its scopes read (read:assets, read:inspections, read:findings).',
    query: { cursor: str('The cursor the last page handed back; now: from now on'), kinds: str('Comma separated: site, asset, tag, inspection, finding'), limit: int('Up to 1000 (200)') },
    response: obj({ changes: arr(ref('Change')), cursor: str(), more: bool() }, ['changes', 'cursor', 'more']) },
  // maintenance
  { method: 'get', path: '/v1/orgs/{orgId}/work-requests', tag: 'Maintenance', summary: 'Work requests (approved recommendations)', scope: 'read:maintenance',
    query: { status: str('Comma separated: approved, sent, in-progress, deferred, done'), since: str('ISO time: changed since') },
    response: obj({ workRequests: arr(ref('WorkRequest')) }) },
  { method: 'get', path: '/v1/work-requests/{workRequestId}', tag: 'Maintenance', summary: 'One work request', scope: 'read:maintenance', response: ref('WorkRequest') },
  { method: 'post', path: '/v1/work-requests/{workRequestId}/ack', tag: 'Maintenance', summary: 'Taken into the maintenance system', scope: 'write:maintenance',
    body: obj({ system: str(), workOrder: str() }, ['system', 'workOrder']), response: ref('WorkRequest') },
  { method: 'post', path: '/v1/maintenance/updates', tag: 'Maintenance', summary: 'What maintenance did', scope: 'write:maintenance', ok: 201,
    description: '201 applied; 202 kept for a person to link (nothing matched); 200 a duplicate (applied once).',
    body: ref('MaintenanceUpdate'), response: obj({ id: str(), status: str(), workRequest: ref('WorkRequest'), duplicate: bool() }) },
  // sensors
  { method: 'get', path: '/v1/assets/{assetId}/sensors', tag: 'Sensors', summary: 'Its sensors, each with its latest reading', scope: 'read:sensors',
    response: obj({ sensors: arr(ref('Sensor')), allowance: { type: ['object', 'null'] } }, ['sensors']) },
  { method: 'post', path: '/v1/assets/{assetId}/sensors', tag: 'Sensors', summary: 'A new sensor', scope: 'write:sensors', ok: 201,
    body: obj({ name: str(), measure: str('A core measurement, or label + unit'), label: str(), unit: str(), factor: { type: 'number' }, tagId: str(), serial: str(), note: str() }, ['name']),
    response: obj({ sensor: ref('Sensor') }) },
  { method: 'patch', path: '/v1/sensors/{sensorId}', tag: 'Sensors', summary: 'Change a sensor (its limits, source tag, measurement…)', scope: 'write:sensors',
    body: obj({ name: str(), label: str(), unit: str(), factor: { type: 'number' }, tagId: nstr(), serial: str(), note: str(), source: nstr(), measurement: nstr(),
                limits: { oneOf: [ref('SensorLimits'), { type: 'null' }] } }), response: obj({ sensor: ref('Sensor') }) },
  { method: 'post', path: '/v1/sensors/{sensorId}/readings', tag: 'Sensors', summary: 'Send readings', scope: 'write:sensors', body: ref('Readings'),
    response: obj({ accepted: int(), rejected: arr(obj({ i: int(), why: str() })), hours: int(), from: nstr(), to: nstr(),
                    alarms: obj({ raised: int(), cleared: int() }) }) },
  { method: 'post', path: '/v1/orgs/{orgId}/readings', tag: 'Sensors', summary: 'Readings for many sensors, by their source tags', scope: 'write:sensors', edition: 'professional',
    description: 'Up to 50,000 readings. Each source tag finds the organisation\'s sensor with it (docs/SENSOR-FEEDS.md); tags matching none are listed and counted.',
    body: { oneOf: [obj({ readings: arr(obj({ source: str(), t: { type: ['string', 'number'] }, v: { type: 'number' } }, ['source', 't', 'v'])) }, ['readings']),
                    obj({ series: arr(obj({ source: str(), readings: arr({}) }, ['source', 'readings'])) }, ['series'])] },
    response: obj({ accepted: int(), sensors: int(), unknown: arr(obj({ source: str(), readings: int() })), refused: arr(obj({ source: str(), why: str() })),
                    rejected: arr(obj({ source: str(), i: int(), why: str() })), alarms: obj({ raised: int(), cleared: int() }) }) },
  { method: 'get', path: '/v1/orgs/{orgId}/sensor-sources/unknown', tag: 'Sensors', summary: 'Source tags that arrived matching no sensor (30 days)', scope: 'read:sensors',
    response: obj({ sources: arr(obj({ source: str(), via: str(), readings: int(), firstAt: str(), lastAt: str() })) }, ['sources']) },
  { method: 'get', path: '/v1/orgs/{orgId}/mqtt', tag: 'Sensors', summary: 'The organisation\'s MQTT intake (administrators)', scope: 'read:sensors',
    response: obj({ mqtt: { oneOf: [ref('MqttIntake'), { type: 'null' }] }, status: { type: ['object', 'null'], description: 'connected, since, messages, readings, lastMessageAt, lastError, topics' }, tier: str() }) },
  { method: 'put', path: '/v1/orgs/{orgId}/mqtt', tag: 'Sensors', summary: 'Set up the MQTT intake (administrators)', scope: 'write:sensors', edition: 'professional',
    description: 'The platform subscribes to the broker as a client; each topic is a sensor\'s source tag (docs/MQTT.md). The password is kept sealed and never shown again.',
    body: obj({ enabled: bool(), url: str(), username: str(), password: str(), clientId: str(), topics: arr(str()), qos: int(), stripPrefix: str() }), response: obj({ mqtt: ref('MqttIntake') }) },
  { method: 'post', path: '/v1/orgs/{orgId}/mqtt/test', tag: 'Sensors', summary: 'Connect for a few seconds: the topics seen', scope: 'write:sensors', edition: 'professional',
    body: obj({ url: str(), username: str(), password: str(), topics: arr(str()), seconds: int() }),
    response: obj({ ok: bool(), error: str(), topics: arr(obj({ topic: str(), sample: str(), readings: int() })) }) },
  { method: 'delete', path: '/v1/orgs/{orgId}/mqtt', tag: 'Sensors', summary: 'Stop the MQTT intake, forgetting the broker', scope: 'write:sensors', response: obj({ mqtt: { type: 'null' } }) },
  { method: 'get', path: '/v1/orgs/{orgId}/gateways', tag: 'Gateways', summary: 'The organisation\'s deepdive Edge gateways (administrators)', scope: 'read:sensors',
    response: obj({ gateways: arr(ref('Gateway')), kinds: arr(str()), tier: str() }, ['gateways']) },
  { method: 'post', path: '/v1/orgs/{orgId}/gateways', tag: 'Gateways', summary: 'Add a gateway: its own service account and a one-time enrolment code', scope: 'write:sensors', ok: 201, edition: 'enterprise',
    body: obj({ name: str(), note: str(), roleId: str(), connectors: arr(anyObj()) }, ['name']), response: obj({ gateway: ref('Gateway'), enrolment: obj({ code: str(), expiresAt: str() }) }) },
  { method: 'put', path: '/v1/gateways/{gatewayId}', tag: 'Gateways', summary: 'What a gateway reads: its connectors and points (docs/EDGE.md)', scope: 'write:sensors', edition: 'enterprise',
    body: obj({ name: str(), note: str(), connectors: arr(obj({ id: str(), kind: str(), name: str(), enabled: bool(), settings: anyObj('Addresses; never passwords (they stay on the gateway)'),
                                                                points: arr(obj({ source: str(), address: str(), every: int('Seconds') }, ['source'])) }, ['kind'])) }),
    response: obj({ gateway: ref('Gateway') }) },
  { method: 'post', path: '/v1/gateways/{gatewayId}/enrolment', tag: 'Gateways', summary: 'A new one-time enrolment code (a reinstall)', scope: 'write:sensors', edition: 'enterprise',
    response: obj({ enrolment: obj({ code: str(), expiresAt: str() }) }) },
  { method: 'post', path: '/v1/gateways/{gatewayId}/certificate/rotate', tag: 'Gateways', summary: 'The gateway renews its certificate (a new key) at its next heartbeat', scope: 'write:sensors', edition: 'enterprise',
    response: obj({ rotateRequested: bool() }) },
  { method: 'delete', path: '/v1/gateways/{gatewayId}', tag: 'Gateways', summary: 'Remove a gateway: its service account revoked at once', scope: 'write:sensors', response: obj({ removed: bool() }) },
  { method: 'get', path: '/v1/assets/{assetId}/channels', tag: 'Operations', summary: 'An asset\'s operating-state and alarm channels', scope: 'read:sensors',
    response: obj({ channels: arr(ref('Channel')), canEdit: bool() }, ['channels']) },
  { method: 'post', path: '/v1/assets/{assetId}/channels', tag: 'Operations', summary: 'A new channel', scope: 'write:sensors', ok: 201,
    body: obj({ name: str(), kind: str('', { enum: ['state', 'alarms'] }), source: str(), tagId: str(), codes: anyObj(), codesCsv: str('code,label,category,severity,tag') }, ['name', 'kind', 'source']),
    response: obj({ channel: ref('Channel') }) },
  { method: 'patch', path: '/v1/channels/{channelId}', tag: 'Operations', summary: 'Change a channel', scope: 'write:sensors',
    body: obj({ name: str(), source: str(), tagId: nstr(), codes: anyObj(), codesCsv: str() }), response: obj({ channel: ref('Channel') }) },
  { method: 'delete', path: '/v1/channels/{channelId}', tag: 'Operations', summary: 'Remove a channel, with its events', scope: 'write:sensors', response: obj({ removed: bool(), events: int() }) },
  { method: 'post', path: '/v1/orgs/{orgId}/ot-events', tag: 'Operations', summary: 'Operating states and alarms, by their channels\' source tags', scope: 'write:sensors', edition: 'professional',
    description: 'Up to 20,000. A state closes the one before it (in time order); an alarm is raised, and cleared by its id or code (docs/OPERATIONS.md).',
    body: obj({ events: arr(ref('OtEvent')) }, ['events']),
    response: obj({ states: int(), raised: int(), cleared: int(), unknown: arr(obj({ source: str(), events: int() })), refused: arr(anyObj()), rejected: arr(obj({ i: int(), why: str() })) }) },
  { method: 'get', path: '/v1/assets/{assetId}/operations', tag: 'Operations', summary: 'What an asset was doing: states, hours, availability, alarms', scope: 'read:sensors',
    query: { from: str('ISO time (30 days before to)'), to: str('ISO time (now)'), tags: str('Comma-separated tag ids: only alarms on these parts and around them') },
    response: ref('Operations') },
  { method: 'get', path: '/v1/findings/{findingId}/operations', tag: 'Operations', summary: 'What the asset went through before a finding: alarms on its part, time in fault', scope: 'read:findings',
    response: { allOf: [ref('Operations'), obj({ assetId: str(), since: { type: ['object', 'null'] }, tagIds: arr(str()) })] } as any },
  { method: 'get', path: '/v1/orgs/{orgId}/sensor-templates', tag: 'Sensors', summary: 'Mapping templates', scope: 'read:sensors',
    response: obj({ templates: arr(ref('SensorTemplate')), canEdit: bool(), allowance: anyObj() }, ['templates']) },
  { method: 'post', path: '/v1/orgs/{orgId}/sensor-templates', tag: 'Sensors', summary: 'A new mapping template (administrators)', scope: 'write:sensors', ok: 201,
    body: obj({ name: str(), assetClass: str(), model: str(), note: str(), sensors: arr(ref('SensorTemplateRow')), csv: str('Instead of sensors: a CSV with those columns') }, ['name']),
    response: obj({ template: ref('SensorTemplate') }) },
  { method: 'get', path: '/v1/sensor-templates/{templateId}', tag: 'Sensors', summary: 'A mapping template', scope: 'read:sensors', response: obj({ template: ref('SensorTemplate') }) },
  { method: 'put', path: '/v1/sensor-templates/{templateId}', tag: 'Sensors', summary: 'Change a mapping template (administrators)', scope: 'write:sensors',
    body: obj({ name: str(), assetClass: str(), model: str(), note: str(), sensors: arr(ref('SensorTemplateRow')), csv: str() }), response: obj({ template: ref('SensorTemplate') }) },
  { method: 'delete', path: '/v1/sensor-templates/{templateId}', tag: 'Sensors', summary: 'Remove a mapping template (its sensors stay)', scope: 'write:sensors', response: obj({ removed: bool() }) },
  { method: 'post', path: '/v1/sensor-templates/{templateId}/apply', tag: 'Sensors', summary: 'Apply a template to assets: the missing sensors made, those that differ changed', scope: 'write:sensors',
    description: 'All checked first: nothing changes while one row is wrong or the allowance would be passed (400 with the problems). dryRun: what it would do.',
    body: obj({ assets: arr(obj({ assetId: str(), code: str('What {asset} stands for (its code or name)') }, ['assetId'])), dryRun: bool() }, ['assets']),
    response: obj({ made: int(), changed: int(), plan: arr(anyObj()), would: anyObj(), errors: arr(str()) }) },
  { method: 'get', path: '/v1/orgs/{orgId}/sensor-alarms', tag: 'Sensors', summary: 'The organisation\'s sensor alarms', scope: 'read:sensors',
    query: { status: str('open (active, acknowledged, cleared: the default), all, or some of active, acknowledged, cleared, closed') },
    response: obj({ alarms: arr(ref('SensorAlarm')) }, ['alarms']) },
  { method: 'get', path: '/v1/assets/{assetId}/sensor-alarms', tag: 'Sensors', summary: 'An asset\'s sensor alarms', scope: 'read:sensors',
    query: { status: str('all (the default), open, or some of active, acknowledged, cleared, closed') }, response: obj({ alarms: arr(ref('SensorAlarm')) }, ['alarms']) },
  { method: 'post', path: '/v1/sensor-alarms/{alarmId}/acknowledge', tag: 'Sensors', summary: 'Acknowledge an alarm', scope: 'write:sensors',
    body: obj({ note: str() }), response: obj({ alarm: ref('SensorAlarm') }) },
  { method: 'get', path: '/v1/sensors/{sensorId}/readings', tag: 'Sensors', summary: 'Its readings', scope: 'read:sensors',
    query: { from: str('ISO time (7 days before to)'), to: str('ISO time (now)'), resolution: str('', { enum: ['raw', 'hour', 'auto'] }) },
    response: obj({ sensor: ref('Sensor'), from: str(), to: str(), resolution: str(), points: arr({}) }) },
  // events
  { method: 'get', path: '/v1/events/catalogue', tag: 'Events', summary: 'The event types', scope: 'read:events',
    response: obj({ events: arr(obj({ type: str(), label: str(), note: str() })), keepDays: int(), tier: str() }) },
  { method: 'get', path: '/v1/orgs/{orgId}/events', tag: 'Events', summary: 'The event feed', scope: 'read:events', edition: 'professional',
    description: 'Oldest first after the cursor; cursor=now: start from now. Professional and Enterprise.',
    query: { cursor: str(), types: str('Comma separated'), limit: int('Up to 500 (100)'), latest: int('The newest N (up to 50), newest first, no cursor') },
    response: obj({ events: arr(ref('Event')), cursor: str(), more: bool() }, ['events']) },
  { method: 'get', path: '/v1/orgs/{orgId}/webhooks', tag: 'Events', summary: 'The organisation\'s webhooks (administrators)', scope: 'read:events',
    response: obj({ webhooks: arr(ref('Webhook')), events: arr(str()), catalogue: arr(anyObj()) }) },
  { method: 'post', path: '/v1/orgs/{orgId}/webhooks', tag: 'Events', summary: 'A new webhook; its secret shown once', scope: 'write:events', ok: 201,
    body: obj({ url: str('https'), events: arr(str()) }, ['url']), response: obj({ id: str(), url: str(), events: arr(str()), secret: str() }) },
  { method: 'put', path: '/v1/webhooks/{webhookId}', tag: 'Events', summary: 'The events a webhook asks for', scope: 'write:events',
    body: obj({ events: arr(str()) }, ['events']), response: obj({ id: str(), url: str(), events: arr(str()) }) },
  { method: 'post', path: '/v1/webhooks/{webhookId}/test', tag: 'Events', summary: 'A signed test call (event ping)', scope: 'write:events', ok: 202, response: obj({ delivery: str() }) },
  { method: 'delete', path: '/v1/webhooks/{webhookId}', tag: 'Events', summary: 'Remove a webhook', scope: 'write:events', response: obj({ ok: bool() }) },
  // audit
  { method: 'get', path: '/v1/orgs/{orgId}/audit', tag: 'Audit', summary: 'The security audit log', scope: 'read:organisation', edition: 'enterprise',
    description: 'Access and settings changed, removals, data taken out, refusals: oldest first after the cursor (now: from now on); latest=N the newest. '
      + 'format=ndjson: one entry a line, the next cursor in X-Next-Cursor (for Splunk, Sentinel, Elastic). Its administrators.',
    query: { cursor: str(), outcome: str('', { enum: ['done', 'denied'] }), action: str('A prefix: access., security., data.'), actor: str(), since: str('ISO time'),
             limit: int('Up to 1000 (200)'), latest: int(), format: str('', { enum: ['json', 'ndjson'] }) },
    response: obj({ entries: arr(ref('AuditEntry')), cursor: nstr(), more: bool() }, ['entries']) },
  // usage
  { method: 'get', path: '/v1/orgs/{orgId}/api-usage', tag: 'Limits', summary: 'Calls by the organisation\'s service accounts, the last 7 days', scope: 'read:organisation',
    response: obj({ limits: anyObj(), people: anyObj(), days: arr(obj({ day: str(), calls: int(), accounts: arr(obj({ id: str(), name: str(), calls: int() })) })) }) },
];

const TAGS = [
  { name: 'Identity', description: 'Who the caller is and what it may do' },
  { name: 'Assets', description: 'Sites, assets, their tags and references in other systems' },
  { name: 'Inspections', description: 'Inspections' },
  { name: 'Findings', description: 'Findings and the findings table' },
  { name: 'Reports', description: 'Sealed reports' },
  { name: 'Changes', description: 'What changed, to keep a copy up to date (docs/CHANGES.md)' },
  { name: 'Maintenance', description: 'Work requests out, what maintenance did in (docs/MAINTENANCE.md)' },
  { name: 'Operations', description: 'Operating states and alarm logs, lined up with findings (docs/OPERATIONS.md)' },
  { name: 'Gateways', description: 'deepdive Edge gateways: read-only, outbound only, store and forward (docs/EDGE.md). The gateway\'s own calls (enrol, config, heartbeat) are its protocol, not part of this contract.' },
  { name: 'Sensors', description: 'An asset\'s sensors, readings and alarms (docs/ENVIRONMENT.md, docs/SENSOR-ALARMS.md)' },
  { name: 'Events', description: 'The event feed and webhooks (docs/EVENTS.md)' },
  { name: 'Audit', description: 'The security audit log (docs/AUDIT-LOG.md)' },
  { name: 'Limits', description: 'Rate limits and quotas (docs/API-LIMITS.md)' },
];

const ERRORS = {
  '400': { description: 'Not understood', content: { 'application/json': { schema: ref('Error') } } },
  '401': { description: 'Not signed in, or a revoked service account', content: { 'application/json': { schema: ref('Error') } } },
  '403': { description: 'Not allowed: the role, or the token\'s scopes (code insufficient-scope)', content: { 'application/json': { schema: ref('Error') } } },
  '404': { description: 'Not found, or not visible to the caller', content: { 'application/json': { schema: ref('Error') } } },
  '429': { description: 'Over a rate limit or the day\'s quota: wait Retry-After seconds', content: { 'application/json': { schema: ref('Error') } },
           headers: { 'Retry-After': { schema: { type: 'integer' } } } },
};

/** The OpenAPI 3.1 document. */
export function openApiDoc(serverUrl?: string): any {
  const paths: Record<string, any> = {};
  for (const o of OPERATIONS) {
    const params = Array.from(o.path.matchAll(/\{(\w+)\}/g)).map(m => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    Object.entries(o.query || {}).forEach(([name, schema]) => params.push({ name, in: 'query', required: false, schema } as any));
    const ok = String(o.ok || 200);
    (paths[o.path] = paths[o.path] || {})[o.method] = {
      tags: [o.tag], summary: o.summary, ...(o.description ? { description: o.description } : {}),
      operationId: `${o.method}${o.path.replace(/^\/v1/, '').split('/').filter(Boolean).map(p => p.replace(/[{}]/g, '')).map(p => p.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join('')).join('')}`,
      'x-scope': o.scope, ...(o.edition ? { 'x-edition': o.edition } : {}), ...(o.deprecated ? { deprecated: true, 'x-sunset': o.deprecated.sunset } : {}),
      ...(params.length ? { parameters: params } : {}),
      ...(o.body ? { requestBody: { required: true, content: { 'application/json': { schema: o.body } } } } : {}),
      responses: { [ok]: { description: 'Done', content: { 'application/json': { schema: o.response } } }, ...ERRORS },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'deepdive platform API', version: CONTRACT_VERSION,
            description: 'The public API: the routes scripts and systems may rely on (docs/API.md). Routes not described here are the app\'s own and may change. '
              + 'Sign in with a service account (client credentials) and send Authorization: Bearer <token>. Limits: docs/API-LIMITS.md; scopes: docs/API-SCOPES.md; events: docs/EVENTS.md.' },
    servers: [{ url: serverUrl || 'https://api.example.com', description: 'This installation\'s API' }],
    security: [{ bearer: [] }],
    tags: TAGS,
    paths,
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'A service account\'s token (client credentials at the installation\'s sign-in), or a person\'s' } },
      schemas: SCHEMAS,
    },
    'x-scopes': { areas: SCOPE_AREAS, all: ALL_SCOPES },
  };
}

// ---------- public or internal, and deprecations, on every answer
const MATCHERS = OPERATIONS.map(o => ({ o, method: o.method.toUpperCase(), re: new RegExp(`^${o.path.replace(/\{\w+\}/g, '[^/]+')}/?$`) }));
/** The contract's operation for a call, if any. */
export function contractOp(method: string, path: string): Op | null {
  const m = method.toUpperCase();
  return MATCHERS.find(x => x.method === m && x.re.test(path))?.o || null;
}

/** Writes the document to a file (docs/openapi.json). */
export function writeDoc(file: string) {
  require('fs').writeFileSync(file, JSON.stringify(openApiDoc(), null, 2) + '\n');
}
