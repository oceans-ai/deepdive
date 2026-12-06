import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { merge, Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';

/** New client (/dashboard/clients/new) or edit one (/dashboard/clients/:clientId/edit): name, address and main contact. */
@Component({
    selector: 'app-client-form-page',
    template: `
    <div class="ws-page">
      <div class="ws-bar"><div><h1>{{ id ? 'Edit ' + (client?.companyName || org.label('client').toLowerCase()) : 'New ' + org.label('client').toLowerCase() }}</h1>
      <div class="ws-bar__sub">An organisation you inspect {{ org.label('asset', true).toLowerCase() }} for</div></div></div>
      <form class="ws-body ws-form" (ngSubmit)="save()" #f="ngForm">
        <section class="ws-form__section">
          <h2>Name</h2>
          <div class="ws-form__grid">
            <div class="field wide"><label class="dlg-label">Name</label>
            <mat-form-field appearance="outline">
              <input matInput id="client-name" name="companyName" [(ngModel)]="form.companyName" required maxlength="120">
            </mat-form-field></div>
          </div>
        </section>
        <section class="ws-form__section">
          <h2>Address</h2>
          <div class="ws-form__grid">
            <div class="field wide"><label class="dlg-label">Street address</label>
            <mat-form-field appearance="outline">
              <input matInput name="address" [(ngModel)]="form.address" maxlength="200"></mat-form-field></div>
              <div class="field"><label class="dlg-label">City</label>
              <mat-form-field appearance="outline"><input matInput name="city" [(ngModel)]="form.city" maxlength="100"></mat-form-field></div>
              <div class="field"><label class="dlg-label">State or region</label>
              <mat-form-field appearance="outline"><input matInput name="state" [(ngModel)]="form.state" maxlength="100"></mat-form-field></div>
              <div class="field"><label class="dlg-label">Postcode</label>
              <mat-form-field appearance="outline"><input matInput name="zip" [(ngModel)]="form.zip" maxlength="20"></mat-form-field></div>
              <div class="field"><label class="dlg-label">Country</label>
              <mat-form-field appearance="outline"><input matInput name="country" [(ngModel)]="form.country" maxlength="100"></mat-form-field></div>
              <div class="field"><label class="dlg-label">Phone</label>
              <mat-form-field appearance="outline"><input matInput name="phone" type="tel" [(ngModel)]="form.phone" maxlength="40"></mat-form-field></div>
            </div>
          </section>
          <section class="ws-form__section">
            <h2>Main contact</h2>
            <p class="hint">Who to talk to about their {{ org.label('asset', true).toLowerCase() }}. To give them access to deepdive, invite them from the {{ org.label('client').toLowerCase() }}'s page.</p>
            <div class="ws-form__grid">
              <div class="field wide"><label class="dlg-label">Name</label>
              <mat-form-field appearance="outline"><input matInput name="contactName" [(ngModel)]="form.contactName" maxlength="120"></mat-form-field></div>
              <div class="field"><label class="dlg-label">Email</label>
              <mat-form-field appearance="outline"><input matInput name="contactEmail" type="email" email [(ngModel)]="form.contactEmail" maxlength="200"></mat-form-field></div>
              <div class="field"><label class="dlg-label">Phone</label>
              <mat-form-field appearance="outline"><input matInput name="contactPhone" type="tel" [(ngModel)]="form.contactPhone" maxlength="40"></mat-form-field></div>
            </div>
          </section>
          <div class="ws-form__actions">
            @if (error) {
              <span class="error">{{ error }}</span>
            }
            @if (id && org.canEdit) { <button mat-button type="button" class="del" (click)="remove()" [disabled]="saving" data-act="client-delete">Delete</button> }
            <button mat-button type="button" (click)="cancel()">Cancel</button>
            <button mat-flat-button class="save-button" type="submit" [disabled]="!f.valid || saving">{{ saving ? 'Saving…' : id ? 'Save' : 'Create' }}</button>
          </div>
        </form>
      </div>`,
    styles: [`.save-button { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); min-width: 110px; } .save-button[disabled] { background: var(--dd-raised); }`],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ClientFormPageComponent implements OnInit, OnDestroy {
  id: string = null;
  client: any;
  form: any = { companyName: '', address: '', city: '', state: '', zip: '', country: '', phone: '', contactName: '', contactEmail: '', contactPhone: '' };
  saving = false;
  error = '';
  private loaded = false;
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, private router: Router, private location: Location, private backend: BackendService,
              public ui: UiService, public org: OrgContextService) { }

  ngOnInit(): void {
    merge(this.route.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => {
      if (this.loaded) { return; }
      this.id = this.route.snapshot.paramMap.get('clientId');
      if (this.id) {
        this.client = this.ui.allCompanies.find(c => c.id === this.id);
        if (!this.client) { return; }   // not loaded yet
        Object.keys(this.form).forEach(k => this.form[k] = this.client[k] || '');
      }
      this.loaded = true;
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  save(): void {
    this.saving = true; this.error = '';
    this.backend.saveClient({ id: this.id, ...this.form, companyName: this.form.companyName.trim() })
      .then(id => this.router.navigate(['/dashboard/clients', id]))
      .catch(e => { this.saving = false; this.error = `Could not save: ${e?.message || e}`; });
  }

  /** Only an empty client can be deleted: the platform says what is still in it otherwise. */
  remove(): void {
    if (!this.id || !window.confirm(`Delete this ${this.org.label('client').toLowerCase()}? This can't be undone.`)) { return; }
    this.saving = true;
    this.backend.platformApi.account.deleteClient(this.id)
      .then(() => { this.router.navigate(['/dashboard/home']); })
      .catch(e => window.alert(e?.message || 'Could not delete it'))
      .finally(() => { this.saving = false; });
  }
  cancel(): void { this.location.back(); }
}
