import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/** Ranges as written in the box: one a line, a network then an optional label ("203.0.113.0/24 Head office VPN"). */
export function parseRanges(text: string): { cidr: string, label: string }[] {
  return text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'))
    .map(l => { const [cidr, ...rest] = l.split(/\s+/); return { cidr, label: rest.join(' ') }; });
}
export const rangesText = (rs: { cidr: string, label: string }[] | null | undefined) => (rs || []).map(r => `${r.cidr}${r.label ? ' ' + r.label : ''}`).join('\n');

/**
 * An organisation's allowed networks (integrations plan I1; functions/src/ip-allow.ts, api/networks.ts;
 * docs/IP-ALLOW-LIST.md), for its administrators: the networks its service accounts' calls (or everyone's) may come
 * from. Enterprise. Shows the address the platform sees, and refuses a list for everyone that would lock you out.
 */
@Component({
  selector: 'app-org-networks',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .lead { color: var(--dd-ink-2); margin: 0 0 12px; font-size: 0.9rem; max-width: 80ch; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .chip { font-size: 0.74rem; padding: 2px 8px; border-radius: 10px; background: var(--dd-raised); }
    .chip.on { background: var(--dd-primary-soft); }
    .opt { display: flex; gap: 6px; align-items: flex-start; font-size: 0.88rem; margin: 4px 0; }
    .opt small { display: block; color: var(--dd-ink-2); font-size: 0.78rem; }
    .kept { font: 0.84rem/1.5 var(--dd-font-mono, ui-monospace, monospace); padding: 8px 10px; background: var(--dd-surface-2, transparent); border-radius: 6px; max-width: 560px; }
    textarea { width: 100%; max-width: 560px; min-height: 110px; font: 0.84rem/1.5 var(--dd-font-mono, ui-monospace, monospace); padding: 8px 10px;
               border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); color: inherit; margin-top: 8px; }
    .row { display: flex; gap: 8px; align-items: center; margin-top: 10px; flex-wrap: wrap; }
    .mono { font-family: var(--dd-font-mono, ui-monospace, monospace); }
  `],
  template: `
    @if (v) {
      <mat-card appearance="outlined" class="org-card" id="networks">
        <h2>Allowed networks</h2>
        <p class="lead">Only accept calls from your own networks: your offices, VPN and the servers your systems run on. Calls from anywhere else are refused.</p>
        <p class="muted" data-part="your-ip">The platform sees you at <b class="mono">{{ v.yourIp || 'an unknown address' }}</b>.
          @if (v.ipAllow) { <span class="chip on">{{ v.ipAllow.ranges.length }} network{{ v.ipAllow.ranges.length === 1 ? '' : 's' }}, {{ v.ipAllow.mode === 'everyone' ? 'everyone' : 'service accounts' }}</span> }
          @else { <span class="chip">From anywhere</span> }</p>
        @if (!v.applied) {
          <dd-upsell feature="allowed-networks"></dd-upsell>
          <p class="muted" data-part="edition-note">{{ v.ipAllow ? 'This list is kept but not applied in this edition. ' : '' }}A service account's own networks (Service accounts › May do) apply on every edition.</p>
        }
        @if (v.applied) {
          <label class="opt"><input type="radio" name="netMode" [checked]="mode === 'service-accounts'" (change)="mode = 'service-accounts'">
            <span>Service accounts only<small>Your scripts and systems; people sign in from anywhere</small></span></label>
          <label class="opt"><input type="radio" name="netMode" [checked]="mode === 'everyone'" (change)="mode = 'everyone'" data-field="net-everyone">
            <span>Everyone<small>People too. Someone in several organisations is held by each list that applies to them</small></span></label>
          <textarea [(ngModel)]="text" data-field="net-ranges" aria-label="Allowed networks"
            placeholder="One a line: a network and a label&#10;203.0.113.0/24 Head office&#10;198.51.100.7 Historian gateway&#10;2001:db8::/48 VPN"></textarea>
          <div class="row">
            <button mat-flat-button color="primary" (click)="save()" [disabled]="busy || !text.trim()" data-act="net-save">Save</button>
            <button mat-button (click)="addMine()" [disabled]="busy || !v.yourIp">Add my address</button>
            @if (v.ipAllow) { <button mat-button color="warn" (click)="clear()" [disabled]="busy" data-act="net-clear">From anywhere again</button> }
          </div>
        } @else if (v.ipAllow) {
          <!-- kept from a higher edition: shown as it is, not editable; it can still be removed -->
          <pre class="kept" data-part="net-kept">{{ keptText() }}</pre>
          <div class="row"><button mat-button color="warn" (click)="clear()" [disabled]="busy" data-act="net-clear">Remove the kept list</button></div>
        }
      </mat-card>
    }
  `,
})
export class OrgNetworksComponent implements OnChanges {
  @Input() orgId = '';
  v: Awaited<ReturnType<BackendService['platformApi']['identity']['ipAllow']>> | null = null;
  mode: 'service-accounts' | 'everyone' = 'service-accounts';
  text = '';
  busy = false;

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }
  private get api() { return this.backend.platformApi.identity; }

  ngOnChanges(): void { if (this.orgId) { this.load(); } }

  private load(): Promise<void> {
    return this.api.ipAllow(this.orgId).then(v => {
      this.v = v; this.mode = v.ipAllow?.mode || 'service-accounts'; this.text = rangesText(v.ipAllow?.ranges);
    }).catch(() => { this.v = null; }).finally(() => this.cd.markForCheck());
  }

  keptText(): string { return `${this.v?.ipAllow?.mode === 'everyone' ? 'Everyone' : 'Service accounts only'}\n${rangesText(this.v?.ipAllow?.ranges)}`; }
  addMine(): void {
    const ip = this.v?.yourIp;
    if (ip && !this.text.includes(ip)) { this.text = (this.text.trim() ? this.text.trim() + '\n' : '') + `${ip} My address`; }
  }

  private run(p: Promise<any>, done: string): void {
    this.busy = true;
    p.then(() => { this.toastr.success('', done); return this.load(); })
      .catch(e => this.toastr.error(e?.message || 'Could not save', 'Allowed networks'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  save(): void { this.run(this.api.setIpAllow(this.orgId, { mode: this.mode, ranges: parseRanges(this.text) }), 'Allowed networks saved'); }
  clear(): void { if (confirm('Accept calls from anywhere again?')) { this.run(this.api.setIpAllow(this.orgId, { clear: true }), 'Calls accepted from anywhere'); } }
}
