import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * Support from Oceans.ai (Operator › Installation; functions/src/api/support-requests.ts): Community operators buy
 * support, Professional operators ask for more; Enterprise has its agreement and named contact, so no form. The
 * operator sees exactly what is sent; when Oceans.ai can't be reached, the request can be copied or emailed instead.
 */
@Component({
  selector: 'app-support-card',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (s) {
      @if (!s.offer) {
        <h2>Support from Oceans.ai</h2>
        <p class="sub" data-part="support-enterprise">Support comes with your Enterprise agreement: contact your named Oceans.ai contact, giving this
          installation's id <code>{{ s.draft.installation }}</code>.</p>
      } @else {
        <h2>{{ s.offer.title }}</h2>
        <p class="sub">{{ s.tier === 'community'
          ? 'Help from the people who make deepdive: a support plan, setting up, moving your data, the AI training pilot, importing old reports.'
          : 'Beyond the support in your licence: out of hours, on site, extra hours, custom imports, the AI training pilot.' }}</p>
        @if (!open) {
          <button mat-stroked-button color="primary" (click)="open = true" data-action="support-open">{{ s.tier === 'community' ? 'Buy support' : 'Request support' }}</button>
        } @else {
          <div class="sc__form" data-part="support-form">
            <div class="sc__label">What you need</div>
            <div class="sc__services">
              @for (x of s.offer.services; track x.key) {
                <mat-checkbox color="primary" [checked]="picked.has(x.key)" (change)="toggle(x.key, $event.checked)" [attr.data-service]="x.key">{{ x.label }}</mat-checkbox>
              }
            </div>
            <label class="sc__field">A note (what, for which sites, by when)
              <textarea rows="4" maxlength="4000" [(ngModel)]="note" data-field="support-note"></textarea></label>
            <div class="sc__row">
              <label class="sc__field">Your name<input [(ngModel)]="name" data-field="support-name"></label>
              <label class="sc__field">Your email<input type="email" [(ngModel)]="email" data-field="support-email"></label>
              <label class="sc__field">Phone (optional)<input [(ngModel)]="phone" data-field="support-phone"></label>
              <label class="sc__field">Organisation (optional)<input [(ngModel)]="organisation" data-field="support-organisation"></label>
            </div>
            <details class="sc__sent" data-part="support-preview">
              <summary>What is sent to Oceans.ai</summary>
              <p class="sub">Your request and contact details above, and this installation's id <code>{{ s.draft.installation }}</code>, version
                {{ s.draft.version || '?' }}, edition {{ label(s.draft.edition) }}{{ s.draft.licence ? ', licence ' + s.draft.licence.id + ' (' + s.draft.licence.customer + ', until ' + s.draft.licence.expires + ')' : ', no licence' }}.
                Nothing from your organisations' data. It goes to Oceans.ai ({{ s.to }}) through its download service; Oceans.ai answers by email.
                <a href="/oceans-terms/privacy" target="_blank" rel="noopener">Oceans.ai's privacy notice</a></p>
            </details>
            <div class="sc__row">
              <button mat-flat-button color="primary" (click)="send()" [disabled]="busy || (!picked.size && !note.trim()) || !name.trim() || !email.trim()" data-action="support-send">Send</button>
              <button mat-button (click)="open = false">Cancel</button>
            </div>
          </div>
        }
        @if (failed) {
          <div class="sc__warn" data-part="support-not-sent">
            <b>Not sent:</b> {{ failed.why }}. Send it yourself instead:
            <a mat-stroked-button [href]="failed.mailto" data-action="support-mailto">Email it to {{ failed.to }}</a>
            <button mat-button (click)="copy(failed.text)" data-action="support-copy">Copy the request</button>
          </div>
        }
      }
      @if (s.requests.length) {
        <div class="sc__label">Your requests</div>
        <table class="sc__list" data-part="support-requests">
          @for (r of s.requests; track r.id) {
            <tr [attr.data-state]="r.state"><td>{{ when(r.at) }}</td><td>{{ r.by }}</td><td>{{ r.services.join(', ') || 'A note' }}</td>
              <td>{{ r.state === 'sent' ? 'Sent' + (r.ref ? ' · ' + r.ref : '') : 'Not sent' }}</td></tr>
          }
        </table>
      }
    }`,
  styles: [`
    .sub { color: var(--dd-ink-2); font-size: .88rem; }
    .sc__form { display: grid; gap: 10px; padding: 12px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); }
    .sc__label { font-weight: 600; font-size: .9rem; margin-top: 8px; }
    .sc__services { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 2px 12px; }
    .sc__field { display: grid; gap: 4px; font-size: .86rem; color: var(--dd-ink-2); flex: 1; min-width: 180px; }
    .sc__field input, .sc__field textarea { padding: 6px 8px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); font: inherit; }
    .sc__row { display: flex; gap: 8px; flex-wrap: wrap; align-items: end; }
    .sc__sent summary { cursor: pointer; font-size: .88rem; }
    .sc__warn { padding: 8px 10px; border-left: 3px solid var(--dd-warn, #a86400); margin-top: 8px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .sc__list { width: 100%; border-collapse: collapse; font-size: .86rem; } .sc__list td { padding: 4px 6px; border-bottom: 1px solid var(--dd-line); }
    code { font-size: .8rem; }
  `],
})
export class SupportCardComponent implements OnInit {
  s: any = null; open = false; busy = false; failed: any = null;
  picked = new Set<string>(); note = ''; name = ''; email = ''; phone = ''; organisation = '';
  constructor(private backend: BackendService, private toastr: ToastrService, private cdr: ChangeDetectorRef) { }
  ngOnInit(): void { this.load(true); }
  private load(fill = false) {
    this.backend.platformApi.operator.support().then(s => {
      this.s = s;
      if (fill) { this.name = s.draft.name || ''; this.email = s.draft.email || ''; this.organisation = s.draft.organisation || ''; }
      this.cdr.markForCheck();
    }).catch(() => null);
  }
  label(t: string) { return ({ community: 'Community', professional: 'Professional', enterprise: 'Enterprise' } as any)[t] || t; }
  toggle(k: string, on: boolean) { on ? this.picked.add(k) : this.picked.delete(k); }
  when(t: string) { const d = new Date(t); return isNaN(+d) ? '' : d.toLocaleDateString(); }
  send() {
    this.busy = true; this.failed = null;
    this.backend.platformApi.operator.sendSupport({ services: [...this.picked], note: this.note, name: this.name, email: this.email, phone: this.phone, organisation: this.organisation })
      .then(r => {
        if (r.state === 'sent') {
          this.toastr.success('', `Sent to Oceans.ai: they will answer at ${this.email}`);
          this.open = false; this.picked.clear(); this.note = '';
        } else { this.failed = r; }
        this.load();
      })
      .catch(e => this.toastr.error('', e.message)).finally(() => { this.busy = false; this.cdr.markForCheck(); });
  }
  copy(t: string) { navigator.clipboard?.writeText(t).then(() => this.toastr.success('', 'Copied')).catch(() => null); }
}
