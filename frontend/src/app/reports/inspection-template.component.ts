import { Component, ChangeDetectionStrategy, Input, OnChanges } from '@angular/core';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { FindingsExportDialogComponent } from './findings-export-dialog.component';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

const BECAUSE: Record<string, string> = {
  inspection: 'chosen for this inspection', asset: 'set for this asset', site: 'set for this site', standard: 'set for this inspection\'s standard',
  'asset type': 'set for this asset type', industry: 'set for this industry', 'organisation default': 'the organisation\'s default',
  starter: 'the built-in starting template (none of your templates applies yet)',
};

/**
 * Which HTML report template an inspection's reports use, and why (the reports plan, R2;
 * functions/src/api/template-library.ts resolveFor): the inspection's team can choose another of the organisation's
 * published templates (or the site's version), or go back to what applies, and preview the report as a PDF.
 */
@Component({
  selector: 'app-inspection-template',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (info) {
      <div class="it" data-part="inspection-template">
        <mat-icon>article</mat-icon>
        <div class="it__what"><span class="it__label">{{ kind === 'daily' ? 'Daily report template' : 'Report template' }}</span>
          <b data-part="template-title">{{ info.title }}</b>@if (info.version) { <span class="mono"> v{{ info.version }}</span> }
          <span class="it__why" data-part="because">{{ because(info.because) }}</span></div>
        @if (info.mayChoose && !readOnly) {
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="it__pick"><mat-label>Use another</mat-label>
            <mat-select [value]="info.own?.parentId || null" (selectionChange)="choose($event.value)" data-part="choose">
              <mat-option [value]="null">What applies{{ info.own ? '' : ' (now)' }}</mat-option>
              @for (c of info.choices; track c.id) { <mat-option [value]="c.id">{{ c.title }}{{ c.level === 'site' ? ' (this site)' : '' }}</mat-option> }
            </mat-select></mat-form-field>
        }
        @if (info.mayChoose && !readOnly && (info.own || info.templateId)) {
          <button mat-stroked-button (click)="editOwn()" [disabled]="busy" data-act="edit-own" [title]="info.own?.changed ? 'Change the sections of this inspection' : 'Change the sections for this inspection only (the brand stays)'">
            <mat-icon>tune</mat-icon> {{ info.own?.changed ? 'Edit its sections' : 'Adjust for this inspection' }}</button>
        }
        @if (kind !== 'daily') {
          <button mat-stroked-button (click)="exportFindings()" data-act="export-findings" title="The findings to Excel or CSV, with the columns you choose">
            <mat-icon>table_view</mat-icon> Export findings</button>
        }
        <button mat-stroked-button (click)="preview()" [disabled]="busy" data-act="preview-template"><mat-icon>visibility</mat-icon> Preview PDF</button>
        @if (info.mayChoose && !readOnly && kind !== 'daily') {
          <button mat-flat-button color="primary" (click)="make()" [disabled]="busy" data-act="make-html-report"><mat-icon>note_add</mat-icon> New report from template</button>
        }
      </div>
      @if (reports.length && kind !== 'daily') {
        <div class="hr-list" data-part="html-reports">
          @for (r of reports; track r.id) {
            <a class="hr-row" [routerLink]="['/dashboard/reports', r.id]" [attr.data-report]="r.name">
              <mat-icon>description</mat-icon><b>{{ r.name }}</b>
              <span class="dd-status {{ chip(r.status) }}">{{ r.status }}</span>
              @if (r.revision) { <span class="mono">Rev {{ r.revision }}</span> }
              <span class="when">{{ (r.issuedAt || r.createdDate?.$time || r.createdDate) | date:'d MMM y' }}</span>
            </a>
          }
        </div>
      }
    }`,
  styles: [`
    .it { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; background: var(--dd-surface); border: 1px solid var(--dd-line);
      border-radius: var(--dd-radius); padding: 8px 12px; margin: 8px 16px; }
    .it > mat-icon { color: var(--dd-ink-2); }
    .it__what { flex: 1; min-width: 220px; display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; }
    .it__label { font-size: 0.78rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); font-weight: 700; }
    .it__why { font-size: 0.84rem; color: var(--dd-ink-2); }
    .it__pick { width: 260px; }
    .hr-list { margin: 0 16px 8px; display: grid; gap: 2px; }
    .hr-row { display: flex; gap: 10px; align-items: center; padding: 6px 12px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm);
      background: var(--dd-surface); color: var(--dd-ink); text-decoration: none; }
    .hr-row:hover { background: var(--dd-raised); color: var(--dd-ink); }
    .hr-row mat-icon { color: var(--dd-ink-2); font-size: 20px; width: 20px; height: 20px; }
    .hr-row .when { margin-left: auto; font-size: 0.82rem; color: var(--dd-ink-2); }
    .mono { font-family: var(--dd-font-mono); font-size: 0.8rem; color: var(--dd-ink-2); }
    button mat-icon { font-size: 18px; width: 18px; height: 18px; vertical-align: -4px; }
  `],
})
export class InspectionTemplateComponent implements OnChanges {
  @Input() projectId: string;
  @Input() readOnly = false;
  /** Which template: the inspection reports' or (R6) the daily reports'. */
  @Input() kind: 'inspection' | 'daily' = 'inspection';
  info: any = null;
  reports: any[] = [];
  busy = false;

  constructor(private backend: BackendService, private toastr: ToastrService, private router: Router, private dialog: MatDialog) { }

  exportFindings(): void {
    this.dialog.open(FindingsExportDialogComponent, { data: { projectId: this.projectId }, maxWidth: '96vw', autoFocus: false });
  }

  private get api() { return this.backend.platformApi.templates; }

  ngOnChanges(): void { this.load(); }

  load(): void {
    if (!this.projectId) { this.info = null; return; }
    const id = this.projectId;
    this.api.forInspection(id, this.kind).then(i => { if (id === this.projectId) { this.info = i; } }).catch(() => this.info = null);
    if (this.kind === 'daily') { this.reports = []; return; }
    this.backend.platformApi.htmlReports.list(id).then(l => { if (id === this.projectId) { this.reports = l; } }).catch(() => this.reports = []);
  }

  because(b: string): string { return `· ${BECAUSE[b] || b}`; }

  choose(parentId: string | null): void {
    (parentId ? this.api.chooseForInspection(this.projectId, parentId) : this.api.backToApplied(this.projectId, this.kind))
      .then(() => { this.toastr.success('', parentId ? 'Template chosen for this inspection' : 'Back to the template that applies'); this.load(); })
      .catch(e => this.toastr.error('', e.message));
  }

  chip(status: string): string {
    return ['issued', 'approved', 'sealed'].includes(status) ? 'dd-status--ok' : status === 'superseded' ? 'dd-status--serious' : status === 'draft' ? '' : 'dd-status--watch';
  }

  /** A formal report from the template the inspection uses (the reports plan, R4), opened on its page. */
  make(): void {
    this.busy = true;
    this.backend.platformApi.htmlReports.make(this.projectId).then(r => this.router.navigate(['/dashboard/reports', r.id]))
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  /** The inspection's own version (made from the template in use, with its sections) in the editor. */
  editOwn(): void {
    const open = (id: string) => this.router.navigate(['/dashboard/templates', id, 'edit'], { queryParams: { back: `/dashboard/projects/${this.projectId}/${this.kind === 'daily' ? 'daily-reports' : 'reports'}`,
                                                                                         backLabel: this.kind === 'daily' ? 'Daily reports' : 'Reports' } });
    if (this.info.own?.changed) { open(this.info.own.id); return; }
    this.busy = true;
    const parent = this.info.own?.parentId || this.info.templateId;
    this.api.get(parent).then(p => this.api.chooseWithBody(this.projectId, parent, p.draft?.body || []))
      .then(r => open(r.id)).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  preview(): void {
    this.busy = true;
    const tab = window.open('', '_blank');
    this.api.render({ inspectionId: this.projectId, kind: this.kind, format: 'pdf' }).then(r => {
      const bytes = Uint8Array.from(atob(r.pdf || ''), ch => ch.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      if (tab) { tab.location.href = url; } else { window.location.href = url; }
    }).catch(e => { tab?.close(); this.toastr.error('', e.message); }).finally(() => this.busy = false);
  }
}
