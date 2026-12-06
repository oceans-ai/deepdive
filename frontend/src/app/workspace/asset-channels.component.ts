import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { take } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';

/**
 * An asset's operating-state and alarm channels (functions/src/api/operations.ts; docs/OPERATIONS.md), in Details:
 * each named by its tag in the customer's systems, on the asset or a part, with its codes (what each state means,
 * which part each alarm concerns) as a CSV.
 */
@Component({
  selector: 'app-asset-channels',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ch" data-part="channels">
      <!-- Professional (features.ts): the teaser decides for itself, a lower edition or a build without it -->
      <dd-upsell feature="operations"></dd-upsell>
      @for (c of list; track c.id) {
        <div class="ch__row" [attr.data-channel]="c.id">
          <mat-icon>{{ c.kind === 'state' ? 'power_settings_new' : 'notifications_active' }}</mat-icon>
          <div class="ch__what"><b>{{ c.name }}</b><span class="muted">{{ c.kind === 'state' ? 'Operating states' : 'Alarm log' }} · source {{ c.source }}{{ c.tagId ? ' · at ' + tagName(c.tagId) : '' }} · {{ codeCount(c) }} codes</span></div>
          @if (canEdit) {
            <button mat-button type="button" (click)="edit(c)" data-act="ch-edit">Change</button>
            <button mat-icon-button type="button" (click)="remove(c)" [attr.aria-label]="'Remove ' + c.name" title="Remove it, with its events"><mat-icon>delete_outline</mat-icon></button>
          }
        </div>
      }
      @if (form) {
        <div class="ch__form" data-part="channel-form">
          <label>Name<input [(ngModel)]="form.name" [ngModelOptions]="{ standalone: true }" placeholder="e.g. Turbine state" data-field="ch-name"></label>
          <label>What it is<select [(ngModel)]="form.kind" [ngModelOptions]="{ standalone: true }" data-field="ch-kind">
            <option value="state">Operating states (Running, Stopped, Fault…)</option><option value="alarms">An alarm log</option></select></label>
          <label>Source tag<input [(ngModel)]="form.source" [ngModelOptions]="{ standalone: true }" placeholder="e.g. WTG01.STATE" data-field="ch-source"></label>
          @if (tags.length) { <div class="fld">At<app-tag-picker [tags]="tags" [(value)]="form.tagId"></app-tag-picker></div> }
          <label class="span">Its codes (optional): code, label, category (running, stopped, fault, curtailed, maintenance, other), severity (info, warning, fault, critical), tag (the part an alarm concerns)
            <textarea rows="5" [(ngModel)]="form.codesCsv" [ngModelOptions]="{ standalone: true }" data-field="ch-codes"></textarea></label>
          <div class="row span">
            <button mat-flat-button color="primary" type="button" (click)="save()" [disabled]="busy" data-act="ch-save">{{ form.id ? 'Save' : 'Add' }}</button>
            <button mat-button type="button" (click)="form = null">Cancel</button>
          </div>
        </div>
      }
      @if (canEdit && !form) { <div class="row"><button mat-stroked-button type="button" (click)="add()" data-act="ch-add"><mat-icon>add</mat-icon> Add a state or alarm channel</button></div> }
    </div>
  `,
  styles: [`.ch { display: flex; flex-direction: column; gap: 6px; } .ch__row { display: flex; gap: 10px; align-items: center; border: 1px solid var(--dd-line); border-radius: 8px; padding: 6px 10px; background: var(--dd-surface); }
    .ch__what { flex: 1; display: flex; flex-direction: column; font-size: .86rem; } .muted { color: var(--dd-ink-2); font-size: .78rem; }
    .ch__form { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; border: 1px dashed var(--dd-line); border-radius: 8px; padding: 10px; }
    .ch__form label, .ch__form .fld { display: flex; flex-direction: column; gap: 2px; font-size: .78rem; color: var(--dd-ink-2); } .span { grid-column: 1 / -1; }
    .ch__form input, .ch__form select, .ch__form textarea { padding: 5px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent; color: var(--dd-ink); font: inherit; font-size: .86rem; }
    .row { display: flex; gap: 8px; align-items: center; }`],
})
export class AssetChannelsComponent implements OnChanges {
  @Input() assetId: string;
  list: any[] = [];
  tags: any[] = [];
  canEdit = false;
  form: any = null;
  busy = false;
  private get api() { return this.backend.platformApi.environment; }
  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }
  ngOnChanges(): void {
    if (!this.assetId) { return; }
    this.load();
    this.backend.getAssetTags(this.assetId).pipe(take(1)).subscribe(t => { this.tags = t || []; this.cd.markForCheck(); }, () => null);
  }
  load(): void { this.api.channels(this.assetId).then(r => { this.list = r.channels || []; this.canEdit = !!r.canEdit; this.cd.markForCheck(); }).catch(() => null); }
  tagName(id: string): string { return this.tags.find(t => t.id === id)?.name || 'a tag'; }
  codeCount(c: any): number { return Object.keys(c.codes || {}).length; }
  add(): void { this.form = { name: '', kind: 'state', source: '', tagId: null, codesCsv: 'code,label,category\nRUN,Running,running\nSTOP,Stopped,stopped\nFAULT,Fault,fault' }; }
  edit(c: any): void {
    const rows = Object.entries(c.codes || {}).map(([k, v]: [string, any]) => [k, v.label || '', v.category || '', v.severity || '', v.tagId ? this.tagName(v.tagId) : ''].join(','));
    this.form = { id: c.id, name: c.name, kind: c.kind, source: c.source, tagId: c.tagId, codesCsv: ['code,label,category,severity,tag', ...rows].join('\n') };
  }
  save(): void {
    const f = this.form, body = { name: f.name, kind: f.kind, source: f.source, tagId: f.tagId || null, codesCsv: f.codesCsv?.trim() ? f.codesCsv : 'code' };
    this.busy = true;
    (f.id ? this.api.updateChannel(f.id, body) : this.api.addChannel(this.assetId, body))
      .then(() => { this.form = null; this.toastr.success('', 'Saved'); this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  remove(c: any): void {
    if (!confirm(`Remove ${c.name}, with its events?`)) { return; }
    this.api.removeChannel(c.id).then(() => this.load()).catch(e => this.toastr.error('', e?.message || 'Could not remove it'));
  }
}
