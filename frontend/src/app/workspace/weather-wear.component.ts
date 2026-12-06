import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges, OnInit } from '@angular/core';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { ASSET_CLASSES } from '../models/hierarchy';

/**
 * Weather and wear (step E6; functions/src/environment/degradation.ts) [Enterprise]: what an organisation's own history
 * says its defects go with: for each defect class, whether new ones came, or tracked ones grew faster, in periods its
 * assets went through more wind, rain, wetness, freeze-thaw… Each driver with Spearman's ρ, how sure (clear or may be
 * chance), how many periods, and the outcome above and below its median; a driver chosen draws its periods.
 *
 * One view wherever it shows (the organisation's Weather and wear page, the asset's Conditions with its own points
 * marked and its classes only), so they read the same.
 */
@Component({
  selector: 'app-weather-wear',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ww" [class.compact]="compact" data-part="weather-wear">
      @if (!data) {
        <p class="muted">Reading your history…</p>
      } @else if (data.needs === 'enterprise') {
        <div data-part="ww-enterprise"><dd-upsell feature="weather-wear"></dd-upsell></div>
      } @else {
        @if (!compact) {
          <p class="muted ww__why">From {{ data.periods }} periods between two inspections with weather data. These are associations in your own history, not causes:
            assets that went through more of one thing often went through more of another, and older assets can be both more exposed and more worn. They say what to look at.</p>
        }
        @for (g of said; track key(g)) {
          <section class="ww__g" [attr.data-group]="key(g)">
            <header>
              <b>{{ title(g) }}</b>
              <span class="muted">{{ g.kind === 'appearance' ? classLabel(g.assetClass) + ' · ' + g.n + ' periods on ' + g.assets + ' assets, ' + g.withDefects + ' with new ones'
                                                             : g.n + ' steps along tracked defects on ' + g.assets + ' assets' }}</span>
            </header>
            @for (d of (compact ? g.drivers.slice(0, 2) : g.drivers.slice(0, 4)); track d.key) {
              <button type="button" class="ww__d" [class.on]="chosen === key(g) + '|' + d.key" [attr.data-driver]="d.key" (click)="choose(g, d)"
                      [title]="'Spearman ρ ' + d.rho + ' over ' + d.n + (g.kind === 'appearance' ? ' periods' : ' steps') + (d.clear ? '' : '; could be chance with so few')">
                <span class="ww__lab">{{ d.label }}{{ d.perYear ? ' a year' : '' }}</span>
                <span class="ww__bar"><i [style.left.%]="d.rho < 0 ? 50 + d.rho * 50 : 50" [style.width.%]="abs(d.rho) * 50" [class.neg]="d.rho < 0"></i></span>
                <span class="ww__rho">ρ {{ d.rho }}</span>
                <span class="chip" [attr.data-strength]="d.strength">{{ d.strength }}{{ d.clear ? '' : ', may be chance' }}</span>
                <span class="muted ww__hl">{{ g.kind === 'appearance' ? 'new a year' : g.unit }}: {{ round(d.high) }} where above {{ round(d.median) }}{{ d.unit ? ' ' + d.unit : '' }}, {{ round(d.low) }} below</span>
              </button>
              @if (chosen === key(g) + '|' + d.key) {
                <svg class="ww__plot" data-part="dw-scatter" viewBox="0 0 560 220" role="img" [attr.aria-label]="d.label + ' against ' + g.outcome">
                  <line x1="50" y1="190" x2="545" y2="190" class="ax"></line><line x1="50" y1="10" x2="50" y2="190" class="ax"></line>
                  <text x="545" y="210" text-anchor="end" class="axt">{{ d.label }}{{ d.perYear ? ' a year' : '' }} ({{ round(plot.xMax) }})</text>
                  <text x="12" y="100" class="axt" transform="rotate(-90 12 100)" text-anchor="middle">{{ g.kind === 'appearance' ? 'new a year' : g.unit }} ({{ round(plot.yMax) }})</text>
                  @for (p of plot.points; track $index) {
                    <circle [attr.cx]="p.cx" [attr.cy]="p.cy" r="5" [class.mine]="p.mine" [class.other]="!p.named"><title>{{ p.tip }}</title></circle>
                  }
                </svg>
              }
            }
          </section>
        }
        @if (!said.length) {
          <p class="muted" data-part="ww-none">Not enough yet: a defect class needs {{ data.minPoints || 8 }} periods (or steps along tracked defects) with weather data to compare.</p>
        }
        @if (!compact && unsaid.length) {
          <details class="ww__un"><summary class="muted">{{ unsaid.length }} more without enough to say</summary>
            @for (g of unsaid; track key(g)) { <div class="muted">{{ title(g) }}: {{ g.n }} {{ g.kind === 'appearance' ? 'periods' : 'steps' }}{{ g.kind === 'appearance' && !g.withDefects ? ', none new in any' : '' }}</div> }
          </details>
        }
      }
    </div>
  `,
  styles: [`.ww { display: flex; flex-direction: column; gap: 10px; } .muted { color: var(--dd-ink-2); font-size: 0.82rem; } .ww__why { margin: 0 0 4px; max-width: 900px; }
    .ww__g { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; }
    .ww__g header { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; margin-bottom: 2px; }
    .ww__d { display: grid; grid-template-columns: minmax(150px, 190px) 120px 56px auto 1fr; gap: 10px; align-items: center; text-align: left; font: inherit; font-size: 0.86rem;
             background: transparent; border: 0; border-radius: 6px; padding: 4px 6px; cursor: pointer; color: inherit; }
    .ww__d:hover, .ww__d.on { background: var(--dd-raised, rgba(0,0,0,.04)); }
    .ww__bar { position: relative; height: 8px; background: var(--dd-line); border-radius: 4px; }
    .ww__bar i { position: absolute; top: 0; bottom: 0; background: #c2410c; border-radius: 4px; } .ww__bar i.neg { background: #2f74c0; }
    .ww__rho { font-variant-numeric: tabular-nums; font-weight: 600; }
    .chip { font-size: 0.74rem; border: 1px solid var(--dd-line); border-radius: 10px; padding: 1px 8px; white-space: nowrap; justify-self: start; }
    .chip[data-strength=strong] { border-color: #c2410c; color: #c2410c; } .chip[data-strength=moderate] { border-color: #d97a00; color: #b06200; }
    .ww__hl { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ww__plot { width: 100%; max-width: 640px; height: auto; margin: 2px 0 6px 6px; }
    .ww__plot .ax { stroke: var(--dd-line-strong, #999); } .ww__plot .axt { font-size: 11px; fill: var(--dd-ink-2); }
    .ww__plot circle { fill: var(--dd-primary); fill-opacity: .55; } .ww__plot circle.other { fill: var(--dd-ink-2); fill-opacity: .35; }
    .ww__plot circle.mine { fill: #c2410c; fill-opacity: .9; stroke: #fff; stroke-width: 1.5; }
    .compact .ww__d { grid-template-columns: minmax(140px, 170px) 100px 52px auto; } .compact .ww__hl { display: none; }`],
})
export class WeatherWearComponent implements OnChanges {
  /** The organisation's (or, with assetId, the asset's) analysis, as the API returns it. */
  @Input() data: any = null;
  /** The asset whose points are marked. */
  @Input() assetId: string | null = null;
  @Input() compact = false;
  chosen = '';
  plot: { points: any[], xMax: number, yMax: number } = { points: [], xMax: 0, yMax: 0 };

  get said(): any[] { return (this.data?.groups || []).filter((g: any) => g.drivers?.length); }
  get unsaid(): any[] { return (this.data?.groups || []).filter((g: any) => !g.drivers?.length); }
  ngOnChanges(): void { this.chosen = ''; }
  key(g: any): string { return `${g.kind}|${g.kind === 'appearance' ? g.assetClass : g.measure}|${g.classKey}`; }
  title(g: any): string { return g.kind === 'appearance' ? `New ${g.defectClass}` : `${g.defectClass}: ${String(g.outcome).replace(': worse per year', '')} getting worse`; }
  classLabel(k: string | null): string { return ASSET_CLASSES.find(c => c.id === k)?.word.plural || (k ? k.replace(/-/g, ' ') : 'Assets'); }
  abs(x: number): number { return Math.abs(x); }
  round(x: number | null): number | null { return x === null || x === undefined ? null : Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 10) / 10; }

  choose(g: any, d: any): void {
    const k = `${this.key(g)}|${d.key}`;
    if (this.chosen === k) { this.chosen = ''; return; }
    this.chosen = k;
    const ps = (g.points || []).filter((p: any) => p.x?.[d.key] !== null && p.x?.[d.key] !== undefined);
    const xMax = Math.max(1e-9, ...ps.map((p: any) => p.x[d.key])), yMax = Math.max(1e-9, ...ps.map((p: any) => p.y));
    this.plot = { xMax, yMax, points: ps.map((p: any) => ({
      cx: 50 + (p.x[d.key] / xMax) * 490, cy: 190 - (p.y / yMax) * 175, mine: !!this.assetId && p.assetId === this.assetId, named: !!p.assetId,
      tip: `${p.assetName || 'An asset you can’t see'}: ${p.from} to ${p.to} · ${this.round(p.x[d.key])} ${d.label.toLowerCase()}${d.perYear ? ' a year' : ''} · ${this.round(p.y)} ${g.kind === 'appearance' ? 'new a year' : g.unit}`,
    })) };
  }
}

/** The organisation's Weather and wear page (Home's "Weather and wear" link; the asset's Conditions links here too). */
@Component({
  selector: 'app-weather-wear-page',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wwp">
      <app-crumbs [trail]="[{ label: 'Home', link: '/dashboard/home' }, { label: 'Weather and wear' }]"></app-crumbs>
      <div class="wwp__head">
        <h1>Weather and wear</h1>
        <button mat-stroked-button type="button" (click)="load(true)" [disabled]="busy" data-act="ww-refresh"><mat-icon>refresh</mat-icon>Work it out again</button>
      </div>
      <p class="sub">Which defects come sooner, or grow faster, where your {{ org.label('asset', true).toLowerCase() }} went through more of something, in your own inspections and their weather.
        Choose a line to see its periods.</p>
      @if (error) { <p class="sub" data-part="ww-error">{{ error }}</p> }
      <app-weather-wear [data]="data"></app-weather-wear>
    </div>
  `,
  styles: [`.wwp { padding: 16px 24px 40px; max-width: 1200px; } .wwp__head { display: flex; align-items: center; gap: 16px; justify-content: space-between; }
    .sub { color: var(--dd-ink-2); font-size: 0.88rem; max-width: 900px; }`],
})
export class WeatherWearPageComponent implements OnInit {
  data: any = null;
  busy = false;
  error = '';
  constructor(private backend: BackendService, public org: OrgContextService, private cd: ChangeDetectorRef) { }
  ngOnInit(): void { this.load(false); }
  load(refresh: boolean): void {
    const orgId = this.org.organisation?.id;
    if (!orgId) { setTimeout(() => this.load(refresh), 500); return; }
    this.busy = true; this.error = '';
    if (refresh) { this.data = null; }
    this.backend.platformApi.environment.degradation(orgId, refresh)
      .then(d => { this.data = d; })
      .catch(e => { this.error = e?.message || 'Could not read it'; this.data = { groups: [] }; })
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
}
