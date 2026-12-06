/**
 * A button that shows a spinner while its work runs: `<mat-spinner-button [options]="opts" (btnClick)="save()">`,
 * with `opts.active = true` while busy. (In place of mat-progress-buttons, which stopped at Angular 11; the same
 * options and events.)
 */
import { Component, EventEmitter, Input, Output, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ThemePalette } from '@angular/material/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

export interface MatProgressButtonIcon { color?: ThemePalette; fontIcon?: string; fontSet?: string; inline?: boolean; svgIcon?: string; customClass?: string; }

export interface MatProgressButtonOptions {
  active: boolean;
  text: string;
  spinnerText?: string;
  buttonColor?: ThemePalette;
  spinnerColor?: ThemePalette;
  barColor?: ThemePalette;
  raised?: boolean;
  stroked?: boolean;
  flat?: boolean;
  fab?: boolean;
  spinnerSize?: number;
  mode?: 'determinate' | 'indeterminate';
  value?: number;
  fullWidth?: boolean;
  disabled?: boolean;
  icon?: MatProgressButtonIcon;
  type?: string;
  customClass?: string;
  buttonIcon?: MatProgressButtonIcon;
}

@Component({
    selector: 'mat-spinner-button',
    imports: [CommonModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule],
    template: `
    <ng-template #inner>
      <span class="psb__inner">
        @if (o.active) {
          <mat-spinner class="psb__spinner" [diameter]="o.spinnerSize || 18" [color]="o.spinnerColor"
          [mode]="o.mode || 'indeterminate'" [value]="o.value"></mat-spinner>
        }
        @if (o.buttonIcon && !o.active) {
          <mat-icon [color]="o.buttonIcon.color" [inline]="o.buttonIcon.inline"
          [class]="o.buttonIcon.customClass || ''">{{ o.buttonIcon.fontIcon }}</mat-icon>
        }
        @if (label) {
          <span>{{ label }}</span>
        }
      </span>
    </ng-template>
    @switch (variant) {
      @case ('icon') {
        <button mat-icon-button [type]="o.type || 'button'" [color]="o.buttonColor" [class]="extraClass"
          [disabled]="busyOrOff" (click)="click($event)"><ng-container *ngTemplateOutlet="inner"></ng-container></button>
        }
        @case ('raised') {
          <button mat-raised-button [type]="o.type || 'button'" [color]="o.buttonColor" [class]="extraClass"
            [class.psb--full]="o.fullWidth" [disabled]="busyOrOff" (click)="click($event)"><ng-container *ngTemplateOutlet="inner"></ng-container></button>
          }
          @case ('stroked') {
            <button mat-stroked-button [type]="o.type || 'button'" [color]="o.buttonColor" [class]="extraClass"
              [class.psb--full]="o.fullWidth" [disabled]="busyOrOff" (click)="click($event)"><ng-container *ngTemplateOutlet="inner"></ng-container></button>
            }
            @case ('flat') {
              <button mat-flat-button [type]="o.type || 'button'" [color]="o.buttonColor" [class]="extraClass"
                [class.psb--full]="o.fullWidth" [disabled]="busyOrOff" (click)="click($event)"><ng-container *ngTemplateOutlet="inner"></ng-container></button>
              }
              @default {
                <button mat-button [type]="o.type || 'button'" [color]="o.buttonColor" [class]="extraClass"
                  [class.psb--full]="o.fullWidth" [disabled]="busyOrOff" (click)="click($event)"><ng-container *ngTemplateOutlet="inner"></ng-container></button>
                }
              }
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    :host { display: inline-block; }
    .psb--full { width: 100%; }
    .psb__inner { display: inline-flex; align-items: center; gap: 6px; }
    .psb__spinner { display: inline-block; }
  `]
})
export class ProgressButtonComponent {
  @Input() options: MatProgressButtonOptions = { active: false, text: '' };
  @Input() disabled = false;
  @Output() btnClick = new EventEmitter<MouseEvent>();
  get o(): MatProgressButtonOptions { return this.options || { active: false, text: '' }; }
  /** which Material button: an icon button (customClass 'mat-icon-button', as the old options asked for one), raised, ... */
  get variant(): string {
    const o = this.o;
    if (/\bmat-icon-button\b/.test(o.customClass || '')) { return 'icon'; }
    return o.raised ? 'raised' : o.stroked ? 'stroked' : o.flat ? 'flat' : 'basic';
  }
  get extraClass(): string { return (this.o.customClass || '').replace(/\bmat-icon-button\b/, '').trim(); }
  get label(): string { const o = this.o; return o.active ? (o.spinnerText || o.text) : o.text; }
  get busyOrOff(): boolean { return !!(this.o.active || this.o.disabled || this.disabled); }
  click(e: MouseEvent): void { if (!this.o.active) { this.btnClick.emit(e); } }
}
