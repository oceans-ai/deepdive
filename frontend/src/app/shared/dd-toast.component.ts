import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HelpService } from '../help/help.service';
import { helpForMessage } from '../services/error-log';
import { ReportProblemService } from './report-problem.component';
import { Toast } from 'ngx-toastr';

/** What a pop-up can carry besides its title and message (the `payload` of ToastrService's options). */
export interface ToastPayload {
  /** Buttons on the card ("Open", "Try again"): each fires the toast's onAction with its id, then closes it. */
  actions?: { id: string, label: string }[];
  /** Lines under the message (a group of finished tasks). */
  list?: string[];
}

/**
 * Every pop-up message in the platform's own look (the pop-ups prototype, 2026-11-13): a card on the surface colour with
 * a thin status strip and icon, title and message in ink, a close button, actions on the card, and a faint line that
 * shows its time running out (paused while the pointer is over it). Timing, tapping and closing are ngx-toastr's own
 * (Toast); set as its toastComponent in app.module.ts, so every ToastrService call uses it. The container and card
 * styles are global: styles/objects/_toasts.scss.
 */
@Component({
  selector: '[toast-component]',
  template: `
    @let o = options();
    <span class="dd-toast__strip" aria-hidden="true"></span>
    <span class="dd-toast__icon" aria-hidden="true">
      @switch (tone()) {
        @case ('ok') { <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.6 2.6L16 9.7"/></svg> }
        @case ('critical') { <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.4v.1"/></svg> }
        @case ('watch') { <svg viewBox="0 0 24 24"><path d="M12 3.5 21.5 20h-19z"/><path d="M12 9.5v4.5M12 17v.1"/></svg> }
        @default { <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/></svg> }
      }
    </span>
    <div class="dd-toast__body">
      @if (title()) {
        <div [class]="o.titleClass" [attr.aria-label]="title()">{{ title() }}@if (duplicatesCount) { <span class="dd-toast__count">×{{ duplicatesCount + 1 }}</span> }</div>
      }
      @if (message()) {
        @if (o.enableHtml) {
          <div [attr.role]="tone() === 'critical' ? 'alert' : 'status'" [class]="o.messageClass" [innerHTML]="message()"></div>
        } @else {
          <div [attr.role]="tone() === 'critical' ? 'alert' : 'status'" [class]="o.messageClass">{{ message() }}</div>
        }
      }
      @if (payload()?.list?.length) {
        <ul class="dd-toast__list">
          @for (l of payload().list; track $index) { <li>{{ l }}</li> }
        </ul>
      }
      @if (tone() === 'critical') {
        <!-- an error: its help (the article the API named, else this screen's) and Report a problem (step 5) -->
        <div class="dd-toast__help">
          <button type="button" (click)="openHelp($event)" data-act="error-help">Help</button>
          <button type="button" (click)="report($event)" data-act="error-report">Report a problem</button>
        </div>
      }
      @if (payload()?.actions?.length) {
        <div class="dd-toast__actions">
          @for (a of payload().actions; track a.id) {
            <button type="button" (click)="act(a.id, $event)">{{ a.label }}</button>
          }
        </div>
      }
    </div>
    <button type="button" class="toast-close-button" aria-label="Close" (click)="close($event)">×</button>
    @if (o.progressBar && o.timeOut) {
      <span class="dd-toast__life" aria-hidden="true" [style.transform]="'scaleX(' + width() / 100 + ')'"></span>
    }
  `,
  host: { 'animate.enter': 'dd-toast-in' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
})
export class DdToastComponent extends Toast<ToastPayload> {
  /** The status the card shows, from the kind of message. */
  tone(): 'ok' | 'critical' | 'watch' | 'info' {
    const t = this.toastPackage.toastType;
    return t.includes('success') ? 'ok' : t.includes('error') ? 'critical' : t.includes('warning') ? 'watch' : 'info';
  }

  payload(): ToastPayload | undefined { return this.options().payload; }

  private readonly help = inject(HelpService);
  private readonly problems = inject(ReportProblemService);
  private text(): string { return [this.title(), this.message()].filter(Boolean).map(String).join(': '); }
  openHelp(e: Event): void {
    e.stopPropagation();
    this.help.open(helpForMessage(String(this.message() || '')) || helpForMessage(String(this.title() || '')));
    this.remove();
  }
  report(e: Event): void {
    e.stopPropagation();
    this.problems.open(this.text());
    this.remove();
  }

  act(id: string, e: Event): void {
    e.stopPropagation();
    this.toastPackage.triggerAction(id);
    this.remove();
  }

  close(e: Event): void {
    e.stopPropagation();
    this.remove();
  }
}
