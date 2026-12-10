import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Location } from '@angular/common';
import { referenceFor } from '../models/subclasses';
import { ActivatedRoute, Router } from '@angular/router';
import { merge, Subject } from 'rxjs';
import { take, takeUntil } from 'rxjs/operators';
import moment from 'moment';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';
import { ProfileService } from '../services/profile.service';
import { AssetProfile, InspectionType, versionLabel } from '../models/profile';
import { BAND_SETTINGS, METHOD_SETTINGS, methodOf, METHODS, methodsOf, methodWord, settingOf } from '../models/methods';
import { CALIBRATION_TEXT, calibrationState, Equipment, equipmentName, EquipmentUse, kindOf, useOf } from '../models/equipment';
import { EquipmentService } from '../services/equipment.service';

/** A choice of kind on the new inspection page: the last inspection again, one of the asset's inspection types, or custom. */
interface KindChoice { key: string; title: string; summary: string; methods: string[]; type?: InspectionType; repeat?: boolean; custom?: boolean; }

/**
 * New inspection of an asset (/dashboard/assets/:assetId/inspections/new, inside the asset's tabs) or an inspection's
 * setup (/dashboard/projects/:projectId/details, inside the inspection's tabs).
 *
 * A new inspection is first a kind of inspection: the last one of the asset again ("Repeat", with its team, folders
 * and settings), one of the inspection types the asset's profile lists (models/profile.ts: they say which methods go
 * together and the settings to start with), or custom (methods ticked by hand). Then its dates (a site visit can take
 * several days) and a name suggested from the kind and month. Defect classes, team and folders follow the kind and
 * the profile, in one line that opens to change them. The cameras are not asked for: each data set records those that
 * took its images (review/cameras.ts).
 *
 * Its setup page changes the name, dates and methods, and holds the settings of each method it uses
 * (models/methods.ts METHOD_SETTINGS), with its scope and documents.
 */
@Component({
    selector: 'app-inspection-form-page',
    template: `
    <div class="ws-body ws-form">
      <form (ngSubmit)="save()" #f="ngForm">
        @if (!projectId) {
          <div class="ws-section-title">New {{ word.toLowerCase() }}</div>
        }
    
        @if (!projectId) {
          <section class="ws-form__section">
            <h2>What kind of {{ word.toLowerCase() }}?</h2>
            <div class="kinds" role="radiogroup" aria-label="Kind of inspection">
              @for (k of kinds; track k) {
                <button type="button" class="kind" role="radio" [attr.aria-checked]="kind?.key === k.key"
                  [class.on]="kind?.key === k.key" (click)="choose(k)">
                  <span class="kind__title">@if (k.repeat) {
                    <mat-icon>replay</mat-icon>
                    }@if (k.custom) {
                    <mat-icon>tune</mat-icon>
                  }{{ k.title }}</span>
                  <span class="kind__summary">{{ k.summary }}</span>
                  @if (k.methods.length) {
                    <span class="kind__methods">{{ methodsLine(k.methods) }}</span>
                  }
                </button>
              }
            </div>
            @if (typesFrom) {
              <p class="field-hint">Kinds of {{ word.toLowerCase() }} from {{ typesFrom }}.</p>
            }
            @if (kind?.custom) {
              <div class="methods">
                @for (m of methodList; track m) {
                  <mat-checkbox [name]="'method-' + m.key" [checked]="form.methods.includes(m.key)"
                  (change)="toggleMethod(m.key, $event.checked)">{{ m.label }}</mat-checkbox>
                }
              </div>
            }
            @if (kind?.custom && !form.methods.length) {
              <div class="field-error">Choose at least one method.</div>
            }
          </section>
        }
    
        <section class="ws-form__section">
          <h2>{{ word }}</h2>
          <div class="ws-form__grid">
            <div class="field wide"><label class="dlg-label">Name</label>
            <mat-form-field appearance="outline">
              <input matInput id="inspection-name" name="name" [(ngModel)]="form.name" (ngModelChange)="nameEdited = true" required maxlength="120" [readonly]="!canEdit">
            </mat-form-field>
            @if (nameTaken) {
              <div class="field-error">Another {{ word.toLowerCase() }} already has this name.</div>
            }</div>
            <div class="field"><label class="dlg-label">From</label>
            <mat-form-field appearance="outline">
              <input matInput type="date" id="inspection-date" name="inspectionDate" [(ngModel)]="form.inspectionDate" (ngModelChange)="suggestName()" required [readonly]="!canEdit">
            </mat-form-field></div>
            <div class="field"><label class="dlg-label">To (optional)</label>
            <mat-form-field appearance="outline">
              <input matInput type="date" id="inspection-end-date" name="inspectionEndDate" [(ngModel)]="form.inspectionEndDate" [min]="form.inspectionDate" [readonly]="!canEdit">
            </mat-form-field>
            @if (badDates) {
              <div class="field-error">Ends before it starts.</div>
            }</div>
            @if (assetId && canEdit && (!projectId || !form.inspectionDate || form.inspectionDate >= today)) {
              <!-- good times to inspect in the next 7 days, by the capture limits below (environment/forecast.ts) -->
              <div class="field wide"><app-forecast-windows [assetId]="assetId" [methods]="form.methods" [settings]="form.settings" [pv]="pvForWindows"
                (pick)="form.inspectionDate = $event; suggestName()"></app-forecast-windows></div>
            }
            @if (standardChoices.length || form.standards.length) {
              <div class="field wide" data-part="standards-applied"><label class="dlg-label">Standards applied</label>
              <div class="equipment">
                @for (s of standardChoices; track s.code) {
                  <label class="eq" [class.on]="applies(s.code)" [attr.data-standard]="s.code" [title]="s.title">
                    <input type="checkbox" [checked]="applies(s.code)" (change)="toggleStandard(s, $any($event.target).checked)" [disabled]="!canEdit || s.always || sealed">
                    {{ s.code }}@if (s.always) { <span class="muted"> · always</span> }@if (s.custom) { <span class="muted"> · client's specification</span> }
                  </label>
                }
              </div>
              @if (canEdit && !sealed) {
                @if (addingSpec) {
                  <div class="spec-row">
                    <input class="form-control" name="specCode" [(ngModel)]="spec.code" placeholder="Code or name, e.g. CS-BLD-002" aria-label="Specification code" data-part="spec-code">
                    <input class="form-control" name="specTitle" [(ngModel)]="spec.title" placeholder="Title" aria-label="Specification title" data-part="spec-title">
                    <button mat-button type="button" color="primary" (click)="addSpec()" [disabled]="!spec.code.trim()" data-act="add-spec">Add</button>
                    <button mat-button type="button" (click)="addingSpec = false">Cancel</button>
                  </div>
                } @else {
                  <button type="button" class="link" (click)="addingSpec = true" data-act="client-spec">Add the client's specification</button>
                }
              }
              <div class="field-hint" data-part="standards-from">{{ standardsHint }}</div></div>
            }
            @if (registerItems.length || form.equipment.length) {
              <div class="field wide"><label class="dlg-label">Equipment (optional)</label>
              <div class="equipment">
                @for (e of equipmentChoices; track byId($index, e)) {
                  <label class="eq" [class.on]="form.equipment.includes(e.id)">
                    <input type="checkbox" [checked]="form.equipment.includes(e.id)" (change)="toggleEquipment(e.id, $any($event.target).checked)" [disabled]="!canEdit">
                    <mat-icon>{{ kindIcon(e.kind) }}</mat-icon>{{ e.name }}
                    @if (calOf(e) !== 'ok') {
                      <span class="cal cal--{{ calOf(e) }}">{{ calText(e) }}{{ e.calibration?.due ? ' (due ' + e.calibration.due + ')' : '' }}</span>
                    }
                  </label>
                }
              </div>
              <div class="field-hint">What the team plans to use; each data set also records the equipment that took it.
                <a routerLink="/dashboard/admin/equipment">The register</a></div></div>
              }
              @if (projectId) {
                <div class="field wide"><label class="dlg-label">Kind</label>
                <p class="profile-used">{{ project?.inspectionTypeTitle || kindText }}</p></div>
                <div class="field wide"><label class="dlg-label">Methods</label>
                <div class="methods">
                  @for (m of methodList; track m) {
                    <mat-checkbox [name]="'method-' + m.key" [checked]="form.methods.includes(m.key)"
                    (change)="toggleMethod(m.key, $event.checked)" [disabled]="!canEdit">{{ m.label }}</mat-checkbox>
                  }
                </div>
                @if (!form.methods.length) {
                  <div class="field-error">Choose at least one.</div>
                }
                @if (form.methods.length) {
                  <div class="field-hint">Add a method if this {{ word.toLowerCase() }} also covers it; its settings appear below.</div>
                }</div>
                @if (project?.profile) {
                  <div class="field wide"><label class="dlg-label">Profile used</label>
                  <p class="profile-used"><a [routerLink]="['/dashboard/admin/profiles', project.profile.key]" [queryParams]="{ v: project.profile.version, back: here, backLabel: 'the inspection' }">{{ project.profile.title }}</a>,
                version {{ vl(project.profile) }}{{ project.profile.scale ? ' · ' + project.profile.scale : '' }}<span data-part="profile-from">{{ fromText(project.profile) }}</span></p></div>
              }
            }
          </div>
        </section>
    
        <!-- on a new inspection too: its capture limits find the forecast's good windows above -->
        @if (projectId || settingMethods.length) {
          <section class="ws-form__section">
            <h2>Settings</h2>
            @if (!settingMethods.length) {
              <p class="hint">No settings for {{ methodsLower(form.methods) }} {{ word.toLowerCase() }}s.</p>
            }
            @for (m of settingMethods; track m) {
              <div class="method-settings">
                <h3>{{ methodLabel(m) }}</h3>
                @if (m === 'thermal') {
                  <p class="hint">Solar: each module is compared with the modules around it (ground, vegetation and racking are never
                  judged); its difference sets the level below. Left empty, the rule set{{ pvRuleSet ? ' (' + pvRuleSet + ')' : '' }} applies.</p>
                }
                @if (m === 'thermal' && bandsError) {
                  <div class="field-error">{{ bandsError }}</div>
                }
                <div class="ws-form__grid">
                  @for (s of settingsOf(m); track s) {
                    <div class="field"><label class="dlg-label">{{ s.label }}{{ s.unit ? ' (' + s.unit + ')' : '' }}</label>
                    <mat-form-field appearance="outline">
                      <input matInput type="number" step="any" [name]="'set-' + m + '-' + s.key" [attr.name]="'set-' + m + '-' + s.key"
                        [attr.aria-label]="methodLabel(m) + ': ' + s.label" [(ngModel)]="form.settings[m][s.key]" [readonly]="!canEdit"
                        placeholder="The profile's applies otherwise">
                    </mat-form-field>
                    @if (s.hint) {
                      <div class="field-hint">{{ s.hint }}</div>
                    }</div>
                  }
                </div>
              </div>
            }
          </section>
        }
    
        @if (!projectId) {
          <section class="ws-form__section">
            <h2>{{ org.terms.defectClass.plural }}, team and folders</h2>
            <p class="setup-line">{{ setupText }} <button type="button" class="link" (click)="showSetup = !showSetup">{{ showSetup ? 'Done' : 'Change' }}</button></p>
            @if (showSetup) {
              @if (profile) {
                <p class="hint" data-part="profile-applies">This {{ assetWord }}'s profile, <a [routerLink]="['/dashboard/admin/profiles', profile.key]" [queryParams]="{ back: here, backLabel: 'the inspection' }">{{ profile.title }}</a> (version {{ vl(profile) }}{{ fromText(profile) }}),
              sets its {{ org.terms.defectClass.plural.toLowerCase() }} and severity scale ({{ profile.severityScale?.name }}). The {{ word.toLowerCase() }} records that version.</p>
            }
            @if (!profile) {
              <p class="hint">Start from the {{ assetWord }}'s profile, or copy the {{ org.terms.defectClass.plural.toLowerCase() }} from the last {{ word.toLowerCase() }} of this {{ assetWord }}.
                @if (org.canEditSettings) {
                  <span>A <a routerLink="/dashboard/admin/profiles">profile</a> for this type of {{ assetWord }} would set them for every {{ word.toLowerCase() }}.</span>
                }</p>
              }
              <div class="ws-form__grid">
                <div class="field"><label class="dlg-label">{{ org.terms.defectClass.plural }} from</label>
                <mat-form-field appearance="outline">
                  <mat-select name="classDefinition" [(ngModel)]="form.classDefinition" aria-label="Defect classes from">
                    @if (profile) {
                      <mat-option value="__profile">Profile: {{ profile.title }} ({{ vl(profile) }})</mat-option>
                    }
                    <mat-option value="">{{ last ? 'Copy or set up later' : 'Set up later' }}</mat-option>
                  </mat-select>
                </mat-form-field></div>
              </div>
              @if (last) {
                <p class="hint mt-2 mb-1">From the last {{ word.toLowerCase() }}, {{ last.name }}{{ last.inspectionDate ? ' (' + last.inspectionDate + ')' : '' }}:</p>
                <div class="checks">
                  @if (!form.classDefinition) {
                    <mat-checkbox name="copyClasses" [(ngModel)]="form.copyClasses">Copy its {{ org.terms.defectClass.plural.toLowerCase() }}</mat-checkbox>
                  }
                  <mat-checkbox name="copyFolders" [(ngModel)]="form.copyFolders">Copy its folders</mat-checkbox>
                  <mat-checkbox name="copyTeam" [(ngModel)]="form.copyTeam">Add its team</mat-checkbox>
                </div>
              }
            }
            @if (last && form.copyTeam && (showSetup || members.length)) {
              <div class="team">
                @if (!members.length) {
                  <p class="hint m-0">Nobody else was on its team.</p>
                }
                @for (m of members; track m; let i = $index) {
                  <div class="member">
                    <span class="member__name">{{ m.name }}</span>
                    <mat-form-field appearance="outline" class="member__role">
                      <mat-select [(ngModel)]="m.role" [name]="'role' + i" aria-label="Role" (ngModelChange)="m.readonly = m.role === 'editor' ? false : m.readonly">
                        <mat-option value="editor">Editor</mat-option>
                        <mat-option value="reviewer">Reviewer</mat-option>
                        <mat-option value="approver">Approver</mat-option>
                      </mat-select>
                    </mat-form-field>
                    <mat-checkbox [(ngModel)]="m.readonly" [name]="'ro' + i" [disabled]="m.role === 'editor'">Read only</mat-checkbox>
                    <button mat-icon-button type="button" (click)="members.splice(i, 1)" [attr.aria-label]="'Leave out ' + m.name"><mat-icon>close</mat-icon></button>
                  </div>
                }
              </div>
            }
            <p class="field-hint">Settings for each method can be changed on the {{ word.toLowerCase() }}'s Setup page after it is created.</p>
          </section>
        }
    
        @if (canEdit) {
          <div class="ws-form__actions">
            @if (error) {
              <span class="error">{{ error }}</span>
            }
            <button mat-button type="button" (click)="cancel()">{{ projectId ? 'Undo changes' : 'Cancel' }}</button>
            <button mat-flat-button class="save-button" type="submit"
              [disabled]="!f.valid || !form.methods.length || (!projectId && !kind) || badDates || !!bandsError || nameTaken || saving || (projectId && !f.dirty && !methodsChanged)">
            {{ saving ? 'Saving…' : projectId ? 'Save' : 'Create' }}</button>
          </div>
        }
      </form>
    
      <!-- outside the form: the scope editor has its own save button -->
      @if (projectId && project) {
        <section class="ws-form__section scope-section">
          <h2>Scope and documents</h2>
          <p class="hint">What this {{ word.toLowerCase() }} covers, its certificates and other documents. These can go into its report.</p>
          <app-add-edit-scope [project]="project"></app-add-edit-scope>
        </section>
      }
    
      @if (projectId && project) {
        <app-delete-record kind="inspection" [id]="projectId" [name]="project.name"
        [word]="word" [afterRoute]="project.assetId ? ['/dashboard/assets', project.assetId, 'activities'] : ['/dashboard']"></app-delete-record>
      }
    </div>`,
    styles: [`
    .save-button { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); min-width: 110px; } .save-button[disabled] { background: var(--dd-raised); }
    .field-error { color: var(--dd-critical); font-size: 0.78rem; margin: 0 0 8px; }
    .field-hint { color: var(--dd-ink-2); font-size: 0.76rem; margin: 0 0 8px; }
    .kinds { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; margin: 4px 0 10px; }
    .kind { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; text-align: left; padding: 12px 14px; border: 1px solid var(--dd-line);
            border-radius: 8px; background: var(--dd-surface); cursor: pointer; font: inherit; color: inherit; }
    .kind:hover { border-color: #9aa5fb; } .kind.on { border-color: var(--dd-primary); box-shadow: 0 0 0 1px var(--dd-primary); background: var(--dd-primary-soft); }
    .kind__title { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 0.9rem; }
    .kind__title mat-icon { font-size: 18px; width: 18px; height: 18px; color: var(--dd-primary); }
    .kind__summary { font-size: 0.78rem; color: var(--dd-ink-2); line-height: 1.35; }
    .kind__methods { font-size: 0.72rem; color: var(--dd-primary); text-transform: uppercase; letter-spacing: 0.04em; margin-top: 2px; }
    .checks { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
    .team { border-top: 1px solid var(--dd-line); padding-top: 8px; margin-bottom: 12px; }
    .member { display: flex; align-items: center; gap: 12px; }
    .member__name { flex: 1; font-size: 0.86rem; }
    .member__role { width: 150px; }
    .methods { display: flex; gap: 20px; margin: 4px 0 6px; flex-wrap: wrap; }
    .profile-used { font-size: 0.86rem; margin: 0 0 14px; }
    .setup-line { font-size: 0.86rem; margin: 0 0 8px; }
    .link { background: none; border: 0; padding: 0 0 0 4px; color: var(--dd-primary); cursor: pointer; font: inherit; text-decoration: underline; }
    .equipment { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 4px 0 6px; }
    .spec-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 2px 0 4px; } .spec-row input { max-width: 260px; }
    .eq { display: inline-flex; align-items: center; gap: 4px; font-size: 0.84rem; margin: 0; cursor: pointer; }
    .eq mat-icon { font-size: 16px; width: 16px; height: 16px; color: var(--dd-ink-2); }
    .cal { font-size: 0.74rem; margin-left: 4px; } .cal--due-soon { color: var(--dd-watch); } .cal--overdue { color: var(--dd-critical); font-weight: 600; } .cal--none { color: var(--dd-ink-2); }
    .method-settings h3 { font-size: 0.86rem; font-weight: 600; margin: 6px 0 4px; }
    .scope-section { padding-bottom: 14px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class InspectionFormPageComponent implements OnInit, OnDestroy {
  vl(p: any): string { return versionLabel(p); }
  projectId: string = null;
  profile: AssetProfile = null;
  assetId: string = null;
  project: any;
  last: any;
  addingSpec = false;
  spec = { code: '', title: '' };
  /** Sealed (and no amendment open): its standards change by a change request. */
  get sealed(): boolean { return !!this.project?.sealed && this.project?.amendment?.status !== 'open'; }
  /** The standards to choose from: the profile's (always ones marked), and any the inspection has besides (a client's). */
  get standardChoices(): any[] {
    // the profile's standards for the asset's subclass (models/subclasses.ts)
    const refs = this.refsForAsset.map((r: any) => ({ code: r.code, title: r.title || '', always: !!r.always }));
    const extra = (this.form.standards || []).filter((s: any) => !refs.some((r: any) => r.code === s.code));
    const all = [...refs, ...extra];
    const key = all.map(s => s.code + (s.always ? '!' : '')).join('|');
    if (key !== this.choiceKey) { this.choiceKey = key; this.choiceList = all; }
    return this.choiceList;
  }
  private choiceKey = ''; private choiceList: any[] = [];
  applies(code: string): boolean { return (this.form.standards || []).some((s: any) => s.code === code); }
  toggleStandard(s: any, on: boolean): void {
    this.form.standards = on ? [...this.form.standards.filter((x: any) => x.code !== s.code), { code: s.code, title: s.title, ...(s.custom ? { custom: true } : {}) }]
                             : this.form.standards.filter((x: any) => x.code !== s.code);
    this.standardsChanged = true;
  }
  addSpec(): void {
    const code = this.spec.code.trim();
    if (!code || this.applies(code)) { this.addingSpec = false; return; }
    this.form.standards = [...this.form.standards, { code, title: this.spec.title.trim(), custom: true }];
    this.spec = { code: '', title: '' }; this.addingSpec = false; this.standardsChanged = true;
  }
  private standardsChanged = false;
  /** Where a new inspection's standards came from, said under them. */
  standardsFrom = '';
  get standardsHint(): string {
    if (this.sealed) { return 'Sealed: a change request changes them.'; }
    const from = this.standardsFrom && !this.projectId ? `From ${this.standardsFrom}. ` : '';
    const sub = this.asset?.eqSubClass ? ` Those of its profile for a ${String(this.asset.eqSubClass).toLowerCase()}.` : '';
    return `${from}What this ${this.word.toLowerCase()}'s work is informed by: its report lists these, and only their defect classes are offered.${sub}`;
  }
  /**
   * A new inspection's standards: the last one's (repeat), else its client's defaults (the profile's among them, the
   * others as the client's specifications, the always ones added), else the profile's always ones and those ticked
   * by default (functions/src/standards-applied.ts, which does the same on the server).
   */
  /** The profile's references for the asset's subclass (one limited to other subclasses left out). */
  get refsForAsset(): any[] {
    return (this.profile?.references || []).filter((r: any) => r?.code && referenceFor(r, this.asset?.eqSubClass));
  }
  private startStandards(repeat: boolean): void {
    this.standardsFrom = '';
    if (repeat && Array.isArray(this.last?.standards)) { this.form.standards = JSON.parse(JSON.stringify(this.last.standards)); this.standardsFrom = 'the last ' + this.word.toLowerCase(); return; }
    const client = this.org.clientOf(this.asset);
    const defaults: any[] = Array.isArray(client?.defaultStandards) ? client.defaultStandards : [];
    if (defaults.length && this.profile) {
      const refs = (this.profile.references || []).filter((r: any) => r?.code);
      const always = this.refsForAsset.filter((r: any) => r.always && !defaults.some(d => d.code === r.code)).map((r: any) => ({ code: r.code, title: r.title || '' }));
      this.form.standards = [...always, ...defaults.map(d => refs.some((r: any) => r.code === d.code) ? { code: d.code, title: d.title || '' }
                                                                                                 : { code: d.code, title: d.title || '', custom: true })];
      this.standardsFrom = `${client.companyName || 'the ' + this.org.label('client').toLowerCase()}'s defaults`;
      return;
    }
    this.form.standards = this.refsForAsset.filter((r: any) => r.always || r.byDefault !== false)
      .map((r: any) => ({ code: r.code, title: r.title || '' }));
  }
  form: any = { name: '', inspectionDate: moment().format('YYYY-MM-DD'), inspectionEndDate: '', methods: ['visual'], settings: {}, equipment: [], standards: [],
                classDefinition: '', copyClasses: false, copyFolders: false, copyTeam: false };
  methodList = METHODS;
  /** The kinds offered (new inspection), the one chosen, and where the asset's inspection types came from. */
  kinds: KindChoice[] = [];
  kind: KindChoice = null;
  typesFrom = '';
  nameEdited = false;
  showSetup = false;
  methodsChanged = false;
  members: any[] = [];
  standardClasses: string[] = [];
  canEdit = true;
  saving = false;
  error = '';
  private loaded = false;
  private destroy$ = new Subject<void>();

  /** This page's address, for the way back from a page it opens. */
  get here(): string { return this.router.url; }
  constructor(private route: ActivatedRoute, private router: Router, private location: Location, private backend: BackendService,
              private ui: UiService, public org: OrgContextService, private toastr: ToastrService, private profiles: ProfileService,
              private equipmentService: EquipmentService) { }

  get word(): string { return this.org.terms.inspection.singular; }
  get asset(): any { return this.ui.allAssets.find(a => a.id === this.assetId); }
  get assetWord(): string { return this.org.assetWord(this.asset).toLowerCase(); }
  get badDates(): boolean { return !!this.form.inspectionEndDate && this.form.inspectionEndDate < this.form.inspectionDate; }
  get kindText(): string { return `${this.methodsLine(this.form.methods)} ${this.word.toLowerCase()}`; }

  /** The register's items in use, and those the inspection already lists (a retired one stays shown). */
  get registerItems(): Equipment[] { return this.equipmentService.active; }
  get equipmentChoices(): { id: string, kind: string, name: string, calibration: any }[] {
    const kept = (this.project?.equipment || []).filter((u: EquipmentUse) => !this.registerItems.some(e => e.id === u.id));
    return [...this.registerItems.map(e => ({ id: e.id, kind: e.kind, name: equipmentName(e), calibration: e.calibration })),
            ...kept.map((u: EquipmentUse) => ({ id: u.id, kind: u.kind, name: u.name, calibration: u.calibration }))];
  }
  kindIcon(k: string): string { return kindOf(k).icon; }
  byId(_: number, e: { id: string }): string { return e.id; }
  /** Calibration on the inspection's first day. */
  calOf(e: { calibration: any }): string { return calibrationState(e.calibration, this.form.inspectionDate || undefined); }
  calText(e: { calibration: any }): string { return CALIBRATION_TEXT[this.calOf(e)]; }
  toggleEquipment(id: string, on: boolean): void {
    this.form.equipment = on ? [...this.form.equipment.filter((x: string) => x !== id), id] : this.form.equipment.filter((x: string) => x !== id);
    this.methodsChanged = true;
  }

  /** The copies the inspection keeps: as the register has them now, or as kept before (no longer in the register). */
  private equipmentToSave(): EquipmentUse[] {
    return this.form.equipment.map((id: string) => {
      const e = this.registerItems.find(x => x.id === id);
      return e ? useOf(e, 'hand') : (this.project?.equipment || []).find((u: EquipmentUse) => u.id === id);
    }).filter(Boolean);
  }

  methodsLine(keys: string[]): string { return METHODS.filter(m => keys.includes(m.key)).map(m => m.label).join(' · '); }
  /** The same in a sentence: "thermal · visual", but "PAUT". */
  methodsLower(keys: string[]): string { return METHODS.filter(m => keys.includes(m.key)).map(m => methodWord(m.key)).join(' · '); }
  methodLabel(key: string): string { return methodOf(key).label; }
  settingsOf(method: string) { return METHOD_SETTINGS[method] || []; }
  /** The methods used that have settings, in order. */
  get settingMethods(): string[] {
    const keys = METHODS.map(m => m.key).filter(k => this.form.methods.includes(k) && this.settingsOf(k).length);
    keys.forEach(k => { if (!this.form.settings[k]) { this.form.settings[k] = {}; } });
    return keys;
  }
  /** The thermal severity bands must rise (Monitor < Thermal abnormality < Safety-relevant). */
  get bandsError(): string {
    const t = this.form.settings?.thermal || {};
    const vals = BAND_SETTINGS.map(k => this.num(t[k])).filter(v => v != null);
    return vals.some((v, i) => i && v <= vals[i - 1]) ? 'Each level must start above the one before.' : '';
  }

  /** The PV rule set the asset's profile judges modules by, if any (its title). */
  readonly today = moment().format('YYYY-MM-DD');
  /** The PV rule set's minimum irradiance (thermal windows without the inspection's own). */
  get pvForWindows(): { minIrradiance: number | null, title: string } | null {
    const pv = this.profiles.profileFor(this.asset)?.thermal?.pv;
    return pv ? { minIrradiance: Number(pv.minIrradiance) || null, title: pv.ruleSet?.title || 'the PV rule set' } : null;
  }
  /** ", its client's", ", its site's": where a profile applies from (the organisation's: nothing said). */
  fromText(p: any): string {
    const kind = p?.from || p?.scope?.kind, name = p?.scopeName || p?.scope?.name;
    return kind === 'client' ? `, ${name ? name + "'s" : "its client's"} (client)` : kind === 'site' ? `, ${name ? name + "'s" : "its site's"} (site)` : '';
  }
  get pvRuleSet(): string { return this.profiles.profileFor(this.asset)?.thermal?.pv?.ruleSet?.title || ''; }

  /** "Defect classes from the Solar PV block profile; the team of Thermal 2023 (3 people); its folders." */
  get setupText(): string {
    const f = this.form, classes = this.org.terms.defectClass.plural;
    const from = f.classDefinition === '__profile' && this.profile ? `from the ${this.profile.title} profile${this.fromText(this.profile)}`
      : f.classDefinition ? `from the standard set ${f.classDefinition}`
      : this.last && f.copyClasses ? `copied from ${this.last.name}` : 'set up later';
    const team = this.last && f.copyTeam ? `the team of ${this.last.name} (${this.members.length + 1} ${this.members.length ? 'people' : 'person'})` : 'just you on the team';
    return `${classes} ${from}; ${team}${this.last && f.copyFolders ? '; its folders' : ''}.`;
  }

  toggleMethod(key: string, on: boolean): void {
    const keep = this.form.methods.filter((m: string) => m !== key);
    this.form.methods = on ? METHODS.map(m => m.key).filter(k => k === key || keep.includes(k)) : keep;
    if (on && this.settingsOf(key).length && !this.form.settings[key]) { this.form.settings[key] = {}; }
    this.methodsChanged = true;
    if (this.kind?.custom) { this.suggestName(); }
  }

  /** The kinds a new inspection can be: the last again, the asset's inspection types, custom. */
  private makeKinds(): void {
    if (this.projectId) { return; }
    const { types, from } = this.profiles.typesFor(this.asset);
    this.typesFrom = from;
    const kinds: KindChoice[] = [];
    if (this.last) {
      const t = types.find(x => x.key === this.last.inspectionTypeKey);
      const title = this.last.inspectionTypeTitle || t?.title || `${this.methodsLine(methodsOf(this.last))} ${this.word.toLowerCase()}`;
      kinds.push({ key: '__repeat', repeat: true, title: `Repeat: ${title}`, methods: methodsOf(this.last), type: t,
                   summary: `As ${this.last.name}${this.last.inspectionDate ? ' (' + this.last.inspectionDate + ')' : ''}, with its team, folders and settings; new dates.` });
    }
    types.forEach(t => kinds.push({ key: t.key, title: t.title, summary: t.summary || '', methods: t.methods, type: t }));
    kinds.push({ key: '__custom', custom: true, title: 'Custom', summary: 'Choose the methods yourself, for an inspection none of these describe.', methods: [] });
    const was = this.kind?.key;
    this.kinds = kinds;
    const k = kinds.find(x => x.key === was) || kinds[0];
    // data arriving again (live updates) keeps what was chosen and typed: only another kind starts again
    if (was && k.key === was) { this.kind = k; return; }
    this.choose(k);
  }

  choose(k: KindChoice): void {
    this.kind = k;
    if (k.custom) {
      if (!this.form.methods.length) { this.form.methods = ['visual']; }
    } else {
      this.form.methods = METHODS.map(m => m.key).filter(x => k.methods.includes(x));
    }
    // settings to start with: the last inspection's (repeat), else the type's
    const start = k.repeat ? (this.last?.settings || (this.last?.maxTemperature != null ? { thermal: { maxTemp: this.last.maxTemperature } } : {})) : (k.type?.settings || {});
    this.form.settings = JSON.parse(JSON.stringify(start || {}));
    this.form.methods.forEach((m: string) => { if (this.settingsOf(m).length && !this.form.settings[m]) { this.form.settings[m] = {}; } });
    this.form.equipment = k.repeat ? (this.last?.equipment || []).map((u: EquipmentUse) => u.id).filter((id: string) => this.registerItems.some(e => e.id === id)) : [];
    if (!this.projectId) { this.startStandards(!!k.repeat); }
    if (this.last) {
      this.form.copyTeam = !!k.repeat; this.form.copyFolders = !!k.repeat;
      this.form.copyClasses = !!k.repeat && !this.form.classDefinition;
    }
    this.suggestName();
  }

  /** "Aerial thermography – Nov 2026" (numbered when taken), until the name is typed. */
  suggestName(): void {
    if (this.projectId || this.nameEdited || !this.kind) { return; }
    const title = this.kind.custom ? this.kindText : this.kind.repeat ? this.kind.title.replace(/^Repeat: /, '') : this.kind.title;
    const base = `${title} – ${moment(this.form.inspectionDate || undefined).format('MMM YYYY')}`;
    let name = base;
    for (let n = 2; this.taken(name); n++) { name = `${base} (${n})`; }
    this.form.name = name;
  }

  private taken(name: string): boolean {
    const key = (name || '').trim().toLowerCase();
    return !!key && this.ui.allProjects.some(p => p.id !== this.projectId && !p.deleted && String(p.name || '').trim().toLowerCase() === key);
  }

  /** Inspection names are unique (the older screens find inspections by name). */
  get nameTaken(): boolean { return this.taken(this.form.name); }

  ngOnInit(): void {
    merge(this.route.paramMap, this.route.parent.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => this.load());
    // the organisation's profiles and the library can arrive after the page has loaded
    merge(this.profiles.active$, this.profiles.library$).pipe(takeUntil(this.destroy$)).subscribe(() => {
      // an inspection: its profile's standards to choose from (an older one, without a choice, applies them all)
      if (this.projectId && this.project && !this.profile) {
        this.profile = this.profiles.profileFor(this.asset);
        if (this.profile && !Array.isArray(this.project.standards) && !this.standardsChanged) {
          this.form.standards = (this.profile.references || []).filter((r: any) => r?.code).map((r: any) => ({ code: r.code, title: r.title || '' }));
        }
      }
      if (this.projectId || !this.loaded) { return; }
      if (!this.profile) {
        this.profile = this.profiles.profileFor(this.asset);
        if (this.profile && !this.form.classDefinition) { this.form.classDefinition = '__profile'; }
        if (this.profile && !this.standardsChanged) { this.startStandards(!!this.kind?.repeat); }
      }
      this.makeKinds();
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  private param(name: string): string {
    let r = this.route.snapshot;
    while (r) { if (r.paramMap.get(name)) { return r.paramMap.get(name); } r = r.parent; }
    return null;
  }

  private load(): void {
    if (this.loaded) { return; }
    this.projectId = this.param('projectId');
    if (this.projectId) {
      this.project = this.ui.allProjects.find(p => p.id === this.projectId);
      if (!this.project) { return; }   // not loaded yet
      this.assetId = this.project.assetId;
      this.profile = this.profiles.profileFor(this.asset);
      this.fill();
      const role = this.project.people?.[this.backend.getCurrentUser()?.uid]?.role;
      this.canEdit = ['owner', 'editor', 'project manager'].includes(role) || ['owner', 'admin', 'engineer'].includes(this.org.role);
    } else {
      this.assetId = this.param('assetId');
      if (!this.ui.allAssets.length) { return; }
      const ofAsset = this.ui.allProjects.filter(p => p.assetId === this.assetId && !p.deleted)
        .sort((a, b) => this.created(a) - this.created(b));
      this.last = ofAsset[ofAsset.length - 1];
      this.loadTeam();
      this.profile = this.profiles.profileFor(this.asset);
      if (this.profile) { this.form.classDefinition = '__profile'; }
      this.loaded = true;
      this.makeKinds();
      return;
    }
    this.loaded = true;
  }

  private fill(): void {
    const p = this.project;
    const methods = methodsOf(p);
    const settings: any = {};
    METHODS.forEach(m => {
      if (!this.settingsOf(m.key).length) { return; }
      settings[m.key] = {};
      this.settingsOf(m.key).forEach(s => settings[m.key][s.key] = settingOf(p, m.key, s.key));
    });
    this.form = { ...this.form, name: p.name || '', inspectionDate: p.inspectionDate || '', inspectionEndDate: p.inspectionEndDate || '', methods, settings,
                  equipment: (p.equipment || []).map((u: EquipmentUse) => u.id),
                  // older inspections without a choice apply all their profile's standards
                  standards: Array.isArray(p.standards) ? JSON.parse(JSON.stringify(p.standards))
                    : (this.profile?.references || []).filter((r: any) => r?.code).map((r: any) => ({ code: r.code, title: r.title || '' })) };
    this.methodsChanged = false; this.standardsChanged = false;
  }

  private created(p: any): number { return p?.createdDate?.toDate ? p.createdDate.toDate().getTime() : 0; }

  /** The last inspection's team (other than the current user), for "Add its team". */
  private loadTeam(): void {
    if (!this.last) { return; }
    const me = this.backend.getCurrentUser().uid;
    Object.keys(this.last.people || {}).filter(uid => uid !== me).forEach(uid => {
      this.backend.getUser(uid).pipe(take(1)).subscribe((doc: any) => {
        const user = doc.data();
        if (!user) { return; }
        const was = this.last.people[uid] || {};
        const role = was.role !== 'owner' ? was.role : 'editor';
        this.members.push({ id: uid, name: user.displayName || `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email,
                            role, readonly: role === 'editor' ? false : !!was.readonly });
      });
    });
  }

  /** The settings of the methods used, numbers only (empty: the profile's apply); thermal's normal range also where
   *  the older screens and the scan read it (maxTemperature). */
  private settingsToSave(): { settings: any, maxTemperature?: number | null } {
    const out: any = {};
    this.form.methods.forEach((m: string) => {
      const own = this.form.settings[m] || {};
      const vals: any = {};
      this.settingsOf(m).forEach(s => { const v = this.num(own[s.key]); if (v != null) { vals[s.key] = v; } });   // empty: the rule set's
      const known = this.settingsOf(m).map(x => x.key);
      Object.keys(own).filter(k => !known.includes(k) && own[k] != null).forEach(k => vals[k] = own[k]);     // the type's own, kept
      if (Object.keys(vals).length) { out[m] = vals; }
    });
    return { settings: out, ...(this.form.methods.includes('thermal') ? { maxTemperature: out.thermal?.maxTemp ?? null } : {}) };
  }

  save(): void {
    this.saving = true; this.error = '';
    const f = this.form;
    if (this.projectId) {
      const changes: any = { name: f.name.trim(), inspectionDate: f.inspectionDate, inspectionEndDate: f.inspectionEndDate || null, methods: f.methods,
                             equipment: this.equipmentToSave(), ...this.settingsToSave(),
                             ...(this.standardsChanged ? { standards: f.standards } : {}) };
      this.backend.updateInspection(this.projectId, changes)
        .then(() => { this.saving = false; this.toastr.success('', `${this.word} saved`); this.loaded = false; })
        .catch(e => { this.saving = false; this.error = `Could not save: ${e?.message || e}`; });
      return;
    }
    const members = f.copyTeam ? this.members : [];
    const fromProfile = f.classDefinition === '__profile' && this.profile;
    const k = this.kind;
    // the older screens know one type: thermal when thermal is among the methods (its data sets are typed by camera)
    const projectType = f.methods.includes('thermal') ? 'thermal' : 'visual';
    // a repeat keeps the last inspection's mode for the older video screens (inspectionType: e.g. Forssea Robotics)
    const legacyKind = k.repeat ? (this.last?.inspectionType || '') : '';
    const typeKey = k.custom ? null : k.type?.key || (k.repeat ? this.last?.inspectionTypeKey || null : null);
    const typeTitle = k.custom ? null : k.type?.title || (k.repeat ? this.last?.inspectionTypeTitle || null : null);
    // one call: the inspection, its classes, its report and daily report templates (functions/src/api/inspections.ts)
    this.backend.createInspection(this.assetId, {
      name: f.name.trim(), inspectionDate: f.inspectionDate, members, projectType, inspectionType: legacyKind,
      profile: fromProfile ? this.profile : null,
      classDefinition: fromProfile || f.classDefinition === '__profile' ? null : f.classDefinition || null,
      methods: f.methods, inspectionEndDate: f.inspectionEndDate || null, inspectionTypeKey: typeKey, inspectionTypeTitle: typeTitle,
      equipment: this.equipmentToSave(), ...this.settingsToSave(),
      ...(fromProfile ? { standards: f.standards } : {}) })
      .then(id => {
        const copyClasses = f.copyClasses && !f.classDefinition;
        if (this.last && (f.copyFolders || copyClasses)) {
          this.backend.createFeaturesandFolders(this.last.id, id, f.copyFolders, copyClasses).subscribe(() => { });
        }
        this.router.navigate(['/dashboard/projects', id]);
      })
      .catch(e => { this.saving = false; this.error = `Could not create: ${e?.message || e}`; });
  }

  private num(v: any): number | null { return v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v); }

  cancel(): void {
    if (this.projectId) { this.fill(); } else { this.location.back(); }
  }
}
