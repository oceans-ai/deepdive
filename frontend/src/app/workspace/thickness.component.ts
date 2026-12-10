/**
 * Thickness (Oil & gas and process, step 2; functions/src/api/thickness.ts, functions/src/thickness.ts): the CMLs of an
 * asset with their UT readings, corrosion rates, remaining life and next measurement. On an inspection (its Thickness
 * tab) as of its date, with its own readings: imported from a gauge's or a spreadsheet's export (CSV or Excel, its
 * columns matched here) or typed in. On an asset (its Thickness tab) as of today.
 */
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import * as XLSX from 'xlsx';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { detectMethod, guessColumns, methodIn, numberOf, PEC_PERCENT, tableOf, UtMethod } from '../models/ut-table';
import { TagPickerComponent } from '../shared/tag-picker.component';
import { downloadCsv, fileSafe } from '../shared/csv-download';
import { EmptyStateComponent } from '../shared/empty-state.component';
import { take } from 'rxjs/operators';

const STATE: Record<string, { text: string, icon: string, tone: string }> = {
  'below-tmin': { text: 'At or below tmin', icon: 'error', tone: 'bad' },
  'due': { text: 'Measurement due', icon: 'event_busy', tone: 'warn' },
  'no-tmin': { text: 'No tmin given', icon: 'help_outline', tone: 'muted' },
  'one-reading': { text: 'One reading: no rate yet', icon: 'timeline', tone: 'muted' },
  'no-reading': { text: 'Not measured yet', icon: 'remove', tone: 'muted' },
  'ok': { text: 'Within tmin', icon: 'check_circle', tone: 'ok' },
};
@Component({
  selector: 'app-thickness',
  imports: [FormsModule, RouterModule, MatButtonModule, MatIconModule, MatSelectModule, MatTooltipModule, TagPickerComponent, EmptyStateComponent],
  template: `
  <div class="th" data-part="thickness">
    <div class="th__head">
      <div>
        <h2>Thickness</h2>
        <p class="hint">{{ projectId ? 'Wall readings (UT, PAUT) at each CML in this inspection, and the assessment as of its date (' + (data?.date || '—') + '). PEC screening is kept apart, below.'
          : 'Each CML\\'s readings over the inspections, its corrosion rates, remaining life and next measurement. PEC screening is kept apart, below.' }}</p>
      </div>
      @if (!projectId && mayEdit && (data?.assetId || assetId)) {
        <div class="th__acts">
          <a mat-stroked-button [routerLink]="['/dashboard/assets', data?.assetId || assetId, 'import-report']" [queryParams]="{ kind: 'thickness' }" data-act="ut-import-report"
            title="An old UT survey report (PDF or Word): its readings read from its tables, checked beside its pages, saved into an inspection"><mat-icon>picture_as_pdf</mat-icon> Import a UT report</a>
        </div>
      }
      @if (projectId && mayEdit) {
        <div class="th__acts">
          <button mat-stroked-button type="button" (click)="file.click()" data-act="ut-import"><mat-icon>upload_file</mat-icon> Import readings</button>
          <button mat-stroked-button type="button" (click)="adding = !adding" data-act="ut-add"><mat-icon>add</mat-icon> Add a reading</button>
          <a mat-button [routerLink]="['/dashboard/assets', data?.assetId, 'import-report']" [queryParams]="{ kind: 'thickness' }" data-act="ut-import-report"
            title="An old UT survey report (PDF or Word) instead of a gauge's export">From a report</a>
          <button mat-button type="button" (click)="template()" data-act="ut-template" title="A sheet for the readings: this asset's CMLs with their component, nominal and tmin; new CMLs can be added as rows"><mat-icon>download</mat-icon> Template</button>
          <input #file type="file" hidden accept=".csv,.xlsx,.xls,.txt" (change)="pick($any($event.target).files?.[0]); file.value = ''" data-part="ut-file">
        </div>
      }
    </div>
    @if (data?.rules; as r) {
      <p class="th__rules" [class.draft]="!r.confirmed" data-part="ut-rules" [matTooltip]="r.basis">
        <mat-icon>{{ r.confirmed ? 'verified' : 'edit_note' }}</mat-icon>
        Next measurement at {{ pct(r.fraction) }} of the remaining life, at most {{ r.maxYears }} years, by the {{ rateWord(r.rate) }} rate{{ r.baseline === 'nominal' ? ', from the nominal at commissioning' : '' }}.
        {{ r.confirmed ? 'Confirmed by your organisation.' : 'Draft rules: your organisation confirms them under Admin › Measurement limits.' }}
      </p>
    }

    @if (mapping) {
      <section class="th__box" data-part="ut-mapping">
        <h3>Match the columns of {{ mapping.name }} ({{ mapping.rows.length }} rows)</h3>
        @if (sheets.length > 1 || mapping.halves > 1) {
          <p class="hint" data-part="ut-sheet">
            @if (sheets.length > 1) { Sheet
              <mat-select class="th__sheet" [value]="mapping.sheet" (selectionChange)="useSheet($event.value)" data-map="sheet">
                @for (n of sheets; track n) { <mat-option [value]="n">{{ n }}</mat-option> }
              </mat-select> }
            @if (mapping.halves > 1) { <span title="The table is printed in {{ mapping.halves }} parts side by side: each part's rows are read">· {{ mapping.halves }} tables side by side</span> }
          </p>
        }
        <div class="th__map">
          <!-- what measured them (issues #4, #5): UT and PAUT go into the CMLs' wall history; PEC is kept apart, never in a rate -->
          <label>Method
            <mat-select [ngModel]="importMethod" (ngModelChange)="chooseMethod($event)" data-map="method" aria-label="Method">
              @for (m of methods; track m.key) { <mat-option [value]="m.key">{{ m.label }}{{ methodColumn !== null ? ' (rows that say none)' : '' }}</mat-option> }
            </mat-select>
            <span class="th__why" data-part="ut-method-why" [attr.data-method]="importMethod" [title]="methodWhy">{{ methodWhy }}</span></label>
          @for (f of fields; track f.key) {
            <label>{{ f.label }}
              <mat-select [(ngModel)]="mapping.map[f.key]" [attr.data-map]="f.key" [placeholder]="f.key === 'cml' ? 'Pick one' : 'None'">
                @if (f.key !== 'cml') { <mat-option [value]="null">None</mat-option> }
                @for (h of mapping.headers; track $index) { <mat-option [value]="$index">{{ h || ('Column ' + ($index + 1)) }}</mat-option> }
              </mat-select></label>
          }
          <label>{{ importMethod === 'PEC' ? 'Wall (mm), if given' : 'Readings (the points at a CML)' }}
            <mat-select multiple [(ngModel)]="mapping.readings" data-map="readings" placeholder="Pick one or more">
              @for (h of mapping.headers; track $index) { <mat-option [value]="$index">{{ h || ('Column ' + ($index + 1)) }}</mat-option> }
            </mat-select></label>
        </div>
        <p class="hint" data-part="ut-match-sum">{{ matchSummary }}</p>
        <div class="th__prev">
        <table class="th__grid small" data-part="ut-preview"><thead><tr><th>CML in the file</th><th>Component</th><th>Method</th><th>Points</th><th>Nominal</th><th>tmin</th><th>Goes to</th></tr></thead><tbody>
          @for (p of preview; track $index; let i = $index) {
            <tr [attr.data-row]="p.cml" [attr.data-by]="matchOf(i)?.by || ''">
              <td>{{ p.cml }}</td><td>{{ p.component }}</td><td [attr.data-row-method]="p.method">{{ p.method }}{{ p.wallPercent ? ' · ' + p.wallPercent + ' %' : '' }}</td><td>{{ (p.readings || []).join(', ') }}</td><td>{{ p.nominal }}</td><td>{{ p.tmin }}</td>
              <td class="th__to">
                @if (matchOf(i); as m) {
                  <span class="th__by" [attr.data-by]="m.by" [title]="byTip(m)">{{ m.by === 'new' ? 'New CML' : m.tagName }}<small>{{ byWord(m) }}</small></span>
                }
                @if (tags.length) {
                  <app-tag-picker [tags]="tags" [value]="picks[i] || null" (valueChange)="pickFor(i, $event)" [showNone]="!!picks[i]"
                                  [exclude]="withParts" [excludeNote]="partsNote"
                                  noneLabel="As the file names it" placeholder="Pick a tag…" data-part="ut-row-pick"></app-tag-picker>
                }
              </td>
            </tr>
          }
        </tbody></table></div>
        <div class="th__row">
          <button mat-flat-button color="primary" type="button" [disabled]="busy || mapping.map.cml === null || !rowsOf().length" (click)="importRows()" data-act="ut-import-go">
            {{ busy ? 'Importing…' : 'Import ' + rowsOf().length + ' readings' }}</button>
          <button mat-button type="button" (click)="mapping = null">Cancel</button>
          <span class="hint">Each row goes to the CML of that name, else of that code (a client's CML register); pick a tag for any row to put it there instead.
            Those still new are added as tags, as are new components. A CML read again in this inspection is replaced.</span>
        </div>
      </section>
    }

    @if (adding) {
      <section class="th__box" data-part="ut-add-form">
        <div class="th__map">
          <!-- any of the asset's tags (CMLs, welds, parts: the tree, as everywhere), or a new CML typed in; a tag that
               isn't a CML becomes one when it holds a reading -->
          <!-- not a <label>: a click inside one would open the picker again -->
          <div class="th__lab" role="group" aria-label="CML">CML <app-tag-picker [tags]="tags" [value]="one.tagId" (valueChange)="pickOne($event)" [showNone]="!!one.tagId"
                                     [exclude]="withParts" [excludeNote]="partsNote" noneLabel="A new CML (type its name)"
                                     placeholder="Pick a CML or tag…" data-part="ut-add-pick"></app-tag-picker></div>
          @if (!one.tagId) {
            <label>or a new CML <input class="th__in" [(ngModel)]="one.cml" placeholder="e.g. CML-12" data-in="cml"></label>
          }
          <label>Component <input class="th__in" [(ngModel)]="one.component" placeholder="e.g. Shell" data-in="component"></label>
          <label>Method <select class="th__in" [(ngModel)]="one.method" data-in="method" aria-label="Method">
            @for (m of methods; track m.key) { <option [value]="m.key">{{ m.key }}</option> }</select></label>
          @if (one.method === 'PEC') {
            <label>Wall (% of nominal) <input class="th__in num" type="number" step="any" [(ngModel)]="one.wallPercent" data-in="wallPercent"></label>
            <label>or wall (mm) <input class="th__in num" [(ngModel)]="one.readings" placeholder="e.g. 7.1" data-in="readings"></label>
            <label>Footprint (mm) <input class="th__in num" type="number" step="any" [(ngModel)]="one.footprint" data-in="footprint"></label>
            <label>Insulation (mm) <input class="th__in num" type="number" step="any" [(ngModel)]="one.insulation" data-in="insulation"></label>
          } @else {
            <label>Points (mm) <input class="th__in" [(ngModel)]="one.readings" placeholder="e.g. 9.8, 9.6, 9.7" data-in="readings"></label>
          }
          <label>Nominal (mm) <input class="th__in num" type="number" step="any" [(ngModel)]="one.nominal" data-in="nominal"></label>
          <label>tmin (mm) <input class="th__in num" type="number" step="any" [(ngModel)]="one.tmin" data-in="tmin"></label>
          <label>Note <input class="th__in" [(ngModel)]="one.note" data-in="note"></label>
        </div>
        <div class="th__row">
          <button mat-flat-button color="primary" type="button" [disabled]="busy || !(one.tagId || one.cml.trim()) || !(one.readings.trim() || (one.method === 'PEC' && one.wallPercent))" (click)="addOne()" data-act="ut-add-go">Save the reading</button>
          <button mat-button type="button" (click)="adding = false">Close</button>
        </div>
      </section>
    }

    @if (data) {
      @if (summary; as s) {
        <div class="th__sum" data-part="ut-summary">
          <span><b>{{ s.cmls }}</b> CMLs</span>
          @if (s.below) { <span class="bad"><mat-icon>error</mat-icon> <b>{{ s.below }}</b> at or below tmin</span> }
          @if (s.governing) { <span>Shortest remaining life: <b>{{ s.governing }}</b></span> }
          @if (s.next) { <span>Next measurement: <b>{{ s.next }}</b></span> }
        </div>
      }
      @if (allRows.length) {
        <!-- which CMLs, in what order (kept per person): worst first unless chosen otherwise -->
        <div class="th__tools" data-part="ut-tools">
          <span class="th__chips" role="group" aria-label="Which CMLs">
            @for (f of filters; track f.key) {
              <button type="button" class="th__chip" [class.on]="filter === f.key" (click)="setFilter(f.key)" [attr.data-filter]="f.key"
                [attr.aria-pressed]="filter === f.key">{{ f.label }} <span class="n">{{ countOf(f.key) }}</span></button>
            }
          </span>
          <label class="th__sort">Sort <select [ngModel]="sort" (ngModelChange)="setSort($event)" data-field="ut-sort" aria-label="Sort">
            <option value="worst">Worst first</option><option value="life">Remaining life</option><option value="name">Name</option></select></label>
        </div>
      }
      @if (allRows.length) {
        <table class="th__grid" data-part="ut-table">
          <thead><tr>
            <th>CML</th><th>Component</th><th matTooltip="Nominal wall thickness">Nominal</th><th matTooltip="Minimum required thickness">tmin</th>
            <th>Previous</th><th>{{ projectId ? 'This inspection' : 'Latest' }}</th>
            <th matTooltip="Every reading over the inspections; the dashed line is tmin">Over the visits</th>
            <th matTooltip="Long-term corrosion rate: from the first value">LT rate</th><th matTooltip="Short-term corrosion rate: from the previous reading">ST rate</th>
            <th>Remaining life</th><th>Next</th><th></th>@if (projectId && mayEdit) { <th></th> }
          </tr></thead>
          <tbody>
            @for (r of rows; track r.id) {
              <tr [attr.data-cml]="r.name" [class]="'st-' + r.state">
                <td><a [routerLink]="['/dashboard/assets', data.assetId || assetId, 'tags']" [queryParams]="{ tag: r.id }" class="th__cml" data-act="ut-open-tag"
                       matTooltip="Open on Tags & data: its images, findings and place"><b>{{ r.name }}</b></a></td><td>{{ r.component || '—' }}</td>
                <td>{{ mm(r.a.nominal) }}</td><td>{{ mm(r.a.tmin) }}</td>
                <td data-col="previous">{{ r.before ? mm(r.before.value) + ' (' + r.before.date + ')' : '—' }}</td>
                <td [attr.data-col]="'latest'" [matTooltip]="r.points">{{ r.shown ? mm(r.shown.value) : '—' }}@if (methodWord(r.method); as w) { <small class="th__method" [attr.data-method]="w" matTooltip="Measured by {{ w }}">{{ w }}</small> }</td>
                <td data-col="spark">
                  @if (r.spark.points.length) {
                    <button type="button" class="th__sparkbtn" (click)="toggle(r.id)" [attr.aria-expanded]="open.has(r.id)" data-act="ut-chart"
                      [matTooltip]="open.has(r.id) ? 'Close the chart' : 'All ' + r.spark.points.length + ' readings, larger, with where it is heading'">
                    <svg class="th__spark" viewBox="0 0 120 30" [attr.aria-label]="r.name + ': ' + r.spark.points.length + ' readings'">
                      @if (r.spark.tminY !== null) { <line x1="0" x2="120" [attr.y1]="r.spark.tminY" [attr.y2]="r.spark.tminY" class="tmin"></line> }
                      <polyline [attr.points]="r.spark.line" class="line"></polyline>
                      @for (q of r.spark.points; track $index) {
                        <circle [attr.cx]="q.x" [attr.cy]="q.y" [attr.r]="q.here ? 3.5 : 2.2" [class.here]="q.here"><title>{{ q.date }}: {{ q.value }} mm</title></circle>
                      }
                    </svg></button>
                  } @else { <span class="muted">—</span> }
                </td>
                <td data-col="lt">{{ rate(r.a.longRate) }}</td><td data-col="st">{{ rate(r.a.shortRate) }}</td>
                <td data-col="life">{{ r.a.remainingLife === null ? '—' : r.a.remainingLife + ' y' }}</td>
                <td data-col="next">{{ r.a.next || '—' }}</td>
                <td><span class="chip" [class]="state(r.state).tone" [matTooltip]="state(r.state).text" [attr.data-state]="r.state">
                  <mat-icon>{{ state(r.state).icon }}</mat-icon></span>
                  @for (f of (r.a.flags || []); track f) {
                    <span class="chip flag" [matTooltip]="flagText(f)" [attr.data-flag]="f"><mat-icon>flag</mat-icon></span>
                  }</td>
                @if (projectId && mayEdit) {
                  <td>@if (r.mine) { <button mat-icon-button type="button" (click)="remove(r)" aria-label="Remove this inspection's reading" matTooltip="Remove this inspection's reading" data-act="ut-remove"><mat-icon>delete</mat-icon></button> }</td>
                }
              </tr>
              @if (open.has(r.id) && r.detail; as g) {
                <tr class="th__detailrow" [attr.data-detail]="r.name"><td colspan="13">
                  <svg class="th__detail" [attr.viewBox]="'0 0 ' + g.W + ' ' + g.H" [attr.aria-label]="r.name + ': every UT reading'">
                    @for (k of g.ticks; track k.label) { <line [attr.x1]="k.x" [attr.x2]="k.x" y1="8" [attr.y2]="g.H - g.B" class="grid"></line>
                      <text [attr.x]="k.x" [attr.y]="g.H - 8" text-anchor="middle" class="ax">{{ k.label }}</text> }
                    <!-- nominal and tmin named in the right margin; where it is heading, at the end of the dashed line -->
                    @if (g.nominalY !== null) { <line [attr.x1]="g.L" [attr.x2]="g.W - 86" [attr.y1]="g.nominalY" [attr.y2]="g.nominalY" class="nom"></line>
                      <text [attr.x]="g.W - 82" [attr.y]="g.nominalY + 3" class="ax">nominal {{ g.nominal }}</text> }
                    @if (g.tminY !== null) { <line [attr.x1]="g.L" [attr.x2]="g.W - 86" [attr.y1]="g.tminY" [attr.y2]="g.tminY" class="tmin"></line>
                      <text [attr.x]="g.W - 82" [attr.y]="g.tminY + 3" class="ax bad">tmin {{ g.tmin }}</text> }
                    @if (g.proj) { <line [attr.x1]="g.proj.x1" [attr.y1]="g.proj.y1" [attr.x2]="g.proj.x2" [attr.y2]="g.proj.y2" class="proj"></line>
                      <circle [attr.cx]="g.proj.x2" [attr.cy]="g.proj.y2" r="3" class="reach"></circle>
                      <text [attr.x]="g.proj.x2" [attr.y]="g.proj.y2 + 16" text-anchor="end" class="ax bad" data-part="ut-reach">tmin about {{ g.proj.date }}</text> }
                    <polyline [attr.points]="g.line" class="line"></polyline>
                    @for (q of g.pts; track $index) {
                      <circle [attr.cx]="q.x" [attr.cy]="q.y" [attr.r]="q.here ? 5 : 3.5" [class.here]="q.here"><title>{{ q.date }}: {{ q.value }} mm</title></circle>
                      <text [attr.x]="q.x" [attr.y]="q.y - 9" text-anchor="middle" class="val">{{ q.value }}</text>
                    }
                  </svg>
                  <p class="muted th__detailnote">{{ g.pts.length }} reading{{ g.pts.length === 1 ? '' : 's' }} from {{ g.pts[0].date }} to {{ g.pts[g.pts.length - 1].date }}{{ g.rate ? ' · ' + g.rate + ' mm/y' : '' }}{{ g.proj ? ' · at this rate it reaches tmin about ' + g.proj.date : '' }}.</p>
                </td></tr>
              }
            }
            @if (!rows.length) { <tr><td colspan="13" class="muted" data-part="ut-none">No CML matches this choice.</td></tr> }
          </tbody>
        </table>
        @if (pecRows.length) {
          <!-- PEC (issue #4): an average wall through insulation, kept apart from the wall history above and never in a rate;
               a wall under the screening share of the nominal, or at tmin, asks for UT there -->
          <h3 class="th__pech" data-part="pec-head">PEC screening <small class="muted">pulsed eddy current, through insulation · never used in the rates above</small></h3>
          <table class="th__grid" data-part="pec-table">
            <thead><tr><th>CML</th><th>Date</th><th matTooltip="Average wall as a share of the nominal">Wall %</th><th matTooltip="Average wall over the footprint">Wall</th>
              <th>Footprint</th><th>Insulation</th><th></th>@if (projectId && mayEdit) { <th></th> }</tr></thead>
            <tbody>
              @for (p of pecRows; track p.tagId + p.projectId) {
                <tr [attr.data-pec]="p.name" [class.st-due]="p.screen">
                  <td><b>{{ p.name }}</b></td><td>{{ p.date }}</td><td>{{ p.wallPercent === null ? '—' : p.wallPercent + ' %' }}</td><td>{{ mm(p.value) }}</td>
                  <td>{{ p.footprint === null ? '—' : p.footprint + ' mm' }}</td><td>{{ p.insulation === null ? '—' : p.insulation + ' mm' }}</td>
                  <td>@if (p.screen && p.followedUp) { <span class="chip ok" data-state="pec-followed" [matTooltip]="'Screened under ' + (data?.pecScreen || 90) + ' %; the wall was then measured with ' + p.followedUp.method + ' on ' + p.followedUp.date">
                        <mat-icon>check</mat-icon> {{ p.followedUp.method }} {{ mm(p.followedUp.value) }}</span>
                      } @else if (p.screen) { <span class="chip warn" data-state="pec-screen" [matTooltip]="'Under ' + (data?.pecScreen || 90) + ' % of the nominal, or at tmin: measure the wall here with UT'"><mat-icon>search</mat-icon> UT follow-up</span> }</td>
                  @if (projectId && mayEdit) {
                    <td>@if (p.projectId === projectId) { <button mat-icon-button type="button" (click)="remove(p)" aria-label="Remove this PEC reading" data-act="pec-remove"><mat-icon>delete</mat-icon></button> }</td>
                  }
                </tr>
              }
            </tbody>
          </table>
        }
      } @else {
        <div data-part="ut-empty"><app-empty-state icon="straighten" title="No CMLs yet" help="thickness"
          [text]="emptyText"></app-empty-state></div>
      }
    } @else if (error) {
      <p class="hint">{{ error }}</p>
    }
  </div>`,
  styles: [`
    .th__method { margin-left: 6px; padding: 0 5px; border-radius: 3px; background: var(--dd-raised); color: var(--dd-ink-2); font-size: 0.7rem; font-weight: 600; }
    .th__why { font-size: 0.72rem; color: var(--dd-ink-3); max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .th__pech { margin: 20px 0 8px; font-size: 1rem; } .th__pech small { font-weight: 400; margin-left: 6px; }
    .th__prev { max-height: 420px; overflow: auto; margin: 6px 0; } .th__to { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .th__by { font-weight: 600; } .th__by small { font-weight: 400; color: var(--dd-ink-2); } .th__by[data-by=new] { color: #b06200; } .th__by[data-by=code] { color: var(--dd-primary); }
    .th { padding: 16px 20px; max-width: 1200px; }
    .th__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
    .th__head h2 { margin: 0 0 4px; font-size: 1.05rem; }
    .th__acts { display: flex; gap: 8px; }
    .hint { color: var(--dd-ink-2); font-size: 0.84rem; margin: 0 0 8px; }
    .th__rules { display: flex; gap: 6px; align-items: center; font-size: 0.82rem; color: var(--dd-ink-2); margin: 4px 0 12px; }
    .th__rules.draft { color: var(--dd-warn, #a86400); }
    .th__rules mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .th__box { border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); padding: 12px; margin-bottom: 14px; background: var(--dd-surface); }
    .th__box h3 { margin: 0 0 10px; font-size: 0.92rem; }
    .th__sheet { display: inline-block; width: 180px; margin: 0 6px; vertical-align: middle; }
    .th__map { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 10px; }
    .th__map label, .th__map .th__lab { display: flex; flex-direction: column; gap: 4px; font-size: 0.78rem; color: var(--dd-ink-2); min-width: 160px; }
    .th__in { font: inherit; font-size: 0.88rem; padding: 6px 8px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
    .th__in.num { width: 100px; }
    .th__row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .th__sum { display: flex; gap: 18px; flex-wrap: wrap; font-size: 0.86rem; margin: 0 0 10px; align-items: center; }
    .th__sum .bad { color: var(--dd-bad, #c62828); display: inline-flex; gap: 4px; align-items: center; }
    .th__sum mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .th__grid { width: 100%; border-collapse: collapse; font-size: 0.84rem; }
    .th__tools { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin: 0 0 8px; font-size: .82rem; }
    .th__chips { display: inline-flex; gap: 4px; flex-wrap: wrap; }
    .th__chip { border: 1px solid var(--dd-line-strong); background: var(--dd-surface); color: var(--dd-ink-2); border-radius: 12px; padding: 1px 10px; cursor: pointer; }
    .th__chip.on { border-color: var(--dd-primary); color: var(--dd-primary); background: var(--dd-primary-soft); font-weight: 600; }
    .th__chip .n { opacity: .7; } .th__sort select { margin-left: 4px; }
    .th__cml { color: inherit; text-decoration: none; } .th__cml:hover { text-decoration: underline; color: var(--dd-primary); }
    .th__spark { width: 120px; height: 30px; display: block; }
    .th__sparkbtn { border: 0; background: transparent; padding: 0; cursor: pointer; border-radius: 4px; } .th__sparkbtn:hover { background: var(--dd-primary-soft); }
    .th__detailrow td { background: var(--dd-raised); }
    .th__detail { width: 100%; max-width: 760px; height: auto; display: block; }
    .th__detail .line { fill: none; stroke: var(--dd-primary); stroke-width: 2; } .th__detail circle { fill: var(--dd-primary); }
    .th__detail circle.here { fill: var(--dd-warn, #e0a100); stroke: var(--dd-ink); stroke-width: .8; }
    .th__detail .grid { stroke: var(--dd-line); } .th__detail .nom { stroke: var(--dd-ink-3); stroke-dasharray: 2 3; }
    .th__detail .tmin { stroke: var(--dd-bad, #c62828); stroke-dasharray: 5 3; } .th__detail .proj { stroke: var(--dd-bad, #c62828); stroke-dasharray: 2 3; stroke-width: 1.5; }
    .th__detail .ax { font-size: 10px; fill: var(--dd-ink-2); } .th__detail .ax.bad { fill: var(--dd-bad, #c62828); }
    .th__detail .val { font-size: 10px; fill: var(--dd-ink); } .th__detail circle.reach { fill: none; stroke: var(--dd-bad, #c62828); stroke-width: 1.5; } .th__detailnote { margin: 4px 0 0; font-size: .8rem; }
    .th__spark .line { fill: none; stroke: var(--dd-primary); stroke-width: 1.5; }
    .th__spark circle { fill: var(--dd-primary); } .th__spark circle.here { fill: var(--dd-warn, #e0a100); stroke: var(--dd-ink); stroke-width: .6; }
    .th__spark .tmin { stroke: var(--dd-bad, #c62828); stroke-dasharray: 3 2; stroke-width: 1; }
    .th__grid th { text-align: left; font-weight: 600; color: var(--dd-ink-2); border-bottom: 1px solid var(--dd-line-strong); padding: 6px; white-space: nowrap; }
    .th__grid td { border-bottom: 1px solid var(--dd-line); padding: 6px; }
    .th__grid.small { font-size: 0.78rem; margin-bottom: 10px; }
    tr.st-below-tmin td { background: color-mix(in srgb, var(--dd-bad, #c62828) 10%, transparent); }
    .chip { display: inline-flex; } .chip mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .chip.flag { color: var(--dd-warn, #a86400); margin-left: 2px; }
    .chip.bad { color: var(--dd-bad, #c62828); } .chip.warn { color: var(--dd-warn, #a86400); } .chip.ok { color: var(--dd-ok, #2e7d32); } .chip.muted { color: var(--dd-ink-3); }
  `],
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class ThicknessComponent implements OnInit, OnDestroy {
  projectId: string | null = null;
  assetId: string | null = null;
  data: any = null;
  error = '';
  rows: any[] = [];
  /** Every CML; rows is those the filter keeps, in the order chosen (kept per person). */
  allRows: any[] = [];
  readonly filters = [{ key: 'all', label: 'All' }, { key: 'below', label: 'At or below tmin' }, { key: 'due', label: 'Measurement due' },
                      { key: 'low', label: 'Under 2 years left' }, { key: 'none', label: 'Not measured' }];
  filter = (() => { try { return localStorage.getItem('dd.ut.filter') || 'all'; } catch { return 'all'; } })();
  sort = (() => { try { return localStorage.getItem('dd.ut.sort') || 'worst'; } catch { return 'worst'; } })();
  private keep(r: any, f: string): boolean {
    const life = r.a.remainingLife;
    return f === 'below' ? r.state === 'below-tmin' : f === 'due' ? r.state === 'due' : f === 'low' ? life !== null && life !== undefined && life < 2
      : f === 'none' ? r.state === 'no-reading' : true;
  }
  countOf(f: string): number { return this.allRows.filter(r => this.keep(r, f)).length; }
  setFilter(f: string): void { this.filter = f; try { localStorage.setItem('dd.ut.filter', f); } catch { /* this visit */ } this.arrange(); }
  setSort(s: string): void { this.sort = s; try { localStorage.setItem('dd.ut.sort', s); } catch { /* this visit */ } this.arrange(); }
  private arrange(): void {
    const RANK: Record<string, number> = { 'below-tmin': 0, due: 1, ok: 3, 'one-reading': 4, 'no-tmin': 5, 'no-reading': 6 };
    const life = (r: any) => r.a.remainingLife ?? 1e9;
    const rank = (r: any) => r.state === 'ok' && life(r) < 2 ? 2 : RANK[r.state] ?? 7;
    const byName = (a: any, b: any) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true });
    this.rows = this.allRows.filter(r => this.keep(r, this.filter)).sort(this.sort === 'name' ? byName
      : this.sort === 'life' ? (a, b) => life(a) - life(b) || byName(a, b) : (a, b) => rank(a) - rank(b) || life(a) - life(b) || byName(a, b));
  }
  summary: any = null;
  busy = false;
  adding = false;
  one = this.blankOne();
  private blankOne(keep: any = {}): any {
    return { tagId: null as string | null, cml: '', component: '', readings: '', nominal: null, tmin: null, note: '', method: 'UT',
             wallPercent: null, footprint: null, insulation: null, ...keep };
  }
  mapping: { name: string, sheet: string, headers: string[], rows: any[][], map: Record<string, number | null>, readings: number[], halves: number } | null = null;
  private book: { name: string, sheets: { name: string, rows: any[][] }[] } | null = null;
  /** The asset's tags (to pick one for a row), the rows' matches (the API's dry run) and the tags picked by row. */
  tags: any[] = [];
  matches: any[] = [];
  picks: Record<number, string> = {};
  private matchKey = '';
  get sheets(): string[] { return this.book?.sheets.map(x => x.name) || []; }
  private readonly baseFields = [{ key: 'cml', label: 'CML' }, { key: 'component', label: 'Component' }, { key: 'nominal', label: 'Nominal (mm)' },
                                  { key: 'tmin', label: 'tmin (mm)' }, { key: 'note', label: 'Note' }];
  private readonly pecFields = [{ key: 'wallPercent', label: 'Wall (% of nominal)' }, { key: 'footprint', label: 'Footprint (mm)' },
                                { key: 'insulation', label: 'Insulation (mm)' }];
  get fields(): { key: string, label: string }[] { return this.hasPec ? [...this.baseFields, ...this.pecFields] : this.baseFields; }
  /** Any row read as PEC (the file's method, or a row's own in a Method column). */
  get hasPec(): boolean {
    const m = this.mapping;
    return this.importMethod === 'PEC' || (!!m && this.methodColumn !== null && m.rows.some(r => methodIn(r[this.methodColumn!]) === 'PEC'));
  }
  /** Why the import's method is what it is (detected from the file, or chosen), and the file's Method column if any. */
  methodWhy = '';
  methodColumn: number | null = null;
  chooseMethod(m: UtMethod): void { this.importMethod = m; this.methodWhy = this.methodColumn !== null ? 'Chosen by you, for rows whose Method says none' : 'Chosen by you'; this.cd.markForCheck(); }
  /** What measured the readings (issues #4, #5). */
  readonly methods = [{ key: 'UT', label: 'UT (spot thickness)' }, { key: 'PAUT', label: 'PAUT (corrosion map, least wall)' },
                      { key: 'PEC', label: 'PEC (pulsed eddy current, through insulation)' }];
  importMethod: 'UT' | 'PAUT' | 'PEC' = 'UT';
  methodWord(m: string | null | undefined): string { return m && m !== 'UT' ? m : ''; }
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, private backend: BackendService, public org: OrgContextService, private toastr: ToastrService,
              private cd: ChangeDetectorRef) { }

  get mayEdit(): boolean { return this.org.canEdit; }

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntil(this.destroy$)).subscribe(p => {
      this.projectId = p.get('projectId'); this.assetId = p.get('assetId');
      this.load();
    });
  }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  load(): void {
    const api = this.backend.platformApi.thickness;
    const ask = this.projectId ? api.ofInspection(this.projectId) : this.assetId ? api.ofAsset(this.assetId) : null;
    if (!ask) { return; }
    ask.then(d => {
      this.data = d; this.error = ''; this.build();
      if (d?.assetId && !this.tags.length) {
        this.backend.getAssetTags(d.assetId).pipe(take(1)).subscribe(t => { this.tags = t || []; this.cd.markForCheck(); }, () => null);
      }
    })
      .catch(e => { this.data = null; this.error = e?.message || 'Could not load the thickness readings'; })
      .finally(() => this.cd.markForCheck());
  }

  private build(): void {
    const d = this.data;
    const byTag = new Map((d.assessment?.cmls || []).map((a: any) => [a.tagId, a]));
    const own = new Map((d.own || []).map((r: any) => [r.tagId, r]));
    // a CML only PEC has screened (no wall reading yet) is in the PEC table below, not here as "not measured"
    const walled = new Set((d.readings || []).map((r: any) => r.tagId));
    const pecOnly = new Set((d.pec || []).map((p: any) => p.tagId).filter((id: string) => !walled.has(id)));
    this.allRows = (d.cmls || []).filter((c: any) => !pecOnly.has(c.id)).map((c: any) => {
      const a: any = byTag.get(c.id) || {};
      const mine: any = own.get(c.id) || null;
      const shown = this.projectId ? mine : a.latest;
      const read = (d.readings || []).find((r: any) => r.tagId === c.id && r.projectId === (shown?.projectId || mine?.projectId));
      const pts = read?.points || [];
      // before: on an inspection that didn't measure it, its latest reading so far; else the one before its latest
      const before = this.projectId && !mine ? a.latest : a.previous;
      // every reading over the visits, for the small chart (this inspection's marked on an inspection)
      const rs = (d.readings || []).filter((r: any) => r.tagId === c.id && r.date).sort((x: any, y: any) => String(x.date).localeCompare(String(y.date)));
      const tmin = a.tmin ?? null;
      const vals = rs.map((r: any) => r.value).concat(tmin !== null ? [tmin] : []);
      const hi = vals.length ? Math.max(...vals) : 0, lo = vals.length ? Math.min(...vals) : 0, span = hi - lo || 1;
      const y = (v: number) => Math.round((3 + (hi - v) / span * 24) * 10) / 10;
      // spaced by date, so uneven gaps between campaigns show as they were
      const t = (r: any) => new Date(String(r.date).slice(0, 10)).getTime();
      const t0 = rs.length ? t(rs[0]) : 0, t1 = rs.length ? t(rs[rs.length - 1]) : 0;
      const x = (i: number) => rs.length > 1 && t1 > t0 ? Math.round(4 + (t(rs[i]) - t0) / (t1 - t0) * 112) : 60;
      const sp = rs.map((r: any, i: number) => ({ x: x(i), y: y(r.value), value: r.value, date: String(r.date).slice(0, 10), here: !!this.projectId && r.projectId === this.projectId }));
      return { id: c.id, name: c.name, component: c.component, a, mine: !!mine, mineMethod: mine?.method || 'UT', method: read?.method || 'UT', shown, before, state: a.state || 'no-reading',
               points: pts.length > 1 ? `Points: ${pts.join(', ')} mm (the least counts)` : '',
               spark: { points: sp, line: sp.map((q: any) => `${q.x},${q.y}`).join(' '), tminY: tmin !== null ? y(tmin) : null },
               detail: this.detailOf(rs, a) };
    });
    this.arrange();
    const gov = this.allRows.find(r => r.id === d.assessment?.governing);
    this.summary = { cmls: this.allRows.length, below: d.assessment?.belowTmin || 0,
                     governing: gov && gov.a.remainingLife !== null ? `${gov.name} (${gov.a.remainingLife} y)` : null, next: d.assessment?.next || null };
  }

  /** PEC readings (issue #4): this inspection's on an inspection, every one on the asset; with their CML's name. */
  get pecRows(): any[] {
    const names = new Map((this.data?.cmls || []).map((c: any) => [c.id, c.name]));
    return (this.data?.pec || []).filter((p: any) => !this.projectId || p.projectId === this.projectId).map((p: any) => ({ ...p, name: names.get(p.tagId) || '—' }));
  }

  /** Which CMLs show their larger chart. */
  open = new Set<string>();
  toggle(id: string): void { if (this.open.has(id)) { this.open.delete(id); } else { this.open.add(id); } this.open = new Set(this.open); }

  /** A CML's larger chart: every reading by date with its value, tmin, and at the present rate the date it reaches tmin. */
  private detailOf(rs: any[], a: any) {
    if (!rs.length) { return null; }
    const W = 640, H = 180, L = 16, R = 90, T = 22, B = 26;
    const t = (d: string) => new Date(String(d).slice(0, 10)).getTime();
    const tmin = a.tmin ?? null, last = rs[rs.length - 1];
    const rates = [a.shortRate, a.longRate].filter((v: any) => typeof v === 'number' && v > 0);
    const rate = rates.length ? Math.max(...rates) : null;
    const reach = tmin !== null && rate && last.value > tmin ? new Date(t(last.date) + (last.value - tmin) / rate * 365.25 * 864e5).toISOString().slice(0, 10) : null;
    const end = reach && t(reach) - t(last.date) < 25 * 365.25 * 864e5 ? reach : null;     // a projection beyond 25 years isn't drawn
    const ts = rs.map((r: any) => t(r.date)).concat(end ? [t(end)] : []);
    const x0 = Math.min(...ts), x1 = Math.max(...ts) > x0 ? Math.max(...ts) : x0 + 864e5 * 365;
    const vals = rs.map((r: any) => r.value).concat(tmin !== null ? [tmin] : []).concat(a.nominal ? [a.nominal] : []);
    const hi = Math.max(...vals) + 0.3, lo = Math.min(...vals) - 0.3;
    const X = (ms: number) => Math.round((L + (ms - x0) / (x1 - x0) * (W - L - R)) * 10) / 10;
    const Y = (v: number) => Math.round((T + (hi - v) / (hi - lo) * (H - T - B)) * 10) / 10;
    const pts = rs.map((r: any) => ({ x: X(t(r.date)), y: Y(r.value), value: r.value, date: String(r.date).slice(0, 10), here: !!this.projectId && r.projectId === this.projectId }));
    const years = new Date(x1).getUTCFullYear() - new Date(x0).getUTCFullYear();
    const ticks = Array.from({ length: years + 2 }, (_, i) => new Date(x0).getUTCFullYear() + i)
      .map(yy => ({ x: X(Date.UTC(yy, 0, 1)), label: String(yy) })).filter(k => k.x >= L && k.x <= W - R)
      .filter((k, i, all) => all.length <= 8 || i % Math.ceil(all.length / 8) === 0);
    return { W, H, L, B, pts, line: pts.map((p: any) => `${p.x},${p.y}`).join(' '), ticks,
             tminY: tmin !== null ? Y(tmin) : null, tmin, nominalY: a.nominal ? Y(a.nominal) : null, nominal: a.nominal || null,
             proj: end ? { x1: pts[pts.length - 1].x, y1: pts[pts.length - 1].y, x2: X(t(end)), y2: Y(tmin), date: end } : null, rate };
  }

  state(s: string) { return STATE[s] || STATE['no-reading']; }
  /** What a CML's flag means (functions/src/thickness.ts). */
  flagText(f: string): string {
    return ({ 'above-nominal': 'A reading is above the nominal thickness: check the nominal, or the reading',
              growth: 'The wall reads thicker than before: a measurement to check (not used as a rate)',
              'close-readings': 'Readings less than 90 days apart: no rate is taken between them',
              'no-rate': 'No corrosion rate yet: the next measurement is set to find one' } as Record<string, string>)[f] || f;
  }
  mm(v: any): string { return v === null || v === undefined ? '—' : `${v} mm`; }
  rate(v: any): string { return v === null || v === undefined ? '—' : `${v} mm/y`; }
  pct(f: number): string { return `${Math.round(f * 100)} %`; }
  rateWord(r: string): string { return r === 'long' ? 'long-term' : r === 'short' ? 'short-term' : 'higher of the long- and short-term'; }

  /** A CSV or Excel file read here (nothing is sent until Import): the table found in its sheets (ut-table.ts: a cover
   *  sheet, details above the header row, and a table printed in two halves side by side are read), columns guessed. */
  pick(f: File | undefined): void {
    if (!f) { return; }
    f.arrayBuffer().then(buf => {
      const wb = XLSX.read(buf, { type: 'array' });
      const sheets = wb.SheetNames.map(name => ({ name,
        rows: (XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, blankrows: false }) as any[][]) }));
      this.book = { name: f.name, sheets };
      const first = sheets.find(x => tableOf(x.rows));
      if (!first) { this.book = null; this.toastr.error('No sheet has a header row with a CML (or point) column and a reading column', 'Nothing to import'); return; }
      this.useSheet(first.name);
    }).catch(e => this.toastr.error(e?.message || 'Could not read the file', 'Not imported'));
  }

  /** Read the table on another sheet of the file picked. */
  useSheet(name: string): void {
    const sh = this.book?.sheets.find(x => x.name === name);
    const t = sh && tableOf(sh.rows);
    if (!this.book || !t) { this.toastr.error(`No table with a CML (or point) column and a reading column on ${name}`, 'Nothing to import'); return; }
    const g = guessColumns(t.headers);
    const pecCol = (re: RegExp) => { const i = t.headers.findIndex((h, j) => re.test(String(h)) && !Object.values(g.map).includes(j) && !g.readings.includes(j)); return i >= 0 ? i : null; };
    const map = { ...g.map, wallPercent: pecCol(PEC_PERCENT), footprint: pecCol(/footprint/i), insulation: pecCol(/insulation|lift.?off/i) };
    // what measured them, detected from the file (its Method column, its words anywhere, its columns): changeable
    const det = detectMethod(this.book.name, this.book.sheets, t.headers, t.rows);
    this.importMethod = det.method; this.methodColumn = det.column;
    this.methodWhy = `Detected: ${det.method} · ${det.why}`;
    this.mapping = { name: this.book.name, sheet: name, headers: t.headers, rows: t.rows, map, readings: g.readings, halves: t.halves };
    this.picks = {}; this.matches = []; this.matchKey = '';
    this.adding = false;
    this.cd.markForCheck();
  }

  /** The rows as the API takes them (empty CML or no points: left out). */
  rowsOf(): any[] {
    const m = this.mapping;
    if (!m || m.map.cml === null) { return []; }
    const cell = (r: any[], i: number | null) => i === null || i === undefined ? '' : String(r[i] ?? '').trim();
    // each row's method: its own in a Method column, else the file's
    const methodOf = (r: any[]): UtMethod => (this.methodColumn !== null ? methodIn(r[this.methodColumn]) : null) || this.importMethod;
    return m.rows.map(r => {
      const method = methodOf(r), pec = method === 'PEC';
      return {
        cml: cell(r, m.map.cml), component: cell(r, m.map.component), nominal: numberOf(cell(r, m.map.nominal)), tmin: numberOf(cell(r, m.map.tmin)),
        note: cell(r, m.map.note), readings: m.readings.map(i => numberOf(cell(r, i))).filter((v): v is string => !!v), method,
        ...(pec ? { wallPercent: numberOf(cell(r, m.map['wallPercent'])), footprint: numberOf(cell(r, m.map['footprint'])), insulation: numberOf(cell(r, m.map['insulation'])) } : {}),
      };
    }).filter((x: any) => x.cml && (x.readings.length || (x.method === 'PEC' && x.wallPercent))).map((x, i) => this.picks[i] ? { ...x, tagId: this.picks[i] } : x)
      .map((x: any) => x.method === 'PEC' && !x.readings.length ? (({ readings, ...rest }) => rest)(x) : x);
  }
  /** Every row, with where it goes (asked again when the columns or the picks change). */
  get preview(): any[] {
    const rows = this.rowsOf();
    const key = JSON.stringify(rows.map((r: any) => [r.cml, r.component, r.tagId || '', r.method]));
    if (key !== this.matchKey && this.projectId && rows.length) {
      this.matchKey = key;
      this.backend.platformApi.thickness.matchReadings(this.projectId, rows.map(({ readings, ...r }) => r))
        .then(m => { if (this.matchKey === key) { this.matches = m.rows; this.cd.markForCheck(); } })
        .catch(() => { this.matches = []; this.cd.markForCheck(); });
    }
    return rows;
  }
  matchOf(i: number): any { return this.matches[i] || null; }
  get matchSummary(): string {
    const m = this.matches;
    if (!m.length) { return ''; }
    const n = (b: string) => m.filter(x => x.by === b).length;
    const parts = [n('name') && `${n('name')} by name`, n('code') && `${n('code')} by code`, n('picked') && `${n('picked')} picked`, n('new') && `${n('new')} new`].filter(Boolean);
    return `${m.length} rows: ${parts.join(', ')}.`;
  }
  byWord(m: any): string { return m.by === 'name' ? ' · by name' : m.by === 'code' ? ' · by its code' : m.by === 'picked' ? ' · picked' : ''; }
  byTip(m: any): string {
    return m.by === 'new' ? 'No CML of this name or code on the asset: one is added' : m.by === 'code' ? `The file names it by ${m.tagName}'s code` : '';
  }
  pickFor(i: number, id: string | null): void {
    const next = { ...this.picks };
    if (id) { next[i] = id; } else { delete next[i]; }
    this.picks = next;
    this.cd.markForCheck();
  }

  importRows(): void {
    const rows = this.rowsOf();
    this.save(rows, () => { this.mapping = null; this.book = null; this.picks = {}; this.matches = []; this.matchKey = ''; this.tags = []; });
  }

  get emptyText(): string {
    return this.projectId && this.mayEdit
      ? "Import this inspection's readings from your gauge or a contractor's report (CSV or Excel), or add them one by one. Template gives a sheet to fill in; CMLs and components new to the asset are added as its tags."
      : "Readings are imported on an inspection's Thickness tab (a thickness survey or UT campaign has an inspection of its own).";
  }
  /** A sheet to measure into: the CMLs known (component, nominal, tmin), a reading column or two to fill in. */
  template(): void {
    const rows = this.rows.map(r => [r.name, r.component || '', r.a?.nominal ?? '', r.a?.tmin ?? '', '', '', '']);
    downloadCsv(`deepdive-ut-readings-${fileSafe(this.data?.assetId || 'asset')}.csv`,
      [['CML', 'Component', 'Nominal (mm)', 'tmin (mm)', 'Reading 1 (mm)', 'Reading 2 (mm)', 'Note'], ...rows]);
  }
  /** Tags with parts under them hold no readings (their CMLs do): greyed in the pickers. */
  get withParts(): string[] {
    const parents = new Set(this.tags.filter(t => t.parentId && !t.deleted).map(t => t.parentId));
    return this.tags.filter(t => t.kind !== 'cml' && parents.has(t.id)).map(t => t.id);
  }
  readonly partsNote = 'Has parts under it: pick the CML itself';
  /** A tag picked for the reading: a CML's nominal and tmin filled in from it. */
  pickOne(id: string | null): void {
    const t = id ? this.tags.find(x => x.id === id) : null;
    this.one = { ...this.one, tagId: id, cml: t ? '' : this.one.cml,
                 nominal: t?.nominals?.wallThickness ?? this.one.nominal, tmin: t?.limits?.wallThickness?.limit ?? this.one.tmin };
    this.cd.markForCheck();
  }
  addOne(): void {
    const o = this.one;
    const row: any = { cml: o.tagId ? '' : o.cml.trim(), component: o.component.trim(), nominal: o.nominal, tmin: o.tmin, note: o.note, method: o.method };
    if (String(o.readings || '').trim()) { row.readings = o.readings; }
    if (o.method === 'PEC') { Object.assign(row, { wallPercent: o.wallPercent, footprint: o.footprint, insulation: o.insulation }); }
    if (o.tagId) { row.tagId = o.tagId; }
    this.save([row], () => { this.one = this.blankOne({ component: o.component, method: o.method }); this.tags = []; });
  }

  private save(rows: any[], done: () => void): void {
    if (!this.projectId || !rows.length) { return; }
    this.busy = true;
    this.backend.platformApi.thickness.saveReadings(this.projectId, rows).then(r => {
      this.toastr.success(`${r.cmlsMade ? `${r.cmlsMade} new CMLs, ` : ''}${r.componentsMade ? `${r.componentsMade} new components` : ''}`.replace(/, $/, ''),
                          `${r.readings} reading${r.readings === 1 ? '' : 's'} saved`);
      done(); this.load();
    }).catch(e => this.toastr.error(e?.message || 'Could not save', 'Not saved'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  remove(r: any): void {
    if (!this.projectId) { return; }
    this.backend.platformApi.thickness.removeReading(this.projectId, r.tagId || r.id, r.tagId ? r.method : r.mineMethod).then(() => this.load())
      .catch(e => this.toastr.error(e?.message || 'Could not remove it'));
  }
}
