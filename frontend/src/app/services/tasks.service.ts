import { Injectable, Injector, NgZone } from '@angular/core';
import { Router } from '@angular/router';
import { BehaviorSubject, interval, Subject, Subscription } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { BackendService as BackendServiceToken } from './backend.service';
import { SignInService } from './sign-in.service';
import { debounceTime, filter } from 'rxjs/operators';
import type { ServerTask } from './platform-api';

/**
 * Background tasks: long work (uploads, reading drawings, tiling models, reading temperatures, scans) keeps going
 * while people move around the platform. The top bar shows what is running (app-background-tasks) and a small
 * pop-up says when each finishes or fails, with a link to the result.
 *
 * Two kinds of work:
 *  - done in the browser (uploads, a loop of service calls): the page reports progress through the handle; it
 *    stops if the tab closes, so closing it asks first, and after a reload such a task shows as interrupted;
 *  - done on the server (reading a DXF, tiling): followed through the record that carries its status
 *    (`handle.follow(kind, path)`, kinds in FOLLOWERS), so it is picked up again after a reload.
 *
 * Tasks are kept per user in the browser (localStorage), best effort.
 *
 * Work queued on the server (functions/src/work) is also listed from the server itself (server$, live): its place in
 * the queue, about how long it will take, and cancel, try again and reorder. A task here that follows the same work
 * (its work record, or the record it is about) is shown once, as the server's; each finish gets one message.
 */
export interface BgTask {
  id: string;
  title: string;                       // "Uploading 24 files to Block A flight"
  detail?: string;                     // "12 of 24"
  progress?: number | null;            // 0-100, or null when unknown
  status: 'running' | 'done' | 'failed';
  message?: string;                    // when finished
  link?: any[];                        // route to the result
  meta?: any;                          // what the task is about (projectId, folderPath, ...), for pages to find it
  inBrowser?: boolean;                 // stops if the tab closes
  follow?: { kind: string, path: string, since: number };
  startedAt: number;
  endedAt?: number;
}

export interface TaskHandle {
  readonly id: string;
  update(patch: Partial<BgTask>): void;
  done(message: string, link?: any[]): void;
  fail(message: string): void;
  /** From now on the server does the work: follow its record until it says it is finished. */
  follow(kind: string, path: string): void;
}

type FollowState = { status: 'running' | 'done' | 'failed', detail?: string, message?: string, progress?: number };

/** How to read each kind of record that carries the status of server work. */
const FOLLOWERS: Record<string, (rec: any, since: number) => FollowState> = {
  // plant_layouts/{id} (functions/src/layouts.ts)
  'plant-layout': (r) => {
    if (!r) { return { status: 'failed', message: 'The layout record is gone' }; }
    if (r.status === 'review') {
      const s = r.analysis?.summary || {};
      return { status: 'done', message: `Ready to check: ${(s.modules || 0).toLocaleString()} modules in ${(s.rows || 0).toLocaleString()} rows` };
    }
    if (r.status === 'ready') { return { status: 'done', message: 'Layout confirmed' }; }
    if (r.status === 'failed') { return { status: 'failed', message: r.error || 'The drawing could not be read' }; }
    return { status: 'running', detail: r.status === 'uploading' ? 'Uploading…' : r.status === 'queued' ? 'Waiting to start…' : 'Reading the drawing…' };
  },
  // models/{id} (services/model-tiler)
  'model-tiling': (r) => {
    const t = r?.tiling || {};
    if (!r) { return { status: 'failed', message: 'The model record is gone' }; }
    if (t.status === 'ready') { return { status: 'done', message: '3D model ready to view' }; }
    if (t.status === 'failed') { return { status: 'failed', message: t.error || 'Tiling failed' }; }
    return { status: 'running', detail: t.status === 'processing' ? 'Tiling…' : t.status === 'queued' ? 'Waiting to be tiled…' : 'Uploading…' };
  },
  // models/{id}: a model's imported cameras (functions/src/api/model-cameras.ts)
  'model-cameras': (r) => {
    const c = r?.cameras || {};
    if (!r) { return { status: 'failed', message: 'The model record is gone' }; }
    if (c.status === 'ready') {
      const s = c.summary || {};
      return { status: 'done', message: s.photos ? `Cameras for ${s.matched} of ${s.photos} photos` : `${c.count} cameras read` };
    }
    if (c.status === 'failed') { return { status: 'failed', message: c.error || 'The camera file could not be read' }; }
    return { status: 'running', detail: c.status === 'uploading' ? 'Uploading…' : `${c.step || 'Reading the camera file'}…` };
  },
  // models/{id}: a data set's drone photos placed on a turbine's model (functions/src/api/turbine-models.ts)
  'turbine-photos': (r) => {
    const c = r?.cameras || {};
    if (!r) { return { status: 'failed', message: 'The model record is gone' }; }
    if (c.status === 'ready') {
      const q = r.turbine?.fit?.quality || {};
      return { status: 'done', message: `${c.count} photos placed${q.onModel !== undefined && q.onModel !== null ? `: ${q.onModel} look at the model` : ''}` };
    }
    if (c.status === 'failed') { return { status: 'failed', message: c.error || 'The photos could not be placed' }; }
    return { status: 'running', detail: `${c.step || 'Placing the photos'}…` };
  },
  // projects/{id}/folders/{set}: a scan has finished when its time is after the task started
  'data-set-scan': (r, since) => {
    const sc = r?.scan;
    const at = Math.max(sc?.at?.toMillis?.() || 0, sc?.rejudgedAt?.toMillis?.() || 0);
    if (sc && at >= since - 2000) {
      return { status: 'done', message: `${sc.images ?? ''} images scanned: ${sc.found ?? 0} ${sc.found === 1 ? 'finding' : 'findings'} to confirm` };
    }
    if (Date.now() - since > STALLED_MS && Date.now() - lastSign(r) > STALLED_MS) { return { status: 'failed', message: STOPPED }; }
    return { status: 'running', detail: progressOf(r) || 'Scanning…' };
  },
  // projects/{id}/folders/{set}: made ready after an upload (functions/src/pipeline.ts)
  'data-set-pipeline': (r, since) => {
    const p = r?.pipeline;
    if (!p || (p.at?.toMillis?.() || 0) < since - 2000) {
      return Date.now() - since > STALLED_MS ? { status: 'failed', message: STOPPED } : { status: 'running', detail: 'Starting…' };
    }
    if (p.status === 'done') { return { status: 'done', message: pipelineText(p) }; }
    if (p.status === 'failed') { return { status: 'failed', message: p.error || 'The data set could not be processed' }; }
    if (p.status === 'queued') { return { status: 'running', detail: 'Waiting to start…' }; }     // in the work queue
    if (stalled(r)) { return { status: 'failed', message: STOPPED }; }
    return { status: 'running', detail: progressOf(r) || `${p.step || 'Working'}…` };
  },
  // work/{id}: a task in the work queue (functions/src/work/queue.ts)
  'work': (r) => {
    if (!r) { return { status: 'failed', message: 'The task is gone' }; }
    if (r.status === 'done') { return { status: 'done', message: workText(r) }; }
    if (r.status === 'failed' || r.status === 'cancelled') { return { status: 'failed', message: r.error || 'It failed' }; }
    if (r.status === 'queued') { return { status: 'running', detail: r.progress?.text || 'Waiting to start…' }; }
    return { status: 'running', detail: r.progress?.text ? `${r.progress.text}…` : 'Working…', progress: r.progress?.pct ?? undefined };
  },
  // projects/{id}/folders/{set}: placed on the plant layout after the task started
  'data-set-placement': (r, since) => {
    const p = r?.placement;
    if (p && (p.at?.toMillis?.() || 0) >= since - 2000) { return { status: 'done', message: placementText(p.summary) }; }
    if (Date.now() - since > STALLED_MS && Date.now() - lastSign(r) > STALLED_MS) { return { status: 'failed', message: STOPPED }; }
    return { status: 'running', detail: progressOf(r) || 'Placing images on the layout…' };
  },
};

/** Work on the server with no sign of life this long has stopped (the platform restarted, say): the services write
 *  progress every few seconds while working, the preparation after an upload a step or a heartbeat at least each minute. */
const STALLED_MS = 10 * 60 * 1000;
const STOPPED = 'Stopped before it finished (the platform may have restarted): try again from the data set';

/** The last time a data set's work on the server showed it was alive (ms). */
function lastSign(r: any): number {
  const ms = (t: any) => t?.toMillis ? t.toMillis() : 0;
  return Math.max(ms(r?.pipeline?.at), ms(r?.pipeline?.beat), Number(r?.progress?.at || 0) * 1000);
}

/** A data set's preparation that says it is still going but has shown no sign of life for STALLED_MS. */
export function stalled(r: any): boolean {
  const p = r?.pipeline;
  return !!p && !['done', 'failed', 'queued'].includes(p.status) && Date.now() - lastSign(r) > STALLED_MS;
}

/** A long call whose connection dropped (no answer from the function, or a gateway timeout) may still be running
 *  on the server: a task that follows its record keeps following rather than failing. */
export function stillWorking(e: any): boolean {
  return !e?.fromServer && (e?.status === 0 || e?.status === 504 || e?.status === 503);
}

/** How far a long job on a data set has got (the services write folders/{id}.progress), if it said so lately. */
export function progressOf(r: any): string {
  const p = r?.progress;
  return p?.text && Date.now() / 1000 - Number(p.at || 0) < 120 ? p.text : '';
}

/** Where a task of the server's queue leads: its inspection's Review, or its asset's models and layouts. */
export function serverLink(t: { projectId?: string | null, assetId?: string | null }): any[] | null {
  return t.projectId ? ['/dashboard/projects', t.projectId, 'review'] : t.assetId ? ['/dashboard/assets', t.assetId, 'models'] : null;
}

/** What a finished task in the work queue did (its kind's result). */
export function workText(r: any): string {
  const x = r?.result || {};
  if (r?.type === 'place-all') {
    return x.dataSets ? `${x.images} images in ${x.dataSets} data sets placed${x.remaining ? `; ${x.remaining} more to place from Review` : ''}` : 'No images with GPS to place yet';
  }
  if (r?.type === 'prepare-data-set') { return pipelineText(x); }
  if (r?.type === 'scan-data-set') { return `${x.images ?? ''} images scanned: ${x.found ?? 0} ${x.found === 1 ? 'finding' : 'findings'} to confirm`; }
  if (r?.type === 'place-data-set') { return placementText(x.summary); }
  if (r?.type === 'read-temperatures') { return x.failed ? `${x.done} read, ${x.failed} not: ${x.reason}` : `${x.done} read; their scans follow`; }
  if (r?.type === 'analyse-layout') { return 'Ready to check'; }
  if (r?.type === 'tile-model') { return '3D model ready to view'; }
  return 'Finished';
}

/** What the pipeline after an upload did: "Placed: 99 fitted to the layout · scanned: 3 findings to confirm". */
export function pipelineText(p: any): string {
  const parts = [p.placement ? `Placed: ${placementText(p.placement)}` : null,
                 p.scan ? `scanned: ${p.scan.found} ${p.scan.found === 1 ? 'finding' : 'findings'} to confirm` : null,
                 p.missingTemperatures ? `${p.missingTemperatures} without temperatures yet` : null].filter(Boolean);
  return parts.join(' · ') || 'Ready for review';
}

/** "11 fitted to the layout, 3 from the flight's correction, 2 not over it". */
export function placementText(s: any): string {
  if (!s) { return ''; }
  const parts = [s.snapped && `${s.snapped} fitted to the layout`, s.twinned && `${s.twinned} from their visual twins`,
                 s.twin && `${s.twin} from their twins alone`, s.flight && `${s.flight} from the flight's correction`, s.gps && `${s.gps} by GPS only`,
                 s.manual && `${s.manual} placed by hand`, s.notPlaced && `${s.notPlaced} not placed`,
                 s.noPanels && `${s.noPanels} with no panels in view`].filter(Boolean);
  return parts.join(', ') || 'No images to place';
}

const KEEP_FINISHED = 15;
const FOLLOW_GIVE_UP_MS = 6 * 3600 * 1000;

/** Work that ends without a pop-up when it is done: pictures cropped for Assess, webhook calls, AI on new photos. */
const QUIET_DONE = new Set(['crop-pictures', 'webhook', 'detect-upload']);

@Injectable({ providedIn: 'root' })
export class TasksService {
  readonly tasks$ = new BehaviorSubject<BgTask[]>([]);
  /** One's work in the server's queue: waiting, running, and finished in the last day (not cleared here). */
  readonly server$ = new BehaviorSubject<ServerTask[]>([]);
  private uid: string = null;
  private watches = new Map<string, Subscription>();
  private serverSub: Subscription | null = null;
  private lastStatus = new Map<string, string>();
  private cleared = new Set<string>();
  /** Finished since the panel was last opened: the top bar's task icon shows a dot (red when something failed). */
  readonly unseen$ = new BehaviorSubject<'ok' | 'bad' | null>(null);
  /** Asked to open the panel (a grouped message's "Show all"). */
  readonly openPanel$ = new Subject<void>();
  private finishedSoon: { title: string, message: string, link?: any[] }[] = [];
  private flushTimer: any = null;

  constructor( private toastr: ToastrService, private router: Router, private zone: NgZone,
              private injector: Injector) {
    // whoever signed in (Firebase Auth or Keycloak); looked up late, as the sign-in service needs Firebase Auth set up
    (this.injector.get(SignInService) as SignInService).user$.pipe(filter(u => u !== undefined)).subscribe(u => {
      this.watches.forEach(w => w.unsubscribe());
      this.watches.clear();
      this.uid = u?.uid || null;
      this.followServer();
      const before = Date.now();
      this.tasks$.next(this.uid ? this.restore() : []);
      this.tasks$.value.filter(t => t.status === 'running' && t.follow).forEach(t => this.watch(t));
      const stopped = this.tasks$.value.filter(t => t.status === 'failed' && (t.endedAt || 0) >= before && t.message?.startsWith('Stopped when'));
      if (stopped.length) {
        this.toastr.warning(stopped.map(t => t.title).join('; '), `${stopped.length === 1 ? 'This was' : 'These were'} stopped when the page was closed or reloaded`,
                            { timeOut: 12000, closeButton: true });
      }
    });
    window.addEventListener('beforeunload', e => {
      if (this.tasks$.value.some(t => t.status === 'running' && t.inBrowser)) {
        e.preventDefault();
        e.returnValue = 'Uploads or other work in this tab are still running and will stop if you leave.';
      }
    });
  }

  get running(): BgTask[] { return this.tasks$.value.filter(t => t.status === 'running'); }

  // ---------- one upload at a time

  private localTurn: Promise<void> = Promise.resolve();

  /**
   * One upload at a time for a person (the work queue plan, step A slice 4): resolves when it is this upload's turn,
   * with the function that ends the turn. Shared by the person's tabs in this browser (the browser's Web Locks); this
   * tab alone where the browser has none. While waiting, the task says so.
   */
  uploadTurn(task?: TaskHandle): Promise<() => void> {
    const name = `deepdive.uploads.${this.uid || 'anyone'}`;
    let waiting = true;
    const note = setTimeout(() => { if (waiting) { task?.update({ detail: 'Waiting: one upload at a time (another is sending)', progress: null }); } }, 400);
    const granted = () => { waiting = false; clearTimeout(note); };
    const locks: any = (navigator as any).locks;
    if (locks?.request) {
      return new Promise(turn => {
        locks.request(name, () => new Promise<void>(end => { granted(); turn(() => end()); })).catch(() => { granted(); turn(() => null); });
      });
    }
    const before = this.localTurn;
    let end: () => void;
    this.localTurn = new Promise<void>(r => end = r);
    return before.then(() => { granted(); return () => end(); });
  }

  // ---------- work in the server's queue

  private get backend(): any { return this.injector.get(BackendServiceToken, null); }

  /** One's queued work, live (a change to any of it reads the list again: places and estimates come with it). */
  private followServer(): void {
    this.serverSub?.unsubscribe();
    this.serverSub = null;
    this.lastStatus.clear();
    this.server$.next([]);
    if (!this.uid) { return; }
    try { this.cleared = new Set(JSON.parse(localStorage.getItem(`deepdive.tasks.cleared.${this.uid}`) || '[]')); } catch { this.cleared = new Set(); }
    const backend = this.backend;
    if (!backend?.mineSet$) { return; }
    const sub = backend.mineSet$('tasks').pipe(debounceTime(400)).subscribe(() => this.refreshServer(), () => null);
    // places and estimates change as others' work moves on: read again each half minute while something waits or runs
    sub.add(interval(30000).subscribe(() => { if (this.server$.value.some(t => t.status === 'queued' || t.status === 'running')) { this.refreshServer(); } }));
    this.serverSub = sub;
  }

  refreshServer(): Promise<void> {
    return this.backend.platformApi.tasks.list().then((r: { tasks: ServerTask[] }) => this.zone.run(() => {
      const first = !this.lastStatus.size;
      for (const t of r.tasks) {
        const was = this.lastStatus.get(t.id);
        const ended = ['done', 'failed', 'cancelled'].includes(t.status);
        if (!first && ended && (was === 'queued' || was === 'running') && !this.followedHere(t)) { this.toastServer(t); }
        this.lastStatus.set(t.id, t.status);
      }
      this.server$.next(r.tasks.filter(t => !this.cleared.has(t.id)));
    })).catch(() => null);
  }

  /** Followed by a task of this page (its work record, or the record it is about): that one says when it ends. */
  followedHere(t: ServerTask): boolean {
    return this.tasks$.value.some(l => !!l.follow && (l.follow.path === `work/${t.id}` || (!!t.subject && l.follow.path === t.subject)));
  }

  /** A task of this page that is the same work as one in the server's list (shown once: as the server's). */
  sameAsServer(l: BgTask, server: ServerTask[]): boolean {
    return !!l.follow && server.some(t => (t.status === 'queued' || t.status === 'running')
      && (l.follow.path === `work/${t.id}` || (!!t.subject && l.follow.path === t.subject)));
  }

  private toastServer(t: ServerTask): void {
    // routine work a page asked for by itself finishes quietly (still in the task list); a failure still says so
    if (t.status === 'done' && QUIET_DONE.has((t as any).type)) { return; }
    if (t.status === 'done') { this.announceDone(t.title, workText(t), serverLink(t) || undefined); return; }
    this.announceFailed(t.title, t.error || (t.status === 'cancelled' ? 'Cancelled' : 'It failed'), serverLink(t) || undefined,
                        t.status === 'failed' ? () => this.retryServer(t) : undefined);
  }

  /** The panel has been looked at: the dot goes. */
  seen(): void { this.unseen$.next(null); }

  /** A finish, told once: finishes within a moment of each other are grouped in one message. */
  private announceDone(title: string, message: string, link?: any[]): void {
    if (this.unseen$.value !== 'bad') { this.unseen$.next('ok'); }
    this.finishedSoon.push({ title, message, link });
    clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => this.zone.run(() => this.flushDone()), 1500);
  }

  private flushDone(): void {
    const list = this.finishedSoon;
    this.finishedSoon = [];
    if (!list.length) { return; }
    if (list.length === 1) {
      const f = list[0];
      const t = this.toastr.success(f.message, f.title, { timeOut: 6000, payload: { actions: f.link ? [{ id: 'open', label: 'Open' }] : [] } } as any);
      t.onAction.subscribe(() => this.zone.run(() => f.link && this.router.navigate(f.link)));
      if (f.link) { t.onTap.subscribe(() => this.zone.run(() => this.router.navigate(f.link))); }
      return;
    }
    const lines = list.slice(0, 3).map(f => `${f.title}: ${f.message}`);
    if (list.length > 3) { lines.push(`and ${list.length - 3} more`); }
    const t = this.toastr.success('', `${list.length} tasks finished`, { timeOut: 8000, payload: { list: lines, actions: [{ id: 'all', label: 'Show all' }] } } as any);
    t.onAction.subscribe(() => this.zone.run(() => this.openPanel$.next()));
  }

  /** A failure: told at once, and kept until closed, with Try again when it can be. */
  private announceFailed(title: string, message: string, link?: any[], retry?: () => void): void {
    this.unseen$.next('bad');
    const actions = [retry ? { id: 'retry', label: 'Try again' } : null, link ? { id: 'open', label: 'Open' } : null].filter(Boolean);
    const t = this.toastr.error(message, title, { timeOut: 0, extendedTimeOut: 0, tapToDismiss: false, payload: { actions } } as any);
    t.onAction.subscribe((a: any) => this.zone.run(() => a === 'retry' ? retry?.() : link && this.router.navigate(link)));
  }

  cancelServer(t: ServerTask): Promise<void> {
    return this.backend.platformApi.tasks.cancel(t.id).then(() => this.refreshServer())
      .catch((e: any) => { this.toastr.error(e?.message || 'Could not cancel it', t.title); });
  }

  retryServer(t: ServerTask): Promise<void> {
    return this.backend.platformApi.tasks.retry(t.id).then(() => { this.clearServer([t.id]); return this.refreshServer(); })
      .catch((e: any) => { this.toastr.error(e?.message || 'Could not queue it again', t.title); });
  }

  moveServer(t: ServerTask, to: 'up' | 'down' | 'first' | 'last'): Promise<void> {
    return this.backend.platformApi.tasks.move(t.id, to).then(() => this.refreshServer())
      .catch((e: any) => { this.toastr.error(e?.message || 'Could not move it', t.title); });
  }

  private clearServer(ids: string[]): void {
    ids.forEach(id => this.cleared.add(id));
    try { localStorage.setItem(`deepdive.tasks.cleared.${this.uid}`, JSON.stringify(Array.from(this.cleared).slice(-200))); } catch { /* this tab only */ }
    this.server$.next(this.server$.value.filter(t => !this.cleared.has(t.id)));
  }

  /** A running task of this kind about this thing (e.g. { projectId }), for a page that comes back to it. */
  find(match: (t: BgTask) => boolean): BgTask | undefined { return this.tasks$.value.find(t => t.status === 'running' && match(t)); }

  start(t: { title: string, detail?: string, progress?: number | null, link?: any[], meta?: any, inBrowser?: boolean }): TaskHandle {
    const task: BgTask = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, status: 'running', startedAt: Date.now(),
                           inBrowser: t.inBrowser !== false, progress: null, ...t };
    this.set([task, ...this.tasks$.value]);
    return this.handle(task.id);
  }

  /** Follow server work that was started elsewhere (e.g. tiling started again). */
  followOnly(t: { title: string, link?: any[], meta?: any }, kind: string, path: string): TaskHandle {
    const h = this.start({ ...t, inBrowser: false });
    h.follow(kind, path);
    return h;
  }

  clearFinished(): void {
    this.set(this.tasks$.value.filter(t => t.status === 'running'));
    this.clearServer(this.server$.value.filter(t => t.status !== 'queued' && t.status !== 'running').map(t => t.id));
  }

  open(t: BgTask): void { if (t.link) { this.router.navigate(t.link); } }

  private handle(id: string): TaskHandle {
    return {
      id,
      update: patch => this.patch(id, patch),
      done: (message, link) => this.finish(id, 'done', message, link),
      fail: message => this.finish(id, 'failed', message),
      follow: (kind, path) => {
        const t = this.get(id);
        if (!t || t.status !== 'running') { return; }
        this.patch(id, { follow: { kind, path, since: Date.now() }, inBrowser: false, progress: null });
        this.watch(this.get(id));
      },
    };
  }

  private watch(t: BgTask): void {
    const read = FOLLOWERS[t.follow.kind];
    if (!read || Date.now() - t.startedAt > FOLLOW_GIVE_UP_MS) { this.finish(t.id, 'failed', 'Lost track of it: check the page'); return; }
    this.watches.get(t.id)?.unsubscribe();
    let last: any;
    const judge = () => this.zone.run(() => {
      const s = read(last, t.follow.since);
      if (s.status === 'running') { this.patch(t.id, { detail: s.detail ?? this.get(t.id)?.detail, progress: s.progress ?? null }); return; }
      this.finish(t.id, s.status, s.message);
    });
    // on the platform API: the record from its live socket (the backend, looked up late: it may need this service)
    const backend: any = this.injector.get(BackendServiceToken, null);
    const record$ = backend.followPath$(t.follow.path);
    const sub = record$.subscribe(rec => { last = rec; judge(); },
      () => this.finish(t.id, 'failed', 'Lost track of it: check the page'));
    // a job that stopped writes nothing more: judged again each minute, so it is seen to have stopped
    sub.add(interval(60000).subscribe(() => { if (last !== undefined) { judge(); } }));
    this.watches.set(t.id, sub);
  }

  private finish(id: string, status: 'done' | 'failed', message: string, link?: any[]): void {
    const t = this.get(id);
    if (!t || t.status !== 'running') { return; }              // finishing twice (reply and record both) is fine
    this.watches.get(id)?.unsubscribe();
    this.watches.delete(id);
    this.patch(id, { status, message, endedAt: Date.now(), progress: status === 'done' ? 100 : t.progress, ...(link ? { link } : {}) });
    const done = this.get(id);
    if (status === 'done') { this.announceDone(t.title, message, done.link); } else { this.announceFailed(t.title, message, done.link); }
  }

  private get(id: string): BgTask | undefined { return this.tasks$.value.find(t => t.id === id); }

  private patch(id: string, patch: Partial<BgTask>): void {
    this.set(this.tasks$.value.map(t => t.id === id ? { ...t, ...patch } : t));
  }

  private set(list: BgTask[]): void {
    const running = list.filter(t => t.status === 'running');
    const finished = list.filter(t => t.status !== 'running').sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0)).slice(0, KEEP_FINISHED);
    const next = [...running, ...finished];
    this.tasks$.next(next);
    this.save(next);
  }

  private key(): string { return `deepdive.tasks.${this.uid}`; }

  private save(list: BgTask[]): void {
    if (!this.uid) { return; }
    try { localStorage.setItem(this.key(), JSON.stringify(list)); } catch { /* storage unavailable: tasks live for this tab only */ }
  }

  /** Tasks from before a reload: work done in the browser stopped with it; server work is followed again. */
  private restore(): BgTask[] {
    let list: BgTask[] = [];
    try { list = JSON.parse(localStorage.getItem(this.key()) || '[]'); } catch { list = []; }
    return (Array.isArray(list) ? list : []).map(t => t.status === 'running' && t.inBrowser && !t.follow
      ? { ...t, status: 'failed' as const, endedAt: Date.now(),
          message: t.meta?.kind === 'upload' ? 'Stopped when the page was closed or reloaded: choose the same files again to carry on (those already sent are skipped)'
                 : t.meta?.kind === 'model' ? 'Stopped when the page was closed or reloaded: choose the same file again to carry on where it stopped'
                 : 'Stopped when the page was closed or reloaded' } : t);
  }
}
