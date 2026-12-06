import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';

export interface IndustryTab { key: string; label: string; count?: number; }

const KEY = 'dd.admin.industry';

/** The industry chosen on Admin's pages (All, or a pack's key), kept across pages and visits. */
export function savedIndustry(): string {
  try { return localStorage.getItem(KEY) || 'all'; } catch { return 'all'; }
}

/**
 * Admin's pages by industry (the user, 2026-11-18): a row of tabs, All and each industry pack the page has something
 * for (functions/src/packs.ts: Solar, Wind, Offshore, Generic), the choice kept across Admin's pages. Hidden when the
 * page has one industry only. The page shows what belongs to the chosen one (`selected`; 'all' for everything).
 */
@Component({
  selector: 'app-industry-tabs',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (tabs.length > 1) {
      <div class="it" role="tablist" aria-label="Industry" data-part="industry-tabs">
        <button type="button" role="tab" [attr.aria-selected]="selected === 'all'" [class.on]="selected === 'all'" (click)="pick('all')" data-industry="all">All</button>
        @for (t of tabs; track t.key) {
          <button type="button" role="tab" [attr.aria-selected]="selected === t.key" [class.on]="selected === t.key" (click)="pick(t.key)" [attr.data-industry]="t.key">
            {{ t.label }}@if (t.count !== undefined) { <span class="n">{{ t.count }}</span> }</button>
        }
      </div>
    }`,
  styles: [`
    .it { display: flex; gap: 2px; border-bottom: 1px solid var(--dd-line); margin: 4px 0 14px; flex-wrap: wrap; }
    .it button { border: none; background: none; padding: 8px 14px; font: inherit; font-weight: 500; color: var(--dd-ink-2, var(--dd-ink)); cursor: pointer;
      border-bottom: 2px solid transparent; margin-bottom: -1px; display: inline-flex; align-items: center; gap: 6px; }
    .it button:hover { color: var(--dd-ink); }
    .it button.on { color: var(--dd-primary); border-bottom-color: var(--dd-primary); font-weight: 600; }
    .it .n { font-family: var(--dd-font-mono); font-size: 11.5px; padding: 0 6px; border-radius: 9px; background: var(--dd-raised); color: var(--dd-ink); }
  `],
})
export class IndustryTabsComponent implements OnChanges {
  /** The industries the page has something for, in the order to show. */
  @Input() tabs: IndustryTab[] = [];
  @Input() selected = 'all';
  @Output() selectedChange = new EventEmitter<string>();

  ngOnChanges(): void {
    // a choice kept from another page that this one has nothing for: All
    if (this.selected !== 'all' && this.tabs.length && !this.tabs.some(t => t.key === this.selected)) { this.selectedChange.emit('all'); }
  }

  pick(key: string): void {
    this.selected = key;
    try { localStorage.setItem(KEY, key); } catch { /* kept for this page only */ }
    this.selectedChange.emit(key);
  }
}
