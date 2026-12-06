import { Component, Inject, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
@Component({
    selector: 'app-log-file',
    templateUrl: './log-file.component.html',
    styleUrls: ['./log-file.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class LogFileComponent implements OnInit {

  constructor(@Inject(MAT_DIALOG_DATA) public data: any,
  public dialogRef: MatDialogRef<LogFileComponent>) { }

  ngOnInit(): void {
    this.dialogRef.updatePosition({ right: '0' });
  }

}
