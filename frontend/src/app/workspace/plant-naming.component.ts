import { Component, Input, OnChanges, ChangeDetectionStrategy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import * as XLSX from 'xlsx';
import { BackendService } from '../services/backend.service';
import { TasksService } from '../services/tasks.service';

type Compass = 'N' | 'S' | 'E' | 'W';
interface Naming { preset: 'exosun' | 'ampex' | 'custom'; sides: [string, string]; moduleFrom: Compass; rowFrom: Compass; }
const PRESETS: Record<string, Naming> = {
  exosun: { preset: 'exosun', sides: ['E', 'O'], moduleFrom: 'N', rowFrom: 'S' },
  ampex: { preset: 'ampex', sides: ['N', 'S'], moduleFrom: 'N', rowFrom: 'S' },
};

/** The spreadsheet's fields, the words their columns are usually headed with (French and English) to guess them by. */
const FIELDS: { key: string, label: string, hint: string, words: RegExp }[] = [
  { key: 'table', label: 'Table (as named on the drawing)', hint: 'e.g. PDT2-T139: matches the line to the drawing', words: /^(table|tbl)|drawing|plan|layout/i },
  { key: 'module', label: 'Module (as named on the drawing)', hint: 'a line per module: instead of the table', words: /^module$|^module.?id/i },
  { key: 'pdt', label: 'A · PDT / PT', hint: 'the station, if it differs from the drawing', words: /^(pdt|pt|poste|station|zone)/i },
  { key: 'bj', label: 'B · BJ (junction box)', hint: '', words: /^(bj|bo[iî]te|junction|combiner|cb\b)/i },
  { key: 'string', label: 'C · String', hint: '', words: /^(string|cha[iî]ne|str)/i },
  { key: 'tracker', label: 'D · Tracker', hint: '', words: /^(tracker|suiveur|trk)/i },
  { key: 'side', label: 'E · Side of the drive', hint: 'E/O, N/S', words: /^(side|c[oô]t[ée]|sens|orientation)/i },
  { key: 'number', label: 'E · Table number from the drive', hint: '', words: /(n[°o]|num|number|rang).*(table)?|^position/i },
  { key: 'moduleFrom', label: 'Modules from (F)', hint: 'a string\'s first module on the table', words: /module.*(from|de\b|d[ée]but|first|premier)|^(from|de|d[ée]but)$/i },
  { key: 'moduleTo', label: 'Modules to (F)', hint: 'its last', words: /module.*(\s(to|à|a)$|fin|last|dernier)|^(to|à|a|fin)$/i },
];

/**
 * The plant's names as the customer gives them (functions/src/plantstructure.ts plantStructure): the naming rule (by the
 * trackers' make: EXOSUN, AMPEX or another) and the customer's spreadsheet (trackers, tables from the drive, junction
 * boxes, strings), its columns matched to the fields here, its lines matched to the drawing by its table or module
 * names. Gives every module its names in the report's columns (A–G) and the asset its tags (stations, trackers,
 * tables; junction boxes, strings).
 */
@Component({
    selector: 'app-plant-naming',
    template: `
    <section class="card">
      <div class="pn-head"><h2>Names for reports and tags</h2>
      @if (st) {
        <span class="muted">{{ count(st.stations, 'station') }} · {{ count(st.trackers, 'tracker') }} · {{ count(st.tables, 'table') }}
        · {{ count(st.junctionBoxes, 'junction box', 'junction boxes') }} · {{ count(st.strings, 'string') }}</span>
      }</div>
      @if (st?.movedUp?.length) {
        <p class="moved">
          {{ st.movedUp.length === 1 ? 'A tag made by hand was' : st.movedUp.length + ' tags made by hand were' }} under a part no longer in this version of the layout,
          so {{ st.movedUp.length === 1 ? 'it' : 'they' }} moved up:
          @for (m of st.movedUp; track m; let last = $last) {
            <span>{{ m.name }} (from {{ m.from }} to {{ m.to || 'the top of the tree' }}){{ last ? '.' : ', ' }}</span>
          }</p>
        }
        <p class="muted">Each module is named in the report's columns: <b>A</b> PDT/PT · <b>B</b> BJ · <b>C</b> string · <b>D</b> tracker ·
        <b>E</b> table from the drive · <b>F</b> module on its table · <b>G</b> row of modules. A and F–G come from the drawing; B–E from the customer's spreadsheet.</p>
    
        <h3>Naming rule</h3>
        <div class="row">
          <label class="field">Trackers
            <select [(ngModel)]="naming.preset" (ngModelChange)="preset($event)" [disabled]="!canEdit" aria-label="Tracker make">
              <option value="exosun">EXOSUN (tables E/O of the drive)</option><option value="ampex">AMPEX (tables N/S of the drive)</option>
              <option value="custom">Other</option></select></label>
              @if (naming.preset === 'custom') {
                <label class="field">Sides of the drive <input [(ngModel)]="naming.sides[0]" maxlength="3" aria-label="First side"> /
                  <input [(ngModel)]="naming.sides[1]" maxlength="3" aria-label="Second side"></label>
                  <label class="field">Modules from the
                    <select [(ngModel)]="naming.moduleFrom" aria-label="Modules from">@for (d of dirs; track d) {
                      <option [value]="d.k">{{ d.w }}</option>
                    }</select> end</label>
                    <label class="field">Rows from the
                      <select [(ngModel)]="naming.rowFrom" aria-label="Rows from">@for (d of dirs; track d) {
                        <option [value]="d.k">{{ d.w }}</option>
                      }</select></label>
                    }
                    @if (canEdit) {
                      <button mat-stroked-button color="primary" (click)="save()" [disabled]="busy">Apply</button>
                    }
                  </div>
                  @if (st?.rule) {
                    <p class="rule">{{ st.rule }}</p>
                  }
    
                  <h3>Customer's spreadsheet</h3>
                  @if (st?.import; as im) {
                    <p class="muted">{{ im.file || 'A spreadsheet' }}: {{ im.matched | number }} of {{ im.lines | number }} lines matched to the drawing.
                      @if (im.unmatched?.length) {
                        Not on the drawing: {{ im.unmatched.slice(0, 8).join(', ') }}{{ im.unmatched.length > 8 ? '…' : '' }}.
                      }
                      @if (canEdit) {
                        <a (click)="removeSheet()">Remove it</a>
                      }</p>
                    }
                    @if (!st?.import) {
                      <p class="muted">None yet. The spreadsheet gives the trackers, each table's side and number from its drive, and the junction boxes
                      and strings. Each line must name a table (or a module) as the drawing does, e.g. {{ example }}.</p>
                    }
                    @if (canEdit) {
                      <label class="file-btn" [class.disabled]="busy">
                        <input type="file" accept=".xlsx,.xls,.csv" (change)="read($any($event.target).files[0]); $any($event.target).value = ''" [disabled]="busy">
                        <mat-icon>upload_file</mat-icon> {{ st?.import ? 'Upload another spreadsheet' : 'Upload a spreadsheet' }}</label>
                      }
    
                      @if (sheet) {
                        <div class="map">
                          <div class="row">
                            <b>{{ sheet.file }}</b>
                            @if (sheet.names.length > 1) {
                              <label class="field">Sheet
                                <select [(ngModel)]="sheet.name" (ngModelChange)="useSheet()" aria-label="Sheet">@for (n of sheet.names; track n) {
                                  <option [value]="n">{{ n }}</option>
                                }</select></label>
                              }
                              <label class="field">Headings on row <input type="number" min="1" [(ngModel)]="sheet.headRow" (ngModelChange)="useSheet()" aria-label="Heading row"></label>
                              <span class="muted">{{ sheet.rows.length | number }} lines</span>
                            </div>
                            <p class="muted">Which column holds each field (guessed from the headings: check them).</p>
                            <div class="fields">
                              @for (f of fields; track f) {
                                <label class="f"><span>{{ f.label }}@if (f.hint) {
                                  <span class="muted"> · {{ f.hint }}</span>
                                }</span>
                                <select [(ngModel)]="mapping[f.key]" [attr.aria-label]="f.label"><option value="">—</option>
                                @for (h of sheet.heads; track h; let i = $index) {
                                  <option [value]="i">{{ h || 'Column ' + (i + 1) }}</option>
                                }</select></label>
                              }
                            </div>
                            @if (preview.length) {
                              <table class="prev">
                                <tr>@for (f of usedFields; track f) {
                                  <th>{{ f.label.split(' (')[0] }}</th>
                                }</tr>
                                @for (r of preview; track r) {
                                  <tr>@for (f of usedFields; track f) {
                                    <td>{{ r[f.key] }}</td>
                                  }</tr>
                                }
                              </table>
                            }
                            @if (mapping.table === '' && mapping.module === '') {
                              <p class="error-text">Say which column names the drawing's table or module: it is how lines are matched.</p>
                            }
                            <div class="row">
                              <button mat-flat-button color="primary" (click)="importSheet()" [disabled]="busy || (mapping.table === '' && mapping.module === '')">Import {{ sheet.rows.length | number }} lines</button>
                              <button mat-button (click)="sheet = null">Cancel</button>
                            </div>
                          </div>
                        }
    
                        @if (sample.length) {
                          <h3>For example</h3>
                          <table class="prev">
                            <tr><th>Module</th><th>A</th><th>B</th><th>C</th><th>D</th><th>E</th><th>F</th><th>G</th></tr>
                            @for (s of sample; track s) {
                              <tr><td>{{ s.module }}</td><td>{{ s.A }}</td><td>{{ s.B }}</td><td>{{ s.C }}</td><td>{{ s.D }}</td><td>{{ s.E }}</td><td>{{ s.F }}</td><td>{{ s.G }}</td></tr>
                            }
                          </table>
                        }
                      </section>`,
    styles: [`
    .moved { background: var(--dd-watch-soft); border: 1px solid #f3d58a; border-radius: 6px; padding: 6px 10px; font-size: 0.8rem; color: var(--dd-watch); }
    .card { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 8px; padding: 16px 20px; margin-bottom: 12px; font-family: var(--dd-font); }
    h2 { font-size: 1rem; font-weight: 600; margin: 0; } h3 { font-size: 0.74rem; text-transform: uppercase; color: var(--dd-ink-2); font-weight: 700; margin: 16px 0 6px; }
    .pn-head, .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; } .pn-head { margin-bottom: 6px; }
    .muted { color: var(--dd-ink-2); font-size: 0.8rem; } .muted a { color: var(--dd-primary); cursor: pointer; margin-left: 6px; }
    .rule { font-size: 0.82rem; background: var(--dd-bg); border-radius: 6px; padding: 8px 10px; margin: 8px 0 0; }
    .field { display: inline-flex; align-items: center; gap: 6px; font-size: 0.8rem; color: var(--dd-ink); }
    .field input { width: 48px; font: inherit; padding: 3px 6px; border: 1px solid var(--dd-line); border-radius: 4px; }
    .field select, .f select { font: inherit; padding: 3px 6px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); }
    .file-btn { display: inline-flex; align-items: center; gap: 6px; background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); padding: 6px 16px; cursor: pointer; font-size: 0.85rem; margin-top: 6px; }
    .file-btn.disabled { opacity: 0.6; cursor: default; } .file-btn input { display: none; }
    .map { border: 1px solid var(--dd-line); border-radius: 6px; padding: 10px 12px; margin-top: 10px; background: var(--dd-primary-soft); }
    .fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 6px 16px; margin: 6px 0 10px; }
    .f { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 0.8rem; } .f select { max-width: 160px; }
    .prev { border-collapse: collapse; font-size: 0.78rem; margin: 6px 0 10px; }
    .prev th, .prev td { border: 1px solid var(--dd-line); padding: 3px 8px; text-align: left; } .prev th { background: var(--dd-bg); color: var(--dd-ink-2); font-weight: 600; }
    .error-text { color: var(--dd-critical); font-size: 0.8rem; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class PlantNamingComponent implements OnChanges {
  @Input() layout: any;             // plant_layouts/{id} (confirmed)
  @Input() canEdit = false;
  @Input() example = 'PDT2-T139';

  readonly fields = FIELDS;
  readonly dirs = [{ k: 'N', w: 'north' }, { k: 'S', w: 'south' }, { k: 'E', w: 'east' }, { k: 'W', w: 'west' }];
  naming: Naming = { ...PRESETS.exosun, sides: [...PRESETS.exosun.sides] as [string, string] };
  busy = false;
  sample: any[] = [];
  sheet: { file: string, book: XLSX.WorkBook, names: string[], name: string, headRow: number, heads: string[], rows: any[][] } = null;
  mapping: Record<string, string> = {};

  constructor(private backend: BackendService, private toastr: ToastrService, private tasks: TasksService) { }

  get st(): any { return this.layout?.structure || null; }
  count(n: number, one: string, many = one + 's'): string { return `${(n || 0).toLocaleString()} ${n === 1 ? one : many}`; }

  ngOnChanges(): void {
    const n = this.layout?.naming;
    if (n) { this.naming = { ...n, sides: [...(n.sides || PRESETS.exosun.sides)] as [string, string] }; }
  }

  preset(p: string): void {
    if (PRESETS[p]) { this.naming = { ...PRESETS[p], sides: [...PRESETS[p].sides] as [string, string] }; }
  }

  save(): void { this.run({ naming: this.naming }, 'Naming the plant’s modules'); }

  removeSheet(): void {
    if (!confirm('Remove the spreadsheet? The trackers, tables from the drive, junction boxes and strings it gave go with it.')) { return; }
    this.run({ import: null }, 'Removing the spreadsheet’s names');
  }

  /** Read a spreadsheet in the browser (its sheets, headings and lines), its columns guessed. */
  read(file: File): void {
    if (!file) { return; }
    const r = new FileReader();
    r.onload = () => {
      try {
        const book = XLSX.read(new Uint8Array(r.result as ArrayBuffer), { type: 'array' });
        this.sheet = { file: file.name, book, names: book.SheetNames, name: book.SheetNames[0], headRow: 1, heads: [], rows: [] };
        this.useSheet();
      } catch { this.toastr.error('', 'The file could not be read as a spreadsheet'); }
    };
    r.readAsArrayBuffer(file);
  }

  useSheet(): void {
    const s = this.sheet;
    const all: any[][] = XLSX.utils.sheet_to_json(s.book.Sheets[s.name], { header: 1, defval: '', raw: true });
    const h = Math.max(1, Number(s.headRow) || 1) - 1;
    s.heads = (all[h] || []).map(v => String(v ?? '').trim());
    s.rows = all.slice(h + 1).filter(r => r.some(v => String(v ?? '').trim() !== ''));
    // guess each field's column by its heading (each column for one field at most)
    const used = new Set<number>();
    this.mapping = {};
    for (const f of FIELDS) {
      const i = s.heads.findIndex((t, k) => !used.has(k) && t && f.words.test(t));
      this.mapping[f.key] = i >= 0 ? String(i) : '';
      if (i >= 0) { used.add(i); }
    }
  }

  get usedFields() { return FIELDS.filter(f => this.mapping[f.key] !== ''); }
  get preview(): any[] { return this.sheet ? this.sheet.rows.slice(0, 5).map(r => this.lineOf(r)) : []; }

  private lineOf(r: any[]): any {
    const out: any = {};
    for (const f of FIELDS) {
      const i = this.mapping[f.key];
      if (i === '' || i === undefined) { continue; }
      const v = r[Number(i)];
      if (v === undefined || v === null || String(v).trim() === '') { continue; }
      out[f.key] = ['number', 'moduleFrom', 'moduleTo'].includes(f.key) && !isNaN(Number(v)) ? Number(v) : String(v).trim();
    }
    return out;
  }

  importSheet(): void {
    const rows = this.sheet.rows.map(r => this.lineOf(r)).filter(l => l.table || l.module);
    if (!rows.length) { this.toastr.error('', 'No line names a table or module of the drawing'); return; }
    this.run({ import: { file: this.sheet.file, rows } }, `Reading ${this.sheet.file}`, () => this.sheet = null);
  }

  /** Save and build again (on the server: a few seconds for a large plant), followed as background work. */
  private run(body: any, title: string, then?: () => void): void {
    this.busy = true;
    const task = this.tasks.start({ title, detail: this.layout.fileName || 'Plant layout' });
    this.backend.plant.structure(this.layout.id, body)
      .then((r: any) => {
        this.sample = r.sample || [];
        const s = r.summary || {};
        const im = s.import ? ` · ${s.import.matched} of ${s.import.lines} lines matched` : '';
        task.done(`${s.tables} tables, ${s.trackers} trackers, ${s.strings} strings${im}`);
        if (then) { then(); }
      })
      .catch(e => { task.fail(e?.message || 'Could not name the plant'); this.toastr.error('', e?.message || 'Could not name the plant'); })
      .finally(() => this.busy = false);
  }
}
