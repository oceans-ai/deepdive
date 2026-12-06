import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { HelpService } from '../help/help.service';

interface Step { key: string, title: string, why: string, action: string, link: any[] | null, help: string, done: boolean }

/**
 * First steps (functions/src/api/first-steps.ts; help: first-steps): on Home, for the people who set an organisation up,
 * from an empty platform to its first report. Each step ticks itself from what the organisation has; the next one
 * open, with its button and its help. Hidden by the person (Hide), or by itself once every step is done.
 */
@Component({
  selector: 'app-first-steps',
  imports: [RouterModule, MatIconModule, MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (steps.length && !hidden && done < steps.length) {
      <section class="fs" data-part="first-steps" aria-label="First steps">
        <header class="fs__head">
          <div class="fs__title"><b>First steps</b> <span class="fs__count">{{ done }} of {{ steps.length }} done</span>
            <span class="fs__bar"><i [style.width.%]="done / steps.length * 100"></i></span></div>
          <div class="fs__top">
            @if (guideOpen) { <a mat-stroked-button routerLink="/dashboard/setup" data-act="guided-setup">Guided setup</a> }
            <button mat-button type="button" (click)="hide()" data-act="first-steps-hide">Hide</button>
          </div>
        </header>
        @if (done) {
          <div class="fs__done">
            @for (s of steps; track s.key) {
              @if (s.done) { <span class="fs__chip" [attr.data-step]="s.key" data-done="true"><mat-icon>check_circle</mat-icon>{{ s.title }}</span> }
            }
          </div>
        }
        <ol class="fs__list">
          @for (s of steps; track s.key) {
            @if (!s.done) {
              <li [class.next]="s.key === next" [attr.data-step]="s.key" data-done="false">
                <mat-icon class="fs__tick">{{ s.key === next ? 'arrow_forward' : 'radio_button_unchecked' }}</mat-icon>
                <div class="fs__what"><b>{{ s.title }}</b><span class="fs__why">{{ s.why }}</span></div>
                <div class="fs__acts">
                  @if (s.link) { <a mat-stroked-button [routerLink]="s.link" [class.primary]="s.key === next" [attr.data-act]="'step-' + s.key">{{ s.action }}</a> }
                  @if (s.key === 'asset' && settings) { <a mat-button routerLink="/dashboard/setup" data-act="step-asset-spreadsheet">From a spreadsheet</a> }
                  <button type="button" class="fs__help" (click)="help.open(s.help)" [attr.aria-label]="'How: ' + s.title" title="How this works"><mat-icon>help_outline</mat-icon></button>
                </div>
              </li>
            }
          }
        </ol>
      </section>
    }
  `,
  styles: [`
    .fs { background: var(--dd-surface, #fff); border: 1px solid var(--dd-line); border-left: 4px solid var(--dd-primary, #6d4cc2); border-radius: 10px; padding: 12px 16px; margin: 10px 0; }
    .fs__head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .fs__title { display: flex; align-items: center; gap: 10px; } .fs__count { color: var(--dd-ink-2); font-size: 0.84rem; }
    .fs__bar { display: inline-block; width: 180px; height: 6px; background: var(--dd-line); border-radius: 3px; } .fs__bar i { display: block; height: 100%; background: var(--dd-primary, #6d4cc2); border-radius: 3px; }
    .fs__top { display: flex; gap: 6px; align-items: center; }
    .fs__done { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 8px 0 2px; }
    .fs__chip { display: inline-flex; align-items: center; gap: 4px; font-size: 0.82rem; color: var(--dd-ink-2); }
    .fs__chip mat-icon { font-size: 16px; width: 16px; height: 16px; color: #2e7d32; }
    .fs__list { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; }
    .fs__list li { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-top: 1px solid var(--dd-line); font-size: 0.9rem; }
    .fs__tick { color: var(--dd-ink-2); font-size: 20px; width: 20px; height: 20px; } li.next .fs__tick { color: var(--dd-primary); }
    .fs__what { flex: 1; min-width: 0; display: flex; flex-direction: column; } .fs__why { color: var(--dd-ink-2); font-size: 0.8rem; }
    li:not(.next) .fs__why { display: none; }
    .fs__acts { display: flex; align-items: center; gap: 4px; flex: none; } .fs__acts a.primary { border-color: var(--dd-primary); color: var(--dd-primary); }
    .fs__help { border: 0; background: transparent; color: var(--dd-ink-2); cursor: pointer; } .fs__help mat-icon { font-size: 18px; width: 18px; height: 18px; }
  `],
})
export class FirstStepsComponent implements OnInit {
  steps: Step[] = [];
  done = 0;
  hidden = false;
  next: string | null = null;
  /** The guided setup still open (org.setupGuide), offered here; owners and administrators. */
  get guideOpen(): boolean { return this.settings && this.org.organisation?.setupGuide?.status === 'open'; }
  get settings(): boolean { return this.org.canEditSettings; }
  constructor(private backend: BackendService, private org: OrgContextService, public help: HelpService, private cd: ChangeDetectorRef) { }

  ngOnInit(): void { this.load(); }

  load(): void {
    const orgId = this.org.organisation?.id;
    if (!orgId || !this.org.canEdit) { return; }
    this.backend.platformApi.orgs.firstSteps(orgId).then(r => {
      const w = (l: any, plural = false) => (this.org.label(l, plural) || '').toLowerCase();
      const settings = this.org.canEditSettings;
      const meta: Record<string, Omit<Step, 'key' | 'done'>> = {
        packs: { title: 'Your industries', why: 'They bring the right types of ' + w('asset', true) + ', profiles, measurements and report sections.', action: 'Industry packs',
                 link: settings ? ['/dashboard/admin/packs'] : null, help: 'admin-industry-packs' },
        profile: { title: 'Adopt a profile for each type you inspect', why: 'From the library: its parts, defect classes, severity scale and inspection types, then make it your own.',
                   action: 'Standards and profiles', link: ['/dashboard/admin/profiles'], help: 'admin-profiles' },
        site: { title: 'Add a ' + w('site'), why: 'Where your ' + w('asset', true) + ' are.', action: 'New ' + w('site'), link: ['/dashboard/sites/new'], help: 'sites' },
        asset: { title: 'Add your ' + w('asset', true), why: 'One by one, or many from a spreadsheet (the setup guide).', action: 'New ' + w('asset'), link: ['/dashboard/assets/new'], help: 'asset-new' },
        team: { title: 'Invite your team', why: 'Give each person a role: what they can see and do follows from it.', action: 'People and roles',
                link: settings ? ['/dashboard/admin/people'] : null, help: 'admin-people-roles' },
        inspection: { title: 'Start an inspection', why: 'On an ' + w('asset') + ': its type, date and team.', action: 'New inspection',
                      link: r.assetId ? ['/dashboard/assets', r.assetId, 'inspections', 'new'] : null, help: 'inspection-new' },
        data: { title: 'Upload its data', why: 'Photos, thermal images, video, or UT readings.', action: 'Open the inspection',
                link: r.projectId ? ['/dashboard/projects', r.projectId, 'review'] : null, help: 'upload-data' },
        finding: { title: 'Record findings', why: 'Outline each defect in Review: its class, severity and where it is.', action: 'Review',
                   link: r.projectId ? ['/dashboard/projects', r.projectId, 'review'] : null, help: 'review-findings' },
        report: { title: 'Make its report', why: 'From a template, with your brand; signed and sealed when final.', action: 'Reports',
                  link: r.projectId ? ['/dashboard/projects', r.projectId, 'reports'] : null, help: 'making-reports' },
      };
      this.steps = r.steps.filter(s => meta[s.key]).map(s => ({ key: s.key, done: s.done, ...meta[s.key] }));
      this.done = r.done;
      this.hidden = r.hidden;
      this.next = this.steps.find(s => !s.done)?.key || null;
      this.cd.markForCheck();
    }).catch(() => null);
  }

  hide(): void {
    const orgId = this.org.organisation?.id;
    this.hidden = true; this.cd.markForCheck();
    if (orgId) { this.backend.platformApi.orgs.hideFirstSteps(orgId, true).catch(() => null); }
  }
}
