import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { take } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { apiBaseUrl } from '../services/platform-api';
import { forgetSensors } from './tag-sensors.component';
import { downloadCsv, fileSafe } from '../shared/csv-download';

/**
 * An asset's own sensors (functions/src/api/sensors.ts; steps E3, E3a), grouped by where they are (the asset as a
 * whole, then each tag in its tree's order, with the way to it). Two ways:
 *   manage   Details › Sensors (the asset's setup): adding one (a weather measurement, which then comes first in its
 *            conditions, or a condition measurement of its own) at a tag; many from a mapping file; readings from a CSV
 *            file; how a script or system sends them (a service account); removing one
 *   view     Overview › On-site sensors: each with its latest reading and its last days; managed in Details
 */
@Component({
  selector: 'app-asset-sensors',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sn" data-part="sensors">
      @if (v) {
        @if (!v.sensors.length && !form) {
          <p class="muted" data-part="no-sensors">No sensors yet. The asset's own sensors (an anemometer, a rain gauge, a vibration or corrosion sensor…), on the
            asset or one of its tagged parts: their readings come from your systems or a CSV file{{ manage ? (v.canEdit ? '' : ' (its editors add them)') : '' }}.</p>
        }
        @if (!manage) {
          <a class="sn__manage" [routerLink]="['/dashboard/assets', assetId, 'details']" fragment="sensors" data-act="manage-sensors">{{ v.sensors.length ? 'Manage sensors' : 'Add sensors' }} in Details →</a>
        }
        @for (g of groups; track g.key) {
          <div class="sn__group" [attr.data-sensor-group]="g.key"><b>{{ g.title }}</b>@if (g.path) { <span class="muted"> · {{ g.path }}</span> }</div>
        @for (s of g.sensors; track s.id) {
          <div class="sn__row" [attr.data-sensor]="s.id">
            <div class="sn__what">
              <b>{{ s.name }}</b>
              <span class="muted">{{ s.label }}{{ s.unit && !s.label.includes('(' + s.unit + ')') ? ' (' + s.unit + ')' : '' }}{{ s.kind === 'weather' ? (s.tagId ? ' · at its tag' : ' · first in its conditions') : '' }}</span>
              @if (s.alarm) { <span class="sn__alarm" [attr.data-level]="s.alarm.level" data-part="sensor-alarm"><mat-icon>{{ s.alarm.level === 'alarm' ? 'error' : 'warning' }}</mat-icon>{{ s.alarm.level === 'alarm' ? 'Past its limit' : 'Past its warning' }}</span> }
              @if (s.effectiveLimits) { <span class="muted" data-part="limits" [title]="limitsFrom(s)">{{ limitsText(s.effectiveLimits, s.unit) }}</span> }
              @if (s.source) { <span class="muted" data-part="source" title="Its tag in your systems (historian, SCADA, MQTT): readings sent by tag find it">Source {{ s.source }}</span> }
              <span class="muted" data-part="latest">@if (s.last) { Latest {{ fmt(s.last.v) }} {{ s.unit }}, {{ ago(s.last.t) }} · {{ s.count }} readings } @else { No readings yet }</span>
            </div>
            <svg class="sn__chart" viewBox="0 0 200 40" preserveAspectRatio="none" role="img" [attr.aria-label]="s.name + ', last 7 days'">
              @if (charts[s.id]) { <path [attr.d]="charts[s.id]" fill="none" stroke="var(--dd-primary)" stroke-width="1.5" vector-effect="non-scaling-stroke"></path> }
            </svg>
            <span class="muted range">{{ ranges[s.id] || '' }}</span>
            @if (manage && v.canEdit) {
              <button mat-icon-button type="button" (click)="editLimits(s)" [attr.aria-label]="'Limits and source of ' + s.name" title="Limits (alarms) and its tag in your systems" data-act="sensor-limits"><mat-icon>tune</mat-icon></button>
              <button mat-icon-button type="button" (click)="howTo = howTo === s.id ? null : s.id" [attr.aria-label]="'How to send ' + s.name + ' readings'" title="How a script sends its readings"><mat-icon>code</mat-icon></button>
              <button mat-icon-button type="button" (click)="remove(s)" [attr.aria-label]="'Remove ' + s.name" title="Remove it, with its readings"><mat-icon>delete_outline</mat-icon></button>
            }
          </div>
          @if (lim && lim.id === s.id) {
            <div class="sn__form" data-part="limits-form">
              <label>Alarm above<input type="number" step="any" [(ngModel)]="lim.high" [ngModelOptions]="{ standalone: true }" data-field="lim-high"></label>
              <label>Warn above<input type="number" step="any" [(ngModel)]="lim.highWarn" [ngModelOptions]="{ standalone: true }" data-field="lim-high-warn"></label>
              <label>Warn below<input type="number" step="any" [(ngModel)]="lim.lowWarn" [ngModelOptions]="{ standalone: true }" data-field="lim-low-warn"></label>
              <label>Alarm below<input type="number" step="any" [(ngModel)]="lim.low" [ngModelOptions]="{ standalone: true }" data-field="lim-low"></label>
              <label title="How far back inside the limits before an alarm clears, so a reading hovering at the limit doesn't raise and clear it again and again">Deadband<input type="number" step="any" min="0" [(ngModel)]="lim.deadband" [ngModelOptions]="{ standalone: true }" data-field="lim-deadband"></label>
              @if (v.measurements?.length) {
                <label title="Its limits then come from the tag's own, your organisation's or the profile's, unless it has its own here">Or the limits of
                  <select [(ngModel)]="lim.measurement" [ngModelOptions]="{ standalone: true }" data-field="lim-measurement">
                    <option [ngValue]="null">none</option>
                    @for (m of v.measurements; track m.key) { <option [ngValue]="m.key">{{ m.label }}{{ m.unit ? ' (' + m.unit + ')' : '' }}</option> }
                  </select></label>
              }
              <label title="Its tag in your historian, SCADA or MQTT topic: readings sent for many sensors at once find it by this">Source tag<input [(ngModel)]="lim.source" [ngModelOptions]="{ standalone: true }" placeholder="e.g. WTG01.GEN.VIB_RMS" data-field="lim-source"></label>
              <p class="muted small span">In {{ s.unit || 'its unit' }}. Empty: none. Readings past a warning or alarm limit raise an alarm on Home (alarms tell its editors) and the sensor.alarm event; it clears when they come back.</p>
              <div class="row span">
                <button mat-flat-button color="primary" type="button" (click)="saveLimits(s)" [disabled]="busy" data-act="save-limits">Save</button>
                <button mat-button type="button" (click)="lim = null">Cancel</button>
              </div>
            </div>
          }
          @if (howTo === s.id) {
            <pre class="sn__how" data-part="how-to">{{ curl(s) }}</pre>
            <p class="muted small">Send them as a person who may edit this asset, or as a service account (Admin › Sign-in and security › Service accounts) given a role on it.
              Up to 10,000 readings at a time; sending one again (same time) replaces it. Times in UTC unless they say their offset; values in {{ s.unit || 'its unit' }}.</p>
          }
        }
        }
        @if (form) {
          <div class="sn__form" data-part="sensor-form">
            <label>Name<input name="name" [(ngModel)]="form.name" [ngModelOptions]="{ standalone: true }" required placeholder="e.g. Nacelle anemometer" data-field="sensor-name"></label>
            <label>Measures
              <select name="kind" [(ngModel)]="form.kind" [ngModelOptions]="{ standalone: true }" data-field="sensor-kind">
                <option value="weather">a weather measurement (used first in its conditions)</option><option value="condition">something else (a condition)</option>
              </select></label>
            @if (form.kind === 'weather') {
              <label>Which<select name="measure" [(ngModel)]="form.measure" [ngModelOptions]="{ standalone: true }" data-field="sensor-measure">
                @for (m of v.measures; track m.key) { <option [value]="m.key">{{ m.label }} ({{ m.unit }})</option> }</select></label>
              <label>Factor<input name="factor" type="number" step="any" [(ngModel)]="form.factor" [ngModelOptions]="{ standalone: true }" placeholder="1" title="Its readings times this give the unit here, e.g. km/h to m/s: 0.27778" data-field="sensor-factor"></label>
            } @else {
              <label>What<input name="label" [(ngModel)]="form.label" [ngModelOptions]="{ standalone: true }" placeholder="e.g. Vibration (RMS)" data-field="sensor-label"></label>
              <label>Unit<input name="unit" [(ngModel)]="form.unit" [ngModelOptions]="{ standalone: true }" placeholder="e.g. mm/s" data-field="sensor-unit"></label>
            }
            @if (tags.length) {
              <div class="fld">At<app-tag-picker [tags]="tags" [(value)]="form.tagId" data-field="sensor-tag"></app-tag-picker></div>
            }
            <label>Serial (optional)<input name="serial" [(ngModel)]="form.serial" [ngModelOptions]="{ standalone: true }"></label>
            <div class="row">
              <button mat-flat-button color="primary" type="button" (click)="save()" [disabled]="busy" data-act="save-sensor">Add</button>
              <button mat-button type="button" (click)="form = null">Cancel</button>
            </div>
          </div>
        }
        @if (manage && bulk) {
          <div class="sn__bulk" data-part="sensor-bulk">
            <b>Many sensors from a mapping file</b>
            <p class="muted small">A CSV with a header row and a sensor a row: <code>name</code>, <code>measure</code> (one of {{ measureKeys }}) or <code>label</code> and
              <code>unit</code>, and if wanted <code>factor</code>, <code>tag</code> (its name, code or id) and <code>serial</code>. Every row is checked first; nothing is added while one is wrong.</p>
            <pre class="sn__how">name,measure,label,unit,factor,tag
String 2-14 current,,String current,A,,PDT2-S14
Generator vibration,,Vibration (RMS),mm/s,,Generator
Hub anemometer,wind,,,0.27778,</pre>
            <p class="muted small">A value with a comma in it goes in double quotes.</p>
            <label class="csv"><mat-icon>upload_file</mat-icon> Choose the mapping file<input type="file" accept=".csv,text/csv,text/plain" (change)="mapping($event)" data-field="sensor-mapping" hidden></label>
            <button mat-button type="button" (click)="mappingTemplate()" data-act="sensor-mapping-template" title="The columns, ready to fill in a row per sensor"><mat-icon>download</mat-icon> Download a template</button>
            @if (bulkPreview) {
              <div data-part="bulk-preview">
                <p class="small">{{ bulkPreview.would }} sensor{{ bulkPreview.would === 1 ? '' : 's' }} to add{{ bulkPreview.errors.length ? ', ' + bulkPreview.errors.length + ' row' + (bulkPreview.errors.length === 1 ? '' : 's') + ' to put right' : '' }}{{ bulkPreview.message ? ': ' + bulkPreview.message : '' }}.</p>
                @for (e of bulkPreview.errors.slice(0, 12); track e.line) { <p class="muted small err" [attr.data-bulk-error]="e.line">Line {{ e.line }}: {{ e.why }}</p> }
                @for (x of bulkPreview.preview.slice(0, 8); track x.line) { <p class="muted small">{{ x.name }} · {{ x.label }}{{ x.unit ? ' (' + x.unit + ')' : '' }}{{ x.tag ? ' · at ' + x.tag : '' }}</p> }
                <div class="row">
                  <button mat-flat-button color="primary" type="button" (click)="addMapped()" [disabled]="busy || !bulkPreview.would || bulkPreview.errors.length || bulkPreview.message" data-act="bulk-add">Add {{ bulkPreview.would }}</button>
                  <button mat-button type="button" (click)="bulkPreview = null; bulk = false">Cancel</button>
                </div>
              </div>
            }
          </div>
        }
        @if (manage && v.canEdit && !form) {
          <div class="row">
            <button mat-stroked-button type="button" (click)="newSensor()" data-act="add-sensor" [disabled]="v.allowance && v.allowance.allowed != null && v.allowance.used >= v.allowance.allowed"><mat-icon>add</mat-icon> Add a sensor</button>
            <button mat-button type="button" (click)="bulk = !bulk; bulkPreview = null" data-act="sensor-bulk"><mat-icon>playlist_add</mat-icon> Many from a mapping file</button>
            @if (v.sensors.length) {
              <label class="csv" title="A time column, then a column per sensor named as here; or rows of time, sensor, value">
                <mat-icon>upload_file</mat-icon> Readings from a CSV file<input type="file" accept=".csv,text/csv,text/plain" (change)="csv($event)" data-field="sensor-csv" hidden></label>
              <button mat-button type="button" (click)="readingsTemplate(v)" data-act="sensor-readings-template" title="A time column, then a column for each of these sensors"><mat-icon>download</mat-icon> Readings template</button>
            }
            @if (v.allowance) {
              <span class="muted small">{{ v.allowance.used }} of {{ v.allowance.allowed == null ? 'unlimited' : v.allowance.allowed }} sensors in your organisation</span>
            }
          </div>
          @if (v.allowance?.tier === 'community' && v.allowance.used >= v.allowance.allowed) { <dd-upsell feature="sensors-many"></dd-upsell> }
        }
        @if (csvResult) { <p class="muted" data-part="csv-result">{{ csvResult }}</p> }
      }
    </div>
  `,
  styles: [`.sn { display: flex; flex-direction: column; gap: 8px; }
    .sn__row { display: flex; align-items: center; gap: 10px; border: 1px solid var(--dd-line); border-radius: 8px; padding: 6px 10px; background: var(--dd-surface); }
    .sn__what { flex: 1; min-width: 200px; display: flex; flex-direction: column; font-size: .86rem; }
    .sn__chart { width: 200px; height: 40px; flex: none; } .range { font-size: .72rem; min-width: 150px; }
    .muted { color: var(--dd-ink-2); font-size: .78rem; margin: 0; } .small { font-size: .74rem; }
    .sn__how { background: var(--dd-raised); border: 1px solid var(--dd-line); border-radius: 6px; padding: 8px; font-size: .72rem; white-space: pre-wrap; word-break: break-all; margin: 0; }
    .sn__form { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; border: 1px dashed var(--dd-line); border-radius: 8px; padding: 10px; }
    .sn__form .fld { display: flex; flex-direction: column; gap: 2px; font-size: .78rem; color: var(--dd-ink-2); }
    .sn__form label { display: flex; flex-direction: column; gap: 2px; font-size: .78rem; color: var(--dd-ink-2); }
    .sn__form input, .sn__form select { padding: 5px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent; color: var(--dd-ink); font: inherit; font-size: .86rem; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .sn__group { font-size: .8rem; margin-top: 4px; } .sn__manage { font-size: .82rem; align-self: flex-start; }
    .sn__bulk { border: 1px dashed var(--dd-line); border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 6px; } .err { color: var(--dd-danger, #b3261e); }
    .sn__alarm { display: inline-flex; align-items: center; gap: 3px; font-size: .76rem; font-weight: 600; color: #b26a00; } .sn__alarm[data-level=alarm] { color: var(--dd-danger, #b3261e); }
    .sn__alarm mat-icon { font-size: 16px; width: 16px; height: 16px; } .span { grid-column: 1 / -1; }
    .csv { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; color: var(--dd-primary); font-size: .84rem; }`],
})
export class AssetSensorsComponent implements OnChanges {
  @Input() assetId: string;
  /** 'manage' (Details › Sensors) or 'view' (Overview). */
  @Input() mode: 'manage' | 'view' = 'view';
  get manage(): boolean { return this.mode === 'manage'; }
  groups: { key: string, title: string, path: string, sensors: any[] }[] = [];
  bulk = false;
  bulkPreview: any = null;
  private mappingText = '';
  get measureKeys(): string { return (this.v?.measures || []).map((m: any) => m.key).join(', '); }
  v: any = null;
  tags: any[] = [];
  form: any = null;
  busy = false;
  howTo: string | null = null;
  csvResult = '';
  charts: Record<string, string> = {};
  ranges: Record<string, string> = {};
  readonly Infinity = Infinity;
  private get api() { return this.backend.platformApi.environment; }
  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  ngOnChanges(): void {
    if (!this.assetId) { return; }
    this.load();
    this.backend.getAssetTags(this.assetId).pipe(take(1)).subscribe(t => { this.tags = (t || []).slice().sort((a: any, b: any) => a.name.localeCompare(b.name)); this.group(); this.cd.markForCheck(); }, () => null);
  }

  load(): void {
    forgetSensors(this.assetId);
    this.api.sensors(this.assetId).then(v => { this.v = v; this.group(); this.cd.markForCheck(); this.loadCharts(); }).catch(() => { this.v = null; });
  }

  /** By where they are: the asset as a whole, then each tag in its tree's order (with the way to it). */
  private group(): void {
    const byId = new Map(this.tags.map(t => [t.id, t]));
    const path = (id: string) => { const names: string[] = []; let t = byId.get(id), n = 0; while (t?.parentId && n++ < 50) { t = byId.get(t.parentId); if (t) { names.unshift(t.name); } } return names.join(' › '); };
    const order = (id: string) => { const names: string[] = []; let t = byId.get(id), n = 0; while (t && n++ < 50) { names.unshift(t.name); t = t.parentId ? byId.get(t.parentId) : null; } return names.join('\u0000'); };
    const out = new Map<string, { key: string, title: string, path: string, sensors: any[] }>();
    for (const s of this.v?.sensors || []) {
      const k = s.tagId && byId.has(s.tagId) ? s.tagId : '';
      const g = out.get(k) || { key: k, title: k ? byId.get(k).name : 'The asset as a whole', path: k ? path(k) : '', sensors: [] };
      g.sensors.push(s); out.set(k, g);
    }
    this.groups = [...out.values()].sort((a, b) => (a.key ? 1 : 0) - (b.key ? 1 : 0) || order(a.key).localeCompare(order(b.key), undefined, { numeric: true }));
  }

  /** The mapping file's columns (a row per sensor to fill in). */
  mappingTemplate(): void { downloadCsv('deepdive-sensors-mapping.csv', [['name', 'measure', 'label', 'unit', 'factor', 'tag', 'serial']]); }
  /** A readings file for this asset's sensors: time (ISO, UTC unless it says its offset), then a column each. */
  readingsTemplate(v: any): void {
    downloadCsv(`deepdive-readings-${fileSafe(this.assetId)}.csv`, [['time', ...(v?.sensors || []).map((x: any) => x.name)]]);
  }
  mapping(ev: any): void {
    const file: File = ev.target?.files?.[0];
    if (!file) { return; }
    file.text().then(text => { this.mappingText = text; return this.api.addSensorsFromFile(this.assetId, text, true); })
      .then(r => { this.bulkPreview = r; })
      .catch(e => this.toastr.error('', e?.message || 'Could not read it'))
      .finally(() => { ev.target.value = ''; this.cd.markForCheck(); });
  }
  addMapped(): void {
    this.busy = true;
    this.api.addSensorsFromFile(this.assetId, this.mappingText, false)
      .then(r => { this.toastr.success('', `${r.made} sensors added`); this.bulk = false; this.bulkPreview = null; this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not add them'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  private loadCharts(): void {
    const to = new Date().toISOString(), from = new Date(Date.now() - 7 * 86400000).toISOString();
    (this.v?.sensors || []).forEach((s: any) => {
      this.api.readings(s.id, from, to, 'hour').then(r => {
        const pts = (r.points || []).map((p: any) => ({ t: Date.parse(p.t), v: s.measure === 'precip' || s.measure === 'rain' ? p.sum : p.mean })).filter((p: any) => p.v !== null);
        if (pts.length < 2) { this.charts[s.id] = ''; this.ranges[s.id] = pts.length ? `${this.fmt(pts[0].v)} ${s.unit}` : ''; this.cd.markForCheck(); return; }
        // across the readings there are (at most the last 7 days), not the whole week
        const t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1, lo = Math.min(...pts.map((p: any) => p.v)), hi = Math.max(...pts.map((p: any) => p.v)), span = hi - lo || 1;
        this.charts[s.id] = pts.map((p: any, i: number) => `${i ? 'L' : 'M'}${((p.t - t0) / (t1 - t0) * 200).toFixed(1)},${(38 - (p.v - lo) / span * 36).toFixed(1)}`).join('');
        const hours = Math.round((t1 - t0) / 3600000) + 1;
        this.ranges[s.id] = `${this.fmt(lo)} – ${this.fmt(hi)} ${s.unit}, ${hours <= 48 ? `the last ${hours} h` : `the last ${Math.round(hours / 24)} days`} (hourly)`;
        this.cd.markForCheck();
      }).catch(() => null);
    });
  }

  fmt(x: number): string { return Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2); }
  ago(t: string): string {
    const m = Math.round((Date.now() - Date.parse(t)) / 60000);
    return m < 2 ? 'just now' : m < 120 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
  }
  tagName(id: string): string { return this.tags.find(t => t.id === id)?.name || 'a tag'; }
  curl(s: any): string {
    return `curl -X POST ${apiBaseUrl()}/v1/sensors/${s.id}/readings \\\n  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\\n  -d '{"readings": [{"t": "${new Date().toISOString().slice(0, 16)}:00Z", "v": 12.3}]}'`;
  }

  lim: any = null;
  editLimits(s: any): void {
    const l = s.limits || {};
    this.lim = this.lim?.id === s.id ? null : { id: s.id, high: l.high ?? null, highWarn: l.highWarn ?? null, low: l.low ?? null, lowWarn: l.lowWarn ?? null, deadband: l.deadband ?? null,
                                                 measurement: s.measurement || null, source: s.source || '' };
  }
  saveLimits(s: any): void {
    const l = this.lim, n = (x: any) => x === null || x === undefined || x === '' ? undefined : Number(x);
    const limits: any = { high: n(l.high), highWarn: n(l.highWarn), low: n(l.low), lowWarn: n(l.lowWarn), deadband: n(l.deadband) };
    Object.keys(limits).forEach(k => limits[k] === undefined && delete limits[k]);
    this.busy = true;
    this.api.updateSensor(s.id, { limits: Object.keys(limits).some(k => k !== 'deadband') ? limits : null, measurement: l.measurement || null, source: (l.source || '').trim() || null })
      .then(() => { this.lim = null; this.toastr.success('', 'Saved'); this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  limitsText(l: any, unit: string): string {
    const u = unit ? ' ' + unit : '', parts: string[] = [];
    const f = (x: number) => String(+Number(x).toFixed(3));
    if (l.highWarn !== null) { parts.push(`warn ≥ ${f(l.highWarn)}`); }
    if (l.high !== null) { parts.push(`alarm ≥ ${f(l.high)}`); }
    if (l.lowWarn !== null) { parts.push(`warn ≤ ${f(l.lowWarn)}`); }
    if (l.low !== null) { parts.push(`alarm ≤ ${f(l.low)}`); }
    return parts.length ? `Limits: ${parts.join(', ')}${u}` : '';
  }
  limitsFrom(s: any): string {
    const f = s.effectiveLimits?.from;
    return f === 'sensor' ? 'Its own limits' : `The limits of ${s.measurement}: ${f === 'tag' ? 'its tag\'s own' : f === 'organisation' ? 'your organisation\'s' : 'the profile\'s'}${s.effectiveLimits?.basis ? ' (' + s.effectiveLimits.basis + ')' : ''}`;
  }

  newSensor(): void { this.form = { name: '', kind: 'weather', measure: 'wind', factor: null, label: '', unit: '', tagId: null, serial: '' }; }
  save(): void {
    const f = this.form;
    const body = { name: f.name, ...(f.kind === 'weather' ? { measure: f.measure, ...(f.factor ? { factor: Number(f.factor) } : {}) } : { measure: null, label: f.label, unit: f.unit }),
                   tagId: f.tagId || null, serial: f.serial || '' };
    this.busy = true;
    this.api.addSensor(this.assetId, body)
      .then(r => { this.form = null; this.howTo = r.sensor.id; this.toastr.success('', 'Sensor added: send its readings as below, or from a CSV file'); this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not add it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  remove(s: any): void {
    if (!confirm(`Remove ${s.name}, with its ${s.count} readings?`)) { return; }
    this.api.removeSensor(s.id).then(() => { this.toastr.success('', 'Removed'); this.load(); }).catch(e => this.toastr.error('', e?.message || 'Could not remove it'));
  }
  csv(ev: any): void {
    const file: File = ev.target?.files?.[0];
    if (!file) { return; }
    if (file.size > 1.8 * 1024 * 1024) { this.toastr.warning('', 'Up to about 2 MB here: send larger files through the API (text/csv)'); return; }
    file.text().then(text => this.api.sensorCsv(this.assetId, text))
      .then(r => { this.csvResult = `${r.accepted} readings for ${r.sensors} sensor${r.sensors === 1 ? '' : 's'}${r.unknown?.length ? `; columns not matched: ${r.unknown.join(', ')}` : ''}`; this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not read it'))
      .finally(() => { ev.target.value = ''; this.cd.markForCheck(); });
  }
}
