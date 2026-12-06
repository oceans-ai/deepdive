import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { exposureCounts, exposureFacts } from '../models/exposure';
import { driversText, EXPOSURE_BANDS, rankTip } from '../models/fleet-exposure';

interface Series { key: string; label: string; unit: string; kind: 'line' | 'bars' | 'band'; values: (number | null)[]; low?: (number | null)[]; colour: string; }

/**
 * The environmental conditions at an asset (functions/src/api/environment.ts; docs/ENVIRONMENT.md), on its Overview:
 * the last week, month or year of its weather cell: the period's key figures (highest gust, rain in all, coldest and
 * warmest, dust, waves where there is sea) and small charts (hourly for a week or month, daily for a year), with the
 * data's credit; the period's events (storms, heavy rain, dust episodes, frosts, disasters reported near it); and what
 * it went through between its inspections and since the last (exposure.ts). Says why there is nothing: no source
 * chosen for the installation, or no place for the asset.
 */
@Component({
  selector: 'app-asset-conditions',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ac" data-part="conditions">
      @if (alerts.length) { <app-event-alerts [alerts]="alerts" [compact]="true" (changed)="loadAlerts()"></app-event-alerts> }
      @if (rank?.rank?.band; as b) {
        <p class="ac__rank" data-part="exposure-rank" [attr.data-band]="b" [title]="rankTipText">
          <span class="chip" [style.background]="bands[b].colour">{{ bands[b].label }}</span>
          exposure over the last 12 months among your {{ rank.compared }} placed assets{{ rankWhy ? ': ' + rankWhy : '' }}.</p>
      }
      @if (wear?.groups?.length) {
        <!-- what its defects go with in the organisation's own history (E6: environment/degradation.ts; Enterprise) -->
        <div class="ac__wear" data-part="asset-wear">
          <div class="ac__wearhead"><b>What its defects go with</b>
            <span class="muted">in your own history: these classes came, or grew faster, where assets went through more of it. Its own periods marked.</span>
            <a routerLink="/dashboard/weather-and-wear" class="ac__wearlink">Weather and wear</a></div>
          <app-weather-wear [data]="wear" [assetId]="assetId" [compact]="true"></app-weather-wear>
        </div>
      }
      @if (places?.tags?.length) {
        <!-- tags with their own place (E4): the conditions there -->
        <label class="ac__at" data-part="at">At
          <select [ngModel]="at" (ngModelChange)="setAt($event)" data-field="conditions-at">
            <option value="">the whole {{ org.label('asset').toLowerCase() }}{{ places.asset ? '' : ' (no place)' }}</option>
            @for (t of places.tags; track t.id) { <option [value]="t.id">{{ t.name }}{{ t.ownCell ? ' · its own weather' : '' }}</option> }
          </select></label>
      }
      <div class="ac__periods" role="tablist" aria-label="Period">
        @for (p of periods; track p.days) {
          <button type="button" role="tab" [class.on]="days === p.days" [attr.aria-selected]="days === p.days" (click)="load(p.days)" [attr.data-period]="p.days">{{ p.label }}</button>
        }
      </div>
      @if (loading) { <p class="muted">Loading…</p> }
      @else if (env?.source === 'off') {
        <p class="muted" data-part="no-source">No source of environmental data is set up for this installation yet (its operators choose one on the Operator page).</p>
      } @else if (env && !env.place) {
        <p class="muted" data-part="no-place">This {{ at ? 'tag' : org.label('asset').toLowerCase() }} has no place yet. Give it (or its site) a location in Details to get its weather, air and sea conditions.</p>
      } @else if (env && !env.days.length) {
        <p class="muted" data-part="pending">Its data is being fetched: it appears within the hour.</p>
      } @else if (env) {
        <div class="ac__facts" data-part="facts">
          @for (f of facts; track f.label) {
            <div class="fact" [attr.data-fact]="f.key"><span class="fact__v">{{ f.value }}</span><span class="fact__l">{{ f.label }}</span></div>
          }
        </div>
        <div class="ac__charts">
          @for (s of series; track s.key) {
            <div class="chart" [attr.data-chart]="s.key">
              <div class="chart__head"><b>{{ s.label }}</b><span class="muted">@if (ownKeys.has(s.key)) { <span class="own" [attr.data-own]="s.key" [title]="ownKeys.get(s.key)">{{ ownKeys.get(s.key) }}</span> · }{{ s.unit }}{{ env.resolution === 'daily' ? ' · daily' : ' · hourly' }}</span></div>
              <svg viewBox="0 0 600 64" preserveAspectRatio="none" role="img" [attr.aria-label]="s.label">
                @if (s.kind === 'bars') {
                  @for (b of bars(s); track $index) { <rect [attr.x]="b.x" [attr.y]="b.y" [attr.width]="b.w" [attr.height]="b.h" [attr.fill]="s.colour"></rect> }
                } @else {
                  @if (s.kind === 'band' && s.low) { <path [attr.d]="band(s)" [attr.fill]="s.colour" fill-opacity="0.18"></path> }
                  <path [attr.d]="line(s.values, s)" fill="none" [attr.stroke]="s.colour" stroke-width="1.6" vector-effect="non-scaling-stroke"></path>
                }
              </svg>
              <div class="chart__axis"><span>{{ env.from }}</span><span>{{ range(s) }}</span><span>{{ env.to }}</span></div>
            </div>
          }
        </div>
        <div class="ac__events" data-part="events">
          <div class="chart__head"><b>Events</b><span class="muted">{{ events.length ? events.length + ' in this period' : 'none in this period' }}</span></div>
          @if (events.length) {
            <ul>
              @for (e of shownEvents; track $index) {
                <li [attr.data-event]="e.kind">
                  <span class="ev__day">{{ e.day }}</span>
                  <span class="sev" [attr.data-sev]="e.severity">{{ e.severity }}</span>
                  <span class="ev__what">{{ e.label || e.kind }}@if (e.name) { · {{ e.name }} }</span>
                  <span class="muted">@if (e.peak !== null && e.peak !== undefined) { <span>{{ e.peak }} {{ e.unit }}</span> }@if (e.hours) { · {{ e.hours }} h}@if (e.distanceKm !== undefined) { · reported {{ e.distanceKm }} km away}</span>
                  @if (e.report) { <a [href]="e.report" target="_blank" rel="noopener">report</a> }
                </li>
              }
            </ul>
            @if (events.length > shownEvents.length) { <button type="button" class="link" (click)="allEvents = true">Show all {{ events.length }}</button> }
          }
        </div>
        @if (exposure?.gaps?.length) {
          <div class="ac__exp" data-part="exposure">
            <div class="chart__head">
              <b>What it went through</b>
              <select [value]="gapIndex" (change)="gapIndex = +$any($event.target).value" aria-label="Period between inspections">
                @for (g of exposure.gaps; track $index) { <option [value]="$index">{{ gapLabel(g) }}</option> }
              </select>
            </div>
            @if (gap; as g) {
              <div class="ac__facts">
                @for (f of gapFacts(g.profile); track f.key) {
                  <div class="fact" [attr.data-exp]="f.key" [title]="f.tip"><span class="fact__v">{{ f.value }}</span><span class="fact__l">{{ f.label }}</span></div>
                }
              </div>
              @if (eventCounts(g.profile).length) {
                <div class="ac__counts">@for (c of eventCounts(g.profile); track c.kind) { <span class="count" [attr.data-count]="c.kind">{{ c.label }} × {{ c.n }}</span> }</div>
              }
              <p class="ac__credit">{{ g.from }} to {{ g.to }} · data for {{ g.profile.coverage.withData }} of {{ g.profile.coverage.days }} days@if (g.profile.coverage.summaryOnly) {; {{ g.profile.coverage.summaryOnly }} days only as daily summaries, so hour counts are partial}.</p>
            }
          </div>
        }
        <p class="ac__credit">@if (env.sensors) { <span data-part="sensor-credit">The asset's own sensors first, where they have readings. </span>}@if (env.own) { <span data-part="own-credit">{{ env.own.attribution }} (your organisation's provider, first where it has data). </span>}@if (env.installationProvider) { <span data-part="inst-credit">{{ env.installationProvider.attribution }}{{ env.own ? ' next' : ' (first where it has data)' }}. </span>}@if (env.attribution) { {{ (env.own || env.installationProvider) ? 'The rest: ' : '' }}{{ env.attribution }}. }@if (hasDisasters) { {{ env.disasterCredit }}: automatic alerts, not confirmed damage.} Grid cell {{ env.place.gridLat }}, {{ env.place.gridLon }} (from {{ placeText }}); the last 7 days are preliminary.</p>
      }
    </div>
  `,
  styles: [`
    .ac__wear { display: flex; flex-direction: column; gap: 6px; margin: 4px 0 10px; } .ac__wearhead { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
    .ac__wearhead .muted { color: var(--dd-ink-2); font-size: 0.8rem; flex: 1; } .ac__wearlink { color: var(--dd-primary); font-size: 0.82rem; font-weight: 600; }
    .ac { display: flex; flex-direction: column; gap: 12px; }
    .ac__periods { display: inline-flex; border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; align-self: flex-start; }
    .ac__periods button { border: 0; background: var(--dd-surface); color: var(--dd-ink-2); padding: 5px 12px; font: inherit; font-size: 0.84rem; cursor: pointer; }
    .ac__periods button + button { border-left: 1px solid var(--dd-line); }
    .ac__periods button.on { background: var(--dd-primary); color: #fff; }
    .ac__facts { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); }
    .fact { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; }
    .fact__v { font-size: 1.15rem; font-weight: 700; font-variant-numeric: tabular-nums; } .fact__l { font-size: 0.76rem; color: var(--dd-ink-2); }
    .ac__charts { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); }
    .chart { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 8px; padding: 8px 10px; }
    .chart__head { display: flex; justify-content: space-between; font-size: 0.82rem; margin-bottom: 4px; }
    .chart svg { width: 100%; height: 64px; display: block; }
    .chart__axis { display: flex; justify-content: space-between; font-size: 0.7rem; color: var(--dd-ink-3); margin-top: 2px; }
    .ac__events, .ac__exp { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 8px; padding: 8px 10px; }
    .ac__events ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; font-size: 0.82rem; }
    .ac__events li { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
    .ev__day { font-variant-numeric: tabular-nums; color: var(--dd-ink-2); min-width: 78px; }
    .sev { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.04em; padding: 0 5px; border-radius: 3px; background: var(--dd-line); }
    .sev[data-sev=moderate] { background: #f3e2b3; color: #6b4e00; } .sev[data-sev=high] { background: #f6c9a8; color: #7a2e00; } .sev[data-sev=severe] { background: #e9a0a0; color: #6d0000; }
    .ac__exp select { font: inherit; font-size: 0.8rem; }
    .ac__exp .ac__facts { margin-top: 6px; }
    .ac__counts { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 4px; }
    .count { font-size: 0.76rem; border: 1px solid var(--dd-line); border-radius: 10px; padding: 1px 8px; }
    .link { border: 0; background: none; color: var(--dd-primary); cursor: pointer; padding: 4px 0 0; font: inherit; font-size: 0.8rem; }
    .ac__rank { margin: 0; font-size: .84rem; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .ac__rank .chip { color: #fff; font-size: .72rem; border-radius: 10px; padding: 1px 8px; font-weight: 600; }
    .own { font-size: 0.7rem; border: 1px solid var(--dd-primary); color: var(--dd-primary); border-radius: 3px; padding: 0 4px; }
    .ac__credit { font-size: 0.74rem; color: var(--dd-ink-3); margin: 0; }
    .muted { color: var(--dd-ink-2); font-size: 0.86rem; margin: 0; }
  `],
})
export class AssetConditionsComponent implements OnChanges {
  @Input() assetId: string;
  readonly periods = [{ days: 7, label: 'Last 7 days' }, { days: 30, label: 'Last 30 days' }, { days: 365, label: 'Last year' }];
  days = 7;
  env: any = null;
  loading = false;
  facts: { key: string, value: string, label: string }[] = [];
  series: Series[] = [];
  events: any[] = [];
  /** The measurements its organisation's own provider gave in this period. */
  ownKeys = new Map<string, string>();
  allEvents = false;
  exposure: any = null;
  gapIndex = 0;
  get shownEvents(): any[] { return this.allEvents ? this.events : this.events.slice(0, 12); }
  get hasDisasters(): boolean { return this.events.some(e => e.source === 'gdacs') || !!this.gap?.profile?.events?.worst?.some((e: any) => e.name !== undefined); }
  get gap(): any { return this.exposure?.gaps?.[this.gapIndex] || null; }

  constructor(private backend: BackendService, private cd: ChangeDetectorRef, private route: ActivatedRoute, public org: OrgContextService) { }
  /** Its tags with their own place (E4), and the one the conditions are shown at ('' = the asset as a whole; ?at= in the address). */
  places: any = null;
  at = '';
  get atName(): string { return this.places?.tags?.find((t: any) => t.id === this.at)?.name || ''; }
  setAt(id: string): void { this.at = id; this.load(this.days); }
  /** Whose place the grid cell is: the tag's own, a tag above it, the asset's or its site's. */
  get placeText(): string {
    const e = this.env, p = e?.place;
    if (!p) { return ''; }
    if (e.at && p.tagId === e.at.tagId) { return `${e.at.tagName}'s own place`; }
    if (e.at && p.tagName) { return `${p.tagName}'s place`; }
    return `the ${p.from}'s place`;
  }

  /** Its open after-event alerts (hit by severe weather since its last inspection). */
  alerts: any[] = [];
  /** Its rank among its organisation's placed assets (functions/src/environment/fleet.ts). */
  rank: any = null;
  /** What its defect classes go with in the organisation's history (Enterprise). */
  wear: any = null;
  readonly bands = EXPOSURE_BANDS;
  get rankWhy(): string { return driversText(this.rank?.rank, this.rank?.drivers || []); }
  get rankTipText(): string { return rankTip(this.rank?.rank, this.rank?.drivers || [], this.rank?.compared || 0); }
  loadAlerts(): void {
    this.backend.platformApi.environment.assetEventAlerts(this.assetId)
      .then(r => { this.alerts = (r.alerts || []).filter((a: any) => a.status === 'open' || a.status === 'planned'); this.cd.markForCheck(); })
      .catch(() => { this.alerts = []; });
  }

  ngOnChanges(): void {
    if (!this.assetId) { return; }
    this.at = this.route.snapshot.queryParamMap.get('at') || '';
    this.backend.platformApi.environment.places(this.assetId).then(p => { this.places = p; this.cd.markForCheck(); }).catch(() => { this.places = null; });
    this.loadAlerts();
    this.rank = null;
    this.backend.platformApi.environment.exposureRank(this.assetId).then(r => { this.rank = r; this.cd.markForCheck(); }).catch(() => null);
    this.wear = null;
    this.backend.platformApi.environment.assetDegradation(this.assetId).then(r => { this.wear = r?.tier === 'enterprise' ? r : null; this.cd.markForCheck(); }).catch(() => null);
    this.load(this.days);
    this.exposure = null;
    this.backend.platformApi.environment.exposure(this.assetId)
      .then(x => { this.exposure = x; this.gapIndex = Math.max(0, (x?.gaps?.length || 1) - 1); })
      .catch(() => { this.exposure = null; })
      .finally(() => this.cd.markForCheck());
  }

  gapLabel(g: any): string { return g.open ? `${g.name} (${g.from} to now)` : `${g.previousName ? g.previousName + ' → ' : 'Before '}${g.name} (${g.from} to ${g.to})`; }

  gapFacts(p: any) { return exposureFacts(p); }

  eventCounts(p: any) { return exposureCounts(p); }


  load(days: number): void {
    this.days = days;
    this.loading = true;
    const to = new Date().toISOString().slice(0, 10), from = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
    const vars = 'temp,precip,gust,wind,rh,dust,pm10,uv,wave,solar';
    (this.at ? this.backend.platformApi.environment.ofTag(this.at, from, to, vars) : this.backend.platformApi.environment.ofAsset(this.assetId, from, to, vars))
      .then(e => { this.env = e; this.events = [...(e?.events || [])].reverse();
        // the measurements a licensed provider gave (its name on the chart): the organisation's, else the installation's
        this.ownKeys = new Map();
        (e?.days || []).forEach((d: any) => Object.entries(d.from || {}).forEach(([k, src]) => {
          const label = String(src).startsWith('sensors:') ? 'On-site sensor' : String(src).startsWith('org:') ? e.own?.label : String(src).split('+').includes('provider') ? e.installationProvider?.label : null;
          if (label && (!this.ownKeys.has(k) || String(src).startsWith('sensors:') || (String(src).startsWith('org:') && this.ownKeys.get(k) !== 'On-site sensor'))) { this.ownKeys.set(k, label); }
        })); this.allEvents = false; this.build(); })
      .catch(() => { this.env = null; })
      .finally(() => { this.loading = false; this.cd.markForCheck(); });
  }

  private flat(key: string, stat?: 'min' | 'max' | 'sum' | 'mean'): (number | null)[] {
    if (!this.env?.days) { return []; }
    if (this.env.resolution === 'hourly') { return this.env.days.flatMap((d: any) => d.v?.[key] || new Array(24).fill(null)); }
    return this.env.days.map((d: any) => d.s?.[key]?.[stat || 'mean'] ?? null);
  }

  private build(): void {
    const daily = this.env?.resolution === 'daily';
    const has = (k: string) => this.env?.days?.some((d: any) => d.s?.[k]);
    const sumOf = (k: string) => this.env.days.reduce((a: number, d: any) => a + (d.s?.[k]?.sum || 0), 0);
    const maxOf = (k: string) => Math.max(...this.env.days.map((d: any) => d.s?.[k]?.max ?? -Infinity));
    const minOf = (k: string) => Math.min(...this.env.days.map((d: any) => d.s?.[k]?.min ?? Infinity));
    const wetHours = this.env.resolution === 'hourly' ? this.flat('precip').filter(x => (x || 0) >= 0.5).length : null;
    const f = (v: number, d = 0) => Number.isFinite(v) ? v.toFixed(d) : '—';
    this.facts = [
      { key: 'gust', value: `${f(maxOf('gust'), 1)} m/s`, label: 'Highest gust' },
      { key: 'rain', value: `${f(sumOf('precip'), 0)} mm`, label: wetHours !== null ? `Rain in all · ${wetHours} wet hours` : 'Rain in all' },
      { key: 'temp', value: `${f(minOf('temp'), 0)} to ${f(maxOf('temp'), 0)} °C`, label: 'Coldest to warmest' },
      ...(has('dust') ? [{ key: 'dust', value: `${f(maxOf('dust'), 0)} µg/m³`, label: 'Most dust' }] : []),
      ...(has('uv') ? [{ key: 'uv', value: f(maxOf('uv'), 1), label: 'Highest UV index' }] : []),
      ...(has('wave') ? [{ key: 'wave', value: `${f(maxOf('wave'), 1)} m`, label: 'Highest waves' }] : []),
    ];
    this.series = [
      daily ? { key: 'temp', label: 'Temperature', unit: '°C', kind: 'band', values: this.flat('temp', 'max'), low: this.flat('temp', 'min'), colour: '#d0682b' } as Series
            : { key: 'temp', label: 'Temperature', unit: '°C', kind: 'line', values: this.flat('temp'), colour: '#d0682b' } as Series,
      { key: 'precip', label: 'Rain', unit: 'mm', kind: 'bars', values: daily ? this.flat('precip', 'sum') : this.flat('precip'), colour: '#2f74c0' },
      { key: 'gust', label: 'Gusts', unit: 'm/s', kind: 'line', values: daily ? this.flat('gust', 'max') : this.flat('gust'), colour: '#6a3fd0' },
      ...(has('dust') ? [{ key: 'dust', label: 'Dust', unit: 'µg/m³', kind: 'line', values: daily ? this.flat('dust', 'max') : this.flat('dust'), colour: '#a07a2c' } as Series] : []),
      ...(has('wave') ? [{ key: 'wave', label: 'Waves', unit: 'm', kind: 'line', values: daily ? this.flat('wave', 'max') : this.flat('wave'), colour: '#128a8a' } as Series] : []),
    ];
  }

  private scale(s: Series): { lo: number, hi: number } {
    const xs = [...s.values, ...(s.low || [])].filter((x): x is number => x !== null);
    const lo = s.kind === 'bars' ? 0 : Math.min(...xs), hi = Math.max(...xs);
    return { lo: Number.isFinite(lo) ? lo : 0, hi: Number.isFinite(hi) && hi > lo ? hi : (Number.isFinite(lo) ? lo + 1 : 1) };
  }
  private y(v: number, s: Series): number { const { lo, hi } = this.scale(s); return 60 - (v - lo) / (hi - lo) * 56; }
  line(vals: (number | null)[], s: Series): string {
    const n = Math.max(1, vals.length - 1);
    let d = '', pen = false;
    vals.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${(i / n * 600).toFixed(1)},${this.y(v, s).toFixed(1)}`; pen = true; });
    return d;
  }
  band(s: Series): string {
    const hi = s.values, lo = s.low || [], n = Math.max(1, hi.length - 1);
    const top = hi.map((v, i) => v === null ? null : `${(i / n * 600).toFixed(1)},${this.y(v, s).toFixed(1)}`).filter(Boolean);
    const bottom = lo.map((v, i) => v === null ? null : `${(i / n * 600).toFixed(1)},${this.y(v, s).toFixed(1)}`).filter(Boolean).reverse();
    return top.length ? `M${top.join('L')}L${bottom.join('L')}Z` : '';
  }
  bars(s: Series): { x: number, y: number, w: number, h: number }[] {
    const n = s.values.length || 1, w = 600 / n;
    return s.values.map((v, i) => v ? { x: i * w, y: this.y(v, s), w: Math.max(0.6, w * 0.8), h: 60 - this.y(v, s) } : null).filter(Boolean) as any[];
  }
  range(s: Series): string { const { lo, hi } = this.scale(s); return `${lo.toFixed(1)} – ${hi.toFixed(1)} ${s.unit}`; }
}
