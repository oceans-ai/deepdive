import { Component, ChangeDetectionStrategy, Input } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

export interface Crumb { label: string; link?: string; }

/**
 * The way back from a page one level below a menu page: the trail (Admin › Standards and profiles › Wind turbine),
 * each step a link; or, when the page was opened from somewhere else (?back=/dashboard/…&backLabel=…), "← Back to …"
 * that place. Links into such a page from elsewhere pass `back` and `backLabel` (backFrom()).
 */
@Component({
  selector: 'app-crumbs',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (backLink || trail.length) {
    <nav class="crumbs" aria-label="Where you are" data-part="crumbs">
      @if (backLink) {
        <a class="crumbs__back" [routerLink]="backLink.path" [queryParams]="backLink.query" data-act="crumb-back">
          <mat-icon>arrow_back</mat-icon> Back to {{ backLabel }}</a>
      } @else {
        @for (c of trail; track $index; let last = $last) {
          @if (c.link && !last) {
            <a [routerLink]="c.link" [attr.data-crumb]="$index">{{ c.label }}</a><span class="crumbs__sep" aria-hidden="true">›</span>
          } @else {
            <span class="crumbs__here" [attr.aria-current]="last ? 'page' : null">{{ c.label }}</span>
            @if (!last) { <span class="crumbs__sep" aria-hidden="true">›</span> }
          }
        }
      }
    </nav>
    }`,
  styles: [`
    .crumbs { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 12px 24px 0; font-size: 0.84rem; color: var(--dd-ink-2); }
    .crumbs a { color: var(--dd-primary); text-decoration: none; display: inline-flex; align-items: center; gap: 4px; }
    .crumbs a:hover { text-decoration: underline; }
    .crumbs mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .crumbs__sep { color: var(--dd-ink-3, var(--dd-ink-2)); }
    .crumbs__here { color: var(--dd-ink); font-weight: 500; }
  `],
})
export class CrumbsComponent {
  @Input() trail: Crumb[] = [];
  constructor(private route: ActivatedRoute) { }

  /** Where the page was opened from, when that was outside its own trail. */
  get backLink(): { path: string, query: any } | null {
    const to = this.route.snapshot.queryParamMap.get('back');
    if (!to || !to.startsWith('/dashboard/')) { return null; }
    const [path, qs] = to.split('?');
    const query: any = {};
    new URLSearchParams(qs || '').forEach((v, k) => query[k] = v);
    if (path !== this.cachedPath || qs !== this.cachedQs) { this.cachedPath = path; this.cachedQs = qs; this.cached = { path, query }; }
    return this.cached;
  }
  get backLabel(): string { return this.route.snapshot.queryParamMap.get('backLabel') || 'the previous page'; }
  private cachedPath = ''; private cachedQs: string | undefined = ''; private cached: { path: string, query: any } = null;
}

/** The query parameters a link passes so the page it opens offers the way back here. */
export function backFrom(url: string, label: string): { back: string, backLabel: string } {
  return { back: url, backLabel: label };
}
