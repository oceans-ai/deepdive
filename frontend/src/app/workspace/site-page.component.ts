import { startNewAsset } from './asset-form-page.component';
import { BackendService } from '../services/backend.service';
import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { merge, Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';
import { EntityCard } from './entity-cards.component';
import { assetCard } from './hierarchy-cards';

/** One site (operational location) and its assets. */
@Component({
    selector: 'app-site-page',
    template: `
    <div class="ws-page">
      <app-crumbs></app-crumbs>
      <div class="ws-bar">
        <div><h1>{{ site?.name || org.label('site') }}</h1><div class="ws-bar__sub">{{ org.siteWord(site) }}@if (site?.location) {
        <span> · {{ site.location }}</span>
      }</div></div>
      @if (org.canEdit) {
        <div class="ws-bar__actions">
          @if (site) {
            <button mat-flat-button (click)="edit()"><mat-icon>edit</mat-icon> Edit</button>
          }
          <button mat-flat-button class="ws-primary-action" (click)="newAsset()"><mat-icon>add</mat-icon> New {{ org.label('asset').toLowerCase() }}</button>
        </div>
      }
    </div>
    <div class="ws-body">
      @if (siteAssets.length) {
        <!-- the same overview as Home's (Cards, Map, List, roll-ups), fixed to this site: one view however it is reached -->
        <app-home-overview [assets]="ui.allAssets" [projects]="ui.allProjects" [fixedSite]="id" [presetId]="site?.siteType || null"></app-home-overview>
      }
      @if (!assets.length) {
        <div class="ws-empty">
          <h2>No {{ org.label('asset', true).toLowerCase() }} in this {{ org.siteWord(site).toLowerCase() }} yet</h2>
          <p>Add an {{ org.label('asset').toLowerCase() }}, or move existing ones here from their Details tab.</p>
          <button mat-raised-button color="primary" (click)="newAsset()">New {{ org.label('asset').toLowerCase() }}</button>
        </div>
      }
      @if (site) { <app-place-profiles kind="site" [placeId]="site.id" [placeName]="site.name" [assets]="siteAssets"></app-place-profiles> }
    </div>
    </div>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class SitePageComponent implements OnInit, OnDestroy {
  site: any;
  assets: EntityCard[] = [];
  siteAssets: any[] = [];
  id: string;
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, public org: OrgContextService, public ui: UiService, private dialog: MatDialog,
              private router: Router, private backend: BackendService) { }

  newAsset(): void { startNewAsset(this.router, this.backend, { siteId: this.id, companyId: this.site?.clientId }); }

  ngOnInit(): void {
    merge(this.route.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.id = this.route.snapshot.paramMap.get('siteId');
      this.site = this.ui.allSites.find(s => s.id === this.id);
      this.siteAssets = this.org.assetsOfSite(this.id);
      this.assets = this.siteAssets.map(a => assetCard(this.org, a, false));
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  edit(): void { this.router.navigate(['/dashboard/sites', this.id, 'edit']); }
}
