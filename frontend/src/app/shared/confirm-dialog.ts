/**
 * "Are you sure?" dialogs: `confirm.open(message, { trueButtonTitle, falseButtonTitle, title })`, then
 * `.afterClosed()` gives true (confirmed) or false/undefined. (In place of @webacad/material-confirm-dialog, which was
 * never published for Ivy; the same calls.)
 */
import { Component, Inject, Injectable, ChangeDetectionStrategy } from '@angular/core';

import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule,
  MatDialogRef } from '@angular/material/dialog';

export interface ConfirmOptions { title?: string; trueButtonTitle?: string; falseButtonTitle?: string; }

@Component({
    selector: 'app-confirm-dialog',
    imports: [MatDialogModule, MatButtonModule],
    template: `
    @if (data.title) {
      <h2 mat-dialog-title>{{ data.title }}</h2>
    }
    <mat-dialog-content><p class="confirm-message">{{ data.message }}</p></mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" [mat-dialog-close]="false">{{ data.falseButtonTitle || 'Cancel' }}</button>
      <button mat-flat-button color="primary" type="button" [mat-dialog-close]="true" cdkFocusInitial>{{ data.trueButtonTitle || 'OK' }}</button>
    </mat-dialog-actions>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`.confirm-message { margin: 0; white-space: pre-line; line-height: 1.5; }`]
})
export class ConfirmDialogComponent {
  constructor(@Inject(MAT_DIALOG_DATA) public data: ConfirmOptions & { message: string }) { }
}

@Injectable({ providedIn: 'root' })
export class ConfirmDialog {
  constructor(private dialog: MatDialog) { }

  open(message: string, options: ConfirmOptions = {}): MatDialogRef<ConfirmDialogComponent, boolean> {
    return this.dialog.open(ConfirmDialogComponent, { data: { ...options, message }, width: '440px', maxWidth: '92vw', autoFocus: false });
  }
}
