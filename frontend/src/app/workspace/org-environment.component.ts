import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * How often an organisation's environmental data is fetched (Admin › Organisation; functions/src/api/environment.ts):
 * Community daily; Professional and Enterprise every 1, 3, 6 or 24 hours, within the installation's ceiling; the same for
 * its own provider (org-weather-provider.component.ts).
 */
@Component({
  selector: 'app-org-environment',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (v) {
      <h2>Environmental data</h2>
      <p class="lead">Weather, air and sea conditions at your placed assets are kept as hourly values; this is how often new ones are fetched.</p>
      @if (v.source === 'off' && !v.ownProvider) {
        <p class="note" data-part="env-off">This installation has no source of environmental data yet (its operators choose one).</p>
      } @else {
        @if (v.tier === 'community') {
          <!-- locked settings: the value as plain text and the teaser, never a control that does nothing (docs/EDITIONS.md) -->
          <p class="fld" data-part="pull-hours-fixed">Fetch new data every <b>day</b></p>
          <p class="note" data-part="env-tier">Community fetches once a day.</p>
          <dd-upsell feature="weather-hourly"></dd-upsell>
          <dd-upsell feature="weather-alerts"></dd-upsell>
        } @else {
          <label class="fld">Fetch new data every
            <select [ngModel]="v.chosen" (ngModelChange)="save($event)" [disabled]="!canEdit || v.allowed.length < 2 || busy" data-field="pull-hours">
              @for (h of options; track h) { <option [ngValue]="h" [disabled]="!v.allowed.includes(h)">{{ h === 24 ? 'day' : h + ' hour' + (h === 1 ? '' : 's') }}</option> }
            </select></label>
          <label class="fld">Alert after
            <select [ngModel]="v.alertLevel" (ngModelChange)="setLevel($event)" [disabled]="!canEdit || busy" data-field="alert-level">
              <option value="high">high and severe events (storms, heavy rain, dust, waves, disasters)</option>
              <option value="severe">severe events only</option><option value="moderate">moderate events too</option><option value="off">nothing (no alerts)</option>
            </select></label>
          <p class="note">An asset hit by such weather, or a disaster reported near it, since its last inspection shows on Home to look at; so does such weather in the forecast for an asset with defects open.</p>
          <label class="fld">Propose an inspection after
            <select [ngModel]="v.recommendAfter" (ngModelChange)="setRecommend($event)" [disabled]="!canEdit || busy" data-field="recommend-after">
              <option value="severe">severe events</option><option value="high">high and severe events</option><option value="off">nothing (alerts only)</option>
            </select></label>
          <p class="note">After such an event, looking again at the asset's open defects (those not yet to be repaired or replaced) is proposed in Assess, for someone who may approve to decide.{{ v.tier === 'enterprise' ? ' Defects your own history links with that weather (Weather and wear) come first, and its reason says so.' : '' }}</p>
        }
      }
    }
  `,
  styles: [`.fld { display: flex; align-items: center; gap: 8px; font-size: 0.9rem; }
    .fld select { padding: 5px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent; color: inherit; font: inherit; }
    .note { font-size: 0.82rem; color: var(--dd-ink-2); margin: 8px 0 0; } .lead { font-size: 0.86rem; color: var(--dd-ink-2); }`],
})
export class OrgEnvironmentComponent implements OnChanges {
  @Input() orgId: string;
  @Input() canEdit = false;
  readonly options = [1, 3, 6, 24];
  v: any = null;
  busy = false;
  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }
  ngOnChanges(): void {
    if (this.orgId) { this.backend.platformApi.environment.ofOrg(this.orgId).then(v => { this.v = v; this.cd.markForCheck(); }).catch(() => null); }
  }
  setLevel(level: string): void {
    this.busy = true;
    this.backend.platformApi.environment.setAlertLevel(this.orgId, level)
      .then(() => { this.v = { ...this.v, alertLevel: level }; this.toastr.success('', level === 'off' ? 'No after-event alerts' : 'Saved'); })
      .catch(e => this.toastr.error('', e?.message || 'Could not change it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  setRecommend(level: string): void {
    this.busy = true;
    this.backend.platformApi.environment.setRecommendAfter(this.orgId, level)
      .then(() => { this.v = { ...this.v, recommendAfter: level }; this.toastr.success('', level === 'off' ? 'No inspections proposed after events' : 'Saved'); })
      .catch(e => this.toastr.error('', e?.message || 'Could not change it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  save(h: number): void {
    this.busy = true;
    this.backend.platformApi.environment.setOrg(this.orgId, h)
      .then(() => { this.v = { ...this.v, chosen: h, pullHours: h }; this.toastr.success('', `Fetched every ${h === 24 ? 'day' : h + ' hours'}`); })
      .catch(e => this.toastr.error('', e?.message || 'Could not change it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
}
