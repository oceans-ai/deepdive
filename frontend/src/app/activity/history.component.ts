import { Component, EventEmitter, Input, OnChanges, OnDestroy, Output, ChangeDetectionStrategy } from '@angular/core';
import { Subscription } from 'rxjs';
import { ActivityService } from './activity.service';

/**
 * Who changed what (audit, written by Cloud Functions): for one finding, image, video or data set, or (no target) the
 * whole inspection, newest first, with the item each entry is about when listing the inspection.
 */
@Component({
    selector: 'app-history',
    template: `
    <div class="hs">
      @if (!targetId && entries.length) {
        <div class="hs__filters">
          <select [(ngModel)]="type" aria-label="Show"><option value="">Everything</option>@for (t of types; track t) {
          <option [value]="t.key">{{ t.label }}</option>
        }</select>
        <select [(ngModel)]="person" aria-label="By"><option value="">Anyone</option>@for (p of persons; track p) {
        <option [value]="p">{{ p }}</option>
      }</select>
    </div>
    }
    @if (loaded && !shown.length) {
      <p class="muted">{{ entries.length ? 'Nothing matches.' : 'No changes recorded yet.' }}</p>
    }
    @for (e of shown; track e) {
      <div class="e">
        <span class="dot" [class]="'dot ' + e.action"></span>
        <div class="e__body">
          <div><b>{{ e.byName || 'Someone' }}</b> <span class="muted">{{ e.at?.toDate ? (e.at.toDate() | date:'d MMM yyyy, HH:mm') : 'now' }}</span></div>
          @if (!targetId) {
            <div class="e__target">@if (e.target?.item || e.target?.type === 'finding') {
              <a (click)="open.emit(e.target)">{{ typeWord($safeNavigationMigration(e.target?.type)) }} {{ e.target?.label }}</a>
            } @else {
              {{ typeWord($safeNavigationMigration(e.target?.type)) }} {{ e.target?.label }}
            }
          </div>
        }
        @if (!e.changes?.length) {
          <div class="e__summary">{{ e.summary }}</div>
        }
        @for (c of e.changes; track c) {
          <div class="e__change"><span class="f">{{ c.field }}</span> @if (c.before && c.before !== '—') {
          <s>{{ c.before }}</s>
        } → {{ c.after }}</div>
      }
    </div>
    </div>
    }
    </div>`,
    styles: [`
    .hs { font-size: 0.82rem; font-family: var(--dd-font); }
    .hs__filters { display: flex; gap: 6px; margin-bottom: 8px; } .hs__filters select { border: 1px solid var(--dd-line); border-radius: 4px; padding: 3px; font-size: 0.8rem; }
    .muted { color: var(--dd-ink-2); font-size: 0.76rem; margin: 0; }
    .e { display: flex; gap: 8px; padding: 6px 0; border-top: 1px solid var(--dd-line); }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #9aa3a6; margin-top: 6px; flex: none; }
    .dot.created { background: #0ca30c; } .dot.deleted { background: #d03b3b; } .dot.changed { background: var(--dd-primary); } .dot.commented { background: #fab219; }
    .e__body { min-width: 0; } .e__target a { color: var(--dd-primary); cursor: pointer; }
    .e__summary, .e__change { word-break: break-word; } .f { color: var(--dd-ink-2); } s { color: var(--dd-ink-3); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class HistoryComponent implements OnChanges, OnDestroy {
  @Input() projectId: string;
  @Input() targetId: string = null;
  /** The inspection's feed: open the item an entry is about. */
  @Output() open = new EventEmitter<any>();

  entries: any[] = [];
  loaded = false;
  type = '';
  person = '';
  types = [{ key: 'finding', label: 'Findings' }, { key: 'image', label: 'Images' }, { key: 'video', label: 'Videos' }, { key: 'dataset', label: 'Data sets' },
           { key: 'classes', label: 'Classes' }, { key: 'inspection', label: 'The inspection' }];
  private sub: Subscription;

  constructor(private activity: ActivityService) { }

  ngOnChanges(): void {
    if (!this.projectId) { return; }
    this.sub?.unsubscribe();
    this.loaded = false;
    this.sub = this.activity.history$(this.projectId, this.targetId || undefined).subscribe(l => { this.entries = l; this.loaded = true; });
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  get persons(): string[] { return Array.from(new Set(this.entries.map(e => e.byName).filter(Boolean))).sort(); }
  get shown(): any[] { return this.entries.filter(e => (!this.type || e.target?.type === this.type) && (!this.person || e.byName === this.person)); }

  typeWord(t: string): string { return ({ finding: 'Finding', image: 'Image', video: 'Video', dataset: 'Data set', classes: '', inspection: '' } as any)[t] ?? ''; }
}
