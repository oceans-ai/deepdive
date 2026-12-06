import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Inject, ViewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';

export interface Box { x: number; y: number; w: number; h: number; }

/**
 * Blurring the people in a photo (security review G8; functions/src/api/photos.ts): drag a box over each person,
 * then Blur. Every copy of the file is blurred there (its EXIF kept); a photo marked as showing people is held back
 * from clients and reports until it is. Can't be undone.
 */
@Component({
  selector: 'app-blur-dialog',
  imports: [MatDialogModule, MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Blur people</h2>
    <mat-dialog-content>
      <p class="bd__help">Drag a box over each person (faces, and anything else that shows who they are). Every copy of the photo is blurred there; it can't be undone.</p>
      <div class="bd__img" #frame (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up()" data-part="blur-frame">
        <img [src]="data.src" alt="The photo" draggable="false" (load)="cdr.markForCheck()">
        @for (b of boxes; track $index) {
          <div class="bd__box" [style.left.%]="b.x * 100" [style.top.%]="b.y * 100" [style.width.%]="b.w * 100" [style.height.%]="b.h * 100" data-part="blur-box">
            <button type="button" (pointerdown)="$event.stopPropagation()" (click)="boxes.splice($index, 1)" aria-label="Remove this box">×</button>
          </div>
        }
        @if (draft) { <div class="bd__box bd__draft" [style.left.%]="draft.x * 100" [style.top.%]="draft.y * 100" [style.width.%]="draft.w * 100" [style.height.%]="draft.h * 100"></div> }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" [disabled]="!boxes.length" (click)="ref.close(boxes)" data-act="blur-apply">Blur {{ boxes.length }} box{{ boxes.length === 1 ? '' : 'es' }}</button>
    </mat-dialog-actions>`,
  styles: [`
    .bd__help { color: var(--dd-ink-2); font-size: .88rem; margin-top: 0; }
    .bd__img { position: relative; display: inline-block; max-width: 100%; cursor: crosshair; user-select: none; touch-action: none; }
    .bd__img img { display: block; max-width: 100%; max-height: 65vh; }
    .bd__box { position: absolute; border: 2px solid var(--dd-critical, #C62828); background: rgba(198, 40, 40, .18); }
    .bd__box button { position: absolute; top: -10px; right: -10px; width: 20px; height: 20px; border-radius: 50%; border: 0; background: var(--dd-critical, #C62828); color: #fff; cursor: pointer; line-height: 18px; padding: 0; }
    .bd__draft { border-style: dashed; }
  `],
})
export class BlurDialogComponent {
  @ViewChild('frame', { static: true }) frame!: ElementRef<HTMLElement>;
  boxes: Box[] = [];
  draft: Box | null = null;
  private start: { x: number, y: number } | null = null;
  constructor(public ref: MatDialogRef<BlurDialogComponent, Box[]>, @Inject(MAT_DIALOG_DATA) public data: { src: string }, public cdr: ChangeDetectorRef) { }
  private at(e: PointerEvent) {
    const r = this.frame.nativeElement.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  }
  down(e: PointerEvent) { this.start = this.at(e); this.draft = { ...this.start, w: 0, h: 0 }; (e.target as Element).setPointerCapture?.(e.pointerId); }
  move(e: PointerEvent) {
    if (!this.start) { return; }
    const p = this.at(e);
    this.draft = { x: Math.min(p.x, this.start.x), y: Math.min(p.y, this.start.y), w: Math.abs(p.x - this.start.x), h: Math.abs(p.y - this.start.y) };
  }
  up() {
    if (this.draft && this.draft.w > 0.01 && this.draft.h > 0.01) { this.boxes.push(this.draft); }
    this.start = null; this.draft = null;
  }
}
