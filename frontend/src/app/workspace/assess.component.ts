/**
 * Assess (the assess-and-decide plan; functions/src/api/assess.ts, docs/ASSESS.md): everything known about each defect
 * of an asset, in one place, for whoever decides what to do about it. A wind turbine is drawn flat; a solar plant on its
 * layout (its modules); other assets show their defects by place (tag, module, jacket member).
 *
 *   left    the cases (one defect over time), most urgent first, with filters: getting worse, new, severe, needing
 *           review, not seen at the last visit, not placed; by part of the turbine;
 *   middle  where they are: the turbine drawn flat (three blades by distance from root, the tower by height, the
 *           nacelle), each case pinned in its condition's colour, as at the visit chosen on the slider; or the 3D model;
 *   right   the chosen case's evidence from every source: its history over visits, its pictures with their outlines,
 *           what its class says (the level's action), what happened to the turbine since, growth alerts.
 */
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Subject, Subscription } from 'rxjs';
import { take, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { CONDITIONS, inkOn } from '../models/condition';
import type { AssessCase, AssessView } from '../services/platform-api';
import { PlantTagIndex, plantIndex$ } from '../models/plant-tags';

type Filter = 'all' | 'worse' | 'new' | 'severe' | 'review' | 'undecided' | 'back' | 'gone' | 'unplaced';
const BLADES = ['A', 'B', 'C'];

@Component({
  selector: 'app-assess',
  standalone: false,                          // declared in AppModule, with the 3D viewer it embeds
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="as" data-part="assess">
      @if (!view) {
        <p class="as__empty">{{ error || 'Loading…' }}</p>
      } @else if (!view.cases.length) {
        <app-empty-state icon="fact_check" title="No findings yet" help="assess"
          text="Each defect found in this asset's inspections appears here once, with its history over the visits, the evidence and what has been decided about it. Record findings in an inspection's Review first."></app-empty-state>
      } @else {
        <!-- the cases, most urgent first -->
        <section class="as__queue" aria-label="Defects">
          <!-- defects from findings, and CMLs thinning toward tmin (UT): each kind on or off (the rule of 2026-12-01) -->
          <dd-data-layers scope="assess" [layers]="layerDefs" (changed)="layersOn = $event"></dd-data-layers>
          <div class="as__chips" role="group" aria-label="Show">
            @for (f of filters; track f.key) {
              <button type="button" class="chip" [class.on]="filter === f.key" (click)="setFilter(f.key)" [attr.data-filter]="f.key" [matTooltip]="f.hint">
                {{ f.label }} <span class="n">{{ count(f.key) }}</span></button>
            }
          </div>
          <div class="as__parts" role="group" aria-label="Part of the turbine">
            @for (p of partButtons; track p.key) {
              <button type="button" class="part" [class.on]="part === p.key" (click)="part = p.key" [attr.data-part-filter]="p.key">{{ p.label }}</button>
            }
          </div>
          <ul class="as__list">
            @for (c of shown; track c.id) {
              <li class="as__row">
                <input type="checkbox" class="tick" [checked]="chosen.has(c.id)" (change)="toggleChosen(c.id)" [attr.aria-label]="'Choose ' + c.defectClass + ' for one job'"
                  [attr.data-choose]="c.id" matTooltip="Choose it, with others, for one job">
                <button type="button" class="case" [class.sel]="c.id === selected?.id" (click)="pick(c)" [attr.data-case]="c.id">
                  <span class="dot" [style.background]="colour(c.condition)" [attr.aria-label]="label(c.condition)"></span>
                  <span class="case__main">
                    <b>{{ c.defectClass }}</b> <span class="lvl">{{ c.severityLabel || label(c.condition) }}</span>
                    <span class="where">{{ c.placeText || 'Not placed' }}</span>
                    <span class="flags">
                      @if (c.flags.cameBack) { <span class="flag warn" matTooltip="Seen again after its recorded repair">came back</span> }
                      @if (c.flags.worse) { <span class="flag warn" matTooltip="Worse than at the visit before">▲ worse</span> }
                      @if (c.flags.better) { <span class="flag" matTooltip="Better than at the visit before">▼ better</span> }
                      @if (c.flags.new) { <span class="flag" matTooltip="First seen at the last visit">new</span> }
                      @if (c.flags.multiMethod) { <span class="flag" matTooltip="Seen by more than one method">{{ c.methods.join(' + ') }}</span> }
                      @if (c.flags.aiOnly) { <span class="flag dashed" matTooltip="Only an AI's proposal so far: no one accepted it">AI only</span> }
                      @if (c.flags.unreviewed) { <span class="flag dashed" matTooltip="Not reviewed yet">not reviewed</span> }
                      @if (c.flags.notSeenLast) { <span class="flag dashed" matTooltip="Not seen at the last visit: repaired, or out of view?">not seen last visit</span> }
                      @if (c.decision) { <span class="flag dec" [matTooltip]="statusLabel(c.decision.status)">{{ actionLabel(c.decision.action) }} · {{ statusLabel(c.decision.status).toLowerCase() }}</span> }
                      @if (c.visits > 1) { <span class="flag" [matTooltip]="'Seen at ' + c.visits + ' visits'">{{ c.visits }} visits</span> }
                    </span>
                  </span>
                </button>
              </li>
            } @empty {
              <li class="as__none">Nothing here with these filters.</li>
            }
          </ul>
          @if (chosen.size) {
            <div class="as__chosen" data-part="chosen-bar">
              <span>{{ chosen.size }} chosen</span>
              @if (!recLocked) {
              <button mat-flat-button color="primary" (click)="startGroup()" [disabled]="chosen.size < 2" data-act="group-recommend"
                [matTooltip]="chosen.size < 2 ? 'Choose at least two' : 'One recommendation (one job) for all of them'">Recommend one job</button>
              }
              <button mat-button (click)="clearChosen()" data-act="group-clear">Clear</button>
            </div>
          }
        </section>

        <!-- where they are -->
        <section class="as__where" aria-label="Where">
          <div class="as__lens" role="tablist" aria-label="View">
            @if (view.kind === 'wind') {
              <button type="button" role="tab" [attr.aria-selected]="lens === 'map'" [class.on]="lens === 'map'" (click)="lens = 'map'" data-lens="map">Turbine map</button>
            } @else {
              @if (plant) {
                <button type="button" role="tab" [attr.aria-selected]="lens === 'plant'" [class.on]="lens === 'plant'" (click)="lens = 'plant'" data-lens="plant">Plant map</button>
              }
              <button type="button" role="tab" [attr.aria-selected]="lens === 'places'" [class.on]="lens === 'places'" (click)="lens = 'places'" data-lens="places">By place</button>
            }
            @if (models3d) {
              <button type="button" role="tab" [attr.aria-selected]="lens === '3d'" [class.on]="lens === '3d'" (click)="lens = '3d'" data-lens="3d">3D model</button>
            }
            <span class="spacer"></span>
            @if (view.kind === 'wind') {
            <span class="muted" [matTooltip]="view.sizes.from === 'model' ? 'Sizes from the turbine\\'s 3D model' : 'Sizes estimated from the farthest finding'">
              Blades {{ view.sizes.bladeLength | number:'1.0-0' }} m · tower {{ view.sizes.towerHeight | number:'1.0-0' }} m</span>
            }
          </div>
          @if (lens === 'map') {
            <svg class="as__map" viewBox="0 0 680 400" role="img" aria-label="The turbine drawn flat, with its defects" data-part="turbine-map">
              <!-- tower, by height -->
              <rect x="40" y="70" width="26" height="300" rx="4" class="body"></rect>
              <text x="53" y="392" class="lbl" text-anchor="middle">Tower</text>
              @for (t of towerTicks; track t) {
                <line x1="66" [attr.y1]="towerY(t)" x2="72" [attr.y2]="towerY(t)" class="tick"></line>
                <text x="76" [attr.y]="towerY(t) + 3" class="tickl">{{ t }} m</text>
              }
              <!-- nacelle -->
              <rect x="22" y="26" width="110" height="36" rx="6" class="body"></rect>
              <text x="77" y="20" class="lbl" text-anchor="middle">Nacelle</text>
              <!-- blades, by distance from root: leading edge on top, trailing edge below -->
              @for (b of blades; track b; let i = $index) {
                <path [attr.d]="bladePath(i)" class="body"></path>
                <text x="168" [attr.y]="bladeY(i) - 26" class="lbl">Blade {{ b }}</text>
                @for (t of bladeTicks; track t) {
                  <line [attr.x1]="bladeX(t)" [attr.y1]="bladeY(i) + 24" [attr.x2]="bladeX(t)" [attr.y2]="bladeY(i) + 29" class="tick"></line>
                  <text [attr.x]="bladeX(t)" [attr.y]="bladeY(i) + 38" class="tickl" text-anchor="middle">{{ t }}</text>
                }
              }
              <text x="660" y="392" class="tickl" text-anchor="end">m from root</text>
              <!-- the cases, as at the visit chosen -->
              @for (p of pins; track p.c.id) {
                <g class="pin" [class.sel]="p.c.id === selected?.id" [class.ghost]="p.ghost" (click)="pick(p.c)" [attr.data-pin]="p.c.id">
                  <title>{{ p.c.defectClass }} ({{ label(p.cond) }}): {{ p.c.placeText }}</title>
                  <circle [attr.cx]="p.x" [attr.cy]="p.y" r="11" class="hit"></circle>
                  <circle [attr.cx]="p.x" [attr.cy]="p.y" [attr.r]="p.c.id === selected?.id ? 8 : 6" [attr.fill]="p.ghost ? 'none' : colour(p.cond)"
                    [attr.stroke]="p.ghost ? colour(p.cond) : 'var(--dd-surface)'" stroke-width="2"></circle>
                </g>
              }
            </svg>
            @if (unplacedCount) {
              <p class="muted as__unplaced">{{ unplacedCount }} not placed on the turbine: place them in Review (a photo's place on the blade, or the 3D model).</p>
            }
            @if (view.visits.length > 1) {
              <div class="as__visits" data-part="visit-slider">
                <span class="muted">As at</span>
                <input type="range" min="0" [max]="view.visits.length - 1" [value]="visitIndex" (input)="setVisit($any($event.target).valueAsNumber)"
                  [attr.aria-valuetext]="visitAt.name" aria-label="Visit">
                <b>{{ visitAt.date | date:'d MMM y' }}</b> <span class="muted">{{ visitAt.name }}</span>
              </div>
            }
          } @else if (lens === 'plant' && plant) {
            <!-- a solar plant: its layout's modules, each with a defect in the colour of its worst, as at the visit chosen -->
            <app-plant-plan class="as__plant" data-part="plant-map" [file]="plant.file" [showFootprints]="false" [quiet]="true" selectionStyle="outline"
              [marks]="plantMarks" [selection]="plantSelection" (picked)="pickModule($event.module)"></app-plant-plan>
            <p class="muted as__unplaced">{{ plantNote }}</p>
            @if (view.visits.length > 1) {
              <div class="as__visits">
                <span class="muted">As at</span>
                <input type="range" min="0" [max]="view.visits.length - 1" [value]="visitIndex" (input)="setVisit($any($event.target).valueAsNumber)"
                  [attr.aria-valuetext]="visitAt.name" aria-label="Visit">
                <b>{{ visitAt.date | date:'d MMM y' }}</b> <span class="muted">{{ visitAt.name }}</span>
              </div>
            }
          } @else if (lens === 'places') {
            <!-- other kinds of asset: the defects by place (tag, module, member), each pinned in its condition's colour -->
            <div class="as__places" data-part="places">
              @for (g of placeGroups; track g.key) {
                <div class="place" [attr.data-place]="g.key">
                  <div class="place__head"><b>{{ g.label }}</b>
                    <span class="badge sm" [style.background]="colour(g.worst)" [style.color]="ink(g.worst)">{{ label(g.worst) }}</span>
                    <span class="muted">{{ g.cases.length }}</span></div>
                  <div class="place__pins">
                    @for (c of g.cases; track c.id) {
                      <button type="button" class="ppin" [class.sel]="c.id === selected?.id" [style.background]="colour(c.condition)" (click)="pick(c)"
                        [matTooltip]="c.defectClass + ' (' + (c.severityLabel || label(c.condition)) + ')' + (c.placeText ? ': ' + c.placeText : '')" [attr.data-pin]="c.id"
                        [attr.aria-label]="c.defectClass"></button>
                    }
                  </div>
                </div>
              } @empty { <p class="muted">Nothing here with these filters.</p> }
            </div>
          } @else {
            <!-- the asset's tags placed on the model, each coloured by its worst case shown (grey: none), as on the Overview -->
            <app-model-3d class="as__3d" [asset]="asset" [canEdit]="false" [projects]="projects" [focusFinding]="selected?.latestFindingId || null"
              [markers]="markers3d" [selectedMarkerId]="selected?.tagIds?.[0] || null"
              (modelChange)="model3d = $event" (markerSelect)="fromMarker($event)"></app-model-3d>
          }
        </section>

        <!-- the chosen case's evidence -->
        <section class="as__evidence" aria-label="Evidence">
          @if (grouping) {
            <div class="rec rec--new" data-part="group-recommend">
              <b>One job for {{ groupCases.length }} defects</b>
              <ul class="grp">
                @for (c of groupCases; track c.id) {
                  <li><span class="dot" [style.background]="colour(c.condition)"></span> {{ c.defectClass }} · {{ c.severityLabel || label(c.condition) }}
                    <span class="muted">{{ c.placeText || 'not placed' }}</span>
                    @if (c.decision) { <span class="flag dec">{{ actionLabel(c.decision.action) }} · {{ statusLabel(c.decision.status).toLowerCase() }}</span> }</li>
                }
              </ul>
              <div class="rec__form">
                <label>Action <select [(ngModel)]="draft.action" data-field="rec-action">
                  @for (a of actions; track a.key) { <option [value]="a.key">{{ a.label }}</option> }</select></label>
                @if (draft.action === 'inspect') { <label>Method <input [(ngModel)]="draft.method" placeholder="e.g. UT, close-up drone" data-field="rec-method"></label> }
                <label>When <select [(ngModel)]="draft.urgency" data-field="rec-urgency">
                  @for (u of urgencies; track u.key) { <option [value]="u.key">{{ u.label }}</option> }</select></label>
                @if (draft.urgency === 'by') { <label>By <input type="date" [(ngModel)]="draft.date" data-field="rec-date"></label> }
                <label class="wide">Scope <input [(ngModel)]="draft.scope" placeholder="e.g. Blade A leading edge, 10–20 m" data-field="rec-scope"></label>
                <label class="wide">Why <textarea rows="3" [(ngModel)]="draft.reason" data-field="rec-reason"></textarea></label>
              </div>
              <button mat-flat-button color="primary" (click)="proposeGroup()" [disabled]="busy || !draft.reason.trim()" data-act="group-propose">Recommend</button>
              <button mat-button (click)="grouping = false">Cancel</button>
            </div>
          } @else if (!selected) {
            <p class="as__empty">Choose a defect to see everything known about it.</p>
          } @else {
            <header class="ev__head">
              <span class="badge" [style.background]="colour(selected.condition)" [style.color]="ink(selected.condition)">{{ selected.severityLabel || label(selected.condition) }}</span>
              <h2>{{ selected.defectClass }}</h2>
              <p class="where">{{ selected.placeText || 'Not placed' }}</p>
              <p class="muted">{{ selected.kind === 'ut' ? 'First measured' : 'First seen' }} {{ selected.firstSeen | date:'d MMM y' }} · last {{ selected.kind === 'ut' ? 'measured' : 'seen' }} {{ selected.lastSeen | date:'d MMM y' }} · {{ methodsText(selected.methods) }}</p>
            </header>

            <!-- what to do about it (functions/src/api/recommendations.ts) -->
            <div class="ev__decision" data-part="decision">
              @if (recOf(selected); as rec) {
                <div class="rec" [attr.data-rec-status]="rec.status">
                  <div class="rec__top">
                    <b>{{ actionLabel(rec.action) }}{{ rec.method ? ' (' + rec.method + ')' : '' }}</b>
                    <span class="rec__status st-{{ rec.status }}">{{ statusLabel(rec.status) }}</span>
                    @if (rec.critical) { <span class="flag warn" matTooltip="Make safe now, or at its class's highest level: decided with the second-signature permission, by someone other than its proposer">critical</span> }
                  </div>
                  <p class="muted">{{ urgencyLabel(rec.urgency) }}</p>
                  @if (rec.cases?.length > 1) {
                    <p class="muted" data-part="rec-covers">One job for {{ rec.cases.length }} defects: {{ coversText(rec) }}</p>
                  }
                  @if (rec.scope) { <p class="muted">Scope: {{ rec.scope }}</p> }
                  <p class="rec__why">{{ rec.reason }}</p>
                  <p class="muted">Proposed by {{ rec.proposedByName || 'someone' }}@if (rec.decidedByName) { · {{ rec.status === 'rejected' ? 'rejected' : 'approved' }} by {{ rec.decidedByName }}@if (rec.qualification?.name) { ({{ rec.qualification.name }}) } }</p>
                  @if (rec.external) { <p class="muted" data-part="work-order">Work order {{ rec.external.workOrder }} ({{ rec.external.system }})</p> }
                  @if (rec.outcome) {
                    <p class="rec__outcome" data-part="outcome"><mat-icon inline>task_alt</mat-icon> {{ outcomeLabel(rec.outcome.kind) }} on {{ rec.outcome.completedAt | date:'d MMM y' }}
                      @if (rec.outcome.notes) { <span class="muted"> · {{ rec.outcome.notes }}</span> }
                      <span class="muted"> · {{ rec.outcome.source === 'app' ? 'recorded by ' + (rec.outcome.byName || 'someone') : 'from the maintenance system' }}</span></p>
                  }
                  @if (recording) {
                    <div class="rec__form" data-part="record-done">
                      <label>What was done <select [(ngModel)]="done.outcome" data-field="done-outcome">
                        @for (o of outcomes; track o.key) { <option [value]="o.key">{{ o.label }}</option> }</select></label>
                      <label>On <input type="date" [(ngModel)]="done.date" data-field="done-date"></label>
                      <label class="wide">Notes <textarea rows="2" [(ngModel)]="done.notes" data-field="done-notes" placeholder="What was found and done, the work order"></textarea></label>
                      <div class="wide rec__acts">
                        <button mat-flat-button color="primary" (click)="recordDone(rec)" [disabled]="busy" data-act="done-save">Record</button>
                        <button mat-button (click)="recording = false">Cancel</button>
                      </div>
                    </div>
                  }
                  @if (!recLocked) {
                  <div class="rec__acts">
                    @if (['approved', 'sent', 'in-progress', 'deferred'].includes(rec.status) && !recording && rec.may?.edit !== false) {
                      <button mat-stroked-button color="primary" (click)="startRecording()" [disabled]="busy" data-act="rec-record">Record what was done</button>
                    }
                    @if (rec.status === 'proposed') {
                      @if (rec.may?.decide !== false) {
                        <button mat-flat-button color="primary" (click)="decide(rec, 'approve')" [disabled]="busy" data-act="rec-approve">Approve</button>
                        <button mat-stroked-button (click)="decide(rec, 'reject')" [disabled]="busy" data-act="rec-reject">Reject</button>
                      } @else {
                        <span class="muted" data-part="rec-who-decides">{{ rec.may?.whyNot || 'Someone who may approve here decides it.' }}</span>
                      }
                      @if (rec.may?.withdraw) { <button mat-button (click)="setStatus(rec, 'cancelled')" [disabled]="busy" data-act="rec-cancel">Withdraw</button> }
                    }
                    @for (n of (rec.may?.edit === false ? [] : nextOf(rec.status)); track n) {
                      <button mat-stroked-button (click)="setStatus(rec, n)" [disabled]="busy" [attr.data-act]="'rec-' + n">{{ statusVerb(n) }}</button>
                    }
                  </div>
                  }
                </div>
              } @else if (recLocked) {
                <dd-upsell feature="recommendations"></dd-upsell>
              } @else if (canPropose) {
                <div class="rec rec--new" data-part="recommend">
                  <b>What should be done?</b>
                  <div class="rec__form">
                    <label>Action <select [(ngModel)]="draft.action" data-field="rec-action">
                      @for (a of actions; track a.key) { <option [value]="a.key">{{ a.label }}</option> }</select></label>
                    @if (draft.action === 'inspect') { <label>Method <input [(ngModel)]="draft.method" placeholder="e.g. UT, close-up drone" data-field="rec-method"></label> }
                    <label>When <select [(ngModel)]="draft.urgency" data-field="rec-urgency">
                      @for (u of urgencies; track u.key) { <option [value]="u.key">{{ u.label }}</option> }</select></label>
                    @if (draft.urgency === 'by') { <label>By <input type="date" [(ngModel)]="draft.date" data-field="rec-date"></label> }
                    <label class="wide">Why <textarea rows="3" [(ngModel)]="draft.reason" data-field="rec-reason"></textarea></label>
                  </div>
                  <button mat-flat-button color="primary" (click)="propose()" [disabled]="busy || !draft.reason.trim()" data-act="rec-propose">Recommend</button>
                  <span class="muted"> Someone who may approve here decides it.</span>
                </div>
              }
            </div>

            <h3>Over the visits</h3>
            <ol class="ev__history" data-part="history">
              @for (v of view.visits; track v.projectId) {
                <li [class.none]="!at(v.projectId).length">
                  <span class="d">{{ v.date | date:'MMM y' }}</span>
                  @for (h of at(v.projectId); track h.findingId) {
                    <span class="badge sm" [style.background]="colour(h.condition)" [style.color]="ink(h.condition)">{{ h.severityLabel || label(h.condition) }}</span>
                    <span class="muted">{{ historyWord(h) }}{{ h.aiPending ? ' · AI, not accepted' : '' }}{{ h.findingId && h.reviewStatus === 'checked' ? ' · checked' : h.findingId && h.reviewStatus === 'reviewed' ? ' · reviewed' : '' }}</span>
                  } @empty { <span class="muted">not recorded</span> }
                </li>
              }
            </ol>

            @if (layersOn.has('ut') && selected?.tagIds?.length) {
              <!-- the UT at its place: its tag's CMLs and those under it, every visit (workspace/tag-thickness.component.ts) -->
              <app-tag-thickness [assetId]="assetId" [tagIds]="selected.tagIds" title="UT at this place"></app-tag-thickness>
            }

            @if (evidence) {
              @for (src of evidence.sources; track src.key) {
                @if (src.key === 'findings' && src.items.length) {
                  <h3>Pictures</h3>
                  <div class="ev__pics" data-part="pictures">
                    @for (f of src.items; track f.findingId) {
                      <figure class="pic">
                        @if (pics[f.imageId]; as im) {
                          <a [routerLink]="['/dashboard/projects', f.projectId, 'review']" [queryParams]="{ item: f.evidenceId, finding: f.findingId }" matTooltip="Open in Review">
                            <svg [attr.viewBox]="'0 0 ' + im.w + ' ' + im.h" class="pic__img">
                              <image [attr.href]="im.url" x="0" y="0" [attr.width]="im.w" [attr.height]="im.h"></image>
                              @if (outline(f.geometry); as pts) {
                                <polygon [attr.points]="pts" fill="none" [attr.stroke]="colour(f.condition)" [attr.stroke-width]="im.w / 200"></polygon>
                              }
                            </svg>
                          </a>
                        } @else { <div class="pic__wait">{{ f.imageId ? 'Loading…' : 'No picture' }}</div> }
                        <figcaption>{{ dateOf(f.projectId) | date:'MMM y' }} · {{ f.method }} · {{ f.severityLabel || label(f.condition) }}
                          @if (f.thermal?.deltaT != null) { · ΔT {{ f.thermal.deltaT | number:'1.0-1' }} K }
                          @if (f.confidence != null) { · AI {{ f.confidence * 100 | number:'1.0-0' }} % }
                          @if (f.note) { <span class="note">{{ f.note }}</span> }</figcaption>
                      </figure>
                    }
                  </div>
                }
                @if (src.key === 'pictures' && src.items.length) {
                  <h3>Other pictures of this place</h3>
                  <p class="muted" data-part="pictures-summary">{{ picturesSummary(src.items) }}</p>
                  <div class="ev__pics" data-part="place-pictures">
                    @for (p of (allPictures ? src.items : src.items.slice(0, 6)); track p.imageId) {
                      <figure class="pic" [attr.data-place-picture]="p.imageId">
                        @if (p.cropUrl && p.crop) {
                          <!-- cut from the original (full resolution), in the medium copy's pixels as its outline -->
                          <a [routerLink]="['/dashboard/projects', p.projectId, 'review']" [queryParams]="{ item: 'images_' + p.imageId }" matTooltip="Open in Review">
                            <svg [attr.viewBox]="p.crop.join(' ')" class="pic__img" data-part="crop">
                              <image [attr.href]="p.cropUrl" [attr.x]="p.crop[0]" [attr.y]="p.crop[1]" [attr.width]="p.crop[2]" [attr.height]="p.crop[3]"></image>
                              <polygon [attr.points]="pointsOf(p.outline)" fill="none" stroke="#25d0ff" [attr.stroke-width]="p.crop[2] / 120"></polygon>
                            </svg>
                          </a>
                        } @else if (pics[p.imageId]; as im) {
                          <a [routerLink]="['/dashboard/projects', p.projectId, 'review']" [queryParams]="{ item: 'images_' + p.imageId }" matTooltip="Open in Review">
                            <svg [attr.viewBox]="viewOf(p, im)" class="pic__img">
                              <image [attr.href]="im.url" x="0" y="0" [attr.width]="im.w" [attr.height]="im.h"></image>
                              @if (p.outline) {
                                <polygon [attr.points]="pointsOf(p.outline)" fill="none" stroke="#25d0ff" [attr.stroke-width]="(p.crop ? p.crop[2] : im.w) / 120"></polygon>
                              }
                            </svg>
                          </a>
                        } @else { <div class="pic__wait">Loading…</div> }
                        <figcaption>{{ p.date | date:'MMM y' }} · {{ p.camera }}{{ p.how === 'twin' ? ' · taken with the thermal picture' : p.how === 'model' ? ' · placed by the 3D model' : '' }}{{ p.withFinding ? ' · has a finding' : '' }}</figcaption>
                      </figure>
                    }
                  </div>
                  @if (src.items.length > 6) {
                    <button mat-button (click)="allPictures = !allPictures" data-act="all-pictures">{{ allPictures ? 'Fewer' : 'Show all ' + src.items.length }}</button>
                  }
                }
                @if (src.key === 'standard' && src.items.length) {
                  @for (s of src.items; track s.defectClass) {
                    <h3>What the class says</h3>
                    <div class="ev__std" data-part="standard">
                      @if (s.description) { <p>{{ s.description }}</p> }
                      @if (s.level) {
                        <p><b>{{ s.level.label }}</b>@if (s.level.description) { : {{ s.level.description }} }</p>
                        @if (s.level.action) { <p class="action"><mat-icon inline>build</mat-icon> {{ s.level.action }}</p> }
                      }
                      @if (s.reference || s.standards.length) { <p class="muted">From {{ s.reference || s.standards.join(', ') }}</p> }
                    </div>
                  }
                }
                @if (src.key === 'events' && src.items.length) {
                  <h3>Since it was first seen</h3>
                  <ul class="ev__list" data-part="events">
                    @for (e of src.items; track e.id) { <li><b>{{ e.date | date:'d MMM y' }}</b> {{ e.type }}: {{ e.title }}@if (e.note) { <span class="muted"> · {{ e.note }}</span> }</li> }
                  </ul>
                }
                @if (src.key === 'alerts' && src.items.length) {
                  <h3>Growth alerts</h3>
                  <ul class="ev__list" data-part="alerts">
                    @for (a of src.items; track a.id) { <li>{{ a.reason || a.label }} <span class="muted">({{ a.status }})</span></li> }
                  </ul>
                }
              }
            } @else { <p class="muted">Loading the evidence…</p> }
          }
        </section>
      }
    </div>
  `,
  styles: [`
    .as { display: grid; grid-template-columns: minmax(260px, 320px) minmax(380px, 1fr) minmax(320px, 420px); gap: 12px; padding: 12px; min-height: calc(100vh - 220px); }
    @media (max-width: 1100px) { .as { grid-template-columns: 1fr; } }
    section { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 8px; padding: 10px; min-width: 0; }
    .as__empty { grid-column: 1 / -1; color: var(--dd-ink-2); padding: 24px; }
    .as__chips, .as__parts { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
    .chip, .part { border: 1px solid var(--dd-line-strong); background: var(--dd-surface); color: var(--dd-ink-1); border-radius: 12px; padding: 2px 9px; font-size: 0.78rem; cursor: pointer; }
    .chip.on, .part.on { background: var(--dd-primary-soft); border-color: var(--dd-primary); color: var(--dd-primary-hover); font-weight: 600; }
    .chip .n { color: var(--dd-ink-2); margin-left: 2px; }
    .as__list { list-style: none; margin: 0; padding: 0; max-height: calc(100vh - 330px); overflow: auto; }
    .as__row { display: flex; align-items: flex-start; gap: 2px; } .tick { margin: 10px 2px 0 4px; flex: none; cursor: pointer; }
    .as__chosen button { white-space: nowrap; }
    .as__chosen { position: sticky; bottom: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 4px; background: var(--dd-surface); border-top: 1px solid var(--dd-line-strong); font-size: 0.84rem; }
    .grp { list-style: none; padding: 0; margin: 6px 0; font-size: 0.82rem; } .grp li { display: flex; align-items: center; gap: 6px; padding: 2px 0; flex-wrap: wrap; }
    .case { display: flex; gap: 8px; width: 100%; text-align: left; border: 0; border-bottom: 1px solid var(--dd-line); background: none; padding: 8px 4px; cursor: pointer; color: var(--dd-ink-1); }
    .case:hover { background: var(--dd-raised); } .case.sel { background: var(--dd-primary-soft); }
    .dot { width: 10px; height: 10px; border-radius: 50%; margin-top: 5px; flex: none; }
    .case__main { display: flex; flex-direction: column; gap: 2px; font-size: 0.84rem; min-width: 0; }
    .lvl, .where { color: var(--dd-ink-2); } .where { font-size: 0.78rem; }
    .flags { display: flex; flex-wrap: wrap; gap: 3px; }
    .flag { font-size: 0.7rem; border-radius: 8px; padding: 0 6px; background: var(--dd-raised); color: var(--dd-ink-2); }
    .flag.warn { background: #fdeaea; color: #b02a2a; font-weight: 600; } .flag.dashed { border: 1px dashed var(--dd-line-strong); background: none; }
    .as__none { color: var(--dd-ink-2); padding: 10px 4px; font-size: 0.84rem; }
    .as__lens { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; font-size: 0.8rem; }
    .as__lens button { border: 0; background: none; padding: 4px 8px; border-bottom: 2px solid transparent; cursor: pointer; color: var(--dd-ink-2); }
    .as__lens button.on { border-bottom-color: var(--dd-primary); color: var(--dd-ink-1); font-weight: 600; }
    .spacer { flex: 1; } .muted { color: var(--dd-ink-2); font-size: 0.78rem; }
    .as__map { width: 100%; height: auto; display: block; }
    .as__map .body { fill: var(--dd-raised); stroke: var(--dd-line-strong); }
    .as__map .lbl { font-size: 12px; fill: var(--dd-ink-1); font-weight: 600; } .as__map .tickl { font-size: 10px; fill: var(--dd-ink-2); }
    .as__map .tick { stroke: var(--dd-line-strong); }
    .pin { cursor: pointer; } .pin .hit { fill: transparent; } .pin.sel circle:last-child { stroke: var(--dd-ink-1); stroke-width: 2.5; }
    .as__unplaced { margin: 4px 0 0; }
    .as__visits { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 0.84rem; } .as__visits input { flex: 1; }
    .as__3d { display: block; height: 520px; }
    .as__plant { display: block; height: 520px; }
    .as__places { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 8px; }
    .place { border: 1px solid var(--dd-line); border-radius: 6px; padding: 8px; background: var(--dd-raised); }
    .place__head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 0.84rem; margin-bottom: 6px; }
    .place__pins { display: flex; flex-wrap: wrap; gap: 5px; }
    .ppin { width: 16px; height: 16px; border-radius: 50%; border: 2px solid var(--dd-surface); cursor: pointer; padding: 0; }
    .ppin.sel { outline: 2.5px solid var(--dd-ink-1); }
    .as__evidence { max-height: calc(100vh - 220px); overflow: auto; }
    .ev__head h2 { margin: 4px 0 2px; font-size: 1.1rem; } .ev__head p { margin: 0 0 2px; }
    .badge { display: inline-block; border-radius: 10px; padding: 1px 9px; font-size: 0.76rem; font-weight: 600; } .badge.sm { font-size: 0.7rem; padding: 0 7px; }
    h3 { font-size: 0.86rem; margin: 14px 0 6px; }
    .ev__history { list-style: none; padding: 0; margin: 0; } .ev__history li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 3px 0; font-size: 0.82rem; }
    .ev__history li.none { opacity: 0.6; } .ev__history .d { width: 64px; color: var(--dd-ink-2); }
    .ev__pics { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; }
    .pic { margin: 0; } .pic__img { width: 100%; height: auto; display: block; border-radius: 4px; background: #222; }
    .pic__wait { height: 100px; display: grid; place-items: center; background: var(--dd-raised); color: var(--dd-ink-2); font-size: 0.78rem; border-radius: 4px; }
    figcaption { font-size: 0.74rem; color: var(--dd-ink-2); margin-top: 3px; } .note { display: block; color: var(--dd-ink-1); }
    .ev__std p { margin: 0 0 4px; font-size: 0.84rem; } .ev__std .action { color: var(--dd-ink-1); font-weight: 600; }
    .ev__list { padding-left: 16px; margin: 0; font-size: 0.82rem; }
    .ev__decision { margin-top: 10px; }
    .rec { border: 1px solid var(--dd-line-strong); border-radius: 8px; padding: 10px; background: var(--dd-raised); }
    .rec__top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .rec__status { font-size: 0.72rem; border-radius: 8px; padding: 1px 8px; background: var(--dd-surface); border: 1px solid var(--dd-line-strong); }
    .rec__status.st-approved, .rec__status.st-sent, .rec__status.st-in-progress { background: var(--dd-primary-soft); color: var(--dd-primary-hover); border-color: transparent; }
    .rec__status.st-done { background: var(--dd-ok-soft); color: var(--dd-ok); border-color: transparent; }
    .rec p { margin: 4px 0; font-size: 0.84rem; } .rec__why { white-space: pre-wrap; }
    .rec__acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .rec__form { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 8px 0; font-size: 0.8rem; }
    .rec__form label { display: flex; flex-direction: column; gap: 2px; color: var(--dd-ink-2); } .rec__form .wide { grid-column: 1 / -1; }
    .rec__form select, .rec__form input, .rec__form textarea { font: inherit; padding: 4px 6px; border: 1px solid var(--dd-line-strong); border-radius: 4px; background: var(--dd-surface); color: var(--dd-ink-1); }
    .flag.dec { background: var(--dd-primary-soft); color: var(--dd-primary-hover); }
    .rec__outcome { color: var(--dd-ok); font-weight: 600; }
  `],
})
export class AssessComponent implements OnInit, OnDestroy {
  view: AssessView | null = null;
  error = '';
  selected: AssessCase | null = null;
  evidence: { sources: { key: string, title: string, items: any[] }[] } | null = null;
  pics: Record<string, { url: string, w: number, h: number }> = {};
  filter: Filter = 'all';
  part = 'all';
  lens: 'map' | 'plant' | 'places' | '3d' = 'map';
  visitIndex = 0;
  asset: any = null;
  private assetSub: any = null;
  projects: any[] = [];
  models3d = false;
  readonly blades = BLADES;
  readonly filters: { key: Filter, label: string, hint: string }[] = [
    { key: 'all', label: 'All', hint: 'Every defect, most urgent first' },
    { key: 'worse', label: 'Getting worse', hint: 'Worse than at the visit before' },
    { key: 'new', label: 'New', hint: 'First seen at the last visit' },
    { key: 'severe', label: 'Severe', hint: 'Severe now' },
    { key: 'review', label: 'Needs review', hint: 'Not reviewed yet, or only an AI\'s proposal' },
    { key: 'undecided', label: 'No decision yet', hint: 'Nothing recommended about it yet' },
    { key: 'back', label: 'Came back', hint: 'Seen again after its recorded repair' },
    { key: 'gone', label: 'Not seen last visit', hint: 'Seen before but not at the last visit: repaired, or out of view?' },
    { key: 'unplaced', label: 'Not placed', hint: 'Not placed on the asset yet' },
  ];
  readonly parts = [{ key: 'all', label: 'Whole turbine' }, ...BLADES.map(b => ({ key: `blade-${b.toLowerCase()}`, label: `Blade ${b}` })),
                    { key: 'tower', label: 'Tower' }, { key: 'nacelle', label: 'Nacelle' }, { key: 'none', label: 'Not placed' }];
  assetId = '';
  private destroy$ = new Subject<void>();
  /** The asset's tags, and the 3D model shown: its tags' markers (built when either, or the cases shown, change). */
  tags: any[] = [];
  model3d: any = null;
  private markerMemo = { key: '', markers: [] as any[] };
  get markers3d(): any[] {
    if (!this.model3d) { return []; }
    const shown = this.shown;
    const key = `${this.model3d.id}|${this.tags.length}|${shown.map(c => c.id + c.condition).join(',')}`;
    if (key === this.markerMemo.key) { return this.markerMemo.markers; }
    const RANK: Record<string, number> = { severe: 3, moderate: 2, minor: 1, none: 0 };
    const markers = this.tags.map(t => ({ t, p: (t.placements || []).find((p: any) => p.refType === 'model' && p.refId === this.model3d.id && p.point3d) }))
      .filter(x => x.p).map(x => {
        const at = shown.filter(c => (c.tagIds || []).includes(x.t.id));
        const worst = at.slice().sort((a, b) => (RANK[b.condition] ?? 0) - (RANK[a.condition] ?? 0))[0];
        return { id: x.t.id, name: x.t.name, position: x.p.point3d, colour: worst ? this.colour(worst.condition) : '#9aa3a6',
                 title: `${x.t.name}: ${at.length ? at.map(c => c.defectClass).join(', ') : 'no case here'}`, polygon: (x.p.polygon3d || []).map((q: any) => q.xyz) };
      });
    this.markerMemo = { key, markers };
    return markers;
  }

  constructor(private route: ActivatedRoute, private backend: BackendService, private ui: UiService, private cd: ChangeDetectorRef, private toastr: ToastrService) { }

  ngOnInit(): void {
    this.route.parent!.paramMap.pipe(takeUntil(this.destroy$)).subscribe(p => {
      this.assetId = p.get('assetId') || '';
      this.asset = this.ui.allAssets.find((a: any) => a.id === this.assetId) || null;
      this.projects = (this.ui.allProjects || []).filter((x: any) => x.assetId === this.assetId);
      const aid = this.assetId;
      this.backend.getAssetTags(aid).pipe(take(1)).subscribe((t: any) => { if (this.assetId === aid) { this.tags = t || []; this.cd.markForCheck(); } });
      this.load();
      // opened straight from a link: the asset (its 3D models) once the app's assets have arrived
      this.assetSub?.unsubscribe();
      this.assetSub = this.ui.changeAssetOrProjectData$.pipe(takeUntil(this.destroy$)).subscribe(() => {
        const a = this.ui.allAssets.find((x: any) => x.id === this.assetId);
        if (a && a !== this.asset) { this.asset = a; this.projects = (this.ui.allProjects || []).filter((x: any) => x.assetId === this.assetId); this.cd.markForCheck(); }
      });
      // a solar plant's layout (its modules), when it has one: the plant map
      this.plantSub?.unsubscribe();
      this.plant = null;
      this.plantSub = plantIndex$(this.backend as any, this.assetId).pipe(takeUntil(this.destroy$)).subscribe(ix => {
        this.plant = ix;
        if (ix && this.view && this.view.kind !== 'wind' && this.lens === 'places') { this.lens = 'plant'; }
        this.cd.markForCheck();
      });
    });
  }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  // ---------- a solar plant's map (models/plant-tags.ts: the layout's modules)
  plant: PlantTagIndex | null = null;
  private plantSub: Subscription | null = null;
  /** The layout's module of a case (its finding's module, as the server says it: assess.ts moduleAt), or -1. */
  private moduleOf(c: AssessCase): number {
    const at = (c.place as any)?.moduleAt;
    return this.plant && at ? this.plant.moduleOfFinding({ module: { ...at, layoutId: at.layoutId || this.plant.layout.id } }) : -1;
  }
  /** Each module with a case shown, in the colour of its worst as at the visit chosen. */
  get plantMarks(): Map<number, string> {
    const out = new Map<number, string>(), worst = new Map<number, string>();
    if (!this.plant || !this.view) { return out; }
    const date = this.visitAt?.date || '9999';
    for (const c of this.shown) {
      const i = this.moduleOf(c);
      if (i < 0) { continue; }
      const upTo = c.history.filter(h => h.date <= date);
      if (!upTo.length) { continue; }
      const cond = upTo.filter(h => h.date === upTo[upTo.length - 1].date).reduce((a, b) => (this.rank(b.condition) > this.rank(a.condition) ? b : a)).condition;
      if (!worst.has(i) || this.rank(cond) > this.rank(worst.get(i)!)) { worst.set(i, cond); }
    }
    worst.forEach((cond, i) => out.set(i, this.colour(cond)));
    return out;
  }
  get plantSelection(): number[] { const i = this.selected ? this.moduleOf(this.selected) : -1; return i >= 0 ? [i] : []; }
  get plantNote(): string {
    const placed = this.shown.filter(c => this.moduleOf(c) >= 0).length, off = this.shown.length - placed;
    return `${placed} on the plant's modules${off ? `; ${off} not on a module (see By place)` : ''}. Click a module for its most urgent defect.`;
  }
  /** A module clicked: its most urgent defect (the next one when clicked again). */
  pickModule(i: number): void {
    const here = this.shown.filter(c => this.moduleOf(c) === i);
    if (!here.length) { return; }
    const at = here.findIndex(c => c.id === this.selected?.id);
    this.pick(here[(at + 1) % here.length]);
    this.cd.markForCheck();
  }

  /** The part buttons: a wind turbine's blades, tower and nacelle; other assets' places (tags, modules, members). */
  get partButtons(): { key: string, label: string }[] {
    if (!this.view || this.view.kind === 'wind') { return this.parts; }
    // a plant's modules grouped by their first name (e.g. "PDT 2"): one button per station, not per module
    const out: { key: string, label: string }[] = [], seen = new Set<string>();
    for (const p of this.view.places) {
      const g = this.moduleGroup(p.key, p.label);
      const b = g ? { key: `mgroup:${g}`, label: g } : { key: p.key, label: p.label };
      if (!seen.has(b.key)) { seen.add(b.key); out.push(b); }
    }
    return [{ key: 'all', label: 'Everywhere' }, ...out];
  }
  /** A module place's group: its label's first part ("Module PDT 2 · N30" → "PDT 2"), or null. */
  private moduleGroup(key: string | null, label: string): string | null {
    if (!key?.startsWith('module:')) { return null; }
    const name = label.replace(/^Module /, '');
    return name.includes(' · ') ? name.split(' · ')[0] : 'Modules';
  }
  /** The cases shown, by place, each place with its worst condition (the "by place" view). */
  get placeGroups(): { key: string, label: string, worst: string, cases: AssessCase[] }[] {
    if (!this.view) { return []; }
    const out = new Map<string, { key: string, label: string, worst: string, cases: AssessCase[] }>();
    for (const c of this.shown) {
      const mg = this.moduleGroup(c.component, c.placeText);
      const key = mg ? `mgroup:${mg}` : c.component || 'none';
      const g = out.get(key) || { key, label: mg || this.view.places.find(p => p.key === key)?.label || 'Not placed', worst: 'none', cases: [] as AssessCase[] };
      g.cases.push(c);
      if (this.rank(c.condition) > this.rank(g.worst)) { g.worst = c.condition; }
      out.set(key, g);
    }
    return [...out.values()].sort((a, b) => (a.key === 'none' ? 1 : b.key === 'none' ? -1 : this.rank(b.worst) - this.rank(a.worst) || a.label.localeCompare(b.label)));
  }

  load(): void {
    this.loadRecs();
    this.backend.platformApi.defects.assess(this.assetId).then(v => {
      this.view = v;
      this.visitIndex = Math.max(0, v.visits.length - 1);
      this.models3d = !!v.sizes.modelId || v.hasModel;
      this.lens = v.kind === 'wind' ? 'map' : this.plant ? 'plant' : 'places';
      const first = v.cases[0] || null;
      if (first && !this.selected) { this.pick(first); }
      this.cd.markForCheck();
    }).catch(e => { this.error = e?.message || 'Could not read the defects'; this.cd.markForCheck(); });
  }

  // ---------- the list
  private matches(c: AssessCase, f: Filter): boolean {
    switch (f) {
      case 'worse': return c.flags.worse;
      case 'new': return c.flags.new;
      case 'severe': return c.condition === 'severe';
      case 'review': return c.flags.unreviewed || c.flags.aiOnly;
      case 'undecided': return c.flags.undecided && !c.flags.notSeenLast;
      case 'back': return c.flags.cameBack;
      case 'gone': return c.flags.notSeenLast;
      case 'unplaced': return c.flags.notPlaced || !c.placeText;
      default: return true;
    }
  }
  private inPart(c: AssessCase): boolean {
    if (this.part === 'all') { return true; }
    if (this.part === 'none') { return !c.component; }
    if (this.part.startsWith('mgroup:')) { return this.moduleGroup(c.component, c.placeText) === this.part.slice(7); }
    return c.component === this.part;
  }
  /** The kinds of case shown (shared/data-layers.component.ts): defects from findings, and UT (thinning CMLs). */
  readonly layerDefs = [{ key: 'defects', label: 'Defects' }, { key: 'ut', label: 'Thickness (UT, PEC)' }];
  layersOn = new Set<string>(['defects', 'ut']);
  /** A history entry's method: a reading (no finding) by its kind, else the finding's method ("PAUT", "visual"). */
  historyWord(h: any): string {
    if (!h.findingId && ['ut', 'paut', 'pec'].includes(h.method)) { return h.method === 'pec' ? 'PEC reading (screening)' : `${h.method.toUpperCase()} reading`; }
    return ['ut', 'paut', 'pec'].includes(h.method) ? h.method.toUpperCase() : h.method;
  }
  methodsText(ms: string[]): string { return (ms || []).map(m => ['ut', 'paut', 'pec'].includes(m) ? m.toUpperCase() : m).join(' and '); }
  private layerOk(c: any): boolean { return c.kind === 'ut' ? this.layersOn.has('ut') : this.layersOn.has('defects'); }
  count(f: Filter): number { return (this.view?.cases || []).filter(c => this.layerOk(c) && this.inPart(c) && this.matches(c, f)).length; }
  get shown(): AssessCase[] { return (this.view?.cases || []).filter(c => this.layerOk(c) && this.inPart(c) && this.matches(c, this.filter)); }
  setFilter(f: Filter): void { this.filter = f; }

  pick(c: AssessCase): void {
    if (this.selected?.id === c.id) { return; }
    this.selected = c;
    this.evidence = null;
    this.recording = false;
    this.grouping = false;
    this.allPictures = false;
    this.reloadEvidence(c, 0);
  }
  /** A case's evidence read (again: crops made meanwhile); the draft only the first time. */
  private reloadEvidence(c: AssessCase, tries: number): void {
    this.backend.platformApi.defects.assessCase(this.assetId, c.id).then(e => {
      if (this.selected?.id !== c.id) { return; }
      const first = !this.evidence;
      this.evidence = e;
      if (first) { this.draftFor(c, (e.sources.find(x => x.key === 'standard')?.items || [])[0]); }
      (e.sources.find(s => s.key === 'findings')?.items || []).forEach((f: any) => this.loadPic(f.imageId));
      (e.sources.find(s => s.key === 'pictures')?.items || []).filter((p: any) => !p.cropUrl).slice(0, 60).forEach((p: any) => this.loadPic(p.imageId));
      // crops being cut from the originals (assess-pictures.ts): asked again in a moment
      if ((e.case as any)?.cropsMaking && tries < 4) { setTimeout(() => { if (this.selected?.id === c.id) { this.reloadEvidence(c, tries + 1); } }, 5000); }
      this.cd.markForCheck();
    }).catch(() => { this.evidence = { sources: [] }; this.cd.markForCheck(); });
  }
  fromMarker(id: string): void {
    // a tag: its worst case shown
    if (!String(id || '').startsWith('finding:')) {
      const at = this.shown.filter(c => (c.tagIds || []).includes(id)).sort((a, b) => b.rank - a.rank)[0];
      if (at) { this.pick(at); this.cd.markForCheck(); }
      return;
    }
    const fid = String(id || '').replace(/^finding:/, '');
    const c = this.view?.cases.find(x => x.history.some(h => h.findingId === fid));
    if (c) { this.pick(c); this.cd.markForCheck(); }
  }

  /** A picture's medium copy (its outlines are in its pixels), by its signed link. */
  private loadPic(imageId: string | null): void {
    if (!imageId || this.pics[imageId]) { return; }
    this.backend.watchRecord$('images', imageId).pipe(take(1)).subscribe((r: any) => {
      if (!r?.mediumFileUrl) { return; }
      this.pics = { ...this.pics, [imageId]: { url: r.mediumFileUrl, w: Number(r.mediumFileSize?.width) || 1280, h: Number(r.mediumFileSize?.height) || 854 } };
      this.cd.markForCheck();
    });
  }
  /** Other pictures of this place (assess-pictures.ts): how many, by camera and visit. */
  allPictures = false;
  picturesSummary(items: any[]): string {
    const vis = items.filter(p => p.camera !== 'thermal').length, th = items.length - vis, marked = items.filter(p => p.withFinding).length;
    const visits = new Set(items.map(p => p.date)).size;
    const parts = [vis ? `${vis} visual` : '', th ? `${th} thermal` : ''].filter(Boolean).join(' and ');
    return `${parts} picture${items.length === 1 ? '' : 's'} of this place, from ${visits} visit${visits === 1 ? '' : 's'}; ${marked ? `${marked} with a finding` : 'none with a finding'}. Each is cropped to the place, outlined in blue.`;
  }
  viewOf(p: any, im: { w: number, h: number }): string {
    if (!p.crop) { return `0 0 ${im.w} ${im.h}`; }
    // the crop is in the medium copy's pixels as the server had them; scaled to the copy loaded
    const k = p.width ? im.w / p.width : 1;
    return p.crop.map((v: number) => v * k).join(' ');
  }
  pointsOf(poly: number[]): string { const out: string[] = []; for (let i = 0; i + 1 < poly.length; i += 2) { out.push(`${poly[i]},${poly[i + 1]}`); } return out.join(' '); }

  outline(g: any): string | null {
    const p: number[] = (g?.points || []).map(Number);
    if (p.length < 6) { return null; }
    const out: string[] = [];
    for (let i = 0; i + 1 < p.length; i += 2) { out.push(`${p[i]},${p[i + 1]}`); }
    return out.join(' ');
  }

  // ---------- the turbine map
  get visitAt() { return this.view!.visits[this.visitIndex]; }
  setVisit(i: number): void { this.visitIndex = i; }
  bladeY(i: number): number { return 120 + i * 100; }
  bladeX(d: number): number { return 190 + (d / Math.max(1, this.view!.sizes.bladeLength)) * 460; }
  bladePath(i: number): string {
    const y = this.bladeY(i), x0 = 190, x1 = 650;
    return `M${x0},${y - 12} C${x0 + 60},${y - 22} ${x0 + 140},${y - 20} ${x1},${y - 3} L${x1},${y + 3} C${x0 + 140},${y + 18} ${x0 + 60},${y + 16} ${x0},${y + 12} Z`;
  }
  towerY(h: number): number { return 370 - (h / Math.max(1, this.view!.sizes.towerHeight)) * 300; }
  get bladeTicks(): number[] { return this.ticks(this.view!.sizes.bladeLength); }
  get towerTicks(): number[] { return this.ticks(this.view!.sizes.towerHeight); }
  private ticks(len: number): number[] {
    const step = len > 60 ? 20 : 10, out: number[] = [];
    for (let t = 0; t <= len; t += step) { out.push(t); }
    return out;
  }
  /** Each placed case, as at the visit chosen: its condition then (hollow when not recorded at that visit). */
  get pins(): { c: AssessCase, x: number, y: number, cond: string, ghost: boolean }[] {
    if (!this.view) { return []; }
    const date = this.visitAt?.date || '9999';
    const out: { c: AssessCase, x: number, y: number, cond: string, ghost: boolean }[] = [];
    for (const c of this.shown) {
      const upTo = c.history.filter(h => h.date <= date);
      if (!upTo.length) { continue; }
      const then = upTo.filter(h => h.date === upTo[upTo.length - 1].date).reduce((a, b) => (this.rank(b.condition) > this.rank(a.condition) ? b : a));
      const ghost = then.date !== date;
      const pl = c.place || {};
      let x: number | null = null, y: number | null = null;
      if (pl['blade'] && BLADES.includes(String(pl['blade'])) && pl['distanceFromRoot'] !== undefined) {
        const i = BLADES.indexOf(String(pl['blade']));
        const side = String(pl['bladeSide'] || '');
        x = this.bladeX(Number(pl['distanceFromRoot']));
        y = this.bladeY(i) + (side === 'Leading edge' ? -9 : side === 'Trailing edge' ? 9 : side === 'Suction side' ? -3 : side === 'Pressure side' ? 3 : 0);
      } else if (pl['towerHeight'] !== undefined) {
        x = 53; y = this.towerY(Number(pl['towerHeight']));
      } else if (pl['nacelleLocation']) {
        x = 40 + (out.filter(p => p.y === 44).length * 14) % 90; y = 44;
      }
      if (x === null || y === null) { continue; }
      out.push({ c, x, y, cond: then.condition, ghost });
    }
    return out;
  }
  get unplacedCount(): number { return this.shown.filter(c => !c.placeText).length; }

  // ---------- recommendations
  recs: any[] = [];
  busy = false;
  canPropose = true;
  /** Recommendations need Professional (functions/src/features.ts): made before, they stay readable. */
  recLocked = false;
  draft = { action: 'monitor', method: '', urgency: 'next-inspection', date: '', reason: '', scope: '' };
  readonly actions = [
    { key: 'none', label: 'No action (record only)' }, { key: 'monitor', label: 'Monitor' }, { key: 'repair', label: 'Repair' },
    { key: 'replace', label: 'Replace' }, { key: 'inspect', label: 'Inspect further' }, { key: 'assess', label: 'Engineering assessment' },
    { key: 'make-safe', label: 'Make safe now' }];
  readonly urgencies = [{ key: 'immediate', label: 'Immediately' }, { key: 'by', label: 'By a date' },
                        { key: 'next-outage', label: 'At the next planned maintenance' }, { key: 'next-inspection', label: 'By the next inspection' }];
  actionLabel(a: string): string { return this.actions.find(x => x.key === a)?.label || a; }
  urgencyLabel(u: any): string { return u?.kind === 'by' ? `By ${u.date}` : this.urgencies.find(x => x.key === u?.kind)?.label || ''; }
  statusLabel(st: string): string {
    return ({ proposed: 'Proposed', approved: 'Approved', rejected: 'Rejected', sent: 'Sent to maintenance', 'in-progress': 'In progress', done: 'Done',
              deferred: 'Deferred', cancelled: 'Withdrawn' } as any)[st] || st;
  }
  statusVerb(st: string): string {
    return ({ sent: 'Sent to maintenance', 'in-progress': 'Work started', done: 'Done', deferred: 'Defer', approved: 'Back to approved' } as any)[st] || st;
  }
  nextOf(st: string): string[] { return ({ approved: ['sent', 'in-progress', 'deferred'], sent: ['in-progress', 'deferred'], 'in-progress': ['deferred'], deferred: ['approved'] } as any)[st] || []; }
  /** What maintenance did (functions/src/api/maintenance.ts): recorded here, or sent by the maintenance system. */
  recording = false;
  done = { outcome: 'repaired', date: '', notes: '' };
  readonly outcomes = [{ key: 'repaired', label: 'Repaired' }, { key: 'replaced', label: 'Replaced' }, { key: 'no-defect-found', label: 'No defect found on site' },
                       { key: 'worse-than-reported', label: 'Worse than reported' }, { key: 'other', label: 'Something else' }];
  outcomeLabel(k: string): string { return this.outcomes.find(o => o.key === k)?.label || (k === 'deferred' ? 'Deferred' : k); }
  startRecording(): void { this.done = { outcome: 'repaired', date: new Date().toISOString().slice(0, 10), notes: '' }; this.recording = true; }
  recordDone(rec: any): void {
    this.busy = true;
    this.backend.platformApi.defects.maintenanceUpdate({ workRequestId: rec.id, outcome: this.done.outcome, status: 'done', completedAt: this.done.date || undefined, notes: this.done.notes })
      .then(() => { this.recording = false; this.refresh(this.selected?.id || ''); })
      .catch(e => this.toast(e)).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  recOf(c: AssessCase): any { return c.decision ? this.recs.find(r => r.id === c.decision!.id) || null : null; }
  private loadRecs(): void {
    this.backend.platformApi.defects.recommendations(this.assetId).then((r: any) => {
      this.recs = r.recommendations || [];
      if (typeof r.mayPropose === 'boolean') { this.canPropose = r.mayPropose; }
      this.recLocked = r.locked === true;
      this.cd.markForCheck();
    }).catch(() => null);
  }
  /** A first draft from what the class's level says (the profile's action), and how bad it is. */
  private draftFor(c: AssessCase, std: any): void {
    const said = String(std?.level?.action || '').trim();
    const t = said.toLowerCase();
    const action = /make safe|immediate|shut|stop/.test(t) ? 'make-safe' : /replac/.test(t) ? 'replace' : /repair/.test(t) ? 'repair'
      : /monitor|watch|routine/.test(t) ? 'monitor' : /no action|record/.test(t) ? 'none' : /inspect|measure|ut\b/.test(t) ? 'inspect'
      : /assess|engineer/.test(t) ? 'assess' : c.condition === 'severe' ? 'repair' : c.condition === 'moderate' ? 'monitor' : 'none';
    const urgency = action === 'make-safe' ? 'immediate' : /next planned maintenance|next outage/.test(t) || action === 'repair' || action === 'replace' ? 'next-outage' : 'next-inspection';
    this.draft = { action, method: '', urgency, date: '', reason: said ? `${said}${std?.reference ? ` (${std.reference})` : ''}` : '', scope: '' };
  }
  /** Several defects chosen for one job (one recommendation covering them all). */
  chosen = new Set<string>();
  grouping = false;
  toggleChosen(id: string): void { const n = new Set(this.chosen); if (n.has(id)) { n.delete(id); } else { n.add(id); } this.chosen = n; if (n.size < 2) { this.grouping = false; } }
  clearChosen(): void { this.chosen = new Set(); this.grouping = false; }
  get groupCases(): AssessCase[] { return (this.view?.cases || []).filter(c => this.chosen.has(c.id)); }
  startGroup(): void {
    const worst = this.groupCases.reduce((a, b) => (this.rank(b.condition) > this.rank(a.condition) ? b : a));
    this.draftFor(worst, null);
    this.grouping = true;
  }
  proposeGroup(): void {
    const d = this.draft, ids = this.groupCases.map(c => c.id);
    this.busy = true;
    this.backend.platformApi.defects.recommend(this.assetId, { caseIds: ids, action: d.action, method: d.action === 'inspect' ? d.method || null : null,
                                                              urgency: { kind: d.urgency, date: d.urgency === 'by' ? d.date : null }, reason: d.reason, scope: d.scope || '' })
      .then(() => { this.grouping = false; this.chosen = new Set(); this.selected = null; this.refresh(ids[0]); })
      .catch(e => this.toast(e)).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  coversText(rec: any): string { return (rec.cases || []).map((c: any) => [c.defectClass, c.placeText].filter(Boolean).join(' at ')).join('; '); }
  propose(): void {
    if (!this.selected) { return; }
    const d = this.draft, c = this.selected;
    this.busy = true;
    this.backend.platformApi.defects.recommend(this.assetId, { caseIds: [c.id], action: d.action, method: d.action === 'inspect' ? d.method || null : null,
                                                              urgency: { kind: d.urgency, date: d.urgency === 'by' ? d.date : null }, reason: d.reason })
      .then(() => this.refresh(c.id)).catch(e => this.toast(e)).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  decide(rec: any, decision: 'approve' | 'reject'): void {
    const note = decision === 'reject' ? (prompt('Why is it rejected? (optional)') || '') : '';
    this.busy = true;
    this.backend.platformApi.defects.decideRecommendation(rec.id, decision, note).then(() => this.refresh(this.selected?.id || ''))
      .catch(e => this.toast(e)).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  setStatus(rec: any, status: string): void {
    let note = '';
    if (status === 'deferred') { note = prompt('Why is it deferred?') || ''; if (!note.trim()) { return; } }
    this.busy = true;
    this.backend.platformApi.defects.recommendationStatus(rec.id, status, note).then(() => this.refresh(this.selected?.id || ''))
      .catch(e => this.toast(e)).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  private toast(e: any): void { this.toastr.error('', e?.message || 'Could not do that'); }
  /** The cases and recommendations read again, the same case kept chosen. */
  private refresh(caseId: string): void {
    this.loadRecs();
    this.backend.platformApi.defects.assess(this.assetId).then(v => {
      this.view = v;
      const c = v.cases.find(x => x.id === caseId);
      // the same case kept (its evidence as it was); another one opened with its evidence
      if (c && this.selected?.id === c.id) { this.selected = c; } else if (c) { this.selected = null; this.pick(c); }
      this.cd.markForCheck();
    }).catch(() => null);
  }

  // ---------- the evidence
  at(projectId: string) { return (this.selected?.history || []).filter(h => h.projectId === projectId); }
  dateOf(projectId: string): string { return this.view?.visits.find(v => v.projectId === projectId)?.date || ''; }
  private rank(c: string): number { return (CONDITIONS as any)[c]?.rank ?? 0; }
  colour(c: string): string { return ((CONDITIONS as any)[c] || CONDITIONS.unknown).colour; }
  ink(c: string): string { return inkOn(this.colour(c)); }
  label(c: string): string { return ((CONDITIONS as any)[c] || CONDITIONS.unknown).label; }
}
