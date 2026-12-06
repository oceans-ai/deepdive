import { finalize } from 'rxjs/operators';
import { ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output, SimpleChanges, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { Subject, Subscription } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { TasksService } from '../services/tasks.service';

let viewerScript: Promise<void> = null;

/** base64 to bytes (the turbine overlay's arrays). */
const b64 = (s: string): ArrayBuffer => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;

/** Load the <dd-model-viewer> web component once (built separately: viewer3d/, copied to assets/viewer3d). */
export function loadModelViewer(): Promise<void> {
  if (!viewerScript) {
    viewerScript = new Promise((resolve, reject) => {
      if (customElements.get('dd-model-viewer')) { resolve(); return; }
      const s = document.createElement('script');
      s.type = 'module';
      s.src = 'assets/viewer3d/dd-model-viewer.js';
      s.onload = () => customElements.whenDefined('dd-model-viewer').then(() => resolve());
      s.onerror = () => { viewerScript = null; reject(new Error('The 3D viewer could not be loaded')); };
      document.head.appendChild(s);
    });
  }
  return viewerScript;
}

/**
 * An asset's 3D models: pick one, add one (upload, then tiling by the chosen engine), and view it. New-pipeline
 * models stream from the tile server into <dd-model-viewer>; older ones use the classic viewer (base-model).
 * Optional tag placement: set `placing` and listen to (placed); show tags with `markers`.
 */
@Component({
    selector: 'app-model-3d',
    template: `
    <div class="m3d">
      <div class="m3d__bar">
        <div class="models" role="tablist" aria-label="3D models">
          @for (m of models; track m) {
            <button type="button" role="tab" [attr.aria-selected]="m.id === selected?.id || m.id === selected?.visitOf" [class.active]="m.id === selected?.id || m.id === selected?.visitOf"
              (click)="select(m)">
              {{ m.title || 'Model' }}
              @if (m.id === asset?.baselineModelId) {
                <span class="badge">Baseline</span>
              }
              @if (m.projectId && !onlyProjectId) {
                <span class="badge insp" [title]="'From ' + projectName(m.projectId)">{{ projectName(m.projectId) }}</span>
              }
              @if (m.pipeline === 'v2' && m.tiling?.status !== 'ready') {
                <span class="status" [class.failed]="m.tiling?.status === 'failed'">{{ statusText(m) }}</span>
              }
            </button>
          }
        </div>
        @if (canEdit && selected && selected.id !== asset?.baselineModelId) {
          <button mat-button color="primary" (click)="makeBaseline()">Make baseline</button>
        }
        @if (canEdit && selected && projects?.length) {
          <select class="field from" [ngModel]="selected.projectId || null" (ngModelChange)="setFrom($event)"
            aria-label="From inspection" title="The inspection this model was made from (e.g. photogrammetry), to compare inspections' models">
            <option [ngValue]="null">Not from an inspection</option>
            @for (p of projects; track p) {
              <option [ngValue]="p.id">From {{ p.name }}</option>
            }</select>
          }
          @if (canEdit && allowDelete && selected) {
            <button mat-button color="warn" (click)="deleteModel()" [disabled]="deleting">
              <mat-icon>delete</mat-icon> {{ deleting ? 'Deleting…' : 'Delete' }}</button>
            }
            @if (canEdit && tilerReady && projects?.length) {
              <button mat-stroked-button color="primary" (click)="openBuildFrom()" data-act="build-from-photos" title="Build a 3D model from an inspection's photos (photogrammetry)">
                <mat-icon>view_in_ar</mat-icon> Build from photos</button>
            }
            @if (canEdit && tilerReady) {
              <button mat-stroked-button color="primary" (click)="adding = !adding"><mat-icon>add</mat-icon> Add 3D model</button>
            }
          </div>

          @if (turbineMissing) {
            <p class="turbine-hint" data-part="turbine-in-details"><mat-icon>wind_power</mat-icon>
              <span>The turbine's 3D model is made from its type or sizes: give them under
                <a [routerLink]="['/dashboard/assets', asset.id, 'details']">Details › Turbine</a>, and its drone photos and findings can be placed on it.</span></p>
          }

          @if (buildFrom) {
            <div class="add" data-part="build-from">
              <div class="add__row">
                <select class="field" [(ngModel)]="buildFrom.projectId" (ngModelChange)="buildSets($event)" aria-label="Inspection">
                  <option [ngValue]="null">Which inspection's photos…</option>
                  @for (p of projects; track p.id) { <option [ngValue]="p.id">{{ p.name }}</option> }
                </select>
                @if (buildFrom.projectId) {
                  <select class="field" [(ngModel)]="buildFrom.path" aria-label="Data set" data-part="build-from-set">
                    <option [ngValue]="null">{{ buildFrom.sets.length ? 'Which data set…' : 'No data set of photos' }}</option>
                    @for (d of buildFrom.sets; track d.path) { <option [ngValue]="d.path">{{ d.name }}{{ d.dataType === 'thermal' ? ' (thermal)' : '' }}</option> }
                  </select>
                }
                <span class="spacer"></span>
                <button mat-button type="button" (click)="buildFrom = null">Cancel</button>
                <button mat-flat-button class="save-button" type="button" [disabled]="!buildFrom.path" (click)="goBuild()">Continue</button>
              </div>
              <p class="hint">The build form opens in Review, beside the photos: what was flown, the detail, and ground control if you have some.</p>
            </div>
          }
    
          @if (adding) {
            <form class="add" (ngSubmit)="upload()" #f="ngForm">
              <div class="add__row">
                <label class="file">
                  <input type="file" accept=".glb,.gltf,.obj,.zip,.3tz" (change)="file = $event.target.files[0]; title = title || fileTitle(file)">
                  <span>{{ file ? file.name + ' (' + mb(file.size) + ' MB)' : 'Choose a file' }}</span>
                </label>
                <input class="field" name="title" [(ngModel)]="title" placeholder="Name, e.g. 2026 survey" maxlength="80" aria-label="Name">
                @if (projects?.length) {
                  <select class="field" name="from" [(ngModel)]="fromProject" (ngModelChange)="loadSets($event)" aria-label="From inspection">
                    <option [ngValue]="null">Not from an inspection (design, CAD)</option>
                    @for (p of projects; track p) {
                      <option [ngValue]="p.id">From {{ p.name }} (photogrammetry, scan)</option>
                    }</select>
                  }
                </div>
<div class="add__row cams" data-part="camera-fields">
                  <label class="file">
                    <input type="file" accept=".zip,.xml,.opf" (change)="camFile = $event.target.files[0]" data-part="camera-file">
                    <span>{{ camFile ? camFile.name + ' (' + mb(camFile.size) + ' MB)' : (camOpen ? 'Choose the camera file' : 'Cameras (optional)') }}</span>
                  </label>
                  <select class="field" name="camSoftware" [(ngModel)]="camSoftware" aria-label="Built in">
                    <option [ngValue]="null">Built in: find out from the file</option>
                    @for (s of softwares; track s) { <option [ngValue]="s">Built in {{ s }}</option> }
                  </select>
                  @if (fromProject) {
                    <select class="field" name="camDataSet" [(ngModel)]="camDataSet" aria-label="Photos" data-part="camera-photos">
                      <option [ngValue]="null">Photos: not matched</option>
                      @for (d of camSets; track d.path) { <option [ngValue]="d.path">Photos: {{ d.name }}</option> }
                    </select>
                  }
                  @if (camSoftware === 'Agisoft Metashape') {
                    <input class="field shift" name="camShift" [(ngModel)]="camShift" placeholder="Export shift x y z, if any" aria-label="Export shift">
                  }
                </div>
                <p class="hint">With its camera file, a finding marked on a photo can be put on the model. Pix4D: Export › Project as OPF,
                  then zip the opf folder (no photos or point clouds needed). Metashape: Export Cameras as Agisoft XML.
                  RealityCapture or RealityScan: Export Registration as COLMAP, zipped.</p>
                <p class="hint">A .glb; an .obj (zip it with its .mtl and textures to keep its materials; a bare .obj gets plain colours);
                  or an already-tiled model (.3tz, or a .zip with tileset.json).
                If it shows on its side, fix it with the Up control in the viewer.</p>
                <div class="add__row">
                  <label>Tiling <select name="engine" [(ngModel)]="engine" class="field">
                    <option value="auto">Automatic (by file)</option>
                    @for (e of engines; track e) {
                      <option [value]="e.id">{{ e.title }}</option>
                    }
                  </select></label>
                  <span class="spacer"></span>
                  <button mat-button type="button" (click)="adding = false">Cancel</button>
                  <button mat-flat-button class="save-button" type="submit" [disabled]="!file || uploading">
                  {{ uploading ? 'Uploading ' + progress + '%' : 'Upload' }}</button>
                </div>
              </form>
            }
    
            @if (selected) {
              @if (selected.pipeline === 'v2') {
                @if (selected.tiling?.status !== 'ready') {
                  <div class="state">
                    @if (busy(selected)) {
                      <mat-spinner [diameter]="28"></mat-spinner>
                    }
                    <div>
                      <b>{{ statusText(selected) }}</b>
                      @if (busy(selected)) {
                        <div class="hint">Large models can take a while. You can leave this page; it carries on.</div>
                      }
                      @if (selected.reconstruction?.status === 'failed') {
                        <div class="error" data-part="build-error">{{ selected.reconstruction.error }}</div>
                        <div class="hint">Build it again from the data set's menu in Review, with another setting or more photos.</div>
                      } @else if (selected.tiling?.status === 'failed') {
                        <div class="error">{{ selected.tiling?.error }}</div>
                      }
                      @if (building(selected)) {
                        <div class="bar" role="progressbar" [attr.aria-valuenow]="selected.reconstruction.percent || 0" aria-valuemin="0" aria-valuemax="100"
                             data-part="build-progress"><span [style.width.%]="selected.reconstruction.percent || 0"></span></div>
                        <div class="hint">From {{ selected.reconstruction.imageCount }} photos{{ selected.reconstruction.dataSetName ? ' in ' + selected.reconstruction.dataSetName : '' }}
                          · {{ presetText[selected.reconstruction.preset] || selected.reconstruction.preset }}</div>
                      }
                      @if (canEdit && selected.tiling?.status === 'failed' && selected.reconstruction?.status !== 'failed') {
                        <div class="retry">
                          <select [(ngModel)]="engine" class="field" aria-label="Engine"><option value="auto">Automatic</option>
                          @for (e of engines; track e) {
                            <option [value]="e.id">{{ e.title }}</option>
                          }</select>
                          <button mat-stroked-button color="primary" (click)="retile()">Try again</button>
                        </div>
                      }
                    </div>
                  </div>
                }
                @if (selected.tiling?.status === 'ready' && viewerLoaded && token) {
                  <dd-model-viewer #viewer class="viewer"
                    [attr.token]="token" [attr.src]="backend.modelUrl(selected)" [attr.up]="selected.upAxis || null"
                    [attr.view]="viewAttr(selected)"
                    [attr.level]="selected.level?.up?.join(',') || null"
                    [attr.editable]="canEdit ? '' : null"
                  [attr.placing]="placing || null"></dd-model-viewer>
                }
                @if (f3d && selected.tiling?.status === 'ready') {
                  <div class="quality" data-part="model-findings">
                    @if (f3d.status === 'ready' && f3d.supported) {
                      <b>{{ f3d.placed.length }} finding{{ f3d.placed.length === 1 ? '' : 's' }} on the model</b>
                      @if (f3d.notPlaced) { <span title="Their photo has no camera, or their rays miss the model">{{ f3d.notPlaced }} not placed</span> }
                      @if (f3d.placed.length) {
                        <button type="button" class="link" (click)="showFindings = !showFindings; updateMarkers()" data-part="toggle-findings">{{ showFindings ? 'Hide them' : 'Show them' }}</button>
                      }
                      @if (f3d.newer && canPlaceFindings) {
                        <button type="button" class="link" (click)="placeFindings()" data-part="place-findings">Place again ({{ f3d.newer }} marked or changed since)</button>
                      }
                    } @else if (f3d.status === 'queued' || f3d.status === 'processing') {
                      <span>Placing the findings marked on its photos…</span>
                    } @else if (f3d.status === 'failed') {
                      <span class="warn">Findings not placed: {{ f3d.error }}</span>
                      @if (canPlaceFindings) { <button type="button" class="link" (click)="placeFindings()">Try again</button> }
                    } @else if (f3d.status === 'ready' && !f3d.supported) {
                      <span>Findings are placed, but this model's tiling can't show them yet (tile it with Obj2Tiles)</span>
                    } @else if (f3d.canPlace && canPlaceFindings) {
                      <button type="button" class="link" (click)="placeFindings()" data-part="place-findings">Put the findings marked on its photos on it</button>
                    }
                  </div>
                  @if (picked) {
                    <div class="picked" data-part="picked-finding">
                      <i [style.background]="sevColour(picked.severity)"></i>
                      <b>{{ picked.defectClass || 'Finding' }}</b><span>{{ sevText(picked.severity) }}</span>
                      <span class="muted" [title]="'Seen from ' + picked.distanceM + ' m'">on {{ picked.image }}</span>
                      <button type="button" class="link" (click)="openFinding(picked)" data-part="open-finding">Open in Review</button>
                      <button type="button" class="link" (click)="picked = null">Close</button>
                    </div>
                  }
                }
                @if (selected.tiling?.status === 'ready') {
                  <p class="meta">
                    {{ selected.tiling.format === 'glb' ? 'Single model' : '3D Tiles' }} · {{ engineTitle(selected.tiling.engine) }}
                    @if (selected.tiling.stats?.nodes) {
                      <span> · {{ selected.tiling.stats.nodes }} tiles</span>
                    }
                    @if (selected.tiling.stats?.archiveMB) {
                      <span> · {{ selected.tiling.stats.archiveMB }} MB</span>
                    }
                    @if (selected.tiling.stats?.note) {
                      <span class="d-block">{{ selected.tiling.stats.note }}</span>
                    }
                  </p>
                }
                @if (selected.kind === 'turbine') {
                  <app-turbine-model [asset]="asset" [model]="selected" [projects]="projects" [canEdit]="canEdit"
                    [visits]="visitsOf(selected)" [builds]="builds" (visit)="showVisit($event)"></app-turbine-model>
                }
                @if (!selected.reconstruction && selected.kind !== 'turbine' && (selected.cameras || canEdit)) {
                  <div class="quality" data-part="model-cameras">
                    @if (selected.cameras; as c) {
                      @if (c.status === 'ready') {
                        <b>Cameras from {{ c.summary?.software || c.software || 'the camera file' }}</b>
                        @if (c.summary?.photos) {
                          <span [class.warn]="c.summary.matched < c.summary.photos * 0.9">{{ c.summary.matched }} of {{ c.summary.photos }} photos{{ c.dataSetName ? ' in ' + c.dataSetName : '' }} matched</span>
                        } @else {
                          <span>{{ c.count }} cameras (not matched to photos)</span>
                        }
                        @if (c.summary?.alignment?.lined === true) {
                          <span [title]="c.summary.alignment.how">lined up with the model{{ c.summary.alignment.assumed ? ' (shift assumed)' : '' }}</span>
                        } @else if (c.summary?.alignment?.lined === false) {
                          <span class="warn" [title]="c.summary.alignment.how" data-part="cameras-not-lined">not over the model</span>
                        }
                        @for (n of c.notes || []; track n) { <span class="note">{{ n }}</span> }
                        <button type="button" class="link" (click)="openCameras(selected)" data-file="cameras">Cameras (JSON)</button>
                      } @else if (c.status === 'failed') {
                        <b>Cameras</b><span class="error" data-part="cameras-error">{{ c.error }}</span>
                      } @else {
                        <b>Cameras</b><span>{{ c.status === 'uploading' ? 'Uploading…' : (c.step || 'Waiting to be read') + '…' }}</span>
                      }
                    } @else {
                      <span>No camera file: findings on photos can't be put on this model yet.</span>
                    }
                    @if (canEdit && !busyCameras(selected)) {
                      <button type="button" class="link" (click)="openCamForm()" data-part="add-cameras">{{ selected.cameras ? 'Replace the camera file' : 'Add its camera file' }}</button>
                    }
                  </div>
                  @if (camOpen) {
                    <form class="add" (ngSubmit)="uploadCameras(selected)">
                      @if (!selected.projectId && projects?.length) {
                        <div class="add__row"><select class="field" name="camProject" [(ngModel)]="camProject" (ngModelChange)="loadSets($event)" aria-label="Inspection of the photos">
                          <option [ngValue]="null">Photos from: no inspection</option>
                          @for (p of projects; track p) { <option [ngValue]="p.id">Photos from {{ p.name }}</option> }
                        </select></div>
                      }
                      <div class="add__row cams" data-part="camera-fields">
                  <label class="file">
                    <input type="file" accept=".zip,.xml,.opf" (change)="camFile = $event.target.files[0]" data-part="camera-file">
                    <span>{{ camFile ? camFile.name + ' (' + mb(camFile.size) + ' MB)' : (camOpen ? 'Choose the camera file' : 'Cameras (optional)') }}</span>
                  </label>
                  <select class="field" name="camSoftware" [(ngModel)]="camSoftware" aria-label="Built in">
                    <option [ngValue]="null">Built in: find out from the file</option>
                    @for (s of softwares; track s) { <option [ngValue]="s">Built in {{ s }}</option> }
                  </select>
                  @if (camProject) {
                    <select class="field" name="camDataSet" [(ngModel)]="camDataSet" aria-label="Photos" data-part="camera-photos">
                      <option [ngValue]="null">Photos: not matched</option>
                      @for (d of camSets; track d.path) { <option [ngValue]="d.path">Photos: {{ d.name }}</option> }
                    </select>
                  }
                  @if (camSoftware === 'Agisoft Metashape') {
                    <input class="field shift" name="camShift" [(ngModel)]="camShift" placeholder="Export shift x y z, if any" aria-label="Export shift">
                  }
                </div>
                <p class="hint">With its camera file, a finding marked on a photo can be put on the model. Pix4D: Export › Project as OPF,
                  then zip the opf folder (no photos or point clouds needed). Metashape: Export Cameras as Agisoft XML.
                  RealityCapture or RealityScan: Export Registration as COLMAP, zipped.</p>
                      <div class="add__row"><span class="spacer"></span>
                        <button mat-button type="button" (click)="camOpen = false">Cancel</button>
                        <button mat-flat-button class="save-button" type="submit" [disabled]="!camFile || camUploading">{{ camUploading ? 'Uploading ' + camProgress + '%' : 'Upload' }}</button>
                      </div>
                    </form>
                  }
                }
                @if (selected.reconstruction?.status === 'ready' && selected.reconstruction.quality; as q) {
                  <div class="quality" data-part="build-quality">
                    <b>Built from {{ selected.reconstruction.camera === 'thermal' ? 'thermal photos' : 'photos' }}</b>
                    @if (q.placedFromTwins) {
                      <span title="The thermal camera wrote no GPS: these photos were placed where their visual twins were taken">{{ q.placedFromTwins }} placed from their visual twins</span>
                    }
                    @if (q.densityLoweredTo) {
                      <span class="warn" title="The dense point cloud ran out of memory at the density asked for and was built one step less dense; the photos, texture and orthophoto keep their detail">point cloud less dense to fit the memory</span>
                    }
                    @if (q.imagesThinnedTo) {
                      <span class="warn" [title]="'To fit the memory of the machine that built it, an even spread of ' + q.imagesThinnedTo + ' photos was used'">{{ q.imagesUsed }} of {{ q.imagesThinnedTo }} photos placed ({{ q.imagesGiven }} given: thinned to fit the memory)</span>
                    } @else {
                      <span [class.warn]="q.imagesUsed < q.imagesGiven * 0.9">{{ q.imagesUsed }} of {{ q.imagesGiven }} photos placed</span>
                    }
                    @if (q.reprojectionErrorPx !== null) { <span title="How far, on average, the points land from where the photos saw them">reprojection error {{ q.reprojectionErrorPx }} px</span> }
                    @if (q.gsdCm) { <span title="Ground sample distance: the size of one pixel on the surface">{{ gsdText(q.gsdCm) }} per pixel</span> }
                    <!-- the area is the footprint on the ground: it says nothing for a structure -->
                    @if (q.areaM2 && q.capture !== 'structure') { <span>{{ areaText(q.areaM2) }}</span> }
                    @if (selected.reconstruction.groundControl; as g) {
                      <span data-part="ground-control" [title]="'From ' + g.fileName + ' (' + g.crs + ')' + (g.leftOut ? ': ' + g.leftOut + ' marks on other photos left out' : '')">{{ g.points }} ground control points on {{ g.photos }} photos{{ q.gcpErrorM !== null ? ', ' + q.gcpErrorM + ' m off on average' : '' }}</span>
                    } @else if (q.gcpErrorM !== null) { <span title="Average distance from the ground control points">ground control {{ q.gcpErrorM }} m</span> }
                    @if (q.points) { <span>{{ q.points.toLocaleString() }} matched points</span> }
                    <span>{{ q.engine }} · {{ presetText[q.preset] || q.preset }} · {{ minutes(q.seconds) }}</span>
                    @if (ghost?.status === 'ready') {
                      <span data-part="turbine-ghost" [title]="'The turbine model as fitted to the photos of this model (' + ghost.title + '): drawn see-through over it'">
                        <button type="button" class="link" (click)="toggleGhost()" data-act="toggle-ghost">{{ ghost.on ? 'Hide' : 'Show' }} the turbine model</button></span>
                    } @else if ((ghost?.status === 'none' || ghost?.status === 'stale') && canEdit && turbineRoot) {
                      <span data-part="turbine-ghost" title="Places this inspection's photos on the turbine model through this model's cameras, then draws the turbine over it">
                        <button type="button" class="link" (click)="fitTurbineTo(selected)" [disabled]="ghost.fitting" data-act="fit-turbine">{{ ghost.fitting ? 'Fitting…' : ghost.status === 'stale' ? 'Fit the turbine model again to show it here' : 'Fit the turbine model to this' }}</button></span>
                    }
                    <span class="links">
                      @for (f of buildFiles(selected); track f.key) {
                        <button type="button" class="link" (click)="openBuildFile(selected, f.key)" [attr.data-file]="f.key">{{ f.label }}</button>
                      }
                    </span>
                  </div>
                }
              } @else {
                <app-base-model [projects]="projects" [baselineModel]="true" [isAssetOwner]="canEdit" [assetId]="asset.id" [asset]="asset"></app-base-model>
              }
            }
            @if (!models.length && !adding) {
              <div class="ws-empty">
                <h2>No 3D model yet</h2>
                <p>Add a 3D model of this {{ org.assetWord(asset).toLowerCase() }}. Large models are tiled so they stream as you zoom.</p>
                @if (canEdit && tilerReady) {
                  <button mat-raised-button color="primary" (click)="adding = true">Add 3D model</button>
                  @if (projects?.length) { <button mat-stroked-button color="primary" (click)="openBuildFrom()">Build from photos</button> }
                }
              </div>
            }
          </div>`,
    styles: [`
    .turbine-hint { display: flex; align-items: center; gap: 8px; font-size: 0.84rem; color: var(--dd-ink-2); margin: 8px 0; } .turbine-hint mat-icon { color: var(--dd-primary); }
    .m3d { display: flex; flex-direction: column; gap: 10px; padding: 0 24px 16px; }
    .m3d__bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .models { display: flex; gap: 6px; flex-wrap: wrap; margin-right: auto; }
    .models button { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-surface);
      font-family: inherit; font-size: 0.84rem; cursor: pointer; color: var(--dd-ink); }
    .models button.active { border-color: var(--dd-primary); box-shadow: inset 0 0 0 1px var(--dd-primary); background: var(--dd-primary-soft); }
    .badge { font-size: 0.68rem; font-weight: 600; color: var(--dd-ok); } .badge.insp { color: var(--dd-primary-hover); }
    .from { max-width: 220px; }
    .status { font-size: 0.7rem; color: var(--dd-ink-2); } .status.failed { color: var(--dd-critical); }
    .add { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 14px 16px; }
    .add__row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .add label { font-size: 0.82rem; color: var(--dd-ink-2); display: inline-flex; align-items: center; gap: 6px; }
    .field { font: inherit; font-size: 0.86rem; padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); min-width: 200px; }
    .file { border: 1px dashed var(--dd-line-strong); border-radius: 6px; padding: 8px 12px; cursor: pointer; }
    .file input { display: none; }
    .spacer { flex: 1; }
    .hint { font-size: 0.78rem; color: var(--dd-ink-2); margin: 6px 0; }
    .state { display: flex; gap: 12px; align-items: flex-start; background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 16px; }
    .error { color: var(--dd-critical); font-size: 0.82rem; margin-top: 4px; }
    .retry { display: flex; gap: 8px; margin-top: 8px; }
    .viewer { height: 70vh; min-height: 420px; border: 1px solid var(--dd-line); border-radius: 6px; }
    .meta { font-size: 0.78rem; color: var(--dd-ink-2); margin: 0; }
    .bar { height: 6px; background: var(--dd-line); border-radius: 3px; overflow: hidden; margin: 8px 0 4px; width: 280px; max-width: 100%; }
    .bar span { display: block; height: 100%; background: var(--dd-primary); transition: width .4s; }
    .quality { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline; font-size: 0.78rem; color: var(--dd-ink-2); margin-top: 6px; }
    .quality b { color: var(--dd-ink); font-weight: 600; } .quality .warn { color: var(--dd-watch); font-weight: 600; }
    .quality .links { display: inline-flex; gap: 10px; }
    .picked { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 0.82rem; padding: 8px 12px; border: 1px solid var(--dd-line); border-radius: 6px; background: var(--dd-surface); }
    .picked i { width: 10px; height: 10px; border-radius: 50%; display: inline-block; } .picked .muted { color: var(--dd-ink-2); }
    .quality .note { font-style: italic; } .quality .error { margin: 0; }
    .cams { margin-top: 8px; } .shift { min-width: 180px; }
    .link { border: 0; background: none; padding: 0; font: inherit; color: var(--dd-primary); cursor: pointer; }
    @media (prefers-reduced-motion: reduce) { .bar span { transition: none; } }
    .save-button { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); min-width: 110px; }
    .save-button[disabled] { background: var(--dd-raised); color: var(--dd-ink-3); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class Model3dComponent implements OnInit, OnChanges, OnDestroy {
  @Input() asset: any;
  @Input() projects: any[] = [];
  @Input() canEdit = false;
  @Input() allowDelete = false;            // on Models & drawings, not where the model is only a surface for tags
  /** 'point' | 'area' to place a tag on the model. */
  @Input() placing: string = null;
  /** Tags to show: [{ id, name, position, colour?, polygon? }] in model coordinates. */
  @Input() markers: any[] = [];
  @Input() selectedMarkerId: string = null;
  /** Show only the models made from this inspection (photogrammetry, scans), e.g. to compare inspections. */
  @Input() onlyProjectId: string = null;
  /** The model to show first, when there. */
  @Input() preferredId: string = null;
  /** A finding to fly to and show once its model is open (Review's "On the 3D model"). */
  @Input() focusFinding: string = null;
  private focused: string = null;
  /** The camera after the person moves it (model frame), to move another viewer with it (showView). */
  @Output() viewChange = new EventEmitter<{ position: number[], target: number[] }>();
  @Output() placed = new EventEmitter<{ model: any, point?: number[], points?: number[][], centroid?: number[] }>();
  @Output() markerSelect = new EventEmitter<string>();
  @Output() modelChange = new EventEmitter<any>();
  @ViewChild('viewer') set viewerRef(ref: ElementRef) { this.attachViewer(ref?.nativeElement); }

  models: any[] = [];
  selected: any;
  adding = false;
  file: File;
  title = '';
  fromProject: string = null;
  engine = 'auto';
  engines: { id: string, title: string }[] = [];
  uploading = false;
  progress = 0;
  token = '';
  viewerLoaded = false;
  private viewerEl: any;
  private destroy$ = new Subject<void>();
  private sub: Subscription;
  private tokenTimer: any;
  private passModels = new Set<string>();

  deleting = false;
  // a camera file (step C4b: Pix4D, Metashape, RealityCapture; functions/src/api/model-cameras.ts)
  readonly softwares = ['Pix4D', 'Agisoft Metashape', 'RealityCapture', 'RealityScan', 'COLMAP'];
  camFile: File = null;
  camSoftware: string = null;
  camShift = '';
  camProject: string = null;
  camDataSet: string = null;
  camSets: { path: string, name: string, dataType?: string }[] = [];
  camOpen = false;
  camUploading = false;
  camProgress = 0;

  constructor(public backend: BackendService, public org: OrgContextService, private toastr: ToastrService,
              private confirm: ConfirmDialog, private tasks: TasksService, private router: Router, private cd: ChangeDetectorRef) { }

  get tilerReady(): boolean { return !!this.backend.modelTilerUrl; }

  /** A wind turbine (the Wind pack's classes): a model can be made from its sizes. */
  get isTurbine(): boolean { return ['wind-turbine', 'floating-wind-turbine'].includes(this.org.classOf(this.asset)?.id); }

  /** A model to show once it arrives (a turbine's visit made just now). */
  private pendingShow: string = null;

  /** A wind turbine with no model from its sizes yet (they are given in Details: asset-structure.component.ts). */
  get turbineMissing(): boolean { return this.isTurbine && !!this.allModels && !this.allModels.some(m => m.kind === 'turbine' && !m.deleted); }

  ngOnInit(): void {
    // its own data arrives on its own: redrawn at once, also inside a page that redraws only on its own changes (Assess)
    loadModelViewer().then(() => { this.viewerLoaded = true; this.cd.markForCheck(); }).catch(e => this.toastr.error('', e.message));
    this.tokenTimer = setInterval(() => this.refreshToken(), 45 * 60 * 1000);   // tile passes last an hour
    if (this.tilerReady && this.canEdit) {
      this.backend.tilingEngines().then(r => { this.engines = r.engines; this.cd.markForCheck(); }).catch(() => this.engines = []);
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes.asset && this.asset && changes.asset.previousValue?.id !== this.asset.id) {
      this.sub?.unsubscribe();
      this.sub = this.backend.getAssetModels$(this.asset.id).pipe(takeUntil(this.destroy$)).subscribe(models => {
        this.allModels = models.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
        if (models.some(m => !this.passModels.has(m.id))) { this.refreshToken(); }      // a model the pass doesn't cover yet
        this.applyFilter();
        this.cd.markForCheck();
      });
    } else if ((changes.onlyProjectId || changes.preferredId) && this.allModels) {
      this.applyFilter(!!changes.preferredId);
    }
    if ((changes.markers || changes.selectedMarkerId) && this.viewerEl) { this.updateMarkers(); }
  }

  ngOnDestroy(): void {
    clearInterval(this.tokenTimer);
    this.destroy$.next(); this.destroy$.complete();
  }

  private allModels: any[] = null;

  /** The inspection a turbine model's photos are of (each inspection's visit of the turbine: turbine-models.ts). */
  private visitProject(m: any): string | null {
    return m?.kind === 'turbine' ? (String(m.cameras?.dataSet || '').split('/')[1] || m.visitProject || null) : null;
  }

  private applyFilter(preferNow = false): void {
    // a turbine's visits (its pose and photos for each inspection) are shown through the turbine model's tab
    this.models = this.onlyProjectId
      ? this.allModels.filter(m => m.projectId === this.onlyProjectId || this.visitProject(m) === this.onlyProjectId)
      : this.allModels.filter(m => !m.visitOf);
    const shown = (id: string) => this.models.find(m => m.id === id) || (!this.onlyProjectId && this.allModels.find(m => m.id === id && m.visitOf)) || null;
    const made = this.pendingShow && shown(this.pendingShow);
    if (made) { this.pendingShow = null; this.select(made, false); return; }
    const keep = !preferNow && this.selected && shown(this.selected.id);
    this.select(keep || shown(this.preferredId) || this.models.find(m => m.id === this.asset.baselineModelId)
      || this.models[0], false);
  }

  /** The asset's models built from photos here (ready): a turbine's photos can be placed through them. */
  get builds(): any[] { return (this.allModels || []).filter(m => m.reconstruction?.status === 'ready' && !m.deleted); }

  /** A turbine model and its visits, the turbine model first. */
  visitsOf(m: any): any[] {
    const rootId = m?.visitOf || m?.id;
    const root = this.allModels?.find(x => x.id === rootId);
    return root ? [root, ...this.allModels.filter(x => x.visitOf === rootId && !x.deleted)] : [];
  }

  /** Another inspection's visit of the turbine shown (or, made just now, shown once it arrives). */
  showVisit(id: string): void {
    const m = this.allModels?.find(x => x.id === id);
    if (m) { this.select(m); } else { this.pendingShow = id; }
  }

  projectName(id: string): string { return (this.projects || []).find(p => p.id === id)?.name || 'An inspection'; }

  setFrom(projectId: string | null): void {
    this.backend.setModelProject(this.selected.id, projectId).catch(e => this.toastr.error('', e?.message || 'Could not save'));
  }

  /** Look the same way as another viewer (its viewChange). */
  /** Where a built model is first seen from (reconstruction.view, in its mesh's frame) in its tiles' frame, as the
   *  viewer takes it: Obj2Tiles keeps an OBJ's coordinates as glTF's (x, -z, y; api model-findings.ts viewerFrame). */
  viewAttr(m: any): string | null {
    const v = m?.reconstruction?.view;
    if (!Array.isArray(v) || v.length !== 3) { return null; }
    return (m.tiling?.engine === 'obj2tiles' ? [v[0], -v[2], v[1]] : v).join(',');
  }

  showView(v: { position: number[], target: number[] }): void { this.viewerEl?.setView?.(v); }

  /** The asset's tile pass (the tile server checks it): on opening, for models added since, and before it expires. */
  private refreshToken(): void {
    const assetId = this.asset?.id;
    if (!assetId || !this.tilerReady) { return; }
    this.backend.modelPass(assetId).then(p => {
      if (this.asset?.id !== assetId) { return; }
      this.passModels = new Set(p.models);
      this.token = p.token;
      this.cd.markForCheck();
    }).catch(e => console.error('no tile pass', e?.message || e));
  }

  private attachViewer(el: any): void {
    if (!el || el === this.viewerEl) { return; }
    this.viewerEl = el;
    el.addEventListener('model-loaded', () => { this.updateMarkers(); this.focusOnFinding(); this.cd.markForCheck(); });
    if (this.ghost?.status === 'ready') { el.setGhost?.({ ...this.ghost.data, visible: this.ghost.on }); } else { el.setGhost?.(null); }
    el.addEventListener('model-place', (e: any) => this.placed.emit({ model: this.selected, point: e.detail.point }));
    el.addEventListener('model-area', (e: any) => this.placed.emit({ model: this.selected, points: e.detail.points, centroid: e.detail.centroid }));
    el.addEventListener('marker-select', (e: any) => {
      const id = String(e.detail.id || '');
      if (id.startsWith('finding:')) { this.picked = this.f3d?.placed.find(f => `finding:${f.id}` === id) || null; return; }
      this.markerSelect.emit(id);
    });
    el.addEventListener('view-change', (e: any) => this.viewChange.emit(e.detail));
    el.addEventListener('up-change', (e: any) => this.backend.setModelUp(this.selected.id, e.detail.up)
      .then(() => this.toastr.success('', 'Orientation saved for everyone'))
      .catch(err => this.toastr.error('', err?.message || 'Could not save the orientation')));
  }

  flyTo(markerId: string): void { this.viewerEl?.flyTo(markerId); }

  select(m: any, emit = true): void {
    const changed = m?.id !== this.selected?.id;
    if (changed) { this.viewerEl = null; this.f3d = null; this.picked = null; }
    this.selected = m;
    // its findings, when it has cameras: on opening it, and again once a placing finishes
    const stamp = `${m?.id}|${m?.findings3d?.status}|${m?.findings3d?.finishedAt?.toMillis?.() || ''}`;
    if (m?.pipeline === 'v2' && stamp !== this.f3dStamp) { this.f3dStamp = stamp; this.loadFindings(m); }
    this.checkGhost(m, changed);
    this.modelChange.emit(m);
  }

  busy(m: any): boolean { return this.building(m) || ['uploading', 'uploaded', 'queued', 'processing'].includes(m?.tiling?.status); }

  /** Being built from photos (photogrammetry: functions/src/api/reconstructions.ts). */
  building(m: any): boolean { return ['queued', 'processing'].includes(m?.reconstruction?.status); }
  readonly presetText: Record<string, string> = { fast: 'Fast', standard: 'Standard', high: 'High detail' };

  statusText(m: any): string {
    const r = m?.reconstruction;
    if (r && r.status !== 'ready') {
      return r.status === 'failed' ? 'Building failed' : r.status === 'queued' ? 'Waiting to be built' : `Building: ${r.step || 'working'}${r.percent ? ` (${r.percent}%)` : ''}`;
    }
    return ({ uploading: 'Uploading…', uploaded: 'Uploaded', queued: 'Waiting to be tiled', processing: 'Tiling…', failed: 'Tiling failed', ready: 'Ready' } as any)[m?.tiling?.status] || '';
  }

  buildFiles(m: any): { key: string, label: string }[] {
    const f = m?.reconstruction?.files || {};
    return [['report', 'Quality report (PDF)'], ['orthophoto', 'Orthophoto (GeoTIFF)'], ['pointCloud', 'Point cloud (LAZ)']]
      .filter(([k]) => f[k]).map(([key, label]) => ({ key, label })).concat(m?.reconstruction?.cameras?.path ? [{ key: 'cameras', label: 'Cameras (JSON)' }] : []);
  }

  openBuildFile(m: any, name: string): void {
    this.backend.platformApi.models.buildFile(m.id, name).then(r => window.open(r.url, '_blank', 'noopener'))
      .catch(e => this.toastr.error(e?.message || 'Could not open it', 'Built model'));
  }

  gsdText(cm: number): string { return cm < 1 ? `${(cm * 10).toFixed(cm < 0.1 ? 1 : 0)} mm` : `${cm.toFixed(cm < 10 ? 1 : 0)} cm`; }

  areaText(m2: number): string { return m2 >= 10000 ? `${(m2 / 10000).toFixed(1)} ha` : `${Math.round(m2).toLocaleString()} m²`; }
  minutes(s: number): string { return s >= 3600 ? `${(s / 3600).toFixed(1)} h` : `${Math.max(1, Math.round(s / 60))} min`; }

  engineTitle(id: string): string { return this.engines.find(e => e.id === id)?.title || id || ''; }

  mb(bytes: number): string { return (bytes / 1048576).toFixed(1); }

  fileTitle(f: File): string { return f ? f.name.replace(/\.[^.]+$/, '') : ''; }

  upload(): void {
    this.uploading = true;
    this.progress = 0;
    const name = (this.title || this.file.name).trim();
    const link = ['/dashboard/assets', this.asset.id, 'models'];
    const task = this.tasks.start({ title: `3D model: ${name}`, detail: 'Uploading 0 %', progress: 0, link, meta: { kind: 'model', assetId: this.asset.id } });
    const file = this.file;
    const cams = this.camFile;
    let modelId: string = null;
    // one upload at a time for a person (another tab's or page's upload first)
    this.tasks.uploadTurn(task).then(endTurn => this.backend.addModel3d(this.asset, file, { title: this.title, upAxis: null, engine: this.engine, projectId: this.fromProject })
      .pipe(finalize(endTurn)).subscribe(
      r => {
        this.progress = r.progress;
        task.update({ detail: `Uploading ${r.progress} %`, progress: r.progress });
        if (r.modelId) { modelId = r.modelId; task.follow('model-tiling', `models/${r.modelId}`); }      // tiling runs on the server
      },
      e => { this.uploading = false; task.fail(e?.message || 'Upload failed'); },
      () => {
        if (cams && modelId) { this.sendCameras(modelId, name, cams); }
        this.uploading = false; this.adding = false; this.file = null; this.title = ''; this.fromProject = null; this.camFile = null;
      }));
  }

  // ---- the turbine model over a photogrammetry model (functions/src/api/turbine-models.ts turbineOverlay) ----
  ghost: { status: 'loading' | 'ready' | 'none' | 'stale', title?: string, visitId?: string, data?: any, on: boolean, fitting?: boolean } = null;
  private ghostStamp = '';

  /** The asset's turbine model (not one of its visits): what is fitted to a photogrammetry model. */
  get turbineRoot(): any { return (this.allModels || []).find(m => m.kind === 'turbine' && !m.visitOf && !m.deleted) || null; }

  private checkGhost(m: any, changed: boolean): void {
    const built = m?.reconstruction?.status === 'ready' && m?.tiling?.status === 'ready' && m.kind !== 'turbine';
    const fits = built ? (this.allModels || []).filter(t => t.kind === 'turbine' && t.turbine?.fit?.from?.modelId === m.id)
      .map(t => `${t.id}:${t.turbine.fit.fitPath}:${t.source?.path}`).sort().join(',') : '';
    const stamp = built ? `${m.id}|${fits}|${!!this.turbineRoot}` : '';
    if (stamp === this.ghostStamp && !changed) { return; }
    this.ghostStamp = stamp;
    const on = this.ghost?.on ?? true;
    if (!built || (!fits && !this.turbineRoot)) { this.ghost = null; this.viewerEl?.setGhost?.(null); return; }
    if (!fits) { this.ghost = { status: 'none', on }; this.viewerEl?.setGhost?.(null); return; }
    this.ghost = { status: 'loading', on };
    this.backend.platformApi.models.turbineOverlay(m.id).then(r => {
      if (this.selected?.id !== m.id) { return; }
      const data = { positions: new Float32Array(b64(r.positions)), indices: new Uint32Array(b64(r.indices)) };
      this.ghost = { status: 'ready', title: r.title, visitId: r.visitId, data, on };
      this.viewerEl?.setGhost?.({ ...data, visible: on });
      this.cd.markForCheck();
    }).catch(e => {
      if (this.selected?.id === m.id) { this.ghost = { status: e?.status === 409 ? 'stale' : 'none', on }; this.cd.markForCheck(); }
    });
  }

  toggleGhost(): void {
    if (!this.ghost) { return; }
    this.ghost.on = !this.ghost.on;
    this.viewerEl?.setGhostVisible?.(this.ghost.on);
  }

  /** This photogrammetry model's photos placed on the turbine model through its cameras (T2): then drawn over it. */
  fitTurbineTo(m: any): void {
    const root = this.turbineRoot;
    if (!root || !this.ghost) { return; }
    this.ghost.fitting = true;
    this.backend.platformApi.models.alignTurbine(root.id, { from: m.id })
      .then(r => this.tasks.followOnly({ title: `Turbine model fitted to ${m.title || 'the model'}`, link: ['/dashboard/assets', this.asset.id, 'models'] },
                                       'turbine-photos', `models/${r?.modelId || root.id}`))
      .catch(e => { if (this.ghost) { this.ghost.fitting = false; } this.toastr.error(e?.message || 'Could not start', 'Turbine model'); });
  }

  // ---- findings on the model (step C5: functions/src/api/model-findings.ts) ----
  f3d: { status: string | null, placed: any[], notPlaced: number, newer: number, canPlace: boolean, supported: boolean, error: string | null } = null;
  private f3dStamp = '';
  showFindings = true;
  picked: any = null;

  get canPlaceFindings(): boolean { return this.canEdit; }

  private loadFindings(m: any): void {
    if (!(m?.cameras?.status === 'ready' || m?.reconstruction?.status === 'ready')) { this.f3d = null; this.updateMarkers(); return; }
    this.backend.platformApi.models.findings(m.id).then(r => {
      if (this.selected?.id !== m.id) { return; }
      this.f3d = r;
      this.updateMarkers();
      this.focusOnFinding();
      this.cd.markForCheck();
    }).catch(() => { this.f3d = null; this.cd.markForCheck(); });
  }

  readonly sevColours: Record<number, string> = { 3: '#D93A3A', 2: '#E59A1A', 1: '#2F9E6A' };
  sevColour(s: number): string { return this.sevColours[s] || '#4F20F9'; }
  sevText(s: number): string { return ({ 3: 'Severe', 2: 'Moderate', 1: 'Minor' } as any)[s] || 'Severity not set'; }

  /** The viewer's markers: the tags given to this component, and the findings placed on the model. */
  updateMarkers(): void {
    if (!this.viewerEl) { return; }
    const findings = this.showFindings && this.f3d?.supported ? (this.f3d.placed || []).map(f => ({
      // dots only (many findings would bury the model in labels): the class and severity on hover, the rest on a click
      id: `finding:${f.id}`, name: '', title: `${f.defectClass || 'Finding'}${f.severity ? ' · ' + this.sevText(f.severity) : ''}`,
      position: f.point, colour: this.sevColour(f.severity), ...(f.polygon?.length >= 3 ? { polygon: f.polygon } : {}),
    })) : [];
    this.viewerEl.setMarkers([...(this.markers || []), ...findings], this.selectedMarkerId);
  }

  /** The finding asked for (focusFinding): shown and flown to, once. */
  private focusOnFinding(): void {
    const id = this.focusFinding;
    if (!id || this.focused === id || !this.viewerEl?.content) { return; }
    const f = this.f3d?.placed.find(x => x.id === id);
    if (!f) { return; }
    this.focused = id;
    this.picked = f;
    this.viewerEl.setMarkers(this.viewerEl.markers, `finding:${id}`);
    setTimeout(() => this.viewerEl?.flyTo?.(`finding:${id}`), 300);
  }

  placeFindings(): void {
    const m = this.selected;
    this.backend.platformApi.models.placeFindings(m.id)
      .then(r => {
        this.f3d = { ...(this.f3d || {} as any), status: 'queued' };
        if (r?.taskId) { this.tasks.followOnly({ title: `Findings onto ${m.title || 'the model'}`, link: ['/dashboard/assets', this.asset.id, 'models'] }, 'work', `work/${r.taskId}`); }
      })
      .catch(e => this.toastr.error(e?.message || 'Could not start it', 'Findings'));
  }

  openFinding(f: any): void {
    this.router.navigate(['/dashboard/projects', f.projectId, 'review'], { queryParams: { item: f.evidenceId || f.imageId, finding: f.id } });
  }

  /** Build from photos: the inspection and data set chosen here, the form itself in Review (?build=). */
  buildFrom: { projectId: string, path: string, sets: { path: string, name: string, dataType?: string }[] } = null;

  openBuildFrom(): void {
    this.buildFrom = this.buildFrom ? null : { projectId: null, path: null, sets: [] };
    if (this.buildFrom && this.projects?.length === 1) { this.buildFrom.projectId = this.projects[0].id; this.buildSets(this.projects[0].id); }
  }

  buildSets(projectId: string | null): void {
    const f = this.buildFrom;
    f.path = null; f.sets = [];
    if (!projectId) { return; }
    this.backend.dataSetsOf(projectId).then(sets => {
      if (this.buildFrom !== f || f.projectId !== projectId) { return; }
      f.sets = sets.filter(d => d.dataType === 'rgb' || d.dataType === 'thermal' || !d.dataType);
      if (f.sets.length === 1) { f.path = f.sets[0].path; }
    }).catch(() => f.sets = []);
  }

  goBuild(): void {
    const f = this.buildFrom;
    this.router.navigate(['/dashboard/projects', f.projectId, 'review'], { queryParams: { build: f.path } });
  }

  /** The inspection's data sets of photos, to match the cameras to (the visual ones first: what a model is built from). */
  loadSets(projectId: string | null): void {
    this.camProject = projectId;
    this.camSets = [];
    this.camDataSet = null;
    if (!projectId) { return; }
    this.backend.dataSetsOf(projectId).then(sets => {
      if (this.camProject !== projectId) { return; }
      this.camSets = sets.filter(d => !d.dataType || ['rgb', 'thermal', 'other'].includes(d.dataType))
        .sort((a, b) => (a.dataType === 'rgb' ? 0 : 1) - (b.dataType === 'rgb' ? 0 : 1) || a.name.localeCompare(b.name));
      if (this.camSets.length === 1) { this.camDataSet = this.camSets[0].path; }
    }).catch(() => this.camSets = []);
  }

  openCamForm(): void {
    this.camOpen = !this.camOpen;
    this.camFile = null; this.camSoftware = null; this.camShift = '';
    this.loadSets(this.selected?.projectId || null);
  }

  busyCameras(m: any): boolean { return ['uploading', 'queued', 'processing'].includes(m?.cameras?.status); }

  private shiftValue(): number[] | null {
    const v = String(this.camShift || '').trim().split(/[\s,;]+/).filter(Boolean).map(Number);
    return v.length >= 2 && v.every(n => Number.isFinite(n)) ? v.slice(0, 3) : null;
  }

  /** The camera file uploaded for a model, then read on the server (followed in the top bar). */
  private sendCameras(modelId: string, title: string, file: File, onDone?: () => void): void {
    const task = this.tasks.start({ title: `Cameras: ${title}`, detail: 'Uploading 0 %', progress: 0, link: ['/dashboard/assets', this.asset.id, 'models'],
      meta: { kind: 'model', assetId: this.asset.id } });
    const opts = { dataSet: this.camDataSet, software: this.camSoftware, shift: this.camSoftware === 'Agisoft Metashape' ? this.shiftValue() : null };
    this.tasks.uploadTurn(task).then(endTurn => this.backend.addModelCameras(modelId, file, opts).pipe(finalize(endTurn)).subscribe(
      r => {
        this.camProgress = r.progress;
        task.update({ detail: `Uploading ${r.progress} %`, progress: r.progress });
        if (r.done) { task.follow('model-cameras', `models/${modelId}`); }
      },
      e => { this.camUploading = false; task.fail(e?.message || 'Upload failed'); },
      () => { this.camUploading = false; onDone?.(); }));
  }

  uploadCameras(m: any): void {
    this.camUploading = true;
    this.camProgress = 0;
    this.sendCameras(m.id, m.title || 'model', this.camFile, () => { this.camOpen = false; this.camFile = null; });
  }

  openCameras(m: any): void {
    this.backend.platformApi.models.camerasFile(m.id).then(r => window.open(r.url, '_blank', 'noopener'))
      .catch(e => this.toastr.error(e?.message || 'Could not open it', 'Cameras'));
  }

  retile(): void {
    const m = this.selected;
    this.backend.startTiling(m.id, this.engine)
      .then(() => this.tasks.followOnly({ title: `3D model: ${m.title || 'model'}`, link: ['/dashboard/assets', this.asset.id, 'models'] }, 'model-tiling', `models/${m.id}`))
      .catch(e => this.toastr.error('', e?.error?.message || e?.message || 'Could not start'));
  }

  /** Delete the shown model, only when no tags are placed on it and no inspection images are linked to it (checked by the server). */
  async deleteModel(): Promise<void> {
    const m = this.selected;
    const name = m.title || 'this model';
    this.deleting = true;
    const usage = await this.backend.assetItemUsage('model', m.id).catch(e => { this.toastr.error('', e.message); return null; });
    this.deleting = false;
    if (!usage) { return; }
    if (!usage.canDelete) {
      this.toastr.warning(`${usage.reasons.join('; ')}. Remove those first.`, `${name} can't be deleted`, { timeOut: 8000 });
      return;
    }
    this.confirm.open(`Delete ${name} and its stored files? This can't be undone.`, { trueButtonTitle: 'Delete', falseButtonTitle: 'Cancel' })
      .afterClosed().subscribe((ok: boolean) => {
        if (!ok) { return; }
        this.deleting = true;
        this.backend.deleteAssetItem('model', m.id)
          .then(() => this.toastr.success('', 'Model deleted'))
          .catch(e => this.toastr.error('', e.message))
          .finally(() => this.deleting = false);
      });
  }

  makeBaseline(): void {
    this.backend.setBaselineReference(this.asset.id, 'model', this.selected.id)
      .then(() => this.toastr.success('', `${this.selected.title || 'Model'} is now the baseline`))
      .catch(e => this.toastr.error('', e?.message || 'Could not save'));
  }
}
