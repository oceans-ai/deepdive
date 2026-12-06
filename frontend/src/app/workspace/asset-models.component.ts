import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { merge, Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';

/**
 * The asset's reference drawings and 3D model, using the existing viewers. An asset can have both.
 * Labels placed on them become the asset's tags (see the Tags tab). `asset.baseModel` says which one
 * comparisons and reports use.
 */
@Component({
    selector: 'app-asset-models',
    template: `
    @if (asset && modules) {
      @if (!has2d && !has3d) {
        <p class="ref-hint" data-part="no-modules">Drawings and 3D models are switched off for {{ org.assetWord(asset, true).toLowerCase() }} in this organisation.
          An administrator can switch them on under Admin › Industry packs.</p>
      }
      <div class="ref-bar">
        @if (has2d && has3d) {
        <div class="ref-switch" role="tablist" aria-label="Reference">
          @if (has2d) {
            <button type="button" role="tab" [attr.aria-selected]="view === '2d'" [class.active]="view === '2d'" (click)="view = '2d'" data-view="2d">
              <mat-icon>architecture</mat-icon> 2D drawings</button>
          }
          @if (has3d) {
            <button type="button" role="tab" [attr.aria-selected]="view === '3d'" [class.active]="view === '3d'" (click)="view = '3d'" data-view="3d">
              <mat-icon>view_in_ar</mat-icon> 3D model</button>
          }
        </div>
        }
            @if (org.canEdit && has2d && has3d) {
              <div class="primary">
                <span title="Opens first on the overview and the Tags tab, new tags are placed on it first, and comparisons and reports use it">
                Primary reference:</span>
                <mat-button-toggle-group class="toggle-btn" [value]="asset.baseModel || null" (change)="setPrimary($event.value)" aria-label="Primary reference">
                  <mat-button-toggle value="2d" [class.activeToggle]="asset.baseModel === '2d'">2D drawing</mat-button-toggle>
                  <mat-button-toggle value="3d" [class.activeToggle]="asset.baseModel === '3d'">3D model</mat-button-toggle>
                </mat-button-toggle-group>
              </div>
            }
          </div>
          <p class="ref-hint">
            Labels you place on a drawing or model become this {{ org.assetWord(asset).toLowerCase() }}'s tags.
            A label with the same name on the drawing and the model is the same tag, so an asset can have both;
            the primary reference opens first and is used for comparisons and reports.
          </p>
          @if (view === '3d' && has3d) {
            <app-model-3d [asset]="asset" [projects]="projects" [canEdit]="isOwner" [allowDelete]="true" [preferredId]="wantModel" [focusFinding]="wantFinding"></app-model-3d>
          }
          @if (view === '2d' && isPlan) {
            @if (modules.includes('drawings')) {
            <div class="sub-switch" role="tablist" aria-label="2D reference">
              <button type="button" role="tab" [attr.aria-selected]="plan2d === 'layout'" [class.active]="plan2d === 'layout'" (click)="plan2d = 'layout'">Plant layout</button>
              <button type="button" role="tab" [attr.aria-selected]="plan2d === 'drawings'" [class.active]="plan2d === 'drawings'" (click)="plan2d = 'drawings'">Other drawings</button>
            </div>
            }
            @if (plan2d === 'layout') {
              <app-plant-layout [asset]="asset" [canEdit]="isOwner"></app-plant-layout>
            }
          }
          @if (view === '2d' && modules.includes('drawings') && (!isPlan || plan2d === 'drawings')) {
            @if (dxfData) {
              <div class="labels-bar">
                <span>You have unsaved label changes.</span>
                <button mat-button (click)="dxfData = null">Discard</button>
                <button mat-flat-button color="primary" (click)="saveLabels()" [disabled]="saving">{{ saving ? 'Saving…' : 'Save labels' }}</button>
              </div>
            }
            <app-base-image-model (cancelSelection)="dxfData = null" (selectionChange)="dxfData = $event"
            [projects]="projects" [isAssetOwner]="isOwner" [asset]="asset" [assetId]="asset.id"></app-base-image-model>
          }
        }`,
    styles: [`
    .ref-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 12px 24px 0; }
    .ref-switch { display: inline-flex; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); overflow: hidden; background: var(--dd-surface); }
    .ref-switch button { display: inline-flex; align-items: center; gap: 6px; padding: 6px 16px; border: 0; background: none; font-family: inherit; font-size: 0.86rem; color: var(--dd-ink-2); cursor: pointer; }
    .ref-switch button mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .ref-switch button.active { background: var(--dd-primary); color: var(--dd-on-primary); }
    .primary { display: flex; align-items: center; gap: 8px; font-size: 0.82rem; color: var(--dd-ink-2); }
    .primary .activeToggle { color: var(--dd-primary); font-weight: 600; }
    .ref-hint { font-size: 0.8rem; color: var(--dd-ink-2); margin: 8px 24px; }
    .sub-switch { display: flex; gap: 4px; padding: 8px 24px 0; }
    .sub-switch button { border: 0; background: none; font-family: inherit; font-size: 0.84rem; color: var(--dd-ink-2); padding: 6px 12px; border-bottom: 2px solid transparent; cursor: pointer; }
    .sub-switch button.active { color: var(--dd-primary); border-bottom-color: var(--dd-primary); font-weight: 600; }
    .labels-bar { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 8px 16px; background: var(--dd-watch-soft); font-size: 0.88rem; }
    .labels-bar span { margin-right: auto; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AssetModelsComponent implements OnInit, OnDestroy {
  asset: any;
  projects: any[] = [];
  isOwner = false;
  view: '2d' | '3d' = '2d';
  isPlan = false;                       // the plant layout switched on (a solar block's): its main 2D reference
  modules: string[] = null;             // the asset's modules (industry packs P5)
  get has2d(): boolean { return !!this.modules && (this.modules.includes('drawings') || this.modules.includes('plant-layout')); }
  get has3d(): boolean { return !!this.modules && this.modules.includes('model-3d'); }
  plan2d: 'layout' | 'drawings' = 'layout';
  wantModel: string = null;             // ?model= (a finding's "On the 3D model" in Review)
  wantFinding: string = null;
  dxfData: any;
  saving = false;
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, private ui: UiService, public org: OrgContextService,
              private backend: BackendService, private toastr: ToastrService) { }

  ngOnInit(): void {
    merge(this.route.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => {
      const id = this.route.snapshot.paramMap.get('assetId');
      const asset = this.ui.allAssets.find(a => a.id === id);
      if (!asset || asset === this.asset) { return; }
      const q = this.route.snapshot.queryParamMap;
      this.wantModel = q.get('model'); this.wantFinding = q.get('finding');
      if (!this.asset) { this.view = this.wantModel || asset.baseModel === '3d' ? '3d' : '2d'; }
      this.asset = asset;
      this.modules = null;
      this.org.modulesOf(asset.id).then(m => {
        if (this.asset !== asset) { return; }
        this.modules = m;
        this.isPlan = m.includes('plant-layout');
        this.plan2d = this.isPlan ? 'layout' : 'drawings';
        if (this.view === '3d' && !this.has3d) { this.view = '2d'; }
        if (this.view === '2d' && !this.has2d && this.has3d) { this.view = '3d'; }
      });
      this.projects = this.org.inspectionsOfAsset(id);
      const uid = this.backend.getCurrentUser().uid;
      this.isOwner = this.org.canEdit && (asset.createdBy === uid || (asset.users || []).includes(uid) || ['owner', 'admin', 'engineer'].includes(this.org.role));
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  setPrimary(baseModel: '2d' | '3d'): void {
    this.backend.labelSelection(this.asset.id, baseModel).subscribe(
      () => this.toastr.success('', `The ${baseModel === '3d' ? '3D model' : '2D drawing'} is now the primary reference: it opens first, and comparisons and reports use it`),
      e => this.toastr.error('', e?.message || 'Could not save'));
  }

  saveLabels(): void {
    const drawing = this.dxfData;
    this.saving = true;
    this.backend.uploadLabelsJson(drawing.id, drawing.nodes).subscribe((response: any) => {
      this.backend.update2Dlabels$(drawing.id, response.link, drawing.levels).subscribe();
      this.dxfData = null;
      this.saving = false;
      this.toastr.success('', 'Drawing labels saved');
    }, () => {
      this.saving = false;
      this.toastr.error('', 'Could not save the labels');
    });
  }
}
