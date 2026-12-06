import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

type Tier = 'community' | 'professional' | 'enterprise';

/**
 * The operators' API limits card (/operator; functions/src/rate-limits.ts, api/api-limits.ts; docs/API-LIMITS.md):
 * calls a minute for people and, by edition, for service accounts, with a day's quota for an organisation's service
 * accounts together; and the limits agreed with one organisation (a contract), which replace its edition's.
 */
@Component({
  selector: 'app-api-limits-card',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>API limits</h2>
    <p class="sub">How often scripts and systems may call the API. Over a limit, a call is refused with 429 and told when to try again.
      People using the app have a generous limit of their own, so the app is never slowed.</p>
    @if (v) {
      <table class="lim" data-part="limits">
        <thead><tr><th></th><th>Calls a minute, per service account</th><th>Calls a day, all of an organisation's service accounts</th></tr></thead>
        <tbody>
          @for (t of tiers; track t) {
            <tr [attr.data-tier]="t" [class.on]="t === v.tier">
              <th>{{ label(t) }}@if (t === v.tier) { <span class="chip">this installation</span> }</th>
              <td><input type="number" min="1" [(ngModel)]="form.service[t].perMinute" [attr.data-field]="t + '-minute'" [attr.aria-label]="label(t) + ': calls a minute'"></td>
              <td><input type="number" min="0" [(ngModel)]="form.service[t].perDay" placeholder="No quota" [attr.data-field]="t + '-day'" [attr.aria-label]="label(t) + ': calls a day'"></td>
            </tr>
          }
          <tr><th>People (the app)</th><td><input type="number" min="60" [(ngModel)]="form.people.perMinute" data-field="people-minute" aria-label="People: calls a minute"></td><td class="sub">No quota</td></tr>
        </tbody>
      </table>
      <div class="row">
        <button mat-flat-button color="primary" (click)="save()" [disabled]="busy" data-action="save-limits">Save</button>
        <button mat-button (click)="reset()" [disabled]="busy">Back to the defaults</button>
      </div>

      <h3>Agreed with an organisation</h3>
      <p class="sub">Replaces its edition's limits, e.g. for an Enterprise contract.</p>
      @if (v.orgs.length) {
        <ul class="own" data-part="org-limits">
          @for (o of v.orgs; track o.id) {
            <li [attr.data-org]="o.id"><b>{{ o.name }}</b>: {{ o.apiLimits.perMinute | number }} a minute,
              {{ o.apiLimits.perDay ? (o.apiLimits.perDay | number) + ' a day' : 'no daily quota' }}
              <button mat-button (click)="clear(o)" [disabled]="busy" [attr.aria-label]="'Back to the edition for ' + o.name">Back to the edition</button></li>
          }
        </ul>
      }
      <div class="row">
        <select [(ngModel)]="own.orgId" aria-label="Organisation" data-field="own-org">
          <option value="">Organisation…</option>
          @for (o of orgs; track o.id) { <option [value]="o.id">{{ o.name }}</option> }
        </select>
        <input type="number" min="1" [(ngModel)]="own.perMinute" placeholder="Calls a minute" aria-label="Calls a minute" data-field="own-minute">
        <input type="number" min="0" [(ngModel)]="own.perDay" placeholder="Calls a day (empty: none)" aria-label="Calls a day" data-field="own-day">
        <button mat-stroked-button (click)="setOwn()" [disabled]="busy || !own.orgId || !own.perMinute" data-action="own-limits">Set</button>
      </div>
    }
  `,
  styles: [`
    h3 { font-size: 0.95rem; margin: 18px 0 2px; }
    .sub { color: var(--dd-ink-2); font-size: 0.8rem; }
    .lim { border-collapse: collapse; width: 100%; font-size: 0.86rem; margin: 8px 0; }
    .lim th, .lim td { text-align: left; padding: 6px 8px 6px 0; border-bottom: 1px solid var(--dd-line); }
    .lim thead th { color: var(--dd-ink-2); font-weight: 500; font-size: 0.8rem; }
    .lim tbody th { font-weight: 600; white-space: nowrap; }
    tr.on th { color: var(--dd-primary); }
    input, select { padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent; color: inherit; font: inherit; font-size: 0.86rem; }
    .lim input { width: 140px; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 8px; }
    .chip { font-size: 0.72rem; border-radius: 10px; padding: 1px 8px; background: var(--dd-primary-soft); margin-left: 6px; font-weight: 500; }
    .own { margin: 6px 0; padding-left: 18px; font-size: 0.86rem; }
  `],
})
export class ApiLimitsCardComponent implements OnInit {
  tiers: Tier[] = ['community', 'professional', 'enterprise'];
  v: { limits: any, defaults: any, tier: Tier, orgs: any[] } | null = null;
  form: any = null;
  orgs: any[] = [];
  own = { orgId: '', perMinute: null as number | null, perDay: null as number | null };
  busy = false;

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  private get api() { return this.backend.platformApi.operator; }

  ngOnInit(): void {
    this.load();
    this.api.organisations().then(o => { this.orgs = o; this.cd.markForCheck(); }).catch(() => null);
  }

  label(t: Tier): string { return t[0].toUpperCase() + t.slice(1); }

  private load(): Promise<void> {
    return this.api.rateLimits().then(v => { this.v = v; this.form = JSON.parse(JSON.stringify(v.limits)); this.cd.markForCheck(); })
      .catch(e => { this.toastr.error(e?.message || 'Could not read them', 'API limits'); });
  }

  private run(p: Promise<any>, done: string): void {
    this.busy = true;
    p.then(() => this.load()).then(() => this.toastr.success('', done))
      .catch(e => this.toastr.error(e?.message || 'Could not save', 'API limits'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  save(): void { this.run(this.api.setRateLimits(this.form), 'API limits saved'); }
  reset(): void { if (confirm('Put the API limits back to the defaults?')) { this.run(this.api.setRateLimits(this.v.defaults), 'API limits back to the defaults'); } }
  setOwn(): void {
    this.run(this.api.setOrgApiLimits(this.own.orgId, { perMinute: this.own.perMinute, perDay: this.own.perDay || null }), 'Limits agreed with the organisation saved');
    this.own = { orgId: '', perMinute: null, perDay: null };
  }
  clear(o: any): void { this.run(this.api.setOrgApiLimits(o.id, { clear: true }), `${o.name}: back to the edition's limits`); }
}
