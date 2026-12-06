import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/** The cover's text fields, as the report templates name them (functions/src/api/templates.ts inspectionContext). */
const FIELDS: { key: string, label: string, placeholder: string, wide?: boolean }[] = [
  { key: 'reportTitle', label: 'Report title', placeholder: 'e.g. Annual blade inspection', wide: true },
  { key: 'documentNumber', label: 'Document number', placeholder: 'e.g. NWE-INS-2026-014' },
  { key: 'revision', label: 'Revision', placeholder: 'e.g. A' },
  { key: 'projectNumber', label: 'Project number', placeholder: '' },
  { key: 'contractNumber', label: 'Contract number', placeholder: '' },
  { key: 'author', label: 'Author', placeholder: 'Who wrote it' },
  { key: 'checker', label: 'Checked by', placeholder: '' },
  { key: 'approver', label: 'Approved by', placeholder: '' },
];
const LOGOS: { key: 'yourLogo' | 'clientLogo', label: string }[] = [
  { key: 'yourLogo', label: 'Your logo' }, { key: 'clientLogo', label: "The client's logo" },
];

/**
 * An inspection's report cover details (functions/src/api/report-cover.ts): the title, numbers, revision, date and
 * names the report templates put on the cover, header and revision table, and the two logos. On the Reports tab, in a
 * panel closed by default; filled-in fields are summed up while it is closed. Reports made from now on use them; a
 * locked or issued report keeps what it was locked with.
 */
@Component({
  selector: 'app-report-cover',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (loaded) {
      <app-panel key="report-cover" title="Cover details" [summary]="summary()" [defaultClosed]="true"
                 note="What the report templates put on the cover, in the header and in the revision table. New reports use them; a locked report keeps what it was locked with.">
        <div class="rc" data-part="report-cover">
          <div class="rc__grid">
            @for (f of fields; track f.key) {
              <mat-form-field appearance="outline" subscriptSizing="dynamic" [class.rc__wide]="f.wide">
                <mat-label>{{ f.label }}</mat-label>
                <input matInput [(ngModel)]="values[f.key]" [placeholder]="f.placeholder" [disabled]="!mayEdit" [attr.data-field]="f.key" maxlength="500">
              </mat-form-field>
            }
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>Date</mat-label>
              <input matInput type="date" [(ngModel)]="values['date']" [disabled]="!mayEdit" data-field="date">
            </mat-form-field>
          </div>
          <div class="rc__logos">
            @for (l of logos; track l.key) {
              <div class="rc__logo" [attr.data-logo]="l.key">
                <span class="rc__label">{{ l.label }}</span>
                @if (previews[l.key]) { <img [src]="previews[l.key]" [alt]="l.label"> } @else { <span class="hint">None</span> }
                @if (mayEdit) {
                  <label class="rc__pick"><input type="file" accept="image/png,image/jpeg,image/svg+xml" (change)="pick(l.key, $event)" hidden>
                    <mat-icon>upload</mat-icon> {{ previews[l.key] ? 'Change' : 'Add' }}</label>
                  @if (logoValues[l.key]) { <button mat-button (click)="clearLogo(l.key)" [attr.data-act]="'clear-' + l.key">Remove</button> }
                }
              </div>
            }
          </div>
          @if (mayEdit) {
            <div class="rc__save"><button mat-flat-button color="primary" (click)="save()" [disabled]="busy" data-act="save-cover">Save cover details</button></div>
          }
        </div>
      </app-panel>
    }`,
  styles: [`
    :host { display: block; margin: 0 16px; }
    .rc__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px 12px; }
    .rc__wide { grid-column: 1 / -1; }
    .rc__logos { display: flex; gap: 24px; flex-wrap: wrap; margin-top: 12px; }
    .rc__logo { display: flex; gap: 8px; align-items: center; }
    .rc__logo img { max-height: 40px; max-width: 160px; border: 1px solid var(--dd-line); border-radius: 3px; background: #fff; padding: 2px; }
    .rc__label { font-size: .78rem; color: var(--dd-ink-2); min-width: 90px; }
    .rc__logo .hint { font-size: .82rem; color: var(--dd-ink-3); }
    .rc__pick { display: inline-flex; gap: 4px; align-items: center; cursor: pointer; padding: 4px 10px; border: 1px solid var(--dd-line-strong);
                border-radius: var(--dd-radius-sm); font-size: .85rem; }
    .rc__pick mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .rc__save { display: flex; justify-content: flex-end; margin-top: 12px; }
  `],
})
export class ReportCoverComponent implements OnChanges {
  @Input() projectId = '';
  @Input() readOnly = false;
  readonly fields = FIELDS;
  readonly logos = LOGOS;
  loaded = false; busy = false; mayEdit = false;
  private id: string | null = null;
  values: Record<string, string> = {};
  logoValues: Record<string, { link: string, name: string } | null> = {};
  previews: Record<string, string> = {};

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  ngOnChanges(): void { if (this.projectId) { this.load(); } }

  private load(): void {
    this.backend.platformApi.htmlReports.cover(this.projectId).then(r => {
      const c = r.cover || {};
      this.id = r.cover?.id || null;
      this.mayEdit = !!r.mayEdit && !this.readOnly;
      this.values = {};
      for (const f of FIELDS) { this.values[f.key] = typeof c[f.key] === 'string' ? c[f.key] : ''; }
      this.values['date'] = dayOf(c.date);
      this.previews = {};
      for (const l of LOGOS) {
        this.logoValues[l.key] = c[l.key]?.link ? { link: c[l.key].link, name: c[l.key].name || '' } : null;
        if (this.logoValues[l.key]) { this.preview(l.key, this.logoValues[l.key]!.link); }
      }
      this.loaded = true; this.cd.markForCheck();
    }).catch(() => { this.loaded = false; this.cd.markForCheck(); });
  }

  private preview(key: string, path: string): void {
    this.backend.fileUrl(path).then(url => { this.previews[key] = url; this.cd.markForCheck(); }).catch(() => null);
  }

  /** "NWE-INS-2026-014 · Rev A · 3 Dec 2026" while the panel is closed. */
  summary(): string {
    const v = this.values;
    const parts = [v['documentNumber'], v['revision'] ? `Rev ${v['revision']}` : '', v['date']].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'Not filled in';
  }

  pick(key: 'yourLogo' | 'clientLogo', ev: Event): void {
    const file = (ev.target as HTMLInputElement).files?.[0];
    (ev.target as HTMLInputElement).value = '';
    if (!file) { return; }
    if (file.size > 10 * 1024 * 1024) { this.toastr.error('', 'A logo is an image up to 10 MB'); return; }
    this.busy = true; this.cd.markForCheck();
    this.backend.saveLogos({ name: file.name, link: '', file }).toPromise().then((r: any) => {
      this.logoValues[key] = { link: r.link, name: r.name || file.name };
      this.preview(key, r.link);
    }).catch(e => this.toastr.error('', e?.message || 'The logo could not be stored'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  clearLogo(key: string): void { this.logoValues[key] = null; delete this.previews[key]; this.cd.markForCheck(); }

  save(): void {
    const fields: any = { ...this.values };
    for (const l of LOGOS) { fields[l.key] = this.logoValues[l.key] || null; }
    this.busy = true; this.cd.markForCheck();
    this.backend.platformApi.htmlReports.saveCover(this.projectId, this.id, fields).then(r => {
      this.id = this.id || r.id;
      this.toastr.success('', 'Cover details saved');
    }).catch(e => this.toastr.error('', e?.message || 'Not saved')).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
}

/** A stored date (a day, an ISO time, or the API's { $time }) as YYYY-MM-DD for the date field. */
function dayOf(v: any): string {
  const s = typeof v === 'string' ? v : v?.$time || (v instanceof Date ? v.toISOString() : '');
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}
