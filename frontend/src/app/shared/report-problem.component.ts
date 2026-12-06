import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Inject, Injectable } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { BackendService } from '../services/backend.service';
import { LoggedError, recentErrors } from '../services/error-log';

/** Opens Report a problem (the help menu, an error's message). */
@Injectable({ providedIn: 'root' })
export class ReportProblemService {
  constructor(private dialog: MatDialog) { }
  open(about: string | null = null): void {
    this.dialog.open(ReportProblemComponent, { width: '560px', maxWidth: '95vw', data: { about }, autoFocus: 'textarea' });
  }
}

/**
 * Report a problem (functions/src/api/problems.ts; decided 2026-11-30): what went wrong in the person's words, with the
 * screen, the time and the last errors the app saw (services/error-log.ts), which they can see and leave out. It goes
 * to their support contact by email and is kept for the installation's operators.
 */
@Component({
  selector: 'app-report-problem',
  imports: [FormsModule, MatButtonModule, MatCheckboxModule, MatDialogModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Report a problem</h2>
    <mat-dialog-content>
      @if (!sent) {
        <p class="rp__muted" data-part="problem-where">Say what you were doing and what went wrong.
          @if (to?.email) { It goes by email to <b>{{ to.name || to.email }}</b> ({{ to.email }}), who can reply to you, and is kept for this installation's operators. }
          @else { It is kept for this installation's operators, who can reply to you. }
          Your name and email go with it.</p>
        <textarea class="rp__what" rows="6" [(ngModel)]="what" placeholder="What happened, and what did you expect?" data-field="problem-what" aria-label="What went wrong"></textarea>
        <mat-checkbox [(ngModel)]="withDetails" data-field="problem-details">Include what the app saw: this screen, the time, your browser and the last errors</mat-checkbox>
        @if (withDetails) {
          <div class="rp__details" data-part="problem-details">
            <div class="rp__muted">Sent with it, to help find the fault:</div>
            <div><b>Screen:</b> {{ page }}</div>
            @for (e of errors; track $index) { <div class="rp__err">{{ e.at.slice(11, 19) }} {{ e.method || '' }} {{ e.path || '' }} {{ e.status || '' }}: {{ e.message }}</div> }
            @if (!errors.length) { <div class="rp__muted">No errors seen.</div> }
          </div>
        }
        @if (error) { <p class="rp__bad" role="alert">{{ error }}</p> }
      } @else {
        <p data-part="problem-sent">{{ sent.sentTo ? 'Sent to ' + sent.sentTo + '.' : 'Kept for this installation\\'s operators (there is no support contact yet).' }}
          They'll reply by email. Your report: <code>{{ sent.id }}</code></p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (!sent) {
        <button mat-button mat-dialog-close>Cancel</button>
        <button mat-flat-button color="primary" (click)="send()" [disabled]="busy || !what.trim()" data-act="problem-send">Send</button>
      } @else {
        <button mat-flat-button color="primary" mat-dialog-close data-act="problem-close">Close</button>
      }
    </mat-dialog-actions>
  `,
  styles: [`
    .rp__muted { color: var(--dd-ink-2); font-size: 0.88rem; }
    .rp__what { width: 100%; box-sizing: border-box; font: inherit; padding: 8px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm);
                background: var(--dd-surface); color: var(--dd-ink); margin-bottom: 6px; }
    .rp__details { font-size: 0.8rem; background: var(--dd-raised); border-radius: var(--dd-radius-sm); padding: 6px 8px; margin-top: 4px; max-height: 160px; overflow: auto; }
    .rp__err { font-family: var(--dd-font-mono); overflow-wrap: anywhere; }
    .rp__bad { color: var(--dd-critical); }
  `],
})
export class ReportProblemComponent {
  what = '';
  withDetails = true;
  busy = false;
  error = '';
  sent: { id: string, sentTo: string | null } | null = null;
  readonly page = window.location.pathname + window.location.hash;
  readonly errors: LoggedError[] = recentErrors();

  /** Where it goes (security review G11): the support contact, said before sending. */
  to: { email: string | null, name: string | null } | null = null;

  constructor(private backend: BackendService, private cd: ChangeDetectorRef, @Inject(MAT_DIALOG_DATA) data: { about?: string | null }) {
    this.backend.platformApi.account.support(this.backend.ORG_SETTINGS?.id || null).then(r => { this.to = r; this.cd.markForCheck(); }).catch(() => null);
    const about = data?.about;
    if (about) { this.what = `This went wrong: "${about}"\n\nWhat I was doing: `; }
  }

  send(): void {
    this.busy = true; this.error = '';
    this.backend.platformApi.account.reportProblem({
      what: this.what.trim(), orgId: this.backend.ORG_SETTINGS?.id || null,
      ...(this.withDetails ? { page: this.page, errors: this.errors, userAgent: navigator.userAgent } : {}),
    }).then(r => this.sent = r).catch(e => this.error = e.message).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
}
