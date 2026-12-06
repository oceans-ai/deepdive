import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

type Kind = { type: string, label: string, note: string, available: boolean };

/**
 * An organisation's webhooks and its event feed (integrations plan I1; functions/src/events.ts, api/maintenance.ts,
 * api/events.ts; docs/EVENTS.md), for its administrators: where events are sent (signed, retried), which ones each
 * address asks for, a test call, and the latest events, which systems that take no inbound calls pull from the feed.
 */
@Component({
  selector: 'app-org-webhooks',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card h2 { margin: 0 0 4px; font-size: 1.1rem; }
    h3 { font-size: 0.92rem; margin: 18px 0 6px; }
    .lead { color: var(--dd-ink-2); margin: 0 0 12px; font-size: 0.9rem; max-width: 80ch; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
    th { text-align: left; color: var(--dd-ink-2); font-weight: 500; padding: 6px; border-bottom: 1px solid var(--dd-line); }
    td { padding: 6px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    .chip { display: inline-block; font-size: 0.74rem; padding: 2px 8px; border-radius: 10px; background: var(--dd-raised); margin: 0 4px 4px 0; white-space: nowrap; }
    .mono { font-family: var(--dd-font-mono, ui-monospace, monospace); font-size: 0.8rem; word-break: break-all; }
    .bad { color: var(--dd-critical, #c62828); }
    .row-actions { display: flex; gap: 4px; justify-content: flex-end; flex-wrap: wrap; }
    .kinds { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 4px 16px; margin: 8px 0; font-size: 0.86rem; }
    .kinds label { display: flex; gap: 6px; align-items: flex-start; }
    .kinds label.off { color: var(--dd-ink-3); }
    .add { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-top: 10px; }
    .add input { font: inherit; font-size: 0.86rem; padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); min-width: 340px; }
    .secret { margin-top: 14px; padding: 14px 16px; border: 1px solid var(--dd-watch); border-radius: 6px; display: grid; gap: 6px; }
    .secret code { font-family: var(--dd-font-mono, ui-monospace, monospace); font-size: 0.8rem; word-break: break-all; user-select: all; }
    .feed { list-style: none; padding: 0; margin: 0; font-size: 0.86rem; max-height: 260px; overflow-y: auto; }
    .feed li { display: grid; grid-template-columns: 150px 1fr auto; gap: 10px; padding: 5px 0; border-bottom: 1px solid var(--dd-line); }
    .feed time { color: var(--dd-ink-2); white-space: nowrap; }
    pre { font-size: 0.76rem; background: var(--dd-raised); padding: 8px 10px; border-radius: 4px; overflow-x: auto; margin: 4px 0 0; }
  `],
  template: `
    @if (v) {
      <mat-card appearance="outlined" class="org-card" id="webhooks">
        <h2>Webhooks and events</h2>
        <p class="lead">Tell your other systems when something happens: a finding made or checked, a report signed, an inspection sealed,
          a recommendation approved, severe weather near an asset. Each call is signed with the webhook's secret and retried if it fails.
          Systems that can't take calls from outside (plant networks) pull the same events from the feed instead.</p>
        @if (v.webhooks.length) {
          <table><thead><tr><th>Address</th><th>Events</th><th>Last call</th><th></th></tr></thead><tbody>
            @for (h of v.webhooks; track h.id) {
              <tr [attr.data-hook]="h.id">
                <td class="mono">{{ h.url }}</td>
                <td>
                  @if (editing === h.id) {
                    <div class="kinds">
                      @for (k of v.catalogue; track k.type) {
                        <label [class.off]="!k.available" [title]="k.note"><input type="checkbox" [checked]="picked.has(k.type)" [disabled]="!k.available" (change)="toggle(k.type)"> {{ k.label }}</label>
                      }
                    </div>
                    <button mat-flat-button color="primary" (click)="saveEvents(h)" [disabled]="busy || !picked.size">Save</button>
                    <button mat-button (click)="editing = null">Cancel</button>
                  } @else {
                    @for (e of h.events; track e) { <span class="chip" [title]="e">{{ labelOf(e) }}</span> }
                  }
                </td>
                <td>
                  @if (h.last) {
                    <span [class.bad]="h.last.error">{{ h.last.error || ('Answered ' + h.last.code) }}</span>
                    <div class="muted">{{ when(h.last.at) }} · {{ labelOf(h.last.event) }}</div>
                    @if (h.failed) { <div class="muted bad">{{ h.failed }} of the last 20 failed</div> }
                  } @else { <span class="muted">Not yet</span> }
                </td>
                <td><div class="row-actions">
                  <button mat-button (click)="test(h)" [disabled]="busy" data-act="hook-test">Test</button>
                  <button mat-button (click)="edit(h)" [disabled]="busy">Events</button>
                  <button mat-button color="warn" (click)="remove(h)" [disabled]="busy" [attr.aria-label]="'Remove ' + h.url">Remove</button>
                </div></td>
              </tr>
            }
          </tbody></table>
        } @else {
          <p class="muted">No webhooks yet.</p>
        }
        @if (shown) {
          <div class="secret" data-part="hook-secret" role="status">
            <b>Copy the secret now, it is not shown again</b>
            <code>{{ shown }}</code>
            <span class="muted">Check each call: X-DeepDive-Signature is sha256= the HMAC-SHA256 of "&lt;X-DeepDive-Timestamp&gt;.&lt;body&gt;" with this secret. Refuse old timestamps.</span>
            <div class="row-actions"><button mat-button (click)="copy()">Copy</button><button mat-button (click)="shown = null">Done</button></div>
          </div>
        }
        <h3>Add a webhook</h3>
        <div class="kinds">
          @for (k of v.catalogue; track k.type) {
            <label [class.off]="!k.available" [title]="k.available ? k.note : 'Comes with Professional and Enterprise'">
              <input type="checkbox" [checked]="adding.has(k.type)" [disabled]="!k.available" (change)="toggleAdd(k.type)" [attr.data-kind]="k.type"> {{ k.label }}</label>
          }
        </div>
        <div class="add">
          <input [(ngModel)]="url" placeholder="https://your-system.example/deepdive-events" aria-label="Webhook address" data-field="hook-url">
          <button mat-flat-button color="primary" (click)="add()" [disabled]="busy || !url.trim() || !adding.size" data-act="hook-add">Add webhook</button>
        </div>

        <h3>Latest events</h3>
        @if (feedEdition) {
          <div data-part="feed-note"><dd-upsell feature="event-feed"></dd-upsell></div>
        } @else if (feedNote) {
          <p class="muted" data-part="feed-note">{{ feedNote }}</p>
        } @else if (latest?.length) {
          <ul class="feed" data-part="feed-sample">
            @for (e of latest; track e.id) {
              <li><time>{{ when(e.at) }}</time><span>{{ labelOf(e.event) }}: {{ subject(e) }}</span><span class="muted mono">{{ e.id }}</span></li>
            }
          </ul>
        } @else {
          <p class="muted">None in the last 30 days.</p>
        }
        <p class="muted">Pull them from a script: start with <span class="mono">cursor=now</span>, then pass the cursor each page hands back.</p>
        <pre>GET /v1/orgs/{{ orgId }}/events?cursor=&lt;cursor&gt;&amp;types=finding.checked,inspection.sealed</pre>
      </mat-card>
    }
  `,
})
export class OrgWebhooksComponent implements OnChanges {
  @Input() orgId = '';
  v: { webhooks: any[], events: string[], catalogue: Kind[] } | null = null;
  latest: any[] | null = null;
  feedNote = '';
  feedEdition = false;
  url = '';
  adding = new Set<string>();
  picked = new Set<string>();
  editing: string | null = null;
  shown: string | null = null;
  busy = false;

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  private get api() { return this.backend.platformApi.identity; }

  ngOnChanges(): void { if (this.orgId) { this.load(); } }

  private load(): Promise<void> {
    const hooks = this.api.webhooks(this.orgId).then(v => {
      this.v = v;
      if (!this.adding.size) { this.adding = new Set(v.catalogue.filter(k => k.available && !k.type.startsWith('work-request') && k.type !== 'sensor.alarm').map(k => k.type)); }
    }).catch(() => { this.v = null; });       // administrators only
    const feed = this.api.events(this.orgId, { latest: 15 }).then(r => { this.latest = r.events; this.feedNote = ''; })
      .catch(e => { this.latest = []; this.feedEdition = e?.code === 'edition'; this.feedNote = e?.message || 'The event feed could not be read'; });
    return Promise.all([hooks, feed]).then(() => this.cd.markForCheck());
  }

  labelOf(type: string): string { return type === 'ping' ? 'Test call' : this.v?.catalogue.find(k => k.type === type)?.label || type; }
  when(t: any): string { const d = new Date(t?.$time || t); return isNaN(+d) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  subject(e: any): string {
    const d = e.data || {};
    const what = d.finding ? [d.finding.defectClass, d.finding.severity != null ? `severity ${d.finding.severity}` : ''].filter(Boolean).join(', ')
      : d.workRequest ? d.workRequest.actionLabel : d.alert ? d.alert.headline : d.signer ? `signed by ${d.signer.name || 'an approver'}` : d.revision ? `revision ${d.revision}` : '';
    const where = d.asset?.name || d.workRequest?.asset?.name || '';
    return [what, where].filter(Boolean).join(' · ');
  }

  toggleAdd(t: string): void { this.adding.has(t) ? this.adding.delete(t) : this.adding.add(t); }
  toggle(t: string): void { this.picked.has(t) ? this.picked.delete(t) : this.picked.add(t); }
  edit(h: any): void { this.editing = h.id; this.picked = new Set(h.events || []); }

  private run<T>(p: Promise<T>, done: string, after?: (r: T) => void): void {
    this.busy = true;
    p.then(r => { after?.(r); if (done) { this.toastr.success('', done); } return this.load(); })
      .catch(e => this.toastr.error(e?.message || 'Could not do that', 'Webhooks'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  add(): void {
    this.run(this.api.addWebhook(this.orgId, { url: this.url.trim(), events: [...this.adding] }), 'Webhook added', r => { this.shown = r.secret; this.url = ''; });
  }
  saveEvents(h: any): void { this.run(this.api.setWebhookEvents(h.id, [...this.picked]), 'Events saved', () => { this.editing = null; }); }
  test(h: any): void { this.run(this.api.testWebhook(h.id), 'Test call sent: its answer shows under Last call in a moment'); }
  remove(h: any): void { if (confirm(`Stop sending events to ${h.url}?`)) { this.run(this.api.removeWebhook(h.id), 'Webhook removed'); } }
  copy(): void { if (this.shown) { navigator.clipboard?.writeText(this.shown).then(() => this.toastr.success('', 'Copied')).catch(() => null); } }
}
