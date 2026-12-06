import { ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MailProvider, MailSaved, MailSettingsView, MailTest, MailView } from '../services/platform-api';

/** How the component reads, tests and saves (the setup's, with its code, or the operators'). */
export interface MailApi {
  read(): Promise<MailView>;
  test(b: any): Promise<MailTest>;
  save(b: any): Promise<MailSaved>;
  reset?(): Promise<MailSaved>;
}

/**
 * The installation's mail server (functions/src/mail-settings.ts; help: email-provider): on /setup's Email step and the
 * Operator page's Email tab. Pick a provider (its server, port and encryption filled in, and what to have ready), the
 * account and the sender; send a test, which shows the server's own reply when it fails; save. Sign-in's emails
 * (password resets, account set-up) go through the same server. The password is never shown again.
 */
@Component({
  selector: 'app-mail-settings',
  imports: [FormsModule, MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!view && !error) { <p class="ms__muted">Reading the mail server…</p> }
    @if (view) {
      <p class="ms__now" data-part="mail-now">
        <mat-icon [class.ok]="!cur.outbox && cur.host" [class.warn]="cur.outbox || !cur.host">{{ cur.host && !cur.outbox ? 'mark_email_read' : 'outbox' }}</mat-icon>
        @if (cur.outbox) { <span>No mail server yet: emails are kept on this machine (the outbox), not delivered.</span> }
        @else if (!cur.host) { <span>No mail server set: no emails can be sent.</span> }
        @else { <span>In use: <b>{{ providerName(cur.provider) }}</b>, {{ cur.host }}:{{ cur.port }}, sending as {{ cur.fromAddress }}
          <span class="ms__muted">({{ cur.source === 'platform' ? 'set here' : 'from the installer' }})</span></span> }
      </p>

      <form class="ms" (ngSubmit)="save()" #f="ngForm" autocomplete="off">
        <label class="ms__lbl" for="ms-provider">Your email provider</label>
        <select id="ms-provider" name="provider" [(ngModel)]="form.provider" (ngModelChange)="pick($event)" data-field="mail-provider">
          @for (p of view.providers; track p.key) { <option [value]="p.key">{{ p.name }}</option> }
        </select>
        @if (provider; as p) {
          <div class="ms__note" data-part="mail-note">
            <div><b>User name:</b> {{ p.user }}</div>
            <div><b>Password:</b> {{ p.password }}</div>
            <div>{{ p.note }}</div>
            <a [href]="'/help/email-provider'" target="_blank" rel="noopener">Where to find these</a>
          </div>
        }
        <div class="ms__row">
          <div class="ms__grow"><label class="ms__lbl" for="ms-host">Server</label>
            <input id="ms-host" name="host" [(ngModel)]="form.host" required placeholder="smtp.example.com" data-field="mail-host"></div>
          <div><label class="ms__lbl" for="ms-port">Port</label>
            <input id="ms-port" name="port" type="number" [(ngModel)]="form.port" required min="1" max="65535" class="ms__port" data-field="mail-port"></div>
          <div><label class="ms__lbl" for="ms-sec">Encryption</label>
            <select id="ms-sec" name="security" [(ngModel)]="form.security" data-field="mail-security">
              <option value="starttls">STARTTLS (usually port 587)</option><option value="tls">TLS (usually port 465)</option><option value="none">None (a server on your own network)</option>
            </select></div>
        </div>
        <div class="ms__row">
          <div class="ms__grow"><label class="ms__lbl" for="ms-user">User name</label>
            <input id="ms-user" name="user" [(ngModel)]="form.user" [readonly]="!!provider?.fixedUser" [placeholder]="provider?.user || ''" autocomplete="off" data-field="mail-user"></div>
          <div class="ms__grow"><label class="ms__lbl" for="ms-pass">Password or key</label>
            <input id="ms-pass" name="password" type="password" [(ngModel)]="form.password" autocomplete="new-password" data-field="mail-password"
                   [placeholder]="keeps ? 'Set (' + (cur.passwordHint || '…') + '): leave empty to keep it' : (provider?.password || '')"></div>
        </div>
        <div class="ms__row">
          <div class="ms__grow"><label class="ms__lbl" for="ms-from">Send as (address)</label>
            <input id="ms-from" name="fromAddress" type="email" [(ngModel)]="form.fromAddress" required placeholder="deepdive@yourcompany.com" data-field="mail-from"></div>
          <div class="ms__grow"><label class="ms__lbl" for="ms-name">Sender's name</label>
            <input id="ms-name" name="fromName" [(ngModel)]="form.fromName" placeholder="deepdive" data-field="mail-from-name"></div>
        </div>

        <label class="ms__lbl" for="ms-to">Send a test to</label>
        <div class="ms__test">
          <input id="ms-to" type="email" name="to" [(ngModel)]="to" placeholder="you@example.com" aria-label="Send the test email to" data-field="mail-test-to">
          <button mat-stroked-button type="button" (click)="test()" [disabled]="busy || !to || !f.valid" data-act="mail-test">Send a test</button>
          <button mat-flat-button color="primary" type="submit" [disabled]="busy || !f.valid" data-act="mail-save">Save</button>
        </div>
        @if (result) {
          <div class="ms__result" [class.ok]="result.ok" [class.bad]="!result.ok" role="status" data-part="mail-result" [attr.data-ok]="result.ok">
            @if (result.ok) { Sent: the server accepted it. Check that it reached {{ testedTo }}, and isn't in spam. }
            @else {
              <div><b>Not sent.</b> {{ result.hint }}</div>
              <div class="ms__reply">The server said: {{ result.error }}</div>
            }
          </div>
        }
        @if (saved) {
          <div class="ms__result" [class.ok]="saved.signIn.ok" [class.bad]="!saved.signIn.ok" role="status" data-part="mail-saved">
            @if (saved.signIn.ok) { Saved. Every email goes through it from now on, password resets and account set-up too. }
            @else { Saved for the platform's emails, but sign-in's couldn't be set: {{ saved.signIn.error }} }
          </div>
        }
        @if (error) { <p class="ms__err" role="alert">{{ error }}</p> }
        @if (api.reset && cur.source === 'platform') {
          <button mat-button type="button" class="ms__reset" (click)="reset()" [disabled]="busy" data-act="mail-reset">Use the installer's settings again</button>
        }
      </form>
    }
    @if (error && !view) { <p class="ms__err" role="alert">{{ error }}</p> }
  `,
  styles: [`
    :host { display: block; }
    .ms { display: grid; gap: 10px; }
    .ms__now { display: flex; gap: 8px; align-items: flex-start; margin: 0 0 12px; }
    .ms__now mat-icon.ok { color: var(--dd-ok); } .ms__now mat-icon.warn { color: var(--dd-watch); }
    .ms__lbl { display: block; font-size: 0.8rem; color: var(--dd-ink-2); margin-bottom: 3px; }
    .ms input, .ms select { width: 100%; box-sizing: border-box; font: inherit; padding: 7px 9px; border: 1px solid var(--dd-line-strong);
      border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
    .ms input[readonly] { background: var(--dd-raised); }
    .ms__row { display: flex; gap: 10px; flex-wrap: wrap; } .ms__row > div { min-width: 120px; } .ms__grow { flex: 1 1 200px; }
    .ms__port { width: 90px !important; }
    .ms__note { font-size: 0.86rem; padding: 8px 10px; background: var(--dd-raised); border-radius: var(--dd-radius-sm); display: grid; gap: 3px; }
    .ms__note a { color: var(--dd-primary); }
    .ms__test { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 4px; }
    .ms__test input { flex: 1 1 200px; width: auto; }
    .ms__result { padding: 8px 10px; border-radius: var(--dd-radius-sm); font-size: 0.9rem; border: 1px solid var(--dd-line); }
    .ms__result.ok { border-color: var(--dd-ok); } .ms__result.bad { border-color: var(--dd-critical); }
    .ms__reply { font-family: var(--dd-font-mono); font-size: 0.8rem; color: var(--dd-ink-2); margin-top: 4px; overflow-wrap: anywhere; }
    .ms__muted { color: var(--dd-ink-2); font-size: 0.85rem; }
    .ms__err { color: var(--dd-critical); }
    .ms__reset { justify-self: start; }
  `],
})
export class MailSettingsComponent implements OnInit {
  @Input({ required: true }) api!: MailApi;
  /** Where a test goes, to start with (the person's own address). */
  @Input() set mailTo(v: string) { if (v && !this.to) { this.to = v; } }
  @Output() savedChange = new EventEmitter<MailSaved>();

  view: MailView | null = null;
  form: any = {};
  to = ''; testedTo = '';
  busy = false; error = '';
  result: MailTest | null = null;
  saved: MailSaved | null = null;

  constructor(private cd: ChangeDetectorRef) { }

  get cur(): MailSettingsView { return this.view!.mail; }
  get provider(): MailProvider | undefined { return this.view?.providers.find(p => p.key === this.form.provider); }
  /** The stored password stays when the account is the same and none is typed. */
  get keeps(): boolean { return this.cur.source === 'platform' && this.cur.hasPassword && this.form.user === this.cur.user && this.form.host === this.cur.host; }

  ngOnInit(): void { this.load(); }

  private load(): void {
    this.api.read().then(v => {
      this.view = v;
      const m = v.mail, set = m.host && !m.outbox;
      this.form = set ? { provider: v.providers.some(p => p.key === m.provider) ? m.provider : 'own', host: m.host, port: m.port, security: m.security, user: m.user,
                          password: '', fromAddress: m.fromAddress, fromName: m.fromName }
        : { provider: 'microsoft-365', password: '', fromAddress: '', fromName: 'deepdive' };
      if (!set) { this.pick('microsoft-365'); }
      this.cd.markForCheck();
    }).catch(e => { this.error = e.message; this.cd.markForCheck(); });
  }

  providerName(key: string): string { return this.view?.providers.find(p => p.key === key)?.name || (key === 'own' ? 'Your own mail server' : key); }

  /** A provider chosen: its server, port and encryption filled in. */
  pick(key: string): void {
    const p = this.view?.providers.find(x => x.key === key);
    if (!p) { return; }
    this.form = { ...this.form, provider: key, host: p.host || (key === 'own' ? this.form.host : ''), port: p.port, security: p.security,
                  user: p.fixedUser || (this.form.user === 'apikey' ? '' : this.form.user || '') };
    this.result = null; this.saved = null;
  }

  private body(): any {
    const b: any = { ...this.form, port: Number(this.form.port) };
    if (!b.password) { delete b.password; }
    return b;
  }

  test(): void {
    this.busy = true; this.error = ''; this.result = null; this.saved = null; this.testedTo = this.to.trim();
    this.api.test({ ...this.body(), to: this.testedTo })
      .then(r => this.result = r).catch(e => this.error = e.message)
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  save(): void {
    this.busy = true; this.error = ''; this.saved = null;
    this.api.save(this.body()).then(r => {
      this.saved = r; this.view = { ...this.view!, mail: r.mail }; this.form.password = '';
      this.savedChange.emit(r);
    }).catch(e => this.error = e.message).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  reset(): void {
    if (!this.api.reset || !window.confirm('Go back to the mail server set when deepdive was installed? The one set here is removed.')) { return; }
    this.busy = true; this.error = '';
    this.api.reset().then(r => { this.saved = null; this.result = null; this.view = { ...this.view!, mail: r.mail }; this.load(); })
      .catch(e => this.error = e.message).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
}
