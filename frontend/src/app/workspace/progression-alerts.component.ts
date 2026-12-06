import { ChangeDetectionStrategy, Component, Input, OnChanges } from '@angular/core';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';

/**
 * Defects that got worse faster than usual (the AI plan, step F2; functions/src/api/progression.ts): the organisation's
 * open alerts on the dashboard (or one asset's, given assetId), each with its asset, what changed and why it stands
 * out; open in Review, acknowledge or dismiss.
 */
@Component({
  selector: 'app-progression-alerts',
  template: `
    @if (alerts.length) {
      <section class="pa" data-part="progression-alerts">
        <div class="pa__head"><mat-icon>trending_up</mat-icon><b>Alerts: getting worse, and your methods</b><span class="muted">{{ alerts.length }} open</span>
          <span class="spacer"></span>
          @if (alerts.length > shown) { <button type="button" class="link" (click)="shown = alerts.length">Show all</button> }</div>
        @for (a of alerts.slice(0, shown); track a.id) {
          <div class="pa__row" [attr.data-alert]="a.id">
            <span class="what">@if (a.level) { <span class="lvl" [attr.data-level]="a.level">{{ a.level }}</span> }<b>{{ a.assetName || '' }}</b>{{ a.assetName ? ' · ' : '' }}{{ a.reason }}</span>
            <span class="muted">{{ a.fromDate }} → {{ a.date }}{{ a.basis === 'rule' ? ' · few changes yet: a simple rule' : '' }}</span>
            <span class="acts">
              <button type="button" class="link" (click)="open(a)">Open</button>
              @if (org.canEdit) {
                <button type="button" class="link" (click)="decide(a, 'acknowledged')" data-act="alert-ack">Acknowledge</button>
                <button type="button" class="link muted" (click)="decide(a, 'dismissed')" data-act="alert-dismiss">Dismiss</button>
              }
            </span>
          </div>
        }
      </section>
    }`,
  styles: [`
    .pa { background: var(--dd-surface); border: 1px solid var(--dd-line); border-left: 3px solid #ec835a; border-radius: 6px; padding: 10px 14px; margin-bottom: 12px;
          display: flex; flex-direction: column; gap: 6px; }
    .pa__head { display: flex; align-items: center; gap: 8px; font-size: 0.9rem; }
    .pa__head mat-icon { color: #ec835a; }
    .pa__row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 12px; align-items: center; font-size: 0.84rem; padding: 4px 0; border-top: 1px solid var(--dd-line); }
    .what { overflow: hidden; text-overflow: ellipsis; }
    .lvl { font-size: 0.68rem; padding: 0 6px; margin-right: 6px; border-radius: 8px; background: #fff1d6; color: #7a5200; text-transform: uppercase; }
    .lvl[data-level=critical] { background: #fbe0e0; color: #9b1c1c; } .lvl[data-level=info] { background: #e3edf8; color: #2a5a8a; }
    .acts { display: flex; gap: 10px; white-space: nowrap; }
    .muted { color: var(--dd-ink-2); font-size: 0.8rem; }
    .spacer { flex: 1; }
    .link { border: 0; background: none; padding: 0; font: inherit; font-size: 0.82rem; color: var(--dd-primary); cursor: pointer; }
    .link.muted { color: var(--dd-ink-2); }
  `],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class ProgressionAlertsComponent implements OnChanges {
  /** One asset's alerts; none: the organisation's. */
  @Input() assetId: string | null = null;
  alerts: any[] = [];
  shown = 5;

  constructor(public org: OrgContextService, private backend: BackendService, private router: Router, private toastr: ToastrService) { }

  ngOnChanges(): void { this.load(); }
  ngOnInit(): void { this.load(); }

  load(): void {
    const orgId = this.org.organisation?.id;
    if (!this.assetId && !orgId) { setTimeout(() => this.load(), 800); return; }
    const p = this.assetId ? this.backend.platformApi.ai.assetAlerts(this.assetId, 'open') : this.backend.platformApi.ai.orgAlerts(orgId, 'open');
    p.then(r => this.alerts = r.alerts).catch(() => this.alerts = []);
  }

  open(a: any): void {
    this.router.navigate(['/dashboard/projects', a.projectId, 'review'], { queryParams: { item: a.evidenceId || null, finding: a.findingId } });
  }

  decide(a: any, status: string): void {
    this.backend.platformApi.ai.decideAlert(a.id, status)
      .then(() => { this.alerts = this.alerts.filter(x => x.id !== a.id); this.toastr.success('', status === 'acknowledged' ? 'Acknowledged' : 'Dismissed'); })
      .catch(e => this.toastr.error('', e?.message || 'Could not change it'));
  }
}
