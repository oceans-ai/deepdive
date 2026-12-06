import { Component, OnDestroy, OnInit, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { combineLatest, from, merge, of, Subject, Subscription } from 'rxjs';
import { filter, map, switchMap, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { downloadCsv, fileSafe } from '../shared/csv-download';
import { primaryReference } from '../models/reference';
import { plantIndex$, PlantTagIndex } from '../models/plant-tags';
import { PlanPin, PlantPlanComponent } from './plant-plan.component';
import { ProfileService } from '../services/profile.service';
import { AssetProfile } from '../models/profile';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';
import { MapMarker, MapPlacement } from './data-map.component';
import { Model3dComponent } from './model-3d.component';
import { CONDITIONS, conditionOf, conditionOfFinding, inkOn } from '../models/condition';
import { MatDialog } from '@angular/material/dialog';
import { take } from 'rxjs/operators';
import { VideoModalComponent } from '../video-modal/video-modal.component';
import { LocationPicker } from '../shared/location-picker';
import { thicknessOf, utByTag, UtGlance } from './tag-thickness.component';

interface TagRow { tag: any; depth: number; children?: number; open?: boolean; module?: { id: string, row: number }; }

/**
 * The asset's tags (components and points that data attaches to) beside a data map: the baseline drawing
 * with each tag where its label sits, coloured by the condition found in the chosen inspection.
 * Tags are placed by locating them first (a point or an area on the drawing), then filling in their details;
 * placing writes a drawing label, and labels on drawings and models become tags (functions/src/tags.ts).
 */
@Component({
    selector: 'app-asset-tags',
    template: `
    @if (asset) {
      <div class="ws-body tags-layout">
        <section class="tags-list">
          <div class="tags-list__head">
            <div class="ws-section-title m-0">Tags</div>
            @if (org.canEdit) {
              <button mat-stroked-button color="primary" (click)="newTag()"><mat-icon>add_location_alt</mat-icon> New tag</button>
            }
          </div>
          @if (org.canEdit && placesInfo) {
            <!-- tags with their own place (E4): their own weather and conditions -->
            <div class="tag-places" data-part="tag-places">
              <span class="hint">{{ placesInfo.tags.length }} tag{{ placesInfo.tags.length === 1 ? '' : 's' }} with their own place.</span>
              @if (placesInfo.geoLayouts) { <button mat-button type="button" (click)="placesFromLayout()" [disabled]="placesBusy" data-act="places-from-layout" title="Each tag drawn on the georeferenced plant layout at its point; the tags above them at the middle of theirs. Places set by hand stay.">From the plant layout</button> }
              <label class="file-btn" title="A CSV with tag (its name, code or id), lat and lon">From a file<input type="file" accept=".csv,text/csv,text/plain" (change)="placesFromFile($event)" hidden data-field="places-file"></label>
              <button mat-button type="button" (click)="placesTemplate()" data-act="places-template" title="Every tag of this asset, with lat and lon to fill in (WGS84 decimal degrees)">Template</button>
            </div>
          }
          @if (org.canEdit && profile && missingComponents) {
            <div class="from-profile">
              <span>{{ missingComponents }} {{ missingComponents === 1 ? 'component' : 'components' }} of
                <a [routerLink]="['/dashboard/admin/profiles', profile.key]" [queryParams]="{ back: here, backLabel: 'the tags' }">{{ profile.title }}</a> {{ missingComponents === 1 ? 'is' : 'are' }} not tags yet.</span>
                <button mat-stroked-button color="primary" (click)="addFromProfile()" [disabled]="addingFromProfile">
                {{ addingFromProfile ? 'Adding…' : 'Add them as tags' }}</button>
              </div>
            }
            @if (has2d && has3d && filterCounts.all) {
              <div class="placed-filter" role="toolbar" aria-label="Show tags">
                <button type="button" [class.active]="placedFilter === 'all'" (click)="setPlacedFilter('all')">All {{ filterCounts.all }}</button>
                <button type="button" [class.active]="placedFilter === 'not2d'" (click)="setPlacedFilter('not2d')"
                title="Tags not yet placed on a 2D drawing">Not on 2D {{ filterCounts.not2d }}</button>
                <button type="button" [class.active]="placedFilter === 'not3d'" (click)="setPlacedFilter('not3d')"
                title="Tags not yet placed on a 3D model">Not on 3D {{ filterCounts.not3d }}</button>
              </div>
            }
            @if (!rows.length && placedFilter !== 'all') {
              <p class="hint">Every tag is placed on the {{ placedFilter === 'not2d' ? '2D drawing' : '3D model' }}.</p>
            }
            @if (!rows.length && placedFilter === 'all') {
              <app-empty-state [compact]="true" icon="account_tree" title="No tags yet" help="tags"
                text="Tags are this asset's parts and places (components, CMLs, modules). Add them from its profile's components, with New tag, from a drawing, model or plant layout, or by importing UT readings."></app-empty-state>
            }
            @if (linked.size) {
              <p class="hint linked-hint"><mat-icon>link</mat-icon> number of {{ org.terms.finding.plural.toLowerCase() }} linked to a tag</p>
            }
            @if (tags.length > 30) {
              <input class="tag-search" type="search" [(ngModel)]="search" (ngModelChange)="refresh()"
                placeholder="Find a tag or module, e.g. PDT2-T139" aria-label="Find a tag or module">
            }
            @if (search && !rows.length) {
              <p class="hint">Nothing named like that.</p>
            }
            @for (r of rows; track rowKey($index, r)) {
              <!-- a module without a tag of its own yet (nothing attached to it): from the plant layout, opening on the plant map -->
              @if (r.module) {
                <a class="tag-row virtual" [style.padding-left.px]="30 + r.depth * 18"
                  [routerLink]="inspectionId ? ['/dashboard/projects', inspectionId, 'plant-map'] : null" [queryParams]="{ module: r.module.id }"
                  [title]="'Module ' + r.module.id + ': nothing recorded on it yet' + (inspectionId ? '. Open it on the plant map' : '')">
                  <span class="dot"></span><mat-icon class="kind">crop_portrait</mat-icon><span class="name">{{ r.module.id }}</span></a>
                } @else {
                  <button type="button" class="tag-row" [class.selected]="r.tag.id === selectedId"
                    [style.padding-left.px]="(r.children ? 0 : 18) + 12 + r.depth * 18" (click)="selectTag(r.tag.id)">
                    @if (r.children) {
                      <span class="caret" (click)="toggle(r, $event)" role="button" [attr.aria-expanded]="r.open"
                      [attr.aria-label]="(r.open ? 'Fold ' : 'Open ') + r.tag.name">{{ r.open ? '▾' : '▸' }}</span>
                    }
                    <span class="dot" [style.background]="conditionOfTag(r.tag).colour" [title]="conditionOfTag(r.tag).label"></span>
                    <mat-icon class="kind">{{ r.tag.kind === 'component' ? 'widgets' : 'place' }}</mat-icon>
                    <span class="name">{{ r.tag.name }}</span>
                    @if (r.tag.code) {
                      <span class="code">{{ r.tag.code }}</span>
                    }
                    @if (linked.get(r.tag.id); as n) {
                      <span class="linked" [title]="n + (n === 1 ? ' finding is' : ' findings are') + ' linked to this tag, so it cannot be deleted while they are'">
                        <mat-icon>link</mat-icon>{{ n }}</span>
                      }
                      @if (r.children && !r.open) {
                        <span class="count">{{ r.children | number }}</span>
                      }
                      <span class="chips">
                        @if (r.tag.source === 'plant') {
                          <span class="chip src" title="Made from the plant layout's structure: its name and place in the tree come from the layout">From layout</span>
                        }
                        @if (placedOn(r.tag, 'layout')) {
                          <span class="chip" title="Placed by hand on the plant layout">On layout</span>
                        }
                        @if (placedOn(r.tag, 'drawing')) {
                          <span class="chip" title="Placed on a 2D drawing">2D</span>
                        }
                        @if (placedOn(r.tag, 'model')) {
                          <span class="chip" title="Placed on a 3D model">3D</span>
                        }
                      </span>
                    </button>
                  }
                }
              </section>
              <section class="tags-main">
                <div class="map-head">
                  <div class="ws-section-title m-0">Data map</div>
                  <div class="surface" role="tablist" aria-label="Map on">
                    <button type="button" role="tab" [attr.aria-selected]="is2d" [class.active]="is2d" (click)="userChose = true; setSurface('2d')">2D drawing</button>
                    <button type="button" role="tab" [attr.aria-selected]="surface === '3d'" [class.active]="surface === '3d'" (click)="userChose = true; setSurface('3d')">3D model</button>
                    @if (hasSchematic) {
                      <button type="button" role="tab" [attr.aria-selected]="surface === 'schematic'" [class.active]="surface === 'schematic'" (click)="userChose = true; setSurface('schematic')"
                        data-surface="schematic" title="The turbine's (or jacket's) maps drawn from its description: each part its tags name, in the tag's condition">Schematic</button>
                    }
                  </div>
                  <!-- the 2D drawings: the plant layout (a solar asset's) and the image drawings -->
                  @if (is2d && (imageDrawings.length || plant)) {
                    <mat-select class="drawing-select" [value]="surface === 'plant' ? PLANT : $safeNavigationMigration(drawing?.id)" (selectionChange)="chooseDrawing($event.value)" aria-label="Drawing">
                      @if (plant) {
                        <mat-option [value]="PLANT">{{ plant.layout.fileName || 'Plant layout' }} (plant layout){{ plant.layout.id === asset.baselineDrawingId ? ' (baseline)' : '' }}</mat-option>
                      }
                      @for (d of imageDrawings; track d) {
                        <mat-option [value]="d.id">{{ d.fileName || 'Drawing' }}{{ d.id === asset.baselineDrawingId ? ' (baseline)' : '' }}</mat-option>
                      }
                    </mat-select>
                    @if (org.canEdit && shownDrawingId && shownDrawingId !== asset.baselineDrawingId && (imageDrawings.length + (plant ? 1 : 0)) > 1) {
                      <button mat-button color="primary"
                      (click)="makeBaseline()">Make baseline</button>
                    }
                    @if (shownDrawingId && shownDrawingId === asset.baselineDrawingId) {
                      <span class="baseline-badge"><mat-icon>verified</mat-icon> Baseline</span>
                    }
                  }
                </div>
                <div class="map-head">
                  <span class="lbl">Condition in</span>
                  <mat-select class="drawing-select" [value]="inspectionId" (selectionChange)="chooseInspection($event.value)" aria-label="Inspection">
                    @for (i of inspections; track i) {
                      <mat-option [value]="i.id">{{ i.name }}{{ i.inspectionDate ? ' (' + i.inspectionDate + ')' : '' }}</mat-option>
                    }
                  </mat-select>
                  <span class="legend">
                    @for (c of legend; track c) {
                      <span><span class="dot" [style.background]="c.colour"></span>{{ c.label }}</span>
                    }
                  </span>
                  @if (hasUt) {
                    <!-- CMLs with UT are coloured by it (tag-thickness.component.ts utByTag) -->
                    <span class="legend legend--ut" data-part="ut-legend"><b>CMLs, by UT:</b>
                      <span><span class="dot" style="background:#2e7d32"></span>Fine</span>
                      <span><span class="dot" style="background:#e0a100"></span>Due, or under 2 years left</span>
                      <span><span class="dot" style="background:#c62828"></span>At or below tmin</span>
                    </span>
                  }
                </div>
                @if (org.canEdit && surface !== 'schematic' && (surface === 'plant' ? !!plant : surface === '2d' ? drawing : model3d?.tiling?.status === 'ready')) {
                  <div class="place-bar">
                    @if (!placing) {
                      <span class="lbl">Place a tag:</span>
                      <button mat-stroked-button (click)="startPlacing('point')"><mat-icon>add_location</mat-icon> Point</button>
                      <button mat-stroked-button (click)="startPlacing('area')"><mat-icon>crop_free</mat-icon> Area</button>
                    } @else {
                      <mat-icon class="place-icon">{{ placing === 'point' ? 'add_location' : 'crop_free' }}</mat-icon>
                      <span class="place-hint">{{ placeHint }}</span>
                      <mat-button-toggle-group class="toggle-btn" [value]="placing" (change)="placing = $event.value" aria-label="Point or area">
                        <mat-button-toggle value="point" [class.activeToggle]="placing === 'point'">Point</mat-button-toggle>
                        <mat-button-toggle value="area" [class.activeToggle]="placing === 'area'">Area</mat-button-toggle>
                      </mat-button-toggle-group>
                      <button mat-button (click)="cancelPlacing()">Cancel</button>
                    }
                  </div>
                }
                @if (surface === '2d') {
                  <app-data-map [imageUrl]="$safeNavigationMigration(drawing?.fileUrl)" [markers]="markers" [selectedId]="selectedId" (select)="selectTag($event)"
                  [placing]="pending ? null : placing" [pending]="pending" (placed)="onPlaced($event)"></app-data-map>
                }
                @if (surface === '3d') {
                  <app-model-3d #m3d [asset]="asset" [canEdit]="org.canEdit" [placing]="pending3d ? null : placing"
                    [markers]="markers3d" [selectedMarkerId]="selectedId" (placed)="onPlaced3d($event)"
                  (markerSelect)="selectTag($event)" (modelChange)="model3d = $event; refresh()"></app-model-3d>
                }
                <!-- a solar asset: the plant layout as its drawing (the plant's tags are its stations, tables and modules) -->
                @if (surface === 'plant' && plant) {
                  <div class="plant-surface">
                    <app-plant-plan #pplan [file]="plant.file" [showFootprints]="false" selectionStyle="outline" [marks]="plantMarks" [selection]="plantSelection" [selected]="plantModule"
                      [pins]="plantPins" [selectedPin]="selectedId" [placing]="pending ? null : placing" (placed)="onPlaced($event)"
                    (pinPicked)="selectTag($event, true)" (picked)="pickModule($event.module)"></app-plant-plan>
                    <p class="hint m-0">{{ plantHint }}</p>
                  </div>
                }
                @if (surface === 'schematic' && pickingPart) {
                  <div class="place-bar" data-part="schematic-picking">
                    <mat-icon class="place-icon">touch_app</mat-icon>
                    <span class="place-hint">Click a part of the schematic: the new tag is named after it, and so tied to it.</span>
                    <button mat-button (click)="pickingPart = false; startNew()" data-act="schematic-type-name">Type a name instead</button>
                    <button mat-button (click)="pickingPart = false">Cancel</button>
                  </div>
                }
                @if (surface === 'schematic') {
                  <app-schematic-surface [picking]="pickingPart" (part)="newTagFor($event)" [asset]="asset" [inspectionId]="inspectionId" [tags]="tags" [conditionOf]="condOfTag" [selectedId]="selectedId" [stamp]="condStamp"
                    (select)="selectTag($event)" (openFinding)="openFinding($event)"></app-schematic-surface>
                }
                @if (surface === '2d' && dxfOnly) {
                  <p class="hint">DXF drawings are shown on the Models & drawings tab; the data map uses image drawings for now.</p>
                }
                @if (editing || selected) {
                  <mat-card appearance="outlined" class="tag-card">
                    @if (!editing) {
                      <div class="tag-card__head">
                        <div>
                          <h2>{{ selected.name }}</h2>
                          <div class="meta">{{ selected.kind === 'component' ? org.label('component') : 'Point' }}
                            @if (parentName(selected)) {
                              <span> · in {{ parentName(selected) }}</span>
                            }
                            @if (selected.code) {
                              <span> · {{ selected.code }}</span>
                            }</div>
                          </div>
                          @if (org.canEdit) {
                            <div>
                              @if (selected.source !== 'plant') {
                                <button mat-icon-button (click)="startMerge()" aria-label="Merge into another tag"
                                  title="Merge into another tag: the same thing made twice (e.g. by hand and from the plant layout)"><mat-icon>merge_type</mat-icon></button>
                                }
                                <button mat-icon-button (click)="startEdit()" aria-label="Edit tag"><mat-icon>edit</mat-icon></button>
                                <button mat-icon-button (click)="remove()" aria-label="Delete tag" [disabled]="deleting"
                                  [title]="linked.get(selected.id) ? 'Findings are linked to this tag' : 'Delete tag'"><mat-icon>delete</mat-icon></button>
                                </div>
                              }
                            </div>
                            @if (selected.description) {
                              <p>{{ selected.description }}</p>
                            }
                            <dl class="facts">
                              <div><dt>Placed on</dt><dd>{{ placementText(selected) }}</dd></div>
                              <div><dt>Data</dt><dd>{{ streamText(selected) }}</dd></div>
                              <div data-part="tag-place"><dt>Place</dt><dd>{{ placeText(selected) }}
                                @if (org.canEdit) { <button mat-button type="button" class="inline" (click)="setPlace(selected)" data-act="tag-place-set">{{ selected.place?.lat != null ? 'Move' : 'Set on the map' }}</button>
                                  @if (selected.place?.lat != null) { <button mat-button type="button" class="inline" (click)="clearPlace(selected)" data-act="tag-place-clear">Clear</button> } }
                                @if (selected.place?.lat != null) { <a class="inline" [routerLink]="['/dashboard/assets', asset?.id]" [queryParams]="{ at: selected.id }" data-act="tag-conditions">Its conditions</a> }</dd></div>
                            </dl>
                            <app-tag-sensors [assetId]="asset?.id" [tagIds]="[selected.id]"></app-tag-sensors>
                            <!-- UT at this tag and the CMLs under it, every visit (the same component as Review's) -->
                            <app-tag-thickness [assetId]="asset?.id" [tagIds]="[selected.id]" title="UT thickness at this tag"></app-tag-thickness>
                            <h3 class="sub">{{ org.terms.finding.plural }} at this tag</h3>
                            @if (!history.length) {
                              <p class="hint m-0">None recorded.</p>
                            }
                            @for (h of history; track h) {
                              <div class="history">
                                <div class="history__head"><span class="dot" [style.background]="h.condition.colour"></span>
                                <b>{{ h.inspection?.name || 'Inspection' }}</b><span class="muted">{{ h.inspection?.inspectionDate }}</span></div>
                                @for (f of h.findings; track f) {
                                  <div class="finding-row">
                                    <a class="finding" [routerLink]="['/dashboard/projects', f.projectId, 'review']" [queryParams]="{ item: 'images_' + f.imageId, finding: f.id }">
                                      <span class="sev" [style.background]="sevColour(f)" [style.color]="inkFor(f)">{{ f.severityLabel || ('Level ' + f.severity) }}</span> {{ f.defectClass }}
                                      @if (f.kind === 'thermal') {
                                        <span class="muted">thermal</span>
                                      }
                                    </a>
                                    @if (!isDirectlyAt(f, selected)) {
                                      <span class="muted">at {{ tagNamesOf(f) }}</span>
                                    }
                                    @if (org.canEdit && isDirectlyAt(f, selected)) {
                                      <button mat-icon-button class="unlink" (click)="unlink(f, selected)"
                                        [attr.aria-label]="'Unlink ' + f.defectClass + ' from ' + selected.name" title="Unlink from this tag"><mat-icon>link_off</mat-icon></button>
                                      }
                                    </div>
                                  }
                                </div>
                              }
                              <h3 class="sub">Images and videos at this tag</h3>
                              @if (!evidence.length) {
                                <p class="hint m-0">None linked yet. Link them from an image or video's Tags and links panel.</p>
                              }
                              @for (g of evidence; track g) {
                                <div class="history">
                                  <div class="history__head" [attr.data-ev-group]="g.dataSet"><b>{{ g.inspection?.name || 'Inspection' }}</b>@if (g.dataSet) { <span class="ev-set" data-part="ev-dataset"><mat-icon>folder</mat-icon>{{ g.dataSet }}</span> }<span class="muted">{{ g.inspection?.inspectionDate }} · {{ g.items.length }}</span></div>
                                  <div class="ev-grid">
                                    @for (e of g.items; track e) {
                                      <a class="ev-tile" (click)="openEvidence(e)" [title]="e.narration?.text || e.title">
                                        @if (e.thumbUrl) {
                                          <img [src]="e.thumbUrl" alt="">
                                        }
                                        @if (e.kind !== 'image') {
                                          <span class="ev-kind">{{ kindWord(e) }}</span>
                                        }
                                        <span class="ev-name">{{ e.title }}</span>
                                        @if (e.narration?.text) {
                                          <span class="ev-note">{{ e.narration.text }}</span>
                                        }
                                      </a>
                                    }
                                  </div>
                                </div>
                              }
                              <!-- the same thing made twice: this one's placements, findings, images and tags under it go to the other -->
                              @if (merging) {
                                <div class="merge">
                                  <span class="lbl">Merge {{ selected.name }} into</span>
                                  <app-tag-picker class="merge-pick" [tags]="mergeTargets" [value]="mergeInto" [showNone]="false" placeholder="Choose a tag" (valueChange)="mergeInto = $event" data-part="merge-into"></app-tag-picker>
                                  <button mat-flat-button color="primary" [disabled]="!mergeInto || mergeBusy" (click)="merge()">{{ mergeBusy ? 'Merging…' : 'Merge' }}</button>
                                  <button mat-button (click)="merging = false">Cancel</button>
                                </div>
                              }
                              @if (org.canEdit && surface !== 'schematic' && (surface === 'plant' ? !!plant && selected.source !== 'plant' : surface === '2d' ? drawing : model3d?.tiling?.status === 'ready')) {
                                <div class="card-actions">
                                  <button mat-stroked-button color="primary" (click)="startPlacing('point', selected.id)">
                                    <mat-icon>{{ labelOn(selected) ? 'open_with' : 'add_location' }}</mat-icon> {{ labelOn(selected) ? 'Move on this ' + surfaceWord : 'Place on this ' + surfaceWord }}</button>
                                    @if (labelOn(selected)) {
                                      <button mat-button color="warn" (click)="removeFromSurface(selected)">Remove from this {{ surfaceWord }}</button>
                                    }
                                    @if (surface === '3d' && labelOn(selected)) {
                                      <button mat-button (click)="m3d?.flyTo(selected.id)">Show on the model</button>
                                    }
                                  </div>
                                }
                              } @else {
                                <h2>{{ draft.id ? 'Edit tag' : (pending || pending3d) ? 'Tag at this spot' : 'New tag' }}</h2>
                                <form (ngSubmit)="save()" #f="ngForm" class="tag-form">
                                  @if ((pending || pending3d) && !draft.id && tags.length) {
                                    <mat-button-toggle-group name="mode" [(ngModel)]="draft.mode" class="mb-2 toggle-btn" aria-label="New or existing tag">
                                      <mat-button-toggle value="new" [class.activeToggle]="draft.mode === 'new'">New tag</mat-button-toggle>
                                      <mat-button-toggle value="existing" [class.activeToggle]="draft.mode === 'existing'">Existing tag</mat-button-toggle>
                                    </mat-button-toggle-group>
                                  }
                                  @if (draft.mode === 'existing') {
                                    <label class="dlg-label">Tag</label>
                                    <app-tag-picker [tags]="tags" [notes]="movesHere" [value]="draft.existingId || null" [showNone]="false" placeholder="Choose a tag"
                                                    (valueChange)="draft.existingId = $event" data-part="existing-tag"></app-tag-picker>
                                  }
                                  @if (draft.mode !== 'existing') {
                                    <label class="dlg-label">Name</label>
                                    <mat-form-field appearance="outline" class="w-100">
                                      <input matInput name="name" [(ngModel)]="draft.name" required maxlength="120" id="tag-name">
                                    </mat-form-field>
                                    <div class="row">
                                      <div class="col-6">
                                        <label class="dlg-label">Kind</label>
                                        <mat-form-field appearance="outline" class="w-100">
                                          <mat-select name="kind" [(ngModel)]="draft.kind" aria-label="Kind">
                                            <mat-option value="component">{{ org.label('component') }} (can contain other tags)</mat-option>
                                            <mat-option value="point">Point</mat-option>
                                          </mat-select>
                                        </mat-form-field>
                                      </div>
                                      <div class="col-6">
                                        <label class="dlg-label">Part of</label>
                                        <app-tag-picker [tags]="parentOptions" [value]="draft.parentId || null" noneLabel="Nothing (top level)" (valueChange)="draft.parentId = $event" data-part="part-of"></app-tag-picker>
                                      </div>
                                    </div>
                                    <label class="dlg-label">Code (optional)</label>
                                    <mat-form-field appearance="outline" class="w-100">
                                      <input matInput name="code" [(ngModel)]="draft.code" maxlength="60" placeholder="e.g. a designation code from your standard">
                                    </mat-form-field>
                                    <label class="dlg-label">Description (optional)</label>
                                    <mat-form-field appearance="outline" class="w-100">
                                      <textarea matInput name="description" rows="2" [(ngModel)]="draft.description" maxlength="500"></textarea>
                                    </mat-form-field>
                                    <label class="dlg-label">Thermal limit (optional, overrides the profile's)</label>
                                    <div class="thermal-row">
                                      <mat-form-field appearance="outline"><input matInput type="number" name="tMax" [(ngModel)]="draft.thermalMax" placeholder="Hotter than °C" aria-label="Hotter than (°C)"></mat-form-field>
                                      <mat-form-field appearance="outline"><input matInput type="number" name="tDelta" [(ngModel)]="draft.thermalDelta" placeholder="Above median K" aria-label="More than this above the image's median (K)"></mat-form-field>
                                    </div>
                                  }
                                  <div class="actions">
                                    <button mat-button type="button" (click)="cancelPlacing(); editing = false">Cancel</button>
                                    <button mat-flat-button class="save-button" type="submit" [disabled]="!f.valid || saving">{{ saving ? 'Saving…' : 'Save' }}</button>
                                  </div>
                                </form>
                              }
                            </mat-card>
                          }
                          @if (untagged.length) {
                            <mat-card appearance="outlined" class="tag-card">
                              <h2>{{ org.terms.finding.plural }} not at a tag ({{ untagged.length }})</h2>
                              <p class="hint m-0">Link the image to a label on the drawing or model, or choose the tag here.</p>
                              @for (f of untagged; track f) {
                                <div class="untagged">
                                  <a [routerLink]="['/dashboard/projects', f.projectId, 'review']" [queryParams]="{ item: 'images_' + f.imageId, finding: f.id }">
                                    <span class="sev" [style.background]="sevColour(f)" [style.color]="inkFor(f)">{{ f.severityLabel || ('Level ' + f.severity) }}</span> {{ f.defectClass }}
                                    <span class="muted">{{ inspectionName(f.projectId) }}</span></a>
                                    @if (org.canEdit) {
                                      <app-tag-picker class="tag-select" [tags]="tags" [action]="true" placeholder="Choose tag" (picked)="assign(f, $event)" data-part="assign-tag"></app-tag-picker>
                                    }
                                  </div>
                                }
                              </mat-card>
                            }
                          </section>
                        </div>
                      }`,
    styles: [`
    .tag-places { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 4px 0 8px; font-size: .8rem; }
    .file-btn { cursor: pointer; color: var(--dd-primary); font-size: .84rem; padding: 0 8px; } .inline { font-size: .78rem; min-width: 0; padding: 0 6px; margin-left: 4px; }
    .tags-layout { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 20px; align-items: start; }
    .tags-list { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 0; max-height: calc(100vh - 260px); overflow: auto; }
    .tags-list__head { display: flex; justify-content: space-between; align-items: center; padding: 0 12px 8px; }
    .tag-row { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 12px; border: 0; border-left: 3px solid transparent;
      background: none; text-align: left; cursor: pointer; font-family: inherit; font-size: 0.88rem; color: var(--dd-ink); }
    .tag-row:hover { background: var(--dd-primary-soft); }
    .tag-row .caret { width: 14px; flex: none; color: var(--dd-ink-2); cursor: pointer; text-align: center; }
    .tag-row .count { margin-left: auto; color: var(--dd-ink-2); font-size: 0.74rem; }
    .tag-row.virtual { color: var(--dd-ink-2); text-decoration: none; padding-top: 4px; padding-bottom: 4px; font-size: 0.82rem; }
    .tag-row.virtual .dot { background: var(--dd-raised); }
    .tag-search { margin: 0 12px 8px; width: calc(100% - 24px); box-sizing: border-box; font: inherit; font-size: 0.85rem; padding: 6px 8px;
                  border: 1px solid var(--dd-line); border-radius: 4px; }
    .ev-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; margin: 6px 0 10px; }
    .ev-tile { position: relative; display: flex; flex-direction: column; gap: 2px; cursor: pointer; color: var(--dd-ink); font-size: 0.76rem; }
    .ev-tile:hover { text-decoration: none; color: var(--dd-primary); }
    .ev-tile img { width: 100%; height: 72px; object-fit: cover; border-radius: 4px; background: var(--dd-raised); }
    .ev-kind { position: absolute; top: 4px; left: 4px; background: rgba(0, 0, 0, 0.6); color: #fff; font-size: 0.68rem; border-radius: 3px; padding: 0 4px; }
    .ev-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ev-note { color: var(--dd-ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .thermal-row { display: flex; gap: 8px; } .thermal-row mat-form-field { flex: 1; }
    .tag-row.selected { background: var(--dd-primary-soft); border-left-color: var(--dd-primary); }
    .tag-row .kind { font-size: 18px; width: 18px; height: 18px; color: var(--dd-primary); }
    .tag-row .name { flex: 1; }
    .tag-row .code { font-size: 0.75rem; color: var(--dd-ink-2); }
    .chips { display: inline-flex; gap: 4px; }
    .chip { font-size: 0.68rem; font-weight: 600; padding: 1px 6px; border-radius: 8px; background: var(--dd-primary-soft); color: var(--dd-primary); }
    .chip.src { background: var(--dd-bg); color: var(--dd-ink-2); }
    .tags-main { display: flex; flex-direction: column; gap: 12px; }
    .map-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .drawing-select { width: 260px; font-size: 0.86rem; background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 4px; padding: 6px 8px; }
    .baseline-badge { display: inline-flex; align-items: center; gap: 4px; font-size: 0.8rem; color: var(--dd-ok); font-weight: 600; }
    .baseline-badge mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .hint { font-size: 0.8rem; color: var(--dd-ink-2); margin: 4px 12px; }
    .tag-card { padding: 20px 24px; }
    .tag-card h2 { font-size: 1rem; font-weight: 600; margin: 0; color: var(--dd-ink); }
    .tag-card__head { display: flex; justify-content: space-between; align-items: flex-start; }
    .meta { font-size: 0.82rem; color: var(--dd-ink-2); margin-top: 2px; }
    .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; margin: 12px 0 0; }
    .facts dt { font-size: 0.72rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--dd-ink-2); }
    .facts dd { margin: 2px 0 0; font-size: 0.88rem; color: var(--dd-ink); }
    .tag-form { margin-top: 8px; }
    .surface { display: inline-flex; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); overflow: hidden; background: var(--dd-surface); }
    .from-profile { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; background: var(--dd-primary-soft); border-radius: 6px;
      padding: 8px 10px; margin: 4px 0 10px; font-size: 0.8rem; color: var(--dd-ink); }
    .placed-filter { display: flex; gap: 6px; flex-wrap: wrap; margin: 4px 0 8px; }
    .placed-filter button { border: 1px solid var(--dd-line); border-radius: 14px; background: var(--dd-surface); padding: 3px 10px; font-family: inherit; font-size: 0.76rem;
      color: var(--dd-ink-2); cursor: pointer; }
    .placed-filter button.active { border-color: var(--dd-primary); color: var(--dd-primary); background: var(--dd-primary-soft); font-weight: 600; }
    .linked { display: inline-flex; align-items: center; gap: 2px; font-size: 0.75rem; font-weight: 600; color: var(--dd-primary); margin-left: auto; }
    .linked mat-icon, .linked-hint mat-icon { font-size: 15px; width: 15px; height: 15px; vertical-align: middle; }
    .linked + .chips { margin-left: 6px; }
    .surface button { border: 0; background: none; padding: 5px 14px; font-family: inherit; font-size: 0.82rem; color: var(--dd-ink-2); cursor: pointer; }
    .surface button.active { background: var(--dd-primary); color: var(--dd-on-primary); }
    .place-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .place-bar button mat-icon { font-size: 18px; width: 18px; height: 18px; margin-right: 2px; }
    .place-icon { color: var(--dd-primary); }
    .place-hint { font-size: 0.86rem; color: var(--dd-ink); font-weight: 500; margin-right: 8px; }
    .activeToggle { color: var(--dd-primary); font-weight: 600; }
    .card-actions { display: flex; gap: 8px; margin-top: 14px; flex-wrap: wrap; }
    .merge { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 12px; padding: 10px; background: var(--dd-primary-soft); border-radius: 6px; }
    .plant-surface { display: flex; flex-direction: column; gap: 6px; }
    .plant-surface app-plant-plan { display: block; height: 520px; border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; }
    .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; flex: none; }
    .lbl { font-size: 0.82rem; color: var(--dd-ink-2); }
    .legend { display: inline-flex; gap: 12px; font-size: 0.78rem; color: var(--dd-ink-2); margin-left: auto; flex-wrap: wrap; }
    .legend--ut { flex-basis: 100%; justify-content: flex-end; margin-top: 4px; }
    .sub { font-size: 0.85rem; font-weight: 600; margin: 16px 0 6px; color: var(--dd-ink); }
    .history { padding: 8px 0; border-top: 1px solid var(--dd-line); }
    .finding-row { display: flex; align-items: center; gap: 8px; }
    .finding-row .finding { flex: 1; }
    .unlink { width: 32px; height: 32px; line-height: 32px; color: var(--dd-ink-2); }
    .unlink mat-icon { font-size: 18px; }
    .history__head { display: flex; align-items: center; gap: 6px; font-size: 0.86rem; }
    .ev-set { display: inline-flex; align-items: center; gap: 2px; font-size: 0.8rem; color: var(--dd-ink-2); } .ev-set mat-icon { font-size: 15px; width: 15px; height: 15px; }
    .muted { font-size: 0.78rem; color: var(--dd-ink-2); margin-left: 6px; }
    .finding { display: block; font-size: 0.84rem; color: var(--dd-ink); padding: 3px 0 3px 16px; }
    .finding:hover { color: var(--dd-primary); text-decoration: none; }
    .sev { display: inline-block; min-width: 64px; text-align: center; padding: 1px 6px; border-radius: 8px; color: #fff; font-size: 0.72rem; font-weight: 600; margin-right: 6px; }
    .untagged { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 0; border-top: 1px solid var(--dd-line); font-size: 0.84rem; }
    .untagged a { color: var(--dd-ink); }
    .tag-select { width: 180px; font-size: 0.84rem; border: 1px solid var(--dd-line); border-radius: 4px; padding: 4px 8px; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
    .save-button { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); min-width: 96px; }
    .save-button[disabled] { background: var(--dd-raised); color: var(--dd-ink-3); }
    @media (max-width: 900px) { .tags-layout { grid-template-columns: 1fr; } .tags-list { max-height: none; } }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AssetTagsComponent implements OnInit, OnDestroy {
  asset: any;
  tags: any[] = [];
  rows: TagRow[] = [];
  /** Tags opened (or, for those open to start with, folded) by a click: a plant's tags start folded, others open. */
  private toggled = new Set<string>();
  search = '';
  /** The asset's plant layout file (its modules), read when a table is first opened. */
  private plantFile: any = null;
  private plantFileFor = '';
  private conds = new Map<string, any>();
  drawings: any[] = [];
  imageDrawings: any[] = [];
  drawing: any;
  dxfOnly = false;
  markers: MapMarker[] = [];
  selectedId: string;
  findings: any[] = [];
  inspections: any[] = [];
  inspectionId: string;
  untagged: any[] = [];
  history: { inspection: any, findings: any[], condition: any }[] = [];
  readonly legend = [CONDITIONS.none, CONDITIONS.minor, CONDITIONS.moderate, CONDITIONS.severe];
  placing: 'point' | 'area' | null = null;
  pending: MapPlacement | null = null;
  /** The 3D model shown, a position placed on it, and its tags as viewer markers. */
  surface: '2d' | '3d' | 'plant' | 'schematic' = '2d';
  /** A wind turbine or a jacket: its schematics as a surface (api/schematics.ts). */
  get hasSchematic(): boolean { return ['wind-turbine', 'floating-wind-turbine', 'jacket'].includes(this.org.classOf(this.asset)?.id); }
  /** The schematic's colours follow the conditions: bumped each refresh. */
  condStamp = 0;
  condOfTag = (t: any) => this.conditionOfTag(t);
  has3d = false;
  /** A solar asset's plant layout (its modules, structure and tags' places on it), or null. */
  plant: PlantTagIndex = null;
  private plantChecked = false;
  /** On the plant layout: modules coloured by the chosen inspection's findings; the chosen tag's modules; a module picked. */
  plantMarks = new Map<number, string>();
  plantSelection: number[] = [];
  plantModule = -1;
  plantHint = '';
  /** Tags placed by hand on the plant layout (in the plan's coordinates), and one being placed. */
  plantPins: PlanPin[] = [];
  readonly PLANT = '__plant__';
  get is2d(): boolean { return this.surface === '2d' || this.surface === 'plant'; }
  /** The 2D drawing shown (an image drawing's id, or the plant layout's). */
  get shownDrawingId(): string { return this.surface === 'plant' ? this.plant?.layout.id : this.surface === '2d' ? this.drawing?.id : null; }
  /** The 2D drawing last chosen (the plant layout or an image drawing), shown again when 2D is chosen. */
  private twoD: 'plant' | 'image' = null;
  /** A view chosen by people (not changed for them when the plant layout arrives). */
  userChose = false;
  has2d = false;
  profile: AssetProfile = null;
  missingComponents = 0;
  addingFromProfile = false;
  placedFilter: 'all' | 'not2d' | 'not3d' = 'all';
  filterCounts = { all: 0, not2d: 0, not3d: 0 };
  private referencesLoaded = false;
  private surfaceChosen = false;
  model3d: any = null;
  linked = new Map<string, number>();     // tag id -> findings linked to it (any inspection)
  deleting = false;
  pending3d: { point?: number[], points?: number[][], centroid?: number[] } | null = null;
  markers3d: any[] = [];
  @ViewChild('m3d') m3d: Model3dComponent;
  @ViewChild('pplan') pplan: PlantPlanComponent;
  /** Evidence at the selected tag, by inspection (newest first). */
  evidence: { inspection: any, dataSet: string | null, items: any[] }[] = [];
  /** Data set names by path, read once per inspection (an inspection's images at a tag come grouped by data set). */
  private setNames = new Map<string, string>();
  private setsRead = new Set<string>();
  /** Each CML's UT at a glance (its markers are coloured by it, 2D and 3D). */
  private ut = new Map<string, UtGlance>();
  get hasUt(): boolean { for (const u of this.ut.values()) { if (u.colour) { return true; } } return false; }
  private evidenceSub: Subscription;
  /** A tag to open from the address (?tag=…&surface=2d|3d), e.g. from an image's Tags and links panel. */
  private pendingTag: { id: string, surface: string } = null;
  private placingTagId: string = null;
  editing = false;
  saving = false;
  draft: any = {};
  private chosenDrawingId: string;
  private destroy$ = new Subject<void>();

  /** This page's address, for the way back from a page it opens. */
  get here(): string { return this.router.url; }
  constructor(private route: ActivatedRoute, private router: Router, private ui: UiService, public org: OrgContextService,
              private backend: BackendService, private toastr: ToastrService, private confirm: ConfirmDialog,
              private profiles: ProfileService, private dialog: MatDialog, private locations: LocationPicker) { }

  // ---------- tags with their own place (E4: functions/src/environment/tag-places.ts)
  placesInfo: any = null;
  placesBusy = false;
  loadPlaces(): void {
    if (!this.asset?.id) { return; }
    this.backend.platformApi.environment.places(this.asset.id).then(p => { this.placesInfo = p; }).catch(() => { this.placesInfo = null; });
  }
  /** Where a tag is: its own place, a tag above it, or the asset's. */
  placeText(t: any): string {
    const own = t?.place;
    if (own?.lat !== undefined && own?.lat !== null) {
      return `${(+own.lat).toFixed(5)}, ${(+own.lon).toFixed(5)} (${own.from === 'layout' ? 'from the plant layout' : own.from === 'file' ? 'from a file' : 'set on the map'})`;
    }
    const byId = new Map(this.tags.map((x: any) => [x.id, x]));
    let p: any = t?.parentId ? byId.get(t.parentId) : null, n = 0;
    while (p && n++ < 50) { if (p.place?.lat !== undefined && p.place?.lat !== null) { return `${p.name}'s place`; } p = p.parentId ? byId.get(p.parentId) : null; }
    return `the ${this.org.label('asset').toLowerCase()}'s place`;
  }
  setPlace(t: any): void {
    const start = t.place?.lat !== undefined && t.place?.lat !== null ? t.place : (this.placesInfo?.asset || {});
    this.locations.open({ lat: start.lat, lon: start.lon, title: `Where is ${t.name}?` }).afterClosed().subscribe((p: any) => {
      if (!p) { return; }
      this.backend.platformApi.environment.setTagPlace(t.id, { lat: p.lat, lon: p.lon })
        .then(r => { t.place = r.place; this.toastr.success('', `${t.name} placed: its own weather from the next fetch`); this.loadPlaces(); })
        .catch(e => this.toastr.error('', e?.message || 'Could not place it'));
    });
  }
  clearPlace(t: any): void {
    this.backend.platformApi.environment.setTagPlace(t.id, null).then(() => { t.place = null; this.loadPlaces(); }).catch(e => this.toastr.error('', e?.message || 'Could not'));
  }
  placesFromLayout(): void {
    this.placesBusy = true;
    this.backend.platformApi.environment.tagPlacesFromLayout(this.asset.id)
      .then(r => { this.toastr.success('', `${r.placed} tags placed from the plant layout, ${r.above} above them${r.skipped?.length ? '; ' + r.skipped.join('; ') : ''}`); this.loadPlaces(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not'))
      .finally(() => { this.placesBusy = false; });
  }
  /** Every tag, its place to fill in (those already placed keep theirs: leave them out, or change them). */
  placesTemplate(): void {
    const placed = new Map((this.placesInfo?.tags || []).map((t: any) => [t.id, t]));
    downloadCsv(`deepdive-tag-places-${fileSafe(this.asset?.assetName || this.asset?.id)}.csv`,
      [['tag', 'lat', 'lon'], ...this.tags.filter((t: any) => !t.deleted).map((t: any) => { const p: any = placed.get(t.id); return [t.code || t.name, p?.lat ?? '', p?.lon ?? '']; })]);
  }
  placesFromFile(ev: any): void {
    const file: File = ev.target?.files?.[0];
    if (!file) { return; }
    file.text().then(csv => this.backend.platformApi.environment.tagPlacesFromFile(this.asset.id, csv, false))
      .then(r => { this.toastr.success('', `${r.set} tags placed`); this.loadPlaces(); })
      .catch(e => this.toastr.error('', e?.errors?.length ? `Line ${e.errors[0].line}: ${e.errors[0].why}` : e?.message || 'Could not read it'))
      .finally(() => { ev.target.value = ''; });
  }

  get selected(): any { return this.tags.find(t => t.id === this.selectedId); }

  /** Components other than the tag being edited and its descendants. */
  /** "moves it here": tags whose label is on another drawing already (placing it here moves it). */
  get movesHere(): Record<string, string> { return Object.fromEntries((this.tags || []).filter((t: any) => this.labelOn(t)).map((t: any) => [t.id, 'moves it here'])); }

  get parentOptions(): any[] {
    const excluded = new Set<string>();
    const exclude = (id: string) => { excluded.add(id); this.tags.filter(t => t.parentId === id).forEach(t => exclude(t.id)); };
    if (this.draft.id) { exclude(this.draft.id); }
    return this.tags.filter(t => t.kind === 'component' && !excluded.has(t.id));
  }

  ngOnInit(): void {
    const asset$ = merge(this.route.paramMap, this.ui.changeAssetOrProjectData$).pipe(
      map(() => this.ui.allAssets.find(a => a.id === this.route.snapshot.paramMap.get('assetId'))),
      filter(a => !!a));
    asset$.pipe(takeUntil(this.destroy$)).subscribe(a => { const was = this.asset?.id; this.asset = a; this.chooseSurface(); this.refresh(); if (a?.id && a.id !== was) { this.loadPlaces(); this.loadUt(); if (this.selectedId) { this.watchEvidence(); } } });   // a tag opened from a link before the asset came
    this.profiles.active$.pipe(takeUntil(this.destroy$)).subscribe(() => this.refresh());   // profiles can arrive later
    this.route.paramMap.pipe(map(p => p.get('assetId')), switchMap(id => from(this.org.modulesOf(id)).pipe(switchMap(m => m.includes('plant-layout') ? plantIndex$(this.backend, id) : of(null)))), takeUntil(this.destroy$))
      .subscribe(ix => {
        this.plant = ix; this.plantChecked = true;
        if (ix) { this.plantFile = ix.file; this.plantFileFor = this.asset?.id || ''; }   // the tree's tables open on its modules
        if (!ix && this.surface === 'plant') { this.surface = '2d'; }
        // the layout can arrive after 2D was chosen (its list comes in after the page): 2D shows it, unless an image
        // drawing was chosen
        if (ix && this.surfaceChosen && !this.twoD && !this.userChose && (this.surface === '2d' || this.asset?.baseModel !== '3d')) { this.setSurface('2d'); }
        this.chooseSurface(); this.refresh();
      });
    this.route.queryParamMap.pipe(takeUntil(this.destroy$)).subscribe(q => {
      if (q.get('tag')) { this.pendingTag = { id: q.get('tag'), surface: q.get('surface') }; this.openPending(); }
    });
    this.route.paramMap.pipe(
      map(p => p.get('assetId')),
      switchMap(id => combineLatest([this.backend.getAssetTags(id), this.backend.get2DModels$<any>(id), this.backend.getAssetFindings(id),
                                     this.backend.getAssetModels$(id)])),
      takeUntil(this.destroy$),
    ).subscribe(([tags, drawings, findings, models]: any) => {
      this.tags = tags;
      this.drawings = drawings || [];
      this.findings = findings || [];
      this.has3d = (models || []).some((m: any) => m.pipeline === 'v2' ? m.tiling?.status === 'ready' : true);
      this.has2d = this.drawings.some(d => d.fileUrl && !d.isDXFFile && !d.isKMLFile);
      this.referencesLoaded = true;
      this.chooseSurface();
      this.refresh();
      this.openPending();
    });
  }

  ngOnDestroy(): void { this.evidenceSub?.unsubscribe(); this.destroy$.next(); this.destroy$.complete(); }

  /** Select the tag from the address once tags and references are loaded, on the surface asked for, and fly to it on a model. */
  private openPending(): void {
    const p = this.pendingTag;
    if (!p || !this.referencesLoaded || !this.tags.some(t => t.id === p.id)) { return; }
    this.pendingTag = null;
    if ((p.surface === '3d' && this.has3d) || (p.surface === '2d' && this.has2d)) { this.surface = p.surface as any; this.surfaceChosen = true; }
    this.selectTag(p.id);
    if (this.surface === '3d') {
      let tries = 0;   // the model viewer loads its tiles after the page
      const fly = () => { if (this.m3d && this.selectedId === p.id) { this.m3d.flyTo(p.id); } if (++tries < 8) { setTimeout(fly, 1500); } };
      setTimeout(fly, 1500);
    }
  }

  /** A marker's colour and words: a CML with a UT verdict by its UT (fine, due, at or below tmin), else its condition. */
  private markerLook(t: any): { colour: string, label: string } {
    const u = this.ut.get(t.id);
    const c = this.conditionOfTag(t);
    return u?.colour ? { colour: u.colour, label: `${u.text} · findings: ${String(c.label || '').toLowerCase()}` } : c;
  }

  private loadUt(): void {
    const id = this.asset?.id;
    if (!id) { return; }
    thicknessOf(this.backend, id).then(d => { if (this.asset?.id === id) { this.ut = utByTag(d); this.refresh(); } });
  }

  private watchEvidence(): void {
    this.evidenceSub?.unsubscribe();
    this.evidence = [];
    if (!this.selectedId || !this.asset) { return; }
    this.evidenceSub = this.backend.getTagEvidence$(this.asset.id, this.selectedId).subscribe(items => {
      const time = (e: any) => e.capturedAt?.toMillis ? e.capturedAt.toMillis() : 0;
      // one group per inspection and data set: two data sets at the same tag stay apart, each with its name
      const groups = new Map<string, any[]>();
      items.forEach(e => { const k = `${e.projectId}|${e.folderPath || ''}`; groups.set(k, [...(groups.get(k) || []), e]); });
      const build = () => {
        this.evidence = Array.from(groups.entries())
          .map(([k, list]) => { const [projectId, path] = k.split('|');
            return { inspection: this.inspections.find(i => i.id === projectId) || this.ui.allProjects.find(i => i.id === projectId),
                     dataSet: path ? (this.setNames.get(path) || path.split('/').pop() || null) : null, items: list.sort((a, b) => time(a) - time(b)) }; })
          .sort((a, b) => String(b.inspection?.inspectionDate || '').localeCompare(String(a.inspection?.inspectionDate || ''))
                          || String(a.dataSet || '').localeCompare(String(b.dataSet || '')));
      };
      build();
      const unread = Array.from(new Set(items.map(e => e.projectId))).filter(pid => pid && !this.setsRead.has(pid));
      unread.forEach(pid => this.setsRead.add(pid));
      if (unread.length) {
        Promise.all(unread.map(pid => this.backend.dataSetsOf(pid).then(sets => sets.forEach(x => this.setNames.set(x.path, x.name))).catch(() => null)))
          .then(() => build());
      }
    });
  }

  kindWord(e: any): string { return ({ snapshot: 'Snapshot', frame: 'Frame', video: 'Video' } as any)[e.kind] || ''; }

  openEvidence(e: any): void {
    if (e.source.collection === 'videos') {
      this.backend.getVideo$<any>(e.source.id).pipe(take(1)).subscribe(v =>
        this.dialog.open(VideoModalComponent, { data: v, width: '100%', height: '100%', panelClass: 'video-dialog' }));
      return;
    }
    this.router.navigate(['/dashboard/projects', e.projectId, 'review'], { queryParams: { item: e.id } });
  }

  refresh(): void {
    // inspections of the asset, newest first; the map shows the chosen one (latest by default)
    this.inspections = this.asset ? this.org.inspectionsOfAsset(this.asset.id)
      .slice().sort((a, b) => String(b.inspectionDate || '').localeCompare(String(a.inspectionDate || ''))) : [];
    if (!this.inspections.some(i => i.id === this.inspectionId)) { this.inspectionId = this.inspections[0]?.id; }
    this.profile = this.profiles.profileFor(this.asset);
    const names = new Set(this.tags.map(t => t.nameKey));
    this.missingComponents = this.profile ? (this.profile.components || [])
      .filter(c => !names.has(String(c.name || '').trim().toLowerCase().replace(/\s+/g, ' '))).length : 0;
    this.linked = new Map();
    this.findings.forEach(f => (f.assetTagIds || []).forEach((id: string) => this.linked.set(id, (this.linked.get(id) || 0) + 1)));
    this.untagged = this.findings.filter(f => !(f.assetTagIds || []).length)
      .sort((a, b) => (b.severity || 0) - (a.severity || 0));

    // tree order: children under their parent, alphabetical; folded where the person (or, for a plant's tags, the
    // start) left them; a search opens the way to what matches
    const ids = new Set(this.tags.map(t => t.id));
    const byParent = new Map<string, any[]>();
    this.tags.forEach(t => {
      const key = ids.has(t.parentId) ? t.parentId : '';
      byParent.set(key, [...(byParent.get(key) || []), t]);
    });
    byParent.forEach(list => list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
    this.children = byParent;
    this.conds.clear();
    this.condStamp++;
    const q = this.search.trim().toLowerCase();
    const hit = new Set<string>();
    const foundModules = new Map<string, Set<string>>();         // a table tag's modules the search found (without tags of their own)
    if (q) {
      const parentOf = new Map(this.tags.map(t => [t.id, ids.has(t.parentId) ? t.parentId : ''] as [string, string]));
      const up = (id: string) => { for (; id; id = parentOf.get(id)) { hit.add(id); } };
      this.tags.filter(t => String(t.name).toLowerCase().includes(q)).slice(0, 300).forEach(t => up(t.id));
      if (this.plantFile) {
        const tableOfRow = new Map(this.tags.filter(t => t.plant?.level === 'table').map(t => [t.plant.row, t] as [number, any]));
        this.plantFile.modules.filter((m: any[]) => String(m[0]).toLowerCase().includes(q)).slice(0, 100).forEach((m: any[]) => {
          const t = tableOfRow.get(m[1]);
          if (t) { up(t.id); (foundModules.get(t.id) || foundModules.set(t.id, new Set()).get(t.id)).add(m[0]); }
        });
      }
    }
    if ((q || this.tags.some(t => t.source === 'plant' && this.toggled.has(t.id))) && this.tags.some(t => t.plant?.level === 'table')) { this.loadPlantFile(); }
    const isOpen = (t: any) => q ? hit.has(t.id) && ((byParent.get(t.id) || []).some(c => hit.has(c.id)) || foundModules.has(t.id))
      : (t.source === 'plant') === this.toggled.has(t.id);
    const rows: TagRow[] = [];
    const walk = (key: string, depth: number) => (byParent.get(key) || []).forEach(t => {
      if (q && !hit.has(t.id)) { return; }
      const kids = (byParent.get(t.id) || []).length, table = t.plant?.level === 'table';
      const moduleRows = table && this.plantFile ? this.modulesOf(t) : null;
      const open = isOpen(t);
      rows.push({ tag: t, depth, children: kids || (table ? (moduleRows ? moduleRows.length : 1) : 0), open });
      if (!open) { return; }
      walk(t.id, depth + 1);
      if (table && moduleRows) {           // its modules without a tag of their own, from the layout (those found, in a search)
        const tagged = new Set((byParent.get(t.id) || []).map(c => c.name)), found = foundModules.get(t.id);
        moduleRows.filter(m => !tagged.has(m.id) && (!q || found?.has(m.id))).forEach(m => rows.push({ tag: t, depth: depth + 1, module: m }));
      }
    });
    walk('', 0);
    // with both a drawing and a model, tags not yet placed on one of them can be listed on their own
    const not2d = (t: any) => !this.placedOn(t, 'drawing'), not3d = (t: any) => !this.placedOn(t, 'model');
    this.filterCounts = { all: rows.length, not2d: rows.filter(r => not2d(r.tag)).length, not3d: rows.filter(r => not3d(r.tag)).length };
    if (!(this.has2d && this.has3d)) { this.placedFilter = 'all'; }
    this.rows = this.placedFilter === 'not2d' ? rows.filter(r => not2d(r.tag))
      : this.placedFilter === 'not3d' ? rows.filter(r => not3d(r.tag)) : rows;

    this.imageDrawings = this.drawings.filter(d => d.fileUrl && !d.isDXFFile && !d.isKMLFile);
    this.dxfOnly = !this.imageDrawings.length && this.drawings.some(d => d.isDXFFile);
    this.drawing = this.imageDrawings.find(d => d.id === this.chosenDrawingId)
      || this.imageDrawings.find(d => d.id === this.asset?.baselineDrawingId) || this.imageDrawings[0];
    this.markers = this.drawing ? this.tags
      .map(t => ({ t, p: (t.placements || []).find((p: any) => p.refType === 'drawing' && p.refId === this.drawing.id && p.point) }))
      .filter(x => x.p)
      .map(x => {
        const c = this.markerLook(x.t);
        return { id: x.t.id, name: x.t.name, x: x.p.point.x, y: x.p.point.y, area: x.p.area, colour: c.colour, title: `${x.t.name}: ${c.label}` };
      }) : [];
    this.markers3d = this.model3d ? this.tags
      .map(t => ({ t, p: (t.placements || []).find((p: any) => p.refType === 'model' && p.refId === this.model3d.id && p.point3d) }))
      .filter(x => x.p)
      .map(x => {
        const c = this.markerLook(x.t);
        return { id: x.t.id, name: x.t.name, position: x.p.point3d, colour: c.colour, title: `${x.t.name}: ${c.label}`,
                 polygon: (x.p.polygon3d || []).map((q: any) => q.xyz) };
      }) : [];
    this.buildHistory();
    this.buildPlant();
  }

  /** On the plant layout: the modules with findings in the chosen inspection, by the worst; the chosen tag's modules. */
  private buildPlant(): void {
    if (!this.plant) { return; }
    const [ox, oy] = this.plant.file.origin;
    this.plantPins = this.tags.map(t => ({ t, p: this.layoutPlacement(t) })).filter(x => x.p?.point).map(x => ({
      id: x.t.id, x: x.p.point.x - ox, y: x.p.point.y - oy, label: x.t.name, colour: this.conditionOfTag(x.t).colour,
      area: x.p.area ? { x: x.p.area.x - ox, y: x.p.area.y - oy, w: x.p.area.w, h: x.p.area.h } : null }));
    if (this.pending && this.surface === 'plant') {
      this.plantPins = [...this.plantPins, { id: '~pending', x: this.pending.x, y: this.pending.y, label: 'New tag', colour: '#4456f9', area: this.pending.area || null }];
    }
    this.plantMarks = this.plant.marks(this.findings.filter(f => f.projectId === this.inspectionId));
    const t = this.selected;
    this.plantSelection = t ? this.plant.modulesOfTree(t, this.children) : [];
    const name = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'module' : 'modules'}`;
    this.plantHint = t ? (this.plantSelection.length ? `${t.name}: ${name(this.plantSelection.length)}, outlined.` : ((t.placements || []).some((q: any) => q.refType === 'layout') ? `${t.name}: placed by hand on the plant layout.` : `${t.name} isn't on the plant layout.`))
      : `${name(this.plantMarks.size)} with ${this.org.terms.finding.plural.toLowerCase()} in this ${this.org.terms.inspection.singular.toLowerCase()}. Choose a module, or a tag in the list, to see where it is.`;
  }

  /** A tag's placement on the plant layout (placed by hand; on this version of the layout or an earlier one: in layout
   *  metres, so it stays where it was). */
  private layoutPlacement(tag: any): any {
    const ps = (tag?.placements || []).filter((p: any) => p.refType === 'layout');
    return ps.find((p: any) => p.refId === this.plant?.layout.id) || ps[0] || null;
  }

  /** A module picked on the plant layout: its own tag, else its table's. */
  pickModule(i: number): void {
    if (!this.plant || i < 0) { return; }
    this.plantModule = i;
    const t = this.plant.tagAt(i, this.tags);
    if (t) { this.selectTag(t.id, true); } else { this.plantHint = `Module ${this.plant.file.modules[i][0]} has no tag yet.`; }
  }

  /** Findings at a tag and the tags inside it (components include their parts). */
  /** Tags by their parent (built each refresh). */
  private children = new Map<string, any[]>();

  private findingsAt(tag: any): any[] {
    const ids = new Set<string>();
    const add = (id: string) => { ids.add(id); (this.children.get(id) || []).forEach(t => add(t.id)); };
    add(tag.id);
    return this.findings.filter(f => (f.assetTagIds || []).some((id: string) => ids.has(id)));
  }

  /** A tag's condition in the chosen inspection, its subtree's findings included (worked out once a refresh). */
  conditionOfTag(tag: any) {
    if (!this.inspectionId) { return CONDITIONS.unknown; }
    if (!this.conds.has(tag.id)) { this.conds.set(tag.id, conditionOf(this.findingsAt(tag).filter(f => f.projectId === this.inspectionId))); }
    return this.conds.get(tag.id);
  }

  rowKey(_: number, r: TagRow): string { return r.module ? 'm:' + r.module.id : r.tag.id; }

  /** Open or fold a tag (a table opens on its modules, the plant layout read the first time). */
  toggle(r: TagRow, ev: Event): void {
    ev.stopPropagation();
    // open or fold it as it shows; after a search, the tree as it is again with the way to it open
    const setOpen = (t: any, open: boolean) => { if ((t.source === 'plant') === open) { this.toggled.add(t.id); } else { this.toggled.delete(t.id); } };
    if (this.search.trim()) {
      this.search = '';
      for (let p = this.tags.find(t => t.id === r.tag.parentId); p; p = this.tags.find(t => t.id === p.parentId)) { setOpen(p, true); }
    }
    setOpen(r.tag, !r.open);
    this.refresh();
  }

  private loadPlantFile(): void {
    if (this.plantFile || this.plantFileFor === this.asset?.id) { return; }
    this.plantFileFor = this.asset?.id;
    this.backend.getPlantLayouts$(this.asset.id).pipe(take(1)).toPromise().then((list: any[]) => {
      const cur = (list || []).find(l => l.layoutPath && l.status !== 'replaced');
      return cur ? this.backend.getPlantLayoutFile(cur.layoutPath) : null;
    }).then(f => { this.plantFile = f; this.refresh(); }).catch(() => this.plantFileFor = '');
  }

  /** A table tag's modules on the plant layout, in order. */
  private modulesOf(t: any): { id: string, row: number }[] {
    const row = t.plant?.row;
    if (row == null || !this.plantFile) { return []; }
    return this.plantFile.modules.filter((m: any[]) => m[1] === row).map((m: any[]) => ({ id: m[0], row: m[1] }))
      .sort((a: any, b: any) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  }

  sevColour(f: any): string { return conditionOfFinding(f).colour; }

  inkFor(f: any): string { return inkOn(this.sevColour(f)); }

  inspectionName(projectId: string): string { return this.inspections.find(i => i.id === projectId)?.name || ''; }

  private buildHistory(): void {
    const tag = this.selected;
    if (!tag) { this.history = []; return; }
    const at = this.findingsAt(tag);
    this.history = this.inspections
      .map(i => ({ inspection: i, findings: at.filter(f => f.projectId === i.id).sort((a, b) => (b.severity || 0) - (a.severity || 0)) }))
      .filter(h => h.findings.length)
      .map(h => ({ ...h, condition: conditionOf(h.findings) }));
  }

  chooseInspection(id: string): void { this.inspectionId = id; this.refresh(); }

  isDirectlyAt(f: any, tag: any): boolean { return (f.assetTagIds || []).includes(tag?.id); }

  tagNamesOf(f: any): string { return (f.assetTagIds || []).map((id: string) => this.tags.find(t => t.id === id)?.name).filter(Boolean).join(', '); }

  /** Take a finding off a tag it was linked to by mistake (by hand, or through its image's link). */
  unlink(f: any, tag: any): void {
    const others = (f.assetTagIds || []).filter((id: string) => id !== tag.id).length;
    const after = others ? '' : ` It moves to ${this.org.terms.finding.plural.toLowerCase()} not at a tag, where you can choose the right one.`;
    const via = (f.manualTagIds || []).includes(tag.id) ? '' : ' Its image stays linked to the tag; only this finding is taken off it.';
    this.confirm.open(`Unlink ${f.defectClass} from ${tag.name}?${after}${via}`, { trueButtonTitle: 'Unlink', falseButtonTitle: 'Cancel' }).afterClosed()
      .subscribe(ok => ok && this.backend.unlinkFindingFromTag(f, tag.id)
        .then(() => this.toastr.success('', `${f.defectClass} unlinked from ${tag.name}`))
        .catch(e => this.toastr.error('', e?.message || 'Could not unlink')));
  }

  assign(finding: any, tagId: string): void {
    this.backend.linkFindingToTag(finding, tagId)
      .then(() => this.toastr.success('', `${finding.defectClass} placed at ${this.tags.find(t => t.id === tagId)?.name}`))
      .catch(e => this.toastr.error('', e?.message || 'Could not save'));
  }

  chooseDrawing(id: string): void {
    this.cancelPlacing();
    if (id === this.PLANT) { this.surface = 'plant'; this.twoD = 'plant'; } else { this.surface = '2d'; this.twoD = 'image'; this.chosenDrawingId = id; }
    this.refresh();
  }

  makeBaseline(): void {
    const id = this.shownDrawingId, name = this.surface === 'plant' ? (this.plant.layout.fileName || 'The plant layout') : (this.drawing.fileName || 'Drawing');
    this.backend.setBaselineReference(this.asset.id, 'drawing', id)
      .then(() => this.toastr.success('', `${name} is now the baseline drawing`))
      .catch(e => this.toastr.error('', e?.message || 'Could not save'));
  }

  /** Merging the selected tag into another (the same thing made twice). */
  merging = false;
  mergeInto: string = null;
  mergeBusy = false;
  mergeTargets: any[] = [];

  startMerge(): void {
    const t = this.selected;
    if (!t) { return; }
    const inside = new Set<string>();
    const add = (id: string) => { inside.add(id); (this.children.get(id) || []).forEach(c => add(c.id)); };
    add(t.id);
    // a tag from the layout of the same name first: the usual reason to merge
    const key = String(t.name).trim().toLowerCase();
    this.mergeTargets = this.tags.filter(x => !inside.has(x.id))
      .sort((a, b) => Number(String(b.name).trim().toLowerCase() === key) - Number(String(a.name).trim().toLowerCase() === key) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    this.mergeInto = String(this.mergeTargets[0]?.name).trim().toLowerCase() === key ? this.mergeTargets[0].id : null;
    this.merging = true;
  }

  merge(): void {
    const t = this.selected, into = this.tags.find(x => x.id === this.mergeInto);
    if (!t || !into) { return; }
    this.confirm.open(`Merge ${t.name} into ${into.name}? Its placements, ${this.org.terms.finding.plural.toLowerCase()}, images and the tags under it go to ${into.name}, and ${t.name} is removed.`,
                      { trueButtonTitle: 'Merge', falseButtonTitle: 'Cancel' }).afterClosed().subscribe(ok => {
      if (!ok) { return; }
      this.mergeBusy = true;
      this.backend.mergeTag(t.id, into.id)
        .then(r => { this.toastr.success('', `${t.name} merged into ${into.name}${r.findings ? ` (${r.findings} ${r.findings === 1 ? 'finding' : 'findings'})` : ''}`); this.merging = false; this.selectTag(into.id); })
        .catch(e => this.toastr.error('', e?.message || 'Could not merge'))
        .finally(() => this.mergeBusy = false);
    });
  }

  selectTag(id: string, fromPlan = false): void {
    if (id !== this.selectedId) { this.merging = false; }
    this.selectedId = id; this.editing = false; this.buildHistory(); this.watchEvidence();
    if (!fromPlan) { this.plantModule = -1; }
    this.buildPlant();
    // chosen in the list: its modules brought into view (picked on the plan: the view stays)
    if (!fromPlan && this.surface === 'plant' && this.plantSelection.length) { setTimeout(() => this.pplan?.fitTo(this.plantSelection)); }
  }

  placedOn(tag: any, refType: string): boolean { return (tag.placements || []).some((p: any) => p.refType === refType); }

  parentName(tag: any): string { return this.tags.find(t => t.id === tag.parentId)?.name || ''; }

  placementText(tag: any): string {
    const parts = (tag.placements || []).map((p: any) => p.refType === 'drawing'
      ? (this.drawings.find(d => d.id === p.refId)?.fileName || '2D drawing') : p.refType === 'layout' ? 'Plant layout' : '3D model');
    return parts.length ? Array.from(new Set(parts)).join(', ') : 'Not placed yet';
  }

  streamText(tag: any): string {
    const names = { findings: 'Inspection findings', timeseries: 'Readings', events: 'Events' };
    return (tag.streams || []).map((s: any) => names[s.type] || s.type).join(', ') || 'None';
  }

  get placeHint(): string {
    const who = this.placingTagId ? this.tags.find(t => t.id === this.placingTagId)?.name : 'the tag';
    if (this.surface === '3d') {
      return this.placing === 'area' ? `Click the corners of ${who} on the model, then double-click` : `Click the model where ${who} is`;
    }
    return this.placing === 'area' ? `Drag a rectangle around ${who}` : `Click where ${who} is`;
  }

  /** Open on the asset's primary reference, once both the asset and its drawings and models are known. */
  private chooseSurface(): void {
    if (this.surfaceChosen || !this.asset || !this.referencesLoaded || !this.plantChecked) { return; }
    // a solar asset's 2D drawing is its plant layout unless an image drawing is the baseline
    const s = primaryReference(this.asset, this.has2d || !!this.plant, this.has3d);
    this.surface = s;
    if (s === '2d') { this.setSurface('2d'); }
    this.surfaceChosen = true;
  }

  setPlacedFilter(f: 'all' | 'not2d' | 'not3d'): void { this.placedFilter = f; this.refresh(); }

  /** The asset's profile components that are not tags yet become tags (in its breakdown, with their data). */
  addFromProfile(): void {
    this.addingFromProfile = true;
    this.backend.addTagsFromProfile(this.asset, this.profile, this.tags)
      .then(n => this.toastr.success('', `${n} ${n === 1 ? 'tag' : 'tags'} added from ${this.profile.title}`))
      .catch(e => this.toastr.error('', e?.message || 'Could not add the tags'))
      .finally(() => this.addingFromProfile = false);
  }

  /** New tag: locate it on the drawing or model first when there is one. */
  /** On a schematic: a new tag named after a part clicked (pickingPart), which ties it to the part. */
  pickingPart = false;
  newTagFor(p: { region: string, name: string }): void {
    this.pickingPart = false;
    const same = this.tags.find(t => String(t.name).trim().toLowerCase() === p.name.toLowerCase());
    if (same) { this.toastr.info('', `${same.name} is a tag already`); this.selectTag(same.id); return; }
    this.startNew();
    this.draft.name = p.name;
    this.draft.kind = 'component';
  }

  newTag(): void {
    if (this.surface === 'schematic') { this.cancelPlacing(); this.editing = false; this.pickingPart = true; return; }
    const canPlace = this.surface === 'plant' ? !!this.plant : this.surface === '2d' ? !!this.drawing : this.model3d?.tiling?.status === 'ready';
    if (canPlace) { this.startPlacing('point'); } else { this.startNew(); }
  }

  startPlacing(mode: 'point' | 'area', tagId: string = null): void {
    this.placing = mode;
    this.placingTagId = tagId;
    this.pending = null;
    this.pending3d = null;
    this.editing = false;
  }

  cancelPlacing(): void {
    this.placing = null;
    this.pending = null;
    this.pending3d = null;
    this.placingTagId = null;
    this.buildPlant();
  }

  get surfaceWord(): string { return this.surface === '2d' ? 'drawing' : this.surface === 'plant' ? 'plant layout' : this.surface === 'schematic' ? 'schematic' : 'model'; }

  /** A finding on the schematic opened in Review. */
  openFinding(id: string): void {
    const f = this.findings.find(x => x.id === id);
    if (!f) { return; }
    this.router.navigate(['/dashboard/projects', f.projectId, 'review'], { queryParams: { item: f.evidenceId || null, finding: f.id } });
  }

  setSurface(s: '2d' | '3d' | 'plant' | 'schematic'): void {
    this.pickingPart = false;
    // 2D: the drawing last chosen, else the baseline (the plant layout when it is, or when there is no image drawing)
    if (s === '2d' && this.plant) {
      const plantFirst = this.twoD ? this.twoD === 'plant' : (!this.drawings.some(d => d.fileUrl && !d.isDXFFile && !d.isKMLFile) || !this.asset?.baselineDrawingId || this.asset.baselineDrawingId === this.plant.layout.id);
      s = plantFirst ? 'plant' : '2d';
    }
    this.surface = s;
    this.cancelPlacing();
  }

  /** The label a tag has on the drawing or model shown, if any. */
  labelOn(tag: any): any {
    if (this.surface === 'plant') { return this.layoutPlacement(tag); }
    if (this.surface === '3d') {
      return this.model3d && (tag.placements || []).find((p: any) => p.refType === 'model' && p.refId === this.model3d.id);
    }
    return this.drawing && (tag.placements || []).find((p: any) => p.refType === 'drawing' && p.refId === this.drawing.id);
  }

  onPlaced3d(ev: { point?: number[], points?: number[][], centroid?: number[] }): void {
    if (this.placingTagId) {
      this.placeExisting(this.tags.find(t => t.id === this.placingTagId), null, ev);
      return;
    }
    this.pending3d = ev;
    this.draft = { mode: 'new', name: '', kind: ev.points ? 'component' : 'point', parentId: null, code: '', description: '', existingId: null };
    this.editing = true;
    setTimeout(() => document.getElementById('tag-name')?.focus());
  }

  /** Write the label for a tag at the placed position on the current surface. */
  private placeLabel(title: string, labelId: string, pos: MapPlacement, pos3d: any): Promise<void> {
    if (this.surface === '3d') {
      return this.backend.placeTagOnModel(this.model3d.id, { id: labelId, title, point3d: pos3d.point || pos3d.centroid, polygon3d: pos3d.points });
    }
    if (this.surface === 'plant') {
      // in layout metres (the plan's coordinates plus the layout's origin); moved from an earlier version of the layout,
      // taken off that one
      const [ox, oy] = this.plant.file.origin, layoutId = this.plant.layout.id;
      const was = labelId ? this.tags.flatMap(t => t.placements || []).find((p: any) => p.refType === 'layout' && p.labelId === labelId) : null;
      const label = { id: labelId, title, point: { x: pos.x + ox, y: pos.y + oy },
                      ...(pos.area ? { area: { x: pos.area.x + ox, y: pos.area.y + oy, w: pos.area.w, h: pos.area.h } } : {}) };
      return this.backend.placeTagOnLayout(layoutId, label)
        .then(() => was && was.refId !== layoutId ? this.backend.removeTagFromLayout(was.refId, labelId) : undefined);
    }
    return this.backend.placeTagOnDrawing(this.drawing.id, { id: labelId, title, point: { x: pos.x, y: pos.y }, area: pos.area });
  }

  onPlaced(pos: MapPlacement): void {
    if (this.placingTagId) {
      const tag = this.tags.find(t => t.id === this.placingTagId);
      this.placeExisting(tag, pos);
      return;
    }
    this.pending = pos;
    this.buildPlant();                      // its marker on the plant layout while it is named
    this.draft = { mode: 'new', name: '', kind: pos.area ? 'component' : 'point', parentId: null, code: '', description: '', existingId: null };
    this.editing = true;
    setTimeout(() => document.getElementById('tag-name')?.focus());
  }

  private placeExisting(tag: any, pos: MapPlacement, pos3d: any = null): Promise<void> {
    const label = this.labelOn(tag);
    return this.placeLabel(tag.name, label?.labelId, pos, pos3d)
      .then(() => {
        this.toastr.success('', `${tag.name} ${label ? 'moved' : 'placed'}`);
        this.selectedId = tag.id;
        this.cancelPlacing();
        this.editing = false;
      })
      .catch(e => { this.toastr.error('', e?.message || 'Could not place the tag'); });
  }

  removeFromSurface(tag: any): void {
    const label = this.labelOn(tag);
    const word = this.surfaceWord;
    this.confirm.open(`Remove ${tag.name} from this ${word}? The tag and its findings stay.`, { trueButtonTitle: 'Remove', falseButtonTitle: 'Cancel' })
      .afterClosed().subscribe(ok => ok && (this.surface === 'plant' ? this.backend.removeTagFromLayout(label.refId, label.labelId)
          : this.surface === '3d' ? this.backend.removeTagFromModel(this.model3d.id, label.labelId) : this.backend.removeTagFromDrawing(this.drawing.id, label.labelId))
        .then(() => this.toastr.success('', `${tag.name} removed from the ${word}`))
        .catch(e => this.toastr.error('', e?.message || 'Could not remove')));
  }

  startNew(): void {
    this.draft = { name: '', kind: 'point', parentId: null, code: '', description: '' };
    this.editing = true;
  }

  startEdit(): void {
    const t = this.selected;
    this.draft = { id: t.id, name: t.name, kind: t.kind || 'point', parentId: t.parentId || null, code: t.code || '', description: t.description || '',
                   thermalMax: t.thermal?.maxTemp ?? null, thermalDelta: t.thermal?.maxDeltaT ?? null };
    this.editing = true;
  }

  save(): void {
    if ((this.pending || this.pending3d) && this.draft.mode === 'existing') {
      this.saving = true;
      this.placeExisting(this.tags.find(t => t.id === this.draft.existingId), this.pending, this.pending3d).finally(() => this.saving = false);
      return;
    }
    const name = this.draft.name.trim().toLowerCase();
    if (this.tags.some(t => t.id !== this.draft.id && t.nameKey === name)) {
      this.toastr.warning('', 'Another tag on this asset already has that name');
      return;
    }
    this.saving = true;
    const pos = this.pending, pos3d = this.pending3d;
    // the tag first, then its label on the drawing or model: the label joins the tag by name
    this.backend.saveAssetTag(this.asset, this.draft)
      .then(id => (pos || pos3d) ? this.placeLabel(this.draft.name, null, pos, pos3d).then(() => id) : id)
      .then(id => { this.selectedId = id; this.editing = false; this.cancelPlacing(); this.toastr.success('', (pos || pos3d) ? 'Tag placed' : 'Tag saved'); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save'))
      .finally(() => this.saving = false);
  }

  /** Delete the selected tag, only when no findings, inspection images or other tags depend on it (checked by the server). */
  async remove(): Promise<void> {
    const t = this.selected;
    this.deleting = true;
    const usage = await this.backend.assetItemUsage('tag', t.id).catch(e => { this.toastr.error('', e.message); return null; });
    this.deleting = false;
    if (!usage) { return; }
    if (!usage.canDelete) {
      this.toastr.warning(`${usage.reasons.join('; ')}. Unlink or move those first.`, `${t.name} can't be deleted`, { timeOut: 8000 });
      return;
    }
    const where = t.placements?.length ? ' It will also be removed from the drawing and model it is placed on.' : '';
    this.confirm.open(`Delete the tag ${t.name}?${where}`, { trueButtonTitle: 'Delete', falseButtonTitle: 'Cancel' }).afterClosed()
      .subscribe(ok => {
        if (!ok) { return; }
        this.deleting = true;
        this.backend.deleteAssetTag(t.id)
          .then(() => { this.selectedId = null; this.toastr.success('', 'Tag deleted'); })
          .catch(e => this.toastr.error('', e?.message || 'Could not delete'))
          .finally(() => this.deleting = false);
      });
  }
}
