import { Component, OnDestroy, OnInit, QueryList, ViewChildren, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { combineLatest, of, Subject } from 'rxjs';
import { catchError, distinctUntilChanged, filter, map, switchMap, take, takeUntil } from 'rxjs/operators';
import { conditionOfFinding, CONDITIONS, displayLevels, inkOn } from '../models/condition';
import { ImageViewerComponent, RelativeView, ViewerShape } from '../review/image-viewer.component';
import { Model3dComponent } from '../workspace/model-3d.component';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { atTag, byMethod, Change, changeOf, CHANGES, changesByMethod, sizeOf, tagFamily, utStep, UtStep, worseChange } from './compare';
import { thicknessOf } from '../workspace/tag-thickness.component';
import { findingMethod, methodOf, METHODS, methodsOf } from '../models/methods';
import { itemMethod } from '../review/data-types';

/** One inspection being compared. */
interface Side { projectId: string; project: any; items: any[]; findings: any[]; classes: any[]; ruleSets?: string[]; }

interface TagRow { tag: any; a: ReturnType<typeof atTag>; b: ReturnType<typeof atTag>; change: Change; linked: number; changes: { key: string, change: Change }[]; ut?: UtStep | null; }

/**
 * Compare two inspections of the asset (/dashboard/projects/:projectId/compare): the whole inspection (findings by
 * condition and class, and what changed at each tag); tag by tag (both inspections' images at a tag side by side,
 * zoomed together, with their findings), where findings are linked as the same defect (linkSameDefect,
 * functions/src/defects.ts), with suggestions; drawings and 3D models side by side with each inspection's condition
 * at the tags placed on them; and each inspection's own 3D models (photogrammetry, scans: models.projectId).
 */
@Component({
    selector: 'app-compare-page',
    template: `
    @if (project) {
      <div class="cmp">
        <div class="cmp__bar">
          <label>Compare <select [ngModel]="aId" (ngModelChange)="choose('a', $event)" aria-label="Earlier inspection">
            @for (p of inspections; track p) {
              <option [value]="p.id" [disabled]="p.id === bId">{{ p.name }}{{ p.inspectionDate ? ' · ' + p.inspectionDate : '' }}</option>
            }</select></label>
            <button type="button" class="swap" (click)="swap()" aria-label="Swap the inspections" title="Swap"><mat-icon>swap_horiz</mat-icon></button>
            <label>with <select [ngModel]="bId" (ngModelChange)="choose('b', $event)" aria-label="Later inspection">
              @for (p of inspections; track p) {
                <option [value]="p.id" [disabled]="p.id === aId">{{ p.name }}{{ p.inspectionDate ? ' · ' + p.inspectionDate : '' }}</option>
              }</select></label>
              @if (methodsPresent.length > 1) {
                <label>Method <select [ngModel]="method" (ngModelChange)="method = $event; build()" aria-label="Method">
                  <option value="">All methods</option>@for (m of methodsPresent; track m) {
                  <option [value]="m">{{ label(m) }}</option>
                }</select></label>
              }
              <span class="spacer"></span>
              <dd-data-layers scope="compare" [layers]="layerDefs" (changed)="layersOn = $event"></dd-data-layers>
              <div class="seg" role="tablist" aria-label="Compare by">
                @for (m of modes; track m) {
                  <button type="button" role="tab" [class.on]="mode === m.key" [attr.aria-selected]="mode === m.key" (click)="setMode(m.key)">{{ m.label }}</button>
                }
              </div>
            </div>
            @if (inspections.length < 2) {
              <p class="empty">This is the only {{ org.terms.inspection.singular.toLowerCase() }} of this asset so far: there is nothing to compare it with yet.</p>
            }
            @if (inspections.length >= 2 && !project.assetId) {
              <p class="empty">This {{ org.terms.inspection.singular.toLowerCase() }} is not part of an asset.</p>
            }
            @if (a && b) {
              @if (ruleSetsDiffer()) {
                <p class="rs-warn"><mat-icon>rule</mat-icon>
                <span>The thermal data sets were judged under different rule sets ({{ a.project.name }}: {{ (a.ruleSets || []).join(', ') || 'not scanned' }};
                  {{ b.project.name }}: {{ (b.ruleSets || []).join(', ') || 'not scanned' }}), so a change of severity may come from the rules rather than the plant.
                Judge one again under the other's rule set (Review, Scan results) to compare like with like.</span></p>
              }
              <!-- the whole inspection -->
              @if (mode === 'summary') {
                <div class="sum">
                  <div class="cards">
                    @for (s of [a, b]; track s; let i = $index) {
                      <div class="card">
                        <div class="kicker">{{ i ? 'Later' : 'Earlier' }}</div>
                        <div class="title">{{ s.project.name }}</div>
                        <div class="muted">{{ s.project.inspectionDate || 'No date' }} · {{ imagesOf(s) }} images · {{ s.findings.length }} {{ org.terms.finding.plural.toLowerCase() }}</div>
                        <div class="chips">
                          @for (c of conds; track c) {
                            <span class="chip" [style.background]="c.colour" [style.color]="ink(c.colour)">{{ count(s, c.key) }} {{ c.label }}</span>
                          }
                        </div>
                        @if (showBreakdown) {
                          <div class="permethod">
                            @for (m of methodsOf(s); track m) {
                              <span><b>{{ label(m.key) }}:</b> <span class="dot" [style.background]="m.condition.colour"></span>{{ m.condition.label }} ({{ m.count }})</span>
                            }
                          </div>
                        }
                      </div>
                    }
                  </div>
                  <div class="cols">
                    <section>
                      <h3>By class</h3>
                      <table class="tbl">
                        <thead><tr><th>Class</th><th class="n">Earlier</th><th class="n">Later</th><th class="n">Change</th></tr></thead>
                        <tbody>
                          @for (r of classRows; track r) {
                            <tr><td>{{ r.name }}</td><td class="n">{{ r.a }}</td><td class="n">{{ r.b }}</td>
                            <td class="n" [class.up]="r.b > r.a" [class.down]="r.b < r.a">{{ r.b - r.a > 0 ? '+' : '' }}{{ r.b - r.a }}</td></tr>
                          }
                          @if (!classRows.length) {
                            <tr><td colspan="4" class="muted">No {{ org.terms.finding.plural.toLowerCase() }} in either.</td></tr>
                          }
                        </tbody>
                      </table>
                      <p class="muted">Same defects followed from earlier to later: <b>{{ linkedCount }}</b>.
                      Later {{ org.terms.finding.plural.toLowerCase() }} not linked to an earlier one: <b>{{ unlinkedLater }}</b>.</p>
                    </section>
                    <section>
                      <h3>By tag <label class="only"><input type="checkbox" [(ngModel)]="onlyChanges"> Only changes</label></h3>
                      <table class="tbl tags">
                        <thead><tr><th>Tag</th><th>Earlier</th><th>Later</th><th>Change</th></tr></thead>
                        <tbody>
                          @for (r of shownRows; track r) {
                            <tr (click)="openTag(r.tag.id)" tabindex="0" (keydown.enter)="openTag(r.tag.id)" [title]="'Compare ' + r.tag.name + ' tag by tag'">
                              <td class="tname">{{ r.tag.name }}</td>
                              @for (s of [r.a, r.b]; track s) {
                                <td>
                                  @if (!(showBreakdown && s.byMethod.length > 1)) {
                                    <span class="dot" [style.background]="s.condition.colour"></span>{{ s.condition.label }}@if (s.findings.length) {
                                    <span class="muted"> ({{ s.findings.length }})</span>
                                  }
                                } @else {
                                  @for (m of s.byMethod; track m) {
                                    <div class="mline"><span class="muted">{{ label(m.key) }}</span>
                                    <span class="dot" [style.background]="m.condition.colour"></span>{{ m.condition.label }} <span class="muted">({{ m.count }})</span></div>
                                  }
                                }
                              </td>
                            }
                            <td>
                              @if (r.ut && layersOn.has('ut')) { <div class="mline ut" data-part="ut-change" [attr.data-ut-change]="r.ut.change">{{ r.ut.text }}</div> }
                              @if (!(showBreakdown && r.changes.length > 1)) {
                                <span class="change" [style.color]="changes[r.change].colour">{{ changes[r.change].label }}</span>
                              } @else {
                                @for (c of r.changes; track c) {
                                  <div class="mline"><span class="muted">{{ label(c.key) }}</span>
                                  <span class="change" [style.color]="changes[c.change].colour">{{ changes[c.change].label }}</span></div>
                                }
                              }
                            </td>
                          </tr>
                        }
                        @if (!shownRows.length) {
                          <tr><td colspan="4" class="muted">{{ rows.length ? 'No changes at any tag.' : 'Neither inspection has images or findings at a tag.' }}</td></tr>
                        }
                      </tbody>
                    </table>
                  </section>
                </div>
              </div>
            }
            <!-- tag by tag -->
            @if (mode === 'tag') {
              <div class="bytag">
                <div class="tagbar">
                  <button type="button" class="ib" (click)="stepTag(-1)" aria-label="Previous tag" title="Previous tag"><mat-icon>chevron_left</mat-icon></button>
                  <app-tag-picker class="tagpick" [tags]="tagChoices" [notes]="tagNotes" [value]="tagId" [showNone]="false" placeholder="Choose a tag"
                                  (valueChange)="$event && openTag($event)" data-part="compare-tag"></app-tag-picker>
                    <button type="button" class="ib" (click)="stepTag(1)" aria-label="Next tag" title="Next tag"><mat-icon>chevron_right</mat-icon></button>
                    @if (row) {
                      <span class="change" [style.color]="changes[row.change].colour">{{ changes[row.change].label }}</span>
                    }
                    <span class="spacer"></span>
                    <label class="only"><input type="checkbox" [(ngModel)]="lock"> Zoom together</label>
                  </div>
                  @if (!row) {
                    <p class="empty">Choose a tag. Tags appear here once either inspection has images, findings or UT readings at them.</p>
                  }
                  @if (row) {
                    <div class="pair">
                      @for (k of sideKeys; track k) {
                        <div class="side">
                          <div class="side__head">
                            <b>{{ sideOf(k).project.name }}</b> <span class="muted">{{ sideOf(k).project.inspectionDate }}</span>
                            <span class="chip" [style.background]="tagState(k).condition.colour" [style.color]="ink(tagState(k).condition.colour)">{{ tagState(k).condition.label }}</span>
                          </div>
                          @if (layersOn.has('ut')) {
                            <!-- the UT at this tag, this side's reading marked (workspace/tag-thickness.component.ts) -->
                            <app-tag-thickness [assetId]="asset?.id" [tagIds]="[tagId]" [projectId]="sideOf(k).projectId" title="UT at this tag"></app-tag-thickness>
                          }
                          @if (!layersOn.has('images')) {
                          } @else if (tagState(k).items.length) {
                            <div class="thumbs">
                              @for (e of tagState(k).items; track e) {
                                <button type="button" [class.on]="e.id === shown[k]?.id" (click)="show(k, e)" [title]="e.title">
                                  <img [src]="e.thumbUrl" alt="" loading="lazy">@if (findingsOn(k, e).length) {
                                  <span class="n">{{ findingsOn(k, e).length }}</span>
                                }</button>
                              }
                            </div>
                          } @else {
                            <p class="muted pad">No images at this tag in this {{ org.terms.inspection.singular.toLowerCase() }}.</p>
                          }
                          <div class="view">
                            @if (src[k]) {
                              <app-image-viewer #viewer [src]="src[k]" [detailSrc]="full[k]" [shapes]="shapes[k]" [selectedId]="picked[k]" [readOnly]="true" tool="select"
                              (select)="pick(k, $event)" (viewChange)="follow(k, $event)"></app-image-viewer>
                            }
                          </div>
                          <div class="flist">
                            @if (!tagState(k).findings.length) {
                              <p class="muted">No {{ org.terms.finding.plural.toLowerCase() }} at this tag.</p>
                            }
                            @for (f of tagState(k).findings; track f) {
                              <div class="f" [class.on]="picked[k] === f.id">
                                <button type="button" class="f__main" (click)="pick(k, f.id, true)">
                                  <span class="dot" [style.background]="colourOf(k, f)"></span>
                                  <span class="f__name">{{ f.defectClass }} <span class="muted">{{ levelOf(k, f) }}</span>@if (f.module?.id) {
                                  <span class="muted"> · {{ f.module.id }}</span>
                                }</span>
                                @if (size(f)) {
                                  <span class="muted">{{ size(f) }}</span>
                                }
                              </button>
                              @if (partnerOf(k, f); as p) {
                                <div class="link">
                                  <mat-icon>link</mat-icon> Same defect as {{ p.defectClass }} ({{ levelOf(other(k), p) }}) {{ k === 'a' ? 'later' : 'earlier' }}
                                  @if (canLink) {
                                    <button type="button" class="lnk" (click)="unlink(k === 'b' ? f : p)">Not the same</button>
                                  }
                                </div>
                              }
                              @if (k === 'b' && !partnerOf(k, f) && canLink) {
                                @for (s of suggestionsFor(f); track s) {
                                  <div class="sugg">
                                    Same as {{ s.defectClass }} ({{ levelOf('a', s) }}) earlier{{ s.module?.id && !s.module.outside && f.module?.id ? ', on the same module' : '' }}?
                                    <button type="button" class="lnk" (click)="link(f, s)">Yes, same defect</button>
                                  </div>
                                }
                              }
                            </div>
                          }
                        </div>
                      </div>
                    }
                  </div>
                }
                @if (row && canLink && picked.a && picked.b && pickedA && pickedB && !samePair) {
                  <div class="linkbar">
                    Link {{ pickedA.defectClass }} (earlier) and {{ pickedB.defectClass }} (later)?
                    <button mat-flat-button color="primary" (click)="link(pickedB, pickedA)">Same defect</button>
                  </div>
                }
                @if (row && canLink) {
                  <p class="hint">Choose a {{ org.terms.finding.singular.toLowerCase() }} on each side and link them as the same defect, or accept a suggestion,
                  to follow it across {{ org.terms.inspection.plural.toLowerCase() }}.</p>
                }
              </div>
            }
            <!-- drawings and models, photogrammetry -->
            @if (mode === 'surfaces' || mode === 'photo') {
              <div class="surf">
                <div class="tagbar">
                  @if (mode === 'surfaces') {
                    <div class="seg small" role="tablist" aria-label="Drawings or models">
                      <button type="button" role="tab" [class.on]="surface === '2d'" [attr.aria-selected]="surface === '2d'" (click)="surface = '2d'">2D drawings</button>
                      <button type="button" role="tab" [class.on]="surface === '3d'" [attr.aria-selected]="surface === '3d'" (click)="surface = '3d'">3D models</button>
                    </div>
                  }
                  @if (mode === 'photo') {
                    <span class="muted">Each side shows the 3D models made from its {{ org.terms.inspection.singular.toLowerCase() }} (photogrammetry, scans).</span>
                  }
                  <span class="spacer"></span>
                  <span class="legend">@for (c of legend; track c) {
                    <span><span class="dot" [style.background]="c.colour"></span>{{ c.label }}</span>
                  }</span>
                  @if (mode === 'photo' || surface === '3d') {
                    <label class="only" title="Works when both models share coordinates (the same model, or models aligned or georeferenced)">
                      <input type="checkbox" [(ngModel)]="lock3d"> Move together</label>
                    }
                  </div>
                  <div class="pair">
                    @for (k of sideKeys; track k) {
                      <div class="side">
                        <div class="side__head"><b>{{ sideOf(k).project.name }}</b> <span class="muted">{{ sideOf(k).project.inspectionDate }}</span>
                        <span class="spacer"></span>
                        @if (mode === 'surfaces' && surface === '2d' && drawings.length > 1) {
                          <select [ngModel]="drawingPick[k]" (ngModelChange)="drawingPick[k] = $event; buildSurfaces()"
                            [attr.aria-label]="'Drawing, ' + (k === 'a' ? 'earlier' : 'later')">
                            @for (d of drawings; track d) {
                              <option [value]="d.id">{{ d.title || d.fileName || 'Drawing' }}</option>
                            }</select>
                          }
                        </div>
                        @if (mode === 'surfaces' && surface === '2d') {
                          <app-data-map [imageUrl]="$safeNavigationMigration(drawingOf(k)?.fileUrl)" [markers]="markers2d[k]" [selectedId]="selTag" (select)="selectTag($event)"></app-data-map>
                        }
                        @if (mode === 'surfaces' && surface === '3d') {
                          <app-model-3d #m3d class="m3d" [asset]="asset" [canEdit]="false" [projects]="inspections" [markers]="markers3d[k]" [selectedMarkerId]="selTag"
                          (modelChange)="model3d[k] = $event; buildSurfaces()" (markerSelect)="selectTag($event)" (viewChange)="follow3d(k, $event)"></app-model-3d>
                        }
                        @if (mode === 'photo') {
                          @if (photoModels(k).length) {
                            <app-model-3d #m3d class="m3d" [asset]="asset" [canEdit]="false" [projects]="inspections"
                              [onlyProjectId]="sideOf(k).projectId" [markers]="markers3d[k]" [selectedMarkerId]="selTag"
                            (modelChange)="model3d[k] = $event; buildSurfaces()" (markerSelect)="selectTag($event)" (viewChange)="follow3d(k, $event)"></app-model-3d>
                          } @else {
                            <div class="pad nophoto">
                              <b>No 3D model from this {{ org.terms.inspection.singular.toLowerCase() }}</b>
                              <p class="muted">Add its photogrammetry model (or scan) on the asset's Models &amp; drawings tab and choose "From {{ sideOf(k).project.name }}".</p>
                            </div>
                          }
                        }
                      </div>
                    }
                  </div>
                  @if (selRow; as r) {
                    <div class="taginfo">
                      <b>{{ r.tag.name }}</b>
                      <span>Earlier: <span class="dot" [style.background]="r.a.condition.colour"></span>{{ r.a.condition.label }}</span>
                      <span>Later: <span class="dot" [style.background]="r.b.condition.colour"></span>{{ r.b.condition.label }}</span>
                      <span class="change" [style.color]="changes[r.change].colour">{{ changes[r.change].label }}</span>
                      @if (r.ut && layersOn.has('ut')) { <span class="muted" data-part="ut-change">{{ r.ut.text }}</span> }
                      <span class="spacer"></span>
                      <button mat-stroked-button color="primary" (click)="openTag(r.tag.id)">Compare tag by tag</button>
                    </div>
                  }
                  <p class="hint">Tags are coloured by each {{ org.terms.inspection.singular.toLowerCase() }}'s worst {{ org.terms.finding.singular.toLowerCase() }} at them. Choose one on either side to see both.</p>
                </div>
              }
            }
          </div>
        }`,
    styles: [`
    .rs-warn { display: flex; gap: 8px; align-items: flex-start; background: var(--dd-watch-soft); color: var(--dd-watch); border-radius: 6px; padding: 8px 12px; font-size: 0.82rem; margin: 0 0 10px; }
    .rs-warn mat-icon { color: var(--dd-watch); flex: none; }
    .cmp { padding: 12px 16px 24px; font-family: var(--dd-font); font-size: 0.86rem; }
    .cmp__bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
    .cmp__bar label { display: flex; align-items: center; gap: 6px; margin: 0; }
    .cmp__bar select, .tagbar select { border: 1px solid var(--dd-line); border-radius: 4px; padding: 4px; font-size: 0.84rem; max-width: 320px; }
    .swap, .ib { border: none; background: none; line-height: 0; padding: 4px; border-radius: 4px; color: var(--dd-ink-2); }
    .swap:hover, .ib:hover { background: var(--dd-bg); color: var(--dd-primary); }
    .spacer { flex: 1; }
    .seg { display: inline-flex; border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; }
    .seg button { border: none; background: var(--dd-surface); padding: 5px 12px; font-size: 0.8rem; color: var(--dd-ink-2); }
    .seg button.on { background: var(--dd-primary-soft); color: var(--dd-primary-hover); font-weight: 600; }
    .empty { color: var(--dd-ink-2); padding: 16px 0; }
    .muted { color: var(--dd-ink-2); font-size: 0.78rem; } .pad { padding: 8px; margin: 0; }
    .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px; }
    .card { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 10px 14px; }
    .kicker { font-size: 0.7rem; text-transform: uppercase; color: var(--dd-ink-2); font-weight: 600; } .title { font-weight: 600; font-size: 0.95rem; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
    .chip { border-radius: 10px; padding: 1px 8px; font-size: 0.74rem; font-weight: 600; margin-left: 6px; }
    .chips .chip { margin-left: 0; }
    .cols { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 12px; }
    section { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 10px 14px; }
    h3 { font-size: 0.8rem; text-transform: uppercase; color: var(--dd-ink-2); font-weight: 700; display: flex; align-items: center; gap: 8px; margin: 0 0 8px; }
    .only { display: inline-flex; align-items: center; gap: 4px; margin: 0; font-size: 0.78rem; font-weight: 400; text-transform: none; color: var(--dd-ink); }
    .tbl { width: 100%; border-collapse: collapse; } .tbl th { font-size: 0.72rem; color: var(--dd-ink-2); font-weight: 600; text-align: left; padding: 4px; border-bottom: 1px solid var(--dd-line); }
    .tbl td { padding: 5px 4px; border-bottom: 1px solid var(--dd-line); } .n { text-align: right; } .up { color: var(--dd-critical); font-weight: 600; } .down { color: var(--dd-ok); font-weight: 600; }
    .tags tbody tr { cursor: pointer; } .tags tbody tr:hover, .tags tbody tr:focus { background: var(--dd-primary-soft); outline: none; }
    .tname { font-weight: 600; } .change { font-weight: 600; font-size: 0.8rem; }
    .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; flex: none; }
    .tagbar { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
    .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .side { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; min-width: 0; display: flex; flex-direction: column; }
    .side__head { padding: 8px 10px; border-bottom: 1px solid var(--dd-line); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .thumbs { display: flex; gap: 4px; overflow-x: auto; padding: 6px 8px; }
    .thumbs button { position: relative; border: 2px solid transparent; padding: 0; border-radius: 4px; background: none; flex: none; line-height: 0; }
    .thumbs button.on { border-color: var(--dd-primary); } .thumbs img { width: 72px; height: 50px; object-fit: cover; border-radius: 2px; background: var(--dd-raised); }
    .thumbs .n { position: absolute; right: 2px; top: 2px; background: var(--dd-watch-soft); color: var(--dd-watch); border-radius: 8px; padding: 0 5px; font-size: 0.66rem; line-height: 1.4; font-weight: 600; }
    .view { height: 420px; background: #1d2023; }
    .view app-image-viewer { display: block; height: 100%; }
    .flist { padding: 6px 10px 10px; }
    .f { border-top: 1px solid var(--dd-line); padding: 4px 0; } .f.on { background: var(--dd-primary-soft); }
    .f__main { display: flex; align-items: center; gap: 6px; width: 100%; border: none; background: none; text-align: left; padding: 2px 0; font-size: 0.84rem; }
    .f__name { flex: 1; }
    .link, .sugg { font-size: 0.76rem; color: var(--dd-primary-hover); display: flex; align-items: center; gap: 4px; flex-wrap: wrap; padding-left: 15px; }
    .link mat-icon { font-size: 14px; width: 14px; height: 14px; } .sugg { color: var(--dd-watch); }
    .lnk { border: none; background: none; color: var(--dd-primary); text-decoration: underline; font-size: 0.76rem; padding: 0 2px; }
    .linkbar { margin-top: 10px; display: flex; align-items: center; gap: 10px; background: var(--dd-primary-soft); border: 1px solid var(--dd-line); border-radius: 6px; padding: 6px 12px; }
    .hint { color: var(--dd-ink-2); font-size: 0.78rem; margin: 8px 0 0; }
    .permethod { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 6px; font-size: 0.78rem; }
    .mline { display: flex; align-items: center; gap: 4px; white-space: nowrap; } .mline .muted { min-width: 52px; }
    .seg.small button { padding: 3px 10px; }
    .legend { display: inline-flex; gap: 10px; font-size: 0.74rem; color: var(--dd-ink-2); margin-right: 8px; }
    .surf .side { padding-bottom: 6px; } .surf app-data-map { display: block; padding: 6px; }
    .m3d { display: block; padding: 6px; } .m3d ::ng-deep .viewer { height: 460px; }
    .side__head select { border: 1px solid var(--dd-line); border-radius: 4px; font-size: 0.78rem; padding: 2px; max-width: 200px; }
    .nophoto { min-height: 200px; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; }
    .taginfo { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-top: 10px; background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 6px 12px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ComparePageComponent implements OnInit, OnDestroy {
  @ViewChildren('viewer') viewerList: QueryList<ImageViewerComponent>;
  @ViewChildren('m3d') models3d: QueryList<Model3dComponent>;

  projectId: string;
  project: any;
  inspections: any[] = [];
  aId: string = null;
  bId: string = null;
  a: Side = null;
  b: Side = null;
  tags: any[] = [];
  mode: 'summary' | 'tag' | 'surfaces' | 'photo' = 'summary';
  modes = [{ key: 'summary', label: 'Whole inspection' }, { key: 'tag', label: 'Tag by tag' }, { key: 'surfaces', label: 'Drawings & models' },
           { key: 'photo', label: 'Photogrammetry' }];
  legend = [CONDITIONS.severe, CONDITIONS.moderate, CONDITIONS.minor, CONDITIONS.none, CONDITIONS.unknown];

  // drawings and models
  asset: any = null;
  drawings: any[] = [];
  models: any[] = [];
  surface: '2d' | '3d' = '2d';
  drawingPick: { a: string, b: string } = { a: null, b: null };
  model3d: { a: any, b: any } = { a: null, b: null };
  markers2d: { a: any[], b: any[] } = { a: [], b: [] };
  markers3d: { a: any[], b: any[] } = { a: [], b: [] };
  selTag: string = null;
  lock3d = true;
  sideKeys: ('a' | 'b')[] = ['a', 'b'];
  changes = CHANGES;
  conds = [CONDITIONS.severe, CONDITIONS.moderate, CONDITIONS.minor];
  onlyChanges = true;
  lock = true;
  canLink = false;

  rows: TagRow[] = [];
  /** Inspection methods with findings in either inspection, and the one shown ('' all; models/methods.ts). */
  methodsPresent: string[] = [];
  method = '';
  private rawA: Side = null;
  private rawB: Side = null;
  classRows: { name: string, a: number, b: number }[] = [];
  linkedCount = 0;
  unlinkedLater = 0;

  tagId: string = null;
  shown: { a: any, b: any } = { a: null, b: null };
  src: { a: string, b: string } = { a: null, b: null };
  /** The originals of the shown images (drawn when zoomed in past their medium copies). */
  full: { a: string, b: string } = { a: null, b: null };
  private originals = new Map<string, string>();
  shapes: { a: ViewerShape[], b: ViewerShape[] } = { a: [], b: [] };
  picked: { a: string, b: string } = { a: null, b: null };

  private mediums = new Map<string, string>();
  private choose$ = new Subject<void>();
  private destroy$ = new Subject<void>();

  /** The kinds of data shown (shared/data-layers.component.ts): findings always; images and UT on or off. */
  readonly layerDefs = [{ key: 'images', label: 'Images' }, { key: 'ut', label: 'UT' }];
  layersOn = new Set<string>(['images', 'ut']);
  /** The asset's UT (functions/src/api/thickness.ts), read with the two inspections. */
  private ut: any = null;

  constructor(private route: ActivatedRoute, private router: Router, private backend: BackendService, public org: OrgContextService, private toastr: ToastrService, private ui: UiService) { }

  ngOnInit(): void {
    this.route.parent.paramMap.pipe(map(p => p.get('projectId')), distinctUntilChanged(),
      switchMap(id => { this.projectId = id; return this.backend.getProjectById(id); }), filter(Boolean), takeUntil(this.destroy$))
      .subscribe((p: any) => {
        const first = !this.project || this.project.id !== this.projectId;
        this.project = { ...p, id: this.projectId };
        if (first) { this.aId = this.bId = null; this.setUp(); }
      });
    // the asset's inspections arrive with the dashboard's data (after a reload, later than the inspection)
    this.ui.changeAssetOrProjectData$.pipe(takeUntil(this.destroy$)).subscribe(() => this.setUp());
  }

  /** The asset's inspections, oldest first, and (once) which two to compare: the address's, else the previous one. */
  private setUp(): void {
    const p = this.project;
    if (!p) { return; }
    this.inspections = (p.assetId ? this.org.inspectionsOfAsset(p.assetId) : []).slice()
      .sort((x: any, y: any) => (x.inspectionDate || '').localeCompare(y.inspectionDate || '') || String(x.name).localeCompare(String(y.name)));
    if (this.aId && this.bId) { return; }
    const q = this.route.snapshot.queryParamMap;
    const others = this.inspections.filter(x => x.id !== this.projectId);
    if (!others.length) { return; }
    const earlier = others.filter(x => (x.inspectionDate || '') <= (p.inspectionDate || ''));
    const mine = methodsOf(p);             // an inspection sharing a method with this one
    const sameType = (l: any[]) => l.filter(x => methodsOf(x).some(m => mine.includes(m)));
    const withId = q.get('with') && others.some(x => x.id === q.get('with')) ? q.get('with') : null;
    const prev = withId || (sameType(earlier).pop() || earlier.pop() || sameType(others)[0] || others[0]).id;
    const prevIsLater = (this.inspections.find(x => x.id === prev)?.inspectionDate || '') > (p.inspectionDate || '');
    [this.aId, this.bId] = prevIsLater ? [this.projectId, prev] : [prev, this.projectId];
    this.mode = (['tag', 'surfaces', 'photo'].includes(q.get('mode')) ? q.get('mode') : 'summary') as any;
    this.tagId = q.get('tag');
    this.load();
  }

  /** The tags compared (and the parts they are in, for the tree) and each one's change (the tag picker). */
  get tagChoices(): any[] {
    const all: any[] = this.tags || [];
    const byId = new Map(all.map((t: any) => [t.id, t]));
    const out = new Map<string, any>();
    (this.rows || []).forEach((r: any) => { let t = byId.get(r.tag.id) || r.tag, n = 0; while (t && n++ < 50) { out.set(t.id, t); t = t.parentId ? byId.get(t.parentId) : null; } });
    return [...out.values()];
  }
  get tagNotes(): Record<string, string> { return Object.fromEntries((this.rows || []).map((r: any) => [r.tag.id, this.changes[r.change]?.label || ''])); }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  // ---------- data ----------

  private side$(projectId: string) {
    return this.backend.getProjectById(projectId).pipe(filter(Boolean), switchMap((p: any) => combineLatest([
      of(p), this.backend.getInspectionEvidence$(p.assetId, projectId).pipe(catchError(() => of([]))),
      this.backend.getInspectionFindings(p.assetId, projectId).pipe(catchError(() => of([]))),
      this.backend.getTags(projectId).pipe(catchError(() => of(null))),
      this.backend.watchDataSets$(projectId).pipe(catchError(() => of([])))])),
      map(([p, items, findings, classes, folders]: any) => ({
        projectId, project: p, items: this.withMethods(Array.isArray(items) ? items : [], folders, p), ruleSets: this.ruleSetsOf(folders),
        findings: (Array.isArray(findings) ? findings : []).filter((f: any) => !f.deleted),
        classes: (classes?.tags || []).map((c: any) => ({ ...c, levels: displayLevels(c.levels) })) } as Side)));
  }

  /** Each item's inspection method (from its data set's type and the inspection), for comparing by method. */
  private withMethods(items: any[], folders: any[], project: any): any[] {
    const sets = folders || [];   // data sets, each with its path (BackendService.watchDataSets$)
    return items.map(e => ({ ...e, method: itemMethod(e, sets.find((d: any) => d.path === e.folderPath), items, project?.projectType === 'thermal') }));
  }

  /** The rule sets a side's PV data set scans were judged under ("IEA-PVPS T13-10:2018 guidance v1 (adjusted)"). */
  private ruleSetsOf(folders: any[]): string[] {
    const names = (folders || []).map((s: any) => s?.scan?.ruleSet).filter(Boolean)
      .map((r: any) => `${r.title}${r.version ? ' v' + r.version : ''}${r.custom ? ' (adjusted)' : ''}`);
    return Array.from(new Set(names)).sort() as string[];
  }

  ruleSetsDiffer(): boolean {
    const x = this.a?.ruleSets || [], y = this.b?.ruleSets || [];
    return !!x.length && !!y.length && x.join('|') !== y.join('|');
  }

  private load(): void {
    this.choose$.next();
    this.a = this.b = null;
    if (!this.aId || !this.bId || !this.project?.assetId) { return; }
    const assetId = this.project.assetId;
    this.asset = this.ui.allAssets.find(x => x.id === assetId) || { id: assetId };
    combineLatest([this.side$(this.aId), this.side$(this.bId), this.backend.getAssetTags(assetId),
                   this.backend.get2DModels$<any>(assetId).pipe(catchError(() => of([]))), this.backend.getAssetModels$(assetId).pipe(catchError(() => of([])))])
      .pipe(takeUntil(this.choose$), takeUntil(this.destroy$))
      .subscribe(([a, b, tags, drawings, models]: any) => {
        this.rawA = a; this.rawB = b; this.tags = Array.isArray(tags) ? tags : [];
        this.drawings = (drawings || []).filter((d: any) => d.fileUrl && !d.isDXFFile && !d.isKMLFile);
        this.models = models || [];
        const base = this.drawings.find(d => d.id === this.asset?.baselineDrawingId) || this.drawings[0];
        this.sideKeys.forEach(k => { if (!this.drawings.some(d => d.id === this.drawingPick[k])) { this.drawingPick[k] = base?.id || null; } });
        this.a = a; this.b = b;
        thicknessOf(this.backend, assetId).then(d => { if (this.asset?.id === assetId) { this.ut = d; this.build(); } });
        const later = [a, b].sort((x, y) => (x.project.inspectionDate || '').localeCompare(y.project.inspectionDate || ''))[1];
        const me = later.project.people?.[this.backend.getCurrentUser()?.uid];
        this.canLink = !!(me && ['owner', 'editor', 'project manager'].includes(me.role) && !me.readonly);
        this.build();
      });
    this.router.navigate([], { relativeTo: this.route, queryParams: { with: this.aId === this.projectId ? this.bId : this.aId, mode: this.mode, tag: this.mode === 'tag' ? this.tagId : null }, replaceUrl: true });
  }

  build(): void {
    if (!this.rawA || !this.rawB) { return; }
    this.methodsPresent = METHODS.map(m => m.key).filter(k => [...this.rawA.findings, ...this.rawB.findings].some(f => findingMethod(f) === k)
      || [...this.rawA.items, ...this.rawB.items].some(e => e.method === k));
    if (this.method && !this.methodsPresent.includes(this.method)) { this.method = ''; }
    const only = (s: Side): Side => this.method ? { ...s, findings: s.findings.filter(f => findingMethod(f) === this.method),
                                                     items: s.items.filter(e => !e.method || e.method === this.method) } : s;
    const a = this.a = only(this.rawA), b = this.b = only(this.rawB);
    this.rows = this.tags.map(t => {
      const fam = tagFamily(this.tags, t.id);
      const ra = atTag(fam, a.items, a.findings), rb = atTag(fam, b.items, b.findings);
      // its UT too: thinner (or at tmin) is a change, like a worse finding (the rule of 2026-12-01: all the data)
      const ut = utStep(fam, this.ut, rs => ({ from: rs.find(r => r.projectId === a.projectId) || null, to: rs.find(r => r.projectId === b.projectId) || null }));
      return { tag: t, a: ra, b: rb, change: worseChange(changeOf(ra, rb), ut?.change), linked: rb.findings.filter(f => this.partnerOf('b', f)).length,
               changes: changesByMethod(ra, rb), ut };
    }).filter(r => r.change !== 'none' || r.a.inspected || r.b.inspected || !!r.ut)
      .sort((x, y) => CHANGES[y.change].rank - CHANGES[x.change].rank || y.b.condition.rank - x.b.condition.rank
        || String(x.tag.name).localeCompare(String(y.tag.name), undefined, { numeric: true }));
    const names = Array.from(new Set([...a.findings, ...b.findings].map(f => f.defectClass).filter(Boolean))).sort();
    this.classRows = names.map(n => ({ name: n, a: a.findings.filter(f => f.defectClass === n).length, b: b.findings.filter(f => f.defectClass === n).length }));
    this.linkedCount = b.findings.filter(f => this.partnerOf('b', f)).length;
    this.unlinkedLater = b.findings.length - this.linkedCount;
    if (this.mode === 'tag') { this.showTag(); }
    this.buildSurfaces();
  }

  // ---------- drawings and models ----------

  drawingOf(k: 'a' | 'b'): any { return this.drawings.find(d => d.id === this.drawingPick[k]) || null; }
  photoModels(k: 'a' | 'b'): any[] { return this.models.filter(m => m.projectId === this.sideOf(k).projectId); }
  get selRow(): TagRow { return this.rows.find(r => r.tag.id === this.selTag) || (this.selTag ? this.emptyRow(this.selTag) : null); }

  /** A tag neither inspection has data at (it shows as not inspected on both). */
  private emptyRow(id: string): TagRow {
    const tag = this.tags.find(t => t.id === id);
    if (!tag) { return null; }
    const none = atTag(new Set([id]), [], []);
    return { tag, a: none, b: none, change: 'none', linked: 0, changes: [] };
  }

  /** Each side's tags on its drawing and model, coloured by that inspection's condition at them. */
  buildSurfaces(): void {
    if (!this.a || !this.b) { return; }
    const state = (k: 'a' | 'b', t: any) => {
      const r = this.rows.find(x => x.tag.id === t.id);
      const s = r ? (k === 'a' ? r.a : r.b) : null;
      const c = s ? s.condition : CONDITIONS.unknown;
      // "Severe (visual Minor, thermal Severe)" when more than one method has findings there
      const split = s && this.showBreakdown && s.byMethod.length > 1 ? ` (${s.byMethod.map(m => `${this.label(m.key).toLowerCase()} ${m.condition.label}`).join(', ')})` : '';
      return { ...c, label: c.label + split };
    };
    this.sideKeys.forEach(k => {
      const d = this.drawingOf(k), m = this.model3d[k];
      this.markers2d[k] = d ? this.tags.map(t => ({ t, p: (t.placements || []).find((x: any) => x.refType === 'drawing' && x.refId === d.id && x.point) }))
        .filter(x => x.p).map(x => { const c = state(k, x.t); return { id: x.t.id, name: x.t.name, x: x.p.point.x, y: x.p.point.y, area: x.p.area, colour: c.colour, title: `${x.t.name}: ${c.label}` }; }) : [];
      this.markers3d[k] = m ? this.tags.map(t => ({ t, p: (t.placements || []).find((x: any) => x.refType === 'model' && x.refId === m.id && x.point3d) }))
        .filter(x => x.p).map(x => { const c = state(k, x.t); return { id: x.t.id, name: x.t.name, position: x.p.point3d, colour: c.colour, title: `${x.t.name}: ${c.label}`,
                                                                           polygon: (x.p.polygon3d || []).map((q: any) => q.xyz) }; }) : [];
    });
    this.markers2d = { ...this.markers2d }; this.markers3d = { ...this.markers3d };
  }

  selectTag(id: string): void {
    this.selTag = id;
    if (this.mode === 'photo' || this.surface === '3d') { this.models3d?.forEach(c => c.flyTo(id)); }
  }

  /** Move the other side's 3D view with this one (same coordinates: the same model, or aligned ones). */
  follow3d(k: 'a' | 'b', v: any): void {
    if (!this.lock3d) { return; }
    const list = this.models3d?.toArray() || [];
    if (list.length === 2) { list[k === 'a' ? 1 : 0].showView(v); }
  }

  byTag(_: number, r: TagRow): string { return r.tag.id; }

  get shownRows(): TagRow[] { return this.onlyChanges ? this.rows.filter(r => !['same', 'none'].includes(r.change)) : this.rows; }
  get row(): TagRow { return this.rows.find(r => r.tag.id === this.tagId) || null; }

  /** Show conditions per method (all methods shown, and more than one has findings). */
  get showBreakdown(): boolean { return !this.method && this.methodsPresent.length > 1; }
  label(k: string): string { return methodOf(k).label; }
  methodsOf(s: Side) { return byMethod(s.findings, s.items); }

  imagesOf(s: Side): number { return s.items.filter(e => e.kind !== 'video').length; }
  count(s: Side, key: string): number { return s.findings.filter(f => conditionOfFinding(f).key === key).length; }
  ink(c: string): string { return inkOn(c); }
  size(f: any): string { return sizeOf(f); }
  sideOf(k: 'a' | 'b'): Side { return k === 'a' ? this.a : this.b; }
  other(k: 'a' | 'b'): 'a' | 'b' { return k === 'a' ? 'b' : 'a'; }
  tagState(k: 'a' | 'b') { return k === 'a' ? this.row.a : this.row.b; }

  levelOf(k: 'a' | 'b', f: any): string {
    const lv = (this.sideOf(k).classes.find(c => c.tag === f.defectClass)?.levels || []).find((l: any) => l.level == f.severity);
    return lv?.title || (f.severity ? `Level ${f.severity}` : 'severity not set');
  }

  colourOf(k: 'a' | 'b', f: any): string {
    const lv = (this.sideOf(k).classes.find(c => c.tag === f.defectClass)?.levels || []).find((l: any) => l.level == f.severity);
    return lv?.color || conditionOfFinding(f).colour;
  }

  // ---------- choosing ----------

  choose(which: 'a' | 'b', id: string): void { if (which === 'a') { this.aId = id; } else { this.bId = id; } this.load(); }
  swap(): void { [this.aId, this.bId] = [this.bId, this.aId]; this.load(); }

  setMode(m: any): void {
    this.mode = m;
    if (m === 'tag') { this.tagId = this.tagId || this.shownRows[0]?.tag.id || this.rows[0]?.tag.id || null; this.showTag(); }
    this.router.navigate([], { relativeTo: this.route, queryParams: { mode: m, tag: m === 'tag' ? this.tagId : null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  openTag(id: string): void {
    this.tagId = id;
    this.picked = { a: null, b: null };
    if (this.mode !== 'tag') { this.setMode('tag'); return; }
    this.showTag();
    this.router.navigate([], { relativeTo: this.route, queryParams: { tag: id }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  stepTag(d: number): void {
    const i = this.rows.findIndex(r => r.tag.id === this.tagId);
    const next = this.rows[Math.max(0, Math.min(this.rows.length - 1, i + d))];
    if (next) { this.openTag(next.tag.id); }
  }

  /** Show each side's first image at the tag (keeping the shown one if it is still there). */
  private showTag(): void {
    const r = this.row;
    this.sideKeys.forEach(k => {
      const list = r ? this.tagState(k).items : [];
      const keep = list.find(e => e.id === this.shown[k]?.id);
      const withFinding = list.find(e => this.findingsOn(k, e).length);
      this.show(k, keep || withFinding || list[0] || null);
    });
  }

  show(k: 'a' | 'b', e: any): void {
    this.shown = { ...this.shown, [k]: e };
    this.refreshShapes(k);
    if (!e) { this.src = { ...this.src, [k]: null }; this.full = { ...this.full, [k]: null }; return; }
    const id = e.source?.id;
    if (this.mediums.has(id)) { this.src = { ...this.src, [k]: this.mediums.get(id) }; this.full = { ...this.full, [k]: this.originals.get(id) || null }; return; }
    // findings are in the pixels of the image's medium copy
    this.backend.watchRecord$(e.source.collection, id).pipe(take(1)).toPromise().then(rec => {
      const r: any = rec || {};
      const url = r.mediumFileUrl || r.fileUrl || e.fileUrl;
      this.mediums.set(id, url);
      this.originals.set(id, r.fileUrl || null);
      if (this.shown[k]?.id === e.id) { this.src = { ...this.src, [k]: url }; this.full = { ...this.full, [k]: r.fileUrl || null }; }
    }).catch(() => { this.src = { ...this.src, [k]: e.fileUrl }; });
  }

  findingsOn(k: 'a' | 'b', e: any): any[] { return this.sideOf(k).findings.filter(f => f.imageId === e.source?.id); }

  private refreshShapes(k: 'a' | 'b'): void {
    const e = this.shown[k];
    this.shapes = { ...this.shapes, [k]: e ? this.findingsOn(k, e).filter(f => f.geometry?.points?.length).map(f => ({
      id: f.id, geometry: f.geometry, colour: this.colourOf(k, f), label: `${f.defectClass} · ${this.levelOf(k, f)}`,
      // findings at other tags are dimmed, as is everything but the chosen finding
      dim: (!!this.picked[k] && this.picked[k] !== f.id) || !this.tagState(k).findings.some(x => x.id === f.id) })) : [] };
  }

  /** Choose a finding on one side (from the list: show its image). */
  pick(k: 'a' | 'b', id: string, fromList = false): void {
    this.picked = { ...this.picked, [k]: id && this.picked[k] === id && fromList ? null : id };
    const f = this.sideOf(k).findings.find(x => x.id === id);
    if (fromList && f && f.imageId !== this.shown[k]?.source?.id) {
      const e = this.tagState(k).items.find(x => x.source?.id === f.imageId);
      if (e) { this.show(k, e); }
    }
    this.refreshShapes(k);
  }

  /** Zoom and pan the other side with this one. */
  follow(k: 'a' | 'b', v: RelativeView): void {
    if (this.lock) { this.viewerList?.find(x => x.src === this.src[this.other(k)])?.showView(v); }
  }

  // ---------- same defect ----------

  get pickedA(): any { return this.a?.findings.find(f => f.id === this.picked.a) || null; }
  get pickedB(): any { return this.b?.findings.find(f => f.id === this.picked.b) || null; }
  get samePair(): boolean { const x = this.pickedA, y = this.pickedB; return !!(x && y && x.defectId && x.defectId === y.defectId); }

  /** The finding on the other side that is the same defect, if any. */
  partnerOf(k: 'a' | 'b', f: any): any {
    if (!f.defectId) { return null; }
    return this.sideOf(this.other(k)).findings.find(x => x.defectId === f.defectId) || null;
  }

  /** Earlier findings on the same PV module (same place on the plant layout, whatever its name in that version), then
   *  earlier findings at the tag of the same class; not yet the same defect as a later one. */
  suggestionsFor(f: any): any[] {
    const free = (x: any) => !this.partnerOf('a', x);
    const m = f.module;
    const sameModule = m && !m.outside ? (this.a?.findings || []).filter(x => x.module && !x.module.outside && free(x)
      && Math.hypot(x.module.x - m.x, x.module.y - m.y) < 0.05) : [];
    const atTag = this.row ? this.row.a.findings.filter(x => x.defectClass === f.defectClass && free(x) && !sameModule.includes(x)) : [];
    return [...sameModule, ...atTag].slice(0, 2);
  }

  link(later: any, earlier: any): void {
    this.backend.defects.same(later.id, earlier.id)
      .then(() => { this.toastr.success('', 'Linked as the same defect'); this.picked = { a: null, b: null }; })
      .catch(e => this.toastr.error('', e?.message || 'Could not link'));
  }

  unlink(f: any): void {
    this.backend.defects.same(f.id, null)
      .then(() => this.toastr.success('', 'No longer linked'))
      .catch(e => this.toastr.error('', e?.message || 'Could not unlink'));
  }
}
