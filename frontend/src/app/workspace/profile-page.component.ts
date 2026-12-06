import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { combineLatest, Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, switchMap, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { AssetProfile, ChangePolicy, classLevels, classOrigin, ConditionKey, conditionKeyOfLevel, DefectClass, InspectionClass, policyOf, POLICY_TEXT, ProfileComponent, ProfileProposal, SeverityLevel, STREAM_LABELS, versionLabel, ThermalLimits } from '../models/profile';
import { applyMerge, FIELD_LABELS, MergeItem, mergeSummary, planMerge } from '../models/profile-merge';
import { classMethods, METHODS, methodsText } from '../models/methods';
import { ASSET_CLASSES, findAssetClass, INDUSTRY_PRESETS } from '../models/hierarchy';
import { CONDITIONS, inkOn } from '../models/condition';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { latestByKey } from './profiles-page.component';
import { subclassesOf } from '../models/subclasses';
import { latestRuleSets, ruleSetProblems, ruleSetValues, ThermalRuleSet } from '../models/thermal-rules';

const slug = (s: string) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';

/**
 * One of the organisation's profiles (/dashboard/admin/profiles/:key): what it sets, where each defect class comes from
 * (the Oceans AI standard, changed by the organisation, or added by it), its versions, and for owners, admins and
 * standards reviewers:
 *   - proposed changes from inspections to accept (a new sub-version), merge into an existing class, or reject
 *   - editing (every save is a new version with a note); classes are retired rather than removed
 *   - what inspection teams may do (open: propose or keep classes to an inspection; proposals only; locked), and the
 *     classes they kept to inspections, with common ones to take into the standard
 *   - taking a newer library version, merged with the organisation's own changes (models/profile-merge.ts)
 */
@Component({
    selector: 'app-profile-page',
    template: `
    @if (shown) {
      <div class="ws-page">
        <app-crumbs [trail]="[{ label: 'Admin', link: '/dashboard/admin' }, { label: 'Standards and profiles', link: '/dashboard/admin/profiles' }, { label: shown.title }]"></app-crumbs>
        <div class="ws-bar">
          <div><h1>{{ shown.title }}</h1>
          <div class="ws-bar__sub">{{ shown.industry }} · version {{ label(shown) }}{{ shown.status === 'superseded' ? ' (older version)' : '' }}
            @if (shown.basedOn) {
              <span> · from the Oceans AI library v{{ shown.basedOn.version }}</span>
            }
            @if (current && policy(current) === 'locked') {
              <span> · <mat-icon class="inline-icon">lock</mat-icon> locked</span>
            }
            @if (current && policy(current) === 'proposals') {
              <span> · proposals only</span>
            }
            @if (current) {
              <span data-part="profile-scope"> · for {{ scopeText(current) }}</span>
              @if (current.status === 'inactive') { <span class="off" data-part="profile-inactive"> · switched off{{ current.replacedBy ? ' (replaced)' : '' }}</span> }
            }</div></div>
            @if (org.managesStandards && !editing && !merging && shown === current) {
              <div class="ws-bar__actions">
                <!-- which assets it is for: one active profile per kind of asset at each level (functions/src/profile-scope.ts) -->
                <button mat-stroked-button [matMenuTriggerFor]="scopeMenu" aria-label="Applies to" data-act="profile-scope"><mat-icon>account_tree</mat-icon> Applies to</button>
                <mat-menu #scopeMenu="matMenu">
                  <button mat-menu-item (click)="setScope({ kind: 'org' })" data-scope-choice="org">
                    <mat-icon>{{ (current.scope?.kind || 'org') === 'org' ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>All the organisation's assets (its default)</button>
                  @if (clientChoices.length) {
                    <button mat-menu-item [matMenuTriggerFor]="clientMenu"><mat-icon>business</mat-icon>A client's assets only</button>
                  }
                  @if (siteChoices.length) {
                    <button mat-menu-item [matMenuTriggerFor]="siteMenu"><mat-icon>place</mat-icon>A site's assets only (its country's rules…)</button>
                  }
                  <button mat-menu-item (click)="setActive(current.status === 'inactive')" data-act="profile-active">
                    <mat-icon>{{ current.status === 'inactive' ? 'toggle_on' : 'toggle_off' }}</mat-icon>{{ current.status === 'inactive' ? 'Switch it on again' : 'Switch it off' }}</button>
                </mat-menu>
                <mat-menu #clientMenu="matMenu">
                  @for (c of clientChoices; track c.id) {
                    <button mat-menu-item (click)="setScope({ kind: 'client', id: c.id })" [attr.data-scope-choice]="'client:' + c.id">
                      <mat-icon>{{ current.scope?.kind === 'client' && current.scope?.id === c.id ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>{{ c.name }}</button>
                  }
                </mat-menu>
                <mat-menu #siteMenu="matMenu">
                  @for (s of siteChoices; track s.id) {
                    <button mat-menu-item (click)="setScope({ kind: 'site', id: s.id })" [attr.data-scope-choice]="'site:' + s.id">
                      <mat-icon>{{ current.scope?.kind === 'site' && current.scope?.id === s.id ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>{{ s.name }}</button>
                  }
                </mat-menu>
                <button mat-stroked-button [matMenuTriggerFor]="policyMenu" aria-label="Changes from inspections">
                  <mat-icon>{{ policy(current) === 'locked' ? 'lock' : 'tune' }}</mat-icon> Changes from inspections</button>
                  <mat-menu #policyMenu="matMenu">
                    @for (k of policyKeys; track k) {
                      <button mat-menu-item (click)="setPolicy(k)">
                        <mat-icon>{{ policy(current) === k ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>{{ policyText[k] }}</button>
                      }
                    </mat-menu>
                    @if (libraryUpdate) {
                      <button mat-flat-button (click)="startMerge()"><mat-icon>system_update_alt</mat-icon> Update to library v{{ libraryUpdate.version }}</button>
                    }
                    <button mat-flat-button class="ws-primary-action" (click)="startEdit()"><mat-icon>edit</mat-icon> Edit</button>
                  </div>
                }
              </div>
              <!-- viewing -->
              @if (!editing && !merging) {
                <div class="ws-body ws-form wide-form">
                  @if (shown !== current) {
                    <p class="older">You are looking at version {{ label(shown) }}. <a [routerLink]="[]" [queryParams]="{}">Show the current version</a></p>
                  }
                  @if (shown === current && policy(current) === 'locked') {
                    <p class="older">Locked: inspection teams can't add or change {{ org.terms.defectClass.plural.toLowerCase() }} in inspections made from this profile.</p>
                  }
                  @if (shown === current && policy(current) === 'proposals') {
                    <p class="older">Proposals only: inspection teams propose every new {{ org.terms.defectClass.singular.toLowerCase() }} or change; they can't keep classes to an inspection.</p>
                  }
                  @if (shown === current && (open.length || decided.length)) {
                    <section class="ws-form__section proposals">
                      <h2>Proposed changes{{ open.length ? ' (' + open.length + ' waiting)' : '' }}</h2>
                      @if (open.length) {
                        <p class="hint">From inspection teams. Accepting one makes a new version ({{ nextLabel }}); new {{ org.terms.inspection.plural.toLowerCase() }} then use it.
                          @if (!org.managesStandards) {
                            <span> Your owners, admins and standards reviewers decide.</span>
                          }</p>
                        }
                        @for (p of open; track p) {
                          <div class="proposal">
                            <div class="proposal__head">
                              <span class="kind kind--{{ p.kind }}">{{ p.kind === 'add' ? 'Addition' : 'Change' }}</span>
                              <b>{{ p.kind === 'add' ? p.proposed.name : (p.original?.name || p.proposed.name) }}</b>
                              <span class="muted">from <a [routerLink]="['/dashboard/projects', p.projectId, 'classes']">{{ p.projectName || 'an inspection' }}</a>
                            {{ p.proposedByName ? '· ' + p.proposedByName : '' }} · {{ date(p.proposedAt) }} · made with {{ versionOf(p.profileVersion) }}</span>
                          </div>
                          @if (p.kind === 'change') {
                            <table class="diff">
                              <tr><th></th><th>In the standard</th><th>Proposed</th></tr>
                              @for (f of p.changes; track f) {
                                <tr><td class="muted">{{ fieldLabel(f) }}</td>
                                <td>{{ show(f, p.original && p.original[f]) }}</td><td class="new">{{ show(f, p.proposed[f]) }}</td></tr>
                              }
                            </table>
                          }
                          @if (p.kind === 'add') {
                            <table class="diff">
                              <tr><td class="muted">Description</td><td class="new">{{ p.proposed.description || '—' }}</td></tr>
                              <tr><td class="muted">Levels</td><td class="new">{{ show('levels', p.proposed.levels) }}@if (sameAsScale(p.proposed.levels)) {
                              <span class="muted"> (the profile's scale)</span>
                            }</td></tr>
                          </table>
                        }
                        @if (p.kind === 'change' && p.profileVersion !== current.version && changedSince(p)) {
                          <p class="muted">
                          This class has changed since {{ versionOf(p.profileVersion) }}, which the inspection used; check the proposal against the current wording.</p>
                        }
                        <!-- deciding -->
                        @if (org.managesStandards && review?.p !== p) {
                          <div class="decide">
                            <button mat-flat-button class="ws-primary-action" (click)="accept(p)" [disabled]="busy">Accept</button>
                            <button mat-stroked-button (click)="startReview(p, 'edit')" [disabled]="busy">Edit, then accept</button>
                            @if (p.kind === 'add') {
                              <button mat-stroked-button (click)="startReview(p, 'merge')" [disabled]="busy">Same as an existing class</button>
                            }
                            <button mat-button color="warn" (click)="startReview(p, 'reject')" [disabled]="busy">Reject</button>
                          </div>
                        }
                        @if (review?.p === p) {
                          <form class="review" (ngSubmit)="finishReview()" #rf="ngForm">
                            @if (review.mode === 'edit') {
                              <div class="edit-row">
                                <mat-form-field appearance="outline" class="w-name"><input matInput name="rn" [(ngModel)]="review.name" required placeholder="Name" aria-label="Name"></mat-form-field>
                                <mat-form-field appearance="outline" class="grow"><input matInput name="rd" [(ngModel)]="review.description" placeholder="Description" aria-label="Description"></mat-form-field>
                              </div>
                              @for (l of review.levels; track l; let i = $index) {
                                <div class="edit-row level">
                                  <span class="num">{{ l.level }}</span>
                                  <mat-form-field appearance="outline" class="w-label"><input matInput [name]="'rl' + i" [(ngModel)]="l.label" required placeholder="Label" aria-label="Label"></mat-form-field>
                                  <mat-form-field appearance="outline" class="grow"><input matInput [name]="'ra' + i" [(ngModel)]="l.action" placeholder="Action" aria-label="Action"></mat-form-field>
                                  <mat-form-field appearance="outline" class="w-cond">
                                    <mat-select [name]="'rc' + i" [(ngModel)]="l.condition" aria-label="Counts as">
                                      @for (c of conditionKeys; track c) {
                                        <mat-option [value]="c">{{ cond(c).label }}</mat-option>
                                      }
                                    </mat-select>
                                  </mat-form-field>
                                </div>
                              }
                              @if (!sameAsScale(review.levels)) {
                                <p class="warn">These levels differ from the profile's scale, so the class keeps its own.
                                "Counts as" decides how its findings show on dashboards.</p>
                              }
                            }
                            @if (review.mode === 'reject') {
                              <div class="edit-row">
                                <span class="muted">The inspection keeps it, counted under</span>
                                <mat-form-field appearance="outline" class="w-name">
                                  <mat-select name="ru" [(ngModel)]="review.rollsUpTo" aria-label="Falls under">
                                    <mat-option [value]="null">None of these</mat-option>
                                    @for (d of activeClasses(current); track d) {
                                      <mat-option [value]="d.key">{{ d.name }}</mat-option>
                                    }
                                  </mat-select>
                                </mat-form-field>
                              </div>
                            }
                            @if (review.mode === 'merge') {
                              <div class="edit-row">
                                <span class="muted">Same as</span>
                                <mat-form-field appearance="outline" class="w-name">
                                  <mat-select name="rm" [(ngModel)]="review.mergeInto" required aria-label="Existing class">
                                    @for (d of activeClasses(current); track d) {
                                      <mat-option [value]="d.key">{{ d.name }}</mat-option>
                                    }
                                  </mat-select>
                                </mat-form-field>
                              </div>
                            }
                            <div class="edit-row">
                              <mat-form-field appearance="outline" class="grow"><input matInput name="note" [(ngModel)]="review.note" [required]="review.mode === 'reject'"
                              maxlength="300" [placeholder]="review.mode === 'reject' ? 'Why (the inspection team sees this)' : 'Note (optional)'" aria-label="Note"></mat-form-field>
                            </div>
                            <div class="decide">
                              <button mat-flat-button class="ws-primary-action" type="submit" [disabled]="!rf.valid || busy">
                              {{ review.mode === 'reject' ? 'Reject' : review.mode === 'merge' ? 'Record as the same' : 'Accept as ' + nextLabel }}</button>
                              <button mat-button type="button" (click)="review = null">Cancel</button>
                            </div>
                          </form>
                        }
                      </div>
                    }
                    @if (decided.length) {
                      <details class="decided">
                        <summary>Decided ({{ decided.length }})</summary>
                        @for (p of decided; track p) {
                          <div class="row-item">
                            <b>{{ p.proposed.name }}</b>
                            <span class="kind kind--{{ p.status }}">{{ statusText(p) }}</span>
                            <span class="muted">{{ p.projectName }} · {{ date(p.decidedAt) }}{{ p.decisionNote ? ' · ' + p.decisionNote : '' }}</span>
                          </div>
                        }
                      </details>
                    }
                  </section>
                }
                @if (shown === current && localGroups.length) {
                  <section class="ws-form__section">
                    <h2>Kept to inspections ({{ localGroups.length }})</h2>
                    <p class="hint">{{ org.terms.defectClass.plural }} inspection teams kept to their inspection, counted under a standard class. Ones used in
                    {{ candidateAt }} or more inspections are marked as candidates for the standard.</p>
                    @for (g of localGroups; track g) {
                      <div class="class-item">
                        <div class="row-item">
                          <b>{{ g.name }}</b>
                          @if (g.inspections >= candidateAt) {
                            <span class="kind kind--open">Candidate for the standard</span>
                          }
                          <span class="muted">{{ g.inspections }} inspection{{ g.inspections === 1 ? '' : 's' }} · {{ g.underText }}</span>
                          @if (g.reasons) {
                            <span class="muted">{{ g.reasons }}</span>
                          }
                          @if (org.managesStandards) {
                            <button mat-stroked-button class="take" (click)="takeIntoStandard(g)" [disabled]="busy">Add to the standard</button>
                          }
                        </div>
                      </div>
                    }
                  </section>
                }
                <section class="ws-form__section">
                  <h2>About</h2>
                  <p class="text">{{ shown.summary }}</p>
                  <dl class="facts">
                    <div><dt>Asset types</dt><dd>{{ classNames(shown) }}</dd></div>
                    <div><dt>{{ org.label('asset', true) }} using it</dt><dd>{{ assetsUsing }}</dd></div>
                    <div><dt>Keep data for</dt><dd>{{ shown.retentionYears ? shown.retentionYears + ' years' : 'Not set' }}</dd></div>
                    <div><dt>Report sections</dt><dd>{{ (shown.report?.sections || []).join(' · ') || 'Not set' }}</dd></div>
                  </dl>
                  @if (shown.note) {
                    <p class="note-box">{{ shown.note }}</p>
                  }
                </section>
                <section class="ws-form__section">
                  <h2>Inspection types ({{ shown.inspectionTypes?.length || 0 }})</h2>
                  @if (!shown.inspectionTypes?.length) {
                    <p class="hint">None in this version. New {{ org.terms.inspection.plural.toLowerCase() }} offer the library profile's
                    inspection types until this profile takes a library version that has them.</p>
                  }
                  @if (shown.inspectionTypes?.length) {
                    <table class="grid-table">
                      <tr><th>Type</th><th>Methods</th><th>What it is</th></tr>
                      @for (t of shown.inspectionTypes; track t) {
                        <tr><td><b>{{ t.title }}</b></td><td>{{ methodsTextOf(t.methods) }}</td><td>{{ t.summary }}</td></tr>
                      }
                    </table>
                  }
                </section>
                <section class="ws-form__section">
                  <h2>Severity: {{ shown.severityScale?.name }}</h2>
                  <table class="grid-table">
                    <tr><th>Level</th><th>Label</th><th>Meaning</th><th>Action</th><th>Counts as</th></tr>
                    @for (l of shown.severityScale?.levels; track l) {
                      <tr>
                        <td>{{ l.level }}</td><td><b>{{ l.label }}</b></td><td>{{ l.description }}</td><td>{{ l.action }}</td>
                        <td><span class="chip" [style.background]="cond(l.condition).colour" [style.color]="ink(cond(l.condition).colour)">{{ cond(l.condition).label }}</span></td>
                      </tr>
                    }
                  </table>
                </section>
                <section class="ws-form__section">
                  <h2>{{ org.terms.defectClass.plural }} ({{ activeClasses(shown).length }})</h2>
                  @if (shownLibrary) {
                    <p class="hint">Compared with the Oceans AI library v{{ shownLibrary.version }}:
                      <span class="origin origin--original">Original</span> as in the standard,
                      <span class="origin origin--modified">Modified</span> changed by your organisation,
                      <span class="origin origin--added">Added</span> by your organisation.
                      <span class="origin origin--addon">Add-on</span> marks a class that no standard names.</p>
                    }
                    @for (d of activeClasses(shown); track d) {
                      <div class="class-item">
                        <div class="row-item">
                          <b>{{ d.name }}</b>
                          @if (originOf(d); as o) {
                            @if (shownLibrary || o.origin === 'added') {
                              <span class="origin origin--{{ o.origin }}">{{ originText[o.origin] }}</span>
                            }
                            @if (o.origin === 'modified') {
                              <button type="button" class="link" (click)="toggleCompare(d.key)">
                              {{ comparing.has(d.key) ? 'Hide' : 'Compare with original' }}</button>
                            }
                          }
                          @if (d.addOn) {
                            <span class="origin origin--addon" data-part="class-add-on" matTooltip="Not from any standard: an extra class to record what the standards don't name">Add-on</span>
                          }
                          <span class="muted">{{ d.description }}</span>
                          @if (d.reference) {
                            <span class="muted" data-part="class-reference">From: {{ d.reference }}</span>
                          }
                          @if (d.components?.length) {
                            <span class="muted">On: {{ componentNames(shown, d.components) }}</span>
                          }
                          <span class="muted">Applies to: {{ methodsOf(d) }}</span>
                          @if (d.levels?.length) {
                            <span class="muted">Own levels: {{ show('levels', d.levels) }}</span>
                          }
                        </div>
                        @if (d.addedFrom || d.changedFrom) {
                          <div class="provenance muted">
                            @if (d.addedFrom; as a) {
                              Added from {{ a.projectName || 'an inspection' }}{{ a.byName ? ', proposed by ' + a.byName : '' }}{{ a.at ? ' · ' + date(a.at) : '' }}
                            }
                            @if (!d.addedFrom && d.changedFrom; as c) {
                              Changed from {{ c.projectName || 'an inspection' }}{{ c.byName ? ', proposed by ' + c.byName : '' }}{{ c.at ? ' · ' + date(c.at) : '' }}
                            }
                          </div>
                        }
                        @if (comparing.has(d.key) && originOf(d); as o) {
                          <table class="diff">
                            <tr><th></th><th>Oceans AI v{{ shownLibrary.version }}</th><th>Yours</th></tr>
                            @for (f of o.changed; track f) {
                              <tr><td class="muted">{{ fieldLabel(f) }}</td>
                              <td>{{ showClassField(shownLibrary, o.original, f) }}</td><td class="new">{{ showClassField(shown, d, f) }}</td></tr>
                            }
                          </table>
                        }
                      </div>
                    }
                    @if (retiredClasses(shown).length) {
                      <details class="decided">
                        <summary>Retired ({{ retiredClasses(shown).length }})</summary>
                        <p class="hint">Not offered to new {{ org.terms.inspection.plural.toLowerCase() }}; older ones still use them.</p>
                        @for (d of retiredClasses(shown); track d) {
                          <div class="row-item retired"><b>{{ d.name }}</b><span class="muted">{{ d.description }}</span></div>
                        }
                      </details>
                    }
                  </section>
                  <section class="ws-form__section">
                    <h2>Components ({{ shown.components?.length }})</h2>
                    <p class="hint">They become an {{ org.label('asset').toLowerCase() }}'s starting tags (Tags & data map), with the data each one captures.</p>
                    @for (c of tree(shown); track c) {
                      <div class="row-item comp" [style.padding-left.px]="4 + c.depth * 20">
                        <b>{{ c.item.name }}</b>
                        <span class="streams">@for (s of c.item.streams; track s) {
                          <span class="stream">{{ streamText(s) }}</span>
                        }</span>
                      </div>
                    }
                  </section>
                  <section class="ws-form__section thermal-view">
                    <h2>Thermal limits</h2>
                    @if (hasThermal(shown)) {
                      <p>{{ thermalText(shown.thermal) || 'No limit for the whole asset type.' }}</p>
                      @if (shown.thermal?.hotspotClass) {
                        <p class="hint">Hotspots are filed as {{ className(shown, shown.thermal.hotspotClass) }}.</p>
                      }
                      @if (shown.thermal) {
                        <p class="hint">Severity by temperature difference: {{ bandsText(shown) }}. Spots under {{ shown.thermal.minAreaPx || 4 }} pixels are ignored.</p>
                      }
                      @for (c of thermalComponents(shown); track c) {
                        <div class="row-item"><b>{{ c.name }}</b><span class="muted">{{ thermalText(c.thermal) }}</span></div>
                      }
                    } @else {
                      <p class="hint">Not set: thermal images of this asset type are only scanned where an {{ org.terms.inspection.singular.toLowerCase() }}
                      (its normal range) or a tag sets a limit.</p>
                    }
                    @if (shown.thermal?.pv; as pv) {
                      <h3 class="pv-h">PV thermography (data sets are scanned as a whole)</h3>
                      <p class="pv-set"><b>{{ pv.ruleSet?.title || 'IEA-PVPS T13-10:2018 guidance' }}</b>@if (pv.ruleSet?.version) {
                      <span> v{{ pv.ruleSet.version }}</span>
                    }
                    @if (pv.ruleSet?.custom) {
                      <span class="chip-custom" title="Values changed from the published rule set">Adjusted by your organisation</span>
                    }</p>
                    <p class="hint">Source: {{ pv.ruleSet?.source || pv.source || 'not named' }}@if (pv.ruleSet?.licence) {
                      <span> · {{ pv.ruleSet.licence }}</span>
                    }</p>
                    @if (pv.ruleSet?.declaration?.holdsLicence) {
                      <p class="hint" data-part="declared">Values entered from your licensed copy ({{ pv.ruleSet.declaration.edition }}),
                        declared by {{ pv.ruleSet.declaration.byName || 'your standards keeper' }}{{ pv.ruleSet.declaration.at ? ' on ' + (pv.ruleSet.declaration.at | date:'d MMM y') : '' }}.</p>
                    }
                    @if (pvProblems(pv, shown).length) {
                      <p class="pv-problems"><mat-icon>warning</mat-icon>
                    Data sets can't be scanned with this rule set yet: {{ pvProblems(pv, shown).join('; ') }}.</p>
                  }
                  <p>Recommended irradiance from {{ pv.minIrradiance }} W/m²; differences {{ pv.projectToNominal ? 'projected to ' + pv.nominalIrradiance + ' W/m²' : 'not projected' }}
                    ({{ pv.assumedIrradiance ? 'assuming ' + pv.assumedIrradiance + ' W/m² when none is recorded' : 'not projected when no irradiance is recorded' }});
                  real from {{ pv.minDeltaT }} K; natural gradients up to {{ pv.naturalGradient }} K; investigate when more than {{ pv.maxAbnormalShare * 100 | number:'1.0-0' }} % of modules are abnormal.</p>
                  <table class="pv-rules">
                    <tr><th>Pattern</th><th>From</th><th>Action</th><th>Level</th><th>Filed as</th></tr>
                    @for (r of pvRules(pv); track r.key) {
                      @for (b of r.bands; track b) {
                        <tr><td>{{ r.label }}</td><td>{{ b.min }} K</td><td>{{ actionText(b.action) }}</td><td>{{ levelLabel(b.level) }}</td><td>{{ className(shown, r.class) || r.class }}</td></tr>
                      }
                    }
                  </table>
                }
              </section>
              <section class="ws-form__section">
                <h2>Informed by</h2>
                <p class="hint">Each inspection chooses which of these it applies.</p>
                @for (r of shown.references; track r) {
                  <div class="row-item" [attr.data-reference]="r.code"><b>{{ r.code }}</b><span class="muted">{{ r.title }}</span>
                    <span class="ref-use">{{ r.always ? 'Always applied' : r.byDefault === false ? 'Optional' : 'Ticked for new inspections' }}@if (r.subclasses?.length) {<span data-part="ref-only"> · only for {{ r.subclasses.join(', ') }}</span>}</span></div>
                }
              </section>
              <section class="ws-form__section">
                <h2>Versions</h2>
                @for (v of versions; track v) {
                  <a class="row-item version-row" [routerLink]="[]" [queryParams]="v === current ? {} : { v: v.version }" [class.selected]="v === shown">
                    <b>{{ label(v) }}</b><span class="muted">{{ date(v.createdAt) }}{{ v === current ? ' · current' : '' }}</span>
                    <span class="muted">{{ v.changeNote }}</span>
                    @if (v.levelMap) {
                      <span class="muted">Levels: {{ mapText(v) }}</span>
                    }
                  </a>
                }
              </section>
            </div>
          }
          <!-- editing -->
          @if (editing) {
            <form class="ws-body ws-form wide-form" (ngSubmit)="save()" #f="ngForm">
              <section class="ws-form__section">
                <h2>About</h2>
                <div class="ws-form__grid">
                  <div class="field wide"><label class="dlg-label">Title</label>
                  <mat-form-field appearance="outline"><input matInput name="title" [(ngModel)]="draft.title" required maxlength="120"></mat-form-field></div>
                  <div class="field wide"><label class="dlg-label">Summary</label>
                  <mat-form-field appearance="outline"><textarea matInput name="summary" [(ngModel)]="draft.summary" rows="2" maxlength="600"></textarea></mat-form-field></div>
                  <div class="field"><label class="dlg-label">Asset types</label>
                  <mat-form-field appearance="outline">
                    <mat-select name="assetClasses" [(ngModel)]="draft.assetClasses" multiple required aria-label="Asset types">
                      @for (g of classGroups; track g) {
                        <mat-optgroup [label]="g.name">
                          @for (c of g.classes; track c) {
                            <mat-option [value]="c.id">{{ c.word.singular }}</mat-option>
                          }
                        </mat-optgroup>
                      }
                    </mat-select>
                  </mat-form-field></div>
                  <div class="field"><label class="dlg-label">Keep data for (years)</label>
                  <mat-form-field appearance="outline"><input matInput type="number" name="retention" [(ngModel)]="draft.retentionYears" min="1" max="100"></mat-form-field></div>
                  <div class="field wide"><label class="dlg-label">Report sections (one per line)</label>
                  <mat-form-field appearance="outline"><textarea matInput name="sections" [(ngModel)]="sectionsText" rows="4"></textarea></mat-form-field></div>
                </div>
              </section>
              <section class="ws-form__section">
                <h2>Severity scale</h2>
                <div class="ws-form__grid"><div class="field wide"><label class="dlg-label">Name</label>
                <mat-form-field appearance="outline"><input matInput name="scaleName" [(ngModel)]="draft.severityScale.name" required></mat-form-field></div></div>
                @for (l of draft.severityScale.levels; track l; let i = $index) {
                  <div class="edit-row level">
                    <span class="num">{{ l.level }}</span>
                    <mat-form-field appearance="outline" class="w-label"><input matInput [name]="'ll' + i" [(ngModel)]="l.label" required placeholder="Label" aria-label="Label"></mat-form-field>
                    <mat-form-field appearance="outline" class="grow"><input matInput [name]="'ld' + i" [(ngModel)]="l.description" placeholder="Meaning" aria-label="Meaning"></mat-form-field>
                    <mat-form-field appearance="outline" class="grow"><input matInput [name]="'la' + i" [(ngModel)]="l.action" placeholder="Action" aria-label="Action"></mat-form-field>
                    <mat-form-field appearance="outline" class="w-cond">
                      <mat-select [name]="'lc' + i" [(ngModel)]="l.condition" aria-label="Counts as">
                        @for (c of conditionKeys; track c) {
                          <mat-option [value]="c">{{ cond(c).label }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                    <button mat-icon-button type="button" (click)="moveLevel(i, -1)" [disabled]="i === 0" aria-label="Less severe"><mat-icon>arrow_upward</mat-icon></button>
                    <button mat-icon-button type="button" (click)="moveLevel(i, 1)" [disabled]="i === draft.severityScale.levels.length - 1" aria-label="More severe"><mat-icon>arrow_downward</mat-icon></button>
                    <button mat-icon-button type="button" (click)="removeLevel(i)" [disabled]="draft.severityScale.levels.length < 2" aria-label="Remove level"><mat-icon>close</mat-icon></button>
                  </div>
                }
                <button mat-button type="button" color="primary" (click)="addLevel()"><mat-icon>add</mat-icon> Add level</button>
                <p class="hint mt-1">"Counts as" decides how a level shows on dashboards and condition colours. Levels run from least to most severe.</p>
                @if (mappingNeeded) {
                  <div class="mapping">
                    <h3>Where {{ label(current) }}'s levels go</h3>
                    <p class="hint">Levels have moved or been removed. Findings keep the level number they were recorded with, so say which new level
                    each old one corresponds to. Inspections already made keep their own version; the mapping is kept with this version for comparing them.</p>
                    @for (old of current.severityScale.levels; track old) {
                      <div class="edit-row">
                        <span class="map-old"><b>{{ old.level }}</b> {{ old.label }}</span><mat-icon class="arrow">arrow_forward</mat-icon>
                        <mat-form-field appearance="outline" class="w-map">
                          <mat-select [name]="'map' + old.level" [(ngModel)]="levelMap[old.level]" required [attr.aria-label]="'New level for ' + old.label">
                            @for (l of draft.severityScale.levels; track l) {
                              <mat-option [value]="l.level">{{ l.level }} {{ l.label }}</mat-option>
                            }
                          </mat-select>
                        </mat-form-field>
                        @if (isRemoved(old.level)) {
                          <span class="muted">removed</span>
                        }
                      </div>
                    }
                  </div>
                }
              </section>
              <section class="ws-form__section">
                <h2>{{ org.terms.defectClass.plural }}</h2>
                <p class="hint">A class already in use is retired rather than removed: older {{ org.terms.inspection.plural.toLowerCase() }} still refer to it.</p>
                @for (d of draft.defectClasses; track d; let i = $index) {
                  <div class="edit-row" [class.retired]="d.retired">
                    <mat-form-field appearance="outline" class="w-name"><input matInput [name]="'dn' + i" [(ngModel)]="d.name" required placeholder="Name" aria-label="Name"></mat-form-field>
                    <mat-form-field appearance="outline" class="grow"><input matInput [name]="'dd' + i" [(ngModel)]="d.description" placeholder="Description" aria-label="Description"></mat-form-field>
                    <mat-form-field appearance="outline" class="w-comps" matTooltip="The standard and damage mechanism it is drawn from, e.g. API 571: wet H₂S damage">
                      <input matInput [name]="'dr' + i" [(ngModel)]="d.reference" maxlength="200" placeholder="From (standard)" aria-label="From (standard)" [attr.data-class-reference]="i"></mat-form-field>
                    <mat-form-field appearance="outline" class="w-methods">
                      <mat-select [name]="'dm' + i" [(ngModel)]="d.methods" multiple required placeholder="Applies to" aria-label="Applies to">
                        @for (m of methods; track m) {
                          <mat-option [value]="m.key">{{ m.label }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                    @if (refCodes.length) {
                      <mat-form-field appearance="outline" class="w-comps">
                        <mat-select [name]="'ds' + i" [(ngModel)]="d.standards" multiple placeholder="Any standard" aria-label="From standards" [attr.data-class-standards]="i">
                          @for (c of refCodes; track c) { <mat-option [value]="c">{{ c }}</mat-option> }
                        </mat-select>
                      </mat-form-field>
                    }
                    <mat-form-field appearance="outline" class="w-comps">
                      <mat-select [name]="'dc' + i" [(ngModel)]="d.components" multiple placeholder="Any component" aria-label="Components">
                        @for (c of draft.components; track c) {
                          <mat-option [value]="c.key">{{ c.name }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                    <label class="add-on" matTooltip="Not from any standard: an extra class to record what the standards don't name">
                      <input type="checkbox" [name]="'da' + i" [(ngModel)]="d.addOn" [attr.data-class-add-on]="i"> Add-on</label>
                    @if (!d.key) {
                      <button mat-icon-button type="button" (click)="draft.defectClasses.splice(i, 1)" aria-label="Remove"><mat-icon>close</mat-icon></button>
                    }
                    @if (d.key) {
                      <button mat-button type="button" class="retire" (click)="d.retired = !d.retired">{{ d.retired ? 'Restore' : 'Retire' }}</button>
                    }
                  </div>
                }
                <button mat-button type="button" color="primary" (click)="addDefectClass()"><mat-icon>add</mat-icon> Add {{ org.terms.defectClass.singular.toLowerCase() }}</button>
              </section>
              <section class="ws-form__section">
                <h2>Components</h2>
                @for (c of draft.components; track c; let i = $index) {
                  <div class="comp-edit">
                    <div class="edit-row">
                      <mat-form-field appearance="outline" class="w-name"><input matInput [name]="'cn' + i" [(ngModel)]="c.name" required placeholder="Name" aria-label="Name"></mat-form-field>
                      <mat-form-field appearance="outline" class="w-parent">
                        <mat-select [name]="'cp' + i" [(ngModel)]="c.parent" placeholder="Top level" aria-label="Part of">
                          <mat-option [value]="null">Top level</mat-option>
                          @for (o of parentOptions(c); track o) {
                            <mat-option [value]="o.key">{{ o.name }}</mat-option>
                          }
                        </mat-select>
                      </mat-form-field>
                      <mat-form-field appearance="outline" class="w-code"><input matInput [name]="'cc' + i" [(ngModel)]="c.code" placeholder="Code (e.g. RDS-PP)" aria-label="Code"></mat-form-field>
                      <span class="grow"></span>
                      <button mat-icon-button type="button" (click)="removeComponent(i)" aria-label="Remove component"><mat-icon>close</mat-icon></button>
                    </div>
                    <div class="streams-edit">
                      @for (s of c.streams; track s; let j = $index) {
                        <span class="stream">{{ streamText(s) }}
                          <button type="button" class="x" (click)="c.streams.splice(j, 1)" aria-label="Remove">×</button></span>
                        }
                        @if (adding === c) {
                          <mat-form-field appearance="outline" class="w-type">
                            <mat-select [name]="'nt' + i" [(ngModel)]="newStream.type" aria-label="Kind of data">
                              <mat-option value="findings">Inspection findings</mat-option><mat-option value="timeseries">Readings</mat-option><mat-option value="events">Events</mat-option>
                            </mat-select>
                          </mat-form-field>
                          @if (newStream.type !== 'findings') {
                            <mat-form-field appearance="outline" class="w-sname"><input matInput [name]="'nn' + i" [(ngModel)]="newStream.name" placeholder="Name" aria-label="Name"></mat-form-field>
                          }
                          @if (newStream.type === 'timeseries') {
                            <mat-form-field appearance="outline" class="w-unit"><input matInput [name]="'nu' + i" [(ngModel)]="newStream.unit" placeholder="Unit" aria-label="Unit"></mat-form-field>
                          }
                          <button mat-button type="button" color="primary" (click)="addStream(c)">Add</button>
                        }
                        @if (adding !== c) {
                          <button mat-button type="button" class="add-data" (click)="adding = c; newStream = { type: 'timeseries', name: '', unit: '' }">+ data</button>
                        }
                      </div>
                    </div>
                  }
                  <button mat-button type="button" color="primary" (click)="addComponent()"><mat-icon>add</mat-icon> Add component</button>
                </section>
                <section class="ws-form__section">
                  <h2>Thermal limits</h2>
                  <p class="hint">A spot hotter than the limit, or more than the difference above the image's median temperature, is a hotspot for the
                  thermal scan. Components can have their own; a tag's own limit (Tags & data map) comes first.</p>
                  <div class="edit-row">
                    <mat-form-field appearance="outline" class="w-code"><input matInput type="number" name="tMax" [(ngModel)]="draft.thermal.maxTemp" placeholder="Hotter than °C" aria-label="Hotter than (°C)"></mat-form-field>
                    <mat-form-field appearance="outline" class="w-code"><input matInput type="number" name="tDelta" [(ngModel)]="draft.thermal.maxDeltaT" placeholder="Above median K" aria-label="More than this above the median (K)"></mat-form-field>
                    <mat-form-field appearance="outline" class="w-code"><input matInput type="number" name="tArea" [(ngModel)]="draft.thermal.minAreaPx" placeholder="Smallest spot px" aria-label="Smallest spot (pixels)"></mat-form-field>
                    <mat-form-field appearance="outline" class="w-parent">
                      <mat-select name="tClass" [(ngModel)]="draft.thermal.hotspotClass" placeholder="Filed as" aria-label="Hotspots filed as">
                        <mat-option [value]="null">"Hotspot" (added to the {{ org.terms.inspection.singular.toLowerCase() }})</mat-option>
                        @for (d of draft.defectClasses; track d) {
                          <mat-option [value]="d.key">{{ d.name }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                  </div>
                  <p class="hint">Severity from the temperature difference: at least this many K above the median</p>
                  <div class="edit-row">
                    @for (b of draft.thermal.bands; track b; let i = $index) {
                      <span class="band">{{ levelLabel(b.level) }}</span>
                      <mat-form-field appearance="outline" class="w-unit"><input matInput type="number" [name]="'tb' + i" [(ngModel)]="b.minDeltaT" [attr.aria-label]="levelLabel(b.level) + ' from (K)'"></mat-form-field>
                    }
                  </div>
                  <div class="pv-edit">
                    <label class="pv-toggle"><input type="checkbox" [checked]="!!draft.thermal.pv" (change)="togglePv($any($event.target).checked)">
                    PV thermography: scan each data set as a whole, against its normal modules (IEA-PVPS T13-10:2018 guidance)</label>
                    @if (draft.thermal.pv; as pv) {
                      <div class="edit-row">
                        <mat-form-field appearance="outline" class="w-parent"><mat-label>Start from a published rule set</mat-label>
                        <mat-select name="pvFrom" [ngModel]="null" (ngModelChange)="startFrom($event)">
                          @for (r of ruleSets; track r) {
                            <mat-option [value]="r">{{ r.title }} v{{ r.version }}{{ r.template ? ' (values to enter)' : '' }}</mat-option>
                          }
                          </mat-select><mat-hint>Now: {{ pv.ruleSet?.title || 'not from the library' }}{{ pv.ruleSet?.version ? ' v' + pv.ruleSet.version : '' }}</mat-hint></mat-form-field>
                        </div>
                        <div class="edit-row">
                          <mat-form-field appearance="outline" class="w-wide"><mat-label>Source (standard, edition, clauses)</mat-label>
                          <input matInput name="pvSrc" [(ngModel)]="pv.ruleSet.source" required></mat-form-field>
                          <mat-form-field appearance="outline" class="w-wide"><mat-label>Licence or note</mat-label><input matInput name="pvLic" [(ngModel)]="pv.ruleSet.licence"></mat-form-field>
                        </div>
                        @if (pvTemplate(pv)) {
                          <div class="pv-declare" data-part="licence-declaration">
                            <p class="hint"><b>Why the values are empty:</b> {{ pv.ruleSet.title }} is a copyrighted standard, so deepdive doesn't include its
                              values. Enter them below from your organisation's own licensed copy; reports say where they came from.</p>
                            <div class="edit-row">
                              <mat-form-field appearance="outline" class="w-wide"><mat-label>The edition you hold</mat-label>
                              <input matInput name="pvEd" [(ngModel)]="decl(pv).edition" placeholder="e.g. IEC TS 62446-3:2017" data-decl="edition"></mat-form-field>
                              <label class="pv-check"><input type="checkbox" name="pvHold" [(ngModel)]="decl(pv).holdsLicence" data-decl="holds">
                                Our organisation holds a licensed copy of this edition, and the values entered here are taken from it</label>
                            </div>
                          </div>
                        }
                        <div class="edit-row">
                          <mat-form-field appearance="outline" class="w-code"><mat-label>Min. irradiance W/m²</mat-label><input matInput type="number" name="pvIrr" [(ngModel)]="pv.minIrradiance"></mat-form-field>
                          <mat-form-field appearance="outline" class="w-code"><mat-label>Project to W/m²</mat-label><input matInput type="number" name="pvNom" [(ngModel)]="pv.nominalIrradiance"></mat-form-field>
                          <label class="pv-check"><input type="checkbox" name="pvProj" [(ngModel)]="pv.projectToNominal"> Project differences</label>
                          <mat-form-field appearance="outline" class="w-code"><mat-label>Assume W/m² if none</mat-label><input matInput type="number" name="pvAss" [(ngModel)]="pv.assumedIrradiance" placeholder="(don't project)"></mat-form-field>
                        </div>
                        <div class="edit-row">
                          <mat-form-field appearance="outline" class="w-code"><mat-label>Real from K</mat-label><input matInput type="number" name="pvMin" [(ngModel)]="pv.minDeltaT"></mat-form-field>
                          <mat-form-field appearance="outline" class="w-code"><mat-label>Natural gradient K</mat-label><input matInput type="number" name="pvNat" [(ngModel)]="pv.naturalGradient"></mat-form-field>
                          <mat-form-field appearance="outline" class="w-code"><mat-label>Investigate above %</mat-label><input matInput type="number" name="pvShare" [ngModel]="pv.maxAbnormalShare * 100" (ngModelChange)="pv.maxAbnormalShare = $event / 100"></mat-form-field>
                        </div>
                        @for (r of pvRules(pv); track r.key; let i = $index) {
                          <div class="edit-row pv-rule">
                            <span class="w-name band">{{ r.label }}</span>
                            @for (b of r.bands; track b; let j = $index) {
                              <mat-form-field appearance="outline" class="w-unit"><mat-label>From K</mat-label><input matInput type="number" [name]="'pvb' + i + j" [(ngModel)]="b.min"></mat-form-field>
                              <mat-form-field appearance="outline" class="w-code"><mat-label>{{ actionText(b.action) }}</mat-label>
                              <mat-select [name]="'pvl' + i + j" [(ngModel)]="b.level">@for (l of draft.severityScale.levels; track l) {
                                <mat-option [value]="l.level">{{ l.label }}</mat-option>
                              }</mat-select></mat-form-field>
                            }
                            <mat-form-field appearance="outline" class="w-parent"><mat-label>Filed as</mat-label>
                            <mat-select [name]="'pvc' + i" [(ngModel)]="r.rule.class">@for (d of draft.defectClasses; track d) {
                              <mat-option [value]="d.key">{{ d.name }}</mat-option>
                            }</mat-select></mat-form-field>
                          </div>
                        }
                        @if (pvProblems(pv, draft).length) {
                          <p class="pv-problems"><mat-icon>warning</mat-icon>
                        You can save this, but data sets can't be scanned with it until: {{ pvProblems(pv, draft).join('; ') }}.</p>
                      }
                    }
                  </div>
                  <p class="hint">Components with their own limits</p>
                  @for (c of draft.components; track c; let i = $index) {
                    <div class="edit-row">
                      <span class="w-name band">{{ c.name || 'New component' }}</span>
                      <mat-form-field appearance="outline" class="w-code"><input matInput type="number" [name]="'ctm' + i" [(ngModel)]="c.thermal.maxTemp" placeholder="Hotter than °C" [attr.aria-label]="c.name + ' hotter than (°C)'"></mat-form-field>
                      <mat-form-field appearance="outline" class="w-code"><input matInput type="number" [name]="'ctd' + i" [(ngModel)]="c.thermal.maxDeltaT" placeholder="Above median K" [attr.aria-label]="c.name + ' above the median (K)'"></mat-form-field>
                    </div>
                  }
                </section>
                <section class="ws-form__section">
                  <h2>Informed by</h2>
                  <p class="hint">Each inspection chooses which of these it applies. <b>Always applied</b>: every inspection with this profile
                    (your own procedure, say); <b>ticked for new inspections</b>: chosen unless someone unticks it.</p>
                  @for (r of draft.references; track r; let i = $index) {
                    <div class="edit-row" [attr.data-edit-reference]="i">
                      <mat-form-field appearance="outline" class="w-name"><input matInput [name]="'rc' + i" [(ngModel)]="r.code" required placeholder="Code" aria-label="Code"></mat-form-field>
                      <mat-form-field appearance="outline" class="grow"><input matInput [name]="'rt' + i" [(ngModel)]="r.title" placeholder="Title" aria-label="Title"></mat-form-field>
                      <label class="ref-flag"><input type="checkbox" [name]="'ra' + i" [(ngModel)]="r.always" data-part="ref-always"> Always applied</label>
                      <label class="ref-flag"><input type="checkbox" [name]="'rd' + i" [ngModel]="r.always || r.byDefault !== false" (ngModelChange)="r.byDefault = $event"
                        [disabled]="!!r.always" data-part="ref-default"> Ticked for new inspections</label>
                      @if (subclassChoices(r).length) {
                        <mat-form-field appearance="outline" class="w-sub"><mat-select multiple [name]="'rs' + i" [(ngModel)]="r.subclasses" placeholder="All subclasses"
                          aria-label="Only for these subclasses" data-part="ref-subclasses" title="Offered only for assets of these subclasses (an asset without one gets them all)">
                          @for (x of subclassChoices(r); track x) { <mat-option [value]="x">{{ x }}</mat-option> }
                        </mat-select></mat-form-field>
                      }
                      <button mat-icon-button type="button" (click)="draft.references.splice(i, 1)" aria-label="Remove"><mat-icon>close</mat-icon></button>
                    </div>
                  }
                  <button mat-button type="button" color="primary" (click)="draft.references.push({ code: '', title: '' })"><mat-icon>add</mat-icon> Add reference</button>
                  @if (packStandards.length) {
                    <select class="ref-pick" (change)="addStandard($any($event.target).value); $any($event.target).value = ''" aria-label="Add one of your packs' standards" data-part="pick-standard">
                      <option value="">Add from your packs' standards…</option>
                      @for (st of packStandards; track st.code) { <option [value]="st.code">{{ st.code }} · {{ st.title }}</option> }
                    </select>
                  }
                </section>
                <section class="ws-form__section">
                  <h2>What changed</h2>
                  <div class="ws-form__grid"><div class="field wide"><label class="dlg-label">Note for this version</label>
                  <mat-form-field appearance="outline"><input matInput name="changeNote" [(ngModel)]="changeNote" required maxlength="300" placeholder="e.g. Added bolt torque readings to flanges"></mat-form-field></div></div>
                  <p class="hint">Saving makes version {{ nextLabel }}. {{ org.terms.inspection.plural }} already made keep the version they used.</p>
                </section>
                <div class="ws-form__actions">
                  @if (error) {
                    <span class="error">{{ error }}</span>
                  }
                  <button mat-button type="button" (click)="editing = false">Cancel</button>
                  <button mat-flat-button class="save-button" type="submit" [disabled]="!f.valid || saving">{{ saving ? 'Saving…' : 'Save version ' + nextLabel }}</button>
                </div>
              </form>
            }
            <!-- taking a library update -->
            @if (merging) {
              <div class="ws-body ws-form wide-form">
                <section class="ws-form__section">
                  <h2>Update to Oceans AI library v{{ libraryUpdate.version }}</h2>
                  <p class="hint">Compared with library v{{ current.basedOn?.version }}, which your {{ label(current) }} is based on. Your own additions and changes are kept;
                    library changes to things you haven't changed are taken. Where both changed the same thing, choose below.
                  Saving makes version v{{ libraryUpdate.version }}.0; older versions stay as they are for the {{ org.terms.inspection.plural.toLowerCase() }} that used them.</p>
                  @if (!plan.length) {
                    <p class="hint">Nothing differs.</p>
                  }
                  @for (i of plan; track i) {
                    <div class="merge-item" [class.conflict]="i.outcome === 'conflict'">
                      <div class="row-item">
                        <b>{{ i.label }}</b>
                        <span class="muted">{{ i.kind === 'section' ? 'Section' : org.terms.defectClass.singular }}</span>
                        <span class="kind kind--{{ i.outcome }}">{{ outcomeText[i.outcome] }}</span>
                      </div>
                      @if (i.conflicts.length) {
                        <table class="diff">
                          <tr><th></th><th>Keep yours</th><th>Take the library's</th></tr>
                          @for (c of i.conflicts; track c; let n = $index) {
                            <tr>
                              <td class="muted">{{ fieldLabel(c.field) }}</td>
                              <td><label class="pick"><input type="radio" [name]="i.id + n" value="ours" [(ngModel)]="c.choice"> {{ showMerge(i, c.field, c.ours) }}</label></td>
                              <td><label class="pick"><input type="radio" [name]="i.id + n" value="theirs" [(ngModel)]="c.choice"> {{ showMerge(i, c.field, c.theirs) }}</label></td>
                            </tr>
                          }
                        </table>
                      }
                      @if (i.outcome === 'removed-library') {
                        <div class="pick-row">
                          <label class="pick"><input type="radio" [name]="i.id" [value]="true" [(ngModel)]="i.keep"> Keep it as your own class</label>
                          <label class="pick"><input type="radio" [name]="i.id" [value]="false" [(ngModel)]="i.keep"> Retire it</label>
                        </div>
                      }
                    </div>
                  }
                </section>
                <div class="ws-form__actions">
                  @if (error) {
                    <span class="error">{{ error }}</span>
                  }
                  <button mat-button type="button" (click)="merging = false">Cancel</button>
                  <button mat-flat-button class="save-button" (click)="saveMerge()" [disabled]="saving">{{ saving ? 'Saving…' : 'Save version v' + libraryUpdate.version + '.0' }}</button>
                </div>
              </div>
            }
          </div>
        }
        @if (loaded && !shown) {
          <div class="ws-body"><div class="ws-empty"><h2>Profile not found</h2>
          <a routerLink="/dashboard/admin/profiles">All profiles</a></div></div>
        }`,
    styles: [`
    .off { color: var(--dd-critical, #c62828); }
    .ref-pick { margin-left: 8px; font: inherit; font-size: 0.85rem; padding: 4px 6px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); color: var(--dd-ink); max-width: 360px; }
    .pv-set { margin: 0; font-size: 0.86rem; } .chip-custom { margin-left: 8px; font-size: 0.72rem; padding: 1px 8px; border-radius: 10px; background: var(--dd-watch-soft); color: var(--dd-watch); }
    .pv-problems { display: flex; gap: 6px; align-items: flex-start; font-size: 0.82rem; color: var(--dd-watch); background: var(--dd-watch-soft); padding: 6px 10px; border-radius: 6px; }
    .pv-problems mat-icon { font-size: 18px; width: 18px; height: 18px; flex: none; }
    .pv-h { font-size: 0.9rem; font-weight: 600; margin: 12px 0 2px; }
    .pv-rules { font-size: 0.82rem; border-collapse: collapse; } .pv-rules td, .pv-rules th { padding: 3px 12px 3px 0; border-bottom: 1px solid var(--dd-line); text-align: left; }
    .pv-edit { border-top: 1px solid var(--dd-line); margin-top: 10px; padding-top: 8px; } .pv-toggle, .pv-check { display: flex; gap: 6px; align-items: center; font-size: 0.86rem; margin: 0 0 6px; }
    .wide-form { max-width: 1100px; }
    .text { font-size: 0.88rem; color: var(--dd-ink); }
    .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px 24px; margin: 8px 0 12px; }
    .facts dt { font-size: 0.72rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--dd-ink-2); }
    .facts dd { margin: 2px 0 0; font-size: 0.86rem; }
    .note-box { font-size: 0.8rem; color: var(--dd-watch); background: var(--dd-watch-soft); border-radius: 6px; padding: 8px 12px; }
    .older { font-size: 0.84rem; background: var(--dd-watch-soft); padding: 8px 12px; border-radius: 6px; }
    .grid-table { width: 100%; border-collapse: collapse; font-size: 0.84rem; margin-bottom: 14px; }
    .grid-table th { text-align: left; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--dd-ink-2); padding: 6px; border-bottom: 1px solid var(--dd-line); }
    .grid-table td { padding: 8px 6px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    .chip { display: inline-block; padding: 1px 8px; border-radius: 9px; font-size: 0.72rem; font-weight: 600; }
    .row-item { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; padding: 7px 4px; border-top: 1px solid var(--dd-line); font-size: 0.86rem; color: var(--dd-ink); }
    .row-item b { min-width: 180px; }
    .muted { font-size: 0.8rem; color: var(--dd-ink-2); }
    .version-row:hover, .version-row.selected { background: var(--dd-primary-soft); text-decoration: none; }
    .streams { display: inline-flex; flex-wrap: wrap; gap: 4px; }
    .band { font-size: 0.82rem; color: var(--dd-ink-2); align-self: center; }
    .stream { font-size: 0.72rem; background: var(--dd-primary-soft); color: var(--dd-primary-hover); border-radius: 9px; padding: 1px 8px; }
    .edit-row { display: flex; align-items: center; gap: 8px; }
    .edit-row .grow, .grow { flex: 1; }
    .num { width: 20px; font-weight: 600; text-align: center; }
    .w-label { width: 180px; } .w-cond { width: 130px; } .w-name { width: 220px; } .w-sub { width: 210px; } .w-comps { width: 220px; } .w-methods { width: 170px; }
    .w-parent { width: 200px; } .w-wide { width: 360px; max-width: 100%; } .w-code { width: 160px; } .w-type { width: 170px; } .w-sname { width: 170px; } .w-unit { width: 90px; }
    .comp-edit { border-top: 1px solid var(--dd-line); padding-top: 6px; }
    .streams-edit { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: -10px 0 8px; }
    .streams-edit .x { border: 0; background: none; color: var(--dd-primary-hover); cursor: pointer; padding: 0 0 0 2px; }
    .add-data { font-size: 0.78rem; }
    .inline-icon { font-size: 15px; width: 15px; height: 15px; vertical-align: -2px; }
    .proposal { border: 1px solid var(--dd-line); border-radius: 8px; padding: 10px 12px; margin: 8px 0; }
    .proposal__head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; font-size: 0.88rem; }
    .kind { font-size: 0.7rem; font-weight: 600; border-radius: 9px; padding: 1px 8px; background: var(--dd-raised); color: var(--dd-ink-2); }
    .kind--add, .kind--added-library, .kind--added-ours { background: var(--dd-ok-soft); color: var(--dd-ok); }
    .kind--change, .kind--library, .kind--both { background: var(--dd-primary-soft); color: var(--dd-primary-hover); }
    .kind--conflict, .kind--removed-library, .kind--open { background: var(--dd-watch-soft); color: var(--dd-watch); }
    .kind--accepted { background: var(--dd-ok-soft); color: var(--dd-ok); } .kind--rejected { background: var(--dd-critical-soft); color: var(--dd-critical); }
    .diff { border-collapse: collapse; font-size: 0.82rem; margin: 8px 0 4px; width: 100%; }
    .diff th { text-align: left; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--dd-ink-2); padding: 4px 6px; }
    .diff td { padding: 4px 6px; border-top: 1px solid var(--dd-line); vertical-align: top; } .diff td:first-child { width: 150px; }
    .diff .new { background: var(--dd-ok-soft); }
    .decide { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
    .review { margin-top: 8px; } .warn { font-size: 0.8rem; color: var(--dd-watch); }
    .decided summary { cursor: pointer; font-size: 0.84rem; color: var(--dd-ink-2); margin: 8px 0; }
    .origin { font-size: 0.7rem; font-weight: 600; border-radius: 9px; padding: 1px 8px; }
    .origin--original { background: var(--dd-raised); color: var(--dd-ink-2); } .origin--modified { background: var(--dd-primary-soft); color: var(--dd-primary-hover); }
    .origin--added { background: var(--dd-ok-soft); color: var(--dd-ok); }
    .origin--addon { background: var(--dd-raised); color: var(--dd-ink-2); border: 1px dashed var(--dd-line-strong); }
    .add-on { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; font-size: 13px; }
    .class-item { border-top: 1px solid var(--dd-line); } .class-item .row-item { border-top: 0; }
    .ref-use { margin-left: auto; font-size: 0.78rem; color: var(--dd-ink-2); }
    .ref-flag { display: inline-flex; align-items: center; gap: 4px; font-size: 0.8rem; color: var(--dd-ink-2); white-space: nowrap; margin-right: 8px; }
    .provenance { padding: 0 4px 6px; }
    .link { border: 0; background: none; color: var(--dd-primary); cursor: pointer; font-size: 0.78rem; padding: 0; }
    .retired b, .edit-row.retired input { text-decoration: line-through; color: var(--dd-ink-3); }
    .retire { font-size: 0.78rem; min-width: 72px; }
    .merge-item { border-top: 1px solid var(--dd-line); } .merge-item.conflict { background: var(--dd-watch-soft); }
    .pick { display: flex; gap: 6px; align-items: baseline; font-size: 0.82rem; cursor: pointer; margin: 0; }
    .pick-row { display: flex; gap: 20px; padding: 0 4px 8px; }
    .mapping { background: var(--dd-watch-soft); border-radius: 8px; padding: 10px 12px; margin-top: 10px; }
    .mapping h3 { font-size: 0.88rem; font-weight: 600; margin: 0 0 4px; }
    .map-old { width: 240px; font-size: 0.84rem; } .arrow { color: var(--dd-ink-2); } .w-map { width: 240px; }
    .take { margin-left: auto; font-size: 0.78rem; }
    .save-button { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); min-width: 140px; } .save-button[disabled] { background: var(--dd-raised); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ProfilePageComponent implements OnInit, OnDestroy {
  versions: AssetProfile[] = [];
  methods = METHODS;
  current: AssetProfile;
  shown: AssetProfile;
  libraryUpdate: AssetProfile = null;
  shownLibrary: AssetProfile = null;      // the library version the shown version is based on
  proposals: ProfileProposal[] = [];
  review: { p: ProfileProposal, mode: 'edit' | 'merge' | 'reject', name: string, description: string, levels: SeverityLevel[], note: string,
            mergeInto: string, rollsUpTo: string | null } = null;
  readonly policyKeys: ChangePolicy[] = ['open', 'proposals', 'locked'];
  readonly policyText = POLICY_TEXT;
  readonly candidateAt = 3;
  /** Classes kept to inspections, grouped by name (ones the standard now has are left out). */
  localGroups: { name: string, inspections: number, underText: string, reasons: string, items: InspectionClass[] }[] = [];
  busy = false;
  comparing = new Set<string>();
  merging = false;
  plan: MergeItem[] = [];
  private library: AssetProfile[] = [];
  ruleSets: ThermalRuleSet[] = [];          // latest published thermal rule sets
  private allRuleSets: ThermalRuleSet[] = [];
  readonly originText = { original: 'Original', modified: 'Modified', added: 'Added' };
  readonly outcomeText = { unchanged: 'Same on both', library: 'Library change taken', ours: 'Your change kept', both: 'Both changes combined',
                           'added-library': 'New in the library', 'added-ours': 'Yours, kept', 'removed-library': 'Removed from the library',
                           conflict: 'Both changed: choose' };
  loaded = false;
  editing = false;
  draft: AssetProfile;
  sectionsText = '';
  changeNote = '';
  saving = false;
  error = '';
  adding: ProfileComponent = null;
  newStream: any = {};
  conditionKeys: ConditionKey[] = ['none', 'minor', 'moderate', 'severe'];
  classGroups = INDUSTRY_PRESETS.map(p => ({ name: p.name, classes: ASSET_CLASSES.filter(c => c.presetId === p.id) })).filter(g => g.classes.length);
  private destroy$ = new Subject<void>();

  /** The draft's standards (codes), for the standards a defect class belongs to. */
  get refCodes(): string[] {
    const codes = (this.draft?.references || []).map((r: any) => String(r.code || '').trim()).filter(Boolean);
    const key = codes.join('|');
    if (key !== this.refKey) { this.refKey = key; this.refList = codes; }
    return this.refList;
  }
  private refKey = ''; private refList: string[] = [];
  /** The subclasses a reference can be limited to: those of the profile's classes, and any it names already. */
  subclassChoices(r: any): string[] {
    const all = (this.draft?.assetClasses || []).flatMap((c: string) => subclassesOf(c));
    return [...new Set([...all, ...(r?.subclasses || [])])];
  }

  /** The standards of the organisation's industry packs (P4) and its own (P7) not yet among the draft's references. */
  get packStandards(): { code: string, title: string }[] {
    const have = new Set((this.draft?.references || []).map((r: any) => r.code));
    return this.org.myStandards.filter(st => !have.has(st.code));
  }
  addStandard(code: string): void {
    const st = this.packStandards.find(x => x.code === code);
    if (st && this.draft) { this.draft.references.push({ code: st.code, title: st.title }); }
  }

  constructor(private route: ActivatedRoute, private backend: BackendService, public org: OrgContextService, private ui: UiService,
              private toastr: ToastrService, private confirm: ConfirmDialog) { }

  ngOnInit(): void {
    this.backend.getThermalRuleSets$().pipe(takeUntil(this.destroy$)).subscribe(r => { this.allRuleSets = r; this.ruleSets = latestRuleSets(r); });
    combineLatest([this.route.paramMap, this.route.queryParamMap]).pipe(
      switchMap(([p, q]) => combineLatest([
        // the organisation's settings may still be loading when this page opens directly
        this.backend.orgSettings$.pipe(map(o => o?.id), filter(Boolean), distinctUntilChanged(), switchMap((id: string) => combineLatest([
          this.backend.getOrgProfiles$(id), this.backend.getProfileProposals$(id, p.get('key')), this.backend.getInspectionClasses$(id, p.get('key'))]))),
        this.backend.getProfileLibrary$()])
        .pipe(map(([[mine, proposals, locals], lib]) => ({ key: p.get('key'), v: Number(q.get('v')) || null, mine, proposals, locals, lib })))),
      takeUntil(this.destroy$),
    ).subscribe(({ key, v, mine, proposals, locals, lib }) => {
      this.library = lib;
      this.proposals = proposals.filter(x => x.status !== 'withdrawn')
        .sort((a, b) => this.time(b.decidedAt || b.proposedAt) - this.time(a.decidedAt || a.proposedAt));
      this.versions = mine.filter(x => x.key === key).sort((a, b) => b.version - a.version);
      this.current = this.versions.find(x => x.status === 'active') || this.versions[0];
      this.shown = (v && this.versions.find(x => x.version === v)) || this.current;
      const latest = latestByKey(lib).get(this.current?.basedOn?.key || key);
      this.libraryUpdate = this.current?.basedOn && latest && latest.version > this.current.basedOn.version ? latest : null;
      this.groupLocals(locals);
      this.shownLibrary = this.shown?.basedOn ? lib.find(x => x.key === this.shown.basedOn.key && x.version === this.shown.basedOn.version) || null : null;
      this.loaded = true;
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  cond(k: ConditionKey) { return CONDITIONS[k] || CONDITIONS.unknown; }
  ink(colour: string): string { return inkOn(colour); }
  classNames(p: AssetProfile): string { return (p.assetClasses || []).map(id => findAssetClass(id)?.word.plural || id).join(', '); }
  componentNames(p: AssetProfile, keys: string[]): string { return keys.map(k => p.components.find(c => c.key === k)?.name || k).join(', '); }
  date(t: any): string { const d = t?.toDate ? t.toDate() : t ? new Date(t) : null; return d ? d.toISOString().slice(0, 10) : ''; }
  private time(t: any): number { const d = t?.toDate ? t.toDate() : t ? new Date(t) : null; return d ? d.getTime() : 0; }
  label(p: AssetProfile): string { return versionLabel(p); }
  /** The name the next saved version gets. */
  get nextLabel(): string {
    const c = this.current;
    return c?.basedOn ? `v${c.basedOn.version}.${(c.subVersion ?? c.version - 1) + 1}` : `v${(c?.version || 0) + 1}`;
  }
  versionOf(version: number): string { const v = this.versions.find(x => x.version === version); return v ? versionLabel(v) : `version ${version}`; }

  get open(): ProfileProposal[] { return this.proposals.filter(p => p.status === 'open'); }
  get decided(): ProfileProposal[] { return this.proposals.filter(p => p.status !== 'open'); }
  statusText(p: ProfileProposal): string {
    const v = p.resultVersion ? ` in ${this.versionOf(p.resultVersion)}` : '';
    return p.status === 'accepted' ? `Accepted${v}` : p.status === 'merged' ? `Same as ${this.current.defectClasses.find(d => d.key === p.mergedInto)?.name || 'a class'}`
      : 'Rejected';
  }

  activeClasses(p: AssetProfile): DefectClass[] { return (p?.defectClasses || []).filter(d => !d.retired); }
  retiredClasses(p: AssetProfile): DefectClass[] { return (p?.defectClasses || []).filter(d => d.retired); }
  originOf(d: DefectClass) { return classOrigin(this.shown, d, this.shownLibrary); }
  toggleCompare(key: string): void { this.comparing.has(key) ? this.comparing.delete(key) : this.comparing.add(key); }
  fieldLabel(f: string): string { return FIELD_LABELS[f] || f; }

  /** A field's value as text, for comparisons. */
  show(field: string, v: any): string {
    if (v === null || v === undefined || v === '') { return '—'; }
    if (field === 'levels') { return (v as any[]).map(l => `${l.level} ${l.label || ''}${l.action ? ' (' + l.action + ')' : ''}`).join(' · ') || '—'; }
    if (field === 'components') { return (v as string[]).length ? this.componentNames(this.current, v) : 'Any component'; }
    if (field === 'methods') { return (v as string[]).length ? methodsText(v) : '—'; }
    return String(v);
  }
  showClassField(p: AssetProfile, d: DefectClass, f: string): string {
    return f === 'levels' ? this.show('levels', classLevels(p, d)) : this.show(f, (d as any)[f]);
  }
  showMerge(i: MergeItem, field: string, v: any): string {
    if (i.kind === 'class') { return field === 'levels' && !v ? "The profile's scale" : this.show(field, v); }
    if (i.key === 'severityScale') { return `${v?.name}: ${this.show('levels', v?.levels)}`; }
    if (i.key === 'components') { return (v || []).map((c: any) => c.name).join(', '); }
    if (i.key === 'references') { return (v || []).map((r: any) => r.code).join(', '); }
    if (i.key === 'report') { return (v?.sections || []).join(' · '); }
    if (i.key === 'assetClasses') { return (v || []).map((id: string) => findAssetClass(id)?.word.plural || id).join(', '); }
    return this.show(field, v);
  }

  sameAsScale(levels: any[]): boolean {
    const t = (ls: any[]) => JSON.stringify((ls || []).map(l => [l.level, l.label || '', l.action || '', l.condition || '']));
    return t(levels) === t(this.current?.severityScale?.levels) || !levels?.length;
  }
  /** The class changed in the profile after the version the inspection used. */
  changedSince(p: ProfileProposal): boolean {
    const now = this.current.defectClasses.find(d => d.key === p.classKey);
    return !!now && (now.name !== p.original?.name || (now.description || '') !== (p.original?.description || ''));
  }

  /** The proposed class with what each level counts as (from the proposal, else the profile's scale). */
  private settled(p: ProfileProposal): { name: string, description: string, levels: SeverityLevel[] } {
    const scale = this.current.severityScale;
    return { name: p.proposed.name, description: p.proposed.description || '',
             levels: (p.proposed.levels || []).map(l => ({ level: l.level, label: l.label, action: l.action || '',
                                                           condition: (l.condition as ConditionKey) || conditionKeyOfLevel(l.level, scale) })) };
  }

  accept(p: ProfileProposal): void {
    this.busy = true;
    const next = this.nextLabel;
    this.backend.acceptProposal(this.org.organisation.id, p, this.current, this.settled(p), '')
      .then(() => this.toastr.success('', `${p.proposed.name}: accepted into ${next}`))
      .catch(e => this.toastr.error('', e?.message || 'Could not accept'))
      .finally(() => this.busy = false);
  }

  startReview(p: ProfileProposal, mode: 'edit' | 'merge' | 'reject'): void {
    const s = this.settled(p);
    const match = this.activeClasses(this.current).find(d => d.name.trim().toLowerCase() === p.proposed.name.trim().toLowerCase());
    this.review = { p, mode, name: s.name, description: s.description, levels: s.levels, note: '', mergeInto: match?.key || null, rollsUpTo: null };
  }

  finishReview(): void {
    const r = this.review;
    this.busy = true;
    const next = this.nextLabel;
    const done = r.mode === 'edit'
      ? this.backend.acceptProposal(this.org.organisation.id, r.p, this.current, { name: r.name.trim(), description: r.description, levels: r.levels }, r.note.trim())
          .then(() => `${r.name}: accepted into ${next}`)
      : this.backend.decideProposal(r.p, r.mode === 'merge' ? 'merged' : 'rejected', r.note.trim(), r.mode === 'merge' ? r.mergeInto : r.rollsUpTo)
          .then(() => r.mode === 'merge' ? 'Recorded as the same class' : 'Rejected');
    done.then(msg => { this.review = null; this.toastr.success('', msg); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save'))
      .finally(() => this.busy = false);
  }

  policy(p: AssetProfile): ChangePolicy { return policyOf(p); }

  /** "all the organisation's assets", "North Sea Wind Ltd's assets (client)", "Hornsea's assets (site)". */
  scopeText(p: AssetProfile): string {
    const s = p?.scope;
    return s?.kind === 'client' ? `${s.name || 'a client'}'s assets (client)` : s?.kind === 'site' ? `${s.name || 'a site'}'s assets (site)` : 'all the organisation\'s assets';
  }
  get clientChoices(): { id: string, name: string }[] {
    const org = this.org.organisation?.id;
    return (this.ui.allCompanies || []).filter((c: any) => !c.deleted && (!org || !c.domain || c.domain === org))
      .map((c: any) => ({ id: c.id, name: c.companyName || c.name || 'Client' })).sort((a, b) => a.name.localeCompare(b.name));
  }
  get siteChoices(): { id: string, name: string }[] {
    const org = this.org.organisation?.id;
    return (this.ui.allSites || []).filter((s: any) => !s.deleted && (!org || !s.domain || s.domain === org))
      .map((s: any) => ({ id: s.id, name: s.name || s.siteName || 'Site' })).sort((a, b) => a.name.localeCompare(b.name));
  }
  /** Asked again with replace when another active profile already covers its kinds at that level. */
  private orReplace<T>(call: (replace: boolean) => Promise<T>): Promise<T | null> {
    return call(false).catch(e => {
      if (e?.code !== 'profile-clash') { throw e; }
      return confirm(`${e.message}\n\nThe one replaced is switched off (kept: it can be switched on again, or made a client's or a site's own).`) ? call(true) : null;
    });
  }
  setScope(scope: { kind: 'org' | 'client' | 'site', id?: string }): void {
    this.orReplace(r => this.backend.platformApi.profiles.setScope(this.current.id, scope, r))
      .then(res => { if (res) { this.toastr.success('', `For ${this.scopeText({ ...this.current, scope: res.scope } as any)}${res.replaced?.length ? `; ${res.replaced.join(', ')} switched off` : ''}`); } })
      .catch(e => this.toastr.error('', e?.message || 'Could not change it'));
  }
  setActive(on: boolean): void {
    this.orReplace(r => this.backend.platformApi.profiles.setActive(this.current.id, on, r))
      .then(res => { if (res) { this.toastr.success('', on ? 'Switched on' : 'Switched off: no asset takes it now'); } })
      .catch(e => this.toastr.error('', e?.message || 'Could not change it'));
  }

  setPolicy(k: ChangePolicy): void {
    if (k === policyOf(this.current)) { return; }
    this.backend.setChangePolicy(this.current, k)
      .then(() => this.toastr.success('', this.policyText[k]))
      .catch(e => this.toastr.error('', e?.message || 'Could not change the setting'));
  }

  private groupLocals(locals: InspectionClass[]): void {
    const inStandard = new Set(this.activeClasses(this.current).map(d => d.name.trim().toLowerCase()));
    const groups = new Map<string, InspectionClass[]>();
    locals.filter(c => !inStandard.has(c.nameKey)).forEach(c => groups.set(c.nameKey, [...(groups.get(c.nameKey) || []), c]));
    this.localGroups = Array.from(groups.values()).map(items => {
      const unders = Array.from(new Set(items.map(i => i.rollsUpTo ? this.current.defectClasses.find(d => d.key === i.rollsUpTo)?.name || i.rollsUpTo : 'no standard class')));
      return { name: items[0].name, items, inspections: new Set(items.map(i => i.projectId)).size,
               underText: `counted under ${unders.join(', ')}`, reasons: Array.from(new Set(items.map(i => i.reason).filter(Boolean))).slice(0, 3).join(' · ') };
    }).sort((a, b) => b.inspections - a.inspections || a.name.localeCompare(b.name));
  }

  /** Take a class teams kept to inspections into the standard (as if it had been proposed). */
  takeIntoStandard(g: { name: string, items: InspectionClass[] }): void {
    const first = g.items[0];
    const p: ProfileProposal = { domain: this.current.domain, profileKey: this.current.key, profileVersion: this.current.version, kind: 'add',
                                 proposed: { name: first.name, description: first.description || '' }, projectId: first.projectId,
                                 projectName: first.projectName, tagId: first.tagId, status: 'open' };
    this.busy = true;
    const next = this.nextLabel;
    this.backend.acceptProposal(this.org.organisation.id, p, this.current, { name: first.name, description: first.description || '' }, '')
      .then(r => this.backend.adoptInspectionClasses(g.items, r.classKey))
      .then(() => this.toastr.success('', `${first.name}: added in ${next}; its inspections now count it as a standard class`))
      .catch(e => this.toastr.error('', e?.message || 'Could not add'))
      .finally(() => this.busy = false);
  }

  startMerge(): void {
    const base = this.library.find(x => x.key === this.current.basedOn.key && x.version === this.current.basedOn.version) || null;
    this.plan = planMerge(base, this.current, this.libraryUpdate).filter(i => i.outcome !== 'unchanged');
    this.error = '';
    this.merging = true;
  }

  saveMerge(): void {
    const lib = this.libraryUpdate;
    const base = this.library.find(x => x.key === this.current.basedOn.key && x.version === this.current.basedOn.version) || null;
    const merged = applyMerge(base, this.current, lib, this.plan);
    merged.key = this.current.key;
    const summary = mergeSummary(this.plan);
    this.saving = true; this.error = '';
    this.backend.saveProfileVersion(this.org.organisation.id, merged, this.current,
                                    `Updated from the Oceans AI library (v${lib.version})${summary ? ': ' + summary : ''}`, { key: lib.key, version: lib.version })
      .then(v => { this.saving = false; this.merging = false; this.toastr.success('', `Updated: version v${lib.version}.0`); })
      .catch(e => { this.saving = false; this.error = `Could not save: ${e?.message || e}`; });
  }

  get assetsUsing(): number { return this.ui.allAssets.filter(a => (this.shown?.assetClasses || []).includes(this.org.classOf(a).id)).length; }

  streamText(s: any): string {
    if (s.type === 'findings') { return STREAM_LABELS.findings; }
    return `${s.name || STREAM_LABELS[s.type]}${s.unit ? ' (' + s.unit + ')' : ''}${s.type === 'events' ? ' · event' : ''}`;
  }

  /** Components in tree order with their depth. */
  tree(p: AssetProfile): { item: ProfileComponent, depth: number }[] {
    const out: { item: ProfileComponent, depth: number }[] = [];
    const walk = (parent: string | null, depth: number) => (p.components || []).filter(c => (c.parent || null) === parent)
      .forEach(c => { out.push({ item: c, depth }); walk(c.key, depth + 1); });
    walk(null, 0);
    return out;
  }

  startEdit(): void {
    this.draft = JSON.parse(JSON.stringify(this.current));
    this.draft.components.forEach(c => { c.streams = c.streams || []; c.parent = c.parent || null; });
    this.draft.defectClasses.forEach(d => { d.components = d.components || []; d.methods = classMethods(d); });
    // thermal limits: one severity band per level of the scale, starting values where none are set
    const t = this.draft.thermal = { maxTemp: null, maxDeltaT: null, minAreaPx: null, hotspotClass: null, ...(this.draft.thermal || {}) };
    t.bands = this.draft.severityScale.levels.map((l, i) => ({ level: l.level,
      minDeltaT: (t.bands || []).find(b => b.level === l.level)?.minDeltaT ?? [0, 10, 20, 40][i] ?? 10 * i }));
    this.draft.components.forEach(c => c.thermal = { maxTemp: null, maxDeltaT: null, ...(c.thermal || {}) });
    if (t.pv) { t.pv.ruleSet = { key: null, version: null, title: 'Organisation rule set', source: t.pv.source || '', licence: '', custom: true, ...(t.pv.ruleSet || {}) }; }
    this.draft.severityScale.levels.forEach(l => (l as any)._from = l.level);    // to follow levels that move
    this.levelMap = {};
    this.current.severityScale.levels.forEach(l => this.levelMap[l.level] = l.level);
    delete this.draft.levelMap;
    this.draft.references = this.draft.references || [];
    this.sectionsText = (this.draft.report?.sections || []).join('\n');
    this.changeNote = '';
    this.error = '';
    this.editing = true;
  }

  /** Old level number -> new level number, for findings recorded with the current version. */
  levelMap: Record<number, number> = {};

  addLevel(): void {
    const levels = this.draft.severityScale.levels;
    levels.push({ level: levels.length + 1, label: '', description: '', action: '', condition: 'severe' });
  }

  removeLevel(i: number): void {
    this.draft.severityScale.levels.splice(i, 1);
    this.renumberLevels();
  }

  moveLevel(i: number, by: number): void {
    const levels = this.draft.severityScale.levels, j = i + by;
    if (j < 0 || j >= levels.length) { return; }
    [levels[i], levels[j]] = [levels[j], levels[i]];
    this.renumberLevels();
  }

  /** Renumber after a move or removal, and follow each old level to its new place (removed ones: the nearest). */
  private renumberLevels(): void {
    const levels = this.draft.severityScale.levels;
    levels.forEach((l, n) => l.level = n + 1);
    (this.current.severityScale?.levels || []).forEach(old => {
      const now = levels.find(l => (l as any)._from === old.level);
      this.levelMap[old.level] = now ? now.level : Math.min(old.level, levels.length);
    });
  }

  isRemoved(level: number): boolean { return !this.draft.severityScale.levels.some(l => (l as any)._from === level); }

  /** Levels moved or removed since the current version. */
  get mappingNeeded(): boolean {
    return (this.current?.severityScale?.levels || []).some(old => this.levelMap[old.level] !== old.level || this.isRemoved(old.level));
  }

  mapText(v: AssetProfile): string {
    const from = this.versions.find(x => x.version === v.levelMap.from);
    const moved = Object.keys(v.levelMap.levels).filter(k => Number(k) !== v.levelMap.levels[k]);
    return `${moved.map(k => `${k} → ${v.levelMap.levels[k]}`).join(', ') || 'unchanged'}${from ? ' (from ' + versionLabel(from) + ')' : ''}`;
  }

  private uniqueKey(name: string, taken: string[]): string {
    let key = slug(name), n = 2;
    while (taken.includes(key)) { key = `${slug(name)}-${n++}`; }
    return key;
  }

  addDefectClass(): void { this.draft.defectClasses.push({ key: '', name: '', description: '', components: [], methods: ['visual'] }); }

  methodsOf(d: DefectClass): string { return methodsText(classMethods(d)); }
  methodsTextOf(keys: string[]): string { return methodsText(keys || []); }
  addComponent(): void { this.draft.components.push({ key: '', name: '', parent: null, code: '', streams: [{ type: 'findings' }], thermal: { maxTemp: null, maxDeltaT: null } }); }

  removeComponent(i: number): void {
    const gone = this.draft.components[i];
    this.draft.components.splice(i, 1);
    if (gone.key) {
      this.draft.components.forEach(c => { if (c.parent === gone.key) { c.parent = gone.parent || null; } });
      this.draft.defectClasses.forEach(d => d.components = (d.components || []).filter(k => k !== gone.key));
    }
  }

  /** Components that can contain this one (not itself or anything inside it). */
  parentOptions(c: ProfileComponent): ProfileComponent[] {
    const inside = new Set<string>();
    const mark = (key: string) => { inside.add(key); this.draft.components.filter(x => x.parent === key).forEach(x => mark(x.key)); };
    if (c.key) { mark(c.key); }
    return this.draft.components.filter(x => x.key && x !== c && !inside.has(x.key));
  }

  addStream(c: ProfileComponent): void {
    const s: any = { type: this.newStream.type };
    if (s.type !== 'findings') { s.name = (this.newStream.name || '').trim(); }
    if (s.type === 'timeseries' && this.newStream.unit) { s.unit = this.newStream.unit.trim(); }
    if (s.type !== 'findings' && !s.name) { return; }
    c.streams = [...(c.streams || []), s];
    this.adding = null;
  }

  // ---------- PV thermography (services/thermal/utils/pv_scan.py) ----------

  pvRules(pv: any): { key: string, label: string, class: string, bands: any[], rule: any }[] {
    const labels: Record<string, string> = { cell: 'Hot cell(s)', substring: 'Substring (bypass diode)', module: 'Whole module', string: 'Modules in series',
                                             abnormality: 'Pattern unknown' };
    return ['cell', 'substring', 'module', 'string', 'abnormality'].filter(k => pv?.rules?.[k])
      .map(k => ({ key: k, label: labels[k], class: pv.rules[k].class, bands: pv.rules[k].bands || [], rule: pv.rules[k] }));
  }

  actionText(a: string): string {
    return ({ monitor: 'Monitor', replace: 'Replace module', 'replace-diode': 'Replace (bypass diode)', 'check-wiring': 'Check wiring' } as any)[a] || a;
  }

  /** Turn PV thermography on (with the IEA-PVPS T13-10:2018 starting values) or off. */
  togglePv(on: boolean): void {
    if (!on) { delete this.draft.thermal.pv; return; }
    const iea = this.ruleSets.find(r => r.key === 'pv-iea-t13');
    if (iea) { this.startFrom(iea); return; }
    const bands = (b: number[][]) => b.map(([min, level], i) => ({ min, level, action: ['monitor', 'replace'][i] }));
    this.draft.thermal.pv = {
      method: 'pv-iea-t13', source: 'IEA-PVPS T13-10:2018, Review on Infrared and Electroluminescence Imaging for PV Field Applications, §2.2.2 and §2.3.4',
      minIrradiance: 600, nominalIrradiance: 1000, projectToNominal: true, assumedIrradiance: null, minDeltaT: 2.5, naturalGradient: 8,
      maxAbnormalShare: 0.1, maxWind: null, referenceJump: 3,
      rules: {
        cell: { class: 'hot-spot', bands: bands([[10, 1], [20, 3]]) }, abnormality: { class: 'hot-spot', bands: bands([[10, 1], [20, 3]]) },
        substring: { class: 'bypass-diode', bands: [{ min: 2.5, action: 'replace-diode', level: 2 }] },
        module: { class: 'module-offline', bands: [{ min: 2.5, action: 'check-wiring', level: 2 }] },
        string: { class: 'module-offline', bands: [{ min: 2.5, action: 'check-wiring', level: 2 }] },
      },
      ruleSet: { key: 'pv-iea-t13', version: null, title: 'IEA-PVPS T13-10:2018 guidance', custom: false, licence: '',
                 source: 'IEA-PVPS T13-10:2018, Review on Infrared and Electroluminescence Imaging for PV Field Applications, §2.2.2 and §2.3.4' },
    };
  }

  /** Copy a published rule set's values into the draft (a template's empty values stay empty, to be entered). */
  startFrom(r: ThermalRuleSet): void {
    if (!r) { return; }
    const levels = (this.draft.severityScale?.levels || []).map(l => l.level);
    const settings = JSON.parse(JSON.stringify(r.settings || {}));
    // levels the profile's scale doesn't have fall to its nearest lower level
    Object.values(settings.rules || {}).forEach((x: any) => (x.bands || []).forEach((b: any) => {
      if (levels.length && !levels.includes(b.level)) { b.level = Math.max(...levels.filter(l => l <= b.level), Math.min(...levels)); }
    }));
    this.draft.thermal.pv = { method: r.method || 'pv-iea-t13', source: r.source, ...settings,
                              ruleSet: { key: r.key, version: r.version, title: r.title, source: r.source, licence: r.licence || '', custom: false,
                                         ...(r.template ? { template: true, declaration: { holdsLicence: false, edition: '' } } : {}) } };
  }

  /** What keeps the rule set from being used, on the shown or draft profile. */
  pvProblems(pv: any, p: AssetProfile): string[] {
    return ruleSetProblems(pv, (p?.severityScale?.levels || []).map(l => Number(l.level)));
  }

  pvTemplate(pv: any): string {
    const r = this.allRuleSets.find(x => x.key === pv?.ruleSet?.key && x.version === pv?.ruleSet?.version);
    const template = !!r?.template || !!pv?.ruleSet?.template || /-template$/.test(String(pv?.ruleSet?.key || ''));
    return template ? r?.licence || 'A template: enter its values from your licensed copy of the standard.' : '';
  }

  /** A template's licence declaration (made when the profile is saved; the server records who and when). */
  decl(pv: any): any {
    if (!pv.ruleSet.declaration) { pv.ruleSet.declaration = { holdsLicence: false, edition: '' }; }
    return pv.ruleSet.declaration;
  }

  private cleanPv(pv: any, n: (v: any) => number | null): any {
    const out = JSON.parse(JSON.stringify(pv));
    ['minIrradiance', 'nominalIrradiance', 'assumedIrradiance', 'minDeltaT', 'naturalGradient', 'maxAbnormalShare', 'maxWind', 'referenceJump']
      .forEach(k => out[k] = n(out[k]));
    out.projectToNominal = !!out.projectToNominal;
    // the record of where the values came from, and whether the organisation changed them
    const r = out.ruleSet = { key: null, version: null, title: 'Organisation rule set', licence: '', ...(out.ruleSet || {}) };
    r.source = String(r.source || out.source || '').trim(); out.source = r.source;
    const lib = this.allRuleSets.find(x => x.key === r.key && x.version === r.version);
    if (this.allRuleSets.length) { r.custom = !lib || ruleSetValues(out) !== ruleSetValues(lib.settings); }
    Object.values(out.rules || {}).forEach((r: any) => (r.bands || []).forEach((b: any) => { b.min = n(b.min) ?? 0; b.level = Number(b.level); }));
    return out;
  }

  // ---------- thermal limits ----------

  hasThermal(p: AssetProfile): boolean { return !!(this.thermalText(p.thermal) || this.thermalComponents(p).length); }
  thermalComponents(p: AssetProfile): ProfileComponent[] { return (p.components || []).filter(c => this.thermalText(c.thermal)); }

  /** "Hotter than 80 °C, or more than 15 K above the image's median" */
  thermalText(t: ThermalLimits): string {
    if (!t) { return ''; }
    const parts = [t.maxTemp != null ? `hotter than ${t.maxTemp} °C` : '', t.maxDeltaT != null ? `more than ${t.maxDeltaT} K above the image's median` : ''].filter(Boolean);
    return parts.length ? parts.join(', or ').replace(/^./, c => c.toUpperCase()) : '';
  }

  bandsText(p: AssetProfile): string {
    const label = (lv: number) => p.severityScale?.levels?.find(l => l.level === lv)?.label || `level ${lv}`;
    return (p.thermal?.bands || []).map(b => `${label(b.level)} from ${b.minDeltaT} K`).join(', ') || 'not set';
  }

  levelLabel(level: number): string { return this.draft?.severityScale?.levels?.find(l => l.level === level)?.label || `Level ${level}`; }
  className(p: AssetProfile, key: string): string { return p.defectClasses?.find(d => d.key === key)?.name || key; }

  save(): void {
    const d = this.draft;
    // new rows get keys from their names (existing keys stay, so tags and findings keep matching)
    d.components.forEach(c => { if (!c.key) { c.key = this.uniqueKey(c.name, d.components.map(x => x.key)); } });
    d.defectClasses.forEach(x => { if (!x.key) { x.key = this.uniqueKey(x.name, d.defectClasses.map(y => y.key)); } });
    d.report = { sections: this.sectionsText.split('\n').map(s => s.trim()).filter(Boolean) };
    d.levelMap = this.mappingNeeded ? { from: this.current.version, levels: Object.assign({}, ...Object.keys(this.levelMap).map(k => ({ [k]: this.levelMap[k] }))) } : null;
    const out: AssetProfile = JSON.parse(JSON.stringify(d));
    // thermal limits: numbers or nothing; components without their own limits carry none
    const n = (v: any) => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : Number(v);
    const t = out.thermal || {};
    out.thermal = { maxTemp: n(t.maxTemp), maxDeltaT: n(t.maxDeltaT), minAreaPx: n(t.minAreaPx), hotspotClass: t.hotspotClass || null,
                    bands: (t.bands || []).map(b => ({ level: b.level, minDeltaT: n(b.minDeltaT) ?? 0 })),
                    ...(t.pv ? { pv: this.cleanPv(t.pv, n) } : {}) };
    out.components.forEach(c => {
      const ct = { maxTemp: n(c.thermal?.maxTemp), maxDeltaT: n(c.thermal?.maxDeltaT) };
      if (ct.maxTemp == null && ct.maxDeltaT == null) { delete c.thermal; } else { c.thermal = ct; }
    });
    out.severityScale.levels.forEach(l => delete (l as any)._from);
    d.retentionYears = d.retentionYears ? Number(d.retentionYears) : null;
    this.saving = true; this.error = '';
    const next = this.nextLabel;
    this.backend.saveProfileVersion(this.org.organisation.id, out, this.current, this.changeNote.trim(), this.current.basedOn || null)
      .then(() => { this.saving = false; this.editing = false; this.toastr.success('', `Version ${next} saved`); })
      .catch(e => { this.saving = false; this.error = `Could not save: ${e?.message || e}`; });
  }

}
