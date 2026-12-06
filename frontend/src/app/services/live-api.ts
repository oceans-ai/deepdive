import { GeoPoint, Timestamp } from './timestamp';
import { Observable, Subscriber } from 'rxjs';

/**
 * Live updates from the platform API (functions/src/api/live.ts): one WebSocket per tab carries every subscription
 * the page has (an HTTP stream per list would soon use up the browser's six connections per server and hold up the
 * other API calls). The socket opens with the first subscription, signs in with its first message (browsers can't set
 * headers on a WebSocket) and again before the token expires, and closes a while after the last one ends. When it
 * drops it reconnects (a fresh token, the subscriptions sent again; the server sends their sets in full).
 */

/** A record from the wire back to what the screens expect: times as Firestore Timestamps (they call toDate() and
 *  toMillis()), places as GeoPoints, references as their paths. */
export function revive(v: any): any {
  if (v === null || v === undefined || typeof v !== 'object') { return v; }
  if (Array.isArray(v)) { return v.map(revive); }
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === '$time') { return Timestamp.fromDate(new Date(v.$time)); }
  if (keys.length === 1 && keys[0] === '$geo') { return new GeoPoint(v.$geo.lat, v.$geo.lng); }
  if (keys.length === 1 && keys[0] === '$ref') { return v.$ref; }
  const out: any = {};
  keys.forEach(k => out[k] = revive(v[k]));
  return out;
}

/** A set's change, as the server sends it. */
export interface SetChange { kind: string; reset: boolean; upsert: any[]; remove: string[]; }

/** A topic (live.ts lists them): an inspection's kinds, one record, or an asset's query. */
export type Topic = { type: 'inspection', projectId: string, kinds: string[] }
  | { type: 'record', kind: 'images' | 'videos' | 'evidence' | 'projects' | 'assets' | 'drawingLabels' | 'modelLabels' | 'imageAnnotations' | 'path', id: string }
  | { type: 'asset', assetId: string, kind: 'plantLayouts' | 'children' | 'imageFindings' | 'assetTags' | 'findings' | 'models' | 'tagEvidence' | 'defectFindings' | 'drawings' | 'linkImages' | 'events',
      parentId?: string, imageId?: string, tagId?: string, defectId?: string, modelId?: string, projectId?: string }
  | { type: 'org', orgId: string, kind: 'profiles' | 'openProposals' | 'profileProposals' | 'inspectionProposals' | 'inspectionClasses' | 'equipment',
      key?: string, projectId?: string }
  | { type: 'mine', kind: 'memberships' | 'myInvites' | 'user' | 'notifications' | 'activityNotifications' }
  | { type: 'scoped', kind: 'projects' | 'assets' | 'sites' | 'companies' | 'campaigns' }
  | { type: 'global', kind: 'profileLibrary' | 'thermalRuleSets' | 'configuration' | 'domainControl' | 'domainUsage' | 'versions', id?: string };

const IDLE_CLOSE_MS = 30000, REAUTH_MS = 40 * 60 * 1000;

/** The tab's connection to the platform API's live updates. */
export class LiveSocket {
  private ws: WebSocket | null = null;
  private ready = false;
  private subs = new Map<string, { topic: Topic, out: Subscriber<SetChange> }>();
  private next = 0;
  private wait = 1000;
  private timers: any = {};

  constructor(private url: string, private token: () => Promise<string>) { }

  /** A topic's changes: each kind's whole set first (reset), then what changes. Ends with an error when the topic
   *  can't be seen (status 403) or the request is wrong. */
  follow(topic: Topic): Observable<SetChange> {
    return new Observable<SetChange>(out => {
      const id = `s${++this.next}`;
      this.subs.set(id, { topic, out });
      clearTimeout(this.timers.idle);
      if (!this.ws) { this.connect(); } else if (this.ready) { this.send({ op: 'sub', id, topic }); }
      return () => {
        this.subs.delete(id);
        if (this.ready) { this.send({ op: 'unsub', id }); }
        if (!this.subs.size) { this.timers.idle = setTimeout(() => this.subs.size || this.shut(), IDLE_CLOSE_MS); }
      };
    });
  }

  private send(m: any): void { if (this.ws?.readyState === WebSocket.OPEN) { this.ws.send(JSON.stringify(m)); } }

  private async auth(): Promise<void> { this.send({ op: 'auth', token: await this.token() }); }

  private connect(): void {
    const ws = new WebSocket(this.url);
    this.ws = ws; this.ready = false;
    ws.onopen = () => { this.auth().catch(() => ws.close()); };
    ws.onmessage = ev => {
      let m: any;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.op === 'ready') {
        this.ready = true; this.wait = 1000;
        this.subs.forEach((s, id) => this.send({ op: 'sub', id, topic: s.topic }));
        clearInterval(this.timers.reauth);
        this.timers.reauth = setInterval(() => this.auth().catch(() => null), REAUTH_MS);
        return;
      }
      const sub = this.subs.get(m.id);
      if (!sub) { return; }
      if (m.op === 'change') { sub.out.next({ kind: m.kind, reset: !!m.reset, upsert: m.upsert || [], remove: m.remove || [] }); }
      else if (m.op === 'denied') { this.subs.delete(m.id); sub.out.error(Object.assign(new Error(m.message || 'No access'), { status: 403 })); }
      else if (m.op === 'error') { this.subs.delete(m.id); sub.out.error(Object.assign(new Error(m.message || 'Live updates stopped'), { status: 400 })); }
    };
    ws.onclose = () => {
      if (this.ws !== ws) { return; }
      this.ws = null; this.ready = false; clearInterval(this.timers.reauth);
      if (this.subs.size) { this.timers.retry = setTimeout(() => this.subs.size && !this.ws && this.connect(), this.wait); this.wait = Math.min(this.wait * 2, 30000); }
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  private shut(): void {
    clearInterval(this.timers.reauth); clearTimeout(this.timers.retry);
    const ws = this.ws; this.ws = null; this.ready = false;
    ws?.close();
  }
}

/** Sets of records by kind, kept from a topic's changes; emitted once every kind has had its first set. Records are in
 *  id order, as the database listeners give them. A kind's list is the same array until that kind changes, so
 *  screens can tell what changed (distinctUntilChanged). */
export function liveSets(changes: Observable<SetChange>, kinds: string[]): Observable<Record<string, any[]>> {
  return new Observable<Record<string, any[]>>(sub => {
    const sets = new Map<string, Map<string, any>>();
    const lists: Record<string, any[]> = {};
    const s = changes.subscribe(c => {
      if (!kinds.includes(c.kind)) { return; }
      if (c.reset || !sets.has(c.kind)) { sets.set(c.kind, new Map()); }
      const set = sets.get(c.kind);
      c.upsert.forEach((r: any) => set.set(r.id, revive(r)));
      c.remove.forEach((id: string) => set.delete(id));
      lists[c.kind] = Array.from(set.values()).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      if (kinds.every(k => sets.has(k))) { sub.next({ ...lists }); }
    }, e => sub.error(e), () => sub.complete());
    return () => s.unsubscribe();
  });
}
