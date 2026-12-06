import { Component, ChangeDetectionStrategy, OnDestroy, ViewChild } from '@angular/core';
import { MatMenuTrigger } from '@angular/material/menu';
import { Router } from '@angular/router';
import { combineLatest } from 'rxjs';
import { map } from 'rxjs/operators';
import { BgTask, serverLink, TasksService, workText } from '../services/tasks.service';
import type { ServerTask } from '../services/platform-api';

interface Shown { local: BgTask[]; server: ServerTask[]; }

/**
 * The top bar's background work indicator (services/tasks.service.ts): shown while something runs or has just
 * finished; spinning with a count while work runs; its panel lists each task with its progress or result.
 * Work queued on the server comes first, from the server (its place in the queue, about how long, cancel, try again,
 * and one's own waiting work in another order); work in this tab after it.
 */
@Component({
    selector: 'app-background-tasks',
    template: `
    @if (shown$ | async; as v) {
      @if (v.local.length || v.server.length) {
        <button type="button" class="bt" [matMenuTriggerFor]="panel" [class.busy]="busy(v)" (menuOpened)="tasks.seen()"
          [attr.aria-label]="label(v)" [title]="label(v)">
          <mat-icon [class.spin]="busy(v)">{{ busy(v) ? 'sync' : failed(v) ? 'sync_problem' : 'task_alt' }}</mat-icon>
          @if (busy(v)) {
            <span class="count">{{ busy(v) }}</span>
          } @else if (tasks.unseen$ | async; as u) {
            <span class="dot" [class.bad]="u === 'bad'" aria-hidden="true"></span>
          }
        </button>
      }
      <mat-menu #panel="matMenu" class="bt-menu" xPosition="before">
        <div class="bt-panel" (click)="$event.stopPropagation()">
          <div class="bt-head">
            <b>Background work</b>
            @if (finishedCount(v)) {
              <button type="button" class="link" (click)="tasks.clearFinished()">Clear finished</button>
            }
          </div>
          @if (busy(v)) {
            <p class="hint">You can keep working: you'll get a message when each is done.</p>
          }
          <!-- what is running or waiting first (the server's, then this tab's), then what has finished -->
          @for (t of serverActive(v); track t.id) {
            <ng-container *ngTemplateOutlet="serverRow; context: { $implicit: t, v: v }"></ng-container>
          }
          @for (t of localActive(v); track byId($index, t)) {
            <ng-container *ngTemplateOutlet="localRow; context: { $implicit: t }"></ng-container>
          }
          @for (t of serverDone(v); track t.id) {
            <ng-container *ngTemplateOutlet="serverRow; context: { $implicit: t, v: v }"></ng-container>
          }
          @for (t of localDone(v); track byId($index, t)) {
            <ng-container *ngTemplateOutlet="localRow; context: { $implicit: t }"></ng-container>
          }
        </div>
      </mat-menu>
    }
    <ng-template #serverRow let-t let-v="v">
            <div class="task" [class.failed]="t.status === 'failed' || t.status === 'cancelled'" [attr.data-task]="t.id" [attr.data-status]="t.status">
              <mat-icon class="st" [class.spin]="t.status === 'running'" [class.wait]="t.status === 'queued'">{{ icon(t) }}</mat-icon>
              <div class="body">
                <div class="title">{{ t.title }}</div>
                <div class="detail">{{ detail(t) }}</div>
                @if (t.status === 'running') {
                  @if (t.progress?.pct != null) {
                    <div class="bar"><div [style.width.%]="t.progress.pct"></div></div>
                  } @else {
                    <div class="bar indeterminate"><div></div></div>
                  }
                }
                <div class="foot">
                  <span>{{ serverWhen(t) }}</span>
                  @if (t.status === 'queued' && waitingCount(v) > 1) {
                    <button type="button" class="icon" (click)="tasks.moveServer(t, 'up')" [disabled]="isFirst(v, t)" title="Earlier in my queue" aria-label="Earlier in my queue"><mat-icon>arrow_upward</mat-icon></button>
                    <button type="button" class="icon" (click)="tasks.moveServer(t, 'down')" [disabled]="isLast(v, t)" title="Later in my queue" aria-label="Later in my queue"><mat-icon>arrow_downward</mat-icon></button>
                  }
                  <span class="acts">
                    @if ((t.status === 'queued' || t.status === 'running') && !t.cancelling) {
                      <button type="button" class="link" (click)="tasks.cancelServer(t)">Cancel</button>
                    }
                    @if (t.status === 'failed' || t.status === 'cancelled') {
                      <button type="button" class="link" (click)="tasks.retryServer(t)">Try again</button>
                    }
                    @if (link(t)) {
                      <button type="button" class="link" (click)="open(t)">Open</button>
                    }
                  </span>
                </div>
              </div>
            </div>
    </ng-template>
    <ng-template #localRow let-t>
            <div class="task" [class.failed]="t.status === 'failed'">
              <mat-icon class="st" [class.spin]="t.status === 'running'">{{ t.status === 'running' ? 'sync' : t.status === 'done' ? 'check_circle' : 'error' }}</mat-icon>
              <div class="body">
                <div class="title">{{ t.title }}</div>
                <div class="detail">{{ t.status === 'running' ? (t.detail || 'Working…') : t.message }}</div>
                @if (t.status === 'running' && t.progress != null) {
                  <div class="bar"><div [style.width.%]="t.progress"></div></div>
                }
                @if (t.status === 'running' && t.progress == null) {
                  <div class="bar indeterminate"><div></div></div>
                }
                <div class="foot">
                  <span>{{ when(t) }}</span>
                  @if (t.status === 'running' && t.inBrowser) {
                    <span class="warn">Keep this tab open</span>
                  }
                  @if (t.link) {
                    <span class="acts"><button type="button" class="link" (click)="tasks.open(t)">Open</button></span>
                  }
                </div>
              </div>
            </div>
    </ng-template>`,
    styles: [`
    .bt { position: relative; border: 0; background: transparent; cursor: pointer; margin: 8px 6px 0; padding: 4px; color: var(--dd-ink-2); display: inline-flex; }
    .bt.busy { color: var(--dd-primary); }
    .count { position: absolute; top: -2px; right: -4px; background: var(--dd-primary); color: var(--dd-on-primary); border-radius: 9px; font-size: 10px; min-width: 16px; height: 16px;
             line-height: 16px; text-align: center; padding: 0 4px; font-family: var(--dd-font); }
    .dot { position: absolute; top: 2px; right: 0; width: 8px; height: 8px; border-radius: 50%; background: var(--dd-ok); box-shadow: 0 0 0 2px var(--dd-top); }
    .dot.bad { background: var(--dd-critical); }
    .spin { animation: bt-spin 1.2s linear infinite; }
    @keyframes bt-spin { from { transform: rotate(0deg); } to { transform: rotate(-360deg); } }
    .bt-panel { width: 360px; max-width: calc(100vw - 32px); padding: 8px 14px; font-family: var(--dd-font); font-size: 0.82rem; }
    .bt-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
    .hint { color: var(--dd-ink-2); font-size: 0.76rem; margin: 0 0 6px; }
    .link { border: 0; background: none; color: var(--dd-primary); cursor: pointer; font: inherit; padding: 0; }
    .task { display: flex; gap: 8px; padding: 8px 0; border-top: 1px solid var(--dd-line); }
    .st { font-size: 18px; width: 18px; height: 18px; color: var(--dd-primary); flex: none; margin-top: 1px; }
    .task.failed .st { color: var(--dd-critical); } .task:not(.failed) .st:not(.spin) { color: var(--dd-ok); }
    .body { flex: 1; min-width: 0; } .title { font-weight: 600; color: var(--dd-ink); overflow-wrap: anywhere; }
    .detail { color: var(--dd-ink-2); overflow-wrap: anywhere; } .task.failed .detail { color: var(--dd-critical); }
    .bar { height: 4px; background: var(--dd-raised); border-radius: 2px; margin: 5px 0 2px; overflow: hidden; position: relative; }
    .bar div { height: 100%; background: var(--dd-primary); transition: width 0.3s; }
    .bar.indeterminate div { position: absolute; width: 35%; animation: bt-slide 1.4s ease-in-out infinite; }
    @keyframes bt-slide { from { left: -35%; } to { left: 100%; } }
    .foot { display: flex; gap: 10px; align-items: center; color: var(--dd-ink-3); font-size: 0.72rem; margin-top: 2px; } .warn { color: var(--dd-watch); }
    .foot .acts { margin-left: auto; display: inline-flex; gap: 10px; } .foot .link { font-size: 0.76rem; }
    .icon { border: 0; background: none; padding: 0; cursor: pointer; color: var(--dd-ink-2); display: inline-flex; }
    .icon:disabled { opacity: 0.35; cursor: default; } .icon mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .st.wait { color: var(--dd-ink-3) !important; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class BackgroundTasksComponent implements OnDestroy {
  /** The server's work, then this tab's (a task here following the server's same work is shown once, as the server's). */
  readonly shown$ = combineLatest([this.tasks.tasks$, this.tasks.server$]).pipe(
    map(([local, server]) => ({ server: [...server].sort(serverOrder), local: local.filter(l => !this.tasks.sameAsServer(l, server)) }) as Shown));

  @ViewChild(MatMenuTrigger) trigger?: MatMenuTrigger;
  private sub = this.tasks.openPanel$.subscribe(() => this.trigger?.openMenu());

  constructor(public tasks: TasksService, private router: Router) { }

  ngOnDestroy(): void { this.sub.unsubscribe(); }

  byId(_: number, t: BgTask): string { return t.id; }

  busy(v: Shown): number {
    return v.local.filter(t => t.status === 'running').length + v.server.filter(t => t.status === 'queued' || t.status === 'running').length;
  }
  failed(v: Shown): boolean { return v.local.some(t => t.status === 'failed') || v.server.some(t => t.status === 'failed'); }
  finishedCount(v: Shown): number { return v.local.length + v.server.length - this.busy(v); }

  label(v: Shown): string {
    const n = this.busy(v);
    return n ? `${n} running or waiting in the background` : 'Background work (finished)';
  }

  // ---------- the server's work

  serverActive(v: Shown): ServerTask[] { return v.server.filter(t => t.status === 'queued' || t.status === 'running'); }
  serverDone(v: Shown): ServerTask[] { return v.server.filter(t => t.status !== 'queued' && t.status !== 'running'); }
  localActive(v: Shown): BgTask[] { return v.local.filter(t => t.status === 'running'); }
  localDone(v: Shown): BgTask[] { return v.local.filter(t => t.status !== 'running'); }

  waiting(v: Shown): ServerTask[] {
    return v.server.filter(t => t.status === 'queued').sort((a, b) => a.position - b.position);
  }
  waitingCount(v: Shown): number { return this.waiting(v).length; }
  isFirst(v: Shown, t: ServerTask): boolean { return this.waiting(v)[0]?.id === t.id; }
  isLast(v: Shown, t: ServerTask): boolean { const w = this.waiting(v); return w[w.length - 1]?.id === t.id; }

  icon(t: ServerTask): string {
    return t.status === 'queued' ? 'schedule' : t.status === 'running' ? 'sync' : t.status === 'done' ? 'check_circle' : t.status === 'cancelled' ? 'block' : 'error';
  }

  detail(t: ServerTask): string {
    if (t.status === 'queued') {
      const again = t.progress?.text && /again/i.test(t.progress.text) ? t.progress.text : '';
      return again || [`Waiting: ${ordinal(t.position)} in line`, t.estimateMs != null ? `done in about ${duration(t.estimateMs)}` : ''].filter(Boolean).join(' · ');
    }
    if (t.status === 'running') {
      if (t.cancelling) { return 'Stopping…'; }
      const left = t.estimateMs == null ? (t.overdue ? 'taking longer than usual' : '') : t.estimateMs < 60000 ? 'under a minute left' : `about ${duration(t.estimateMs)} left`;
      return [t.progress?.text || 'Working…', left].filter(Boolean).join(' · ');
    }
    if (t.status === 'done') { return workText(t); }
    return t.error || (t.status === 'cancelled' ? 'Cancelled' : 'It failed');
  }

  serverWhen(t: ServerTask): string {
    const at = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (t.status === 'queued') { return `Queued ${at(t.queuedMs)}`; }
    if (t.status === 'running') { return `Started ${at(t.startedMs || t.queuedMs)}`; }
    return `Took ${duration((t.finishedMs || Date.now()) - (t.startedMs || t.queuedMs))}`;
  }

  link(t: ServerTask): any[] | null { return serverLink(t); }
  open(t: ServerTask): void { const l = serverLink(t); if (l) { this.router.navigate(l); } }

  when(t: BgTask): string {
    const mins = Math.round(((t.endedAt || Date.now()) - t.startedAt) / 60000);
    const took = mins < 1 ? 'under a minute' : mins === 1 ? '1 minute' : `${mins} minutes`;
    return t.status === 'running' ? `Started ${new Date(t.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : `Took ${took}`;
  }
}

/** Running first, then waiting in line, then finished (latest first). */
function serverOrder(a: ServerTask, b: ServerTask): number {
  const rank = (t: ServerTask) => t.status === 'running' ? 0 : t.status === 'queued' ? 1 : 2;
  return rank(a) - rank(b) || (rank(a) === 1 ? a.position - b.position : (b.finishedMs || 0) - (a.finishedMs || 0));
}

/** "under a minute", "4 minutes", "1 h 20 min". */
function duration(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 1) { return 'under a minute'; }
  if (mins < 60) { return mins === 1 ? '1 minute' : `${mins} minutes`; }
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as any)[n % 10] || 'th';
  return `${n}${s}`;
}
