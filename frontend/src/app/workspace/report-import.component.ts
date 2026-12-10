/**
 * Import a report (report import, 2026-12-02; functions/src/api/report-imports.ts): an old inspection report (PDF or
 * Word) read into an asset's UT readings or findings. At /dashboard/assets/:assetId/import-report, inside the asset's
 * tabs; ?id= one import, ?kind= the kind to start with. Reached from the asset's Activities, its Overview's empty state
 * and its Thickness tab (one page, every entry point: feedback "changes reach every entry point").
 *
 * Nothing is saved until the person has looked at what was found beside the report's pages: each reading or finding
 * shows its page (and the photograph a finding is on), and they choose the inspection it goes into, a new one dated
 * from the report or one the asset has.
 */
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { merge, Subject } from 'rxjs';
import { take, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { ProfileService } from '../services/profile.service';
import { UiService } from '../services/ui.service';
import { classLevels } from '../models/profile';
import { EmptyStateComponent } from '../shared/empty-state.component';
import { TagPickerComponent } from '../shared/tag-picker.component';

type Kind = 'thickness' | 'findings';
const WORKING = ['queued', 'reading', 'saving'];
const STATUS: Record<string, string> = { 'waiting-file': 'Waiting for its file', queued: 'Waiting to start', reading: 'Reading', ready: 'To review',
                                         failed: 'Could not be read', saving: 'Saving', saved: 'Saved' };

@Component({
  selector: 'app-report-import',
  imports: [FormsModule, RouterModule, MatButtonModule, MatIconModule, MatSelectModule, MatTooltipModule, EmptyStateComponent, TagPickerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="ri" data-part="report-import">
    <div class="ri__head">
      <div>
        <h2>Import a report</h2>
        <p class="hint">An old inspection report (PDF or Word) read into this {{ org.label('asset').toLowerCase() }}'s data. You check what was found beside the report's pages before anything is saved.</p>
      </div>
      @if (imp) { <a mat-button class="ml-auto" [routerLink]="[]" [queryParams]="{}" data-act="ri-new"><mat-icon>add</mat-icon> Another report</a> }
    </div>

    @if (!imp) {
      <section class="ri__start" data-part="ri-start">
        <div class="ri__kinds">
          @for (k of kinds; track k.key) {
            <button type="button" class="ri__kind" [class.on]="kind === k.key" (click)="kind = k.key" [attr.data-kind]="k.key">
              <mat-icon>{{ k.icon }}</mat-icon><b>{{ k.title }}</b><span>{{ k.text }}</span>
            </button>
          }
        </div>
        <p class="hint">Other kinds of report (radiography, drone surveys, ROV, ...) can be imported on request: contact your support.</p>
        @if (org.canEdit) {
          <button mat-flat-button color="primary" (click)="file.click()" [disabled]="busy" data-act="ri-upload"><mat-icon>upload_file</mat-icon> Choose the report</button>
          <input #file type="file" hidden accept=".pdf,.docx" (change)="upload($any($event.target).files?.[0]); file.value = ''" data-part="ri-file">
        }
        @if (error) { <p class="ri__error" data-part="ri-error">{{ error }}</p> }
      </section>
      @if (list.length) {
        <h3 class="ri__h3">Reports imported here</h3>
        <div class="ri__list" data-part="ri-list">
          @for (i of list; track i.id) {
            <a class="ri__row" [routerLink]="[]" [queryParams]="{ id: i.id }" [attr.data-import]="i.id">
              <mat-icon>{{ i.kind === 'thickness' ? 'straighten' : 'report' }}</mat-icon>
              <span class="ri__name">{{ i.file?.fileName || 'A report' }}</span>
              <span class="ri__meta">{{ statusText(i) }} · {{ when(i.createdAt) }} · {{ i.createdByName }}</span>
            </a>
          }
        </div>
      }
    } @else {
      <div class="ri__bar">
        <mat-icon>{{ imp.kind === 'thickness' ? 'straighten' : 'report' }}</mat-icon>
        <b>{{ imp.file?.fileName || 'A report' }}</b>
        <span class="ri__chip" [attr.data-status]="imp.status" data-part="ri-status">{{ statusText(imp) }}</span>
        @if (fileUrl) { <a mat-button [href]="fileUrl" target="_blank" rel="noopener"><mat-icon>open_in_new</mat-icon> The report</a> }
        @if (org.canEdit && imp.status !== 'saving') { <button mat-button class="ml-auto" (click)="remove()" data-act="ri-remove"><mat-icon>delete</mat-icon> Remove</button> }
      </div>

      @if (working) {
        <div class="ri__working" data-part="ri-working"><mat-icon class="spin">autorenew</mat-icon> {{ imp.step || statusText(imp) }}</div>
      }
      @if (imp.status === 'failed' || imp.error) {
        <p class="ri__error" data-part="ri-error">{{ imp.error }}</p>
        @if (imp.status === 'failed' && org.canEdit) { <button mat-stroked-button (click)="readAgain()" data-act="ri-read-again"><mat-icon>refresh</mat-icon> Read again</button> }
      }

      @if (imp.status === 'saved') {
        <app-empty-state icon="task_alt" title="Saved" data-part="ri-saved"
          [text]="(imp.saved?.readings ?? imp.saved?.findings) + (imp.kind === 'thickness' ? ' readings' : ' findings to review') + ' saved into the inspection, with the report\\'s pages in its Imported report data set.'">
          <a mat-flat-button color="primary" [routerLink]="['/dashboard/projects', imp.saved?.projectId, imp.kind === 'thickness' ? 'thickness' : 'review']" data-act="ri-open-inspection">Open the inspection</a>
          @if (imp.kind === 'findings' && org.canEdit) {
            <button mat-stroked-button (click)="markReviewed()" [disabled]="busy" data-act="ri-reviewed"
              matTooltip="Once you have gone through them in Review: clients then see them, as your organisation's rules say">Mark them as reviewed</button>
          }
        </app-empty-state>
        @if (reviewedText) { <p class="hint" data-part="ri-reviewed">{{ reviewedText }}</p> }
        @if (imp.saved?.texts) {
          <section class="ri__box" data-part="ri-kept">
            <h3>Kept from the report</h3>
            <p class="hint">{{ imp.saved.texts }} caption{{ imp.saved.texts === 1 ? '' : 's' }}, recommendation{{ imp.saved.texts === 1 ? '' : 's' }} and notes, on the report's photographs and pages in the {{ org.terms.inspection.singular.toLowerCase() }}: Review shows them with each.</p>
            @for (x of imp.saved.remarks || []; track $index) {
              <p class="ri__kept" [attr.data-kept]="x.kind"><b>{{ remarkWord(x.kind) }}</b> <span class="ri__pg">page {{ x.page ?? '—' }}</span> {{ x.text }}</p>
            }
          </section>
        }
        @if (later.length) {
          <section class="ri__box" data-part="ri-later">
            <h3>The same defects at later visits?</h3>
            <p class="hint">Findings of later {{ org.terms.inspection.plural.toLowerCase() }} with the same class at the same part as one from this report. Confirm the ones that are the same defect: Timeline and Assess then follow it from the report on.</p>
            @for (s of later; track s.findingId) {
              <div class="ri__link" [attr.data-later]="s.findingId">
                <span><b>{{ s.inspectionDate }}</b> · {{ s.defectClass }}{{ s.severityLabel ? ' · ' + s.severityLabel : '' }}</span>
                <span class="ri__pg">from the report: {{ s.imported[0].severityLabel || s.imported[0].defectClass }} · {{ s.imported[0].why.join(', ') }}</span>
                @if (s.linked) { <span class="ri__chip">Linked</span> }
                @else { <button mat-stroked-button (click)="link(s)" data-act="ri-link">Same defect</button> }
                <a mat-button [routerLink]="['/dashboard/projects', s.projectId, 'review']" [queryParams]="{ finding: s.findingId }">Open</a>
              </div>
            }
          </section>
        }
      }

      @if (imp.status === 'ready' && result) {
        <div class="ri__review" data-part="ri-review">
          <div class="ri__left">
            <section class="ri__box" data-part="ri-details">
              <h3>The report</h3>
              <div class="ri__facts">
                <span><i>Date</i>{{ result.details?.date || 'not found' }}</span>
                @if (result.details?.reportNumber) { <span><i>Number</i>{{ result.details.reportNumber }}</span> }
                @if (result.details?.asset || result.details?.assetTag) { <span><i>Asset in the report</i>{{ result.details.asset }}{{ result.details.assetTag ? ' (' + result.details.assetTag + ')' : '' }}</span> }
                @if (result.details?.company) { <span><i>Company named</i>{{ result.details.company }}</span> }
                <span><i>Read</i>{{ result.method === 'rules' ? 'tables, by rules' : 'by ' + (result.model || 'the language model') }}</span>
              </div>
              @if (result.details?.summary) { <p class="hint">{{ result.details.summary }}</p> }
              @for (n of result.notes || []; track n) { <p class="ri__note"><mat-icon>info</mat-icon> {{ n }}</p> }
              <p class="ri__note"><mat-icon>fact_check</mat-icon> Read by software: check each value against its page before saving.</p>
            </section>

            @if (imp.kind === 'thickness') {
              <section class="ri__box" data-part="ri-readings">
                <h3>{{ included(readings) }} of {{ readings.length }} readings</h3>
                @if (readings.length && included(readings) < readings.length) {
                  <button mat-button type="button" (click)="removeUnticked('readings')" data-act="ri-delete-unticked"><mat-icon>delete_sweep</mat-icon> Delete the {{ readings.length - included(readings) }} unticked</button>
                }
                @if (!readings.length) { <p class="hint">No readings were found. A report whose readings are in a table with a CML (or location) column and a measured column reads best.</p> }
                <table class="ri__table">
                  <thead><tr><th></th><th>CML</th><th>Location</th><th>Nominal</th><th>tmin</th><th>Reading(s) mm</th><th>Page</th><th></th></tr></thead>
                  <tbody>
                    @for (r of readings; track $index) {
                      <tr [class.off]="!r.on" [class.sel]="sel === r" (click)="show(r)" [attr.data-reading]="r.cml">
                        <td><input type="checkbox" [(ngModel)]="r.on" (click)="$event.stopPropagation()"></td>
                        <td><input [(ngModel)]="r.cml" class="w8"> @if (r.match) { <mat-icon class="ok" matTooltip="Matches the asset's CML {{ r.match.name }}">link</mat-icon> }</td>
                        <td><input [(ngModel)]="r.component" class="w12"></td>
                        <td><input [(ngModel)]="r.nominal" class="w4"></td>
                        <td><input [(ngModel)]="r.tmin" class="w4"></td>
                        <td><input [(ngModel)]="r.text" class="w8"></td>
                        <td><button mat-button type="button" class="pg" (click)="show(r); $event.stopPropagation()">{{ r.page ?? '—' }}</button></td>
                        <td><button mat-icon-button type="button" class="del" (click)="removeOne('readings', $index); $event.stopPropagation()" matTooltip="Delete this reading" aria-label="Delete this reading" data-act="ri-delete"><mat-icon>delete_outline</mat-icon></button></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </section>
            } @else {
              <section class="ri__box" data-part="ri-findings">
                <h3>{{ included(findings) }} of {{ findings.length }} findings</h3>
                @if (!findings.length) { <p class="hint">No findings were found in the report.</p> }
                @if (findings.length > 1) {
                  <div class="ri__bulk" data-part="ri-bulk">
                    <span>For the ticked ones without one:</span>
                    <mat-select [(ngModel)]="bulkClass" placeholder="Class" class="ri__sel" data-map="bulk-class">
                      <mat-option [value]="null">Keep as they are</mat-option>
                      @for (c of classNames; track c) { <mat-option [value]="c">{{ c }}</mat-option> }
                    </mat-select>
                    <mat-select [(ngModel)]="bulkLevel" placeholder="Level" class="ri__sel ri__sel--s" data-map="bulk-level">
                      <mat-option [value]="null">Keep as they are</mat-option>
                      @for (l of levelsOf(bulkClass || classNames[0]); track l.level) { <mat-option [value]="l.level">{{ l.level }} · {{ l.label }}</mat-option> }
                    </mat-select>
                    <app-tag-picker [tags]="tags" [value]="bulkTag" (valueChange)="bulkTag = $event" [showNone]="!!bulkTag" noneLabel="Keep as they are"
                                    placeholder="Part…" data-part="ri-bulk-part"></app-tag-picker>
                    <input [(ngModel)]="bulkNewTag" placeholder="or a new part" class="w12" data-part="ri-bulk-new-part">
                    <button mat-stroked-button type="button" (click)="applyBulk()" [disabled]="!bulkClass && bulkLevel === null && !bulkTag && !bulkNewTag.trim()" data-act="ri-bulk">Set</button>
                    <button mat-button type="button" (click)="tickAll(!allTicked)" data-act="ri-tick-all">{{ allTicked ? 'Untick all' : 'Tick all' }}</button>
                    @if (included(findings) < findings.length) {
                      <button mat-button type="button" (click)="removeUnticked('findings')" data-act="ri-delete-unticked"><mat-icon>delete_sweep</mat-icon> Delete the {{ findings.length - included(findings) }} unticked</button>
                    }
                  </div>
                }
                @for (f of findings; track $index) {
                  <div class="ri__finding" [class.off]="!f.on" [class.sel]="sel === f" (click)="show(f)" [attr.data-finding]="$index">
                    <div class="ri__frow">
                      <input type="checkbox" [(ngModel)]="f.on" (click)="$event.stopPropagation()">
                      <input [(ngModel)]="f.title" class="ri__title">
                      <span class="ri__pg">page {{ f.page ?? '—' }}{{ f.photo ? ', photo ' + f.photo : '' }}</span>
                      @if (f.added) { <span class="ri__chip" [matTooltip]="f.added === 'hand' ? 'Added by you' : 'Found when the model looked again' + (f.hint ? ': ' + f.hint : '')">{{ f.added === 'hand' ? 'added' : 'second look' }}</span> }
                      <button mat-icon-button type="button" class="del" (click)="removeOne('findings', $index); $event.stopPropagation()" matTooltip="Delete this finding" aria-label="Delete this finding" data-act="ri-delete"><mat-icon>delete_outline</mat-icon></button>
                    </div>
                    <textarea [(ngModel)]="f.description" rows="2"></textarea>
                    <div class="ri__frow">
                      <mat-select [(ngModel)]="f.className" placeholder="Class" class="ri__sel" data-map="class">
                        @for (c of classNames; track c) { <mat-option [value]="c">{{ c }}</mat-option> }
                      </mat-select>
                      <mat-select [(ngModel)]="f.level" placeholder="Level" class="ri__sel ri__sel--s" data-map="level">
                        @for (l of levelsOf(f.className); track l.level) { <mat-option [value]="l.level">{{ l.level }} · {{ l.label }}</mat-option> }
                      </mat-select>
                      @if (f.severityText) { <span class="ri__pg" matTooltip="The severity the report gives">report: {{ f.severityText }}</span> }
                    </div>
                    <div class="ri__frow" (click)="$event.stopPropagation()">
                      <span class="ri__pg">Part</span>
                      <app-tag-picker [tags]="tags" [value]="f.tagId || null" (valueChange)="f.tagId = $event; f.newTag = ''" [showNone]="!!f.tagId" noneLabel="Not placed"
                                      placeholder="Where on the asset…" data-part="ri-part"></app-tag-picker>
                      @if (!f.tagId) { <input [(ngModel)]="f.newTag" placeholder="or a new part" class="w12" data-part="ri-new-part"> }
                      @if (f.tagWhy) { <span class="ri__pg" [matTooltip]="f.tagWhy">suggested</span> }
                    </div>
                    @if (f.action) { <p class="ri__act"><mat-icon>build</mat-icon> {{ f.action }}</p> }
                  </div>
                }
              </section>
            }

            @if (imp.kind === 'findings') {
              <section class="ri__box" data-part="ri-captions">
                <h3>Photo captions without a finding ({{ looseCaptions.length }})</h3>
                <p class="hint">The report's words under its photographs. Ticked ones are kept as the photograph's caption in the {{ org.terms.inspection.singular.toLowerCase() }} (with the photograph); captions of photographs with a finding are always kept.</p>
                @if (!looseCaptions.length) { <p class="hint">None: every captioned photograph has a finding, or the report has no captions.</p> }
                @for (c of looseCaptions; track c.page + ':' + c.photo) {
                  <div class="ri__text" [class.off]="!c.on" [class.sel]="sel === c" (click)="show(c)" [attr.data-caption]="c.page + ':' + c.photo">
                    <input type="checkbox" [(ngModel)]="c.on" (click)="$event.stopPropagation()" matTooltip="Keep it as the photograph's caption" data-field="keep">
                    <span class="ri__pg">page {{ c.page ?? '—' }}, photo {{ c.photo }}</span>
                    <input [(ngModel)]="c.text" class="ri__ttext" (click)="$event.stopPropagation()">
                    @if (org.canEdit) {
                      <button mat-stroked-button type="button" (click)="addFromCaption(c); $event.stopPropagation()" data-act="ri-caption-finding"
                        matTooltip="It records a defect: make it a finding on its photograph">Make a finding</button>
                    }
                  </div>
                }
              </section>
            }

            <section class="ri__box" data-part="ri-remarks">
              <h3>Recommendations and notes ({{ included(remarks) }} of {{ remarks.length }})</h3>
              <p class="hint">What the report recommends, concludes or notes besides its {{ imp.kind === 'thickness' ? 'readings' : 'findings' }}. Ticked ones are kept on the report's page in the {{ org.terms.inspection.singular.toLowerCase() }} (Review shows them with the page).</p>
              @if (!remarks.length) { <p class="hint">None found. A section headed Recommendations, Conclusions, Remarks or Notes reads best.</p> }
              @for (x of remarks; track $index) {
                <div class="ri__text ri__text--r" [class.off]="!x.on" [class.sel]="sel === x" (click)="show(x)" [attr.data-remark]="$index">
                  <div class="ri__frow">
                    <input type="checkbox" [(ngModel)]="x.on" (click)="$event.stopPropagation()" data-field="keep">
                    <mat-select [(ngModel)]="x.kind" class="ri__sel ri__sel--s" (click)="$event.stopPropagation()" data-map="remark-kind">
                      @for (k of remarkKinds; track k.key) { <mat-option [value]="k.key">{{ k.label }}</mat-option> }
                    </mat-select>
                    <span class="ri__pg">page {{ x.page ?? '—' }}</span>
                    @if (x.from === 'model') { <span class="ri__chip" [matTooltip]="'Found by ' + (result.model || 'the language model') + ': check it against its page'">model</span> }
                  </div>
                  <textarea [(ngModel)]="x.text" rows="2" (click)="$event.stopPropagation()"></textarea>
                </div>
              }
            </section>

            <section class="ri__box" data-part="ri-target">
              <h3>Save into</h3>
              <label class="ri__radio"><input type="radio" name="target" value="new" [(ngModel)]="target"> A new inspection</label>
              @if (target === 'new') {
                <div class="ri__new">
                  <label>Name <input [(ngModel)]="newName" class="w20" data-part="ri-new-name"></label>
                  <label>Date <input type="date" [(ngModel)]="newDate" data-part="ri-new-date"></label>
                  @if (types.length) {
                    <label>Type
                      <mat-select [(ngModel)]="newType" class="ri__sel" data-map="type">
                        <mat-option [value]="null">None</mat-option>
                        @for (t of types; track t.key) { <mat-option [value]="t.key">{{ t.title }}</mat-option> }
                      </mat-select></label>
                  }
                </div>
              }
              @if (inspections.length) {
                <label class="ri__radio"><input type="radio" name="target" value="existing" [(ngModel)]="target" data-act="ri-existing"> An inspection the {{ org.label('asset').toLowerCase() }} has</label>
                @if (target === 'existing') {
                  <mat-select [(ngModel)]="projectId" (selectionChange)="loadClasses()" placeholder="Choose the inspection" class="ri__sel ri__sel--w" data-map="inspection">
                    @for (p of inspections; track p.id) { <mat-option [value]="p.id">{{ p.name }} · {{ p.inspectionDate || '' }}</mat-option> }
                  </mat-select>
                }
              }
              @if (target === 'new' && !profile) { <p class="hint">This {{ org.label('asset').toLowerCase() }} has no profile for its kind, so a new inspection has no classes: add one on Admin › Standards and profiles, or save into an inspection it has.</p> }
              @if (waitingFor) { <p class="hint" data-part="ri-waiting">{{ waitingFor }}.</p> }
              @if (saveError) { <p class="ri__error" data-part="ri-save-error">{{ saveError }}</p> }
              <div class="ri__acts">
                <button mat-flat-button color="primary" (click)="save()" [disabled]="busy || !canSave" data-act="ri-save"><mat-icon>save</mat-icon> Save {{ included(imp.kind === 'thickness' ? readings : findings) }}</button>
              </div>
            </section>
          </div>

          <div class="ri__right" data-part="ri-page">
            @if (page; as p) {
              <div class="ri__pager">
                <button mat-icon-button (click)="go(-1)" [disabled]="pageIdx === 0" aria-label="Previous page"><mat-icon>chevron_left</mat-icon></button>
                <span>Page {{ p.page ?? 1 }} of {{ result.pages.length }}</span>
                <button mat-icon-button (click)="go(1)" [disabled]="pageIdx >= result.pages.length - 1" aria-label="Next page"><mat-icon>chevron_right</mat-icon></button>
                @if (imp.kind === 'findings') {
                  <span class="ri__cov" data-part="ri-coverage" [class.gap]="unusedOn(p).length || !foundOn(p)">{{ coverText(p) }}</span>
                  <button mat-button class="ml-auto" (click)="nextGap()" [disabled]="!gaps.length" data-act="ri-next-gap"
                    matTooltip="The next page with a photograph that has no finding, or with nothing found">Next with nothing found <mat-icon iconPositionEnd>skip_next</mat-icon></button>
                }
              </div>
              @if (imp.kind === 'findings' && org.canEdit) {
                <div class="ri__tools">
                  <button mat-stroked-button type="button" (click)="drawing = !drawing" [class.on]="drawing" [disabled]="!p.imageUrl" data-act="ri-draw"
                    matTooltip="Drag a box on the page around what the report records: a finding is added with the text inside it"><mat-icon>crop_free</mat-icon> {{ drawing ? 'Drag on the page…' : 'Add a finding here' }}</button>
                  <input [(ngModel)]="hint" placeholder="What to look for (optional): e.g. coating damage on the handrails" class="ri__hint" data-part="ri-hint" (keydown.enter)="lookAgain()">
                  <button mat-stroked-button type="button" (click)="lookAgain()" [disabled]="looking" data-act="ri-look-again"
                    matTooltip="Ask the language model again about this page, with what to look for"><mat-icon>{{ looking ? 'hourglass_top' : 'manage_search' }}</mat-icon> Look again</button>
                </div>
                @if (toolNote) { <p class="hint" data-part="ri-tool-note">{{ toolNote }}</p> }
              }
              @if (p.imageUrl) {
                <div class="ri__sheet" [class.drawing]="drawing" (mousedown)="drawStart($event)" (mousemove)="drawMove($event)" (mouseup)="drawEnd()" (mouseleave)="drawEnd()">
                  <img [src]="p.imageUrl" alt="Page {{ p.page }} of the report" data-part="ri-page-image" draggable="false">
                  @for (ph of p.photos; track $index) {
                    <span class="ri__photo" [class.on]="sel?.photo === $index + 1 && sel?.page === p.page" [class.unused]="!usedPhoto(p, $index + 1)"
                      [style.left.%]="ph.box[0] * 100" [style.top.%]="ph.box[1] * 100" [attr.data-photo]="$index + 1"
                      [style.width.%]="(ph.box[2] - ph.box[0]) * 100" [style.height.%]="(ph.box[3] - ph.box[1]) * 100">{{ $index + 1 }}
                      @if (!usedPhoto(p, $index + 1) && org.canEdit && !drawing) {
                        <button type="button" class="ri__add" (mousedown)="$event.stopPropagation()" (click)="addFromPhoto(p, $index + 1)" data-act="ri-add-photo"
                          [matTooltip]="'No finding on this photograph: add one' + (p.captions?.[$index] ? ' (' + p.captions[$index] + ')' : '')"><mat-icon>add</mat-icon></button>
                      }
                    </span>
                  }
                  @for (f of boxesOn(p); track $index) {
                    <span class="ri__drawn" [class.on]="sel === f" [style.left.%]="f.box[0] * 100" [style.top.%]="f.box[1] * 100"
                      [style.width.%]="(f.box[2] - f.box[0]) * 100" [style.height.%]="(f.box[3] - f.box[1]) * 100"></span>
                  }
                  @if (drag) {
                    <span class="ri__drawn on" [style.left.%]="dragBox[0] * 100" [style.top.%]="dragBox[1] * 100"
                      [style.width.%]="(dragBox[2] - dragBox[0]) * 100" [style.height.%]="(dragBox[3] - dragBox[1]) * 100"></span>
                  }
                </div>
              } @else { <p class="hint">This report was read without page pictures.</p> }
            }
          </div>
        </div>
      }
    }
  </div>`,
  styles: [`
  .ri { padding: 16px 20px; }
  .ri__head { display: flex; align-items: flex-start; gap: 12px; } .ri__head h2 { margin: 0 0 4px; }
  .hint { color: var(--dd-ink-2); font-size: .86rem; margin: 4px 0; }
  .ri__kinds { display: flex; gap: 12px; flex-wrap: wrap; margin: 12px 0 6px; }
  .ri__kind { display: grid; grid-template-columns: 28px 1fr; gap: 2px 8px; text-align: left; width: 300px; padding: 12px 14px; border: 1px solid var(--dd-line);
              border-radius: 6px; background: var(--dd-surface); cursor: pointer; color: var(--dd-ink); }
  .ri__kind mat-icon { grid-row: span 2; color: var(--dd-ink-2); } .ri__kind span { font-size: .82rem; color: var(--dd-ink-2); }
  .ri__kind.on { border-color: var(--mat-sys-primary, #6b4fbb); box-shadow: 0 0 0 1px var(--mat-sys-primary, #6b4fbb); }
  .ri__h3 { font-size: .95rem; margin: 22px 0 6px; }
  .ri__list { border: 1px solid var(--dd-line); border-radius: 6px; }
  .ri__row { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-bottom: 1px solid var(--dd-line); color: var(--dd-ink); text-decoration: none; }
  .ri__row:last-child { border-bottom: 0; } .ri__row:hover { background: var(--dd-surface); }
  .ri__name { font-weight: 600; } .ri__meta { color: var(--dd-ink-2); font-size: .82rem; margin-left: auto; }
  .ri__bar { display: flex; align-items: center; gap: 10px; margin: 12px 0; }
  .ri__chip { font-size: .78rem; padding: 2px 8px; border-radius: 10px; border: 1px solid var(--dd-line); color: var(--dd-ink-2); }
  .ri__working { display: flex; align-items: center; gap: 8px; color: var(--dd-ink-2); margin: 10px 0; }
  .spin { animation: spin 1.2s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
  .ri__error { color: var(--dd-critical, #c62828); margin: 8px 0; }
  .ri__review { display: grid; grid-template-columns: minmax(420px, 1fr) minmax(360px, 1fr); gap: 16px; align-items: start; }
  .ri__box { border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 14px; margin-bottom: 12px; background: var(--dd-surface); }
  .ri__box h3 { font-size: .95rem; margin: 0 0 8px; }
  .ri__facts { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: .86rem; } .ri__facts i { display: block; font-style: normal; font-size: .74rem; color: var(--dd-ink-2); }
  .ri__note { display: flex; gap: 6px; align-items: center; font-size: .8rem; color: var(--dd-ink-2); margin: 6px 0 0; }
  .ri__note mat-icon { font-size: 16px; width: 16px; height: 16px; }
  .ri__table { width: 100%; border-collapse: collapse; font-size: .84rem; }
  .ri__table th { text-align: left; font-weight: 600; color: var(--dd-ink-2); padding: 4px; border-bottom: 1px solid var(--dd-line); }
  .ri__table td { padding: 2px 4px; border-bottom: 1px solid var(--dd-line); } .ri__table tr { cursor: pointer; }
  input { font: inherit; padding: 3px 5px; border: 1px solid var(--dd-line); border-radius: 4px; background: transparent; color: var(--dd-ink); }
  input[type=checkbox], input[type=radio] { width: auto; }
  .w4 { width: 4.5em; } .w8 { width: 8em; } .w12 { width: 12em; } .w20 { width: 20em; }
  tr.off, .ri__finding.off { opacity: .45; } tr.sel, .ri__finding.sel { background: color-mix(in srgb, var(--mat-sys-primary, #6b4fbb) 9%, transparent); }
  .ok { font-size: 16px; width: 16px; height: 16px; vertical-align: middle; color: var(--dd-ok, #2e7d32); }
  .pg { min-width: 0; padding: 0 6px; }
  .ri__finding { border: 1px solid var(--dd-line); border-radius: 6px; padding: 8px; margin-bottom: 8px; cursor: pointer; }
  .ri__frow { display: flex; align-items: center; gap: 8px; margin: 2px 0; }
  .ri__title { flex: 1; font-weight: 600; } .ri__pg { font-size: .78rem; color: var(--dd-ink-2); white-space: nowrap; }
  .ri__finding textarea { width: 100%; font: inherit; font-size: .86rem; border: 1px solid var(--dd-line); border-radius: 4px; padding: 4px 6px; background: transparent; color: var(--dd-ink); }
  .ri__sel { width: 220px; border: 1px solid var(--dd-line); border-radius: 4px; padding: 4px 6px; } .ri__sel--s { width: 170px; } .ri__sel--w { width: 100%; max-width: 420px; }
  .ri__act { display: flex; gap: 6px; align-items: center; font-size: .82rem; margin: 4px 0 0; color: var(--dd-ink-2); } .ri__act mat-icon { font-size: 16px; width: 16px; height: 16px; }
  .ri__bulk { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: .84rem; margin: 0 0 10px; padding: 8px; border: 1px dashed var(--dd-line); border-radius: 6px; }
  .del { width: 28px; height: 28px; padding: 2px; line-height: 1; } .del mat-icon { font-size: 18px; width: 18px; height: 18px; color: var(--dd-ink-2); }
  .ri__link { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-bottom: 1px solid var(--dd-line); font-size: .86rem; }
  .ri__cov { font-size: .8rem; color: var(--dd-ink-2); } .ri__cov.gap { color: var(--dd-warn, #b26a00); font-weight: 600; }
  .ri__tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 6px 0; }
  .ri__tools .on { border-color: var(--mat-sys-primary, #6b4fbb); color: var(--mat-sys-primary, #6b4fbb); }
  .ri__hint { flex: 1; min-width: 200px; }
  .ri__sheet.drawing { cursor: crosshair; user-select: none; }
  .ri__photo.unused { border: 2px dashed rgba(178, 106, 0, .85); }
  .ri__add { position: absolute; right: 4px; top: 4px; width: 26px; height: 26px; border-radius: 50%; border: 0; cursor: pointer; padding: 0;
             background: rgba(178, 106, 0, .92); color: #fff; display: flex; align-items: center; justify-content: center; }
  .ri__add mat-icon { font-size: 18px; width: 18px; height: 18px; }
  .ri__drawn { position: absolute; border: 2px solid rgba(107, 79, 187, .7); background: rgba(107, 79, 187, .08); pointer-events: none; }
  .ri__drawn.on { border-color: var(--mat-sys-primary, #6b4fbb); }
  .ri__radio { display: flex; align-items: center; gap: 6px; margin: 6px 0; }
  .ri__new { display: flex; flex-wrap: wrap; gap: 10px 16px; margin: 4px 0 8px 22px; font-size: .86rem; }
  .ri__new label { display: flex; align-items: center; gap: 6px; }
  .ri__acts { margin-top: 10px; }
  .ri__right { position: sticky; top: 8px; }
  .ri__pager { display: flex; align-items: center; gap: 6px; font-size: .86rem; color: var(--dd-ink-2); }
  .ri__sheet { position: relative; border: 1px solid var(--dd-line); background: #fff; } .ri__sheet img { display: block; width: 100%; }
  .ri__photo { position: absolute; border: 2px dashed rgba(107, 79, 187, .5); color: #fff; font-size: .7rem; }
  .ri__photo.on { border: 3px solid var(--mat-sys-primary, #6b4fbb); box-shadow: 0 0 0 9999px rgba(0, 0, 0, .12); }
  .ri__text { display: flex; align-items: center; gap: 8px; padding: 6px 4px; border-bottom: 1px solid var(--dd-line); cursor: pointer; }
  .ri__text:last-child { border-bottom: 0; } .ri__text.off { opacity: .45; }
  .ri__text.sel { background: color-mix(in srgb, var(--mat-sys-primary, #6b4fbb) 9%, transparent); }
  .ri__text--r { display: block; } .ri__text--r textarea { width: 100%; box-sizing: border-box; margin-top: 4px; }
  .ri__ttext { flex: 1; min-width: 0; }
  .ri__kept { font-size: .86rem; margin: 4px 0; }
  @media (max-width: 1000px) { .ri__review { grid-template-columns: 1fr; } .ri__right { position: static; } }
  `],
})
export class ReportImportComponent implements OnInit, OnDestroy {
  readonly kinds: { key: Kind, icon: string, title: string, text: string }[] = [
    { key: 'thickness', icon: 'straighten', title: 'UT thickness survey', text: 'Its readings per CML, with nominal and tmin when given, into an inspection\'s thickness readings.' },
    { key: 'findings', icon: 'report', title: 'Inspection findings', text: 'Its defects and findings, each on its photograph from the report, as findings to review.' },
  ];
  assetId = '';
  asset: any;
  kind: Kind = 'findings';
  list: any[] = [];
  imp: any = null;
  result: any = null;
  fileUrl: string | null = null;
  readings: any[] = [];
  findings: any[] = [];
  /** the report's photo captions ({ page, photo, text, on }) and its recommendations, conclusions and notes */
  captions: any[] = [];
  remarks: any[] = [];
  readonly remarkKinds = [{ key: 'recommendation', label: 'Recommendation' }, { key: 'conclusion', label: 'Conclusion' }, { key: 'note', label: 'Note' }];
  sel: any = null;
  pageIdx = 0;
  busy = false;
  error = '';
  saveError = '';
  target: 'new' | 'existing' = 'new';
  bulkClass: string | null = null;
  bulkTag: string | null = null;
  bulkNewTag = '';
  tags: any[] = [];
  hint = '';
  looking = false;
  toolNote = '';
  drawing = false;
  drag: { x: number, y: number, el: HTMLElement } | null = null;
  dragBox: number[] = [0, 0, 0, 0];
  later: any[] = [];
  reviewedText = '';
  bulkLevel: number | null = null;
  newName = '';
  newDate = '';
  newType: string | null = null;
  projectId: string | null = null;
  inspections: any[] = [];
  types: { key: string, title: string }[] = [];
  classNames: string[] = [];
  private levels = new Map<string, { level: number, label: string }[]>();
  profile: any = null;
  private timer: any = null;
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, private router: Router, private backend: BackendService, public org: OrgContextService,
              private profiles: ProfileService, private ui: UiService, private cd: ChangeDetectorRef) { }

  get api() { return this.backend.platformApi.reportImports; }
  get working(): boolean { return WORKING.includes(this.imp?.status); }
  get page(): any { return this.result?.pages?.[this.pageIdx] || null; }
  get canSave(): boolean {
    const items = this.imp?.kind === 'thickness' ? this.readings : this.findings;
    return this.included(items) > 0 && !this.waitingFor && (this.target === 'new' ? !!this.newName.trim() && !!this.newDate && !!this.profile : !!this.projectId);
  }

  ngOnInit(): void {
    this.assetId = this.route.parent?.snapshot.paramMap.get('assetId') || '';
    // the asset, its profile and its inspections as the app loads them (opened from a link, they come after)
    merge(this.profiles.active$, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => this.useAsset());
    this.backend.getAssetTags(this.assetId).pipe(takeUntil(this.destroy$)).subscribe(t => {
      this.tags = (t || []).filter((x: any) => !x.deleted);
      this.suggestParts();
      this.cd.markForCheck();
    }, () => null);
    this.route.queryParamMap.pipe(takeUntil(this.destroy$)).subscribe(q => {
      if (q.get('kind') === 'thickness' || q.get('kind') === 'findings') { this.kind = q.get('kind') as Kind; }
      const id = q.get('id');
      this.stop();
      this.imp = null; this.result = null; this.sel = null; this.error = ''; this.saveError = '';
      if (id) { this.load(id); } else { this.loadList(); }
      this.cd.markForCheck();
    });
  }

  ngOnDestroy(): void { this.stop(); this.destroy$.next(); this.destroy$.complete(); }

  private stop(): void { if (this.timer) { clearTimeout(this.timer); this.timer = null; } }

  statusText(i: any): string { return STATUS[i?.status] || i?.status || ''; }
  when(v: any): string { const t = v?.$time || v; return t ? String(t).slice(0, 10) : ''; }
  included(items: any[]): number { return items.filter(x => x.on).length; }
  levelsOf(cls: string): { level: number, label: string }[] { return this.levels.get(cls) || []; }

  private useAsset(): void {
    this.asset = this.ui.allAssets.find(a => a.id === this.assetId);
    this.profile = this.asset ? this.profiles.profileFor(this.asset) : null;
    if (this.target === 'new' || !this.projectId) { this.useProfileClasses(); }
    this.types = (this.profile?.inspectionTypes || []).map((t: any) => ({ key: t.key, title: t.title }));
    this.inspections = this.org.inspectionsOfAsset(this.assetId).sort((a: any, b: any) => String(b.inspectionDate || '').localeCompare(String(a.inspectionDate || '')));
    if (this.result && !this.newType) { this.newType = this.typeFor(); }
    this.cd.markForCheck();
  }

  private typeFor(): string | null {
    const want = this.imp?.kind === 'thickness' ? /thick|ut\b|ultrason/i : /visual|general|external/i;
    return this.types.find(t => want.test(t.key) || want.test(t.title))?.key || null;
  }

  get allTicked(): boolean { return this.findings.every(f => f.on); }
  tickAll(on: boolean): void { this.findings.forEach(f => f.on = on); this.cd.markForCheck(); }

  /** The class and level chosen, for every ticked finding that has none (a report without severities: one choice for all). */
  applyBulk(): void {
    for (const f of this.findings.filter(x => x.on)) {
      if (this.bulkClass && !f.className) { f.className = this.bulkClass; }
      if (this.bulkLevel !== null && (f.level === null || f.level === undefined) && this.levelsOf(f.className).some(l => l.level === this.bulkLevel)) { f.level = this.bulkLevel; }
      if (!f.tagId && !f.newTag) {
        if (this.bulkTag) { f.tagId = this.bulkTag; } else if (this.bulkNewTag.trim()) { f.newTag = this.bulkNewTag.trim(); }
      }
    }
    this.cd.markForCheck();
  }

  // ------------------------------------------------------------------ what nothing was found for, and adding it

  private ofPage(p: any) { return p ? this.findings.filter(f => f.on && f.page === p.page) : []; }
  foundOn(p: any): number { return this.ofPage(p).length; }
  usedPhoto(p: any, n: number): boolean { return this.ofPage(p).some(f => f.photo === n); }
  unusedOn(p: any): number[] { return (p.photos || []).map((_: any, i: number) => i + 1).filter((n: number) => !this.usedPhoto(p, n)); }
  boxesOn(p: any): any[] { return this.findings.filter(f => f.page === p.page && Array.isArray(f.box)); }
  coverText(p: any): string {
    const n = this.foundOn(p), u = this.unusedOn(p).length;
    return `${n ? n + ' found' : 'Nothing found'}${u ? ` · ${u} photo${u === 1 ? '' : 's'} without one` : ''}`;
  }
  /** Pages with a photograph that has no finding, or with nothing found (and text or photographs to find it in). */
  get gaps(): number[] {
    return (this.result?.pages || []).map((p: any, i: number) => ((this.unusedOn(p).length || (!this.foundOn(p) && (p.hasText || p.photos?.length))) ? i : -1)).filter((i: number) => i >= 0);
  }
  nextGap(): void {
    const g = this.gaps;
    if (!g.length) { return; }
    this.pageIdx = g.find(i => i > this.pageIdx) ?? g[0];
    this.toolNote = '';
    this.cd.markForCheck();
  }

  private added(f: any): void {
    const item = { ...f, on: true, className: f.className || null, level: f.level ?? null, tagId: null, newTag: '' };
    this.findings = [...this.findings, item];
    this.suggestParts();
    this.sel = item;
    this.cd.markForCheck();
  }

  remarkWord(k: string): string { return this.remarkKinds.find(x => x.key === k)?.label || 'Note'; }

  /** Captions of photographs no (ticked) finding is on: the reviewer keeps or leaves each, or makes it a finding. */
  get looseCaptions(): any[] {
    const pages = new Map((this.result?.pages || []).map((p: any) => [p.page, p]));
    return this.captions.filter(c => !this.usedPhoto(pages.get(c.page), c.photo));
  }
  addFromCaption(c: any): void {
    const p = (this.result?.pages || []).find((x: any) => x.page === c.page);
    if (p) { p.captions[c.photo - 1] = c.text; this.addFromPhoto(p, c.photo); }
  }

  /** A finding on a photograph that has none: its caption as its words, a class where one fits. */
  addFromPhoto(p: any, n: number): void {
    const caption = p.captions?.[n - 1] || '';
    const cls = this.classNames.find(c => (c.toLowerCase().match(/[a-z]{4,}/g) || []).some(w => caption.toLowerCase().includes(w.slice(0, 6)))) || '';
    this.api.addItem(this.imp.id, { page: p.page, photo: n, title: caption ? caption.slice(0, 80) : `Photo ${n}`, description: caption, className: cls })
      .then(r => { this.added(r.finding); this.toolNote = caption ? '' : 'This photograph has no caption the report gives: describe what it shows.'; })
      .catch(e => { this.toolNote = e?.message || 'Could not add it'; this.cd.markForCheck(); });
  }

  private frac(e: MouseEvent, el: HTMLElement): [number, number] {
    const r = el.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))];
  }
  drawStart(e: MouseEvent): void {
    if (!this.drawing) { return; }
    const el = e.currentTarget as HTMLElement, [x, y] = this.frac(e, el);
    this.drag = { x, y, el }; this.dragBox = [x, y, x, y];
    e.preventDefault();
  }
  drawMove(e: MouseEvent): void {
    if (!this.drag) { return; }
    const [x, y] = this.frac(e, this.drag.el);
    this.dragBox = [Math.min(x, this.drag.x), Math.min(y, this.drag.y), Math.max(x, this.drag.x), Math.max(y, this.drag.y)];
    this.cd.markForCheck();
  }
  /** A box drawn on the page: a finding there, its words the text inside the box (from the report's text). */
  drawEnd(): void {
    if (!this.drag) { return; }
    this.drag = null;
    const box = this.dragBox, p = this.page;
    if (box[2] - box[0] < 0.01 || box[3] - box[1] < 0.01 || !p) { this.cd.markForCheck(); return; }
    this.drawing = false;
    this.api.region(this.imp.id, p.page, box).catch(() => ({ text: '' })).then(t => {
      const words = (t.text || '').replace(/\s+/g, ' ').trim();
      return this.api.addItem(this.imp.id, { page: p.page, box, title: words ? words.slice(0, 80) : `Page ${p.page}`, description: words });
    }).then(r => { this.added(r.finding); this.toolNote = r.finding.description ? '' : 'No text inside the box (a scanned page or a picture): describe what it shows.'; })
      .catch(e => { this.toolNote = e?.message || 'Could not add it'; this.cd.markForCheck(); });
  }

  /** The language model asked again about this page, with what to look for. */
  lookAgain(): void {
    const p = this.page;
    if (!p || this.looking) { return; }
    this.looking = true; this.toolNote = '';
    this.cd.markForCheck();
    this.api.lookAgain(this.imp.id, [p.page], this.hint).then(r => {
      r.found.forEach(f => this.added(f));
      this.toolNote = r.found.length ? `${r.found.length} more found on a second look (${r.model}): check ${r.found.length === 1 ? 'it' : 'them'} below.`
                                     : `Nothing more found on page ${p.page}. You can add a finding by hand: + on a photograph, or Add a finding here.`;
    }).catch(e => { this.toolNote = e?.message || 'Could not ask the language model'; })
      .finally(() => { this.looking = false; this.cd.markForCheck(); });
  }

  /** A part for each finding whose words name one of the asset's tags (the longest name found), to confirm or change. */
  private suggestParts(): void {
    const named = this.tags.map(t => ({ t, n: String(t.name || '').trim().toLowerCase() })).filter(x => x.n.length >= 4).sort((a, b) => b.n.length - a.n.length);
    for (const f of this.findings) {
      if (f.tagId || f.newTag) { continue; }
      const text = `${f.location || ''} ${f.description || ''} ${f.title || ''}`.toLowerCase();
      const hit = named.find(x => text.includes(x.n));
      if (hit) { f.tagId = hit.t.id; f.tagWhy = `The report names "${hit.t.name}"`; }
    }
  }

  /** Found items deleted before saving: gone from the list here and from what was found. */
  removeOne(kind: 'findings' | 'readings', i: number): void { this.removeAt(kind, [i]); }
  removeUnticked(kind: 'findings' | 'readings'): void {
    const list = kind === 'findings' ? this.findings : this.readings;
    this.removeAt(kind, list.map((x, i) => x.on ? -1 : i).filter(i => i >= 0));
  }
  private removeAt(kind: 'findings' | 'readings', idx: number[]): void {
    if (!idx.length) { return; }
    const gone = new Set(idx);
    if (kind === 'findings') { this.findings = this.findings.filter((_, i) => !gone.has(i)); } else { this.readings = this.readings.filter((_, i) => !gone.has(i)); }
    if (this.sel && !(kind === 'findings' ? this.findings : this.readings).includes(this.sel)) { this.sel = null; }
    this.cd.markForCheck();
    this.api.removeItems(this.imp.id, { [kind]: idx }).catch(e => { this.saveError = e?.message || 'Could not delete'; this.cd.markForCheck(); });
  }

  markReviewed(): void {
    this.busy = true;
    this.api.reviewed(this.imp.id).then(r => { this.reviewedText = `${r.reviewed} of ${r.of} findings marked as reviewed.`; })
      .catch(e => { this.reviewedText = e?.message || 'Could not mark them'; }).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  private loadLater(): void {
    this.api.later(this.imp.id).then(r => { this.later = r.suggestions || []; this.cd.markForCheck(); }).catch(() => null);
  }

  link(s: any): void {
    this.backend.platformApi.defects.same(s.findingId, s.imported[0].findingId).then(() => { s.linked = true; this.cd.markForCheck(); })
      .catch(e => { this.reviewedText = e?.message || 'Could not link them'; this.cd.markForCheck(); });
  }

  /** Why Save waits, or '' when it doesn't. */
  get waitingFor(): string {
    if (!this.imp || this.imp.kind !== 'findings') { return ''; }
    const n = this.findings.filter(f => f.on && (!f.className || f.level === null || f.level === undefined || !this.levelsOf(f.className).some(l => l.level === f.level))).length;
    return n ? `Choose a class and level for ${n} finding${n === 1 ? '' : 's'}` : '';
  }

  private useProfileClasses(): void {
    this.levels.clear();
    const p = this.profile;
    this.classNames = (p?.defectClasses || []).filter((d: any) => !d.retired).map((d: any) => {
      this.levels.set(d.name, classLevels(p, d).map((l: any) => ({ level: Number(l.level), label: l.label })));
      return d.name;
    });
  }

  /** An existing inspection's own classes (they can differ from the profile's). */
  loadClasses(): void {
    if (!this.projectId) { this.useProfileClasses(); return; }
    this.backend.getTags(this.projectId).pipe(take(1)).subscribe((t: any) => {
      this.levels.clear();
      this.classNames = (t?.tags || []).filter((c: any) => c.status !== 'retired').map((c: any) => {
        this.levels.set(c.tag, (c.levels || []).map((l: any) => ({ level: Number(l.level), label: l.label || l.title || '' })));
        return c.tag;
      });
      this.cd.markForCheck();
    });
  }

  private loadList(): void {
    this.api.list(this.assetId).then(r => { this.list = r.imports || []; this.cd.markForCheck(); }).catch(() => null);
  }

  private load(id: string): void {
    this.api.get(id).then(r => {
      const was = this.imp?.status;
      this.imp = r.import; this.fileUrl = r.fileUrl;
      if (r.import.status === 'ready' && (was !== 'ready' || !this.result)) { this.useResult(r.result); }
      if (WORKING.includes(r.import.status)) { this.timer = setTimeout(() => this.load(id), 2000); }
      if (r.import.status === 'saved' && was !== 'saved') { this.ui.changeAssetOrProjectData$.next(undefined); this.loadLater(); }
      this.cd.markForCheck();
    }).catch(e => { this.error = e?.message || 'The import could not be opened'; this.cd.markForCheck(); });
  }

  private useResult(r: any): void {
    this.result = r;
    if (!r) { return; }
    this.readings = (r.readings || []).map((x: any) => ({ ...x, on: true, text: (x.readings || []).join(', ') }));
    this.findings = (r.findings || []).map((x: any) => ({ ...x, on: true, className: x.className || null, level: x.level ?? null, tagId: null, newTag: '' }));
    this.captions = (r.pages || []).flatMap((p: any) => (p.captions || []).map((t: string, i: number) => ({ page: p.page, photo: i + 1, text: t || '', on: true })))
      .filter((c: any) => c.text.trim());
    this.remarks = (r.remarks || []).map((x: any) => ({ ...x, on: true }));
    this.suggestParts();
    const d = r.details || {};
    this.newDate = d.date || this.newDate || '';
    const base = this.imp?.kind === 'thickness' ? 'UT survey' : 'Inspection';
    this.newName = this.newName || `${base}${d.date ? ' ' + d.date.slice(0, 4) : ''} (imported${d.reportNumber ? ', ' + d.reportNumber : ''})`;
    this.newType = this.newType || this.typeFor();
    this.pageIdx = 0;
    this.sel = null;
  }

  show(item: any): void {
    this.sel = item;
    const i = (this.result?.pages || []).findIndex((p: any) => p.page === item.page);
    if (i >= 0) { this.pageIdx = i; }
    this.cd.markForCheck();
  }

  go(step: number): void { this.pageIdx = Math.max(0, Math.min((this.result?.pages?.length || 1) - 1, this.pageIdx + step)); this.cd.markForCheck(); }

  async upload(file: File | undefined): Promise<void> {
    if (!file) { return; }
    this.busy = true; this.error = '';
    this.cd.markForCheck();
    try {
      const rec = await this.api.create(this.assetId, this.kind);
      await this.api.upload(rec.id, file, file.name);
      this.router.navigate([], { relativeTo: this.route, queryParams: { id: rec.id } });
    } catch (e: any) {
      this.error = e?.message || 'The report could not be uploaded';
    } finally { this.busy = false; this.cd.markForCheck(); }
  }

  readAgain(): void {
    this.api.read(this.imp.id).then(() => this.load(this.imp.id)).catch(e => { this.error = e?.message; this.cd.markForCheck(); });
  }

  remove(): void {
    if (!confirm(this.imp.status === 'saved' ? 'Remove this import? What was saved stays in the inspection.' : 'Remove this import and what was read?')) { return; }
    this.api.remove(this.imp.id).then(() => this.router.navigate([], { relativeTo: this.route, queryParams: {} }))
      .catch(e => { this.error = e?.message; this.cd.markForCheck(); });
  }

  async save(): Promise<void> {
    this.busy = true; this.saveError = '';
    this.cd.markForCheck();
    try {
      let pid = this.target === 'existing' ? this.projectId : null;
      if (!pid) {
        const t = (this.profile?.inspectionTypes || []).find((x: any) => x.key === this.newType);
        pid = await this.backend.createInspection(this.assetId, {
          name: this.newName.trim(), inspectionDate: this.newDate, projectType: 'visual', profile: this.profile, members: [],
          methods: t?.methods?.length ? t.methods : ['visual'], inspectionTypeKey: t?.key || null, inspectionTypeTitle: t?.title || null });
      }
      const body: any = { projectId: pid };
      if (this.imp.kind === 'thickness') {
        body.readings = this.readings.filter(r => r.on).map(r => ({ cml: r.cml, component: r.component, nominal: num(r.nominal), tmin: num(r.tmin), page: r.page,
          readings: String(r.text || '').split(/[;\s]+|,\s+/).map(num).filter((n: number | null) => n !== null) }));
      } else {
        body.findings = this.findings.filter(f => f.on);
      }
      // the report's words kept besides: every caption of a photograph with a finding, the ticked others, the ticked remarks
      const pages = new Map((this.result?.pages || []).map((p: any) => [p.page, p]));
      body.texts = [
        ...(this.imp.kind === 'findings' ? this.captions.filter(c => c.text.trim() && (c.on || this.usedPhoto(pages.get(c.page), c.photo)))
                                                       .map(c => ({ page: c.page, photo: c.photo, kind: 'caption', text: c.text.trim() })) : []),
        ...this.remarks.filter(x => x.on && String(x.text || '').trim()).map(x => ({ page: x.page, kind: x.kind, text: String(x.text).trim() })),
      ];
      await this.api.save(this.imp.id, body);
      this.load(this.imp.id);
    } catch (e: any) {
      this.saveError = e?.message || 'Could not save';
    } finally { this.busy = false; this.cd.markForCheck(); }
  }
}

function num(v: any): number | null {
  if (v === null || v === undefined || v === '') { return null; }
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
