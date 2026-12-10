import { Component, EventEmitter, Input, OnChanges, Output, ChangeDetectionStrategy } from '@angular/core';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { ToastrService } from 'ngx-toastr';
import { applyFilter, chips, CONDITION_WORDS, findingsByImage, isEmpty, KIND_WORDS, REVIEW_WORDS, ReviewFilter, withoutChip } from './filters';
import { DATA_TYPES, dataType, dataTypeForFiles, dataTypeOf, ITEM_ICONS } from './data-types';
import { BackendService } from '../services/backend.service';
import { ReviewService } from './review.service';
import { pipelineText, placementText, progressOf, stalled, stillWorking, TasksService } from '../services/tasks.service';
import { MatDialog } from '@angular/material/dialog';
import { v4 as uuidv4 } from 'uuid';
import { fingerprints } from './fingerprint';
import { UploadCheck, UploadCheckDialogComponent } from './upload-check-dialog.component';
import { UploadSort, UploadSortDialogComponent } from './upload-sort-dialog.component';
import { cameraName, cameraOfName, CaptureView, isThermalImage, sortByCamera, twinsOf, zoomsOf } from './cameras';
import { Router } from '@angular/router';
import { EquipmentService } from '../services/equipment.service';
import { OrgContextService } from '../services/org-context.service';
import { CALIBRATION_TEXT, calibrationState, Equipment, equipmentName, EquipmentUse, kindOf } from '../models/equipment';

/**
 * Review order by doubt (relearning step 4, docs/AI.md "Relearning"): the images not yet reviewed whose candidates (a
 * scan's or the AI's findings not yet decided) the organisation's checker is least sure of first (doubt: 1 at an even
 * chance, 0 when it is certain either way), taking each kind (class) in turn so the queue mixes them; then those with
 * candidates not checked yet (no checker yet), weakest first (the lowest AI confidence or ΔT: the most uncertain), kinds
 * in turn; then those with nothing to decide; the images reviewed last. Next and previous follow it.
 */
export function doubtGroups(items: any[], findings: any[], twins: Map<string, any>, byName: (a: any, b: any) => number): Group[] {
  const by = new Map<string, any[]>();
  for (const f of findings) { if (f.imageId) { by.set(f.imageId, [...(by.get(f.imageId) || []), f]); } }
  const open = (f: any) => !f.deleted && ['thermal-scan', 'ai', 'visual-scan', 'checker'].includes(f.origin) && (f.reviewStatus || 'unreviewed') === 'unreviewed' && f.aiStatus !== 'accepted';
  const doubt = (f: any) => 1 - Math.abs(2 * Number(f.check.real) - 1);
  const weak = (f: any) => f.ai?.confidence ?? f.confidence ?? (f.thermal?.deltaT != null ? Number(f.thermal.deltaT) / 100 : 1);
  const doubted: { e: any, f: any, d: number }[] = [], unchecked: { e: any, f: any, w: number }[] = [], none: any[] = [], done: any[] = [];
  for (const e of items) {
    if (['reviewed', 'checked'].includes(e.reviewStatus)) { done.push(e); continue; }
    const t = twins.get(e.id);
    const cands = [...(by.get(e.source?.id) || []), ...(t ? by.get(t.source?.id) || [] : [])].filter(open);
    const checked = cands.filter(f => f.check && Number.isFinite(Number(f.check.real)));
    if (checked.length) {
      const f = checked.reduce((a, b) => doubt(b) > doubt(a) ? b : a);
      doubted.push({ e, f, d: doubt(f) });
    } else if (cands.length) {
      const f = cands.reduce((a, b) => weak(b) < weak(a) ? b : a);
      unchecked.push({ e, f, w: weak(f) });
    } else { none.push(e); }
  }
  // each kind in turn, the most in doubt (or weakest) of each first
  const mix = <T extends { e: any, f: any }>(list: T[], first: (a: T, b: T) => number): any[] => {
    const kinds = new Map<string, T[]>();
    list.slice().sort(first).forEach(x => { const k = x.f.check?.classKey || x.f.standardClassKey || x.f.defectClass || ''; kinds.set(k, [...(kinds.get(k) || []), x]); });
    const queues = [...kinds.values()], out: any[] = [];
    for (let i = 0; queues.some(q => q.length > i); i++) { queues.forEach(q => { if (q[i]) { out.push(q[i].e); } }); }
    return out;
  };
  const groups: Group[] = [];
  if (doubted.length) { groups.push({ key: 'doubt:most', title: 'Most in doubt first', sub: 'your checker least sure of a candidate on it; kinds in turn', items: mix(doubted, (a, b) => b.d - a.d) }); }
  if (unchecked.length) { groups.push({ key: 'doubt:unchecked', title: 'Not checked yet', sub: 'weakest candidates first (no checker for them yet); kinds in turn', items: mix(unchecked, (a, b) => a.w - b.w) }); }
  if (none.length) { groups.push({ key: 'doubt:none', title: 'Nothing to decide', sub: 'no candidate waiting on it: confirm it is clean', items: none.sort(byName) }); }
  if (done.length) { groups.push({ key: 'doubt:done', title: 'Reviewed', items: done.sort(byName) }); }
  return groups;
}

export type NavMode = 'sets' | 'tags' | 'time' | 'doubt';

export interface Group { key: string; title: string; sub?: string; items: any[]; dataSet?: any; type?: string; hiddenTwins?: number; count?: number; zoom?: number;
                 paired?: boolean; depth?: number; within?: string[]; }

/**
 * The review workspace's list of the inspection's data (its evidence records): by data set, by the asset's tags, or
 * by capture time. Filters (kept as named views if wanted), uploads into data sets, and actions on several items at
 * once (put at a tag, mark reviewed, move to another data set, delete). Data sets replace folders (review.service.ts).
 */
@Component({
    selector: 'app-review-navigator',
    template: `
    <nav class="nav" aria-label="Inspection data" (dragover)="$event.preventDefault()" (drop)="drop($event)">
      <div class="nav__top">
        @if (!readOnly) {
          <button mat-flat-button class="up" (click)="chooseFiles(null)" [disabled]="uploading"><mat-icon>upload</mat-icon> Upload</button>
        }
        <select class="nav__views" [ngModel]="viewId" (ngModelChange)="useView($event)" aria-label="View">
          <option [ngValue]="null">All data ({{ items.length }})</option>
          @for (v of views; track v) {
            <option [ngValue]="v.id">{{ v.name }}{{ v.projectId ? '' : ' (all inspections)' }}</option>
          }
        </select>
      </div>
      <div class="nav__quick" role="toolbar" aria-label="Filters">
        <button type="button" [class.on]="has('review', 'unreviewed')" (click)="toggle('review', 'unreviewed')">Not reviewed</button>
        <button type="button" [class.on]="filter.findings === 'with'" (click)="set('findings', filter.findings === 'with' ? null : 'with')">With findings</button>
        <button type="button" [class.on]="has('conditions', 'severe')" (click)="toggle('conditions', 'severe')">Severe</button>
        <button type="button" [class.on]="filter.ai === 'unconfirmed'" (click)="set('ai', filter.ai ? null : 'unconfirmed')">AI to confirm</button>
        @if (noPanelCount || filter.panels) {
          <button type="button" [class.on]="filter.panels === 'none'" (click)="set('panels', filter.panels ? null : 'none')"
          title="Images placed on the plant layout with no panels in them: check and delete them">No panels ({{ noPanelCount }})</button>
        }
        @if (flaggedIds.length) {
          <button type="button" class="warn" [class.on]="onlyFlagged" (click)="onlyFlagged = !onlyFlagged; build()"
            title="Findings whose class doesn't apply to the kind of data they are on (e.g. a visual class on a thermal image)">
            <mat-icon>report_problem</mat-icon> Class doesn't fit ({{ flaggedIds.length }})</button>
          }
          <button type="button" class="more" [class.on]="showFilters" (click)="showFilters = !showFilters" [attr.aria-expanded]="showFilters">
            <mat-icon>tune</mat-icon> {{ showFilters ? 'Fewer' : 'More filters' }}</button>
          </div>
          <input #files type="file" multiple accept="image/*,video/*" hidden (change)="upload($any($event.target).files); $any($event.target).value = ''">
          @if (upTask; as t) {
            <div class="nav__progress">{{ t.title }}: {{ t.detail }}
              <div class="bar"><div [style.width.%]="t.progress || 0"></div></div>
              <span class="hint">You can leave this page: it carries on in the background (keep this tab open).</span></div>
            }
            @if (!uploading && failedFiles.length) {
              <div class="nav__progress failed">
                {{ failedFiles.length }} {{ failedFiles.length === 1 ? 'file' : 'files' }} not uploaded: {{ failedNames }}
                <button class="link" (click)="retryFailed()">Retry</button><button class="link" (click)="failedFiles = []">Dismiss</button></div>
              }
    
              @if (showFilters) {
                <div class="nav__filters">
                  <div class="fgroup"><b>Show</b>
                  @for (k of kinds; track k) {
                    <label><input type="checkbox" [checked]="has('types', k)" (change)="toggle('types', k)"> {{ kindWord(k) }}</label>
                  }</div>
                  <div class="fgroup"><b>Review</b>
                  @for (r of reviews; track r) {
                    <label><input type="checkbox" [checked]="has('review', r)" (change)="toggle('review', r)"> {{ reviewWord(r) }}</label>
                  }</div>
                  <div class="fgroup"><b>Findings</b>
                  <label><input type="radio" name="nf" [checked]="!filter.findings" (change)="set('findings', null)"> Any</label>
                  <label><input type="radio" name="nf" [checked]="filter.findings === 'with'" (change)="set('findings', 'with')"> With</label>
                  <label><input type="radio" name="nf" [checked]="filter.findings === 'without'" (change)="set('findings', 'without')"> Without</label>
                  <label><input type="checkbox" [checked]="filter.ai === 'unconfirmed'" (change)="set('ai', filter.ai ? null : 'unconfirmed')"> AI, not confirmed</label></div>
                  <div class="fgroup"><b>Condition</b>
                  @for (c of conditions; track c) {
                    <label><input type="checkbox" [checked]="has('conditions', c)" (change)="toggle('conditions', c)"> {{ conditionWord(c) }}</label>
                  }</div>
                  @if (classes.length) {
                    <div class="fgroup"><b>Class</b>
                    @for (c of classes; track c) {
                      <label><input type="checkbox" [checked]="has('classes', c)" (change)="toggle('classes', c)"> {{ c }}</label>
                    }</div>
                  }
                  @if (tags.length) {
                    <div class="fgroup"><b>Tag</b>
                    <app-tag-picker [tags]="tags" [action]="true" placeholder="Add a tag…" [exclude]="filter.tagIds || []" (picked)="toggle('tagIds', $event)" data-part="filter-tag"></app-tag-picker></div>
                  }
                  <div class="fgroup"><b>Captured</b>
                  <input type="date" [ngModel]="filter.from" (ngModelChange)="set('from', $event)" aria-label="From"> –
                  <input type="date" [ngModel]="filter.to" (ngModelChange)="set('to', $event)" aria-label="To"></div>
                </div>
              }
    
              @if (chipList.length) {
                <div class="nav__chips">
                  @for (c of chipList; track c) {
                    <span class="chip">{{ c.text }}<button (click)="removeChip(c)" [attr.aria-label]="'Remove ' + c.text"><mat-icon>close</mat-icon></button></span>
                  }
                  <button class="link" (click)="clear()">Clear</button>
                  @if (!viewId && !readOnly) {
                    <button class="link" (click)="saving = true">Save as a view</button>
                  }
                  @if (viewId && canDeleteView) {
                    <button class="link" (click)="removeView()">Delete this view</button>
                  }
                </div>
              }
              @if (saving) {
                <div class="nav__save">
                  <input class="form-control input-field" [(ngModel)]="viewName" placeholder="Name, e.g. Severe on blades" aria-label="View name" (keydown.enter)="saveView()">
                  @if (canShareViews) {
                    <label><input type="checkbox" [(ngModel)]="viewAll"> For all inspections</label>
                  }
                  <button mat-button color="primary" [disabled]="!viewName.trim()" (click)="saveView()">Save</button>
                  <button mat-button (click)="saving = false">Cancel</button>
                </div>
              }
    
              <!-- paired cameras: which of a capture's two images the list shows -->
              @if (twins.size) {
                <div class="nav__cams" role="radiogroup" aria-label="List the captures' thermal or visual images">
                  <span>List</span>
                  @for (v of listViews; track v) {
                    <button type="button" role="radio" [class.on]="(captureView === 'visual') === (v.key === 'visual')"
                    [attr.aria-checked]="(captureView === 'visual') === (v.key === 'visual')" (click)="captureViewChange.emit(v.key)">{{ v.label }}</button>
                  }
                </div>
              }
              <div class="nav__modes" role="tablist">
                @for (m of modes; track m) {
                  <button type="button" role="tab" [class.active]="mode === m.key" [attr.aria-selected]="mode === m.key" [attr.data-mode]="m.key"
                  [title]="m.hint || ''" (click)="mode = m.key; build()">{{ m.label }}</button>
                }
              </div>
    
              <!-- the selection's actions, above the list so they are always in view -->
              @if (selection.size) {
                <div class="nav__bulk">
                  <div class="row1">
                    <b>{{ selection.size }} selected</b>
                    <button mat-stroked-button color="warn" (click)="bulkDelete()"><mat-icon>delete_outline</mat-icon> Delete</button>
                    <button mat-button (click)="bulkReviewed()" title="Mark the selected items reviewed">Reviewed</button>
                    <button type="button" class="clear" (click)="selection.clear()" aria-label="Clear selection" title="Clear selection"><mat-icon>close</mat-icon></button>
                  </div>
                  <div class="row2">
                    @if (tags.length) {
                      <app-tag-picker [tags]="tags" [action]="true" placeholder="Put at tag…" (picked)="bulkTag($event)" data-part="bulk-tag"></app-tag-picker>
                    }
                    <select (change)="bulkMove($any($event.target).value); $any($event.target).value = ''" aria-label="Move to a data set">
                      <option value="">Move to…</option>@for (d of dataSets; track d) {
                      <option [value]="d.path">{{ d.name }}</option>
                      }<option value="__new">A new data set</option></select>
                    </div>
                  </div>
                }
                <div class="nav__list">
                  @if (!groups.length) {
                    <p class="nav__empty">{{ items.length ? 'Nothing matches.' : 'No data yet. Upload images or videos, or drop them here.' }}</p>
                  }
                  @for (g of groups; track byKey($index, g)) {
                    <div>
                      @if (shown(g)) {
                        <div class="nav__group" [style.padding-left.px]="(g.depth || 0) * 14">
                          <button type="button" class="nav__gtitle" (click)="collapse(g.key)" [attr.aria-expanded]="!collapsed.has(g.key)">
                            <span class="caret">{{ collapsed.has(g.key) ? '▸' : '▾' }}</span>
                            @if (g.type; as t) {
                              <mat-icon class="dtype-icon" [style.color]="typeOf(t).colour" [matTooltip]="typeOf(t).label" [attr.aria-label]="typeOf(t).label">{{ typeOf(t).icon }}</mat-icon>
                            }
                            <span class="gt"><span class="gname">{{ g.title }}</span>@if (g.sub) {
                            <span class="gsub">{{ g.sub }}</span>
                          }</span>
                          @if (g.paired) {
                            <span class="tv" title="Thermal and visual data sets, one row per capture: the switch above chooses which images are listed">T+V</span>
                          }
                          <span class="muted">{{ g.count != null ? g.count : g.items.length }}</span>
                        </button>
                        <!-- a data set's menu (its items are made with the group: only for data sets) -->
                        @if (g.dataSet) {
                          @if (canBuild(g)) {
                            <button mat-icon-button class="gmenu gbuild" (click)="startBuild(g)" data-act="build-icon" [class.running]="isBuilding(g.dataSet.path)"
                              [attr.aria-label]="'Build a 3D model from ' + g.title"
                              [title]="isBuilding(g.dataSet.path) ? 'A 3D model is being built from this data set (see the top bar)' : 'Build a 3D model from these ' + photoCount(g) + ' photos'">
                              <mat-icon>{{ isBuilding(g.dataSet.path) ? 'hourglass_top' : 'view_in_ar' }}</mat-icon></button>
                          }
                          @if (!readOnly) {
                            <button mat-icon-button class="gmenu" [matMenuTriggerFor]="dsMenu" [attr.aria-label]="'Data set ' + g.title"><mat-icon>more_vert</mat-icon></button>
                          }
                          <mat-menu #dsMenu="matMenu">
                            <button mat-menu-item (click)="startEdit(g.dataSet, g.type)">Name, source, type and note</button>
                            <button mat-menu-item (click)="dataSetActivity.emit(g.dataSet)">Comments and history{{ commentCounts[g.dataSet.path] ? ' (' + commentCounts[g.dataSet.path] + ')' : '' }}</button>
                            <button mat-menu-item (click)="chooseFiles(g.dataSet.path)">Add files</button>
                            @if (g.type === 'thermal') {
                              <button mat-menu-item (click)="rereadTemperatures(g)">Read temperatures again</button>
                            }
                            @if (g.type === 'thermal' || (g.type === 'rgb' && plantLayout && pvScan)) {
                              <button mat-menu-item (click)="scanDataSet(g)" [disabled]="isScanning(g.dataSet.path)">Scan data set</button>
                            }
                            @if (g.type === 'thermal' && g.dataSet.scan) {
                              <button mat-menu-item (click)="scanResults.emit(g.dataSet)">Scan results</button>
                            }
                            @if (plantLayout) {
                              <button mat-menu-item (click)="placeDataSet(g)" [disabled]="isPlacing(g.dataSet.path)">Place on the plant layout</button>
                            }
                            @if ((g.type === 'rgb' || g.type === 'thermal') && !readOnly && model3d) {
                              <button mat-menu-item (click)="startBuild(g)" data-act="build-model">Build a 3D model</button>
                            }
                            <button mat-menu-item (click)="selectAll(g.items)">Select all {{ g.items.length }}</button>
                            @if (!readOnly) {
                              <button mat-menu-item (click)="findDuplicates()" title="Images uploaded more than once, in any data set of this inspection">Find duplicates</button>
                            }
                            <button mat-menu-item (click)="deleteDataSet(g)">Delete data set</button>
                          </mat-menu>
                        }
                      </div>
                      <!-- the conditions it was captured in (weather at the asset; checks against the inspection's limits) -->
                      @if (g.dataSet && shown(g) && cond[g.dataSet.path]; as c) {
                        <div class="cond-strip" [attr.data-cond]="c.state" [attr.data-cond-set]="g.dataSet.path" [style.padding-left.px]="(g.depth || 0) * 14 + 26"
                          [matTooltip]="condTip(c)" matTooltipClass="dd-tip-lines" [attr.aria-label]="'Capture conditions: ' + condTip(c)">
                          @if (c.weather) {
                            <span><mat-icon>thermostat</mat-icon>{{ c.weather.temp.max }}°</span>
                            <span><mat-icon>air</mat-icon>{{ c.weather.wind }}</span>
                            <span><mat-icon>cloud</mat-icon>{{ c.weather.cloud.mean }}%</span>
                            @if (c.method === 'thermal') { <span [attr.data-irr]="c.recorded?.irradiance !== undefined ? 'on-site' : 'weather'"><mat-icon>wb_sunny</mat-icon>{{ c.recorded?.irradiance ?? c.weather.solar.min }}{{ c.recorded?.irradiance !== undefined ? ' on site' : '' }}</span> }
                            @if (c.weather.rain) { <span><mat-icon>water_drop</mat-icon>{{ c.weather.rain }}</span> }
                            @if (c.weather.wave !== null) { <span><mat-icon>waves</mat-icon>{{ c.weather.wave }}</span> }
                          } @else { <span class="cmuted">{{ c.state === 'no-times' ? 'No capture times' : 'No weather data' }}</span> }
                          @for (k of c.checks; track k.key) { @if (k.ok === false) { <span class="out" [attr.data-out]="k.key"><mat-icon>warning</mat-icon>{{ k.label }}</span> } }
                          @if (c.state === 'within') { <span class="in"><mat-icon>check_circle</mat-icon></span> }
                        </div>
                      }
                      @if (editing && editing.path === g.dataSet?.path) {
                        <div class="nav__edit">
                          <input class="form-control input-field" [(ngModel)]="editing.name" aria-label="Data set name">
                          @if (sources.length) {
                            <label class="dtype">Source
                              <select [(ngModel)]="editing.dataSource" (ngModelChange)="pickSource($event)" aria-label="Source" data-part="data-source">
                                <option value="">Not said</option>
                                @for (s of sources; track s.key) { <option [value]="s.key">{{ s.label }}</option> }
                              </select></label>
                          }
                          <label class="dtype">Type of data
                            <select [(ngModel)]="editing.dataType" (ngModelChange)="typePicked($event)" aria-label="Type of data">@for (t of dataTypes; track t) {
                              <option [value]="t.key">{{ t.label }}</option>
                            }</select></label>
                            <textarea class="form-control input-field" rows="2" [(ngModel)]="editing.note" placeholder="Note: device, flight, conditions…" aria-label="Note"></textarea>
                            @if (editing.dataType === 'thermal') {
                              <div class="cond">
                                <b>Capture conditions</b>
                                @for (c of conditionFields; track c) {
                                  <label>{{ c.label }}
                                    <input type="number" step="any" [(ngModel)]="editing.conditions[c.key]" [attr.aria-label]="c.label"></label>
                                  }
                                  <span class="hint">Emissivity, reflected temperature, distance, humidity and air temperature are used when temperatures are read (DJI and FLIR); those left empty are the camera's own. All are kept with the data.</span>
                                </div>
                              }
                              @if (editing.dataType !== 'thermal') {
                                <label class="eq-pick" title="Pictures cut close around defects, e.g. from another inspector's report: the AI's checker learns from their reviewed findings; detectors never train on them, as the whole picture is the defect">
                                  <input type="checkbox" [(ngModel)]="editing.closeUps" data-act="set-close-ups"> Close-ups of defects</label>
                              }
                              @if (registerItems.length) {
                                <div class="cond">
                                  <b>Equipment used</b>
                                  @for (e of registerItems; track useId($index, e)) {
                                    <label class="eq-pick"><input type="checkbox" [checked]="editing.equipment.includes(e.id)"
                                    (change)="toggleEquipment(e.id, $any($event.target).checked)"> {{ equipmentName(e) }}</label>
                                  }
                                  <span class="hint">Linked by itself when the images name a registered camera; tick what else was used.</span>
                                </div>
                              }
                              <button mat-button color="primary" [disabled]="!editing.name.trim()" (click)="saveEdit()">Save</button><button mat-button (click)="editing = null">Cancel</button>
                            </div>
                          }
                          @if (buildForm && buildForm.path === g.dataSet?.path) {
                            <div class="nav__edit build" data-part="build-form">
                              <b>Build a 3D model from {{ buildForm.count }} photos</b>
                              @if (buildForm.others.length) {
                                <div class="build-sets" data-part="build-sets">
                                  <span class="hint">Also from this inspection's other {{ g.type === 'thermal' ? 'thermal' : 'visual' }} data sets (one flight uploaded in parts, or the whole inspection):</span>
                                  <label class="bset"><input type="checkbox" [checked]="allPicked" (change)="pickAllSets($any($event.target).checked)" data-act="build-all-sets"> All of them</label>
                                  @for (o of buildForm.others; track o.path) {
                                    <label class="bset"><input type="checkbox" [(ngModel)]="o.on" (ngModelChange)="countBuild()" [attr.data-set]="o.path"> {{ o.title }} <span class="hint">({{ o.count }})</span></label>
                                  }
                                </div>
                              }
                              <div class="bcheck" data-part="build-check" [attr.data-verdict]="buildForm.check?.result?.verdict || null"
                                   [class.good]="buildForm.check?.result?.verdict === 'good'" [class.warn]="buildForm.check?.result?.verdict === 'doubtful'"
                                   [class.poor]="buildForm.check?.result?.verdict === 'poor'" [title]="checkDetail()">
                                @if (buildForm.check?.busy) {
                                  <span class="hint">Checking a sample of the photos…</span>
                                } @else if (buildForm.check?.result; as c) {
                                  @if (c.verdict === 'good') {
                                    <span><mat-icon inline>check_circle</mat-icon> The photos look suitable: plenty of detail, and neighbouring photos overlap.</span>
                                  } @else {
                                    <span><mat-icon inline>{{ c.verdict === 'poor' ? 'error' : 'warning' }}</mat-icon>
                                      {{ c.verdict === 'poor' ? 'A decent model is unlikely from these photos: it needs better pictures.' : 'The model may come out patchy.' }}</span>
                                    @for (r of c.reasons; track r) { <span class="hint">{{ reasonText(r) }}</span> }
                                    @if (g.type === 'thermal') {
                                      <span class="hint">Thermal photos carry little detail of their own: the model is placed from their visual twins, so build it with those uploaded too.</span>
                                    } @else {
                                      <span class="hint">For a model, take photos from further back, so each shows a good part of the structure and its edges rather than a close-up of plain paint;
                                        overlap each with the one before by about 70–80 %; and circle the structure at two or three heights. Close-ups of defects can stay in the inspection: they just don't build a model on their own.</span>
                                    }
                                  }
                                } @else if (buildForm.check?.error) {
                                  <span class="hint">The photos couldn't be checked ({{ buildForm.check.error }}); you can still build.</span>
                                }
                              </div>
                              <label class="dtype">Capture
                                <select [(ngModel)]="buildForm.capture" aria-label="Capture" data-field="capture">
                                  <option value="nadir">A mapping flight looking down (an orthophoto too)</option>
                                  <option value="structure">Around or along a structure</option>
                                </select></label>
                              <label class="dtype">Detail
                                <select [(ngModel)]="buildForm.preset" aria-label="Detail" data-field="preset">
                                  <option value="fast">Fast: a first look</option>
                                  <option value="standard">Standard</option>
                                  <option value="high">High detail (slow)</option>
                                </select></label>
                              <label class="dtype gcp">Ground control
                                <input type="file" accept=".txt,.csv,.tsv" (change)="pickGcp($event.target.files[0])" aria-label="Ground control file" data-field="gcp">
                              </label>
                              @if (buildForm.gcpName) {
                                <span class="hint">{{ buildForm.gcpName }}
                                  @if (buildForm.gcpTable) {
                                    · coordinates in <input class="crs" [(ngModel)]="buildForm.gcpCrs" placeholder="EPSG code, e.g. 32631" aria-label="Coordinate system" data-field="gcp-crs">
                                  }
                                  <a (click)="pickGcp(null)">Remove</a></span>
                              } @else {
                                <span class="hint">Optional: points surveyed on the ground and marked on the photos (ODM's gcp_list.txt, or a table with name, x, y, z, image, px, py), so the model sits where it really is.</span>
                              }
                              <span class="hint">Takes a while: about {{ buildEstimate() }} on this installation's machine. It runs in the background; the model appears in Models &amp; drawings, with its quality report.</span>
                              <button mat-button color="primary" (click)="buildModel(g)" [disabled]="buildForm.busy || buildForm.count < 5" data-act="build-start">{{ buildForm.check?.result?.verdict === 'poor' ? 'Build anyway' : 'Build' }}</button>
                              <button mat-button (click)="buildForm = null">Cancel</button>
                              @if (buildForm.count < 5) { <span class="hint">At least 5 photos are needed.</span> }
                            </div>
                          }
                          <!-- what is under way or wants doing stays in view; the rest folds into one line that opens on a click -->
                          @if (pipelineOf(g.dataSet); as pl) {
                            <p class="gnote place">
                              @if (pl.status !== 'failed') {
                                {{ pl.step }}…@if (progressText(g.dataSet); as pt) {
                                {{ pt }}
                              }
                            }
                            @if (pl.status === 'failed') {
                              Not prepared: {{ pl.error }} @if (!readOnly) {
                              <a (click)="processDataSet(g.dataSet.path, g.title)">Try again</a>
                            }
                          }
                        </p>
                      }
                      @if (g.dataSet && isPlacing(g.dataSet.path) && !collapsed.has(g.key)) {
                        <p class="gnote place">Placing on the layout… {{ progressText(g.dataSet) }}</p>
                      }
                      @if (g.type === 'thermal' && g.dataSet && !collapsed.has(g.key)) {
                        <p class="gnote scan">
                          @if (isScanning(g.dataSet.path)) {
                            Scanning… {{ progressText(g.dataSet) }}
                          }
                          @if (!isScanning(g.dataSet.path) && g.dataSet.scan; as sc) {
                            <a (click)="scanResults.emit(g.dataSet)">Scanned{{ sc.at?.toDate ? ' ' + (sc.at.toDate() | date:'d MMM, HH:mm') : '' }}: {{ sc.found }} {{ sc.found === 1 ? 'finding' : 'findings' }}{{ sc.flags?.length ? ' · ' + sc.flags.length + (sc.flags.length === 1 ? ' note' : ' notes') : '' }}</a>
                          }
                          @if (!isScanning(g.dataSet.path) && !g.dataSet.scan) {
                            <a (click)="scanDataSet(g)">Not scanned yet: scan the data set</a>
                          }
                        </p>
                      }
                      @if (g.type === 'rgb' && plantLayout && pvScan && g.dataSet && !collapsed.has(g.key) && (isScanning(g.dataSet.path) || g.dataSet.scan)) {
                        <p class="gnote scan">
                          @if (isScanning(g.dataSet.path)) {
                            Looking at the modules…
                          }
                          @if (!isScanning(g.dataSet.path) && g.dataSet.scan; as sc) {
                            Visual scan{{ sc.at?.toDate ? ' ' + (sc.at.toDate() | date:'d MMM, HH:mm') : '' }}:
                            {{ sc.found }} {{ sc.found === 1 ? 'module' : 'modules' }} unlike {{ sc.found === 1 ? 'its' : 'their' }} neighbours, to classify
                          }
                        </p>
                      }
                      @if (g.dataSet && !collapsed.has(g.key) && summaryOf(g); as sum) {
                        <p class="gnote more">
                          <button type="button" class="info" (click)="toggleNotes(g.key)" [attr.aria-expanded]="notesOpen.has(g.key)"
                            [title]="notesOpen.has(g.key) ? 'Fold the details' : 'Show the camera, the conditions and how the images were placed'">
                            <span data-part="data-set-summary">{{ sum }}</span> <mat-icon>{{ notesOpen.has(g.key) ? 'expand_less' : 'expand_more' }}</mat-icon></button>
                            @if (!notesOpen.has(g.key)) {
                              @if (lowOverlap(g); as o) {
                                <span class="overlap low" [title]="o.title">· low overlap</span>
                              }
                              @if (unregistered(g.dataSet).length && !readOnly && canKeepRegister) {
                                <a class="warn" (click)="register(unregistered(g.dataSet)[0])"
                                title="The camera named by the images is not in the equipment register: add it">· not registered</a>
                              }
                            }
                          </p>
                        }
                        @if (g.dataSet && !collapsed.has(g.key) && notesOpen.has(g.key)) {
                          @if (g.dataSet?.note) {
                            <p class="gnote">{{ g.dataSet.note }}</p>
                          }
                          @if (g.hiddenTwins) {
                            <p class="gnote twins">{{ g.hiddenTwins }} {{ g.hiddenTwins === 1 ? 'image' : 'images' }} listed with
                              {{ g.hiddenTwins === 1 ? 'its' : 'their' }} {{ captureView === 'visual' ? 'visual' : 'thermal' }} twin{{ g.hiddenTwins === 1 ? '' : 's' }} ·
                              <button type="button" class="link" (click)="captureViewChange.emit(captureView === 'visual' ? 'thermal' : 'visual')">Show
                              {{ captureView === 'visual' ? 'thermal' : 'visual' }} images</button></p>
                            }
                            @for (u of g.dataSet.equipment || []; track useId($index, u)) {
                              <p class="gnote cams" [title]="useTitle(u)">
                                <mat-icon>{{ kindIcon(u.kind) }}</mat-icon>{{ u.name }}
                                <span class="cal cal--{{ calOf(u) }}">· {{ calText(u) }}</span></p>
                              }
                              @for (c of unregistered(g.dataSet); track c) {
                                <p class="gnote cams" [title]="camerasTitle({ cameras: [c] })">
                                  <mat-icon>photo_camera</mat-icon>{{ cameraName(c) }}
                                  @if (!readOnly && canKeepRegister) {
                                    <a (click)="register(c)">· not in the register: add it</a>
                                  }</p>
                                }
                                @if (g.type === 'thermal' && conditionsText(g.dataSet); as ct) {
                                  <p class="gnote">{{ ct }}</p>
                                }
                                @if (plantLayout && placing !== g.dataSet.path && g.dataSet.placement; as pl) {
                                  <p class="gnote place">
                                    @if (pl.layoutId === plantLayout.id) {
                                      On the layout: {{ placedText(pl) }}
                                      @if (overlapOf(pl); as o) {
                                        <span class="overlap" [class.low]="o.low" [title]="o.title">· {{ o.text }}</span>
                                      }
                                    } @else {
                                      Placed on an earlier layout: @if (!readOnly) {
                                      <a (click)="placeDataSet(g)">place again</a>
                                    }
                                  }
                                </p>
                              }
                            }
                            @if (g.hiddenTwins && !collapsed.has(g.key) && !notesOpen.has(g.key) && !g.items.length) {
                              <p class="gnote twins">
                                <button type="button" class="link" (click)="captureViewChange.emit(captureView === 'visual' ? 'thermal' : 'visual')">Show
                                {{ captureView === 'visual' ? 'thermal' : 'visual' }} images</button></p>
                              }
                              @if (!collapsed.has(g.key)) {
                                @for (e of g.items; track byId($index, e)) {
                                  <div class="nav__item" [class.active]="isRowOf(e, selectedId)" [class.checked]="selection.has(e.id)" [attr.data-id]="e.id" [title]="e.title">
                                    @if (!readOnly) {
                                      <input type="checkbox" class="sel" [checked]="selection.has(e.id)" (click)="check(e, $event)" [attr.aria-label]="'Select ' + e.title">
                                    }
                                    <button type="button" class="nav__open" (click)="pick.emit(e)">
                                      @if (e.thumbUrl) {
                                        <img [src]="e.thumbUrl" alt="" loading="lazy">
                                      }
                                      @if (itemIcon(e, g); as ic) {
                                        <mat-icon class="item-icon" [style.color]="ic.colour" [matTooltip]="ic.label" [attr.aria-label]="ic.label">{{ ic.icon }}</mat-icon>
                                      }
                                      <span class="nav__name">{{ e.title }}</span>
                                      @if (twins.has(e.id)) {
                                        <span class="twin" title="A capture with thermal and visual images">T+V</span>
                                      }
                                      @if (zoomsOfRow(e).length; as nz) {
                                        <span class="twin zoom" [title]="nz + (nz === 1 ? ' zoom image' : ' zoom images') + ' of this capture: open its visual image to see them'">Z{{ nz > 1 ? nz : '' }}</span>
                                      }
                                      @if (captureFindings(e); as n) {
                                        <span class="count" [title]="captureSplit(e, n)">{{ n }}</span>
                                      }
                                      @if (commentCounts[e.id]; as n) {
                                        <span class="cmt" [title]="n + ' open comments'"><mat-icon>chat_bubble_outline</mat-icon>{{ n }}</span>
                                      }
                                      <span class="dot" [class.reviewed]="e.reviewStatus === 'reviewed'" [class.checked]="e.reviewStatus === 'checked'" [title]="reviewWord(e.reviewStatus || 'unreviewed')"></span>
                                    </button>
                                  </div>
                                }
                              }
                            }
                          </div>
                        }
                      </div>
    
                    </nav>`,
    styles: [`
    .build-sets { display: flex; flex-direction: column; gap: 3px; margin: 4px 0; }
    .bset { display: flex; align-items: center; gap: 6px; font-size: 0.8rem; }
    :host { display: block; min-width: 0; overflow: hidden; }
    /* .nav is also a Bootstrap class (flex-wrap: wrap): keep one column */
    .nav { display: flex; flex-direction: column; flex-wrap: nowrap; height: 100%; width: 100%; background: var(--dd-surface); border-right: 1px solid var(--dd-line); font-family: var(--dd-font); font-size: 0.8rem; }
    .nav__top { display: flex; align-items: center; gap: 6px; padding: 8px; min-width: 0; }
    .up { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); line-height: 30px; padding: 0 12px; }
    .nav__views { flex: 1; width: 0; min-width: 0; border: 1px solid var(--dd-line); border-radius: 4px; padding: 4px; font-size: 0.8rem; }
    .on { color: var(--dd-primary); }
    .nav__quick { display: flex; flex-wrap: wrap; gap: 4px; padding: 0 8px 8px; }
    .nav__quick button { white-space: nowrap; line-height: 18px; min-width: 0; border: 1px solid var(--dd-line); background: var(--dd-surface); border-radius: 12px; padding: 2px 8px; font-size: 0.74rem; color: var(--dd-ink); display: inline-flex; align-items: center; gap: 2px; }
    .nav__quick button.on { border-color: var(--dd-primary); background: var(--dd-primary-soft); color: var(--dd-primary-hover); font-weight: 600; }
    .nav__quick .more mat-icon, .nav__quick .warn mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .nav__quick .warn { color: var(--dd-watch); border-color: #f3d58a; background: var(--dd-watch-soft); }
    .nav__progress { padding: 0 10px 6px; color: var(--dd-ink-2); } .nav__progress .hint { display: block; font-size: 0.72rem; margin-top: 3px; } .nav__progress.failed { color: var(--dd-critical); } .bar { height: 4px; background: var(--dd-raised); border-radius: 2px; margin-top: 3px; }
    .bar div { height: 100%; background: var(--dd-primary); border-radius: 2px; }
    .nav__filters { border-top: 1px solid var(--dd-line); border-bottom: 1px solid var(--dd-line); padding: 6px 10px; max-height: 45%; overflow: auto; background: var(--dd-surface); }
    .fgroup { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; margin: 4px 0; }
    .fgroup b { width: 100%; font-size: 0.7rem; text-transform: uppercase; color: var(--dd-ink-2); }
    .fgroup label { display: inline-flex; align-items: center; gap: 3px; margin: 0; }
    .fgroup select, .fgroup input[type=date] { border: 1px solid var(--dd-line); border-radius: 3px; font-size: 0.78rem; padding: 2px; }
    .nav__chips { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px 8px; align-items: center; }
    .chip { display: inline-flex; align-items: center; gap: 2px; background: var(--dd-primary-soft); color: var(--dd-primary-hover); border-radius: 12px; padding: 1px 2px 1px 8px; }
    .chip button { border: none; background: none; padding: 0; line-height: 0; color: var(--dd-primary-hover); } .chip mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .link { border: none; background: none; color: var(--dd-primary); padding: 0 4px; font-size: 0.78rem; }
    .nav__save, .nav__edit { padding: 4px 8px 8px; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
    .nav__save input.input-field, .nav__edit .input-field { width: 100%; }
    .gnote .warn { color: var(--dd-watch); cursor: pointer; }
    .gnote .info { border: none; background: none; padding: 0; color: var(--dd-ink-2); font-size: inherit; display: inline-flex; align-items: center; gap: 2px; cursor: pointer; }
    .gnote .info mat-icon { font-size: 15px; width: 15px; height: 15px; color: var(--dd-primary); }
    .gnote .info.low mat-icon { color: var(--dd-watch); }
    .nav__cams { display: flex; align-items: center; gap: 6px; padding: 6px 10px; font-size: 0.8rem; color: var(--dd-ink-2); }
    .nav__cams button { border: 1px solid var(--dd-line); background: var(--dd-surface); border-radius: 14px; padding: 2px 12px; color: var(--dd-ink-2); font-size: 0.8rem; }
    .nav__cams button.on { border-color: var(--dd-primary); color: var(--dd-primary); font-weight: 600; background: var(--dd-bg); }
    .nav__modes { display: flex; border-top: 1px solid var(--dd-line); border-bottom: 1px solid var(--dd-line); }
    .nav__modes button { flex: 1; border: none; background: none; padding: 8px 0; color: var(--dd-ink-2); border-bottom: 2px solid transparent; }
    .nav__modes button.active { color: var(--dd-primary); border-bottom-color: var(--dd-primary); font-weight: 600; }
    .nav__list { flex: 1; overflow-y: auto; overflow-x: hidden; padding-bottom: 12px; }
    /* long names must not widen the panel: rows and their buttons shrink and cut the name instead */
    .nav > *, .nav__group, .nav__item { min-width: 0; }
    .nav__empty { color: var(--dd-ink-2); padding: 12px; }
    .nav__group { display: flex; align-items: center; background: var(--dd-raised); }
    .nav__gtitle { flex: 1; min-width: 0; overflow: hidden; display: flex; align-items: center; gap: 4px; border: none; background: none; padding: 6px 4px 6px 10px; text-align: left; color: var(--dd-ink); }
    .gt { flex: 1; min-width: 0; display: flex; flex-direction: column; } .gname { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nav__gtitle .tv { flex: none; margin-right: 4px; padding: 0 5px; border: 1px solid var(--dd-primary); border-radius: 8px; color: var(--dd-primary); font-size: 0.65rem; font-weight: 600; }
    .cond-strip { display: flex; flex-wrap: wrap; gap: 2px 9px; align-items: center; font-size: 0.7rem; color: var(--dd-ink-2); padding: 1px 8px 4px; background: var(--dd-raised); cursor: default; }
    .cond-strip span { display: inline-flex; align-items: center; gap: 2px; font-variant-numeric: tabular-nums; }
    .cond-strip mat-icon { font-size: 13px; width: 13px; height: 13px; }
    .cond-strip .out { color: #9a5b00; font-weight: 600; } .cond-strip .in { color: #2e7d32; } .cond-strip .cmuted { font-style: italic; }
    .gsub { font-size: 0.7rem; color: var(--dd-ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cond { display: flex; flex-wrap: wrap; gap: 4px 8px; width: 100%; font-size: 0.74rem; }
    .build b { width: 100%; font-size: .8rem; } .build .hint { width: 100%; font-size: .72rem; color: var(--dd-ink-2); }
    .bcheck { width: 100%; display: flex; flex-direction: column; gap: 2px; font-size: .76rem; padding: 4px 6px; border-radius: var(--dd-radius-sm); }
    .bcheck:empty { display: none; } .bcheck mat-icon { vertical-align: -2px; }
    .bcheck.good mat-icon { color: var(--dd-ok); } .bcheck.warn { background: color-mix(in srgb, var(--dd-serious) 10%, transparent); }
    .bcheck.poor { background: color-mix(in srgb, var(--dd-critical) 10%, transparent); } .bcheck.poor mat-icon { color: var(--dd-critical); } .bcheck.warn mat-icon { color: var(--dd-serious); }
    .build .gcp input { font-size: .72rem; max-width: 190px; } .build .crs { font: inherit; width: 150px; padding: 1px 4px; } .build .hint a { cursor: pointer; margin-left: 6px; }
    .cond b { width: 100%; font-size: 0.7rem; text-transform: uppercase; color: var(--dd-ink-2); }
    .cond label { display: flex; flex-direction: column; margin: 0; width: calc(50% - 4px); }
    .cond input { border: 1px solid var(--dd-line); border-radius: 3px; padding: 2px 4px; }
    .cond .hint { color: var(--dd-ink-2); }
    .gnote.scan a, .gnote.place a { color: var(--dd-primary); cursor: pointer; }
    .twin { font-size: 0.62rem; font-weight: 600; color: var(--dd-primary); border: 1px solid var(--dd-line); border-radius: 3px; padding: 0 3px; margin-left: 4px; flex: none; }
    .overlap { color: var(--dd-ink-2); } .overlap.low { color: var(--dd-watch); font-weight: 600; }
    .cams { display: block; } .cams mat-icon { vertical-align: -2px; margin-right: 4px; } .cams a { cursor: pointer; color: var(--dd-primary); }
    .cal--ok { color: var(--dd-ok); } .cal--due-soon { color: var(--dd-watch); } .cal--overdue { color: var(--dd-critical); font-weight: 600; } .cal--none { color: var(--dd-ink-2); }
    .eq-pick { display: flex; gap: 6px; align-items: center; font-weight: normal; } .cams mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .gmenu { width: 30px; height: 30px; line-height: 30px; } .gbuild mat-icon { color: var(--dd-primary); font-size: 20px; } .gbuild.running mat-icon { color: var(--dd-watch); } .gnote { margin: 0; padding: 2px 10px 4px 26px; color: var(--dd-ink-2); font-size: 0.74rem; }
    .caret { width: 12px; } .muted { color: var(--dd-ink-2); }
    .dtype-icon { font-size: 17px; width: 17px; height: 17px; flex: none; }
    .item-icon { font-size: 15px; width: 15px; height: 15px; flex: none; margin-left: -4px; }
    .dtype { display: flex; flex-direction: column; width: 100%; margin: 0; font-size: 0.74rem; color: var(--dd-ink-2); }
    .dtype select { border: 1px solid var(--dd-line); border-radius: 4px; padding: 3px; font-size: 0.8rem; color: var(--dd-ink); }
    .nav__item { display: flex; align-items: center; padding-left: 6px; }
    .nav__item:hover { background: var(--dd-primary-soft); } .nav__item.active { background: var(--dd-primary-soft); box-shadow: inset 3px 0 0 var(--dd-primary); } .nav__item.checked { background: var(--dd-primary-soft); }
    .sel { margin: 0 2px 0 0; opacity: 0.35; } .nav__item:hover .sel, .nav__item.checked .sel, .nav__item .sel:focus { opacity: 1; }
    .nav__open { flex: 1; min-width: 0; overflow: hidden; display: flex; align-items: center; gap: 8px; border: none; background: none; padding: 5px 10px 5px 4px; text-align: left; color: var(--dd-ink); }
    .nav__open img { width: 48px; height: 34px; object-fit: cover; border-radius: 3px; background: var(--dd-raised); flex: none; }
    .nav__name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count { font-size: 0.7rem; font-weight: 600; background: var(--dd-watch-soft); color: var(--dd-watch); border-radius: 8px; padding: 0 6px; }
    .cmt { display: inline-flex; align-items: center; gap: 1px; font-size: 0.7rem; color: var(--dd-primary-hover); }
    .cmt mat-icon { font-size: 13px; width: 13px; height: 13px; }
    .dot { width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid var(--dd-line-strong); flex: none; }
    .dot.reviewed { background: var(--dd-primary); border-color: var(--dd-primary); } .dot.checked { background: #0ca30c; border-color: #0ca30c; }
    .nav__bulk { display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; border-bottom: 1px solid var(--dd-line); background: var(--dd-primary-soft); }
    .nav__bulk .row1, .nav__bulk .row2 { display: flex; align-items: center; gap: 4px; }
    .nav__bulk .row1 b { flex: 1 1 auto; font-size: 0.8rem; white-space: nowrap; }
    .nav__bulk .clear { border: none; background: none; padding: 0 2px; color: var(--dd-ink-2); cursor: pointer; line-height: 0; }
    .nav__bulk select { border: 1px solid var(--dd-line); border-radius: 4px; font-size: 0.78rem; padding: 2px; flex: 1 1 100px; width: 0; min-width: 90px; }
    .nav__bulk button { min-width: 0; padding: 0 8px; line-height: 28px; font-size: 0.78rem; }
    .nav__bulk button mat-icon { font-size: 16px; width: 16px; height: 16px; vertical-align: -3px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ReviewNavigatorComponent implements OnChanges {
  @Input() items: any[] = [];          // evidence records of the inspection
  @Input() findings: any[] = [];
  @Input() tags: any[] = [];
  @Input() classes: string[] = [];     // the inspection's class names
  @Input() dataSets: any[] = [];       // { path, name, note, ... }
  @Input() views: any[] = [];          // saved views for this inspection
  @Input() selectedId: string;
  @Input() projectId: string;
  @Input() assetId: string;
  @Input() domain: string;
  @Input() readOnly = true;
  @Input() isManager = false;
  @Input() canShareViews = false;
  /** A thermal inspection: its data sets without a kind of their own are thermal (each thermal data set has capture
   *  conditions, and its temperatures can be read again and scanned). */
  @Input() thermal = false;
  /** An inspection using only ultrasonic or eddy current methods: new data sets of images are PAUT / UT scans. */
  @Input() scans = false;
  /** The asset's plant layout in use (plant_layouts record), when it has one: data sets can be placed on it. */
  @Input() plantLayout: any = null;
  /** The asset's PV module scan switched on (industry packs P5): visual data sets scanned module by module. */
  @Input() pvScan = true;
  /** 3D models are on for the asset's kind: its photo data sets can be built into one (the cube on their row). */
  @Input() model3d = false;
  /** A data set whose Build a 3D model form opens once it is listed (the address's ?build=). */
  @Input() buildFor: string = null;
  private buildOpened: string = null;
  /** Which image of a capture with thermal and visual twins is listed: the other is opened beside or instead of it. */
  @Input() captureView: CaptureView = 'thermal';
  /** The inspection's first day (calibration of the equipment used is judged on it). */
  @Input() inspectionDate: string = null;

  conditionFields = [
    { key: 'ambientTemp', label: 'Air temperature °C', short: (v: any) => `air ${v} °C` }, { key: 'irradiance', label: 'Irradiance W/m²', short: (v: any) => `${v} W/m²` },
    { key: 'wind', label: 'Wind m/s', short: (v: any) => `wind ${v} m/s` }, { key: 'humidity', label: 'Humidity %', short: (v: any) => `${v}% humidity` },
    { key: 'emissivity', label: 'Emissivity', short: (v: any) => `ε ${v}` }, { key: 'reflectedTemp', label: 'Reflected temperature °C', short: (v: any) => `reflected ${v} °C` },
    { key: 'distance', label: 'Distance m', short: (v: any) => `${v} m away` },
  ];
  @Output() pick = new EventEmitter<any>();
  /** Thermal or Visual chosen above the list, or from a data set's note (the workspace switches the capture view). */
  @Output() captureViewChange = new EventEmitter<CaptureView>();
  listViews: { key: CaptureView, label: string }[] = [{ key: 'thermal', label: 'Thermal' }, { key: 'visual', label: 'Visual' }];
  /** Open comment threads by item (evidence id) and data set (path). */
  @Input() commentCounts: Record<string, number> = {};
  /** Items with a finding whose class doesn't fit their data (review-workspace). */
  @Input() flaggedIds: string[] = [];
  onlyFlagged = false;
  @Output() dataSetActivity = new EventEmitter<any>();
  /** A data set's scan results to show (review-workspace opens the dialog). */
  @Output() scanResults = new EventEmitter<any>();
  scanning: string = null;
  placing: string = null;
  /** The items in the order shown (for next / previous). */
  @Output() ordered = new EventEmitter<any[]>();

  modes: { key: NavMode, label: string, hint?: string }[] = [{ key: 'sets', label: 'Data sets' }, { key: 'tags', label: 'Tags' }, { key: 'time', label: 'Time' },
    { key: 'doubt', label: 'To review', hint: 'Images to review in the order that teaches the AI most: those whose candidates your checker is least sure of first, a mix of kinds' }];
  kinds = ['image', 'snapshot', 'frame', 'video'];
  reviews = ['unreviewed', 'reviewed', 'checked'];
  conditions = ['minor', 'moderate', 'severe'];
  mode: NavMode = 'sets';
  filter: ReviewFilter = {};
  viewId: string = null;
  showFilters = false;
  chipList: { key: string, value: any, text: string }[] = [];
  groups: Group[] = [];
  collapsed = new Set<string>();
  /** Tag groups seen already (a plant's start folded, once). */
  private seenTagGroups = new Set<string>();
  /** Whether a group shows: none of the tags it is within folded. */
  shown(g: Group): boolean { return !(g.within || []).some(k => this.collapsed.has(k)); }
  selection = new Set<string>();
  saving = false; viewName = ''; viewAll = false;
  editing: { path: string, name: string, note: string, dataType: string, dataSource?: string, wasSource?: string, conditions?: any, equipment?: string[], was?: EquipmentUse[], closeUps?: boolean, wasCloseUps?: boolean } = null;
  dataTypes = DATA_TYPES;
  uploading = false; upTotal = 0; upDone = 0; upFailed = 0;
  /** Files the last upload couldn't send, and the data set they were going to. */
  failedFiles: File[] = [];
  private failedInto = new Map<File, string>();
  private uploadInto: string = null;
  private order: any[] = [];
  private lastChecked: string = null;
  private counts = new Map<string, number>();

  constructor(private review: ReviewService, private confirm: ConfirmDialog, private toastr: ToastrService, private tasks: TasksService,
              private dialog: MatDialog, private equipmentService: EquipmentService, public org: OrgContextService, private router: Router,
              private backend: BackendService) { }

  /** This inspection's upload running in the background (it carries on if the page is left and opened again). */
  get upTask() { return this.tasks.find(t => t.meta?.kind === 'upload' && t.meta.projectId === this.projectId); }

  /** A filter the page starts with (a daily report's link: the findings of a day). */
  @Input() startFilter: ReviewFilter | null = null;
  private started = '';
  /** The conditions each data set was captured in, by its path (loaded once per inspection and its data sets). */
  cond: Record<string, any> = {};
  private condFor = '';
  private loadConditions(): void {
    const key = `${this.projectId}|${(this.dataSets || []).map((d: any) => d.path).join(',')}`;
    if (!this.projectId || key === this.condFor) { return; }
    this.condFor = key;
    this.backend.platformApi.environment.conditions(this.projectId)
      .then(r => { this.cond = Object.fromEntries((r?.sets || []).map((x: any) => [x.path, { ...x, credits: r.credits, about: r.note }])); })
      .catch(() => { this.cond = {}; });
  }
  /** The conditions in full, a line each (the strip's tooltip). */
  condTip(c: any): string {
    const t = (iso: string) => new Date(iso).toLocaleString(undefined, { timeZone: c.zone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const lines: string[] = [];
    if (c.start) { lines.push(`Captured ${t(c.start)} – ${new Date(c.end).toLocaleTimeString(undefined, { timeZone: c.zone, hour: '2-digit', minute: '2-digit' })} (${c.zone}${c.exactTimes ? '' : ', the camera\'s local time'})`); }
    const w = c.weather;
    if (w) {
      lines.push([`Air ${w.temp.min === w.temp.max ? w.temp.max : w.temp.min + '–' + w.temp.max} °C`, `wind ${w.wind} m/s, gusts ${w.gust}`, `cloud ${w.cloud.mean}%`,
                  `irradiance ${w.solar.min === w.solar.max ? w.solar.max : w.solar.min + '–' + w.solar.max} W/m²${c.recorded?.irradiance !== undefined ? ` (${c.recorded.irradiance} measured on site)` : ''}`, `humidity ${w.rh}%`,
                  `rain ${w.rain} mm (24 h before: ${w.rainBefore} mm)`, ...(w.wave !== null ? [`waves ${w.wave} m`] : [])].join(' · '));
    } else { lines.push(c.note || 'No weather data for that time.'); }
    if (c.checks?.length) {
      c.checks.forEach((k: any) => lines.push(`${k.ok === false ? '✗' : k.ok ? '✓' : '?'} ${k.label}: ${k.value ?? '—'} ${k.unit} (${k.measured}), ${k.worst === 'max' ? 'at most' : 'at least'} ${k.limit} (${k.source})`));
    } else if (c.method) { lines.push('No limits set for this method: set them in the inspection\'s Setup.'); }
    if (c.events?.length) { lines.push(`In the days before: ${c.events.map((e: any) => `${e.label}${e.name ? ' ' + e.name : ''} (${e.day})`).join(', ')}`); }
    if (w) { lines.push(c.about); }
    if (c.credits?.length) { lines.push(c.credits.join('. ')); }
    return lines.join('\n');
  }

  ngOnChanges(): void {
    this.loadConditions();
    const k = this.startFilter ? JSON.stringify(this.startFilter) : '';
    if (k && k !== this.started) { this.started = k; this.filter = { ...this.startFilter }; this.viewId = null; }
    this.build();
  }

  // rows are kept across rebuilds (data arriving while a data set's menu is open must not close it)
  byKey(_: number, g: Group): string { return g.key; }
  byId(_: number, e: any): string { return e.id; }

  get sortedTags(): any[] { return [...this.tags].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); }
  get canDeleteView(): boolean { const v = this.views.find(x => x.id === this.viewId); return !!v && (this.isManager || v.createdBy === this.review.uid); }

  findingsOf(e: any): number { return this.counts.get(e.source?.id) || 0; }
  /** A capture's findings as the view shows them (the user, 2026-11-19: visual images listing their thermal twins'
   *  findings is confusing): Thermal, its thermal image's; Visual, its visual and zoom images'; Side by side, all. */
  captureFindings(e: any): number {
    const t = this.twins.get(e.id), [th, vi] = isThermalImage(e) ? [e, t] : [t, e];
    const nz = this.zoomsOfRow(e).reduce((n, z) => n + this.findingsOf(z), 0);
    if (this.captureView === 'thermal') { return this.findingsOf(th || e); }
    if (this.captureView === 'visual') { return this.findingsOf(vi || e) + nz; }
    return this.findingsOf(e) + (t ? this.findingsOf(t) : 0) + nz;
  }
  /** "6 findings: 2 thermal + 4 visual" (one camera's only: "2 findings"; one view's: "2 visual findings · 3 thermal on its twin"). */
  captureSplit(e: any, n: number): string {
    const t = this.twins.get(e.id), zs = this.zoomsOfRow(e);
    if (!t && !zs.length) { return `${n} ${n === 1 ? 'finding' : 'findings'}`; }
    const [th, vi] = isThermalImage(e) ? [e, t] : [t, e];
    const nz = zs.reduce((k, z) => k + this.findingsOf(z), 0);
    if (this.captureView === 'thermal' || this.captureView === 'visual') {
      const other = this.captureView === 'thermal' ? (vi ? this.findingsOf(vi) : 0) + nz : (th ? this.findingsOf(th) : 0);
      const otherName = this.captureView === 'thermal' ? 'visual' : 'thermal';
      return `${n} ${this.captureView} ${n === 1 ? 'finding' : 'findings'}${other ? ` · ${other} ${otherName} on its twin` : ''}`;
    }
    const parts = [[th, 'thermal'], [vi, 'visual']].filter(([x]) => x).map(([x, w]) => `${this.findingsOf(x)} ${w}`);
    return `${n} findings: ${parts.join(' + ')}${nz ? ` + ${nz} zoom` : ''}`;
  }
  /** Each image's twin of the same capture (cameras.ts). */
  twins = new Map<string, any>();
  /** Each capture's zoom images, with its wide image (cameras.ts zoomsOf). */
  zooms: { wide: Map<string, any[]>, of: Map<string, any> } = { wide: new Map(), of: new Map() };
  /** A row's capture's zoom images (the row is its wide image, or its thermal twin). */
  zoomsOfRow(e: any): any[] { return this.zooms.wide.get(e.id) || this.zooms.wide.get(this.twins.get(e.id)?.id) || []; }
  /** Whether a row is the one an open item is listed under: itself, its twin, or (a zoom image) its capture's. */
  isRowOf(e: any, id: string): boolean {
    if (!id) { return false; }
    const wide = this.zooms.of.get(id);
    return e.id === id || this.twins.get(e.id)?.id === id || (!!wide && (e.id === wide.id || this.twins.get(e.id)?.id === wide.id));
  }
  kindWord(k: string, one = false): string { return one ? ({ snapshot: 'Snapshot', frame: 'Frame', video: 'Video' } as any)[k] || '' : KIND_WORDS[k] || k; }
  reviewWord(r: string): string { return REVIEW_WORDS[r] || r; }
  conditionWord(c: string): string { return CONDITION_WORDS[c] || c; }

  // ---------- filters and views ----------

  has(key: string, v: any): boolean { return ((this.filter as any)[key] || []).includes(v); }

  toggle(key: string, v: any): void {
    if (!v) { return; }
    const list: any[] = (this.filter as any)[key] || [];
    this.filter = { ...this.filter, [key]: list.includes(v) ? list.filter(x => x !== v) : [...list, v] };
    this.viewId = null; this.build();
  }

  set(key: string, v: any): void {
    const f: any = { ...this.filter };
    if (v) { f[key] = v; } else { delete f[key]; }
    this.filter = f; this.viewId = null; this.build();
  }

  removeChip(c: any): void { this.filter = withoutChip(this.filter, c); this.viewId = null; this.build(); }
  clear(): void { this.filter = {}; this.viewId = null; this.build(); }

  useView(id: string): void {
    this.viewId = id;
    this.filter = id ? JSON.parse(JSON.stringify(this.views.find(v => v.id === id)?.filter || {})) : {};
    this.build();
  }

  saveView(): void {
    const name = this.viewName.trim();
    if (!name) { return; }
    this.review.saveView(this.domain, this.viewAll && this.canShareViews ? null : this.projectId, name, this.filter)
      .then(id => { this.saving = false; this.viewName = ''; this.viewId = id; this.toastr.success('', `View "${name}" saved`); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save the view'));
  }

  removeView(): void {
    const v = this.views.find(x => x.id === this.viewId);
    this.confirm.open(`Delete the view "${v.name}"?`, { trueButtonTitle: 'Delete', falseButtonTitle: 'Cancel' }).afterClosed().subscribe((yes: boolean) => {
      if (yes) { this.review.deleteView(v.id).then(() => this.useView(null)); }
    });
  }

  // ---------- list ----------

  collapse(key: string): void { this.collapsed.has(key) ? this.collapsed.delete(key) : this.collapsed.add(key); }

  build(): void {
    this.counts = new Map();
    findingsByImage(this.findings).forEach((list, id) => this.counts.set(id, list.length));
    const tagNames: Record<string, string> = {}; this.tags.forEach(t => tagNames[t.id] = t.name);
    const dsNames: Record<string, string> = {}; this.dataSets.forEach(d => dsNames[d.path] = d.name);
    this.chipList = isEmpty(this.filter) ? [] : chips(this.filter, { tags: tagNames, dataSets: dsNames });
    const byName = (a: any, b: any) => String(a.title).localeCompare(String(b.title), undefined, { numeric: true });
    const time = (e: any) => e.capturedAt?.toMillis ? e.capturedAt.toMillis() : 0;
    if (this.onlyFlagged && !this.flaggedIds.length) { this.onlyFlagged = false; }
    let items = applyFilter(this.items, this.findings, this.filter).filter(e => !this.onlyFlagged || this.flaggedIds.includes(e.id));
    // one row per capture: an image whose twin is listed too goes under it (the view says which of the two is listed)
    this.twins = twinsOf(this.items, this.dataSets);
    this.zooms = zoomsOf(this.items, this.dataSets);
    const listed = new Set(items.map(e => e.id)), thermalFirst = this.captureView !== 'visual';
    const hidden = items.filter(e => this.twins.has(e.id) && isThermalImage(e) !== thermalFirst && listed.has(this.twins.get(e.id).id));
    const hiddenIds = new Set(hidden.map(e => e.id));
    const hiddenBySet = new Map<string, number>();
    const hiddenOfSet = new Map<string, any[]>();
    hidden.forEach(e => { hiddenBySet.set(e.folderPath || '', (hiddenBySet.get(e.folderPath || '') || 0) + 1);
                          hiddenOfSet.set(e.folderPath || '', [...(hiddenOfSet.get(e.folderPath || '') || []), e]); });
    items = items.filter(e => !hiddenIds.has(e.id));
    // zoom images under their capture's row (its wide image, or that one's thermal twin), when that row is listed
    const rowIds = new Set(items.map(e => e.id));
    const zoomHidden = items.filter(e => { const w = this.zooms.of.get(e.id); return w && (rowIds.has(w.id) || rowIds.has(this.twins.get(w.id)?.id)); });
    const zoomBySet = new Map<string, number>();
    zoomHidden.forEach(e => zoomBySet.set(e.folderPath || '', (zoomBySet.get(e.folderPath || '') || 0) + 1));
    const zoomIds = new Set(zoomHidden.map(e => e.id));
    items = items.filter(e => !zoomIds.has(e.id));
    const groups: Group[] = [];
    if (this.mode === 'sets') {
      const known = new Map<string, any>(this.dataSets.map(d => [d.path, d]));
      const sets = new Map<string, any[]>();
      items.forEach(e => { const k = e.folderPath || ''; sets.set(k, [...(sets.get(k) || []), e]); });
      // data sets newest first (empty ones too, unless filtering), each marked with its type of data, then items outside any
      const paths = Array.from(new Set([...this.dataSets.map(d => d.path), ...sets.keys()]))
        .filter(p => sets.has(p) || (isEmpty(this.filter) && known.has(p)));
      const typed = paths.map(p => ({ p, list: (sets.get(p) || []).sort(byName), d: known.get(p) }))
        .map(x => ({ ...x, type: x.p ? dataTypeOf(x.d, x.list, this.thermal) : null }))
        .sort((a, b) => (a.p ? 0 : 1) - (b.p ? 0 : 1) || this.created(b.d) - this.created(a.d) || a.p.localeCompare(b.p));
      typed.forEach(x => groups.push({ key: x.p || '~none', title: x.p ? (x.d?.name || x.p.split('/').pop()) : 'Not in a data set', items: x.list,
                                       // counted and described with the images listed under their twins (else a paired set reads "Empty")
                                       dataSet: x.d, sub: this.describe([...x.list, ...(hiddenOfSet.get(x.p) || [])], x.d), type: x.type,
                                       hiddenTwins: hiddenBySet.get(x.p) || 0, zoom: zoomBySet.get(x.p) || 0,
                                       count: x.list.length + (hiddenBySet.get(x.p) || 0) + (zoomBySet.get(x.p) || 0) }));
      // a thermal and a visual data set paired capture by capture are one group: the one whose images the switch lists
      // (with its notes and menu); the other, all its images under their twins, is left out
      const byPath = new Map(groups.map(g => [g.key, g]));
      const folded = new Set(groups.filter(g => g.dataSet?.pairedWith && byPath.has(g.dataSet.pairedWith) && !g.items.length && g.hiddenTwins)
        .map(g => g.key));
      folded.forEach(k => {
        const shown = byPath.get(byPath.get(k).dataSet.pairedWith);
        if (folded.has(shown.key)) { return; }
        shown.paired = true;
        shown.title = shown.title.replace(/\s*·\s*(thermal|visual)( data ?set)?\s*$/i, '');
        // both cameras' counts: "52 thermal + 52 visual · 13 Jul 2023 · DJI ZH20T"
        const other = byPath.get(k), n = (g: Group) => g.count != null ? g.count : g.items.length;
        const [t, v] = shown.type === 'thermal' ? [n(shown), n(other)] : [n(other), n(shown)];
        const z = (shown.zoom || 0) + (other.zoom || 0);
        shown.sub = [`${t} thermal + ${v - z} visual${z ? ` + ${z} zoom` : ''}`, ...(shown.sub || '').split(' · ').slice(1)].join(' · ');
      });
      for (let i = groups.length - 1; i >= 0; i--) { if (folded.has(groups[i].key) && byPath.get(groups[i].dataSet.pairedWith)?.paired) { groups.splice(i, 1); } }
    } else if (this.mode === 'tags') {
      // the asset's tags as a tree (a plant: stations, trackers, tables, modules): each item under the deepest tags it
      // is at (a finding on a module is at its table and station too), each tag counting what is under it; a plant's
      // tags start folded
      const by = findingsByImage(this.findings);
      const tagById = new Map(this.tags.map(t => [t.id, t] as [string, any]));
      const parentOf = (id: string) => { const p = tagById.get(id)?.parentId; return p && tagById.has(p) ? p : null; };
      const direct = new Map<string, any[]>(), under = new Map<string, Set<string>>();
      items.forEach(e => {
        const at = new Set<string>([...(e.tagIds || []), ...(by.get(e.source?.id) || []).flatMap(f => f.assetTagIds || [])].filter(id => tagById.has(id)));
        const above = new Set<string>();
        at.forEach(id => { for (let p = parentOf(id); p; p = parentOf(p)) { above.add(p); } });
        at.forEach(id => { if (!above.has(id)) { direct.set(id, [...(direct.get(id) || []), e]); } });
        [...at, ...above].forEach(id => (under.get(id) || under.set(id, new Set()).get(id)).add(e.id));
      });
      const kids = new Map<string, any[]>();
      this.sortedTags.filter(t => under.has(t.id)).forEach(t => { const k = parentOf(t.id) || ''; kids.set(k, [...(kids.get(k) || []), t]); });
      const walk = (key: string, depth: number, path: string[]) => (kids.get(key) || []).forEach(t => {
        const gk = `tag:${t.id}`;
        if (t.source === 'plant' && !this.seenTagGroups.has(gk)) { this.seenTagGroups.add(gk); this.collapsed.add(gk); }
        groups.push({ key: gk, title: t.name, items: (direct.get(t.id) || []).sort(byName), depth, within: path, count: under.get(t.id).size });
        walk(t.id, depth + 1, [...path, gk]);
      });
      walk('', 0, []);
      const none = items.filter(e => !(e.tagIds || []).length && !(by.get(e.source?.id) || []).some(f => (f.assetTagIds || []).length));
      if (none.length) { groups.push({ key: 'tag:~none', title: 'Not at a tag', items: none.sort(byName) }); }
    } else if (this.mode === 'doubt') {
      groups.push(...doubtGroups(items, this.findings, this.twins, byName));
    } else {
      const days = new Map<string, any[]>();
      items.sort((a, b) => time(a) - time(b) || byName(a, b)).forEach(e => {
        const d = e.capturedAt?.toDate ? e.capturedAt.toDate() : null;
        const key = d ? d.toISOString().slice(0, 10) : '~';
        days.set(key, [...(days.get(key) || []), e]);
      });
      Array.from(days.keys()).sort().forEach(key => groups.push({
        key: `day:${key}`, title: key === '~' ? 'Time not known' : new Date(key + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }),
        items: days.get(key) }));
    }
    this.groups = groups;
    this.openBuildFor();
    // drop selected items that are gone
    const ids = new Set(this.items.map(e => e.id));
    Array.from(this.selection).filter(id => !ids.has(id)).forEach(id => this.selection.delete(id));
    // next / previous follow the list as shown (an item under several tags counts once)
    const seen = new Set<string>(), order: any[] = [];
    groups.forEach(g => g.items.forEach(e => { if (!seen.has(e.id)) { seen.add(e.id); order.push(e); } }));
    this.order = order;
    Promise.resolve().then(() => this.ordered.emit(order));   // after this change detection pass
  }

  private created(d: any): number { return d?.createdAt?.toMillis ? d.createdAt.toMillis() : d?.createdAt?.seconds ? d.createdAt.seconds * 1000 : 0; }

  /** "34 images · 12–14 May 2026 · DJI M3T" */
  private describe(list: any[], d: any): string {
    if (!list.length) { return d ? 'Empty' : ''; }
    const kinds = new Map<string, number>(); list.forEach(e => kinds.set(e.kind, (kinds.get(e.kind) || 0) + 1));
    const what = Array.from(kinds.entries()).map(([k, n]) => `${n} ${(KIND_WORDS[k] || k).toLowerCase().replace(/s$/, n === 1 ? '' : 's')}`).join(', ');
    const days = list.map(e => e.capturedAt?.toDate ? e.capturedAt.toDate() : null).filter(Boolean).sort((a, b) => a - b);
    const fmt = (x: Date) => x.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    const when = days.length ? (fmt(days[0]) === fmt(days[days.length - 1]) ? fmt(days[0]) : `${fmt(days[0])} – ${fmt(days[days.length - 1])}`) : '';
    const devices = Array.from(new Set(list.map(e => e.device?.model ? `${e.device.make || ''} ${e.device.model}`.trim() : '').filter(Boolean)));
    return [what, when, devices.slice(0, 2).join(', ')].filter(Boolean).join(' · ');
  }

  // ---------- selection and actions ----------

  check(e: any, ev: MouseEvent): void {
    const on = !this.selection.has(e.id);
    if (ev.shiftKey && this.lastChecked) {
      const a = this.order.findIndex(x => x.id === this.lastChecked), b = this.order.findIndex(x => x.id === e.id);
      this.order.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => on ? this.selection.add(x.id) : this.selection.delete(x.id));
    } else { on ? this.selection.add(e.id) : this.selection.delete(e.id); }
    this.lastChecked = e.id;
  }

  selectAll(list: any[]): void { list.forEach(e => this.selection.add(e.id)); }

  private get selected(): any[] { return this.items.filter(e => this.selection.has(e.id)); }
  /** The selection with each capture's twin and zoom images: deleting, reviewing or tagging a capture does all its images. */
  private get selectedCaptures(): any[] {
    const ids = new Set(this.selected.map(e => e.id));
    this.selected.forEach(e => { const t = this.twins.get(e.id); if (t) { ids.add(t.id); } this.zoomsOfRow(e).forEach(z => ids.add(z.id)); });
    return this.items.filter(e => ids.has(e.id));
  }

  private act(p: Promise<any>, done: string): void {
    p.then(() => { this.toastr.success('', done); this.selection.clear(); }).catch(e => this.toastr.error('', e?.message || 'Could not do that'));
  }

  bulkTag(tagId: string): void {
    if (!tagId) { return; }
    const n = this.selection.size, name = this.tags.find(t => t.id === tagId)?.name;
    this.act(this.review.tagItems(this.selectedCaptures, tagId), `${n} put at ${name}`);
  }

  bulkReviewed(): void { const n = this.selection.size; this.act(this.review.setItemsReview(this.selectedCaptures, 'reviewed'), `${n} marked reviewed`); }

  async bulkMove(path: string): Promise<void> {
    if (!path) { return; }
    const items = this.selected;
    const to = path === '__new' ? await this.review.addDataSet(this.projectId, `Data set ${new Date().toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`) : path;
    this.act(this.review.moveItems(items, to), `${items.length} moved`);
  }

  bulkDelete(): void {
    const items = this.selectedCaptures;
    const zooms = new Set(this.selected.flatMap(e => this.zoomsOfRow(e).map(z => z.id)).filter(id => !this.selection.has(id))).size;
    const twins = items.length - this.selected.length - zooms;
    const extra = [twins ? `${twins} visual or thermal ${twins === 1 ? 'twin' : 'twins'}` : '', zooms ? `${zooms} zoom ${zooms === 1 ? 'image' : 'images'}` : ''].filter(Boolean).join(' and ');
    this.confirm.open(`Delete ${items.length} ${items.length === 1 ? 'item' : 'items'} from this inspection${extra ? ` (with ${extra})` : ''}?`, { trueButtonTitle: 'Delete', falseButtonTitle: 'Cancel' })
      .afterClosed().subscribe((yes: boolean) => { if (yes) { this.act(this.review.deleteItems(items), `${items.length} deleted`); } });
  }

  // ---------- data sets and uploads ----------

  startEdit(d: any, type: string): void {
    this.editing = { path: d.path, name: d.name || '', note: d.note || '', dataType: type || 'rgb', dataSource: d.dataSource || '', wasSource: d.dataSource || '',
                     conditions: { ...(d.conditions || {}) }, closeUps: d.closeUps === true, wasCloseUps: d.closeUps === true,
                     equipment: (d.equipment || []).map((u: EquipmentUse) => u.id), was: d.equipment || [] };
  }

  /** Where a data set of this asset can come from: its pack's images and video (industry packs P6). */
  get sources(): any[] { return this.org.dataSetSources(this.org.classIdOf(this.assetId)); }
  sourceLabel(d: any): string { return d?.dataSource ? (this.sources.find(s => s.key === d.dataSource)?.label || '') : ''; }
  /** A source sets the type of data; a type that isn't the source's leaves no source. */
  pickSource(k: string): void { const s = this.sources.find(x => x.key === k); if (s?.dataType) { this.editing.dataType = s.dataType; } }
  typePicked(t: string): void { const s = this.sources.find(x => x.key === this.editing.dataSource); if (s && s.dataType !== t) { this.editing.dataSource = ''; } }

  toggleEquipment(id: string, on: boolean): void {
    this.editing.equipment = on ? [...this.editing.equipment.filter((x: string) => x !== id), id] : this.editing.equipment.filter((x: string) => x !== id);
  }

  typeOf(key: string) { return dataType(key); }

  /** The item's icon: video, frame or snapshot, else an image of its data set's kind (none for plain RGB images). */
  itemIcon(e: any, g: Group): { icon: string, label: string, colour: string } {
    if (ITEM_ICONS[e.kind]) { return { ...ITEM_ICONS[e.kind], colour: '#5f6769' }; }
    const t = g.type ? dataType(g.type) : null;
    return t && t.key !== 'rgb' && t.key !== 'video' ? { icon: t.icon, label: `${t.label} image`, colour: t.colour } : null;
  }

  conditionsText(d: any): string {
    const c = d?.conditions || {};
    return this.conditionFields.filter(f => c[f.key] != null && c[f.key] !== '').map(f => f.short(c[f.key])).join(' · ');
  }

  rereadTemperatures(g: Group): void {
    const items = this.items.filter(e => e.folderPath === g.dataSet.path && e.source.collection === 'images');
    const task = this.tasks.start({ title: `Reading temperatures: ${g.title}`, detail: `${items.length} images`, inBrowser: false,
                                    link: ['/dashboard/projects', this.projectId, 'review'], meta: { kind: 'temperatures', projectId: this.projectId } });
    // queued on the server (the work queue): followed through its task
    this.review.readDataSetTemperatures(this.projectId, g.dataSet.path, g.dataSet.conditions || null)
      .then(r => task.follow('work', `work/${r.taskId}`))
      .catch(e => task.fail(e?.message || 'The temperatures could not be read'));
  }

  /** Building a 3D model from a data set's photos (photogrammetry: functions/src/api/reconstructions.ts). */
  buildForm: { path: string, count: number, own: number, preset: string, capture: string, busy: boolean,
                others: { path: string, title: string, count: number, on: boolean }[],
                gcpName?: string, gcpText?: string, gcpTable?: boolean, gcpCrs?: string,
                check?: { key: string, busy: boolean, result?: any, error?: string } } = null;

  /** The photos looked at before a build (a sample): a decent model likely, or better pictures needed. */
  checkPhotos(): void {
    const f = this.buildForm;
    if (!f || f.count < 5) { return; }
    const sets = [f.path, ...f.others.filter(o => o.on).map(o => o.path)], key = sets.join('|');
    if (f.check?.key === key) { return; }
    f.check = { key, busy: true };
    this.backend.platformApi.models.assessBuild(this.projectId, sets.length > 1 ? { dataSets: sets } : { dataSet: f.path })
      .then(r => { if (f.check?.key === key) { f.check = { key, busy: false, result: r }; } })
      .catch(e => { if (f.check?.key === key) { f.check = { key, busy: false, error: e?.message || 'not available' }; } });
  }
  reasonText(r: string): string {
    return ({ 'plain': 'Most photos show plain surfaces, such as white paint or overcast sky, with too little detail to match.',
              'some-plain': 'Many photos show plain surfaces with little detail to match.',
              'little-overlap': 'Neighbouring photos share too little: the model may not form, or break into pieces.',
              'some-overlap': 'Some neighbouring photos share little with each other.' } as any)[r] || r;
  }
  checkDetail(): string {
    const c = this.buildForm?.check?.result;
    return c ? `Looked at ${c.photosLookedAt} of ${c.photos} photos: ${Math.round(c.plainShare * 100)} % plain (fewer than 500 features), `
             + `${Math.round(c.overlapShare * 100)} % of neighbours sharing 100 or more; ${c.features} features and ${c.shared} shared, typically` : '';
  }

  /** A ground control file read in the browser (small: at most 1 MB); the API checks it before the build is queued. */
  pickGcp(file: File | null): void {
    const f = this.buildForm;
    if (!f) { return; }
    if (!file) { Object.assign(f, { gcpName: null, gcpText: null, gcpTable: false, gcpCrs: '' }); return; }
    if (file.size > 1024 * 1024) { this.toastr.error('A ground control file is at most 1 MB', 'Ground control'); return; }
    file.text().then(text => {
      const first = text.split(/\r?\n/).find(l => l.trim() && !l.trim().startsWith('#')) || '';
      Object.assign(f, { gcpName: file.name, gcpText: text, gcpTable: /\.(csv|tsv)$/i.test(file.name) || /[,;\t]/.test(first), gcpCrs: '' });
    });
  }

  startBuild(g: Group): void {
    const own = this.photoCount(g);   // the API takes the JPEG and TIFF ones
    // the inspection's other data sets of photos of the same kind (each upload makes its own): offered to build with it
    const kind = (x: Group) => x.type === 'thermal' ? 'thermal' : 'visual';
    const others = this.groups.filter(x => x.dataSet && x.dataSet.path !== g.dataSet.path && (x.type === 'rgb' || x.type === 'thermal') && kind(x) === kind(g) && this.photoCount(x) > 0)
      .map(x => ({ path: x.dataSet.path, title: x.title, count: this.photoCount(x), on: false }));
    this.buildForm = { path: g.dataSet.path, count: own, own, preset: 'fast', capture: this.plantLayout ? 'nadir' : 'structure', busy: false, others };
    this.checkPhotos();
  }

  get allPicked(): boolean { return !!this.buildForm?.others.length && this.buildForm.others.every(o => o.on); }
  pickAllSets(on: boolean): void { this.buildForm?.others.forEach(o => o.on = on); this.countBuild(); }
  countBuild(): void {
    const f = this.buildForm;
    if (f) { f.count = f.own + f.others.filter(o => o.on).reduce((n, o) => n + o.count, 0); this.checkPhotos(); }
  }

  /** The address's data set: its Build form opened once (when it is listed and can be built), and shown. */
  private openBuildFor(): void {
    if (!this.buildFor || this.buildOpened === this.buildFor) { return; }
    const g = this.groups.find(x => x.dataSet?.path === this.buildFor);
    // the asset's modules may arrive after the list: tried again on each change until it can be built
    if (!g || !this.canBuild(g)) { return; }
    this.buildOpened = this.buildFor;
    this.collapsed.delete(g.key);
    this.startBuild(g);
    setTimeout(() => document.querySelector('[data-part=build-form]')?.scrollIntoView({ block: 'center' }), 300);
  }

  /** A data set's photos (the API takes the JPEG and TIFF ones). */
  photoCount(g: Group): number { return this.items.filter(e => e.folderPath === g.dataSet?.path && e.source?.collection === 'images').length; }

  /** The cube on a data set's row: visual or thermal photos, enough of them, 3D models on for the asset, can edit. */
  canBuild(g: Group): boolean {
    return !!g.dataSet && !this.readOnly && this.model3d && (g.type === 'rgb' || g.type === 'thermal') && this.photoCount(g) >= 5;
  }

  /** A build from this data set asked for here and still going (the top bar's task). */
  isBuilding(path: string): boolean { return this.taskRunning('build-model', path); }

  /** A rough time from the photos and the detail (the bake-off's runs: about 0.5 to 1 minute per photo at Fast on 8 cores). */
  buildEstimate(): string {
    const f = this.buildForm;
    const min = Math.max(3, Math.round(f.count * ({ fast: 0.6, standard: 1.5, high: 4 } as any)[f.preset]));
    return min >= 90 ? `${Math.round(min / 60)} hours` : `${min} minutes`;
  }

  buildModel(g: Group): void {
    const f = this.buildForm;
    f.busy = true;
    const more = f.others.filter(o => o.on).map(o => o.path);
    const task = this.tasks.start({ title: `3D model: ${g.title}${more.length ? ` and ${more.length} more` : ''}`, detail: `${f.count} photos`, inBrowser: false,
                                    link: ['/dashboard/projects', this.projectId, 'review'], meta: { kind: 'build-model', projectId: this.projectId, path: f.path } });
    const groundControl = f.gcpText ? { fileName: f.gcpName, text: f.gcpText, crs: f.gcpCrs || null } : null;
    this.backend.platformApi.models.build(this.projectId, { ...(more.length ? { dataSets: [f.path, ...more] } : { dataSet: f.path }), preset: f.preset, capture: f.capture,
                                                           ...(groundControl ? { groundControl } : {}) })
      .then(r => {
        task.follow('work', `work/${r.taskId}`); this.buildForm = null;
        const g = r.groundControl;
        this.toastr.success(g ? `With ${g.points} ground control points on ${g.photos} photos${g.leftOut ? ` (${g.leftOut} marks on other photos left out)` : ''}` : '', 'The 3D model is being built');
      })
      .catch(e => { task.fail(e?.message || 'The model could not be started'); f.busy = false; this.toastr.error(e?.message || 'Could not start it', '3D model'); });
  }

  /** A scan or placing of the data set asked for, or under way in the background (the work queue). */
  isScanning(path: string): boolean { return this.scanning === path || this.taskRunning('scan', path); }
  isPlacing(path: string): boolean { return this.placing === path || this.taskRunning('placement', path); }
  private taskRunning(kind: string, path: string): boolean {
    return !!this.tasks.find(t => t.meta?.kind === kind && t.meta.path === path);
  }

  /** Scan the data set's thermal images (PV thermography across the set, or each image against its limits). */
  scanDataSet(g: Group): void {
    this.scanning = g.dataSet.path;
    const task = this.tasks.start({ title: `Scanning ${g.title}`, detail: `${g.items.length} images`, inBrowser: false,
                                    link: ['/dashboard/projects', this.projectId, 'review'], meta: { kind: 'scan', projectId: this.projectId, path: g.dataSet.path } });
    task.follow('data-set-scan', g.dataSet.path);      // the server keeps going, and records the result, if the page is left
    this.review.scanDataSet(this.projectId, g.dataSet.path)
      .then((r: any) => r?.queued ? task.follow('work', `work/${r.taskId}`)        // queued (the work queue): followed through its task
               : task.done(`${r.images} images scanned: ${r.found} ${r.found === 1 ? 'finding' : 'findings'} to confirm`))
      .catch(e => stillWorking(e) ? null : task.fail(e?.message || 'The data set could not be scanned'))
      .finally(() => this.scanning = null);
  }

  /** Images placed on the plant layout that have no panels in view. */
  get noPanelCount(): number { return this.items.filter(e => e.panels === 'none').length; }

  /** Select the extra copies of images uploaded more than once (the copy with findings, reviewed, or the first
   *  uploaded is kept), to delete from the bar above the list. */
  findDuplicates(): void {
    this.review.findDuplicates(this.projectId).then(r => {
      const present = new Set(this.items.map(e => e.id));
      const extras = r.groups.flatMap(g => g.extras.map((x: any) => x.id)).filter((id: string) => present.has(id));
      if (!extras.length) { this.toastr.info('', 'No duplicates found in this inspection'); return; }
      this.selection.clear();
      extras.forEach((id: string) => this.selection.add(id));
      this.toastr.success('', `${extras.length} extra ${extras.length === 1 ? 'copy' : 'copies'} of ${r.groups.length} ${r.groups.length === 1 ? 'image' : 'images'} selected: `
                              + 'check them and delete them from the bar above the list (the copy with findings, or the first uploaded, is kept)');
    }).catch(e => this.toastr.error('', e?.message || 'Could not look for duplicates'));
  }

  placedText(p: any): string { return placementText(p.summary); }
  /** Data sets whose details (camera, conditions, placement, notes) are shown in full (clicked open). */
  notesOpen = new Set<string>();
  toggleNotes(key: string): void { if (!this.notesOpen.delete(key)) { this.notesOpen.add(key); } }

  /** The folded details' one line: "DJI Zenmuse H20T · on the layout" (null: nothing to show). */
  summaryOf(g: Group): string | null {
    const d = g.dataSet;
    const cams = [...(d.equipment || []).map((u: any) => u.name), ...this.unregistered(d).map((c: any) => this.cameraName(c))];
    const placed = this.plantLayout && d.placement ? (d.placement.layoutId === this.plantLayout.id ? 'on the layout' : 'placed on an earlier layout') : '';
    const parts = [this.sourceLabel(d), d.closeUps ? 'close-ups of defects' : '', cams.slice(0, 2).join(', '), placed, d.note || g.hiddenTwins || (g.type === 'thermal' && this.conditionsText(d)) ? 'notes' : ''].filter(Boolean);
    if (!parts.length) { return null; }
    const text = parts.join(' · ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  /** Too little overlap for the modules to be judged away from the images' edges (kept in view when folded). */
  lowOverlap(g: Group): { title: string } | null {
    const pl = g.dataSet?.placement;
    const o = this.plantLayout && pl?.layoutId === this.plantLayout.id ? this.overlapOf(pl) : null;
    return o?.low ? o : null;
  }

  /** How much the data set's images overlap (layout_place.py overlap): about 70 % puts every module near the centre of
   *  some image, away from the edges; much less, and modules near the edges are judged there. */
  overlapOf(pl: any): { text: string, low: boolean, title: string } | null {
    const fl = (pl?.flights || []).filter((f: any) => f.overlap?.forward != null);
    if (!fl.length) { return null; }
    const mean = (k: string) => { const v = fl.map((f: any) => f.overlap[k]).filter((x: any) => x != null); return v.length ? v.reduce((a: number, b: number) => a + b, 0) / v.length : null; };
    const fwd = mean('forward'), side = mean('side');
    const low = fwd < 0.5;
    return { text: `overlap ${Math.round(fwd * 100)} % forward${side != null ? ', ' + Math.round(side * 100) + ' % side' : ''}`, low,
             title: low ? 'Too little for every module to be seen near the centre of an image: modules near the edges are judged there, and marked so. Plan about 70 % for this camera.'
                        : 'Enough for every module to be seen near the centre of some image, away from the edges' };
  }

  /** After an upload: temperatures, placing on the plant layout and scanning, on the server (functions/src/pipeline.ts). */
  processDataSet(path: string, name: string, expected = 0, thermal = this.isThermalSet(path)): void {
    const steps = [thermal ? 'temperatures' : null, this.plantLayout ? 'placing on the layout' : null, thermal ? 'scanning' : null].filter(Boolean);
    const task = this.tasks.start({ title: `Preparing ${name}`, detail: steps.join(', '), inBrowser: false,
                                    link: ['/dashboard/projects', this.projectId, 'review'], meta: { kind: 'pipeline', projectId: this.projectId, path } });
    task.follow('data-set-pipeline', path);
    this.review.processDataSet(this.projectId, path, expected)
      .then(r => r?.queued ? null : task.done(pipelineText(r)))       // queued (the work queue): the data set's record says when it's done
      .catch(e => stillWorking(e) ? null : task.fail(e?.message || 'The data set could not be prepared'));
  }

  /** A data set of thermal images (its kind, as the list shows it). */
  isThermalSet(path: string): boolean { return this.groups.find(g => g.dataSet?.path === path)?.type === 'thermal'; }

  /** The register's items in use, to tick on a data set (staff only see the register). */
  get registerItems(): Equipment[] { return this.equipmentService.active; }
  get canKeepRegister(): boolean { return this.org.canEdit; }
  equipmentName(e: Equipment): string { return equipmentName(e); }
  kindIcon(k: string): string { return kindOf(k).icon; }
  useId(_: number, u: { id: string }): string { return u.id; }
  cameraName(c: any): string { return cameraName(c); }
  /** Calibration of what was used, on the inspection's first day. */
  calOf(u: EquipmentUse): string { return calibrationState(u.calibration, this.inspectionDate || undefined); }
  calText(u: EquipmentUse): string { return CALIBRATION_TEXT[this.calOf(u)].toLowerCase(); }
  useTitle(u: EquipmentUse): string {
    return [u.serial ? `Serial ${u.serial}` : '', u.calibration?.due ? `calibration due ${u.calibration.due}` : '',
            u.linkedBy === 'serial' ? 'linked by its serial number' : u.linkedBy === 'model' ? 'linked by its model' : 'linked by hand'].filter(Boolean).join(', ');
  }
  /** Cameras the images name that no linked camera covers. */
  unregistered(d: any): any[] { return (d?.equipment || []).some((u: EquipmentUse) => u.kind === 'camera') ? [] : (d?.cameras || []); }
  /** Start a register entry for a camera found in the images. */
  register(c: any): void {
    this.router.navigate(['/dashboard/admin/equipment'], { queryParams: { kind: 'camera', make: c.make, model: c.model, code: c.model, serial: c.serial || '' } });
  }

  /** The cameras that took a data set's images (from their metadata, recorded on upload: functions/src/cameras.ts). */
  camerasText(d: any): string { return (d?.cameras || []).map((c: any) => cameraName(c)).join(', '); }
  camerasTitle(d: any): string {
    return (d?.cameras || []).map((c: any) => [`${c.make} ${c.model}`, c.serial ? `serial ${c.serial}` : '', c.drone ? `on ${c.drone}` : '',
                                              c.droneSerial ? `drone serial ${c.droneSerial}` : ''].filter(Boolean).join(', ')).join('\n');
  }

  progressText(d: any): string { return progressOf(d); }

  /** The data set's preparation while it isn't done; one that stopped without saying so (a restart) shows as failed. */
  pipelineOf(d: any): any {
    const p = d?.pipeline;
    if (!p || p.status === 'done') { return null; }
    return stalled(d) ? { ...p, status: 'failed', error: 'it stopped before finishing (the platform may have restarted).' } : p;
  }

  /** Place the data set's nadir images on the asset's plant layout (on the server; a background task follows it). */
  placeDataSet(g: Group): void {
    this.placing = g.dataSet.path;
    const task = this.tasks.start({ title: `Placing ${g.title} on the layout`, detail: `${g.items.length} images`, inBrowser: false,
                                    link: ['/dashboard/projects', this.projectId, 'review'], meta: { kind: 'placement', projectId: this.projectId, path: g.dataSet.path } });
    task.follow('data-set-placement', g.dataSet.path);
    this.review.placeDataSet(this.projectId, g.dataSet.path)
      .then((r: any) => r?.queued ? task.follow('work', `work/${r.taskId}`) : task.done(placementText(r.summary)))
      .catch(e => stillWorking(e) ? null : task.fail(e?.message || 'The images could not be placed'))
      .finally(() => this.placing = null);
  }

  saveEdit(): void {
    const e = this.editing;
    const conditions: any = {};
    Object.keys(e.conditions || {}).forEach(k => { const v = e.conditions[k]; if (v !== '' && v !== null && v !== undefined && !isNaN(Number(v))) { conditions[k] = Number(v); } });
    const same = JSON.stringify([...e.equipment].sort()) === JSON.stringify(e.was.map((u: EquipmentUse) => u.id).sort());
    const source = (e.dataSource || '') !== (e.wasSource || '') ? { dataSource: e.dataSource || null } : {};
    const closeUps = e.dataType !== 'thermal' && !!e.closeUps !== !!e.wasCloseUps ? { closeUps: !!e.closeUps } : {};
    this.review.updateDataSet(e.path, { name: e.name.trim(), note: e.note.trim(), dataType: e.dataType, ...source, ...closeUps, ...(e.dataType === 'thermal' ? { conditions } : {}),
                                       ...(same ? {} : { equipment: [...e.equipment] }) })
      .then(() => this.editing = null)
      .catch(err => this.toastr.error('', err?.message || 'Could not save'));
  }

  deleteDataSet(g: Group): void {
    this.confirm.open(`Delete the data set "${g.title}" and its ${g.items.length} ${g.items.length === 1 ? 'item' : 'items'}?`, { trueButtonTitle: 'Delete', falseButtonTitle: 'Cancel' })
      .afterClosed().subscribe((yes: boolean) => {
        if (yes) { this.act(this.review.deleteDataSet(g.dataSet.path), `${g.title} deleted`); }
      });
  }

  chooseFiles(into: string | null): void {
    this.uploadInto = into;
    (document.querySelector('app-review-navigator input[type=file]') as HTMLInputElement)?.click();
  }

  drop(ev: DragEvent): void {
    ev.preventDefault();
    if (!this.readOnly && ev.dataTransfer?.files?.length) { this.uploadInto = null; this.upload(ev.dataTransfer.files); }
  }

  /** Upload into the chosen data set, or a new one named after the upload (rename it afterwards). */
  /** The files to send, after checking which are in the inspection already (fingerprints: functions/src/uploads.ts),
   *  each with the name it is stored under; null when the person cancels. */
  private async checkFiles(files: File[]): Promise<{ files: File[], names: Map<File, { fingerprint: string, name: string }> } | null> {
    const names = new Map<File, { fingerprint: string, name: string }>();
    const check = files.length > 50 ? this.tasks.start({ title: `Checking ${files.length} files`, detail: '0 of ' + files.length, progress: 0,
                                                         meta: { kind: 'upload-check', projectId: this.projectId } }) : null;
    const fps = await fingerprints(files, n => check?.update({ detail: `${n} of ${files.length}`, progress: Math.round(100 * n / files.length) }));
    const first = new Map<string, File>();
    files.forEach((f, i) => { if (!first.has(fps[i])) { first.set(fps[i], f); names.set(f, { fingerprint: fps[i], name: fps[i] }); } });
    const unique = Array.from(first.values());
    let r: any = { here: [], elsewhere: [] };
    try { r = await this.review.checkUploads(this.projectId, Array.from(first.keys())); }
    catch { /* not checked: the files are still named after their fingerprints, so the inspection gets no duplicates */ }
    const here = new Map<string, string>(r.here.map((h: any) => [h.fingerprint, h.dataSet]));
    const fresh = unique.filter(f => !here.has(names.get(f).fingerprint));
    check?.done(`${fresh.length} new, ${unique.length - fresh.length} here already`);
    if (!here.size && unique.length === files.length && !r.elsewhere.length) { return { files: unique, names }; }
    const count = (vals: string[]) => Array.from(vals.reduce((m, v) => m.set(v, (m.get(v) || 0) + 1), new Map<string, number>()).entries());
    const data: UploadCheck = { total: files.length, repeats: files.length - unique.length, fresh: fresh.length,
                                here: count(Array.from(here.values())).map(([dataSet, n]) => ({ dataSet, count: n })),
                                elsewhere: count(r.elsewhere.map((e: any) => e.inspection)).map(([inspection, n]) => ({ inspection, count: n })) };
    const choice = await this.dialog.open(UploadCheckDialogComponent, { data, width: '520px' }).afterClosed().toPromise();
    if (!choice) { return null; }
    if (choice === 'new') { return { files: fresh, names }; }
    // all anyway: the files already here are added as copies under names of their own
    unique.filter(f => here.has(names.get(f).fingerprint)).forEach(f => names.set(f, { ...names.get(f), name: `${names.get(f).fingerprint}-${uuidv4().slice(0, 8)}` }));
    return { files: unique, names };
  }

  /**
   * An upload's files in the data sets they go into: one per camera when the images come from more than one (a
   * dual-camera flight folder dropped whole: thermal and visual, paired by capture), zoom images with the visual ones
   * (shown from their capture's wide image). Into a chosen data set: the camera of its kind goes there, any other into
   * a new one beside it.
   * null: cancelled.
   */
  private async sortUpload(files: File[], newName: string): Promise<{ type: string | null, files: File[], into: string | null, name: string }[] | null> {
    const chosen = this.uploadInto ? this.groups.find(g => g.dataSet?.path === this.uploadInto) : null;
    const s = await sortByCamera(files);
    const named = files.some(f => cameraOfName(f.name));
    const visual = [...s.visual, ...s.zoom];
    const parts = [{ type: 'thermal', files: s.thermal }, { type: 'rgb', files: [...visual, ...s.videos] }].filter(p => p.files.length);
    if (parts.length < 2) {
      // one camera: typed by it when the names or sizes say so; else (a visual-looking image in a thermal inspection,
      // perhaps a camera not known by size) as the inspection is, as before
      const type = s.thermal.length ? 'thermal' : named && visual.length ? 'rgb' : null;
      return [{ type, files: parts[0]?.files || [], into: this.uploadInto, name: chosen?.title || newName }];
    }
    const label: Record<string, string> = { thermal: 'Thermal', rgb: 'Visual' };
    const out = parts.map(p => {
      const into = chosen && (chosen.type === p.type || (parts.length === 1)) ? this.uploadInto : null;
      return { ...p, into, name: into ? chosen.title : `${chosen ? chosen.title : newName} · ${label[p.type]}` };
    });
    const choice = await this.dialog.open(UploadSortDialogComponent, { width: '520px', data: {
      groups: out.map(p => ({ label: p.type === 'thermal' ? 'thermal' : 'visual', count: p.files.length, into: p.name })), zoom: s.zoom.length } as UploadSort })
      .afterClosed().toPromise();
    return choice ? out : null;
  }

  async upload(list: FileList | File[], retryInto: string = null): Promise<void> {
    let files = Array.from(list || []).filter(f => /^(image|video)\//.test(f.type || ''));
    if (!files.length || this.uploading) { return; }
    this.uploading = true;
    const newName = `Upload ${new Date().toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
    let parts: { type: string | null, files: File[], into: string | null, name: string }[];
    if (retryInto) {
      parts = [{ type: null, files, into: retryInto, name: this.groups.find(g => g.dataSet?.path === retryInto)?.title || 'the data set' }];
    } else {
      try { parts = await this.sortUpload(files, newName); }
      catch (e) { console.warn('Files not sorted by camera:', e); parts = [{ type: null, files, into: this.uploadInto, name: newName }]; }
      if (!parts) { this.uploading = false; return; }
      files = [].concat(...parts.map(p => p.files));
    }
    let names: Map<File, { fingerprint: string, name: string }>;
    try {
      const checked = await this.checkFiles(files);
      if (!checked || !checked.files.length) {
        if (checked) { this.toastr.info('', 'Nothing new to upload: these files are in the inspection already'); }
        this.uploading = false;
        return;
      }
      const keep = new Set(checked.files);
      parts = parts.map(p => ({ ...p, files: p.files.filter(f => keep.has(f)) })).filter(p => p.files.length);
      files = checked.files; names = checked.names;
    } catch (e) { console.warn("Files not checked for duplicates:", e); names = undefined; }       // fingerprinting failed (an old browser): upload as before
    this.upTotal = files.length; this.upDone = 0; this.upFailed = 0; this.failedFiles = []; this.failedInto.clear();
    const n = files.length, words = n === 1 ? 'file' : 'files';
    const setName = parts.length === 1 ? (parts[0].into ? (this.groups.find(g => g.dataSet?.path === parts[0].into)?.title || 'the data set') : parts[0].name)
      : parts.map(p => p.name).join(' and ');
    const task = this.tasks.start({ title: `Uploading ${n} ${words} to ${setName}`, detail: `0 of ${n}`, progress: 0,
                                    link: ['/dashboard/projects', this.projectId, 'review'], meta: { kind: 'upload', projectId: this.projectId } });
    // one upload at a time for a person (another tab's or page's upload first)
    const endTurn = await this.tasks.uploadTurn(task);
    task.update({ detail: `0 of ${n}`, progress: 0 });
    try {
      for (const p of parts) {
        p.into = p.into || await this.review.addDataSet(this.projectId, p.name, { dataType: p.type || dataTypeForFiles(p.files, this.thermal, this.scans) });
      }
      const [th, vi] = [parts.find(p => p.type === 'thermal'), parts.find(p => p.type === 'rgb')];
      if (th && vi) {                  // the twins' data sets know each other (Review shows a capture's images together)
        await this.review.pairDataSets(th.into, vi.into).catch(e => console.warn('Data sets not paired:', e));
      }
      const methods = parts.map(p => p.type === 'thermal' ? 'thermal' : p.type === 'rgb' ? 'visual' : null).filter(Boolean);
      if (methods.length) { this.review.addMethods(this.projectId, methods).catch(e => console.warn('Methods not recorded:', e)); }
      let before = { done: 0, failed: 0 };
      // the visual images first, and each data set prepared once all are sent: a dual camera's thermal images are
      // placed from their visual twins (functions/src/pipeline.ts)
      parts.sort((a, b) => Number(a.type === 'thermal') - Number(b.type === 'thermal'));
      const prepare: { into: string, name: string, done: number, thermal: boolean }[] = [];
      for (const p of parts) {
        const r = await this.review.upload(p.files, p.into, this.projectId, this.assetId, (d, f) => {
          this.upDone = before.done + d; this.upFailed = before.failed + f;
          const all = this.upDone + this.upFailed;
          task.update({ detail: `${all} of ${n}${this.upFailed ? ` (${this.upFailed} failed)` : ''}`, progress: Math.round(100 * all / n) });
        }, names);
        r.failedFiles.forEach(f => this.failedInto.set(f, p.into));
        this.failedFiles.push(...r.failedFiles);
        before = { done: before.done + r.done, failed: before.failed + r.failed };
        const thermal = p.type ? p.type === 'thermal' : this.thermal;
        if (r.done && (thermal || this.plantLayout)) { prepare.push({ into: p.into, name: p.name, done: r.done, thermal }); }
      }
      prepare.forEach(x => this.processDataSet(x.into, x.name, x.done, x.thermal));
      if (before.failed) { task.fail(`${before.done} uploaded, ${before.failed} not: retry them from the data set list`); }
      else { task.done(`${before.done} uploaded to ${setName}; they appear as they are processed`); }
    } catch (e) { task.fail(e?.message || 'Upload failed'); }
    endTurn();
    this.uploading = false;
  }

  get failedNames(): string {
    const names = this.failedFiles.map(f => f.name);
    return names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
  }

  /** Send the files that failed again, each into the data set it was going to. */
  async retryFailed(): Promise<void> {
    const by = new Map<string, File[]>();
    this.failedFiles.forEach(f => by.set(this.failedInto.get(f), [...(by.get(this.failedInto.get(f)) || []), f]));
    for (const [into, files] of Array.from(by.entries())) { await this.upload(files, into); }
  }
}
