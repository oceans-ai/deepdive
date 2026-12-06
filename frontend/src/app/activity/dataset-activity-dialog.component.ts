import { Component, Inject, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { ActivityTarget } from './activity.service';

/** A data set's comments and history (from its menu in the review workspace). */
@Component({
    selector: 'app-dataset-activity-dialog',
    template: `
    <div class="dlg">
      <div class="dlg__head"><h2>{{ data.target.label }}</h2><button mat-icon-button (click)="ref.close()" aria-label="Close"><mat-icon>close</mat-icon></button></div>
      <h3>Comments</h3>
      <app-comments [project]="data.project" [projectId]="data.projectId" [target]="data.target"></app-comments>
      <h3>History</h3>
      <app-history [projectId]="data.projectId" [targetId]="data.target.id"></app-history>
    </div>`,
    styles: [`
    .dlg { padding: 4px 8px 12px; font-family: var(--dd-font); max-height: 80vh; overflow: auto; }
    .dlg__head { display: flex; align-items: center; justify-content: space-between; } .dlg__head h2 { font-size: 1rem; font-weight: 600; margin: 0; }
    h3 { font-size: 0.74rem; font-weight: 600; text-transform: uppercase; color: var(--dd-ink-2); margin: 14px 0 4px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class DataSetActivityDialogComponent {
  constructor(public ref: MatDialogRef<DataSetActivityDialogComponent>,
              @Inject(MAT_DIALOG_DATA) public data: { project: any, projectId: string, target: ActivityTarget }) { }
}
