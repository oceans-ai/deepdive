import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * The operators' Published standards card (/operator; functions/src/api/published-standards.ts): whether organisations
 * here may upload published standards (ISO, IEC, DNV, API, EN…) to the standards assistant. Off by default. The
 * organisation running the installation decides with its own legal advisers; switching it on means accepting the
 * statements (functions/src/published-standards-terms.ts) with a name, role and organisation, all recorded.
 */
@Component({
  selector: 'app-published-standards-card',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ps__head">
      <h2>Published standards</h2>
      @if (v) {
        <span class="chip" [class.ok]="v.on" data-part="state">{{ v.on ? 'On' : 'Off' }}</span>
      }
    </div>
    <p class="sub">Whether organisations here may upload published standards (ISO, IEC, DNV, API, EN and others) to the standards assistant.
      Their own procedures and their clients' specifications can always be uploaded. Publishers' licences differ on whether a standard may be read by AI.</p>
    @if (v) {
      @if (v.forcedOff) {
        <p class="bad" data-part="forced">The server keeps this off (STANDARDS_ASSISTANT_PUBLISHED=off).</p>
      } @else if (v.on) {
        <p data-part="record">Switched on {{ when(v.record.at) }} by <b>{{ v.record.by?.name }}</b> ({{ v.record.by?.role }}, {{ v.record.by?.organisation }}).
          Each organisation still declares, for every standard it uploads, that its licence allows this.</p>
        @if (!offering) { <button mat-stroked-button (click)="offering = true" data-action="off">Switch off</button> }
        @else {
          <div class="ps__form">
            <label>Why (optional)<input [(ngModel)]="reason" data-field="reason"></label>
            <button mat-flat-button color="warn" (click)="switchOff()" [disabled]="busy" data-action="confirm-off">Switch off</button>
            <button mat-button (click)="offering = false">Cancel</button>
          </div>
        }
      } @else {
        <p class="warn-box" data-part="advice"><b>Leave this off</b> unless your organisation has reviewed with its own legal advisers whether published
          standards may be uploaded here and read by AI.
          @if (v.stale) { <br>The statements below have changed since it was last switched on, so it is off until they are accepted again. }</p>
        @if (!offering) { <button mat-stroked-button (click)="offering = true" data-action="on">Switch on…</button> }
        @else {
          <div class="ps__form" data-part="accept">
            <div class="grid">
              <label>Your name<input [(ngModel)]="form.name" data-field="name"></label>
              <label>Your role<input [(ngModel)]="form.role" placeholder="e.g. Head of IT" data-field="role"></label>
              <label>Organisation running this installation<input [(ngModel)]="form.organisation" data-field="organisation"></label>
            </div>
            @for (w of v.terms.words; track $index) {
              <label class="tick"><input type="checkbox" [(ngModel)]="ticked[$index]" [attr.data-tick]="$index"> {{ fill(w) }}</label>
            }
            <div class="row">
              <button mat-flat-button color="primary" (click)="switchOn()" [disabled]="busy || !ready()" data-action="confirm-on">Accept and switch on</button>
              <button mat-button (click)="offering = false">Cancel</button>
            </div>
          </div>
        }
      }
      @if (v.history?.length) {
        <details class="ps__hist" data-part="history"><summary>History ({{ v.history.length }})</summary>
          <ul>
            @for (h of v.history; track $index) {
              <li><b>{{ h.on ? 'On' : 'Off' }}</b> · {{ when(h.at) }} · {{ h.by?.name || h.by?.email || 'an operator' }}
                @if (h.on) { ({{ h.by?.role }}, {{ h.by?.organisation }}; statements v{{ h.version }}) }
                @if (h.reason) { · {{ h.reason }} }</li>
            }
          </ul>
        </details>
      }
    }
  `,
  styles: [`
    .ps__head { display: flex; align-items: baseline; gap: 12px; }
    .ps__form { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 8px; }
    .grid label, .ps__form > label { display: flex; flex-direction: column; font-size: 0.85rem; gap: 2px; }
    input:not([type=checkbox]) { padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent; color: inherit; }
    .tick { display: flex; gap: 8px; align-items: flex-start; font-size: 0.88rem; line-height: 1.4; }
    .tick input { margin-top: 3px; }
    .row { display: flex; gap: 8px; }
    .warn-box { border-left: 3px solid var(--dd-warn, #b3261e); padding: 6px 10px; background: rgba(179, 38, 30, .06); }
    .chip { font-size: 0.76rem; border-radius: 10px; padding: 1px 8px; background: var(--dd-line); }
    .chip.ok { background: rgba(46, 125, 50, .14); }
    .bad { color: var(--dd-warn, #b3261e); }
    .sub { color: var(--dd-ink-2); font-size: 0.8rem; }
    .ps__hist { margin-top: 10px; font-size: 0.82rem; }
  `],
})
export class PublishedStandardsCardComponent implements OnInit {
  v: any = null;
  busy = false;
  offering = false;
  reason = '';
  form = { name: '', role: '', organisation: '' };
  ticked: boolean[] = [];

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  ngOnInit(): void { this.load(); }

  load(): void {
    this.backend.platformApi.operator.publishedStandards().then(v => this.show(v)).catch(() => null);
  }

  private show(v: any): void {
    this.v = v; this.offering = false; this.ticked = []; this.reason = ''; this.cd.markForCheck();
  }

  fill(w: string): string { return w.split('{organisation}').join(this.form.organisation.trim() || 'our organisation'); }
  ready(): boolean {
    return !!(this.form.name.trim() && this.form.role.trim() && this.form.organisation.trim())
      && this.v.terms.words.every((_: any, i: number) => this.ticked[i] === true);
  }
  when(t: any): string { const d = new Date(t); return isNaN(+d) ? '' : d.toLocaleString(); }

  switchOn(): void {
    this.busy = true;
    this.backend.platformApi.operator.setPublishedStandards({ on: true, ...this.form, version: this.v.terms.version, ticked: this.ticked })
      .then(v => { this.busy = false; this.show(v); this.toastr.success('Organisations here may now upload published standards', 'Published standards on'); })
      .catch(e => { this.busy = false; this.cd.markForCheck(); this.toastr.error('', e?.message || 'Could not switch it on'); });
  }

  switchOff(): void {
    this.busy = true;
    this.backend.platformApi.operator.setPublishedStandards({ on: false, reason: this.reason })
      .then(v => { this.busy = false; this.show(v); this.toastr.success('', 'Published standards off'); })
      .catch(e => { this.busy = false; this.cd.markForCheck(); this.toastr.error('', e?.message || 'Could not switch it off'); });
  }
}
