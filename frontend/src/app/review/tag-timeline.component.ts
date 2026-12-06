import { Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, ChangeDetectionStrategy } from '@angular/core';
import { combineLatest, Subscription } from 'rxjs';
import { startWith } from 'rxjs/operators';
import { conditionOf } from '../models/condition';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';

/**
 * A tag's history along the bottom of the review workspace: each inspection of the asset with the tag's condition
 * (from its findings) and the images, snapshots and videos at the tag, so the same component can be followed from
 * one inspection and data type to another. Readings and events will join it as data streams arrive.
 */
@Component({
    selector: 'app-tag-timeline',
    template: `
    <div class="tl">
      <div class="tl__head">
        <button type="button" class="tl__fold" (click)="expandedChange.emit(!expanded)" [attr.aria-expanded]="expanded" data-act="tag-history-fold"
                [title]="expanded ? 'Fold the tag history' : 'Open the tag history'">{{ expanded ? '▾' : '▸' }}</button>
        <b>Tag history</b><span class="muted tl__hint">follow a tag across inspections:</span>
        @if (choices.length) {
          <app-tag-picker class="tl__pick" [tags]="choices" [value]="tagId" [showNone]="false" placeholder="Choose a tag" (valueChange)="tagChange.emit($event)" data-part="history-tag"></app-tag-picker>
        }
        @if (!choices.length) {
          <span class="muted">Link this image or a finding to a tag to follow it across inspections.</span>
        }
      </div>
      @if (tagId && !expanded) {
        <span class="muted tl__sum" data-part="tag-history-summary">{{ summary }}</span>
      }
      @if (tagId && expanded) {
        <div class="tl__cols">
          @for (c of columns; track c) {
            <div class="tl__col" [class.current]="c.inspection.id === projectId">
              <div class="tl__when"><span class="dot" [style.background]="c.condition.colour" [title]="c.condition.label"></span>
              {{ c.inspection.inspectionDate || '—' }} <span class="muted">{{ c.inspection.name }}</span></div>
              <div class="tl__items">
                @for (e of c.items; track e) {
                  <button type="button" (click)="open.emit(e)" [class.active]="e.id === selectedId" [title]="e.title">
                    @if (e.thumbUrl) {
                      <img [src]="e.thumbUrl" alt="" loading="lazy">
                      }@if (e.kind !== 'image') {
                      <span class="k">{{ e.kind }}</span>
                    }
                  </button>
                }
                @if (!c.items.length) {
                  <span class="muted">{{ c.findings }} {{ c.findings === 1 ? 'finding' : 'findings' }}, no linked data</span>
                }
              </div>
            </div>
          }
          @if (!columns.length) {
            <span class="muted">Nothing recorded at this tag yet.</span>
          }
        </div>
      }
    </div>`,
    styles: [`
    .tl { height: 100%; background: var(--dd-surface); border-top: 1px solid var(--dd-line); padding: 6px 12px; font-size: 0.8rem; font-family: var(--dd-font); display: flex; flex-direction: column; }
    .tl__head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .tl__fold { border: 0; background: none; cursor: pointer; color: var(--dd-ink-2); padding: 0 2px; font-size: .9rem; }
    .tl__hint { font-size: .74rem; } .tl__pick { min-width: 220px; max-width: 360px; }
    .tl__sum { font-size: .74rem; margin-left: 22px; }
    .tl__head select { border: 1px solid var(--dd-line); border-radius: 4px; padding: 2px 4px; font-size: 0.8rem; }
    .muted { color: var(--dd-ink-2); }
    .tl__cols { display: flex; gap: 12px; overflow-x: auto; flex: 1; padding-top: 6px; }
    .tl__col { flex: none; min-width: 160px; border: 1px solid var(--dd-line); border-radius: 6px; padding: 4px 6px; }
    .tl__col.current { border-color: var(--dd-primary); box-shadow: 0 0 0 1px var(--dd-primary) inset; }
    .tl__when { display: flex; align-items: center; gap: 4px; white-space: nowrap; font-weight: 600; }
    .dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; flex: none; }
    .tl__items { display: flex; gap: 4px; margin-top: 4px; align-items: center; }
    .tl__items button { position: relative; border: 2px solid transparent; padding: 0; background: none; border-radius: 3px; }
    .tl__items button.active { border-color: var(--dd-primary); }
    .tl__items img { width: 52px; height: 38px; object-fit: cover; border-radius: 2px; display: block; background: var(--dd-raised); }
    .k { position: absolute; left: 2px; bottom: 2px; background: rgba(0, 0, 0, 0.6); color: #fff; font-size: 0.6rem; border-radius: 2px; padding: 0 2px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TagTimelineComponent implements OnChanges, OnDestroy {
  @Input() assetId: string;
  @Input() tagId: string;
  @Input() choices: any[] = [];        // tags of the current item and finding
  @Input() projectId: string;
  @Input() selectedId: string;
  @Output() tagChange = new EventEmitter<string>();
  /** Open (its inspections and images shown) or folded to its head (Review remembers which). */
  @Input() expanded = true;
  @Output() expandedChange = new EventEmitter<boolean>();
  /** "3 inspections, 12 images": the folded strip's line. */
  get summary(): string {
    const n = this.columns.length, items = this.columns.reduce((a, c) => a + c.items.length, 0);
    return n ? `${n} inspection${n === 1 ? '' : 's'}, ${items} image${items === 1 ? '' : 's'} or videos at this tag` : '';
  }
  @Output() open = new EventEmitter<any>();

  columns: { inspection: any, items: any[], condition: any, findings: number }[] = [];
  private sub: Subscription;

  constructor(private backend: BackendService, private ui: UiService) { }

  ngOnChanges(c: SimpleChanges): void {
    if (!c.assetId && !c.tagId) { return; }
    this.sub?.unsubscribe();
    this.columns = [];
    if (!this.assetId || !this.tagId) { return; }
    // worked out again as the dashboard's inspections arrive (a page opened straight on Review has them later)
    this.sub = combineLatest([this.backend.getTagEvidence$(this.assetId, this.tagId), this.backend.getAssetFindings(this.assetId),
                              this.ui.changeAssetOrProjectData$.pipe(startWith(null))])
      .subscribe(([evidence, findings]) => {
        const at = findings.filter(f => (f.assetTagIds || []).includes(this.tagId));
        const inspections = this.ui.allProjects.filter(p => p.assetId === this.assetId && !p.deleted)
          .sort((a, b) => String(a.inspectionDate || '').localeCompare(String(b.inspectionDate || '')));
        const time = (e: any) => e.capturedAt?.toMillis ? e.capturedAt.toMillis() : 0;
        this.columns = inspections.map(i => {
          const fs = at.filter(f => f.projectId === i.id);
          return { inspection: i, items: evidence.filter(e => e.projectId === i.id).sort((a, b) => time(a) - time(b)),
                   condition: conditionOf(fs), findings: fs.length };
        }).filter(col => col.items.length || col.findings || col.inspection.id === this.projectId);
      });
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }
}
