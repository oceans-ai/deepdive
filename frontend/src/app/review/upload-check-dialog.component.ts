import { Component, Inject, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

export interface UploadCheck {
  total: number;                                   // files chosen
  repeats: number;                                 // the same file chosen more than once (sent once)
  here: { dataSet: string, count: number }[];      // already in this inspection, by data set
  elsewhere: { inspection: string, count: number }[];   // in another inspection of the asset
  fresh: number;                                   // not in this inspection
}

/** Before an upload: which of the chosen files are in the inspection already. Closes with 'new', 'all' or nothing. */
@Component({
    selector: 'app-upload-check-dialog',
    template: `
    <h2 mat-dialog-title>Some of these files are here already</h2>
    <mat-dialog-content>
      <p>{{ d.total }} {{ d.total === 1 ? 'file' : 'files' }} chosen:</p>
      <ul>
        @for (h of d.here; track h) {
          <li><b>{{ h.count }}</b> already in this inspection, in “{{ h.dataSet }}”</li>
        }
        @if (d.repeats) {
          <li><b>{{ d.repeats }}</b> chosen twice (sent once)</li>
        }
        <li><b>{{ d.fresh }}</b> new to this inspection</li>
      </ul>
      @if (d.elsewhere.length) {
        <p class="muted">Also in other inspections of this asset:
          @for (e of d.elsewhere; track e; let last = $last) {
            <span>{{ e.count }} in “{{ e.inspection }}”{{ last ? '' : ', ' }}</span>
          }. They are uploaded here too.</p>
        } @else {
          <ng-template [ngTemplateOutlet]="where.length"></ng-template>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button (click)="ref.close(null)">Cancel</button>
        @if (hereCount) {
          <button mat-stroked-button (click)="ref.close('all')" title="Add copies of the files already here">Upload all anyway</button>
        }
        <button mat-flat-button color="primary" [disabled]="!d.fresh" (click)="ref.close('new')" cdkFocusInitial>
        {{ d.fresh ? 'Upload the ' + d.fresh + ' new' : 'Nothing new' }}</button>
      </mat-dialog-actions>`,
    styles: [`ul { padding-left: 18px; margin: 4px 0 8px; } li { margin: 2px 0; } .muted { color: var(--dd-ink-2); font-size: 0.85rem; }`],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class UploadCheckDialogComponent {
  constructor(public ref: MatDialogRef<UploadCheckDialogComponent>, @Inject(MAT_DIALOG_DATA) public d: UploadCheck) { }
  get hereCount(): number { return this.d.here.reduce((n, h) => n + h.count, 0); }
}
