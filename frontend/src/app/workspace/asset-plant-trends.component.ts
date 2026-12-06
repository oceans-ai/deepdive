import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, HostListener, Input, OnDestroy, OnInit, ViewChild, AfterViewInit } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { of, Subject } from 'rxjs';
import { distinctUntilChanged, map, switchMap, takeUntil } from 'rxjs/operators';
import { conditionOfFinding, inkOn } from '../models/condition';
import { PlantLayoutFile, PlantStructure } from '../models/plant-layout';
import { childGroups, groupTrend, GroupTrend, Level, levelsOf, ModuleTrend, moduleTrends } from '../models/plant-trends';
import { allowedIds, Projection, projectionText, projectLevel, projectMeasurement, ProjectionAccess } from '../models/projection';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { PlanGroup, PlantPlanComponent } from './plant-plan.component';

/**
 * The asset's plant trends (its Plant trends tab; the timeline plan, B3b): its plant layout with each module coloured by
 * how it changes across all the asset's inspections (models/plant-trends.ts), the plant's parts one level down as boxes
 * by their share getting worse (PDT, BJ, string from its naming structure), recurring faults ringed and modules past
 * their limit outlined in red; the trend card for the part chosen, and for a module its trend and its findings in each
 * inspection, each opening that inspection's plant map at the module.
 */
@Component({
  selector: 'app-asset-plant-trends',
  template: `
    @if (layout) {
      <div class="apt" data-part="plant-trends">
        <div class="apt__plan">
          <div class="apt__bar" data-part="trend-legend">
            <span class="lg">Improving
              <span class="ramp"><i style="background: var(--dd-trend-b3)"></i><i style="background: var(--dd-trend-b2)"></i><i style="background: var(--dd-trend-b1)"></i><i style="background: var(--dd-trend-mid)"></i><i style="background: var(--dd-trend-w1)"></i><i style="background: var(--dd-trend-w2)"></i><i style="background: var(--dd-trend-w3)"></i></span>
              Getting worse</span>
            <span class="lg"><i class="lim"></i> past its limit</span><span class="lg">○ recurring</span><span class="lg">3↑ modules getting worse</span>
            <span class="spacer"></span>
            <span class="muted">{{ inspectionCount }} {{ inspectionCount === 1 ? org.terms.inspection.singular.toLowerCase() : org.terms.inspection.plural.toLowerCase() }} with {{ org.terms.finding.plural.toLowerCase() }} on the plant</span>
          </div>
          @if (file) {
            <app-plant-plan #plan [file]="file" [showFootprints]="false" [marks]="trendMarks" [groups]="planGroups" [rings]="planRings" [alerts]="planAlerts"
              [selected]="selected ?? -1" (picked)="pickModule($event.module)" (groupPicked)="openGroup($event)"></app-plant-plan>
          } @else {
            <p class="muted pad">Loading the layout…</p>
          }
        </div>
        <aside class="apt__side">
          @if (selected === null) {
            <nav class="crumbs" aria-label="Where in the plant" data-part="crumbs" [hidden]="path.length < 2">
              @for (c of path; track $index; let i = $index; let lastOne = $last) {
                @if (lastOne) { <b>{{ c.name }}</b> } @else { <button type="button" (click)="crumb(i)">{{ c.name }}</button><span class="sep">›</span> }
              }
            </nav>
            <app-plant-trend-card [group]="focusTrend" [title]="path[path.length - 1]?.name" [children]="focusChildren" [modules]="focusModules" [limit]="dtLimit"
              [projection]="groupProjection"
              [inspectionWord]="org.terms.inspection.singular.toLowerCase()" [findingWord]="org.terms.finding.plural.toLowerCase()"
              (openGroup)="openGroup($event)" (openModule)="pickModule($event, true)"></app-plant-trend-card>
          } @else {
            <button mat-button (click)="selected = null"><mat-icon>arrow_back</mat-icon> Back to {{ path[path.length - 1]?.name || 'the plant' }}</button>
            <h3 class="mod" data-part="module-name">{{ file?.modules[selected]?.[0] }}</h3>
            @if (trends.get(selected); as t) {
              <app-plant-trend-card [module]="t" [limit]="dtLimit" [inspectionWord]="org.terms.inspection.singular.toLowerCase()"
                [projection]="moduleProjection"></app-plant-trend-card>
            } @else {
              <p class="muted">No {{ org.terms.finding.plural.toLowerCase() }} on this module in any {{ org.terms.inspection.singular.toLowerCase() }}.</p>
            }
            <!-- the module's measurements over time, with their limits, and its defects' histories -->
            <app-asset-trends [assetId]="assetId" [findings]="findings" [inspections]="inspectionsSeen" [compact]="true"
                              [subjectFindings]="moduleFindings" [subjectName]="file?.modules[selected]?.[0]"></app-asset-trends>
            @if (moduleFindings.length) {
              <h4>{{ org.terms.finding.plural }}, {{ org.terms.inspection.singular.toLowerCase() }} by {{ org.terms.inspection.singular.toLowerCase() }}</h4>
              <div class="list" data-part="module-findings">
                @for (f of moduleFindings; track f.id) {
                  <a [routerLink]="['/dashboard/projects', f.projectId, 'plant-map']" [queryParams]="{ module: file.modules[selected][0] }" [attr.data-project]="f.projectId">
                    <span class="date">{{ f.inspectionDate || '—' }}</span>
                    <span class="chip" [style.background]="sev(f).colour" [style.color]="ink(sev(f).colour)">{{ f.severityLabel || sev(f).label }}</span>
                    <span class="nm">{{ f.defectClass }}@if (dt(f) !== null) { <span class="muted"> · ΔT {{ dt(f) }} K</span> }</span>
                    <mat-icon>chevron_right</mat-icon>
                  </a>
                }
              </div>
            }
          }
        </aside>
      </div>
    } @else {
      <p class="muted pad">{{ checked ? 'This asset has no confirmed plant layout: add one under Models & drawings.' : 'Loading…' }}</p>
    }
  `,
  styles: [`
    :host { display: block; }
    .apt { display: grid; grid-template-columns: minmax(0, 1fr) 360px; height: 100%; background: var(--dd-bg); border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; }
    @media (max-width: 900px) { .apt { grid-template-columns: 1fr; height: auto; } .apt__plan app-plant-plan { min-height: 420px; } }
    .apt__plan { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 8px; gap: 8px; }
    .apt__plan app-plant-plan { flex: 1 1 0; min-height: 0; }
    .apt__bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: .78rem; color: var(--dd-ink-2); }
    .lg { display: inline-flex; align-items: center; gap: 4px; } .ramp { display: inline-flex; } .ramp i { width: 11px; height: 10px; display: inline-block; }
    i.lim { width: 10px; height: 10px; border: 2px solid var(--dd-critical); display: inline-block; border-radius: 2px; }
    .spacer { flex: 1 1 auto; }
    .apt__side { background: var(--dd-surface); border-left: 1px solid var(--dd-line); overflow: auto; padding: 12px; min-height: 0; display: grid; gap: 8px; align-content: start; }
    .crumbs { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; font-size: .8rem; }
    .crumbs button { border: 0; background: none; color: var(--dd-primary); cursor: pointer; padding: 0; font: inherit; } .crumbs .sep { color: var(--dd-ink-3); }
    h3.mod { margin: 0; font-size: 1rem; overflow-wrap: anywhere; } h4 { margin: 6px 0 0; font-size: .8rem; color: var(--dd-ink-2); }
    .list { display: grid; border-top: 1px solid var(--dd-line); }
    .list a { display: grid; grid-template-columns: auto auto 1fr auto; gap: 8px; align-items: center; padding: 7px 2px; border-bottom: 1px solid var(--dd-line);
              color: var(--dd-ink); text-decoration: none; font-size: .82rem; }
    .list a:hover { background: var(--dd-primary-soft); } .list mat-icon { color: var(--dd-ink-3); font-size: 18px; width: 18px; height: 18px; }
    .date { color: var(--dd-ink-2); font-variant-numeric: tabular-nums; font-size: .76rem; }
    .chip { display: inline-block; padding: 1px 7px; border-radius: 9px; font-size: .7rem; font-weight: 600; }
    .nm { min-width: 0; overflow-wrap: anywhere; }
    .muted { color: var(--dd-ink-2); font-size: .78rem; } .pad { padding: 16px; }
  `],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class AssetPlantTrendsComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('plan') plan: PlantPlanComponent;
  layout: any = null;
  file: PlantLayoutFile = null;
  checked = false;
  trends = new Map<number, ModuleTrend>();
  trendMarks = new Map<number, string>();
  planGroups: PlanGroup[] = [];
  planRings: Set<number> = null;
  planAlerts: Set<number> = null;
  /** Where in the plant: the whole plant, then a part of it at each level. */
  path: { name: string, depth: number, key: string | null, indices: number[] }[] = [];
  focusTrend: GroupTrend = null;
  focusChildren: GroupTrend[] = [];
  focusModules: { t: ModuleTrend, name: string }[] = [];
  /** The ΔT past which a module is past its limit (Admin › Measurement limits, or the profile's); none: severe is. */
  dtLimit: number | null = null;
  selected: number | null = null;
  moduleFindings: any[] = [];
  inspectionCount = 0;
  /** The inspections the findings come from (their dates), for the module's measurement trends. */
  inspectionsSeen: { id: string, inspectionDate: string }[] = [];
  /** Projections (B4): each module's, from the inspections the viewer may project from; the part's and the module's lines. */
  private projections = new Map<number, Projection>();
  private access: ProjectionAccess[] | null = null;
  groupProjection = '';
  moduleProjection = '';
  /** Inside another tab (the asset's Timeline): a set height, not the window's. */
  @Input() embedded = false;
  private structure: PlantStructure = null;
  private structureKey = '';
  private levels: Level[] = [];
  findings: any[] = [];
  private byPlace = new Map<string, number>();
  assetId = '';
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, private backend: BackendService, public org: OrgContextService, private ui: UiService,
              private host: ElementRef, private cd: ChangeDetectorRef) { }

  ngOnInit(): void {
    const asset$ = this.route.parent.paramMap.pipe(map(p => p.get('assetId') || ''), distinctUntilChanged(), takeUntil(this.destroy$));
    asset$.subscribe(id => {
      this.assetId = id; this.path = []; this.selected = null; this.dtLimit = null;
      if (id) {
        this.access = null;
        this.backend.platformApi.lifecycle.projectionAccess(id).then(r => { this.access = r.inspections; this.build(); }).catch(() => { this.access = []; this.build(); });
        this.backend.platformApi.lifecycle.limits(id).then(r => {
          const l = r.limits?.deltaT;
          this.dtLimit = l && !l.relativeTo && Number.isFinite(Number(l.limit)) ? Number(l.limit) : null;
          this.build();
        }).catch(() => null);
      }
    });
    asset$.pipe(switchMap(a => a ? this.backend.getPlantLayouts$(a) : of([])), takeUntil(this.destroy$)).subscribe(list => {
      this.checked = true;
      const cur = list.find(l => l.layoutPath && l.status !== 'replaced') || null;
      if (cur?.layoutPath !== this.layout?.layoutPath) {
        this.file = null;
        if (cur) { this.backend.getPlantLayoutFile(cur.layoutPath).then(f => { if (this.layout?.layoutPath === cur.layoutPath) { this.file = f; this.indexPlaces(); this.path = []; this.build(); } }); }
      }
      const sKey = cur?.structure?.path ? `${cur.structure.path}@${cur.structure.at?.seconds || ''}` : '';
      if (sKey !== this.structureKey) {
        this.structureKey = sKey; this.structure = null;
        if (sKey) { this.backend.getPlantLayoutFile(cur.structure.path).then(s => { if (this.structureKey === sKey) { this.structure = s; this.path = []; this.build(); } }).catch(() => null); }
      }
      this.layout = cur;
    });
    asset$.pipe(switchMap(a => a ? this.backend.getAssetFindings(a) : of([])), takeUntil(this.destroy$)).subscribe(list => { this.findings = list || []; this.build(); });
  }

  ngAfterViewInit(): void { setTimeout(() => this.fitHeight()); }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  /** Fill the window from where the tab starts down, so the card scrolls beside the plan. */
  @HostListener('window:resize')
  fitHeight(): void {
    const el = this.host.nativeElement as HTMLElement;
    const top = el.getBoundingClientRect().top + window.scrollY;
    el.style.height = window.innerWidth <= 900 ? '' : this.embedded ? '680px' : `${Math.max(460, window.innerHeight - top)}px`;
  }

  sev(f: any) { return conditionOfFinding(f); }
  ink(c: string): string { return inkOn(c); }
  dt(f: any): number | null { const v = f.thermal?.deltaT ?? f.values?.deltaT; return v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10; }

  private indexPlaces(): void {
    this.byPlace.clear();
    const o = this.file.origin;
    this.file.modules.forEach((m, i) => this.byPlace.set(placeKey(m[3] + o[0], m[4] + o[1]), i));
  }

  private moduleIndex(f: any): number {
    const m = f.module;
    return m && !m.outside && m.x != null ? this.byPlace.get(placeKey(m.x, m.y)) ?? -1 : -1;
  }

  private trendColour(t: ModuleTrend): string {
    const css = getComputedStyle(document.documentElement), v = (k: string) => css.getPropertyValue(k).trim();
    return t.trend === 'worse' ? v(`--dd-trend-w${t.step}`) : t.trend === 'better' ? v(`--dd-trend-b${t.step}`) : v('--dd-trend-mid');
  }
  private netColour(net: number): string {
    const css = getComputedStyle(document.documentElement), a = Math.abs(net);
    if (a < 0.03) { return css.getPropertyValue('--dd-trend-mid').trim(); }
    return css.getPropertyValue(`--dd-trend-${net > 0 ? 'w' : 'b'}${a < 0.12 ? 1 : a < 0.3 ? 2 : 3}`).trim();
  }

  /** The modules' trends, the plant's levels, and what the map and the card show where the view is. */
  private build(): void {
    if (!this.file) { return; }
    const live = this.findings.filter(f => !f.deleted && !f.duplicateOf);
    const seen = new Map<string, string>();
    live.forEach(f => { if (f.inspectionDate && !seen.has(f.projectId)) { seen.set(f.projectId, String(f.inspectionDate).slice(0, 10)); } });
    this.inspectionsSeen = Array.from(seen.entries()).map(([id, inspectionDate]) => ({ id, inspectionDate }));
    this.inspectionCount = new Set(live.filter(f => this.moduleIndex(f) >= 0).map(f => f.projectId)).size;
    this.trends = moduleTrends(this.file, live, f => this.moduleIndex(f), this.dtLimit);
    this.levels = levelsOf(this.file, this.structure);
    if (!this.path.length) { this.path = [{ name: 'Whole plant', depth: -1, key: null, indices: this.file.modules.map((_, i) => i) }]; }
    this.trendMarks = new Map(Array.from(this.trends.values()).map(t => [t.index, this.trendColour(t)]));
    this.planRings = new Set(Array.from(this.trends.values()).filter(t => t.recurring >= 2).map(t => t.index));
    this.planAlerts = new Set(Array.from(this.trends.values()).filter(t => t.pastLimit).map(t => t.index));
    // each module's projection: to the ΔT limit when there is one, else to the next severity level
    const allowed = allowedIds(this.access);
    this.projections = new Map(this.access === null ? [] : Array.from(this.trends.values()).map(t => [t.index,
      this.dtLimit !== null && t.unit === 'K/year'
        ? projectMeasurement(t.points.filter(p => p.dt !== null).map(p => ({ date: p.date, value: p.dt as number, projectId: p.projectId })), 'up', this.dtLimit, null, allowed)
        : projectLevel(t.points.filter(p => p.abnormal).map(p => ({ date: p.date, level: p.rank, projectId: p.projectId })), 3, allowed)] as [number, Projection]));
    this.focusOn();
    if (this.selected !== null) { this.pickModule(this.selected); }
    this.cd.markForCheck();
  }

  /** The part chosen: its roll-up, its parts one level down (boxes on the map), or its modules. */
  private focusOn(): void {
    const at = this.path[this.path.length - 1];
    const depth = at.depth + 1;
    this.focusTrend = groupTrend(at.key || 'plant', at.depth < 0 ? 'Plant' : this.levels[at.depth]?.label || '', at.indices, this.trends, this.dtLimit);
    this.focusChildren = childGroups(this.levels, depth, at.indices, this.trends, this.dtLimit);
    const inSet = new Set(at.indices);
    this.focusModules = depth >= this.levels.length || !this.focusChildren.length
      ? Array.from(this.trends.values()).filter(t => inSet.has(t.index))
          .sort((a, b) => Number(b.pastLimit) - Number(a.pastLimit) || (b.slope ?? -99) - (a.slope ?? -99))
          .slice(0, 200).map(t => ({ t, name: this.file.modules[t.index][0] }))
      : [];
    this.groupProjection = this.partProjection(at.indices);
    // filled while their modules are too many to see one by one (above the last two levels)
    const filled = depth < this.levels.length - 1;
    this.planGroups = this.focusChildren.map(c => ({
      key: c.key, label: c.name, indices: c.indices, fill: filled ? this.netColour(c.net) : null, alert: c.past > 0,
      badge: c.worse || c.past ? `${c.worse}↑${c.past ? ' !' : ''}` : '',
      tip: `${c.level} ${c.name}\n${c.worse} getting worse, ${c.better} improving, ${c.recurring} recurring${c.past ? `, ${c.past} past the limit` : ''}`,
    }));
  }

  /** A part's projection: how many of its modules reach the limit (or severe) within two years at their rates. */
  private partProjection(indices: number[]): string {
    if (this.access === null) { return ''; }
    const ps = indices.map(i => this.projections.get(i)).filter((p): p is Projection => !!p);
    if (!ps.length) { return ''; }
    const what = this.dtLimit !== null ? `the ${this.dtLimit} K limit` : 'severe';
    const soon = ps.filter(p => p.state === 'reaches' && (p.years ?? 99) <= 2 && (p.target === 'limit' || p.target === 'level 3')).length;
    const hidden = ps.filter(p => p.state === 'hidden').length;
    const approvedOnly = ps.some(p => p.approvedOnly);
    const line = soon ? `${soon} more module${soon === 1 ? '' : 's'} reach ${what} within about two years.` : `no module heading for ${what} within two years.`;
    return hidden === ps.length ? 'Projections show once a report with this data is approved.'
      : `${line.charAt(0).toUpperCase()}${line.slice(1)}${approvedOnly ? ' Based on approved reports only.' : ''}`;
  }

  /** A part opened (on the map, or from the card): one level down, the map brought to it. */
  openGroup(key: string): void {
    const c = this.focusChildren.find(x => x.key === key);
    if (!c) { return; }
    const at = this.path[this.path.length - 1];
    this.path = [...this.path, { name: c.name, depth: at.depth + 1, key: c.key, indices: c.indices }];
    this.selected = null;
    this.focusOn();
    setTimeout(() => this.plan?.fitTo(c.indices));
  }

  crumb(i: number): void {
    this.path = this.path.slice(0, i + 1);
    this.selected = null;
    this.focusOn();
    const at = this.path[this.path.length - 1];
    setTimeout(() => { if (at.depth < 0) { this.plan?.fit(); this.plan?.draw(); } else { this.plan?.fitTo(at.indices); } });
  }

  /** A module chosen (on the map, or from the card): its trend and its findings in each inspection. */
  pickModule(i: number, focus = false): void {
    if (i == null || i < 0) { return; }
    this.selected = i;
    const p = this.projections.get(i);
    this.moduleProjection = p ? projectionText(p, 'it').replace('its limit', this.dtLimit !== null ? `the ${this.dtLimit} K limit` : 'its limit')
      .replace('level 3', 'severe') : '';
    this.moduleFindings = this.findings.filter(f => !f.deleted && !f.duplicateOf && this.moduleIndex(f) === i)
      .sort((a, b) => String(b.inspectionDate || '').localeCompare(String(a.inspectionDate || '')));
    if (focus) { setTimeout(() => this.plan?.focus(i)); }
  }
}

function placeKey(x: number, y: number): string { return `${Math.round(x * 20)},${Math.round(y * 20)}`; }
