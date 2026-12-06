import { ChangeDetectionStrategy, Component, Input, OnInit } from '@angular/core';

/**
 * A page panel that can be collapsed (its title a button with a chevron), so people make room for what they use and
 * scroll less. Whether it is open is remembered per browser (localStorage `panel.<key>`); defaultClosed for those
 * most people won't need open. Its content stays in place while closed (hidden), so what it holds keeps its state.
 * Extra controls beside the title go in [panel-actions].
 */
@Component({
  selector: 'app-panel',
  template: `
    <section class="pn" [class.closed]="closed" [attr.data-panel]="key">
      <header class="pn__head">
        <button type="button" class="pn__toggle" (click)="toggle()" [attr.aria-expanded]="!closed" [attr.aria-controls]="'pn-' + key"
                [title]="closed ? 'Show' : 'Hide'">
          <span class="pn__chev" aria-hidden="true">▾</span>
          <h3>{{ title }}</h3>
          @if (closed && summary) { <span class="pn__sum">{{ summary }}</span> }
        </button>
        <span class="pn__acts" [hidden]="closed"><ng-content select="[panel-actions]"></ng-content></span>
      </header>
      <div class="pn__body" [id]="'pn-' + key" [hidden]="closed">
        @if (note) { <p class="pn__note">{{ note }}</p> }
        <ng-content></ng-content>
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .pn { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 18px 16px; margin-bottom: 16px; }
    .pn.closed { padding-bottom: 12px; }
    .pn__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .pn__toggle { display: inline-flex; align-items: baseline; gap: 8px; border: 0; background: none; padding: 2px 0; cursor: pointer; font: inherit; color: var(--dd-ink);
                  text-align: left; min-width: 0; }
    .pn__toggle:focus-visible { outline: 2px solid var(--dd-primary); outline-offset: 2px; border-radius: 3px; }
    .pn__chev { display: inline-block; font-size: .9rem; color: var(--dd-ink-3); transition: transform .15s; width: 12px; }
    .closed .pn__chev { transform: rotate(-90deg); }
    h3 { font-size: 0.92rem; font-weight: 600; margin: 0; }
    .pn__sum { font-size: .78rem; color: var(--dd-ink-2); font-weight: 400; }
    .pn__acts { display: inline-flex; gap: 8px; align-items: center; }
    .pn__body { margin-top: 8px; }
    .pn__note { font-size: 0.78rem; color: var(--dd-ink-2); margin: 0 0 12px; }
    @media (prefers-reduced-motion: reduce) { .pn__chev { transition: none; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class PanelComponent implements OnInit {
  /** Remembered by this (unique on the page). */
  @Input() key = '';
  @Input() title = '';
  @Input() note = '';
  /** Shown beside the title while closed ("4 events"). */
  @Input() summary = '';
  @Input() defaultClosed = false;
  closed = false;

  ngOnInit(): void {
    let saved: string | null = null;
    try { saved = localStorage.getItem(`panel.${this.key}`); } catch { saved = null; }
    this.closed = saved === null ? this.defaultClosed : saved === 'closed';
  }

  toggle(): void {
    this.closed = !this.closed;
    try { localStorage.setItem(`panel.${this.key}`, this.closed ? 'closed' : 'open'); } catch { /* this visit only */ }
  }
}
