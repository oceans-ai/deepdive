import { Component, ChangeDetectionStrategy, OnDestroy, OnInit } from '@angular/core';
import { Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';

/**
 * "Your work" on Home, a small panel below the portfolio (onboarding O3; functions/src/api/work.ts), from one's roles: reports waiting for
 * one's signature (approvers), the open inspections one is on (inspectors, reviewers), people who joined with no role
 * (those who give roles). Nothing to do: nothing shown, and Home is the portfolio as before.
 */
@Component({
  selector: 'app-work-panel',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (work && (work.toSign.length || work.inspections.length || work.waitingForRole.length)) {
      <section class="wp" data-tour="work" aria-label="Your work">
        <h2 class="wp__title">Your work</h2>
        <div class="wp__cols">
          @if (work.toSign.length) {
            <div class="wp__col" data-work="sign">
              <h3><mat-icon>draw</mat-icon> Waiting for your signature <span class="n">{{ work.toSign.length }}</span></h3>
              <div class="wp__list">
              @for (r of work.toSign; track r.reportId) {
                <a class="wp__item" [routerLink]="['/dashboard/projects', r.projectId, 'reports']">
                  <b>{{ r.name }}</b><span>{{ r.asset }}{{ r.asset && r.inspection ? ' · ' : '' }}{{ r.inspection }}</span>
                  @if (r.tier === 'T3') { <span class="dd-status dd-status--serious" title="Safety / regulatory: two signers">T3</span> }
                </a>
              }
              </div>
            </div>
          }
          @if (work.inspections.length) {
            <div class="wp__col" data-work="inspections">
              <h3><mat-icon>assignment</mat-icon> Your inspections <span class="n">{{ work.inspections.length + (work.more?.inspections || 0) }}</span></h3>
              <div class="wp__list">
              @for (p of work.inspections; track p.id) {
                <a class="wp__item" [routerLink]="['/dashboard/projects', p.id]">
                  <b>{{ p.name }}</b><span>{{ p.asset }}{{ p.asset && p.date ? ' · ' : '' }}{{ p.date }}</span>
                </a>
              }
              </div>
              @if (work.more?.inspections) { <span class="wp__more">and {{ work.more.inspections }} more</span> }
            </div>
          }
          @if (work.waitingForRole.length) {
            <div class="wp__col" data-work="waiting">
              <h3><mat-icon>person_add</mat-icon> Waiting for a role <span class="n">{{ work.waitingForRole.length }}</span></h3>
              <div class="wp__list">
              @for (w of work.waitingForRole; track w.uid) {
                <a class="wp__item" routerLink="/dashboard/admin/people"><b>{{ w.name }}</b><span>{{ w.email }}</span></a>
              }
              </div>
            </div>
          }
        </div>
      </section>
    }`,
  styles: [`
    /* as Home's side panels (portfolio.component.ts .panel); its place sets the space around it */
    .wp { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 16px 18px 10px; }
    .wp__title { font-size: 0.92rem; font-weight: 600; color: var(--dd-ink); margin: 0 0 8px; }
    .wp__cols { display: grid; gap: 4px 18px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
    .wp__col { display: grid; gap: 0; align-content: start; }
    /* each list scrolls in its box: about five rows show */
    .wp__list { max-height: 300px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; padding-right: 2px; }
    .wp__more { font-size: 0.8rem; color: var(--dd-ink-2); padding: 4px 6px; }
    h3 { display: flex; align-items: center; gap: 6px; margin: 0 0 2px; font-size: 0.84rem; font-weight: 600; color: var(--dd-ink-2); }
    h3 mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .n { margin-left: auto; font-family: var(--dd-font-mono); font-weight: 500; font-size: 12px; background: var(--dd-raised); color: var(--dd-ink);
      border-radius: 10px; padding: 0 7px; line-height: 20px; }
    .wp__item { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; padding: 5px 6px; border-radius: var(--dd-radius-sm);
      color: var(--dd-ink); text-decoration: none; border-top: 1px solid var(--dd-line); }
    .wp__item:hover { background: var(--dd-raised); color: var(--dd-ink); }
    .wp__item b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wp__item span:not(.dd-status) { grid-column: 1; font-size: 0.82rem; color: var(--dd-ink-2); }
    .wp__item .dd-status { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
  `],
})
export class WorkPanelComponent implements OnInit, OnDestroy {
  work: { inspections: any[], toSign: any[], waitingForRole: any[], more?: any } | null = null;
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService) { }

  ngOnInit(): void {
    this.backend.orgSettings$.pipe(map((o: any) => o?.id), filter(Boolean), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe((id: string) => this.backend.platformApi.account.work(id).then(w => this.work = w).catch(() => this.work = null));
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }
}
