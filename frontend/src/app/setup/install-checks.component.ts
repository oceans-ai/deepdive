import { Component, ChangeDetectionStrategy, EventEmitter, Input, OnDestroy, OnInit, Output } from '@angular/core';
import { InstallCheck, TestMailState } from '../services/platform-api';

/**
 * The installation check (functions/src/api/install-checks.ts), on the first run (/setup) and for operators
 * (/operator): each check with ok, warning or failure and what to do, a test email sent through the platform's mail
 * server, and Check again. Emits whether the installation can be used (no failures).
 */
@Component({
  selector: 'app-install-checks',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="ic">
      <div class="ic__head">
        <div class="ic__sum" role="status">
          @if (loading) { <span>Checking…</span> }
          @else if (fails) { <span class="dd-status dd-status--critical">{{ fails }} to fix</span> }
          @else if (warns) { <span class="dd-status dd-status--watch">Ready, {{ warns }} to look at</span> }
          @else if (checks.length) { <span class="dd-status dd-status--ok">Ready</span> }
        </div>
        <button mat-button type="button" (click)="refresh()" [disabled]="loading"><mat-icon>refresh</mat-icon> Check again</button>
      </div>
      @if (error) { <p class="ic__err">{{ error }}</p> }
      <ul class="ic__list">
        @for (c of checks; track c.key) {
          <li class="ic__item" [attr.data-check]="c.key" [attr.data-state]="c.state">
            <mat-icon class="ic__icon" [class]="'ic__icon ic__icon--' + c.state" [attr.aria-label]="stateText(c.state)">{{ icon(c.state) }}</mat-icon>
            <div>
              <div class="ic__label">{{ c.label }}</div>
              <div class="ic__detail">{{ c.detail }}</div>
              @if (c.fix && c.state !== 'ok') { <div class="ic__fix">{{ c.fix }}</div> }
            </div>
          </li>
        }
        <li class="ic__item" data-check="mail" [attr.data-state]="mailState?.state === 'sent' ? 'ok' : mailState?.state === 'failed' ? 'fail' : 'todo'">
          <mat-icon class="ic__icon" [class]="'ic__icon ic__icon--' + (mailState?.state === 'sent' ? 'ok' : mailState?.state === 'failed' ? 'warn' : 'todo')">
            {{ mailState?.state === 'sent' ? 'check_circle' : mailState?.state === 'failed' ? 'warning' : 'mail' }}</mat-icon>
          <div class="ic__mail">
            <div class="ic__label">Email</div>
            <div class="ic__detail">
              @switch (mailState?.state) {
                @case ('sent') { The mail server accepted the test email. Check that it reached {{ mailTo }} (and isn't in spam). }
                @case ('failed') { It wasn't sent: {{ mailState.error }} }
                @case ('waiting') { Sending… (the jobs worker sends it) }
                @default { Invitations and notifications go by email. Send a test to make sure they arrive. }
              }
            </div>
            @if (mailState?.state === 'failed') {
              <div class="ic__fix">Set the mail server on the Email step (or Operator › Email), and check that the jobs worker runs.</div>
            }
            @if (mailState?.state === 'waiting' && waited > 20) {
              <div class="ic__fix">Still waiting: is the jobs worker running?</div>
            }
            <div class="ic__send">
              <input class="ic__to" type="email" [(ngModel)]="mailTo" name="mailTo" placeholder="you@example.com" aria-label="Send the test email to">
              <button mat-stroked-button type="button" (click)="sendMail()" [disabled]="!mailTo || mailState?.state === 'waiting'">Send test email</button>
            </div>
          </div>
        </li>
      </ul>
    </div>`,
  styles: [`
    .ic__head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; }
    .ic__head button mat-icon { font-size: 18px; width: 18px; height: 18px; vertical-align: -4px; }
    .ic__err { color: var(--dd-critical); }
    .ic__list { list-style: none; margin: 0; padding: 0; display: grid; }
    .ic__item { display: grid; grid-template-columns: 24px minmax(0, 1fr); gap: 10px; padding: 10px 0; border-top: 1px solid var(--dd-line); }
    .ic__icon { font-size: 20px; width: 20px; height: 20px; margin-top: 1px; }
    .ic__icon--ok { color: var(--dd-ok); } .ic__icon--warn { color: var(--dd-watch); } .ic__icon--fail { color: var(--dd-critical); }
    .ic__icon--todo, .ic__icon--off { color: var(--dd-ink-3); }
    .ic__label { font-weight: 600; }
    .ic__detail { color: var(--dd-ink-2); font-size: 0.9rem; overflow-wrap: anywhere; }
    .ic__fix { font-size: 0.86rem; margin-top: 3px; padding: 4px 8px; background: var(--dd-raised); border-radius: var(--dd-radius-sm); }
    .ic__send { display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
    .ic__to { flex: 1 1 200px; font: inherit; padding: 6px 8px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm);
      background: var(--dd-surface); color: var(--dd-ink); }
  `],
})
export class InstallChecksComponent implements OnInit, OnDestroy {
  /** Runs the check (the setup's, with its code, or the operators'). */
  @Input() run: () => Promise<InstallCheck[]>;
  @Input() sendTest: (to: string) => Promise<{ id: string }>;
  @Input() testState: (id: string) => Promise<TestMailState>;
  @Input() mailTo = '';
  /** Whether the installation can be used: no failures. */
  @Output() ready = new EventEmitter<boolean>();
  /** The checks, as they came back. */
  @Output() checked = new EventEmitter<InstallCheck[]>();

  checks: InstallCheck[] = [];
  loading = false;
  error = '';
  mailState: TestMailState | null = null;
  waited = 0;
  private timer: any = null;

  get fails(): number { return this.checks.filter(c => c.state === 'fail').length; }
  get warns(): number { return this.checks.filter(c => c.state === 'warn').length; }

  ngOnInit(): void { this.refresh(); }
  ngOnDestroy(): void { clearTimeout(this.timer); }

  icon(s: string): string { return s === 'ok' ? 'check_circle' : s === 'warn' ? 'warning' : s === 'off' ? 'remove_circle_outline' : 'error'; }
  stateText(s: string): string { return s === 'ok' ? 'Working' : s === 'warn' ? 'Needs a look' : s === 'off' ? 'Not running (optional)' : 'Needs fixing'; }

  refresh(): void {
    this.loading = true; this.error = '';
    this.run().then(c => { this.checks = c; this.ready.emit(!this.fails); this.checked.emit(c); })
      .catch(e => { this.error = e.message; this.ready.emit(false); })
      .finally(() => this.loading = false);
  }

  sendMail(): void {
    clearTimeout(this.timer);
    this.mailState = { state: 'waiting' }; this.waited = 0;
    this.sendTest(this.mailTo.trim()).then(r => this.poll(r.id)).catch(e => this.mailState = { state: 'failed', error: e.message });
  }

  private poll(id: string): void {
    this.timer = setTimeout(() => {
      this.waited += 2;
      this.testState(id).then(s => {
        this.mailState = s;
        if (s.state === 'waiting' && this.waited < 120) { this.poll(id); }
      }).catch(e => this.mailState = { state: 'failed', error: e.message });
    }, 2000);
  }
}
