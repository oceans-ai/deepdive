import { HttpClient } from '@angular/common/http';
import { platformApiUrl } from './sign-in-config';
import { environment } from '../../environments/environment';
import { logError } from './error-log';
import { showUpdatingData } from './updating-data';

/** Where the platform API is (functions/src/api/app.ts). */
export function apiBaseUrl(): string {
  return platformApiUrl();
}

/** Calls to the platform API (functions/src/api/app.ts); the sign-in token is added by AuthInterceptor. */
export class ApiClient {
  constructor(private http: HttpClient) { }

  /** A request whose body is a file as it is (not JSON). */
  callRaw<T>(method: 'POST' | 'PUT', path: string, body: Blob): Promise<T> {
    return this.http.request<T>(method, `${apiBaseUrl()}/v1${path}`, { body, headers: { 'Content-Type': 'application/octet-stream' } }).toPromise()
      .catch(e => { const err: any = new Error(e?.error?.message || e?.message || 'Something went wrong'); err.status = e?.status; throw err; });
  }

  call<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: any): Promise<T> {
    return this.http.request<T>(method, `${apiBaseUrl()}/v1${path}`, { body }).toPromise()
      .catch(e => {
        const err: any = new Error(e?.error?.message || e?.message || 'Something went wrong');
        err.status = e?.status; err.fromServer = !!e?.error?.message;      // see TasksService stillWorking
        err.code = e?.error?.code;                                          // mfa-required, session-expired (api/security.ts)
        err.help = e?.error?.help || null;                                  // the help article that explains it (access.ts helpFor)
        // the platform updating its data after an update (migrations/gate.ts): a page-wide message until it's done
        if (e?.status === 503 && ['updating-data', 'data-update-failed', 'data-newer'].includes(err.code)) { showUpdatingData(apiBaseUrl(), err.message, err.code); }
        // kept for Report a problem, and for the error's message to link its help (services/error-log.ts)
        if (e?.status !== 401) { logError({ method, path: path.split('?')[0], status: e?.status ?? null, message: err.message, help: err.help }); }
        throw err;
      });
  }
}

const seg = (id: string) => encodeURIComponent(id);

/** A request body for the wire: times (Dates, Firestore Timestamps) as {"$time": ISO text}, which the API turns back
 *  into times (functions/src/api/http.ts fromWire). */
export function toWire(v: any): any {
  if (v === null || v === undefined || typeof v !== 'object') { return v; }
  if (v instanceof Date) { return { $time: v.toISOString() }; }
  if (typeof v.toDate === 'function') { return { $time: v.toDate().toISOString() }; }
  if (Array.isArray(v)) { return v.map(toWire); }
  const out: any = {};
  Object.keys(v).forEach(k => { if (v[k] !== undefined) { out[k] = toWire(v[k]); } });
  return out;
}

/**
 * Findings through the platform API (functions/src/api/findings.ts) instead of the database: marking, changing,
 * reviewing, tags, removing and rejecting. The server checks who may, and sets measurements, rev and who changed it.
 * (Live lists still come from the database's listeners until the API sends changes, plan step 3.)
 */
export class FindingsApi {
  constructor(private api: ApiClient) { }

  list(projectId: string, imageId?: string): Promise<any[]> {
    const q = `?projectId=${seg(projectId)}${imageId ? `&imageId=${seg(imageId)}` : ''}`;
    return this.api.call<{ findings: any[] }>('GET', `/findings${q}`).then(r => r.findings);
  }

  /** Mark a finding on an image; its id. */
  add(f: { evidenceId: string, geometry: any, defectClass: string, severity?: number, thermal?: any, method?: string | null }): Promise<string> {
    return this.api.call<{ id: string }>('POST', '/findings', f).then(r => r.id);
  }

  update(id: string, changes: any): Promise<void> { return this.api.call('PATCH', `/findings/${seg(id)}`, changes).then(() => undefined); }

  tag(id: string, tagId: string, action: 'link' | 'unlink'): Promise<void> {
    return this.api.call('POST', `/findings/${seg(id)}/tags`, { tagId, action }).then(() => undefined);
  }

  remove(id: string): Promise<void> { return this.api.call('DELETE', `/findings/${seg(id)}`).then(() => undefined); }

  /** An AI detection that is wrong: kept as feedback for the AI, removed from the inspection. */
  reject(id: string, why: { reason?: string | null, note?: string | null } = {}): Promise<void> { return this.api.call('POST', `/findings/${seg(id)}/reject`, why).then(() => undefined); }

  /** Re-measure an image's findings with its current scale. */
  remeasure(evidenceId: string): Promise<number> {
    return this.api.call<{ changed: number }>('POST', '/findings/remeasure', { evidenceId }).then(r => r.changed);
  }
}

/** What people change on an image's or video's record (functions/src/api/evidence.ts). */
export class EvidenceApi {
  constructor(private api: ApiClient) { }

  /** Review status, scale (mm per pixel, null: back to the plan's or the camera's; its findings are measured
   *  again) or a video's narration. */
  update(id: string, changes: { reviewStatus?: string, scale?: number | null, narration?: string }): Promise<void> {
    return this.api.call('PATCH', `/evidence/${seg(id)}`, changes).then(() => undefined);
  }
  /** A measurement made with the measuring tool, saved on the image (P2): the line, a name. */
  addMeasurement(id: string, points: number[], label: string): Promise<{ measurement: any }> {
    return this.api.call('POST', `/evidence/${seg(id)}/measurements`, { points, label });
  }
  removeMeasurement(id: string, measurementId: string): Promise<void> {
    return this.api.call('DELETE', `/evidence/${seg(id)}/measurements/${seg(measurementId)}`).then(() => undefined);
  }

  tag(id: string, tagId: string, action: 'link' | 'unlink'): Promise<void> {
    return this.api.call('POST', `/evidence/${seg(id)}/tags`, { tagId, action }).then(() => undefined);
  }

  reviewMany(ids: string[], status: string): Promise<void> {
    return this.api.call('POST', '/evidence/review', { ids, status }).then(() => undefined);
  }

  tagMany(ids: string[], tagId: string): Promise<void> {
    return this.api.call('POST', '/evidence/tags', { ids, tagId }).then(() => undefined);
  }
}

/** Comments (functions/src/api/comments.ts). */
export class CommentsApi {
  constructor(private api: ApiClient) { }

  add(c: { projectId: string, target: any, text: string, mentions: string[], parentId: string | null }): Promise<string> {
    return this.api.call<{ id: string }>('POST', '/comments', c).then(r => r.id);
  }

  edit(id: string, text: string, mentions: string[]): Promise<void> {
    return this.api.call('PATCH', `/comments/${seg(id)}`, { text, mentions }).then(() => undefined);
  }

  resolve(id: string, resolved: boolean): Promise<void> {
    return this.api.call('PATCH', `/comments/${seg(id)}`, { resolved }).then(() => undefined);
  }

  remove(id: string): Promise<void> { return this.api.call('DELETE', `/comments/${seg(id)}`).then(() => undefined); }
}

/** Saved review views (functions/src/api/views.ts). */
export class ViewsApi {
  constructor(private api: ApiClient) { }

  add(v: { domain: string, projectId: string | null, name: string, filter: any }): Promise<string> {
    return this.api.call<{ id: string }>('POST', '/views', v).then(r => r.id);
  }

  remove(id: string): Promise<void> { return this.api.call('DELETE', `/views/${seg(id)}`).then(() => undefined); }
}

/** PV plant layouts and images placed on them (functions/src/api/plantlayouts.ts). */
export class PlantLayoutsApi {
  constructor(private api: ApiClient) { }

  analyse(layoutId: string, settings: any): Promise<any> { return this.api.call('POST', `/layouts/${seg(layoutId)}/analyse`, { settings }); }
  confirm(layoutId: string): Promise<{ version: number, path: string }> { return this.api.call('POST', `/layouts/${seg(layoutId)}/confirm`, {}); }
  discardDraft(layoutId: string): Promise<any> { return this.api.call('POST', `/layouts/${seg(layoutId)}/discard-draft`, {}); }
  structure(layoutId: string, body: any): Promise<any> { return this.api.call('POST', `/layouts/${seg(layoutId)}/structure`, body); }
  placeDataSet(projectId: string, dataSetPath: string): Promise<any> { return this.api.call('POST', `/inspections/${seg(projectId)}/placement`, { dataSetPath }); }
  adjustDataSet(projectId: string, dataSetPath: string, move: { dx?: number, dy?: number, turn?: number, reset?: boolean }): Promise<any> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/placement/adjust`, { dataSetPath, ...move });
  }
  placeImage(imageId: string, pose: any): Promise<any> { return this.api.call('POST', `/images/${seg(imageId)}/placement`, pose); }
  /** After an upload, a data set made ready for review; a confirmed layout's data sets placed (functions/src/api/pipeline.ts). */
  process(projectId: string, dataSetPath: string, expected = 0): Promise<any> { return this.api.call('POST', `/inspections/${seg(projectId)}/process`, { dataSetPath, expected }); }
  placeAll(layoutId: string): Promise<any> { return this.api.call('POST', `/layouts/${seg(layoutId)}/place-all`, {}); }
  /** A data set's temperatures read again, queued (functions/src/api/temperatures.ts): { taskId, queued }. */
  dataSetTemperatures(projectId: string, dataSetPath: string, conditions?: any, onlyMissing = false): Promise<any> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/temperatures`, { dataSetPath, conditions: conditions ?? null, onlyMissing });
  }
  /** An image's temperatures read (again, with the capture conditions given) (functions/src/api/temperatures.ts). */
  temperatures(imageId: string, conditions?: any): Promise<any> {
    return this.api.call('POST', `/images/${seg(imageId)}/temperatures`, conditions ? { conditions } : {});
  }
  /** Scanning data sets (functions/src/api/scans.ts). */
  scan(projectId: string, dataSetPath: string): Promise<any> { return this.api.call('POST', `/inspections/${seg(projectId)}/scan`, { dataSetPath }); }
  rescan(projectId: string, imageIds?: string[]): Promise<any> { return this.api.call('POST', `/inspections/${seg(projectId)}/rescan`, { imageIds }); }
  rejudge(projectId: string, dataSetPath: string, use: string, apply: boolean): Promise<any> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/rejudge`, { dataSetPath, use, apply });
  }
}

/** Uploads without duplicates (functions/src/api/uploads.ts) and the emails people ask for (api/reports.ts). */
export class UploadsApi {
  constructor(private api: ApiClient) { }

  check(projectId: string, fingerprints: string[]): Promise<any> { return this.api.call('POST', `/inspections/${seg(projectId)}/upload-check`, { fingerprints }); }
  /** Photos that show people (functions/src/api/photos.ts): marked (held back from clients and reports), blurred; the organisation's declaration. */
  showsPeople(imageId: string, on: boolean): Promise<any> { return this.api.call('POST', `/images/${seg(imageId)}/people`, { showsPeople: on }); }
  blur(imageId: string, regions: { x: number, y: number, w: number, h: number }[]): Promise<any> { return this.api.call('POST', `/images/${seg(imageId)}/blur`, { regions }); }
  photoPolicy(orgId: string, declare: boolean): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/photo-policy`, { declare }); }
  duplicates(projectId: string): Promise<any> { return this.api.call('GET', `/inspections/${seg(projectId)}/duplicates`); }
  /** Files to upload with signed links (functions/src/api/signed-uploads.ts). */
  start(projectId: string, dataSetPath: string, files: { name: string, type: string, size: number, fingerprint?: string, kind?: string, fields?: any }[])
    : Promise<{ signed: boolean, files?: { id: string, state: 'made' | 'done' | 'busy', path?: string, uploadUrl?: string, multipart?: MultipartTarget }[] }> {
    const send = () => this.api.call<any>('POST', `/inspections/${seg(projectId)}/uploads`, { dataSetPath, files, ...(UploadsApi.declared.has(projectId) ? { peopleDeclared: true } : {}) });
    // the organisation asks uploaders to declare that photos show no one (functions/src/api/photos.ts): asked once a visit, per inspection
    return send().catch((e: any) => {
      if (e?.code !== 'declare-people') { throw e; }
      const yes = confirm('Your organisation asks: do these photos show no one, or will you mark the ones that show people (Review › Details › Shows people) '
        + 'so they are held back from clients and reports until blurred?\n\nOK: yes, I confirm. Cancel: don\'t upload.');
      if (!yes) { throw Object.assign(new Error('Not uploaded: the photos weren\'t confirmed'), { code: 'declare-people' }); }
      UploadsApi.declared.add(projectId);
      return send();
    });
  }
  /** Inspections whose uploader confirmed the declaration this visit. */
  static readonly declared = new Set<string>();
  /** Files stored with their links: prepared next (thumbnails, metadata). */
  stored(projectId: string, ids: string[], kind: 'images' | 'videos' = 'images'): Promise<{ files: Record<string, string> }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/uploads/stored`, { ids, kind });
  }
  emailDueList(orgId: string): Promise<{ count: number }> { return this.api.call('POST', `/orgs/${seg(orgId)}/due-list/email`, {}); }

  // a big file in parts (functions/src/api/multipart.ts)
  partsStatus(token: string): Promise<{ gone: boolean, parts: { n: number, size: number }[] }> { return this.api.call('POST', '/uploads/multipart/status', { token }); }
  partLinks(token: string, parts: number[]): Promise<{ links: Record<number, string> }> { return this.api.call('POST', '/uploads/multipart/links', { token, parts }); }
  completeParts(token: string): Promise<{ ok: boolean }> { return this.api.call('POST', '/uploads/multipart/complete', { token }); }
}

/** A big file sent in parts (functions/src/api/multipart.ts). */
export interface MultipartTarget { token: string; partSize: number; parts: number; }

/** Findings that are the same defect, and the scans' findings off the panels (functions/src/api/defects.ts). */
export class DefectsApi {
  constructor(private api: ApiClient) { }

  /** The same defect across inspections (sameAsId null: the finding taken out of its chain). */
  same(findingId: string, sameAsId: string | null): Promise<any> { return this.api.call('POST', '/defects/same', { findingId, sameAsId }); }
  /** One defect in an inspection by two methods (unlink: the first finding taken out of its group). */
  together(findingIds: string[], unlink = false): Promise<any> { return this.api.call('POST', '/defects/together', { findingIds, unlink }); }
  /** Assess (functions/src/api/assess.ts): an asset's defects as cases, most urgent first, its visits and sizes. */
  assess(assetId: string): Promise<AssessView> { return this.api.call('GET', `/assets/${seg(assetId)}/assess`); }
  /** Recommendations (functions/src/api/recommendations.ts): what to do about defects, proposed and decided. */
  recommendations(assetId: string): Promise<{ recommendations: any[] }> { return this.api.call('GET', `/assets/${seg(assetId)}/recommendations`); }
  recommend(assetId: string, b: { caseIds: string[], action: string, method?: string | null, urgency: { kind: string, date?: string | null }, reason: string, scope?: string }): Promise<any> {
    return this.api.call('POST', `/assets/${seg(assetId)}/recommendations`, b);
  }
  decideRecommendation(id: string, decision: 'approve' | 'reject', note = ''): Promise<any> { return this.api.call('POST', `/recommendations/${seg(id)}/decide`, { decision, note }); }
  /** What maintenance did (functions/src/api/maintenance.ts), recorded in the app. */
  maintenanceUpdate(b: { workRequestId: string, outcome?: string, status?: string, completedAt?: string, notes?: string, severityFound?: number | null }): Promise<any> {
    return this.api.call('POST', '/maintenance/updates', { ...b, source: 'app' });
  }
  recommendationStatus(id: string, status: string, note = ''): Promise<any> { return this.api.call('POST', `/recommendations/${seg(id)}/status`, { status, note }); }
  /** One case's evidence, by source (findings, what the class says, events since, growth alerts). */
  assessCase(assetId: string, caseId: string): Promise<{ case: AssessCase, visits: AssessVisit[], sources: { key: string, title: string, items: any[] }[] }> {
    return this.api.call('GET', `/assets/${seg(assetId)}/assess/cases/${seg(caseId)}`);
  }
  removeOffPanel(projectId: string): Promise<{ removed: number }> { return this.api.call('DELETE', `/inspections/${seg(projectId)}/off-panel-findings`); }
}

/** Deleting an asset's tags, drawings and models, and assets and inspections, only while nothing depends on them
 *  (functions/src/api/deletion.ts). */
export class DeletionApi {
  constructor(private api: ApiClient) { }

  itemUsage(kind: string, id: string): Promise<any> { return this.api.call('GET', `/asset-items/${seg(kind)}/${seg(id)}/usage`); }
  deleteItem(kind: string, id: string): Promise<any> { return this.api.call('DELETE', `/asset-items/${seg(kind)}/${seg(id)}`); }
  check(kind: 'asset' | 'inspection', id: string): Promise<any> { return this.api.call('GET', `/deletion/${kind}/${seg(id)}`); }
  deleteInspection(id: string): Promise<any> { return this.api.call('DELETE', `/inspections/${seg(id)}`); }
  deleteAsset(id: string): Promise<any> { return this.api.call('DELETE', `/assets/${seg(id)}`); }
}

/** Organisations, members and invitations, and people added to an inspection (functions/src/api/orgs.ts). */
/** Roles, grants and what the caller may do (functions/src/api/identity.ts). */
export class IdentityApi {
  constructor(private api: ApiClient) { }
  permissions(where: { org?: string, site?: string, asset?: string, inspection?: string }): Promise<{ permissions: string[], administerOnly: string[] }> {
    const q = Object.entries(where).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`).join('&');
    return this.api.call('GET', `/me/permissions?${q}`);
  }
  roles(orgId: string): Promise<{ roles: any[], retired: any[], permissions: Record<string, { label: string, description: string }> }> {
    return this.api.call('GET', `/orgs/${seg(orgId)}/roles`);
  }
  applyPack(orgId: string, pack: string): Promise<{ added: number, renamed: number }> { return this.api.call('POST', `/orgs/${seg(orgId)}/roles/pack`, { pack }); }
  createRole(orgId: string, role: any): Promise<{ id: string }> { return this.api.call('POST', `/orgs/${seg(orgId)}/roles`, role); }
  updateRole(id: string, changes: any): Promise<any> { return this.api.call('PATCH', `/roles/${seg(id)}`, changes); }
  retireRole(id: string): Promise<any> { return this.api.call('POST', `/roles/${seg(id)}/retire`, {}); }
  grants(orgId: string): Promise<any[]> { return this.api.call<{ grants: any[] }>('GET', `/orgs/${seg(orgId)}/grants`).then(r => r.grants); }
  /** An organisation's service accounts (functions/src/api/service-accounts.ts): scripts calling the API. */
  /** With the areas a token's scopes name (functions/src/scopes.ts). */
  serviceAccountsWithAreas(orgId: string): Promise<{ accounts: any[], areas: { area: string, label: string, note: string }[] }> {
    return this.api.call('GET', `/orgs/${seg(orgId)}/service-accounts`);
  }
  /** A new one: its client id and secret (shown once), where to get tokens and the API's address. */
  createServiceAccount(orgId: string, b: { name: string, roleId: string, scope?: { kind: string, id: string }, scopes?: string[] | null }): Promise<{ account: any, clientId: string, secret: string, tokenUrl: string, apiUrl: string }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/service-accounts`, b);
  }
  newServiceSecret(id: string): Promise<{ secret: string }> { return this.api.call('POST', `/service-accounts/${seg(id)}/secret`, {}); }
  /** The organisation's scheduled export to its own storage (functions/src/api/data-export.ts; Enterprise). */
  dataExport(orgId: string): Promise<{ dataExport: any, runs: any[], tier: string, kinds: string[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/data-export`); }
  setDataExport(orgId: string, b: any): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/data-export`, b); }
  testDataExport(orgId: string): Promise<{ ok: boolean, key?: string, error?: string }> { return this.api.call('POST', `/orgs/${seg(orgId)}/data-export/test`); }
  runDataExport(orgId: string): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/data-export/run`); }
  stopDataExport(orgId: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/data-export`); }
  /** The organisation's security audit log, newest first (functions/src/api/audit.ts; Enterprise). */
  audit(orgId: string, q: { latest?: number, outcome?: string, action?: string } = {}): Promise<{ entries: any[] }> {
    const qs = Object.entries({ latest: 50, ...q }).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
    return this.api.call('GET', `/orgs/${seg(orgId)}/audit?${qs}`);
  }
  /** The organisation's allowed networks (functions/src/api/networks.ts; Enterprise) and the caller's address as seen. */
  ipAllow(orgId: string): Promise<{ ipAllow: { mode: 'service-accounts' | 'everyone', ranges: { cidr: string, label: string }[], setAt?: any } | null, yourIp: string, tier: string, applied: boolean }> {
    return this.api.call('GET', `/orgs/${seg(orgId)}/ip-allow`);
  }
  setIpAllow(orgId: string, b: { mode: string, ranges: { cidr: string, label: string }[] } | { clear: true }): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/ip-allow`, b); }
  /** A service account's own networks ([]: from anywhere its organisation allows). */
  setServiceNetworks(id: string, ranges: { cidr: string, label: string }[]): Promise<any> { return this.api.call('PUT', `/service-accounts/${seg(id)}/networks`, { ranges }); }
  /** What its token may do (functions/src/scopes.ts): null, everything its role allows. */
  setServiceScopes(id: string, scopes: string[] | null): Promise<{ id: string, scopes: string[] | null }> { return this.api.call('PUT', `/service-accounts/${seg(id)}/scopes`, { scopes }); }
  revokeServiceAccount(id: string): Promise<{ ok: boolean }> { return this.api.call('DELETE', `/service-accounts/${seg(id)}`); }
  /** The organisation's API use by its service accounts, the last 7 days, with its limits (functions/src/api/api-limits.ts). */
  apiUsage(orgId: string): Promise<{ limits: { perMinute: number, perDay: number | null, from: string }, people: { perMinute: number },
                                     days: { day: string, calls: number, accounts: { id: string, name: string, calls: number }[] }[] }> {
    return this.api.call('GET', `/orgs/${seg(orgId)}/api-usage`);
  }
  /** The organisation's webhooks and the events they may ask for (functions/src/api/maintenance.ts; docs/EVENTS.md). */
  webhooks(orgId: string): Promise<{ webhooks: any[], events: string[], catalogue: { type: string, label: string, note: string, available: boolean }[] }> {
    return this.api.call('GET', `/orgs/${seg(orgId)}/webhooks`);
  }
  addWebhook(orgId: string, b: { url: string, events: string[] }): Promise<{ id: string, url: string, events: string[], secret: string }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/webhooks`, b);
  }
  setWebhookEvents(id: string, events: string[]): Promise<any> { return this.api.call('PUT', `/webhooks/${seg(id)}`, { events }); }
  testWebhook(id: string): Promise<{ delivery: string }> { return this.api.call('POST', `/webhooks/${seg(id)}/test`); }
  removeWebhook(id: string): Promise<{ ok: boolean }> { return this.api.call('DELETE', `/webhooks/${seg(id)}`); }
  /** A page of the organisation's event feed (functions/src/api/events.ts). */
  events(orgId: string, q: { cursor?: string, types?: string, limit?: number, latest?: number } = {}): Promise<{ events: any[], cursor: string, more: boolean }> {
    const qs = Object.entries(q).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
    return this.api.call('GET', `/orgs/${seg(orgId)}/events${qs ? '?' + qs : ''}`);
  }
  grant(orgId: string, b: { uid: string, roleId: string, scope: { kind: string, id: string } }): Promise<{ id: string }> { return this.api.call('POST', `/orgs/${seg(orgId)}/grants`, b); }
  endGrant(id: string): Promise<any> { return this.api.call('DELETE', `/grants/${seg(id)}`); }
  /** Accountable Owners (functions/src/api/accountability.ts): now (or at a time), vacant scopes, history. */
  accountability(orgId: string, at?: string): Promise<{ contractorsAllowed: boolean, current: any[], vacant: any[], sitesWithout: any[], history: any[] }> {
    return this.api.call('GET', `/orgs/${seg(orgId)}/accountability${at ? `?at=${encodeURIComponent(at)}` : ''}`);
  }
  nameAccountable(orgId: string, scope: { kind: string, id: string }, uid: string): Promise<{ id: string, replaced?: string[] }> {
    return this.api.call('PUT', `/orgs/${seg(orgId)}/accountability`, { scope, uid });
  }
  accountabilitySettings(orgId: string, contractors: boolean): Promise<any> { return this.api.call('PATCH', `/orgs/${seg(orgId)}/accountability-settings`, { contractors }); }
  addDeputy(id: string, uid: string): Promise<any> { return this.api.call('POST', `/accountability/${seg(id)}/deputies`, { uid }); }
  removeDeputy(id: string, uid: string): Promise<any> { return this.api.call('DELETE', `/accountability/${seg(id)}/deputies/${seg(uid)}`); }
  /** The readiness check before going live (functions/src/api/readiness.ts). */
  readiness(orgId: string): Promise<{ ready: boolean, checks: any[], sites: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/readiness`); }
}

/** Engagements of vendors, history views and the blind first pass (functions/src/api/engagements.ts). */
export class EngagementsApi {
  constructor(private api: ApiClient) { }
  list(orgId: string): Promise<any[]> { return this.api.call<{ engagements: any[] }>('GET', `/orgs/${seg(orgId)}/engagements`).then(r => r.engagements); }
  vendors(): Promise<{ id: string, name: string }[]> { return this.api.call<{ vendors: any[] }>('GET', '/vendors').then(r => r.vendors); }
  create(orgId: string, b: any): Promise<{ id: string, rosterApproval: boolean }> { return this.api.call('POST', `/orgs/${seg(orgId)}/engagements`, b); }
  update(id: string, b: any): Promise<any> { return this.api.call('PATCH', `/engagements/${seg(id)}`, b); }
  end(id: string): Promise<any> { return this.api.call('POST', `/engagements/${seg(id)}/end`, {}); }
  nameStaff(id: string, b: { uid: string, roleId: string, scope: { kind: string, id: string } }): Promise<{ grantId: string, pending: boolean }> {
    return this.api.call('POST', `/engagements/${seg(id)}/staff`, b);
  }
  decide(id: string, grantId: string, approve: boolean): Promise<any> { return this.api.call('POST', `/engagements/${seg(id)}/staff/${seg(grantId)}/${approve ? 'approve' : 'reject'}`, {}); }
  removeStaff(id: string, grantId: string): Promise<any> { return this.api.call('DELETE', `/engagements/${seg(id)}/staff/${seg(grantId)}`); }
  historyViews(orgId: string): Promise<any[]> { return this.api.call<{ views: any[] }>('GET', `/orgs/${seg(orgId)}/history-views`).then(r => r.views); }
  blind(projectId: string): Promise<{ blind: boolean, revealedAt: any }> { return this.api.call('GET', `/inspections/${seg(projectId)}/blind`); }
  reveal(projectId: string): Promise<any> { return this.api.call('POST', `/inspections/${seg(projectId)}/reveal-history`, {}); }
  /** A managed client's own administrator invited, and taking it over (functions/src/api/claim.ts). */
  inviteClaimant(orgId: string, email: string): Promise<{ id: string, newAccount: boolean }> { return this.api.call('POST', `/orgs/${seg(orgId)}/claim-invite`, { email }); }
  claim(orgId: string): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/claim`, {}); }
}

/** A sealed inspection's revisions, change requests and amendment (functions/src/api/change-requests.ts). */
export class ChangeRequestsApi {
  constructor(private api: ApiClient) { }
  state(projectId: string): Promise<{ sealed: any, amendment: any, mayDecide: boolean, requests: any[], revisions: any[] }> {
    return this.api.call('GET', `/inspections/${seg(projectId)}/change-requests`);
  }
  raise(projectId: string, b: { reason: string, items?: { kind: string, id?: string, label?: string }[], wordingOnly?: boolean }): Promise<{ id: string }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/change-requests`, b);
  }
  decide(id: string, b: { accept: boolean, note?: string, kind?: 'data' | 'wording' }): Promise<any> { return this.api.call('POST', `/change-requests/${seg(id)}/decide`, b); }
}

/** Qualifications, signing tiers and whether one may sign (functions/src/api/qualifications.ts). */
export class QualificationsApi {
  constructor(private api: ApiClient) { }
  types(orgId: string): Promise<{ types: any[], own: string[], signingNeedsQualification: boolean }> { return this.api.call('GET', `/orgs/${seg(orgId)}/qualification-types`); }
  addType(orgId: string, b: { name: string, tiers: string[], assetClasses?: string[] }): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/qualification-types`, b); }
  list(orgId: string): Promise<{ qualifications: any[], mayVerify: boolean }> { return this.api.call('GET', `/orgs/${seg(orgId)}/qualifications`); }
  add(orgId: string, b: { type: string, issuer: string, number?: string, validFrom?: string, expires: string, file?: string, uid?: string }): Promise<{ id: string, status: string }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/qualifications`, b);
  }
  verify(id: string, accept: boolean, note?: string): Promise<any> { return this.api.call('POST', `/qualifications/${seg(id)}/verify`, { accept, note }); }
  withdraw(id: string): Promise<any> { return this.api.call('DELETE', `/qualifications/${seg(id)}`); }
  signingSettings(orgId: string, qualifications: boolean): Promise<any> { return this.api.call('PATCH', `/orgs/${seg(orgId)}/signing-settings`, { qualifications }); }
  signing(projectId: string, reportId?: string): Promise<{ onGrants: boolean, tier: string, why: string, critical: string[], marked: any, mayMark: boolean,
                                                          sign: { ok: boolean, why: string | null, role: string | null, qualification: any, needsQualification: boolean } }> {
    return this.api.call('GET', `/inspections/${seg(projectId)}/signing${reportId ? `?report=${encodeURIComponent(reportId)}` : ''}`);
  }
  markTier(projectId: string, tier: 'T2' | 'T3', reason?: string): Promise<any> { return this.api.call('POST', `/inspections/${seg(projectId)}/tier`, { tier, reason }); }
}

/** Company sign-in of an organisation (functions/src/api/sso.ts). */
export class SsoApi {
  constructor(private api: ApiClient) { }
  get(orgId: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/sso`); }
  addDomain(orgId: string, domain: string): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/sso/domains`, { domain }); }
  verifyDomain(orgId: string, domain: string, operator = false): Promise<any> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/sso/domains/${seg(domain)}/verify`, operator ? { operator: true } : {});
  }
  removeDomain(orgId: string, domain: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/sso/domains/${seg(domain)}`); }
  setProvider(orgId: string, b: { displayName: string, discoveryUrl: string, clientId: string, clientSecret?: string, enabled?: boolean }): Promise<any> {
    return this.api.call('PUT', `/orgs/${seg(orgId)}/sso/provider`, b);
  }
  removeProvider(orgId: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/sso/provider`); }
  /** Provisioning from the company's identity system (SCIM 2.0; functions/src/api/scim.ts). */
  scim(orgId: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/scim`); }
  scimToken(orgId: string): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/scim/token`, {}); }
  scimOff(orgId: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/scim`); }
}

/** An organisation's sign-in security: MFA policy, session limits, its people's second steps (functions/src/api/security.ts). */
export class SecurityApi {
  constructor(private api: ApiClient) { }
  get(orgId: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/security`); }
  update(orgId: string, b: { mfa?: string, idleMinutes?: number, maxHours?: number }): Promise<any> { return this.api.call('PATCH', `/orgs/${seg(orgId)}/security`, b); }
  resetMfa(orgId: string, uid: string): Promise<{ removed: number }> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/members/${seg(uid)}/mfa`); }
}

/** Leavers and handover: handovers, their packs, successors accepting (functions/src/api/handover.ts). */
export class HandoversApi {
  constructor(private api: ApiClient) { }
  list(orgId: string): Promise<{ handovers: any[], mayStart: boolean }> { return this.api.call('GET', `/orgs/${seg(orgId)}/handovers`); }
  start(orgId: string, b: { uid: string, kind: 'leaving' | 'moving', leaveOn?: Date, note?: string }): Promise<any> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/handovers`, toWire(b));
  }
  get(id: string): Promise<any> { return this.api.call('GET', `/handovers/${seg(id)}`); }
  nominate(id: string, scope: any, uid: string): Promise<any> { return this.api.call('PUT', `/handovers/${seg(id)}/successor`, { scope, uid }); }
  accept(id: string, scope: any): Promise<any> { return this.api.call('POST', `/handovers/${seg(id)}/accept`, { scope }); }
  decline(id: string, scope: any, note = ''): Promise<any> { return this.api.call('POST', `/handovers/${seg(id)}/decline`, { scope, note }); }
  cancel(id: string): Promise<any> { return this.api.call('DELETE', `/handovers/${seg(id)}`); }
  mine(): Promise<{ toAccept: any[], own: any[] }> { return this.api.call('GET', '/me/handovers'); }
}

export interface InstallCheck { key: string; label: string; state: 'ok' | 'warn' | 'fail'; detail: string; fix?: string; }
/** The installation's mail server as a screen sees it (no password). */
export interface MailSettingsView { provider: string; host: string; port: number; security: 'starttls' | 'tls' | 'none'; user: string; fromAddress: string; fromName: string;
  source: 'platform' | 'installer' | 'none'; outbox: boolean; hasPassword: boolean; passwordHint: string | null; updatedAt?: any; }
export interface MailProvider { key: string; name: string; host: string; port: number; security: string; user: string; password: string; note: string; fixedUser?: string; }
export interface MailView { mail: MailSettingsView; providers: MailProvider[]; }
export interface MailTest { ok: boolean; response?: string; error?: string; hint?: string; code?: string; }
export interface MailSaved { mail: MailSettingsView; signIn: { ok: boolean; error?: string }; }
export interface TestMailState { state: 'waiting' | 'sent' | 'failed'; error?: string; }

/** Running the installation: its first run and its operators (functions/src/api/operator.ts). */
/** Environmental data (functions/src/api/environment.ts): the installation's source, an organisation's frequency, an asset's data. */
export class EnvironmentApi {
  constructor(private api: ApiClient) { }
  operator(): Promise<any> { return this.api.call('GET', '/operator/environment'); }
  /** How sensors' readings are kept (functions/src/environment/sensor-store.ts). */
  sensorStorage(): Promise<any> { return this.api.call('GET', '/operator/sensor-storage'); }
  archiveSensors(): Promise<any> { return this.api.call('POST', '/operator/sensor-storage/archive', {}); }
  setOperator(b: any): Promise<any> { return this.api.call('PUT', '/operator/environment', b); }
  test(lat: number, lon: number): Promise<any> { return this.api.call('POST', '/operator/environment/test', { lat, lon }); }
  run(all = false): Promise<{ cells: number, days: number, errors: string[] }> { return this.api.call('POST', '/operator/environment/run', { all }); }
  ofOrg(orgId: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/environment`); }
  setOrg(orgId: string, pullHours: number): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/environment`, { pullHours }); }
  /** After-event alerts (functions/src/environment/event-alerts.ts): an organisation's (open and planned by default), an asset's. */
  eventAlerts(orgId: string, status = 'open'): Promise<{ tier: string, alerts: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/event-alerts?status=${status}`); }
  assetEventAlerts(assetId: string): Promise<{ tier: string, alerts: any[] }> { return this.api.call('GET', `/assets/${seg(assetId)}/event-alerts`); }
  setEventAlert(id: string, status: string, note?: string): Promise<any> { return this.api.call('PATCH', `/event-alerts/${seg(id)}`, { status, ...(note !== undefined ? { note } : {}) }); }
  setAlertLevel(orgId: string, alertLevel: string): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/environment`, { alertLevel }); }
  setRecommendAfter(orgId: string, recommendAfter: string): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/environment`, { recommendAfter }); }
  /** The conditions each of an inspection's data sets was captured in (functions/src/environment/capture.ts). */
  conditions(projectId: string): Promise<any> { return this.api.call('GET', `/inspections/${seg(projectId)}/conditions`); }
  /** What the asset went through between its inspections, and since the last (functions/src/environment/exposure.ts). */
  exposure(assetId: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/exposure`); }
  /** What it went through between two days (from excluded, to included). */
  exposureBetween(assetId: string, from: string, to: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/exposure?from=${from}&to=${to}`); }
  /** An asset's own sensors and their readings (functions/src/api/sensors.ts; step E3). */
  sensors(assetId: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/sensors`); }
  addSensor(assetId: string, body: any): Promise<any> { return this.api.call('POST', `/assets/${seg(assetId)}/sensors`, body); }
  updateSensor(id: string, body: any): Promise<any> { return this.api.call('PATCH', `/sensors/${seg(id)}`, body); }
  removeSensor(id: string): Promise<any> { return this.api.call('DELETE', `/sensors/${seg(id)}`); }
  readings(id: string, from: string, to: string, resolution = ''): Promise<any> { return this.api.call('GET', `/sensors/${seg(id)}/readings?from=${from}&to=${to}${resolution ? '&resolution=' + resolution : ''}`); }
  /** Many sensors from a mapping file (dryRun: what would be added, and each row's problem). */
  addSensorsFromFile(assetId: string, csv: string, dryRun: boolean): Promise<any> { return this.api.call('POST', `/assets/${seg(assetId)}/sensors/bulk`, { csv, dryRun }); }
  sensorCsv(assetId: string, csv: string): Promise<any> { return this.api.call('POST', `/assets/${seg(assetId)}/sensors/csv`, { csv }); }
  /** Sensors past their limits (functions/src/environment/sensor-alarms.ts): status open (active, acknowledged, cleared), all, or a list. */
  sensorAlarms(orgId: string, status = 'open'): Promise<{ alarms: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/sensor-alarms?status=${status}`); }
  acknowledgeAlarm(id: string, note = ''): Promise<any> { return this.api.call('POST', `/sensor-alarms/${seg(id)}/acknowledge`, { note }); }
  /** Operating states and alarm logs (functions/src/api/operations.ts). */
  channels(assetId: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/channels`); }
  addChannel(assetId: string, body: any): Promise<any> { return this.api.call('POST', `/assets/${seg(assetId)}/channels`, body); }
  updateChannel(id: string, body: any): Promise<any> { return this.api.call('PATCH', `/channels/${seg(id)}`, body); }
  removeChannel(id: string): Promise<any> { return this.api.call('DELETE', `/channels/${seg(id)}`); }
  assetOperations(assetId: string, from: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/operations?from=${from}`); }
  findingOperations(findingId: string): Promise<any> { return this.api.call('GET', `/findings/${seg(findingId)}/operations`); }
  /** Mapping templates and source tags arriving unmapped (functions/src/api/sensor-feeds.ts). */
  sensorTemplates(orgId: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/sensor-templates`); }
  addSensorTemplate(orgId: string, body: any): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/sensor-templates`, body); }
  updateSensorTemplate(id: string, body: any): Promise<any> { return this.api.call('PUT', `/sensor-templates/${seg(id)}`, body); }
  removeSensorTemplate(id: string): Promise<any> { return this.api.call('DELETE', `/sensor-templates/${seg(id)}`); }
  applySensorTemplate(id: string, assets: any[], dryRun: boolean): Promise<any> { return this.api.call('POST', `/sensor-templates/${seg(id)}/apply`, { assets, dryRun }); }
  unknownSources(orgId: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/sensor-sources/unknown`); }
  /** The organisation's MQTT intake (functions/src/api/mqtt.ts). */
  mqtt(orgId: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/mqtt`); }
  setMqtt(orgId: string, body: any): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/mqtt`, body); }
  testMqtt(orgId: string, body: any = {}): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/mqtt/test`, body); }
  removeMqtt(orgId: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/mqtt`); }
  /** deepdive Edge gateways (functions/src/api/gateways.ts). */
  gateways(orgId: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/gateways`); }
  addGateway(orgId: string, body: any): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/gateways`, body); }
  updateGateway(id: string, body: any): Promise<any> { return this.api.call('PUT', `/gateways/${seg(id)}`, body); }
  newEnrolment(id: string): Promise<any> { return this.api.call('POST', `/gateways/${seg(id)}/enrolment`, {}); }
  removeGateway(id: string): Promise<any> { return this.api.call('DELETE', `/gateways/${seg(id)}`); }
  rotateGatewayCertificate(id: string): Promise<any> { return this.api.call('POST', `/gateways/${seg(id)}/certificate/rotate`, {}); }
  /** Which assets live hardest: an organisation's ranked (functions/src/environment/fleet.ts), or one asset's own rank. */
  fleetExposure(orgId: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/exposure-fleet`); }
  exposureRank(assetId: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/exposure-rank`); }
  /** Degradation against exposure (functions/src/environment/degradation.ts; Enterprise): an organisation's, or the groups of an asset's defect classes. */
  degradation(orgId: string, refresh = false): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/degradation${refresh ? '?refresh=1' : ''}`); }
  assetDegradation(assetId: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/degradation`); }
  /** The next 7 days at it, hourly (the inspection form's windows; Professional, Enterprise). */
  forecast(assetId: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/forecast`); }
  /** Its weather events and disasters only (the Timeline). */
  environmentEvents(assetId: string, from: string, to: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/environment/events?from=${from}&to=${to}`); }
  disasters(): Promise<any> { return this.api.call('POST', '/operator/environment/disasters', {}); }
  /** A licensed weather provider (functions/src/environment/providers.ts): an organisation's own (E2b), or the
   *  installation's (operators; E2c), for every organisation's assets. */
  providerAt(scope: 'org' | 'installation', orgId?: string): string { return scope === 'installation' ? '/operator/environment/provider' : `/orgs/${seg(orgId || '')}/weather-provider`; }
  providerOf(scope: 'org' | 'installation', orgId?: string): Promise<any> { return this.api.call('GET', this.providerAt(scope, orgId)); }
  setProviderOf(scope: 'org' | 'installation', orgId: string | undefined, body: any): Promise<any> { return this.api.call('PUT', this.providerAt(scope, orgId), body); }
  testProviderOf(scope: 'org' | 'installation', orgId: string | undefined, body: any): Promise<any> { return this.api.call('POST', `${this.providerAt(scope, orgId)}/test`, body); }
  runProviderOf(scope: 'org' | 'installation', orgId?: string): Promise<{ cells: number, days: number, errors: string[] }> { return this.api.call('POST', `${this.providerAt(scope, orgId)}/run`, {}); }
  removeProviderOf(scope: 'org' | 'installation', orgId?: string): Promise<{ removed: boolean, days: number }> { return this.api.call('DELETE', this.providerAt(scope, orgId)); }
  ofAsset(assetId: string, from: string, to: string, vars = ''): Promise<any> {
    return this.api.call('GET', `/assets/${seg(assetId)}/environment?from=${from}&to=${to}${vars ? `&vars=${vars}` : ''}`);
  }
  /** Tags with their own place (E4: functions/src/environment/tag-places.ts). */
  ofTag(tagId: string, from: string, to: string, vars = ''): Promise<any> { return this.api.call('GET', `/tags/${seg(tagId)}/environment?from=${from}&to=${to}${vars ? '&vars=' + vars : ''}`); }
  places(assetId: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/places`); }
  setTagPlace(tagId: string, place: { lat: number, lon: number } | null): Promise<any> { return this.api.call('PUT', `/tags/${seg(tagId)}/place`, place ? place : { clear: true }); }
  tagPlacesFromLayout(assetId: string): Promise<any> { return this.api.call('POST', `/assets/${seg(assetId)}/tag-places`, { fromLayout: true }); }
  tagPlacesFromFile(assetId: string, csv: string, dryRun: boolean): Promise<any> { return this.api.call('POST', `/assets/${seg(assetId)}/tag-places`, { csv, dryRun }); }
}

export class OperatorApi {
  constructor(private api: ApiClient) { }
  /** The work queue across everyone, the runners and the limits (functions/src/work/processing.ts). */
  processing(): Promise<any> { return this.api.call('GET', '/operator/processing'); }
  /** The terms of use and privacy notice (functions/src/api/legal.ts): settings, drafts, templates; publishing. */
  legal(): Promise<any> { return this.api.call('GET', '/operator/legal'); }
  saveLegal(body: any): Promise<any> { return this.api.call('PUT', '/operator/legal', body); }
  publishLegal(which: 'terms' | 'privacy' | 'both'): Promise<any> { return this.api.call('POST', '/operator/legal/publish', { which }); }
  /** A person's personal data (functions/src/api/erasure.ts): found by email, exported, erased; the erasure register. */
  person(email: string): Promise<any> { return this.api.call('GET', `/operator/people?email=${encodeURIComponent(email)}`); }
  exportPerson(uid: string): Promise<any> { return this.api.call('GET', `/operator/people/${seg(uid)}/export`); }
  erasePerson(uid: string, confirm: string): Promise<any> { return this.api.call('POST', `/operator/people/${seg(uid)}/erase`, { confirm }); }
  erasures(): Promise<any> { return this.api.call('GET', '/operator/erasures'); }
  /** Where the app's maps come from (functions/src/maps-settings.ts). */
  maps(): Promise<any> { return this.api.call('GET', '/maps'); }
  setMaps(body: any): Promise<any> { return this.api.call('PUT', '/operator/maps', body); }
  /** What everyone reads (no sign-in needed): the published terms and privacy notice. */
  published(): Promise<any> { return this.api.call('GET', '/legal'); }
  /** The installation's language model (functions/src/api/llm.ts): the models, what fits, the one in use. */
  llm(): Promise<any> { return this.api.call('GET', '/operator/llm'); }
  chooseLlm(model: string): Promise<any> { return this.api.call('POST', '/operator/llm/choose', { model }); }
  /** Published standards in the standards assistant (functions/src/api/published-standards.ts): the switch, its statements, its record. */
  publishedStandards(): Promise<any> { return this.api.call('GET', '/operator/published-standards'); }
  setPublishedStandards(body: any): Promise<any> { return this.api.call('POST', '/operator/published-standards', body); }
  saveProcessingLimits(limits: any): Promise<any> { return this.api.call('PUT', '/operator/processing/limits', limits); }
  pausePool(pool: string, paused: boolean): Promise<any> { return this.api.call('POST', `/operator/processing/pools/${seg(pool)}`, { paused }); }
  cancelWork(id: string): Promise<any> { return this.api.call('POST', `/operator/processing/tasks/${seg(id)}/cancel`, {}); }
  workToFront(id: string): Promise<any> { return this.api.call('POST', `/operator/processing/tasks/${seg(id)}/front`, {}); }
  /** Whether the first run is needed, and the industry packs to choose from for the first organisation. */
  setupInfo(): Promise<{ needed: boolean, packs?: { key: string, name: string, summary: string }[] }> { return this.api.call('GET', '/setup'); }
  setUp(b: { code: string, email: string, name?: string, organisation?: { name: string, kind: string, packs?: string[] } | null,
          support?: { email: string, name?: string | null, url?: string | null } | null, edition?: string, samples?: string[], keepInformed?: boolean, licence?: string, acceptLicenceTerms?: number | null, acceptCommunityTerms?: number | null }): Promise<{ ticket: string | null, orgId: string | null, returnTo: string }> {
    return this.api.call('POST', '/setup', b);
  }
  /** The installation check before setting up (functions/src/api/install-checks.ts), with the setup code. */
  setupCheck(code: string): Promise<InstallCheck[]> { return this.api.call<{ checks: InstallCheck[] }>('POST', '/setup/check', { code }).then(r => r.checks); }
  setupTestMail(code: string, to: string): Promise<{ id: string }> { return this.api.call('POST', '/setup/test-mail', { code, to }); }
  setupTestMailState(code: string, id: string): Promise<TestMailState> { return this.api.call('POST', `/setup/test-mail/${seg(id)}`, { code }); }
  /** The installation's mail server (functions/src/mail-settings.ts): before setup with its code, then for operators. */
  setupMail(code: string): Promise<MailView> { return this.api.call('POST', '/setup/mail/read', { code }); }
  setupMailTest(code: string, b: any): Promise<MailTest> { return this.api.call('POST', '/setup/mail/test', { ...b, code }); }
  setupMailSave(code: string, b: any): Promise<MailSaved> { return this.api.call('PUT', '/setup/mail', { ...b, code }); }
  /** The made-up sample organisation (functions/src/sample/sample-org.ts): its state, added (queued), removed. */
  problems(): Promise<{ problems: any[], open: number }> { return this.api.call('GET', '/operator/problems'); }
  setProblem(id: string, status: 'open' | 'done'): Promise<any> { return this.api.call('PATCH', `/operator/problems/${seg(id)}`, { status }); }
  samples(): Promise<{ samples: { key: string, label: string, name: string, packs: string[], state: 'none' | 'building' | 'ready' | 'failed', orgId?: string, error?: string | null }[] }> {
    return this.api.call('GET', '/operator/samples');
  }
  addSample(key: string): Promise<any> { return this.api.call('POST', `/operator/samples/${seg(key)}`, {}); }
  removeSample(key: string, anyway = false): Promise<any> { return this.api.call('DELETE', `/operator/samples/${seg(key)}${anyway ? '?anyway=true' : ''}`); }
  mail(): Promise<MailView> { return this.api.call('GET', '/operator/mail'); }
  mailTest(b: any): Promise<MailTest> { return this.api.call('POST', '/operator/mail/test', b); }
  mailSave(b: any): Promise<MailSaved> { return this.api.call('PUT', '/operator/mail', b); }
  mailReset(): Promise<MailSaved> { return this.api.call('DELETE', '/operator/mail'); }
  /** The same check afterwards, for operators, with the installation's edition. */
  checks(): Promise<{ checks: InstallCheck[], edition: { level: string, label: string, features: string[] } }> { return this.api.call('GET', '/operator/checks'); }
  setEdition(level: string): Promise<{ edition: { level: string, label: string } }> { return this.api.call('PUT', '/operator/edition', { level }); }
  /** The installation's licence (functions/src/licence.ts): the edition it runs and why; added, replaced, removed. */
  licence(): Promise<any> { return this.api.call('GET', '/operator/licence'); }
  setLicence(licence: string, acceptTerms?: number): Promise<any> { return this.api.call('PUT', '/operator/licence', { licence, acceptTerms }); }
  removeLicence(): Promise<any> { return this.api.call('DELETE', '/operator/licence'); }
  /** Support from Oceans.ai (functions/src/api/support-requests.ts): what this edition may ask for, what is sent, earlier requests. */
  support(): Promise<{ tier: string, to: string, offer: { title: string, services: { key: string, label: string }[] } | null, draft: any, requests: any[] }> {
    return this.api.call('GET', '/operator/support');
  }
  sendSupport(b: { services: string[], note: string, name?: string, email?: string, phone?: string, organisation?: string }):
    Promise<{ id: string, state: 'sent' | 'not-sent', ref: string | null, why: string | null, to: string, text: string, mailto: string }> {
    return this.api.call('POST', '/operator/support', b);
  }
  /** Oceans.ai's own terms (community, licence, shared-training, privacy): { version, date, title, text }. */
  oceansTerms(which: string): Promise<{ which: string, version: number, date: string | null, title: string, text: string }> { return this.api.call('GET', `/legal/oceans/${seg(which)}`); }
  /** Oceans.ai's terms accepted on this installation (operators), and the Community terms' current version. */
  oceansAccepted(): Promise<{ community: any, current: { community: number | null }, licence: any }> { return this.api.call('GET', '/operator/oceans-terms'); }
  acceptCommunity(version: number): Promise<any> { return this.api.call('POST', '/operator/oceans-terms', { which: 'community', acceptTerms: version }); }
  /** The caller accepts the terms of use and privacy notice published (acceptBy: the date of what they read). */
  acceptTerms(acceptBy: string): Promise<any> { return this.api.call('POST', '/legal/accept', { acceptBy }); }
  /** The API's limits (functions/src/api/api-limits.ts): by edition, and those agreed with organisations. */
  rateLimits(): Promise<{ limits: any, defaults: any, tier: 'community' | 'professional' | 'enterprise', orgs: { id: string, name: string, apiLimits: any }[] }> { return this.api.call('GET', '/operator/rate-limits'); }
  setRateLimits(limits: any): Promise<{ limits: any }> { return this.api.call('PUT', '/operator/rate-limits', { limits }); }
  setOrgApiLimits(orgId: string, b: { perMinute?: number | null, perDay?: number | null, clear?: boolean }): Promise<any> { return this.api.call('PUT', `/operator/orgs/${seg(orgId)}/api-limits`, b); }
  testMail(to: string): Promise<{ id: string }> { return this.api.call('POST', '/operator/test-mail', { to }); }
  testMailState(id: string): Promise<TestMailState> { return this.api.call('GET', `/operator/test-mail/${seg(id)}`); }
  setSupport(b: { email: string, name?: string, url?: string }): Promise<any> { return this.api.call('PUT', '/operator/support', b); }
  isOperator(): Promise<boolean> { return this.api.call<{ operator: boolean }>('GET', '/operator/me').then(r => r.operator); }
  /** Whether I run the installation, and its edition (community, professional, enterprise). */
  me(): Promise<{ operator: boolean, edition: string }> { return this.api.call('GET', '/operator/me'); }
  organisations(): Promise<any[]> { return this.api.call<{ organisations: any[] }>('GET', '/operator/orgs').then(r => r.organisations); }
  createOrganisation(b: { name: string, kind: string, adminEmail: string }): Promise<{ orgId: string, newAccount: boolean }> { return this.api.call('POST', '/operator/orgs', b); }
  inviteAdmin(orgId: string, email: string): Promise<any> { return this.api.call('POST', `/operator/orgs/${seg(orgId)}/admin`, { email }); }
}

/** Invitations to organisations on grants (functions/src/api/invitations.ts). */
export class InvitationsApi {
  constructor(private api: ApiClient) { }
  /** One, by its link's token, for the signed-in person it is for. */
  byToken(token: string): Promise<any> { return this.api.call('GET', `/invitations/by-token/${seg(token)}`); }
  respondByToken(token: string, accept: boolean): Promise<any> {
    return this.api.call('POST', `/invitations/by-token/${seg(token)}/${accept ? 'accept' : 'decline'}`, {});
  }
  /** A pending one shown in the app (by its id: the signed-in person it is for). */
  respond(id: string, accept: boolean): Promise<any> { return this.api.call('POST', `/invitations/${seg(id)}/${accept ? 'accept' : 'decline'}`, {}); }
  mine(): Promise<any[]> { return this.api.call<{ invitations: any[] }>('GET', '/me/invitations').then(r => r.invitations); }
  invite(orgId: string, invitation: { email: string, type?: string, grants: { roleId: string, scope: { kind: string, id: string } }[], industries?: string[] }): Promise<{ id: string, newAccount: boolean }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/invitations`, invitation);
  }
  list(orgId: string): Promise<any[]> { return this.api.call<{ invitations: any[] }>('GET', `/orgs/${seg(orgId)}/invitations`).then(r => r.invitations); }
  withdraw(id: string): Promise<void> { return this.api.call('DELETE', `/invitations/${seg(id)}`).then(() => undefined); }
}

export class OrgsApi {
  constructor(private api: ApiClient) { }

  create(org: { name: string, deploymentMode: string, industryPreset: string }): Promise<{ orgId: string }> { return this.api.call('POST', '/orgs', org); }
  /** The guided setup (functions/src/api/setup-guide.ts): where its owner is, and assets from a spreadsheet. */
  setupGuide(orgId: string, b: { status?: 'open' | 'skipped' | 'done', completed?: string[] }): Promise<{ setupGuide: any }> {
    return this.api.call('PATCH', `/orgs/${seg(orgId)}/setup-guide`, b);
  }
  /** Home's first steps (functions/src/api/first-steps.ts): which are done, from what the organisation has. */
  firstSteps(orgId: string): Promise<{ steps: { key: string, done: boolean }[], done: number, total: number, hidden: boolean, assetId: string | null, projectId: string | null, packs: string[] }> {
    return this.api.call('GET', `/orgs/${seg(orgId)}/first-steps`);
  }
  hideFirstSteps(orgId: string, hidden: boolean): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/first-steps`, { hidden }); }
  importAssets(orgId: string, rows: { client?: string, site?: string, asset: string, assetClass: string | null, assetType: string }[], dryRun: boolean)
    : Promise<{ clients: number, sites: number, assets: number, existing: number, errors: { row: number, error: string }[] }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/import-assets`, { rows, dryRun });
  }
  invite(orgId: string, invite: { email: string, role: string, clientIds?: string[] }): Promise<{ inviteId: string }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/invites`, invite);
  }
  removeMember(orgId: string, uid: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/members/${seg(uid)}`); }
  addToInspection(projectId: string, person: { userId: string, role?: string, readonly?: boolean, email?: string, dailyReport?: boolean }): Promise<any> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/people`, person);
  }
}

/** Asset tags (functions/src/api/tags.ts): one merged into another. */
export class TagsApi {
  constructor(private api: ApiClient) { }

  merge(id: string, into: string): Promise<{ into: string, findings: number, items: number, children: number }> {
    return this.api.call<any>('POST', `/tags/${seg(id)}/merge`, { into });
  }
}

/** Tags placed by hand on a plant layout (functions/src/api/layouts.ts): positions in layout metres. */
export class LayoutsApi {
  constructor(private api: ApiClient) { }

  placeTag(layoutId: string, label: { id?: string, title: string, point: { x: number, y: number }, area?: { x: number, y: number, w: number, h: number } }): Promise<string> {
    return this.api.call<{ id: string }>('POST', `/layouts/${seg(layoutId)}/labels`, label).then(r => r.id);
  }

  removeTag(layoutId: string, labelId: string): Promise<void> {
    return this.api.call('DELETE', `/layouts/${seg(layoutId)}/labels/${seg(labelId)}`).then(() => undefined);
  }
}

/** Data sets, the items in them, and an inspection's methods (functions/src/api/datasets.ts). A data set is named
 *  by its path (projects/{id}/folders/{set}); items by their evidence records. */
export class DataSetsApi {
  constructor(private api: ApiClient) { }

  /** A new data set; its path. */
  add(d: { projectId: string, name: string, note?: string, dataType?: string | null }): Promise<string> {
    return this.api.call<{ path: string }>('POST', '/datasets', d).then(r => r.path);
  }

  /** Name, note, type, conditions, or equipment (register ids). */
  update(path: string, changes: { name?: string, note?: string, dataType?: string, dataSource?: string | null, conditions?: any, equipment?: string[], closeUps?: boolean }): Promise<void> {
    return this.api.call('PATCH', '/datasets', { path, ...changes }).then(() => undefined);
  }

  pair(thermal: string, visual: string): Promise<void> {
    return this.api.call('POST', '/datasets/pair', { thermal, visual }).then(() => undefined);
  }

  /** Remove it with its items (kept as deleted). */
  remove(path: string): Promise<void> { return this.api.call('POST', '/datasets/delete', { path }).then(() => undefined); }

  moveItems(ids: string[], to: string): Promise<void> { return this.api.call('POST', '/items/move', { ids, to }).then(() => undefined); }

  deleteItems(ids: string[]): Promise<void> { return this.api.call('POST', '/items/delete', { ids }).then(() => undefined); }

  /** One data set (by its path). */
  get(path: string): Promise<any> { return this.api.call('GET', `/datasets?path=${encodeURIComponent(path)}`); }

  /** A data set's images (not removed), with their placement on the plant layout and their size. */
  images(path: string): Promise<any[]> {
    return this.api.call<{ images: any[] }>('GET', `/datasets/images?path=${encodeURIComponent(path)}`).then(r => r.images);
  }

  /** The inspection's images (not removed): id, data set, whether their temperatures have been read. */
  inspectionImages(projectId: string): Promise<{ id: string, folderPath: string | null, temperatures: boolean }[]> {
    return this.api.call<{ images: any[] }>('GET', `/inspections/${seg(projectId)}/images`).then(r => r.images);
  }

  /** People who can be mentioned or assigned in the inspection (its members and its organisation's staff). */
  inspectionPeople(projectId: string): Promise<{ uid: string, name: string }[]> {
    return this.api.call<{ people: any[] }>('GET', `/inspections/${seg(projectId)}/people`).then(r => r.people);
  }

  addMethods(projectId: string, methods: string[]): Promise<void> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/methods`, { methods }).then(() => undefined);
  }
}

/** Starting the AI engine (functions/src/api/ai.ts): the server holds the engine's key and checks who may. */
export class AiApi {
  constructor(private api: ApiClient) { }
  /** The inspection's summary made again (annotated images, findings by class, highest severities). */
  summary(projectId: string): Promise<any> { return this.api.call('POST', `/inspections/${seg(projectId)}/summary`, {}); }
  /** A class taken off the inspection: its marks taken off its images. */
  cleanupClass(projectId: string, tagName: string): Promise<{ images: number }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/class-cleanup`, { tagName });
  }

  // ---------- the AI plan, F1 (functions/src/api/ai-engines.ts, ai-catalogue.ts, defect-tracks.ts)
  engines(orgId: string): Promise<{ engines: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/engines`); }
  addEngine(orgId: string, b: any): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/engines`, b); }
  changeEngine(orgId: string, id: string, b: any): Promise<any> { return this.api.call('PATCH', `/orgs/${seg(orgId)}/ai/engines/${seg(id)}`, b); }
  removeEngine(orgId: string, id: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/ai/engines/${seg(id)}`); }
  checkEngine(orgId: string, id: string): Promise<{ ok: boolean, status: number, ms: number, models?: string[], error?: string }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/ai/engines/${seg(id)}/check`, {});
  }
  catalogue(): Promise<{ catalogue: any[] }> { return this.api.call('GET', '/ai/catalogue'); }
  mapping(orgId: string): Promise<{ profiles: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/mapping`); }
  setMapping(orgId: string, profileKey: string, classKey: string, catalogueKey: string | null): Promise<any> {
    return this.api.call('PUT', `/orgs/${seg(orgId)}/ai/mapping`, { profileKey, classKey, catalogueKey });
  }
  consent(orgId: string): Promise<{ sharedTraining: boolean, by: string | null, at: any, history: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/consent`); }
  setConsent(orgId: string, sharedTraining: boolean, acceptTerms?: number | null): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/ai/consent`, { sharedTraining, acceptTerms }); }
  /** Training data (F4a part 2): the families' labels as they stand, and the training sets made. */
  training(orgId: string): Promise<{ families: any[], sets: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/training`); }
  /** Training readiness (every edition): each family's reviewed data against training's minimums and a good pilot's. */
  readiness(orgId: string): Promise<{ families: any[], minimum: any, pilot: any }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/readiness`); }
  /** Learning between training runs: the built-in detector adjusted from the reviews (functions/src/ai-calibration.ts). */
  calibration(orgId: string): Promise<{ on: boolean, families: Record<string, any>, settings: any }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/calibration`); }
  /** The checkers (relearning step 3, functions/src/api/ai-checkers.ts): the families' decisions and the checkers learnt. */
  checkers(orgId: string): Promise<{ families: any[], checkers: any[], minEach: number }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/checkers`); }
  learnChecker(orgId: string, family: string): Promise<{ id: string, version: number, taskId: string }> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/checkers`, { family }); }
  useChecker(orgId: string, id: string, confirm = false): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/ai/checkers/${seg(id)}/use`, { confirm }); }
  /** Fixed test sets per family (relearning step 5, functions/src/api/ai-benchmarks.ts). */
  testSets(orgId: string): Promise<{ families: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/test-sets`); }
  makeTestSet(orgId: string, family: string): Promise<{ version: number, images: number, added: number }> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/test-sets`, { family }); }
  retireChecker(orgId: string, id: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/ai/checkers/${seg(id)}`); }
  setCalibration(orgId: string, calibrate: boolean): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/ai/calibration`, { calibrate }); }
  makeTrainingSet(orgId: string, family: string): Promise<{ id: string, version: number, taskId: string }> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/training-sets`, { family }); }
  trainingSet(orgId: string, id: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/training-sets/${seg(id)}`); }
  setLearning(orgId: string, auto: boolean, minCorrections: number): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/ai/learning`, { auto, minCorrections }); }
  /** Models (F4a part 2b): trained on a training set, with their scores. */
  provenance(orgId: string): Promise<{ models: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/provenance`); }
  models(orgId: string): Promise<{ models: any[], minTrainLabels: number, trainer: boolean }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/models`); }
  trainModel(orgId: string, trainingSetId: string, params?: any): Promise<{ id: string, version: number }> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/models`, { trainingSetId, params }); }
  retireModel(orgId: string, id: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/ai/models/${seg(id)}`); }
  /** Using a model (F4a part 2c): the family's model in use from now on; stopped; compared again; its trial so far. */
  useModel(orgId: string, id: string, confirm = false): Promise<{ ok: boolean, replaced: any }> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/models/${seg(id)}/use`, { confirm }); }
  stopModel(orgId: string, id: string): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/models/${seg(id)}/stop`, {}); }
  modelTrial(orgId: string, id: string): Promise<any> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/models/${seg(id)}/trial`); }
  /** The organisation's models in use and on trial for an inspection's kind of asset. */
  inspectionModels(projectId: string): Promise<{ inUse: any[], trials: any[] }> { return this.api.call('GET', `/inspections/${seg(projectId)}/ai-models`); }
  // ---------- how good each family's AI is (functions/src/api/ai-levels.ts)
  levels(orgId: string): Promise<{ bar: AiBar, families: AiLevel[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/levels`); }
  setLevelBar(orgId: string, bar: AiBar): Promise<{ bar: AiBar }> { return this.api.call('PUT', `/orgs/${seg(orgId)}/ai/levels/bar`, bar); }
  setRunOnUpload(orgId: string, family: string, on: boolean): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/ai/levels/${seg(family)}/run-on-upload`, { on }); }
  /** What maintenance found where findings were, by class, the AI's and people's (functions/src/api/ai-levels.ts). */
  fieldOutcomes(orgId: string): Promise<{ classes: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/field-outcomes`); }
  measureLevel(orgId: string, family: string): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/levels/${seg(family)}/measure`, {}); }
  inspectionLevels(projectId: string): Promise<{ levels: AiLevel[] }> { return this.api.call('GET', `/inspections/${seg(projectId)}/ai-levels`); }
  retireTrainingSet(orgId: string, id: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/ai/training-sets/${seg(id)}`); }
  // ---------- the AI plan, F4a: detection runs (functions/src/api/ai-detect.ts)
  /** The organisation's checker over an inspection's candidates and every module or patch (functions/src/api/ai-checkers.ts). */
  check(projectId: string, imageIds: string[] | null, engineId: string | null = null): Promise<{ taskId: string }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/check`, { imageIds, ...(engineId ? { engineId } : {}) });
  }
  detect(projectId: string, b: { engineId?: string, scope: string, imageId?: string, dataSet?: string, classes?: string[] }): Promise<{ runId: string, taskId: string, images: number, classes: string[], trials?: number, models?: string[] }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/detect`, b);
  }
  // ---------- the AI plan, F3: methods (functions/src/api/ai-methods.ts)
  methods(orgId: string): Promise<{ methods: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/methods`); }
  addMethod(orgId: string, b: any): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/methods`, b); }
  changeMethod(orgId: string, id: string, b: any): Promise<any> { return this.api.call('PATCH', `/orgs/${seg(orgId)}/ai/methods/${seg(id)}`, b); }
  removeMethod(orgId: string, id: string): Promise<any> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/ai/methods/${seg(id)}`); }
  tryMethod(orgId: string, id: string): Promise<{ assets: number, assetsHit: number, hits: number, byYear: Record<string, number>, byAsset: any[], examples: any[], capped: boolean }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/ai/methods/${seg(id)}/try`, {});
  }
  approveMethod(orgId: string, id: string): Promise<{ ok: boolean, analysing: number }> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/methods/${seg(id)}/approve`, {}); }
  retireMethod(orgId: string, id: string): Promise<any> { return this.api.call('POST', `/orgs/${seg(orgId)}/ai/methods/${seg(id)}/retire`, {}); }
  // ---------- the AI plan, F2: progression and its alerts (functions/src/api/progression.ts)
  progression(assetId: string): Promise<{ tracks: any[], spread: any[], settings: any }> { return this.api.call('GET', `/assets/${seg(assetId)}/progression`); }
  assetAlerts(assetId: string, status = ''): Promise<{ alerts: any[] }> { return this.api.call('GET', `/assets/${seg(assetId)}/alerts${status ? `?status=${status}` : ''}`); }
  orgAlerts(orgId: string, status = 'open'): Promise<{ alerts: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/alerts?status=${status}`); }
  decideAlert(id: string, status: string, note?: string): Promise<any> { return this.api.call('PATCH', `/alerts/${seg(id)}`, { status, ...(note !== undefined ? { note } : {}) }); }
  progressionSettings(orgId: string): Promise<{ sigma: number, minSamples: number, growthPct: number }> { return this.api.call('GET', `/orgs/${seg(orgId)}/ai/progression`); }
  setProgressionSettings(orgId: string, b: { sigma: number, minSamples: number, growthPct: number }): Promise<any> { return this.api.call('PUT', `/orgs/${seg(orgId)}/ai/progression`, b); }
  /** The same defect at the asset's earlier inspections, suggested. */
  earlier(findingId: string): Promise<{ candidates: { findingId: string, projectId: string, inspectionDate: string | null, defectClass: string, score: number, why: string[] }[] }> {
    return this.api.call('GET', `/findings/${seg(findingId)}/earlier`);
  }
}

/** The platform API's sections, for a service to keep (Angular 10 has no inject(), so services make one with
 *  their HttpClient). */
/** 3D models' tiling and tile passes (functions/src/api/models.ts). */
export class ModelsApi {
  constructor(private api: ApiClient) { }
  /** A ZIP of a QR code per location label of the model (functions/src/api/drawings.ts qrLabels). */
  qrLabels(id: string): Promise<{ link: string, count: number }> { return this.api.call('POST', `/models/${seg(id)}/qr-labels`); }
  /** A new 3D model of the asset and where to upload its file (uploadUrl when files are off Firebase). */
  create(assetId: string, b: { title?: string, upAxis?: string | null, projectId?: string | null, fileName: string, size: number, resume?: string | null })
    : Promise<{ modelId: string, path: string, signed: boolean, uploadUrl?: string, multipart?: MultipartTarget, stored?: boolean, resumed?: boolean }> { return this.api.call('POST', `/assets/${seg(assetId)}/models`, b); }
  /** Its file is stored: recorded and tiled. */
  sourceStored(modelId: string, engine = 'auto'): Promise<any> { return this.api.call('POST', `/models/${seg(modelId)}/source`, { engine }); }
  startTiling(modelId: string, engine = 'auto', options?: any): Promise<{ jobId: string, queued: number | null }> {
    return this.api.call('POST', `/models/${seg(modelId)}/tiling`, { engine, ...(options ? { options } : {}) });
  }
  engines(): Promise<{ default: string, engines: { id: string, title: string }[] }> { return this.api.call('GET', '/models/tiling-engines'); }
  /** A pass to the asset's models' tiles, for an hour (the tile server needs it). */
  pass(assetId: string): Promise<{ token: string, expiresAt: number, models: string[] }> { return this.api.call('GET', `/assets/${seg(assetId)}/model-pass`); }
  /** A 3D model built from a data set's photos (photogrammetry, functions/src/api/reconstructions.ts): queued. */
  build(projectId: string, b: { dataSet?: string, dataSets?: string[], all?: boolean, title?: string, preset?: string, capture?: string, groundControl?: { fileName: string, text: string, crs?: string | null } })
    : Promise<{ modelId: string, taskId: string, position: number, groundControl?: { points: number, marks: number, photos: number, leftOut: number, onePhotoOnly: string[], crs: string } }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/reconstructions`, b);
  }
  /** A sample of the photos looked at before a build: is a decent model likely? (services/photogrammetry/assess.py) */
  assessBuild(projectId: string, b: { dataSet?: string, dataSets?: string[] })
    : Promise<{ verdict: 'good' | 'doubtful' | 'poor', reasons: string[], plainShare: number, overlapShare: number, features: number, shared: number, photosLookedAt: number, photos: number }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/reconstructions/assess`, b);
  }
  /** A link to one of a built model's outputs: cameras, orthophoto, report, pointCloud. */
  buildFile(modelId: string, name: string): Promise<{ url: string }> { return this.api.call('GET', `/models/${seg(modelId)}/reconstruction/files/${seg(name)}`); }
  /** Where to upload a model's camera file (functions/src/api/model-cameras.ts). */
  cameras(modelId: string, b: { fileName: string, size: number, dataSet?: string | null, software?: string | null, swapP?: boolean, shift?: number[] | null })
    : Promise<{ modelId: string, path: string, signed: boolean, uploadUrl?: string, multipart?: MultipartTarget }> { return this.api.call('POST', `/models/${seg(modelId)}/cameras`, b); }
  /** The camera file is stored: queued to be read. */
  camerasStored(modelId: string): Promise<{ taskId: string, position: number }> { return this.api.call('POST', `/models/${seg(modelId)}/cameras/stored`, {}); }
  /** A link to a model's cameras (cameras.json), imported or built here. */
  camerasFile(modelId: string): Promise<{ url: string }> { return this.api.call('GET', `/models/${seg(modelId)}/cameras/file`); }
  /** The findings marked on its photos, placed on it (functions/src/api/model-findings.ts), in the viewer's frame. */
  findings(modelId: string): Promise<{ status: string | null, placed: any[], notPlaced: number, newer: number, canPlace: boolean, supported: boolean, error: string | null }> {
    return this.api.call('GET', `/models/${seg(modelId)}/findings`);
  }
  /** For Review: the models each of an inspection's findings is placed on. */
  findingsOnModels(projectId: string): Promise<{ onModels: Record<string, { modelId: string, title: string }[]> }> {
    return this.api.call('GET', `/inspections/${seg(projectId)}/findings-on-models`);
  }
  placeFindings(modelId: string): Promise<{ taskId: string }> { return this.api.call('POST', `/models/${seg(modelId)}/findings/place`, {}); }
  /** The turbine as the asset's Details give it: its type, sizes and tower, its 3D model (functions/src/api/turbine-models.ts). */
  turbineOfAsset(assetId: string): Promise<{ type: string | null, sizes: Record<string, number> | null, tower: any,
      model: { id: string, title: string | null, status: string | null, error: string | null } | null, modelsOn: boolean }> {
    return this.api.call('GET', `/assets/${seg(assetId)}/turbine`);
  }
  /** The turbine's facts kept on the asset: its 3D model made from them (or made again when the sizes changed). */
  setTurbineOfAsset(assetId: string, b: { type?: string | null, sizes: Record<string, number>, tower?: { flanges: number[], doorBearing: number | null } }):
      Promise<{ made: 'new' | 'changed' | 'same' | 'kept', modelId: string | null, tilingTask: string | null }> {
    return this.api.call('PUT', `/assets/${seg(assetId)}/turbine`, b);
  }
  /** An offshore turbine's substructure (D7): { foundation, offshore, substructure }. */
  substructure(assetId: string): Promise<{ foundation: string, offshore: boolean, substructure: any }> { return this.api.call('GET', `/assets/${seg(assetId)}/substructure`); }
  /** A jacket's structure (D6): { jacket, members }. */
  jacket(assetId: string): Promise<{ jacket: any, members: string[] }> { return this.api.call('GET', `/assets/${seg(assetId)}/jacket`); }
  /** Its specification changed (sizes, heading, blade A's azimuth, pitch) or the tower's place: made and tiled again. */
  changeTurbine(modelId: string, b: { spec?: Record<string, number>, lat?: number, lon?: number }): Promise<{ modelId: string, tilingTask: string | null }> {
    return this.api.call('PATCH', `/models/${seg(modelId)}/turbine`, b);
  }
  /** A data set's drone photos placed on the turbine: queued. */
  placeTurbinePhotos(modelId: string, b: { dataSet: string, yaw?: number | null, azimuth?: number | null }): Promise<{ taskId: string, existing?: boolean, modelId: string }> {
    return this.api.call('POST', `/models/${seg(modelId)}/turbine/photos`, b);
  }
  /** A photogrammetry model's photos placed on the turbine through its cameras (no GPS needed): queued, on that inspection's visit. */
  /** A photogrammetry model: the turbine model fitted through it, in its frame, to draw over it (404: none fitted). */
  turbineOverlay(modelId: string): Promise<{ visitId: string, title: string, projectId: string | null, positions: string, indices: string, triangles: number }> {
    return this.api.call('GET', `/models/${seg(modelId)}/turbine-overlay`);
  }
  alignTurbine(modelId: string, b: { from: string, yaw?: number | null, azimuth?: number | null }): Promise<{ taskId: string, existing?: boolean, modelId: string }> {
    return this.api.call('POST', `/models/${seg(modelId)}/turbine/align`, b);
  }
  /** The model drawn over a few of the placed photos. */
  turbineChecks(modelId: string): Promise<{ checks: { name: string, part: string, url: string, layer?: string, photo?: string, nudged?: boolean }[], nudges?: number }> {
    return this.api.call('GET', `/models/${seg(modelId)}/turbine/checks`);
  }
  /** An asset's schematics with an inspection's findings, its tags tied to their regions (Tags & data map). */
  schematics(assetId: string, inspection: string | null): Promise<{ schematics: { key: string, title: string, svg: string, regions: any[], links: Record<string, string[]> }[] }> {
    return this.api.call('GET', `/assets/${seg(assetId)}/schematics${inspection ? `?inspection=${encodeURIComponent(inspection)}` : ''}`);
  }
  /** An offshore turbine's substructure described (D7). */
  setSubstructure(assetId: string, body: any): Promise<{ ok: boolean, substructure: any }> { return this.api.call('PUT', `/assets/${seg(assetId)}/substructure`, body); }
  /** A jacket's structure described (D6). */
  setJacket(assetId: string, body: any): Promise<{ ok: boolean, jacket: any, members: string[] }> { return this.api.call('PUT', `/assets/${seg(assetId)}/jacket`, body); }
  /** An inspection's zoom grids (D3): wide shots, where their zoom shots lie, the findings on them. */
  zoomGrids(projectId: string): Promise<{ grids: any[] }> { return this.api.call('GET', `/inspections/${seg(projectId)}/zoom-grids`); }
  /** An inspection's photos not in a grid, 48 at a time, with where they look on a blade. */
  bladePhotos(projectId: string, offset = 0, image?: string): Promise<{ total: number, photos: any[], dataSets: string[] }> {
    return this.api.call('GET', `/inspections/${seg(projectId)}/blade-photos?offset=${offset}${image ? `&image=${encodeURIComponent(image)}` : ''}`);
  }
  /** Where on a blade a photo (or a grid's wide shot) looks, said by a person; {clear: true} takes it off. */
  setBladePlace(imageId: string, body: any): Promise<{ ok: boolean, written: number }> { return this.api.call('PUT', `/images/${seg(imageId)}/blade-place`, body); }
  /** A capture nudged by hand on its check picture (D3): {photo, dx, dy} | {photo, clear: true} | {clearAll: true}. */
  nudgeTurbine(modelId: string, body: any): Promise<{ taskId: string, nudges: number }> {
    return this.api.call('POST', `/models/${seg(modelId)}/turbine/nudge`, body);
  }
}

/** The new platform's other files (functions/src/api/filelinks.ts): links signed after the API checks access. */
export class FilesApi {
  constructor(private api: ApiClient) { }
  link(path: string): Promise<{ signed: boolean, url?: string }> { return this.api.call('POST', '/files/link', { path }); }
  upload(b: { purpose: string, name: string, type: string, size: number, [k: string]: any }): Promise<{ signed: boolean, path?: string, uploadUrl?: string }> {
    return this.api.call('POST', '/files/upload', b);
  }
  newPlantLayout(assetId: string, fileName: string, size: number): Promise<{ layoutId: string, path: string, signed: boolean, uploadUrl?: string, multipart?: MultipartTarget }> {
    return this.api.call('POST', `/assets/${seg(assetId)}/plant-layouts`, { fileName, size });
  }
  layoutSourceStored(layoutId: string): Promise<any> { return this.api.call('POST', `/layouts/${seg(layoutId)}/source`, {}); }
}

/** The signed-in person's own records, other people's profiles, the organisation's clients, sites and settings
 *  (functions/src/api/account.ts). Records come back in wire form (live-api.ts revive turns them back). */
export class AccountApi {
  constructor(private api: ApiClient) { }
  person(id: string): Promise<any> { return this.api.call('GET', `/people/${seg(id)}`); }
  /** What I have to do in an organisation, for Home (functions/src/api/work.ts). */
  work(orgId: string): Promise<{ inspections: any[], toSign: any[], waitingForRole: any[], more: { inspections: number },
    aiToReview?: { count: number, inspections: any[] }, recent?: any[] }> {
    return this.api.call('GET', `/me/work?org=${encodeURIComponent(orgId)}`);
  }
  /** One's own sign-in account, kept by Keycloak (functions/src/api/my-account.ts). */
  myAccount(): Promise<any> { return this.api.call('GET', '/me/account'); }
  setMyNames(firstName: string, lastName: string): Promise<any> { return this.api.call('PATCH', '/me/account', { firstName, lastName }); }
  changePassword(current: string, next: string, otp?: string): Promise<any> { return this.api.call('POST', '/me/password', { current, next, ...(otp ? { otp } : {}) }); }
  removeSecondStep(id: string): Promise<any> { return this.api.call('DELETE', `/me/second-steps/${seg(id)}`); }
  endSession(id: string): Promise<any> { return this.api.call('DELETE', `/me/sessions/${seg(id)}`); }
  endOtherSessions(): Promise<{ ended: number }> { return this.api.call('POST', '/me/sessions/others', {}); }
  /** The installation's support contact (the help menu). */
  /** The organisations one works for, and which is home (functions/src/api/my-account.ts); work in another. */
  /** Report a problem (functions/src/api/problems.ts): emailed to the support contact, kept for operators. */
  reportProblem(b: { what: string, page?: string, errors?: any[], userAgent?: string, orgId?: string | null }): Promise<{ id: string, sentTo: string | null }> {
    return this.api.call('POST', '/problems', b);
  }
  /** The product, its version and edition (functions/src/version.ts): no sign-in. */
  version(): Promise<{ name: string, version: string, edition: string, by: string, site: string, sourceUrl: string | null, licence: string | null }> { return this.api.call('GET', '/version'); }
  myOrganisations(): Promise<{ organisations: { id: string, name: string, sample: boolean, home: boolean }[] }> { return this.api.call('GET', '/me/organisations'); }
  setHome(orgId: string): Promise<any> { return this.api.call('PUT', '/me/home', { orgId }); }
  /** What each feature needs on this installation, for the organisation in use (functions/src/features.ts). */
  features(orgId: string | null = null): Promise<any> { return this.api.call('GET', `/features${orgId ? '?org=' + encodeURIComponent(orgId) : ''}`); }
  /** One's own data, as a file (GET /v1/me/export; functions/src/api/erasure.ts). */
  myData(): Promise<any> { return this.api.call('GET', '/me/export'); }
  support(orgId: string | null = null): Promise<{ email: string | null, name: string | null, url: string | null, set: boolean, from?: string, orgName?: string | null }> {
    return this.api.call('GET', `/support${orgId ? '?org=' + encodeURIComponent(orgId) : ''}`);
  }
  /** The first tour seen or skipped: not shown by itself again. */
  tourSeen(): Promise<any> { return this.api.call('POST', '/me/tour', {}); }
  people(ids: string[]): Promise<any[]> { return this.api.call<{ people: any[] }>('POST', '/people', { ids }).then(r => r.people); }
  ensureProfile(): Promise<{ created: boolean }> { return this.api.call('POST', '/me/profile', {}); }
  /** After signing in through a company's sign-in: joins its organisation (no role yet) (functions/src/api/sso.ts). */
  ssoJoin(): Promise<{ joined: { orgId: string, name: string }[] }> { return this.api.call('POST', '/me/sso-join', {}); }
  /** The MFA policy and session limits that apply to me (functions/src/api/security.ts). */
  session(): Promise<any> { return this.api.call('GET', '/me/session'); }
  /** Organisations where one is a member with no role yet. */
  waiting(): Promise<{ waiting: { orgId: string, name: string, since: any, viaCompanySignIn: boolean }[] }> { return this.api.call('GET', '/me/waiting'); }
  updateMe(changes: any): Promise<void> { return this.api.call('PATCH', '/me', toWire(changes)).then(() => undefined); }
  industry(industry: string, op: 'add' | 'only' | 'remove'): Promise<void> { return this.api.call('POST', '/me/industries', { industry, op }).then(() => undefined); }
  readNotification(id: string): Promise<void> { return this.api.call('POST', `/notifications/${seg(id)}/read`, {}).then(() => undefined); }
  deleteNotification(id: string): Promise<void> { return this.api.call('DELETE', `/notifications/${seg(id)}`).then(() => undefined); }
  saveClient(id: string | null, client: any): Promise<string> {
    return this.api.call<{ id: string }>(id ? 'PATCH' : 'POST', id ? `/clients/${seg(id)}` : '/clients', client).then(r => r.id);
  }
  /** Only an empty one (functions/src/api/account.ts): refused with what is still in it. */
  deleteClient(id: string): Promise<void> { return this.api.call('DELETE', `/clients/${seg(id)}`).then(() => undefined); }
  deleteSite(id: string): Promise<void> { return this.api.call('DELETE', `/sites/${seg(id)}`).then(() => undefined); }
  saveSite(id: string | null, site: any): Promise<string> {
    return this.api.call<{ id: string }>(id ? 'PATCH' : 'POST', id ? `/sites/${seg(id)}` : '/sites', site).then(r => r.id);
  }
  updateOrg(orgId: string, changes: any): Promise<void> { return this.api.call('PATCH', `/orgs/${seg(orgId)}`, changes).then(() => undefined); }
}

/** Assets, their tags, and tags placed on drawings and models (functions/src/api/assets.ts). */
export class AssetsApi {
  constructor(private api: ApiClient) { }
  create(fields: any): Promise<{ id: string }> { return this.api.call('POST', '/assets', toWire(fields)); }
  update(id: string, changes: any): Promise<void> { return this.api.call('PATCH', `/assets/${seg(id)}`, toWire(changes)).then(() => undefined); }
  saveTag(assetId: string, id: string | null, tag: any): Promise<string> {
    return this.api.call<{ id: string }>(id ? 'PATCH' : 'POST', id ? `/tags/${seg(id)}` : `/assets/${seg(assetId)}/tags`, tag).then(r => r.id);
  }
  tagsFromProfile(assetId: string, profile: { key: string, version: any, components: any[] }): Promise<number> {
    return this.api.call<{ added: number }>('POST', `/assets/${seg(assetId)}/tags/from-profile`, { profile }).then(r => r.added);
  }
  placeLabel(on: 'drawings' | 'models', id: string, label: any): Promise<string> {
    return this.api.call<{ id: string }>('POST', `/${on}/${seg(id)}/labels`, label).then(r => r.id);
  }
  removeLabel(on: 'drawings' | 'models', id: string, labelId: string): Promise<void> {
    return this.api.call('DELETE', `/${on}/${seg(id)}/labels/${seg(labelId)}`).then(() => undefined);
  }
  updateDrawing(id: string, changes: { labelsFile?: any, levels?: any, title?: string, panelLayers?: any }): Promise<void> {
    return this.api.call('PATCH', `/drawings/${seg(id)}`, toWire(changes)).then(() => undefined);
  }
  updateModel(id: string, changes: { projectId?: string | null, upAxis?: string | null, title?: string }): Promise<void> {
    return this.api.call('PATCH', `/models/${seg(id)}`, changes).then(() => undefined);
  }
}

/** Inspections, their team and their documents (functions/src/api/inspections.ts). */
export class InspectionsApi {
  constructor(private api: ApiClient) { }
  create(assetId: string, b: any): Promise<{ id: string }> { return this.api.call('POST', `/assets/${seg(assetId)}/inspections`, toWire(b)); }
  update(id: string, changes: any): Promise<void> { return this.api.call('PATCH', `/inspections/${seg(id)}`, toWire(changes)).then(() => undefined); }
  /** Bring it the previous inspection's data sets and classes. */
  copySetup(id: string, from: string, folders: boolean, classes: boolean): Promise<{ folders: number, classes: number }> {
    return this.api.call('POST', `/inspections/${seg(id)}/copy-from`, { from, folders, classes });
  }
  setPerson(id: string, uid: string, b: { role: string, readonly?: boolean, dailyReport?: boolean }): Promise<void> {
    return this.api.call('PUT', `/inspections/${seg(id)}/people/${seg(uid)}`, b).then(() => undefined);
  }
  removePerson(id: string, uid: string): Promise<void> { return this.api.call('DELETE', `/inspections/${seg(id)}/people/${seg(uid)}`).then(() => undefined); }
  handOver(id: string, uid: string): Promise<void> { return this.api.call('POST', `/inspections/${seg(id)}/owner`, { uid }).then(() => undefined); }
  invite(id: string, b: { email: string, role: string, readonly?: boolean, dailyReport?: boolean })
    : Promise<{ status: 'added' | 'invited', userId?: string, inviteId?: string }> { return this.api.call('POST', `/inspections/${seg(id)}/invites`, b); }
  updateInvite(inviteId: string, b: { role?: string, readonly?: boolean, dailyReport?: boolean }): Promise<void> {
    return this.api.call('PATCH', `/inspection-invites/${seg(inviteId)}`, b).then(() => undefined);
  }
  removeInvite(inviteId: string): Promise<void> { return this.api.call('DELETE', `/inspection-invites/${seg(inviteId)}`).then(() => undefined); }
  addDocument(id: string, b: { url: string, fileName: string, documentName?: string, isCertificate?: boolean }): Promise<{ id: string }> {
    return this.api.call('POST', `/inspections/${seg(id)}/documents`, b);
  }
  removeDocument(id: string, docId: string): Promise<void> { return this.api.call('DELETE', `/inspections/${seg(id)}/documents/${seg(docId)}`).then(() => undefined); }
  /** Its defect classes (functions/src/api/classes.ts): only the fields given change. */
  addClass(id: string, cls: any): Promise<{ id: string }> { return this.api.call('POST', `/inspections/${seg(id)}/classes`, toWire(cls)); }
  updateClass(id: string, classId: string, changes: any): Promise<void> {
    return this.api.call('PATCH', `/inspections/${seg(id)}/classes/${seg(classId)}`, toWire(changes)).then(() => undefined);
  }
  removeClass(id: string, classId: string): Promise<void> { return this.api.call('DELETE', `/inspections/${seg(id)}/classes/${seg(classId)}`).then(() => undefined); }
}

/** Daily reports, the inspection's daily report templates and the organisation's library (functions/src/api/dailyreports.ts). */
/** A daily report's recipients, sending it, removing a draft (functions/src/api/dailyreports.ts, daily-html.ts). */
export class DailyReportsApi {
  constructor(private api: ApiClient) { }
  /** Email it to the people it names, its team copied. */
  email(projectId: string, id: string): Promise<any> { return this.api.call('POST', `/inspections/${seg(projectId)}/daily-reports/${seg(id)}/email`, {}); }
  /** Who it is sent to: { project_member_ids?, non_member_emails? }. */
  update(projectId: string, id: string, changes: any): Promise<void> {
    return this.api.call('PATCH', `/inspections/${seg(projectId)}/daily-reports/${seg(id)}`, toWire(changes)).then(() => undefined);
  }
  remove(projectId: string, id: string): Promise<void> { return this.api.call('DELETE', `/inspections/${seg(projectId)}/daily-reports/${seg(id)}`).then(() => undefined); }
}

/** Report templates as HTML (functions/src/api/templates.ts; the reports plan): the placeholders, the starters, and
 *  a template made into a report (made-up data, or an inspection's) as HTML or a PDF. */
/** Industry packs (functions/src/api/packs.ts). */
export class PacksApi {
  constructor(private api: ApiClient) { }
  list(): Promise<any[]> { return this.api.call('GET', '/packs'); }
  ofOrg(orgId: string): Promise<{ packs: string[], mayChange: boolean, modules?: any[], classModules?: Record<string, { on: string[], own: boolean, pack: string[] }> }> { return this.api.call('GET', `/orgs/${seg(orgId)}/packs`); }
  set(orgId: string, packs: string[]): Promise<{ packs: string[], industryPresets: string[] }> { return this.api.call('PUT', `/orgs/${seg(orgId)}/packs`, { packs }); }
  /** The modules one of the organisation's asset classes has switched on (null: its pack's again) (packs P5). */
  setModules(orgId: string, assetClass: string, modules: string[] | null): Promise<{ assetClass: string, modules: string[], own: boolean }> {
    return this.api.call('PUT', `/orgs/${seg(orgId)}/modules`, { assetClass, modules });
  }
  /** The organisation's own additions on top of its packs (P7), the whole set (administrators). */
  setAdditions(orgId: string, additions: any): Promise<{ additions: any }> { return this.api.call('PUT', `/orgs/${seg(orgId)}/pack-additions`, additions); }
  /** The modules an asset has switched on. */
  ofAsset(assetId: string): Promise<{ assetClass: string, modules: string[] }> { return this.api.call('GET', `/assets/${seg(assetId)}/modules`); }
}

/** Client brand kits and who runs the installation (functions/src/api/brand-kits.ts; the reports plan, R7). */
export class BrandKitsApi {
  constructor(private api: ApiClient) { }
  list(orgId: string): Promise<{ own: any, clients: any[], mayChange: boolean, hostedBy: string }> { return this.api.call('GET', `/orgs/${seg(orgId)}/brand-kits`); }
  save(orgId: string, key: string, b: { name?: string, colours?: any, fonts?: any }): Promise<{ id: string }> { return this.api.call('PUT', `/orgs/${seg(orgId)}/brand-kits/${seg(key)}`, b); }
  logo(orgId: string, key: string, file: Blob, name: string): Promise<{ path: string }> {
    return this.api.callRaw('POST', `/orgs/${seg(orgId)}/brand-kits/${seg(key)}/logo?name=${encodeURIComponent(name)}`, file);
  }
  logoLink(orgId: string, key: string): Promise<{ url: string }> { return this.api.call('GET', `/orgs/${seg(orgId)}/brand-kits/${seg(key)}/logo-link`); }
  remove(orgId: string, key: string): Promise<void> { return this.api.call('DELETE', `/orgs/${seg(orgId)}/brand-kits/${seg(key)}`).then(() => undefined); }
  hosting(): Promise<{ hostedBy: string }> { return this.api.call('GET', '/installation/hosting'); }
  setHosting(hostedBy: string): Promise<{ hostedBy: string }> { return this.api.call('PUT', '/operator/hosting', { hostedBy }); }
}

export class TemplatesApi {
  constructor(private api: ApiClient) { }
  /** The engine's catalogue; with orgId, the organisation's own measurements among the finding fields (packs P7). */
  catalogue(orgId?: string): Promise<any> { return this.api.call('GET', `/templates/catalogue${orgId ? '?orgId=' + encodeURIComponent(orgId) : ''}`); }
  starters(): Promise<{ key: string, basedOn: string, title: string, description: string, template: any }[]> { return this.api.call('GET', '/templates/starters'); }
  render(b: { template?: any, starter?: string, templateId?: string, which?: 'draft' | 'published', inspectionId?: string, orgId?: string, kind?: string, dailyReportId?: string, withValues?: boolean, format: 'html' | 'pdf' | 'check' }):
    Promise<{ html?: string, pdf?: string, pages?: number, warnings: string[], used?: any }> {
    return this.api.call('POST', '/templates/render', b);
  }
  /** A template from a Word file (R7c): a Word template with placeholders, or a finished report. */
  importWord(orgId: string, file: Blob, name: string): Promise<{ id: string, notes: string[], placeholders: { known: string[], unknown: string[] }, blocks: number }> {
    return this.api.callRaw('POST', `/orgs/${seg(orgId)}/templates/import-word?name=${encodeURIComponent(name)}`, file);
  }
  // the library (functions/src/api/template-library.ts)
  list(orgId: string, retired = false): Promise<any[]> { return this.api.call('GET', `/orgs/${seg(orgId)}/templates${retired ? '?retired=1' : ''}`); }
  create(orgId: string, b: { starter?: string, copyOf?: string, template?: any, wizard?: any, title?: string }): Promise<{ id: string }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/templates`, b);
  }
  get(id: string): Promise<any> { return this.api.call('GET', `/templates/${seg(id)}`); }
  save(id: string, template: any): Promise<void> { return this.api.call('PUT', `/templates/${seg(id)}`, { template }).then(() => undefined); }
  remove(id: string): Promise<void> { return this.api.call('DELETE', `/templates/${seg(id)}`).then(() => undefined); }
  publish(id: string, note = ''): Promise<{ version: number, changed: boolean }> { return this.api.call('POST', `/templates/${seg(id)}/publish`, { note }); }
  versions(id: string): Promise<any[]> { return this.api.call('GET', `/templates/${seg(id)}/versions`); }
  retire(id: string, retired: boolean): Promise<{ status: string }> { return this.api.call('POST', `/templates/${seg(id)}/retire`, { retired }); }
  setApplies(id: string, applies: any): Promise<any> { return this.api.call('PUT', `/templates/${seg(id)}/applies`, applies); }
  siteVersion(siteId: string, parentId: string): Promise<{ id: string }> { return this.api.call('POST', `/sites/${seg(siteId)}/templates`, { parentId }); }
  addImage(id: string, file: Blob, name: string): Promise<{ path: string }> {
    return this.api.callRaw('POST', `/templates/${seg(id)}/images?name=${encodeURIComponent(name)}`, file);
  }
  imageLink(id: string, path: string): Promise<{ url: string }> { return this.api.call('GET', `/templates/${seg(id)}/image-link?path=${encodeURIComponent(path)}`); }
  chooseWithBody(projectId: string, parentId: string, body: any[]): Promise<{ id: string }> {
    return this.api.call('PUT', `/inspections/${seg(projectId)}/template`, { parentId, body });
  }
  forInspection(projectId: string, kind = 'inspection'): Promise<any> { return this.api.call('GET', `/inspections/${seg(projectId)}/template?kind=${seg(kind)}`); }
  chooseForInspection(projectId: string, parentId: string): Promise<{ id: string }> { return this.api.call('PUT', `/inspections/${seg(projectId)}/template`, { parentId }); }
  backToApplied(projectId: string, kind = 'inspection'): Promise<void> { return this.api.call('DELETE', `/inspections/${seg(projectId)}/template?kind=${seg(kind)}`).then(() => undefined); }
}

/** Formal reports from HTML templates (functions/src/api/html-reports.ts; the reports plan, R4): made, their wording
 *  edited, locked for review, reviewed and approved (POST /reports/:id/reviewed), sealed and issued; verified without
 *  signing in. */
/** Standard blocks of content (functions/src/api/content-blocks.ts): kept as templates of kind 'block' (edited,
 *  published and retired with TemplatesApi). */
export class ContentBlocksApi {
  constructor(private api: ApiClient) { }
  list(orgId: string, q: { siteId?: string, assetId?: string, retired?: boolean } = {}): Promise<{ blocks: any[], categories: string[] }> {
    const p = new URLSearchParams();
    if (q.siteId) { p.set('siteId', q.siteId); }
    if (q.assetId) { p.set('assetId', q.assetId); }
    if (q.retired) { p.set('retired', '1'); }
    const qs = p.toString();
    return this.api.call('GET', `/orgs/${seg(orgId)}/content-blocks${qs ? '?' + qs : ''}`);
  }
  create(orgId: string, b: { level: string, siteId?: string, assetId?: string, title: string, key?: string, category?: string, description?: string,
                             references?: string, copyOf?: string }): Promise<{ id: string, key: string }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/content-blocks`, b);
  }
  details(id: string, b: any): Promise<void> { return this.api.call('PUT', `/content-blocks/${seg(id)}/details`, b).then(() => undefined); }
  forInspection(projectId: string): Promise<{ blocks: any[] }> { return this.api.call('GET', `/inspections/${seg(projectId)}/content-blocks`); }
}

/** An inspection's findings as a table for a spreadsheet (functions/src/api/findings-export.ts). */
/** An asset's lifecycle events and schedule, and the organisation's schedule intervals (functions/src/api/lifecycle.ts). */
export class LifecycleApi {
  constructor(private api: ApiClient) { }
  events(assetId: string): Promise<{ events: any[] }> { return this.api.call('GET', `/assets/${seg(assetId)}/events`); }
  addEvent(assetId: string, e: any): Promise<{ id: string }> { return this.api.call('POST', `/assets/${seg(assetId)}/events`, e); }
  updateEvent(id: string, e: any): Promise<{ id: string }> { return this.api.call('PATCH', `/events/${seg(id)}`, e); }
  removeEvent(id: string): Promise<any> { return this.api.call('DELETE', `/events/${seg(id)}`); }
  schedule(assetId: string): Promise<{ items: any[], nextDue: string | null }> { return this.api.call('GET', `/assets/${seg(assetId)}/schedule`); }
  setSchedule(assetId: string, months: Record<string, number | null>): Promise<{ items: any[], nextDue: string | null }> {
    return this.api.call('PUT', `/assets/${seg(assetId)}/schedule`, months);
  }
  orgSchedules(orgId: string): Promise<{ classes: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/schedules`); }
  setOrgSchedule(orgId: string, assetClass: string, months: Record<string, number | null>): Promise<any> {
    return this.api.call('PUT', `/orgs/${seg(orgId)}/schedules`, { assetClass, months });
  }
  /** The asset's condition measurements, its class's limits, its tags' own (functions/src/limits.ts). */
  limits(assetId: string): Promise<{ measurements: any[], limits: Record<string, any>, tags: { id: string, limits: any, nominals: any }[] }> {
    return this.api.call('GET', `/assets/${seg(assetId)}/limits`);
  }
  setTagLimits(tagId: string, b: { limits?: Record<string, any>, nominals?: Record<string, number | null> }): Promise<any> {
    return this.api.call('PUT', `/tags/${seg(tagId)}/limits`, b);
  }
  orgLimits(orgId: string): Promise<{ classes: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/limits`); }
  /** Which of the asset's inspections the caller may project from: on its working team, or approved (B4). */
  projectionAccess(assetId: string): Promise<{ inspections: { id: string, date: string | null, working: boolean, approved: boolean }[] }> {
    return this.api.call('GET', `/assets/${seg(assetId)}/projection-access`);
  }
  setOrgLimits(orgId: string, assetClass: string, limits: Record<string, any>): Promise<any> {
    return this.api.call('PUT', `/orgs/${seg(orgId)}/limits`, { assetClass, limits });
  }
}

/** One's work in the server's queue (functions/src/work/queue.ts). */
export interface ServerTask {
  id: string; type: string; title: string; status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; cls: string;
  projectId: string | null; assetId: string | null; subject: string | null; position: number; estimateMs: number | null; overdue?: boolean;
  progress: { text?: string, pct?: number | null } | null; result: any; error: string | null;
  queuedMs: number; startedMs: number | null; finishedMs: number | null; cancelling: boolean; attempts: number;
}

/** UT thickness readings per CML and their assessment (functions/src/api/thickness.ts; functions/src/thickness.ts). */
/** Admin › Standards values: where the values judging findings come from (functions/src/api/standards-values.ts). */
export class StandardsValuesApi {
  constructor(private api: ApiClient) { }
  of(orgId: string): Promise<{ thermal: any[], templates: any[], thickness: any, documentLimits?: any[] }> { return this.api.call('GET', `/orgs/${seg(orgId)}/standards-values`); }
}

/** The standards assistant's documents (functions/src/api/standard-documents.ts). */
export class StandardDocumentsApi {
  constructor(private api: ApiClient) { }
  list(orgId: string): Promise<{ documents: any[], declarations: Record<string, string[]>, declarationVersion: number, publishedOffered: boolean, maxMB: number }> {
    return this.api.call('GET', `/orgs/${seg(orgId)}/standard-documents`);
  }
  create(orgId: string, b: { title: string, code?: string, edition?: string, kind: string, publisher?: string, clientName?: string,
                             declaration: { version: number, ticked: boolean[] } }): Promise<any> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/standard-documents`, b);
  }
  upload(id: string, file: Blob, name: string): Promise<any> { return this.api.callRaw('PUT', `/standard-documents/${seg(id)}/file?name=${encodeURIComponent(name)}`, file); }
  read(id: string): Promise<any> { return this.api.call('POST', `/standard-documents/${seg(id)}/read`); }
  get(id: string): Promise<{ document: any, sections: any[] | null }> { return this.api.call('GET', `/standard-documents/${seg(id)}`); }
  fileLink(id: string): Promise<{ url: string, fileName: string }> { return this.api.call('GET', `/standard-documents/${seg(id)}/file-link`); }
  remove(id: string): Promise<any> { return this.api.call('DELETE', `/standard-documents/${seg(id)}`); }
  /** Step S2: what the document proposes for one of the organisation's profiles (in the background). */
  propose(id: string, profileKey: string): Promise<any> { return this.api.call('POST', `/standard-documents/${seg(id)}/propose`, { profileKey }); }
  proposal(id: string): Promise<{ proposal: any, profile: { key: string, title: string, version: number } | null, document: any }> {
    return this.api.call('GET', `/standard-documents/${seg(id)}/proposal`);
  }
  apply(id: string, profileVersion: number, decisions: Record<string, { decision: string, name?: string, unit?: string | null }>):
    Promise<{ version: number, changes: string[], measurementsAdded: number, notes: string[], template: { id: string, title: string } | null }> {
    return this.api.call('POST', `/standard-documents/${seg(id)}/apply`, { profileVersion, decisions });
  }
}

/** Report import: old inspection reports read into readings and findings (functions/src/api/report-imports.ts). */
export class ReportImportsApi {
  constructor(private api: ApiClient) { }
  list(assetId: string): Promise<{ imports: any[], maxMB: number }> { return this.api.call('GET', `/assets/${seg(assetId)}/report-imports`); }
  create(assetId: string, kind: 'thickness' | 'findings'): Promise<any> { return this.api.call('POST', `/assets/${seg(assetId)}/report-imports`, { kind }); }
  upload(id: string, file: Blob, name: string): Promise<any> { return this.api.callRaw('PUT', `/report-imports/${seg(id)}/file?name=${encodeURIComponent(name)}`, file); }
  get(id: string): Promise<{ import: any, result: any | null, fileUrl: string | null }> { return this.api.call('GET', `/report-imports/${seg(id)}`); }
  read(id: string): Promise<any> { return this.api.call('POST', `/report-imports/${seg(id)}/read`); }
  save(id: string, b: { projectId: string, readings?: any[], findings?: any[], texts?: { page: number | null, photo?: number | null, kind: string, text: string }[] }): Promise<any> { return this.api.call('POST', `/report-imports/${seg(id)}/save`, b); }
  remove(id: string): Promise<any> { return this.api.call('DELETE', `/report-imports/${seg(id)}`); }
  /** Found items taken out before saving (their places in the list). */
  removeItems(id: string, b: { findings?: number[], readings?: number[] }): Promise<{ findings: number, readings: number }> {
    return this.api.call('POST', `/report-imports/${seg(id)}/remove-items`, b);
  }
  /** The text inside a box drawn on a page. */
  region(id: string, page: number, box: number[]): Promise<{ text: string }> { return this.api.call('POST', `/report-imports/${seg(id)}/region`, { page, box }); }
  /** A finding added by hand (on a photograph, or a box on the page). */
  addItem(id: string, b: any): Promise<{ finding: any, index: number }> { return this.api.call('POST', `/report-imports/${seg(id)}/add-item`, b); }
  /** The language model asked again about some pages, with a hint. */
  lookAgain(id: string, pages: number[], hint: string): Promise<{ found: any[], model: string }> { return this.api.call('POST', `/report-imports/${seg(id)}/look-again`, { pages, hint }); }
  /** The saved findings still to review marked reviewed. */
  reviewed(id: string): Promise<{ reviewed: number, of: number }> { return this.api.call('POST', `/report-imports/${seg(id)}/reviewed`); }
  /** The same defects at later visits, suggested. */
  later(id: string): Promise<{ suggestions: any[] }> { return this.api.call('GET', `/report-imports/${seg(id)}/later`); }
}

export class ThicknessApi {
  constructor(private api: ApiClient) { }
  ofAsset(assetId: string): Promise<any> { return this.api.call('GET', `/assets/${seg(assetId)}/thickness`); }
  ofInspection(projectId: string): Promise<any> { return this.api.call('GET', `/inspections/${seg(projectId)}/thickness`); }
  /** rows: [{ cml, readings (points), component?, nominal?, tmin?, note? }] */
  saveReadings(projectId: string, rows: any[]): Promise<{ readings: number, cmlsMade: number, componentsMade: number }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/thickness/readings`, { rows });
  }
  /** How each row would be matched to the asset's tags (by name, by code, picked, or a new CML); nothing saved. */
  matchReadings(projectId: string, rows: any[]): Promise<{ rows: { cml: string, tagId: string | null, tagName: string | null, by: string, componentTagId: string | null, componentNew: boolean }[] }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/thickness/readings`, { rows, dryRun: true });
  }
  removeReading(projectId: string, tagId: string, method = 'UT'): Promise<any> {
    return this.api.call('DELETE', `/inspections/${seg(projectId)}/thickness/readings/${seg(tagId)}${method && method !== 'UT' ? '?method=' + encodeURIComponent(method) : ''}`);
  }
  rules(orgId: string): Promise<{ rules: any, own: boolean }> { return this.api.call('GET', `/orgs/${seg(orgId)}/thickness-rules`); }
  setRules(orgId: string, rules: any): Promise<{ rules: any, own: boolean }> { return this.api.call('PUT', `/orgs/${seg(orgId)}/thickness-rules`, rules); }
}

export class TasksApi {
  constructor(private api: ApiClient) { }
  list(): Promise<{ tasks: ServerTask[] }> { return this.api.call('GET', '/tasks'); }
  cancel(id: string): Promise<ServerTask> { return this.api.call('POST', `/tasks/${seg(id)}/cancel`, {}); }
  retry(id: string): Promise<{ taskId: string, queued: boolean, position: number }> { return this.api.call('POST', `/tasks/${seg(id)}/retry`, {}); }
  move(id: string, to: 'up' | 'down' | 'first' | 'last'): Promise<{ tasks: ServerTask[] }> { return this.api.call('POST', `/tasks/${seg(id)}/move`, { to }); }
}

export class FindingsExportApi {
  constructor(private api: ApiClient) { }
  columns(projectId: string): Promise<{ columns: { key: string, label: string, group: string, type: string }[], count: number, blind: boolean }> {
    return this.api.call('GET', `/inspections/${seg(projectId)}/findings-export/columns`);
  }
  rows(projectId: string, columns: string[], filter: any = {}): Promise<{ name: string, columns: { key: string, label: string, type: string }[], rows: any[][] }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/findings-export`, { columns, filter });
  }
}

/** Daily reports on the report engine (functions/src/api/daily-html.ts). */
export class DailyApi {
  constructor(private api: ApiClient) { }
  overview(projectId: string): Promise<any> { return this.api.call('GET', `/inspections/${seg(projectId)}/daily`); }
  create(projectId: string, b: { date?: string, copyCrew?: boolean } = {}): Promise<{ id: string, number: number }> { return this.api.call('POST', `/inspections/${seg(projectId)}/daily`, b); }
  get(projectId: string, id: string): Promise<any> { return this.api.call('GET', `/inspections/${seg(projectId)}/daily/${seg(id)}`); }
  save(projectId: string, id: string, b: any): Promise<void> { return this.api.call('PUT', `/inspections/${seg(projectId)}/daily/${seg(id)}`, b).then(() => undefined); }
  preview(projectId: string, id: string, format: 'html' | 'pdf' = 'pdf'): Promise<{ pdf?: string, html?: string, pages?: number, warnings?: string[] }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/daily/${seg(id)}/preview`, { format });
  }
  step(projectId: string, id: string, step: 'submit' | 'review' | 'approve' | 'send-back', b: any = {}): Promise<any> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/daily/${seg(id)}/${step}`, b);
  }
  remove(projectId: string, id: string): Promise<void> { return this.api.call('DELETE', `/inspections/${seg(projectId)}/daily-reports/${seg(id)}`).then(() => undefined); }
}

export class HtmlReportsApi {
  constructor(private api: ApiClient) { }
  make(projectId: string, b: { name?: string, templateId?: string } = {}): Promise<{ id: string }> { return this.api.call('POST', `/inspections/${seg(projectId)}/html-reports`, b); }
  /** The inspection's report cover details (functions/src/api/report-cover.ts): the newest, and whether the caller may change them. */
  cover(projectId: string): Promise<{ cover: any | null, mayEdit: boolean }> { return this.api.call('GET', `/inspections/${seg(projectId)}/initials`); }
  /** Saved: a change to the cover there is (id), else a new one. */
  saveCover(projectId: string, id: string | null, fields: any): Promise<{ id: string }> {
    return id ? this.api.call('PATCH', `/inspections/${seg(projectId)}/initials/${seg(id)}`, toWire(fields))
              : this.api.call('POST', `/inspections/${seg(projectId)}/initials`, toWire(fields));
  }
  list(projectId: string): Promise<any[]> { return this.api.call('GET', `/inspections/${seg(projectId)}/html-reports`); }
  get(id: string): Promise<any> { return this.api.call('GET', `/html-reports/${seg(id)}`); }
  saveTexts(id: string, texts: Record<string, string | null>): Promise<{ edited: number }> { return this.api.call('PUT', `/html-reports/${seg(id)}/texts`, { texts }); }
  saveDetails(id: string, b: { name?: string, distribution?: any[] }): Promise<void> { return this.api.call('PUT', `/html-reports/${seg(id)}/details`, b).then(() => undefined); }
  arrange(id: string, body: any[]): Promise<void> { return this.api.call('PUT', `/html-reports/${seg(id)}/arrangement`, { body }).then(() => undefined); }
  useLatest(id: string): Promise<any> { return this.api.call('POST', `/html-reports/${seg(id)}/template-latest`, {}); }
  lock(id: string, lock: boolean): Promise<{ locked: boolean, sealed?: any }> { return this.api.call('POST', `/html-reports/${seg(id)}/lock`, { lock }); }
  pdf(id: string, which: 'draft' | 'final'): Promise<{ pdf: string, pages?: number, warnings?: string[], advice?: string[], hash?: string, superseded?: boolean, name?: string }> {
    return this.api.call('GET', `/html-reports/${seg(id)}/pdf?which=${which}`);
  }
  issueAgain(id: string): Promise<void> { return this.api.call('POST', `/html-reports/${seg(id)}/issue`, {}).then(() => undefined); }
  remove(id: string): Promise<void> { return this.api.call('DELETE', `/html-reports/${seg(id)}`).then(() => undefined); }
  sign(id: string, type: 'reviewer' | 'approver'): Promise<any> { return this.api.call('POST', `/reports/${seg(id)}/reviewed`, { type }); }
  verify(code: string): Promise<any> { return this.api.call('GET', `/verify/${seg(code)}`); }
}

/** Reference drawings and the images linked to labels (functions/src/api/drawings.ts). */
export class DrawingsApi {
  constructor(private api: ApiClient) { }
  /** A ZIP of a QR code per location label of the drawing (functions/src/api/drawings.ts qrLabels). */
  qrLabels(id: string): Promise<{ link: string, count: number }> { return this.api.call('POST', `/drawings/${seg(id)}/qr-labels`); }
  add(assetId: string, b: { fileName: string, fileUrl: string, isDXFFile?: boolean, isKMLFile?: boolean, isShapeFile?: boolean }): Promise<{ id: string }> {
    return this.api.call('POST', `/assets/${seg(assetId)}/drawings`, b);
  }
  addScreen(id: string, fileUrl: string): Promise<void> { return this.api.call('POST', `/drawings/${seg(id)}/screens`, { fileUrl }).then(() => undefined); }
  setScreens(id: string, screens: any[]): Promise<void> { return this.api.call('PUT', `/drawings/${seg(id)}/screens`, { screens }).then(() => undefined); }
  manualLinking(id: string): Promise<void> { return this.api.call('POST', `/drawings/${seg(id)}/manual-linking`, {}).then(() => undefined); }
  putLabels(id: string, labels: any[], replace = false): Promise<{ ids: string[] }> { return this.api.call('PUT', `/drawings/${seg(id)}/labels`, { labels, replace }); }
  link(b: { assetId: string, modelId: string, projectId: string, mode: 'add' | 'set' | 'ensure', labelId?: string, type?: string, images?: string[], modelType?: string })
    : Promise<{ id: string }> { return this.api.call('POST', '/link-images', b); }
  removeLabelLinks(assetId: string, modelId: string, labelIds: string[]): Promise<{ changed: number }> {
    return this.api.call('POST', '/link-images/remove-labels', { assetId, modelId, labelIds });
  }
  linkFile(b: { assetId: string, modelId: string, projectId: string, path: string }): Promise<{ id: string }> { return this.api.call('PUT', '/link-images/file', b); }
  panel(projectId: string, handleId: string): Promise<{ panel: any }> { return this.api.call('GET', `/inspections/${seg(projectId)}/panels/${seg(handleId)}`); }
}

/** 3D models' views, labels and screenshots; an inspection's model settings and measurements (functions/src/api/models3d.ts). */
export class ModelViewsApi {
  constructor(private api: ApiClient) { }
  putLabels(id: string, labels: any[], replace = false): Promise<{ ids: string[] }> { return this.api.call('PUT', `/models/${seg(id)}/labels`, toWire({ labels, replace })); }
  addScreen(id: string, fileUrl: string): Promise<void> { return this.api.call('POST', `/models/${seg(id)}/screens`, { fileUrl }).then(() => undefined); }
  setScreens(id: string, screens: any[]): Promise<void> { return this.api.call('PUT', `/models/${seg(id)}/screens`, { screens }).then(() => undefined); }
  view(id: string, b: { modelOptions?: any, orientation?: any, rcFile?: string, orientationLocked?: boolean }): Promise<void> {
    return this.api.call('PATCH', `/models/${seg(id)}/view`, toWire(b)).then(() => undefined);
  }
  inspectionView(projectId: string, b: { modelOptions?: any, orientation?: any, rcFile?: string, aligned?: boolean }): Promise<void> {
    return this.api.call('PATCH', `/inspections/${seg(projectId)}/model-view`, toWire(b)).then(() => undefined);
  }
  addMeasurement(projectId: string, key: string, points: any[]): Promise<{ id: string }> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/measurements`, toWire({ key, points }));
  }
  updateMeasurement(projectId: string, id: string, key: string, points: any[]): Promise<void> {
    return this.api.call('PATCH', `/inspections/${seg(projectId)}/measurements/${seg(id)}`, toWire({ key, points })).then(() => undefined);
  }
  baseline(assetId: string, projectId: string): Promise<{ id: string }> { return this.api.call('POST', `/assets/${seg(assetId)}/models/baseline`, { projectId }); }
}

/** The older image screens' records (functions/src/api/imagework.ts). */
export class ImageWorkApi {
  constructor(private api: ApiClient) { }
  narrate(imageId: string, b: { narration: string, isGroupNarration?: boolean, groupNarration?: any[] }): Promise<void> {
    return this.api.call('POST', `/images/${seg(imageId)}/narration`, toWire(b)).then(() => undefined);
  }
  videoFrames(images: { imageId: string, videoId: string, frame: any, logFrame: any }[]): Promise<void> {
    return this.api.call('POST', '/images/video-frames', toWire({ images })).then(() => undefined);
  }
  history(projectId: string, b: { imageIds: string[], action: string, type: string, reference?: any }): Promise<void> {
    return this.api.call('POST', `/inspections/${seg(projectId)}/history`, toWire(b)).then(() => undefined);
  }
  timeline(projectId: string, b: any): Promise<{ id: string }> { return this.api.call('PUT', `/inspections/${seg(projectId)}/timelines`, toWire(b)); }
}

/** The equipment register, the standard class lists, an asset's owner and inspections (functions/src/api/equipment.ts);
 *  the caller's activity notifications (account.ts). */
export class RegisterApi {
  constructor(private api: ApiClient) { }
  addEquipment(orgId: string, e: any): Promise<{ id: string }> { return this.api.call('POST', `/orgs/${seg(orgId)}/equipment`, toWire(e)); }
  updateEquipment(id: string, e: any): Promise<void> { return this.api.call('PATCH', `/equipment/${seg(id)}`, toWire(e)).then(() => undefined); }
  retire(id: string, retired: boolean): Promise<void> { return this.api.call('POST', `/equipment/${seg(id)}/retired`, { retired }).then(() => undefined); }
  standardClasses(name: string): Promise<any[]> { return this.api.call<{ classes: any[] }>('GET', `/standards/${seg(name)}/classes`).then(r => r.classes); }
  activityRead(id: string): Promise<void> { return this.api.call('POST', `/activity-notifications/${seg(id)}/read`, {}).then(() => undefined); }
  activityReadAll(): Promise<void> { return this.api.call('POST', '/activity-notifications/read-all', {}).then(() => undefined); }
}

/** The organisation's asset class profiles and decisions on proposals (functions/src/api/profiles.ts). */
export class ProfilesApi {
  constructor(private api: ApiClient) { }
  saveVersion(orgId: string, b: { profile: any, previousVersion: number | null, changeNote?: string, basedOn?: { key: string, version: number } | null,
                                  proposal?: { id: string, classKey: string, note?: string } | null, replace?: boolean,
                                  scope?: { kind: 'org' | 'client' | 'site', id?: string | null } }): Promise<{ version: number, id: string }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/profiles`, toWire(b));
  }
  /** Which assets it is for (functions/src/profile-scope.ts): the organisation's, a client's or a site's; replace: the
   *  other active one at that level for the same kinds becomes inactive (else 409, code profile-clash). */
  setScope(id: string, scope: { kind: 'org' | 'client' | 'site', id?: string | null }, replace = false): Promise<any> {
    return this.api.call('POST', `/profiles/${seg(id)}/scope`, { scope, replace });
  }
  setActive(id: string, active: boolean, replace = false): Promise<any> { return this.api.call('POST', `/profiles/${seg(id)}/active`, { active, replace }); }
  setPolicy(id: string, policy: string): Promise<void> { return this.api.call('POST', `/profiles/${seg(id)}/policy`, { policy }).then(() => undefined); }
  decide(id: string, b: { status: 'rejected' | 'merged', note?: string, classKey?: string | null }): Promise<void> {
    return this.api.call('POST', `/proposals/${seg(id)}/decide`, b).then(() => undefined);
  }
  adoptClasses(orgId: string, items: { projectId: string, tagId: string }[], classKey: string): Promise<{ changed: number }> {
    return this.api.call('POST', `/orgs/${seg(orgId)}/adopt-classes`, { items, classKey });
  }
}

export class PlatformApi {
  readonly findings: FindingsApi;
  readonly evidence: EvidenceApi;
  readonly comments: CommentsApi;
  readonly views: ViewsApi;
  readonly dataSets: DataSetsApi;
  readonly ai: AiApi;
  readonly layouts: LayoutsApi;
  readonly tags: TagsApi;
  readonly orgs: OrgsApi;
  readonly deletion: DeletionApi;
  readonly defects: DefectsApi;
  readonly uploads: UploadsApi;
  readonly plant: PlantLayoutsApi;
  readonly models: ModelsApi;
  readonly files: FilesApi;
  readonly account: AccountApi;
  readonly assets: AssetsApi;
  readonly inspections: InspectionsApi;
  readonly profiles: ProfilesApi;
  readonly daily: DailyReportsApi;
  readonly drawings: DrawingsApi;
  readonly modelViews: ModelViewsApi;
  readonly imageWork: ImageWorkApi;
  readonly register: RegisterApi;
  readonly invitations: InvitationsApi;
  readonly operator: OperatorApi;
  readonly environment: EnvironmentApi;
  readonly identity: IdentityApi;
  readonly engagements: EngagementsApi;
  readonly qualifications: QualificationsApi;
  readonly sso: SsoApi;
  readonly security: SecurityApi;
  readonly handovers: HandoversApi;
  readonly changeRequests: ChangeRequestsApi;
  readonly templates: TemplatesApi;
  readonly brandKits: BrandKitsApi;
  readonly packs: PacksApi;
  readonly htmlReports: HtmlReportsApi;
  readonly dailyHtml: DailyApi;
  readonly findingsExport: FindingsExportApi;
  readonly tasks: TasksApi;
  readonly lifecycle: LifecycleApi;
  readonly thickness: ThicknessApi;
  readonly reportImports: ReportImportsApi;
  readonly standardsValues: StandardsValuesApi;
  readonly standardDocuments: StandardDocumentsApi;
  readonly contentBlocks: ContentBlocksApi;

  constructor(http: HttpClient) {
    const api = new ApiClient(http);
    this.findings = new FindingsApi(api);
    this.evidence = new EvidenceApi(api);
    this.comments = new CommentsApi(api);
    this.views = new ViewsApi(api);
    this.dataSets = new DataSetsApi(api);
    this.ai = new AiApi(api);
    this.layouts = new LayoutsApi(api);
    this.tags = new TagsApi(api);
    this.orgs = new OrgsApi(api);
    this.models = new ModelsApi(api);
    this.files = new FilesApi(api);
    this.account = new AccountApi(api);
    this.assets = new AssetsApi(api);
    this.inspections = new InspectionsApi(api);
    this.profiles = new ProfilesApi(api);
    this.daily = new DailyReportsApi(api);
    this.drawings = new DrawingsApi(api);
    this.modelViews = new ModelViewsApi(api);
    this.imageWork = new ImageWorkApi(api);
    this.register = new RegisterApi(api);
    this.invitations = new InvitationsApi(api);
    this.operator = new OperatorApi(api);
    this.environment = new EnvironmentApi(api);
    this.identity = new IdentityApi(api);
    this.engagements = new EngagementsApi(api);
    this.qualifications = new QualificationsApi(api);
    this.sso = new SsoApi(api);
    this.security = new SecurityApi(api);
    this.handovers = new HandoversApi(api);
    this.changeRequests = new ChangeRequestsApi(api);
    this.templates = new TemplatesApi(api);
    this.brandKits = new BrandKitsApi(api);
    this.packs = new PacksApi(api);
    this.htmlReports = new HtmlReportsApi(api);
    this.dailyHtml = new DailyApi(api);
    this.findingsExport = new FindingsExportApi(api);
    this.tasks = new TasksApi(api);
    this.lifecycle = new LifecycleApi(api);
    this.thickness = new ThicknessApi(api);
    this.standardsValues = new StandardsValuesApi(api);
    this.standardDocuments = new StandardDocumentsApi(api);
    this.reportImports = new ReportImportsApi(api);
    this.contentBlocks = new ContentBlocksApi(api);
    this.deletion = new DeletionApi(api);
    this.defects = new DefectsApi(api);
    this.uploads = new UploadsApi(api);
    this.plant = new PlantLayoutsApi(api);
  }
}

/** The bar a family's AI must reach to assist (functions/src/api/ai-levels.ts): shares found and right, checked images. */
export interface AiBar { found: number, right: number, images: number }
/** A family's level: not-measured, learning (below the bar), assisting; its score on the checked images. */
export interface AiLevel {
  family: string, level: 'not-measured' | 'learning' | 'assisting', why: string, status?: string | null, runOnUpload?: boolean,
  score: { found: number | null, right: number | null, defects: number, proposals: number, images: number, perClass?: any } | null,
  engine?: { engineId: string, model: any } | null, measuredAt?: any, testSet?: { version: number, images: number } | null, error?: string | null,
}

/** Assess (functions/src/api/assess.ts). */
export interface AssessVisit { projectId: string, name: string, date: string, sealed: boolean }
export interface AssessCase {
  id: string, defectClass: string, condition: string, severity: number, severityLabel: string, latestFindingId: string, latestProjectId: string,
  firstSeen: string, lastSeen: string, visits: number, methods: string[], place: Record<string, any>, placeText: string, component: string | null,
  tagIds: string[], rank: number, kind?: 'ut', ut?: { tmin: number | null, rate: number | null, remainingLife: number | null, next: string | null },
  decision: { id: string, action: string, method: string | null, status: string, urgency: { kind: string, date: string | null }, critical: boolean,
              outcome: { kind: string, completedAt: string } | null } | null,
  flags: { new: boolean, worse: boolean, better: boolean, multiMethod: boolean, aiOnly: boolean, unreviewed: boolean, notPlaced: boolean, notSeenLast: boolean, undecided: boolean, cameBack: boolean },
  history: { findingId: string, projectId: string, date: string, defectClass: string, severity: number, severityLabel: string, condition: string,
             method: string, reviewStatus: string, aiPending: boolean, imageId: string | null, evidenceId: string | null, views: number }[],
}
export interface AssessView {
  asset: { id: string, name: string, assetClass: string | null }, kind: 'wind' | 'other', visits: AssessVisit[], lastVisit: string | null,
  places: { key: string, label: string, count: number }[], hasModel: boolean,
  sizes: { bladeLength: number, towerHeight: number, from: string, modelId: string | null }, cases: AssessCase[],
}
