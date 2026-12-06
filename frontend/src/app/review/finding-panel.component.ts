import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, ChangeDetectionStrategy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { ImageScale, measure, measureText, scaleNote } from './geometry';
import { ReviewService, ReviewStatus } from './review.service';

/**
 * One finding in the review workspace: its class and severity (from the inspection's classes), note, review status,
 * AI decision, tags and measurements. Changes save as they are made.
 */
@Component({
    selector: 'app-finding-panel',
    template: `
    @if (finding) {
      <div class="fp">
        <div class="fp__head">
          <button mat-icon-button (click)="back.emit()" aria-label="Back to the image" title="Back to the image"><mat-icon>arrow_back</mat-icon></button>
          <h2>{{ org.terms.finding.singular }}</h2>
          <span class="spacer"></span>
          @if (canEdit) {
            <button mat-icon-button (click)="remove()" aria-label="Delete finding" title="Delete (Del)"><mat-icon>delete_outline</mat-icon></button>
          }
        </div>
        @if (finding.module; as m) {
          <div class="fp__module">
            @if (!m.outside) {
              <mat-icon>grid_view</mat-icon>
              <span><b>{{ m.id }}</b><span class="muted">{{ m.count > 1 ? ' and ' + (m.count - 1) + ' more' : '' }}{{ m.placement && m.placement !== 'high' ? ' · probably (the image was placed ' + (m.placement === 'low' ? 'roughly' : 'less surely') + ')' : '' }}</span><br>
              <span class="muted">{{ [m.station ? 'Station ' + m.station : null, m.row ? 'row ' + m.row : null, m.string ? 'string ' + m.string : null].filter(truthy).join(' · ') }}</span><br>
              <a class="mlink" [routerLink]="['../plant-map']" [queryParams]="{ finding: finding.id }"
              title="The module's thermal and visual views, its findings by method and its history">Module card ›</a></span>
            } @else {
              <mat-icon>block</mat-icon><span>Off the panels: not on any module of the plant layout</span>
            }
          </div>
        }
        @if (onModels.length && assetId) {
          <div class="fp__views fp__model" data-part="on-model">
            <span><mat-icon>view_in_ar</mat-icon> On the 3D model:</span>
            @for (m of onModels; track m.modelId) {
              <a [routerLink]="['/dashboard/assets', assetId, 'models']" [queryParams]="{ model: m.modelId, finding: finding.id }" data-part="open-on-model">{{ m.title }} ›</a>
            }
          </div>
        }
        <!-- one defect with another method's finding on the module (the hot spot and what causes it, say) -->
        @if (together.length) {
          <div class="fp__views fp__together">
            <span><mat-icon>link</mat-icon> One defect with {{ together.length === 1 ? 'a finding' : together.length + ' findings' }} by another method{{ finding.duplicateOf ? ' (through its main view)' : finding.together?.byName ? ', linked by ' + finding.together.byName : '' }}:</span>
            @for (t of together; track t) {
              <a (click)="openView.emit(t)">{{ t.title }} ›</a>
            }
          </div>
        }
        @if (finding.views > 1) {
          <div class="fp__views">
            @if (!finding.duplicateOf) {
              <span>One defect seen in {{ finding.views }} images (counted once); this is its main view.</span>
            }
            @if (finding.duplicateOf) {
              <span>Another view of a defect seen in {{ finding.views }} images: counted once, under its main view.</span>
            }
            @for (v of views; track v) {
              <a (click)="openView.emit(v)">{{ v.title }}{{ v.primary ? ' (main view)' : '' }}</a>
            }
          </div>
        }
        @if (finding.origin === 'report-import' && finding.reportImport; as ri) {
          <div class="fp__from" data-part="fp-from-report"><mat-icon>picture_as_pdf</mat-icon>
            From the report {{ ri.fileName || '' }}{{ ri.page ? ', page ' + ri.page : '' }}{{ ri.photo ? ', photo ' + ri.photo : '' }}{{ ri.reportDate ? ' (' + ri.reportDate + ')' : '' }}</div>
        }
        @if (finding.confidence != null || finding.origin === 'thermal-scan' || finding.origin === 'visual-scan' || finding.origin === 'checker') {
          <div class="fp__ai">
            @if (finding.origin === 'visual-scan') {
              <span>Found by the visual module scan</span>
            }
            @if (finding.origin === 'checker') {
              <span>Found by your checker on this {{ finding.zone?.startsWith('module:') ? 'module' : 'part' }}</span>
            }
            @if (finding.confidence != null) {
              <span>AI detection · {{ (finding.confidence * (finding.confidence <= 1 ? 100 : 1)) | number:'1.0-0' }}% confident</span>
            }
            <!-- an AI not yet at the organisation's bar: its proposals are for training (functions/src/api/ai-levels.ts) -->
            @if (forTraining) {
              <span class="fp__training" data-part="for-training" [title]="trainingTitle">For training</span>
            }
            @if (finding.origin === 'thermal-scan' && finding.thermal?.pv) {
              <span>Found by the PV thermography scan</span>
            }
            @if (finding.origin === 'thermal-scan' && !finding.thermal?.pv) {
              <span>Found by the thermal scan@if (finding.thermal?.limit; as l) {
                <span>:
                  {{ l.maxDeltaT != null ? 'more than ' + l.maxDeltaT + ' K above the median' : '' }}{{ l.maxDeltaT != null && l.maxTemp != null ? ' or ' : '' }}{{ l.maxTemp != null ? 'hotter than ' + l.maxTemp + ' °C' : '' }}
                ({{ l.source }})</span>
              }</span>
            }
            <!-- what the organisation's checker made of it (functions/src/api/ai-checkers.ts) -->
            @if (finding.check; as ck) {
              <span class="fp__check" [class.doubt]="ck.real < 0.5" data-part="checker"
                [title]="'Your checker (v' + ck.version + '), learnt from your reviews, on the crop of this candidate'">
                Checker: {{ ck.real >= 0.5 ? (ck.real * 100 | number:'1.0-0') + ' % likely real' : 'likely not a defect (' + ((1 - ck.real) * 100 | number:'1.0-0') + ' %)' }}</span>
            }
            @if (canEdit && finding.aiStatus !== 'accepted' && !asking) {
              <button mat-stroked-button color="primary" (click)="accept()">Correct</button>
              <button mat-stroked-button color="warn" (click)="asking = true">Wrong</button>
            }
            <!-- why it is wrong: one tap (optional), what the AI learns from it (functions/src/ai-feedback.ts REJECT_REASONS) -->
            @if (asking) {
              <div class="fp__why" role="group" aria-label="Why it is wrong">
                <span class="fp__whyq">Why is it wrong? <span class="hint">Wrong {{ org.terms.defectClass.singular.toLowerCase() }} or outline? Change it instead: that teaches the AI more.</span></span>
                @for (r of reasons; track r.key) {
                  <button type="button" class="fp__reason" [class.last]="r.key === lastReason" (click)="reject(r.key)" [title]="r.title">{{ r.text }}</button>
                }
                <input class="fp__whynote" type="text" [(ngModel)]="rejectNote" maxlength="500" placeholder="A note (optional)" aria-label="A note on why it is wrong">
                <button type="button" class="link" (click)="reject(null)">Skip</button>
                <button type="button" class="link" (click)="asking = false; rejectNote = ''">Cancel</button>
              </div>
            }
            @if (finding.aiStatus === 'accepted') {
              <span class="ok">Confirmed</span>
            }
          </div>
        }
        @if (temps || finding.thermal) {
          <label class="lbl">Temperatures</label>
          @if (temps; as t) {
            <p class="fp__temps">{{ t.min === t.max ? t.max + ' °C' : t.min + '–' + t.max + ' °C' }} · mean {{ t.mean }} °C<br>
              <b [class.hot]="t.deltaT > 0">{{ t.deltaT > 0 ? '+' : '' }}{{ t.deltaT }} K</b> against the image's median ({{ t.reference }} °C)</p>
            }
            @if (!temps && finding.thermal; as t) {
              <p class="fp__temps">Hottest {{ t.max }} °C@if (!t.pv) {
                · {{ t.deltaT > 0 ? '+' : '' }}{{ t.deltaT }} K against the median ({{ t.reference }} °C)
              }</p>
            }
          }
          @if (finding.thermal?.pv; as pv) {
            <label class="lbl">Why the scan filed it</label>
            <div class="fp__pv">
              <div><b>{{ finding.thermal.deltaT | number:'1.1-1' }} K</b> above the normal modules ({{ finding.thermal.reference | number:'1.1-1' }} °C)@if (pv.deltaTProjected != null) {
              <span>, <b>{{ pv.deltaTProjected | number:'1.1-1' }} K</b> at nominal irradiance</span>
              }@if (pv.deltaTProjected == null) {
              <span> (not projected: no irradiance recorded)</span>
            }</div>
            <div>Pattern: {{ pv.patternText }}</div>
            <div class="fp__action">{{ pv.actionText }}</div>
            <div class="muted">{{ pv.rule }} · {{ pv.source }}</div>
            @if (pv.note) {
              <div class="fp__note"><mat-icon>info</mat-icon>{{ pv.note }}</div>
            }
          </div>
        }
        @if (finding.visual; as v) {
          <label class="lbl">Why the scan filed it</label>
          <div class="fp__pv">
            <div>The module looks unlike the {{ v.neighbours }} modules around it: <b>{{ v.patternText }}</b></div>
            @if (v.pattern === 'tone') {
              <div class="muted">{{ v.tone > 0 ? 'Lighter' : 'Darker' }} by {{ (v.tone > 0 ? v.tone : -v.tone) | number:'1.0-0' }} (lightness 0–255)</div>
            }
            @if (v.pattern === 'patch' || v.pattern === 'texture') {
              <div class="muted">The outlined area differs from the same place on its neighbours</div>
            }
            @if (v.pattern === 'vegetation') {
              <div class="muted">{{ v.vegetation * 100 | number:'1.0-0' }} % of it green</div>
            }
            @if (v.pattern !== 'vegetation') {
              <div class="fp__action">Set the {{ org.terms.defectClass.singular.toLowerCase() }} to what it is (soiling, droppings, broken glass…), or mark it wrong</div>
            }
            @if (v.note) {
              <div class="fp__note"><mat-icon>info</mat-icon>{{ v.note }}</div>
            }
          </div>
        }
        <label class="lbl" for="fp-class">{{ org.terms.defectClass.singular }}</label>
        <select id="fp-class" class="form-control input-field" [ngModel]="finding.defectClass" (ngModelChange)="setClass($event)" [disabled]="!canEdit">
          @if (!classOf(finding.defectClass)) {
            <option [ngValue]="finding.defectClass">{{ finding.defectClass }} (not in this inspection)</option>
          }
          @for (c of classes; track c) {
            <option [ngValue]="c.tag">{{ c.tag }}</option>
          }
        </select>
        @if (mismatch) {
          <p class="mismatch" role="alert"><mat-icon>report_problem</mat-icon>{{ mismatch }}</p>
        }
        @if (levels.length) {
          <label class="lbl">Severity</label>
          <div class="fp__levels" role="radiogroup" aria-label="Severity">
            @for (l of levels; track l; let i = $index) {
              <button type="button" role="radio" [attr.aria-checked]="l.level == finding.severity"
                [class.on]="l.level == finding.severity" [disabled]="!canEdit" (click)="setSeverity(l.level)" [title]="(i + 1) + ': ' + (l.action || l.title)">
                <span class="sw" [style.background]="l.color"></span>{{ l.title }}
              </button>
            }
          </div>
          @if (!finding.severity) {
            <p class="hint">Not set yet: press 1–{{ levels.length }} or choose above.</p>
          }
        }
        <label class="lbl" for="fp-note">Note</label>
        <textarea id="fp-note" class="form-control input-field" rows="3" [(ngModel)]="note" (blur)="saveNote()" [readonly]="!canEdit"
        placeholder="What you see, its extent, anything for the reviewer"></textarea>
        <label class="lbl">Review</label>
        <div class="fp__review">
          @for (s of statuses; track s) {
            <button type="button" [class.on]="(finding.reviewStatus || 'unreviewed') === s.key" [disabled]="!canEdit"
            (click)="setReview(s.key)">{{ s.label }}</button>
          }
        </div>
        @if (finding.reviewedAt?.toDate) {
          <p class="hint">Last set {{ finding.reviewedAt.toDate() | date:'d MMM, HH:mm' }}</p>
        }
        @if (measureDefs.length) {
          <label class="lbl">Measurements <span class="hint">{{ packName }}</span></label>
          <div class="fp__vals" data-part="measurements">
            @for (m of shownDefs; track m.key) {
              <div class="fp__val" [attr.data-measure]="m.key">
                <span class="fp__vl" [title]="m.hint || ''">{{ m.label }}@if (m.unit) { <small>({{ m.unit }})</small> }
                  @if (finding.valuesFrom?.[m.key]; as src) {
                    <span class="fp__src" [attr.data-from]="src" [title]="srcTip(src)">{{ src === 'photo' ? 'photo' : '3D' }}</span>
                  }</span>
                @if (m.computed) {
                  <span class="fp__vc" [title]="m.hint || ''">{{ computedOf(m) ?? '—' }}</span>
                } @else if (m.type === 'number') {
                  <input type="number" [step]="m.decimals ? 1 / 10 ** m.decimals : 1" [min]="m.min" [max]="m.max" [ngModel]="vals[m.key]"
                    (change)="setValue(m, $any($event.target).value)" [readonly]="!canEdit" [attr.aria-label]="m.label">
                } @else if (m.type === 'choice' || m.type === 'yesno') {
                  <select [ngModel]="vals[m.key] ?? ''" (ngModelChange)="setValue(m, $event)" [disabled]="!canEdit" [attr.aria-label]="m.label">
                    <option value=""></option>
                    @for (o of (m.type === 'yesno' ? ['Yes', 'No'] : m.options); track o) { <option [value]="o">{{ o }}</option> }
                  </select>
                } @else if (m.key === 'cml' && cmlTags.length) {
                  <!-- the asset's CMLs (tags): choosing one records it and puts the finding at it, so its UT readings show here -->
                  <app-tag-picker [tags]="cmlTags" [value]="cmlTagId" (valueChange)="setCml(m, $event)" [disabled]="!canEdit" [showNone]="!!vals[m.key]"
                                  noneLabel="None" [placeholder]="vals[m.key] || 'Pick a CML…'" data-part="finding-cml"></app-tag-picker>
                } @else {
                  <input [ngModel]="vals[m.key]" (change)="setValue(m, $any($event.target).value)" [readonly]="!canEdit" [attr.aria-label]="m.label">
                }
              </div>
            }
            @if (moreDefs.length) {
              <button type="button" class="fp__more" (click)="showAll = !showAll" data-act="more-measurements">
                {{ showAll ? 'Fewer' : 'More measurements (' + moreDefs.length + ')' }}</button>
            }
          </div>
        }
        @if (finding.ai) {
          <p class="hint" data-part="ai-provenance" [title]="'Engine ' + (finding.ai.engineId || '') + (finding.ai.runId ? ', run ' + finding.ai.runId : '')">
            Proposed by {{ finding.ai.model || 'an AI engine' }}{{ finding.ai.version ? ' v' + finding.ai.version : '' }}{{ finding.ai.confidence ? ' · ' + pct(finding.ai.confidence) + ' sure' : '' }}</p>
        }
        @if (earlier.length && !finding.defectId) {
          <label class="lbl">Seen before?</label>
          <div class="fp__earlier" data-part="seen-before">
            @for (c of earlier; track c.findingId) {
              <div class="fp__seen" [attr.data-earlier]="c.findingId">
                <span>{{ c.inspectionDate || 'An earlier inspection' }} · {{ c.defectClass }}<br><small class="hint">{{ c.why.join('; ') }} ({{ pct(c.score) }} alike)</small></span>
                @if (canEdit) { <button type="button" class="fp__more" (click)="sameAs(c)" data-act="same-defect" title="Link them: the same defect at both visits (its progression is measured along the link)">Same defect</button> }
              </div>
            }
          </div>
        } @else if (finding.defectId) {
          <p class="hint" data-part="seen-linked">Linked with the same defect at {{ finding.defectId === finding.id ? 'later' : 'earlier' }} visits.</p>
        }
        @if (progress.length) {
          <label class="lbl">Progression</label>
          <div class="fp__prog" data-part="progression">
            @for (s of progress; track s.measure) {
              <div class="fp__step" [class.bad]="alertOf(s)" [attr.data-measure]="s.measure">
                <span>{{ s.label }}: {{ s.from }} → {{ s.to }}{{ s.unit ? ' ' + s.unit : '' }} <small class="hint">since {{ s.fromDate }} ({{ signed(s.ratePerYear) }}{{ s.unit ? ' ' + s.unit : '' }} a year)</small></span>
              </div>
            }
            @for (a of alerts; track a.id) {
              <div class="fp__alert" data-part="progression-alert" [attr.data-alert]="a.id">
                <mat-icon>trending_up</mat-icon><span>{{ a.reason }}</span>
                @if (canEdit) {
                  <button type="button" class="fp__more" (click)="decide(a, 'acknowledged')" data-act="alert-ack">Acknowledge</button>
                  <button type="button" class="fp__more" (click)="decide(a, 'dismissed')" data-act="alert-dismiss">Dismiss</button>
                }
              </div>
            }
          </div>
        }
        <label class="lbl">Measured</label>
        <p class="fp__measure">{{ measurement || '—' }}</p>
        @if (!scale && finding.geometry?.shape !== 'point') {
          <p class="hint">In pixels: set the image's scale with the measure tool for millimetres.</p>
        }
        @if (scale && scale.source !== 'manual' && finding.geometry?.shape !== 'point') {
          <p class="hint">Scale {{ scaleText }}: a broad figure.</p>
        }
        <label class="lbl" for="fp-assignee">Assigned to</label>
        <select id="fp-assignee" class="form-control input-field" [ngModel]="finding.assignedTo || ''" (ngModelChange)="assign($event)" [disabled]="!canEdit">
          <option value="">Nobody</option>
          @for (p of people; track p) {
            <option [value]="p.uid">{{ p.name }}</option>
          }
        </select>
        <label class="lbl">Tags</label>
        <div class="chips">
          @for (t of findingTags; track t) {
            <span class="chip">{{ t.name }}
              @if (canEdit) {
                <button (click)="unlinkTag(t)" [attr.aria-label]="'Remove ' + t.name"><mat-icon>close</mat-icon></button>
              }</span>
            }
            @if (!findingTags.length) {
              <span class="hint">At no tag (its image's tags apply once linked).</span>
            }
          </div>
          @if (canEdit && tagOptions.length) {
            <app-tag-picker class="mt-1" [tags]="tags" [action]="true" placeholder="Add a tag…" [exclude]="finding.assetTagIds || []" (picked)="linkTag($event)" data-part="finding-add-tag"></app-tag-picker>
          }
          @if (finding.assetTagIds?.length && assetId) {
            <app-tag-sensors [assetId]="assetId" [tagIds]="finding.assetTagIds" scope="above" [at]="capturedAt" [atLocal]="true" [showEmpty]="false"
                             title="Sensors here{{ capturedAt ? ', at capture' : '' }}"></app-tag-sensors>
          }
          @if (finding.assetTagIds?.length && assetId) {
            <!-- the UT readings at its CMLs (the CML links step): the wall loss and the defect at the same place -->
            <app-tag-thickness [assetId]="assetId" [tagIds]="finding.assetTagIds" [projectId]="finding.projectId"></app-tag-thickness>
          }
          @if (finding.id && assetId) {
            <!-- what the asset went through before this was found: alarms on its part, time in fault (environment/operations.ts) -->
            <app-asset-operations [findingId]="finding.id" [assetId]="assetId" [tags]="tags"></app-asset-operations>
          }
          <app-defect-history [finding]="finding"></app-defect-history>
          @if (finding.updatedByName) {
            <p class="hint fp__by">Last changed by {{ finding.updatedByName }}</p>
          }
        </div>
      }`,
    styles: [`
    .fp__from { display: flex; align-items: center; gap: 6px; font-size: .8rem; color: var(--dd-ink-2); margin: 4px 0; } .fp__from mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .fp__vals { display: grid; gap: 4px; margin-bottom: 6px; }
    .fp__src { font-size: 0.68rem; padding: 0 4px; margin-left: 4px; border-radius: 3px; background: var(--dd-primary-soft); color: var(--dd-primary); vertical-align: 1px; }
    .fp__prog { display: flex; flex-direction: column; gap: 4px; font-size: 0.82rem; }
    .fp__step.bad { color: #b4502a; font-weight: 600; }
    .fp__alert { display: flex; gap: 6px; align-items: center; background: #fdf0ea; border: 1px solid #f3c9b6; border-radius: 4px; padding: 4px 6px; font-size: 0.8rem; }
    .fp__alert mat-icon { color: #ec835a; font-size: 18px; width: 18px; height: 18px; flex: none; }
    .fp__alert span { flex: 1; }
    .fp__earlier { display: flex; flex-direction: column; gap: 6px; }
    .fp__seen { display: flex; gap: 8px; align-items: center; justify-content: space-between; font-size: 0.82rem; }
    .fp__val { display: grid; grid-template-columns: minmax(0, 1fr) 120px; gap: 6px; align-items: center; font-size: 0.85rem; }
    .fp__vl small { color: var(--dd-ink-2); margin-left: 3px; }
    .fp__val input, .fp__val select { font: inherit; font-size: 0.85rem; padding: 3px 6px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm);
      background: var(--dd-surface); color: var(--dd-ink); min-width: 0; width: 100%; box-sizing: border-box; }
    .fp__vc { font-variant-numeric: tabular-nums; color: var(--dd-ink-2); }
    .fp__more { border: 0; background: transparent; color: var(--dd-primary); font: inherit; font-size: 0.8rem; cursor: pointer; text-align: left; padding: 2px 0; }
    .fp { padding: 4px 16px 20px; font-size: 0.86rem; font-family: var(--dd-font); }
    .fp__head { display: flex; align-items: center; gap: 4px; margin-left: -8px; } .fp__head h2 { font-size: 0.95rem; font-weight: 600; margin: 0; }
    .spacer { flex: 1; }
    .mismatch { display: flex; gap: 4px; align-items: flex-start; margin: 4px 0 0; font-size: 0.78rem; color: var(--dd-watch); background: var(--dd-watch-soft); border-radius: 4px; padding: 4px 6px; }
    .mismatch mat-icon { font-size: 15px; width: 15px; height: 15px; flex: none; }
    .lbl { display: block; font-size: 0.74rem; font-weight: 600; text-transform: uppercase; color: var(--dd-ink-2); margin: 14px 0 4px; }
    select.input-field, textarea.input-field { width: 100%; }
    .fp__levels, .fp__review { display: flex; flex-wrap: wrap; gap: 6px; }
    .fp__levels button, .fp__review button { border: 1px solid var(--dd-line); background: var(--dd-surface); border-radius: 14px; padding: 3px 10px; font-size: 0.8rem; display: inline-flex; align-items: center; gap: 6px; }
    .fp__levels button.on, .fp__review button.on { border-color: var(--dd-primary); background: var(--dd-primary-soft); color: var(--dd-primary-hover); font-weight: 600; }
    .sw { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
    .hint { color: var(--dd-ink-2); font-size: 0.76rem; margin: 4px 0 0; }
    .fp__measure { margin: 0; }
    .fp__training { font-size: 0.72rem; font-weight: 600; padding: 1px 8px; border-radius: 10px; border: 1px dashed var(--dd-line-strong); color: var(--dd-ink-2); cursor: help; }
    .fp__check { width: 100%; font-size: 0.78rem; color: var(--dd-ink-2); } .fp__check.doubt { color: #b4502a; font-weight: 600; }
    .fp__why { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; width: 100%; }
    .fp__whyq { width: 100%; font-weight: 600; } .fp__whyq .hint { display: block; font-weight: 400; }
    .fp__reason { border: 1px solid var(--dd-line); background: var(--dd-surface, #fff); border-radius: 12px; padding: 2px 8px; font: inherit; font-size: 0.78rem; cursor: pointer; }
    .fp__reason:hover { border-color: var(--dd-primary); } .fp__reason.last { border-color: var(--dd-primary); color: var(--dd-primary); }
    .fp__whynote { flex: 1 1 100%; border: 1px solid var(--dd-line); border-radius: 3px; padding: 2px 6px; font: inherit; font-size: 0.8rem; }
    .fp__ai .link { border: 0; background: none; color: var(--dd-primary); cursor: pointer; padding: 0 4px; font: inherit; }
    .fp__ai { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; background: var(--dd-primary-soft); border-radius: 6px; padding: 8px; margin-top: 6px; font-size: 0.8rem; }
    .ok { color: var(--dd-ok); font-weight: 600; }
    .fp__views { display: flex; flex-direction: column; gap: 2px; font-size: 0.78rem; color: var(--dd-ink-2); padding: 0 12px 8px; }
    .fp__views a { color: var(--dd-primary); cursor: pointer; }
    .fp__together mat-icon { font-size: 14px; width: 14px; height: 14px; vertical-align: -2px; color: var(--dd-primary); }
    .fp__module { display: flex; gap: 8px; align-items: flex-start; font-size: 0.82rem; line-height: 1.4; padding: 8px 12px; margin: 0 0 8px;
                  background: var(--dd-primary-soft); border-radius: 6px; }
    .fp__module mat-icon { color: var(--dd-primary); font-size: 18px; width: 18px; height: 18px; flex: none; }
    .fp__module .muted { color: var(--dd-ink-2); font-size: 0.74rem; }
    .fp__module .mlink { color: var(--dd-primary); font-size: 0.78rem; text-decoration: none; font-weight: 600; }
    .fp__pv { font-size: 0.82rem; line-height: 1.5; } .fp__pv .muted { color: var(--dd-ink-2); font-size: 0.74rem; }
    .fp__action { font-weight: 600; color: var(--dd-ink); }
    .fp__note { display: flex; gap: 4px; align-items: center; color: var(--dd-ink-2); font-size: 0.76rem; } .fp__note mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .fp__temps { margin: 0; line-height: 1.5; } .hot { color: var(--dd-critical); }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { display: inline-flex; align-items: center; gap: 2px; background: var(--dd-primary-soft); color: var(--dd-primary-hover); border-radius: 14px; padding: 2px 4px 2px 10px; font-size: 0.8rem; }
    .chip button { border: none; background: none; padding: 0; line-height: 0; color: var(--dd-primary-hover); }
    .chip mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .fp__by { margin-top: 16px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class FindingPanelComponent implements OnChanges {
  readonly truthy = (v: any) => !!v;
  @Input() finding: any;
  @Input() classes: any[] = [];        // the inspection's active classes, levels from displayLevels
  @Input() tags: any[] = [];
  @Input() scale: ImageScale | null = null;
  /** Temperatures inside the finding (thermal images, from the temperature map). */
  @Input() temps: any = null;
  /** People it can be assigned to (they are notified). */
  @Input() people: { uid: string, name: string }[] = [];
  @Input() canEdit = false;
  /** The asset's class: its industry pack's measurements (functions/src/packs.ts; P2). */
  @Input() assetClass = '';
  /** The AI level of this finding's capture (Review: levelOf); a proposal of an AI below the bar is marked for training. */
  @Input() aiLevel: { level: string, why: string, score: any } | null = null;
  get forTraining(): boolean {
    const f = this.finding;
    const proposal = (f?.origin === 'ai' || f?.confidence != null) && f?.aiStatus !== 'accepted' && !['reviewed', 'checked'].includes(f?.reviewStatus);
    return proposal && this.aiLevel?.level !== 'assisting';
  }
  get trainingTitle(): string {
    const s = this.aiLevel?.score;
    const on = s ? ` It found ${Math.round((s.found || 0) * 100)} % of the defects on your checked images, ${Math.round((s.right || 0) * 100)} % of its finds right.` : '';
    return `This AI is not yet at your organisation's bar (${(this.aiLevel?.why || 'not measured').toLowerCase()}).${on} Confirm or correct it: that is how it learns. It isn't counted in reports or condition until someone does.`;
  }
  /** Why the finding's class doesn't apply to the kind of data it is on (review-workspace), if it doesn't. */
  @Input() mismatch: string = null;
  @Input() views: { id: string, imageId: string, title: string, primary: boolean }[] = [];   // other views of the same defect
  @Input() together: { id: string, imageId: string, title: string }[] = [];                  // other methods' findings of one defect
  /** The 3D models this finding is placed on (C5), and its asset: "On the 3D model". */
  @Input() onModels: { modelId: string, title: string }[] = [];
  @Input() assetId = '';
  /** When its image was taken (the camera's local time, as Review's items keep it). */
  @Input() capturedAt: string | null = null;
  @Output() openView = new EventEmitter<{ id: string, imageId: string }>();
  @Output() back = new EventEmitter<void>();
  /** The finding is gone (an AI detection marked wrong). */
  @Output() deleted = new EventEmitter<void>();
  /** Delete was asked for: the workspace confirms and deletes. */
  @Output() deleteRequest = new EventEmitter<void>();

  statuses: { key: ReviewStatus, label: string }[] = [{ key: 'unreviewed', label: 'Not reviewed' }, { key: 'reviewed', label: 'Reviewed' }, { key: 'checked', label: 'Checked' }];
  note = '';
  private noteFor: string;

  constructor(private review: ReviewService, private backend: BackendService, public org: OrgContextService, private toastr: ToastrService) { }

  ngOnChanges(c: SimpleChanges): void {
    if (c.finding && c.finding.previousValue?.id !== this.finding?.id) { this.asking = false; this.rejectNote = ''; }
    // keep what is being typed while the record updates
    // (only when the finding changed: other inputs, the asset's tags say, change as tags are made)
    if (this.finding && (this.valsFor !== this.finding.id || (c.finding && JSON.stringify(c.finding.previousValue?.values || {}) !== JSON.stringify(this.finding.values || {})))) {
      this.vals = { ...(this.finding.values || {}) }; if (this.valsFor !== this.finding.id) { this.showAll = false; } this.valsFor = this.finding.id;
    }
    if (this.finding && (this.noteFor !== this.finding.id || (c.finding && c.finding.previousValue?.note !== this.finding.note))) {
      this.note = this.finding.note || ''; this.noteFor = this.finding.id;
    }
    if (this.finding && (this.earlierFor !== this.finding.id || (c.finding && c.finding.previousValue?.defectId !== this.finding.defectId))) { this.loadEarlier(); }
  }

  // ---------- the same defect at an earlier visit (the AI plan, F1: defect tracks)
  earlier: any[] = [];
  private earlierFor = '';
  private loadEarlier(): void {
    const id = this.finding.id;
    this.earlierFor = id; this.earlier = []; this.progress = []; this.alerts = [];
    this.backend.platformApi.ai.earlier(id).then(r => { if (this.finding?.id === id) { this.earlier = r.candidates; } }).catch(() => null);
    // linked across visits: how it changed since the visit before, and any alert on it (the AI plan F2)
    if (this.finding.defectId && this.finding.assetId) {
      const ai = this.backend.platformApi.ai;
      ai.progression(this.finding.assetId).then(r => {
        if (this.finding?.id !== id) { return; }
        this.progress = (r.tracks || []).flatMap((t: any) => t.steps).filter((s: any) => s.findingId === id && s.change !== 0);   // what changed
      }).catch(() => null);
      ai.assetAlerts(this.finding.assetId, 'open').then(r => { if (this.finding?.id === id) { this.alerts = r.alerts.filter((a: any) => a.findingId === id); } }).catch(() => null);
    }
  }
  progress: any[] = [];
  alerts: any[] = [];
  alertOf(s: any): boolean { return this.alerts.some(a => a.measure === s.measure); }
  signed(v: number): string { return `${v > 0 ? '+' : ''}${Math.round(v * 100) / 100}`; }
  decide(a: any, status: string): void {
    this.backend.platformApi.ai.decideAlert(a.id, status)
      .then(() => { this.alerts = this.alerts.filter(x => x.id !== a.id); this.toastr.success('', status === 'acknowledged' ? 'Acknowledged' : 'Dismissed'); })
      .catch(e => this.toastr.error('', e?.message || 'Could not change it'));
  }
  sameAs(c: any): void {
    this.backend.platformApi.defects.same(this.finding.id, c.findingId)
      .then(() => { this.toastr.success('', 'Linked: the same defect at both visits'); this.earlier = []; })
      .catch(e => this.toastr.error('', e?.message || 'Could not link them'));
  }
  pct(v: number): string { return `${Math.round(Number(v) * 100)} %`; }

  // ---------- measurements (the industry packs, P2)
  vals: Record<string, any> = {};
  private valsFor = '';
  showAll = false;
  private get pack(): any { return this.org.packOfClass(this.assetClass); }
  get packName(): string { return this.pack ? `· ${this.pack.name}` : ''; }
  /** Its pack's measurements, the common ones and the organisation's own (packs P7). */
  /** Where a measurement came from when it wasn't typed in (blade-places.ts). */
  srcTip(src: string): string {
    return src === 'photo' ? 'From where on the blade the photo was said to look: change it to set your own'
      : 'From the turbine\'s 3D model (photos placed on it): change it to set your own';
  }
  get measureDefs(): any[] { return this.org.measurementsFor(this.assetClass); }
  /**
   * What this finding's class asks for: the pack's first rule whose words its name holds, and whose parts (if any)
   * one of its tags' names holds, e.g. corrosion on a turbine's transition piece, not on a blade (packs.ts asksOf).
   */
  get askedKeys(): string[] {
    const name = String(this.finding?.defectClass || '').toLowerCase();
    const ids = [...(this.finding?.assetTagIds || []), ...(this.finding?.manualTagIds || [])];
    const tagNames = (this.tags || []).filter((t: any) => ids.includes(t.id)).map((t: any) => String(t.name || '').toLowerCase());
    const rule = (this.pack?.asks || []).find((a: any) => a.match.some((w: string) => !w || name.includes(w))
      && (!a.parts || a.parts.some((p: string) => tagNames.some(t => t.includes(p)))) && (!a.classes || a.classes.includes(this.assetClass)));
    const keys: string[] = rule ? rule.keys : [];
    return [...keys, ...this.org.ownAsks(this.assetClass, this.finding?.defectClass).filter(k => !keys.includes(k))];
  }
  /** Asked for, and any with a value; all of them when "more" is open. */
  get shownDefs(): any[] {
    const asked = this.askedKeys, defs = this.measureDefs;
    if (this.showAll) { return [...asked.map(k => defs.find(d => d.key === k)).filter(Boolean), ...defs.filter(d => !asked.includes(d.key))]; }
    return [...asked.map(k => defs.find(d => d.key === k)).filter(Boolean), ...defs.filter(d => !asked.includes(d.key) && this.vals[d.key] != null)];
  }
  get moreDefs(): any[] { const shown = new Set(this.shownDefs.map(d => d.key)); return this.showAll ? [] : this.measureDefs.filter(d => !shown.has(d.key) && !d.computed); }
  computedOf(m: any): string | null {
    const v = m.computed === 'thermal.deltaT' ? this.finding?.thermal?.deltaT : this.finding?.values?.[m.key];
    return v === undefined || v === null ? null : (Math.round(Number(v) * 10) / 10).toLocaleString();
  }
  setValue(m: any, raw: any): void {
    const v = raw === '' || raw === null || raw === undefined ? null : m.type === 'number' ? Number(raw) : String(raw);
    this.vals = { ...this.vals, [m.key]: v };
    this.review.updateFinding(this.finding, { values: { [m.key]: v } } as any).catch(e => {
      this.toastr.error('', e?.message || 'Could not save the measurement');
      this.vals = { ...(this.finding?.values || {}) };     // back to what is kept
    });
  }

  classOf(name: string): any { return this.classes.find(c => c.tag === name); }
  get levels(): any[] { return this.classOf(this.finding?.defectClass)?.levels || []; }

  get measurement(): string {
    const g = this.finding?.geometry;
    return g ? measureText(g, measure(g, this.scale)) : '';
  }

  get scaleText(): string { return scaleNote(this.scale); }

  get findingTags(): any[] {
    return (this.finding?.assetTagIds || []).map((id: string) => this.tags.find(t => t.id === id)).filter(Boolean);
  }
  get tagOptions(): any[] {
    return this.tags.filter(t => !(this.finding?.assetTagIds || []).includes(t.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  private save(p: Promise<any>, what: string): void { p.catch(e => this.toastr.error('', e?.message || `Could not save the ${what}`)); }

  setClass(name: string): void {
    // a level the new class doesn't have is cleared
    const keep = (this.classOf(name)?.levels || []).some((l: any) => l.level == this.finding.severity);
    this.save(this.review.updateFinding(this.finding, { defectClass: name, ...(keep ? {} : { severity: 0 }) }), 'class');
  }

  setSeverity(level: number): void { this.save(this.review.updateFinding(this.finding, { severity: Number(level) }), 'severity'); }

  /** 1–9 from the keyboard: the n-th level. */
  severityKey(n: number): void { const l = this.levels[n - 1]; if (l && this.canEdit) { this.setSeverity(l.level); } }

  saveNote(): void {
    if (!this.canEdit || this.note === (this.finding.note || '')) { return; }
    this.save(this.review.updateFinding(this.finding, { note: this.note }), 'note');
  }

  setReview(s: ReviewStatus): void { this.save(this.review.setFindingReview(this.finding, s), 'review status'); }

  accept(): void { this.save(this.review.updateFinding(this.finding, { aiStatus: 'accepted' }), 'decision'); }

  /** Why a proposal is wrong (the same keys as the server's REJECT_REASONS): what training makes of each. */
  readonly reasons = [
    { key: 'shadow', text: 'Shadow', title: 'Not a defect: the AI learns this patch is background' },
    { key: 'background', text: 'Ground, grass or road', title: 'Not a defect: the AI learns this patch is background' },
    { key: 'reflection', text: 'Reflection or glare', title: 'Not a defect: the AI learns this patch is background' },
    { key: 'structure', text: 'Frame, clamp or structure', title: 'Not a defect: the AI learns this patch is background' },
    { key: 'not-defect', text: 'Something else, not a defect', title: 'Not a defect: the AI learns this patch is background (say what in the note)' },
    { key: 'minor', text: 'Real, but too minor', title: 'A real defect not worth reporting: left out of training, so the AI isn\'t taught it isn\'t there' },
    { key: 'duplicate', text: 'Duplicate', title: 'Already marked as another finding: not used for training' },
  ];
  asking = false;
  rejectNote = '';
  get lastReason(): string | null { try { return localStorage.getItem('review.rejectReason'); } catch { return null; } }

  reject(reason: string | null): void {
    if (reason) { try { localStorage.setItem('review.rejectReason', reason); } catch { } }
    const note = this.rejectNote.trim() || null;
    this.asking = false; this.rejectNote = '';
    this.save(this.review.rejectDetection(this.finding, { reason, note }).then(() => { this.toastr.success('', 'Removed; kept as feedback for the AI'); this.deleted.emit(); }), 'decision');
  }

  remove(): void { this.deleteRequest.emit(); }

  assign(uid: string): void {
    const p = this.people.find(x => x.uid === uid);
    this.save(this.review.updateFinding(this.finding, { assignedTo: uid || null, assignedToName: p?.name || null }), 'assignment');
  }

  /** The asset's CMLs and the tags above them (the CML / TML field's tree). */
  get cmlTags(): any[] {
    const cmls = (this.tags || []).filter((t: any) => t.kind === 'cml');
    if (!cmls.length) { return []; }
    const keep = new Set<string>();
    cmls.forEach((c: any) => { let t: any = c; while (t && !keep.has(t.id)) { keep.add(t.id); t = this.tags.find((x: any) => x.id === t.parentId); } });
    return this.tags.filter((t: any) => keep.has(t.id));
  }
  /** The CML the field names: a CML tag of that name or code. */
  get cmlTagId(): string | null {
    const v = String(this.vals?.['cml'] || '').trim().toLowerCase();
    if (!v) { return null; }
    return (this.tags || []).find((t: any) => t.kind === 'cml' && (String(t.name).toLowerCase() === v || String(t.code || '').toLowerCase() === v))?.id || null;
  }
  /** A CML chosen: its name recorded, and the finding put at it (unless it is already). None: the record cleared. */
  setCml(m: any, id: string | null): void {
    const t = id ? this.tags.find((x: any) => x.id === id) : null;
    if (t && t.kind !== 'cml') { this.toastr.info('', 'Pick a CML (a thickness location), not the part it is on'); return; }
    this.setValue(m, t ? t.name : '');
    if (t && !(this.finding?.assetTagIds || []).includes(t.id)) { this.linkTag(t.id); }
  }
  linkTag(id: string): void { if (id) { this.save(this.backend.linkFindingToTag(this.finding, id), 'tag'); } }
  unlinkTag(t: any): void { this.save(this.backend.unlinkFindingFromTag(this.finding, t.id), 'tag'); }
}
