import { startNewAsset } from './asset-form-page.component';
import { BackendService } from '../services/backend.service';
import { ToastrService } from 'ngx-toastr';
import { Component, OnDestroy, OnInit, ChangeDetectionStrategy, ViewChild } from '@angular/core';
import { HomeOverviewComponent } from './home-overview.component';
import { isOverdue } from './home-rollup';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { filter, take, takeUntil } from 'rxjs/operators';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';
import { EntityCard } from './entity-cards.component';
import { assetCard, clientCard, plural, siteCard } from './hierarchy-cards';

/** Starting page: the organisation's assets and their condition in one view (grouped by site, or by client). */
@Component({
    selector: 'app-home',
    styles: [`.empty-sites { font-size: 0.82rem; color: var(--dd-ink-2); margin: 12px 2px 0; } .empty-sites a { color: var(--dd-primary); }
    .own { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); margin-top: 8px; }
    .own a { display: block; padding: 14px 16px; background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; color: inherit; text-decoration: none; }
    .own a:hover { border-color: var(--dd-primary); } .own b { display: block; } .own span { font-size: 0.82rem; color: var(--dd-ink-2); }
    .ws-waiting { display: flex; gap: 12px; align-items: flex-start; background: var(--dd-surface); border: 1px solid var(--dd-line); border-left: 4px solid #6b4fbb;
                  border-radius: 6px; padding: 14px 18px; margin-bottom: 16px; font-size: 0.92rem; }
    .ws-waiting mat-icon { color: var(--dd-primary); }
    .att { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); margin-bottom: 16px; }
    .att__card { display: flex; align-items: center; gap: 10px; text-align: left; font: inherit; color: var(--dd-ink); cursor: pointer;
                 background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 10px; padding: 12px 14px; }
    .att__card:hover, .att__card:focus-visible { border-color: var(--dd-primary); outline: none; }
    .att__card mat-icon { color: var(--dd-primary); }
    .att__card.hot mat-icon, .att__card.hot .att__n { color: var(--dd-critical, #d03b3b); }
    .att__n { font-size: 1.4rem; font-weight: 700; font-variant-numeric: tabular-nums; }
    .att__t { font-size: 0.84rem; color: var(--dd-ink-2); line-height: 1.25; }
    app-home-overview { display: block; margin-bottom: 20px; }
    .home__lower { display: grid; gap: 20px; grid-template-columns: minmax(0, 1fr) 360px; align-items: start; margin-top: 18px; }
    .home__work-first { display: block; margin-top: 18px; }
    .home__lower > :only-child { grid-column: 1 / -1; }
    /* as the side panels (portfolio.component.ts .panel) */
    .recent { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 16px 18px; }
    .recent__list { max-height: 420px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; padding-right: 2px; }   /* scrolls in its box */
    .recent h2 { font-size: 0.92rem; font-weight: 600; color: var(--dd-ink); margin: 0 0 8px; }
    .recent__row { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-top: 1px solid var(--dd-line); color: var(--dd-ink); font-size: 0.85rem; text-decoration: none; }
    .recent__row:hover { color: var(--dd-primary); text-decoration: none; }
    .recent__row mat-icon { color: var(--dd-primary); font-size: 18px; width: 18px; height: 18px; }
    .recent__text { flex: 1; min-width: 0; } .recent__text b { display: block; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .recent__text .muted { display: block; color: var(--dd-ink-3); font-size: 0.8rem; }
    .recent__when { font-size: 0.78rem; color: var(--dd-ink-3); white-space: nowrap; }
    @media (max-width: 1000px) { .home__lower { grid-template-columns: 1fr; } }
  `],
    template: `
    <div class="ws-page">
      <div class="ws-bar">
        <div>
          <h1>{{ org.organisation?.name || heading }}</h1>
          <div class="ws-bar__sub">{{ summary }}</div>
        </div>
        @if (org.canEdit) {
          <div class="ws-bar__actions">
            @if (org.startLevel === 'client') {
              <button mat-flat-button (click)="newClient()">
                <mat-icon>add</mat-icon> New {{ org.label('client').toLowerCase() }}</button>
              }
              @if (org.startLevel !== 'asset') {
                <button mat-flat-button (click)="newSite()">
                  <mat-icon>add</mat-icon> New {{ org.label('site').toLowerCase() }}</button>
                }
                <button mat-flat-button class="ws-primary-action" (click)="newAsset()">
                  <mat-icon>add</mat-icon> New {{ org.label('asset').toLowerCase() }}</button>
                </div>
              }
            </div>
            <div class="ws-body">
              <!-- the guided setup is offered from First steps (one checklist on Home: first-steps.component.ts) -->
              @for (w of waitingFor; track w) {
                <div class="ws-waiting" [attr.data-waiting]="w.orgId">
                  <mat-icon>hourglass_top</mat-icon>
                  <div><b>You've joined {{ w.name }}{{ w.viaCompanySignIn ? ' through your company sign-in' : '' }}.</b>
                  <div>Its administrators have been told and will give you a role; what you can see and do follows from it.</div></div>
                </div>
              }
              @for (h of handedToMe; track h) {
                <div class="ws-waiting" [attr.data-handed]="h.scope.kind + ':' + h.scope.id">
                  <mat-icon>assignment_ind</mat-icon>
                  <div style="flex:1"><b>{{ h.from }} is handing {{ h.scopeName }} over to you.</b>
                  <div>You'd be its Accountable Owner: you decide on its change requests and receive its escalations, with its deputies and its open
                  inspections.{{ h.leaveOn ? ' They leave on ' + (when(h.leaveOn) | date:'d MMM y') + '.' : '' }}</div>
                  <div style="margin-top:8px; display:flex; gap:8px">
                    <button mat-flat-button color="primary" (click)="acceptHandover(h)" [disabled]="handing" class="handed-accept">Accept</button>
                    <button mat-button (click)="declineHandover(h)" [disabled]="handing" class="handed-decline">Decline</button></div></div>
                  </div>
                }
                @if (loaded) {
                  <!-- what needs you today: one's work, AI proposals to review, overdue, getting worse (Home ideas A, G) -->
                  <!-- from an empty platform to a first report, ticked by what the organisation has (first-steps.component.ts) -->
                  <app-first-steps></app-first-steps>
                  @if (attention.length) {
                    <div class="att" role="list" aria-label="Needs your attention" data-part="attention">
                      @for (a of attention; track a.key) {
                        <button type="button" class="att__card" role="listitem" [class.hot]="a.hot" (click)="a.act()" [attr.data-attention]="a.key" [title]="a.hint">
                          <mat-icon>{{ a.icon }}</mat-icon><span class="att__n">{{ a.n }}</span><span class="att__t">{{ a.text }}</span></button>
                      }
                    </div>
                  }
                  @if (showWeather && eventAlerts.length) {
                    <!-- assets hit by severe weather since they were last inspected (environment/event-alerts.ts) -->
                    <app-event-alerts [alerts]="eventAlerts" [assetWord]="org.label('asset', true).toLowerCase()" (changed)="loadEventAlerts()"></app-event-alerts>
                  }
                  @if (showSensors && sensorAlarms.length) {
                    <!-- sensors past their limits (environment/sensor-alarms.ts) -->
                    <app-sensor-alarms [alarms]="sensorAlarms" (changed)="loadSensorAlarms()"></app-sensor-alarms>
                  }
                  @if (showAlerts) {
                    <!-- defects getting worse faster than usual (the AI plan F2) -->
                    <app-progression-alerts></app-progression-alerts>
                  }
                  @if (workFirst) {
                    <div id="work" class="home__work-first"><app-work-panel></app-work-panel></div>
                  }
                  <!-- Your work under the main column, Recent activity under the side one: the overview's two columns in every view -->
                  <ng-template #workTpl><div id="work" class="home__work"><app-work-panel></app-work-panel></div></ng-template>
                  <ng-template #recentTpl>
                    <section class="recent" data-part="recent" aria-label="Recent activity">
                      <h2>Recent activity</h2>
                      <div class="recent__list">
                      @for (e of work.recent; track e.projectId + e.what) {
                        <a class="recent__row" [routerLink]="['/dashboard/projects', e.projectId]">
                          <mat-icon>{{ e.what === 'sealed' ? 'verified' : e.what === 'approved' ? 'task_alt' : 'play_circle' }}</mat-icon>
                          <span class="recent__text"><b>{{ e.name }}</b>
                            <span class="muted">{{ e.what === 'sealed' ? 'Sealed' : e.what === 'approved' ? 'Approved' : 'Started' }}{{ e.asset ? ' · ' + e.asset : '' }}</span></span>
                          <span class="recent__when">{{ ago(e.at) }}</span>
                        </a>
                      }
                      </div>
                    </section>
                  </ng-template>
                  @if (ui.allAssets.length) {
                    <app-home-overview id="home-overview" #overview [assets]="ui.allAssets" [projects]="ui.allProjects" [worseningIds]="worseningIds" [weatherIds]="weatherIds"
                                       [mainAfter]="workFirst ? null : workTpl" [sideAfter]="work?.recent?.length ? recentTpl : null"></app-home-overview>
                  }
                  @if (emptySites.length && !ui.allAssets.length) {
                    <p class="empty-sites">{{ org.label('site', true) }} with no {{ org.label('asset', true).toLowerCase() }} yet:
                      @for (s of emptySites; track s; let last = $last) {
                        <a [routerLink]="['/dashboard/sites', s.id]">{{ s.name }}</a>{{ last ? '' : ', ' }}
                      }</p>
                    }
                    @if (!ui.allAssets.length) {
                      <app-entity-cards [items]="items"></app-entity-cards>
                    }
                    @if (!ui.allAssets.length) {
                      <div class="home__lower">
                        @if (!workFirst) { <ng-container [ngTemplateOutlet]="workTpl"></ng-container> }
                        @if (work?.recent?.length) { <ng-container [ngTemplateOutlet]="recentTpl"></ng-container> }
                      </div>
                    }
                    <!-- someone working on inspections without a role at their assets (blueprint 14.12: the inspection, not the
                    asset's past) -->
                    @if (!items.length && !unassigned.length && ownInspections.length) {
                      <h2 class="own-title">Your inspections</h2>
                      <div class="own">
                        @for (p of ownInspections; track p) {
                          <a [routerLink]="['/dashboard/projects', p.id]">
                            <b>{{ p.name }}</b><span>{{ p.inspectionDate || '' }}</span>
                          </a>
                        }
                      </div>
                    }
                    @if (!items.length && !unassigned.length && !ownInspections.length && !org.organisation) {
                      <div class="ws-empty">
                        <h2>Join or create an organisation</h2>
                        <p>Records belong to an organisation. Accept an invitation, or create your organisation and invite colleagues and clients.</p>
                        <button mat-raised-button color="primary" routerLink="/dashboard/welcome">Get started</button>
                      </div>
                    }
                    @if (!items.length && !unassigned.length && !ownInspections.length && org.organisation && !org.canEdit) {
                      <app-empty-state icon="folder_shared" title="Nothing shared with you yet" help="home"
                        [text]="'When ' + org.organisation.name + ' shares ' + org.label('site', true).toLowerCase() + ' or ' + org.label('asset', true).toLowerCase() + ' with you, they appear here.'"></app-empty-state>
                    }
                    @if (!items.length && !unassigned.length && org.organisation && org.canEdit) {
                      <app-empty-state icon="add_location_alt" title="Nothing here yet" help="getting-started"
                        [text]="'Start by adding your first ' + org.label(org.startLevel).toLowerCase() + ', or many ' + org.label('asset', true).toLowerCase() + ' at once from a spreadsheet. You then add inspections to them and upload their data.'">
                        <button mat-flat-button color="primary" (click)="addFirst()" data-act="add-first">Add {{ org.label(org.startLevel).toLowerCase() }}</button>
                        @if (org.canEditSettings) { <a mat-stroked-button routerLink="/dashboard/setup" data-act="import-first">From a spreadsheet</a> }
                      </app-empty-state>
                    }
                  } @else {
                    <mat-spinner [diameter]="36"></mat-spinner>
                  }
                </div>
              </div>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class HomeComponent implements OnInit, OnDestroy {
  @ViewChild('overview') overview: HomeOverviewComponent;
  /** One's work there (functions/src/api/work.ts): inspections, reports to sign, AI proposals to review, recent activity. */
  work: any = null;
  /** Assets with an open "getting worse" alert (the AI plan F2). */
  worseningIds = new Set<string>();
  showAlerts = false;
  /** Assets hit by severe weather since their last inspection (open or planned alerts). */
  eventAlerts: any[] = [];
  weatherIds = new Set<string>();
  showWeather = false;
  comingIds = new Set<string>();
  /** Sensors past their limits, or come back and not acknowledged. */
  sensorAlarms: any[] = [];
  showSensors = false;
  attention: { key: string, n: number, text: string, icon: string, hint: string, hot?: boolean, act: () => void }[] = [];
  items: EntityCard[] = [];
  unassigned: EntityCard[] = [];
  heading = '';
  summary = '';
  loaded = false;
  emptySites: any[] = [];
  /** Inspections someone works on without seeing their assets (a role on the inspection only). */
  ownInspections: any[] = [];
  /** Scopes someone leaving is handing over to me, to accept (identity D3, functions/src/api/handover.ts). */
  handedToMe: any[] = [];
  handing = false;
  when(v: any): any { return v?.$time || v?.toDate?.() || v; }

  private loadHandovers(): void {
    this.backend.platformApi.handovers.mine().then(r => this.handedToMe = r.toAccept).catch(() => this.handedToMe = []);
  }

  acceptHandover(h: any): void {
    this.handing = true;
    this.backend.platformApi.handovers.accept(h.handoverId, h.scope)
      .then(() => { this.toastr.success('', `You are now the Accountable Owner of ${h.scopeName}`); this.loadHandovers(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.handing = false);
  }

  declineHandover(h: any): void {
    const note = window.prompt(`Decline taking over ${h.scopeName}? You can say why (optional).`, '');
    if (note === null) { return; }
    this.handing = true;
    this.backend.platformApi.handovers.decline(h.handoverId, h.scope, note)
      .then(() => { this.toastr.info('', 'Declined: they are told'); this.loadHandovers(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.handing = false);
  }

  /** Organisations where I'm a member without a role yet (a company sign-in newcomer). */
  waitingFor: any[] = [];
  private destroy$ = new Subject<void>();

  constructor(public org: OrgContextService, public ui: UiService, private router: Router, private dialog: MatDialog,
              private backend: BackendService, private toastr: ToastrService) { }

  /** Inside a client or site (the overview drilled into), the new asset is for it (issue #2). */
  newAsset(): void { if (this.overview) { this.overview.newAssetHere(); } else { startNewAsset(this.router, this.backend); } }

  /** Managers (owners, admins) see the overview first; people doing the work see their work first; clients have no work list. */
  get workFirst(): boolean { return !['owner', 'admin', 'client'].includes(this.org.role || ''); }

  ago(iso: string): string {
    const d = Math.round((Date.now() - new Date(iso).getTime()) / 86400000);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 14 ? `${d} days ago` : `${Math.round(d / 7)} weeks ago`;
  }

  private loadWork(): void {
    const orgId = this.org.organisation?.id;
    if (!orgId) { return; }
    this.backend.platformApi.account.work(orgId).then(w => { this.work = w; this.buildAttention(); }).catch(() => { this.work = null; this.buildAttention(); });
    this.loadEventAlerts();
    this.loadSensorAlarms();
    this.backend.platformApi.ai.orgAlerts(orgId, 'open')
      .then(r => { this.worseningIds = new Set((r.alerts || []).map((a: any) => a.assetId).filter(Boolean)); this.buildAttention(); })
      .catch(() => null);
  }

  loadEventAlerts(): void {
    const orgId = this.org.organisation?.id;
    if (!orgId) { return; }
    this.backend.platformApi.environment.eventAlerts(orgId)
      .then(r => { this.eventAlerts = (r.alerts || []).filter((a: any) => a.status === 'open' || a.status === 'planned');
                   this.weatherIds = new Set(this.eventAlerts.filter(a => a.status === 'open' && !a.forecast).map(a => a.assetId));
                   this.comingIds = new Set(this.eventAlerts.filter(a => a.status === 'open' && a.forecast).map(a => a.assetId)); this.buildAttention(); })
      .catch(() => null);
  }

  loadSensorAlarms(): void {
    const orgId = this.org.organisation?.id;
    if (!orgId) { return; }
    this.backend.platformApi.environment.sensorAlarms(orgId, 'active,cleared')
      .then(r => { this.sensorAlarms = r.alarms || []; if (!this.sensorAlarms.length) { this.showSensors = false; } this.buildAttention(); })
      .catch(() => null);
  }

  private scrollTo(id: string): void { setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })); }

  /** The strip at the top: only what has something in it. */
  private buildAttention(): void {
    const w = this.work || {}, out: any[] = [];
    const assets = this.ui.allAssets.filter((a: any) => !a.deleted);
    const ins = (w.inspections?.length || 0) + (w.more?.inspections || 0);
    if (ins) { out.push({ key: 'inspections', n: ins, text: ins === 1 ? 'open inspection you are on' : 'open inspections you are on', icon: 'assignment',
                          hint: 'Your inspections', act: () => this.scrollTo('work') }); }
    if (w.aiToReview?.count) {
      const top = w.aiToReview.inspections[0];
      out.push({ key: 'ai', n: w.aiToReview.count, text: 'AI findings waiting for your review', icon: 'auto_awesome',
                 hint: top ? `Most in ${top.name} (${top.asset}): opens its Review` : '', act: () => top && this.router.navigate(['/dashboard/projects', top.projectId]) });
    }
    if (w.toSign?.length) { out.push({ key: 'sign', n: w.toSign.length, text: w.toSign.length === 1 ? 'report waiting for your signature' : 'reports waiting for your signature',
                                       icon: 'draw', hint: 'Reports to sign', act: () => this.scrollTo('work') }); }
    const overdue = assets.filter(isOverdue).length;
    if (overdue) { out.push({ key: 'overdue', n: overdue, text: `${(overdue === 1 ? this.org.label('asset') : this.org.label('asset', true)).toLowerCase()} overdue for inspection`,
                              icon: 'schedule', hot: true, hint: 'Shows only those overdue below', act: () => this.showOverdue() }); }
    const worse = assets.filter((a: any) => this.worseningIds.has(a.id)).length;
    if (worse) { out.push({ key: 'worse', n: worse, text: `${(worse === 1 ? this.org.label('asset') : this.org.label('asset', true)).toLowerCase()} getting worse`,
                            icon: 'trending_up', hot: true, hint: 'The alerts: open, acknowledge or dismiss each', act: () => { this.showAlerts = !this.showAlerts; } }); }
    const hit = this.weatherIds.size;
    if (hit) { out.push({ key: 'weather', n: hit, text: `${(hit === 1 ? this.org.label('asset') : this.org.label('asset', true)).toLowerCase()} hit by severe weather`,
                          icon: 'thunderstorm', hot: true, hint: 'Since their last inspection: plan an inspection, acknowledge or dismiss each', act: () => { this.showWeather = !this.showWeather; } }); }
    // severe weather forecast where defects are open (E6: environment/forecast-warnings.ts)
    const coming = this.comingIds.size;
    if (coming) { out.push({ key: 'weather-coming', n: coming, text: `${(coming === 1 ? this.org.label('asset') : this.org.label('asset', true)).toLowerCase()} with severe weather coming`,
                             icon: 'upcoming', hot: false, hint: 'Forecast where defects are open: get ready, plan an inspection after, acknowledge or dismiss each', act: () => { this.showWeather = !this.showWeather; } }); }
    const sa = this.sensorAlarms.length;
    if (sa) {
      const on = this.sensorAlarms.filter(a => a.active).length;
      out.push({ key: 'sensors', n: sa, text: sa === 1 ? 'sensor alarm to acknowledge' : 'sensor alarms to acknowledge', icon: 'sensors', hot: this.sensorAlarms.some(a => a.active && a.level === 'alarm'),
                 hint: `${on} still past their limits${sa - on ? `, ${sa - on} came back` : ''}: acknowledge each`, act: () => { this.showSensors = !this.showSensors; } });
    }
    if (w.waitingForRole?.length) { out.push({ key: 'roles', n: w.waitingForRole.length, text: 'people waiting for a role', icon: 'person_add',
                                               hint: 'People who joined with no role', act: () => this.scrollTo('work') }); }
    this.attention = out;
  }

  private showOverdue(): void {
    if (!this.overview) { return; }
    this.overview.fOverdue = true;
    this.overview.refresh();
    this.scrollTo('home-overview');
  }

  /** A new organisation's guided setup not done yet, for its owners and admins (workspace/setup-guide.component.ts). */
  get guide(): any {
    const g = this.org.organisation?.setupGuide;
    return this.org.canEditSettings && g && g.status !== 'done' ? g : null;
  }

  dismissGuide(): void {
    this.backend.platformApi.orgs.setupGuide(this.org.organisation.id, { status: 'done' }).catch(e => this.toastr.error('', e.message));
  }

  ngOnInit(): void {
    // a new organisation's owner: straight to the guided setup, the first time (once per visit)
    this.backend.orgSettings$.pipe(filter(Boolean), take(1), takeUntil(this.destroy$)).subscribe((o: any) => {
      let seen = false;
      try { seen = sessionStorage.getItem('deepdive.setupGuideShown') === o.id; } catch { /* no storage: show it */ }
      if (o.setupGuide?.status === 'open' && !(o.setupGuide.completed || []).length && this.org.canEditSettings && !seen) {
        try { sessionStorage.setItem('deepdive.setupGuideShown', o.id); } catch { /* fine */ }
        this.router.navigate(['/dashboard/setup']);
      }
    });
    this.backend.platformApi.account.waiting().then(r => this.waitingFor = r.waiting).catch(() => this.waitingFor = []);
    this.loadHandovers();
    this.backend.orgSettings$.pipe(filter(Boolean), take(1), takeUntil(this.destroy$)).subscribe(() => this.loadWork());
    this.ui.changeAssetOrProjectData$.pipe(takeUntil(this.destroy$)).subscribe(() => this.build());
    if (this.ui.allAssets.length || this.ui.allCompanies.length || this.ui.allSites.length || this.ui.allProjects?.length) { this.build(); }
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  private build(): void {
    const level = this.org.startLevel;
    this.heading = this.org.label(level, true);
    if (level === 'client') {
      this.items = this.ui.allCompanies.map(c => clientCard(this.org, c));
      this.unassigned = [];
    } else if (level === 'site') {
      this.items = this.ui.allSites.map(s => siteCard(this.org, s));
      this.unassigned = this.ui.allAssets.filter(a => !this.org.siteOf(a)).map(a => assetCard(this.org, a));
    } else {
      this.items = this.ui.allAssets.map(a => assetCard(this.org, a));
      this.unassigned = [];
    }
    const assets = this.ui.allAssets.length;
    this.summary = [
      this.org.isServiceProvider ? plural(this.ui.allCompanies.length, this.org.label('client').toLowerCase(), this.org.label('client', true).toLowerCase()) : '',
      this.ui.allSites.length ? plural(this.ui.allSites.length, this.org.label('site').toLowerCase(), this.org.label('site', true).toLowerCase()) : '',
      plural(assets, this.org.label('asset').toLowerCase(), this.org.label('asset', true).toLowerCase()),
    ].filter(Boolean).join(' · ');
    this.emptySites = this.ui.allSites.filter(s => !this.org.assetsOfSite(s.id).length);
    this.ownInspections = this.ui.allAssets.length ? [] : (this.ui.allProjects || []).filter((p: any) => !p.deleted);
    this.loaded = true;
    this.buildAttention();
  }

  newClient(): void { this.router.navigate(['/dashboard/clients/new']); }
  newSite(): void { if (this.overview) { this.overview.newSiteHere(); } else { this.router.navigate(['/dashboard/sites/new']); } }
  addFirst(): void {
    const level = this.org.startLevel;
    if (level === 'client') { this.newClient(); } else if (level === 'site') { this.newSite(); } else { this.newAsset(); }
  }
}
