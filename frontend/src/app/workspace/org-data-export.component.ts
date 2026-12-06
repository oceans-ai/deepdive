import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

const KIND_LABEL: Record<string, string> = { site: 'Sites', asset: 'Assets', tag: 'Tags', inspection: 'Inspections', finding: 'Findings' };

/**
 * An organisation's scheduled export to its own storage (integrations plan I2; functions/src/data-export.ts,
 * api/data-export.ts; docs/DATA-EXPORT.md), for its administrators: where (any S3 bucket), how often, what, and the
 * latest runs. Enterprise.
 */
@Component({
  selector: 'app-org-data-export',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .lead { color: var(--dd-ink-2); margin: 0 0 12px; font-size: 0.9rem; max-width: 80ch; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px 14px; margin: 6px 0 10px; }
    label.f { display: grid; gap: 3px; font-size: 0.8rem; color: var(--dd-ink-2); }
    input[type=text], input[type=password], select { font: inherit; font-size: 0.86rem; padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); color: var(--dd-ink-1, inherit); }
    .row { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; font-size: 0.86rem; margin: 6px 0; }
    .runs { list-style: none; padding: 0; margin: 6px 0 0; font-size: 0.84rem; }
    .runs li { padding: 4px 0; border-bottom: 1px solid var(--dd-line); }
    .bad { color: var(--dd-critical, #c62828); }
  `],
  template: `
    @if (v || refused) {
      <mat-card appearance="outlined" class="org-card" id="data-export">
        <h2>Data export</h2>
        <p class="lead">Your sites, assets, tags, inspections and findings written to your own storage every day or hour, for Snowflake, Databricks, BigQuery or Power BI.
          Any S3-compatible bucket. What is exported is what you may see.</p>
        <!-- below Enterprise, or a build without the paid features (its read refused): the teaser decides what it says -->
        @if (!v || v.tier !== 'enterprise') {
          <div data-part="export-edition"><dd-upsell feature="data-export"></dd-upsell></div>
        } @else {
          <div class="grid">
            <label class="f">Endpoint (empty: Amazon S3)<input type="text" [(ngModel)]="f.endpoint" placeholder="https://s3.eu-central-1.example.com" data-field="x-endpoint"></label>
            <label class="f">Region<input type="text" [(ngModel)]="f.region" placeholder="eu-central-1" data-field="x-region"></label>
            <label class="f">Bucket<input type="text" [(ngModel)]="f.bucket" data-field="x-bucket"></label>
            <label class="f">Folder in it<input type="text" [(ngModel)]="f.prefix" placeholder="deepdive" data-field="x-prefix"></label>
            <label class="f">Access key<input type="text" [(ngModel)]="f.accessKeyId" autocomplete="off" data-field="x-key"></label>
            <label class="f">Secret{{ secretNote }}<input type="password" [(ngModel)]="f.secretAccessKey" autocomplete="new-password" [placeholder]="v.dataExport?.target?.secretSet ? 'Kept: type to replace' : ''" data-field="x-secret"></label>
          </div>
          <div class="row">
            <label><input type="checkbox" [(ngModel)]="f.forcePathStyle"> Path-style addresses</label>
            <select [(ngModel)]="f.every" aria-label="How often" data-field="x-every"><option value="daily">Every day</option><option value="hourly">Every hour</option></select>
            <select [(ngModel)]="f.format" aria-label="Format" data-field="x-format"><option value="csv">CSV (gzip)</option><option value="ndjson">JSON lines (gzip)</option></select>
            @for (k of v.kinds; track k) { <label><input type="checkbox" [checked]="kinds.has(k)" (change)="toggle(k)" [attr.data-kind]="k"> {{ label(k) }}</label> }
            <label><input type="checkbox" [(ngModel)]="f.enabled" data-field="x-enabled"> On</label>
          </div>
          <div class="row">
            <button mat-flat-button color="primary" (click)="save()" [disabled]="busy || !f.bucket || !f.accessKeyId" data-act="x-save">Save</button>
            <button mat-stroked-button (click)="test()" [disabled]="busy || !v.dataExport" data-act="x-test">Test</button>
            <button mat-stroked-button (click)="run()" [disabled]="busy || !v.dataExport" data-act="x-run">Export now</button>
            @if (v.dataExport) { <button mat-button color="warn" (click)="stop()" [disabled]="busy">Stop and forget</button> }
            @if (tested) { <span [class.bad]="!tested.ok" data-part="x-tested">{{ tested.ok ? 'Written: ' + tested.key : tested.error }}</span> }
          </div>
          @if (v.runs.length) {
            <ul class="runs" data-part="x-runs">
              @for (r of v.runs.slice(0, 5); track r.id) {
                <li [attr.data-status]="r.status">{{ when(r.startedAt) }} · <span [class.bad]="r.status === 'failed'">{{ r.status === 'done' ? rows(r) + ' rows in ' + r.files.length + ' files' : r.error }}</span></li>
              }
            </ul>
          }
        }
      </mat-card>
    }
  `,
})
export class OrgDataExportComponent implements OnChanges {
  /** Its read refused for the edition (a build without the paid features): the card shows the teaser. */
  refused = false;
  @Input() orgId = '';
  v: { dataExport: any, runs: any[], tier: string, kinds: string[] } | null = null;
  f: any = {};
  kinds = new Set<string>();
  busy = false;
  tested: { ok: boolean, key?: string, error?: string } | null = null;

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }
  private get api() { return this.backend.platformApi.identity; }

  ngOnChanges(): void { if (this.orgId) { this.load(); } }

  get secretNote(): string { const t = this.v?.dataExport?.target; return t?.secretSet ? ` (ends …${t.secretLast4 || ''})` : ''; }
  label(k: string): string { return KIND_LABEL[k] || k; }
  toggle(k: string): void { this.kinds.has(k) ? this.kinds.delete(k) : this.kinds.add(k); }
  when(t: any): string { const d = new Date(t?.$time || t); return isNaN(+d) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  rows(r: any): number { return (r.files || []).reduce((s: number, f: any) => s + (f.rows || 0), 0); }

  private load(): Promise<void> {
    return this.api.dataExport(this.orgId).then(v => {
      this.v = v;
      const x = v.dataExport, t = x?.target || {};
      this.f = { endpoint: t.endpoint || '', region: t.region || '', bucket: t.bucket || '', prefix: t.prefix || '', accessKeyId: t.accessKeyId || '', secretAccessKey: '',
                 forcePathStyle: !!t.forcePathStyle, every: x?.every || 'daily', format: x?.format || 'csv', enabled: x ? x.enabled !== false : true };
      this.kinds = new Set(x?.kinds || v.kinds);
    }).catch(e => { this.v = null; this.refused = e?.code === 'edition' || e?.status === 403; }).finally(() => this.cd.markForCheck());
  }

  private run$(p: Promise<any>, done: string, after?: (r: any) => void): void {
    this.busy = true;
    p.then(r => { after?.(r); if (done) { this.toastr.success('', done); } return this.load(); })
      .catch(e => this.toastr.error(e?.message || 'Could not do that', 'Data export'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  save(): void {
    const { every, format, enabled, ...target } = this.f;
    this.run$(this.api.setDataExport(this.orgId, { every, format, enabled, kinds: [...this.kinds], target }), 'Data export saved');
  }
  test(): void { this.run$(this.api.testDataExport(this.orgId), '', r => { this.tested = r; }); }
  run(): void { this.run$(this.api.runDataExport(this.orgId), 'Export started: it shows in your tasks'); }
  stop(): void { if (confirm('Stop exporting and forget where to?')) { this.run$(this.api.stopDataExport(this.orgId), 'Data export stopped'); } }
}
