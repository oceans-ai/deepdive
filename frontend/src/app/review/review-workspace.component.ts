import type { AiLevel } from '../services/platform-api';
import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { combineLatest, from, merge, of, Subject, Subscription } from 'rxjs';
import { distinctUntilChanged, filter, map, shareReplay, switchMap, take, takeUntil } from 'rxjs/operators';
import { displayLevels } from '../models/condition';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { FeaturesService } from '../services/features.service';
import { NarrationBottomSheetComponent } from '../tagging/narration-bottom-sheet/narration-bottom-sheet.component';
import { FindingPanelComponent } from './finding-panel.component';
import { boundsOf, Geometry, ImageScale, lengthOf, lengthText, moved, scaleNote, scaleOf } from './geometry';
import { ImageViewerComponent, PlanOverlay, Tool, ViewerShape } from './image-viewer.component';
import { CaptureView, isThermalImage, isZoomImage, twinsOf, zoomsOf } from './cameras';
import { centreMap, clipToImage, coveredShare, footprint, footprintsOverlap, mapPoints, pixelOf, Pose, poseOf } from './coverage';
import { LayoutBarComponent } from './layout-bar.component';
import { PlantLayoutFile } from '../models/plant-layout';
import { classFits, classMethods, methodOf, methodsText, methodsOf, methodWord, ndtOnly } from '../models/methods';
import { itemMethod } from './data-types';
import { ScanSummaryDialogComponent } from './scan-summary-dialog.component';
import { VideoFrame, VideoPlayerComponent } from './video-player.component';
import { ReviewService, ReviewStatus } from './review.service';
import { TasksService } from '../services/tasks.service';
import { HttpClient } from '@angular/common/http';
import { ActivityService, ActivityTarget } from '../activity/activity.service';
import { DataSetActivityDialogComponent } from '../activity/dataset-activity-dialog.component';
import { paletteCanvas, paletteGradient, rangeText, statsIn, tempAt, TempMap, TempStats, toMap } from './thermal';

/**
 * Reviewing an inspection's data (/dashboard/projects/:projectId/review): the data on the left (by data set, tag or
 * time), the image or video in the middle with drawing and measuring tools, the selected finding or the item's
 * details on the right, and the history of a tag along the bottom. The address keeps the item and finding
 * (?item=…&finding=…). Findings are edited as their own records (review.service.ts).
 */
@Component({
    selector: 'app-review-workspace',
    template: `
    @if (project) {
      <div class="rw" [class.history-folded]="!tagHistoryOpen">
        <app-review-navigator class="rw__nav" [items]="items" [findings]="findings" [tags]="tags" [classes]="classNames" [dataSets]="dataSets"
          [views]="views" [selectedId]="$safeNavigationMigration(current?.id)" [projectId]="projectId" [assetId]="project.assetId" [domain]="project.domain"
        [readOnly]="readOnly" [isManager]="isManager" [canShareViews]="isStaffEditor" [thermal]="project.projectType === 'thermal'" [scans]="scanInspection" [plantLayout]="plantLayout" [pvScan]="pvScan" [model3d]="model3d" [buildFor]="buildFor" [inspectionDate]="project.inspectionDate" [captureView]="captureView" (captureViewChange)="setCaptureView($event)" [commentCounts]="commentCounts" [flaggedIds]="flaggedIds" [startFilter]="startFilter" (dataSetActivity)="dataSetActivity($event)" (scanResults)="scanResults($event)" (pick)="open($event)" (ordered)="order = $event"></app-review-navigator>
        <div class="rw__bar">
          @if (current?.source.collection === 'images') {
            <div class="tools" role="toolbar" aria-label="Tools">
              @for (t of tools; track t) {
                <button type="button" [class.on]="tool === t.key" (click)="setTool(t.key)"
                  [disabled]="readOnly && t.edits" [title]="t.label + ' (' + t.keyName + ')'" [attr.aria-label]="t.label"><mat-icon>{{ t.icon }}</mat-icon></button>
                }
              </div>
            }
            @if (measureLine) {
              <div class="measure">
                Measured {{ measuredText }}@if (imageScale && imageScale.source !== 'manual') {
                <span class="muted">&nbsp;({{ scaleNoteText }})</span>
              }
              @if (!readOnly) {
                · this is <input type="number" min="0" step="any" [(ngModel)]="knownMm" aria-label="Real length in millimetres"> mm
                <button mat-button color="primary" [disabled]="!(knownMm > 0)" (click)="setScale()">{{ imageScale ? 'Correct the scale' : 'Set scale' }}</button>
              }
              @if (!readOnly && current?.source?.collection === 'images') {
                · <input class="measure__name" [(ngModel)]="measureName" placeholder="Name, e.g. Crack span" aria-label="Name of the measurement" data-field="measure-name">
                <button mat-button color="primary" (click)="saveMeasurement()" [disabled]="savingMeasure" data-act="save-measure">Save on the image</button>
              }
              <button mat-icon-button (click)="measureLine = null" aria-label="Clear measurement"><mat-icon>close</mat-icon></button>
            </div>
          }
          @if (!measureLine && current?.savedMeasurements?.length) {
            <div class="measure measure--saved" data-part="saved-measurements">
              <mat-icon>straighten</mat-icon>
              @for (m of current.savedMeasurements; track m.id) {
                <span class="measure__chip" [attr.data-measurement]="m.label || m.id">{{ savedText(m) }}
                  @if (!readOnly) { <button type="button" (click)="removeMeasurement(m)" [attr.aria-label]="'Remove ' + (m.label || 'measurement')">×</button> }</span>
              }
            </div>
          }
          @if (twin) {
            <div class="seg capture" role="radiogroup" aria-label="Thermal and visual images of the capture">
              @for (v of captureViews; track v) {
                <button type="button" role="radio" [attr.aria-checked]="shownView === v.key" [class.on]="shownView === v.key"
                (click)="setCaptureView(v.key)">{{ v.label }}</button>
              }
            </div>
          }
          @if (placedPose(record)) {
            <button type="button" class="align" [class.on]="alignToPlan" (click)="setAlign(!alignToPlan)" [attr.aria-pressed]="alignToPlan"
              title="Turn placed images so the plant's rows point the same way on screen, whichever way the drone flew (display only)">
              <mat-icon>explore</mat-icon> Align to the plan</button>
            }
            @if (isTurbine && current?.source.collection === 'images') {
              <button type="button" class="align" [class.on]="onTurbine" (click)="onTurbine = !onTurbine" [attr.aria-pressed]="onTurbine" data-act="on-turbine"
                title="Where this photo looks on the turbine (say it for photos placed by hand); for a zoom or wide shot, its zoom grid">
                <mat-icon>wind_power</mat-icon> On the turbine</button>
            }
            <span class="spacer"></span>
            @if (loaded) {
              <button mat-stroked-button color="primary" class="ai" [matMenuTriggerFor]="aiMenu"
                [class.blocked]="readOnly">
                <mat-icon>auto_awesome</mat-icon> Run AI</button>
              }
              <mat-menu #aiMenu="matMenu">
                <!-- how good the AI is on the organisation's own checked images (functions/src/api/ai-levels.ts) -->
                @for (l of shownLevels; track l.family) {
                  <div class="ai-note ai-level" mat-menu-item disabled [attr.data-ai-level]="l.level" [title]="l.why">{{ levelLine(l) }}</div>
                }
                <!-- the built-in open-vocabulary detector: a first look at the inspection's classes, no training (the AI plan F4a) -->
                <div class="ai-note" mat-menu-item disabled>First look (open-vocabulary): looks for this inspection's classes by name; proposals to confirm or correct</div>
                @if (current?.source.collection === 'images') {
                  <button mat-menu-item (click)="detect('image')" data-act="detect-image">First look: this image</button>
                }
                @if (current?.folderPath) {
                  <button mat-menu-item (click)="detect('dataSet')" data-act="detect-dataset">First look: this data set ({{ dataSetImages.length }})</button>
                }
                <button mat-menu-item (click)="detect('all')" data-act="detect-all">First look: all images of this inspection</button>
                <!-- the organisation's checker (relearning step 3): its candidates and, on visual images, every module or patch; Professional -->
                @if (!checkerLocked) {
                <div class="ai-note" mat-menu-item disabled>Checker: how likely each candidate is real; on visual images, every module (or patch of a blade, tower...) checked too</div>
                @if (current?.folderPath) {
                  <button mat-menu-item (click)="runChecker('dataSet')" data-act="check-dataset">Checker: this data set ({{ dataSetImages.length }})</button>
                }
                <button mat-menu-item (click)="runChecker('all')" data-act="check-all">Checker: all images of this inspection</button>
                }
                @if (ownModels.length) {
                  <!-- the organisation's own trained models in use (the AI plan F4a part 2c) -->
                  <div class="ai-note" mat-menu-item disabled [title]="'Trained on your reviewed findings: ' + ownModelNames">Your model ({{ ownModelNames }}): trained on your reviewed findings</div>
                  @if (current?.source.collection === 'images') {
                    <button mat-menu-item (click)="detect('image', 'builtin-trained')" data-act="own-image">Your model: this image</button>
                  }
                  @if (current?.folderPath) {
                    <button mat-menu-item (click)="detect('dataSet', 'builtin-trained')" data-act="own-dataset">Your model: this data set ({{ dataSetImages.length }})</button>
                  }
                  <button mat-menu-item (click)="detect('all', 'builtin-trained')" data-act="own-all">Your model: all images of this inspection</button>
                }
                <!-- the organisation's own engines (Admin › AI › Engines): its detectors find, its classifiers score the candidates -->
                @for (e of ownEngines; track e.id) {
                  <mat-divider></mat-divider>
                  <div class="ai-note" mat-menu-item disabled [title]="e.endpoint || ''">{{ e.name }}: {{ e.kind === 'detector' ? 'your detector engine; proposals to confirm or correct' : 'your classifier engine: how likely each candidate is real' }}</div>
                  @if (e.kind === 'detector') {
                    @if (current?.source.collection === 'images') { <button mat-menu-item (click)="detect('image', e.id)" [attr.data-act]="'engine-image-' + e.id">{{ e.name }}: this image</button> }
                    @if (current?.folderPath) { <button mat-menu-item (click)="detect('dataSet', e.id)" [attr.data-act]="'engine-dataset-' + e.id">{{ e.name }}: this data set ({{ dataSetImages.length }})</button> }
                    <button mat-menu-item (click)="detect('all', e.id)" [attr.data-act]="'engine-all-' + e.id">{{ e.name }}: all images of this inspection</button>
                  } @else {
                    @if (current?.folderPath) { <button mat-menu-item (click)="runChecker('dataSet', e.id)" [attr.data-act]="'classifier-dataset-' + e.id">{{ e.name }}: this data set's candidates</button> }
                    <button mat-menu-item (click)="runChecker('all', e.id)" [attr.data-act]="'classifier-all-' + e.id">{{ e.name }}: all candidates of this inspection</button>
                  }
                }
              </mat-menu>
              @if (current) {
                <span class="pos">{{ position }} of {{ order.length }}</span>
              }
              <button mat-icon-button (click)="step(-1)" aria-label="Previous" title="Previous (←)"><mat-icon>chevron_left</mat-icon></button>
              <button mat-icon-button (click)="step(1)" aria-label="Next" title="Next (→)"><mat-icon>chevron_right</mat-icon></button>
            </div>
            <div class="rw__view">
              @if (isThermal && current?.source.collection === 'images') {
                <div class="thermal-bar">
                  @if (tempMap) {
                    <span class="seg small">
                      @for (p of palettes; track p) {
                        <button type="button" [class.on]="palette === p.key" (click)="setPalette(p.key)">{{ p.label }}</button>
                      }
                    </span>
                    @if (palette !== 'camera') {
                      <span class="legend">
                        <span>{{ span.min | number:'1.0-1' }}</span><span class="bar" [style.background]="legend"></span><span>{{ span.max | number:'1.0-1' }} °C</span>
                      </span>
                    }
                    @if (palette !== 'camera') {
                      <label class="fixed"><input type="checkbox" [(ngModel)]="fixedSpan" (ngModelChange)="refreshOverlay()"> Same scale for every image</label>
                    }
                    @if (fixedSpan && palette !== 'camera') {
                      <input type="number" [(ngModel)]="fixedMin" (change)="refreshOverlay()" aria-label="Scale from (°C)"> –
                      <input type="number" [(ngModel)]="fixedMax" (change)="refreshOverlay()" aria-label="Scale to (°C)">
                    }
                    <span class="spacer"></span>
                    @if (readWith; as rw) {
                      <span class="scan read" [title]="'Temperatures read with ' + rw">{{ rw }}</span>
                    }
                    @if (record?.thermal?.scan; as sc) {
                      <span class="scan">{{ sc.reason ? 'Not scanned: ' + sc.reason : 'Scan found ' + sc.found + (sc.found === 1 ? ' hotspot' : ' hotspots') }}@if (sc.limits?.source && !sc.reason) {
                        <span> ({{ sc.limits.source }})</span>
                      }</span>
                    }
                    @if (!readOnly) {
                      <button mat-button (click)="rescan()" [disabled]="scanning">{{ scanning ? 'Scanning…' : 'Scan again' }}</button>
                    }
                  } @else {
                    <span>{{ mapLoading ? 'Loading temperatures…' : 'No temperatures for this image yet.' }}</span>
                    @if (!readOnly && !mapLoading) {
                      <button mat-button (click)="readTemperatures()" [disabled]="reading">{{ reading ? 'Reading…' : 'Read temperatures' }}</button>
                    }
                    @if (!readOnly && !mapLoading && !reading) {
                      <button mat-button (click)="readAllMissing()">All images without them</button>
                    }
                  }
                </div>
              }
              @if (current?.source.collection === 'images' && record?.layout) {
                <app-layout-bar #layoutBar [record]="record" [layout]="plantLayout"
                [file]="plantFile" [readOnly]="readOnly" [imageWidth]="mediumWidth || mediumW" (planChange)="plan = $event" (movingChange)="planMoving = $event"></app-layout-bar>
              }
              @if (loaded && !items.length) {
                @if (project.assetId) {
                  <app-empty-state icon="cloud_upload" title="Nothing uploaded yet" help="upload-data"
                    text="Use Upload (top left) to add this inspection's photos, thermal images, videos or other data as a data set. They appear here to look through and record findings on."></app-empty-state>
                } @else {
                  <p class="empty">This inspection is not part of an asset, so it can only be reviewed in the classic view.</p>
                }
              }
              @if (zoomWide; as w) {
                <div class="zoom-of">
                  <mat-icon>zoom_in</mat-icon> Zoom image of {{ w.title }} · <button type="button" class="link" (click)="open(w)">Back to the wide image</button></div>
                }
                @if (current?.source.collection === 'images') {
                  <div class="pair" [class.side]="sideBySide">
                    <div class="pane">
                      @if (sideBySide) {
                        <div class="pane__label">{{ cameraWord(current) }} · marking here</div>
                      }
                      <app-image-viewer #viewer [src]="imageSrc" [detailSrc]="record?.fileUrl" [shapes]="shapes" [rotation]="rotationOf(record)" [selectedId]="selectedId"
                        [overlay]="overlay" [readout]="tempMap || plan ? readout : null" [plan]="plan" [planMoving]="planMoving"
                        [tool]="tool" [readOnly]="readOnly" [measureLine]="measureLine" (drawn)="draw($event)" (measured)="measured($event)"
                        (snapshot)="snapshot($event)" (select)="selectFinding($event)" (moved)="move($event)"
                      (planMoved)="layoutBar?.nudge($event)" (loaded)="mediumWidth = $event.width; zoomPending()"></app-image-viewer>
                      <ng-container *ngTemplateOutlet="otherCamera; context: { $implicit: current }"></ng-container>
                    </div>
                    @if (sideBySide && other) {
                      <div class="pane">
                        <button type="button" class="pane__label link" (click)="open(other)" title="Mark findings on this image instead">{{ cameraWord(other) }}{{ other !== twin ? ' (not its twin)' : '' }} · mark on this one</button>
                        <app-image-viewer #twinViewer [src]="twinRecord?.mediumFileUrl || twinRecord?.fileUrl" [detailSrc]="twinRecord?.fileUrl" [shapes]="twinShapes" [plan]="twinPlan" [rotation]="rotationOf(twinRecord)" [readOnly]="true" tool="select"
                        (select)="selectOther($event)" (loaded)="twinWidth = $event.width; refreshShapes()"></app-image-viewer>
                        <ng-container *ngTemplateOutlet="otherCamera; context: { $implicit: other }"></ng-container>
                      </div>
                    }
                  </div>
                }
                <!-- side by side, under each image a strip of its own camera's images to show there (choosing one changes the image
                above it): under the thermal image, every thermal image at least half inside the visual one beside it; under the
                visual image, every visual image overlapping the thermal one beside it, even partly (each numbered as outlined on
                the image beside). A thermal image on its own has the visual images over it under it (choosing one shows it beside). -->
                <ng-template #otherCamera let-e>
                  @if (e && isThermalItem(e) && sideBySide && covering.length > 1) {
                    <div class="rw-cover" role="list" aria-label="Thermal images within the visual image">
                      <span class="rw-cover__title" [title]="covering.length + ' thermal images are at least half inside the visual image beside (its twin first), numbered as outlined on it. Choose one to show it here.'">
                        <mat-icon>thermostat</mat-icon>{{ covering.length }}</span>
                        @for (c of covering; track coverId($index, c)) {
                          <button type="button" class="rw-cover__item" role="listitem" [class.on]="c.item.id === shownThermal?.id"
                            (click)="pickCovering(c)" [title]="c.item.title + (c.twin ? ' (its twin)' : '') + (c.findings ? ' · ' + c.findings + ' findings' : '')">
                            @if (c.item.thumbUrl) {
                              <img [src]="c.item.thumbUrl" alt="" loading="lazy" [style.transform]="alignToPlan ? 'rotate(' + c.pose.heading + 'deg)' : null">
                              }<span class="n">{{ c.n }}{{ c.twin ? ' · twin' : '' }}</span>
                              @if (c.findings) {
                                <span class="f">{{ c.findings }}</span>
                              }</button>
                            }
                          </div>
                        }
                        @if (e && overlapping.length && (sideBySide ? !isThermalItem(e) : isThermalItem(e))) {
                          <div class="rw-cover" role="list" aria-label="Visual images overlapping the thermal image">
            <span class="rw-cover__title" [title]="overlapping.length + ' visual ' + (overlapping.length === 1 ? 'image overlaps' : 'images overlap') + (sideBySide
                    ? ' the thermal image beside, even partly (its twin first, then by how much of it each covers), numbered as outlined on it. Choose one to show it here.'
                    : ' this thermal image, even partly (its twin first, then by how much of it each covers). Choose one to show it beside it.')">
                              <mat-icon>photo_camera</mat-icon>{{ overlapping.length }}</span>
                              @for (o of overlapping; track coverId($index, o)) {
                                <button type="button" class="rw-cover__item" role="listitem" [class.on]="sideBySide && o.item.id === visualSide?.item?.id"
                                  (click)="pickOverlapping(o)" [title]="o.item.title + (o.twin ? ' (its twin)' : '') + ' · covers ' + pct(o.share) + ' of this thermal image'">
                                  @if (o.item.thumbUrl) {
                                    <img [src]="o.item.thumbUrl" alt="" loading="lazy" [style.transform]="alignToPlan ? 'rotate(' + o.pose.heading + 'deg)' : null">
                                    }<span class="n">V{{ o.n }}{{ o.twin ? ' · twin' : '' }}</span>
                                    <span class="f share">{{ pct(o.share) }}</span></button>
                                  }
                                </div>
                              }
                            </ng-template>
                            <!-- a capture's zoom images, with its wide (visual) image: outlined on it where they look (from the focal lengths) -->
                            @if (zoomList.length) {
                              <div class="rw-cover rw-zoom" role="list" aria-label="Zoom images of this capture">
                                <span class="rw-cover__title">{{ zoomList.length }} zoom {{ zoomList.length === 1 ? 'image' : 'images' }}</span>
                                @for (z of zoomList; track byItemId(i, z); let i = $index) {
                                  <button type="button" class="rw-cover__item" role="listitem" [class.on]="z.id === current?.id"
                                    (click)="open(z)" [title]="z.title + (zoomFindings(z) ? ' · ' + zoomFindings(z) + ' findings' : '')">
                                    @if (z.thumbUrl) {
                                      <img [src]="z.thumbUrl" alt="" loading="lazy">
                                      }<span class="n">Zoom {{ i + 1 }}</span>
                                      @if (zoomFindings(z); as n) {
                                        <span class="f">{{ n }}</span>
                                      }</button>
                                    }
                                  </div>
                                }
                                @if (sideBySide && twinRecord?.layout) {
                                  <div hidden>
                                    <app-layout-bar [record]="twinRecord" [layout]="plantLayout" [file]="plantFile" [readOnly]="true"
                                    [imageWidth]="twinWidth || twinRecord?.mediumFileSize?.width || 1280" (planChange)="twinPlan = $event"></app-layout-bar>
                                  </div>
                                }
                                @if (current?.source.collection === 'videos' && record) {
                                  <app-video-player #player [record]="record" [frames]="videoFrames"
                                  [readOnly]="readOnly" [capturing]="capturing" (capture)="capture($event)" (openFrame)="openRelated($event)"></app-video-player>
                                }
                              </div>
                              <aside class="rw__side">
                                @if (current) {
                                  <div class="side-tabs" role="tablist">
                                    @for (t of sideTabs; track t) {
                                      <button type="button" role="tab" [class.on]="sideTab === t.key" [attr.aria-selected]="sideTab === t.key" (click)="sideTab = t.key">
                                        {{ t.label }}@if (t.key === 'comments' && openComments($safeNavigationMigration(sideTarget?.id))) {
                                        <span class="n">{{ openComments($safeNavigationMigration(sideTarget?.id)) }}</span>
                                      }</button>
                                    }
                                  </div>
                                }
                                @if (current && sideTab === 'comments') {
                                  <div class="side-pane">
                                    <app-comments [project]="project" [projectId]="projectId" [target]="sideTarget"></app-comments>
                                  </div>
                                }
                                @if (current && sideTab === 'history') {
                                  <div class="side-pane">
                                    <app-history [projectId]="projectId" [targetId]="$safeNavigationMigration(sideTarget?.id)"></app-history>
                                  </div>
                                }
                                @if (sideTab === 'details') {
                                  @if (selected) {
                                    <app-finding-panel #panel [finding]="selected" [classes]="panelClasses" [tags]="tags" [scale]="imageScale"
                                      [temps]="selectedTemps" [people]="people" [mismatch]="mismatchText" [views]="otherViews" [together]="togetherWith" [onModels]="onModels[selected.id] || []" [assetId]="project.assetId" [capturedAt]="captureIso"
                                    [canEdit]="!readOnly" [aiLevel]="selected ? levelOf(selected.kind === 'thermal' ? 'thermal' : 'visual') : null" [assetClass]="org.classIdOf(project.assetId)" (openView)="openView($event)" (back)="selectFinding(null)" (deleted)="selectFinding(null)" (deleteRequest)="deleteSelected()"></app-finding-panel>
                                  }
                                  @if (!selected && current) {
                                    <div class="item">
                                      <h2>{{ current.title }}</h2>
                                      @if (parentItem) {
                                        <p class="parent">{{ current.kind === 'frame' ? 'Frame at ' + clock(current.frameTime) + ' of' : 'Snapshot of' }}
                                          <a (click)="open(parentItem)">{{ parentItem.title }}</a></p>
                                        }
                                        <p class="muted">{{ kindWord }}@if (current.capturedAt?.toDate) {
                                          <span> · {{ current.capturedAt.toDate() | date:'d MMM yyyy, HH:mm' }}</span>
                                        }
                                        @if (current.device?.model) {
                                          <span> · {{ current.device.make }} {{ current.device.model }}</span>
                                        }</p>
                                        <label class="lbl">Review</label>
                                        <div class="seg">
                                          @for (s of statuses; track s) {
                                            <button type="button" [class.on]="(current.reviewStatus || 'unreviewed') === s.key" [disabled]="readOnly"
                                            (click)="setReview(s.key)" [title]="s.title">{{ s.label }}</button>
                                          }
                                        </div>
                                        @if (!readOnly) {
                                          <button mat-flat-button class="next" (click)="reviewedNext()" title="Every defect on this image is marked (Shift+Enter): the AI may learn from it what isn't there">Mark reviewed, next</button>
                                        }
                                        @if (!readOnly) {
                                          <button mat-stroked-button color="warn" class="del" (click)="deleteCurrent()">
                                            <mat-icon>delete_outline</mat-icon> Delete {{ kindWord.toLowerCase() || 'item' }}</button>
                                          }
                                          @if (current.source.collection === 'images' && record?.importedReport?.texts?.length) {
                                            <!-- an imported report's words on this photograph or page: its caption, recommendations, conclusions, notes -->
                                            <div class="from-report" data-part="from-report">
                                              <label class="lbl"><mat-icon>picture_as_pdf</mat-icon> From the report</label>
                                              @for (t of record.importedReport.texts; track $index) {
                                                <p [attr.data-kind]="t.kind"><b>{{ reportTextWord(t.kind) }}</b> {{ t.text }}</p>
                                              }
                                            </div>
                                          }
                                          @if (current.source.collection === 'images' && record) {
                                            <div class="people" data-part="people">
                                              <label><input type="checkbox" [checked]="!!record.showsPeople" (change)="setShowsPeople($any($event.target).checked)"
                                                [disabled]="readOnly" data-field="shows-people"> Shows people</label>
                                              @if (record.showsPeople && !record.blurred) { <span class="muted" data-part="held-back">Held back from clients and reports until blurred.</span> }
                                              @if (record.blurred) { <span class="muted" data-part="blurred">Blurred {{ record.blurred.at | date:'d MMM y' }}.</span> }
                                              @if (record.blurRequest) { <span class="muted">Blurring…</span> }
                                              @if (!readOnly && record.showsPeople && !record.blurRequest) {
                                                <button mat-stroked-button type="button" (click)="blurPeople()" data-act="blur-people"><mat-icon>blur_on</mat-icon> Blur people…</button>
                                              }
                                            </div>
                                          }
                                          @if (current.source.collection === 'images') {
                                            <label class="lbl">{{ org.terms.finding.plural }} ({{ captureTotal }})</label>
                                            @if (captureOthers.length) {
                                              <p class="muted split">{{ captureSplitText }}</p>
                                            }
                                            @if (!captureTotal) {
                                              <p class="muted">None marked. {{ readOnly ? '' : 'Choose a tool above and draw on the image.' }}</p>
                                            }
                                            @if (captureOthers.length && imageFindings.length) {
                                              <p class="sub">On this {{ thisImageWord }} ({{ imageFindings.length }})</p>
                                            }
                                            @for (f of imageFindings; track f) {
                                              <button type="button" class="frow" (click)="zoomToFinding(f)" [attr.data-id]="f.id" title="Select it and zoom to it">
                                                <span class="sw" [style.background]="colourOf(f)"></span> {{ f.defectClass }}
                                                <span class="muted">{{ f.severityLabel || (f.severity ? 'Level ' + f.severity : 'severity not set') }}</span>
                                                @if (f.reviewStatus && f.reviewStatus !== 'unreviewed') {
                                                  <span class="rv">{{ f.reviewStatus }}</span>
                                                }
                                              </button>
                                            }
                                            @for (g of captureOthers; track byOtherId($index, g)) {
                                              <p class="sub">On its {{ g.word }} ({{ g.findings.length }})</p>
                                              @for (f of g.findings; track f) {
                                                <div class="frow other split" [attr.data-id]="f.id">
                                                  <button type="button" class="seen-at" (click)="zoomOther(g, f)" [title]="'Zoom to it on the ' + g.word">
                                                    <span class="sw" [style.background]="colourOf(f)"></span> {{ f.defectClass }}
                                                    <span class="muted">{{ f.severityLabel || (f.severity ? 'Level ' + f.severity : 'severity not set') }}</span>
                                                    @if (f.reviewStatus && f.reviewStatus !== 'unreviewed') {
                                                      <span class="rv">{{ f.reviewStatus }}</span>
                                                    }
                                                  </button>
                                                  <button type="button" class="seen-go" (click)="openZoomed(g.item, f.id)" [title]="'Open the ' + g.word + ' with this finding'"
                                                    [attr.aria-label]="'Open the ' + g.word"><mat-icon class="go">arrow_forward</mat-icon></button>
                                                </div>
                                              }
                                            }
                                            @if (seenHere.length) {
                                              <p class="sub" title="Filed on the image where each is seen best (nearest its centre); in view here too, dashed on the image">Seen here, filed on another image ({{ seenHere.length }})</p>
                                              @for (x of seenHere; track x.f.id) {
                                                <!-- the text: zoom to it in this image; the arrow (or its outline on the image): the image it is filed on -->
                                                <div class="frow other seen split" [class.on]="seenFocus === x.f.id" [attr.data-id]="x.f.id">
                                                  <button type="button" class="seen-at" (click)="focusSeen(x)" [title]="'Zoom to it in this image'">
                                                    <span class="sw" [style.background]="colourOf(x.f)"></span> {{ x.f.defectClass }}
                                                    <span class="muted">{{ x.f.module?.id || x.item.title }}</span>
                                                  </button>
                                                  <button type="button" class="seen-go" (click)="openSeen(x)" [title]="'Open ' + x.item.title + ', where it is filed'"
                                                    [attr.aria-label]="'Open ' + x.item.title"><mat-icon class="go">arrow_forward</mat-icon></button>
                                                </div>
                                              }
                                            }
                                            @if (twinCameraFindings; as oc) {
                                              <p class="muted split other-cam">{{ oc.n }} more on its {{ oc.word }} ·
                                                <button type="button" class="link" (click)="setCaptureView('side')">Side by side</button></p>
                                            }
                                            <label class="lbl">Scale</label>
                                            <p class="muted">{{ imageScale ? (imageScale.mmPerPx | number:'1.0-3') + ' mm per pixel, ' + scaleNoteText : 'Not known: measure something of known length to set it.' }}</p>
                                            @if (imageScale && imageScale.source !== 'manual') {
                                              <p class="muted">A broad figure, not a survey: measure something of known length to correct it.</p>
                                            }
                                            @if (!readOnly && imageScale?.source === 'manual' && current.autoScale?.mmPerPx) {
                                              <button mat-button color="primary" (click)="clearScale()">
                                              Use the {{ autoScaleName }} scale ({{ current.autoScale.mmPerPx | number:'1.0-3' }} mm per pixel)</button>
                                            }
                                          }
                                          @if (current.source.collection === 'videos') {
                                            <label class="lbl">Tags in its frames ({{ videoTags.length }})</label>
                                            @if (!videoTags.length) {
                                              <p class="muted">{{ videoFrames.length ? 'None of its frames is at a tag yet.' : 'No frames captured yet: capture one, then mark it.' }}</p>
                                            }
                                            @for (t of videoTags; track t) {
                                              <div class="vtag">
                                                <span class="vtag__name"><mat-icon>sell</mat-icon>{{ t.name }}</span>
                                                @for (f of t.frames; track f) {
                                                  <button type="button" class="tchip" (click)="player?.seek(f.time)" [title]="'Go to ' + clock(f.time)">{{ clock(f.time) }}</button>
                                                }
                                              </div>
                                            }
                                            <label class="lbl">{{ org.terms.finding.plural }} in its frames ({{ videoFindingCount }})</label>
                                            @if (!videoFindingCount) {
                                              <p class="muted">None marked on its frames.</p>
                                            }
                                            @for (f of videoFrames; track f) {
                                              @for (x of f.findings; track x) {
                                                <button type="button" class="frow" (click)="player?.seek(f.time)" [title]="'Go to ' + clock(f.time)">
                                                  <span class="tm">{{ clock(f.time) }}</span><span class="sw" [style.background]="x.colour"></span> {{ x.label }}
                                                </button>
                                              }
                                            }
                                          }
                                          <app-evidence-panel [embedded]="true" [collection]="current.source.collection" [sourceId]="current.source.id"
                                          (editNarration)="editNarration()" (openItem)="openRelated($event)"></app-evidence-panel>
                                        </div>
                                      }
                                    }
                                  </aside>
                                  <app-tag-timeline class="rw__time" [assetId]="project.assetId" [tagId]="timelineTagId" [choices]="timelineChoices"
                                  [projectId]="projectId" [selectedId]="$safeNavigationMigration(current?.id)" (tagChange)="timelineTagId = $event" (open)="openFromTimeline($event)"
                                  [expanded]="tagHistoryOpen" (expandedChange)="setTagHistory($event)"></app-tag-timeline>
                                </div>
                                @if (onTurbine && isTurbine && current?.source.collection === 'images') {
                                  <div class="turbine-over" role="dialog" aria-label="On the turbine" data-part="on-turbine">
                                    <div class="turbine-over__head"><b>On the turbine</b>
                                      <span class="muted">Its zoom grid, or where this photo looks on a blade or the tower</span><span class="spacer"></span>
                                      <button mat-icon-button (click)="onTurbine = false" aria-label="Close"><mat-icon>close</mat-icon></button></div>
                                    <app-blade-photos [projectId]="projectId" [focusImageId]="current.source.id" [canEdit]="!readOnly" (openItem)="openFromTurbine($event)"></app-blade-photos>
                                  </div>
                                }
                              }`,
    styles: [`
    .from-report { margin: 8px 0; padding: 6px 8px; border-left: 3px solid var(--dd-line); } .from-report p { margin: 4px 0; font-size: .86rem; }
    .from-report .lbl { display: inline-flex; align-items: center; gap: 4px; } .from-report mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .people { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 8px 0; } .people label { display: inline-flex; gap: 6px; align-items: center; }
    :host { display: block; height: 100%; }
    .turbine-over { position: fixed; top: 72px; right: 24px; bottom: 24px; width: min(1040px, calc(100vw - 48px)); overflow: auto; z-index: 60;
                    background: var(--dd-bg); border: 1px solid var(--dd-line); border-radius: 8px; box-shadow: 0 8px 32px rgba(0,0,0,.25); padding: 10px 14px; }
    .turbine-over__head { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; font-size: 0.86rem; }
    .turbine-over__head .muted { color: var(--dd-ink-2); font-size: 0.8rem; }
    .turbine-over__head .spacer { flex: 1; }
    .rw { display: grid; grid-template-columns: 280px minmax(0, 1fr) 340px; grid-template-rows: auto minmax(0, 1fr) 170px; height: 100%; font-family: var(--dd-font); }
    .rw.history-folded { grid-template-rows: auto minmax(0, 1fr) 44px; }
    .rw__nav { grid-row: 1 / 4; grid-column: 1; min-height: 0; min-width: 0; overflow: hidden; }
    .rw__bar { grid-row: 1; grid-column: 2; display: flex; align-items: center; gap: 6px; padding: 4px 8px; background: var(--dd-surface); border-bottom: 1px solid var(--dd-line); flex-wrap: wrap; }
    .rw__view { grid-row: 2; grid-column: 2; position: relative; min-height: 0; background: #1d2023; display: flex; flex-direction: column; }
    /* the bars sit above the image, not over it, so a fitted image is centred in the space that can be seen */
    .rw__view > app-video-player, .rw__view > .pair { flex: 1 1 0; min-height: 0; height: auto; }
    .rw-cover { flex: none; display: flex; flex-direction: row; flex-wrap: nowrap; height: auto; align-items: center; gap: 6px; overflow-x: auto; padding: 4px 6px; background: #2a2e32; }
    .rw-cover__title { flex: none; color: #e3e3e3; font-size: 0.74rem; margin-right: 4px; display: inline-flex; align-items: center; gap: 2px; cursor: help; }
    .rw-cover__title mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .align { display: inline-flex; align-items: center; gap: 4px; margin-left: 8px; border: 1px solid var(--dd-line); background: var(--dd-surface); border-radius: var(--dd-radius);
             padding: 3px 10px; color: var(--dd-ink-2); font-size: 0.8rem; font-family: inherit; cursor: pointer; }
    .align mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .align.on { border-color: var(--dd-primary); color: var(--dd-primary); background: var(--dd-bg); font-weight: 600; }
    .rw-cover__item { flex: none; position: relative; overflow: hidden; border: 2px solid transparent; border-radius: 4px; padding: 0; background: var(--dd-ink); cursor: pointer; }
    .rw-cover__item.on { border-color: var(--dd-primary); }
    .rw-cover__item img { display: block; height: 52px; width: auto; border-radius: 2px; }
    .rw-cover__item .n { position: absolute; left: 2px; top: 2px; background: rgba(0,0,0,.65); color: #fff; font-size: 0.68rem; padding: 0 4px; border-radius: 3px; }
    .rw-cover__item .f { position: absolute; right: 2px; bottom: 2px; background: #ff9800; color: var(--dd-ink); font-size: 0.68rem; font-weight: 600; padding: 0 4px; border-radius: 8px; }
    .rw-cover__item .f.share { background: rgba(0,0,0,.65); color: #fff; font-weight: 400; }
    .zoom-of { flex: none; display: flex; align-items: center; gap: 4px; padding: 4px 10px; background: #2a2e32; color: #e3e3e3; font-size: 0.78rem; }
    .zoom-of mat-icon { font-size: 16px; width: 16px; height: 16px; } .zoom-of .link { color: #b9c1ff; border: 0; background: none; cursor: pointer; padding: 0; font: inherit; }
    .pair { display: flex; gap: 2px; } .pane { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; }
    .pane > app-image-viewer { flex: 1 1 0; min-height: 0; height: auto; }
    .pane__label { flex: none; font-size: 0.74rem; color: #e3e3e3; background: #2a2e32; padding: 3px 8px; border: 0; text-align: left; font-family: inherit; }
    .pane__label.link { cursor: pointer; color: #b9c1ff; } .pane__label.link:hover { color: #fff; }
    .seg.capture { display: inline-flex; border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; }
    .seg.capture button { border: 0; background: var(--dd-surface); padding: 3px 10px; font-size: 0.78rem; font-family: inherit; color: var(--dd-ink-2); cursor: pointer; }
    .seg.capture button.on { background: var(--dd-primary); color: var(--dd-on-primary); }
    .rw__side { grid-row: 1 / 4; grid-column: 3; background: var(--dd-surface); border-left: 1px solid var(--dd-line); overflow: auto; }
    .item .del { display: block; margin-top: 8px; font-size: 0.8rem; line-height: 30px; }
    .item .del mat-icon { font-size: 16px; width: 16px; height: 16px; vertical-align: -3px; }
    .rw__time { grid-row: 3; grid-column: 2; min-width: 0; }
    .tools { display: flex; gap: 2px; }
    .tools button { border: 1px solid transparent; background: none; border-radius: 4px; padding: 4px; line-height: 0; color: var(--dd-ink-2); }
    .tools button.on { background: var(--dd-primary-soft); border-color: var(--dd-primary); color: var(--dd-primary); }
    .tools button[disabled] { opacity: 0.35; }
    .measure { display: flex; align-items: center; gap: 6px; font-size: 0.8rem; background: var(--dd-primary-soft); border-radius: 4px; padding: 0 0 0 8px; }
    .measure__name { width: 150px; font: inherit; font-size: 0.8rem; padding: 2px 6px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); color: var(--dd-ink); }
    .measure--saved { background: transparent; flex-wrap: wrap; padding: 0; }
    .measure--saved mat-icon { font-size: 16px; width: 16px; height: 16px; color: #b07c00; }
    .measure__chip { border: 1px solid #ffb300; border-radius: 10px; padding: 0 4px 0 8px; display: inline-flex; gap: 2px; align-items: center; }
    .measure__chip button { border: 0; background: transparent; cursor: pointer; color: var(--dd-ink-2); font-size: 0.9rem; line-height: 1; }
    .measure input { width: 70px; border: 1px solid var(--dd-line); border-radius: 3px; padding: 2px 4px; }
    .ai { border-radius: var(--dd-radius-sm); line-height: 30px; } .ai.blocked { color: var(--dd-ink-2); border-color: var(--dd-line); }
    /* the menu is drawn outside this component; menu items are capitalised app-wide, not this sentence */
    ::ng-deep .ai-level { font-weight: 600; color: var(--dd-ink-1) !important; opacity: 1 !important; }
    ::ng-deep .ai-note { text-transform: none !important; } ::ng-deep .ai-note { font-size: 0.75rem; white-space: normal; line-height: 1.3; height: auto; padding: 6px 16px; }
    .spacer { flex: 1; } .pos { font-size: 0.8rem; color: var(--dd-ink-2); }
    .thermal-bar { flex: none; position: relative; z-index: 3; display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
                   background: rgba(255, 255, 255, 0.95); font-size: 0.78rem; padding: 4px 10px; border-bottom: 1px solid var(--dd-line); }
    .seg.small button { border: 1px solid var(--dd-line); background: var(--dd-surface); padding: 1px 8px; font-size: 0.76rem; }
    .seg.small button.on { border-color: var(--dd-primary); background: var(--dd-primary-soft); color: var(--dd-primary-hover); font-weight: 600; }
    .legend { display: inline-flex; align-items: center; gap: 4px; } .legend .bar { width: 110px; height: 10px; border-radius: 2px; }
    .fixed { display: inline-flex; align-items: center; gap: 3px; margin: 0; }
    .thermal-bar input[type=number] { width: 60px; border: 1px solid var(--dd-line); border-radius: 3px; padding: 1px 3px; }
    .scan { color: var(--dd-ink-2); }
    .empty { color: #e3e3e3; padding: 24px; }
    .item { padding: 12px 16px 20px; font-size: 0.86rem; }
    .side-tabs { display: flex; border-bottom: 1px solid var(--dd-line); position: sticky; top: 0; background: var(--dd-surface); z-index: 2; }
    .side-tabs button { flex: 1; border: none; background: none; padding: 9px 0; font-size: 0.8rem; color: var(--dd-ink-2); border-bottom: 2px solid transparent; }
    .side-tabs button.on { color: var(--dd-primary); border-bottom-color: var(--dd-primary); font-weight: 600; }
    .side-tabs .n { margin-left: 4px; background: #fab219; color: var(--dd-ink); border-radius: 8px; padding: 0 5px; font-size: 0.7rem; }
    .side-pane { padding: 10px 16px 20px; }
    .parent { margin: 0 0 4px; font-size: 0.82rem; } .parent a { color: var(--dd-primary); cursor: pointer; }
    .item h2 { font-size: 0.95rem; font-weight: 600; margin: 0 0 2px; word-break: break-all; }
    .muted { color: var(--dd-ink-2); font-size: 0.8rem; margin: 0; }
    .lbl { display: block; font-size: 0.74rem; font-weight: 600; text-transform: uppercase; color: var(--dd-ink-2); margin: 14px 0 4px; }
    .seg { display: flex; gap: 6px; flex-wrap: wrap; }
    .seg button { border: 1px solid var(--dd-line); background: var(--dd-surface); border-radius: 14px; padding: 3px 10px; font-size: 0.8rem; }
    .seg button.on { border-color: var(--dd-primary); background: var(--dd-primary-soft); color: var(--dd-primary-hover); font-weight: 600; }
    .next { margin-top: 10px; background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); }
    .sub { margin: 8px 0 2px; font-size: 0.74rem; font-weight: 600; color: var(--dd-ink-2); }
    .split { margin-top: -2px; }
    .frow.other .go { margin-left: auto; font-size: 16px; width: 16px; height: 16px; color: var(--dd-primary); }
    .frow { display: flex; align-items: center; gap: 6px; width: 100%; border: none; background: none; padding: 4px 0; text-align: left; font-size: 0.84rem; border-top: 1px solid var(--dd-line); }
    .frow.split { padding: 0; }
    .frow.split.on { background: var(--dd-primary-soft); }
    .frow.split .seen-at { flex: 1; display: flex; align-items: center; gap: 6px; min-width: 0; border: 0; background: none; padding: 4px 0; text-align: left; font: inherit; color: inherit; cursor: zoom-in; }
    .frow.split .seen-go { flex: none; display: flex; align-items: center; border: 0; background: none; padding: 4px 6px; cursor: pointer; border-radius: 3px; }
    .frow.split .seen-go:hover { background: var(--dd-primary-soft); }
    .frow:hover { color: var(--dd-primary); }
    .tm { font-variant-numeric: tabular-nums; color: var(--dd-ink-2); font-size: 0.76rem; min-width: 34px; }
    .vtag { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 4px 0; border-top: 1px solid var(--dd-line); }
    .vtag__name { display: inline-flex; align-items: center; gap: 3px; flex: 1 1 100%; font-size: 0.84rem; }
    .vtag__name mat-icon { font-size: 15px; width: 15px; height: 15px; color: var(--dd-primary); }
    .tchip { border: 1px solid var(--dd-line); background: var(--dd-primary-soft); color: var(--dd-primary-hover); border-radius: 10px; padding: 0 7px; font-size: 0.74rem; }
    .sw { width: 10px; height: 10px; border-radius: 50%; flex: none; }
    .rv { margin-left: auto; font-size: 0.7rem; color: var(--dd-ok); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ReviewWorkspaceComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('viewer') viewer: ImageViewerComponent;
  @ViewChild('panel') panel: FindingPanelComponent;
  @ViewChild('player') player: VideoPlayerComponent;

  tools: { key: Tool, label: string, icon: string, keyName: string, edits: boolean }[] = [
    { key: 'select', label: 'Select and move', icon: 'near_me', keyName: 'V', edits: false },
    { key: 'rectangle', label: 'Rectangle', icon: 'crop_square', keyName: 'R', edits: true },
    { key: 'polygon', label: 'Polygon (irregular shape)', icon: 'change_history', keyName: 'P', edits: true },
    { key: 'circle', label: 'Circle', icon: 'radio_button_unchecked', keyName: 'C', edits: true },
    { key: 'line', label: 'Line', icon: 'timeline', keyName: 'L', edits: true },
    { key: 'point', label: 'Point', icon: 'place', keyName: 'O', edits: true },
    { key: 'measure', label: 'Measure', icon: 'straighten', keyName: 'M', edits: false },
    { key: 'snapshot', label: 'Snapshot of an area', icon: 'crop', keyName: 'S', edits: true },
  ];
  /** An image reviewed (or checked) has every defect on it marked: training takes "nothing here" examples only from
   *  such images (an unmarked defect on one would teach the AI it isn't there). */
  statuses: { key: ReviewStatus, label: string, title: string }[] = [
    { key: 'unreviewed', label: 'Not reviewed', title: 'Not looked at yet, or not every defect on it marked' },
    { key: 'reviewed', label: 'Reviewed', title: 'Every defect on this image is marked: the AI may learn from it what isn\'t there' },
    { key: 'checked', label: 'Checked', title: 'Reviewed, and checked by a second person: every defect on it is marked' }];

  projectId: string;
  project: any;
  readOnly = true;
  private permsFor = '';
  /** The organisation's own detector and classifier engines (Admin › AI › Engines), offered under Run AI. */
  ownEngines: any[] = [];
  private enginesFor: string | null = null;
  /** The inspection the caller may contribute to without a team role (its organisation's roles or a grant). */
  private contributes = '';
  loaded = false;
  items: any[] = [];
  findings: any[] = [];
  tags: any[] = [];
  classes: any[] = [];
  folders: Record<string, string> = {};
  dataSets: any[] = [];            // { path, name, note, createdAt } (projects/{id}/folders, plus older nested folders)
  views: any[] = [];
  order: any[] = [];
  current: any = null;
  /** The current item's capture time (as kept: the camera's local time), for the sensors at the finding's tags. */
  get captureIso(): string | null { const d = this.current?.capturedAt?.toDate ? this.current.capturedAt.toDate() : null; return d && !isNaN(d.getTime()) ? d.toISOString() : null; }
  record: any = null;            // the image or video record of the current item
  selectedId: string = null;
  tool: Tool = 'select';
  measureLine: number[] = null;
  knownMm: number = null;
  mediumWidth = 0;
  pvScan = true;                 // the asset's PV module scan switched on (industry packs P5)
  model3d = false;               // 3D models switched on for the asset's kind: a data set can be built into one
  plantLayout: any = null;       // the asset's plant layout in use, and its file (modules drawn over placed images)
  plantFile: PlantLayoutFile = null;
  plan: PlanOverlay = null;
  /** A capture's twin images (cameras.ts): which is shown, the twin's record, overlay and findings beside it. */
  captureView: CaptureView = (() => { try { return (localStorage.getItem('review.captureView') as CaptureView) || 'thermal'; } catch { return 'thermal'; } })();
  captureViews: { key: CaptureView, label: string }[] = [{ key: 'thermal', label: 'Thermal' }, { key: 'visual', label: 'Visual' }, { key: 'side', label: 'Side by side' }];
  twinRecord: any = null;
  twinPlan: PlanOverlay = null;
  twinShapes: ViewerShape[] = [];
  twinWidth = 0;
  private twinSub: any = null;
  private twinFor: any = null;
  private twinMap = new Map<string, any>();
  /** Side by side: the visual image kept beside a thermal image chosen from those it covers (not that one's twin). */
  private anchor: any = null;
  /** The thermal images the visual one covers: { item, n, twin, findings, pose, w }, by how much they lie in it. */
  covering: { item: any, n: number, twin: boolean, findings: number, pose: Pose, w: number }[] = [];
  /** Each thermal data set's images' placements and medium widths (read once, for side by side). */
  private placements = new Map<string, Promise<Map<string, { pose: Pose, w: number }>>>();
  private coverKey = '';
  /** Findings filed on the data set's other placed images whose place is in this one (the user, 2026-11-19: a string
   *  seen offline in an image, filed on another, its best view): mapped into this image through both placements. */
  seenHere: { f: any, item: any, points: number[], exact?: boolean }[] = [];
  private seenKey = '';
  /** A thermal image open: the visual images overlapping it (pose and placed width to outline them; share: how much of
   *  the thermal image each covers). */
  overlapping: { item: any, n: number, twin: boolean, share: number, pose: Pose, w: number }[] = [];
  private overlapKey = '';
  /** Each capture's zoom images with its wide one (cameras.ts zoomsOf), kept for the items and data sets it was made of. */
  private zoomMap: { wide: Map<string, any[]>, of: Map<string, any> } = { wide: new Map(), of: new Map() };
  private zoomMapOf: any[] = [];
  /** Zoom images' records (their focal length, for the outline), read once. */
  private zoomRecords = new Map<string, any>();
  private get zooms(): { wide: Map<string, any[]>, of: Map<string, any> } {
    if (this.zoomMapOf[0] !== this.items || this.zoomMapOf[1] !== this.dataSets) {
      this.zoomMap = zoomsOf(this.items, this.dataSets); this.zoomMapOf = [this.items, this.dataSets];
    }
    return this.zoomMap;
  }
  /** The wide image a zoom image open was taken with. */
  get zoomWide(): any { return isZoomImage(this.current) ? this.zooms.of.get(this.current.id) || null : null; }
  /** The zoom images of the wide image on screen (open, beside a thermal one, or the one a zoom image open belongs to). */
  get zoomList(): any[] {
    const wide = this.zoomWide || this.visualSide?.item || (isZoomImage(this.current) || isThermalImage(this.current) ? null : this.current);
    return wide ? this.zooms.wide.get(wide.id) || [] : [];
  }
  /**
   * The capture's other images with findings, as the list counts them (review-navigator captureFindings): its twin
   * by the other camera and its zoom images, so the Details panel accounts for the number the list shows.
   */
  get captureOthers(): { item: any, word: string, findings: any[] }[] {
    const c = this.current;
    if (c?.source?.collection !== 'images') { return []; }
    const wide = isZoomImage(c) ? this.zoomWide : isThermalImage(c) ? this.twin : c;
    const members = [wide, wide ? this.twinOf(wide.id) : null, ...(wide ? this.zooms.wide.get(wide.id) || [] : [])]
      .filter((x, i, a) => x && x.id !== c.id && a.findIndex(y => y && y.id === x.id) === i);
    return members.map(item => ({ item, word: isZoomImage(item) ? 'zoom image ' + item.title : isThermalImage(item) ? 'thermal image' : 'visual image',
                                  findings: this.findings.filter(f => f.imageId === item.source?.id)
                                    .sort((a, b) => (b.severity || 0) - (a.severity || 0) || String(a.defectClass).localeCompare(String(b.defectClass))) }))
      .filter(g => g.findings.length && this.inView(g.item));
  }
  /** Whether a capture's image is the view's camera (Thermal: thermal images; Visual: visual and zoom; Side by side: all). */
  private inView(item: any): boolean {
    const v = this.shownView;
    return v === 'side' || (v === 'thermal') === isThermalImage(item);
  }
  /** The findings on the capture's images of the other camera, which the view leaves out ("3 on its thermal image"). */
  get twinCameraFindings(): { word: string, n: number } | null {
    const c = this.current;
    if (c?.source?.collection !== 'images' || this.shownView === 'side') { return null; }
    const wide = isZoomImage(c) ? this.zoomWide : isThermalImage(c) ? this.twin : c;
    const members = [wide, wide ? this.twinOf(wide.id) : null, ...(wide ? this.zooms.wide.get(wide.id) || [] : [])]
      .filter((x, i, a) => x && x.id !== c.id && a.findIndex(y => y && y.id === x.id) === i && !this.inView(x));
    const n = members.reduce((k, item) => k + this.findings.filter(f => f.imageId === item.source?.id).length, 0);
    return n ? { word: this.shownView === 'visual' ? 'thermal image' : 'visual image', n } : null;
  }
  get captureTotal(): number { return this.imageFindings.length + this.captureOthers.reduce((n, g) => n + g.findings.length, 0); }
  /** "2 on this thermal image, 4 on its visual image". */
  get captureSplitText(): string {
    return [`${this.imageFindings.length} on this ${this.thisImageWord}`,
            ...this.captureOthers.map(g => `${g.findings.length} on its ${g.word}`)].join(', ');
  }
  get thisImageWord(): string { return isZoomImage(this.current) ? 'zoom image' : isThermalImage(this.current) ? 'thermal image' : 'visual image'; }
  byOtherId(_: number, g: any): string { return g.item.id; }
  zoomFindings(z: any): number { return this.findings.filter(f => f.imageId === z.source?.id).length; }
  byItemId(_: number, e: any): string { return e.id; }

  /** Placed images turned by their heading, so the plan's up is up on screen (a display choice, kept per browser). */
  alignToPlan = (() => { try { return localStorage.getItem('review.alignToPlan') === 'true'; } catch { return false; } })();
  placedPose(r: any): Pose | null { return poseOf(r?.layout); }
  /** How far to turn an image on screen: its placed heading (drawing up = image up after turning), when aligning. */
  rotationOf(r: any): number { const p = this.alignToPlan ? poseOf(r?.layout) : null; return p ? Math.round(p.heading * 10) / 10 : 0; }
  setAlign(on: boolean): void {
    this.alignToPlan = on;
    try { localStorage.setItem('review.alignToPlan', String(on)); } catch { }
  }
  private twinMapOf: any[] = [];
  planMoving = false;
  @ViewChild('layoutBar') layoutBar: LayoutBarComponent;
  capturing = false;
  timelineTagId: string = null;
  private lastClass: string = null;

  // ---------- comments and history ----------
  sideTabs = [{ key: 'details', label: 'Details' }, { key: 'comments', label: 'Comments' }, { key: 'history', label: 'History' }];
  sideTab: 'details' | 'comments' | 'history' = 'details';
  /** Open comment threads by what they are about (finding id, evidence id, data set path). */
  commentCounts: Record<string, number> = {};
  people: { uid: string, name: string }[] = [];
  private peopleFor: string = null;

  /** What the right panel's comments and history are about: the selected finding, else the item. */
  get sideTarget(): ActivityTarget {
    if (!this.current) { return null; }
    const key = `${this.current.id}|${this.selected?.id || ''}|${this.selected?.defectClass || ''}`;
    if (key !== this.sideKey) {
      this.sideKey = key;
      this.sideValue = this.selected
        ? { type: 'finding', id: this.selected.id, label: `${this.selected.defectClass} on ${this.current.title}`, item: this.current.id }
        : { type: this.current.kind === 'video' ? 'video' : 'image', id: this.current.id, label: this.current.title, item: this.current.id };
    }
    return this.sideValue;
  }
  private sideKey: string = null;
  private sideValue: ActivityTarget = null;

  openComments(id: string): number { return id ? this.commentCounts[id] || 0 : 0; }

  scanResults(d: any): void {
    this.dialog.open(ScanSummaryDialogComponent, { width: '720px', maxWidth: '95vw', maxHeight: '90vh', data: { dataSet: d, items: this.items, open: (e: any) => this.open(e), projectId: this.projectId, readOnly: this.readOnly } });
  }

  dataSetActivity(d: any): void {
    this.dialog.open(DataSetActivityDialogComponent, { width: '560px', maxWidth: '95vw',
      data: { project: this.project, projectId: this.projectId, target: { type: 'dataset', id: d.path, label: d.name || 'Data set' } } });
  }

  // ---------- thermal ----------
  tempMap: TempMap = null;
  mapLoading = false;
  reading = false;
  scanning = false;
  overlay: HTMLCanvasElement = null;
  palettes: { key: 'camera' | 'iron' | 'grey', label: string }[] = [{ key: 'iron', label: 'Iron' }, { key: 'grey', label: 'Grey' }, { key: 'camera', label: "Camera's image" }];
  palette: 'camera' | 'iron' | 'grey' = 'iron';
  fixedSpan = false;
  fixedMin: number = null;
  fixedMax: number = null;
  private mapFor: string = null;
  private maps = new Map<string, TempMap>();
  private recordSub: Subscription;
  private wanted: { item: string, finding: string } = { item: null, finding: null };
  private reload$ = new Subject<void>();
  private destroy$ = new Subject<void>();

  constructor(private host: ElementRef, private route: ActivatedRoute, private router: Router, private backend: BackendService, private review: ReviewService,
              public org: OrgContextService, private confirm: ConfirmDialog,
              private toastr: ToastrService, private tasks: TasksService, private dialog: MatDialog, private http: HttpClient,
              private activity: ActivityService, private features: FeaturesService) { }

  /** The navigator's filter from the address (?day=: a daily report's link to the findings of that day). */
  startFilter: any = null;
  onModels: Record<string, { modelId: string, title: string }[]> = {};
  /** The organisation's trained models in use for this inspection's kind of asset. */
  ownModels: any[] = [];
  /** Each capture's AI level for this kind of asset (Run AI, the "For training" mark on proposals). */
  aiLevels: AiLevel[] = [];
  /** The levels worth saying in Run AI: visual always, thermal when measured or with a test set. */
  get shownLevels(): AiLevel[] {
    return this.aiLevels.filter(l => l.family.endsWith('-visual') || l.score || l.testSet);
  }
  levelOf(modality: string): AiLevel | null { return this.aiLevels.find(l => l.family.endsWith('-' + modality)) || null; }
  levelLine(l: AiLevel): string {
    const what = l.family.endsWith('-thermal') ? 'Thermal AI' : 'Visual AI';
    const pct = (v: number | null | undefined) => v == null ? '–' : `${Math.round(v * 100)} %`;
    const on = l.score ? `found ${pct(l.score.found)} of the defects on ${l.score.images} checked image${l.score.images === 1 ? '' : 's'}, ${pct(l.score.right)} of its finds right` : '';
    const auto = l.runOnUpload ? ' It looks at new photos by itself.' : '';
    if (l.level === 'assisting') { return `${what}: Assisting · ${on}. Proposals still wait for your review.${auto}`; }
    if (l.level === 'learning') { return `${what}: Learning · ${on}. Its proposals help the AI learn: review each one before relying on it.${auto}`; }
    return `${what}: not measured yet (${l.why.toLowerCase()})${on ? ` · last ${on}` : ''}. Its proposals help the AI learn: review each one before relying on it.${auto}`;
  }
  get ownModelNames(): string { return this.ownModels.map(m => m.name).join(', '); }
  buildFor: string = null;

  ngOnInit(): void {
    // the item asked for in the address; opened once the inspection's data is there. (When the address moves to
    // another inspection, the inspection changes before this does, so load() doesn't read it.)
    this.route.queryParamMap.pipe(takeUntil(this.destroy$)).subscribe(p => {
      const day = p.get('day');
      // ?build=<data set>: its Build a 3D model form opened (from Models & drawings' Build from photos)
      if (p.get('build')) { this.buildFor = p.get('build'); }
      if (day && /^\d{4}-\d{2}-\d{2}$/.test(day) && this.startFilter?.madeOn !== day) { this.startFilter = { madeOn: day }; }
      if (p.get('item') && p.get('item') !== this.current?.id) {
        this.wanted = { item: p.get('item'), finding: p.get('finding') };
        if (this.items.length) { this.openWanted(); }
      }
    });
    // the page stays when the address moves to another inspection (e.g. from the timeline): load that one
    this.route.parent.paramMap.pipe(map(p => p.get('projectId')), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe(id => this.load(id));
  }

  private load(projectId: string): void {
    this.reload$.next();
    this.recordSub?.unsubscribe();
    Object.assign(this, { projectId, project: null, items: [], findings: [], current: null, record: null, selectedId: null,
                          order: [], loaded: false, measureLine: null, timelineTagId: null, tool: 'select' });
    const until = merge(this.reload$, this.destroy$);
    // what Review lists of the inspection, live: one stream from the platform API when it runs as a server
    // (BackendService.watchReview), else the database's listeners; each list stays the same array until it changes
    const live$ = this.backend.watchReview(projectId).pipe(takeUntil(until), shareReplay({ bufferSize: 1, refCount: true }));
    live$.pipe(map(l => l.dataSets), distinctUntilChanged()).subscribe(sets => {
      this.ownSets = sets.filter((d: any) => !d.deletedDate);
      this.mergeDataSets();
    });
    live$.pipe(map(l => l.comments), distinctUntilChanged()).subscribe(list => {
      const counts: Record<string, number> = {};
      list.filter(c => !c.parentId && !c.resolved && c.target?.id).forEach(c => counts[c.target.id] = (counts[c.target.id] || 0) + 1);
      this.commentCounts = counts;
    });
    live$.pipe(map(l => l.views), distinctUntilChanged()).subscribe(v => this.views = v);
    // which 3D models each finding is placed on (C5: the panel's "On the 3D model")
    this.onModels = {};
    this.backend.platformApi.models.findingsOnModels(projectId).then(r => { if (this.projectId === projectId) { this.onModels = r.onModels || {}; } }).catch(() => null);
    // the organisation's own models in use for this kind of asset (Run AI › Your model; the AI plan F4a part 2c)
    this.ownModels = [];
    this.backend.platformApi.ai.inspectionModels(projectId).then(r => { if (this.projectId === projectId) { this.ownModels = r.inUse || []; } }).catch(() => null);
    this.ownEngines = [];
    this.enginesFor = null;
    this.aiLevels = [];
    this.backend.platformApi.ai.inspectionLevels(projectId).then(r => { if (this.projectId === projectId) { this.aiLevels = r.levels || []; } }).catch(() => null);
    const project$ = live$.pipe(map(l => l.inspection), distinctUntilChanged(), filter(Boolean), shareReplay({ bufferSize: 1, refCount: true }));
    project$.subscribe((p: any) => {
      this.project = p;
      setTimeout(() => this.fitHeight());
      // the inspection's organisation's own engines (Admin › AI › Engines), once its organisation is known
      const orgOf = p.ownerOrg || p.domain;
      if (orgOf && this.enginesFor !== projectId) {
        this.enginesFor = projectId;
        this.backend.platformApi.ai.engines(orgOf).then(r => {
          if (this.projectId === projectId) { this.ownEngines = (r.engines || []).filter((e: any) => !e.builtIn && e.enabled !== false && ['detector', 'classifier'].includes(e.kind)); }
        }).catch(() => null);
      }
      if (this.peopleFor !== projectId) { this.peopleFor = projectId; this.activity.people(p).then(list => this.people = list); }
      const me = p.people?.[this.backend.getCurrentUser()?.uid];
      // not on its team (or no team role that edits), but may add data here through their organisation's roles or a
      // grant (the API's rule, functions/src/api/identity.ts): Review edits too. A member made read-only stays so.
      const teamEdits = !!(me && ['owner', 'editor', 'project manager'].includes(me.role) && !me.readonly);
      // read-only set on the team by someone; not the entry the app makes up from the organisation's role field
      // (backend.withEffectiveMember: viaOrganisation), which says "viewer" for people on roles and grants
      const setReadOnly = !!me?.readonly && p.viaOrganisation !== this.backend.getCurrentUser()?.uid;
      this.readOnly = !(teamEdits || (!setReadOnly && this.contributes === projectId));
      if (this.readOnly) { this.tool = 'select'; }
      if (!teamEdits && !setReadOnly && this.permsFor !== projectId) {
        this.permsFor = projectId;
        this.backend.platformApi.identity.permissions({ inspection: projectId })
          .then(r => { if (this.projectId === projectId && (r.permissions || []).includes('contribute')) { this.contributes = projectId; this.readOnly = false; } })
          .catch(() => null);
      }
    });
    project$.pipe(map((p: any) => p.assetId || ''), distinctUntilChanged(),
      // the plant layout and the PV module scan as the asset's modules have them (industry packs P5)
      switchMap(assetId => assetId ? from(this.org.modulesOf(assetId)).pipe(switchMap(m => {
        this.pvScan = m.includes('pv-scan');
        this.model3d = m.includes('model-3d');
        return m.includes('plant-layout') ? this.backend.getPlantLayouts$(assetId) : of([]);
      })) : of([])), takeUntil(until),
    ).subscribe((list: any[]) => {
      const cur = list.find(l => l.layoutPath && l.status !== 'replaced') || null;
      const path = cur?.layoutPath || null;
      if (path !== this.plantLayout?.layoutPath) {
        this.plantFile = null;
        if (path) {
          this.backend.getPlantLayoutFile(path).then(f => { if (this.plantLayout?.layoutPath === path) { this.plantFile = f; } })
            .catch(() => this.toastr.error('', 'The plant layout could not be loaded'));
        }
      }
      this.plantLayout = cur;
    });
    live$.pipe(map(l => [l.evidence, l.findings, l.assetTags, l.classes]),
      distinctUntilChanged((a: any[], b: any[]) => a.every((x, i) => x === b[i])),
    ).subscribe(([items, findings, tags, classes]: any) => {
      // a refused read (e.g. someone on the inspection but not its asset) shows nothing rather than failing
      const list = (v: any) => Array.isArray(v) ? v : [];
      this.items = list(items); this.findings = list(findings); this.tags = list(tags);
      this.classes = (classes?.tags || []).filter((c: any) => c.status === 'active' && c.tag !== 'context')
        .map((c: any) => ({ ...c, levels: c.sensitivity ? displayLevels(c.levels) : [] }))
        .sort((a: any, b: any) => a.tag.localeCompare(b.tag));
      const names = this.classes.map(c => c.tag);
      if (names.join('|') !== this.classNames.join('|')) { this.classNames = names; }
      this.loadFolders(items);
      if (this.current) { this.current = items.find((e: any) => e.id === this.current.id) || null; }
      this.loaded = true;
      if (this.selected) { this.lastClass = this.selected.defectClass; }
      this.refreshShapes();
      this.chooseTimelineTag();
      if (!this.current) { setTimeout(() => this.openWanted()); }
    });
  }

  ngOnDestroy(): void { this.recordSub?.unsubscribe(); this.twinSub?.unsubscribe(); this.destroy$.next(); this.destroy$.complete(); }

  // ---------- a capture's twin images ----------

  /** The current image's twin (the same capture by the other camera), if Review has it. */
  get twin(): any { return this.current?.source?.collection === 'images' ? this.twinOf(this.current.id) : null; }
  /** An item's twin (by id), the map kept for the items and data sets it was made of. */
  private twinOf(id: string): any {
    if (this.twinMapOf[0] !== this.items || this.twinMapOf[1] !== this.dataSets) {
      this.twinMap = twinsOf(this.items, this.dataSets); this.twinMapOf = [this.items, this.dataSets];
    }
    return this.twinMap.get(id) || null;
  }
  get sideBySide(): boolean { return this.captureView === 'side' && !!this.twin; }
  /** The image beside the one open: its twin, or the visual image a thermal one was chosen from. */
  get other(): any {
    if (!this.sideBySide) { return null; }
    return this.anchor && this.anchor.id !== this.current?.id && isThermalImage(this.anchor) !== isThermalImage(this.current) ? this.anchor : this.twin;
  }
  /** Side by side: the visual image and the thermal one shown. */
  private get visualSide(): { item: any, record: any, width: number, marking: boolean } | null {
    if (!this.sideBySide) { return null; }
    return isThermalImage(this.current)
      ? { item: this.other, record: this.twinRecord, width: Number(this.twinRecord?.mediumFileSize?.width) || this.twinWidth, marking: false }
      : { item: this.current, record: this.record, width: this.mediumW, marking: true };
  }
  get shownThermal(): any { return !this.sideBySide ? null : isThermalImage(this.current) ? this.current : this.other; }
  /** The thermal image on screen, side by side or on its own: its record, width, and whether it is the one marked. */
  private get thermalSide(): { item: any, record: any, width: number, marking: boolean } | null {
    const e = this.current;
    if (!e || e.source?.collection !== 'images') { return null; }
    if (isThermalImage(e)) { return { item: e, record: this.record, width: this.mediumW, marking: true }; }
    return this.sideBySide && this.other ? { item: this.other, record: this.twinRecord, width: Number(this.twinRecord?.mediumFileSize?.width) || this.twinWidth, marking: false } : null;
  }
  isThermalItem(e: any): boolean { return isThermalImage(e); }
  coverId(_: number, c: any): string { return c.item.id; }
  /** What is on screen: both, or the camera of the image open (opened from a link, it can be either). */
  get shownView(): CaptureView { return this.sideBySide ? 'side' : isThermalImage(this.current) ? 'thermal' : 'visual'; }
  cameraWord(e: any): string { return isThermalImage(e) ? 'Thermal' : 'Visual'; }

  /** Show the capture's thermal image, its visual one, or both (findings marked on the one that was open, until swapped). */
  setCaptureView(v: CaptureView): void {
    this.captureView = v;
    try { localStorage.setItem('review.captureView', v); } catch { }
    const t = this.twin;
    // Thermal or Visual opens that one of the two; side by side keeps the one open as the one marked
    if (t && v !== 'side' && (v === 'visual') === isThermalImage(this.current)) { this.open(t); } else { this.loadTwin(); }
  }

  /** The twin's record (for side by side), followed live like the current one's. */
  private loadTwin(): void {
    const t = this.sideBySide ? this.other : null;
    if (t?.id === this.twinFor?.id) { this.refreshShapes(); return; }
    this.twinSub?.unsubscribe(); this.twinSub = null;
    this.twinFor = t; this.twinRecord = null; this.twinPlan = null; this.twinWidth = 0;
    if (t) {
      this.twinSub = this.backend.watchRecord$(t.source.collection, t.source.id).subscribe((r: any) => { this.twinRecord = r; this.refreshShapes(); });
    }
    this.refreshShapes();
  }

  ngAfterViewInit(): void { setTimeout(() => this.fitHeight()); }

  /**
   * Fill the window from where the workspace starts down, so the image stays in view and a long list of items
   * scrolls inside the list (the page above doesn't give a fixed height, so 100 % would grow with the list).
   */
  @HostListener('window:resize')
  fitHeight(): void {
    const el = this.host.nativeElement as HTMLElement;
    const top = el.getBoundingClientRect().top + window.scrollY;
    el.style.height = `${Math.max(420, window.innerHeight - top)}px`;
  }

  private ownSets: any[] = [];

  /** Older nested folders (not in the list of the inspection's data sets) are named from their own records. */
  private loadFolders(items: any[]): void {
    Array.from(new Set(items.map(e => e.folderPath).filter(Boolean))).filter(p => !(p in this.folders) && !this.ownSets.some(d => d.path === p))
      .forEach((path: string) => {
        this.folders = { ...this.folders, [path]: path.split('/').pop() };
        this.review.dataSetOnce(path).then(d => {
          const name = d?.name;
          if (name) { this.folders = { ...this.folders, [path]: name }; this.mergeDataSets(); }
        }).catch(() => { });
      });
    this.mergeDataSets();
  }

  private mergeDataSets(): void {
    const own = new Set(this.ownSets.map(d => d.path));
    this.dataSets = [...this.ownSets, ...Object.keys(this.folders).filter(p => !own.has(p)).map(p => ({ path: p, name: this.folders[p] }))];
  }

  /** The shown image is thermal: its data set is (an inspection can hold thermal and visual data sets), or it has temperatures. */
  get isThermal(): boolean { return this.currentMethod === 'thermal'; }
  /** A wind turbine's inspection: its photos' places on the turbine and zoom grids (steps D3, D4). */
  get isTurbine(): boolean { return ['wind-turbine', 'floating-wind-turbine'].includes(this.org.classIdOf(this.project?.assetId)); }
  onTurbine = false;
  openFromTurbine(e: { evidenceId: string, findingId: string | null }): void {
    const it = this.items.find(i => i.id === e.evidenceId);
    if (it) { this.onTurbine = false; this.open(it, e.findingId); }
  }
  /** The inspection covers visual data (the AI looks at visual images). */
  get hasVisual(): boolean { return methodsOf(this.project).includes('visual'); }
  private get thermalInspection(): boolean { return this.project?.projectType === 'thermal'; }
  /** Only ultrasonic or eddy current methods (UT, PAUT, PEC): its images are scans. */
  get scanInspection(): boolean { return ndtOnly(methodsOf(this.project)); }
  private get mediumW(): number { return Number(this.record?.mediumFileSize?.width) || this.mediumWidth || 1280; }

  /** The image's temperature map (thermal images), kept for the images seen last. */
  private loadMap(r: any): void {
    const t = r?.thermal;
    const key = t?.mapPath ? `${r.id}@${t.at?.seconds ?? t.at ?? ''}` : null;
    if (!key) { this.tempMap = null; this.overlay = null; this.mapFor = null; return; }
    if (key === this.mapFor) { return; }
    this.mapFor = key;
    if (this.maps.has(key)) { this.useMap(this.maps.get(key)); return; }
    this.mapLoading = true;
    this.backend.fileUrl(t.mapPath)        // (a link the API signs)
      .then(url => fetch(url)).then(res => res.arrayBuffer())
      .then(buf => {
        const m = toMap(buf, Number(t.width), Number(t.height), t.median != null ? Number(t.median) : undefined);
        if (this.maps.size > 12) { this.maps.delete(this.maps.keys().next().value); }
        this.maps.set(key, m);
        if (this.mapFor === key) { this.useMap(m); }
      })
      .catch(() => this.toastr.error('', 'The temperatures could not be loaded'))
      .finally(() => this.mapLoading = false);
  }

  private useMap(m: TempMap): void {
    this.tempMap = m;
    if (this.fixedMin == null) { this.fixedMin = Math.floor(m.min); this.fixedMax = Math.ceil(m.max); }
    this.refreshOverlay();
    this.refreshShapes();
  }

  get span(): { min: number, max: number } {
    return this.fixedSpan && this.fixedMin != null && this.fixedMax != null && Number(this.fixedMax) > Number(this.fixedMin)
      ? { min: Number(this.fixedMin), max: Number(this.fixedMax) } : { min: this.tempMap?.min ?? 0, max: this.tempMap?.max ?? 1 };
  }
  get legend(): string { return paletteGradient(this.palette === 'grey' ? 'grey' : 'iron'); }

  /** An imported report's words on an image, by kind (report-imports.ts texts). */
  reportTextWord(k: string): string { return ({ caption: 'Caption', recommendation: 'Recommendation', conclusion: 'Conclusion', note: 'Note' } as any)[k] || 'Note'; }
  setPalette(p: 'camera' | 'iron' | 'grey'): void { this.palette = p; this.refreshOverlay(); }

  refreshOverlay(): void {
    this.overlay = this.tempMap && this.palette !== 'camera' ? paletteCanvas(this.tempMap, this.palette, this.span.min, this.span.max) : null;
  }

  /** Other views of the selected finding's defect (the same module seen in overlapping images: findings.duplicateOf). */
  /** The findings the selected one is one defect with (another method's, on the same module: functions/src/defects.ts). */
  get togetherWith(): { id: string, imageId: string, title: string }[] {
    // another view of a defect: its main view's
    const f = this.selected, main = f?.duplicateOf ? this.findings.find(x => x.id === f.duplicateOf) || f : f;
    const ids: string[] = main?.together?.ids || [];
    const thermal = (x: any) => x.method === 'thermal' || x.kind === 'thermal' || x.origin === 'thermal-scan';
    return ids.filter(id => id !== f.id && id !== main.id).map(id => this.findings.find(x => x.id === id)).filter(Boolean)
      .map(x => ({ id: x.id, imageId: x.imageId, title: `${x.defectClass}${x.severityLabel ? ' · ' + x.severityLabel : ''} (${thermal(x) ? 'thermal' : 'visual'})` }));
  }

  get otherViews(): { id: string, imageId: string, title: string, primary: boolean }[] {
    const f = this.selected;
    if (!f || !(f.views > 1)) { return []; }
    const head = f.duplicateOf || f.id;
    return this.findings.filter(x => x.id !== f.id && (x.id === head || x.duplicateOf === head))
      .map(x => ({ id: x.id, imageId: x.imageId, primary: !x.duplicateOf, title: this.items.find(e => e.source?.id === x.imageId)?.title || 'Image' }));
  }

  /** Delete the item being looked at (soft: kept as deleted), then show the next one. */
  /** Marks the photo as showing people: held back from clients and reports until blurred (functions/src/api/photos.ts). */
  setShowsPeople(on: boolean): void {
    const id = this.current?.source?.id;
    if (!id) { return; }
    this.backend.platformApi.uploads.showsPeople(id, on)
      .then(() => this.toastr.success('', on ? 'Marked: held back from clients and reports until blurred' : 'No longer marked as showing people'))
      .catch(e => this.toastr.error('', e?.message || 'Could not mark it'));
  }

  /** Boxes drawn over the people, blurred in every copy of the file (the jobs worker; EXIF kept). */
  blurPeople(): void {
    const id = this.current?.source?.id, src = this.record?.mediumFileUrl || this.record?.fileUrl;
    if (!id || !src) { return; }
    import('./blur-dialog.component').then(({ BlurDialogComponent }) => {
      this.dialog.open(BlurDialogComponent, { data: { src }, maxWidth: '96vw' }).afterClosed().subscribe((boxes: any) => {
        if (!boxes?.length) { return; }
        this.backend.platformApi.uploads.blur(id, boxes).then(() => this.toastr.success('', 'Blurring: the photo updates in a moment'))
          .catch(e => this.toastr.error('', e?.message || 'Could not blur it'));
      });
    });
  }

  deleteCurrent(): void {
    const e = this.current;
    if (!e) { return; }
    this.confirm.open(`Delete ${e.title || 'this item'} from this inspection?`, { trueButtonTitle: 'Delete', falseButtonTitle: 'Cancel' })
      .afterClosed().subscribe((yes: boolean) => {
        if (!yes) { return; }
        const at = this.order.findIndex(x => x.id === e.id);
        const next = this.order[at + 1] || this.order[at - 1] || null;
        this.review.deleteItems([e]).then(() => { this.toastr.success('', `${e.title || 'Item'} deleted`); if (next) { this.open(next); } })
          .catch(err => this.toastr.error('', err?.message || 'Could not delete it'));
      });
  }

  openView(v: { id: string, imageId: string }): void {
    const e = this.items.find(i => i.source?.id === v.imageId);
    if (e) { this.open(e, v.id); }
  }

  /** The temperature under the pointer. */
  readout = (x: number, y: number): string | null => {
    const t = this.tempMap ? tempAt(this.tempMap, x, y, this.mediumW) : null;
    const m = this.plan ? this.layoutBar?.moduleAt(x, y) : null;
    return [t == null ? null : `${t.toFixed(1)} °C`, m].filter(Boolean).join(' · ') || null;
  }

  /** Temperatures inside the selected finding (on a thermal image); kept until the finding or map changes. */
  get selectedTemps(): TempStats | null {
    const key = this.tempMap && this.selected?.geometry ? `${this.mapFor}|${this.selected.id}|${JSON.stringify(this.selected.geometry.points)}` : null;
    if (key !== this.tempsKey) { this.tempsKey = key; this.tempsValue = key ? statsIn(this.tempMap, this.selected.geometry, this.mediumW) : null; }
    return this.tempsValue;
  }
  private tempsKey: string = null;
  private tempsValue: TempStats = null;

  rescan(): void {
    this.scanning = true;
    this.backend.plant.rescan(this.projectId, [this.current.source.id])
      .then(r => this.toastr.success('', r?.reasons?.length ? `Not scanned: ${r.reasons.join(', ')}` : `Scan found ${r?.found || 0}`))
      .catch(e => this.toastr.error('', e?.message || 'Could not scan'))
      .finally(() => this.scanning = false);
  }

  /** Ask the thermal service to read this image's temperatures (with its data set's capture conditions). */
  readTemperatures(): void {
    this.reading = true;
    const conditions = this.dataSets.find(d => d.path === this.current?.folderPath)?.conditions || null;
    this.backend.plant.temperatures(this.current.source.id, conditions)
      .then(() => this.toastr.success('', 'Temperatures read; the scan follows'))
      .catch(e => this.toastr.error('', e?.status === 0 ? 'The platform is not available' : (e?.fromServer && e?.message) || 'Could not read the temperatures'))
      .finally(() => this.reading = false);
  }

  /**
   * Read the temperatures of every image of the inspection that has none (e.g. uploaded before temperatures were
   * read, or while the thermal service was off), with each data set's capture conditions.
   */
  async readAllMissing(): Promise<void> {
    const missing = await this.review.imagesWithoutTemperatures(this.projectId);
    const items = this.items.filter(e => e.source.collection === 'images' && missing.has(e.source.id));
    if (!items.length) { this.toastr.info('', 'Every image has its temperatures'); return; }
    // queued on the server (the work queue), a task for each data set
    const bySet = new Map<string, number>();
    items.forEach(e => bySet.set(e.folderPath || '', (bySet.get(e.folderPath || '') || 0) + 1));
    for (const [path, n] of Array.from(bySet.entries())) {
      if (!path) { continue; }                     // (images outside any data set: none on the new platform)
      const set = this.dataSets.find(d => d.path === path);
      const task = this.tasks.start({ title: `Reading temperatures: ${set?.name || 'images'}`, detail: `${n} images without them`, inBrowser: false,
                                      link: ['/dashboard/projects', this.projectId, 'review'], meta: { kind: 'temperatures', projectId: this.projectId } });
      await this.review.readDataSetTemperatures(this.projectId, path, set?.conditions || null, true)
        .then(r => task.follow('work', `work/${r.taskId}`))
        .catch(e => task.fail(e?.message || 'The temperatures could not be read'));
    }
  }

  /** The class hotspots are filed under, for shapes drawn on thermal images. */
  private get hotspotClass(): string | null {
    return this.classesHere.find(c => /^hot ?spot/i.test(c.tag))?.tag || this.classesHere.find(c => classMethods(c).includes('thermal'))?.tag || null;
  }

  /** What the shown image's temperatures were read with: "DJI Thermal SDK v1.9 · ε 0.95 · 5 m · 50 % · reflected 25 °C". */
  get readWith(): string {
    const t = this.record?.thermal;
    if (!t?.mapPath) { return ''; }
    const a = t.applied || {};
    const parts = [t.readerVersion || t.reader || '', a.emissivity != null ? `ε ${a.emissivity}` : '', a.distance != null ? `${a.distance} m` : '',
                   a.humidity != null ? `${a.humidity} %` : '', a.reflectedTemp != null ? `reflected ${a.reflectedTemp} °C` : ''];
    return parts.filter(Boolean).join(' · ');
  }

  // ---------- inspection methods (models/methods.ts) ----------

  /** The shown item's method (thermal, visual...; null: any), from its temperatures, kind and data set. */
  get currentMethod(): string | null {
    const key = [this.current, this.record?.thermal?.mapPath, !!this.tempMap, this.items, this.dataSets];
    if (!this.methodKey || key.some((k, i) => k !== this.methodKey[i])) {
      this.methodKey = key;
      const set = this.dataSets.find(d => d.path === this.current?.folderPath);
      this.methodValue = this.current ? itemMethod(this.current, set, this.items, this.thermalInspection, !!(this.tempMap || this.record?.thermal?.mapPath)) : null;
    }
    return this.methodValue;
  }
  private methodKey: any[] = null;
  private methodValue: string | null = null;

  /**
   * Only the classes that apply to the shown item's method, and to the standards the inspection applies (a class that
   * names standards is offered when one of them applies: functions/src/standards-applied.ts classApplies).
   */
  get classesHere(): any[] {
    const m = this.currentMethod;
    const applied: any[] | null = Array.isArray(this.project?.standards) ? this.project.standards : null;
    if (this.hereFor?.[0] !== this.classes || this.hereFor?.[1] !== m || this.hereFor?.[2] !== applied) {
      this.hereFor = [this.classes, m, applied];
      const ok = (c: any) => !applied || !(c.standards || []).length || c.standards.some((code: string) => applied.some(a => a.code === code));
      this.hereValue = this.classes.filter(c => (!m || classMethods(c).includes(m)) && ok(c));
    }
    return this.hereValue;
  }
  private hereFor: [any[], string, any[] | null] = null;
  private hereValue: any[] = [];

  /** The finding panel's choice of classes: those of the item's method, and the finding's own if it doesn't fit. */
  get panelClasses(): any[] {
    const own = this.classes.find(c => c.tag === this.selected?.defectClass);
    const here = this.classesHere;
    if (this.panelFor?.[0] !== here || this.panelFor?.[1] !== own) {
      this.panelFor = [here, own];
      this.panelValue = own && !here.includes(own) ? [...here, own] : here;
    }
    return this.panelValue;
  }
  private panelFor: [any[], any] = null;
  private panelValue: any[] = [];

  /** Why the selected finding's class doesn't fit its data, if it doesn't. */
  get mismatchText(): string | null {
    const f = this.selected, m = this.currentMethod;
    const c = f && this.classes.find(x => x.tag === f.defectClass);
    if (!c || !m || classMethods(c).includes(m)) { return null; }
    return `${f.defectClass} applies to ${classMethods(c).map(methodWord).join(', ')} data, not ${methodWord(m)}: choose a ${methodWord(m)} class.`;
  }

  /** Items with a finding whose class doesn't apply to the method it was marked with (for the navigator). */
  get flaggedIds(): string[] {
    if (this.flagFor?.[0] !== this.findings || this.flagFor?.[1] !== this.classes) {
      this.flagFor = [this.findings, this.classes];
      const next = Array.from(new Set(this.findings.filter(f => !classFits(this.classes, f)).map(f => f.evidenceId || `images_${f.imageId}`)));
      if (next.join() !== this.flagValue.join()) { this.flagValue = next; }
    }
    return this.flagValue;
  }
  private flagFor: [any[], any[]] = null;
  private flagValue: string[] = [];

  /** The class names for the navigator's filters (kept: a new array on each check would rebuild its list). */
  classNames: string[] = [];
  /** The checker is in every edition (one kind of data; every kind with Professional: the server says which). */
  checkerLocked = false;
  get isManager(): boolean { return ['owner', 'admin'].includes(this.org.role); }
  /** Organisation staff who may change things can save views for all inspections; inspection members for this one. */
  get isStaffEditor(): boolean { return ['owner', 'admin', 'engineer'].includes(this.org.role); }

  // ---------- AI ----------

  private get imageIds(): string[] { return this.items.filter(e => e.source.collection === 'images').map(e => e.source.id); }
  get dataSetImages(): any[] { return this.items.filter(e => e.source.collection === 'images' && e.folderPath && e.folderPath === this.current?.folderPath); }
  get shownImages(): any[] { return this.order.filter(e => e.source.collection === 'images'); }

  /** The built-in open-vocabulary detector on an image, the data set or all (functions/src/api/ai-detect.ts): queued work. */
  detect(scope: 'image' | 'dataSet' | 'all', engineId?: string): void {
    const body: any = { scope, ...(engineId ? { engineId } : {}), ...(scope === 'image' ? { imageId: this.current?.source?.id } : {}), ...(scope === 'dataSet' ? { dataSet: this.current?.folderPath } : {}) };
    this.backend.platformApi.ai.detect(this.projectId, body)
      .then(r => {
        this.toastr.success('', `Looking for ${r.classes.join(', ')} in ${r.images} image${r.images === 1 ? '' : 's'}${r.models?.length ? ` with ${r.models.join(', ')}` : ''}: proposals appear as "AI, not confirmed"`);
        this.tasks.followOnly({ title: engineId === 'builtin-trained' ? 'AI: your model' : engineId ? `AI: ${this.ownEngines.find(e => e.id === engineId)?.name || 'your engine'}` : 'AI: first look', link: ['/dashboard/projects', this.projectId, 'review'] }, 'work', `work/${r.taskId}`);
      })
      .catch(e => this.toastr.error('', e?.message || 'Could not start it'));
  }

  runChecker(scope: 'dataSet' | 'all', engineId: string | null = null): void {
    const ids = scope === 'dataSet' ? this.dataSetImages.map((e: any) => e.source?.id).filter(Boolean) : null;
    const name = engineId ? this.ownEngines.find(e => e.id === engineId)?.name || 'Your classifier' : null;
    this.backend.platformApi.ai.check(this.projectId, ids, engineId)
      .then(r => {
        this.toastr.success('', name ? `${name}: its scores appear on the candidates` : 'Checking: verdicts appear on the candidates, and likely defects on unmarked modules or patches as proposals to confirm');
        this.tasks.followOnly({ title: name ? `AI: ${name}` : 'AI: checker', link: ['/dashboard/projects', this.projectId, 'review'] }, 'work', `work/${r.taskId}`);
      })
      .catch(e => this.toastr.error('', e?.message || 'Could not start it'));
  }

  /** The item (and finding) from the address, else the first in the list. */
  private openWanted(): void {
    if (!this.items.length) { return; }
    // a link with only a finding (an alert, say): its own image
    const fw = !this.wanted.item && this.wanted.finding ? (this.findings || []).find((f: any) => f.id === this.wanted.finding) : null;
    const wantItem = this.wanted.item || (fw ? (fw.evidenceId || (fw.imageId ? `images_${fw.imageId}` : null)) : null);
    const e = this.items.find(i => i.id === wantItem) || (this.current ? null : (this.order[0] || this.items[0]));
    if (e) { this.open(e, this.wanted.finding); }
    this.wanted = { item: null, finding: null };
  }

  // ---------- items ----------

  get position(): number { return this.orderIndex() + 1; }
  /** Where the open item is in the list: its row, or its capture's row (the list shows one image of a capture; a zoom
   *  image is under its wide one's). */
  private orderIndex(): number {
    const w = this.zoomWide, t = w ? this.twinOf(w.id) : this.twin;               // a zoom image: its capture's row
    const id = w ? w.id : this.current?.id;
    return this.order.findIndex(e => e.id === id || (t && e.id === t.id));
  }
  get kindWord(): string { return ({ image: 'Image', snapshot: 'Snapshot', frame: 'Video frame', video: 'Video' } as any)[this.current?.kind] || ''; }
  get imageSrc(): string { return this.record?.mediumFileUrl || this.record?.fileUrl || null; }

  open(e: any, findingId: string = null, keepAnchor = false): void {
    if (!e) { return; }
    if (!keepAnchor) { this.anchor = null; }
    this.viewer?.cancelDraft();
    this.current = e;
    this.selectedId = findingId;
    this.measureLine = null;
    this.record = null;
    this.recordSub?.unsubscribe();
    this.tempMap = null; this.overlay = null; this.mapFor = null; this.plan = null; this.planMoving = false;
    this.recordSub = this.backend.watchRecord$(e.source.collection, e.source.id)
      .subscribe((r: any) => { this.record = r; this.loadMap(r); if (this.sideBySide || this.zoomList.length || isThermalImage(this.current)) { this.refreshShapes(); } });   // outlines from its record (a thermal image's: the visual images over it)
    this.chooseTimelineTag();
    this.loadTwin();
    this.refreshShapes();
    this.router.navigate([], { relativeTo: this.route, queryParams: { item: e.id, finding: findingId }, replaceUrl: true });
    setTimeout(() => document.querySelector(`.nav__item[data-id="${e.id}"]`)?.scrollIntoView({ block: 'nearest' }));
  }

  step(d: number): void {
    if (!this.order.length) { return; }
    const i = this.orderIndex();
    this.open(this.order[Math.max(0, Math.min(this.order.length - 1, i + d))]);
  }

  setReview(s: ReviewStatus): void {
    this.review.setImageReview(this.current, s).catch(e => this.toastr.error('', e?.message || 'Could not save'));
  }

  reviewedNext(): void {
    if (this.current && this.current.reviewStatus !== 'checked') { this.setReview('reviewed'); }
    this.step(1);
  }

  editNarration(): void {
    this.backend.getImageAnnotations(this.current.source.id).pipe(take(1)).toPromise().then((a: any) => {
      this.dialog.open(NarrationBottomSheetComponent, { width: '50%', data: {
        imageAnnotations: a || null, imageId: this.current.source.id,
        projectId: this.projectId, imageName: this.current.title } });
    });
  }

  // ---------- findings ----------

  get imageFindings(): any[] {
    return this.current ? this.findings.filter(f => f.imageId === this.current.source.id)
      .sort((a, b) => (b.severity || 0) - (a.severity || 0) || String(a.defectClass).localeCompare(String(b.defectClass))) : [];
  }

  get selected(): any { return this.selectedId ? this.findings.find(f => f.id === this.selectedId) || null : null; }

  colourOf(f: any): string {
    const level = (this.classes.find(c => c.tag === f.defectClass)?.levels || []).find((l: any) => l.level == f.severity);
    return level?.color || '#9aa3a6';
  }

  /** Findings as the viewer draws them (kept, not recomputed on every check: the viewer redraws when it changes). */
  shapes: ViewerShape[] = [];

  private refreshShapes(): void {
    // where snapshots of this image were taken: dashed, opening the snapshot
    const snaps: ViewerShape[] = this.items.filter(e => this.current && e.parentId === this.current.id && e.area).map(e => ({
      id: 'snap:' + e.id, colour: '#4456f9', label: 'Snapshot', dashed: true, dim: !!this.selectedId,
      geometry: { shape: 'rectangle', points: [e.area.x, e.area.y, e.area.x + e.area.w, e.area.y, e.area.x + e.area.w, e.area.y + e.area.h, e.area.x, e.area.y + e.area.h] } }));
    // measurements saved on the image: amber lines with their names and lengths
    const saved: ViewerShape[] = (this.current?.savedMeasurements || []).map((m: any) => ({
      id: 'measure:' + m.id, colour: '#ffb300', label: this.savedText(m), dashed: false, dim: !!this.selectedId,
      geometry: { shape: 'line', points: m.points } }));
    const seen: ViewerShape[] = this.seenHere.map(x => ({ id: 'seen:' + x.f.id, colour: this.colourOf(x.f), dashed: !x.exact, dim: x.f.id !== this.seenFocus,
      label: `↗ ${String(x.item.title || '').match(/_(\d{3,5})_[A-Z]+\.\w+$/)?.[1] || 'other image'}`,   // short: the image it is filed on (Details names it in full)
      geometry: { shape: x.f.geometry.shape === 'line' || x.f.geometry.shape === 'point' ? x.f.geometry.shape : 'polygon', points: x.points } }));
    this.shapes = [...snaps, ...saved, ...seen, ...this.findingShapes()];
    const t = this.twinFor;
    this.twinShapes = t ? this.findings.filter(f => f.imageId === t.source.id && f.geometry?.points?.length).map(f => ({
      id: f.id, geometry: f.geometry, colour: this.colourOf(f), label: f.defectClass })) : [];
    const cover = this.coverShapes();
    if (cover.length) {
      if (this.visualSide?.marking) { this.shapes = [...cover, ...this.shapes]; } else { this.twinShapes = [...cover, ...this.twinShapes]; }
    } else {
      // no plant layout to map through: this image's findings on its twin, about the centre by the cameras' fields of view
      this.twinShapes = [...this.mappedShapes(), ...this.twinShapes];
    }
    const over = this.overlapShapes();
    if (over.length) { if (this.thermalSide?.marking) { this.shapes = [...over, ...this.shapes]; } else { this.twinShapes = [...over, ...this.twinShapes]; } }
    const zoom = this.zoomShapes();
    if (zoom.shapes.length) {
      if (zoom.marking) { this.shapes = [...zoom.shapes, ...this.shapes]; } else { this.twinShapes = [...zoom.shapes, ...this.twinShapes]; }
    }
    this.findCovering();
    this.findOverlapping();
    this.findSeenHere();
  }

  // ---------- side by side: the thermal images a visual one covers ----------

  /** The thermal images within the visual image shown, from both data sets' placements on the plant layout (read once
   *  per thermal data set); only the twin when either isn't placed. */
  private findCovering(): void {
    const vs = this.visualSide, th = this.shownThermal;
    const vpose = poseOf(vs?.record?.layout);
    const key = vs && th && vpose ? `${vs.item.id}|${th.folderPath}|${vpose.x},${vpose.y},${vpose.heading}|${this.items.length}|${this.findings.length}` : '';
    if (key === this.coverKey) { return; }
    this.coverKey = key;
    if (!key) { this.covering = []; return; }
    this.placementsOf(th.folderPath).then(byImage => {
      if (this.coverKey !== key) { return; }
      const twin = this.twinOf(vs.item.id);
      const list = this.items.filter(e => e.folderPath === th.folderPath && e.source?.collection === 'images' && byImage.has(e.source.id))
        .map(e => ({ item: e, ...byImage.get(e.source.id), share: coveredShare(vpose, byImage.get(e.source.id).pose) }))
        .filter(c => c.share >= 0.5 || c.item.id === twin?.id)                    // at least half of it in the visual image
        .sort((a, b) => Number(b.item.id === twin?.id) - Number(a.item.id === twin?.id) || b.share - a.share);
      this.covering = list.map((c, i) => ({ item: c.item, n: i + 1, twin: c.item.id === twin?.id, pose: c.pose, w: c.w,
                                            findings: this.findings.filter(f => f.imageId === c.item.source.id).length }));
      this.refreshShapes();
    });
  }

  /** The findings filed on the data set's other placed images whose centre maps into the open placed image, one per
   *  defect (its primary view; not one this image already has on the same module and class). */
  private findSeenHere(): void {
    const cur = this.current, pose = poseOf(this.record?.layout);
    const key = cur && pose && cur.folderPath && cur.source?.collection === 'images'
      ? `${cur.id}|${pose.x},${pose.y},${pose.heading}|${this.findings.length}|${this.items.length}` : '';
    if (key === this.seenKey) { return; }
    if (key.split('|')[0] !== this.seenKey.split('|')[0]) { this.seenFocus = null; }   // another image: nothing chosen there
    this.seenKey = key;
    if (!key) { if (this.seenHere.length) { this.seenHere = []; this.refreshShapes(); } return; }
    this.placementsOf(cur.folderPath).then(byImage => {
      if (this.seenKey !== key) { return; }
      const w = this.mediumW, h = pose.h * (w / pose.w);
      const mine = new Set(this.imageFindings.filter(f => f.module?.id).map(f => `${f.module.id}|${f.defectClass}`));
      const items = new Map(this.items.filter(e => e.folderPath === cur.folderPath && e.source?.collection === 'images').map(e => [e.source.id, e]));
      const out: { f: any, item: any, points: number[], exact?: boolean }[] = [];
      for (const f of this.findings) {
        const item = items.get(f.imageId), pl = byImage.get(f.imageId);
        if (!item || f.imageId === cur.source.id || f.duplicateOf || !f.geometry?.points?.length) { continue; }
        if (f.module?.id && mine.has(`${f.module.id}|${f.defectClass}`)) { continue; }
        // its view here as the scan found it (scans.ts viewsOf: the defect's box in this image), else mapped through the placements
        const view = Array.isArray(f.otherViews) ? f.otherViews.find((v: any) => v?.imageId === cur.source.id && v.geometry?.points?.length) : null;
        if (view) { out.push({ f, item, points: view.geometry.points.map(Number), exact: true }); continue; }
        if (!pl) { continue; }
        const pts = mapPoints(f.geometry.points, pl.pose, pl.w, pose, w);
        let cx = 0, cy = 0;
        for (let i = 0; i < pts.length; i += 2) { cx += pts[i]; cy += pts[i + 1]; }
        cx /= pts.length / 2; cy /= pts.length / 2;
        if (cx >= 0 && cy >= 0 && cx <= w && cy <= h) { out.push({ f, item, points: pts.map(v => Math.round(v * 10) / 10) }); }
      }
      out.sort((a, b) => (b.f.severity || 0) - (a.f.severity || 0) || String(a.f.defectClass).localeCompare(String(b.f.defectClass)));
      this.seenHere = out.slice(0, 200);
      this.refreshShapes();
    });
  }

  /** Open a finding seen in this image on the image it is filed on, zoomed to it there. */
  openSeen(s: { f: any, item: any }): void { this.openZoomed(s.item, s.f.id); }

  @ViewChild('twinViewer') twinViewer: ImageViewerComponent;
  /** A finding to zoom to once the image opening shows (openZoomed). */
  private pendingZoom: string | null = null;

  /** A finding in Details (the user, 2026-11-19: for every finding, the text zooms to it): this image's, selected and zoomed to. */
  zoomToFinding(f: any): void {
    this.selectFinding(f.id);
    if (f.geometry?.points?.length) { this.viewer?.zoomTo(boundsOf(f.geometry)); }
  }

  /** A finding on the capture's other image: zoomed to in the pane beside when it shows that image, else that image opened on it. */
  zoomOther(g: { item: any }, f: any): void {
    if (this.sideBySide && this.other?.id === g.item.id && f.geometry?.points?.length) { this.twinViewer?.zoomTo(boundsOf(f.geometry)); return; }
    this.openZoomed(g.item, f.id);
  }

  /** Open an image with a finding selected, zoomed to it once it shows. */
  openZoomed(item: any, findingId: string): void {
    this.pendingZoom = findingId;
    this.open(item, findingId);
  }

  zoomPending(): void {
    const f = this.pendingZoom ? this.findings.find(x => x.id === this.pendingZoom) : null;
    this.pendingZoom = null;
    if (f?.geometry?.points?.length && f.imageId === this.current?.source?.id) { setTimeout(() => this.viewer?.zoomTo(boundsOf(f.geometry))); }
  }

  /** The finding seen here that was chosen in Details: zoomed to in this image, brought forward over the others. */
  seenFocus: string | null = null;
  focusSeen(x: { f: any, points: number[] }): void {
    this.seenFocus = x.f.id;
    this.refreshShapes();
    this.viewer?.zoomTo(boundsOf({ shape: 'polygon', points: x.points }));
  }

  // ---------- a thermal image: the visual images overlapping it ----------

  /** The visual data set paired with a thermal image's: its twin's, else the data set paired with its own. */
  private visualSetOf(e: any): string | null {
    const twin = this.twinOf(e.id);
    if (twin && !isThermalImage(twin)) { return twin.folderPath || null; }
    const own = this.dataSets.find((d: any) => d.path === e.folderPath);
    return own?.pairedWith || this.dataSets.find((d: any) => d.pairedWith === e.folderPath)?.path || null;
  }

  /** On a placed thermal image (on its own or side by side), every placed visual image of the paired data set whose
   *  footprint overlaps it at all, from both data sets' placements on the plant layout. */
  private findOverlapping(): void {
    const ts = this.thermalSide, e = ts?.item, tpose = ts ? poseOf(ts.record?.layout) : null;
    const vpath = tpose ? this.visualSetOf(e) : null;
    const key = tpose && vpath ? `${e.id}|${vpath}|${tpose.x},${tpose.y},${tpose.heading},${tpose.gsd}|${this.items.length}` : '';
    if (key === this.overlapKey) { return; }
    this.overlapKey = key;
    if (!key) { if (this.overlapping.length) { this.overlapping = []; this.refreshShapes(); } return; }
    this.placementsOf(vpath).then(byImage => {
      if (this.overlapKey !== key) { return; }
      const twin = this.twinOf(e.id);
      const list = this.items.filter(v => v.folderPath === vpath && v.source?.collection === 'images' && !isThermalImage(v) && !isZoomImage(v) && byImage.has(v.source.id))
        .map(v => ({ item: v, ...byImage.get(v.source.id) }))
        .filter(v => footprintsOverlap(tpose, v.pose))
        .map(v => ({ ...v, twin: v.item.id === twin?.id, share: coveredShare(v.pose, tpose) }))
        .sort((a, b) => Number(b.twin) - Number(a.twin) || b.share - a.share);
      this.overlapping = list.map((v, i) => ({ ...v, n: i + 1 }));
      this.refreshShapes();
    });
  }

  /** Where the overlapping visual images lie on the thermal image: each one's part of it (its footprint cut to the
   *  image), the one shown beside it solid, the others dashed, labelled at the corner nearest the middle. One covering
   *  all of it would only outline the image itself: the strip shows it ("all"). */
  private overlapShapes(): ViewerShape[] {
    const ts = this.thermalSide, tpose = this.overlapping.length && ts ? poseOf(ts.record?.layout) : null;
    if (!tpose) { return []; }
    const w = ts.width || tpose.w, k = w / tpose.w, h = tpose.h * k, beside = this.visualSide?.item?.id || null;
    const out: ViewerShape[] = [];
    for (const o of this.overlapping.filter(x => x.share < 0.995 || x.item.id === beside)) {
      const part = clipToImage(footprint(o.pose).map(([x, y]) => pixelOf(tpose, x, y).map(v => v * k)), w, h);
      if (part.length < 3) { continue; }
      const first = part.map(c => Math.hypot(c[0] - w / 2, c[1] - h / 2)).reduce((b, d, i, all) => d < all[b] ? i : b, 0);
      const pts = ([] as number[]).concat(...[...part.slice(first), ...part.slice(0, first)].map(c => c.map(v => Math.round(v * 10) / 10)));
      const shown = o.item.id === beside;
      out.push({ id: 'vov:' + o.item.id, geometry: { shape: 'polygon', points: pts }, colour: shown ? '#4456f9' : '#ff9800',
                 label: `V${o.n}${o.twin ? ' · twin' : ''}`, dashed: !shown, dim: true });
    }
    return out;
  }

  /** Show an overlapping visual image beside the thermal one, which stays: the image beside it changes (side by side;
   *  the thermal image on its own goes side by side; without a pair the visual image opens). */
  pickOverlapping(o: { item: any }): void {
    const th = this.thermalSide?.item;
    if (!th || !this.twinOf(th.id)) { this.open(o.item); return; }
    if (this.captureView !== 'side') { this.captureView = 'side'; }
    if (isThermalImage(this.current)) { this.anchor = o.item; this.loadTwin(); return; }
    this.open(o.item, null, true);           // the visual image is the one marked: it changes, the thermal one stays beside it
    this.anchor = th;
    this.loadTwin();
  }

  pct(share: number): string { return share >= 0.995 ? 'all' : share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`; }

  private placementsOf(path: string): Promise<Map<string, { pose: Pose, w: number }>> {
    if (!this.placements.has(path)) {
      this.placements.set(path, this.review.dataSetImagesOnce(this.projectId, path)
        .then(list => {
          const m = new Map<string, { pose: Pose, w: number }>();
          list.forEach((r: any) => { const pose = poseOf(r.layout); if (pose) { m.set(r.id, { pose, w: Number(r.mediumFileSize?.width) || pose.w }); } });
          return m;
        })
        .catch(() => { this.placements.delete(path); return new Map(); }));
    }
    return this.placements.get(path);
  }

  /** On the visual image: the outlines of the thermal image shown and of the twin, and the findings of the thermal
   *  image shown beside it, labelled in full. Not those of the other thermal images it covers (the user, 2026-11-19:
   *  the visual side showing other thermal images' findings is confusing; choose one in the strip to see its). */
  private coverShapes(): ViewerShape[] {
    const vs = this.visualSide, vpose = poseOf(vs?.record?.layout);
    if (!vs || !vpose || this.covering.length < 2) { return []; }
    const w = vs.width || vpose.w, k = w / vpose.w, h = vpose.h * k, shown = this.shownThermal;
    const outlines: ViewerShape[] = [], marks: ViewerShape[] = [], seen: [number, number][] = [];
    const near = 0.75 / vpose.gsd * k;                                   // the same place within 75 cm
    const order = [...this.covering].sort((a, b) => Number(b.item.id === shown?.id) - Number(a.item.id === shown?.id) || a.n - b.n);
    for (const c of order) {
      const own = c.item.id === shown?.id;
      if (own || c.twin) {
        const pts = ([] as number[]).concat(...footprint(c.pose).map(([x, y]) => pixelOf(vpose, x, y).map(v => Math.round(v * k * 10) / 10)));
        outlines.push({ id: 'cover:' + c.item.id, geometry: { shape: 'polygon', points: pts }, colour: own ? '#4456f9' : '#ff9800',
                        label: `Thermal ${c.n}${c.twin ? ' · twin' : ''}`, dashed: !own, dim: true });
      }
      if (!own) { continue; }
      for (const f of this.findings.filter(x => x.imageId === c.item.source.id && x.geometry?.points?.length)) {
        const g = f.geometry, pts = mapPoints(g.points, c.pose, c.w, vpose, w);
        let cx = 0, cy = 0;
        for (let i = 0; i < pts.length; i += 2) { cx += pts[i]; cy += pts[i + 1]; }
        cx /= pts.length / 2; cy /= pts.length / 2;
        if (cx < 0 || cy < 0 || cx > w || cy > h || seen.some(([x, y]) => Math.hypot(x - cx, y - cy) < near)) { continue; }
        seen.push([cx, cy]);
        marks.push({ id: `tf:${c.item.id}:${f.id}`, colour: this.colourOf(f), label: `${f.defectClass} · thermal ${c.n}`,
                     geometry: { shape: g.shape === 'line' || g.shape === 'point' ? g.shape : 'polygon', points: pts } });
      }
    }
    return [...outlines, ...marks];
  }

  /**
   * The open image's findings on its twin of the same capture, when no plant layout maps them (coverage.ts centreMap:
   * the cameras share the gimbal; their fields of view from their 35 mm focal lengths or the equipment register):
   * dashed and dim, "≈" in the label (approximate: the lenses sit centimetres apart). A click selects the finding.
   */
  private mappedShapes(): ViewerShape[] {
    const t = this.twinRecord, cur = this.record;
    if (!t || !cur || !this.current) { return []; }
    const size = (r: any, w0: number) => {
      const w = Number(r?.mediumFileSize?.width) || w0 || 0;
      const h = Number(r?.mediumFileSize?.height) || (w * (Number(r?.metaData?.ExifImageHeight || r?.metaData?.ImageHeight) / Number(r?.metaData?.ExifImageWidth || r?.metaData?.ImageWidth) || 0.75));
      return { w, h };
    };
    const sensorsOf = (r: any) => [...(this.dataSets.find((d: any) => d.path === r?.folderPath)?.equipment || []), ...(this.project?.equipment || [])]
      .flatMap((u: any) => Array.isArray(u?.sensors) ? u.sensors : []);
    const a = size(cur, this.mediumW), b = size(t, this.twinWidth);
    const out: ViewerShape[] = [];
    for (const f of this.findings.filter(x => x.imageId === this.current.source?.id && x.geometry?.points?.length)) {
      const pts = centreMap(f.geometry.points, { img: cur, ...a, sensors: sensorsOf(cur) }, { img: t, ...b, sensors: sensorsOf(t) });
      if (!pts) { return []; }
      out.push({ id: 'mapped:' + f.id, colour: this.colourOf(f), label: `≈ ${f.defectClass}`, dashed: true, dim: true,
                 geometry: { shape: f.geometry.shape === 'line' || f.geometry.shape === 'point' ? f.geometry.shape : 'polygon', points: pts } });
    }
    return out;
  }

  /** Where each zoom image looks, on its wide image: the zoom and wide cameras share the gimbal and point alike, so the
   *  zoom image is the middle of the wide one, as wide as their 35 mm focal lengths' ratio (approximate: the lenses sit
   *  a few centimetres apart). Zoom images without focal lengths aren't outlined. */
  private zoomShapes(): { shapes: ViewerShape[], marking: boolean } {
    const none = { shapes: [] as ViewerShape[], marking: true };
    if (this.zoomWide) { return none; }
    const vs = this.visualSide;
    const wide = vs ? { record: vs.record, width: vs.width, marking: vs.marking }
      : (!isThermalImage(this.current) && !isZoomImage(this.current) ? { record: this.record, width: this.mediumW, marking: true } : null);
    const list = this.zoomList;
    if (!wide?.record || !list.length) { return none; }
    // the 35 mm focal length, times any digital zoom on top of the lens's ("24 mm", DigitalZoomRatio 1)
    const f35 = (r: any) => parseFloat(String(r?.metaData?.FocalLengthIn35mmFormat ?? r?.metaData?.FocalLengthIn35mmFilm ?? ''))
      * Math.max(1, parseFloat(String(r?.metaData?.DigitalZoomRatio ?? 1)) || 1);
    const w = Number(wide.width) || Number(wide.record.mediumFileSize?.width) || 0;
    const m = wide.record.metaData || {}, sz = wide.record.mediumFileSize || {};
    const aspect = Number(sz.height) && Number(sz.width) ? Number(sz.height) / Number(sz.width)
      : Number(m.ExifImageHeight || m.ImageHeight) / Number(m.ExifImageWidth || m.ImageWidth) || 0.75;
    const h = w * aspect, wf = f35(wide.record);
    const missing = list.filter(z => !this.zoomRecords.has(z.source.id));
    if (missing.length) {
      missing.forEach(z => this.zoomRecords.set(z.source.id, null));
      // once each (the live socket's and AngularFire's results come back inside Angular, so the viewer gets the outlines)
      Promise.all(missing.map(z => this.backend.watchRecord$('images', z.source.id).pipe(take(1)).toPromise()
        .then(r => this.zoomRecords.set(z.source.id, r || {})).catch(() => null))).then(() => this.refreshShapes());
    }
    const shapes: ViewerShape[] = [];
    list.forEach((z, i) => {
      const zf = f35(this.zoomRecords.get(z.source.id));
      if (!w || !wf || !zf || zf <= wf) { return; }
      const k = wf / zf, x0 = w * (1 - k) / 2, y0 = h * (1 - k) / 2, x1 = w - x0, y1 = h - y0;
      shapes.push({ id: 'zoom:' + z.id, colour: '#00c853', label: `Zoom ${i + 1}`, dashed: true,
                    geometry: { shape: 'polygon', points: [x0, y0, x1, y0, x1, y1, x0, y1].map(v => Math.round(v * 10) / 10) } });
    });
    return { shapes, marking: wide.marking };
  }

  /** A thermal image chosen in the strip or on the visual one: shown beside the visual image, marked on itself. */
  /** Show a thermal image the visual one covers beside it: the visual image stays and the thermal one beside it changes.
   *  A thermal finding chosen on the visual image opens its thermal image to mark (the visual one beside it). */
  pickCovering(c: { item: any }, findingId: string = null): void {
    const vs = this.visualSide;
    if (!vs) { return; }
    if (!findingId && !isThermalImage(this.current)) { this.anchor = c.item; this.loadTwin(); return; }
    const anchor = vs.item;
    this.open(c.item, findingId, true);
    this.anchor = anchor;
    this.loadTwin();
  }

  /** A click on the second pane: a covered thermal image or its finding, else that image's own finding. */
  selectOther(id: string | null): boolean {
    if (id && (id.startsWith('cover:') || id.startsWith('tf:'))) { return this.pickCover(id); }
    if (id && id.startsWith('zoom:')) { this.openZoom(id); return true; }
    if (id && id.startsWith('mapped:')) { this.selectFinding(id.slice(7)); return true; }
    this.open(this.other, id);
    return true;
  }

  private openZoom(id: string): void { const z = this.zoomList.find(x => x.id === id.slice(5)); if (z) { this.open(z); } }

  private pickCover(id: string): boolean {
    const [kind, itemId, findingId] = id.split(':');
    const c = this.covering.find(x => x.item.id === itemId);
    if (c) { this.pickCovering(c, kind === 'tf' ? findingId : null); }
    return true;
  }

  private findingShapes(): ViewerShape[] {
    return this.imageFindings.filter(f => f.geometry?.points?.length).map(f => {
      const level = (this.classes.find(c => c.tag === f.defectClass)?.levels || []).find((l: any) => l.level == f.severity);
      const temps = this.tempMap ? statsIn(this.tempMap, f.geometry, this.mediumW) : null;
      return { id: f.id, geometry: f.geometry, colour: this.colourOf(f), label: f.defectClass + (level ? ' · ' + level.title : '') + (temps ? ' · ' + rangeText(temps) : ''),
               dim: !!this.selectedId && f.id !== this.selectedId };
    });
  }

  setTool(t: Tool): void {
    if (this.readOnly && this.tools.find(x => x.key === t)?.edits) { return; }
    this.tool = t;
  }

  /** The image a snapshot was taken from, or the video a frame was captured from (in this inspection). */
  get parentItem(): any { return this.current?.parentId ? this.items.find(e => e.id === this.current.parentId) || null : null; }

  clock(s: number): string { const n = Math.max(0, Math.round(Number(s) || 0)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; }

  openRelated(e: any): void { this.open(this.items.find(i => i.id === e.id) || e); }

  selectFinding(id: string | null): void {
    if (id && id.startsWith('snap:')) { this.openRelated({ id: id.slice(5) }); return; }
    if (id && id.startsWith('measure:')) { return; }     // a saved measurement: nothing to open
    if (id && id.startsWith('seen:')) { const x = this.seenHere.find(v => v.f.id === id.slice(5)); if (x) { this.openSeen(x); } return; }
    if (id && (id.startsWith('cover:') || id.startsWith('tf:'))) { this.pickCover(id); return; }
    if (id && id.startsWith('zoom:')) { this.openZoom(id); return; }
    if (id && id.startsWith('vov:')) { const o = this.overlapping.find(x => x.item.id === id.slice(4)); if (o) { this.pickOverlapping(o); } return; }
    this.selectedId = id;
    if (this.selected) { this.lastClass = this.selected.defectClass; }
    this.chooseTimelineTag();
    this.refreshShapes();
    this.router.navigate([], { relativeTo: this.route, queryParams: { item: this.current?.id, finding: id }, replaceUrl: true });
  }

  draw(g: Geometry): void {
    if (!this.classes.length) {
      this.toastr.warning('', `This inspection has no ${this.org.terms.defectClass.plural.toLowerCase()} yet: add them on its ${this.org.terms.defectClass.plural} tab.`);
      return;
    }
    if (this.isThermal && !this.tempMap && !this.mapLoading) {
      this.toastr.info('', 'This image has no temperatures yet, so none are shown: use Read temperatures above the image.');
    }
    const here = this.classesHere, m = this.currentMethod;
    if (!here.length) {
      this.toastr.warning('', `No ${this.org.terms.defectClass.plural.toLowerCase()} apply to ${methodWord(m)} data here: on the ${this.org.terms.defectClass.plural} tab, add one or say which apply to ${methodWord(m)}.`);
      return;
    }
    const cls = here.find(c => c.tag === this.lastClass)?.tag || (m === 'thermal' && this.hotspotClass) || here[0].tag;
    const temps = this.tempMap ? statsIn(this.tempMap, g, this.mediumW) : null;
    this.review.addFinding(this.current, g, cls, 0, temps, m)
      .then(id => { this.selectFinding(id); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save the finding'));
  }

  move(ev: { id: string, dx: number, dy: number }): void {
    const f = this.findings.find(x => x.id === ev.id);
    if (!f?.geometry) { return; }
    const geometry = moved(f.geometry, ev.dx, ev.dy);
    f.geometry = geometry;          // show it where it was dropped until the record updates
    this.refreshShapes();
    const temps = this.tempMap ? statsIn(this.tempMap, geometry, this.mediumW) : null;
    this.review.updateFinding(f, { geometry, ...(temps ? { thermal: temps } : {}) })
      .catch(e => this.toastr.error('', e?.message || 'Could not move the finding'));
  }

  deleteSelected(): void {
    const f = this.selected;
    if (!f || this.readOnly) { return; }
    this.confirm.open(`Delete this ${f.defectClass} ${this.org.terms.finding.singular.toLowerCase()}?`, { trueButtonTitle: 'Delete', falseButtonTitle: 'Cancel' })
      .afterClosed().subscribe((yes: boolean) => {
        if (!yes) { return; }
        this.review.deleteFinding(f).then(() => this.selectFinding(null)).catch(e => this.toastr.error('', e?.message || 'Could not delete'));
      });
  }

  // ---------- measuring and snapshots ----------

  measured(line: number[]): void { this.measureLine = line; this.knownMm = null; }

  // ---------- measurements saved on the image (the industry packs, P2; reports draw them)
  measureName = '';
  savingMeasure = false;
  saveMeasurement(): void {
    if (!this.measureLine || !this.current) { return; }
    this.savingMeasure = true;
    this.backend.platformApi.evidence.addMeasurement(this.current.id, this.measureLine, this.measureName.trim())
      .then(() => { this.toastr.success('', 'Measurement saved on the image: reports show it'); this.measureLine = null; this.measureName = ''; })
      .catch(e => this.toastr.error('', e?.message || 'Could not save the measurement'))
      .finally(() => this.savingMeasure = false);
  }
  removeMeasurement(m: any): void {
    this.backend.platformApi.evidence.removeMeasurement(this.current.id, m.id).catch(e => this.toastr.error('', e?.message || 'Could not remove it'));
  }
  /** A saved measurement's name and length, by the image's scale now. */
  savedText(m: any): string {
    const s = this.imageScale;
    const len = s && m.lengthPx ? lengthText(m.lengthPx * s.mmPerPx) : m.lengthMm ? lengthText(m.lengthMm) : `${Math.round(m.lengthPx || 0)} px`;
    return m.label ? `${m.label}: ${len}` : len;
  }

  /** The scale measurements use: set by measuring, else from the plan or the camera (geometry.ts scaleOf). */
  get imageScale(): ImageScale | null { return this.current?.source?.collection === 'images' ? scaleOf(this.current) : null; }
  get autoScaleName(): string { return this.current?.autoScale?.source === 'plan' ? "plan's" : "camera's"; }
  get scaleNoteText(): string { return scaleNote(this.imageScale, this.current?.scale?.byName); }

  get measuredText(): string {
    if (!this.measureLine) { return ''; }
    const px = lengthOf({ shape: 'line', points: this.measureLine });
    const s = this.imageScale;
    return s ? `${s.source === 'manual' ? '' : '≈ '}${lengthText(px * s.mmPerPx)}` : `${Math.round(px).toLocaleString()} px`;
  }

  clearScale(): void {
    this.review.setScale(this.current, null)
      .then(() => this.toastr.success('', `Measurements now use the ${this.autoScaleName} scale`))
      .catch(e => this.toastr.error('', e?.message || 'Could not change the scale'));
  }

  setScale(): void {
    const px = lengthOf({ shape: 'line', points: this.measureLine });
    if (!(this.knownMm > 0) || !px) { return; }
    this.review.setScale(this.current, Math.round((this.knownMm / px) * 100000) / 100000)
      .then(() => { this.toastr.success('', 'Scale set: measurements use the length you gave'); this.measureLine = null; })
      .catch(e => this.toastr.error('', e?.message || 'Could not set the scale'));
  }

  snapshot(b: { x: number, y: number, w: number, h: number }): void {
    this.tool = 'select';
    this.toastr.info('', 'Saving the snapshot…');
    this.review.snapshot(this.record, this.mediumWidth, b, this.current.tagIds || [], this.project.assetId)
      .then(name => this.toastr.success('', `${name} saved, at this image's tags; it appears in the list shortly`))
      .catch(e => this.toastr.error('', e?.message || 'Could not save the snapshot'));
  }

  capture(video: HTMLVideoElement): void {
    this.capturing = true;
    this.review.captureFrame(video, this.record, this.project.assetId)
      .then(name => this.toastr.success('', `${name} saved; it appears in the list shortly`))
      .catch(e => this.toastr.error('', e?.message || 'Could not capture the frame'))
      .finally(() => this.capturing = false);
  }

  // ---------- frames of a video ----------

  /** The current video's captured frames, in time order, with the findings and tags marked on them (kept until they change). */
  get videoFrames(): VideoFrame[] {
    if (this.current?.kind !== 'video') { return []; }
    const key = [this.current, this.items, this.findings, this.tags, this.classes];
    if (this.framesKey && key.every((k, i) => k === this.framesKey[i])) { return this.framesValue; }
    this.framesKey = key;
    const tagName = new Map<string, string>(this.tags.map(t => [t.id, t.name]));
    this.framesValue = this.items.filter(e => e.parentId === this.current.id && e.kind === 'frame')
      .map(e => {
        const fs = this.findings.filter(f => f.imageId === e.source.id && f.geometry?.points?.length)
          .sort((a, b) => (b.severity || 0) - (a.severity || 0));
        const tagIds = new Set<string>([...(e.tagIds || []), ...fs.reduce((l, f) => l.concat(f.assetTagIds || []), [])]);
        return {
          item: e, time: Number(e.frameTime) || 0,
          findings: fs.map(f => {
            const level = (this.classes.find(c => c.tag === f.defectClass)?.levels || []).find((l: any) => l.level == f.severity);
            return { id: f.id, label: f.defectClass + (level ? ' · ' + level.title : ''), colour: this.colourOf(f), geometry: f.geometry };
          }),
          tags: Array.from(tagIds).filter(id => tagName.has(id)).map(id => ({ id, name: tagName.get(id) })),
        };
      })
      .sort((a, b) => a.time - b.time);
    return this.framesValue;
  }
  private framesKey: any[] = null;
  private framesValue: VideoFrame[] = [];

  /** Tags marked in the current video's frames, each with the times it shows. */
  get videoTags(): { id: string, name: string, frames: VideoFrame[] }[] {
    const frames = this.videoFrames;
    if (frames !== this.tagsFor) {
      this.tagsFor = frames;
      const by = new Map<string, { id: string, name: string, frames: VideoFrame[] }>();
      frames.forEach(f => f.tags.forEach(t => {
        if (!by.has(t.id)) { by.set(t.id, { ...t, frames: [] }); }
        by.get(t.id).frames.push(f);
      }));
      this.tagsValue = Array.from(by.values()).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    }
    return this.tagsValue;
  }
  private tagsFor: VideoFrame[] = null;
  private tagsValue: { id: string, name: string, frames: VideoFrame[] }[] = [];

  get videoFindingCount(): number { return this.videoFrames.reduce((n, f) => n + f.findings.length, 0); }

  // ---------- timeline ----------

  get timelineChoices(): any[] {
    const ids = new Set<string>([...(this.selected?.assetTagIds || []), ...(this.current?.tagIds || [])]);
    return this.tags.filter(t => ids.has(t.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  /** The tag history open or folded (remembered). */
  tagHistoryOpen = localStorage.getItem('deepdive.tagHistory') !== 'folded';
  setTagHistory(open: boolean): void { this.tagHistoryOpen = open; localStorage.setItem('deepdive.tagHistory', open ? 'open' : 'folded'); }

  /** The most specific of some tags: the deepest in the tree (a module rather than its table, a table rather than its station). */
  private deepest(ids: string[]): string | null {
    const byId = new Map(this.tags.map((t: any) => [t.id, t]));
    const depth = (id: string) => { let n = 0, t: any = byId.get(id); while (t?.parentId && n < 50) { n++; t = byId.get(t.parentId); } return n; };
    return ids.filter(id => byId.has(id)).sort((a, b) => depth(b) - depth(a) || String(byId.get(a).name).localeCompare(String(byId.get(b).name), undefined, { numeric: true }))[0] || null;
  }

  private chooseTimelineTag(): void {
    const choices = this.timelineChoices;
    if (choices.some(t => t.id === this.timelineTagId)) { return; }
    // the finding's own place first, else the image's most specific tag (not its whole station)
    this.timelineTagId = this.deepest(this.selected?.assetTagIds || []) || this.deepest(this.current?.tagIds || []) || choices[0]?.id || null;
  }

  openFromTimeline(e: any): void {
    if (e.projectId === this.projectId) { this.open(this.items.find(i => i.id === e.id) || e); return; }
    this.router.navigate(['/dashboard/projects', e.projectId, 'review'], { queryParams: { item: e.id } });
  }

  // ---------- keyboard ----------

  @HostListener('document:keydown', ['$event'])
  key(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t?.tagName) || t?.isContentEditable || this.dialog.openDialogs.length) { return; }
    const k = e.key.toLowerCase();
    const tool = this.tools.find(x => x.keyName.toLowerCase() === k);
    if (tool && !e.ctrlKey && !e.metaKey) { this.setTool(tool.key); e.preventDefault(); return; }
    if (e.key === 'ArrowRight') { this.step(1); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { this.step(-1); e.preventDefault(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) { this.deleteSelected(); e.preventDefault(); }
    else if (e.key === 'Escape') { this.viewer?.cancelDraft(); if (this.tool !== 'select') { this.tool = 'select'; } else { this.selectFinding(null); } }
    else if (e.key === 'Enter' && e.shiftKey) { this.reviewedNext(); e.preventDefault(); }
    else if (/^[1-9]$/.test(e.key) && this.selected) { this.panel?.severityKey(Number(e.key)); }
    else if (e.key === 'f' && this.selected?.geometry) { this.viewer?.zoomTo(boundsOf(this.selected.geometry)); }
  }
}
