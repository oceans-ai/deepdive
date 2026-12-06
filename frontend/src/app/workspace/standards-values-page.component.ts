import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';

const STATE: Record<string, { label: string, tone: string, hint: string }> = {
  free: { label: 'Free default', tone: 'ok', hint: 'Published values anyone may use, included with deepdive' },
  declared: { label: 'From your licensed copy', tone: 'ok', hint: 'Values your organisation entered from its own licensed copy, with the edition declared' },
  own: { label: 'Your own values', tone: 'ok', hint: 'Values your organisation set or adjusted' },
  missing: { label: 'Values to enter', tone: 'warn', hint: 'A template of a copyrighted standard: enter its values from your licensed copy and declare the edition' },
  draft: { label: 'Draft', tone: 'warn', hint: 'Common practice, not yet confirmed against your copies of the codes' },
  off: { label: 'Off', tone: 'warn', hint: 'PV thermography is switched off in your copy of this profile' },
  confirmed: { label: 'Confirmed', tone: 'ok', hint: 'Confirmed by your organisation against its copies of the codes' },
};

/**
 * Admin › Standards values (editions plan, 2026-11-23): where the values judging findings come from, in one place:
 * each profile's thermal (PV) rule set and the thickness assessment rules (functions/src/api/standards-values.ts).
 */
@Component({
  selector: 'app-standards-values-page',
  standalone: true,
  imports: [CommonModule, RouterModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sv" data-part="standards-values">
      <h1>Standards values</h1>
      <p class="sub">Where the values that judge your findings come from. deepdive includes free published values (such as the IEA-PVPS T13
        guidance) but not the values of copyrighted standards. Your organisation enters those from its own licensed copies and declares the
        edition. Reports name the source.</p>
      @if (!data) { <p class="sub">Loading…</p> }
      @if (data) {
        <section>
          <h2>Thermal (PV) rule sets</h2>
          @if (!data.thermal.length) { <p class="sub">No profile scans PV data sets.</p> }
          @if (data.thermal.length) {
            <table class="sv__table">
              <thead><tr><th>Profile</th><th>Rule set</th><th>State</th><th>Where the values come from</th></tr></thead>
              <tbody>
                @for (t of data.thermal; track t.profileKey) {
                  <tr [attr.data-profile]="t.profileKey" [attr.data-state]="t.state">
                    <td><a [routerLink]="['/dashboard/admin/profiles', t.profileKey]">{{ t.profileTitle }}</a>
                      @if (t.library) { <span class="tag" title="Your organisation uses the library's profile: copy it to change its values">library</span> }</td>
                    <td>{{ t.title }}</td>
                    <td><span class="chip" [class.warn]="state(t.state).tone === 'warn'" [title]="state(t.state).hint">{{ state(t.state).label }}</span></td>
                    <td>{{ t.text }}
                      @if (t.problems?.length) { <div class="problems" [title]="t.problems.join('; ')" data-part="problems"><mat-icon>warning</mat-icon>
                        Can't scan yet: {{ problemsShort(t.problems) }}</div> }</td>
                  </tr>
                }
              </tbody>
            </table>
          }
          @if (data.templates.length) {
            <h3>Templates of standards</h3>
            <p class="sub">Their values aren't included. To use one, open a profile's thermal settings, start from the template, enter the values from your
              licensed copy and declare the edition.</p>
            <ul class="sv__templates">
              @for (r of data.templates; track r.key) { <li [attr.data-template]="r.key"><b>{{ r.title }}</b> · {{ r.source }}</li> }
            </ul>
          }
        </section>
        @if (data.documentLimits?.length) {
          <section data-part="document-limits">
            <h2>Limits from your documents</h2>
            <p class="sub">Values the standards assistant took from your procedures and specifications. They are drafts on the profile until your
              organisation sets its own on <a routerLink="/dashboard/admin/limits">Measurement limits</a>, which then wins.</p>
            <table class="sv__table">
              <thead><tr><th>Profile</th><th>Measurement</th><th>Limit</th><th>Warning</th><th>State</th><th>Where from</th></tr></thead>
              <tbody>
                @for (l of data.documentLimits; track l.profileKey + l.key) {
                  <tr [attr.data-limit]="l.key" [attr.data-state]="l.state">
                    <td><a [routerLink]="['/dashboard/admin/profiles', l.profileKey]">{{ l.profileTitle }}</a></td>
                    <td>{{ l.label }}</td><td>{{ l.limit }}</td><td>{{ l.warn ?? '—' }}</td>
                    <td><span class="chip" [class.warn]="l.state === 'draft'" [title]="l.state === 'draft' ? 'From your document: check it, then set it as your own on Measurement limits' : 'Your organisation set its own: ' + l.own?.limit">
                      {{ l.state === 'draft' ? 'Draft' : 'Your own set' }}</span></td>
                    <td>{{ l.basis }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </section>
        }
        <section>
          <h2>Thickness assessment rules</h2>
          <p data-part="thickness-values"><span class="chip" [class.warn]="state(data.thickness.state).tone === 'warn'" [title]="state(data.thickness.state).hint">{{ state(data.thickness.state).label }}</span>
            {{ data.thickness.text }} <a routerLink="/dashboard/admin/limits">Change them</a></p>
        </section>
      }
    </div>
  `,
  styles: [`
    .sv { padding: 8px 4px 24px; max-width: 1100px; }
    .sv h1 { margin: 0 0 4px; } .sv h2 { margin: 22px 0 6px; font-size: 1.1rem; } .sv h3 { margin: 16px 0 4px; font-size: 0.95rem; }
    .sub { color: var(--dd-ink-2); font-size: 0.86rem; margin: 0 0 8px; }
    .sv__table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
    .sv__table td:first-child { min-width: 140px; } .sv__table td:nth-child(2) { min-width: 160px; }
    .sv__table th, .sv__table td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    .chip { display: inline-block; padding: 1px 8px; border-radius: 10px; font-size: 0.78rem; background: var(--dd-ok-bg, rgba(46, 160, 67, .14)); white-space: nowrap; }
    .chip.warn { background: var(--dd-warn-bg, rgba(210, 153, 34, .2)); }
    .tag { margin-left: 6px; font-size: 0.72rem; color: var(--dd-ink-2); border: 1px solid var(--dd-line); border-radius: 6px; padding: 0 4px; }
    .problems { display: flex; gap: 4px; align-items: center; color: var(--dd-ink-2); margin-top: 4px; }
    .problems mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .sv__templates { margin: 4px 0; padding-left: 18px; font-size: 0.86rem; }
    @media (max-width: 760px) { .sv__table { display: block; overflow-x: auto; } }
  `],
})
export class StandardsValuesPageComponent implements OnInit, OnDestroy {
  data: { thermal: any[], templates: any[], thickness: any, documentLimits?: any[] } | null = null;
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, private cd: ChangeDetectorRef) { }

  ngOnInit(): void {
    this.backend.orgSettings$.pipe(map((o: any) => o?.id), filter(Boolean), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe((id: string) => this.backend.platformApi.standardsValues.of(id)
        .then(d => { this.data = d; this.cd.markForCheck(); }).catch(() => null));
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  /** What keeps a rule set from scanning, in short (the full list in the tooltip). */
  problemsShort(list: string[]): string {
    const decl = list.some(x => x.includes('licence declaration'));
    const rest = list.length - (decl ? 1 : 0);
    return [decl ? 'the licence declaration' : '', rest ? `${rest} value${rest === 1 ? '' : 's'} to enter` : ''].filter(Boolean).join(' and ');
  }

  state(k: string) { return STATE[k] || { label: k, tone: 'ok', hint: '' }; }
}
