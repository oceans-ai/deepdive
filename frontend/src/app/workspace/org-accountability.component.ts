import { Component, Input, OnChanges, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';

interface Row { scope: { kind: string, id: string }; label: string; kindLabel: string; holder: any | null; vacant: any | null; inherits: string; }

/**
 * An organisation's Accountable Owners when it is on grants (platform plan, identity C3; functions/src/api/accountability.ts):
 * who is accountable for the organisation, each site and the assets that have their own; vacant scopes and their
 * deadline; deputies; naming a new one (replacing the one before); contractors allowed or not; and who was
 * accountable at a past date. Shown to people who manage access in the organisation.
 */
@Component({
    selector: 'app-org-accountability',
    styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .org-card__head h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .lead { color: var(--dd-ink-2); margin: 0 0 10px; font-size: 0.9rem; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .sub { margin: 18px 0 8px; font-size: 1rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; margin-top: 6px; }
    th { text-align: left; font-size: 0.72rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); padding: 6px; border-bottom: 1px solid var(--dd-line); }
    td { padding: 8px 6px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
    .chip { font-size: 0.78rem; padding: 2px 4px 2px 8px; border-radius: 10px; background: var(--dd-raised); color: var(--dd-ink); display: inline-flex; align-items: center; gap: 2px; }
    .chip button { border: 0; background: none; cursor: pointer; color: var(--dd-ink-2); padding: 0 2px; font-size: 0.9rem; line-height: 1; }
    .vacant { background: var(--dd-watch-soft); color: var(--dd-watch); padding: 2px 8px; border-radius: 10px; font-size: 0.78rem; display: inline-flex; align-items: center; gap: 4px; }
    .vacant mat-icon { font-size: 15px; width: 15px; height: 15px; }
    .kind { font-size: 0.72rem; color: var(--dd-ink-2); text-transform: uppercase; letter-spacing: .04em; }
    .inline { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .inline mat-form-field { width: 220px; }
    .row-actions { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
    /* TODO(mdc-migration): The following rule targets internal classes of form-field that may no longer apply for the MDC version. */
    ::ng-deep .acc-field .mat-form-field-wrapper { padding-bottom: 0; }
  `],
    template: `
    @if (canManage) {
      <mat-card appearance="outlined" class="org-card" id="accountability">
        <div class="org-card__head">
          <div><h2>Accountable Owners</h2>
          <p class="lead">One person is accountable for each scope: they decide on change requests and receive escalations. An asset or {{ siteWord }}
          without its own falls to the nearest one above it. Deputies are told too and prepare items; decisions stay with the Accountable Owner.</p></div>
          @if (canAdminister) {
            <mat-slide-toggle color="primary" [checked]="contractorsAllowed" (change)="setContractors($event.checked)" id="acc-contractors">
            Contractors may be Accountable Owners</mat-slide-toggle>
          }
        </div>
        <table>
          <thead><tr><th>Scope</th><th>Accountable Owner</th><th>Deputies</th><th></th></tr></thead>
          <tbody>
            @for (r of rows; track r) {
              <tr [attr.data-scope]="r.scope.kind + ':' + r.scope.id">
                <td><div class="kind">{{ r.kindLabel }}</div>{{ r.label }}</td>
                <td>
                  @if (r.holder) {
                    {{ r.holder.name }}<div class="muted">since {{ when(r.holder.start) | date:'mediumDate' }}</div>
                  }
                  @if (!r.holder && r.vacant) {
                    <span class="vacant"><mat-icon>warning</mat-icon> Vacant: name one by {{ when(r.vacant.deadline) | date:'mediumDate' }}</span>
                    <div class="muted">{{ r.vacant.name }} {{ r.vacant.endedBy === 'deprovisioned' ? 'left' : 'stopped' }} on {{ when(r.vacant.end) | date:'mediumDate' }}.
                    {{ r.inherits }}</div>
                  }
                  @if (!r.holder && !r.vacant) {
                    <span class="muted">{{ r.inherits || 'Nobody yet' }}</span>
                  }
                </td>
                <td>
                  @if (r.holder) {
                    <div class="chips">
                      @for (d of r.holder.deputies; track d) {
                        <span class="chip" [attr.data-deputy]="d.uid">{{ d.name }}{{ d.vendor ? ' (vendor)' : '' }}
                          <button (click)="removeDeputy(r, d)" [attr.aria-label]="'Remove deputy ' + d.name" matTooltip="Remove">×</button></span>
                        }
                        @if (deputyFor !== key(r)) {
                          <button mat-button color="primary" (click)="deputyFor = key(r); deputy = ''" [attr.aria-label]="'Add a deputy for ' + r.label">+ Deputy</button>
                        }
                        @if (deputyFor === key(r)) {
                          <div class="inline">
                            <mat-form-field appearance="outline" class="acc-field"><mat-select [(ngModel)]="deputy" placeholder="Deputy" [attr.aria-label]="'Deputy for ' + r.label">
                              @for (p of deputyChoices(r); track p) {
                                <mat-option [value]="p.uid">{{ p.name }}{{ p.vendor ? ' (' + p.vendor + ')' : '' }}</mat-option>
                              }</mat-select></mat-form-field>
                              <button mat-button (click)="deputyFor = ''">Cancel</button>
                              <button mat-flat-button color="primary" [disabled]="!deputy || busy" (click)="addDeputy(r)">Add</button>
                            </div>
                          }
                        </div>
                      }
                    </td>
                    <td><div class="row-actions">
                      @if (naming !== key(r)) {
                        <button mat-stroked-button color="primary" (click)="naming = key(r); chosen = ''" [attr.aria-label]="'Name the Accountable Owner of ' + r.label">
                        {{ r.holder ? 'Change' : 'Name' }}</button>
                      }
                      @if (naming === key(r)) {
                        <div class="inline">
                          <mat-form-field appearance="outline" class="acc-field"><mat-select [(ngModel)]="chosen" placeholder="Who" [attr.aria-label]="'Accountable Owner of ' + r.label">
                            @for (m of members; track m) {
                              <mat-option [value]="m.uid" [disabled]="m.uid === r.holder?.uid">{{ m.name || m.email }}</mat-option>
                            }</mat-select></mat-form-field>
                            <button mat-button (click)="naming = ''">Cancel</button>
                            <button mat-flat-button color="primary" [disabled]="!chosen || busy" (click)="name(r)">Save</button>
                          </div>
                        }
                      </div></td>
                    </tr>
                  }
                </tbody>
              </table>
              @if (assetChoices.length) {
                <div class="inline" style="margin-top: 10px">
                  <span class="muted">Give an asset its own Accountable Owner:</span>
                  <mat-form-field appearance="outline" class="acc-field"><mat-select [(ngModel)]="extraAsset" placeholder="Asset" aria-label="Asset" (selectionChange)="addAssetRow()">
                    @for (a of assetChoices; track a) {
                      <mat-option [value]="a.id">{{ a.assetName || a.name }}</mat-option>
                    }</mat-select></mat-form-field>
                  </div>
                }
                <h3 class="sub">Who was accountable</h3>
                <div class="inline">
                  <span class="muted">On</span>
                  <input type="date" [(ngModel)]="asOf" (change)="loadAsOf()" aria-label="Who was accountable on this date" id="acc-asof">
                  @if (asOf && !past.length) {
                    <span class="muted">nobody was named then</span>
                  }
                </div>
                @if (asOf && past.length) {
                  <table><tbody>
                    @for (p of past; track p) {
                      <tr><td>{{ p.scopeName }}</td><td>{{ p.name }}</td>
                      <td class="muted">{{ when(p.start) | date:'mediumDate' }} – {{ p.end ? (when(p.end) | date:'mediumDate') : 'now' }}</td></tr>
                    }</tbody></table>
                  }
                  @if (history.length) {
                    <table><thead><tr><th>Ended</th><th>Scope</th><th>Who</th><th>How</th></tr></thead>
                    <tbody>@for (h of history.slice(0, 15); track h) {
                      <tr><td>{{ when(h.end) | date:'mediumDate' }}</td><td>{{ h.scopeName }}</td><td>{{ h.name }}</td>
                      <td class="muted">{{ endedText(h) }}</td></tr>
                    }</tbody></table>
                  }
                </mat-card>
              }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OrgAccountabilityComponent implements OnInit, OnChanges, OnDestroy {
  @Input() orgId = '';
  @Input() memberIds: string[] = [];
  @Input() siteWord = 'site';

  canManage = false;
  canAdminister = false;
  contractorsAllowed = false;
  rows: Row[] = [];
  history: any[] = [];
  past: any[] = [];
  members: any[] = [];
  vendorStaff: any[] = [];
  assetChoices: any[] = [];
  naming = '';
  chosen = '';
  deputyFor = '';
  deputy = '';
  extraAsset = '';
  asOf = '';
  busy = false;
  private extraAssets = new Set<string>();
  private last: { current: any[], vacant: any[] } | null = null;
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, private ui: UiService, private toastr: ToastrService) { }

  private get api() { return this.backend.platformApi; }
  key = (r: Row) => `${r.scope.kind}:${r.scope.id}`;
  when(v: any): any { return v?.$time || v?.toDate?.() || v; }

  // sites and assets arrive after the page opens: the rows follow them
  ngOnInit(): void { this.ui.changeAssetOrProjectData$.pipe(takeUntil(this.destroy$)).subscribe(() => { if (this.last) { this.build(this.last); } }); }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }
  ngOnChanges(): void { if (this.orgId) { this.load(); } }

  async load(): Promise<void> {
    const mine = await this.api.identity.permissions({ org: this.orgId }).catch(() => ({ permissions: [] as string[] }));
    this.canManage = mine.permissions.includes('manage-access');
    this.canAdminister = mine.permissions.includes('administer');
    if (!this.canManage) { return; }
    const [acc, people, engagements] = await Promise.all([
      this.api.identity.accountability(this.orgId),
      this.memberIds.length ? this.api.account.people(this.memberIds).catch(() => []) : Promise.resolve([]),
      this.api.engagements.list(this.orgId).catch(() => [])]);
    this.contractorsAllowed = acc.contractorsAllowed;
    this.history = acc.history;
    this.members = (people as any[]).map(p => ({ uid: p.id || p.uid, name: p.displayName || [p.firstName, p.lastName].filter(Boolean).join(' ') || p.email, email: p.email || '' }));
    this.vendorStaff = (engagements as any[]).filter(e => e.side === 'enterprise' && e.current)
      .flatMap(e => (e.staff || []).filter((s: any) => !s.pending).map((s: any) => ({ uid: s.uid, name: s.name, vendor: e.otherName })));
    this.build(acc);
  }

  private build(acc: { current: any[], vacant: any[] }): void {
    this.last = acc;
    const org = this.ui.allCompanies?.find?.((c: any) => c.id === this.orgId);
    const sites = (this.ui.allSites || []).filter((s: any) => (s.ownerOrg || s.domain) === this.orgId && !s.deleted);
    const assets = (this.ui.allAssets || []).filter((a: any) => (a.ownerOrg || a.domain) === this.orgId && !a.deleted);
    const at = (kind: string, id: string) => acc.current.find(r => r.scope.kind === kind && r.scope.id === id) || null;
    const vac = (kind: string, id: string) => acc.vacant.find(r => r.scope.kind === kind && r.scope.id === id) || null;
    const orgHolder = at('org', this.orgId);
    const Site = this.siteWord[0].toUpperCase() + this.siteWord.slice(1);
    const rows: Row[] = [{ scope: { kind: 'org', id: this.orgId }, label: orgHolder?.scopeName || org?.name || 'The organisation', kindLabel: 'Organisation',
                           holder: orgHolder, vacant: vac('org', this.orgId), inherits: '' }];
    const siteHolder = new Map<string, any>();
    for (const s of sites) {
      const h = at('site', s.id);
      siteHolder.set(s.id, h);
      rows.push({ scope: { kind: 'site', id: s.id }, label: s.name, kindLabel: Site, holder: h, vacant: vac('site', s.id),
                  inherits: orgHolder ? `For now: the organisation's, ${orgHolder.name}.` : 'Nobody for the organisation either.' });
    }
    const assetIds = new Set<string>([...acc.current, ...acc.vacant].filter(r => r.scope.kind === 'asset').map(r => r.scope.id));
    this.extraAssets.forEach(id => assetIds.add(id));
    for (const id of Array.from(assetIds)) {
      const a = assets.find((x: any) => x.id === id);
      const up = a?.siteId ? siteHolder.get(a.siteId) : null;
      const h = at('asset', id), v = vac('asset', id);
      rows.push({ scope: { kind: 'asset', id }, label: a?.assetName || a?.name || h?.scopeName || v?.scopeName || id, kindLabel: 'Asset', holder: h, vacant: v,
                  inherits: up ? `For now: its ${this.siteWord}'s, ${up.name}.` : orgHolder ? `For now: the organisation's, ${orgHolder.name}.` : '' });
    }
    this.rows = rows;
    this.assetChoices = assets.filter((a: any) => !assetIds.has(a.id));
  }

  addAssetRow(): void {
    if (!this.extraAsset) { return; }
    this.extraAssets.add(this.extraAsset);
    const id = this.extraAsset;
    this.extraAsset = '';
    this.load().then(() => { this.naming = `asset:${id}`; this.chosen = ''; });
  }

  deputyChoices(r: Row): any[] {
    const taken = new Set([r.holder?.uid, ...(r.holder?.deputies || []).map((d: any) => d.uid)]);
    return [...this.members, ...this.vendorStaff].filter((p, i, all) => !taken.has(p.uid) && all.findIndex(x => x.uid === p.uid) === i);
  }

  endedText(h: any): string {
    const next = h.successor ? this.members.find(m => m.uid === h.successor)?.name : '';
    return h.endedBy === 'reassigned' ? `Replaced${next ? ' by ' + next : ''}` : h.endedBy === 'deprovisioned' ? 'Left the organisation' : 'Role ended';
  }

  private done(p: Promise<any>, ok: string): void {
    this.busy = true;
    p.then(() => { this.toastr.success('', ok); this.naming = ''; this.deputyFor = ''; return this.load(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  name(r: Row): void {
    const who = this.members.find(m => m.uid === this.chosen)?.name || 'They';
    this.done(this.api.identity.nameAccountable(this.orgId, r.scope, this.chosen), `${who} is now accountable for ${r.label}`);
  }
  addDeputy(r: Row): void { this.done(this.api.identity.addDeputy(r.holder.id, this.deputy), 'Deputy added'); }
  removeDeputy(r: Row, d: any): void { this.done(this.api.identity.removeDeputy(r.holder.id, d.uid), `${d.name} is no longer a deputy`); }
  setContractors(on: boolean): void {
    this.done(this.api.identity.accountabilitySettings(this.orgId, on), on ? 'Contractors may be Accountable Owners' : 'Only employees may be Accountable Owners');
  }

  async loadAsOf(): Promise<void> {
    if (!this.asOf) { this.past = []; return; }
    const end = new Date(`${this.asOf}T23:59:59`).toISOString();
    this.past = (await this.api.identity.accountability(this.orgId, end).catch(() => ({ current: [] as any[] }))).current;
  }
}
