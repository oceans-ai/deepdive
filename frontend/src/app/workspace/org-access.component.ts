import { Component, Input, OnChanges, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';

/**
 * An organisation's roles and people when it is on grants (platform plan, identity B3; functions/src/api/identity.ts,
 * invitations.ts): the industry's names for its roles, its roles and what each can do (its own made from the fixed
 * permissions), its members with their roles and where each applies, inviting someone with roles at scopes, and the
 * invitations waiting. What the signed-in person can change follows their own permissions (administer the roles;
 * manage access).
 */
@Component({
    selector: 'app-org-access',
    styles: [`
    .inv-ind { margin: 2px 0 10px; } .inv-ind .hint { color: var(--dd-ink-3); font-weight: 400; }
    .inv-ind__chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
    .inv-chip { font: inherit; font-size: 0.86rem; padding: 4px 10px; cursor: pointer; background: var(--dd-surface); color: var(--dd-ink);
      border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); }
    .inv-chip.on { border-color: var(--dd-primary); background: var(--dd-primary-soft); color: var(--dd-primary); font-weight: 600; }
    /* as the organisation page's other cards (its styles don't reach inside this component) */
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .org-card__head h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .org-table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
    .org-table th { text-align: left; font-weight: 600; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--dd-ink-2); padding: 8px; border-bottom: 1px solid var(--dd-line); }
    .org-table td { padding: 6px 8px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    .org-table td.actions { text-align: right; white-space: nowrap; }
    .org-table .n { text-align: right; font-variant-numeric: tabular-nums; }
    .person { font-weight: 500; color: var(--dd-ink); }
    .person-email { font-size: 0.8rem; color: var(--dd-ink-2); }
    .you { margin-left: 8px; padding: 1px 8px; border-radius: 10px; background: var(--dd-primary-soft); color: var(--dd-primary); font-size: 0.72rem; }
    .lead { font-size: 0.9rem; }
    .sub { margin: 18px 0 8px; font-size: 1rem; }
    .ready { border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 14px; margin: 12px 0 4px; }
    .ready__head { display: flex; align-items: center; gap: 8px; font-weight: 600; }
    .ready__head mat-icon, .check mat-icon { flex: none; }
    .check { display: flex; gap: 8px; align-items: flex-start; padding: 6px 0; border-top: 1px solid var(--dd-line); font-size: 0.88rem; }
    .check:first-of-type { border-top: 0; }
    .check small { display: block; color: var(--dd-ink-2); }
    .check .items { color: var(--dd-ink); font-size: 0.82rem; }
    .st-ok { color: var(--dd-ok); } .st-warning { color: var(--dd-watch); } .st-info { color: var(--dd-ink-2); }
    .lead { color: var(--dd-ink-2); margin: 0 0 10px; }
    .pack { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { font-size: 0.78rem; padding: 2px 8px; border-radius: 10px; background: var(--dd-raised); color: var(--dd-ink); white-space: nowrap; }
    .chip.scope { background: var(--dd-surface); border: 1px solid var(--dd-line); }
    .grant { display: inline-flex; align-items: center; gap: 2px; margin: 2px 6px 2px 0; }
    .grant button { width: 22px; height: 22px; line-height: 22px; }
    .grant mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .form { display: grid; gap: 4px 12px; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); align-items: end; margin: 8px 0 4px; }
    .perm-list { display: grid; gap: 6px; margin: 4px 0 10px; }
    .perm-list small { display: block; color: var(--dd-ink-2); margin-left: 28px; }
    .edit { background: var(--dd-raised); border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 14px; margin: 6px 0 12px; }
    .muted { color: var(--dd-ink-3); }
    .row-actions { display: flex; gap: 6px; justify-content: flex-end; }
    .w-100 { width: 100%; }
  `],
    template: `
    <mat-card appearance="outlined" class="org-card" id="people">
      <div class="org-card__head">
        <div><h2>Roles and people</h2>
        <p class="lead">What people can do comes from their roles, each given for the whole organisation, a {{ siteWord }}, an asset or an inspection.</p></div>
        @if (canManage) {
          <button mat-stroked-button color="primary" (click)="inviting = !inviting"><mat-icon>person_add</mat-icon> Invite someone</button>
        }
      </div>
    
      <!-- the readiness check before going live (blueprint 14.10) -->
      @if (readiness) {
        <div class="ready" id="readiness">
          <div class="ready__head">
            <mat-icon [class]="readiness.ready ? 'st-ok' : 'st-warning'">{{ readiness.ready ? 'verified' : 'pending_actions' }}</mat-icon>
            <span>{{ readiness.ready ? 'Ready to go live' : 'Before going live: ' + warnings + (warnings === 1 ? ' thing' : ' things') + ' to look at' }}</span>
            <button mat-button (click)="showReadiness = !showReadiness">{{ showReadiness ? 'Hide' : 'Show' }}</button>
          </div>
          @if (showReadiness) {
            @for (c of readiness.checks; track c) {
              <div class="check" [attr.data-check]="c.id">
                <mat-icon [class]="'st-' + c.status" [attr.aria-label]="c.status">{{ c.status === 'ok' ? 'check_circle' : c.status === 'warning' ? 'warning' : 'info' }}</mat-icon>
                <div><span>{{ c.label }}</span>@if (c.detail) {
                <small>{{ c.detail }}</small>
              }
              @if (c.items?.length) {
                <div class="items">{{ c.items.join(', ') }}</div>
              }</div>
            </div>
          }
          @if (readiness.sites.length) {
            <table class="org-table" style="margin-top:8px">
              <thead><tr><th>{{ siteWord }}</th><th>Accountable Owner</th><th class="n">Can sign</th><th class="n">Second signature</th></tr></thead>
              <tbody>@for (r of readiness.sites; track r) {
                <tr [attr.data-site]="r.siteId">
                  <td>{{ r.siteName }}</td>
                  <td>@if (!r.accountable.length) {
                    <span class="st-warning">None</span>
                  }
                  @for (a of r.accountable; track a) {
                    <div>{{ a.name }} <span class="person-email">{{ a.role }}{{ a.inherited ? ', from the organisation' : '' }}{{ a.type && a.type !== 'employee' ? ', ' + a.type : '' }}</span></div>
                  }</td>
                  <td class="n" [class.st-warning]="!r.signers">{{ r.signers }}</td>
                  <td class="n" [class.st-warning]="r.secondSigners < 2">{{ r.secondSigners }}</td>
                </tr>
              }</tbody>
            </table>
          }
        }
      </div>
    }
    
    <!-- inviting -->
    @if (inviting) {
      <div class="edit">
        <h3 class="sub" style="margin-top:0">Invite someone</h3>
        <div class="form">
          <div><label class="dlg-label">Email</label>
          <mat-form-field appearance="outline" class="w-100"><input matInput type="email" [(ngModel)]="invite.email" name="inviteEmail" id="invite-email"></mat-form-field></div>
          <div><label class="dlg-label">As</label>
          <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="invite.type" name="inviteType" id="invite-type">
            <mat-option value="employee">Employee</mat-option><mat-option value="contractor">Contractor</mat-option>
            <mat-option value="guest">Guest (for some {{ siteWord }}s, assets or inspections only)</mat-option>
          </mat-select></mat-form-field></div>
        </div>
        @for (g of invite.grants; track g; let i = $index) {
          <div class="form">
            <div><label class="dlg-label">Role</label>
            <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="g.roleId" [name]="'invRole' + i" [id]="'invite-role-' + i">
              @for (r of roles; track r) {
                <mat-option [value]="r.id">{{ r.name }}</mat-option>
              }</mat-select></mat-form-field></div>
              <div><label class="dlg-label">For</label>
              <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="g.scope" [name]="'invScope' + i" [id]="'invite-scope-' + i" [compareWith]="sameScope">
                @for (s of scopes; track s) {
                  <mat-option [value]="s.scope">{{ s.label }}</mat-option>
                }</mat-select></mat-form-field></div>
              </div>
            }
            @if (industryChoices.length) {
              <div class="inv-ind"><label class="dlg-label">Industries they work in <span class="hint">(on their profile)</span></label>
                <div class="inv-ind__chips" role="group" aria-label="Industries they work in">
                  @for (i of industryChoices; track i) {
                    <button type="button" class="inv-chip" [class.on]="invite.industries.includes(i)" [attr.aria-pressed]="invite.industries.includes(i)"
                      (click)="toggleIndustry(i)" [attr.data-industry]="i">{{ i }}</button>
                  }
                </div></div>
            }
            <div class="row-actions">
              <button mat-button (click)="invite.grants.push({ roleId: '', scope: $safeNavigationMigration(scopes[0]?.scope) })">Add another role</button>
              <button mat-button (click)="inviting = false">Cancel</button>
              <button mat-flat-button color="primary" id="invite-send" (click)="sendInvite()" [disabled]="busy || !invite.email">Send invitation</button>
            </div>
          </div>
        }
    
        <!-- people -->
        <h3 class="sub">People</h3>
        <table class="org-table">
          <thead><tr><th>Name</th><th>Roles</th><th></th></tr></thead>
          <tbody>
            @for (m of members; track m) {
              <tr [attr.data-uid]="m.uid">
                <td><div class="person">{{ m.name || m.email || m.uid }}@if (m.uid === me) {
                  <span class="you">You</span>
                }</div>
                @if (m.name) {
                  <div class="person-email">{{ m.email }}</div>
                }
                @if (m.type && m.type !== 'employee') {
                  <div class="person-email">{{ m.type }}</div>
                }</td>
                <td>
                  @for (g of m.grants; track g) {
                    <span class="grant">
                      <span class="chip">{{ g.roleName }}</span><span class="chip scope">{{ scopeName(g.scope) }}</span>
                      @if (canManage && g.uid !== me) {
                        <button mat-icon-button (click)="endGrant(g)" [matTooltip]="'End: ' + g.roleName" [attr.aria-label]="'End ' + g.roleName"><mat-icon>close</mat-icon></button>
                      }
                    </span>
                  }
                  @if (!m.grants.length) {
                    <span class="muted">No roles</span>
                  }
                  @if (adding === m.uid) {
                    <div class="form">
                      <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="addRole" name="addRole" placeholder="Role">
                        @for (r of roles; track r) {
                          <mat-option [value]="r.id">{{ r.name }}</mat-option>
                        }</mat-select></mat-form-field>
                        <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="addScope" name="addScope" [compareWith]="sameScope" placeholder="For">
                          @for (s of scopes; track s) {
                            <mat-option [value]="s.scope">{{ s.label }}</mat-option>
                          }</mat-select></mat-form-field>
                          <div class="row-actions"><button mat-button (click)="adding = null">Cancel</button>
                          <button mat-flat-button color="primary" (click)="giveRole(m)" [disabled]="!addRole || !addScope">Give</button></div>
                        </div>
                      }
                    </td>
                    <td class="actions">
                      @if (canManage && m.uid !== me) {
                        <button mat-icon-button (click)="startAdding(m)" matTooltip="Give a role" [attr.aria-label]="'Give a role to ' + (m.name || m.email)"><mat-icon>add_moderator</mat-icon></button>
                      }
                      @if (canManage || m.uid === me) {
                        <button mat-icon-button (click)="remove(m)" [matTooltip]="m.uid === me ? 'Leave organisation' : 'Remove'"
                          [attr.aria-label]="m.uid === me ? 'Leave organisation' : 'Remove ' + (m.name || m.email)"><mat-icon>{{ m.uid === me ? 'logout' : 'person_remove' }}</mat-icon></button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
    
              @if (canManage && invitations.length) {
                <h3 class="sub">Invitations waiting for an answer</h3>
                <table class="org-table">
                  <thead><tr><th>Email</th><th>Roles</th><th>Sent by</th><th></th></tr></thead>
                  <tbody>@for (i of invitations; track i) {
                    <tr>
                      <td>{{ i.email }}<div class="person-email">{{ i.type }}</div></td>
                      <td>@for (g of i.grants; track g) {
                        <span class="grant"><span class="chip">{{ g.roleName }}</span><span class="chip scope">{{ g.scope?.kind === 'org' ? 'Whole organisation' : g.scopeName }}</span></span>
                      }</td>
                      <td>{{ i.invitedByName }}</td>
                      <td class="actions"><button mat-icon-button (click)="withdraw(i)" matTooltip="Withdraw" aria-label="Withdraw invitation"><mat-icon>cancel</mat-icon></button></td>
                    </tr>
                  }</tbody>
                </table>
              }
    
              <!-- roles -->
              <h3 class="sub">Roles</h3>
              @if (canAdminRoles) {
                <div class="pack">
                  <span>Names from</span>
                  <mat-form-field appearance="outline" style="min-width: 180px"><mat-select [(ngModel)]="pack" name="pack" id="role-pack">
                    <mat-option value="generic">General</mat-option><mat-option value="wind">Wind</mat-option><mat-option value="solar">Solar</mat-option><mat-option value="offshore">Offshore</mat-option><mat-option value="process">Oil &amp; gas and process</mat-option>
                  </mat-select></mat-form-field>
                  <button mat-stroked-button (click)="applyPack()" [disabled]="busy || pack === currentPack">Use these names</button>
                  <button mat-stroked-button color="primary" (click)="startRole(null)"><mat-icon>add</mat-icon> New role</button>
                </div>
              }
              @if (editing) {
                <div class="edit">
                  <div class="form">
                    <div><label class="dlg-label">Name</label>
                    <mat-form-field appearance="outline" class="w-100"><input matInput [(ngModel)]="editing.name" name="roleName" id="role-name"></mat-form-field></div>
                    <div><label class="dlg-label">Description</label>
                    <mat-form-field appearance="outline" class="w-100"><input matInput [(ngModel)]="editing.description" name="roleDesc"></mat-form-field></div>
                  </div>
                  <label class="dlg-label">What it can do</label>
                  <div class="perm-list">
                    @for (p of permissionKeys; track p) {
                      <div>
                        <mat-checkbox color="primary" [checked]="editing.permissions.includes(p)" (change)="toggle(p, $event.checked)" [attr.data-perm]="p">{{ permissions[p]?.label }}</mat-checkbox>
                        <small>{{ permissions[p]?.description }}</small>
                      </div>
                    }
                  </div>
                  <div class="row-actions"><button mat-button (click)="editing = null">Cancel</button>
                  <button mat-flat-button color="primary" id="role-save" (click)="saveRole()" [disabled]="busy || !editing.name || !editing.permissions.length">Save</button></div>
                </div>
              }
              <table class="org-table">
                <thead><tr><th>Role</th><th>What it can do</th><th class="n">People</th><th></th></tr></thead>
                <tbody>@for (r of roles; track r) {
                  <tr [attr.data-role]="r.key">
                    <td><b>{{ r.name }}</b>@if (r.description) {
                    <div class="person-email">{{ r.description }}</div>
                  }
                  @if (r.accountable) {
                    <div class="person-email">Accountable for what it covers</div>
                  }</td>
                  <td><div class="chips">@for (p of r.permissions; track p) {
                    <span class="chip" [matTooltip]="$safeNavigationMigration(permissions[p]?.description)">{{ permissions[p]?.label || p }}{{ p === 'administer' && r.administerOnly?.length ? ' (' + r.administerOnly.join(', ') + ')' : '' }}</span>
                  }</div></td>
                  <td class="n">{{ holders(r.id) }}</td>
                  <td class="actions">
                    @if (canAdminRoles) {
                      <button mat-icon-button (click)="startRole(r)" [matTooltip]="'Edit ' + r.name" [attr.aria-label]="'Edit ' + r.name"><mat-icon>edit</mat-icon></button>
                    }
                    @if (canAdminRoles && r.key !== 'org-admin' && !holders(r.id)) {
                      <button mat-icon-button (click)="retire(r)" [matTooltip]="'Retire ' + r.name" [attr.aria-label]="'Retire ' + r.name"><mat-icon>archive</mat-icon></button>
                    }
                  </td>
                </tr>
              }</tbody>
            </table>
          </mat-card>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OrgAccessComponent implements OnInit, OnChanges, OnDestroy {
  @Input() orgId = '';
  @Input() orgName = '';
  @Input() currentPack = 'generic';
  @Input() siteWord = 'site';
  /** the organisation's members (its record's memberIds, written from its memberships) */
  @Input() memberIds: string[] = [];

  me = '';
  roles: any[] = [];
  permissions: Record<string, { label: string, description: string }> = {};
  permissionKeys: string[] = [];
  grants: any[] = [];
  members: any[] = [];
  invitations: any[] = [];
  scopes: { label: string, scope: { kind: string, id: string } }[] = [];
  canManage = false;
  readiness: { ready: boolean, checks: any[], sites: any[] } | null = null;
  showReadiness = true;
  get warnings(): number { return (this.readiness?.checks || []).filter(c => c.status === 'warning').length; }
  canAdminRoles = false;
  busy = false;
  pack = 'generic';
  inviting = false;
  invite: any = { email: '', type: 'employee', grants: [] };
  editing: any = null;
  adding: string | null = null;
  addRole = '';
  addScope: any = null;

  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, private ui: UiService, private toastr: ToastrService) { }

  // the sites and assets come with the app's lists, which may arrive after this page: the scopes follow them
  ngOnInit(): void { this.ui.changeAssetOrProjectData$.pipe(takeUntil(this.destroy$)).subscribe(() => this.buildScopes()); }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  private buildScopes(): void {
    if (!this.orgId) { return; }
    const was = this.scopes.length;
    this.scopes = [{ label: 'Whole organisation', scope: { kind: 'org', id: this.orgId } },
      ...this.ui.allSites.filter((s: any) => (s.ownerOrg || s.domain) === this.orgId)
        .map((s: any) => ({ label: `${this.siteWord[0].toUpperCase()}${this.siteWord.slice(1)}: ${s.name}`, scope: { kind: 'site', id: s.id } })),
      ...this.ui.allAssets.filter((a: any) => (a.ownerOrg || a.domain) === this.orgId)
        .map((a: any) => ({ label: `Asset: ${a.assetName || a.name}`, scope: { kind: 'asset', id: a.id } }))];
    if (!was && this.invite.grants?.length) { this.invite.grants[0].scope = this.scopes[0].scope; }
  }

  private get api() { return this.backend.platformApi; }

  ngOnChanges(): void {
    this.me = this.backend.getCurrentUser()?.uid || '';
    this.pack = this.currentPack || 'generic';
    if (this.orgId) { this.load(); }
  }

  sameScope = (a: any, b: any) => !!a && !!b && a.kind === b.kind && a.id === b.id;

  async load(): Promise<void> {
    const mine = await this.api.identity.permissions({ org: this.orgId }).catch(() => ({ permissions: [], administerOnly: [] }));
    this.canManage = mine.permissions.includes('manage-access');
    this.canAdminRoles = mine.permissions.includes('administer') || mine.administerOnly.includes('roles');
    const r = await this.api.identity.roles(this.orgId);
    this.roles = r.roles;
    this.permissions = r.permissions;
    this.permissionKeys = Object.keys(r.permissions);
    this.buildScopes();
    this.invite = { email: '', type: 'employee', industries: [], grants: [{ roleId: '', scope: this.scopes[0].scope }] };
    this.grants = this.canManage ? (await this.api.identity.grants(this.orgId)).filter(g => g.current) : [];
    this.invitations = this.canManage ? (await this.api.invitations.list(this.orgId)).filter(i => i.status === 'pending' && !i.expired) : [];
    await this.loadMembers();
    this.readiness = this.canManage ? await this.api.identity.readiness(this.orgId).catch(() => null) : null;
  }

  private async loadMembers(): Promise<void> {
    const ids = new Set<string>([...(this.memberIds || []), ...this.grants.map(g => g.uid)]);
    const people = ids.size ? await this.api.account.people(Array.from(ids)).catch(() => []) : [];
    const byId = new Map(people.map((p: any) => [p.id || p.uid, p]));
    this.members = Array.from(ids).map(uid => {
      const p: any = byId.get(uid) || {};
      return { uid, name: p.displayName || [p.firstName, p.lastName].filter(Boolean).join(' '), email: p.email || '',
               grants: this.grants.filter(g => g.uid === uid) };
    }).sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
  }

  scopeName(s: any): string {
    if (!s || s.kind === 'org') { return 'Whole organisation'; }
    const hit = this.scopes.find(x => this.sameScope(x.scope, s));
    if (hit) { return hit.label; }
    if (s.kind === 'inspection') { return `Inspection: ${this.ui.allProjects.find((p: any) => p.id === s.id)?.name || s.id}`; }
    return `${s.kind}: ${s.id}`;
  }

  holders(roleId: string): number { return new Set(this.grants.filter(g => g.roleId === roleId).map(g => g.uid)).size; }

  private done(p: Promise<any>, ok: string): void {
    this.busy = true;
    p.then(() => { this.toastr.success('', ok); return this.load(); })
      .catch(e => this.toastr.error('', e.message))
      .finally(() => this.busy = false);
  }

  /** The industries an inviter can put on the person's profile (configuration/company). */
  get industryChoices(): string[] { return this.backend.industries || []; }

  toggleIndustry(i: string): void {
    const list: string[] = this.invite.industries || [];
    this.invite.industries = list.includes(i) ? list.filter(x => x !== i) : [...list, i];
  }

  sendInvite(): void {
    const grants = this.invite.grants.filter((g: any) => g.roleId && g.scope);
    if (!grants.length) { this.toastr.warning('', 'Choose at least one role'); return; }
    this.done(this.api.invitations.invite(this.orgId, { email: this.invite.email.trim(), type: this.invite.type, grants, industries: this.invite.industries || [] })
      .then(() => this.inviting = false), `Invitation sent to ${this.invite.email.trim()}`);
  }

  withdraw(i: any): void { this.done(this.api.invitations.withdraw(i.id), 'Invitation withdrawn'); }

  startAdding(m: any): void { this.adding = m.uid; this.addRole = ''; this.addScope = this.scopes[0].scope; }

  giveRole(m: any): void {
    this.done(this.api.identity.grant(this.orgId, { uid: m.uid, roleId: this.addRole, scope: this.addScope }).then(() => this.adding = null), 'Role given');
  }

  endGrant(g: any): void { this.done(this.api.identity.endGrant(g.id), `${g.roleName} ended`); }

  remove(m: any): void {
    if (!window.confirm(m.uid === this.me ? `Leave ${this.orgName}?` : `Remove ${m.name || m.email} from ${this.orgName}? Their roles end with it.`)) { return; }
    this.done(this.backend.removeMember(this.orgId, m.uid), m.uid === this.me ? 'You left' : 'Removed');
  }

  applyPack(): void { this.done(this.api.identity.applyPack(this.orgId, this.pack), 'Role names updated'); }

  startRole(r: any): void {
    this.editing = r ? { id: r.id, name: r.name, description: r.description || '', permissions: [...(r.permissions || [])] }
                     : { id: null, name: '', description: '', permissions: ['view'] };
  }

  toggle(p: string, on: boolean): void {
    this.editing.permissions = on ? Array.from(new Set([...this.editing.permissions, p])) : this.editing.permissions.filter((x: string) => x !== p);
  }

  saveRole(): void {
    const e = this.editing, body = { name: e.name.trim(), description: e.description, permissions: e.permissions };
    this.done((e.id ? this.api.identity.updateRole(e.id, body) : this.api.identity.createRole(this.orgId, body)).then(() => this.editing = null),
              e.id ? 'Role saved (a new version)' : 'Role made');
  }

  retire(r: any): void {
    if (!window.confirm(`Retire ${r.name}? It's kept for the record, but can't be given any more.`)) { return; }
    this.done(this.api.identity.retireRole(r.id), `${r.name} retired`);
  }
}
