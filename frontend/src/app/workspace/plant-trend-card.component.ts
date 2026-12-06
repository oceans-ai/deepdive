import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import { GroupTrend, ModuleTrend } from '../models/plant-trends';

interface Spark { w: number; h: number; path: string; dots: { x: number, y: number, tip: string }[]; bars: { x: number, y: number, h: number, tip: string }[];
                  limitY: number | null; labels: { x: number, text: string }[]; ticks: { y: number, text: string }[]; }

/**
 * The plant map's trend card (the timeline plan, B3b; models/plant-trends.ts): for the whole plant or a part of it, how
 * many modules are getting worse, improving, recurring and past the limit, the worst ΔT and the abnormal modules
 * inspection by inspection, and the parts (or modules) inside it, worst trend first, each opening; for a module, its own
 * ΔT inspection by inspection. The projection box is where B4's projections go.
 */
@Component({
  selector: 'app-plant-trend-card',
  template: `
    @if (module) {
      <section class="ptc" data-part="module-trend">
        <div class="ptc__badges">
          <span class="tr" [class]="module.trend" data-part="trend">{{ trendText(module.slope, module.unit) }}{{ module.trend === 'worse' ? ', getting worse' : module.trend === 'better' ? ', improving' : '' }}</span>
          @if (module.recurring >= 2) { <span class="badge" data-part="recurring">↻ recurring {{ module.recurring }}×</span> }
          @if (module.pastLimit) { <span class="crit" data-part="past">! past its limit</span> }
        </div>
        @if (projection) { <div class="proj" data-part="projection">{{ projection }}</div> }
        @if (moduleSpark; as s) {
          <h4>ΔT, {{ inspectionWord }} by {{ inspectionWord }}</h4>
          <ng-container *ngTemplateOutlet="sparkT; context: { $implicit: s, label: 'ΔT by inspection' }"></ng-container>
        }
      </section>
    } @else if (group) {
      <section class="ptc" data-part="group-trend">
        <div class="kind">{{ group.level }}</div>
        <h3>{{ title || group.name }}</h3>
        <div class="stats">
          <div class="stat bad"><b data-stat="worse">{{ group.worse }}</b><span>modules getting worse</span></div>
          <div class="stat good"><b data-stat="better">{{ group.better }}</b><span>improving</span></div>
          <div class="stat"><b data-stat="recurring">{{ group.recurring }}</b><span>recurring (2+ in a row)</span></div>
          <div class="stat crit"><b data-stat="past">{{ group.past }}</b><span>{{ limit !== null ? 'past the ' + limit + ' K limit' : 'severe now' }}</span></div>
        </div>
        @if (worstSpark; as s) {
          <h4>Worst ΔT, {{ inspectionWord }} by {{ inspectionWord }}</h4>
          <ng-container *ngTemplateOutlet="sparkT; context: { $implicit: s, label: 'Worst ΔT by inspection' }"></ng-container>
        }
        @if (abnormalSpark; as s) {
          <h4>Modules with {{ findingWord }}, {{ inspectionWord }} by {{ inspectionWord }}</h4>
          <ng-container *ngTemplateOutlet="sparkT; context: { $implicit: s, label: 'Modules with findings by inspection' }"></ng-container>
        }
        @if (projection) { <div class="proj" data-part="projection"><b>At this rate:</b> {{ projection }}</div> }
        @if (children.length || modules.length) {
          <h4>{{ children.length ? 'Worst trend first' : 'Modules with ' + findingWord + ', worst trend first' }}</h4>
          <div class="list">
            @for (c of children; track c.key) {
              <button type="button" (click)="openGroup.emit(c.key)" [attr.data-child]="c.key">
                <span class="nm">{{ c.name }}@if (c.past) { <span class="crit"> !</span> }</span>
                <span class="ds">{{ c.worse }} worse · {{ c.better }} improving · {{ c.recurring }} recurring</span>
                <span class="tr" [class]="trendClass(c.worstSlope)">{{ trendText(c.worstSlope, 'K/year') }} worst</span>
              </button>
            }
            @for (m of modules; track m.t.index) {
              <button type="button" (click)="openModule.emit(m.t.index)" [attr.data-module]="m.name">
                <span class="nm">{{ m.name }}@if (m.t.recurring >= 2) { <span> ↻</span> }@if (m.t.pastLimit) { <span class="crit"> !</span> }</span>
                <span class="ds">ΔT now {{ m.t.latestDt ?? '—' }} K</span>
                <span class="tr" [class]="m.t.trend">{{ trendText(m.t.slope, m.t.unit) }}</span>
              </button>
            }
          </div>
        }
      </section>
    }
    <ng-template #sparkT let-s let-label="label">
      <svg [attr.viewBox]="'0 0 ' + s.w + ' ' + s.h" role="img" [attr.aria-label]="label">
        @for (t of s.ticks; track t.y) {
          <line class="grid" x1="26" [attr.x2]="s.w - 6" [attr.y1]="t.y" [attr.y2]="t.y"></line>
          <text class="ax" x="22" [attr.y]="t.y + 3" text-anchor="end">{{ t.text }}</text>
        }
        @if (s.limitY !== null) {
          <line class="limit" x1="26" [attr.x2]="s.w - 6" [attr.y1]="s.limitY" [attr.y2]="s.limitY"></line>
          <text class="limit-l" [attr.x]="s.w - 6" [attr.y]="s.limitY - 3" text-anchor="end">limit {{ limit }} K</text>
        }
        @for (b of s.bars; track b.x) { <rect class="bar" [attr.x]="b.x - 9" [attr.y]="b.y" width="18" [attr.height]="b.h" rx="3"><title>{{ b.tip }}</title></rect> }
        @if (s.path) { <path class="line" [attr.d]="s.path"></path> }
        @for (d of s.dots; track d.x) { <circle class="dot" [attr.cx]="d.x" [attr.cy]="d.y" r="4" tabindex="0" [attr.aria-label]="d.tip"><title>{{ d.tip }}</title></circle> }
        @for (l of s.labels; track l.x) { <text class="ax" [attr.x]="l.x" [attr.y]="s.h - 2" text-anchor="middle">{{ l.text }}</text> }
      </svg>
    </ng-template>
  `,
  styles: [`
    :host { display: block; }
    .ptc { display: grid; gap: 10px; }
    .kind { font-size: .7rem; text-transform: uppercase; letter-spacing: .06em; color: var(--dd-ink-3); font-weight: 600; }
    h3 { margin: 0; font-size: 1rem; overflow-wrap: anywhere; } h4 { margin: 4px 0 0; font-size: .78rem; color: var(--dd-ink-2); font-weight: 600; }
    .stats { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .stat { border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 6px 8px; }
    .stat b { display: block; font-size: 1.1rem; font-variant-numeric: tabular-nums; } .stat span { font-size: .72rem; color: var(--dd-ink-2); }
    .stat.bad b { color: var(--dd-trend-w3); } .stat.good b { color: var(--dd-trend-b3); } .stat.crit b { color: var(--dd-critical); }
    svg { width: 100%; height: auto; display: block; font-family: var(--dd-font); }
    .grid { stroke: var(--dd-line); } .ax { fill: var(--dd-ink-3); font-size: 9px; font-variant-numeric: tabular-nums; }
    .line { fill: none; stroke: var(--dd-primary); stroke-width: 2; } .dot { fill: var(--dd-primary); stroke: var(--dd-surface); stroke-width: 2; }
    .bar { fill: var(--dd-primary); } .limit { stroke: var(--dd-critical); stroke-dasharray: 5 3; stroke-width: 1.5; }
    .limit-l { fill: var(--dd-critical); font-size: 9px; font-weight: 600; }
    .proj { border: 1px dashed var(--dd-line-strong); border-radius: var(--dd-radius); padding: 7px 9px; font-size: .78rem; color: var(--dd-ink-2); }
    .proj b { color: var(--dd-ink); }
    .list { display: grid; border-top: 1px solid var(--dd-line); }
    .list button { display: grid; grid-template-columns: 1fr auto; gap: 1px 8px; text-align: left; border: 0; border-bottom: 1px solid var(--dd-line); background: none;
                   padding: 6px 2px; cursor: pointer; font: inherit; color: var(--dd-ink); }
    .list button:hover { background: var(--dd-primary-soft); }
    .nm { font-weight: 600; font-size: .84rem; } .ds { grid-column: 1; font-size: .74rem; color: var(--dd-ink-2); }
    .list .tr { grid-row: 1 / span 2; grid-column: 2; align-self: center; }
    .tr { font-size: .76rem; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--dd-ink-3); }
    .tr.worse, .tr.bad { color: var(--dd-trend-w3); } .tr.better, .tr.good { color: var(--dd-trend-b3); }
    .ptc__badges { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .badge { display: inline-flex; font-size: .72rem; font-weight: 600; color: var(--dd-watch); border: 1px solid var(--dd-watch); border-radius: 9px; padding: 0 7px; }
    .crit { color: var(--dd-critical); font-weight: 600; font-size: .78rem; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class PlantTrendCardComponent implements OnChanges {
  @Input() group: GroupTrend | null = null;
  @Input() title = '';
  @Input() children: GroupTrend[] = [];
  @Input() modules: { t: ModuleTrend, name: string }[] = [];
  @Input() module: ModuleTrend | null = null;
  @Input() limit: number | null = null;
  @Input() inspectionWord = 'inspection';
  @Input() findingWord = 'findings';
  /** The projection to show (B4): worked out by the page, from what the viewer may project from. */
  @Input() projection = '';
  @Output() openGroup = new EventEmitter<string>();
  @Output() openModule = new EventEmitter<number>();
  worstSpark: Spark | null = null;
  abnormalSpark: Spark | null = null;
  moduleSpark: Spark | null = null;

  ngOnChanges(): void {
    this.worstSpark = this.group ? this.spark(this.group.dates, this.group.worstDt, false) : null;
    this.abnormalSpark = this.group ? this.spark(this.group.dates, this.group.abnormal, true) : null;
    this.moduleSpark = this.module ? this.spark(this.module.points.map(p => p.date), this.module.points.map(p => p.dt), false) : null;
  }

  trendText(slope: number | null, unit: string): string {
    if (slope === null) { return 'one inspection'; }
    const v = Math.abs(slope) < 10 ? Math.abs(slope).toFixed(1) : Math.round(Math.abs(slope)).toString();
    return `${slope > 0 ? '+' : slope < 0 ? '−' : ''}${v} ${unit}`;
  }
  trendClass(slope: number | null): string { return slope === null ? '' : slope > 1 ? 'bad' : slope < -1 ? 'good' : ''; }

  private spark(dates: string[], vals: (number | null)[], bars: boolean): Spark | null {
    if (!dates.length || !vals.some(v => v !== null)) { return null; }
    const w = 300, h = 74, l = 26, r = 10, t = 8, b = 14;
    const nums = vals.filter((v): v is number => v !== null);
    const hi = Math.max(1, ...nums, ...(!bars && this.limit !== null ? [this.limit] : [])) * 1.12;
    const x = (i: number) => dates.length === 1 ? (l + w - r) / 2 : l + 10 + i * (w - l - r - 20) / (dates.length - 1);
    const y = (v: number) => h - b - v / hi * (h - t - b);
    const pts = vals.map((v, i) => v === null ? null : { x: x(i), y: y(v), tip: `${dates[i]}: ${bars ? v : v + ' K'}` }).filter(Boolean) as any[];
    // the years along the bottom, kept apart
    const labels: { x: number, text: string }[] = [];
    dates.forEach((d, i) => { const lx = x(i); if (!labels.length || lx - labels[labels.length - 1].x > 30) { labels.push({ x: lx, text: d.slice(0, 7) }); } });
    return {
      w, h, labels, ticks: [0, hi / 2].map(v => ({ y: y(v), text: String(Math.round(v)) })),
      limitY: !bars && this.limit !== null ? y(this.limit) : null,
      path: !bars && pts.length > 1 ? pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') : '',
      dots: bars ? [] : pts, bars: bars ? pts.map(p => ({ x: p.x, y: p.y, h: h - b - p.y, tip: p.tip })) : [],
    };
  }
}
