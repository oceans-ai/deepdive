import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { BackendService } from '../services/backend.service';

const ACTIONS: Record<string, string> = {
  'access.grant': 'Role given or ended', 'access.role': 'Role changed', 'access.member': 'Member changed', 'access.invitation': 'Invitation',
  'access.service-account': 'Service account', 'security.sign-in': 'Sign-in security', 'security.mfa-reset': 'Second step reset',
  'security.networks': 'Allowed networks', 'security.own-sign-in': 'Own sign-in', 'integration.webhook': 'Webhook', governance: 'Governance',
  'report.sign': 'Report signed or reviewed', 'report.issue': 'Report issued', 'report.change-request': 'Change request', 'operator.setting': 'Operator setting',
  'data.delete': 'Removed', 'data.export': 'Data taken out', 'data.register': 'Asset register synced', 'data.changes': 'Changes read', call: 'Call',
};

/**
 * An organisation's security audit log (integrations plan I2; functions/src/audit.ts, api/audit.ts; docs/AUDIT-LOG.md),
 * for its administrators: changes to access and settings, removals, data taken out, and refused calls, with who and
 * from where. Enterprise; monitoring tools read the same through the API.
 */
@Component({
  selector: 'app-org-audit',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .lead { color: var(--dd-ink-2); margin: 0 0 12px; font-size: 0.9rem; max-width: 80ch; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .bar { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; font-size: 0.86rem; }
    .bar select { font: inherit; padding: 4px 6px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); color: inherit; }
    .wrap { max-height: 420px; overflow-y: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
    th { text-align: left; color: var(--dd-ink-2); font-weight: 500; padding: 5px 6px; border-bottom: 1px solid var(--dd-line); position: sticky; top: 0; background: var(--dd-surface); }
    td { padding: 5px 6px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    .mono { font-family: var(--dd-font-mono, ui-monospace, monospace); font-size: 0.76rem; word-break: break-all; }
    tr.denied td:first-child { box-shadow: inset 3px 0 0 var(--dd-critical, #c62828); }
    .chip { font-size: 0.72rem; padding: 1px 7px; border-radius: 10px; background: var(--dd-raised); white-space: nowrap; }
  `],
  template: `
    @if (shown) {
      <mat-card appearance="outlined" class="org-card" id="audit">
        <h2>Audit log</h2>
        <p class="lead">Changes to access and settings, removals, data taken out, and refused calls: who, when and from where.
          Kept {{ keepDays }} days. Your monitoring (Splunk, Sentinel, Elastic) reads the same from the API (docs/AUDIT-LOG.md).</p>
        @if (note) {
          @if (edition) { <dd-upsell feature="audit-log"></dd-upsell> }
          <p class="muted" data-part="audit-note">{{ note }}</p>
        } @else {
          <div class="bar">
            <select [(ngModel)]="outcome" (ngModelChange)="load()" aria-label="Which" data-field="audit-outcome">
              <option value="">Everything</option><option value="denied">Refused only</option><option value="done">Done only</option>
            </select>
            <span class="muted">The latest 50</span>
          </div>
          @if (entries.length) {
            <div class="wrap"><table data-part="audit-entries"><thead><tr><th>When</th><th>Who</th><th>What</th><th>From</th><th></th></tr></thead><tbody>
              @for (e of entries; track e.id) {
                <tr [class.denied]="e.outcome === 'denied'" [attr.data-action]="e.action">
                  <td>{{ when(e.at) }}</td>
                  <td>{{ e.actor?.name || e.actor?.id || 'Not signed in' }}</td>
                  <td>{{ label(e.action) }}@if (e.outcome === 'denied') { : refused{{ e.code ? ' (' + e.code + ')' : '' }} }
                    <div class="mono">{{ e.method }} {{ e.path }}</div></td>
                  <td class="mono">{{ e.ip }}</td>
                  <td>@if (e.repeats) { <span class="chip">×{{ e.repeats + 1 }}</span> }</td>
                </tr>
              }
            </tbody></table></div>
          } @else { <p class="muted">Nothing yet.</p> }
        }
      </mat-card>
    }
  `,
})
export class OrgAuditComponent implements OnChanges {
  @Input() orgId = '';
  shown = false;
  entries: any[] = [];
  note = '';
  /** this edition doesn't have it (the teaser shows) */
  edition = false;
  outcome = '';
  keepDays = 400;

  constructor(private backend: BackendService, private cd: ChangeDetectorRef) { }

  ngOnChanges(): void { if (this.orgId) { this.load(); } }

  load(): void {
    this.backend.platformApi.identity.audit(this.orgId, { outcome: this.outcome || undefined })
      .then(r => { this.entries = r.entries; this.note = ''; this.shown = true; })
      .catch(e => {
        // an edition below Enterprise: said; not an administrator: the card stays hidden
        if (e?.code === 'edition') { this.note = 'What happens is recorded already: moving to Enterprise shows its history.'; this.edition = true; this.shown = true; } else { this.shown = false; }
      })
      .finally(() => this.cd.markForCheck());
  }

  label(a: string): string { return ACTIONS[a] || a; }
  when(t: string): string { const d = new Date(t); return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
}
