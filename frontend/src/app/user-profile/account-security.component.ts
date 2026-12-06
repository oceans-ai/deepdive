import { Component, ChangeDetectionStrategy, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { SignInService } from '../services/sign-in.service';
import { ConfirmDialog } from '../shared/confirm-dialog';

/**
 * Sign-in and security, in the app (onboarding O4; functions/src/api/my-account.ts): the email one signs in with, the
 * password (changed here, checked against the current one), second steps (authenticator apps and passkeys: removed
 * here, added through Keycloak's set-up step and straight back), the sessions one is signed in with (signed out here,
 * one or all the others), and company sign-in. Keycloak's own account pages are switched off.
 */
@Component({
  selector: 'app-account-security',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (error) { <p class="err">{{ error }}</p> }
    @if (acct; as a) {
      <div class="as">
        <section class="as__part" data-part="email">
          <h3>Email</h3>
          <div class="as__line"><span class="mono">{{ a.email }}</span>
            @if (a.emailVerified) { <span class="dd-status dd-status--ok">Verified</span> } @else { <span class="dd-status dd-status--watch">Not verified</span> }</div>
          <p class="hint">You sign in with this address. To change it, ask your organisation's administrator.</p>
          @if (a.companySignIn.length) {
            <p class="hint" data-part="company"><mat-icon>domain</mat-icon> You also sign in through your company ({{ a.companySignIn.join(', ') }}): its own password and checks apply there.</p>
          }
        </section>

        <section class="as__part" data-part="password">
          <h3>Password</h3>
          @if (a.password.set) {
            <p class="hint">Set {{ a.password.since ? (a.password.since | date:'d MMM y') : '' }}.</p>
            @if (!changing) { <button mat-stroked-button (click)="changing = true" data-act="change-password">Change password</button> }
            @else {
              <form class="as__form" (ngSubmit)="changePassword()">
                <mat-form-field appearance="outline"><mat-label>Current password</mat-label>
                  <input matInput type="password" name="current" [(ngModel)]="pw.current" autocomplete="current-password" id="pw-current"></mat-form-field>
                <mat-form-field appearance="outline"><mat-label>New password</mat-label>
                  <input matInput type="password" name="next" [(ngModel)]="pw.next" autocomplete="new-password" id="pw-next"></mat-form-field>
                <mat-form-field appearance="outline"><mat-label>Repeat the new password</mat-label>
                  <input matInput type="password" name="again" [(ngModel)]="pw.again" autocomplete="new-password" id="pw-again"></mat-form-field>
                @if (needOtp) {
                  <mat-form-field appearance="outline"><mat-label>Code from your authenticator app</mat-label>
                    <input matInput name="otp" [(ngModel)]="pw.otp" autocomplete="one-time-code" inputmode="numeric" id="pw-otp"></mat-form-field>
                }
                @if (pw.again && pw.next !== pw.again) { <p class="err">The new passwords don't match</p> }
                <div class="as__actions">
                  <button mat-button type="button" (click)="changing = false; needOtp = false; pw = { current: '', next: '', again: '', otp: '' }">Cancel</button>
                  <button mat-flat-button color="primary" type="submit" [disabled]="busy || !pw.current || !pw.next || pw.next !== pw.again" id="pw-save">Change password</button>
                </div>
              </form>
            }
          } @else {
            <p class="hint">You have no password here: you sign in {{ a.companySignIn.length ? 'through your company' : 'another way' }}.</p>
          }
        </section>

        <section class="as__part" data-part="second-steps">
          <h3>Second step when you sign in</h3>
          <p class="hint">An authenticator app on your phone, or a passkey, keeps your account safe even if your password gets out.
            @if (mfaNeeded) { <b>Your organisation asks for one.</b> }</p>
          @for (s of a.secondSteps; track s.id) {
            <div class="as__row" [attr.data-step]="s.type">
              <mat-icon>{{ s.type === 'otp' ? 'phonelink_lock' : 'key' }}</mat-icon>
              <div><b>{{ s.type === 'otp' ? 'Authenticator app' : 'Passkey' }}</b>{{ s.label ? ' · ' + s.label : '' }}
                <div class="hint">Added {{ s.created | date:'d MMM y' }}</div></div>
              <button mat-button (click)="removeStep(s)" [disabled]="busy">Remove</button>
            </div>
          } @empty { <p class="hint">None yet.</p> }
          <div class="as__actions as__actions--start">
            <button mat-stroked-button (click)="addStep('CONFIGURE_TOTP')" data-act="add-otp"><mat-icon>phonelink_lock</mat-icon> Add an authenticator app</button>
            <button mat-stroked-button (click)="addStep('webauthn-register')" data-act="add-passkey"><mat-icon>key</mat-icon> Add a passkey</button>
          </div>
        </section>

        <section class="as__part" data-part="sessions">
          <h3>Where you're signed in</h3>
          @for (s of (allSessions ? a.sessions : a.sessions.slice(0, 4)); track s.id) {
            <div class="as__row" [attr.data-session]="s.current ? 'current' : 'other'">
              <mat-icon>{{ s.current ? 'computer' : 'devices' }}</mat-icon>
              <div><b>{{ s.current ? 'This browser' : 'Another browser or device' }}</b>@if (s.ip) {<span class="mono"> · {{ s.ip }}</span>}
                <div class="hint">Signed in {{ s.started | date:'d MMM y, HH:mm' }} · last used {{ s.lastUsed | date:'d MMM y, HH:mm' }}</div></div>
              @if (!s.current) { <button mat-button (click)="endSession(s)" [disabled]="busy">Sign out</button> }
            </div>
          }
          @if (a.sessions.length > 4 && !allSessions) { <button mat-button (click)="allSessions = true">Show all {{ a.sessions.length }}</button> }
          @if (others) {
            <div class="as__actions as__actions--start">
              <button mat-stroked-button (click)="endOthers()" [disabled]="busy" data-act="sign-out-others">Sign out everywhere else ({{ others }})</button></div>
          }
        </section>
      </div>
    } @else if (!error) { <p class="hint">Loading…</p> }`,
  styles: [`
    .as { display: grid; gap: 4px; }
    .as__part { padding: 12px 0; border-top: 1px solid var(--dd-line); }
    .as__part:first-child { border-top: 0; padding-top: 0; }
    h3 { font-size: 0.98rem; margin: 0 0 6px; }
    .hint { color: var(--dd-ink-2); font-size: 0.88rem; margin: 2px 0 8px; }
    .hint mat-icon { font-size: 16px; width: 16px; height: 16px; vertical-align: -3px; }
    .err { color: var(--dd-critical); font-size: 0.88rem; }
    .as__line { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .as__form { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0 12px; max-width: 760px; }
    .as__actions { grid-column: 1 / -1; display: flex; gap: 8px; justify-content: flex-end; }
    .as__actions--start { justify-content: flex-start; flex-wrap: wrap; margin-top: 6px; }
    .as__actions mat-icon { font-size: 18px; width: 18px; height: 18px; vertical-align: -4px; margin-right: 2px; }
    .as__row { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 6px 0; }
    .as__row > mat-icon { color: var(--dd-ink-2); }
    .as__row .hint { margin: 0; }
  `],
})
export class AccountSecurityComponent implements OnInit {
  acct: any = null;
  error = '';
  busy = false;
  changing = false;
  needOtp = false;
  mfaNeeded = false;
  allSessions = false;
  pw = { current: '', next: '', again: '', otp: '' };

  constructor(private backend: BackendService, private signIn: SignInService, private toastr: ToastrService, private confirm: ConfirmDialog) { }

  get api() { return this.backend.platformApi.account; }
  get others(): number { return (this.acct?.sessions || []).filter((s: any) => !s.current).length; }

  ngOnInit(): void {
    this.load();
    this.backend.platformApi.account.session().then((s: any) => this.mfaNeeded = !!s?.mfa?.required).catch(() => null);
  }

  load(): Promise<void> {
    return this.api.myAccount().then(a => { this.acct = a; this.error = ''; }).catch(e => this.error = e.message);
  }

  private run(p: Promise<any>, ok: string): Promise<void> {
    this.busy = true;
    return p.then(() => { this.toastr.success('', ok); return this.load(); })
      .catch(e => { this.toastr.error('', e.message); throw e; })
      .finally(() => this.busy = false);
  }

  changePassword(): void {
    this.run(this.api.changePassword(this.pw.current, this.pw.next, this.needOtp ? this.pw.otp.trim() : undefined), 'Password changed')
      .then(() => { this.changing = false; this.needOtp = false; this.pw = { current: '', next: '', again: '', otp: '' }; })
      .catch(e => { if (e?.code === 'otp-needed') { this.needOtp = true; } });
  }

  removeStep(s: any): void {
    const what = s.type === 'otp' ? 'this authenticator app' : 'this passkey';
    this.confirm.open(`Remove ${what}? ${this.mfaNeeded && this.acct.secondSteps.length === 1
      ? 'Your organisation asks for one: you will set one up again at your next sign-in.' : ''}`, { title: 'Remove a second step', trueButtonTitle: 'Remove' })
      .afterClosed().subscribe(yes => { if (yes) { this.run(this.api.removeSecondStep(s.id), 'Removed').catch(() => null); } });
  }

  /** Keycloak's own set-up step (an application-initiated action), then straight back here. */
  addStep(action: 'CONFIGURE_TOTP' | 'webauthn-register'): void {
    this.signIn.signIn('/dashboard/user-profile?section=security', { kc_action: action });
  }

  endSession(s: any): void { this.run(this.api.endSession(s.id), 'Signed out there').catch(() => null); }

  endOthers(): void {
    this.run(this.api.endOtherSessions(), 'Signed out everywhere else').catch(() => null);
  }
}
