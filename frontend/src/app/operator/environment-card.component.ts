import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * The operators' Environmental data card (/operator; functions/src/api/environment.ts, docs/ENVIRONMENT.md): where the
 * installation's weather, air and sea data comes from (Open-Meteo's free API for non-commercial use only, a subscription
 * key, or the installation's own Open-Meteo server), how often at most any organisation's data is fetched, how far back
 * a new asset's data goes, how long hourly values are kept; a test fetch; what is held and the last run; disaster alerts read so far (GDACS).
 */
@Component({
  selector: 'app-environment-card',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>Environmental data</h2>
    <p class="sub">Weather, air quality (dust, pollutants) and sea conditions at every placed asset, hourly: for its timeline, its inspections and
      learning why assets degrade. Organisations can also connect their own licensed provider or sensors.</p>
    @if (v) {
      <div class="modes" role="radiogroup" aria-label="Source">
        @for (m of modes; track m.id) {
          <label class="mode" [class.on]="form.mode === m.id" [attr.data-mode]="m.id">
            <input type="radio" name="envmode" [value]="m.id" [(ngModel)]="form.mode"> <b>{{ m.title }}</b><span>{{ m.text }}</span></label>
        }
      </div>
      @if (form.mode === 'public') {
        <p class="warn" data-part="free-warning">Open-Meteo's free API may not be used by a business, not even internally or at small scale. For production,
          choose a subscription or your own Open-Meteo server.</p>
      }
      @if (form.mode === 'public' && v.mode !== 'public') {
        <label class="tick"><input type="checkbox" [(ngModel)]="form.nonCommercial" data-field="non-commercial"> {{ v.nonCommercialWords }}</label>
      }
      @if (form.mode === 'commercial') {
        <label class="fld">Open-Meteo subscription key <input type="password" [(ngModel)]="form.apiKey" [placeholder]="v.keyHint ? 'Kept (' + v.keyHint + '): type to replace' : 'Your key'" data-field="key"></label>
      }
      @if (form.mode === 'self-hosted') {
        <label class="fld">Your Open-Meteo server <input [(ngModel)]="form.baseUrl" placeholder="https://weather.example.com" data-field="base-url"></label>
      }
      @if (form.mode !== 'off') {
        <div class="grid">
          <label class="fld">At most every <select [(ngModel)]="form.minHours" data-field="min-hours">@for (h of v.allowedHours; track h) { <option [ngValue]="h">{{ h }} hour{{ h === 1 ? '' : 's' }}</option> }</select></label>
          <label class="fld">New assets go back <input type="number" min="1" [(ngModel)]="form.backfillDays" data-field="backfill"> days</label>
          <label class="fld">Keep hourly values <input type="number" min="1" [(ngModel)]="form.retentionYears" data-field="retention"> years (daily summaries forever)</label>
        </div>
      }
      <div class="row">
        <button mat-flat-button color="primary" (click)="save()" [disabled]="busy" data-act="save">Save</button>
        @if (v.mode !== 'off') {
          <button mat-stroked-button (click)="test()" [disabled]="busy" data-act="test">Test a fetch</button>
          <button mat-stroked-button (click)="run()" [disabled]="busy" data-act="run">Fetch now</button>
          <button mat-stroked-button (click)="disasters()" [disabled]="busy || v.disasters?.reading" data-act="disasters">Read disaster alerts now</button>
        }
      </div>
      @if (tested) { <p class="sub" data-part="tested">{{ tested }}</p> }
      @if (v.held) {
        <p class="sub" data-part="held">Held: {{ v.held.cells }} weather cells, {{ v.held.days }} days ({{ v.held.hourlyDays }} hourly), {{ v.held.mb }} MB,
          {{ v.held.oldest }} to {{ v.held.newest }}{{ v.held.errors ? ' · ' + v.held.errors + ' with errors' : '' }}.
          @if (v.lastRun) { Last run {{ when(v.lastRun.at) }}: {{ v.lastRun.cells }} cells, {{ v.lastRun.days }} days. }</p>
      }
      @if (v.mode !== 'off' && v.disasters) {
        <p class="sub" data-part="disasters">Disasters reported near assets (GDACS, read nightly):
          @if (v.disasters.reading) { reading now… }
          @else if (v.disasters.through) { read up to {{ v.disasters.through }}{{ v.disasters.backfill ? ', going back through older years' : '' }}, {{ when(v.disasters.at) }}. }
          @else { not read yet. }
          @if (v.disasters.pending.length) { <span [title]="v.disasters.pending.join(', ')">{{ v.disasters.pending.length }} cyclone(s) waiting for GDACS to give their track: tried again each night.</span> }</p>
      }
      <app-org-weather-provider scope="installation" [canEdit]="true"></app-org-weather-provider>
      <p class="credit">{{ v.attribution }}. Tier: {{ v.tier }} (Community fetches daily; Professional and Enterprise organisations can choose more often).</p>
    }
    @if (ss) {
      <div class="ss" data-part="sensor-storage" [attr.data-engine]="ss.engine">
        <h3>Sensor readings</h3>
        <p class="sub">Raw readings kept {{ ss.rawDays }} days ({{ ss.engine === 'timescaledb' ? 'TimescaleDB ' + (ss.version || '') + ', compressed after 7 days' : 'plain Postgres; with TimescaleDB in the database: compressed, two years' }}),
          hourly summaries for good, and every complete day archived to the file store, so raw readings past that are read back from there.</p>
        <p class="sub">{{ ss.raw.rows.toLocaleString() }} raw readings · {{ ss.hours.rows.toLocaleString() }} hours ·
          archive: {{ ss.archive.days }} days, {{ mb(ss.archive.bytes) }}{{ ss.archive.waiting ? ', ' + ss.archive.waiting + ' waiting' : '' }}{{ ss.archive.last ? ', last ' + when(ss.archive.last) : '' }}
          @if (ss.compression) { · compressed {{ ss.compression.compressed }} of {{ ss.compression.chunks }} chunks ({{ mb(ss.compression.before) }} → {{ mb(ss.compression.after) }}) }</p>
        @if (ss.advice; as a) {
          <p class="sub advice" [attr.data-advice]="a.level" data-part="timeseries-advice">
            @switch (a.level) {
              @case ('recommended') { <b>TimescaleDB recommended.</b> }
              @case ('approaching') { <b>Approaching the level where TimescaleDB pays off.</b> }
              @case ('in-use') { TimescaleDB in use. }
              @default { Plain Postgres is enough here. }
            }
            About {{ a.perDay.toLocaleString() }} readings a day ({{ (a.projectedRows / 1e6).toFixed(a.projectedRows < 1e7 ? 2 : 0) }} million kept over {{ ss.rawDays }} days; the table {{ mb(a.tableBytes) }}),
            {{ (a.share * 100).toFixed(0) }} % of the level where it is recommended.
            @if (a.level === 'recommended' || a.level === 'approaching') {
              Run the database with the TimescaleDB extension and restart: readings are then compressed (about 8×) and kept two years. It is your choice to license it:
              the Timescale License lets you run it yourself, not offer it as a hosted database. docs/SENSOR-STORAGE.md.
            }
          </p>
        }
        <button mat-stroked-button type="button" (click)="archiveNow()" [disabled]="busy" data-act="archive-now">Archive now</button>
      </div>
    }
  `,
  styles: [`
    .modes { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); margin: 8px 0; }
    .mode { display: flex; flex-direction: column; gap: 2px; border: 1px solid var(--dd-line); border-radius: 8px; padding: 10px 12px; cursor: pointer; font-size: 0.84rem; }
    .mode.on { border-color: var(--dd-primary); background: var(--dd-primary-soft); }
    .mode span { color: var(--dd-ink-2); font-size: 0.78rem; } .mode input { display: none; }
    .warn { font-size: 0.84rem; color: var(--dd-critical, #d03b3b); margin: 4px 0; }
    .tick { display: flex; gap: 8px; font-size: 0.85rem; margin: 6px 0; }
    .grid { display: flex; flex-wrap: wrap; gap: 12px; margin: 8px 0; }
    .fld { display: flex; align-items: center; gap: 6px; font-size: 0.85rem; flex-wrap: wrap; }
    .fld input, .fld select { padding: 5px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent; color: inherit; font: inherit; }
    .fld input[type=number] { width: 80px; }
    .row { display: flex; gap: 8px; margin: 8px 0; }
    .advice[data-advice=recommended] { color: var(--dd-danger, #b3261e); } .advice[data-advice=approaching] { color: #b26a00; }
    .ss { border-top: 1px solid var(--dd-line); margin-top: 14px; padding-top: 6px; } .ss h3 { margin: 4px 0; font-size: .95rem; }
    .sub { color: var(--dd-ink-2); font-size: 0.82rem; } .credit { color: var(--dd-ink-3); font-size: 0.74rem; margin: 4px 0 0; }
  `],
})
export class EnvironmentCardComponent implements OnInit {
  v: any = null;
  form: any = {};
  busy = false;
  tested = '';
  readonly modes = [
    { id: 'off', title: 'Off', text: 'No environmental data is fetched.' },
    { id: 'public', title: 'Open-Meteo, free (evaluation only)', text: 'For evaluating deepdive and non-commercial use only. Not for use by a business, not even internally.' },
    { id: 'commercial', title: 'Open-Meteo, subscription', text: 'For business use: its API with your subscription key (includes a commercial licence).' },
    { id: 'self-hosted', title: 'Your own Open-Meteo server', text: 'For business use without a fee: open source (AGPLv3), the data CC BY 4.0; no limits, nothing leaves your network.' },
  ];

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  ngOnInit(): void { this.load(); }
  ss: any = null;
  private load(): void {
    this.backend.platformApi.environment.operator().then(v => this.show(v)).catch(() => null);
    this.backend.platformApi.environment.sensorStorage().then(v => { this.ss = v; this.cd.markForCheck(); }).catch(() => null);
  }
  mb(b: number): string { return b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e3) + ' kB'; }
  archiveNow(): void {
    this.busy = true;
    this.backend.platformApi.environment.archiveSensors()
      .then(r => { this.toastr.success('', `${r.archived} days archived (${r.rows} readings); ${r.pruned} past retention removed`); this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not archive'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  private show(v: any): void {
    this.v = v;
    this.form = { mode: v.mode, baseUrl: v.baseUrl || '', apiKey: '', minHours: v.minHours, backfillDays: v.backfillDays, retentionYears: v.retentionYears, nonCommercial: false };
    this.cd.markForCheck();
  }
  when(t: any): string { const d = new Date(t?.$time || t); return isNaN(+d) ? '' : d.toLocaleString(); }

  save(): void {
    this.busy = true;
    this.backend.platformApi.environment.setOperator(this.form)
      .then(v => { this.show(v); this.toastr.success('', 'Saved'); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  test(): void {
    this.busy = true; this.tested = '';
    this.backend.platformApi.environment.test(55.5, 7.5)
      .then(r => this.tested = r.ok ? `It works: ${r.values} measurements for ${r.day} at a North Sea test point (grid ${r.grid.lat.toFixed(2)}, ${r.grid.lon.toFixed(2)}).` : `It failed: ${r.error}`)
      .catch(e => this.tested = e?.message || 'It failed')
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  disasters(): void {
    this.busy = true;
    this.backend.platformApi.environment.disasters()
      .then(() => { this.toastr.info('', 'Reading GDACS: it can take up to ten minutes'); this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not start'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  run(): void {
    this.busy = true;
    this.backend.platformApi.environment.run()
      .then(r => { this.toastr.success('', `${r.cells} cells, ${r.days} days fetched${r.errors.length ? `; ${r.errors.length} failed` : ''}`); this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not fetch'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
}
