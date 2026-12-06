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
import { assetCard, siteCard } from './hierarchy-cards';
import { InviteDialogComponent } from './invite-dialog.component';
import { ToastrService } from 'ngx-toastr';

/** One client (service-provider mode): its sites, and assets not in a site. */
@Component({
    selector: 'app-client-page',
    styles: [`.empty-sites { font-size: 0.82rem; color: var(--dd-ink-2); margin: 12px 2px 0; } .empty-sites a { color: var(--dd-primary); }`],
    template: `
    <div class="ws-page">
      <app-crumbs></app-crumbs>
      <div class="ws-bar">
        <div><h1>{{ client?.companyName || org.label('client') }}</h1><div class="ws-bar__sub">{{ org.label('client') }}</div></div>
        @if (org.canEdit) {
          <div class="ws-bar__actions">
            @if (client) {
              <button mat-flat-button [routerLink]="['/dashboard/clients', client.id, 'edit']"><mat-icon>edit</mat-icon> Edit</button>
            }
            @if (org.canEditSettings && client) {
              <button mat-flat-button (click)="inviteClientUser()"><mat-icon>person_add</mat-icon> Invite {{ org.label('client').toLowerCase() }} user</button>
            }
            <button mat-flat-button (click)="newSite()"><mat-icon>add</mat-icon> New {{ org.label('site').toLowerCase() }}</button>
            <button mat-flat-button class="ws-primary-action" (click)="newAsset()"><mat-icon>add</mat-icon> New {{ org.label('asset').toLowerCase() }}</button>
          </div>
        }
      </div>
      <div class="ws-body">
        @if (clientAssets.length || sites.length) {
          <!-- the same overview as Home's (Cards, Map, List, roll-ups), fixed to this client: one view however it is reached -->
          <app-home-overview [assets]="ui.allAssets" [projects]="ui.allProjects" [fixedClient]="id"></app-home-overview>
        }
          @if (!sites.length && !assets.length) {
            <div class="ws-empty">
              <h2>No {{ org.label('site', true).toLowerCase() }} or {{ org.label('asset', true).toLowerCase() }} yet</h2>
              <p>Add a {{ org.label('site').toLowerCase() }} to group this {{ org.label('client').toLowerCase() }}'s {{ org.label('asset', true).toLowerCase() }}, or add an {{ org.label('asset').toLowerCase() }} directly.</p>
              <button mat-raised-button color="primary" (click)="newSite()">New {{ org.label('site').toLowerCase() }}</button>
            </div>
          }
          @if (client) {
            <app-place-profiles kind="client" [placeId]="client.id" [placeName]="client.companyName" [assets]="clientAssets"></app-place-profiles>
            <app-client-standards [client]="client"></app-client-standards>
          }
        </div>
      </div>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ClientPageComponent implements OnInit, OnDestroy {
  clientAssets: any[] = [];
  emptySites: any[] = [];
  client: any;
  sites: EntityCard[] = [];
  assets: EntityCard[] = [];
  id: string;
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, public org: OrgContextService, public ui: UiService, private dialog: MatDialog,
              private toastr: ToastrService, private router: Router, private backend: BackendService) { }

  newAsset(): void { startNewAsset(this.router, this.backend, { companyId: this.id }); }

  ngOnInit(): void {
    merge(this.route.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.id = this.route.snapshot.paramMap.get('clientId');
      this.build();
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  private build(): void {
    this.client = this.ui.allCompanies.find(c => c.id === this.id);
    this.clientAssets = this.org.assetsOfClient(this.id);
    this.emptySites = this.org.sitesOfClient(this.id).filter(s => !this.org.assetsOfSite(s.id).length);
    this.sites = this.org.sitesOfClient(this.id).map(s => siteCard(this.org, s));
    this.assets = this.org.assetsOfClient(this.id).filter(a => !this.org.siteOf(a)).map(a => assetCard(this.org, a));
  }

  /** Give someone at this client read access to its sites, assets and inspections. */
  inviteClientUser(): void {
    this.dialog.open(InviteDialogComponent, { width: '480px', data: { role: 'client', clientIds: [this.client.id] } }).afterClosed()
      .subscribe(sent => sent && this.toastr.success('', 'Invitation sent'));
  }

  newSite(): void { this.router.navigate(['/dashboard/sites/new'], { queryParams: { clientId: this.id } }); }
}
