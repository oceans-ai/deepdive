import { Component, OnDestroy, OnInit, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { fromReportText, inspectedText, inspectionKind } from '../models/methods';
import { ActivatedRoute } from '@angular/router';
import { combineLatest, from, merge, of, Subject } from 'rxjs';
import { map, switchMap, takeUntil } from 'rxjs/operators';
import { UiService } from '../services/ui.service';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { CONDITIONS, conditionOf, conditionOfFinding, inkOn } from '../models/condition';
import { methodOf } from '../models/methods';
import { byMethod } from '../compare/compare';
import { EntityCard } from './entity-cards.component';
import { MapMarker } from './data-map.component';
import { Model3dComponent } from './model-3d.component';
import { primaryReference } from '../models/reference';
import { plantIndex$, PlantTagIndex } from '../models/plant-tags';
import { PlanPin, PlantPlanComponent } from './plant-plan.component';
import { daysUntil } from './portfolio.component';
import { thicknessOf, utByTag, UtGlance } from './tag-thickness.component';

/**
 * One asset's dashboard: condition and findings from its latest inspection, when the next one is due,
 * its schedule, its worst findings, the data map coloured by condition, and the latest inspections. Findings per
 * inspection over time are on its Timeline tab. The large panels can be collapsed (shared/panel.component.ts).
 */
@Component({
    selector: 'app-asset-overview',
    template: `
    <div class="ws-body">
      <div class="ws-stats">
        <div class="ws-stat"><div class="ws-stat__label">Condition</div>
        <div class="ws-stat__value"><span class="chip" [style.background]="condition.colour" [style.color]="ink(condition.colour)">{{ condition.label }}</span></div>
        <div class="sub">worst finding in {{ latestWords }}</div>
        @if (conditionByMethod.length > 1) {
          <div class="sub permethod">
            @for (m of conditionByMethod; track m) {
              <span><span class="dot" [style.background]="m.condition.colour"></span>{{ label(m.key) }}: {{ m.condition.label }}</span>
            }</div>
          }</div>
          <div class="ws-stat"><div class="ws-stat__label">{{ org.terms.finding.plural }} in {{ latestWords }}</div>
          <div class="ws-stat__value">{{ summary?.latest?.total || 0 }}</div>
          <div class="sub">{{ summary?.latest?.severe || 0 }} severe · {{ summary?.latest?.moderate || 0 }} moderate · {{ summary?.latest?.minor || 0 }} minor</div></div>
          <div class="ws-stat"><div class="ws-stat__label">Last {{ org.terms.inspection.singular.toLowerCase() }}</div>
          <div class="ws-stat__value">{{ summary?.lastInspectionDate || '—' }}</div>
          <div class="sub">{{ inspections.length }} in total</div></div>
          <div class="ws-stat"><div class="ws-stat__label">Next due</div>
          <div class="ws-stat__value" data-part="next-due">{{ summary?.nextDue || '—' }}</div>
          @if (dueWhat) { <div class="sub due-what" [title]="dueWhat">{{ dueWhat }}</div> }
          <div class="sub" [class.late]="dueDays !== null && dueDays < 0">{{ dueText }}</div></div>
        </div>
    
        <app-panel key="overview.schedule" title="Schedule" [summary]="scheduleSummary">
          <app-asset-schedule [assetId]="asset?.id" [canEdit]="org.canEdit" [bare]="true"></app-asset-schedule>
        </app-panel>

        <!-- its weather, air and sea conditions (environmental data, step E1) -->
        <app-panel key="overview.conditions" title="Conditions" summary="weather, air and sea at this asset">
          <app-asset-conditions [assetId]="asset?.id"></app-asset-conditions>
        </app-panel>

        <!-- what it was doing and its alarms (integrations plan I4: environment/operations.ts); set up in Details -->
        <app-panel key="overview.operations" title="Operations" summary="operating states and alarms">
          <app-asset-operations [assetId]="asset?.id"></app-asset-operations>
        </app-panel>

        <!-- its own sensors (steps E3, E3a): what they read, by where they are; set up in Details › Sensors -->
        <app-panel key="overview.sensors" title="On-site sensors" summary="the asset's own measurements">
          <app-asset-sensors [assetId]="asset?.id"></app-asset-sensors>
        </app-panel>

          <app-panel key="overview.worst" [title]="'Worst ' + org.terms.finding.plural.toLowerCase() + ' in ' + latestWords"
                     [summary]="worst.length ? worst.length + ' shown' : ''">
            @if (!worst.length) {
              <p class="note">{{ inspections.length ? 'No findings recorded.' : 'Not inspected yet.' }}</p>
            }
            @for (f of worst; track f) {
              <a class="list-row" [routerLink]="['/dashboard/projects', f.projectId, 'review']" [queryParams]="{ item: 'images_' + f.imageId, finding: f.id }">
                <span class="chip" [style.background]="sev(f).colour" [style.color]="ink(sev(f).colour)">{{ f.severityLabel || sev(f).label }}</span>
                <span class="list-row__name">{{ f.defectClass }}</span>
                <span class="list-row__meta">{{ tagNames(f) || 'not at a tag' }}</span>
              </a>
            }
          </app-panel>
    
        @if (drawing || has3d || plant) {
          <app-panel key="overview.map" title="Data map" [summary]="'condition in ' + latestWords">
            <div class="d-flex align-items-center flex-wrap mb-2 map-head">
              <span class="note m-0">Condition in {{ latestWords }}</span>
              @if ((drawing || plant) && has3d) {
                <div class="surface" role="tablist" aria-label="View on">
                  <button type="button" role="tab" [attr.aria-selected]="is2d" [class.active]="is2d" (click)="userChose = true; show2d()">2D drawing</button>
                  <button type="button" role="tab" [attr.aria-selected]="surface === '3d'" [class.active]="surface === '3d'" (click)="userChose = true; surface = '3d'">3D model</button>
                </div>
              }
              <!-- a solar asset's 2D drawings: its plant layout and an image drawing -->
              @if (is2d && drawing && plant) {
                <select class="drawing" [value]="surface" (change)="surface = $any($event.target).value; buildMarkers()" aria-label="Drawing">
                  <option value="plant">{{ plant.layout.fileName || 'Plant layout' }} (plant layout)</option>
                  <option value="2d">{{ drawing.fileName || 'Drawing' }}</option>
                </select>
              }
              <a class="ml-auto" routerLink="../tags">Tags & data map</a>
            </div>
            <div class="map-grid">
              <div class="map-view">
                @if (surface === '2d' && drawing) {
                  <app-data-map [imageUrl]="drawing.fileUrl" [markers]="markers" [selectedId]="selectedTagId"
                  (select)="selectTag($event)"></app-data-map>
                }
                @if (surface === '3d' && has3d) {
                  <app-model-3d #m3d [asset]="asset" [canEdit]="false" [markers]="markers3d"
                    [selectedMarkerId]="selectedTagId" (markerSelect)="selectTag($event)"
                  (modelChange)="model3d = $event; buildMarkers()"></app-model-3d>
                }
                @if (surface === 'plant' && plant) {
                  <app-plant-plan #pplan class="plant" [file]="plant.file" [showFootprints]="false" selectionStyle="outline" [marks]="plantMarks" [selection]="plantSelection"
                    [selected]="plantModule" [pins]="plantPins" [selectedPin]="selectedTagId" (pinPicked)="selectTag($event, true)"
                  (picked)="pickModule($event.module)"></app-plant-plan>
                  <p class="note mt-2 mb-0">{{ plantHint }}</p>
                }
                @if (surface !== 'plant' && !(surface === '2d' ? markers : markers3d).length) {
                  <p class="note mt-2 mb-0">
                  No tags placed on this {{ surface === '2d' ? 'drawing' : 'model' }} yet. Place them on the Tags & data map tab.</p>
                }
              </div>
              <aside class="tag-side">
                @if (selectedTag) {
                  <div class="d-flex align-items-center mb-1">
                    <button mat-icon-button (click)="selectTag(null)" aria-label="All tags"><mat-icon>arrow_back</mat-icon></button>
                    <b class="tag-name">{{ selectedTag.name }}</b>
                  </div>
                  <span class="chip" [style.background]="tagCondition(selectedTag).colour" [style.color]="ink(tagCondition(selectedTag).colour)">
                  {{ tagCondition(selectedTag).label }}</span>
                  @if (utOf(selectedTag); as uts) {
                    @if (uts.length) {
                      <!-- its UT at a glance; the full readings on Tags & data and Thickness -->
                      <a class="ut-line" data-part="tag-ut" [routerLink]="['/dashboard/assets', asset?.id, 'tags']" [queryParams]="{ tag: selectedTag.id }"
                        [title]="uts.length > 1 ? uts.length + ' CMLs here: the worst shown' : 'Its readings on Tags & data'">
                        <span class="ut-dot" [style.background]="uts[0].colour || 'var(--dd-ink-3)'"></span>{{ uts[0].text }}{{ uts.length > 1 ? ' (' + uts.length + ' CMLs)' : '' }}</a>
                    }
                  }
                  <p class="note mt-2 mb-1">{{ org.terms.finding.plural }} in {{ latestWords }}</p>
                  @if (!tagFindings.length) {
                    <p class="note">None.</p>
                  }
                  @for (f of tagFindings; track f) {
                    <a class="list-row" [routerLink]="['/dashboard/projects', f.projectId, 'review']" [queryParams]="{ item: 'images_' + f.imageId, finding: f.id }">
                      <span class="chip" [style.background]="sev(f).colour" [style.color]="ink(sev(f).colour)">{{ f.severityLabel || sev(f).label }}</span>
                      <span class="list-row__name">{{ f.defectClass }}</span>
                    </a>
                  }
                  @if (olderCount) {
                    <p class="note mt-2 mb-1">{{ olderCount }} earlier {{ olderCount === 1 ? org.terms.finding.singular.toLowerCase() : org.terms.finding.plural.toLowerCase() }}
                    at this tag (see Tags & data map).</p>
                  }
                  @if (surface === '3d' && onSurface(selectedTag)) {
                    <button mat-button color="primary" class="mt-1" (click)="m3d?.flyTo(selectedTag.id)">
                      <mat-icon>center_focus_strong</mat-icon> Show on the model</button>
                    }
                    @if (!onSurface(selectedTag)) {
                      <p class="note mt-1 mb-0">Not {{ surface === 'plant' ? 'on the plant layout' : 'placed on this ' + (surface === '2d' ? 'drawing' : 'model') }}.</p>
                      @if (onOther(selectedTag)) {
                        <button mat-button color="primary" (click)="switchSurface()">
                          <mat-icon>{{ is2d ? 'view_in_ar' : 'image' }}</mat-icon> Show on the {{ is2d ? '3D model' : '2D drawing' }}</button>
                        }
                      }
                    } @else {
                      <p class="note mb-1">Tags as on Tags &amp; data map, each coloured by the worst inside it. Choose one, here or on the {{ surface === '2d' ? 'drawing' : surface === 'plant' ? 'plant layout' : 'model' }}, to see its {{ org.terms.finding.plural.toLowerCase() }}.</p>
                      @if (!tagRows.length) {
                        <p class="note">No tags yet.</p>
                      }
                      @for (r of tagRows; track r) {
                        <button type="button" class="tag-row" [style.padding-left.px]="(r.kids ? 0 : 18) + 4 + r.depth * 16" (click)="selectTag(r.tag.id)">
                          @if (r.kids) {
                            <span class="caret" (click)="toggleTree(r, $event)" role="button" [attr.aria-expanded]="r.open"
                            [attr.aria-label]="(r.open ? 'Fold ' : 'Open ') + r.tag.name">{{ r.open ? '▾' : '▸' }}</span>
                          }
                          <span class="dot" [style.background]="r.condition.colour" [title]="r.condition.label"></span>
                          <span class="list-row__name">{{ r.tag.name }}</span>
                          @if (r.methods.length > 1) {
                            <span class="mdots">
                              @for (m of r.methods; track m) {
                                <span [title]="label(m.key) + ': ' + m.condition.label"><mat-icon>{{ icon(m.key) }}</mat-icon><span class="dot" [style.background]="m.condition.colour"></span></span>
                              }</span>
                            }
                            <span class="list-row__meta">{{ r.count || '' }}</span>
                          </button>
                        }
                      }
                    </aside>
                  </div>
                </app-panel>
              }
    
              <div class="d-flex align-items-center mb-2 mt-4">
                <div class="ws-section-title mb-0">Latest {{ org.terms.inspection.plural.toLowerCase() }}</div>
                <a class="ml-auto" routerLink="../activities">All {{ org.terms.activity.plural.toLowerCase() }}</a>
              </div>
              <app-entity-cards [items]="latest"></app-entity-cards>
              @if (!inspections.length) {
                <app-empty-state icon="assignment" title="No inspections yet" help="asset-overview"
                  [text]="'Once this ' + org.label('asset').toLowerCase() + ' has inspections, its condition, findings, schedule and conditions are summarised here. Start one, then upload its photos, videos or readings.'">
                  @if (org.canEdit) { <a mat-flat-button color="primary" routerLink="../inspections/new" data-act="first-inspection">New inspection</a>
                    <a mat-stroked-button routerLink="../import-report" data-act="first-import">Import an old report</a> }
                </app-empty-state>
              }
            </div>`,
    styles: [`
    .ut-line { display: flex; align-items: center; gap: 6px; margin-top: 8px; font-size: .86rem; color: var(--dd-ink); text-decoration: none; }
    .ut-line:hover { text-decoration: underline; } .ut-dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
    .permethod { display: flex; flex-wrap: wrap; gap: 2px 10px; } .permethod .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 3px; }
    .mdots { display: inline-flex; gap: 6px; margin-right: 6px; } .mdots > span { display: inline-flex; align-items: center; }
    .mdots mat-icon { font-size: 13px; width: 13px; height: 13px; color: var(--dd-ink-2); } .mdots .dot { width: 7px; height: 7px; }
    .sub { font-size: 0.75rem; color: var(--dd-ink-2); margin-top: 2px; }
    .sub.late { color: var(--dd-critical); font-weight: 600; }
    .panel { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 16px 18px; min-width: 0; }
    .panel h3 { font-size: 0.92rem; font-weight: 600; color: var(--dd-ink); margin: 0 0 8px; }
    .map-head { gap: 12px; }
    .surface { display: inline-flex; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); overflow: hidden; }
    .surface button { border: 0; background: none; padding: 4px 12px; font-family: inherit; font-size: 0.8rem; color: var(--dd-ink-2); cursor: pointer; }
    .surface button.active { background: var(--dd-primary); color: var(--dd-on-primary); }
    .map-grid { display: grid; grid-template-columns: minmax(0, 1fr) 280px; gap: 16px; align-items: start; }
    .map-view { min-width: 0; }
    select.drawing { border: 1px solid var(--dd-line); border-radius: 4px; padding: 3px 6px; font-family: inherit; font-size: 0.8rem; max-width: 260px; }
    app-plant-plan.plant { display: block; height: 460px; border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; }
    .tag-side { border-left: 1px solid var(--dd-line); padding-left: 16px; max-height: 70vh; overflow: auto; }
    .tag-name { font-size: 0.9rem; }
    .tag-row { display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 4px; border: 0; border-top: 1px solid var(--dd-line); background: none;
      font-family: inherit; font-size: 0.85rem; color: var(--dd-ink); text-align: left; cursor: pointer; }
    .tag-row:hover { background: var(--dd-primary-soft); }
    .tag-row .caret { width: 14px; flex: none; color: var(--dd-ink-2); cursor: pointer; text-align: center; }
    .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
    @media (max-width: 1000px) { .map-grid { grid-template-columns: 1fr; } .tag-side { border-left: 0; padding-left: 0; } }
    .note { font-size: 0.78rem; color: var(--dd-ink-2); }
    .list-row { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-top: 1px solid var(--dd-line); color: var(--dd-ink); font-size: 0.85rem; }
    .list-row:hover { text-decoration: none; color: var(--dd-primary); }
    .list-row__name { flex: 1; }
    .list-row__meta { font-size: 0.76rem; color: var(--dd-ink-2); }
    .chip { display: inline-block; min-width: 72px; text-align: center; padding: 1px 8px; border-radius: 9px; font-size: 0.72rem; font-weight: 600; }
    .ws-stat__value .chip { font-size: 0.95rem; padding: 3px 12px; border-radius: 12px; }
    .due-what { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dd-ink); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AssetOverviewComponent implements OnInit, OnDestroy {
  inspections: any[] = [];
  latest: EntityCard[] = [];
  summary: any;
  condition = CONDITIONS.unknown;
  dueDays: number = null;
  dueText = '';
  /** What is due soonest (the schedule's item), and the schedule panel's line while closed. */
  dueWhat = '';
  scheduleSummary = '';
  worst: any[] = [];
  latestWords = '';
  drawing: any;
  markers: MapMarker[] = [];
  markers3d: any[] = [];
  has3d = false;
  model3d: any = null;
  surface: '2d' | '3d' | 'plant' = '2d';
  /** A solar asset's plant layout (its modules, structure and tags' places on it), or null. */
  plant: PlantTagIndex = null;
  private plantChecked = false;
  plantMarks = new Map<number, string>();
  plantSelection: number[] = [];
  plantModule = -1;
  plantHint = '';
  plantPins: PlanPin[] = [];
  /** A view chosen by people (not changed for them when the plant layout arrives). */
  userChose = false;
  get is2d(): boolean { return this.surface === '2d' || this.surface === 'plant'; }
  /** 2D: the plant layout unless an image drawing is the baseline. */
  show2d(): void {
    this.surface = this.plant && (!this.drawing || !this.asset?.baselineDrawingId || this.asset.baselineDrawingId === this.plant.layout.id) ? 'plant' : '2d';
    this.buildMarkers();
  }
  /** Tags by their parent (built each time the tags change). */
  private children = new Map<string, any[]>();
  selectedTagId: string = null;
  tagRows: { tag: any, depth: number, kids: number, open: boolean, condition: any, count: number, methods: { key: string, condition: any, count: number }[] }[] = [];
  /** Tags folded or opened by hand (a plant's tags start folded, the others open: as on Tags & data map). */
  private treeToggled = new Set<string>();
  /** The latest inspections' condition per inspection method (models/methods.ts). */
  conditionByMethod: { key: string, condition: any, count: number }[] = [];
  tagFindings: any[] = [];
  olderCount = 0;
  @ViewChild('m3d') m3d: Model3dComponent;
  @ViewChild('pplan') pplan: PlantPlanComponent;
  private surfaceChosen = false;
  private latestIds: string[] = [];
  private tags: any[] = [];
  private findings: any[] = [];
  asset: any;
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, public org: OrgContextService, private ui: UiService, private backend: BackendService) { }

  ngOnInit(): void {
    merge(this.route.parent.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => this.build());
    this.route.parent.paramMap.pipe(
      map(p => p.get('assetId')),
      switchMap(id => combineLatest([this.backend.getAssetTags(id), this.backend.getAssetFindings(id), this.backend.get2DModels$<any>(id),
                                     this.backend.getAssetModels$(id)])),
      takeUntil(this.destroy$),
    ).subscribe(([tags, findings, drawings, models]: any) => {
      this.tags = tags; this.findings = findings;
      this.children = new Map();
      (tags || []).forEach((t: any) => { if (t.parentId) { (this.children.get(t.parentId) || this.children.set(t.parentId, []).get(t.parentId)).push(t); } });
      const images = (drawings || []).filter((d: any) => d.fileUrl && !d.isDXFFile && !d.isKMLFile);
      this.drawing = images.find((d: any) => d.id === this.asset?.baselineDrawingId) || images[0];
      this.has3d = (models || []).some((m: any) => m.pipeline === 'v2' ? m.tiling?.status === 'ready' : true);
      this.referencesLoaded = true;
      this.chooseSurface();
      this.build();
    });
    this.route.parent.paramMap.pipe(map(p => p.get('assetId')), switchMap(id => from(this.org.modulesOf(id)).pipe(switchMap(m => m.includes('plant-layout') ? plantIndex$(this.backend, id) : of(null)))), takeUntil(this.destroy$))
      .subscribe(ix => {
        this.plant = ix; this.plantChecked = true;
        if (!ix && this.surface === 'plant') { this.surface = this.drawing ? '2d' : '3d'; }
        // it arrived after a view was chosen for the page (its list can come in empty first): 2D shows it, unless people
        // chose a view or the asset's primary reference is its 3D model
        if (ix && this.surfaceChosen && !this.userChose && (this.surface === '2d' || this.asset?.baseModel !== '3d')) { this.show2d(); }
        this.chooseSurface(); this.buildMarkers();
      });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  private referencesLoaded = false;
  get surfaces(): number { return Number(!!this.drawing) + Number(this.has3d) + Number(!!this.plant); }

  /** Open on the asset's primary reference: a solar asset on its plant layout, unless a primary 2D or 3D one is set. */
  private chooseSurface(): void {
    if (this.surfaceChosen || !this.referencesLoaded || !this.plantChecked || !this.asset) { return; }
    this.surface = primaryReference(this.asset, !!this.drawing || !!this.plant, this.has3d);
    if (this.surface === '2d') { this.show2d(); }
    this.surfaceChosen = !!(this.drawing || this.has3d || this.plant);
  }

  ink(colour: string): string { return inkOn(colour); }
  sev(f: any) { return conditionOfFinding(f); }
  tagNames(f: any): string { return (f.assetTagIds || []).map((id: string) => this.tags.find(t => t.id === id)?.name).filter(Boolean).join(', '); }

  /** Each CML's UT at a glance (tag-thickness.component.ts): marker colours and the chosen tag's UT line. */
  ut = new Map<string, UtGlance>();
  private utFor: string | null = null;
  /** The chosen tag's UT: its own CML's, else those under it (worst first). */
  utOf(tag: any): UtGlance[] {
    if (!tag) { return []; }
    const under = new Set<string>([tag.id]);
    let grew = true;
    while (grew) { grew = false; for (const t of this.tags) { if (t.parentId && under.has(t.parentId) && !under.has(t.id)) { under.add(t.id); grew = true; } } }
    const rank: Record<string, number> = { 'below-tmin': 0, due: 1, 'low-life': 1, ok: 2 };
    return Array.from(under).map(id => this.ut.get(id)).filter((u): u is UtGlance => !!u && u.value !== null)
      .sort((a, b) => (rank[a.state] ?? 3) - (rank[b.state] ?? 3));
  }

  private build(): void {
    const id = this.route.parent.snapshot.paramMap.get('assetId');
    this.asset = this.ui.allAssets.find(a => a.id === id);
    if (id && id !== this.utFor) {
      this.utFor = id;
      thicknessOf(this.backend, id).then(d => { if (this.utFor === id) { this.ut = utByTag(d); this.build(); } });
    }
    // the asset list can arrive after its drawings and models: the view is chosen once both are known
    if (this.asset) { this.chooseSurface(); }
    this.summary = this.asset?.summary;
    this.condition = CONDITIONS[this.summary?.condition] || CONDITIONS.unknown;
    this.dueDays = this.summary?.nextDue ? daysUntil(this.summary.nextDue) : null;
    // the schedule's soonest item names what is due; with none, the older single interval
    const items: any[] = (this.summary?.schedule || []).filter((x: any) => x.nextDue).sort((a: any, b: any) => a.nextDue.localeCompare(b.nextDue));
    const soonest = items.find((x: any) => x.nextDue === this.summary?.nextDue) || items[0];
    const late = items.filter((x: any) => daysUntil(x.nextDue) < 0).length;
    this.dueWhat = soonest?.title || '';
    this.dueText = this.dueDays === null ? (items.length || (this.summary?.schedule || []).length ? 'once it has been done once' : 'after the first inspection')
      : this.dueDays < 0 ? `${-this.dueDays} days overdue${late > 1 ? ` · ${late - 1} more overdue` : ''}`
      : soonest ? `in ${this.dueDays} days` : `in ${this.dueDays} days (every ${this.summary.intervalMonths} months)`;
    this.scheduleSummary = late ? `${late} overdue` : items.length ? `next: ${items[0].title}, ${items[0].nextDue}` : '';

    this.inspections = this.org.inspectionsOfAsset(id).sort((a, b) => (b.inspectionDate || '').localeCompare(a.inspectionDate || ''));
    this.latest = this.inspections.slice(0, 3).map(p => ({
      kicker: inspectionKind(p), title: p.name,
      meta: [inspectedText(p), ...(fromReportText(p) ? [fromReportText(p)] : [])], link: ['/dashboard/projects', p.id],
    }));
    const latestIds: string[] = this.summary?.latestIds || (this.summary?.lastInspectionId ? [this.summary.lastInspectionId] : []);
    const word = this.org.terms.inspection;
    this.latestWords = latestIds.length > 1 ? `the latest ${word.singular.toLowerCase()} of each type` : `the latest ${word.singular.toLowerCase()}`;
    const latestId = latestIds[0];
    this.latestIds = latestIds;
    const inLatest = this.findings.filter(f => latestIds.includes(f.projectId));
    this.conditionByMethod = byMethod(inLatest);
    this.worst = inLatest.slice().sort((a, b) => (b.severity || 0) - (a.severity || 0)).slice(0, 6);
    this.markers = this.drawing ? this.tags
      .map(t => ({ t, p: (t.placements || []).find((p: any) => p.refType === 'drawing' && p.refId === this.drawing.id && p.point) }))
      .filter(x => x.p)
      .map(x => {
        const c = latestId ? conditionOf(inLatest.filter(f => this.isAt(f, x.t))) : CONDITIONS.unknown;
        const u = this.ut.get(x.t.id);      // a CML with a UT verdict: coloured by its UT, as on Tags & data
        return { id: x.t.id, name: x.t.name, x: x.p.point.x, y: x.p.point.y, area: x.p.area, colour: u?.colour || c.colour,
                 title: `${x.t.name}: ${u?.colour ? u.text : c.label}${this.split(x.t)}` };
      }) : [];
    this.buildMarkers();
  }

  /** Tag markers on the shown 3D model, the tag list (worst first) and the chosen tag's findings. */
  buildMarkers(): void {
    this.markers3d = this.model3d ? this.tags
      .map(t => ({ t, p: (t.placements || []).find((p: any) => p.refType === 'model' && p.refId === this.model3d.id && p.point3d) }))
      .filter(x => x.p)
      .map(x => {
        const c = this.tagCondition(x.t);
        const u = this.ut.get(x.t.id);
        return { id: x.t.id, name: x.t.name, position: x.p.point3d, colour: u?.colour || c.colour, title: `${x.t.name}: ${u?.colour ? u.text : c.label}${this.split(x.t)}`,
                 polygon: (x.p.polygon3d || []).map((q: any) => q.xyz) };
      }) : [];
    this.buildTree();
    const tag = this.selectedTag;
    const at = tag ? this.findings.filter(f => this.isAt(f, tag)) : [];
    this.tagFindings = at.filter(f => this.latestIds.includes(f.projectId)).sort((a, b) => (b.severity || 0) - (a.severity || 0));
    this.olderCount = at.length - this.tagFindings.length;
    if (this.plant) {
      const [ox, oy] = this.plant.file.origin;
      this.plantPins = this.tags.map(t => ({ t, p: (t.placements || []).find((q: any) => q.refType === 'layout' && q.point) })).filter(x => x.p).map(x => ({
        id: x.t.id, x: x.p.point.x - ox, y: x.p.point.y - oy, label: x.t.name, colour: this.tagCondition(x.t).colour,
        area: x.p.area ? { x: x.p.area.x - ox, y: x.p.area.y - oy, w: x.p.area.w, h: x.p.area.h } : null }));
      this.plantMarks = this.plant.marks(this.findings.filter(f => this.latestIds.includes(f.projectId)));
      this.plantSelection = tag ? this.plant.modulesOfTree(tag, this.children) : [];
      const n = (k: number) => `${k.toLocaleString()} ${k === 1 ? 'module' : 'modules'}`;
      this.plantHint = tag ? (this.plantSelection.length ? `${tag.name}: ${n(this.plantSelection.length)}, outlined.` : ((tag.placements || []).some((q: any) => q.refType === 'layout') ? `${tag.name}: placed by hand on the plant layout.` : `${tag.name} isn't on the plant layout.`))
        : `${n(this.plantMarks.size)} with ${this.org.terms.finding.plural.toLowerCase()} in ${this.latestWords}. Choose a module, or a tag, to see where it is.`;
    }
  }

  /** A module picked on the plant layout: its own tag, else its table's. */
  pickModule(i: number): void {
    if (!this.plant || i < 0) { return; }
    const t = this.plant.tagAt(i, this.tags);
    if (t) { this.plantModule = i; this.selectTag(t.id, true); } else { this.plantModule = i; this.plantHint = `Module ${this.plant.file.modules[i][0]} has no tag yet.`; }
  }

  get selectedTag(): any { return this.tags.find(t => t.id === this.selectedTagId) || null; }

  selectTag(id: string, fromPlan = false): void {
    this.selectedTagId = id;
    if (!fromPlan) { this.plantModule = -1; }
    this.buildMarkers();
    if (!fromPlan && id && this.surface === 'plant' && this.plantSelection.length) { setTimeout(() => this.pplan?.fitTo(this.plantSelection)); }
    if (id && this.surface === '3d' && this.onSurface(this.selectedTag)) { this.m3d?.flyTo(id); }
  }

  label(k: string): string { return methodOf(k).label; }
  icon(k: string): string { return methodOf(k).icon; }

  /** " (visual Minor, thermal Severe)" when more than one method has findings at the tag. */
  private split(tag: any): string {
    const m = byMethod(this.findings.filter(f => this.latestIds.includes(f.projectId) && this.isAt(f, tag)));
    return m.length > 1 ? ` (${m.map(x => `${this.label(x.key).toLowerCase()} ${x.condition.label}`).join(', ')})` : '';
  }

  /** Condition of a tag: the worst finding at it (or inside it) in the latest inspection of each type. */
  tagCondition(tag: any) {
    if (!this.latestIds.length) { return CONDITIONS.unknown; }
    return conditionOf(this.findings.filter(f => this.latestIds.includes(f.projectId) && this.isAt(f, tag)));
  }

  onSurface(tag: any): boolean {
    if (!tag) { return false; }
    if (this.surface === 'plant') { return !!this.plant && (this.plant.modulesOfTree(tag, this.children).length > 0 || (tag.placements || []).some((p: any) => p.refType === 'layout')); }
    return this.surface === '2d'
      ? !!this.drawing && (tag.placements || []).some((p: any) => p.refType === 'drawing' && p.refId === this.drawing.id)
      : !!this.model3d && (tag.placements || []).some((p: any) => p.refType === 'model' && p.refId === this.model3d.id);
  }

  /** Placed on the other view (the 3D model when the drawing is shown, or the reverse). */
  onOther(tag: any): boolean {
    if (this.surface === 'plant') { return this.has3d && (tag?.placements || []).some((p: any) => p.refType === 'model'); }
    const other = this.surface === '2d' ? 'model' : 'drawing';
    return (this.surface === '2d' ? this.has3d : !!this.drawing) && (tag?.placements || []).some((p: any) => p.refType === other);
  }

  switchSurface(): void {
    if (this.is2d) { this.surface = '3d'; } else { this.show2d(); }
    // on the 3D model, fly to the tag once the model is shown
    if (this.surface === '3d') { setTimeout(() => this.selectTag(this.selectedTagId), 1500); }
  }

  /** The tag list as a tree (the user, 2026-11-19: as on Tags & data map, not every label in one list): children under
   *  their parent, by name; a plant's tags folded to start; each row coloured and counted by the worst inside it. */
  private buildTree(): void {
    const ids = new Set(this.tags.map(t => t.id));
    const byParent = new Map<string, any[]>();
    this.tags.forEach(t => { const k = ids.has(t.parentId) ? t.parentId : ''; byParent.set(k, [...(byParent.get(k) || []), t]); });
    byParent.forEach(list => list.sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true })));
    const latest = this.findings.filter(f => this.latestIds.includes(f.projectId));
    const rows: AssetOverviewComponent["tagRows"] = [];
    const walk = (key: string, depth: number) => (byParent.get(key) || []).forEach(t => {
      const kids = (byParent.get(t.id) || []).length;
      const open = kids > 0 && (t.source === 'plant') === this.treeToggled.has(t.id);
      const here = latest.filter(f => this.isAt(f, t));
      rows.push({ tag: t, depth, kids, open, condition: this.tagCondition(t), count: here.length, methods: byMethod(here) });
      if (open) { walk(t.id, depth + 1); }
    });
    walk('', 0);
    this.tagRows = rows;
  }

  toggleTree(r: { tag: any }, e: Event): void {
    e.stopPropagation();
    if (this.treeToggled.has(r.tag.id)) { this.treeToggled.delete(r.tag.id); } else { this.treeToggled.add(r.tag.id); }
    this.buildTree();
  }

  /** A finding is at a tag when it is at the tag or at a tag inside it. */
  private isAt(f: any, tag: any): boolean {
    return (f.assetTagIds || []).some((id: string) => this.subtree(tag.id).has(id));
  }

  /** A tag's id and those of the tags inside it (kept per tag until the tags change). */
  private subtrees = new Map<string, Set<string>>();
  private subtreesOf: any[] = null;
  private subtree(id: string): Set<string> {
    if (this.subtreesOf !== this.tags) { this.subtrees.clear(); this.subtreesOf = this.tags; }
    let ids = this.subtrees.get(id);
    if (!ids) {
      ids = new Set<string>();
      const add = (x: string) => { if (ids.has(x)) { return; } ids.add(x); (this.children.get(x) || []).forEach(t => add(t.id)); };
      add(id);
      this.subtrees.set(id, ids);
    }
    return ids;
  }
}
