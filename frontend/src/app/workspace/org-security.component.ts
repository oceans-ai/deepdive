import { Component, Input, OnChanges, ChangeDetectionStrategy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * An organisation's sign-in security (platform plan, identity D4; functions/src/api/security.ts), for its
 * administrators: who must give a second step when signing in (off, signers and administrators, everyone), how long
 * someone may be idle and how long a sign-in lasts (no longer than the defaults), and its people's second steps, with a
 * reset for a lost phone or key (those who manage access).
 */
@Component({
    selector: 'app-org-security',
    styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .org-card__head h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .lead { color: var(--dd-ink-2); margin: 0 0 10px; font-size: 0.9rem; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .sub { margin: 18px 0 8px; font-size: 1rem; }
    .state { font-size: 0.78rem; padding: 2px 10px; border-radius: 10px; white-space: nowrap; }
    .state.on { background: var(--dd-ok-soft); color: var(--dd-ok); } .state.off { background: var(--dd-raised); color: var(--dd-ink-2); }
    .choices { display: grid; gap: 6px; margin: 4px 0 8px; }
    .choices label { display: flex; gap: 8px; align-items: flex-start; font-size: 0.9rem; cursor: pointer; }
    .choices small { display: block; color: var(--dd-ink-2); }
    .limits { display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-end; }
    .limits label { display: grid; gap: 4px; font-size: 0.86rem; }
    select { padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); font: inherit; }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
    th { text-align: left; color: var(--dd-ink-2); font-weight: 500; padding: 6px; border-bottom: 1px solid var(--dd-line); }
    td { padding: 6px; border-bottom: 1px solid var(--dd-line); vertical-align: middle; }
    .ok { color: var(--dd-ok); } .wait { color: var(--dd-watch); }
    .row-actions { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; align-items: center; margin-top: 8px; }
  `],
    template: `
    @if (cfg) {
      <mat-card appearance="outlined" class="org-card" id="security">
        <div class="org-card__head">
          <div><h2>Sign-in security</h2>
          <p class="lead">A second step when signing in (an authenticator app or a passkey), and how long a sign-in lasts. People who sign in
          through your company's sign-in have its own MFA counted.</p></div>
          <span class="state" [class.on]="cfg.mfa !== 'off'" [class.off]="cfg.mfa === 'off'">{{ mfaLabel(cfg.mfa) }}</span>
        </div>
        <h3 class="sub">Second step (MFA)</h3>
        <div class="choices" role="radiogroup" aria-label="Who gives a second step">
          @for (c of choices; track c) {
            <label><input type="radio" name="mfa" [value]="c.key" [(ngModel)]="draft.mfa" [disabled]="!cfg.mayChange" [attr.data-mfa]="c.key">
              <span>{{ c.label }}<small>{{ c.hint }}</small></span></label>
            }
          </div>
          <h3 class="sub">Sessions</h3>
          <div class="limits">
            <label>Signed out after being idle for
              <select [(ngModel)]="draft.idleMinutes" [disabled]="!cfg.mayChange" id="security-idle">
                @for (o of idleOptions; track o) {
                  <option [ngValue]="o.v">{{ o.label }}</option>
                }</select></label>
                <label>A sign-in lasts at most
                  <select [(ngModel)]="draft.maxHours" [disabled]="!cfg.mayChange" id="security-max">
                    @for (o of maxOptions; track o) {
                      <option [ngValue]="o.v">{{ o.label }}</option>
                    }</select></label>
                  </div>
                  <p class="muted">The defaults are 12 hours idle and 7 days. Someone in several organisations has the strictest that applies to them.</p>
                  @if (cfg.mayChange) {
                    <div class="row-actions">
                      <button mat-flat-button color="primary" (click)="save()" [disabled]="busy || !changed" id="security-save">Save</button>
                    </div>
                  }
                  <h3 class="sub">People</h3>
                  @if (!cfg.people.length) {
                    <p class="muted">Nobody yet.</p>
                  }
                  @if (cfg.people.length) {
                    <table><thead><tr><th>Name</th><th>Needs a second step</th><th>Second step</th><th></th></tr></thead><tbody>
                    @for (p of cfg.people; track p) {
                      <tr [attr.data-person]="p.uid">
                        <td>{{ p.name }}</td>
                        <td>{{ p.needsMfa ? 'Yes' : 'No' }}@if (p.signsOrAdmin && cfg.mfa === 'signers-admins') {
                          <span class="muted"> (signs or administers)</span>
                        }</td>
                        <td>
                          @if (p.companySignIn) {
                            <span class="ok">Company sign-in</span>
                          }
                          @if (!p.companySignIn) {
                            @if (p.hasMfa === true) {
                              <span class="ok">Set up</span>
                            }
                            @if (p.hasMfa === false) {
                              <span [class.wait]="p.needsMfa">{{ p.needsMfa ? 'Not yet: asked at their next sign-in' : 'Not set up' }}</span>
                            }
                            @if (p.hasMfa === null) {
                              <span class="muted">Unknown</span>
                            }
                          }
                        </td>
                        <td><div class="row-actions" style="margin:0">
                          @if (p.hasMfa) {
                            <button mat-button (click)="reset(p)" [disabled]="busy" [attr.aria-label]="'Reset the second step of ' + p.name">Reset</button>
                          }
                        </div></td></tr>
                      }</tbody></table>
                    }
                  </mat-card>
                }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OrgSecurityComponent implements OnChanges {
  @Input() orgId = '';
  cfg: any = null;
  busy = false;
  draft: any = {};
  readonly choices = [
    { key: 'off', label: 'Off', hint: 'Nobody is asked; people may still set one up for themselves' },
    { key: 'signers-admins', label: 'Signers and administrators', hint: 'Anyone who approves, signs, gives roles or runs the settings here' },
    { key: 'everyone', label: 'Everyone', hint: 'All of the organisation\'s people' },
  ];
  readonly idleOptions = [15, 30, 60, 120, 240, 480, 720].map(v => ({ v, label: v < 60 ? `${v} minutes` : `${v / 60} hour${v === 60 ? '' : 's'}${v === 720 ? ' (default)' : ''}` }));
  readonly maxOptions = [8, 12, 24, 72, 168].map(v => ({ v, label: v < 24 ? `${v} hours` : `${v / 24} day${v === 24 ? '' : 's'}${v === 168 ? ' (default)' : ''}` }));

  constructor(private backend: BackendService, private toastr: ToastrService) { }

  private get api() { return this.backend.platformApi; }
  mfaLabel(m: string) { return m === 'everyone' ? 'MFA: everyone' : m === 'signers-admins' ? 'MFA: signers and admins' : 'MFA off'; }
  get changed(): boolean { return !!this.cfg && ['mfa', 'idleMinutes', 'maxHours'].some(k => this.draft[k] !== this.cfg[k]); }

  ngOnChanges(): void { if (this.orgId) { this.load(); } }

  async load(): Promise<void> {
    this.cfg = await this.api.security.get(this.orgId).catch(() => null);          // administrators and those who manage access
    if (!this.cfg) { return; }
    // a stored limit between the listed ones is listed too
    const add = (list: any[], v: number, label: string) => { if (!list.some(o => o.v === v)) { list.push({ v, label }); list.sort((a, b) => a.v - b.v); } };
    add(this.idleOptions, this.cfg.idleMinutes, `${this.cfg.idleMinutes} minutes`);
    add(this.maxOptions, this.cfg.maxHours, `${this.cfg.maxHours} hours`);
    this.draft = { mfa: this.cfg.mfa, idleMinutes: this.cfg.idleMinutes, maxHours: this.cfg.maxHours };
  }

  save(): void {
    if (this.draft.mfa !== 'off' && this.draft.mfa !== this.cfg.mfa
        && !window.confirm('People who need a second step and haven\'t set one up are asked to at their next request. Go ahead?')) { return; }
    this.busy = true;
    this.api.security.update(this.orgId, this.draft)
      .then(cfg => { this.cfg = cfg; this.draft = { mfa: cfg.mfa, idleMinutes: cfg.idleMinutes, maxHours: cfg.maxHours }; this.toastr.success('', 'Sign-in security saved'); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  reset(p: any): void {
    if (!window.confirm(`Reset ${p.name}'s second step? Do this when they've lost their phone or key: they set up a new one at their next sign-in that needs it.`)) { return; }
    this.busy = true;
    this.api.security.resetMfa(this.orgId, p.uid)
      .then(() => { this.toastr.success('', `${p.name}'s second step was reset`); return this.load(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
}
