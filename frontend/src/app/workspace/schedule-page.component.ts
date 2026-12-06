import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { ASSET_CLASSES } from '../models/hierarchy';
import { savedIndustry } from '../shared/industry-tabs.component';

/**
 * Admin › Inspection schedule (functions/src/api/lifecycle.ts; the timeline plan, B1): for each kind of asset the
 * organisation has, how often each inspection and maintenance item is due. The profile gives the default (drafted from
 * the standards it references, for industry experts to review); the organisation sets its own interval, or "not
 * needed". An asset can still set its own on its page. Those who keep the organisation's standards change it.
 */
@Component({
  selector: 'app-schedule-page',
  template: `
    <div class="sp">
      <app-crumbs [trail]="[{ label: 'Admin', link: '/dashboard/admin' }, { label: 'Inspection schedule' }]"></app-crumbs>
      <h1>Inspection schedule</h1>
      <p class="sub">How often each kind of asset is inspected and maintained. Each asset's next due dates follow from these, from its last time
        (or its commissioning). An asset can have its own on its page.</p>
      @if (!canChange) {
        <p class="sub">Your standards reviewers and administrators change these.</p>
      }
      @if (!loaded) {
        <p class="sub">Reading the schedules…</p>
      } @else if (!classes.length) {
        <p class="sub">None yet: add assets, or adopt profiles under <a routerLink="/dashboard/admin/profiles">Standards and profiles</a>.</p>
      }
      <app-industry-tabs [tabs]="industryTabs" [(selected)]="industry"></app-industry-tabs>
      @for (c of shownClasses; track c.assetClass) {
        <section class="sp__class" [attr.data-class]="c.assetClass">
          <div class="sp__head">
            <h2>{{ className(c.assetClass) }}</h2>
            @if (c.profile) { <span class="sub">from the {{ c.profile.title }} profile</span> }
          </div>
          <table class="sp__table">
            <thead><tr><th>What</th><th>Default</th><th>Your organisation</th><th>Informed by</th></tr></thead>
            <tbody>
              @for (i of c.items; track i.key) {
                <tr [attr.data-item]="i.key">
                  <td><mat-icon class="src">{{ i.source === 'maintenance' ? 'build' : 'travel_explore' }}</mat-icon>{{ i.title }}
                    @if (i.draft) { <span class="draft" title="Drafted from the standards, for your industry experts to review">draft</span> }</td>
                  <td class="n">{{ every(i.defaultMonths) }}</td>
                  <td>
                    <span class="own">
                      <span><input type="number" min="1" max="600" [(ngModel)]="edits[c.assetClass][i.key].months" [disabled]="!canChange || edits[c.assetClass][i.key].off"
                             placeholder="{{ i.defaultMonths }}" aria-label="Months apart" [attr.data-cell]="i.key + '.months'"> months</span>
                      <label><input type="checkbox" [(ngModel)]="edits[c.assetClass][i.key].off" [disabled]="!canChange" [attr.data-cell]="i.key + '.off'"> not needed</label>
                    </span>
                  </td>
                  <td class="basis">{{ i.basis || '—' }}</td>
                </tr>
              }
            </tbody>
          </table>
          @if (canChange) {
            <div class="sp__actions">
              <span class="sub">Leave a box empty to use the default.</span>
              <button mat-flat-button color="primary" (click)="save(c)" [disabled]="busy" data-act="save">Save {{ className(c.assetClass).toLowerCase() }}</button>
            </div>
          }
        </section>
      }
    </div>
  `,
  styles: [`
    .sp { max-width: 1100px; padding: 8px 0 32px; display: grid; gap: 14px; }
    h1 { margin: 0; font-size: 1.4rem; } h2 { margin: 0; font-size: 1.05rem; }
    .sub { color: var(--dd-ink-2); font-size: .86rem; margin: 0; }
    .sp__class { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 14px 16px; display: grid; gap: 10px; }
    .sp__head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
    .sp__table { width: 100%; border-collapse: collapse; font-size: .86rem; }
    .sp__table th { text-align: left; font-size: .72rem; text-transform: uppercase; letter-spacing: .05em; color: var(--dd-ink-3); font-weight: 600; padding: 6px; border-bottom: 1px solid var(--dd-line); }
    .sp__table td { padding: 7px 6px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    .n { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .src { font-size: 16px; width: 16px; height: 16px; vertical-align: -3px; color: var(--dd-ink-3); margin-right: 6px; }
    .draft { font-size: .68rem; border: 1px solid var(--dd-watch); color: var(--dd-watch); border-radius: 3px; padding: 0 5px; margin-left: 6px; cursor: help; }
    .own { display: grid; gap: 3px; white-space: nowrap; min-width: 150px; }
    .own input[type=number] { width: 64px; font: inherit; padding: 2px 6px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm);
                              background: var(--dd-surface); color: var(--dd-ink); }
    .own label { font-size: .78rem; color: var(--dd-ink-2); }
    .basis { color: var(--dd-ink-2); font-size: .8rem; max-width: 420px; }
    .sp__actions { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    @media (max-width: 760px) { .sp__table { display: block; overflow-x: auto; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class SchedulePageComponent implements OnInit {
  classes: any[] = [];
  edits: Record<string, Record<string, { months: number | null, off: boolean }>> = {};
  loaded = false;
  busy = false;

  /** The industry shown (shared/industry-tabs.component.ts: kept across Admin's pages). */
  industry = savedIndustry();
  get industryTabs() { return this.org.industryTabs(this.classes.map((c: any) => c.assetClass)); }
  get shownClasses() { return this.industry === 'all' ? this.classes : this.classes.filter((c: any) => this.org.industryOf(c.assetClass) === this.industry); }

  constructor(private backend: BackendService, public org: OrgContextService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  get canChange(): boolean { return this.org.managesStandards; }
  private get orgId(): string { return this.org.organisation?.id; }

  ngOnInit(): void { this.load(); }

  private load(): void {
    if (!this.orgId) { setTimeout(() => this.load(), 500); return; }
    this.backend.platformApi.lifecycle.orgSchedules(this.orgId).then(r => {
      this.classes = r.classes;
      this.edits = {};
      r.classes.forEach((c: any) => {
        this.edits[c.assetClass] = {};
        c.items.forEach((i: any) => this.edits[c.assetClass][i.key] = { months: i.orgMonths && i.orgMonths > 0 ? i.orgMonths : null, off: i.orgMonths === 0 });
      });
      this.loaded = true; this.cd.markForCheck();
      this.org.packsReady().then(() => this.cd.markForCheck());   // the industry tabs follow the packs
    }).catch(e => { this.loaded = true; this.toastr.error(e?.message || 'Could not read the schedules', 'Inspection schedule'); this.cd.markForCheck(); });
  }

  className(key: string): string {
    const w = ASSET_CLASSES.find(c => c.id === key)?.word?.plural;
    return w ? w.replace(/^./, (c: string) => c.toUpperCase()) : key.replace(/-/g, ' ').replace(/^./, (c: string) => c.toUpperCase());
  }

  every(m: number): string { return m === 1 ? 'Every month' : m % 12 === 0 ? (m === 12 ? 'Every year' : `Every ${m / 12} years`) : `Every ${m} months`; }

  save(c: any): void {
    const months: Record<string, number | null> = {};
    for (const i of c.items) {
      const e = this.edits[c.assetClass][i.key];
      if (e.off) { months[i.key] = 0; continue; }
      const m = e.months === null || (e.months as any) === '' ? null : Math.round(Number(e.months));
      if (m !== null && !(m >= 1 && m <= 600)) { this.toastr.warning('', `${i.title}: months apart from 1 to 600`); return; }
      months[i.key] = m;
    }
    this.busy = true;
    this.backend.platformApi.lifecycle.setOrgSchedule(this.orgId, c.assetClass, months)
      .then(() => { this.toastr.success('', 'Schedule saved: the assets\' due dates follow'); this.load(); })
      .catch(e => this.toastr.error(e?.message || 'Could not save it', 'Inspection schedule'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
}
