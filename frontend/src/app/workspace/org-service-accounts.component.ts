import { Component, Input, OnChanges, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { parseRanges, rangesText } from './org-networks.component';

/**
 * An organisation's service accounts (step C4d; functions/src/api/service-accounts.ts), for those who manage its
 * access: scripts and systems that call the platform API without a person signing in. Each has a name, a role at a
 * scope (as a person would; no escalation), a client id and a secret shown once, and can be given a new secret or
 * revoked.
 */
@Component({
    selector: 'app-org-service-accounts',
    styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .lead { color: var(--dd-ink-2); margin: 0 0 12px; font-size: 0.9rem; max-width: 80ch; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
    th { text-align: left; color: var(--dd-ink-2); font-weight: 500; padding: 6px; border-bottom: 1px solid var(--dd-line); }
    td { padding: 6px; border-bottom: 1px solid var(--dd-line); vertical-align: middle; }
    tr.revoked td { color: var(--dd-ink-3); }
    .chip { font-size: 0.74rem; padding: 2px 8px; border-radius: 10px; background: var(--dd-raised); margin-right: 4px; white-space: nowrap; }
    .mono { font-family: var(--dd-font-mono, ui-monospace, monospace); font-size: 0.8rem; }
    .row-actions { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; align-items: center; }
    .add { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-top: 14px; }
    .add input, .add select { font: inherit; font-size: 0.86rem; padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); }
    .add input { min-width: 220px; }
    .secret { margin-top: 14px; padding: 14px 16px; border: 1px solid var(--dd-watch); border-radius: 6px; background: var(--dd-surface); display: grid; gap: 6px; }
    .secret b { font-size: 0.9rem; }
    .secret code { font-family: var(--dd-font-mono, ui-monospace, monospace); font-size: 0.8rem; word-break: break-all; user-select: all; }
    .secret dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 4px 0; font-size: 0.84rem; }
    .secret dt { color: var(--dd-ink-2); }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .limits { display: flex; gap: 8px; align-items: flex-start; margin: 12px 0 0; font-size: 0.86rem; }
    .limits mat-icon { font-size: 18px; width: 18px; height: 18px; color: var(--dd-ink-2); }
    .limits .muted { margin-left: 4px; }
    .may { margin-top: 12px; padding: 12px 14px; border: 1px solid var(--dd-line); border-radius: 6px; display: grid; gap: 6px; font-size: 0.86rem; }
    .may.new { border-style: dashed; }
    .nets { width: 100%; max-width: 480px; min-height: 48px; font: 0.82rem/1.5 var(--dd-font-mono, ui-monospace, monospace); padding: 6px 8px;
            border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); color: inherit; }
    .may .opt { display: flex; gap: 6px; align-items: center; }
    .areas { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 6px 14px; margin: 4px 0 4px 22px; }
    .areas label { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
    .areas select { font: inherit; font-size: 0.82rem; padding: 3px 6px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); }
    pre { font-size: 0.76rem; background: var(--dd-raised); padding: 8px 10px; border-radius: 4px; overflow-x: auto; margin: 4px 0 0; }
  `],
    template: `
    @if (accounts) {
      <mat-card appearance="outlined" class="org-card" id="service-accounts">
        <h2>Service accounts</h2>
        <p class="lead">For your scripts and systems that call the platform's API without a person signing in: sending a model built in
          Pix4D or Metashape with its cameras, or reading findings into another system. Each holds a role where you choose, like a person,
          and what it does is recorded under its name. Its secret is shown once.</p>
        @if (accounts.length) {
          <table><thead><tr><th>Name</th><th>Role</th><th>May do</th><th>Client id</th><th>Last used</th><th class="num">Calls today</th><th></th></tr></thead><tbody>
            @for (a of accounts; track a.id) {
              <tr [class.revoked]="a.revokedAt" [attr.data-account]="a.name">
                <td>{{ a.name }}</td>
                <td><span class="chip">{{ a.roleName || 'A role' }}</span><span class="chip">{{ scopeName(a.scope) }}</span></td>
                <td [attr.data-may]="a.name">
                  @if (a.scopes) { @for (x of summary(a.scopes); track x) { <span class="chip">{{ x }}</span> } }
                  @else { <span class="muted">Everything its role allows</span> }
                  @if (a.allowedIps) { <span class="chip" [title]="netTitle(a)" data-part="sa-networks">From {{ a.allowedIps.length }} network{{ a.allowedIps.length === 1 ? '' : 's' }}</span> }
                </td>
                <td class="mono">{{ a.clientId }}</td>
                <td>{{ a.revokedAt ? 'Revoked ' + day(a.revokedAt) : a.lastUsedAt ? day(a.lastUsedAt) : 'Not yet' }}</td>
                <td class="num" [attr.data-calls]="a.name">{{ callsToday(a) | number }}</td>
                <td><div class="row-actions">
                  @if (!a.revokedAt) {
                    <button mat-button (click)="editMay(a)" [disabled]="busy" [attr.aria-label]="'What ' + a.name + ' may do'" data-act="may-edit">May do</button>
                    <button mat-button (click)="rotate(a)" [disabled]="busy" [attr.aria-label]="'New secret for ' + a.name">New secret</button>
                    <button mat-button color="warn" (click)="revoke(a)" [disabled]="busy" [attr.aria-label]="'Revoke ' + a.name" data-act="revoke">Revoke</button>
                  }
                </div></td>
              </tr>
            }
          </tbody></table>
        } @else {
          <p class="muted">None yet.</p>
        }
        @if (editing) {
          <div class="may" data-part="may-edit">
            <b>What {{ editing.name }} may do</b>
            <ng-container *ngTemplateOutlet="mayTpl"></ng-container>
            <div class="row-actions"><button mat-flat-button color="primary" (click)="saveMay()" [disabled]="busy || (limited && !chosen().length)" data-act="may-save">Save</button>
              <button mat-button (click)="editing = null">Cancel</button></div>
          </div>
        }
        <ng-template #mayTpl>
          <label class="opt"><input type="radio" name="mayAll" [checked]="!limited" (change)="limited = false"> Everything its role allows</label>
          <label class="opt"><input type="radio" name="mayAll" [checked]="limited" (change)="limited = true" data-field="may-limited"> Only these, within its role</label>
          <label class="opt net">From these networks only (optional; one a line, e.g. 198.51.100.7 Gateway)</label>
          <textarea class="nets" [(ngModel)]="netText" data-field="sa-networks" aria-label="Its networks" placeholder="Anywhere its organisation allows"></textarea>
          @if (limited) {
            <div class="areas">
              @for (ar of areas; track ar.area) {
                <label [title]="ar.note">{{ ar.label }}
                  <select [(ngModel)]="level[ar.area]" [attr.data-area]="ar.area" [attr.aria-label]="ar.label">
                    <option value="">No</option><option value="read">Read</option><option value="write">Read and write</option>
                  </select></label>
              }
            </div>
          }
        </ng-template>
        @if (usage) {
          <!-- the API's limits for them (functions/src/rate-limits.ts; docs/API-LIMITS.md) -->
          <p class="limits" data-part="api-limits">
            <mat-icon>speed</mat-icon>
            <span>Each may make up to <b>{{ usage.limits.perMinute | number }}</b> calls a minute.
            @if (usage.limits.perDay) { Together they may make <b>{{ usage.limits.perDay | number }}</b> a day (UTC); today <b data-part="api-today">{{ today | number }}</b> ({{ todayShare }}%). }
            @else { No daily quota. }
            <span class="muted">{{ limitsFrom }}</span></span>
          </p>
          @if (weekCalls) { <p class="muted" data-part="api-week">The last 7 days: {{ weekCalls | number }} calls.</p> }
        }
        @if (shown) {
          <div class="secret" data-part="new-secret" role="status">
            <b>{{ shown.title }}: copy the secret now, it is not shown again</b>
            <dl>
              <dt>Client id</dt><dd><code>{{ shown.clientId }}</code></dd>
              <dt>Secret</dt><dd><code data-part="secret">{{ shown.secret }}</code></dd>
              @if (shown.tokenUrl) { <dt>Token address</dt><dd><code>{{ shown.tokenUrl }}</code></dd> }
              @if (shown.apiUrl) { <dt>API address</dt><dd><code>{{ shown.apiUrl }}</code></dd> }
            </dl>
            @if (shown.tokenUrl) {
              <span class="muted">A script gets a token for up to a few minutes, then calls the API with it:</span>
              <pre>curl -s {{ shown.tokenUrl }} -d grant_type=client_credentials -d client_id={{ shown.clientId }} -d client_secret=…
curl -H "Authorization: Bearer &lt;access_token&gt;" {{ shown.apiUrl }}/…</pre>
            }
            <div class="row-actions"><button mat-button (click)="copy()">Copy the secret</button><button mat-button (click)="shown = null">Done</button></div>
          </div>
        }
        <form class="add" (ngSubmit)="create()">
          <input name="saName" [(ngModel)]="name" placeholder="Name, e.g. Pix4D upload script" maxlength="80" aria-label="Name" data-field="sa-name">
          <select name="saRole" [(ngModel)]="roleId" aria-label="Role" data-field="sa-role">
            <option value="">Role…</option>
            @for (r of roles; track r.id) { <option [value]="r.id">{{ r.name }}</option> }
          </select>
          <select name="saScope" [(ngModel)]="scopeKey" aria-label="Where" data-field="sa-scope">
            @for (s of scopes; track s.key) { <option [value]="s.key">{{ s.label }}</option> }
          </select>
          <button mat-flat-button color="primary" type="submit" [disabled]="busy || !name.trim() || !roleId || (!editing && limited && !chosen().length)" data-act="sa-create">Add service account</button>
        </form>
        @if (!editing) { <div class="may new"><ng-container *ngTemplateOutlet="mayTpl"></ng-container></div> }
      </mat-card>
    }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OrgServiceAccountsComponent implements OnChanges, OnInit, OnDestroy {
  @Input() orgId = '';
  accounts: any[] = null;
  roles: any[] = [];
  scopes: { key: string, label: string, scope: { kind: string, id: string } }[] = [];
  name = '';
  roleId = '';
  scopeKey = 'org';
  busy = false;
  shown: { title: string, clientId: string, secret: string, tokenUrl?: string, apiUrl?: string } = null;
  /** What a token may do (functions/src/scopes.ts): limited to these areas, or everything its role allows. */
  areas: { area: string, label: string, note: string }[] = [];
  limited = false;
  level: Record<string, '' | 'read' | 'write'> = {};
  editing: any = null;
  usage: Awaited<ReturnType<BackendService['platformApi']['identity']['apiUsage']>> | null = null;

  get today(): number { return this.usage?.days?.[0]?.calls || 0; }
  get todayShare(): number { const d = this.usage?.limits.perDay; return d ? Math.min(100, Math.round(this.today * 100 / d)) : 0; }
  get weekCalls(): number { return (this.usage?.days || []).reduce((s, d) => s + d.calls, 0); }
  get limitsFrom(): string {
    const f = this.usage?.limits.from;
    return f === 'organisation' ? '(agreed for your organisation)' : f ? `(the ${f[0].toUpperCase() + f.slice(1)} edition's)` : '';
  }
  callsToday(a: any): number { return this.usage?.days?.[0]?.accounts.find(x => x.id === a.id)?.calls || 0; }
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, private ui: UiService, private toastr: ToastrService) { }

  private get api() { return this.backend.platformApi.identity; }

  ngOnInit(): void { this.ui.changeAssetOrProjectData$.pipe(takeUntil(this.destroy$)).subscribe(() => this.buildScopes()); }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }
  ngOnChanges(): void { if (this.orgId) { this.buildScopes(); this.load(); } }

  private buildScopes(): void {
    if (!this.orgId) { return; }
    this.scopes = [{ key: 'org', label: 'Whole organisation', scope: { kind: 'org', id: this.orgId } },
      ...this.ui.allSites.filter((s: any) => (s.ownerOrg || s.domain) === this.orgId)
        .map((s: any) => ({ key: `site:${s.id}`, label: `Site: ${s.name}`, scope: { kind: 'site', id: s.id } })),
      ...this.ui.allAssets.filter((a: any) => (a.ownerOrg || a.domain) === this.orgId)
        .map((a: any) => ({ key: `asset:${a.id}`, label: `Asset: ${a.assetName || a.name}`, scope: { kind: 'asset', id: a.id } }))];
  }

  scopeName(sc: any): string {
    if (!sc || sc.kind === 'org') { return 'Whole organisation'; }
    return this.scopes.find(s => s.scope.kind === sc.kind && s.scope.id === sc.id)?.label || `${sc.kind}: ${sc.id}`;
  }

  day(t: any): string {
    const d = t?.toDate ? t.toDate() : new Date(t?.$time || t?.seconds * 1000 || t);
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  chosen(): string[] {
    return Object.entries(this.level).flatMap(([a, l]) => l === 'write' ? [`write:${a}`] : l === 'read' ? [`read:${a}`] : []);
  }
  summary(scopes: string[]): string[] {
    return this.areas.map(ar => scopes.includes(`write:${ar.area}`) ? `${ar.label}: read and write` : scopes.includes(`read:${ar.area}`) ? `${ar.label}: read` : '')
      .filter(Boolean);
  }
  private setLevels(scopes: string[] | null): void {
    this.limited = Array.isArray(scopes);
    this.level = Object.fromEntries(this.areas.map(ar => [ar.area, scopes?.includes(`write:${ar.area}`) ? 'write' : scopes?.includes(`read:${ar.area}`) ? 'read' : ''])) as any;
  }
  netText = '';
  netTitle(a: any): string { return rangesText(a.allowedIps); }
  editMay(a: any): void { this.editing = a; this.setLevels(a.scopes); this.netText = rangesText(a.allowedIps); }
  saveMay(): void {
    const a = this.editing;
    this.busy = true;
    this.api.setServiceScopes(a.id, this.limited ? this.chosen() : null)
      .then(() => this.api.setServiceNetworks(a.id, parseRanges(this.netText)))
      .then(() => { this.netText = ''; this.toastr.success('', `${a.name}: saved`); this.editing = null; this.setLevels(null); return this.load(); })
      .catch(e => this.toastr.error(e?.message || 'Could not save it', 'Service account'))
      .finally(() => this.busy = false);
  }

  async load(): Promise<void> {
    // those who manage the organisation's access: for anyone else the card stays hidden
    const [listed, roles] = await Promise.all([this.api.serviceAccountsWithAreas(this.orgId).catch(() => null), this.api.roles(this.orgId).catch(() => null)]);
    const accounts = listed?.accounts || null;
    if (listed && !this.areas.length) { this.areas = listed.areas; this.setLevels(null); }
    this.accounts = accounts;
    this.usage = accounts ? await this.api.apiUsage(this.orgId).catch(() => null) : null;
    this.roles = (roles?.roles || []).filter((r: any) => !r.accountable);
  }

  create(): void {
    this.busy = true;
    const scope = this.scopes.find(s => s.key === this.scopeKey)?.scope;
    this.api.createServiceAccount(this.orgId, { name: this.name.trim(), roleId: this.roleId, scope, scopes: this.limited ? this.chosen() : null })
      .then(async r => {
        if (this.netText.trim()) { await this.api.setServiceNetworks(r.account.id, parseRanges(this.netText)).catch(e => this.toastr.error(e?.message, 'Its networks')); }
        this.netText = '';
        this.setLevels(null);
        this.shown = { title: r.account.name, clientId: r.clientId, secret: r.secret, tokenUrl: r.tokenUrl, apiUrl: r.apiUrl };
        this.name = ''; this.roleId = '';
        return this.load();
      })
      .catch(e => this.toastr.error(e?.message || 'Could not add it', 'Service account'))
      .finally(() => this.busy = false);
  }

  rotate(a: any): void {
    if (!window.confirm(`Give ${a.name} a new secret? The current one stops working at once: update the script that uses it.`)) { return; }
    this.busy = true;
    this.api.newServiceSecret(a.id)
      .then(r => { this.shown = { title: `${a.name}, new secret`, clientId: a.clientId, secret: r.secret }; })
      .catch(e => this.toastr.error(e?.message || 'Could not do it', 'Service account'))
      .finally(() => this.busy = false);
  }

  revoke(a: any): void {
    if (!window.confirm(`Revoke ${a.name}? Its requests are refused from now on and its role ends. This can't be undone (add a new one instead).`)) { return; }
    this.busy = true;
    this.api.revokeServiceAccount(a.id)
      .then(() => { this.toastr.success('', `${a.name} revoked`); return this.load(); })
      .catch(e => this.toastr.error(e?.message || 'Could not revoke it', 'Service account'))
      .finally(() => this.busy = false);
  }

  copy(): void {
    const s = this.shown?.secret;
    if (!s) { return; }
    navigator.clipboard?.writeText(s).then(() => this.toastr.success('', 'Secret copied'))
      .catch(() => this.toastr.info('Select the secret and copy it', ''));
  }
}
