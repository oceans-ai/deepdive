import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { interval, Subscription } from 'rxjs';
import { BackendService } from '../services/backend.service';

type Cls = 'light' | 'medium' | 'heavy';
const CLASSES: Cls[] = ['light', 'medium', 'heavy'];
const CLASS_TEXT: Record<Cls, string> = {
  light: 'Quick record jobs, thumbnails, emails',
  medium: 'Temperatures, scans, preparing and placing data sets, reading drawings',
  heavy: 'Placing a whole asset, tiling 3D models; later photogrammetry and AI',
};
const POOL_TEXT: Record<string, string> = {
  processing: 'Preparing and placing data sets', thermal: 'Temperatures and scans', 'plant-layout': 'Reading plant layout drawings', '3d': '3D models',
  check: 'Queue checks (tests)', llm: 'Switching the language model', documents: 'Reading standards and procedures',
};

/**
 * The operators' Processing card (/operator; functions/src/work/processing.ts): what runs and waits across everyone,
 * by class and pool, each organisation's share, the runners' machines, and the limits (with what the machines suggest).
 * Operators see the kind of each piece of work and its organisation, never its title or who queued it. Read again
 * every ten seconds.
 */
@Component({
  selector: 'app-processing-card',
  template: `
    <div class="pc__head">
      <h2>Background processing</h2>
      @if (v) {
        <span class="sub" data-part="machine">
          @if (v.runners.length) {
            {{ v.runners.length }} {{ v.runners.length === 1 ? 'runner' : 'runners' }} · {{ v.machine.cores }} cores · {{ v.machine.memGB }} GB
          } @else {
            <span class="bad">No runner is running: work waits in the queue</span>
          }
        </span>
      }
    </div>
    @if (v) {
      <div class="pc__classes">
        @for (c of classes; track c) {
          <div class="pc__class" [attr.data-class]="c" [title]="classText[c]">
            <div class="pc__label">{{ c }}</div>
            <div class="pc__num"><b>{{ v.classes[c].running }}</b> / {{ v.classes[c].limit }} running</div>
            <div class="sub">{{ v.classes[c].waiting }} waiting</div>
          </div>
        }
      </div>

      <h3>Pools</h3>
      <table class="pc__table" data-part="pools">
        <thead><tr><th>Pool</th><th class="n">Running</th><th class="n">Waiting</th><th></th></tr></thead>
        <tbody>
          @for (p of v.pools; track p.pool) {
            <tr [attr.data-pool]="p.pool">
              <td>{{ poolText(p.pool) }} @if (p.paused) { <span class="tag">paused</span> }</td>
              <td class="n">{{ p.running }}</td><td class="n">{{ p.waiting }}</td>
              <td class="act"><button mat-button (click)="pause(p)" [disabled]="busy">{{ p.paused ? 'Resume' : 'Pause' }}</button></td>
            </tr>
          }
        </tbody>
      </table>

      <h3>Running and waiting ({{ v.tasks.length }})</h3>
      @if (v.tasks.length) {
        <table class="pc__table" data-part="work">
          <thead><tr><th>Work</th><th>Organisation</th><th>Class</th><th>State</th><th></th></tr></thead>
          <tbody>
            @for (t of v.tasks; track t.id) {
              <tr [attr.data-work]="t.id" [attr.data-status]="t.status">
                <td>{{ t.kind }}@if (t.priority) { <span class="tag">first</span> }</td>
                <td>{{ t.org || '—' }}</td>
                <td>{{ t.cls }}</td>
                <td>{{ state(t) }}</td>
                <td class="act">
                  @if (t.status === 'queued' && !t.priority) {
                    <button mat-button (click)="front(t)" [disabled]="busy">Move to front</button>
                  }
                  @if (!t.cancelling) {
                    <button mat-button (click)="cancel(t)" [disabled]="busy">Cancel</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      } @else {
        <p class="sub">Nothing is running or waiting.</p>
      }

      @if (v.orgs.length) {
        <h3>By organisation</h3>
        <table class="pc__table" data-part="orgs">
          <thead><tr><th>Organisation</th><th class="n">Medium running</th><th class="n">Heavy running</th><th class="n">Waiting</th></tr></thead>
          <tbody>
            @for (o of v.orgs; track o.orgId) {
              <tr><td>{{ o.name }}</td><td class="n">{{ o.running.medium }}</td><td class="n">{{ o.running.heavy }}</td><td class="n">{{ o.waiting }}</td></tr>
            }
          </tbody>
        </table>
      }

      <h3>Limits</h3>
      <p class="sub">How much runs at once. Work over a limit waits its turn; people with work waiting take turns.</p>
      <table class="pc__table pc__limits" data-part="limits">
        <thead><tr><th></th>@for (c of classes; track c) { <th class="n">{{ c }}</th> }</tr></thead>
        <tbody>
          @for (row of rows; track row.key) {
            <tr [attr.data-row]="row.key">
              <td>{{ row.label }}</td>
              @for (c of classes; track c) {
                <td class="n"><input type="number" min="0" max="200" [(ngModel)]="form[row.key][c]" [attr.aria-label]="row.label + ', ' + c" [attr.data-cell]="row.key + '.' + c"></td>
              }
            </tr>
          }
          @if (v.suggested) {
            <tr class="pc__suggested" data-row="suggested">
              <td>Suggested for these machines</td>
              @for (c of classes; track c) { <td class="n">{{ v.suggested[c] }}</td> }
            </tr>
          }
        </tbody>
      </table>
      <div class="pc__waiting">
        <label for="pc-waiting">Waiting work one person may have</label>
        <input id="pc-waiting" type="number" min="1" max="1000" [(ngModel)]="form.waitingPerUser">
      </div>
      <div class="pc__actions">
        @if (v.suggested) { <button mat-stroked-button (click)="useSuggested()" data-act="suggested">Use suggested</button> }
        <button mat-button (click)="defaults()" data-act="defaults">Back to defaults</button>
        <span class="grow"></span>
        <button mat-flat-button color="primary" (click)="save()" [disabled]="busy" data-act="save-limits">Save limits</button>
      </div>
    } @else {
      <p class="sub">Reading the queue…</p>
    }
  `,
  styles: [`
    :host { display: block; }
    .pc__head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; }
    h2 { margin: 0 0 12px; font-size: 1.1rem; } h3 { margin: 18px 0 8px; font-size: .95rem; }
    .sub { color: var(--dd-ink-2); font-size: .86rem; } .bad { color: var(--dd-critical); font-weight: 600; }
    .pc__classes { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
    .pc__class { border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 10px 12px; background: var(--dd-surface); }
    .pc__label { text-transform: uppercase; letter-spacing: .06em; font-size: .72rem; color: var(--dd-ink-3); font-weight: 600; }
    .pc__num { font-variant-numeric: tabular-nums; margin-top: 2px; } .pc__num b { font-size: 1.25rem; }
    .pc__table { width: 100%; border-collapse: collapse; font-size: .88rem; }
    .pc__table th, .pc__table td { text-align: left; padding: 6px; border-bottom: 1px solid var(--dd-line); }
    .pc__table th { font-size: .74rem; text-transform: uppercase; letter-spacing: .05em; color: var(--dd-ink-3); font-weight: 600; }
    .pc__table .n { text-align: right; font-variant-numeric: tabular-nums; }
    .pc__table .act { text-align: right; white-space: nowrap; }
    .pc__limits input { width: 64px; text-align: right; font: inherit; padding: 3px 6px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm);
                        background: var(--dd-surface); color: var(--dd-ink); }
    .pc__suggested td { color: var(--dd-ink-2); font-style: italic; }
    .pc__waiting { display: flex; gap: 10px; align-items: center; margin-top: 10px; font-size: .88rem; }
    .pc__waiting input { width: 72px; font: inherit; padding: 3px 6px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm);
                         background: var(--dd-surface); color: var(--dd-ink); }
    .pc__actions { display: flex; gap: 8px; align-items: center; margin-top: 12px; flex-wrap: wrap; } .grow { flex: 1; }
    .tag { font-size: .7rem; border: 1px solid var(--dd-line-strong); border-radius: 3px; padding: 0 5px; margin-left: 6px; color: var(--dd-ink-2); }
    @media (max-width: 640px) { .pc__table { display: block; overflow-x: auto; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class ProcessingCardComponent implements OnInit, OnDestroy {
  v: any = null;
  busy = false;
  readonly classes = CLASSES;
  readonly classText = CLASS_TEXT;
  readonly rows = [{ key: 'running', label: 'On the platform' }, { key: 'perUser', label: 'For one person' }, { key: 'perOrg', label: 'For one organisation' }];
  form: any = { running: {}, perUser: {}, perOrg: {}, waitingPerUser: 20 };
  private edited = false;
  private sub?: Subscription;

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  private get api() { return this.backend.platformApi.operator; }

  ngOnInit(): void {
    this.load();
    this.sub = interval(10000).subscribe(() => this.load());
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  load(): void {
    this.api.processing().then(v => this.show(v)).catch(e => { if (e?.status !== 403) { this.toastr.error(e?.message || 'Could not read the queue', 'Background processing'); } });
  }

  private show(v: any): void {
    this.v = v;
    // the form keeps what is being typed; it follows the saved limits otherwise
    if (!this.edited) {
      const L = v.limits;
      this.form = { running: { ...L.running }, perUser: { ...L.perUser }, perOrg: { ...L.perOrg }, waitingPerUser: L.waitingPerUser };
    }
    this.cd.markForCheck();
  }

  poolText(p: string): string { return POOL_TEXT[p] || p; }

  state(t: any): string {
    const mins = (ms: number) => { const m = Math.round(ms / 60000); return m < 1 ? 'under a minute' : `${m} min`; };
    if (t.status === 'running') {
      return t.cancelling ? 'Stopping' : `Running ${mins(Date.now() - (t.startedMs || Date.now()))}${t.pct != null ? ` · ${t.pct} %` : ''}${t.attempts > 1 ? ` · try ${t.attempts}` : ''}`;
    }
    return `Waiting ${mins(Date.now() - t.queuedMs)}`;
  }

  private run(p: Promise<any>, done?: string): void {
    this.busy = true; this.cd.markForCheck();
    p.then(v => { this.show(v); if (done) { this.toastr.success('', done); } })
      .catch(e => this.toastr.error(e?.message || 'It didn\'t work', 'Background processing'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  pause(p: any): void { this.run(this.api.pausePool(p.pool, !p.paused), p.paused ? 'Resumed' : 'Paused: nothing new starts in it'); }
  cancel(t: any): void { this.run(this.api.cancelWork(t.id)); }
  front(t: any): void { this.run(this.api.workToFront(t.id)); }

  useSuggested(): void {
    const s = this.v?.suggested;
    if (!s) { return; }
    this.edited = true;
    this.form.running = { ...this.form.running, medium: s.medium, heavy: s.heavy };
    this.cd.markForCheck();
  }

  defaults(): void {
    const d = this.v?.defaults;
    if (!d) { return; }
    this.edited = true;
    this.form = { running: { ...d.running }, perUser: { ...d.perUser }, perOrg: { ...d.perOrg }, waitingPerUser: d.waitingPerUser };
    this.cd.markForCheck();
  }

  save(): void {
    const f = this.form;
    this.edited = false;
    this.run(this.api.saveProcessingLimits({ running: f.running, perUser: f.perUser, perOrg: f.perOrg, waitingPerUser: f.waitingPerUser }), 'Limits saved');
  }
}
