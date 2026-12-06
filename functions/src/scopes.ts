/**
 * Scopes on service accounts' tokens (integrations plan I1; docs/API-SCOPES.md): what a script may do, on top of what
 * its role allows. An account without scopes may do everything its role allows (as before); one with scopes is refused
 * any call outside them (403 insufficient-scope), whatever its role. People are not limited by scopes.
 *
 * Each call belongs to one area of the API, found from its path by the rules below (the first that matches): reading
 * (GET) needs read:<area>, anything else write:<area> (write includes read). A few calls that only read with a POST
 * (an export) need read. Areas no rule names fall to "organisation", so a new route is never open to a scoped account
 * by accident.
 */
export const SCOPE_AREAS = [
  { area: 'assets', label: 'Assets', note: 'Sites, clients, assets, tags, drawings, plant layouts, equipment, references' },
  { area: 'inspections', label: 'Inspections', note: 'Inspections, data sets, images and videos, uploads, files' },
  { area: 'findings', label: 'Findings', note: 'Findings, defects, evidence, comments, the findings export' },
  { area: 'reports', label: 'Reports', note: 'Reports, daily reports, templates, change requests' },
  { area: 'models', label: '3D models', note: 'Models, cameras, ground control, reconstructions' },
  { area: 'maintenance', label: 'Maintenance', note: 'Recommendations, work requests, what maintenance did' },
  { area: 'sensors', label: 'Sensors', note: 'Sensors and their readings' },
  { area: 'weather', label: 'Weather', note: 'Conditions, exposure, forecasts, weather alerts' },
  { area: 'events', label: 'Events', note: 'The event feed; webhooks' },
  { area: 'ai', label: 'AI', note: 'AI scans, models and their results' },
  { area: 'organisation', label: 'Organisation', note: 'Its settings, people, roles, profiles, packs; everything else' },
] as const;
export type Area = typeof SCOPE_AREAS[number]['area'];
export const ALL_SCOPES: string[] = SCOPE_AREAS.flatMap(a => [`read:${a.area}`, `write:${a.area}`]);

const S = '[^/]+';
type Rule = [RegExp, Area | Area[], ('read' | null)?];
/** In order: the first rule whose path matches. An area list: any of them will do. 'read': a POST that only reads. */
const RULES: Rule[] = [
  // what changed: any of the kinds' areas (api/changes.ts gives the kinds the scopes read)
  [new RegExp(`^/v1/orgs/${S}/changes(/|$)`), ['assets', 'inspections', 'findings']],
  // events and webhooks
  [new RegExp(`^/v1/events/catalogue`), 'events'],
  [new RegExp(`^/v1/orgs/${S}/(events|webhooks)(/|$)`), 'events'],
  [new RegExp(`^/v1/webhooks(/|$)`), 'events'],
  // maintenance
  [new RegExp(`^/v1/(work-requests|maintenance|recommendations)(/|$)`), 'maintenance'],
  [new RegExp(`^/v1/assets/${S}/(recommendations|assess)(/|$)`), 'maintenance'],
  [new RegExp(`^/v1/orgs/${S}/(work-requests|maintenance)(/|$)`), 'maintenance'],
  // sensors
  [new RegExp(`^/v1/sensors(/|$)`), 'sensors'],
  [new RegExp(`^/v1/sensor-alarms(/|$)`), 'sensors'],
  [new RegExp(`^/v1/orgs/${S}/(sensor-alarms|sensor-templates|sensor-sources|readings|mqtt|gateways|ot-events)(/|$)`), 'sensors'],
  [new RegExp(`^/v1/sensor-templates(/|$)`), 'sensors'],
  [new RegExp(`^/v1/gateways(/|$)`), 'sensors'],
  [new RegExp(`^/v1/channels(/|$)`), 'sensors'],
  [new RegExp(`^/v1/assets/${S}/(channels|operations)(/|$)`), 'sensors'],
  [new RegExp(`^/v1/findings/${S}/operations$`), 'findings'],
  [new RegExp(`^/v1/assets/${S}/sensors(/|$)`), 'sensors'],
  [new RegExp(`^/v1/assets/${S}/sensor-alarms$`), 'sensors'],
  // weather
  [new RegExp(`^/v1/assets/${S}/(environment|exposure|exposure-rank|forecast|alerts|event-alerts|degradation)(/|$)`), 'weather'],
  [new RegExp(`^/v1/orgs/${S}/(environment|event-alerts|exposure-fleet|alerts|degradation)(/|$)`), 'weather'],
  [new RegExp(`^/v1/(event-alerts|alerts|forecast|air-quality)(/|$)`), 'weather'],
  [new RegExp(`^/v1/inspections/${S}/(conditions|alerts)(/|$)`), 'weather'],
  // AI
  [new RegExp(`^/v1/(ai|llm)(/|$)`), 'ai'],
  [new RegExp(`^/v1/orgs/${S}/ai(/|$)`), 'ai'],
  [new RegExp(`^/v1/inspections/${S}/(detect|detect-runs|ai-levels|ai-models|summary|class-cleanup)(/|$)`), 'ai'],
  // findings
  [new RegExp(`^/v1/inspections/${S}/findings-export(/|$)`), 'findings', 'read'],
  [new RegExp(`^/v1/(findings|defects|evidence|comments)(/|$)`), 'findings'],
  [new RegExp(`^/v1/models/${S}/findings(/|$)`), 'findings'],
  [new RegExp(`^/v1/assets/${S}/thickness(/|$)`), 'findings'],
  [new RegExp(`^/v1/assets/${S}/report-imports$`), 'findings'],
  [new RegExp(`^/v1/report-imports/${S}(/|$)`), 'findings'],
  [new RegExp(`^/v1/inspections/${S}/(findings|findings-on-models|track-suggestions|check|scan|rescan|off-panel-findings|orphan-findings|duplicates|same|thickness|measurements|temperatures)(/|$)`), 'findings'],
  // reports
  [new RegExp(`^/v1/(reports|html-reports|templates|content-blocks|change-requests|verify)(/|$)`), 'reports'],
  [new RegExp(`^/v1/inspections/${S}/(reports|html-reports|daily-reports|daily|final|initials|template|template-latest|pdf|lock|change-requests|content-blocks)(/|$)`), 'reports'],
  [new RegExp(`^/v1/orgs/${S}/(content-blocks|templates|brand-kits|signing-settings)(/|$)`), 'reports'],
  // 3D models
  [new RegExp(`^/v1/models(/|$)`), 'models'],
  [new RegExp(`^/v1/assets/${S}/(models|turbine-models)(/|$)`), 'models'],
  [new RegExp(`^/v1/inspections/${S}/(reconstructions|models|model-pass|model-view|zoom-grids|blade-photos)(/|$)`), 'models'],
  // big files in parts, and file links: for images and videos as for models and reports
  [new RegExp(`^/v1/uploads/multipart(/|$)`), ['inspections', 'models']],
  [new RegExp(`^/v1/files(/|$)`), ['inspections', 'models', 'reports']],
  // inspections
  [new RegExp(`^/v1/assets/${S}/inspections(/|$)`), 'inspections'],
  [new RegExp(`^/v1/(inspections|datasets|items|images|uploads|tasks|views|inspection-invites)(/|$)`), 'inspections'],
  [new RegExp(`^/v1/orgs/${S}/inspections(/|$)`), 'inspections'],
  // assets
  [new RegExp(`^/v1/(assets|sites|clients|tags|drawings|link-images|layouts|asset-items|equipment)(/|$)`), 'assets'],
  [new RegExp(`^/v1/events(/|$)`), 'assets'],                       // an asset's lifecycle events (lifecycle.ts)
  [new RegExp(`^/v1/orgs/${S}/(equipment|plant-layouts|import-assets|sites|clients|assets|asset-register|external-refs)(/|$)`), 'assets'],
];

/** What a call needs: any one of these scopes. */
export function scopesFor(method: string, path: string): string[] {
  const p = path.replace(/\/+$/, '') || '/';
  const m = method.toUpperCase();
  const hit = RULES.find(([re]) => re.test(p));
  const areas = hit ? ([] as Area[]).concat(hit[1]) : ['organisation' as Area];
  const reading = m === 'GET' || m === 'HEAD' || hit?.[2] === 'read';
  return areas.flatMap(a => reading ? [`read:${a}`, `write:${a}`] : [`write:${a}`]);
}

/** Who am I and what may I do: always answered, whatever the scopes. */
const ALWAYS = [/^\/v1\/me\/(permissions|account)\/?$/];

/** null: allowed; else the scopes the call needs (any one). */
export function refusedScopes(scopes: string[] | null | undefined, method: string, path: string): string[] | null {
  if (!Array.isArray(scopes)) { return null; }                    // no scopes: everything its role allows
  if (method.toUpperCase() === 'OPTIONS' || ALWAYS.some(re => re.test(path))) { return null; }
  const need = scopesFor(method, path);
  return need.some(s => scopes.includes(s)) ? null : need;
}

/** A list of scopes as given (unknown ones refused); null or 'all': no scopes. */
export function scopesOf(v: any): string[] | null {
  if (v == null || v === 'all') { return null; }
  if (!Array.isArray(v) || !v.length) { throw Object.assign(new Error('scopes: a list of scopes (e.g. read:findings), or null for everything its role allows'), { status: 400 }); }
  const unknown = v.filter((s: any) => !ALL_SCOPES.includes(s));
  if (unknown.length) { throw Object.assign(new Error(`No such scope: ${unknown.join(', ')}`), { status: 400 }); }
  return ALL_SCOPES.filter(s => v.includes(s));
}
