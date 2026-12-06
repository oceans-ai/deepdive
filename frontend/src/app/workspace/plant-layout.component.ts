import { finalize } from 'rxjs/operators';
import { Component, Input, OnChanges, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { Subject, Subscription } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { stillWorking, TasksService } from '../services/tasks.service';
import { LocationPicker } from '../shared/location-picker';
import { PlantLayoutFile } from '../models/plant-layout';

const STATUS_TEXT: Record<string, string> = { uploading: 'Uploading the drawing…', uploaded: 'Reading the drawing…', queued: 'Waiting to read the drawing…', analysing: 'Reading the drawing…' };

/**
 * An asset's PV plant layout (functions/src/layouts.ts, services/plant-layout): uploading the DXF, checking what was
 * found (module size, rows and stations, labels in the drawing, naming, where it is) and confirming it; then the
 * plan with every module named.
 */
@Component({
    selector: 'app-plant-layout',
    template: `
    <div class="pl">
      <!-- nothing yet, or replacing: upload -->
      @if ((!current && !pending) || replacing) {
        <section class="card upload">
          <h2>Plant layout</h2>
          <p>Upload the plant's layout as a <b>DXF</b> drawing (export it from your CAD tool; DWG files aren't read yet), or as a map file: <b>KMZ</b> or <b>KML</b> (Google Earth, GIS), or a <b>zipped shapefile</b> (the .shp with its .dbf, .shx and .prj).</p>
          <ul>
            <li><b>Modules</b>: we find the module outlines and group them into rows (trackers or rows of tables) and stations.</li>
            <li><b>Names</b>: every module gets an ID from its position, e.g. <code>PDT2-T146-M01</code> (station, row, module). If the drawing labels
          rows or modules (block attributes, or text beside the rows) you can use those instead.</li>
          <li><b>Where it is</b>: we work it out from the drawing's coordinates and your inspection images' GPS. A drawing in local coordinates
        is placed with two or more control points; a map file (KMZ, KML, shapefile) is placed exactly.</li>
        <li>You check everything before it's used. Findings are then filed against module IDs.</li>
      </ul>
      @if (canEdit) {
        <div class="row">
          <label class="file-btn" [class.disabled]="uploading != null">
            <input type="file" accept=".dxf,.kmz,.kml,.zip" (change)="upload($any($event.target).files[0]); $any($event.target).value = ''" [disabled]="uploading != null">
            <mat-icon>upload_file</mat-icon> Choose a DXF, KMZ, KML or zipped shapefile
          </label>
          @if (replacing) {
            <button mat-button (click)="replacing = false">Cancel</button>
          }
          @if (uploading != null) {
            <span class="muted">Uploading {{ uploading }} %</span>
          }
        </div>
      }
      @if (!canEdit) {
        <p class="muted">Only people who can edit this asset can upload its layout.</p>
      }
    </section>
    }
    
    <!-- an import in progress -->
    @if (pending && !replacing) {
      <section class="card">
        <div class="head">
          <h2>{{ pending.layoutPath ? 'Change the layout' : pending.status === 'review' ? 'Check the layout' : 'Plant layout' }}</h2>
          <span class="muted">{{ pending.fileName }}@if (pending.layoutPath) {
            · version {{ pending.version }} stays in use until you confirm
          }</span>
        </div>
        @if (STATUS[pending.status]) {
          <p class="busy"><mat-spinner diameter="18"></mat-spinner> {{ STATUS[pending.status] }}
          <span class="muted">A large drawing can take a minute.</span></p>
        }
        @if (pending.status === 'failed') {
          <div class="error">
            <mat-icon>error_outline</mat-icon> <span>{{ pending.error || 'The drawing could not be read' }}</span>
            @if (canEdit && pending.layoutPath) {
              <button mat-button (click)="discard()">Back to version {{ pending.version }}</button>
            }
            @if (canEdit && pending.source?.path) {
              <button mat-button (click)="apply()">Try again</button>
            }
            @if (canEdit) {
              <button mat-button (click)="replacing = true">Upload another file</button>
            }
          </div>
        }
        @if (pending.status === 'review' && a) {
          <div class="review">
            <div class="plan">
              @if (canEdit) {
                <div class="plan-tools">
                  <span class="seg">
                    <button type="button" [class.on]="planTool === 'move'" (click)="planTool = 'move'"><mat-icon>pan_tool</mat-icon> Move</button>
                    <button type="button" [class.on]="planTool === 'select'" (click)="planTool = 'select'"><mat-icon>highlight_alt</mat-icon> Select</button>
                  </span>
                  @if (planTool === 'select') {
                    <span class="muted">Drag a box over modules, or click one, to rename or renumber them.</span>
                  }
                </div>
              }
              <app-plant-plan [file]="draft" [showFootprints]="showFootprints" [picking]="!!pickFor" [points]="pointMarks" (picked)="picked($event)"
              [selecting]="planTool === 'select' && !pickFor" [selection]="selection" (selectedModules)="selection = $event"></app-plant-plan>
              @if (selection.length && canEdit) {
                <div class="selpanel">
                  <div class="selhead"><b>{{ selection.length | number }} {{ selection.length === 1 ? 'module' : 'modules' }} in {{ selRows().length }}
                  {{ selRows().length === 1 ? 'row' : 'rows' }} selected</b>@if (selection.length === 1) {
                  <span class="muted"> ({{ draft.modules[selection[0]][0] }})</span>
                }
                <button type="button" class="link" (click)="selection = []">Clear</button></div>
                <div class="act">Renumber {{ selRows().length === 1 ? 'this row' : 'these rows, in their current order,' }} from
                  <input type="number" [(ngModel)]="renumberFrom" aria-label="First row number"> <button mat-stroked-button (click)="addRenumber()">Renumber</button></div>
                  @if (selRows().length === 1) {
                    <div class="act">Name this row <input [(ngModel)]="rowName" [placeholder]="draft.rows[selRows()[0]][0]" aria-label="Row name">
                      <button mat-stroked-button (click)="addRowId()" [disabled]="!rowName.trim()">Name</button></div>
                    }
                    @if (selection.length > 1) {
                      <div class="act">Make {{ selRows().length > 1 ? 'a string in each row' : 'these a string' }}
                        <button mat-stroked-button (click)="addString()">Make a string</button></div>
                      }
                      @if (selection.length === 1) {
                        <div class="act">Name this module <input [(ngModel)]="moduleName" [placeholder]="draft.modules[selection[0]][0]" aria-label="Module name">
                          <label class="check"><input type="checkbox" [(ngModel)]="carryOn"> carry on along its row</label>
                          <button mat-stroked-button (click)="addModuleId()" [disabled]="!moduleName.trim()">Name</button></div>
                        }
                      </div>
                    }
                    <label class="check"><input type="checkbox" [(ngModel)]="showFootprints"> Show image footprints</label>
                    @if (pickFor) {
                      <p class="hint">Click the plan where control point {{ pickFor }} is.</p>
                    }
                  </div>
                  <div class="side">
                    <p class="totals"><b>{{ a.summary.modules | number }}</b> modules · <b>{{ a.summary.rows | number }}</b> rows
                    @if (a.summary.stations) {
                      · <b>{{ a.summary.stations }}</b> stations
                    }</p>
                    @for (w of a.warnings; track w) {
                      <div class="warn"><mat-icon>warning</mat-icon> {{ w }}</div>
                    }
                    <h3>Modules</h3>
                    <p class="muted">Units: {{ a.units.name }} ({{ a.units.inferred ? 'worked out from the module size' : 'from the drawing' }}).
                    Rectangles found, by size:</p>
                    @for (z of a.sizes; track z; let i = $index) {
                      <label class="opt">
                        <input type="radio" name="size" [value]="i" [(ngModel)]="s.size" [disabled]="!canEdit">
                        <span><b>{{ z.long | number:'1.2-3' }} × {{ z.short | number:'1.2-3' }} m</b> · {{ z.count | number }}{{ z.moduleLike ? '' : ' (not a usual module size)' }}
                        <span class="muted">on {{ layerText(z) }}</span></span>
                      </label>
                    }
                    <h3>Rows and stations</h3>
                    @if (a.summary.gaps?.length) {
                      <p class="muted">Gaps between tables in a line: {{ gapsText() }}.
                        @if (a.summary.rowsFollowBlocks) {
                          Rows follow the drawing&rsquo;s blocks.
                        }</p>
                      }
                      <div class="inline">
                        <label class="field">One row if the gap is under
                          <input type="number" step="0.05" name="rowGap" [(ngModel)]="s.rowGap" [placeholder]="a.summary.rowGap" [disabled]="!canEdit"> m</label>
                          <label class="field">One table if under
                            <input type="number" step="0.05" name="tableGap" [(ngModel)]="s.tableGap" [disabled]="!canEdit"> m</label>
                          </div>
                          <p class="muted">Modules per row: @for (k of perRow(); track k) {
                            <span class="chip">{{ k.n }} × {{ k.count }}</span>
                          }</p>
                          <label class="opt"><input type="radio" name="st" value="auto" [(ngModel)]="s.stations" [disabled]="!canEdit">
                            <span>Stations from the module layers{{ a.summary.stationsFrom === 'layer' ? ': ' + stationNames() : ' (none found)' }}</span></label>
                            <label class="opt"><input type="radio" name="st" value="none" [(ngModel)]="s.stations" [disabled]="!canEdit"><span>No stations</span></label>
                            <h3>Labels in the drawing</h3>
                            @if (!a.labels.rowsLabelled && a.labels.modulesLabelled < 0.8 * a.summary.modules) {
                              <p class="muted">No labels for rows or modules: they are named by position.</p>
                            }
                            @if (a.labels.rowsLabelled) {
                              <label class="opt">
                                <input type="checkbox" [(ngModel)]="s.labels.rows" [disabled]="!canEdit || !rowLabelsUsable()">
                                <span>Name rows from the drawing's labels: {{ a.labels.rowsLabelled }} of {{ a.summary.rows }} rows have one
                                  ({{ a.labels.rowsFrom }}{{ a.labels.rowsUnique ? '' : ', with repeats' }}){{ a.labels.samples?.length ? ', e.g. ' + a.labels.samples.slice(0, 3).join(', ') : '' }}
                                  @if (!rowLabelsUsable()) {
                                    <span class="muted">— too few to use</span>
                                  }</span></label>
                                }
                                @if (a.labels.modulesLabelled >= 0.8 * a.summary.modules) {
                                  <label class="opt">
                                    <input type="checkbox" [(ngModel)]="s.labels.modules" [disabled]="!canEdit || !a.labels.modulesUnique">
                                    <span>Use module labels: {{ a.labels.modulesLabelled }} modules have one@if (!a.labels.modulesUnique) {
                                      (with repeats, so they can&rsquo;t be used)
                                    }</span></label>
                                  }
                                  @if (a.labels.stationLabels?.length) {
                                    <p class="muted">Station labels seen: {{ a.labels.stationLabels.join(', ') }}.</p>
                                  }
                                  <h3>Names</h3>
                                  <label class="field wide">Pattern <input name="pattern" [(ngModel)]="s.pattern" [placeholder]="a.summary.pattern" [disabled]="!canEdit"></label>
                                  <p class="muted">{{ '{station}' }}, {{ '{row:03}' }} (row number, 3 digits), {{ '{string}' }}, {{ '{smodule:02}' }} (module within its string),
                                    {{ '{module:02}' }} (module within its row). For strings: <code>{{ '{station}-T{row:03}-S{string}-M{smodule:02}' }}</code></p>
                                    <p class="muted">For example: @for (id of a.summary.sample; track id) {
                                      <code>{{ id }}</code>
                                    }</p>
                                    <div class="numbering">
                                      <label class="field">Rows
                                        <select [(ngModel)]="s.numbering.ew" [disabled]="!canEdit" aria-label="Rows east-west"><option value="w-e">west → east</option><option value="e-w">east → west</option></select>
                                        <select [(ngModel)]="s.numbering.ns" [disabled]="!canEdit" aria-label="Rows north-south"><option value="n-s">north → south</option><option value="s-n">south → north</option></select></label>
                                        <label class="check"><input type="checkbox" [(ngModel)]="s.numbering.snake" [disabled]="!canEdit"> snake (turn back at each column)</label>
                                        <label class="field">Numbering
                                          <select [(ngModel)]="s.numbering.scope" [disabled]="!canEdit" aria-label="Numbering scope"><option value="station">starts again in each station</option>
                                          <option value="plant">carries on through the plant</option></select></label>
                                          <label class="field">First row <input type="number" [(ngModel)]="s.numbering.rowStart" [disabled]="!canEdit"></label>
                                          <label class="field">Modules from
                                            <select [(ngModel)]="s.numbering.moduleFrom" [disabled]="!canEdit" aria-label="Modules from"><option value="start">the north (west) end</option>
                                            <option value="end">the south (east) end</option></select>
                                            first <input type="number" [(ngModel)]="s.numbering.moduleStart" [disabled]="!canEdit"></label>
                                            <label class="field">Strings of <input type="number" min="0" [(ngModel)]="s.strings.size" placeholder="—" [disabled]="!canEdit"> modules along each row</label>
                                          </div>
                                          @if (a.summary.strings) {
                                            <p class="muted">{{ a.summary.strings | number }} strings.</p>
                                          }
                                          <p class="muted">Rows running north–south are numbered column by column; rows running east–west line by line.</p>
                                          <h3>Changes by hand</h3>
                                          @if (!s.edits.length) {
                                            <p class="muted">None. Use Select on the plan to rename or renumber rows, name a module, or draw a string;
                                            or import IDs from a list.</p>
                                          }
                                          @for (e of s.edits; track e; let i = $index) {
                                            <div class="edit">
                                              <span>{{ describe(e) }}@if (editMissing(i)) {
                                                <span class="warn-text"> · {{ editMissing(i) }} not found in this layout</span>
                                              }</span>
                                              @if (canEdit) {
                                                <button type="button" class="link" (click)="removeEdit(i)" [attr.aria-label]="'Remove: ' + describe(e)">Remove</button>
                                              }
                                            </div>
                                          }
                                          @if (canEdit) {
                                            <div class="import">
                                              <label class="link file">Import IDs from a CSV file
                                                <input type="file" accept=".csv,.txt,text/csv" (change)="importCsv($any($event.target).files[0]); $any($event.target).value = ''"></label>
                                                <span class="muted">Columns <code>x, y, id</code> (drawing coordinates) or <code>current_id, new_id</code>.</span>
                                              </div>
                                            }
                                            @if (importReport) {
                                              <p class="muted">{{ importReport }}</p>
                                            }
                                            <h3>Where it is</h3>
                                            @if (placedText()) {
                                              <p [class.ok]="placedOk()">{{ placedText() }}</p>
                                            }
                                            @if (!a.crs.reference) {
                                              <p class="muted">There are no inspection images with GPS for this asset yet, and it has no position:
                                              choose the coordinate system or place the drawing with control points.</p>
                                            }
                                            @for (c of a.crs.candidates; track c) {
                                              <label class="opt">
                                                <input type="radio" name="geo" [value]="c.crs" [(ngModel)]="geoChoice" [disabled]="!canEdit">
                                                <span>{{ c.name }} ({{ c.crs }}){{ c.distanceM != null ? ' · ' + distText(c.distanceM) + ' from your images' : '' }}@if (c.hint) {
                                                  · named in the drawing&rsquo;s layers
                                                }</span></label>
                                              }
                                              <label class="opt"><input type="radio" name="geo" value="code" [(ngModel)]="geoChoice" [disabled]="!canEdit">
                                                <span>Another coordinate system: <input class="code" [(ngModel)]="geoCode" placeholder="EPSG:32631" [disabled]="geoChoice !== 'code'"></span></label>
                                                <label class="opt"><input type="radio" name="geo" value="points" [(ngModel)]="geoChoice" [disabled]="!canEdit">
                                                  <span>Local coordinates: place it with control points</span></label>
                                                  @if (geoChoice === 'points') {
                                                    <div class="points">
                                                      @for (p of points; track p; let i = $index) {
                                                        <div class="pt">
                                                          <button mat-stroked-button type="button" (click)="pickFor = i + 1">{{ p.x != null ? 'Point ' + (i + 1) + ' ✓' : 'Pick point ' + (i + 1) }}</button>
                                                          <input type="number" step="any" [(ngModel)]="p.lat" placeholder="Latitude" [attr.aria-label]="'Point ' + (i + 1) + ' latitude'">
                                                          <input type="number" step="any" [(ngModel)]="p.lon" placeholder="Longitude" [attr.aria-label]="'Point ' + (i + 1) + ' longitude'">
                                                          <button mat-icon-button type="button" (click)="pickOnMap(p, i)" [disabled]="!canEdit" [attr.aria-label]="'Point ' + (i + 1) + ' on the map'"
                                                            title="Its latitude and longitude from the map: search an address or click the spot" data-act="point-on-map"><mat-icon>map</mat-icon></button>
                                                          @if (points.length > 2) {
                                                            <button mat-icon-button (click)="points.splice(i, 1)" aria-label="Remove the point"><mat-icon>close</mat-icon></button>
                                                          }
                                                        </div>
                                                      }
                                                      <button mat-button (click)="points.push({ x: null, y: null, lat: null, lon: null })">Add a point</button>
                                                      @if (a.crs.geo?.kind === 'points') {
                                                        <p class="muted">Fitted: scale {{ a.crs.geo.scale }}, rotation {{ a.crs.geo.rotation }}°{{ a.crs.geo.residual != null ? ', points agree to ' + a.crs.geo.residual + ' m' : '' }}.</p>
                                                      }
                                                    </div>
                                                  }
                                                  @if (canEdit) {
                                                    <div class="actions">
                                                      @if (error) {
                                                        <span class="error-text">{{ error }}</span>
                                                      }
                                                      <button mat-stroked-button (click)="apply()" [disabled]="busy">Apply changes</button>
                                                      @if (pending.layoutPath) {
                                                        <button mat-button (click)="discard()" [disabled]="busy">Discard changes</button>
                                                      }
                                                      <button mat-flat-button color="primary" (click)="confirm()" [disabled]="busy || dirty() || !a.crs.geo"
                                                        [title]="!a.crs.geo ? 'Say where the drawing is first' : dirty() ? 'Apply your changes first' : ''">
                                                      {{ pending.layoutPath ? 'Confirm as version ' + ((pending.version || 0) + 1) : 'Confirm layout' }}</button>
                                                    </div>
                                                  }
                                                  @if (canEdit && current) {
                                                    <p class="muted">Version {{ current.version }} stays in use until you confirm; findings keep the IDs they were filed with.</p>
                                                  }
                                                </div>
                                              </div>
                                            }
                                          </section>
                                        }
    
                                        <!-- the confirmed layout -->
                                        @if (current && !pending && !replacing) {
                                          <section class="card">
                                            <div class="head">
                                              <h2>Plant layout</h2>
                                              <span class="muted">{{ $safeNavigationMigration(current.current?.modules) | number }} modules · {{ $safeNavigationMigration(current.current?.rows) | number }} rows
                                                @if (current.current?.stations) {
                                                  · {{ current.current.stations }} stations
                                                }
                                              · {{ geoText($safeNavigationMigration(current.current?.geo)) }} · version {{ current.version }}{{ current.confirmedByName ? ', confirmed by ' + current.confirmedByName : '' }}</span>
                                              <span class="spacer"></span>
                                              <label class="check"><input type="checkbox" [(ngModel)]="showFootprints"> Image footprints</label>
                                              @if (canEdit) {
                                                <button mat-stroked-button (click)="changeNames()" [disabled]="busy"><mat-icon>edit</mat-icon> Change names</button>
                                              }
                                              @if (canEdit) {
                                                <button mat-stroked-button (click)="replacing = true"><mat-icon>upload_file</mat-icon> Replace</button>
                                              }
                                            </div>
                                            <div class="plan big"><app-plant-plan [file]="layout" [showFootprints]="showFootprints" [selected]="selected" (picked)="selected = $event.module"></app-plant-plan></div>
                                            @if (selected >= 0 && layout?.modules[selected]; as m) {
                                              <p class="sel">
                                                <b>{{ m[0] }}</b> · {{ layout.stations[layout.rows[m[1]][1]]?.name || '' }} row {{ layout.rows[m[1]][2] }} ({{ layout.rows[m[1]][0] }}) · module {{ m[2] }}
                                              </p>
                                            }
                                          </section>
                                        }
                                        @if (current && !pending && !replacing) {
                                          <app-plant-naming [layout]="current" [canEdit]="canEdit"
                                          [example]="firstTable"></app-plant-naming>
                                        }
                                      </div>`,
    styles: [`
    .pl { padding: 12px 24px 24px; font-family: var(--dd-font); }
    .card { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 8px; padding: 16px 20px; margin-bottom: 12px; }
    h2 { font-size: 1rem; font-weight: 600; margin: 0 0 6px; } h3 { font-size: 0.74rem; text-transform: uppercase; color: var(--dd-ink-2); font-weight: 700; margin: 16px 0 4px; }
    .upload ul { font-size: 0.86rem; color: var(--dd-ink); padding-left: 18px; } .upload li { margin-bottom: 4px; } .upload p { font-size: 0.88rem; }
    code { background: var(--dd-bg); padding: 1px 5px; border-radius: 4px; font-size: 0.8rem; margin-right: 4px; }
    .row, .head, .inline, .actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .head h2 { margin: 0; } .spacer { flex: 1; }
    .file-btn { display: inline-flex; align-items: center; gap: 6px; background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); padding: 8px 18px; cursor: pointer; font-size: 0.88rem; }
    .file-btn.disabled { opacity: 0.6; cursor: default; } .file-btn input { display: none; }
    .muted { color: var(--dd-ink-2); font-size: 0.8rem; } .hint { color: var(--dd-primary); font-size: 0.8rem; margin: 4px 0; }
    .busy { display: flex; align-items: center; gap: 8px; font-size: 0.88rem; }
    .error { display: flex; align-items: center; gap: 8px; color: var(--dd-critical); font-size: 0.86rem; flex-wrap: wrap; } .error-text { color: var(--dd-critical); font-size: 0.8rem; margin-right: auto; }
    .review { display: grid; grid-template-columns: minmax(0, 1fr) 400px; gap: 16px; margin-top: 10px; }
    @media (max-width: 1100px) { .review { grid-template-columns: 1fr; } }
    .plan { height: 560px; display: flex; flex-direction: column; gap: 4px; } .plan app-plant-plan { flex: 1; min-height: 0; }
    .plan.big { height: calc(100vh - 300px); min-height: 420px; margin-top: 10px; }
    .side { font-size: 0.84rem; max-height: 640px; overflow: auto; padding-right: 4px; }
    .totals { font-size: 0.95rem; margin: 0 0 6px; }
    .warn { display: flex; gap: 6px; align-items: flex-start; background: var(--dd-watch-soft); color: var(--dd-watch); border-radius: 4px; padding: 5px 8px; margin-bottom: 4px; font-size: 0.8rem; }
    .warn mat-icon { font-size: 16px; width: 16px; height: 16px; color: var(--dd-watch); flex: none; }
    .opt { display: flex; gap: 8px; align-items: flex-start; margin: 4px 0; cursor: pointer; } .opt input[type=radio], .opt input[type=checkbox] { margin-top: 3px; }
    .check { display: inline-flex; gap: 6px; align-items: center; font-size: 0.8rem; color: var(--dd-ink-2); }
    .chip { display: inline-block; background: var(--dd-bg); border-radius: 10px; padding: 1px 8px; margin: 0 4px 2px 0; font-size: 0.76rem; color: var(--dd-ink); }
    .field { display: inline-flex; align-items: center; gap: 6px; font-size: 0.8rem; color: var(--dd-ink); }
    .field input { font: inherit; width: 70px; padding: 4px 6px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); }
    .field.wide { display: flex; } .field.wide input { flex: 1; width: auto; }
    .code { font: inherit; width: 120px; padding: 2px 6px; border: 1px solid var(--dd-line); border-radius: 4px; }
    .points .pt { display: flex; gap: 6px; align-items: center; margin: 4px 0; } .points input { width: 110px; font: inherit; padding: 4px 6px; border: 1px solid var(--dd-line); border-radius: 4px; }
    .ok { color: var(--dd-ok); }
    .actions { justify-content: flex-end; margin-top: 16px; }
    .sel { font-size: 0.86rem; margin: 8px 0 0; }
    .plan-tools { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .seg { display: inline-flex; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); overflow: hidden; }
    .seg button { display: inline-flex; align-items: center; gap: 4px; border: 0; background: var(--dd-surface); padding: 3px 12px; font: inherit; font-size: 0.8rem; color: var(--dd-ink-2); cursor: pointer; }
    .seg button.on { background: var(--dd-primary); color: var(--dd-on-primary); } .seg mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .selpanel { border: 1px solid var(--dd-line); border-radius: 6px; padding: 8px 10px; font-size: 0.82rem; background: var(--dd-primary-soft); }
    .selhead { display: flex; gap: 8px; align-items: baseline; margin-bottom: 4px; } .selhead .link { margin-left: auto; }
    .act { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 4px 0; }
    .act input:not([type=checkbox]) { font: inherit; width: 130px; padding: 3px 6px; border: 1px solid var(--dd-line); border-radius: 4px; }
    .act input[type=number] { width: 70px; }
    .link { border: 0; background: none; color: var(--dd-primary); cursor: pointer; font: inherit; padding: 0; }
    .numbering { display: flex; flex-direction: column; gap: 6px; margin: 6px 0; }
    .numbering select { font: inherit; padding: 3px 4px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); }
    .edit { display: flex; justify-content: space-between; gap: 8px; border-top: 1px solid var(--dd-line); padding: 4px 0; font-size: 0.82rem; }
    .warn-text { color: var(--dd-watch); }
    .import { display: flex; flex-direction: column; gap: 2px; margin-top: 6px; } .file input { display: none; } .file { cursor: pointer; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class PlantLayoutComponent implements OnChanges, OnDestroy {
  @Input() asset: any;
  @Input() canEdit = false;

  readonly STATUS = STATUS_TEXT;
  layouts: any[] = [];
  current: any = null;        // the confirmed layout
  pending: any = null;        // an import newer than it, not yet confirmed
  draft: PlantLayoutFile = null;
  layout: PlantLayoutFile = null;
  replacing = false;
  uploading: number = null;
  showFootprints = true;
  selected = -1;
  busy = false;
  error = '';
  s: any = this.blankSettings();
  geoChoice = '';
  geoCode = '';
  points: { x: number, y: number, lat: number, lon: number }[] = [];
  pickFor = 0;
  planTool: 'move' | 'select' = 'move';
  selection: number[] = [];
  renumberFrom = 1;
  rowName = '';
  moduleName = '';
  carryOn = true;
  importReport = '';
  private applied = '';
  private loadedDraft = '';
  private loadedLayout = '';
  private sub: Subscription;
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, private toastr: ToastrService, private tasks: TasksService, private places: LocationPicker) { }

  /** A control point's latitude and longitude picked on a map (it starts at the point's, else the asset's). */
  pickOnMap(p: any, i: number): void {
    const has = p.lat != null && p.lat !== '' && p.lon != null && p.lon !== '';
    this.places.open({ lat: has ? p.lat : this.asset?.latitude, lon: has ? p.lon : this.asset?.longitude, title: `Control point ${i + 1} on the map` })
      .afterClosed().subscribe(r => { if (r) { p.lat = r.lat; p.lon = r.lon; } });
  }

  get a(): any { return this.pending?.analysis; }
  /** A table as the drawing names it, for the spreadsheet's example. */
  get firstTable(): string { return this.layout?.rows?.length ? this.layout.rows[0][0] : 'PDT2-T139'; }

  get pointMarks(): { x: number, y: number, label: string }[] {
    if (!this.draft) { return []; }
    return this.points.map((p, i) => ({ x: p.x - this.draft.origin[0], y: p.y - this.draft.origin[1], label: String(i + 1) })).filter(p => !isNaN(p.x));
  }

  ngOnChanges(): void {
    this.sub?.unsubscribe();
    if (!this.asset?.id) { return; }
    this.sub = this.backend.getPlantLayouts$(this.asset.id).subscribe(list => this.update(list));
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); this.destroy$.next(); this.destroy$.complete(); }

  private blankSettings(): any {
    return { size: 0, rowGap: null, tableGap: 0.5, stations: 'auto', labels: { rows: false, modules: false }, pattern: '',
             numbering: { ew: 'w-e', ns: 'n-s', snake: false, scope: 'station', rowStart: 1, moduleFrom: 'start', moduleStart: 1 },
             strings: { size: null }, edits: [] };
  }

  private update(list: any[]): void {
    this.layouts = list;
    // the confirmed layout (also while its names are being changed: it stays in use until the next version)
    this.current = list.find(l => l.layoutPath && l.status !== 'replaced') || null;
    const ms = (l: any) => l?.createdAt?.toMillis?.() || 0;
    this.pending = list.find(l => !['ready', 'replaced'].includes(l.status) && (l === this.current || !this.current || ms(l) > ms(this.current))) || null;
    if (this.pending && this.replacing && this.pending.status !== 'failed') { this.replacing = false; }
    if (this.pending?.status === 'review' && this.pending.analysis) {
      const key = `${this.pending.id}:${this.pending.analysedAt?.toMillis?.() || ''}`;
      if (key !== this.loadedDraft) {
        this.loadedDraft = key;
        this.fromSettings(this.pending.settings || {});
        this.backend.getPlantLayoutFile(this.pending.analysis.draftPath).then(f => this.draft = f).catch(() => this.error = 'Could not load the draft');
      }
    }
    if (this.current?.layoutPath && this.current.layoutPath !== this.loadedLayout) {
      this.loadedLayout = this.current.layoutPath;
      this.backend.getPlantLayoutFile(this.current.layoutPath).then(f => this.layout = f).catch(() => this.toastr.error('', 'Could not load the layout'));
    }
  }

  /** The form from the settings the draft was made with. */
  private fromSettings(set: any): void {
    const blank = this.blankSettings();
    this.s = { ...blank, ...set, labels: { ...blank.labels, ...(set.labels || {}) }, numbering: { ...blank.numbering, ...(set.numbering || {}) },
               strings: { ...blank.strings, ...(set.strings || {}) }, edits: JSON.parse(JSON.stringify(set.edits || [])) };
    this.selection = [];
    delete this.s.geo;
    const g = set.geo || null, geo = this.a?.crs?.geo;
    if (g?.kind === 'points' || geo?.kind === 'points') {
      this.geoChoice = 'points';
      this.points = (g?.points || geo?.points || []).map((p: any) => ({ ...p }));
    } else if (geo?.kind === 'crs') {
      const listed = (this.a.crs.candidates || []).some((c: any) => c.crs === geo.crs);
      this.geoChoice = listed ? geo.crs : 'code';
      this.geoCode = listed ? '' : geo.crs;
    } else {
      this.geoChoice = '';
    }
    while (this.points.length < 2) { this.points.push({ x: null, y: null, lat: null, lon: null }); }
    this.applied = JSON.stringify(this.settings());
  }

  /** The settings the form describes. */
  settings(): any {
    const n = (v: any) => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : Number(v);
    const out: any = { size: Number(this.s.size) || 0, rowGap: n(this.s.rowGap), tableGap: n(this.s.tableGap) ?? 0.5, stations: this.s.stations,
                       labels: { rows: !!this.s.labels.rows, modules: !!this.s.labels.modules }, pattern: (this.s.pattern || '').trim() || null,
                       numbering: { ...this.s.numbering, snake: !!this.s.numbering.snake, rowStart: n(this.s.numbering.rowStart) ?? 1, moduleStart: n(this.s.numbering.moduleStart) ?? 1 },
                       strings: { size: n(this.s.strings.size) || null }, edits: this.s.edits };
    if (this.geoChoice === 'points') {
      out.geo = { kind: 'points', points: this.points.filter(p => p.x != null && n(p.lat) != null && n(p.lon) != null).map(p => ({ x: p.x, y: p.y, lat: n(p.lat), lon: n(p.lon) })) };
    } else if (this.geoChoice === 'code' && this.geoCode.trim()) {
      out.geo = { kind: 'crs', crs: this.geoCode.trim().toUpperCase() };
    } else if (this.geoChoice && this.geoChoice !== 'code') {
      out.geo = { kind: 'crs', crs: this.geoChoice };
    }
    return out;
  }

  dirty(): boolean { return JSON.stringify(this.settings()) !== this.applied; }

  // ---------- names: selection on the plan, changes by hand, lists ----------

  /** A module's position in the drawing (metres), how edits find it again (an object: Firestore keeps no arrays in arrays). */
  private pos(i: number): { x: number, y: number } {
    const m = this.draft.modules[i];
    return { x: Math.round((this.draft.origin[0] + m[3]) * 100) / 100, y: Math.round((this.draft.origin[1] + m[4]) * 100) / 100 };
  }

  /** The rows of the selected modules, in their current order (station, then number). */
  selRows(): number[] {
    if (!this.draft) { return []; }
    const rows = Array.from(new Set(this.selection.map(i => this.draft.modules[i][1])));
    return rows.sort((x, y) => this.draft.rows[x][1] - this.draft.rows[y][1] || this.draft.rows[x][2] - this.draft.rows[y][2]);
  }

  private addEdit(e: any): void { this.s.edits = [...this.s.edits, e]; this.selection = []; }

  addRenumber(): void {
    const first = new Map<number, number>();
    this.selection.forEach(i => { const r = this.draft.modules[i][1]; if (!first.has(r)) { first.set(r, i); } });
    this.addEdit({ op: 'renumber-rows', at: this.selRows().map(r => this.pos(first.get(r))), start: Number(this.renumberFrom) || 1 });
  }

  addRowId(): void { this.addEdit({ op: 'row-id', at: this.pos(this.selection[0]), id: this.rowName.trim() }); this.rowName = ''; }

  addString(): void { this.addEdit({ op: 'string', at: this.selection.map(i => this.pos(i)) }); }

  addModuleId(): void {
    this.addEdit({ op: 'module-id', at: this.pos(this.selection[0]), id: this.moduleName.trim(), continue: !!this.carryOn });
    this.moduleName = '';
  }

  removeEdit(i: number): void { this.s.edits = this.s.edits.filter((_: any, k: number) => k !== i); }

  describe(e: any): string {
    switch (e.op) {
      case 'renumber-rows': return `${e.at.length} ${e.at.length === 1 ? 'row' : 'rows'} renumbered from ${e.start}`;
      case 'row-id': return `Row named ${e.id}`;
      case 'string': return `String of ${e.at.length} modules`;
      case 'module-id': return `Module named ${e.id}${e.continue ? ', its row carrying on from it' : ''}`;
      case 'ids': return `IDs from a list (${e.map.length})`;
      default: return e.op;
    }
  }

  /** How many of an applied edit's modules weren't found (the reading reports it). */
  editMissing(i: number): number {
    if (this.dirty()) { return 0; }
    return this.a?.summary?.edits?.[i]?.missing || 0;
  }

  /** IDs from a CSV: x, y, id (drawing coordinates) or current ID, new ID. */
  importCsv(file: File): void {
    if (!file || !this.draft) { return; }
    const reader = new FileReader();
    reader.onload = () => {
      const lines = String(reader.result || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      if (!lines.length) { this.importReport = 'The file is empty.'; return; }
      const sep = [',', ';', '\t'].map(c => ({ c, n: lines[0].split(c).length })).sort((x, y) => y.n - x.n)[0].c;
      const cells = (l: string) => l.split(sep).map(c => c.trim().replace(/^"(.*)"$/, '$1'));
      const head = cells(lines[0]).map(h => h.toLowerCase());
      const hasHead = head.some(h => /[a-z]/.test(h) && isNaN(Number(h)));
      const body = (hasHead ? lines.slice(1) : lines).map(cells);
      const ix = head.findIndex(h => ['x', 'easting', 'e'].includes(h)), iy = head.findIndex(h => ['y', 'northing', 'n'].includes(h));
      const map: { x: number, y: number, id: string }[] = [];
      let unmatched: string[] = [];
      if (hasHead && ix >= 0 && iy >= 0) {
        const iid = head.findIndex((h, k) => k !== ix && k !== iy);
        body.forEach(r => { const x = Number(r[ix]), y = Number(r[iy]); if (!isNaN(x) && !isNaN(y) && r[iid]) { map.push({ x, y, id: r[iid] }); } });
      } else {
        const where = new Map<string, number>();
        this.draft.modules.forEach((m, i) => where.set(m[0], i));
        body.forEach(r => {
          if (r.length < 2 || !r[1]) { return; }
          const i = where.get(r[0]);
          if (i == null) { unmatched.push(r[0]); return; }
          map.push({ ...this.pos(i), id: r[1] });
        });
      }
      if (!map.length) { this.importReport = `No IDs could be read from ${file.name}: it needs columns x, y, id, or current ID, new ID.`; return; }
      this.addEdit({ op: 'ids', map });
      this.importReport = `${file.name}: ${map.length} IDs to apply${unmatched.length ? `; ${unmatched.length} current IDs not found (${unmatched.slice(0, 3).join(', ')}${unmatched.length > 3 ? '…' : ''})` : ''}. Apply changes to use them.`;
    };
    reader.readAsText(file);
  }

  /** Read a confirmed layout again to change its names: a draft to review; the confirmed version stays in use. */
  changeNames(): void {
    this.busy = true;
    this.backend.analysePlantLayout(this.current.id, this.current.current?.settings || this.current.settings || {})
      .then(() => { this.busy = false; })
      .catch(e => { this.busy = false; this.toastr.error('', e?.message || 'Could not open the layout for changes'); });
  }

  discard(): void {
    this.busy = true;
    this.backend.discardPlantLayoutDraft(this.pending.id)
      .then(() => { this.busy = false; this.toastr.success('', 'Changes discarded'); })
      .catch(e => { this.busy = false; this.error = e?.message || 'Could not discard the changes'; });
  }

  upload(file: File): void {
    if (!file) { return; }
    if (!/\.(dxf|kmz|kml|zip)$/i.test(file.name)) { this.toastr.warning('', 'Please choose a DXF drawing, a KMZ or KML file, or a zipped shapefile'); return; }
    this.uploading = 0;
    const task = this.tasks.start({ title: `Plant layout: ${file.name}`, detail: 'Uploading 0 %', progress: 0,
                                    link: ['/dashboard/assets', this.asset.id, 'models'], meta: { kind: 'plant-layout', assetId: this.asset.id } });
    // one upload at a time for a person (another tab's or page's upload first)
    this.tasks.uploadTurn(task).then(endTurn => this.backend.uploadPlantLayout(this.asset, file).pipe(finalize(endTurn)).subscribe(
      p => {
        this.uploading = p.progress;
        task.update({ detail: `Uploading ${p.progress} %`, progress: p.progress });
        if (p.layoutId) { task.follow('plant-layout', `plant_layouts/${p.layoutId}`); }     // reading it runs on the server
      },
      e => { this.uploading = null; task.fail(e?.message || 'The upload failed'); },
      () => { this.uploading = null; this.replacing = false; }));
  }

  apply(): void {
    if (this.geoChoice === 'points' && this.settings().geo.points.length < 2) { this.error = 'Pick at least two control points and give their latitude and longitude'; return; }
    this.busy = true; this.error = '';
    this.backend.analysePlantLayout(this.pending.id, this.settings())
      .then(() => { this.busy = false; })
      .catch(e => { this.busy = false; this.error = e?.message || 'Could not read the drawing again'; });
  }

  confirm(): void {
    this.busy = true; this.error = '';
    const id = this.pending.id;
    this.backend.confirmPlantLayout(id)
      .then(r => {
        this.busy = false;
        this.toastr.success('', `Layout version ${r.version} confirmed`);
        if (r.version === 1) { this.placeAll(id); }     // a new layout (a later version only renames): the asset's images go on it
      })
      .catch(e => { this.busy = false; this.error = e?.message || 'Could not confirm the layout'; });
  }

  /** Place the asset's inspections' images on a newly confirmed layout (on the server, followed as background work). */
  placeAll(layoutId: string): void {
    const task = this.tasks.start({ title: 'Placing the asset\'s images on the layout', detail: 'Every inspection\'s data sets', inBrowser: false,
                                    meta: { kind: 'placement', layoutId } });
    this.backend.plant.placeAll(layoutId)
      .then(r => r?.taskId ? task.follow('work', `work/${r.taskId}`)      // queued (the work queue): followed through the task
               : r.dataSets ? task.done(`${r.images} images in ${r.dataSets} data sets placed${r.remaining ? `; ${r.remaining} more to place from Review` : ''}`)
                            : task.done('No images with GPS to place yet'))
      .catch(e => stillWorking(e) ? null : task.fail(e?.message || 'The images could not be placed'));
  }

  picked(e: { x: number, y: number }): void {
    if (!this.pickFor || !this.draft) { return; }
    const p = this.points[this.pickFor - 1];
    p.x = Math.round((e.x + this.draft.origin[0]) * 1000) / 1000;
    p.y = Math.round((e.y + this.draft.origin[1]) * 1000) / 1000;
    this.pickFor = 0;
  }

  layerText(z: any): string {
    const names = (z.layers || []).map((l: any) => l.name);
    return names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
  }

  gapsText(): string {
    const g = this.a.summary.gaps || [];
    return g.map((x: any) => `${x.gap} m (${x.count})`).join(', ') + ` → tables closer than ${this.a.summary.rowGap} m are one row`;
  }

  perRow(): { n: string, count: number }[] {
    const m = this.a.summary.modulesPerRow || {};
    return Object.keys(m).sort((x, y) => Number(x) - Number(y)).map(k => ({ n: k, count: m[k] }));
  }

  stationNames(): string { return (this.a.stations || []).map((s: any) => s.name).join(', '); }

  rowLabelsUsable(): boolean { return this.a.labels.rowsLabelled >= 0.8 * this.a.summary.rows; }

  distText(m: number): string { return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`; }

  placedText(): string {
    const p = this.a?.crs?.placed, g = this.a?.crs?.geo;
    if (!p || !g) { return this.a?.crs?.reference ? 'Not placed yet: choose how below.' : ''; }
    const how = g.kind === 'crs' ? (this.a.crs.candidates || []).find((c: any) => c.crs === g.crs)?.name || g.crs : 'control points';
    const imgs = p.images ? ` ${p.imagesOver} of ${p.images} image positions are over it.` : '';
    return `Placed by ${how}${this.a.crs.auto ? ' (worked out)' : ''}${p.distanceM != null ? `: ${this.distText(p.distanceM)} from the middle of your images.` : '.'}${imgs}`;
  }

  placedOk(): boolean { const p = this.a?.crs?.placed; return !!p && (!p.images || p.imagesOver > 0); }

  geoText(g: any): string { return !g ? 'not placed' : g.kind === 'crs' ? g.crs : 'placed by control points'; }
}
