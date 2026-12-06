import { ChangeDetectorRef, Component, DoCheck, EventEmitter, Input, Output } from '@angular/core';
import { BackendService } from '../services/backend.service';
import { methodOf } from '../models/methods';
import { captureLimits, CaptureLimit, forecastDays, ForecastDay, Window, windowsOf } from '../models/forecast';

interface MethodWindows { method: string; label: string; limits: CaptureLimit[]; windows: Window[]; days: ForecastDay[]; }

/**
 * Good days to inspect (the inspection form, by its dates; functions/src/environment/forecast.ts; models/forecast.ts):
 * for each method of the inspection, the daylight windows of the next 7 days within its capture limits as they are
 * being edited, and day by day how much of the daylight is; a window chosen sets the inspection's date. Without limits,
 * the forecast day by day and where to set them. [Professional + Enterprise]
 */
@Component({
  selector: 'app-forecast-windows',
  standalone: false,
  template: `
    @if (fc) {
      <div class="fw" data-part="forecast-windows">
        <div class="fw__head"><mat-icon>wb_sunny</mat-icon><b>Good times to inspect, next 7 days</b>
          @if (fc.zone) { <span class="muted">local time ({{ fc.zone }})</span> }</div>
        @if (fc.tier === 'community') {
          <div data-part="fw-tier"><dd-upsell feature="weather-forecasts"></dd-upsell></div>
        } @else if (fc.error) {
          <p class="muted">{{ fc.error }}</p>
        } @else if (fc.source === 'off') {
          <p class="muted">This installation has no source of weather data (its operators choose one).</p>
        } @else if (!fc.place) {
          <p class="muted">This asset has no place yet: give it (or its site) a location to see its forecast.</p>
        } @else {
          @for (m of byMethod; track m.method) {
            <div class="fw__m" [attr.data-fw-method]="m.method">
              <div class="fw__mh"><b>{{ m.label }}</b>
                <span class="muted">{{ m.limits.length ? limitsText(m.limits) : 'no capture limits set: set them in Settings below to find windows' }}</span></div>
              <div class="fw__days">
                @for (d of m.days; track d.day) {
                  <div class="fw__day" [attr.data-day]="d.day" [attr.data-within]="d.within" [title]="dayTip(d, m)" [class.good]="m.limits.length && d.within >= minHours"
                       [class.none]="m.limits.length && d.within < minHours">
                    <span class="dl">{{ d.label }}</span>
                    @if (m.limits.length) { <span class="bar"><i [style.width.%]="d.daylight ? 100 * d.within / d.daylight : 0"></i></span><span class="dh">{{ d.within }} of {{ d.daylight }} h</span> }
                    <span class="dw">{{ d.wind ?? '—' }} m/s · {{ d.rain }} mm{{ d.wave !== null ? ' · ' + d.wave + ' m' : '' }}</span>
                  </div>
                }
              </div>
              @if (m.limits.length) {
                @if (m.windows.length) {
                  <div class="fw__wins">
                    @for (w of m.windows.slice(0, 6); track w.start) {
                      <button type="button" class="win" (click)="pick.emit(localDay(w.start))" [attr.data-window]="w.start" [disabled]="!canPick"
                              [title]="canPick ? 'Set the date to this day' : ''">{{ windowText(w) }}</button>
                    }
                    @if (m.windows.length > 6) { <span class="muted">and {{ m.windows.length - 6 }} more</span> }
                  </div>
                } @else { <p class="muted" data-part="fw-none">No window of {{ minHours }} hours within these limits in the next 7 days.</p> }
              }
            </div>
          }
          <p class="credit">{{ fc.attribution }}. Hourly forecast at the asset's weather cell; irradiance is the hour's mean on a horizontal surface.</p>
        }
      </div>
    }
  `,
  styles: [`.fw { border: 1px solid var(--dd-line); border-radius: 8px; padding: 10px 12px; background: var(--dd-surface); display: flex; flex-direction: column; gap: 10px; }
    .fw__head { display: flex; align-items: center; gap: 6px; font-size: .9rem; } .fw__head mat-icon { color: #c47300; font-size: 18px; width: 18px; height: 18px; }
    .muted { color: var(--dd-ink-2); font-size: .78rem; margin: 0; }
    .fw__mh { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; font-size: .84rem; margin-bottom: 4px; }
    .fw__days { display: grid; grid-template-columns: repeat(7, minmax(84px, 1fr)); gap: 4px; }
    .fw__day { border: 1px solid var(--dd-line); border-radius: 6px; padding: 4px 6px; display: flex; flex-direction: column; gap: 2px; font-size: .72rem; }
    .fw__day.good { border-color: #2e7d32; } .fw__day.none { opacity: .7; }
    .dl { font-weight: 600; } .dh, .dw { color: var(--dd-ink-2); font-variant-numeric: tabular-nums; }
    .bar { height: 5px; background: var(--dd-line); border-radius: 3px; overflow: hidden; } .bar i { display: block; height: 100%; background: #2e7d32; }
    .fw__wins { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; align-items: center; }
    .win { border: 1px solid #2e7d32; color: #1b5e20; background: transparent; border-radius: 14px; padding: 2px 10px; font: inherit; font-size: .78rem; cursor: pointer; }
    .win[disabled] { cursor: default; }
    .credit { font-size: .7rem; color: var(--dd-ink-3); margin: 0; }`],
})
export class ForecastWindowsComponent implements DoCheck {
  @Input() assetId: string;
  @Input() methods: string[] = [];
  @Input() settings: any = {};
  /** The PV rule set's minimum irradiance, for thermal without its own. */
  @Input() pv: { minIrradiance?: number | null, title?: string } | null = null;
  @Input() canPick = true;
  @Input() minHours = 2;
  /** A window's day chosen (YYYY-MM-DD, local): the form sets its date. */
  @Output() pick = new EventEmitter<string>();
  fc: any = null;
  byMethod: MethodWindows[] = [];
  private loadedFor = '';
  private builtFor = '';
  constructor(private backend: BackendService, private cd: ChangeDetectorRef) { }

  ngDoCheck(): void {
    if (this.assetId && this.assetId !== this.loadedFor) {
      this.loadedFor = this.assetId; this.fc = null; this.builtFor = '';
      const id = this.assetId;
      this.backend.platformApi.environment.forecast(id).then(r => { if (id === this.assetId) { this.fc = r; this.builtFor = ''; this.build(); this.cd.markForCheck(); } }).catch(() => null);
    }
    this.build();
  }

  private build(): void {
    if (!this.fc?.time?.length) { return; }
    const key = JSON.stringify([this.methods, this.settings, this.pv, this.minHours]);
    if (key === this.builtFor) { return; }
    this.builtFor = key;
    this.byMethod = (this.methods || []).filter(m => m === 'visual' || m === 'thermal').map(m => {
      const limits = captureLimits(m, this.settings, m === 'thermal' ? this.pv : null);
      return { method: m, label: methodOf(m).label, limits, windows: windowsOf(this.fc, limits, this.minHours), days: forecastDays(this.fc, limits, this.fc.zone || 'UTC') };
    });
    this.cd.markForCheck();          // rebuilt from the form's settings as they are typed (OnPush: redrawn now)
  }

  limitsText(ls: CaptureLimit[]): string { return ls.map(l => `${l.label} ${l.worst === 'max' ? '≤' : '≥'} ${l.limit} ${l.unit}${l.source !== 'this inspection' ? ` (${l.source})` : ''}`).join(' · '); }
  private local(iso: string, o: Intl.DateTimeFormatOptions): string { return new Date(iso).toLocaleString(undefined, { timeZone: this.fc?.zone || 'UTC', ...o }); }
  localDay(iso: string): string { return new Intl.DateTimeFormat('en-CA', { timeZone: this.fc?.zone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)); }
  windowText(w: Window): string {
    return `${this.local(w.start, { weekday: 'short', day: 'numeric', month: 'short' })}, ${this.local(w.start, { hour: '2-digit', minute: '2-digit' })}–${this.local(w.end, { hour: '2-digit', minute: '2-digit' })} (${w.hours} h)`;
  }
  dayTip(d: ForecastDay, m: MethodWindows): string {
    return [`${d.label}: ${d.daylight} daylight hours${m.limits.length ? `, ${d.within} within the limits` : ''}`,
            `wind up to ${d.wind ?? '—'} m/s, gusts ${d.gust ?? '—'} m/s · rain ${d.rain} mm · cloud ${d.cloud ?? '—'}% · irradiance up to ${d.solar ?? '—'} W/m²${d.wave !== null ? ` · waves up to ${d.wave} m` : ''}`].join('\n');
  }
}
