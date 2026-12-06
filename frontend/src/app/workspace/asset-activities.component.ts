import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { fromReportText, inspectedText, inspectionKind } from '../models/methods';
import { ActivatedRoute, Router } from '@angular/router';
import { merge, Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';
import { activityTypeOf } from '../models/hierarchy';
import { EntityCard } from './entity-cards.component';

/** Activities on one asset. Today these are inspections; maintenance and tests will appear here too. */
@Component({
    selector: 'app-asset-activities',
    template: `
    <div class="ws-body">
      <div class="d-flex align-items-center mb-3">
        <div class="ws-section-title mb-0">{{ org.terms.inspection.plural }}</div>
        @if (org.canEdit) {
          <a mat-stroked-button class="ml-auto mr-2" [routerLink]="['/dashboard/assets', asset?.id, 'import-report']" [disabled]="!asset" data-act="import-report"
            title="An old inspection report (PDF or Word) read into this asset's readings or findings"><mat-icon>upload_file</mat-icon> Import a report</a>
          <button mat-raised-button color="primary" (click)="newInspection()" [disabled]="!asset">
            <mat-icon>add</mat-icon> New inspection</button>
          }
        </div>
        <app-entity-cards [items]="items"></app-entity-cards>
        @if (!items.length) {
          <app-empty-state icon="assignment" title="No inspections yet" help="inspection-new"
            [text]="'Create an inspection for this ' + org.label('asset').toLowerCase() + ': its type comes from the profile, with the defect classes to use. Then upload its photos, videos, thermal images or UT readings.'">
            @if (org.canEdit) { <button mat-flat-button color="primary" (click)="newInspection()" [disabled]="!asset" data-act="first-inspection">New inspection</button>
              <a mat-stroked-button [routerLink]="['/dashboard/assets', asset?.id, 'import-report']" data-act="first-import">Import an old report</a> }
          </app-empty-state>
        }
      </div>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AssetActivitiesComponent implements OnInit, OnDestroy {
  asset: any;
  items: EntityCard[] = [];
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, public org: OrgContextService, private ui: UiService, private router: Router) { }

  ngOnInit(): void {
    merge(this.route.parent.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => this.build());
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  private build(): void {
    const id = this.route.parent.snapshot.paramMap.get('assetId');
    this.asset = this.ui.allAssets.find(a => a.id === id);
    this.items = this.org.inspectionsOfAsset(id)
      .filter(p => activityTypeOf(p) === 'inspection')
      .sort((a, b) => (b.inspectionDate || '').localeCompare(a.inspectionDate || ''))
      .map(p => ({
        kicker: inspectionKind(p),
        title: p.name,
        meta: [inspectedText(p), ...(fromReportText(p) ? [fromReportText(p)] : [`${Object.keys(p.people || {}).length} member(s)`])],
        link: ['/dashboard/projects', p.id],
      }));
  }

  newInspection(): void { this.router.navigate(['/dashboard/assets', this.asset.id, 'inspections', 'new']); }

}
