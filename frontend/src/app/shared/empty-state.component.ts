import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { HelpService } from '../help/help.service';

/**
 * What a screen shows while it is still empty (a new platform, a new asset): what will be here, the next step (the
 * buttons given inside it) and "How this works", the screen's help in the help panel (help/articles/<help>.md). One
 * component everywhere, so every empty screen says the same kind of thing the same way.
 *
 *   <app-empty-state icon="assignment" title="No inspections yet" help="inspection-new"
 *                    text="Create an inspection, then upload its photos.">
 *     <button mat-flat-button color="primary" (click)="…">New inspection</button>
 *   </app-empty-state>
 */
@Component({
  selector: 'app-empty-state',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="es" [class.compact]="compact" data-part="empty-state">
      @if (icon) { <mat-icon class="es__icon">{{ icon }}</mat-icon> }
      <div class="es__body">
        <h2 class="es__title">{{ title }}</h2>
        @if (text) { <p class="es__text">{{ text }}</p> }
        <div class="es__acts"><ng-content></ng-content>
          @if (help) { <button type="button" class="es__help" (click)="helpService.open(help)" data-act="empty-help"><mat-icon>help_outline</mat-icon> How this works</button> }
        </div>
      </div>
    </div>
  `,
  styles: [`
    .es { display: flex; gap: 16px; align-items: flex-start; padding: 22px 24px; margin: 12px 0; border: 1px dashed var(--dd-line, #ccc); border-radius: 10px;
          background: var(--dd-surface, #fff); }
    .es.compact { padding: 12px 14px; gap: 10px; }
    .es__icon { font-size: 36px; width: 36px; height: 36px; color: var(--dd-primary, #6d4cc2); opacity: .8; flex: none; }
    .es.compact .es__icon { font-size: 24px; width: 24px; height: 24px; }
    .es__title { margin: 0 0 4px; font-size: 1.05rem; } .es.compact .es__title { font-size: 0.95rem; }
    .es__text { margin: 0 0 10px; color: var(--dd-ink-2); max-width: 720px; font-size: 0.9rem; }
    .es__acts { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .es__help { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; color: var(--dd-primary); cursor: pointer; font: inherit; font-size: 0.86rem; }
    .es__help mat-icon { font-size: 18px; width: 18px; height: 18px; }
  `],
})
export class EmptyStateComponent {
  @Input() icon = '';
  @Input() title = '';
  @Input() text = '';
  /** The help article for this screen (its id). */
  @Input() help = '';
  @Input() compact = false;
  constructor(public helpService: HelpService) { }
}
