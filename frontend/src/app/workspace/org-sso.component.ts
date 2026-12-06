import { Component, Input, OnChanges, ChangeDetectionStrategy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { FeaturesService } from '../services/features.service';
import { BackendService } from '../services/backend.service';

/**
 * An organisation's company sign-in (platform plan, identity D1; functions/src/api/sso.ts), for its administrators:
 * the email domains it owns (proved with a DNS record, or confirmed by an operator), and its company's identity
 * provider (OpenID Connect: discovery address, client ID and secret), with the address to give that provider; and
 * provisioning from its identity system (SCIM 2.0, D2: functions/src/api/scim.ts): its tenant URL and token.
 */
@Component({
    selector: 'app-org-sso',
    styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .org-card__head h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .lead { color: var(--dd-ink-2); margin: 0 0 10px; font-size: 0.9rem; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .sub { margin: 18px 0 8px; font-size: 1rem; }
    .state { font-size: 0.78rem; padding: 2px 10px; border-radius: 10px; white-space: nowrap; }
    .state.on { background: var(--dd-ok-soft); color: var(--dd-ok); } .state.off { background: var(--dd-raised); color: var(--dd-ink-2); }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
    td { padding: 8px 6px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    code { background: var(--dd-bg); padding: 2px 6px; border-radius: 4px; font-size: 0.8rem; word-break: break-all; }
    .ok { color: var(--dd-ok); } .wait { color: var(--dd-watch); }
    .form { display: grid; gap: 4px 12px; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); align-items: end; }
    .row-actions { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; align-items: center; }
    .w-100 { width: 100%; }
  `],
    template: `
    @if (cfg) {
      <mat-card appearance="outlined" class="org-card" id="sso">
        <div class="org-card__head">
          <div><h2>Company sign-in</h2>
          <p class="lead">Let your people sign in with your company's own login (Microsoft Entra ID, Okta, Google Workspace or any OpenID Connect
          provider). People with an email in your domains are sent there from the sign-in page; newcomers join with no role until you give them one.</p></div>
          <span class="state" [class.on]="cfg.active" [class.off]="!cfg.active">{{ cfg.active ? 'On' : 'Not set up' }}</span>
        </div>
        @if (ssoLocked) {
          <dd-upsell feature="sso"></dd-upsell>
          @if (cfg.domains.length || cfg.provider) {
            <p class="muted" data-part="sso-kept">What was set up before keeps working; on this edition it can be removed, not changed.</p>
          }
        }
        @if (!ssoLocked || cfg.domains.length || cfg.provider) {
        <h3 class="sub">1. Your email domains</h3>
        @if (cfg.domains.length) {
          <table><tbody>
            @for (d of cfg.domains; track d) {
              <tr [attr.data-domain]="d.name">
                <td><b>{{ d.name }}</b></td>
                <td>
                  @if (d.verified) {
                    <span class="ok">Proved{{ d.by === 'operator' ? ' (confirmed by an operator)' : '' }}</span>
                  }
                  @if (!d.verified) {
                    <span class="wait">Prove you own it:</span> add a TXT record
                    <code>{{ d.record.name }}</code> with the value <code>{{ d.record.value }}</code>
                  }
                </td>
                <td><div class="row-actions">
                  @if (!d.verified && !ssoLocked) {
                    <button mat-stroked-button color="primary" (click)="verify(d.name)" [disabled]="busy">Check</button>
                  }
                  @if (!d.verified && operator && !ssoLocked) {
                    <button mat-button (click)="verify(d.name, true)" [disabled]="busy" [attr.aria-label]="'Confirm ' + d.name + ' as an operator'">Confirm as operator</button>
                  }
                  <button mat-icon-button (click)="removeDomain(d.name)" [attr.aria-label]="'Remove ' + d.name" matTooltip="Remove"><mat-icon>delete_outline</mat-icon></button>
                </div></td></tr>
              }</tbody></table>
            }
            @if (!ssoLocked) {
            <div class="form">
              <mat-form-field appearance="outline" class="w-100"><input matInput [(ngModel)]="domain" placeholder="example.com" aria-label="Email domain" id="sso-domain"></mat-form-field>
              <div class="row-actions"><button mat-stroked-button color="primary" (click)="addDomain()" [disabled]="busy || !domain" id="sso-domain-add">Add domain</button></div>
            </div>
            }
            <h3 class="sub">2. Your company's identity provider</h3>
            @if (cfg.redirectUri) {
              <p class="muted">Register deepdive in your identity provider as a web application with this redirect address:
                <code id="sso-redirect">{{ cfg.redirectUri }}</code></p>
              }
              @if (ssoLocked) {
                @if (cfg.provider) {
                  <p class="muted" data-part="sso-provider-kept">{{ cfg.provider.displayName || 'Your identity provider' }} · {{ cfg.provider.discoveryUrl }}
                    <button mat-button (click)="removeProvider()" [disabled]="busy">Remove</button></p>
                }
              } @else {
              <div class="form">
                <div><label class="dlg-label">Name on the sign-in page</label><mat-form-field appearance="outline" class="w-100"><input matInput [(ngModel)]="draft.displayName" id="sso-name"></mat-form-field></div>
                <div><label class="dlg-label">Discovery address</label><mat-form-field appearance="outline" class="w-100">
                <input matInput [(ngModel)]="draft.discoveryUrl" placeholder="https://login.example.com/.well-known/openid-configuration" id="sso-discovery"></mat-form-field></div>
                <div><label class="dlg-label">Client ID</label><mat-form-field appearance="outline" class="w-100"><input matInput [(ngModel)]="draft.clientId" id="sso-client"></mat-form-field></div>
                <div><label class="dlg-label">Client secret {{ cfg.provider ? '(leave empty to keep)' : '' }}</label><mat-form-field appearance="outline" class="w-100">
                <input matInput type="password" [(ngModel)]="draft.clientSecret" autocomplete="new-password" id="sso-secret"></mat-form-field></div>
              </div>
              <div class="row-actions">
                <mat-slide-toggle color="primary" [(ngModel)]="draft.enabled" id="sso-enabled">On</mat-slide-toggle>
                @if (cfg.provider) {
                  <button mat-button (click)="removeProvider()" [disabled]="busy">Remove</button>
                }
                <button mat-flat-button color="primary" (click)="save()" [disabled]="busy || !draft.discoveryUrl || !draft.clientId || (!cfg.provider && !draft.clientSecret)" id="sso-save">Save</button>
              </div>
              @if (!cfg.domains.some(isProved)) {
                <p class="muted">Company sign-in starts once at least one domain is proved.</p>
              }
              }
        }
              @if (scim) {
                <h3 class="sub">3. Provisioning from your identity system (SCIM) <span class="state" [class.on]="scim.on" [class.off]="!scim.on" id="scim-state">{{ scim.on ? 'On' : 'Off' }}</span></h3>
                <p class="muted">Your identity system (Entra ID, Okta) adds people, gives roles through groups (each of our roles is a group) and
                  removes leavers the same day. With it on, only people it provisions join through company sign-in. The token can give any role here:
                keep it as safe as an administrator's password.</p>
                <p class="muted">Tenant URL: <code id="scim-url">{{ scim.baseUrl }}</code>
                @if (scim.on) {
                  <span> · token ending {{ scim.tokenHint }}{{ scim.lastUsedAt ? ' · last used ' + (when(scim.lastUsedAt) | date:'d MMM y, HH:mm') : ' · not used yet' }}</span>
                }</p>
                @if (scimLocked) { <dd-upsell feature="scim"></dd-upsell> }
                @if (newToken) {
                  <p class="muted">Your new token (copy it now: it isn't shown again): <code id="scim-token">{{ newToken }}</code></p>
                }
                <div class="row-actions">
                  @if (scim.on) {
                    <button mat-button (click)="scimOff()" [disabled]="busy" id="scim-off">Turn off</button>
                  }
                  @if (!scimLocked) { <button mat-stroked-button color="primary" (click)="makeToken()" [disabled]="busy" id="scim-token-new">{{ scim.on ? 'Make a new token' : 'Turn on: make a token' }}</button> }
                </div>
              }
            </mat-card>
          }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OrgSsoComponent implements OnChanges {
  @Input() orgId = '';
  cfg: any = null;
  operator = false;
  domain = '';
  busy = false;
  draft: any = { displayName: '', discoveryUrl: '', clientId: '', clientSecret: '', enabled: true };

  /** Company sign-in needs Professional, SCIM Enterprise (functions/src/features.ts): set up before, they keep working. */
  ssoLocked = false; scimLocked = false;

  constructor(private backend: BackendService, private toastr: ToastrService, private features: FeaturesService) { }

  private get api() { return this.backend.platformApi; }
  isProved = (d: any) => d.verified;

  ngOnChanges(): void { if (this.orgId) { this.load(); } }

  scim: any = null;
  newToken = '';
  when(v: any): any { return v?.$time || v?.toDate?.() || v; }

  async load(): Promise<void> {
    const [sso, scim] = await Promise.all([this.features.allowed(this.orgId, 'sso'), this.features.allowed(this.orgId, 'scim')]);
    this.ssoLocked = !sso; this.scimLocked = !scim;
    this.cfg = await this.api.sso.get(this.orgId).catch(() => null);      // administrators only
    if (!this.cfg) { return; }
    this.scim = await this.api.sso.scim(this.orgId).catch(() => null);
    this.operator = await this.api.operator.isOperator().catch(() => false);
    const p = this.cfg.provider;
    this.draft = { displayName: p?.displayName || '', discoveryUrl: p?.discoveryUrl || '', clientId: p?.clientId || '', clientSecret: '', enabled: p ? p.enabled : true };
  }

  private done(p: Promise<any>, ok: string): void {
    this.busy = true;
    p.then(cfg => { this.toastr.success('', ok); if (cfg?.domains) { this.cfg = cfg; } return this.load(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  addDomain(): void { this.done(this.api.sso.addDomain(this.orgId, this.domain.trim()).then(c => { this.domain = ''; return c; }), 'Domain added: now prove you own it'); }
  verify(d: string, operator = false): void { this.done(this.api.sso.verifyDomain(this.orgId, d, operator), `${d} proved`); }
  removeDomain(d: string): void {
    if (!window.confirm(`Remove ${d}? People with an email there no longer go to your company sign-in.`)) { return; }
    this.done(this.api.sso.removeDomain(this.orgId, d), `${d} removed`);
  }
  save(): void {
    const d = this.draft;
    this.done(this.api.sso.setProvider(this.orgId, { displayName: d.displayName, discoveryUrl: d.discoveryUrl.trim(), clientId: d.clientId.trim(),
                                                     ...(d.clientSecret ? { clientSecret: d.clientSecret } : {}), enabled: d.enabled }), 'Company sign-in saved');
  }
  makeToken(): void {
    if (this.scim?.on && !window.confirm('Make a new token? The one your identity system has now stops working.')) { return; }
    this.busy = true;
    this.api.sso.scimToken(this.orgId).then(r => { this.newToken = r.token; this.scim = r; this.toastr.success('', 'Token made: give it to your identity system'); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
  scimOff(): void {
    if (!window.confirm('Turn provisioning off? Your identity system can no longer add or remove people; people who are here stay.')) { return; }
    this.busy = true;
    this.newToken = '';
    this.api.sso.scimOff(this.orgId).then(r => { this.scim = r; this.toastr.success('', 'Provisioning off'); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
  removeProvider(): void {
    if (!window.confirm('Remove company sign-in? People sign in with a deepdive password again (they set one with "Forgot password").')) { return; }
    this.done(this.api.sso.removeProvider(this.orgId), 'Company sign-in removed');
  }
}
