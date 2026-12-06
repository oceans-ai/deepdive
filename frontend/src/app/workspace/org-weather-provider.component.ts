import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * A licensed weather provider: an organisation's own (Admin › Organisation; scope 'org'; step E2b) or the installation's
 * (the Operator page; scope 'installation'; E2c) (functions/src/environment/providers.ts):
 * a ready connector (Open-Meteo under its own licence, Meteomatics, Visual Crossing) or any JSON API mapped by hand;
 * the key sealed (never shown again); a test that says which measurements came; the licence statement; what it has
 * given so far; removing it removes its data. Professional and Enterprise.
 */
@Component({
  selector: 'app-org-weather-provider',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (v) {
      <div class="wp" data-card="weather-provider">
        @if (scope === 'installation') {
          <h3>A licensed weather provider</h3>
          <p class="lead">If the organisation running this installation licenses weather data (Meteomatics, Visual Crossing, a national weather
            service, any JSON API), it can be used for every organisation's assets before Open-Meteo; what it doesn't give (air quality, the sea…)
            still comes from Open-Meteo. An organisation's own provider still comes first for its own assets.</p>
        } @else {
          <h3>Your own weather provider</h3>
          <p class="lead">If your organisation licenses weather data (for example a provider with stations near your sites), its data can be
            used for your assets first; what it doesn't give still comes from this installation's sources. Only your organisation's assets show it.</p>
        }
        @if (scope === 'org') { <p class="now" data-part="wp-now">{{ nowText() }}</p> }
        @if (!v.allowed) {
          <div data-part="wp-tier"><dd-upsell feature="weather-providers"></dd-upsell></div>
        } @else if (v.provider && !editing) {
          <div class="sum" data-part="wp-summary">
            <div><b>{{ v.provider.label }}</b> <span class="muted">· {{ connectorLabel(v.provider.connector) }}{{ v.provider.keyHint ? ' · key ' + v.provider.keyHint : '' }}
              · history {{ v.provider.historyDays }} days · {{ v.provider.enabled ? 'on' : 'off' }}</span></div>
            @if (v.status) {
              <div class="muted" data-part="wp-status">{{ v.status.cells }} weather cells, {{ v.status.days }} days{{ v.status.newest ? ', ' + v.status.oldest + ' to ' + v.status.newest : '' }}
                @if (v.status.errors) { <span class="err">· {{ v.status.errors }} failing: {{ v.status.lastError }}</span> }</div>
            }
            @if (v.provider.declaration) { <div class="muted small">Licence confirmed {{ when(v.provider.declaration.at) }}.</div> }
          </div>
          @if (canEdit) {
            <div class="row">
              <button mat-stroked-button type="button" (click)="startEdit()" data-act="wp-edit">Change</button>
              <button mat-stroked-button type="button" (click)="test(false)" [disabled]="busy" data-act="wp-test">Test</button>
              <button mat-stroked-button type="button" (click)="run()" [disabled]="busy || !v.provider.enabled" data-act="wp-run">Fetch now</button>
              <button mat-stroked-button type="button" (click)="toggle()" [disabled]="busy" data-act="wp-toggle">{{ v.provider.enabled ? 'Switch off' : 'Switch on' }}</button>
              <button mat-button color="warn" type="button" (click)="remove()" [disabled]="busy" data-act="wp-remove">Remove, with its data</button>
            </div>
          }
        } @else if (!editing) {
          <p class="note" data-part="wp-none">{{ noneText() }}</p>
          @if (canEdit) { <button mat-stroked-button type="button" (click)="startEdit()" data-act="wp-add">Add your provider</button> }
        } @else {
          <div class="form" data-part="wp-form">
            <label class="fld">Provider
              <select [(ngModel)]="d.connector" data-field="wp-connector">
                @for (c of v.connectors; track c.key) { <option [value]="c.key">{{ c.label }}</option> }
              </select></label>
            <p class="muted small">{{ connectorNote(d.connector) }}</p>
            <label class="fld">Name shown<input [(ngModel)]="d.label" [placeholder]="connectorLabel(d.connector)" data-field="wp-label"></label>
            @if (d.connector === 'open-meteo') {
              <label class="fld">Your own server<input [(ngModel)]="d.baseUrl" placeholder="https://… (empty: Open-Meteo's hosted API with your key)" data-field="wp-base"></label>
            }
            @if (d.connector === 'meteomatics' || (d.connector === 'custom' && d.custom.auth === 'basic')) {
              <label class="fld">Username<input [(ngModel)]="d.user" autocomplete="off" data-field="wp-user"></label>
            }
            @if (d.connector !== 'custom' || d.custom.auth !== 'none') {
              <label class="fld">{{ d.connector === 'meteomatics' || d.custom.auth === 'basic' ? 'Password' : 'Key' }}
                <input type="password" [(ngModel)]="d.apiKey" autocomplete="new-password" [placeholder]="v.provider?.keyHint && v.provider.connector === d.connector ? 'Kept (' + v.provider.keyHint + ') unless you give a new one' : ''" data-field="wp-key"></label>
            }
            @if (d.connector === 'custom') {
              <label class="fld">Address<input [(ngModel)]="d.custom.url" placeholder="https://api.example.com/hourly?lat={lat}&lon={lon}&from={start}&to={end}" data-field="wp-url"></label>
              <div class="pair">
                <label class="fld">Key sent
                  <select [(ngModel)]="d.custom.auth" data-field="wp-auth">
                    <option value="none">not at all (or as {{ '{' }}key{{ '}' }} in the address)</option><option value="query">in the address</option>
                    <option value="header">in a header</option><option value="bearer">as a bearer token</option><option value="basic">as username and password</option>
                  </select></label>
                @if (d.custom.auth === 'query' || d.custom.auth === 'header') { <label class="fld">named<input [(ngModel)]="d.custom.keyName" [placeholder]="d.custom.auth === 'query' ? 'key' : 'x-api-key'" data-field="wp-keyname"></label> }
              </div>
              <div class="pair">
                <label class="fld">Its answer has
                  <select [(ngModel)]="d.custom.shape" data-field="wp-shape"><option value="rows">a list of hours</option><option value="columns">a list of times and one list per measurement</option></select></label>
                @if (d.custom.shape === 'rows') { <label class="fld">the list at<input [(ngModel)]="d.custom.list" placeholder="data.hours (days[].hours[] for lists in lists)" data-field="wp-list"></label> }
                <label class="fld">time at<input [(ngModel)]="d.custom.time" [placeholder]="d.custom.shape === 'rows' ? 'time' : 'hourly.time'" data-field="wp-time"></label>
              </div>
              <div class="map">
                <div class="muted small">Where each measurement is (a field of each hour, or the path to its list), and a factor to its unit here (e.g. km/h to m/s: 0.27778).</div>
                @for (f of d.fields; track $index; let i = $index) {
                  <div class="pair" [attr.data-map]="i">
                    <select [(ngModel)]="f.key" aria-label="Measurement">@for (x of v.variables; track x.key) { <option [value]="x.key">{{ x.label }} ({{ x.unit }})</option> }</select>
                    <input [(ngModel)]="f.path" placeholder="field or path" aria-label="Where">
                    <input [(ngModel)]="f.factor" placeholder="× 1" class="narrow" aria-label="Factor">
                    <button mat-icon-button type="button" (click)="d.fields.splice(i, 1)" aria-label="Remove"><mat-icon>close</mat-icon></button>
                  </div>
                }
                <button mat-button type="button" color="primary" (click)="d.fields.push({ key: 'temp', path: '', factor: '' })" data-act="wp-add-field"><mat-icon>add</mat-icon> A measurement</button>
              </div>
            }
            @if (scope === 'installation') {
              <label class="fld">Licence held by<input [(ngModel)]="d.holder" placeholder="The organisation running this installation" data-field="wp-holder"></label>
            }
            <label class="fld">History to fetch
              <select [(ngModel)]="d.historyDays" data-field="wp-history">
                <option [ngValue]="0">none: from now on</option><option [ngValue]="30">30 days</option><option [ngValue]="365">a year</option><option [ngValue]="730">two years</option>
              </select></label>
            <p class="muted small">History usually counts against your provider's quota.</p>
            <label class="fld">Credit shown<input [(ngModel)]="d.attribution" placeholder="As your licence asks, e.g. Weather data © Provider" data-field="wp-credit"></label>
            <label class="tick"><input type="checkbox" [(ngModel)]="d.licensed" data-field="wp-licensed"> {{ licenceWords() }}</label>
            <div class="row">
              <button mat-stroked-button type="button" (click)="test(true)" [disabled]="busy" data-act="wp-test-draft">Test</button>
              <button mat-flat-button color="primary" type="button" (click)="save()" [disabled]="busy || !d.licensed" data-act="wp-save">Save</button>
              <button mat-button type="button" (click)="editing = false" data-act="wp-cancel">Cancel</button>
            </div>
          </div>
        }
        @if (tested) { <p class="tested" [class.err]="!tested.ok" data-part="wp-tested">{{ testedText() }}</p> }
      </div>
    }
  `,
  styles: [`.wp { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--dd-line); } h3 { margin: 0 0 4px; font-size: 1rem; }
    .lead, .note { font-size: 0.84rem; color: var(--dd-ink-2); } .muted { color: var(--dd-ink-2); } .small { font-size: 0.78rem; margin: 2px 0 6px; }
    .sum { display: flex; flex-direction: column; gap: 3px; font-size: 0.86rem; margin: 6px 0 8px; } .err { color: var(--dd-danger, #b3261e); }
    .row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
    .form { display: flex; flex-direction: column; gap: 8px; max-width: 760px; }
    .fld { display: flex; align-items: center; gap: 8px; font-size: 0.86rem; flex: 1; }
    .fld input, .fld select, .pair input, .pair select { flex: 1; padding: 5px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent; color: inherit; font: inherit; min-width: 0; }
    .pair { display: flex; gap: 8px; align-items: center; } .narrow { max-width: 90px; }
    .map { border: 1px dashed var(--dd-line); border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
    .tick { display: flex; gap: 8px; align-items: flex-start; font-size: 0.84rem; } .tick input { margin-top: 3px; }
    .tested { font-size: 0.84rem; margin: 8px 0 0; }
    .now { font-size: 0.86rem; margin: 4px 0 8px; padding: 6px 10px; border-left: 3px solid var(--dd-primary); background: var(--dd-surface); }`],
})
export class OrgWeatherProviderComponent implements OnChanges {
  @Input() orgId: string;
  @Input() orgName = '';
  @Input() canEdit = false;
  /** 'org': an organisation's own (Admin › Organisation); 'installation': the installation's (the Operator page). */
  @Input() scope: 'org' | 'installation' = 'org';
  v: any = null;
  d: any = null;
  editing = false;
  busy = false;
  tested: any = null;
  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }
  private get api() { return this.backend.platformApi.environment; }
  ngOnChanges(): void { if (this.orgId || this.scope === 'installation') { this.load(); } }
  load(): void { this.api.providerOf(this.scope, this.orgId).then(v => { this.v = v; this.cd.markForCheck(); }).catch(() => null); }
  /** Where the organisation's assets' weather data comes from now. */
  nowText(): string {
    const under: string[] = this.v?.underneath || [];
    const chain = under.join(', then ');
    if (this.v?.provider?.enabled) { return `Your assets' weather data comes from ${this.v.provider.label} first${chain ? `, then ${chain} for what it doesn't give` : ''}.`; }
    if (!chain) { return 'This installation has no source of weather data yet: its operators choose one, or you can add your own provider.'; }
    return `Your assets' weather data comes from ${chain}, chosen by this installation's operators.${this.v?.allowed ? ' To use your own licensed provider first, add it below.' : ''}`;
  }
  noneText(): string {
    return this.scope === 'installation' ? 'None: assets use Open-Meteo (above).' : 'You have no provider of your own.';
  }
  connectorLabel(k: string): string { return this.v?.connectors?.find((c: any) => c.key === k)?.label || k; }
  connectorNote(k: string): string { return this.v?.connectors?.find((c: any) => c.key === k)?.note || ''; }
  when(t: any): string { const d = new Date(t?.$time || t); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(); }
  licenceWords(): string {
    const words = String(this.v?.licenceWords || '').split('{provider}').join(this.d?.label || this.connectorLabel(this.d?.connector));
    return this.scope === 'installation' && this.d?.holder ? words.split(this.v.holder).join(this.d.holder) : words;
  }

  startEdit(): void {
    const p = this.v.provider || {};
    const c = p.custom || { url: '', auth: 'query', keyName: '', shape: 'rows', list: '', time: '', fields: {} };
    this.d = { connector: p.connector || 'open-meteo', label: p.label || '', baseUrl: p.baseUrl || '', user: p.user || '', apiKey: '', historyDays: p.historyDays ?? 30,
               attribution: p.attribution || '', licensed: false, custom: { ...c }, holder: p.holder || (this.v.holder?.startsWith('The organisation running') ? '' : this.v.holder) || '',
               fields: Object.entries(c.fields || {}).map(([key, f]: any) => ({ key, path: f.path, factor: f.factor ?? '' })) };
    if (!this.d.fields.length) { this.d.fields.push({ key: 'temp', path: '', factor: '' }); }
    this.editing = true; this.tested = null;
  }
  private body(): any {
    const d = this.d;
    return { ...(this.scope === 'installation' ? { holder: d.holder } : {}), connector: d.connector, label: d.label, baseUrl: d.baseUrl, user: d.user, apiKey: d.apiKey, historyDays: d.historyDays, attribution: d.attribution, licensed: d.licensed,
             ...(d.connector === 'custom' ? { custom: { ...d.custom, fields: Object.fromEntries(d.fields.filter((f: any) => f.path).map((f: any) => [f.key, { path: f.path, ...(f.factor !== '' && f.factor !== null ? { factor: Number(f.factor) } : {}) }])) } } : {}) };
  }
  testedText(): string {
    const t = this.tested;
    if (!t.ok) { return `It failed: ${t.error || t.message}`; }
    return `It works: ${t.measurements.length} measurements for ${t.day} at ${Number(t.lat).toFixed(2)}, ${Number(t.lon).toFixed(2)} (${t.hours} hours): ${t.measurements.map((k: string) => this.v.variables.find((x: any) => x.key === k)?.label || k).join(', ')}.`;
  }
  test(draft: boolean): void {
    this.busy = true; this.tested = null;
    this.api.testProviderOf(this.scope, this.orgId, draft ? this.body() : {})
      .then(t => this.tested = t).catch(e => this.tested = { ok: false, error: e?.message })
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  save(): void {
    this.busy = true;
    this.api.setProviderOf(this.scope, this.orgId, this.body())
      .then(() => { this.toastr.success('', 'Your provider is saved: its data is fetched within the hour'); this.editing = false; this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  toggle(): void {
    this.busy = true;
    this.api.setProviderOf(this.scope, this.orgId, { connector: this.v.provider.connector, enabled: !this.v.provider.enabled })
      .then(() => this.load()).catch(e => this.toastr.error('', e?.message || 'Could not change it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  run(): void {
    this.busy = true;
    this.api.runProviderOf(this.scope, this.orgId)
      .then(r => { this.toastr.success('', `${r.cells} cells, ${r.days} days fetched${r.errors.length ? `; ${r.errors.length} failed: ${r.errors[0]}` : ''}`); this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not fetch'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  remove(): void {
    if (!confirm(`Remove ${this.v.provider.label}, and all the data it gave? ${this.scope === 'installation' ? 'Assets then use Open-Meteo.' : 'Your assets then use this installation\'s sources.'}`)) { return; }
    this.busy = true;
    this.api.removeProviderOf(this.scope, this.orgId)
      .then(r => { this.toastr.success('', `Removed, with its ${r.days} days of data`); this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not remove it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
}
