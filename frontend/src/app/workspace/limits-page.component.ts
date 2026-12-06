import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { ASSET_CLASSES } from '../models/hierarchy';
import { savedIndustry } from '../shared/industry-tabs.component';

/**
 * Admin › Measurement limits (functions/src/limits.ts; the timeline plan, B3): for each kind of asset the organisation
 * has, each condition measurement's limit and earlier warning. The profile's are drafts informed by the standards it
 * references (screening values, for industry experts to review); the organisation sets its own, and a tag can still
 * have its own (on the asset's Timeline, under Trends). Those who keep the organisation's standards change them.
 */
@Component({
  selector: 'app-limits-page',
  template: `
    <div class="lp">
      <app-crumbs [trail]="[{ label: 'Admin', link: '/dashboard/admin' }, { label: 'Measurement limits' }]"></app-crumbs>
      <h1>Measurement limits</h1>
      <p class="sub">The value each condition measurement must not pass, and an earlier warning. Trends show how close each tag is; a tag can have
        its own limit on its asset's Timeline. A limit is a floor for measurements that get worse going down (wall thickness, burial depth), a ceiling otherwise.</p>
      @if (!canChange) { <p class="sub">Your standards reviewers and administrators change these.</p> }
      @if (!loaded) {
        <p class="sub">Reading the limits…</p>
      } @else if (!classes.length) {
        <p class="sub">No condition measurements yet for your kinds of assets.</p>
      }
      <app-industry-tabs [tabs]="industryTabs" [(selected)]="industry"></app-industry-tabs>
      @for (c of shownClasses; track c.assetClass) {
        <section class="lp__class" [attr.data-class]="c.assetClass">
          <h2>{{ className(c.assetClass) }}</h2>
          <table class="lp__table">
            <thead><tr><th>Measurement</th><th>Profile</th><th>Your organisation</th><th>Informed by</th></tr></thead>
            <tbody>
              @for (m of c.measurements; track m.key) {
                <tr [attr.data-key]="m.key">
                  <td>{{ m.label }}<span class="unit">{{ m.unit }} · worse going {{ m.worse === 'down' ? 'down' : 'up' }}</span></td>
                  <td class="n">@if (m.profile) { {{ text(m.profile, m) }} @if (m.profile.draft) { <span class="draft" title="A draft, for your industry experts to review">draft</span> } } @else { — }</td>
                  <td>
                    <span class="own">
                      <label>limit <input type="number" step="any" [(ngModel)]="edits[c.assetClass][m.key].limit" [disabled]="!canChange" [attr.data-cell]="m.key + '.limit'"></label>
                      <label>warn <input type="number" step="any" [(ngModel)]="edits[c.assetClass][m.key].warn" [disabled]="!canChange" [attr.data-cell]="m.key + '.warn'"></label>
                      @if (m.profile?.relativeTo === 'nominal' || edits[c.assetClass][m.key].relative) {
                        <label class="rel"><input type="checkbox" [(ngModel)]="edits[c.assetClass][m.key].relative" [disabled]="!canChange"> % of the tag's nominal</label>
                      }
                    </span>
                  </td>
                  <td class="basis">{{ m.profile?.basis || '—' }}</td>
                </tr>
              }
            </tbody>
          </table>
          @if (canChange) {
            <div class="lp__actions">
              <span class="sub">Leave both boxes empty to use the profile's.</span>
              <button mat-flat-button color="primary" (click)="save(c)" [disabled]="busy" data-act="save">Save {{ className(c.assetClass).toLowerCase() }}</button>
            </div>
          }
        </section>
      }
      @if (rules) {
        <section class="lp__class" data-part="thickness-rules">
          <h2>Thickness assessment</h2>
          <p class="sub">How the Thickness tab works out each CML's next measurement from its UT readings: remaining life = (latest − tmin) ÷ corrosion
            rate; next = the latest reading's date + the lesser of a share of the remaining life and the longest interval.
            @if (!rules.confirmed) { <b>These are draft rules</b> (common practice, not taken from the codes): check them against the codes and editions you work to, then confirm them. }</p>
          <div class="own">
            <label>Share of the remaining life <input type="number" step="0.05" min="0.05" max="1" [(ngModel)]="rules.fraction" [disabled]="!canChange" data-rule="fraction"></label>
            <label>Longest interval (years) <input type="number" step="0.5" min="0.25" max="50" [(ngModel)]="rules.maxYears" [disabled]="!canChange" data-rule="maxYears"></label>
            <label>Rate <select [(ngModel)]="rules.rate" [disabled]="!canChange" data-rule="rate">
              <option value="max">The higher of long- and short-term</option><option value="long">Long-term</option><option value="short">Short-term</option></select></label>
            <label>First value <select [(ngModel)]="rules.baseline" [disabled]="!canChange" data-rule="baseline">
              <option value="first">The first reading</option><option value="nominal">The nominal, at commissioning</option></select></label>
            <label class="rel"><input type="checkbox" [(ngModel)]="rules.confirmed" [disabled]="!canChange" data-rule="confirmed">
              We have checked these against our licensed copies of the codes and editions named in the basis</label>
            <label class="rel">Basis (the codes and editions) <input type="text" style="width: 100%" [(ngModel)]="rules.basis" [disabled]="!canChange" maxlength="500" data-rule="basis"></label>
            <p class="sub rel">deepdive doesn't include the codes' values: the codes are copyrighted. Your organisation checks these rules against its own copies.
              @if (rules.confirmed && rules.confirmedAt) { Confirmed by {{ rules.confirmedByName || 'your standards keeper' }} on {{ rules.confirmedAt | date:'d MMM y' }}. }</p>
          </div>
          @if (canChange) {
            <div class="lp__actions"><span></span>
              <button mat-flat-button color="primary" type="button" (click)="saveRules()" [disabled]="busy" data-act="save-thickness-rules">Save the rules</button></div>
          }
        </section>
      }
    </div>
  `,
  styles: [`
    .lp { max-width: 1100px; padding: 8px 0 32px; display: grid; gap: 14px; }
    h1 { margin: 0; font-size: 1.4rem; } h2 { margin: 0; font-size: 1.05rem; }
    .sub { color: var(--dd-ink-2); font-size: .86rem; margin: 0; max-width: 90ch; }
    .lp__class { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 14px 16px; display: grid; gap: 10px; }
    .lp__table { width: 100%; border-collapse: collapse; font-size: .86rem; }
    .lp__table th { text-align: left; font-size: .72rem; text-transform: uppercase; letter-spacing: .05em; color: var(--dd-ink-3); font-weight: 600; padding: 6px; border-bottom: 1px solid var(--dd-line); }
    .lp__table td { padding: 7px 6px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    .unit { display: block; font-size: .74rem; color: var(--dd-ink-3); }
    .n { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .draft { font-size: .68rem; border: 1px solid var(--dd-watch); color: var(--dd-watch); border-radius: 3px; padding: 0 5px; margin-left: 6px; cursor: help; }
    .own { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .own label { font-size: .76rem; color: var(--dd-ink-2); display: inline-flex; gap: 4px; align-items: center; }
    .own input[type=number] { width: 76px; font: inherit; padding: 2px 6px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm);
                              background: var(--dd-surface); color: var(--dd-ink); }
    .rel { flex-basis: 100%; }
    .basis { color: var(--dd-ink-2); font-size: .8rem; max-width: 400px; }
    .lp__actions { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    @media (max-width: 760px) { .lp__table { display: block; overflow-x: auto; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class LimitsPageComponent implements OnInit {
  classes: any[] = [];
  edits: Record<string, Record<string, { limit: number | null, warn: number | null, relative: boolean }>> = {};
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

  /** The organisation's thickness assessment rules (functions/src/thickness.ts; drafts until confirmed). */
  rules: any = null;
  private loadRules(): void {
    this.backend.platformApi.thickness.rules(this.orgId).then(r => { this.rules = { ...r.rules }; this.cd.markForCheck(); }).catch(() => null);
  }
  saveRules(): void {
    this.busy = true;
    const r = this.rules;
    this.backend.platformApi.thickness.setRules(this.orgId, { ...r, fraction: Number(r.fraction), maxYears: Number(r.maxYears) })
      .then(x => { this.rules = { ...x.rules }; this.toastr.success(x.rules.confirmed ? 'Confirmed' : 'Still drafts until confirmed', 'Thickness rules saved'); })
      .catch(e => this.toastr.error(e?.message || 'Could not save them', 'Not saved'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  private load(): void {
    if (!this.orgId) { setTimeout(() => this.load(), 500); return; }
    this.loadRules();
    this.backend.platformApi.lifecycle.orgLimits(this.orgId).then(r => {
      this.classes = r.classes;
      this.edits = {};
      r.classes.forEach((c: any) => {
        this.edits[c.assetClass] = {};
        c.measurements.forEach((m: any) => this.edits[c.assetClass][m.key] = { limit: m.own?.limit ?? null, warn: m.own?.warn ?? null,
          relative: m.own ? m.own.relativeTo === 'nominal' : m.profile?.relativeTo === 'nominal' });
      });
      this.loaded = true; this.cd.markForCheck();
      this.org.packsReady().then(() => this.cd.markForCheck());   // the industry tabs follow the packs
    }).catch(e => { this.loaded = true; this.toastr.error(e?.message || 'Could not read the limits', 'Measurement limits'); this.cd.markForCheck(); });
  }

  className(key: string): string {
    const w = ASSET_CLASSES.find(c => c.id === key)?.word?.plural;
    return w ? w.replace(/^./, (c: string) => c.toUpperCase()) : key.replace(/-/g, ' ').replace(/^./, (c: string) => c.toUpperCase());
  }

  text(l: any, m: any): string {
    const u = l.relativeTo === 'nominal' ? '% of nominal' : m.unit;
    return `${l.limit} ${u}${l.warn !== null && l.warn !== undefined ? `, warn ${l.warn}` : ''}`;
  }

  save(c: any): void {
    const limits: Record<string, any> = {};
    const n = (v: any) => (v === null || v === undefined || v === '' ? null : Number(v));
    for (const m of c.measurements) {
      const e = this.edits[c.assetClass][m.key];
      if (n(e.limit) === null && n(e.warn) === null) { if (m.own) { limits[m.key] = null; } continue; }
      if (n(e.limit) === null) { this.toastr.warning('', `${m.label}: a limit is needed with a warning`); return; }
      limits[m.key] = { limit: n(e.limit), warn: n(e.warn), relativeTo: e.relative ? 'nominal' : null };
    }
    this.busy = true;
    this.backend.platformApi.lifecycle.setOrgLimits(this.orgId, c.assetClass, limits)
      .then(() => { this.toastr.success('', 'Limits saved'); this.load(); })
      .catch(e => this.toastr.error(e?.message || 'Could not save them', 'Measurement limits'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
}
