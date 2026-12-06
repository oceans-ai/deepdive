import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { merge, Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';

/** Home of one asset: tabs for everything known about it. Child routes render the tab content. */
@Component({
    selector: 'app-asset-workspace',
    template: `
    <div class="ws-page">
      <div class="ws-bar">
        <div>
          <h1>{{ asset?.assetName || org.label('asset') }}</h1>
          <div class="ws-bar__sub">{{ asset ? org.assetWord(asset) : org.label('asset') }}@if (site) {
            <span> · {{ site.name }}</span>
            }@if (client && org.isServiceProvider) {
            <span> · {{ client.companyName }}</span>
          }</div>
        </div>
        @if (asset) {
          <div class="ws-bar__actions"><app-asset-invite [asset]="asset" [word]="org.assetWord(asset).toLowerCase()"></app-asset-invite></div>
        }
      </div>
      <nav mat-tab-nav-bar class="ws-tabs" aria-label="Asset sections" [tabPanel]="tabPanel">
        @for (t of tabs; track t) {
          <a mat-tab-link [routerLink]="t.path" routerLinkActive #rla="routerLinkActive"
          [active]="rla.isActive" [class.active-tab]="rla.isActive">{{ t.label }}</a>
        }
      </nav>
      <mat-tab-nav-panel #tabPanel><router-outlet></router-outlet></mat-tab-nav-panel>
    </div>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AssetWorkspaceComponent implements OnInit, OnDestroy {
  asset: any;
  site: any;
  client: any;
  private readonly baseTabs = [
    { path: 'overview', label: 'Overview' },
    { path: 'activities', label: this.org.terms.activity.plural },
    { path: 'timeline', label: this.org.terms.timeline },
    { path: 'models', label: 'Models & drawings' },
    { path: 'tags', label: 'Tags & data map' },
    { path: 'compare', label: 'Compare' },
    { path: 'details', label: 'Details' },
  ];
  tabs = this.baseTabs;
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, public org: OrgContextService, private ui: UiService) { }

  ngOnInit(): void {
    merge(this.route.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => {
      const id = this.route.snapshot.paramMap.get('assetId');
      this.asset = this.ui.allAssets.find(a => a.id === id);
      if (this.asset) {
        this.extraTabs(this.asset.id);
        this.ui.asset = this.asset;          // existing screens read the current asset from here
        this.site = this.org.siteOf(this.asset);
        this.client = this.org.clientOf(this.asset);
      }
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  /** Tabs beyond the base ones: Assess for every asset (the assess-and-decide plan; a turbine map for wind turbines), Thickness
   *  where the Thickness module is on (UT readings: functions/src/api/thickness.ts). */
  private extraTabs(assetId: string): void {
    this.org.modulesOf(assetId).catch(() => [] as string[]).then(m => {
      const t = [...this.baseTabs];
      t.splice(t.findIndex(x => x.path === 'overview') + 1, 0, { path: 'assess', label: 'Assess' });
      if (m.includes('thickness')) { t.splice(t.findIndex(x => x.path === 'timeline') + 1, 0, { path: 'thickness', label: 'Thickness' }); }
      this.tabs = t;
    });
  }
}
