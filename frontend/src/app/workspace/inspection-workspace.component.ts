import { Component, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { filter, takeUntil } from 'rxjs/operators';
import { merge } from 'rxjs';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';
import { BackendService } from '../services/backend.service';
import { from, of } from 'rxjs';
import { distinctUntilChanged, map, switchMap, tap } from 'rxjs/operators';

/**
 * One inspection: tabs above the existing screens. The inspection comes from the URL, so the screens
 * inside (images, defect classes, reports, team, daily reports) no longer need their own inspection dropdowns.
 */
@Component({
    selector: 'app-inspection-workspace',
    styles: [`.blind-pass { display: flex; align-items: center; gap: 10px; padding: 8px 16px; background: var(--dd-watch-soft); border-bottom: 1px solid #f0d78c; font-size: 0.88rem; flex-wrap: wrap; }
    .blind-pass span { flex: 1 1 320px; } .blind-pass mat-icon { color: var(--dd-watch); }`],
    template: `
    <div class="d-flex flex-column h-100">
      <nav mat-tab-nav-bar class="ws-tabs" aria-label="Inspection sections" [tabPanel]="tabPanel">
        @for (t of tabs; track t) {
          <a mat-tab-link [routerLink]="t.path" [active]="activeTab === t.key"
          [class.active-tab]="activeTab === t.key">{{ t.label }}</a>
        }
      </nav>
      <!-- the blind first pass (an engaged vendor's inspector; blueprint 14.12) -->
      @if (blind) {
        <div class="blind-pass" role="status">
          <mat-icon>visibility_off</mat-icon>
          <span><b>Blind first pass.</b> Earlier inspections of this asset are hidden while you capture and mark findings, so they don't steer what you look for.</span>
          <button mat-stroked-button (click)="reveal()" [disabled]="revealing">Compare with earlier inspections</button>
        </div>
      }
      <!-- sealed: its revision, change requests and amendment (blueprint 14.8) -->
      <app-inspection-seal [projectId]="sealProjectId"></app-inspection-seal>
      <mat-tab-nav-panel #tabPanel class="flex-grow-1" style="min-height: 0; display: block"><router-outlet></router-outlet></mat-tab-nav-panel>
    </div>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class InspectionWorkspaceComponent implements OnDestroy {
  tabs = [
    { key: 'review', path: 'review', label: 'Review' },
    { key: 'compare', path: 'compare', label: 'Compare' },
    { key: 'classes', path: 'classes', label: this.org.terms.defectClass.plural },
    { key: 'reports', path: 'reports', label: 'Reports' },
    { key: 'team', path: 'team', label: 'Team' },
    { key: 'daily-reports', path: 'daily-reports', label: 'Daily reports' },
    { key: 'activity', path: 'activity', label: 'Activity' },
    { key: 'details', path: 'details', label: 'Setup' },
  ];
  activeTab = 'review';
  blind = false;
  sealProjectId: string | null = null;
  revealing = false;
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, private router: Router, private ui: UiService, public org: OrgContextService, private backend: BackendService) {
    this.watchPlantLayout();
    // set before the screens inside are created: they read the current inspection from UiService
    this.ui.embeddedInWorkspace = true;
    this.ui.isAssetPanelExpand = false;     // the breadcrumb replaces the asset panel here
    this.ui.selectedProjectId = this.route.snapshot.paramMap.get('projectId');
    this.route.paramMap.pipe(takeUntil(this.destroy$)).subscribe(p => {
      this.ui.selectedProjectId = p.get('projectId');
      this.checkBlind(p.get('projectId'));
      this.sealProjectId = p.get('projectId');
    });
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), takeUntil(this.destroy$)).subscribe(() => {
      this.updateTab();
      this.announceInspection();
    });
    this.ui.changeAssetOrProjectData$.pipe(takeUntil(this.destroy$)).subscribe(() => this.announceInspection());
    this.updateTab();
    this.announceInspection();
  }

  /** Whether the person works blind on this inspection (the blind first pass): the banner and its comparison step. */
  private checkBlind(projectId: string | null): void {
    this.blind = false;
    if (!projectId) { return; }
    this.backend.platformApi.engagements.blind(projectId).then(b => this.blind = !!b.blind).catch(() => this.blind = false);
  }

  reveal(): void {
    const id = this.ui.selectedProjectId;
    if (!id) { return; }
    this.revealing = true;
    this.backend.platformApi.engagements.reveal(id).then(() => { this.blind = false; this.ui.changeAssetOrProjectData$.next(true as any); })
      .catch(() => null).finally(() => this.revealing = false);
  }

  /** The Plant map tab, for inspections whose asset has a confirmed plant layout (and the plant layout module on). */
  private watchPlantLayout(): void {
    this.route.paramMap.pipe(map(p => p.get('projectId')), distinctUntilChanged(),
      switchMap(id => this.backend.getProjectById(id)), map((p: any) => p?.assetId || ''), distinctUntilChanged(),
      // the asset's plant layout module switched on (industry packs P5)
      switchMap(a => a ? from(this.org.modulesOf(a)).pipe(
        // the Thickness tab with the Thickness module (UT readings)
        tap(m => this.setTab('thickness', 'Thickness', m.includes('thickness'))),
        switchMap(m => m.includes('plant-layout') ? this.backend.getPlantLayouts$(a) : of([]))) : of([])),
      takeUntil(this.destroy$),
    ).subscribe((list: any[]) => {
      const has = list.some(l => l.layoutPath && l.status !== 'replaced');
      const at = this.tabs.findIndex(t => t.key === 'plant-map');
      if (has && at < 0) { this.tabs.splice(this.tabs.findIndex(t => t.key === 'compare') + 1, 0, { key: 'plant-map', path: 'plant-map', label: 'Plant map' }); }
      if (!has && at >= 0) { this.tabs.splice(at, 1); }
      this.updateTab();
    });
  }

  private setTab(key: string, label: string, on: boolean): void {
    const at = this.tabs.findIndex(t => t.key === key);
    if (on && at < 0) { this.tabs.splice(this.tabs.findIndex(t => t.key === 'compare') + 1, 0, { key, path: key, label }); }
    if (!on && at >= 0) { this.tabs.splice(at, 1); }
    this.updateTab();
  }

  /**
   * Existing screens load their data when the asset sidebar announces the asset's inspections.
   * That sidebar is not shown here, so announce them ourselves once the tab's screen exists.
   */
  private announceInspection(): void {
    setTimeout(() => {
      const project = this.ui.allProjects.find(p => p.id === this.ui.selectedProjectId);
      if (!project) { return; }
      const siblings = this.ui.allProjects.filter(p => p.assetId === project.assetId && !p.deleted);
      this.ui.assetProjects = siblings;
      this.ui.updateAssetNodeEvent$.next(siblings);
    });
  }

  private updateTab(): void {
    const sub = this.router.url.split('?')[0].split('/projects/')[1]?.split('/')[1] || '';
    this.activeTab = ['review', 'compare', 'plant-map', 'thickness', 'classes', 'reports', 'team', 'daily-reports', 'activity', 'details'].includes(sub) ? sub : 'review';
  }

  ngOnDestroy(): void {
    this.ui.embeddedInWorkspace = false;
    this.destroy$.next(); this.destroy$.complete();
  }
}
