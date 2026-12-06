import { UiService } from '../services/ui.service';
import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import * as XLSX from 'xlsx';
import { of, Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, switchMap, take, takeUntil } from 'rxjs/operators';
import { conditionOfFinding, CONDITIONS } from '../models/condition';
import { ImagePlacement, moduleNames, PlantLayoutFile, PlantStructure } from '../models/plant-layout';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { placementText, stillWorking, TasksService } from '../services/tasks.service';
import { PlanBackdrop, PlantPlanComponent } from './plant-plan.component';

interface ModuleFindings { index: number; id: string; worst: any; findings: any[]; }
type ColourBy = 'all' | 'thermal' | 'visual' | 'both';

/**
 * The whole plant for one inspection (its asset's plant layout): a data set's placed images under the modules, and
 * the modules with findings coloured by the worst of them (markers when zoomed out, so every one can be found).
 * A module's findings, and those of earlier inspections on the same module, open from the list or the plan.
 * Findings are on a module by finding.module (functions/src/plantmodules.ts), matched by its place on the layout.
 */
@Component({
    selector: 'app-plant-map',
    template: `
    @if (layout) {
      <div class="pm">
        <div class="pm__plan">
          <div class="pm__bar">
            <label>Images
              <!-- no form binding: its options arrive after the choice (the layout and images load apart), so each says itself
              whether it is chosen -->
              <select (change)="chooseDataSet($any($event.target).value)" aria-label="Images under the plan">
                <option value="" [selected]="!dataSet">None</option>
                @for (d of dataSets; track byPath($index, d)) {
                  <option [value]="d.path" [selected]="d.path === dataSet">{{ d.name }} ({{ d.count }})</option>
                }
              </select></label>
              @if (loadingImages) {
                <span class="muted">Loading images… {{ loaded }} of {{ wanted }}</span>
              }
              @if (dataSet && canEdit && !loadingImages) {
                @if (!moving) {
                  <button mat-stroked-button color="primary" class="sm" (click)="startMove()" title="Move all these images over the plan, e.g. when they are a row out">Move these images</button>
                  @if (adjustText; as t) {
                    <span class="muted">{{ t }} <a (click)="resetMove()">Undo</a></span>
                  }
                }
                @if (moving) {
                  <span class="hint">Drag the images onto their modules</span>
                  <button mat-icon-button (click)="turn(0.25)" aria-label="Turn the images anticlockwise" title="Turn anticlockwise (0.25°)"><mat-icon>rotate_left</mat-icon></button>
                  <button mat-icon-button (click)="turn(-0.25)" aria-label="Turn the images clockwise" title="Turn clockwise (0.25°)"><mat-icon>rotate_right</mat-icon></button>
                  <button mat-flat-button color="primary" class="sm" (click)="saveMove()">Place again from here</button>
                  <button mat-button class="sm" (click)="moving = false; move = null">Cancel</button>
                }
              }
              <span class="spacer"></span>
              <button mat-stroked-button color="primary" class="sm" (click)="exportExcel()" [disabled]="!allModules.length && !unplaced && !offPanels"
                title="The findings by module in an Excel file: the customer's columns A–G (PDT/PT, BJ, string, tracker, table, module, row), the numbering rule at the top">
                <mat-icon>download</mat-icon> Excel</button>
                <span class="seg" role="radiogroup" aria-label="Colour the modules by the findings of">
                  <span class="seg__label">Colour by</span>
                  @for (m of colourModes; track m) {
                    <button type="button" role="radio" [class.on]="colourBy === m.key" [attr.aria-checked]="colourBy === m.key"
                      (click)="setColourBy(m.key)" [title]="m.title">{{ m.label }} <span class="n">{{ modeCounts[m.key] || 0 }}</span></button>
                    }
                  </span>
                  @for (c of legend; track c) {
                    <span class="lg"><i [style.background]="c.colour"></i>{{ c.label }} ({{ c.count }})</span>
                  }
                </div>
                @if (file) {
                  <app-plant-plan #plan [file]="file" [showFootprints]="false" [backdrop]="backdrop" [marks]="marks"
                    [selected]="selectedIndex" (picked)="pick($event.module)"
                  [moving]="moving" [backdropShift]="move" (backdropMoved)="dragged($event)"></app-plant-plan>
                }
                @if (!file) {
                  <p class="muted pad">Loading the layout…</p>
                }
              </div>
              <aside class="pm__side">
                @if (selected) {
                  <button mat-button (click)="selected = null"><mat-icon>arrow_back</mat-icon> All modules</button>
                  <app-module-card [file]="file" [index]="selected.index" [findings]="selected.findings" [drawn]="selectedViews" [history]="history"
                    [images]="placed" [thermalOf]="thermalOf" [structure]="structure" [place]="placeOf(selected.index)" [projectName]="projectNameFn"
                  [termPlural]="org.terms.finding.plural" [inspectionPlural]="org.terms.inspection.plural" [canEdit]="canEdit"></app-module-card>
                } @else {
                  <h3>{{ listTitle }}</h3>
                  <p class="muted">{{ modules.length }} of {{ $safeNavigationMigration(file?.modules.length) | number }} modules@if (offPanels) {
                    · {{ offPanels }} {{ offPanels === 1 ? org.terms.finding.singular.toLowerCase() : org.terms.finding.plural.toLowerCase() }} off the panels, not shown
                    }@if (unplaced) {
                    · {{ unplaced }} on images not placed on the layout
                  }</p>
                  @if (removable && canEdit) {
                    <div class="off">
                      <span>{{ removable }} unconfirmed scan {{ removable === 1 ? org.terms.finding.singular.toLowerCase() + ' is' : org.terms.finding.plural.toLowerCase() + ' are' }} off the panels (roads, soil, equipment).</span>
                      <button mat-stroked-button color="primary" (click)="removeOff()" [disabled]="removing">{{ removing ? 'Removing…' : 'Remove them' }}</button>
                    </div>
                  }
                  @if (!modules.length && allModules.length) {
                    <p class="muted">None: no module has {{ colourBy === 'both' ? 'thermal and visual' : colourBy }} {{ org.terms.finding.plural.toLowerCase() }}
                      in this {{ org.terms.inspection.singular.toLowerCase() }}. <a (click)="setColourBy('all')">Show all</a></p>
                    }
                    @if (!modules.length && !allModules.length && !unplaced) {
                      <p class="muted">None yet. Place the data sets on the layout from Review (data set menu → Place on the plant layout); scanned and marked {{ org.terms.finding.plural.toLowerCase() }} then show here.</p>
                    }
                    @for (m of modules.slice(0, 300); track m) {
                      <button type="button" class="f" (click)="pick(m.index, true)">
                        <i [style.background]="cond(m.worst).colour"></i><span>{{ m.id }} <span class="muted">{{ defectsOf(m) }} · {{ m.worst.defectClass }}</span></span>
                        <mat-icon>chevron_right</mat-icon></button>
                      }
                      @if (modules.length > 300) {
                        <p class="muted">The first 300 by severity.</p>
                      }
                    }
                  </aside>
                </div>
              } @else {
                <p class="muted pad">{{ checked ? 'This asset has no confirmed plant layout: add one under the asset’s References → 2D drawings.' : 'Loading…' }}</p>
              }
    `,
    styles: [`
    :host { display: block; height: 100%; }
    .pm { display: grid; grid-template-columns: minmax(0, 1fr) 320px; height: 100%; background: var(--dd-bg); }
    .pm__plan { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 8px; gap: 8px; }
    .pm__plan app-plant-plan { flex: 1 1 0; min-height: 0; }
    .pm__bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 0.8rem; color: var(--dd-ink); }
    .pm__bar select { margin-left: 6px; border: 1px solid var(--dd-line); border-radius: 4px; padding: 2px 4px; max-width: 280px; }
    .spacer { flex: 1 1 auto; }
    .sm { line-height: 28px; font-size: 0.78rem; } .hint { color: var(--dd-primary); font-weight: 600; } .pm__bar a { color: var(--dd-primary); cursor: pointer; }
    .seg { display: inline-flex; align-items: center; gap: 2px; }
    .seg__label { color: var(--dd-ink-2); margin-right: 4px; }
    .seg button { border: 1px solid var(--dd-line); background: var(--dd-surface); padding: 2px 9px; font-size: 0.78rem; color: var(--dd-ink-2); cursor: pointer; font-family: inherit; }
    .seg button:first-of-type { border-radius: 12px 0 0 12px; } .seg button:last-of-type { border-radius: 0 12px 12px 0; }
    .seg button.on { border-color: var(--dd-primary); color: var(--dd-primary); background: var(--dd-bg); font-weight: 600; }
    .seg .n { color: var(--dd-ink-2); font-weight: 400; margin-left: 2px; }
    .lg { display: inline-flex; align-items: center; gap: 4px; } .lg i, .f i { width: 10px; height: 10px; border-radius: 2px; display: inline-block; flex: none; }
    .pm__side { background: var(--dd-surface); border-left: 1px solid var(--dd-line); overflow: auto; padding: 12px; min-height: 0; }   /* scrolls within the map's height */
    .pm__side h3 { font-size: 1rem; margin: 4px 0; } .pm__side h4 { font-size: 0.82rem; margin: 14px 0 4px; color: var(--dd-ink-2); }
    .f { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; border: none; background: none; padding: 6px 4px;
         border-bottom: 1px solid var(--dd-line); font-size: 0.82rem; color: var(--dd-ink); cursor: pointer; text-decoration: none; }
    .f span { flex: 1 1 auto; min-width: 0; } .f mat-icon { color: var(--dd-ink-3); font-size: 18px; width: 18px; height: 18px; }
    .f.h { cursor: default; } .f:hover:not(.h) { background: var(--dd-primary-soft); }
    .muted { color: var(--dd-ink-2); font-size: 0.78rem; } .pad { padding: 16px; }
    .off { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; background: var(--dd-watch-soft); border: 1px solid #f3d58a; border-radius: 6px;
           padding: 8px 10px; margin: 6px 0 10px; font-size: 0.8rem; color: var(--dd-watch); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class PlantMapComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('plan') plan: PlantPlanComponent;
  layout: any = null;
  file: PlantLayoutFile = null;
  checked = false;
  projectId: string;
  dataSets: { path: string, name: string, count: number }[] = [];
  dataSet = '';
  backdrop: PlanBackdrop[] = [];
  marks = new Map<number, string>();
  modules: ModuleFindings[] = [];
  /** Every module with findings in this inspection, whichever colouring is chosen (the card shows all of them). */
  allModules: ModuleFindings[] = [];
  selected: ModuleFindings = null;
  private project: any = null;

  /** The chosen module's findings in this inspection, each defect's other views too (drawn on their images). */
  selectedViews: any[] = [];
  /** This inspection's images placed on the layout. */
  placed: any[] = [];
  /** The plant's structure (module names in the customer's columns), when built for this layout version. */
  structure: PlantStructure = null;
  private structureKey = '';
  /** A finding whose module to open (?finding=, from Review). */
  private wantedFinding: string = null;
  /** A module to open by its name (?module=, from the asset's tags). */
  private wantedModule: string = null;
  readonly thermalOf = (im: any) => im.camera === 'thermal' || (!im.camera && (!!im.thermal?.mapPath || this.folders.get(im.folderPath)?.dataType === 'thermal'));
  readonly projectNameFn = (id: string) => this.projectName(id);
  history: any[] = [];
  legend: { label: string, colour: string, count: number }[] = [];
  /** Which findings colour the modules (kept per browser): all, one method's, or only modules with both. */
  colourBy: ColourBy = (() => { try { return (localStorage.getItem('plantMap.colourBy') as ColourBy) || 'all'; } catch { return 'all'; } })();
  readonly colourModes: { key: ColourBy, label: string, title: string }[] = [
    { key: 'all', label: 'All', title: 'Each module by its worst finding, thermal or visual' },
    { key: 'thermal', label: 'Thermal', title: 'Each module by its worst thermal finding' },
    { key: 'visual', label: 'Visual', title: 'Each module by its worst visual finding' },
    { key: 'both', label: 'Both', title: 'Only modules with thermal and visual findings (a hot module that also looks damaged, soiled or shaded), by the worst' }];
  /** How many modules each choice shows. */
  modeCounts: Record<string, number> = {};
  offPanels = 0;
  removable = 0;
  removing = false;
  canEdit = false;
  unplaced = 0;
  loadingImages = false; loaded = 0; wanted = 0;
  moving = false;
  move: { dx: number, dy: number, turn: number } = null;
  private folders = new Map<string, any>();
  private images: any[] = [];
  private findings: any[] = [];
  private byPlace = new Map<string, number>();
  private destroy$ = new Subject<void>();
  private imgCache = new Map<string, HTMLImageElement>();

  constructor(private route: ActivatedRoute, private backend: BackendService, public org: OrgContextService,
              private toastr: ToastrService, private tasks: TasksService,
              private host: ElementRef, private ui: UiService) { }

  ngOnInit(): void {
    this.projectId = this.route.parent?.snapshot.paramMap.get('projectId');
    this.wantedFinding = this.route.snapshot.queryParamMap.get('finding');
    this.wantedModule = this.route.snapshot.queryParamMap.get('module');
    const project$ = this.backend.getProjectById(this.projectId).pipe(filter(Boolean), takeUntil(this.destroy$));
    project$.subscribe((p: any) => {
      this.project = p;
      const me = p.people?.[this.backend.getCurrentUser()?.uid];
      this.canEdit = !!(me && ['owner', 'editor', 'project manager'].includes(me.role) && !me.readonly);
    });
    const asset$ = project$.pipe(map((p: any) => p.assetId || ''), distinctUntilChanged());
    asset$.pipe(switchMap(a => a ? this.backend.getPlantLayouts$(a) : of([])), takeUntil(this.destroy$)).subscribe(list => {
      this.checked = true;
      const cur = list.find(l => l.layoutPath && l.status !== 'replaced') || null;
      if (cur?.layoutPath !== this.layout?.layoutPath) {
        this.file = null;
        if (cur) { this.backend.getPlantLayoutFile(cur.layoutPath).then(f => { if (this.layout?.layoutPath === cur.layoutPath) { this.file = f; this.indexPlaces(); this.build(); this.loadBackdrop(); } }); }
      }
      // its structure (built again into the same file: the build's time says it changed)
      const sKey = cur?.structure?.path ? `${cur.structure.path}@${cur.structure.at?.seconds || ''}` : '';
      if (sKey !== this.structureKey) {
        this.structureKey = sKey; this.structure = null;
        if (sKey) { this.backend.getPlantLayoutFile(cur.structure.path).then(s => { if (this.structureKey === sKey) { this.structure = s; } }).catch(() => null); }
      }
      this.layout = cur;
      this.listDataSets();            // the images can arrive before the layout: their data sets are counted again
    });
    asset$.pipe(switchMap(a => a ? this.backend.getAssetFindings(a) : of([])), takeUntil(this.destroy$)).subscribe(list => { this.findings = list || []; this.build(); });
    this.backend.watchInspectionImages$(this.projectId).pipe(takeUntil(this.destroy$))
      .subscribe((ims: any[]) => {
        this.images = ims.filter(i => !i.deleted);
        this.listDataSets();
        this.build();
      });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  ngAfterViewInit(): void { setTimeout(() => this.fitHeight()); }

  /** Fill the window from where the map starts down (the page above gives no fixed height: 100 % would grow with
   *  the list of modules, and the plan be drawn out of view), so a long list scrolls beside the plan. */
  @HostListener('window:resize')
  fitHeight(): void {
    const el = this.host.nativeElement as HTMLElement;
    const top = el.getBoundingClientRect().top + window.scrollY;
    el.style.height = `${Math.max(420, window.innerHeight - top)}px`;
  }

  /** In how many images a defect was seen: its grouped views, or the images the module scan judged it in. */
  seenIn(f: any): number { return Math.max(f.views || 1, f.thermal?.pv?.views?.seen || 1); }

  get selectedIndex(): number { return this.selected ? this.selected.index : -1; }

  cond(f: any) { return conditionOfFinding(f); }

  /** An earlier inspection's name: from those the app has loaded for the user (a query of all the asset's inspections
   *  is refused when some can't be read, e.g. deleted ones of other teams). */
  projectName(id: string): string { return this.ui.allProjects.find(p => p.id === id)?.name || 'Another inspection'; }

  placeOf(i: number): string {
    const m = this.file.modules[i], row = this.file.rows?.[m[1]];
    const s = m[5] != null && m[5] >= 0 ? this.file.strings?.[m[5]] : null;
    const station = row ? this.file.stations?.[row[1]]?.name : null;
    return [station ? `Station ${station}` : null, row ? `row ${row[0]}` : null, s ? `string ${s}` : null].filter(Boolean).join(' · ');
  }

  chooseDataSet(path: string): void { this.dataSet = path; this.loadBackdrop(); }
  byPath(_: number, d: { path: string }): string { return d.path; }

  /** The data sets with images placed on the layout in use, for the images under the plan. */
  private listDataSets(): void {
    const sets = new Map<string, number>();
    this.placedImages().forEach(i => sets.set(i.folderPath || '', (sets.get(i.folderPath || '') || 0) + 1));
    this.backend.watchDataSets$(this.projectId).pipe(take(1)).toPromise().then(list => {
      list.forEach((d: any) => this.folders.set(d.path, d));
      const names = new Map(list.map((d: any) => [d.path, d.name || 'Data set']));
      this.dataSets = Array.from(sets.entries()).map(([path, count]) => ({ path, name: names.get(path) || 'Images', count })).sort((a, b) => b.count - a.count);
      if (!this.dataSet && this.dataSets.length) { this.dataSet = this.dataSets[0].path; }
      if (!this.moving) { this.loadBackdrop(); }       // placed again: the images where they are now (loaded ones are kept)
    });
  }

  private placedImages(): any[] {
    return this.images.filter(i => i.layout && i.layout.method !== 'none' && this.layout && i.layout.layoutId === this.layout.id);
  }

  /** Modules by their place (layout metres from the drawing's origin, as findings record it). */
  private indexPlaces(): void {
    this.byPlace.clear();
    const o = this.file.origin;
    this.file.modules.forEach((m, i) => this.byPlace.set(placeKey(m[3] + o[0], m[4] + o[1]), i));
  }

  private moduleIndex(f: any): number {
    const m = f.module;
    return m && !m.outside && m.x != null ? this.byPlace.get(placeKey(m.x, m.y)) ?? -1 : -1;
  }

  /** The modules with findings in this inspection, worst first, and their colours on the plan. */
  private build(): void {
    if (!this.file) { return; }
    // one defect seen in several overlapping images counts once (its other views have duplicateOf)
    const mine = this.findings.filter(f => f.projectId === this.projectId && !f.deleted && !f.duplicateOf);
    const by = new Map<number, any[]>();
    this.offPanels = mine.filter(f => f.module?.outside).length;
    this.removable = mine.filter(f => f.module?.outside && f.origin === 'thermal-scan' && f.aiStatus !== 'accepted'
                                      && (f.reviewStatus || 'unreviewed') === 'unreviewed' && (Number(f.rev) || 0) <= 1).length;
    this.unplaced = mine.filter(f => !f.module).length;
    for (const f of mine) {
      const i = this.moduleIndex(f);
      if (i >= 0) { (by.get(i) || by.set(i, []).get(i)).push(f); }
    }
    const rank = (f: any) => conditionOfFinding(f).rank * 100 + (Number(f.severity) || 0);
    this.allModules = Array.from(by.entries()).map(([index, fs]) => {
      fs.sort((a, b) => rank(b) - rank(a));
      return { index, id: this.file.modules[index][0], worst: fs[0], findings: fs };
    });
    // by the chosen findings: a module shows by the worst of them (its card keeps all its findings)
    const thermal = (f: any) => f.method === 'thermal' || f.kind === 'thermal' || f.origin === 'thermal-scan';
    const of: Record<ColourBy, (m: ModuleFindings) => any[]> = {
      all: m => m.findings, thermal: m => m.findings.filter(thermal), visual: m => m.findings.filter(f => !thermal(f)),
      both: m => m.findings.some(thermal) && m.findings.some(f => !thermal(f)) ? m.findings : [] };
    this.modeCounts = {};
    (Object.keys(of) as ColourBy[]).forEach(k => this.modeCounts[k] = this.allModules.filter(m => of[k](m).length).length);
    this.modules = this.allModules.map(m => ({ m, fs: of[this.colourBy](m) })).filter(x => x.fs.length)
      .map(x => ({ ...x.m, worst: x.fs[0] }))
      .sort((a, b) => rank(b.worst) - rank(a.worst) || a.id.localeCompare(b.id));
    this.marks = new Map(this.modules.map(m => [m.index, conditionOfFinding(m.worst).colour]));
    const counts = new Map<string, number>();
    this.modules.forEach(m => { const k = conditionOfFinding(m.worst).key; counts.set(k, (counts.get(k) || 0) + 1); });
    this.legend = (['severe', 'moderate', 'minor', 'none', 'unknown'] as const).filter(k => counts.get(k))
      .map(k => ({ label: CONDITIONS[k].label, colour: CONDITIONS[k].colour, count: counts.get(k) }));
    this.placed = this.placedImages();
    if (this.wantedModule) {                           // opened for a module by its name (the asset's tag tree)
      const i = this.file.modules.findIndex(m => m[0] === this.wantedModule);
      this.wantedModule = null;
      if (i >= 0) { this.pick(i, true); return; }
    }
    if (this.wantedFinding) {                          // opened for a finding's module (Review's module card link)
      const f = this.findings.find(x => x.id === this.wantedFinding), i = f ? this.moduleIndex(f) : -1;
      if (i >= 0) { this.wantedFinding = null; this.pick(i, true); return; }
    }
    if (this.selected) { this.pick(this.selected.index); }
  }

  /**
   * The inspection's findings in an Excel file, one line per defect (its other views counted, not listed): the
   * customer's columns A–G first (PDT/PT, BJ, string, tracker, table from the drive, module on its table, row), the
   * plant's numbering rule at the top; then what was found. Findings not on a module on a sheet of their own.
   */
  exportExcel(): void {
    const thermal = (f: any) => f.method === 'thermal' || f.kind === 'thermal' || f.origin === 'thermal-scan';
    const names = (f: any, i: number) => f.module?.names || (this.structure && this.structure.modules.length === this.file.modules.length
      ? moduleNames(this.structure, this.file, i) : {});
    const image = (id: string) => this.images.find(im => im.id === id);
    const detail = (f: any) => {
      const pv = f.thermal?.pv, dt = f.thermal?.deltaT, mx = f.thermal?.max;
      return [f.defectClass || '', thermal(f) ? 'Thermal' : 'Visual', f.severityLabel || conditionOfFinding(f).label,
              dt != null ? Math.round(Number(dt) * 10) / 10 : '', mx != null ? Math.round(Number(mx) * 10) / 10 : '',
              pv?.patternText || f.visual?.patternText || '', this.seenIn(f), ({ unreviewed: 'Not reviewed', reviewed: 'Reviewed', checked: 'Checked' } as any)[f.reviewStatus || 'unreviewed'] || f.reviewStatus,
              f.note || '', image(f.imageId)?.fileName || '', f.inspectionDate || this.project?.inspectionDate || ''];
    };
    const DETAIL = ['Module (drawing)', 'Defect', 'Method', 'Level', 'ΔT (K)', 'T max (°C)', 'What was found', 'Seen in images', 'Review', 'Note', 'Image', 'Date',
                    'One defect with'];
    const rows: any[][] = [];
    for (const m of this.allModules) {
      // findings linked as one defect (a hot spot and the visual anomaly on it): one line, under the worst (listed first)
      const done = new Set<string>();
      for (const f of m.findings) {
        const g = f.together?.id;
        if (g && done.has(g)) { continue; }
        if (g) { done.add(g); }
        const with_ = g ? m.findings.filter(x => x !== f && x.together?.id === g)
          .map(x => `${x.defectClass} · ${x.severityLabel || conditionOfFinding(x).label} (${thermal(x) ? 'thermal' : 'visual'}${x.visual?.patternText || x.thermal?.pv?.patternText ? ': ' + (x.visual?.patternText || x.thermal.pv.patternText) : ''})`).join('; ') : '';
        const n = names(f, m.index);
        rows.push([n.A || '', n.B || '', n.C || '', n.D || '', n.E || '', n.F || '', n.G || '', m.id, ...detail(f), with_]);
      }
    }
    // by PDT, BJ, string, tracker, table from the drive, then the drawing's module (its table and place on it)
    const key = (r: any[]) => [0, 1, 2, 3, 4, 7].map(i => String(r[i])).join('\u0001');
    rows.sort((a, b) => key(a).localeCompare(key(b), undefined, { numeric: true }));
    const rule = this.structure?.rule || 'No numbering rule set for this plant (its plant layout page, Names for reports and tags).';
    const head = [[`${this.project?.name || 'Inspection'}${this.project?.inspectionDate ? ' · ' + this.project.inspectionDate : ''}`],
                  [`Plant layout: ${this.layout?.fileName || ''} (version ${this.layout?.version || 1})`],
                  [`Numbering: ${rule}`], [],
                  ['A · PDT/PT', 'B · BJ', 'C · String', 'D · Tracker', 'E · Table', 'F · Module', 'G · Row', ...DETAIL]];
    const ws = XLSX.utils.aoa_to_sheet([...head, ...rows]);
    ws['!cols'] = [10, 8, 8, 10, 8, 8, 6, 18, 22, 9, 14, 8, 10, 34, 8, 12, 30, 30, 11, 40].map(w => ({ wch: w }));
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: head.length - 1, c: 0 }, e: { r: head.length - 1 + rows.length, c: 7 + DETAIL.length - 1 } }) };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Findings by module');
    const off = this.findings.filter(f => f.projectId === this.projectId && !f.deleted && !f.duplicateOf && this.moduleIndex(f) < 0);
    if (off.length) {
      const where = (f: any) => !f.module ? 'Image not placed on the layout' : f.module.component ? `Equipment: ${f.module.component}` : 'Off the panels';
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Where', ...DETAIL.slice(1, -1)], ...off.map(f => [where(f), ...detail(f)])]), 'Not on a module');
    }
    const safe = (s: string) => String(s || 'inspection').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-');
    XLSX.writeFile(wb, `${safe(this.project?.name)}-findings-by-module.xlsx`);
  }

  /** A module's defects: its findings, those linked as one defect (by different methods) counted once. */
  defectsOf(m: ModuleFindings): number {
    const groups = new Set<string>();
    return m.findings.filter(f => !f.together?.id || (!groups.has(f.together.id) && !!groups.add(f.together.id))).length;
  }

  setColourBy(k: ColourBy): void {
    this.colourBy = k;
    try { localStorage.setItem('plantMap.colourBy', k); } catch { }
    this.build();
  }

  get listTitle(): string {
    const f = this.org.terms.finding.plural.toLowerCase();
    return ({ all: `Modules with ${f}`, thermal: `Modules with thermal ${f}`, visual: `Modules with visual ${f}`,
              both: `Modules with thermal and visual ${f}` } as Record<ColourBy, string>)[this.colourBy];
  }

  /** The chosen data set's move by hand so far, in words. */
  get adjustText(): string {
    const a = this.folders.get(this.dataSet)?.placement?.adjust;
    if (!a || !(a.dx || a.dy || a.turn)) { return ''; }
    return `Moved by hand ${Math.hypot(a.dx, a.dy).toFixed(1)} m${a.turn ? `, turned ${Math.abs(a.turn).toFixed(2)}°` : ''}.`;
  }

  startMove(): void { this.moving = true; this.move = { dx: 0, dy: 0, turn: 0 }; this.selected = null; }

  dragged(d: { dx: number, dy: number }): void { this.move = { ...this.move, dx: this.move.dx + d.dx, dy: this.move.dy + d.dy }; }

  turn(deg: number): void { this.move = { ...this.move, turn: this.move.turn - deg }; }    // anticlockwise on screen: heading down

  /** Place the data set again from where it was moved to (on the server, followed as background work). */
  saveMove(): void {
    const m = this.move, path = this.dataSet;
    this.moving = false;
    const name = this.dataSets.find(d => d.path === path)?.name || 'the data set';
    const task = this.tasks.start({ title: `Placing ${name} again`, detail: 'From where it was moved', inBrowser: false,
                                    link: ['/dashboard/projects', this.projectId, 'plant-map'], meta: { kind: 'placement', projectId: this.projectId, path } });
    task.follow('data-set-placement', path);
    this.backend.plant.adjustDataSet(this.projectId, path, { dx: m.dx, dy: m.dy, turn: m.turn })
      .then(r => { task.done(placementText(r.summary)); this.refreshFolders(); })
      .catch(e => stillWorking(e) ? null : task.fail(e?.message || 'The images could not be placed'))
      .finally(() => this.move = null);
  }

  resetMove(): void {
    const path = this.dataSet;
    const task = this.tasks.start({ title: 'Undoing the move', detail: 'Placing the images from their GPS again', inBrowser: false,
                                    link: ['/dashboard/projects', this.projectId, 'plant-map'], meta: { kind: 'placement', projectId: this.projectId, path } });
    task.follow('data-set-placement', path);
    this.backend.plant.adjustDataSet(this.projectId, path, { reset: true })
      .then(r => { task.done(placementText(r.summary)); this.refreshFolders(); })
      .catch(e => stillWorking(e) ? null : task.fail(e?.message || 'The images could not be placed'));
  }

  private refreshFolders(): void {
    this.backend.watchDataSets$(this.projectId).pipe(take(1)).toPromise().then(list => list.forEach((d: any) => this.folders.set(d.path, d)));
  }

  removeOff(): void {
    if (!confirm(`Remove ${this.removable} unconfirmed scan findings that are off the panels? Findings people marked, confirmed or reviewed stay.`)) { return; }
    this.removing = true;
    this.backend.defects.removeOffPanel(this.projectId)
      .then(r => this.toastr.success('', `${r.removed} removed`))
      .catch(e => this.toastr.error('', e?.message || 'Could not remove them'))
      .finally(() => this.removing = false);
  }

  pick(i: number, focus = false): void {
    if (i == null || i < 0) { this.selected = null; return; }
    this.selected = this.allModules.find(m => m.index === i) || { index: i, id: this.file.modules[i][0], worst: null, findings: [] };
    this.selectedViews = this.findings.filter(f => f.projectId === this.projectId && !f.deleted && this.moduleIndex(f) === i);
    this.history = this.findings.filter(f => f.projectId !== this.projectId && !f.deleted && !f.duplicateOf && this.moduleIndex(f) === i)
      .sort((a, b) => String(b.inspectionDate || '').localeCompare(String(a.inspectionDate || '')));
    if (focus) { setTimeout(() => this.plan?.focus(i)); }
  }

  /** The chosen data set's placed images, loaded (medium copies; thumbnails for large sets) and drawn under the plan. */
  loadBackdrop(): void {
    const list = this.placedImages().filter(i => (i.folderPath || '') === this.dataSet);
    if (!this.dataSet || !this.file) { this.backdrop = []; return; }
    const big = list.length > 250;
    this.wanted = list.length; this.loaded = 0; this.loadingImages = list.length > 0;
    const shown: PlanBackdrop[] = [];
    const want = this.dataSet;
    let pending: any = null;
    const flush = () => { pending = null; if (this.dataSet === want) { this.backdrop = [...shown]; } };
    for (const im of list) {
      const url = (big ? im.thumbFileUrl : im.mediumFileUrl) || im.mediumFileUrl || im.thumbFileUrl || im.fileUrl;
      if (!url) { this.loaded++; continue; }
      const done = (img: HTMLImageElement) => {
        this.loaded++;
        if (img) { shown.push({ pose: im.layout as ImagePlacement, img }); }
        if (this.loaded >= this.wanted) { this.loadingImages = false; flush(); } else if (!pending) { pending = setTimeout(flush, 300); }
      };
      const cached = this.imgCache.get(url);
      if (cached) { done(cached); continue; }
      const img = new Image();
      img.onload = () => { this.imgCache.set(url, img); done(img); };
      img.onerror = () => done(null);
      img.src = url;
    }
  }
}

function placeKey(x: number, y: number): string { return `${Math.round(x * 20)},${Math.round(y * 20)}`; }
