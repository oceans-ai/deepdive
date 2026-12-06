import { SectionTab } from '../shared/section-tabs.component';
import { ActivatedRoute, Router } from '@angular/router';
import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';
import { ASSET_CLASSES, DeploymentMode, INDUSTRY_PRESETS, IndustryPreset } from '../models/hierarchy';
import { Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, switchMap, takeUntil } from 'rxjs/operators';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { EquipmentService } from '../services/equipment.service';
import { calibrationState } from '../models/equipment';

/** Organisation settings (how the organisation works, which words it uses) and its clients and sites. */
@Component({
    selector: 'app-organisation-page',
    template: `
    <div class="ws-page">
      <div class="ws-bar">
        <div><h1>{{ heading }}</h1><div class="ws-bar__sub">{{ subheading }}</div></div>
      </div>
      <div class="ws-body org-body">
        @if (tabs.length > 1) {
          <!-- one section at a time (shared/section-tabs.component.ts) -->
          <app-section-tabs [sections]="tabs" [(active)]="tab"></app-section-tabs>
        }
        @if (show('organisation')) {
        @if (inTab('general')) {
          <app-org-managed [orgId]="org.organisation.id" [memberIds]="org.organisation.memberIds || []"
          [managedBy]="org.organisation.managedBy || null"></app-org-managed>
        }
        @if (inTab('general')) {
        <mat-card appearance="outlined" class="org-card">
          <h2>How you work</h2>
          <p class="lead">This decides where Home starts.</p>
          <div class="choice-grid" role="radiogroup" aria-label="How you work">
            @for (m of modes; track m) {
              <button type="button" class="choice" role="radio" [attr.aria-checked]="mode === m.id"
                [class.selected]="mode === m.id" [disabled]="!org.canEditSettings" (click)="mode = m.id">
                <mat-icon>{{ m.icon }}</mat-icon>
                <span class="choice__title">{{ m.title }}</span>
                <span class="choice__text">{{ m.text }}</span>
              </button>
            }
          </div>
    
          <h2 class="mt-4">Industry packs</h2>
          <p class="lead" data-part="org-packs-summary">{{ packNames }}. Your packs, the tools each kind of asset has and your own additions are under
            <a routerLink="/dashboard/admin/packs">Industry packs</a>.</p>

          <h2 class="mt-4">What clients see</h2>
          <p class="lead">Which findings your clients see in {{ org.terms.inspection.plural.toLowerCase() }} you do for them. Your own people see all of them.
            A client never sees a finding no one has reviewed, and a sealed report always shows what was sealed.</p>
          <div class="choice-grid" role="radiogroup" aria-label="What clients see" data-part="client-view">
            @for (v of clientViews; track v.id) {
              <button type="button" class="choice" role="radio" [attr.aria-checked]="clientView === v.id" [attr.data-client-view]="v.id"
                [class.selected]="clientView === v.id" [disabled]="!org.canEditSettings" (click)="clientViewChoice = v.id">
                <mat-icon>{{ v.icon }}</mat-icon>
                <span class="choice__title">{{ v.title }}</span>
                <span class="choice__text">{{ v.text }}</span>
              </button>
            }
          </div>

          <h2 class="mt-4">Daily reports</h2>
          <p class="lead" data-part="daily-by-permissions">Who writes, reviews and approves an {{ org.terms.inspection.singular.toLowerCase() }}'s daily reports follows
              the permissions of their roles there: adding data to write them, review to review them, approve to approve them. Set them under
              <a routerLink="/dashboard/admin/people">People and roles</a>.</p>

          <h2 class="mt-4">Support contact</h2>
          <p class="lead">Who your people contact for help with their account and deepdive: shown in everyone's help menu (?) here.
            @if (installSupport?.email) { Until it's set they see the installation's: {{ installSupport.name ? installSupport.name + ', ' : '' }}{{ installSupport.email }}. }
            Leave the email empty to use the installation's.</p>
          <div class="support-form" data-part="org-support">
            <label>Email <input type="email" [ngModel]="supportForm.email" (ngModelChange)="setSupportField('email', $event)" [disabled]="!org.canEditSettings"
                   placeholder="helpdesk@yourcompany.com" data-field="org-support-email"></label>
            <label>Name (optional) <input [ngModel]="supportForm.name" (ngModelChange)="setSupportField('name', $event)" [disabled]="!org.canEditSettings"
                   placeholder="e.g. IT service desk" data-field="org-support-name"></label>
            <label>Web page (optional) <input [ngModel]="supportForm.url" (ngModelChange)="setSupportField('url', $event)" [disabled]="!org.canEditSettings"
                   placeholder="https://" data-field="org-support-url"></label>
          </div>

          <h2 class="mt-4">Photos that show people</h2>
          <p class="lead">A photo marked "Shows people" in Review is held back from clients and reports until its people are blurred.
            Its time, place and camera are kept.</p>
          <label class="photo-policy" data-part="photo-policy"><input type="checkbox" [checked]="!!org.organisation?.photos?.declare" [disabled]="!org.canEditSettings"
            (change)="setPhotoPolicy($any($event.target).checked)" data-field="photo-declare">
            Ask everyone uploading photos to confirm they show no one, or that they will mark those that do</label>

        <div class="org-card__actions">
          @if (!org.canEditSettings) {
            <span class="note">Only an organisation admin can change these settings.</span>
          }
          <button mat-button (click)="reset()" [disabled]="!dirty || saving">Discard changes</button>
          <button mat-flat-button class="save-button" (click)="save()" [disabled]="!dirty || saving || !org.canEditSettings">
            {{ saving ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </mat-card>
        }
        @if (inTab('environment')) {
        <mat-card appearance="outlined" class="org-card" data-card="org-environment">
          <app-org-environment [orgId]="org.organisation?.id" [canEdit]="org.canEditSettings"></app-org-environment>
          <app-org-weather-provider [orgId]="org.organisation?.id" [orgName]="org.organisation?.name" [canEdit]="org.canEditSettings"></app-org-weather-provider>
        </mat-card>
        }
    
        }
      @if (section === 'all') {
      <mat-card appearance="outlined" class="org-card">
        <div class="org-card__head">
          <div><h2>Standards and profiles</h2>
          <p class="lead m-0">How each kind of {{ org.label('asset').toLowerCase() }} is inspected and reported: components, {{ org.terms.defectClass.plural.toLowerCase() }},
          severity scales and the data to capture. Start from Oceans AI's library and adjust.</p>
          @if (openProposals) {
            <p class="waiting">{{ openProposals }} change{{ openProposals === 1 ? '' : 's' }} proposed from inspections waiting for review</p>
          }</div>
          <a mat-stroked-button color="primary" routerLink="/dashboard/organisation/profiles"><mat-icon>rule</mat-icon> Open</a>
        </div>
      </mat-card>
    
      <mat-card appearance="outlined" class="org-card">
        <div class="org-card__head">
          <div><h2>Equipment</h2>
          <p class="lead m-0">Drones, cameras and meters your teams use, with their specifications and calibration. Uploaded images are
          linked to them by serial number, and {{ org.terms.inspection.plural.toLowerCase() }} keep a record of what was used.</p>
          @if (calibrationDue) {
            <p class="waiting">{{ calibrationDue }} {{ calibrationDue === 1 ? 'item needs' : 'items need' }} calibration soon or now</p>
          }</div>
          <a mat-stroked-button color="primary" routerLink="/dashboard/organisation/equipment"><mat-icon>handyman</mat-icon> Open</a>
        </div>
      </mat-card>
    
      }
      @if (show('clients')) {
      @if (org.isServiceProvider || ui.allCompanies.length) {
        <mat-card appearance="outlined" class="org-card">
          <div class="org-card__head">
            <div><h2>{{ org.label('client', true) }}</h2><p class="lead">Organisations you inspect assets for.</p></div>
            @if (org.canEdit) {
              <button mat-stroked-button color="primary" (click)="newClient()"><mat-icon>add</mat-icon> New {{ org.label('client').toLowerCase() }}</button>
            }
          </div>
          @if (ui.allCompanies.length) {
            <table class="org-table">
              <thead><tr><th>Name</th><th>{{ org.label('site', true) }}</th><th>{{ org.label('asset', true) }}</th></tr></thead>
              <tbody>
                @for (c of ui.allCompanies; track c) {
                  <tr>
                    <td><a [routerLink]="['/dashboard/clients', c.id]" [queryParams]="{ back: '/dashboard/admin/clients', backLabel: 'Clients and sites' }">{{ c.companyName }}</a></td>
                    <td>{{ org.sitesOfClient(c.id).length }}</td>
                    <td>{{ org.assetsOfClient(c.id).length }}</td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p class="empty">No {{ org.label('client', true).toLowerCase() }} yet.</p>
          }
        </mat-card>
      }
    
      <mat-card appearance="outlined" class="org-card">
        <div class="org-card__head">
          <div><h2>{{ org.label('site', true) }}</h2><p class="lead">Operational locations that group {{ org.label('asset', true).toLowerCase() }}.</p></div>
          @if (org.canEdit) {
            <button mat-stroked-button color="primary" (click)="editSite()"><mat-icon>add</mat-icon> New {{ org.label('site').toLowerCase() }}</button>
          }
        </div>
        @if (ui.allSites.length) {
          <table class="org-table">
            <thead><tr><th>Name</th><th>Location</th>@if (ui.allCompanies.length) {
            <th>{{ org.label('client') }}</th>
            }<th>{{ org.label('asset', true) }}</th><th></th></tr></thead>
            <tbody>
              @for (s of ui.allSites; track s) {
                <tr>
                  <td><a [routerLink]="['/dashboard/sites', s.id]" [queryParams]="{ back: '/dashboard/admin/clients', backLabel: 'Clients and sites' }">{{ s.name }}</a></td>
                  <td>{{ s.location || '—' }}</td>
                  @if (ui.allCompanies.length) {
                    <td>{{ clientName(s.clientId) }}</td>
                  }
                  <td>{{ org.assetsOfSite(s.id).length }}</td>
                  <td class="actions">@if (org.canEdit) {
                    <button mat-icon-button (click)="editSite(s)" [attr.aria-label]="'Edit ' + s.name"><mat-icon>edit</mat-icon></button>
                  }</td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p class="empty">No {{ org.label('site', true).toLowerCase() }} yet. {{ org.label('asset', true) }} can be listed without one.</p>
        }
      </mat-card>
    
      }
      @if (show('people')) {
      <!-- on grants: roles and people (platform plan, identity B3) -->
      @if (inTab('access')) {
        <app-org-access [orgId]="org.organisation.id" [orgName]="org.organisation.name" [memberIds]="org.organisation.memberIds || []"
        [currentPack]="org.organisation.rolePack || 'generic'" [siteWord]="org.label('site').toLowerCase()"></app-org-access>
      }
      @if (inTab('accountability')) {
        <app-org-accountability [orgId]="org.organisation.id" [memberIds]="org.organisation.memberIds || []"
        [siteWord]="org.label('site').toLowerCase()"></app-org-accountability>
      }
      @if (inTab('handovers')) {
        <app-org-handovers [orgId]="org.organisation.id" [memberIds]="org.organisation.memberIds || []"></app-org-handovers>
      }
      @if (inTab('qualifications')) {
        <app-org-qualifications [orgId]="org.organisation.id" [memberIds]="org.organisation.memberIds || []"></app-org-qualifications>
      }
      }
      @if (show('security')) {
      @if (inTab('sso')) {
        <app-org-sso [orgId]="org.organisation.id"></app-org-sso>
      }
      @if (inTab('security')) {
        <app-org-security [orgId]="org.organisation.id"></app-org-security>
      }
      @if (inTab('service-accounts')) {
        <app-org-service-accounts [orgId]="org.organisation.id"></app-org-service-accounts>
      }
      @if (inTab('networks')) {
        <app-org-networks [orgId]="org.organisation.id"></app-org-networks>
      }
      @if (inTab('webhooks')) {
        <app-org-webhooks [orgId]="org.organisation.id"></app-org-webhooks>
      }
      @if (inTab('data-export')) {
        <app-org-data-export [orgId]="org.organisation.id"></app-org-data-export>
      }
      @if (inTab('audit')) {
        <app-org-audit [orgId]="org.organisation.id"></app-org-audit>
      }
      }
      @if (show('people')) {
      @if (inTab('engagements')) {
        <app-org-engagements [orgId]="org.organisation.id" [memberIds]="org.organisation.memberIds || []"
        [siteWord]="org.label('site').toLowerCase()"></app-org-engagements>
      }
      }
    </div>
    </div>`,
    styles: [`
    .support-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin: 6px 0; }
    .support-form label { display: grid; gap: 3px; font-size: 0.8rem; color: var(--dd-ink-2); }
    .support-form input { font: inherit; font-size: 0.92rem; padding: 7px 9px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
    .org-body { max-width: 1100px; display: flex; flex-direction: column; gap: 20px; }
    .org-card { padding: 24px 28px; }
    .org-card h2 { font-size: 1.05rem; font-weight: 600; margin: 0; color: var(--dd-ink); }
    .lead { font-size: 0.85rem; color: var(--dd-ink-2); margin: 4px 0 16px; }
    .org-card__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .org-card__actions { display: flex; justify-content: flex-end; align-items: center; gap: 8px; margin-top: 20px; }
    .note { font-size: 0.82rem; color: var(--dd-ink-2); margin-right: auto; }
    .choice-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
    .main-pack { margin-left: 8px; }
    .preset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
    .choice__head { display: flex; align-items: center; gap: 6px; }
    .choice .check { font-size: 20px; width: 20px; height: 20px; }
    .types { font-size: 0.76rem; color: var(--dd-ink-2); }
    .choice { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; text-align: left; padding: 14px 16px;
      border: 1px solid var(--dd-line); border-radius: 6px; background: var(--dd-surface); cursor: pointer; font-family: inherit; }
    .choice:hover:not([disabled]) { border-color: var(--dd-primary); }
    .choice.selected { border: 2px solid var(--dd-primary); padding: 13px 15px; background: var(--dd-primary-soft); }
    .choice[disabled] { cursor: default; opacity: 0.75; }
    .choice mat-icon { color: var(--dd-primary); }
    .choice__title { font-weight: 600; font-size: 0.92rem; color: var(--dd-ink); }
    .choice__text { font-size: 0.82rem; color: var(--dd-ink-2); }
    .chain { display: flex; align-items: center; flex-wrap: wrap; font-size: 0.8rem; color: var(--dd-ink-2); }
    .chain mat-icon { font-size: 16px; width: 16px; height: 16px; color: var(--dd-ink-3); }
    .save-button { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); min-width: 96px; }
    .save-button[disabled] { background: var(--dd-raised); color: var(--dd-ink-3); }
    .org-table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
    .org-table th { text-align: left; font-weight: 600; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--dd-ink-2); padding: 8px; border-bottom: 1px solid var(--dd-line); }
    .org-table td { padding: 6px 8px; border-bottom: 1px solid var(--dd-line); }
    .org-table td.actions { text-align: right; width: 56px; }
    .org-table a { color: var(--dd-primary); }
    .empty { font-size: 0.88rem; color: var(--dd-ink-2); margin: 0; }
    .person { font-weight: 500; color: var(--dd-ink); }
    .person-email, .muted { font-size: 0.8rem; color: var(--dd-ink-2); }
    .you { margin-left: 8px; padding: 1px 8px; border-radius: 10px; background: var(--dd-primary-soft); color: var(--dd-primary); font-size: 0.72rem; }
    .role-select { width: 180px; font-size: 0.86rem; }
    .waiting { font-size: 0.82rem; font-weight: 600; color: var(--dd-primary-hover); margin: 6px 0 0; }
    .sub { font-size: 0.9rem; font-weight: 600; margin: 20px 0 6px; color: var(--dd-ink); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OrganisationPageComponent implements OnInit, OnDestroy {
  readonly presets = INDUSTRY_PRESETS;
  readonly modes: { id: DeploymentMode, icon: string, title: string, text: string }[] = [
    { id: 'asset-owner', icon: 'location_city', title: 'We own or operate assets', text: 'Home starts at your sites, or your assets if you don\'t use sites.' },
    { id: 'service-provider', icon: 'engineering', title: 'We provide services to clients', text: 'Home starts at your clients, then their sites and assets.' },
  ];
  /** Unsaved choices; null means "as saved", so settings that load after the page opens still show. */
  private modeChoice: DeploymentMode = null;
  private presetChoice: string[] = null;
  saving = false;

  openProposals = 0;
  private destroy$ = new Subject<void>();

  /** Items in use whose calibration is out of date or due within 30 days. */
  get calibrationDue(): number { return this.equipment.active.filter(e => ['due-soon', 'overdue'].includes(calibrationState(e.calibration))).length; }

  /** which part of the organisation's settings this page shows (the admin area's sections; 'all' on its own) */
  section: 'all' | 'organisation' | 'people' | 'security' | 'clients' = 'all';

  show(part: string): boolean { return this.section === 'all' || this.section === part; }
  /** The open tab (#key in the address: shared/section-tabs.component.ts). */
  tab = '';
  /** A section's tabs: its cards one at a time (none for a page with one). */
  get tabs(): SectionTab[] {
    if (this.section === 'organisation') {
      return [{ key: 'general', label: 'How you work', icon: 'tune', hint: 'Where Home starts, your words for things, your kinds of assets and your industry packs.' },
              { key: 'environment', label: 'Environmental data', icon: 'thunderstorm', hint: 'How often weather is fetched for your assets, alerts after severe weather, and a licensed provider of your own.' }];
    }
    if (this.section === 'people') {
      return [{ key: 'access', label: 'Roles and people', icon: 'group', hint: 'Who is in the organisation, their roles and where they apply.' },
              { key: 'accountability', label: 'Accountability', icon: 'verified_user', hint: 'The Accountable Owner and deputies who answer for inspections and sign off.' },
              { key: 'handovers', label: 'Handovers', icon: 'swap_horiz', hint: 'Passing someone\'s work and roles to another person, e.g. when they leave.' },
              { key: 'qualifications', label: 'Qualifications', icon: 'workspace_premium', hint: 'Certificates people hold, and which work needs them.' },
              { key: 'engagements', label: 'Engagements', icon: 'handshake', hint: 'Service providers working for you, or clients you work for, and what each may see.' }];
    }
    if (this.section === 'security') {
      return [{ key: 'sso', label: 'Company sign-in', icon: 'key', hint: 'Signing in with your company\'s identity provider (SSO), and SCIM.' },
              { key: 'security', label: 'Multi-factor and sessions', icon: 'phonelink_lock', hint: 'A second step at sign-in, and how long sessions last.' },
              { key: 'service-accounts', label: 'Service accounts', icon: 'smart_toy', hint: 'Accounts for scripts and other systems, and what each may do.' },
              { key: 'networks', label: 'Allowed networks', icon: 'lan', hint: 'The networks calls may come from.' },
              { key: 'webhooks', label: 'Webhooks and events', icon: 'webhook', hint: 'Telling your other systems when something happens, and the event feed.' },
              { key: 'data-export', label: 'Data export', icon: 'cloud_upload', hint: 'Your data written to your own storage every day or hour, for your warehouse or BI tool.' },
              { key: 'audit', label: 'Audit log', icon: 'policy', hint: 'Who changed access and settings, from where, and what was refused.' }];
    }
    return [];
  }
  /** Shown: the open tab's cards (every card where the page has no tabs). */
  inTab(key: string): boolean { return !this.tabs.length || this.tab === key; }

  get heading(): string {
    return { organisation: this.org.terms.organisation, people: 'People and roles', security: 'Sign-in and security',
             clients: `${this.org.label('client', true)} and ${this.org.label('site', true).toLowerCase()}`, all: this.org.terms.organisation }[this.section];
  }

  get subheading(): string {
    return { organisation: 'How you work and the kinds of assets you work with', people: 'Who is in the organisation and what they can do',
             security: "How people sign in, and the organisation's sign-in rules",
             clients: `The organisations and places you work for`,
             all: `Settings, ${this.org.label('client', true).toLowerCase()} and ${this.org.label('site', true).toLowerCase()}` }[this.section];
  }

  /** Uploaders confirm their photos show no one, or that they will mark those that do (functions/src/api/photos.ts). */
  setPhotoPolicy(declare: boolean): void {
    const id = this.org.organisation?.id;
    if (!id) { return; }
    this.backend.platformApi.uploads.photoPolicy(id, declare)
      .then(() => { if (this.org.organisation) { this.org.organisation.photos = { ...(this.org.organisation.photos || {}), declare }; } this.toastr.success('Saved'); })
      .catch((e: any) => this.toastr.error(e?.message || String(e)));
  }

  constructor(public org: OrgContextService, public ui: UiService, private route: ActivatedRoute, private backend: BackendService, private equipment: EquipmentService,
              private dialog: MatDialog, private toastr: ToastrService, private confirm: ConfirmDialog, private router: Router) { }

  ngOnInit(): void {
    this.section = this.route.snapshot.data?.section || 'all';
    // the installation's support contact: what its people see until the organisation sets its own
    this.backend.platformApi.account.support().then(s => this.installSupport = s).catch(() => null);
    this.backend.orgSettings$.pipe(map(o => o?.id), filter(Boolean), distinctUntilChanged(),
                                   switchMap((id: string) => this.backend.getOpenProposals$(id)), takeUntil(this.destroy$))
      .subscribe(p => this.openProposals = p.length);
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }













  /** What the organisation's clients see of findings (functions/src/api/client-view.ts). */
  readonly clientViews: { id: string, icon: string, title: string, text: string }[] = [
    { id: 'checked', icon: 'verified', title: 'Checked only', text: 'Only findings a second person has checked. The default.' },
    { id: 'serious', icon: 'priority_high', title: 'Checked for the serious ones',
      text: 'AI-made findings and the top severities once checked; the rest once reviewed.' },
    { id: 'reviewed', icon: 'rate_review', title: 'Reviewed', text: 'Any finding a person has reviewed.' },
  ];
  clientViewChoice: string | null = null;
  get clientView(): string { return this.clientViewChoice || this.org.organisation?.clientView || 'checked'; }
  /** Its own support contact (functions/src/api/my-account.ts support), else the installation's for its people. */
  supportChoice: { email: string, name: string, url: string } | null = null;
  installSupport: { email: string | null, name: string | null } | null = null;
  private get savedSupport() { const s = this.org.organisation?.support || {}; return { email: s.email || '', name: s.name || '', url: s.url || '' }; }
  get supportForm() { return this.supportChoice || this.savedSupport; }
  setSupportField(k: 'email' | 'name' | 'url', v: string): void { this.supportChoice = { ...this.supportForm, [k]: v || '' }; }
  private get supportChanged(): boolean { const a = this.supportForm, b = this.savedSupport; return a.email.trim() !== b.email || a.name.trim() !== b.name || a.url.trim() !== b.url; }

  get mode(): DeploymentMode { return this.modeChoice || this.org.mode; }
  set mode(m: DeploymentMode) { this.modeChoice = m; }
  /** Chosen word sets, in catalogue order. */
  get presetIds(): string[] { return this.presetChoice || this.org.presets.map(p => p.id); }

  /** Chosen industry packs (the main one first). */
  packChoice: string[] | null = null;
  get packIds(): string[] { return this.packChoice || this.org.packs; }
  togglePack(key: string): void {
    const ids = this.packIds.includes(key) ? this.packIds.filter(k => k !== key) : [...this.packIds, key];
    if (!ids.length) { this.toastr.info('', 'Keep at least one'); return; }
    this.packChoice = ids;
  }
  /** The organisation's packs by name, the main one first. */
  get packNames(): string { return this.org.packs.map((k, i) => (this.org.packList.find(p => p.key === k)?.name || k) + (i === 0 ? ' (main)' : '')).join(', '); }
  classWords(p: any): string { return ASSET_CLASSES.filter(c => (p.assetClasses || []).includes(c.id)).map(c => c.word.plural).join(', '); }

  togglePreset(id: string): void {
    const ids = this.presetIds.includes(id) ? this.presetIds.filter(i => i !== id) : [...this.presetIds, id];
    if (!ids.length) { this.toastr.info('', 'Keep at least one'); return; }
    this.presetChoice = INDUSTRY_PRESETS.map(p => p.id).filter(i => ids.includes(i));
  }

  typesOf(p: IndustryPreset): string {
    return ASSET_CLASSES.filter(c => c.presetId === p.id).map(c => c.word.plural).join(', ');
  }

  get dirty(): boolean {
    return this.mode !== this.org.mode || this.packIds.join() !== this.org.packs.join() || this.clientView !== (this.org.organisation?.clientView || 'checked') || this.supportChanged;
  }

  chainOf(p: IndustryPreset): string[] {
    const chain = [p.labels.site.singular, p.labels.asset.singular, p.labels.component.singular];
    return this.mode === 'service-provider' ? [p.labels.client.singular, ...chain] : chain;
  }

  clientName(id: string): string {
    return this.ui.allCompanies.find(c => c.id === id)?.companyName || '—';
  }

  reset(): void {
    this.modeChoice = null;
    this.clientViewChoice = null;
    this.supportChoice = null;
    this.presetChoice = null;
    this.packChoice = null;
  }

  save(): void {
    this.saving = true;
    const packs = this.packIds, changed = packs.join() !== this.org.packs.join();
    const view = this.clientView !== (this.org.organisation?.clientView || 'checked') ? { clientView: this.clientView } : {};
    const s = this.supportForm;
    const support = this.supportChanged ? { support: s.email.trim() ? { email: s.email.trim(), name: s.name.trim() || null, url: s.url.trim() || null } : null } : {};
    this.backend.saveOrganisationSettings({ deploymentMode: this.mode, ...view, ...support } as any)
      // its industry packs: their word sets and the main one's role names follow (functions/src/api/packs.ts)
      .then(() => changed ? this.backend.platformApi.packs.set(this.org.organisation.id, packs) : null)
      .then(() => { this.reset(); this.toastr.success('', 'Organisation settings saved'); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save the settings'))
      .finally(() => this.saving = false);
  }

  newClient(): void { this.router.navigate(['/dashboard/clients/new']); }

  editSite(site?: any): void {
    this.router.navigate(site ? ['/dashboard/sites', site.id, 'edit'] : ['/dashboard/sites/new']);
  }
}
