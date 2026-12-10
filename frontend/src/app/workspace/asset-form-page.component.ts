import { Component, OnDestroy, OnInit, ChangeDetectionStrategy, ViewChild } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { merge, Subject } from 'rxjs';
import { take, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { ASSET_CLASSES, AssetClass, findAssetClass, findPreset, INDUSTRY_PRESETS } from '../models/hierarchy';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';
import { ProfileService } from '../services/profile.service';
import { AssetProfile, versionLabel } from '../models/profile';
import { subclassesOf } from '../models/subclasses';
import { AssetStructureComponent } from './asset-structure.component';
import { LocationPicker } from '../shared/location-picker';

/** Open the new-asset page (from a site or client, those are filled in). */
export function startNewAsset(router: Router, backend: BackendService, start: { siteId?: string, companyId?: string, type?: string } = {}): void {
  // the organisation's asset limit (domain control): reached, it is said, not silently ignored; none set (or not read
  // yet), the form opens and the API decides
  const dc: any = (backend as any).DOMAIN_CONTROL;
  if (dc && !dc.unlimited && !backend.domainControlValid('assets')) {
    window.alert(`Your organisation has reached its limit of ${dc.assets} assets. Ask your installation's operator to raise it.`);
    return;
  }
  const queryParams: any = {};
  Object.keys(start).forEach(k => { if ((start as any)[k]) { queryParams[k] = (start as any)[k]; } });
  router.navigate(['/dashboard/assets/new'], { queryParams });
}

/** Fields kept on the asset record (the names the older screens use). */
const FIELDS = ['assetName', 'assetId', 'assetNumber', 'dateOfComm', 'industry', 'eqClass', 'eqSubClass', 'location', 'country',
                'latitude', 'longitude', 'contactName', 'department', 'email', 'workContact', 'mobileContact', 'contactPersonLocation', 'foundation'];
/** A wind turbine's foundation (step D7): anything but onshore is offshore, and has its subsea part mapped. */
const FOUNDATIONS = [['', 'Not said'], ['onshore', 'Onshore'], ['monopile', 'Monopile (offshore)'], ['jacket', 'Jacket (offshore)'],
                     ['gravity-base', 'Gravity base (offshore)'], ['suction-bucket', 'Suction bucket (offshore)'], ['tripod', 'Tripod (offshore)']];

/**
 * An asset's details, as a page: new (/dashboard/assets/new?type=&siteId=&companyId=, choosing the kind of asset
 * first) or the asset's Details tab (edit). Only the name is required. The client's name and address are copied
 * onto the asset for the older screens; the asset tag (DIVE-AT-...) is made once.
 */
@Component({
    selector: 'app-asset-form-page',
    template: `
    <div [class.ws-page]="!assetKey">
      @if (!assetKey) {
        <div class="ws-bar"><div><h1>New {{ (chosen?.word.singular || org.label('asset')).toLowerCase() }}@if (placeChosen && hasPlaces) { <span class="for" data-part="new-place"> for {{ placeText }}</span> }</h1>
        <div class="ws-bar__sub">{{ !placeChosen ? 'Where does it go?' : chosen ? 'Fill in what you know; only the name is needed now' : 'What are you adding?' }}@if (placeChosen && hasPlaces) {
          · <button type="button" class="link-btn" (click)="placeChosen = false" data-act="change-place">Change where it goes</button> }</div>
        @if (placeChosen && chosen) {
          <div class="takes" data-part="new-takes">
            @if (takes; as t) {
              It will take the <a [routerLink]="['/dashboard/admin/profiles', t.profile.key]">{{ t.profile.title }}</a> profile ({{ vl(t.profile) }}, {{ t.word }})
            } @else { No profile covers {{ word.toLowerCase() }}s here yet: its inspections start without defect classes }
            @if (clientStandards.length) { · new inspections start with {{ placeClient?.companyName }}'s standards ({{ clientStandards.join(', ') }}) }
          </div>
        }
        </div></div>
      }

      @if (!assetKey && !placeChosen) {
        <div class="ws-body ws-form">
          <section class="ws-form__section">
            <app-place-picker [clients]="ui.allCompanies" [sites]="ui.allSites" [clientWord]="org.label('client')" [siteWord]="org.label('site')"
              [siteWords]="org.label('site', true)" [canAddSite]="org.canEdit" (picked)="placePicked($event)" (newSite)="newSiteHere($event)"></app-place-picker>
          </section>
        </div>
      }

      @if (!assetKey && placeChosen && !chosen) {
        <div class="ws-body ws-form">
          <section class="ws-form__section types-section">
            @for (g of groups; track g) {
              @if (groups.length > 1) {
                <div class="group-title">{{ g.name }}</div>
              }
              <div class="types">
                @for (c of g.classes; track c) {
                  <button type="button" class="type" (click)="choose(c)" [attr.aria-label]="c.word.singular">
                    <mat-icon>{{ c.icon }}</mat-icon><span>{{ c.word.singular }}</span>
                  </button>
                }
              </div>
            }
            <button mat-button color="primary" type="button" class="more" (click)="showAll = !showAll; buildGroups()">
            {{ showAll ? 'Show only your kinds of asset' : 'Something else' }}</button>
          </section>
        </div>
      }
    
      @if (assetKey ? asset : (chosen && placeChosen)) {
        <form class="ws-body ws-form" (ngSubmit)="save()" #f="ngForm">
          <section class="ws-form__section">
            <h2>What it is</h2>
            <div class="ws-form__grid">
              <div class="field wide"><label class="dlg-label">Name</label>
              <mat-form-field appearance="outline"><input matInput id="asset-name" name="assetName" [(ngModel)]="form.assetName" required maxlength="120" [readonly]="!canEdit"></mat-form-field></div>
              <div class="field"><label class="dlg-label">Type</label>
              <mat-form-field appearance="outline">
                <mat-select id="asset-type" name="assetClass" [(ngModel)]="form.assetClass" [disabled]="!canEdit" aria-label="Type">
                  @for (c of classOptions; track c) {
                    <mat-option [value]="c.id">{{ c.word.singular }} ({{ presetName(c.presetId) }})</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              @if (form.assetClass === 'wind-turbine') {
                <div class="type-hint" data-part="turbine-onshore-hint">Onshore or offshore: say which with its Foundation, under Specification.</div>
              }</div>
              <div class="field"><label class="dlg-label">Asset code</label>
              <mat-form-field appearance="outline"><input matInput name="assetId" [(ngModel)]="form.assetId" maxlength="60" placeholder="e.g. WTG-B07" [readonly]="!canEdit"></mat-form-field></div>
              <div class="field"><label class="dlg-label">Asset number</label>
              <mat-form-field appearance="outline"><input matInput name="assetNumber" [(ngModel)]="form.assetNumber" maxlength="60" [readonly]="!canEdit"></mat-form-field></div>
              <div class="field"><label class="dlg-label">Commissioned</label>
              <mat-form-field appearance="outline"><input matInput type="date" name="dateOfComm" [(ngModel)]="form.dateOfComm" [readonly]="!canEdit"></mat-form-field></div>
              <div class="field"><label class="dlg-label">Industry</label>
              <mat-form-field appearance="outline" matTooltip="Follows its type: the industry pack it belongs to">
                <input matInput name="industry" [value]="industry" readonly tabindex="-1" aria-label="Industry (follows its type)" data-part="asset-industry"></mat-form-field></div>
              @if (assetKey) {
                <div class="field wide"><label class="dlg-label">Profile</label>
                @if (profile) {
                  <p class="profile-line"><a [routerLink]="['/dashboard/admin/profiles', profile.key]" [queryParams]="{ back: here, backLabel: 'the asset' }">{{ profile.title }}</a>, version {{ vl(profile) }}:
                its {{ org.terms.defectClass.plural.toLowerCase() }}, severity scale and components apply to this {{ word.toLowerCase() }}.</p>
              }
              @if (!profile) {
                <p class="profile-line muted">No profile for this type yet.
                  @if (org.canEditSettings) {
                    <a routerLink="/dashboard/admin/profiles">Add one</a>
                  }</p>
                }</div>
              }
              <div class="field"><label class="dlg-label">deepdive asset tag</label>
              <mat-form-field appearance="outline"><input matInput name="assetTags" [value]="assetTag" readonly aria-label="deepdive asset tag"></mat-form-field></div>
            </div>
            </section>
            <section class="ws-form__section" data-part="specification">
              <h2>Specification</h2>
              <p class="hint">What kind of {{ word.toLowerCase() }} it is, more precisely. Its subclass decides which of its
                profile's standards its inspections are offered.</p>
              <div class="ws-form__grid">
                <div class="field"><label class="dlg-label">Subclass</label>
                <mat-form-field appearance="outline"><input matInput name="eqSubClass" [(ngModel)]="form.eqSubClass" maxlength="80" list="subclasses"
                  [placeholder]="subclasses.length ? 'Pick or type' : 'e.g. its kind'" [readonly]="!canEdit" data-part="asset-subclass"></mat-form-field>
                <datalist id="subclasses">@for (x of subclasses; track x) { <option [value]="x"></option> }</datalist></div>
                <div class="field"><label class="dlg-label">Client's class</label>
                <mat-form-field appearance="outline"><input matInput name="eqClass" [(ngModel)]="form.eqClass" maxlength="80" placeholder="As the client's maintenance system names it"
                  [readonly]="!canEdit" data-part="asset-client-class"></mat-form-field></div>
                @if (form.assetClass === 'wind-turbine') {
                  <div class="field"><label class="dlg-label">Foundation</label>
                  <mat-form-field appearance="outline">
                    <mat-select name="foundation" [(ngModel)]="form.foundation" [disabled]="!canEdit" aria-label="Foundation" data-part="asset-foundation">
                      @for (o of foundations; track o[0]) { <mat-option [value]="o[0]">{{ o[1] }}</mat-option> }
                    </mat-select>
                  </mat-form-field></div>
                }
              </div>
              @if (specFields.length) {
                <h3 class="spec-title">Design and service</h3>
                <div class="ws-form__grid" data-part="asset-spec">
                  @for (s of specFields; track s.key) {
                    <div class="field"><label class="dlg-label" [matTooltip]="s.hint || ''">{{ s.label }}{{ s.unit ? ' (' + s.unit + ')' : '' }}</label>
                    <mat-form-field appearance="outline">
                      @if (s.type === 'choice') {
                        <mat-select [name]="'spec-' + s.key" [(ngModel)]="form.spec[s.key]" [disabled]="!canEdit" [attr.aria-label]="s.label" [attr.data-spec]="s.key">
                          <mat-option value="">Not said</mat-option>
                          @for (o of s.options; track o) { <mat-option [value]="o">{{ o }}</mat-option> }
                        </mat-select>
                      } @else {
                        <input matInput [name]="'spec-' + s.key" [type]="s.type === 'number' ? 'number' : 'text'" [attr.step]="s.type === 'number' ? 'any' : null"
                          [attr.min]="s.min ?? null" [attr.max]="s.max ?? null" [(ngModel)]="form.spec[s.key]" [readonly]="!canEdit" [attr.maxlength]="s.type === 'number' ? null : 200"
                          [placeholder]="s.type === 'text' ? (s.hint || '') : ''" [attr.aria-label]="s.label" [attr.data-spec]="s.key">
                      }
                    </mat-form-field></div>
                  }
                </div>
              }
              @if (assetKey && asset) {
                <app-asset-structure #structure [asset]="asset" [canEdit]="canEdit"></app-asset-structure>
              } @else if (hasStructure) {
                <p class="hint">Its {{ form.assetClass === 'jacket' ? 'structure' : 'type, sizes and tower' }} can be given here once it is created.</p>
              }
            </section>
            <section class="ws-form__section">
              <h2>Where it is</h2>
              <div class="ws-form__grid">
                @if (!assetKey && hasPlaces) {
                  <!-- a new asset's place was given (Home drilled into a client or site, its page) or chosen first: shown, changed
                       with Change, not asked again here (issue #2) -->
                  <div class="field wide given" data-part="asset-place-given"><label class="dlg-label">For</label>
                    <span>{{ placeText }} · <button type="button" class="link-btn" (click)="placeChosen = false" data-act="change-place-here">Change</button></span></div>
                } @else {
                  @if (ui.allCompanies.length || canEdit) {
                    <div class="field"><label class="dlg-label">{{ org.label('client') }}</label>
                    <mat-form-field appearance="outline">
                      <mat-select id="asset-client" name="companyId" [(ngModel)]="form.companyId" (ngModelChange)="clientChanged()" placeholder="None" [disabled]="!canEdit" [attr.aria-label]="org.label('client')">
                        <mat-option [value]="null">None</mat-option>
                        @for (c of ui.allCompanies; track c) {
                          <mat-option [value]="c.id">{{ c.companyName }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                    @if (canEdit) {
                      <a class="field-link" routerLink="/dashboard/clients/new">New {{ org.label('client').toLowerCase() }}</a>
                    }</div>
                  }
                  <div class="field"><label class="dlg-label">{{ siteWord }}</label>
                  <mat-form-field appearance="outline">
                    <mat-select id="asset-site" name="siteId" [(ngModel)]="form.siteId" (ngModelChange)="siteChanged()" placeholder="None" [disabled]="!canEdit" [attr.aria-label]="siteWord">
                      <mat-option [value]="null">None</mat-option>
                      @for (s of sites; track s) {
                        <mat-option [value]="s.id">{{ s.name }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field></div>
                }
                <div class="field"><label class="dlg-label">Location</label>
                <mat-form-field appearance="outline"><input matInput name="location" [(ngModel)]="form.location" maxlength="200" [readonly]="!canEdit"></mat-form-field></div>
                <div class="field"><label class="dlg-label">Country</label>
                <mat-form-field appearance="outline"><input matInput name="country" [(ngModel)]="form.country" maxlength="80" [readonly]="!canEdit"></mat-form-field></div>
                <div class="field"><label class="dlg-label">Latitude</label>
                <mat-form-field appearance="outline"><input matInput type="number" name="latitude" [(ngModel)]="form.latitude" min="-90" max="90" step="any" [readonly]="!canEdit"></mat-form-field></div>
                <div class="field"><label class="dlg-label">Longitude</label>
                <mat-form-field appearance="outline"><input matInput type="number" name="longitude" [(ngModel)]="form.longitude" min="-180" max="180" step="any" [readonly]="!canEdit"></mat-form-field></div>
                @if (canEdit) {
                <div class="field pick-field"><label class="dlg-label">On the map</label>
                <button mat-stroked-button type="button" color="primary" class="pick-btn" (click)="pickPlace()" data-act="pick-place" title="Search an address, or click the map, and use the pin's place">
                  <mat-icon>map</mat-icon> Pick on map</button></div>}
              </div>
            </section>
            <section class="ws-form__section">
              <h2>Inspections</h2>
              <p class="hint">How often it should be inspected when its profile has no inspection schedule. With one, each kind of inspection has its own interval (the organisation's, else the profile's): change one for this asset on its Overview › Schedule › Change.</p>
              <div class="ws-form__grid">
                <div class="field"><label class="dlg-label">Every (months)</label>
                <mat-form-field appearance="outline"><input matInput type="number" name="interval" [(ngModel)]="form.interval" min="1" max="120" required [readonly]="!canEdit"></mat-form-field></div>
              </div>
            </section>
            <section class="ws-form__section">
              <h2>Contact</h2>
              <p class="hint">Who to talk to about this {{ word.toLowerCase() }} (optional).</p>
              <div class="ws-form__grid">
                <div class="field"><label class="dlg-label">Name</label>
                <mat-form-field appearance="outline"><input matInput name="contactName" [(ngModel)]="form.contactName" maxlength="120" [readonly]="!canEdit"></mat-form-field></div>
                <div class="field"><label class="dlg-label">Department</label>
                <mat-form-field appearance="outline"><input matInput name="department" [(ngModel)]="form.department" maxlength="120" [readonly]="!canEdit"></mat-form-field></div>
                <div class="field"><label class="dlg-label">Email</label>
                <mat-form-field appearance="outline"><input matInput type="email" email name="email" [(ngModel)]="form.email" maxlength="200" [readonly]="!canEdit"></mat-form-field></div>
                <div class="field"><label class="dlg-label">Where they are</label>
                <mat-form-field appearance="outline"><input matInput name="contactPersonLocation" [(ngModel)]="form.contactPersonLocation" maxlength="120" [readonly]="!canEdit"></mat-form-field></div>
                <div class="field"><label class="dlg-label">Work phone</label>
                <mat-form-field appearance="outline"><input matInput type="tel" name="workContact" [(ngModel)]="form.workContact" maxlength="40" [readonly]="!canEdit"></mat-form-field></div>
                <div class="field"><label class="dlg-label">Mobile</label>
                <mat-form-field appearance="outline"><input matInput type="tel" name="mobileContact" [(ngModel)]="form.mobileContact" maxlength="40" [readonly]="!canEdit"></mat-form-field></div>
              </div>
            </section>
            <section class="ws-form__section">
              <h2>Picture</h2>
              <div class="picture">
                @if (picture?.link) {
                  <img [src]="picture.previewUrl || picture.link" alt="">
                }
                <div>
                  <input type="file" accept="image/*" id="asset-picture" (change)="pickPicture($event.target.files[0])" hidden>
                  @if (canEdit) {
                    <button mat-stroked-button type="button" color="primary" (click)="openPicker()" [disabled]="uploading">
                      <mat-icon>image</mat-icon> {{ uploading ? 'Uploading…' : picture?.link ? 'Change picture' : 'Add a picture' }}</button>
                    }
                    @if (!picture?.link && !canEdit) {
                      <p class="hint m-0 mt-1">No picture.</p>
                    }
                  </div>
                </div>
              </section>
              @if (canEdit) {
                <div class="ws-form__actions">
                  @if (error) {
                    <span class="error">{{ error }}</span>
                  }
                  <button mat-button type="button" (click)="cancel()">{{ assetKey ? 'Undo changes' : 'Back' }}</button>
                  <button mat-flat-button class="save-button" type="submit" [disabled]="!f.valid || saving || uploading">
                  {{ saving ? 'Saving…' : assetKey ? 'Save' : 'Create' }}</button>
                </div>
              }
            </form>
          }
          @if (assetKey && asset) {
            <!-- its own sensors, on it or its tagged parts (steps E3, E3a): set up here, read on its Overview and tags -->
            <div class="ws-body ws-form" id="sensors">
              <section class="ws-form__section" data-part="sensors-setup">
                <h2>Sensors</h2>
                <p class="hint">The {{ word.toLowerCase() }}'s own sensors, on it as a whole or on one of its tagged parts. Weather ones come first in its conditions;
                  the others are charted on its Overview and at their tags. Readings come from your systems (a service account) or CSV files.</p>
                <app-asset-sensors [assetId]="asset.id" mode="manage"></app-asset-sensors>
              </section>
              <section class="ws-form__section" data-part="channels-setup" id="operations">
                <h2>Operating states and alarms</h2>
                <p class="hint">What the {{ word.toLowerCase() }} was doing (running, stopped, faulted, curtailed) and the alarms its control system raised, from your SCADA or a deepdive Edge gateway:
                  shown on its Overview and beside each finding in Review.</p>
                <app-asset-channels [assetId]="asset.id"></app-asset-channels>
              </section>
            </div>
          }
          @if (assetKey && asset) {
            <div class="ws-body ws-form">
              <app-delete-record kind="asset" [id]="asset.id" [name]="asset.assetName" [word]="org.assetWord(asset)"
              [inspectionWord]="org.terms.inspection.singular" [inspectionWords]="org.terms.inspection.plural" [afterRoute]="asset.siteId ? ['/dashboard/sites', asset.siteId] : ['/dashboard']"></app-delete-record>
            </div>
          }
        </div>`,
    styles: [`
    .given span { display: block; padding: 6px 0 18px; }
    h1 .for { font-weight: 400; color: var(--dd-ink-2); }
    .link-btn { border: 0; background: none; padding: 0; font: inherit; color: var(--dd-primary); cursor: pointer; }
    .link-btn:hover { text-decoration: underline; }
    .takes { margin-top: 6px; font-size: 0.84rem; color: var(--dd-ink-2); }
    .takes a { color: var(--dd-primary); }
    .save-button { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); min-width: 110px; } .save-button[disabled] { background: var(--dd-raised); }
    .group-title { font-size: 0.75rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--dd-ink-2); margin: 6px 0 8px; }
    .types { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; margin-bottom: 8px; }
    .type { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 16px 8px; border: 1px solid var(--dd-line); border-radius: 6px;
      background: var(--dd-surface); cursor: pointer; font-family: inherit; font-size: 0.88rem; color: var(--dd-ink); }
    .type:hover, .type:focus-visible { border-color: var(--dd-primary); background: var(--dd-primary-soft); outline: none; }
    .type mat-icon { color: var(--dd-primary); font-size: 28px; width: 28px; height: 28px; }
    .types-section { padding-bottom: 14px; }
    .more { margin: 0 0 10px -8px; }
    .field-link { display: inline-block; font-size: 0.78rem; color: var(--dd-primary); margin: -10px 0 10px; }
    .profile-line { font-size: 0.86rem; margin: 0 0 14px; } .profile-line.muted { color: var(--dd-ink-2); }
    .type-hint { font-size: 0.78rem; color: var(--dd-ink-2); margin: -10px 0 10px; }
    .pick-field { display: flex; flex-direction: column; } .pick-btn { height: 48px; align-self: flex-start; }
    .spec-title { font-size: 0.9rem; font-weight: 600; margin: 4px 0 10px; color: var(--dd-ink); }
    .picture { display: flex; align-items: center; gap: 16px; padding-bottom: 14px; }
    .picture img { width: 160px; height: 110px; object-fit: cover; border-radius: 6px; border: 1px solid var(--dd-line); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AssetFormPageComponent implements OnInit, OnDestroy {
  vl(p: any): string { return versionLabel(p); }
  /** The asset's record id when editing (from the URL); null for a new asset. */
  assetKey: string = null;
  asset: any;
  chosen: AssetClass = null;
  /** Where a new asset goes is settled: given by the page it was started from, picked, or nothing to pick from
   *  (worked out as the clients and sites load, until the user picks or asks to change it). */
  get placeChosen(): boolean { return this.placeSet ?? (this.placeGiven || !this.hasPlaces); }
  set placeChosen(v: boolean) { this.placeSet = v; }
  private placeSet: boolean | null = null;
  private placeGiven = true;
  form: any = {};
  assetTag = '';
  profile: AssetProfile = null;
  picture: any = null;
  groups: { name: string, classes: AssetClass[] }[] = [];
  showAll = false;
  canEdit = true;
  saving = false;
  uploading = false;
  error = '';
  private loaded = false;
  private destroy$ = new Subject<void>();

  /** This page's address, for the way back from a page it opens. */
  get here(): string { return this.router.url; }
  constructor(private route: ActivatedRoute, private router: Router, private location: Location, private backend: BackendService,
              public ui: UiService, public org: OrgContextService, private toastr: ToastrService, private profiles: ProfileService,
              private places: LocationPicker) { }

  foundations = FOUNDATIONS;
  @ViewChild('structure') structure: AssetStructureComponent;
  /** The asset's class's subclasses to pick from (free text allowed). */
  get subclasses(): string[] { return subclassesOf(this.form.assetClass); }
  /** Its industry: its type's (functions/src/packs.ts industryOfClass): the first of the organisation's packs that
   *  lists the type, else the type's own pack. Not typed; the server sets it on save. */
  get industry(): string {
    const c = this.form?.assetClass;
    if (!c) { return ''; }
    // the organisation's packs in its own order (its main one first), as the server does
    const p = this.org.packs.map((k: string) => this.org.packList.find((x: any) => x.key === k)).find((x: any) => !!x && (x.assetClasses || []).includes(c)) || this.org.packOfClass(c);
    return p?.classIndustry?.[c] || this.form.industry || '';
  }

  /** What an asset of its class records about its design and service (its industry pack's: functions/src/packs.ts specFieldsOf). */
  get specFields(): any[] {
    const c = this.form?.assetClass;
    if (!c) { return []; }
    const list = this.org.packOfClass(c)?.specFields?.[c] || this.org.packList.find((p: any) => p.specFields?.[c])?.specFields?.[c] || [];
    if (list !== this.specList) { this.specList = list; }
    return this.specList;
  }
  private specList: any[] = [];
  /** A class whose structure is described in Specification (asset-structure.component.ts). */
  get hasStructure(): boolean { return ['wind-turbine', 'floating-wind-turbine', 'jacket'].includes(this.form.assetClass); }
  get word(): string { return (findAssetClass(this.form.assetClass) || this.chosen)?.word.singular || this.org.label('asset'); }
  get siteWord(): string { return this.org.label('site'); }
  presetName(id: string): string { return findPreset(id).name; }

  /** The organisation's asset types, plus the chosen one if it is another kind. */
  get classOptions(): AssetClass[] {
    const own = this.org.assetClasses;
    const current = findAssetClass(this.form.assetClass);
    return !current || own.some(c => c.id === current.id) ? own : [current, ...own];
  }

  /** Sites the asset can be in: its client's sites, plus sites without a client. */
  get sites(): any[] {
    return this.ui.allSites.filter(s => !s.clientId || !this.form.companyId || s.clientId === this.form.companyId);
  }

  ngOnInit(): void {
    merge(this.route.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => this.load());
    // "Manage sensors" (the Overview, a tag's sensors) opens Details at its Sensors section, once it is drawn
    this.route.fragment.pipe(takeUntil(this.destroy$)).subscribe(f => {
      if (f !== 'sensors') { return; }
      let n = 0;
      const go = () => { const el = document.getElementById('sensors'); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } else if (n++ < 30) { setTimeout(go, 150); } };
      setTimeout(go, 100);
    });
    this.profiles.active$.pipe(takeUntil(this.destroy$)).subscribe(() => this.profile = this.profiles.profileFor(this.asset));
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  private param(name: string): string {
    let r = this.route.snapshot;
    while (r) { if (r.paramMap.get(name)) { return r.paramMap.get(name); } r = r.parent; }
    return null;
  }

  private load(): void {
    if (this.loaded) { return; }
    this.assetKey = this.param('assetId');
    if (this.assetKey) {
      this.asset = this.ui.allAssets.find(a => a.id === this.assetKey);
      if (!this.asset) { return; }   // not loaded yet
      this.fill();
      this.profile = this.profiles.profileFor(this.asset);
      const uid = this.backend.getCurrentUser()?.uid;
      this.canEdit = this.org.canEdit && (this.asset.createdBy === uid || (this.asset.users || []).includes(uid)
                     || ['owner', 'admin', 'engineer'].includes(this.org.role));
    } else {
      const q = this.route.snapshot.queryParamMap;
      this.assetTag = this.backend.newAssetTag();
      this.form = this.blank();
      this.form.siteId = q.get('siteId') || null;
      this.form.companyId = q.get('companyId') || this.ui.allSites.find(s => s.id === this.form.siteId)?.clientId || null;
      // asked first when it isn't known (from Home) and there is somewhere to choose
      this.placeGiven = !!(q.get('siteId') || q.get('companyId') || q.get('place') === 'own');
      const type = findAssetClass(q.get('type'));
      if (type) { this.choose(type); }
      this.buildGroups();
    }
    this.loaded = true;
  }

  private blank(): any {
    const f: any = {};
    FIELDS.forEach(k => f[k] = k === 'latitude' || k === 'longitude' ? null : '');
    return { ...f, assetClass: null, companyId: null, siteId: null, interval: 12, spec: {} };
  }

  private fill(): void {
    const a = this.asset;
    this.form = this.blank();
    FIELDS.forEach(k => this.form[k] = a[k] ?? this.form[k]);
    this.form.assetClass = this.org.classOf(a).id;
    this.form.companyId = a.companyId || null;
    this.form.siteId = a.siteId || null;
    this.form.interval = Number(a.inspectionIntervalMonths) || 12;
    this.form.spec = a.spec && typeof a.spec === 'object' ? { ...a.spec } : {};
    this.assetTag = a.assetTags || '';
    this.picture = a.assetsImage || null;
  }

  choose(c: AssetClass): void {
    this.chosen = c;
    this.form.assetClass = c.id;
  }

  /** Asset types grouped by kind of asset: the organisation's own, or all of them. */
  buildGroups(): void {
    // the organisation's: its industry packs' kinds of asset (a pack can bring another word set's: Oil & gas and
    // process its flares and pipelines), grouped by word set
    const mine = new Set(this.org.assetClasses.map(c => c.id));
    this.groups = INDUSTRY_PRESETS
      .map(p => ({ name: p.name, classes: ASSET_CLASSES.filter(c => c.presetId === p.id && (this.showAll || mine.has(c.id))) }))
      .filter(g => g.classes.length);
  }

  /** Clients or sites to choose from. */
  get hasPlaces(): boolean { return !!(this.ui.allCompanies.length || this.ui.allSites.length); }
  /** Its client: chosen, else its site's (a site's page gives only the site, maybe before the sites have loaded). */
  get placeClient(): any { return this.ui.allCompanies.find(c => c.id === (this.form.companyId || this.placeSite?.clientId)) || null; }
  get placeSite(): any { return this.ui.allSites.find(s => s.id === this.form.siteId) || null; }
  /** "North Sea Wind Ltd › Hornsea 2", "our own organisation › Site", "our own organisation". */
  get placeText(): string {
    const c = this.placeClient?.companyName || 'our own organisation', s = this.placeSite?.name;
    return s ? `${c} › ${s}` : this.placeClient ? `${c}, not in a ${this.siteWord.toLowerCase()}` : c;
  }
  /** The profile a new asset here would take, and from which level (functions/src/profile-scope.ts). */
  get takes(): { profile: AssetProfile, word: string } | null {
    const f = this.form;
    const key = `${f.assetClass}|${f.companyId}|${f.siteId}|${this.profiles.active$.value.length}`;
    if (key !== this.takesKey) {
      this.takesKey = key;
      const why = f.assetClass ? this.profiles.profileAndWhy({ assetClass: f.assetClass, companyId: f.companyId, siteId: f.siteId }) : null;
      this.takesVal = why ? { profile: why.profile, word: why.from === 'site' ? `${this.placeSite?.name || 'the ' + this.siteWord.toLowerCase()}'s own`
                                                   : why.from === 'client' ? `${this.placeClient?.companyName || 'the client'}'s own` : `the organisation's` } : null;
    }
    return this.takesVal;
  }
  private takesKey = ''; private takesVal: { profile: AssetProfile, word: string } | null = null;
  /** The client's default standards (its contract), which its new inspections start with. */
  get clientStandards(): string[] { return (this.placeClient?.defaultStandards || []).map((s: any) => s.code); }

  placePicked(p: { companyId: string | null, siteId: string | null }): void {
    this.form.companyId = p.companyId; this.form.siteId = p.siteId; this.placeChosen = true;
    this.buildGroups();   // (the organisation's kinds of asset, loaded by now)
  }

  /** A place that isn't there yet: make the site, then come back here to add the asset in it. */
  newSiteHere(clientId: string | null): void {
    this.router.navigate(['/dashboard/sites/new'], { queryParams: { ...(clientId ? { clientId } : { client: 'own' }), then: 'asset', ...(this.chosen ? { type: this.chosen.id } : {}) } });
  }

  clientChanged(): void {
    if (this.form.siteId && !this.sites.some(s => s.id === this.form.siteId)) { this.form.siteId = null; }
  }

  /** A site that belongs to a client brings its client with it. */
  siteChanged(): void {
    const site = this.ui.allSites.find(x => x.id === this.form.siteId);
    if (site?.clientId && !this.form.companyId) { this.form.companyId = site.clientId; }
  }

  /** Its place picked on a map (an address searched, the pin moved): latitude and longitude, and the address as its
   *  location when none is written. */
  pickPlace(): void {
    const f = this.form, site = this.ui.allSites.find(x => x.id === f.siteId);
    const has = f.latitude !== null && f.latitude !== '' && f.longitude !== null && f.longitude !== '';
    // starts at its place, else its site's
    this.places.open({ lat: has ? f.latitude : site?.latitude, lon: has ? f.longitude : site?.longitude, query: f.location || '', title: `Where the ${this.word.toLowerCase()} is` }).afterClosed().subscribe(p => {
      if (!p) { return; }
      f.latitude = p.lat; f.longitude = p.lon;
      if (!String(f.location || '').trim() && p.address) { f.location = p.address.slice(0, 200); }
    });
  }

  openPicker(): void { document.getElementById('asset-picture')?.click(); }

  pickPicture(file: File): void {
    if (!file) { return; }
    this.uploading = true;
    this.backend.uploadAssetsImage(file as any).pipe(take(1)).subscribe(
      (r: any) => { this.picture = { link: r.link, bucketName: r.bucketName, name: r.name, isUploaded: true, previewUrl: r.previewUrl }; this.uploading = false; },
      e => { this.uploading = false; this.toastr.error('', e?.message || 'Could not upload the picture'); });
  }

  save(): void {
    this.saving = true; this.error = '';
    const f = this.form;
    const c = findAssetClass(f.assetClass);
    if (!f.companyId && this.placeSite?.clientId) { f.companyId = this.placeSite.clientId; }   // a client's site brings its client
    const client = this.ui.allCompanies.find(x => x.id === f.companyId);
    const num = (v: any) => v === null || v === '' || v === undefined ? null : Number(v);
    const params: any = { assetClass: c?.id || null, assetType: c?.legacyType || 'other', companyId: f.companyId || null, siteId: f.siteId || null,
                          inspectionIntervalMonths: Math.max(1, Math.min(120, Math.round(+f.interval || 12))) };
    FIELDS.forEach(k => params[k] = typeof f[k] === 'string' ? f[k].trim() : f[k]);
    params.industry = this.industry;   // (the server works it out again from the type)
    params.latitude = num(f.latitude); params.longitude = num(f.longitude);
    // its specification (the server checks it against its class's fields), when it has some or had some
    if (this.specFields.length || Object.keys(f.spec || {}).length) {
      const spec: any = {};
      Object.entries(f.spec || {}).forEach(([k, v]) => { const t = typeof v === 'string' ? v.trim() : v; if (t !== '' && t !== null && t !== undefined) { spec[k] = t; } });
      params.spec = spec;
    }
    // the older screens show the client's name and address from the asset
    params.companyName = client?.companyName || '';
    ['address', 'city', 'state', 'zip', 'phone'].forEach(k => { if (client && client[k] !== undefined) { params[k] = client[k]; } });
    if (this.picture?.isUploaded) { const { previewUrl, ...kept } = this.picture; params.assetsImage = kept; }   // (the preview link expires: not kept)
    if (!this.assetKey) { params.assetTags = this.assetTag; params.id = ''; }
    else { params.id = this.assetKey; }
    this.backend.addOrEditAssets(params).pipe(take(1)).subscribe(
      (r: any) => {
        this.saving = false;
        if (this.assetKey) {
          // then what its structure parts changed (a turbine's sizes make its 3D model again): one Save for the page
          const parts = this.structure ? this.structure.save() : Promise.resolve([]);
          parts.then(done => this.toastr.success(done.length ? `With its ${done.join(', ')}` : '', `${this.word} saved`))
            .catch(e => this.toastr.error(e?.message || 'Could not save it', `${this.word} saved, but not its ${e?.part || 'structure'}`));
          this.loaded = false; return;
        }
        // which place it went to, opened on a tap
        const placeRoute = this.form.siteId ? ['/dashboard/sites', this.form.siteId] : this.form.companyId ? ['/dashboard/clients', this.form.companyId] : null;
        const t = this.toastr.success(placeRoute ? `Tap to open ${this.placeSite?.name || this.placeClient?.companyName}` : '', `${this.word} added to ${this.placeText}`);
        if (placeRoute) { t.onTap.pipe(take(1)).subscribe(() => this.router.navigate(placeRoute)); }
        this.router.navigate(['/dashboard/assets', r.id]);
      },
      e => { this.saving = false; this.error = `Could not save: ${e?.message || e}`; });
  }

  cancel(): void {
    if (this.assetKey) { this.fill(); return; }
    if (this.chosen && !this.route.snapshot.queryParamMap.get('type')) { this.chosen = null; return; }
    const q = this.route.snapshot.queryParamMap;
    if (this.placeChosen && this.hasPlaces && !q.get('siteId') && !q.get('companyId')) { this.placeChosen = false; return; }
    this.location.back();
  }
}
