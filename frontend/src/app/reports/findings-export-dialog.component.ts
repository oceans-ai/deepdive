import { Component, ChangeDetectionStrategy, Inject, OnInit } from '@angular/core';
import { CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import * as XLSX from 'xlsx';
import { BackendService } from '../services/backend.service';

interface Col { key: string, label: string, group: string, type: string }

const STORE = 'dd.findingsExport.v1';
const BASIC = ['ref', 'class', 'severityLabel', 'method', 'status', 'review', 'location', 'note', 'found', 'link'];
const SEVERITIES = [{ v: null, l: 'All' }, { v: 1, l: 'Minor and above' }, { v: 2, l: 'Moderate and above' }, { v: 3, l: 'Severe only' }];

/** A text cell a spreadsheet would run as a formula (CSV injection): kept as text. */
export function safeCell(v: any): any {
  return typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

/** Rows as CSV (RFC 4180, CRLF), with a byte-order mark so Excel reads it as UTF-8. */
export function toCsv(head: string[], rows: any[][]): string {
  const cell = (v: any) => {
    if (v === null || v === undefined) { return ''; }
    const s = String(safeCell(v));
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/**
 * An inspection's findings to Excel or CSV (functions/src/api/findings-export.ts): one chooses the columns, from
 * groups (the finding, where it is, its defect class and standards, the change since the previous inspection, and
 * the measurements and other results the findings hold), puts them in order by dragging, and narrows the findings.
 * The choice is remembered in this browser. The file is made here.
 */
@Component({
  selector: 'app-findings-export-dialog',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <h2 mat-dialog-title>Export findings</h2>
    <mat-dialog-content class="fx">
      @if (!columns) { <p>Loading the columns…</p> } @else {
        <div class="fx__top">
          <span data-part="count">{{ count }} findings in this inspection</span>
          <span class="fx__presets">
            <button mat-button (click)="use(basic)" data-act="preset-basic">Basic</button>
            <button mat-button (click)="use(allKeys)" data-act="preset-all">Everything</button>
            <button mat-button (click)="use([])" data-act="preset-none">Clear</button>
          </span>
        </div>
        <div class="fx__cols">
          <section class="fx__avail">
            <h3>Columns</h3>
            <input class="fx__search" placeholder="Find a column" [(ngModel)]="search" data-part="search" aria-label="Find a column">
            @for (g of groups; track g.name) {
              @if (shown(g.cols).length) {
                <div class="fx__group" [attr.data-group]="g.name">
                  <div class="fx__gname"><b>{{ g.name }}</b>
                    <button mat-button class="fx__all" (click)="addAll(g.cols)" [title]="'Add every ' + g.name + ' column'">Add all</button></div>
                  @for (c of shown(g.cols); track c.key) {
                    <label class="fx__opt"><input type="checkbox" [checked]="has(c.key)" (change)="toggle(c.key)" [attr.data-col]="c.key"> {{ c.label }}</label>
                  }
                </div>
              }
            }
            @if (blind) { <p class="fx__note">Comparison with earlier inspections isn't offered during the blind first pass.</p> }
          </section>
          <section class="fx__chosen">
            <h3>In the file, in this order <span class="fx__hint">(drag to reorder)</span></h3>
            <div cdkDropList (cdkDropListDropped)="drop($event)" class="fx__list" data-part="chosen">
              @for (k of chosen; track k; let i = $index) {
                <div class="fx__item" cdkDrag [attr.data-chosen]="k">
                  <mat-icon cdkDragHandle class="fx__grip">drag_indicator</mat-icon>
                  <span class="fx__n">{{ i + 1 }}</span>
                  <span class="fx__lbl">{{ labelOf(k) }}</span><span class="fx__grp">{{ groupOf(k) }}</span>
                  <button mat-icon-button (click)="toggle(k)" [attr.aria-label]="'Remove ' + labelOf(k)" title="Remove"><mat-icon>close</mat-icon></button>
                </div>
              } @empty { <p class="fx__note">Choose columns on the left.</p> }
            </div>
          </section>
        </div>
        <div class="fx__filters">
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Severity</mat-label>
            <mat-select [(value)]="minSeverity" data-part="severity">
              @for (s of severities; track s.l) { <mat-option [value]="s.v">{{ s.l }}</mat-option> }
            </mat-select></mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Method</mat-label>
            <mat-select [(value)]="methods" multiple placeholder="All" data-part="methods">
              @for (m of methodChoices; track m) { <mat-option [value]="m">{{ m }}</mat-option> }
            </mat-select></mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Review</mat-label>
            <mat-select [(value)]="reviews" multiple placeholder="All" data-part="reviews">
              @for (m of reviewChoices; track m) { <mat-option [value]="m">{{ m }}</mat-option> }
            </mat-select></mat-form-field>
          <mat-radio-group [(ngModel)]="format" class="fx__fmt" data-part="format">
            <mat-radio-button value="xlsx">Excel (.xlsx)</mat-radio-button>
            <mat-radio-button value="csv">CSV</mat-radio-button>
          </mat-radio-group>
        </div>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" (click)="download()" [disabled]="busy || !chosen.length" data-act="download">
        <mat-icon>download</mat-icon> {{ busy ? 'Making the file…' : 'Download' }}</button>
    </mat-dialog-actions>`,
  styles: [`
    .fx { min-width: min(880px, 92vw); color: var(--dd-ink); }
    .fx__top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; color: var(--dd-ink-2); font-size: 0.9rem; }
    .fx__cols { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    @media (max-width: 700px) { .fx__cols { grid-template-columns: 1fr; } }
    h3 { font-size: 0.86rem; margin: 0 0 6px; } .fx__hint { font-weight: 400; color: var(--dd-ink-2); }
    .fx__avail, .fx__chosen { border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 8px 10px; max-height: 46vh; overflow: auto; }
    .fx__search { width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm);
      background: var(--dd-surface); color: var(--dd-ink); margin-bottom: 6px; }
    .fx__group { margin-bottom: 6px; }
    .fx__gname { display: flex; align-items: center; justify-content: space-between; font-size: 0.8rem; color: var(--dd-ink-2); text-transform: uppercase; letter-spacing: .03em; }
    .fx__all { font-size: 0.76rem; min-width: 0; padding: 0 6px; height: 26px; }
    .fx__opt { display: flex; gap: 6px; align-items: center; font-size: 0.88rem; padding: 2px 0; cursor: pointer; }
    .fx__list { min-height: 60px; display: grid; gap: 3px; }
    .fx__item { display: flex; align-items: center; gap: 6px; padding: 2px 4px 2px 2px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm);
      background: var(--dd-surface); font-size: 0.88rem; }
    .fx__item.cdk-drag-preview { box-shadow: 0 4px 12px rgba(0,0,0,.2); }
    .fx__item.cdk-drag-placeholder { opacity: .35; }
    .fx__grip { cursor: grab; color: var(--dd-ink-2); }
    .fx__n { font-family: var(--dd-font-mono); font-size: 0.76rem; color: var(--dd-ink-2); width: 22px; text-align: right; }
    .fx__lbl { flex: 1; } .fx__grp { font-size: 0.74rem; color: var(--dd-ink-2); }
    .fx__item button { width: 28px; height: 28px; padding: 2px; } .fx__item button mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .fx__filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 12px; }
    .fx__filters mat-form-field { width: 190px; }
    .fx__fmt { display: flex; gap: 12px; margin-left: auto; }
    .fx__note { font-size: 0.84rem; color: var(--dd-ink-2); }
  `],
})
export class FindingsExportDialogComponent implements OnInit {
  columns: Col[] | null = null;
  count = 0;
  blind = false;
  chosen: string[] = [];
  search = '';
  format: 'xlsx' | 'csv' = 'xlsx';
  minSeverity: number | null = null;
  methods: string[] = [];
  reviews: string[] = [];
  busy = false;
  readonly severities = SEVERITIES;
  readonly methodChoices = ['thermal', 'visual'];
  readonly reviewChoices = ['Not reviewed', 'Reviewed', 'Checked'];
  readonly basic = BASIC;

  constructor(@Inject(MAT_DIALOG_DATA) public data: { projectId: string, name?: string }, private ref: MatDialogRef<FindingsExportDialogComponent>,
              private backend: BackendService, private toast: ToastrService) { }

  ngOnInit(): void {
    const saved = this.remembered();
    this.backend.platformApi.findingsExport.columns(this.data.projectId).then(r => {
      this.columns = r.columns; this.count = r.count; this.blind = r.blind;
      const known = new Set(r.columns.map(c => c.key));
      this.chosen = (saved?.columns?.length ? saved.columns : BASIC).filter((k: string) => known.has(k));
      if (saved?.format) { this.format = saved.format; }
    }).catch(e => { this.toast.error(e.message || 'Could not load the columns'); this.ref.close(); });
  }

  get groups(): { name: string, cols: Col[] }[] {
    const out: { name: string, cols: Col[] }[] = [];
    for (const c of this.columns || []) {
      const g = out.find(x => x.name === c.group) || (out.push({ name: c.group, cols: [] }), out[out.length - 1]);
      g.cols.push(c);
    }
    return out;
  }
  get allKeys(): string[] { return (this.columns || []).map(c => c.key); }
  shown(cols: Col[]): Col[] {
    const q = this.search.trim().toLowerCase();
    return q ? cols.filter(c => (c.label + ' ' + c.group).toLowerCase().includes(q)) : cols;
  }
  has(k: string): boolean { return this.chosen.includes(k); }
  toggle(k: string): void { this.chosen = this.has(k) ? this.chosen.filter(x => x !== k) : [...this.chosen, k]; }
  addAll(cols: Col[]): void { this.chosen = [...this.chosen, ...cols.map(c => c.key).filter(k => !this.has(k))]; }
  use(keys: string[]): void { this.chosen = [...keys].filter(k => this.allKeys.includes(k)); }
  drop(e: CdkDragDrop<string[]>): void { moveItemInArray(this.chosen, e.previousIndex, e.currentIndex); this.chosen = [...this.chosen]; }
  private col(k: string): Col | undefined { return this.columns?.find(c => c.key === k); }
  labelOf(k: string): string { return this.col(k)?.label || k; }
  groupOf(k: string): string { return this.col(k)?.group || ''; }

  private remembered(): any {
    try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch { return null; }
  }
  private remember(): void {
    try { localStorage.setItem(STORE, JSON.stringify({ columns: this.chosen, format: this.format })); } catch { /* private window */ }
  }

  async download(): Promise<void> {
    this.busy = true;
    try {
      const filter: any = { minSeverity: this.minSeverity, methods: this.methods, reviews: this.reviews };
      const t = await this.backend.platformApi.findingsExport.rows(this.data.projectId, this.chosen, filter);
      this.remember();
      const base = `${(t.name || 'inspection').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-')}-findings`;
      const head = t.columns.map(c => c.label);
      if (this.format === 'csv') {
        const blob = new Blob([toCsv(head, t.rows)], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = `${base}.csv`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      } else {
        this.excel(base, t);
      }
      this.toast.success(`${t.rows.length} findings exported`);
      this.ref.close(true);
    } catch (e: any) {
      this.toast.error(e?.message || 'Could not export the findings');
    } finally { this.busy = false; }
  }

  private excel(base: string, t: { name: string, columns: { key: string, label: string, type: string }[], rows: any[][] }): void {
    const head = t.columns.map(c => c.label);
    const body = t.rows.map(r => r.map((v, i) => {
      const type = t.columns[i].type;
      if (v === null || v === undefined || v === '') { return null; }
      if (type === 'date' && /^\d{4}-\d\d-\d\d$/.test(String(v))) { return new Date(`${v}T00:00:00Z`); }
      return v;
    }));
    const ws = XLSX.utils.aoa_to_sheet([head, ...body], { cellDates: true, dateNF: 'yyyy-mm-dd' });
    // links as links
    t.columns.forEach((c, i) => {
      if (c.type !== 'link') { return; }
      body.forEach((r, j) => {
        const cell = ws[XLSX.utils.encode_cell({ r: j + 1, c: i })];
        if (cell && typeof r[i] === 'string' && /^https?:\/\//.test(r[i])) { cell.l = { Target: r[i], Tooltip: 'Open the finding' }; cell.v = 'Open'; }
      });
    });
    ws['!cols'] = t.columns.map((c, i) => ({
      wch: Math.min(60, Math.max(c.label.length + 2, ...t.rows.slice(0, 200).map(r => (c.type === 'link' ? 6 : String(r[i] ?? '').length + 1)))),
    }));
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: t.rows.length, c: t.columns.length - 1 } }) };
    const about = XLSX.utils.aoa_to_sheet([
      ['Inspection', t.name], ['Exported', new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC'], ['Findings', t.rows.length],
      ['Severity', SEVERITIES.find(s => s.v === this.minSeverity)?.l || 'All'], ['Method', this.methods.join(', ') || 'All'],
      ['Review', this.reviews.join(', ') || 'All'], [],
      ['Column', 'Group'], ...t.columns.map(c => [c.label, this.groupOf(c.key)]),
    ]);
    about['!cols'] = [{ wch: 32 }, { wch: 50 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Findings');
    XLSX.utils.book_append_sheet(wb, about, 'About this export');
    XLSX.writeFile(wb, `${base}.xlsx`);
  }
}
