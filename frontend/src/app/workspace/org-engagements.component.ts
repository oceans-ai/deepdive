import { Component, Input, OnChanges, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { FeaturesService } from '../services/features.service';
import { UiService } from '../services/ui.service';

/**
 * An organisation's engagements when it is on grants (platform plan, identity C1; functions/src/api/engagements.ts):
 * as an enterprise, the vendors it brings in (which assets, what their staff may do, what of the assets' history they
 * see, the blind first pass, approving their staff list), who of theirs is named and waiting, and who looked at which
 * inspection's history; as a vendor, the clients who engage it and naming its people on each. For people who manage
 * access in the organisation.
 */
@Component({
    selector: 'app-org-engagements',
    styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .org-card__head h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .lead { color: var(--dd-ink-2); margin: 0 0 10px; font-size: 0.9rem; }
    .sub { margin: 18px 0 8px; font-size: 1rem; }
    .eng { border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 14px; margin: 10px 0; }
    .eng__head { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; align-items: baseline; }
    .eng__name { font-weight: 600; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0; }
    .chip { font-size: 0.78rem; padding: 2px 8px; border-radius: 10px; background: var(--dd-raised); color: var(--dd-ink); }
    .chip.scope { background: var(--dd-surface); border: 1px solid var(--dd-line); }
    .chip.wait { background: var(--dd-watch-soft); }
    .edit { background: var(--dd-raised); border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 14px; margin: 6px 0 12px; }
    .form { display: grid; gap: 4px 12px; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); align-items: end; }
    .perm-list { display: grid; gap: 4px 16px; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); margin: 4px 0 10px; }
    .row-actions { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; margin-top: 6px; }
    th { text-align: left; font-size: 0.72rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); padding: 6px; border-bottom: 1px solid var(--dd-line); }
    td { padding: 6px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    .w-100 { width: 100%; }
  `],
    template: `
    @if (canManage) {
      <mat-card appearance="outlined" class="org-card" id="engagements">
        <div class="org-card__head">
          <div><h2>Vendors and clients</h2>
          <p class="lead">Vendors you bring in work on your assets within what you allow; clients who bring you in appear here too.</p></div>
          @if (!locked) { <button mat-stroked-button color="primary" (click)="engaging = !engaging" id="engage-open"><mat-icon>handshake</mat-icon> Engage a vendor</button> }
        </div>
        @if (locked) { <dd-upsell feature="engagements"></dd-upsell> }
        @if (engaging) {
          <div class="edit">
            <div class="form">
              <div><label class="dlg-label">Vendor</label>
              <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="draft.vendor" name="vendor" id="engage-vendor">
                @for (v of vendors; track v) {
                  <mat-option [value]="v.id">{{ v.name }}</mat-option>
                }</mat-select></mat-form-field></div>
                <div><label class="dlg-label">For</label>
                <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="draft.scopes" name="scopes" multiple [compareWith]="sameScope" id="engage-scopes">
                  @for (s of scopes; track s) {
                    <mat-option [value]="s.scope">{{ s.label }}</mat-option>
                  }</mat-select></mat-form-field></div>
                  <div><label class="dlg-label">History they see</label>
                  <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="draft.history" name="history" id="engage-history">
                    <mat-option value="none">None: only their own work</mat-option>
                    <mat-option value="approved_last_n">The last {{ draft.historyN }} approved inspections</mat-option>
                    <mat-option value="approved_full">All approved inspections</mat-option></mat-select></mat-form-field></div>
                    @if (draft.history === 'approved_last_n') {
                      <div><label class="dlg-label">How many</label>
                      <mat-form-field appearance="outline" class="w-100"><input matInput type="number" min="1" max="50" [(ngModel)]="draft.historyN" name="historyN"></mat-form-field></div>
                    }
                    <div><label class="dlg-label" for="engage-last-day">Last day (optional)</label>
                    <mat-form-field appearance="outline" class="w-100"><input matInput type="date" [min]="today" [(ngModel)]="draft.lastDay" name="lastDay" id="engage-last-day"
                      matTooltip="Their access ends by itself at the end of this day. Leave empty to end it by hand."></mat-form-field></div>
                  </div>
                  <label class="dlg-label">What their staff may do, at most</label>
                  <div class="perm-list">
                    @for (p of ceilingKeys; track p) {
                      <mat-checkbox color="primary" [checked]="draft.ceiling.includes(p)" (change)="toggleCeiling(p, $event.checked)" [attr.data-perm]="p">
                      {{ permissions[p]?.label || p }}</mat-checkbox>
                    }
                  </div>
                  <div class="perm-list">
                    <mat-checkbox color="primary" [(ngModel)]="draft.rosterApproval" name="roster">We approve who they name</mat-checkbox>
                    <mat-checkbox color="primary" [(ngModel)]="draft.blindFirstPass" name="blind">Blind first pass (earlier findings hidden until they compare)</mat-checkbox>
                  </div>
                  <div class="row-actions"><button mat-button (click)="engaging = false">Cancel</button>
                  <button mat-flat-button color="primary" id="engage-save" (click)="engage()" [disabled]="busy || !draft.vendor || !draft.ceiling.length">Engage</button></div>
                </div>
              }
              @if (asEnterprise.length) {
                <h3 class="sub">Vendors you engage</h3>
              }
              @for (e of asEnterprise; track e) {
                <div class="eng" [attr.data-engagement]="e.id">
                  <div class="eng__head">
                    <span class="eng__name">{{ e.otherName }}</span>
                    <span class="muted">{{ e.current ? 'Current' : 'Ended' }}{{ endDate(e.end) ? ' · until ' + (endDate(e.end) | date:'mediumDate') : '' }}</span>
                  </div>
                  <div class="chips">@for (n of e.scopeNames; track n) {
                    <span class="chip scope">{{ n }}</span>
                  }
                  @for (p of e.ceiling; track p) {
                    <span class="chip">{{ permissions[p]?.label || p }}</span>
                  }</div>
                  <div class="muted">History: {{ historyText(e) }}{{ e.blindFirstPass ? ' · blind first pass' : '' }}{{ e.rosterApproval ? ' · you approve who they name' : '' }}</div>
                  @if (e.staff.length) {
                    <table>
                      <thead><tr><th>Their staff</th><th>Role</th><th>For</th><th></th></tr></thead>
                      <tbody>@for (s of e.staff; track s) {
                        <tr [attr.data-staff]="s.uid">
                          <td>{{ s.name }}<div class="muted">{{ s.email }}</div></td><td>{{ s.roleName }}</td><td>{{ scopeLabel(s.scope, e) }}</td>
                          <td class="row-actions">
                            @if (s.pending) {
                              <span class="chip wait">Waiting for approval</span>
                              <button mat-button color="primary" (click)="decide(e, s, true)" [attr.aria-label]="'Approve ' + s.name">Approve</button>
                              <button mat-button (click)="decide(e, s, false)" [attr.aria-label]="'Reject ' + s.name">Reject</button>
                            }
                            @if (!s.pending && e.current) {
                              <button mat-icon-button (click)="removeStaff(e, s)" [attr.aria-label]="'Take ' + s.name + ' off'" matTooltip="Take off"><mat-icon>person_remove</mat-icon></button>
                            }
                          </td></tr>
                        }</tbody>
                      </table>
                    }
                    @if (!e.staff.length) {
                      <div class="muted">Nobody named yet: their administrators name their people.</div>
                    }
                    @if (e.current) {
                      <div class="row-actions">
                        <mat-form-field appearance="outline" style="width: 260px"><mat-select [value]="e.history" (selectionChange)="setHistory(e, $event.value)" [attr.aria-label]="'History for ' + e.otherName">
                          <mat-option value="none">History: none</mat-option><mat-option value="approved_last_n">History: last {{ e.historyN || 3 }} approved</mat-option>
                          <mat-option value="approved_full">History: all approved</mat-option></mat-select></mat-form-field>
                          <mat-form-field appearance="outline" style="width: 200px" matTooltip="Their access ends by itself at the end of this day; clear it to end the engagement by hand">
                            <mat-label>Last day</mat-label>
                            <input matInput type="date" [min]="today" [value]="dayOf(e.end)" (change)="setEnd(e, $any($event.target).value)" [attr.aria-label]="'Last day for ' + e.otherName" data-field="engagement-last-day"></mat-form-field>
                          <button mat-stroked-button color="warn" (click)="end(e)">End engagement</button>
                        </div>
                      }
                    </div>
                  }
                  @if (asVendor.length) {
                    <h3 class="sub">Clients who engage you</h3>
                  }
                  @for (e of asVendor; track e) {
                    <div class="eng" [attr.data-engagement]="e.id">
                      <div class="eng__head"><span class="eng__name">{{ e.otherName }}</span><span class="muted">{{ e.current ? 'Current' : 'Ended' }}</span></div>
                      <div class="chips">@for (n of e.scopeNames; track n) {
                        <span class="chip scope">{{ n }}</span>
                      }
                      @for (p of e.ceiling; track p) {
                        <span class="chip">{{ permissions[p]?.label || p }}</span>
                      }</div>
                      <div class="muted">{{ e.allStaff ? 'All your staff work for them.' : (e.rosterApproval ? 'They approve who you name.' : '') }} History: {{ historyText(e) }}{{ e.blindFirstPass ? ' · blind first pass' : '' }}</div>
                      @if (e.staff.length) {
                        <table>
                          <thead><tr><th>Your people</th><th>Role</th><th>For</th><th></th></tr></thead>
                          <tbody>@for (s of e.staff; track s) {
                            <tr><td>{{ s.name }}</td><td>{{ s.roleName }}</td><td>{{ scopeLabel(s.scope, e) }}</td>
                            <td class="row-actions">@if (s.pending) {
                              <span class="chip wait">Waiting for their approval</span>
                            }
                            <button mat-icon-button (click)="removeStaff(e, s)" [attr.aria-label]="'Take ' + s.name + ' off'" matTooltip="Take off"><mat-icon>person_remove</mat-icon></button></td></tr>
                          }</tbody>
                        </table>
                      }
                      @if (e.current && !e.allStaff && !locked) {
                        <div class="form">
                          <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="naming[e.id].uid" [name]="'who' + e.id" placeholder="Who" [attr.data-name-who]="e.id">
                            @for (m of members; track m) {
                              <mat-option [value]="m.uid">{{ m.name || m.email }}</mat-option>
                            }</mat-select></mat-form-field>
                            <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="naming[e.id].roleId" [name]="'role' + e.id" placeholder="As" [attr.data-name-role]="e.id">
                              @for (r of e.roles; track r) {
                                <mat-option [value]="r.id">{{ r.name }}</mat-option>
                              }</mat-select></mat-form-field>
                              <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="naming[e.id].scope" [name]="'for' + e.id" placeholder="For" [compareWith]="sameScope" [attr.data-name-for]="e.id">
                                @for (sc of e.scopes; track sc; let i = $index) {
                                  <mat-option [value]="sc">{{ e.scopeNames[i] }}</mat-option>
                                }</mat-select></mat-form-field>
                                <div class="row-actions"><button mat-flat-button color="primary" (click)="nameStaff(e)" [disabled]="!naming[e.id].uid || !naming[e.id].roleId">Name</button></div>
                              </div>
                            }
                            @if (e.current && e.managed) {
                              <div class="edit" [attr.data-claim]="e.enterprise">
                                <div class="muted">You manage this client's organisation for them. Invite their own administrator: once they've accepted, they can take it over.</div>
                                <div class="form">
                                  <mat-form-field appearance="outline" class="w-100"><input matInput type="email" placeholder="Their administrator's email" [(ngModel)]="claimEmail[e.id]"
                                  [name]="'claim' + e.id" [attr.aria-label]="'Administrator email for ' + e.otherName"></mat-form-field>
                                  <div class="row-actions"><button mat-stroked-button color="primary" (click)="inviteClaimant(e)" [disabled]="busy || !claimEmail[e.id]">Invite their administrator</button></div>
                                </div>
                              </div>
                            }
                          </div>
                        }
                        @if (views.length) {
                          <h3 class="sub">Who looked at your assets' history</h3>
                          <table><thead><tr><th>Who</th><th>Inspection</th><th>When</th></tr></thead>
                          <tbody>@for (v of views.slice(0, 20); track v) {
                            <tr><td>{{ v.name }}</td><td>{{ v.inspectionName }}</td><td>{{ when(v.at) | date:'medium' }}</td></tr>
                          }</tbody></table>
                        }
                        @if (!asEnterprise.length && !asVendor.length) {
                          <p class="muted">No engagements yet.</p>
                        }
                      </mat-card>
                    }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OrgEngagementsComponent implements OnInit, OnChanges, OnDestroy {
  @Input() orgId = '';
  @Input() memberIds: string[] = [];
  @Input() siteWord = 'site';

  canManage = false;
  asEnterprise: any[] = [];
  asVendor: any[] = [];
  views: any[] = [];
  vendors: { id: string, name: string }[] = [];
  members: any[] = [];
  permissions: Record<string, { label: string, description: string }> = {};
  ceilingKeys: string[] = [];
  scopes: { label: string, scope: { kind: string, id: string } }[] = [];
  naming: Record<string, { uid: string, roleId: string, scope: any }> = {};
  claimEmail: Record<string, string> = {};
  engaging = false;
  busy = false;
  draft: any = this.fresh();
  private destroy$ = new Subject<void>();

  /** Engagements need Enterprise (functions/src/features.ts): made before, they keep working and can be ended. */
  locked = false;
  constructor(private backend: BackendService, private ui: UiService, private toastr: ToastrService, private features: FeaturesService) { }

  private get api() { return this.backend.platformApi; }
  sameScope = (a: any, b: any) => !!a && !!b && a.kind === b.kind && a.id === b.id;

  ngOnInit(): void { this.ui.changeAssetOrProjectData$.pipe(takeUntil(this.destroy$)).subscribe(() => this.buildScopes()); }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }
  ngOnChanges(): void {
    this.features.allowed(this.orgId, 'engagements').then(a => this.locked = !a);
    if (this.orgId) { this.draft = this.fresh(); this.load(); }
  }

  private fresh() {
    return { vendor: '', scopes: [{ kind: 'org', id: this.orgId }], ceiling: ['view', 'contribute', 'review'], history: 'approved_last_n', historyN: 3,
             blindFirstPass: false, rosterApproval: false, lastDay: '' };
  }
  /** Today, as a date input wants it (local). */
  get today(): string { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  /** A last day's end (local time), as the API takes an engagement's end. */
  private endOf(day: string): string { return new Date(`${day}T23:59:59.999`).toISOString(); }
  /** An engagement's end as a date (the API sends times as { $time }). */
  endDate(end: any): Date | null {
    if (!end) { return null; }
    const d = new Date(end?.$time || end);
    return isNaN(d.getTime()) ? null : d;
  }
  /** An engagement's end as the day shown (local). */
  dayOf(end: any): string {
    if (!end) { return ''; }
    const d = this.endDate(end);
    if (!d) { return ''; }
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private buildScopes(): void {
    this.scopes = [{ label: 'All our assets', scope: { kind: 'org', id: this.orgId } },
      ...this.ui.allSites.filter((s: any) => (s.ownerOrg || s.domain) === this.orgId)
        .map((s: any) => ({ label: `${this.siteWord[0].toUpperCase()}${this.siteWord.slice(1)}: ${s.name}`, scope: { kind: 'site', id: s.id } })),
      ...this.ui.allAssets.filter((a: any) => (a.ownerOrg || a.domain) === this.orgId)
        .map((a: any) => ({ label: `Asset: ${a.assetName || a.name}`, scope: { kind: 'asset', id: a.id } }))];
  }

  async load(): Promise<void> {
    const mine = await this.api.identity.permissions({ org: this.orgId }).catch(() => ({ permissions: [] as string[], administerOnly: [] }));
    this.canManage = mine.permissions.includes('manage-access');
    if (!this.canManage) { return; }
    this.buildScopes();
    const [roles, all, vendors, views] = await Promise.all([
      this.api.identity.roles(this.orgId), this.api.engagements.list(this.orgId), this.api.engagements.vendors().catch(() => []),
      this.api.engagements.historyViews(this.orgId).catch(() => [])]);
    this.permissions = roles.permissions;
    this.ceilingKeys = Object.keys(roles.permissions).filter(p => p !== 'administer');
    this.asEnterprise = all.filter(e => e.side === 'enterprise');
    this.asVendor = all.filter(e => e.side === 'vendor');
    this.asVendor.forEach(e => this.naming[e.id] = this.naming[e.id] || { uid: '', roleId: '', scope: e.scopes?.[0] || null });
    this.vendors = vendors.filter(v => v.id !== this.orgId);
    this.views = views;
    const people = this.memberIds.length ? await this.api.account.people(this.memberIds).catch(() => []) : [];
    this.members = people.map((p: any) => ({ uid: p.id || p.uid, name: p.displayName || [p.firstName, p.lastName].filter(Boolean).join(' '), email: p.email || '' }));
  }

  historyText(e: any): string {
    return e.history === 'none' ? 'only their own work' : e.history === 'approved_full' ? 'all approved inspections'
      : `the last ${e.historyN || 3} approved inspections`;
  }

  scopeLabel(s: any, e: any): string {
    const i = (e.scopes || []).findIndex((x: any) => this.sameScope(x, s));
    if (i >= 0) { return e.scopeNames[i]; }
    return this.scopes.find(x => this.sameScope(x.scope, s))?.label || `${s.kind}: ${s.id}`;
  }

  when(v: any): any { return v?.$time || v?.toDate?.() || v; }

  toggleCeiling(p: string, on: boolean): void {
    this.draft.ceiling = on ? Array.from(new Set([...this.draft.ceiling, p])) : this.draft.ceiling.filter((x: string) => x !== p);
    if (on && (p === 'approve' || p === 'approve-critical')) { this.draft.rosterApproval = true; }
  }

  private done(p: Promise<any>, ok: string): void {
    this.busy = true;
    p.then(() => { this.toastr.success('', ok); return this.load(); }).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  engage(): void {
    const d = this.draft;
    const scopes = (d.scopes || []).filter((x: any) => x?.id);
    this.done(this.api.engagements.create(this.orgId, { vendor: d.vendor, scopes: scopes.length ? scopes : [{ kind: 'org', id: this.orgId }], ceiling: d.ceiling, history: d.history, historyN: d.historyN,
                                                       blindFirstPass: d.blindFirstPass, rosterApproval: d.rosterApproval,
                                                       ...(d.lastDay ? { end: this.endOf(d.lastDay) } : {}) })
      .then(() => { this.engaging = false; this.draft = this.fresh(); }), 'Vendor engaged');
  }

  decide(e: any, s: any, approve: boolean): void { this.done(this.api.engagements.decide(e.id, s.grantId, approve), approve ? `${s.name} approved` : `${s.name} rejected`); }
  removeStaff(e: any, s: any): void { this.done(this.api.engagements.removeStaff(e.id, s.grantId), `${s.name} taken off`); }
  setEnd(e: any, day: string): void {
    if ((day || '') === this.dayOf(e.end)) { return; }
    this.done(this.api.engagements.update(e.id, { end: day ? this.endOf(day) : null }), day ? `Last day: ${day}` : 'Last day removed: end it by hand');
  }
  setHistory(e: any, history: string): void { this.done(this.api.engagements.update(e.id, { history }), 'History setting changed'); }

  end(e: any): void {
    if (!window.confirm(`End the engagement with ${e.otherName}? Their staff lose access to your assets through it at once.`)) { return; }
    this.done(this.api.engagements.end(e.id), 'Engagement ended');
  }

  inviteClaimant(e: any): void {
    this.done(this.api.engagements.inviteClaimant(e.enterprise, this.claimEmail[e.id]).then(() => { this.claimEmail[e.id] = ''; }),
              `Invitation sent to ${this.claimEmail[e.id]}`);
  }

  nameStaff(e: any): void {
    const n = this.naming[e.id];
    this.done(this.api.engagements.nameStaff(e.id, { uid: n.uid, roleId: n.roleId, scope: n.scope || e.scopes[0] })
      .then(r => { this.naming[e.id] = { uid: '', roleId: '', scope: e.scopes?.[0] || null }; if (r.pending) { this.toastr.info('', 'Waiting for the client\'s approval'); } }),
      'Named');
  }
}

/**
 * An enterprise its vendor manages (identity C2; functions/src/api/claim.ts): who manages it, and for its own
 * administrator, taking it over. Shown at the top of the Organisation page.
 */
@Component({
    selector: 'app-org-managed',
    styles: [`
    .managed { display: flex; gap: 14px; align-items: center; padding: 16px 22px; border-left: 4px solid #6b4fbb; margin-bottom: 16px; }
    .managed > mat-icon { color: var(--dd-primary); }
    .managed__text { flex: 1; }
    .muted { color: var(--dd-ink-2); font-size: 0.85rem; margin-top: 2px; }
  `],
    template: `
    @if (managedBy && shown) {
      <mat-card appearance="outlined" class="managed" id="managed-banner">
        <mat-icon>support_agent</mat-icon>
        <div class="managed__text"><b>Managed by {{ managerName }}</b>
        @if (ownAdmin) {
          <div class="muted">They set this organisation up and act for it. Take it over to run it yourselves: they stop acting for it and
          are told; their staff keep working on your assets through their engagement, which you can then change or end.</div>
        }
        @if (!ownAdmin) {
          <div class="muted">You act for this organisation until its own administrator takes it over. Invite them from your own
          organisation's "Clients who engage you".</div>
        }</div>
        @if (ownAdmin && room) {
          <button mat-flat-button color="primary" id="claim-org" (click)="claim()" [disabled]="busy">Take over</button>
        }
        @if (ownAdmin && !room) {
          <div class="muted" data-part="claim-no-room">Taking it over makes it an organisation of its own on this installation, which has no room for one more:
            ask this installation's operators.</div>
        }
      </mat-card>
    }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OrgManagedComponent implements OnChanges {
  @Input() orgId = '';
  @Input() memberIds: string[] = [];
  /** The vendor managing this organisation for it, until its own administrator takes it over. */
  @Input() managedBy: string | null = null;
  shown = false;
  ownAdmin = false;
  /** Taking over needs room for one more organisation (functions/src/features.ts). */
  room = true;
  managerName = 'your vendor';
  busy = false;

  constructor(private backend: BackendService, private toastr: ToastrService, private features: FeaturesService) { }

  async ngOnChanges(): Promise<void> {
    this.features.forget();
    this.features.of(this.orgId).then(f => this.room = f.roomForOrganisation !== false);
    this.shown = false;
    if (!this.orgId || !this.managedBy) { return; }
    const api = this.backend.platformApi;
    const mine = await api.identity.permissions({ org: this.orgId }).catch(() => ({ permissions: [] as string[] }));
    if (!mine.permissions.includes('manage-access')) { return; }
    // its own administrator (a member, not someone acting for it from the vendor); the API checks this again
    const me = this.backend.getCurrentUser()?.uid || '';
    this.ownAdmin = mine.permissions.includes('administer') && this.memberIds.includes(me);
    const vendors = await api.engagements.vendors().catch(() => [] as { id: string, name: string }[]);
    this.managerName = vendors.find(v => v.id === this.managedBy)?.name || 'your vendor';
    this.shown = true;
  }

  claim(): void {
    if (!window.confirm(`Take this organisation over from ${this.managerName}? Their administrators stop acting for it.`)) { return; }
    this.busy = true;
    this.backend.platformApi.engagements.claim(this.orgId)
      .then(() => { this.managedBy = null; this.toastr.success('', 'You now run this organisation'); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
}
