import { Component, ChangeDetectionStrategy, HostListener, Injectable, OnDestroy, OnInit } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { BehaviorSubject, Subject, combineLatest } from 'rxjs';
import { filter, startWith, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';

export interface TourStep { at: string; title: string; text: string; }

/**
 * The first tour (onboarding O3): a few steps pointing at the top bar and Home, each anchored to an element marked
 * data-tour="…" (a step whose element isn't on the page is left out, e.g. Admin for someone who doesn't run settings).
 * It starts by itself once for someone who has joined (their profile's tour: 'pending', set when they accept an
 * invitation; functions/src/api/invitations.ts), and again from the Getting started help article (Home with ?tour=1).
 */
const STEPS: TourStep[] = [
  { at: 'home', title: 'Home', text: 'Your assets and their condition. Open one for its inspections, drawings, 3D models and history.' },
  { at: 'work', title: 'Your work', text: 'What is waiting for you: the inspections you are on, reports to sign, people waiting for a role.' },
  { at: 'admin', title: 'Admin', text: 'The organisation\'s setup: people and roles, sign-in and security, standards, equipment.' },
  { at: 'bell', title: 'Notifications', text: 'Mentions, comments, assignments and sign-off requests. They come by email too.' },
  { at: 'tasks', title: 'Background tasks', text: 'Uploads, AI runs and reports carry on here while you keep working; you are told when they finish.' },
  { at: 'theme', title: 'Light or dark', text: 'Switch between light and dark, or follow your computer\'s setting from your profile.' },
  { at: 'help', title: 'Help', text: 'Help on the screen you are on (or press F1), the help centre to search all help, and who to contact for support.' },
  { at: 'me', title: 'Your profile', text: 'Your name, password, sign-in security and preferences.' },
];

@Injectable({ providedIn: 'root' })
export class TourService {
  readonly running$ = new BehaviorSubject<boolean>(false);
  start(): void { this.running$.next(true); }
  stop(): void { this.running$.next(false); }
}

@Component({
  selector: 'app-tour',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (step; as s) {
      <div class="tour__ring" [style.top.px]="ring.top" [style.left.px]="ring.left" [style.width.px]="ring.width" [style.height.px]="ring.height"></div>
      <div class="tour__pop" role="dialog" aria-modal="false" [attr.aria-label]="'Tour: ' + s.title" [style.top.px]="pop.top" [style.left.px]="pop.left" data-tour-pop>
        <div class="tour__count">{{ index + 1 }} of {{ steps.length }}</div>
        <h3>{{ s.title }}</h3>
        <p>{{ s.text }}</p>
        <div class="tour__actions">
          <button mat-button type="button" (click)="end()">Skip tour</button>
          <span>
            @if (index > 0) { <button mat-button type="button" (click)="go(index - 1)">Back</button> }
            <button mat-flat-button color="primary" type="button" (click)="index < steps.length - 1 ? go(index + 1) : end()" data-act="tour-next">
              {{ index < steps.length - 1 ? 'Next' : 'Done' }}</button>
          </span>
        </div>
      </div>
    }`,
  styles: [`
    .tour__ring { position: fixed; z-index: 1001; pointer-events: none; border-radius: var(--dd-radius); box-shadow: 0 0 0 3px var(--dd-primary), 0 0 0 9999px rgba(18, 18, 22, .35);
      transition: all .2s ease; }
    .tour__pop { position: fixed; z-index: 1002; width: 320px; max-width: calc(100vw - 24px); background: var(--dd-surface); color: var(--dd-ink);
      border: 1px solid var(--dd-line); border-radius: var(--dd-radius); box-shadow: var(--dd-shadow); padding: 14px 16px 10px; }
    .tour__count { font-family: var(--dd-font-mono); font-size: 11.5px; color: var(--dd-ink-3); }
    h3 { margin: 2px 0 6px; font-size: 1.05rem; }
    p { margin: 0 0 8px; color: var(--dd-ink-2); font-size: 0.92rem; }
    .tour__actions { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  `],
})
export class TourComponent implements OnInit, OnDestroy {
  steps: TourStep[] = [];
  index = 0;
  ring = { top: 0, left: 0, width: 0, height: 0 };
  pop = { top: 0, left: 0 };
  private destroy$ = new Subject<void>();
  private auto = false;

  constructor(private tour: TourService, private backend: BackendService, private router: Router) { }

  get step(): TourStep | null { return this.tour.running$.value ? this.steps[this.index] || null : null; }

  ngOnInit(): void {
    this.tour.running$.pipe(takeUntil(this.destroy$)).subscribe(on => { if (on) { this.begin(); } });
    // once for a newcomer, on Home (not over the guided setup)
    combineLatest([this.backend.profile$, this.router.events.pipe(filter(e => e instanceof NavigationEnd), startWith(null))])
      .pipe(takeUntil(this.destroy$)).subscribe(([p]) => {
        // asked for again (help: Getting started links to Home with ?tour=1): started, and the address put back
        if (this.router.url.startsWith('/dashboard/home') && /[?&]tour=1\b/.test(this.router.url) && !this.tour.running$.value) {
          this.router.navigate([], { queryParams: { tour: null }, queryParamsHandling: 'merge', replaceUrl: true });
          setTimeout(() => this.tour.start(), 1200);
          return;
        }
        if (p?.tour === 'pending' && !this.auto && this.router.url.startsWith('/dashboard/home')) {
          this.auto = true;
          // after Home has drawn its panels, and only if still on Home (a new owner is taken on to the guided setup)
          setTimeout(() => { if (this.router.url.startsWith('/dashboard/home')) { this.tour.start(); } else { this.auto = false; } }, 1500);
        }
      });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  private el(at: string): HTMLElement | null {
    const e = document.querySelector(`[data-tour="${at}"]`) as HTMLElement | null;
    return e && e.getBoundingClientRect().width > 0 ? e : null;
  }

  private begin(): void {
    this.steps = STEPS.filter(s => this.el(s.at));
    if (!this.steps.length) { this.tour.stop(); return; }
    this.go(0);
  }

  go(i: number): void {
    this.index = i;
    const e = this.el(this.steps[i].at);
    if (!e) { return; }
    e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(), pad = 4;
    this.ring = { top: r.top - pad, left: r.left - pad, width: r.width + 2 * pad, height: r.height + 2 * pad };
    const w = Math.min(320, window.innerWidth - 24);
    const below = r.bottom + 12 + 180 < window.innerHeight;
    this.pop = { top: below ? r.bottom + 12 : Math.max(12, r.top - 12 - 180), left: Math.max(12, Math.min(r.left, window.innerWidth - w - 12)) };
  }

  @HostListener('window:resize') onResize(): void { if (this.step) { this.go(this.index); } }
  @HostListener('document:keydown.escape') onEscape(): void { if (this.step) { this.end(); } }

  end(): void {
    this.tour.stop();
    if (this.backend.currentUserData?.tour !== 'seen') { this.backend.platformApi.account.tourSeen().catch(() => null); }
  }
}
