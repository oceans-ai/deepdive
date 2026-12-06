import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';

export interface SectionTab {
  key: string;
  label: string;
  icon?: string;
  /** One line under the tabs while this one is open: what it is for. */
  hint?: string;
  /** A count or word on the tab (something waiting there); `hot` draws it as needing attention. */
  badge?: number | string | null;
  hot?: boolean;
  /** Left out (e.g. not for this edition or role). */
  hidden?: boolean;
}

/**
 * The sections of a long settings page as tabs (the user's request, 2026-11-28: Admin's and the Operator page's long
 * pages were hard to use): one section shown at a time, the tab in the address (#key) so a link, Back or a bookmark
 * opens it, a badge where something waits. Every such page uses this one component, so they all behave the same.
 *
 *   <app-section-tabs [sections]="tabs" [(active)]="tab"></app-section-tabs>
 *   @if (tab === 'webhooks') { … }
 *
 * The first visible section is open when the address names none. A key in the address that is an element's id inside
 * a section (an older link) can be mapped with `aliases`.
 */
@Component({
  selector: 'app-section-tabs',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="st" role="tablist" aria-label="Sections" data-part="section-tabs">
      @for (s of shown; track s.key) {
        <button type="button" role="tab" class="st__tab" [class.on]="s.key === active" [attr.aria-selected]="s.key === active" [attr.data-tab]="s.key"
                (click)="open(s.key)" [title]="s.hint || s.label">
          @if (s.icon) { <mat-icon>{{ s.icon }}</mat-icon> }<span>{{ s.label }}</span>
          @if (s.badge !== null && s.badge !== undefined && s.badge !== 0 && s.badge !== '') { <b class="st__badge" [class.hot]="s.hot">{{ s.badge }}</b> }
        </button>
      }
    </nav>
    @if (current?.hint) { <p class="st__hint" data-part="section-hint">{{ current?.hint }}</p> }
  `,
  styles: [`
    :host { display: block; position: sticky; top: 0; z-index: 5; background: var(--dd-canvas, var(--dd-bg, #f4f4f6)); padding-top: 4px; }
    .st { display: flex; gap: 2px; overflow-x: auto; border-bottom: 1px solid var(--dd-line); scrollbar-width: thin; }
    .st__tab { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; font: inherit; font-size: .88rem; color: var(--dd-ink-2);
               background: transparent; border: 0; border-bottom: 2px solid transparent; padding: 9px 12px 8px; cursor: pointer; }
    .st__tab mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .st__tab:hover { color: var(--dd-ink); background: var(--dd-raised, rgba(0,0,0,.03)); }
    .st__tab.on { color: var(--dd-primary); border-bottom-color: var(--dd-primary); font-weight: 600; }
    .st__badge { font-size: .7rem; font-weight: 700; border-radius: 9px; padding: 0 6px; background: var(--dd-line); color: var(--dd-ink); }
    .st__badge.hot { background: var(--dd-danger, #b3261e); color: #fff; }
    .st__hint { margin: 8px 2px 0; color: var(--dd-ink-2); font-size: .84rem; }
  `],
})
export class SectionTabsComponent implements OnInit, OnChanges, OnDestroy {
  @Input() sections: SectionTab[] = [];
  @Input() active = '';
  @Output() activeChange = new EventEmitter<string>();
  /** Older links' ids → the section holding them. */
  @Input() aliases: Record<string, string> = {};
  private fragment: string | null = null;
  private destroy$ = new Subject<void>();
  constructor(private route: ActivatedRoute, private router: Router) { }

  get shown(): SectionTab[] { return (this.sections || []).filter(s => !s.hidden); }
  get current(): SectionTab | undefined { return this.shown.find(s => s.key === this.active); }

  ngOnInit(): void {
    this.route.fragment.pipe(takeUntil(this.destroy$)).subscribe(f => { this.fragment = f; this.choose(); });
  }
  ngOnChanges(): void { this.choose(); }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  /** The section the address names, else the one open (if still shown), else the first. */
  private choose(): void {
    const keys = this.shown.map(s => s.key);
    if (!keys.length) { return; }
    const f = this.fragment ? (this.aliases[this.fragment] || this.fragment) : null;
    const want = f && keys.includes(f) ? f : keys.includes(this.active) ? this.active : keys[0];
    if (want !== this.active) { setTimeout(() => { this.active = want; this.activeChange.emit(want); }); }
  }
  open(key: string): void {
    this.active = key;
    this.activeChange.emit(key);
    this.router.navigate([], { relativeTo: this.route, fragment: key, queryParamsHandling: 'preserve', replaceUrl: false });
  }
}
