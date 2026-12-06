import { ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, Output } from '@angular/core';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * After-event alerts (functions/src/environment/event-alerts.ts): assets hit by severe weather or a disaster reported
 * near them since they were last inspected. Each: what happened and when, when it was last inspected, and what to do:
 * plan an inspection (the asset's new inspection), acknowledge (seen, will deal with it), dismiss (no need).
 * On Home (all of them) and on an asset's Conditions (its own, compact).
 */
@Component({
  selector: 'app-event-alerts',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ea" data-part="event-alerts">
      @if (!compact) {
        <div class="ea__head"><b>Severe weather: since their last inspection, or coming</b>
          <span class="muted">Storms, heavy rain, dust, high waves and disasters reported near your {{ assetWord }}, and those forecast where defects are open: worth a look.</span></div>
      }
      @for (a of alerts; track a.id) {
        <div class="ea__row" [attr.data-alert]="a.id" [attr.data-status]="a.status" [attr.data-forecast]="!!a.forecast">
          <mat-icon class="sev" [attr.data-sev]="a.severity">{{ icon(a) }}</mat-icon>
          <div class="ea__what">
            @if (!compact) { <a class="asset" (click)="open(a)">{{ a.assetName }}</a> }
            <span class="hl">@if (a.forecast) { <span class="chip fc" data-part="ea-forecast">Coming</span> }{{ a.headline }}</span>
            <span class="muted">{{ days(a) }}{{ a.events.length > 1 ? ' · ' + a.events.length + ' events' : '' }}</span>
            @if (a.forecast) {
              <span class="muted" [title]="eventsText(a)">{{ a.openDefects }} defect{{ a.openDefects === 1 ? '' : 's' }} open at its latest inspection{{ relatedText(a) }}</span>
            } @else {
              <span class="muted" [title]="eventsText(a)">{{ inspectedText(a) }}</span>
            }
            @if (a.recommendation) {
              <a class="prop" data-part="ea-proposed" (click)="assess(a)" title="Proposed by deepdive after the alert: approve or reject it in Assess">
                <mat-icon>assignment</mat-icon>Inspection of {{ a.recommendation.cases }} open defect{{ a.recommendation.cases === 1 ? '' : 's' }} proposed</a>
            }
          </div>
          <div class="ea__act">
            @if (a.status === 'planned') { <span class="chip planned" [title]="a.closedBy?.name || ''">Inspection planned</span> }
            @else if (a.status === 'acknowledged') { <span class="chip">Acknowledged</span> }
            @if (a.canDecide !== false) {
              @if (a.status !== 'planned') { <button mat-stroked-button type="button" (click)="plan(a)" data-act="ea-plan">Plan an inspection</button> }
              @if (a.status === 'open' || a.status === 'planned') { <button mat-button type="button" (click)="set(a, 'acknowledged')" data-act="ea-ack">Acknowledge</button> }
              <button mat-button type="button" (click)="set(a, 'dismissed')" data-act="ea-dismiss">Dismiss</button>
            }
          </div>
        </div>
      }
      @if (!alerts.length && !compact) { <p class="muted">None open.</p> }
    </div>
  `,
  styles: [`.ea { display: flex; flex-direction: column; gap: 6px; } .ea__head { display: flex; flex-direction: column; gap: 2px; margin-bottom: 4px; }
    .ea__row { display: flex; gap: 10px; align-items: center; background: var(--dd-surface); border: 1px solid var(--dd-line); border-left: 4px solid #d97a00; border-radius: 8px; padding: 8px 10px; flex-wrap: wrap; }
    .ea__row[data-status=planned] { border-left-color: #2f74c0; } .ea__row[data-status=acknowledged] { border-left-color: var(--dd-line-strong, #999); }
    .sev { color: #d97a00; } .sev[data-sev=severe] { color: #c62828; }
    .ea__what { flex: 1; min-width: 240px; display: flex; flex-direction: column; gap: 1px; font-size: 0.86rem; }
    .asset { font-weight: 700; cursor: pointer; color: var(--dd-primary); } .hl { font-weight: 600; }
    .muted { color: var(--dd-ink-2); font-size: 0.8rem; }
    .ea__act { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; }
    .chip { font-size: 0.74rem; border: 1px solid var(--dd-line); border-radius: 10px; padding: 1px 8px; } .chip.planned { border-color: #2f74c0; color: #2f74c0; }
    .chip.fc { border-color: #6d4cc2; color: #6d4cc2; margin-right: 6px; font-weight: 600; }
    .ea__row[data-forecast=true] { border-left-color: #6d4cc2; }
    .prop { display: inline-flex; align-items: center; gap: 4px; font-size: 0.8rem; color: var(--dd-primary); cursor: pointer; } .prop mat-icon { font-size: 16px; width: 16px; height: 16px; }`],
})
export class EventAlertsComponent {
  @Input() alerts: any[] = [];
  /** On an asset's own page: no asset names, no heading. */
  @Input() compact = false;
  @Input() assetWord = 'assets';
  @Output() changed = new EventEmitter<void>();
  constructor(private backend: BackendService, private router: Router, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  icon(a: any): string {
    const k = a.events?.find((e: any) => e.severity === a.severity)?.kind || '';
    return k.startsWith('disaster-') ? 'warning' : k === 'heavy-rain' ? 'water_drop' : k === 'dust' ? 'blur_on' : k === 'high-waves' ? 'waves'
      : k === 'heat' ? 'thermostat' : k === 'hard-frost' || k === 'heavy-snow' ? 'ac_unit' : 'thunderstorm';
  }
  private fmt(d: string): string { return new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); }
  days(a: any): string { return a.firstDay === a.lastDay ? this.fmt(a.firstDay) : `${this.fmt(a.firstDay)} – ${this.fmt(a.lastDay)}`; }
  inspectedText(a: any): string {
    if (a.status === 'planned' && a.closedBy) { return `Inspection planned: ${a.closedBy.name}${a.closedBy.date ? ' on ' + a.closedBy.date : ''}`; }
    const li = a.lastInspection;
    if (!li?.date) { return 'Not inspected before'; }
    const months = Math.round((new Date(`${a.firstDay}T00:00:00Z`).getTime() - new Date(`${li.date}T00:00:00Z`).getTime()) / (30.44 * 86400000));
    return `Last inspected ${li.date}${months >= 1 ? ` (${months} month${months === 1 ? '' : 's'} before)` : ''}: ${li.name}`;
  }
  eventsText(a: any): string { return (a.events || []).map((e: any) => `${e.day}: ${e.label}${e.name ? ' ' + e.name : ''}${e.peak !== null && e.peak !== undefined ? ` (${e.peak} ${e.unit || ''})` : ''}${e.distanceKm !== null && e.distanceKm !== undefined ? `, reported ${e.distanceKm} km away` : ''}`).join('\n'); }
  /** What its own history links with the weather coming (Enterprise: degradation.ts). */
  relatedText(a: any): string {
    const r = (a.related || []).filter((x: any, i: number, all: any[]) => all.findIndex(y => y.defectClass === x.defectClass) === i);
    return r.length ? `; your history links ${r.slice(0, 2).map((x: any) => `${x.defectClass} with ${String(x.driverLabel).toLowerCase()}`).join(', ')}` : '';
  }
  assess(a: any): void { this.router.navigate(['/dashboard/assets', a.assetId, 'assess']); }
  open(a: any): void { this.router.navigate(['/dashboard/assets', a.assetId]); }
  plan(a: any): void { this.router.navigate(['/dashboard/assets', a.assetId, 'inspections', 'new']); }
  set(a: any, status: string): void {
    this.backend.platformApi.environment.setEventAlert(a.id, status)
      .then(() => { a.status = status; this.toastr.success('', status === 'dismissed' ? 'Dismissed' : 'Acknowledged'); this.changed.emit(); this.cd.markForCheck(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not change it'));
  }
}
