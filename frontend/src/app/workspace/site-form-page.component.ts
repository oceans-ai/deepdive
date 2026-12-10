import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { merge, Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';
import { LocationPicker } from '../shared/location-picker';
import { ToastrService } from 'ngx-toastr';
import { startNewAsset } from './asset-form-page.component';

/** New site (/dashboard/sites/new?clientId=) or edit one (/dashboard/sites/:siteId/edit). */
@Component({
    selector: 'app-site-form-page',
    template: `
    <div class="ws-page">
      <div class="ws-bar"><div><h1>{{ id ? 'Edit ' + (site?.name || org.label('site').toLowerCase()) : 'New ' + word.toLowerCase() }}@if (!id && form.clientId !== undefined && ui.allCompanies.length) { <span class="for" data-part="new-site-for"> for {{ forText }}</span> }</h1>
      <div class="ws-bar__sub">{{ id ? word : 'An operational location for ' + org.label('asset', true).toLowerCase() }}</div></div></div>
      <form class="ws-body ws-form" (ngSubmit)="save()" #f="ngForm">
        <section class="ws-form__section">
          <h2>About the {{ word.toLowerCase() }}</h2>
          <div class="ws-form__grid">
            @if (ui.allCompanies.length && clientGiven) {
              <!-- made from inside a client (Home drilled into it, its page, a breadcrumb): it is for that one; asked only on Change (issue #2) -->
              <div class="field wide given" data-part="site-client-given"><label class="dlg-label">Whose {{ word.toLowerCase() }} is it?</label>
                <span>{{ forText }} · <a href="" (click)="$event.preventDefault(); clientGiven = false" data-act="change-client">Change</a></span></div>
            } @else if (ui.allCompanies.length) {
              <!-- whose site it is, asked first (2026-11-27): a named choice, not a silent "None" -->
              <div class="field wide"><label class="dlg-label">Whose {{ word.toLowerCase() }} is it?</label>
              <mat-form-field appearance="outline">
                <mat-select id="site-client" name="clientId" [(ngModel)]="form.clientId" required [placeholder]="'Choose the ' + org.label('client').toLowerCase() + ', or your own'" [attr.aria-label]="org.label('client')">
                  <mat-option value="own">Our own organisation</mat-option>
                  @for (c of ui.allCompanies; track c.id) {
                    <mat-option [value]="c.id">{{ c.companyName }} ({{ org.label('client').toLowerCase() }})</mat-option>
                  }
                </mat-select>
              </mat-form-field></div>
            }
            <div class="field wide"><label class="dlg-label">Name</label>
            <mat-form-field appearance="outline">
              <input matInput id="site-name" name="name" [(ngModel)]="form.name" required maxlength="120">
            </mat-form-field></div>
            @if (org.presets.length > 1 || form.siteType) {
              <div class="field"><label class="dlg-label">Type</label>
              <mat-form-field appearance="outline">
                <mat-select id="site-type" name="siteType" [(ngModel)]="form.siteType" aria-label="Type">
                  @for (p of org.presets; track p) {
                    <mat-option [value]="p.id">{{ p.labels.site.singular }} ({{ p.name }})</mat-option>
                  }
                </mat-select>
              </mat-form-field></div>
            }
            <div class="field wide"><label class="dlg-label">Description (optional)</label>
            <mat-form-field appearance="outline">
              <textarea matInput name="description" [(ngModel)]="form.description" rows="2" maxlength="1000"></textarea>
            </mat-form-field></div>
          </div>
        </section>
        <section class="ws-form__section">
          <h2>Where it is</h2>
          <p class="hint">A place name for people, and coordinates for maps (decimal degrees).</p>
          <div class="ws-form__grid">
            <div class="field wide"><label class="dlg-label">Location</label>
            <mat-form-field appearance="outline">
              <input matInput id="site-location" name="location" [(ngModel)]="form.location" maxlength="200" placeholder="e.g. North Sea, 40 km off Esbjerg">
            </mat-form-field></div>
            <div class="field"><label class="dlg-label">Latitude</label>
            <mat-form-field appearance="outline">
              <input matInput type="number" name="latitude" [(ngModel)]="form.latitude" min="-90" max="90" step="any">
            </mat-form-field></div>
            <div class="field"><label class="dlg-label">Longitude</label>
            <mat-form-field appearance="outline">
              <input matInput type="number" name="longitude" [(ngModel)]="form.longitude" min="-180" max="180" step="any">
            </mat-form-field></div>
            <div class="field pick-field"><label class="dlg-label">On the map</label>
              <button mat-stroked-button type="button" color="primary" class="pick-btn" (click)="pickPlace()" data-act="pick-place" title="Search an address, or click the map, and use the pin's place">
                <mat-icon>map</mat-icon> Pick on map</button></div>
          </div>
        </section>
        <div class="ws-form__actions">
          @if (error) {
            <span class="error">{{ error }}</span>
          }
          @if (id && org.canEdit) { <button mat-button type="button" class="del" (click)="remove()" [disabled]="saving" data-act="site-delete">Delete</button> }
            <button mat-button type="button" (click)="cancel()">Cancel</button>
          <button mat-flat-button class="save-button" type="submit" [disabled]="!f.valid || saving">{{ saving ? 'Saving…' : id ? 'Save' : 'Create' }}</button>
        </div>
      </form>
    </div>`,
    styles: [`h1 .for { font-weight: 400; color: var(--dd-ink-2); } .given span { display: block; padding: 6px 0 18px; } .pick-field { display: flex; flex-direction: column; } .pick-btn { height: 48px; align-self: flex-start; } .save-button { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); min-width: 110px; } .save-button[disabled] { background: var(--dd-raised); }`],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class SiteFormPageComponent implements OnInit, OnDestroy {
  id: string = null;
  site: any;
  /** A new site whose client was given (?clientId=, ?client=own): shown, not asked, until Change. */
  clientGiven = false;
  form: any = { name: '', clientId: null, siteType: null, location: '', latitude: null, longitude: null, description: '' };
  saving = false;
  error = '';
  private loaded = false;
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, private router: Router, private location: Location, private backend: BackendService,
              public ui: UiService, public org: OrgContextService, private places: LocationPicker,
              private toastr: ToastrService) { }

  /** Its place picked on a map (an address searched, the pin moved), its address as its location when none is written. */
  pickPlace(): void {
    const f = this.form;
    this.places.open({ lat: f.latitude, lon: f.longitude, query: f.location || f.name || '', title: `Where the ${this.word.toLowerCase()} is` }).afterClosed().subscribe(p => {
      if (!p) { return; }
      f.latitude = p.lat; f.longitude = p.lon;
      if (!String(f.location || '').trim() && p.address) { f.location = p.address.slice(0, 200); }
    });
  }

  /** The word for this kind of site (wind farm, solar plant, ...). */
  get word(): string { return this.form.siteType ? this.org.siteWord({ siteType: this.form.siteType }) : this.org.label('site'); }

  ngOnInit(): void {
    merge(this.route.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => {
      if (this.loaded) { return; }
      this.id = this.route.snapshot.paramMap.get('siteId');
      if (this.id) {
        this.site = this.ui.allSites.find(s => s.id === this.id);
        if (!this.site) { return; }   // not loaded yet
        this.form = { name: this.site.name || '', clientId: this.site.clientId || 'own', siteType: this.site.siteType || this.org.presets[0]?.id || null,
                      location: this.site.location || '', latitude: this.site.latitude ?? null, longitude: this.site.longitude ?? null,
                      description: this.site.description || '' };
      } else {
        // from a client's page it is that client's; "Our own" from the new-asset step; from Home, asked (undefined;
        // the question is shown only when there are clients, and with none it is the organisation's own)
        const q = this.route.snapshot.queryParamMap;
        this.form.clientId = q.get('clientId') || (q.get('client') === 'own' ? 'own' : undefined);
        this.clientGiven = !!this.form.clientId;
        this.form.siteType = this.org.presets[0]?.id || null;
      }
      this.loaded = true;
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  /** "North Sea Wind Ltd", "our own organisation". */
  /** The client chosen ('own': none). */
  get clientId(): string | null { return this.form.clientId && this.form.clientId !== 'own' ? this.form.clientId : null; }
  get forText(): string { return this.ui.allCompanies.find(c => c.id === this.clientId)?.companyName || 'our own organisation'; }

  save(): void {
    this.saving = true; this.error = '';
    const num = (v: any) => v === null || v === '' || v === undefined ? null : Number(v);
    this.backend.saveSite({ id: this.id, ...this.form, clientId: this.clientId, name: this.form.name.trim(), location: (this.form.location || '').trim(),
                            latitude: num(this.form.latitude), longitude: num(this.form.longitude) })
      .then(id => {
        if (!this.id) { this.toastr.success('', `${this.word} added for ${this.forText}`); }
        // made on the way to a new asset ("New site here…"): back to it, in the new site
        const q = this.route.snapshot.queryParamMap;
        if (!this.id && q.get('then') === 'asset') {
          startNewAsset(this.router, this.backend, { siteId: id, companyId: this.clientId || undefined, type: q.get('type') || undefined });
          return;
        }
        this.router.navigate(['/dashboard/sites', id]);
      })
      .catch(e => { this.saving = false; this.error = `Could not save: ${e?.message || e}`; });
  }

  /** Only an empty site can be deleted: the platform says what is still in it otherwise. */
  remove(): void {
    if (!this.id || !window.confirm(`Delete this ${this.word.toLowerCase()}? This can't be undone.`)) { return; }
    this.saving = true;
    this.backend.platformApi.account.deleteSite(this.id)
      .then(() => { this.router.navigate(['/dashboard/home']); })
      .catch(e => window.alert(e?.message || 'Could not delete it'))
      .finally(() => { this.saving = false; });
  }
  cancel(): void { this.location.back(); }
}
