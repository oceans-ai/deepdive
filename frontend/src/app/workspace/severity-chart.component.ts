import { Component, Input, OnChanges, ChangeDetectionStrategy } from '@angular/core';
import { CONDITIONS } from '../models/condition';

export interface SeverityPoint { label: string; minor: number; moderate: number; severe: number; }

const STACK = [CONDITIONS.minor, CONDITIONS.moderate, CONDITIONS.severe];   // bottom to top
const KEYS: ('minor' | 'moderate' | 'severe')[] = ['minor', 'moderate', 'severe'];

/**
 * Findings over time as stacked columns (minor at the base, severe on top), one column per period or
 * inspection. Columns are at most 24px wide with a 4px rounded top and 2px gaps between segments; hover
 * shows the counts; a table view carries the same numbers.
 */
@Component({
    selector: 'app-severity-chart',
    template: `
    <div class="chart">
      <div class="chart__head">
        <div class="legend" aria-hidden="true">
          @for (c of stack; track c) {
            <span><i [style.background]="c.colour"></i>{{ c.label }}</span>
          }
        </div>
        <button type="button" class="view-toggle" (click)="showTable = !showTable" [attr.aria-pressed]="showTable">
        {{ showTable ? 'Chart' : 'Table' }}</button>
      </div>
    
      @if (!showTable) {
        @if (!points.length) {
          <p class="empty">No inspections yet.</p>
        }
        @if (points.length) {
          <svg [attr.viewBox]="'0 0 ' + width + ' ' + height" [style.max-width.px]="width" role="img" [attr.aria-label]="ariaLabel" (mouseleave)="hover = null">
            @for (t of ticks; track t) {
              <g>
                <line [attr.x1]="padL" [attr.x2]="width - padR" [attr.y1]="y(t)" [attr.y2]="y(t)" class="grid"></line>
                <text [attr.x]="padL - 8" [attr.y]="y(t) + 4" class="tick" text-anchor="end">{{ t }}</text>
              </g>
            }
            <line [attr.x1]="padL" [attr.x2]="width - padR" [attr.y1]="y(0)" [attr.y2]="y(0)" class="baseline"></line>
            @for (col of columns; track col; let i = $index) {
              <g>
                <rect class="hit" [attr.x]="col.slotX" [attr.y]="padT" [attr.width]="col.slotW" [attr.height]="plotH"
                (mouseenter)="hover = i" (focus)="hover = i" tabindex="0" [attr.aria-label]="col.aria"></rect>
                @for (s of col.segments; track s) {
                  <path [attr.d]="s.d" [attr.fill]="s.colour" class="seg" [class.dim]="hover !== null && hover !== i"></path>
                }
                <text [attr.x]="col.cx" [attr.y]="height - 8" class="tick" text-anchor="middle">{{ col.label }}</text>
              </g>
            }
          </svg>
        }
        @if (hover !== null) {
          <div class="tip" [style.left.%]="columns[hover].cx / width * 100"
            [class.flip]="columns[hover].cx > width / 2">
            <b>{{ points[hover].label }}</b>
            @for (c of stackTopDown; track c) {
              <div><i [style.background]="c.colour"></i>{{ c.label }} <span>{{ points[hover][c.key] }}</span></div>
            }
          </div>
        }
      } @else {
        <table class="data-table">
          <thead><tr><th>{{ periodLabel }}</th>@for (c of stackTopDown; track c) {
          <th>{{ c.label }}</th>
          }<th>Total</th></tr></thead>
          <tbody>@for (p of points; track p) {
            <tr><td>{{ p.label }}</td>@for (c of stackTopDown; track c) {
            <td>{{ p[c.key] }}</td>
          }
          <td>{{ p.minor + p.moderate + p.severe }}</td></tr>
        }</tbody>
      </table>
    }
    </div>`,
    styles: [`
    .chart { position: relative; }
    .chart__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
    .legend { display: flex; gap: 14px; font-size: 0.78rem; color: var(--dd-ink-2); }
    .legend i, .tip i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
    .view-toggle { border: 1px solid var(--dd-line); background: var(--dd-surface); border-radius: 12px; font-size: 0.75rem; color: var(--dd-ink-2); padding: 2px 10px; cursor: pointer; font-family: inherit; }
    svg { width: 100%; height: auto; display: block; overflow: visible; }
    .grid { stroke: #e1e0d9; stroke-width: 1; }
    .baseline { stroke: #c3c2b7; stroke-width: 1; }
    .tick { font-size: 11px; fill: #5f6769; font-variant-numeric: tabular-nums; }
    .hit { fill: transparent; cursor: default; outline: none; }
    .seg { pointer-events: none; transition: opacity 0.15s; }
    .seg.dim { opacity: 0.45; }
    .tip { position: absolute; top: 28px; transform: translateX(20px); background: var(--dd-surface); border: 1px solid rgba(11,11,11,0.10);
      box-shadow: 0 2px 8px rgba(0,0,0,0.12); border-radius: 6px; padding: 6px 10px; font-size: 0.78rem; color: var(--dd-ink); pointer-events: none; white-space: nowrap; z-index: 2; }
    .tip.flip { transform: translateX(calc(-100% - 20px)); }
    .tip div { display: flex; align-items: center; gap: 2px; }
    .tip span { margin-left: auto; padding-left: 12px; font-variant-numeric: tabular-nums; font-weight: 600; }
    .empty { font-size: 0.85rem; color: var(--dd-ink-2); margin: 24px 0; text-align: center; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
    .data-table th { text-align: left; font-weight: 600; color: var(--dd-ink-2); padding: 4px 6px; border-bottom: 1px solid var(--dd-line); }
    .data-table td { padding: 4px 6px; border-bottom: 1px solid var(--dd-line); font-variant-numeric: tabular-nums; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class SeverityChartComponent implements OnChanges {
  @Input() points: SeverityPoint[] = [];
  @Input() periodLabel = 'Period';
  @Input() ariaLabel = 'Findings by severity over time';

  readonly stack = STACK;
  readonly stackTopDown = [...STACK].reverse();
  /** Drawing size in px; set it to about the space the chart gets so text stays at its real size. */
  @Input() width = 520;
  @Input() height = 220;
  readonly padL = 36; readonly padR = 8; readonly padT = 12; readonly padB = 28;
  get plotH(): number { return this.height - this.padT - this.padB; }
  ticks: number[] = [];
  columns: any[] = [];
  hover: number = null;
  showTable = false;
  private max = 1;

  y(v: number): number { return this.padT + this.plotH - (v / this.max) * this.plotH; }

  ngOnChanges(): void {
    const totals = this.points.map(p => p.minor + p.moderate + p.severe);
    const top = Math.max(1, ...totals);
    const step = top <= 5 ? 1 : top <= 10 ? 2 : top <= 25 ? 5 : top <= 50 ? 10 : Math.ceil(top / 50) * 10;
    this.max = Math.ceil(top / step) * step;
    this.ticks = [];
    for (let t = 0; t <= this.max; t += step) { this.ticks.push(t); }

    const plotW = this.width - this.padL - this.padR;
    const slotW = plotW / Math.max(1, this.points.length);
    const barW = Math.min(24, slotW * 0.6);
    this.columns = this.points.map((p, i) => {
      const cx = this.padL + slotW * (i + 0.5);
      const x = cx - barW / 2;
      const present = KEYS.filter(k => p[k] > 0);
      let base = 0;
      const segments = present.map((k, n) => {
        const y0 = this.y(base) - (n > 0 ? 2 : 0);          // 2px surface gap above the previous segment
        base += p[k];
        const y1 = this.y(base);
        const isTop = n === present.length - 1;
        return { colour: STACK[KEYS.indexOf(k)].colour, d: this.segmentPath(x, barW, y0, Math.min(y1, y0), isTop) };
      });
      return { cx, slotX: this.padL + slotW * i, slotW, label: p.label, segments,
        aria: `${p.label}: ${p.severe} severe, ${p.moderate} moderate, ${p.minor} minor` };
    });
  }

  /** A column segment; the top one gets a 4px rounded data end, the baseline stays square. */
  private segmentPath(x: number, w: number, yBottom: number, yTop: number, rounded: boolean): string {
    const h = yBottom - yTop;
    if (h <= 0) { return ''; }
    const r = rounded ? Math.min(4, h, w / 2) : 0;
    return `M${x},${yBottom} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + w - r} Q${x + w},${yTop} ${x + w},${yTop + r} V${yBottom} Z`;
  }
}
