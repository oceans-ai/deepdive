import { Component, Inject, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

export interface UploadSort {
  groups: { label: string, count: number, into: string }[];   // the data sets the upload goes into, one per camera
  zoom: number;                                               // of the visual ones, zoom images
}

/** Before an upload with images from more than one camera: where each camera's images go. Closes with {} or nothing
 *  (cancelled). */
@Component({
    selector: 'app-upload-sort-dialog',
    template: `
    <h2 mat-dialog-title>Sorted by camera</h2>
    <mat-dialog-content>
      <p>The images are put into a data set per camera; each thermal image is paired with the visual image taken with it.</p>
      <ul>
        @for (g of d.groups; track g) {
          <li><b>{{ g.count }}</b> {{ g.label }}@if (g.label === 'visual' && d.zoom) {
          ({{ d.zoom }} of them zoom)
        } → “{{ g.into }}”</li>
      }
    </ul>
    @if (d.zoom) {
      <p class="muted">Zoom images are close looks at one spot: each is shown from the wide image of its capture, and isn't placed on the plant layout.</p>
    }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button (click)="ref.close(null)">Cancel</button>
      <button mat-flat-button color="primary" (click)="ref.close({})" cdkFocusInitial>Upload {{ total }} {{ total === 1 ? 'file' : 'files' }}</button>
    </mat-dialog-actions>`,
    styles: [`ul { padding-left: 18px; margin: 4px 0 10px; } li { margin: 2px 0; }
            .muted { color: var(--dd-ink-2); font-size: 0.85rem; margin-top: 4px; }`],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class UploadSortDialogComponent {
  constructor(public ref: MatDialogRef<UploadSortDialogComponent>, @Inject(MAT_DIALOG_DATA) public d: UploadSort) { }
  get total(): number { return this.d.groups.reduce((n, g) => n + g.count, 0); }
}
