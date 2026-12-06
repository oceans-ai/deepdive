import { Component, ChangeDetectionStrategy, Input, OnDestroy, OnInit } from '@angular/core';
import { EditorService } from './editor.service';

/**
 * One list of a template's blocks in the editor's outline (the body, the cover, the header, a repeating block's
 * blocks, a column): blocks dragged to reorder, between lists, or in from the palette; moved, copied and removed
 * with the row's buttons too. Lists inside blocks are lists of their own (this component again).
 */
@Component({
  selector: 'app-block-list',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="bl" cdkDropList [id]="listId" [cdkDropListData]="blocks" [cdkDropListConnectedTo]="ed.listIds"
         [cdkDropListEnterPredicate]="enter" (cdkDropListDropped)="ed.drop($event)" [attr.data-list]="listId" [class.bl--empty]="!blocks.length">
      @for (b of blocks; track b.id; let i = $index; let first = $first; let last = $last) {
        <div class="bl__item" cdkDrag [cdkDragData]="{ block: b }" [cdkDragDisabled]="readOnly" [attr.data-block]="b.type" [attr.data-id]="b.id">
          <div class="bl__row" [class.is-on]="ed.selectedId === b.id" (click)="ed.selectBlock(b.id); $event.stopPropagation()" tabindex="0"
               (keydown.enter)="ed.selectBlock(b.id)">
            @if (!readOnly) { <mat-icon class="bl__grip" cdkDragHandle aria-hidden="true">drag_indicator</mat-icon> }
            <mat-icon class="bl__icon" [title]="ed.label(b.type)">{{ ed.icon(b.type) }}</mat-icon>
            <span class="bl__label" [title]="ed.summary(b)">{{ ed.summary(b) }}</span>
            @if (b.when) { <mat-icon class="bl__when" title="Shown only when {{ ed.fieldLabel(b.when) }} has a value">visibility</mat-icon> }
            @if (!readOnly) {
              <span class="bl__acts">
                <button type="button" (click)="ed.move(blocks, i, -1); $event.stopPropagation()" [disabled]="first" title="Up" aria-label="Move up" data-act="up"><mat-icon>arrow_upward</mat-icon></button>
                <button type="button" (click)="ed.move(blocks, i, 1); $event.stopPropagation()" [disabled]="last" title="Down" aria-label="Move down" data-act="down"><mat-icon>arrow_downward</mat-icon></button>
                @if (!ed.arranging) { <button type="button" (click)="ed.duplicate(blocks, i); $event.stopPropagation()" title="Copy" aria-label="Copy" data-act="copy"><mat-icon>content_copy</mat-icon></button> }
                <button type="button" (click)="ed.remove(blocks, i); $event.stopPropagation()" title="Remove" aria-label="Remove" data-act="remove"><mat-icon>close</mat-icon></button>
              </span>
            }
          </div>
          <div class="bl__ghost" *cdkDragPlaceholder></div>
          @if (b.type === 'repeat' || b.type === 'box') {
            <div class="bl__inner"><app-block-list [blocks]="b.blocks" [listId]="listId + '~' + b.id" [depth]="depth + 1" [readOnly]="readOnly"></app-block-list></div>
          }
          @if (b.type === 'columns') {
            <div class="bl__inner">
              @for (c of b.columns; track $index; let ci = $index) {
                <div class="bl__col">Column {{ ci + 1 }}</div>
                <app-block-list [blocks]="c.blocks" [listId]="listId + '~' + b.id + '~c' + ci" [depth]="depth + 1" [readOnly]="readOnly"></app-block-list>
              }
            </div>
          }
        </div>
      } @empty { <div class="bl__drop">{{ readOnly ? 'Nothing here' : 'Drag blocks here' }}</div> }
    </div>`,
  styles: [`
    .bl { min-height: 30px; display: grid; gap: 2px; }
    .bl--empty { border: 1px dashed var(--dd-line); border-radius: var(--dd-radius-sm); }
    .bl__drop { font-size: 0.8rem; color: var(--dd-ink-2); padding: 6px 8px; }
    .bl__item { background: transparent; }
    .bl__row { display: flex; align-items: center; gap: 4px; min-width: 0; padding: 3px 4px; border-radius: var(--dd-radius-sm); cursor: pointer; border: 1px solid transparent; }
    .bl__row:hover { background: var(--dd-raised); }
    .bl__row.is-on { border-color: var(--dd-primary); background: var(--dd-raised); }
    .bl__grip { cursor: grab; color: var(--dd-ink-2); font-size: 18px; width: 18px; height: 18px; }
    .bl__icon { font-size: 18px; width: 18px; height: 18px; color: var(--dd-primary); }
    .bl__when { font-size: 15px; width: 15px; height: 15px; color: var(--dd-ink-2); }
    .bl__label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.86rem; }
    .bl__acts { display: none; gap: 0; }
    .bl__row:hover .bl__acts, .bl__row.is-on .bl__acts { display: inline-flex; }
    .bl__acts button { border: 0; background: transparent; color: var(--dd-ink-2); width: 24px; height: 24px; border-radius: 4px; cursor: pointer; padding: 0;
      display: inline-flex; align-items: center; justify-content: center; }
    .bl__acts button:hover:not([disabled]) { background: var(--dd-surface); color: var(--dd-ink); }
    .bl__acts button[disabled] { opacity: .35; cursor: default; }
    .bl__acts mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .bl__inner { margin: 2px 0 4px 16px; padding-left: 8px; border-left: 2px solid var(--dd-line); display: grid; gap: 2px; }
    .bl__col { font-size: 0.72rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); margin-top: 2px; }
    .bl__ghost { height: 28px; border: 2px dashed var(--dd-primary); border-radius: var(--dd-radius-sm); background: var(--dd-raised); }
    .cdk-drag-preview { box-shadow: 0 6px 18px rgba(0,0,0,.25); background: var(--dd-surface); border-radius: var(--dd-radius-sm); }
    .cdk-drag-animating, .bl.cdk-drop-list-dragging .bl__item:not(.cdk-drag-placeholder) { transition: transform 180ms cubic-bezier(0, 0, .2, 1); }
  `],
})
export class BlockListComponent implements OnInit, OnDestroy {
  @Input() blocks: any[] = [];
  @Input() listId = 'body';
  @Input() depth = 0;
  @Input() readOnly = false;
  enter: any;

  constructor(public ed: EditorService) { }

  ngOnInit(): void {
    this.enter = this.readOnly ? this.ed.noEnter : this.ed.canEnter(this.listId);
    // after this check: the lists' connections are bound in the lists already drawn
    Promise.resolve().then(() => this.ed.register(this.listId, this.depth));
  }
  ngOnDestroy(): void { const id = this.listId; Promise.resolve().then(() => this.ed.unregister(id)); }
}
