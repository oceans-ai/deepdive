/**
 * A small client for the deepdive platform's public API (docs/API.md; the contract at <api>/v1/openapi.json), for
 * Node 18+ and browsers (fetch). Gets and renews a service account's token, waits and tries again on 429 (Retry-After)
 * and 5xx, follows pages and the event feed's cursor, and warns once about routes outside the public contract.
 * Webhook signatures: './webhooks' (Node).
 */
export const VERSION = '1.9.0';

export interface ExternalRef { system: string; kind: 'floc' | 'equipment' | 'other'; id: string }
export interface Location { lat: number; lon: number }
export interface Site { id: string; name: string; type: string | null; clientId: string | null; ownerOrgId: string | null; location: Location | null; description: string; externalRefs: ExternalRef[] }
export interface Asset {
  id: string; name: string; assetClass: string | null; industry: string | null; siteId: string | null; clientId: string | null;
  ownerOrgId: string | null; workspaceOrgId: string | null; location: Location | null; externalRefs: ExternalRef[]; createdAt: string | null; link: string | null;
}
export interface Tag { id: string; name: string; code: string | null; kind: string | null; parentId: string | null; externalRefs: ExternalRef[] }
export interface Inspection {
  id: string; name: string; assetId: string | null; date: string | null; endDate: string | null; type: string | null; methods: string[];
  status: 'in-progress' | 'sealed' | 'amending'; sealed: { revision: number, at: string | null, reportId: string | null } | null;
  workspaceOrgId: string | null; ownerOrgId: string | null; reportNumber: string | null;
  profile: { key: string, version: number | null, title: string | null } | null; link: string | null;
}
export interface Finding {
  id: string; inspectionId: string | null; assetId: string | null; defectClass: string | null; severity: number | null; kind: string | null;
  origin: string | null; reviewStatus: 'unreviewed' | 'reviewed' | 'checked'; status: string; confidence: number | null; imageId: string | null;
  note: string; values: Record<string, any>; tags: { id: string, name: string, externalRefs: ExternalRef[] }[];
  createdAt: string | null; updatedAt: string | null; link: string | null;
}
export interface FinalReport { inspectionId: string; reportId: string; revision: number; issuedAt: string | null; sha256: string | null; verifyCode: string | null; superseded: boolean; name: string | null; pdf: string }
export interface Sensor { id: string; assetId: string; tagId: string | null; name: string; measure: string | null; kind: string; label: string; unit: string; factor: number; serial: string; note: string; last: any; count: number }
export interface DeepDiveEvent { id: string; event: string; at: string; orgId: string; assetId: string | null; data: Record<string, any> }
export interface Change { seq: number; kind: 'site' | 'asset' | 'tag' | 'inspection' | 'finding'; id: string; op: 'upsert' | 'delete'; at: string; data: any }
export interface Page<T> { items: T[]; cursor: string | null; more: boolean }

export class ApiError extends Error {
  constructor(public status: number, public body: any) {
    super(`${status} ${body?.code || ''} ${body?.message || ''}`.trim());
  }
  get code(): string | undefined { return this.body?.code; }
  get needed(): string[] | undefined { return this.body?.needed; }
}

export interface ClientOptions {
  /** The installation's API, without /v1. */
  apiUrl: string;
  /** A service account: the token address, its client id and secret. */
  tokenUrl?: string; clientId?: string; clientSecret?: string;
  /** Or a token renewed elsewhere. */
  token?: string | (() => Promise<string>);
  retries?: number;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const query = (q: Record<string, any> = {}) => {
  const s = Object.entries(q).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
  return s ? `?${s}` : '';
};
const seg = encodeURIComponent;

export class Client {
  private base: string;
  private token: string | null = null;
  private expires = 0;
  private warned = new Set<string>();

  constructor(private o: ClientOptions) { this.base = o.apiUrl.replace(/\/$/, '') + '/v1'; }

  private async bearer(): Promise<string> {
    if (typeof this.o.token === 'function') { return this.o.token(); }
    if (typeof this.o.token === 'string') { return this.o.token; }
    if (this.token && Date.now() < this.expires - 30000) { return this.token; }
    if (!this.o.tokenUrl || !this.o.clientId || !this.o.clientSecret) { throw new Error('Give a service account (tokenUrl, clientId, clientSecret) or a token'); }
    const r = await fetch(this.o.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: this.o.clientId, client_secret: this.o.clientSecret }) });
    if (!r.ok) { throw new ApiError(r.status, { message: 'Could not get a token' }); }
    const t = await r.json();
    this.token = t.access_token; this.expires = Date.now() + Number(t.expires_in || 300) * 1000;
    return this.token!;
  }

  /** Any call: a path under /v1. The JSON answer (or the Response, raw). */
  async request<T = any>(method: string, path: string, body?: any, q?: Record<string, any>, raw = false): Promise<T> {
    const retries = this.o.retries ?? 5;
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(this.base + path + query(q), { method, headers: { authorization: `Bearer ${await this.bearer()}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      this.notice(method, path, r);
      if (r.status === 401 && attempt === 0 && this.o.clientId) { this.expires = 0; continue; }
      if ((r.status === 429 || r.status >= 500) && attempt < retries) {
        const wait = Number(r.headers.get('retry-after'));
        await sleep(wait > 0 ? Math.min(300, wait) * 1000 : Math.min(60, 2 ** attempt) * 1000);
        continue;
      }
      if (!r.ok) { throw new ApiError(r.status, await r.json().catch(() => ({ message: r.statusText }))); }
      if (raw) { return r as any; }
      return (r.headers.get('content-type') || '').includes('application/json') ? r.json() : (r.arrayBuffer() as any);
    }
  }

  private notice(method: string, path: string, r: Response) {
    const key = `${method} ${path}`;
    if (this.warned.has(key)) { return; }
    if (r.headers.get('deprecation')) { console.warn(`deepdive API: ${key} is deprecated; it goes on ${r.headers.get('sunset')}`); this.warned.add(key); }
    else if (r.headers.get('x-deepdive-api') === 'internal') { console.warn(`deepdive API: ${key} is not in the public contract: it may change without notice`); this.warned.add(key); }
  }

  /** Every item of a paged list. */
  async *pages<T>(path: string, q: Record<string, any> = {}): AsyncGenerator<T> {
    let cursor: string | null = null;
    for (;;) {
      const p: Page<T> = await this.request('GET', path, undefined, { ...q, limit: 500, cursor });
      yield* p.items;
      if (!p.more) { return; }
      cursor = p.cursor;
    }
  }

  // reads
  permissions(org: string) { return this.request<{ permissions: string[], scopes?: string[] | null }>('GET', '/me/permissions', undefined, { org }); }
  sites(org: string) { return this.pages<Site>(`/orgs/${seg(org)}/sites`); }
  assets(org: string, f: { siteId?: string, assetClass?: string } = {}) { return this.pages<Asset>(`/orgs/${seg(org)}/assets`, f); }
  asset(id: string) { return this.request<Asset>('GET', `/assets/${seg(id)}`); }
  tags(assetId: string) { return this.pages<Tag>(`/assets/${seg(assetId)}/tags`); }
  inspections(assetId: string) { return this.pages<Inspection>(`/assets/${seg(assetId)}/inspections`); }
  inspection(id: string) { return this.request<Inspection>('GET', `/inspections/${seg(id)}`); }
  findings(inspectionId: string) { return this.pages<Finding>(`/inspections/${seg(inspectionId)}/findings`); }
  finalReport(inspectionId: string) { return this.request<FinalReport>('GET', `/inspections/${seg(inspectionId)}/reports/final`); }
  finalReportPdf(inspectionId: string): Promise<ArrayBuffer> { return this.request('GET', `/inspections/${seg(inspectionId)}/reports/final`, undefined, { format: 'pdf' }); }
  // references
  setAssetRefs(assetId: string, refs: ExternalRef[]) { return this.request('PUT', `/assets/${seg(assetId)}/external-refs`, { refs }); }
  setTagRefs(tagId: string, refs: ExternalRef[]) { return this.request('PUT', `/tags/${seg(tagId)}/external-refs`, { refs }); }
  setSiteRefs(siteId: string, refs: ExternalRef[]) { return this.request('PUT', `/sites/${seg(siteId)}/external-refs`, { refs }); }
  setInspectionRefs(inspectionId: string, refs: ExternalRef[]) { return this.request('PUT', `/inspections/${seg(inspectionId)}/external-refs`, { refs }); }
  setFindingRefs(findingId: string, refs: ExternalRef[]) { return this.request('PUT', `/findings/${seg(findingId)}/external-refs`, { refs }); }
  lookup(org: string, system: string, ref: string) {
    return this.request<{ matches: { kind: string, id: string, name: string, assetId: string | null }[] }>('GET', `/orgs/${seg(org)}/external-refs`, undefined, { system, id: ref }).then(r => r.matches);
  }
  /** Keep the asset register in step with another system's (docs/ASSET-REGISTER.md). */
  syncAssetRegister(org: string, b: { system: string, sites?: any[], assets?: any[], tags?: any[], dryRun?: boolean }) {
    return this.request('POST', `/orgs/${seg(org)}/asset-register`, b);
  }
  // maintenance
  workRequests(org: string, q: { status?: string, since?: string } = {}) { return this.request<{ workRequests: any[] }>('GET', `/orgs/${seg(org)}/work-requests`, undefined, q).then(r => r.workRequests); }
  ackWorkRequest(id: string, system: string, workOrder: string) { return this.request('POST', `/work-requests/${seg(id)}/ack`, { system, workOrder }); }
  maintenanceUpdate(update: Record<string, any>) { return this.request('POST', '/maintenance/updates', update); }
  // sensors
  sensors(assetId: string) { return this.request<{ sensors: Sensor[] }>('GET', `/assets/${seg(assetId)}/sensors`).then(r => r.sensors); }
  async sendReadings(sensorId: string, readings: ([string | number, number] | { t: string | number, v: number })[]) {
    let accepted = 0; const rejected: { i: number, why: string }[] = [];
    for (let i = 0; i < readings.length; i += 10000) {
      const out = await this.request('POST', `/sensors/${seg(sensorId)}/readings`, { readings: readings.slice(i, i + 10000) });
      accepted += out.accepted || 0; rejected.push(...(out.rejected || []).map((x: any) => ({ ...x, i: x.i + i })));
    }
    return { accepted, rejected };
  }
  readings(sensorId: string, q: { from?: string, to?: string, resolution?: 'raw' | 'hour' | 'auto' } = {}) { return this.request('GET', `/sensors/${seg(sensorId)}/readings`, undefined, q); }
  /** Readings for many sensors at once by their source tags (Professional+; docs/SENSOR-FEEDS.md), in batches of 50,000. */
  async sendBySource(org: string, readings: ({ source: string, t: string | number, v: number } | [string, string | number, number])[]) {
    let accepted = 0; const unknown: Record<string, number> = {}; const refused: any[] = [];
    for (let i = 0; i < readings.length; i += 50000) {
      const batch = readings.slice(i, i + 50000).map(x => Array.isArray(x) ? { source: x[0], t: x[1], v: x[2] } : x);
      const out = await this.request<any>('POST', `/orgs/${seg(org)}/readings`, { readings: batch });
      accepted += out.accepted || 0; refused.push(...(out.refused || []));
      (out.unknown || []).forEach((u: any) => { unknown[u.source] = (unknown[u.source] || 0) + u.readings; });
    }
    return { accepted, unknown, refused };
  }
  /** Operating states and alarms by their channels' source tags (docs/OPERATIONS.md), in batches of 20,000. */
  async sendEvents(org: string, events: any[]) {
    const total = { states: 0, raised: 0, cleared: 0, unknown: [] as any[] };
    for (let i = 0; i < events.length; i += 20000) {
      const out = await this.request<any>('POST', `/orgs/${seg(org)}/ot-events`, { events: events.slice(i, i + 20000) });
      total.states += out.states || 0; total.raised += out.raised || 0; total.cleared += out.cleared || 0; total.unknown.push(...(out.unknown || []));
    }
    return total;
  }
  operations(assetId: string, q: { from?: string, to?: string } = {}) { return this.request<any>('GET', `/assets/${seg(assetId)}/operations`, undefined, q); }
  findingOperations(findingId: string) { return this.request<any>('GET', `/findings/${seg(findingId)}/operations`); }
  sensorTemplates(org: string) { return this.request<{ templates: any[] }>('GET', `/orgs/${seg(org)}/sensor-templates`).then(r => r.templates); }
  /** assets: ids, or { assetId, code } (code: what {asset} stands for in its source tags). */
  applyTemplate(templateId: string, assets: (string | { assetId: string, code?: string })[], dryRun = false) {
    return this.request<any>('POST', `/sensor-templates/${seg(templateId)}/apply`, { assets: assets.map(a => typeof a === 'string' ? { assetId: a } : a), dryRun });
  }
  /** A sensor's own limits (in its unit); null: none of its own (its measurement's apply, if any). */
  setLimits(sensorId: string, limits: { high?: number, highWarn?: number, low?: number, lowWarn?: number, deadband?: number } | null) {
    return this.request<{ sensor: any }>('PATCH', `/sensors/${seg(sensorId)}`, { limits }).then(r => r.sensor);
  }
  /** The organisation's sensor alarms: open (active, acknowledged, cleared), all, or some of active, acknowledged, cleared, closed. */
  sensorAlarms(org: string, status = 'open') { return this.request<{ alarms: any[] }>('GET', `/orgs/${seg(org)}/sensor-alarms`, undefined, { status }).then(r => r.alarms); }
  acknowledgeAlarm(alarmId: string, note = '') { return this.request<{ alarm: any }>('POST', `/sensor-alarms/${seg(alarmId)}/acknowledge`, { note }).then(r => r.alarm); }
  // what changed (Enterprise; docs/CHANGES.md)
  changes(org: string, cursor = 'now', kinds?: string[], limit = 1000) {
    return this.request<{ changes: Change[], cursor: string, more: boolean }>('GET', `/orgs/${seg(org)}/changes`, undefined, { cursor, kinds: kinds?.join(','), limit });
  }
  /** Each change as it comes; keep change.seq to carry on after a restart. */
  async *followChanges(org: string, o: { cursor?: string, kinds?: string[], everyMs?: number, signal?: AbortSignal } = {}): AsyncGenerator<Change> {
    let cursor = o.cursor || 'now';
    while (!o.signal?.aborted) {
      const page = await this.changes(org, cursor, o.kinds);
      yield* page.changes;
      cursor = page.cursor;
      if (!page.more) { await sleep(o.everyMs ?? 60000); }
    }
  }
  /** One page of the security audit log after the cursor (Enterprise; docs/AUDIT-LOG.md). */
  audit(org: string, cursor = 'now', filters: { outcome?: 'done' | 'denied', action?: string, actor?: string, since?: string, limit?: number } = {}) {
    return this.request<{ entries: any[], cursor: string | null, more: boolean }>('GET', `/orgs/${seg(org)}/audit`, undefined, { cursor, ...filters });
  }
  // events
  events(org: string, cursor = 'now', types?: string[]) {
    return this.request<{ events: DeepDiveEvent[], cursor: string, more: boolean }>('GET', `/orgs/${seg(org)}/events`, undefined, { cursor, types: types?.join(','), limit: 500 });
  }
  /** Each event as it comes, polling every `everyMs` while there is nothing new. Each carries its cursor (to carry on after a restart). */
  async *follow(org: string, o: { cursor?: string, types?: string[], everyMs?: number, signal?: AbortSignal } = {}): AsyncGenerator<DeepDiveEvent & { cursor: string }> {
    let cursor = o.cursor || 'now';
    while (!o.signal?.aborted) {
      const page = await this.events(org, cursor, o.types);
      for (const e of page.events) { yield { ...e, cursor: e.id.slice(4) }; }
      cursor = page.cursor;
      if (!page.more) { await sleep(o.everyMs ?? 60000); }
    }
  }
}
