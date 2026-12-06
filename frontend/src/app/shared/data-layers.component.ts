import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnInit, Output } from '@angular/core';

/**
 * Show or hide each kind of data in a view (the rule of 2026-12-01: views show all the data, each kind with an easy
 * on/off): one chip per kind, remembered per person and view. Emits the kinds shown.
 *
 *   <dd-data-layers scope="compare" [layers]="[{ key: 'images', label: 'Images' }, { key: 'ut', label: 'UT' }]" (changed)="shown = $event"></dd-data-layers>
 */
@Component({
  selector: 'dd-data-layers',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="dl" role="group" aria-label="Data shown" data-part="data-layers">
      <span class="dl__lbl">Show</span>
      @for (l of layers; track l.key) {
        <button type="button" class="dl__chip" [class.on]="on.has(l.key)" [attr.aria-pressed]="on.has(l.key)" [attr.data-layer]="l.key"
          [title]="(on.has(l.key) ? 'Hide ' : 'Show ') + l.label.toLowerCase()" (click)="toggle(l.key)">{{ l.label }}</button>
      }
    </span>`,
  styles: [`
    .dl { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: .8rem; }
    .dl__lbl { color: var(--dd-ink-2); margin-right: 2px; }
    .dl__chip { border: 1px solid var(--dd-line-strong); background: var(--dd-surface); color: var(--dd-ink-2); border-radius: 12px; padding: 1px 10px; cursor: pointer; }
    .dl__chip.on { border-color: var(--dd-primary); color: var(--dd-primary); background: var(--dd-primary-soft); font-weight: 600; }
  `],
})
export class DataLayersComponent implements OnInit {
  @Input() scope = 'view';
  @Input() layers: { key: string, label: string, off?: boolean }[] = [];
  @Output() changed = new EventEmitter<Set<string>>();
  on = new Set<string>();
  private get key(): string { return `dd.layers.${this.scope}`; }

  ngOnInit(): void {
    let saved: string[] | null = null;
    try { saved = JSON.parse(localStorage.getItem(this.key) || 'null'); } catch { saved = null; }
    this.on = new Set(saved || this.layers.filter(l => !l.off).map(l => l.key));
    this.changed.emit(new Set(this.on));
  }

  toggle(k: string): void {
    if (this.on.has(k)) { this.on.delete(k); } else { this.on.add(k); }
    this.on = new Set(this.on);
    try { localStorage.setItem(this.key, JSON.stringify(Array.from(this.on))); } catch { /* this visit only */ }
    this.changed.emit(new Set(this.on));
  }
}
