import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges, SimpleChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { conditionOfFinding, inkOn } from '../models/condition';
import { defectHistories, LimitDef, MeasureDef, Trend, trendsOf, valueOf } from '../models/trends';
import { allowedIds, Projection, projectionText, projectLevel, projectMeasurement, ProjectionAccess } from '../models/projection';

interface Chart { w: number; h: number; line: string; proj: string; dots: { x: number, y: number, tip: string, id: string }[];
                  limitY: number | null; warnY: number | null; labelX: number; labelAnchor: string; yLabels: { y: number, text: string }[]; xLabels: { x: number, text: string, anchor: string }[]; }

const STATE: Record<Trend['state'], { text: string, icon: string }> = {
  'past-limit': { text: 'Past its limit', icon: 'error' }, 'past-warning': { text: 'Past its warning', icon: 'warning' },
  'ok': { text: 'Within its limit', icon: 'check_circle' }, 'no-limit': { text: 'No limit set', icon: 'remove_circle_outline' },
};

/**
 * Trends per tag (the timeline plan, B3; models/trends.ts): each condition measurement at each tag across the
 * inspections that measured it, the rate per year and whether it is getting worse, its limit and warning (the tag's,
 * the organisation's or the profile's: functions/src/limits.ts), and defect histories along same-defect chains. Worked
 * out here from the findings the page already has, so sealed and blind inspections show as they do everywhere else.
 * The asset's editors set a tag's own limit and nominal value.
 */
/** The id a subject that isn't a tag (a solar module) takes in the trends. */
const SUBJECT = '__subject';

@Component({
  selector: 'app-asset-trends',
  template: `
    <div class="tr__head" [hidden]="compact">
      <h3>Trends</h3>
      <span class="note">{{ trends.length ? trends.length + ' measurement' + (trends.length === 1 ? '' : 's') + (tagFilter ? ' at this tag' : ' at tags') : '' }}</span>
    </div>
    @if (!trends.length) {
      <p class="note">{{ compact ? 'No measurements here yet.' : 'Nothing measured yet' + (tagFilter ? ' at this tag' : '') + ': wall thickness, CP potential, ΔT, sizes and other measurements on findings at tags show here, inspection by inspection.' }}</p>
    }
    @if (compact && trends.length) { <h4 class="tr__sub">Measurements</h4> }
    <div class="tr__grid" [class.one]="compact">
      @for (t of shown; track t.tagId + t.key) {
        <article class="tr__card" [attr.data-trend]="t.tagId + ':' + t.key" [attr.data-state]="t.state">
          <header>
            <div class="tr__title">{{ tagName(t.tagId) }}<span>{{ t.def.label }}</span></div>
            <div class="tr__state" [class]="t.state"><mat-icon>{{ stateOf(t).icon }}</mat-icon>{{ stateOf(t).text }}</div>
          </header>
          <div class="tr__nums">
            <span class="tr__latest">{{ fmt(t.points[t.points.length - 1].value, t.def) }}<small>{{ t.def.unit }}</small></span>
            @if (t.ratePerYear !== null) {
              <span class="tr__rate" [class.bad]="t.worsening" data-part="rate">
                <mat-icon>{{ t.ratePerYear > 0 ? 'trending_up' : t.ratePerYear < 0 ? 'trending_down' : 'trending_flat' }}</mat-icon>
                {{ t.ratePerYear > 0 ? '+' : '' }}{{ fmt(t.ratePerYear, t.def, 1) }} {{ t.def.unit }}/year{{ t.worsening ? ', getting worse' : t.worsening === false ? ', getting better' : '' }}
              </span>
            } @else {
              <span class="tr__rate">one inspection so far</span>
            }
          </div>
          @if (projections.get(t); as p) {
            @if (projectionText(p)) {
              <div class="tr__proj" [class.soon]="p.state === 'reaches' && (p.years ?? 99) <= 2" [class.past]="p.state === 'past'" data-part="projection">
                <mat-icon>{{ p.state === 'hidden' ? 'lock' : 'schedule' }}</mat-icon><span>{{ projectionText(p) }}</span>
              </div>
            }
          }
          @if (charts.get(t); as c) {
            <svg [attr.viewBox]="'0 0 ' + c.w + ' ' + c.h" [attr.width]="c.w" [attr.height]="c.h" role="img" [attr.aria-label]="t.def.label + ' at ' + tagName(t.tagId)">
              @for (l of c.yLabels; track l.y) { <line class="grid" x1="34" [attr.x2]="c.w - 4" [attr.y1]="l.y" [attr.y2]="l.y"></line>
                <text class="ax" x="30" [attr.y]="l.y + 3" text-anchor="end">{{ l.text }}</text> }
              @for (l of c.xLabels; track l.x) { <text class="ax" [attr.x]="l.x" [attr.y]="c.h - 2" [attr.text-anchor]="l.anchor">{{ l.text }}</text> }
              @if (c.warnY !== null) { <line class="warn" x1="34" [attr.x2]="c.w - 4" [attr.y1]="c.warnY" [attr.y2]="c.warnY"></line> }
              @if (c.limitY !== null) {
                <line class="limit" x1="34" [attr.x2]="c.w - 4" [attr.y1]="c.limitY" [attr.y2]="c.limitY"></line>
                <text class="limit-label" [attr.x]="c.labelX" [attr.y]="c.limitY - 4" [attr.text-anchor]="c.labelAnchor">limit {{ fmt(t.limit!.value, t.def) }}</text>
              }
              @if (c.line) { <path class="line" [attr.d]="c.line"></path> }
              @if (c.proj) { <path class="proj" [attr.d]="c.proj"><title>At this rate</title></path> }
              @for (d of c.dots; track d.id) {
                <circle class="dot" [attr.cx]="d.x" [attr.cy]="d.y" r="4" tabindex="0" [attr.aria-label]="d.tip"><title>{{ d.tip }}</title></circle>
              }
            </svg>
          }
          <footer>
            <span class="note" [title]="t.limit?.basis || ''">{{ t.limit ? 'Limit from ' + t.limit.from + (t.limit.draft ? ' (draft)' : '') + (t.limit.warn !== null ? ', warning at ' + fmt(t.limit.warn, t.def) : '') : '' }}</span>
            @if (canEdit && editing !== t && t.tagId !== subjectKey) { <button mat-button (click)="edit(t)" data-act="set-limit">Set this tag's limit</button> }
          </footer>
          @if (editing === t) {
            <form class="tr__edit" (ngSubmit)="save(t)" data-part="limit-form">
              <label>Limit<input type="number" step="any" name="limit" [(ngModel)]="form.limit" data-field="limit"></label>
              <label>Warning<input type="number" step="any" name="warn" [(ngModel)]="form.warn" data-field="warn"></label>
              @if (relative(t)) { <label>Nominal<input type="number" step="any" name="nominal" [(ngModel)]="form.nominal" data-field="nominal"></label> }
              <div class="tr__edit-acts">
                <button mat-flat-button color="primary" type="submit" [disabled]="busy" data-act="save-limit">Save</button>
                @if (hasOwn(t)) { <button mat-button type="button" (click)="clear(t)" [disabled]="busy">Use the {{ classFrom(t) }}'s</button> }
                <button mat-button type="button" (click)="editing = null">Cancel</button>
              </div>
            </form>
          }
        </article>
      }
    </div>
    @if (trends.length > shown.length) {
      <button mat-button (click)="all = true" data-act="all-trends">Show all {{ trends.length }}</button>
    }

    @if (histories.length) {
      <h3 class="mt">Defect histories</h3>
      <p class="note">The same defect across {{ 'inspections' }}, as linked in Compare.</p>
      <table class="tr__hist" data-part="histories">
        <thead><tr><th>Defect</th><th>Tag</th><th>Visit by visit</th><th>At this rate</th></tr></thead>
        <tbody>
          @for (h of histories; track h.defectId) {
            <tr [attr.data-defect]="h.defectId">
              <td>{{ h.steps[h.steps.length - 1].f.defectClass }}</td>
              <td>{{ tagNames(h.steps[h.steps.length - 1].f) }}</td>
              <td class="steps">
                @for (s of h.steps; track s.f.id; let i = $index) {
                  @if (i) { <mat-icon class="arrow">arrow_forward</mat-icon> }
                  <span class="step">
                    <span class="date">{{ s.date }}</span>
                    <span class="chip" [style.background]="sev(s.f).colour" [style.color]="ink(sev(s.f).colour)">{{ s.f.severityLabel || sev(s.f).label }}</span>
                    @if (size(s.f); as z) { <span class="size">{{ z }}</span> }
                  </span>
                }
              </td>
              <td class="hp" data-part="level-projection">{{ levelText(h) }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: [`
    :host { display: block; }
    .tr__head { display: flex; align-items: baseline; gap: 10px; }
    h3 { font-size: 0.92rem; font-weight: 600; color: var(--dd-ink); margin: 0 0 6px; } h3.mt { margin-top: 18px; }
    .note { font-size: 0.78rem; color: var(--dd-ink-2); margin: 0 0 10px; }
    .tr__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
    .tr__grid.one { grid-template-columns: minmax(0, 1fr); gap: 10px; }
    .tr__sub { font-size: .8rem; color: var(--dd-ink-2); margin: 6px 0 6px; font-weight: 600; }
    .tr__card { border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 10px 12px; background: var(--dd-surface); display: grid; gap: 6px; min-width: 0; }
    .tr__card header { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
    .tr__title { font-weight: 600; font-size: .86rem; color: var(--dd-ink); min-width: 0; overflow-wrap: anywhere; }
    .tr__title span { display: block; font-weight: 500; color: var(--dd-ink-2); font-size: .8rem; }
    .tr__state { display: inline-flex; align-items: center; gap: 4px; font-size: .74rem; font-weight: 600; white-space: nowrap; color: var(--dd-ink-3); }
    .tr__state mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .tr__state.past-limit { color: var(--dd-critical); } .tr__state.past-warning { color: var(--dd-watch); } .tr__state.ok { color: var(--dd-ok); }
    .tr__nums { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
    .tr__latest { font-size: 1.25rem; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--dd-ink); }
    .tr__latest small { font-size: .74rem; font-weight: 500; color: var(--dd-ink-2); margin-left: 3px; }
    .tr__rate { display: inline-flex; align-items: center; gap: 3px; font-size: .78rem; color: var(--dd-ink-2); font-variant-numeric: tabular-nums; }
    .tr__rate.bad { color: var(--dd-critical); font-weight: 600; } .tr__rate mat-icon { font-size: 16px; width: 16px; height: 16px; }
    svg { display: block; max-width: 100%; height: auto; font-family: var(--dd-font); }
    .grid { stroke: var(--dd-line); stroke-width: 1; }
    .ax { fill: var(--dd-ink-3); font-size: 10px; font-variant-numeric: tabular-nums; }
    .line { fill: none; stroke: var(--dd-primary); stroke-width: 2; stroke-linejoin: round; }
    .dot { fill: var(--dd-primary); stroke: var(--dd-surface); stroke-width: 2; }
    .dot:focus-visible { outline: none; stroke: var(--dd-ink); }
    .limit { stroke: var(--dd-critical); stroke-width: 1.5; stroke-dasharray: 5 3; }
    .warn { stroke: var(--dd-watch); stroke-width: 1.5; stroke-dasharray: 2 3; }
    .limit-label { fill: var(--dd-critical); font-size: 10px; font-weight: 600; }
    .tr__card footer { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .tr__card footer .note { margin: 0; }
    .tr__edit { display: grid; grid-template-columns: repeat(auto-fit, minmax(80px, 1fr)); gap: 8px; border-top: 1px solid var(--dd-line); padding-top: 8px; }
    .tr__edit label { display: grid; gap: 3px; font-size: .74rem; color: var(--dd-ink-2); }
    .tr__edit input { font: inherit; font-size: .84rem; padding: 4px 6px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); min-width: 0; }
    .tr__edit-acts { grid-column: 1 / -1; display: flex; gap: 6px; flex-wrap: wrap; }
    .tr__hist { width: 100%; border-collapse: collapse; font-size: .84rem; }
    .tr__hist th { text-align: left; font-size: .72rem; text-transform: uppercase; letter-spacing: .05em; color: var(--dd-ink-3); font-weight: 600; padding: 6px; border-bottom: 1px solid var(--dd-line); }
    .tr__hist td { padding: 7px 6px; border-bottom: 1px solid var(--dd-line); vertical-align: middle; }
    .steps { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .step { display: inline-flex; align-items: center; gap: 5px; } .date { color: var(--dd-ink-2); font-size: .76rem; font-variant-numeric: tabular-nums; }
    .chip { display: inline-block; padding: 1px 8px; border-radius: 9px; font-size: 0.72rem; font-weight: 600; }
    .tr__proj { display: flex; gap: 5px; align-items: flex-start; font-size: .78rem; color: var(--dd-ink-2); }
    .tr__proj mat-icon { font-size: 15px; width: 15px; height: 15px; flex: none; margin-top: 1px; }
    .tr__proj.soon { color: var(--dd-critical); font-weight: 600; } .tr__proj.past { color: var(--dd-critical); }
    .proj { fill: none; stroke: var(--dd-ink-3); stroke-width: 1.5; stroke-dasharray: 4 3; }
    .hp { font-size: .76rem; color: var(--dd-ink-2); }
    .size { font-size: .76rem; color: var(--dd-ink-2); font-variant-numeric: tabular-nums; }
    .arrow { font-size: 16px; width: 16px; height: 16px; color: var(--dd-ink-3); }
    @media (max-width: 700px) { .tr__hist { display: block; overflow-x: auto; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class AssetTrendsComponent implements OnChanges {
  readonly subjectKey = SUBJECT;
  @Input() assetId: string;
  @Input() findings: any[] = [];
  @Input() inspections: any[] = [];
  @Input() tags: any[] = [];
  /** A tag chosen on the page: its trends only (and the tags inside it). */
  @Input() tagScope: Set<string> | null = null;
  @Input() tagFilter = '';
  @Input() canEdit = false;
  /** Something that isn't a tag (a solar module picked on the plant): its own findings, shown as one subject. */
  @Input() subjectFindings: any[] | null = null;
  @Input() subjectName = '';
  /** In a side panel: one card a row, every trend shown, no heading of its own. */
  @Input() compact = false;

  trends: Trend[] = [];
  histories: { defectId: string, steps: any[] }[] = [];
  charts = new Map<Trend, Chart>();
  projections = new Map<Trend, Projection>();
  readonly projectionText = projectionText;
  /** Which inspections the viewer may project from (B4: the working team's, or approved ones). */
  private access: ProjectionAccess[] | null = null;
  all = false;
  editing: Trend | null = null;
  form: any = {};
  busy = false;
  private defs: MeasureDef[] = [];
  private classLimits: Record<string, LimitDef> = {};
  private tagLimits: { id: string, limits: any, nominals: any }[] = [];
  private loadedFor = '';

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  get shown(): Trend[] { return this.all || this.tagFilter || this.compact || this.subjectFindings ? this.trends : this.trends.slice(0, 9); }

  ngOnChanges(ch: SimpleChanges): void {
    if (this.assetId && this.assetId !== this.loadedFor) { this.loadedFor = this.assetId; this.load(); }
    this.build();
  }

  private load(): void {
    this.backend.platformApi.lifecycle.limits(this.assetId).then(r => {
      this.defs = r.measurements; this.classLimits = r.limits; this.tagLimits = r.tags;
      this.build();
    }).catch(() => null);
    this.backend.platformApi.lifecycle.projectionAccess(this.assetId).then(r => { this.access = r.inspections; this.build(); }).catch(() => { this.access = []; this.build(); });
  }

  private build(): void {
    const dates = new Map(this.inspections.map(p => [p.id, p.inspectionDate ? String(p.inspectionDate).slice(0, 10) : null]));
    const dateOf = (id: string) => dates.get(id) || null;
    // a subject that isn't a tag: its findings as if at one tag of its own (no limit of its own to set there)
    const scoped = this.subjectFindings ? this.subjectFindings.map(f => ({ ...f, assetTagIds: [SUBJECT] }))
      : this.findings.filter(f => !this.tagScope || (f.assetTagIds || []).some((id: string) => this.tagScope!.has(id)));
    this.trends = trendsOf(scoped, dateOf, this.defs, this.classLimits, this.tagLimits)
      .filter(t => this.subjectFindings || !this.tagScope || this.tagScope.has(t.tagId));
    const allowed = this.access ? allowedIds(this.access) : new Set<string>();
    this.projections = new Map(this.trends.map(t => [t, this.access === null ? { state: 'no-target' } as Projection
      : projectMeasurement(t.points, t.def.worse, t.limit?.value ?? null, t.limit?.warn ?? null, allowed)]));
    this.charts = new Map(this.trends.map(t => [t, this.chart(t)]));
    this.histories = defectHistories(scoped, dateOf);
    this.cd.markForCheck();
  }

  private chart(t: Trend): Chart {
    const w = 300, h = 120, left = 34, right = w - 8, top = 10, bottom = h - 16;
    const vals = [...t.points.map(p => p.value), ...(t.limit ? [t.limit.value] : []), ...(t.limit?.warn != null ? [t.limit.warn] : [])];
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (lo === hi) { lo -= Math.abs(lo) * 0.1 || 1; hi += Math.abs(hi) * 0.1 || 1; }
    const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    const ts = t.points.map(p => new Date(`${p.date}T00:00:00Z`).getTime());
    const pr = this.projections.get(t);
    const projEnd = pr?.state === 'reaches' && pr.to ? new Date(`${pr.to.date}T00:00:00Z`).getTime() : null;
    const t0 = Math.min(...ts), t1 = Math.max(...ts, ...(projEnd ? [projEnd] : []));
    const x = (ms: number) => t0 === t1 ? (left + right) / 2 : left + 6 + (ms - t0) / (t1 - t0) * (right - left - 12);
    const y = (v: number) => bottom - (v - lo) / (hi - lo) * (bottom - top);
    const dots = t.points.map((p, i) => ({ x: x(ts[i]), y: y(p.value), id: p.findingId, tip: `${p.date}: ${this.fmt(p.value, t.def)} ${t.def.unit}` }));
    const ticks = [lo + pad, (lo + hi) / 2, hi - pad];
    // the limit's label where no point is near it: the right end, else the left
    const ly = t.limit ? y(t.limit.value) : 0;
    const near = (dx: number) => dots.some(d => Math.abs(d.x - dx) < 70 && Math.abs(d.y - (ly - 6)) < 12);
    const rightFree = !near(right - 30);
    const proj = pr?.state === 'reaches' && pr.from && pr.to && projEnd
      ? `M${x(new Date(`${pr.from.date}T00:00:00Z`).getTime()).toFixed(1)} ${y(pr.from.value).toFixed(1)} L${x(projEnd).toFixed(1)} ${y(pr.to.value).toFixed(1)}` : '';
    return {
      proj,
      labelX: rightFree ? w - 6 : left + 4, labelAnchor: rightFree ? 'end' : 'start',
      w, h, dots, line: dots.length > 1 ? dots.map((d, i) => `${i ? 'L' : 'M'}${d.x.toFixed(1)} ${d.y.toFixed(1)}`).join(' ') : '',
      limitY: t.limit ? y(t.limit.value) : null, warnY: t.limit?.warn != null ? y(t.limit.warn) : null,
      yLabels: ticks.map(v => ({ y: y(v), text: this.fmt(v, t.def) })),
      xLabels: t0 === t1 ? [{ x: (left + right) / 2, text: t.points[0].date.slice(0, 7), anchor: 'middle' }]
        : [{ x: left + 6, text: t.points[0].date.slice(0, 7), anchor: 'start' }, { x: right - 6, text: new Date(t1).toISOString().slice(0, 7), anchor: 'end' }],
    };
  }

  fmt(v: number, def: MeasureDef, extra = 0): string {
    const d = Math.min(3, Math.max(0, (def.decimals ?? 1) + extra));
    return Number(v).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: d }).replace(/^-/, '−');
  }
  stateOf(t: Trend) { return STATE[t.state]; }
  tagName(id: string): string { return id === SUBJECT ? this.subjectName : this.tags.find(t => t.id === id)?.name || 'A tag'; }
  tagNames(f: any): string { return (f.assetTagIds || []).map((id: string) => this.tagName(id)).join(', ') || 'Not at a tag'; }
  sev(f: any) { return conditionOfFinding(f); }
  ink(c: string): string { return inkOn(c); }
  size(f: any): string {
    const a = valueOf(f, 'outlineArea'), l = valueOf(f, 'outlineLength'), cm = Number(f.values?.areaCm2);
    return a ? `${Math.round(a).toLocaleString()} mm²` : Number.isFinite(cm) && cm ? `${cm} cm²` : l ? `${Math.round(l).toLocaleString()} mm` : '';
  }

  /** A defect chain's next severity level at the rate its level has risen (B4). */
  levelText(h: { steps: any[] }): string {
    if (this.access === null) { return ''; }
    const steps = h.steps.map(s => ({ date: s.date, level: Number(s.f.severity) || 0, projectId: s.f.projectId })).filter(s => s.date && s.level);
    const max = Math.max(3, ...h.steps.map(s => (s.f.levels || []).length || 0), ...steps.map(s => s.level));
    const p = projectLevel(steps, max, allowedIds(this.access));
    return p.state === 'reaches' ? projectionText(p, 'it').replace(/^At this rate it becomes /, 'Becomes ')
      : p.state === 'past' ? 'At the highest level' : projectionText(p);
  }

  relative(t: Trend): boolean { return this.classLimits[t.key]?.relativeTo === 'nominal'; }
  hasOwn(t: Trend): boolean { return !!this.tagLimits.find(x => x.id === t.tagId)?.limits?.[t.key]; }
  classFrom(t: Trend): string { return this.classLimits[t.key]?.from === 'organisation' ? 'organisation' : 'profile'; }

  edit(t: Trend): void {
    const own = this.tagLimits.find(x => x.id === t.tagId);
    this.editing = t;
    this.form = { limit: own?.limits?.[t.key]?.limit ?? t.limit?.value ?? null, warn: own?.limits?.[t.key]?.warn ?? t.limit?.warn ?? null,
                  nominal: own?.nominals?.[t.key] ?? null };
  }

  private put(t: Trend, body: any, done: string): void {
    this.busy = true;
    this.backend.platformApi.lifecycle.setTagLimits(t.tagId, body)
      .then(() => { this.editing = null; this.toastr.success('', done); this.load(); })
      .catch(e => this.toastr.error(e?.message || 'Could not save it', 'Limit'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  save(t: Trend): void {
    const f = this.form;
    const n = (v: any) => (v === null || v === undefined || v === '' ? null : Number(v));
    if (n(f.limit) === null && !(this.relative(t) && n(f.nominal) !== null)) { this.toastr.warning('', 'Give a limit (or the nominal value)'); return; }
    const body: any = {};
    if (n(f.limit) !== null) { body.limits = { [t.key]: { limit: n(f.limit), warn: n(f.warn) } }; }
    if (this.relative(t)) { body.nominals = { [t.key]: n(f.nominal) }; }
    this.put(t, body, 'Limit saved for this tag');
  }

  clear(t: Trend): void { this.put(t, { limits: { [t.key]: null } }, `Back to the ${this.classFrom(t)}'s limit`); }
}
