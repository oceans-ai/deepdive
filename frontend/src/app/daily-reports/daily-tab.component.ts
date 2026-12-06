import { Component, ChangeDetectionStrategy, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { distinctUntilChanged, map, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { MatDialog } from '@angular/material/dialog';
import { BackendService } from '../services/backend.service';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { EmailTemplateComponent } from './email-template/email-template.component';

/**
 * The inspection's Daily reports tab (the reports plan, R6b: functions/src/api/daily-html.ts). Daily reports are made
 * with the report engine's daily templates: the list, the template in use, a new report (opened on its page).
 */
@Component({
  selector: 'app-daily-tab',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (!view) { <p class="hint dt__wait">Loading…</p> }
    @else {
      <div class="ws-body dt">
        <div class="dt__head">
          <div><h2>Daily reports</h2>
            <p class="hint">What the team did each day: the work, crew and hours, safety, weather and planning, and where the day's findings are.
              Each report goes to its reviewer, then its approver; approved, it is fixed and issued as a PDF.</p></div>
          @if (view.mayWrite) {
            <button mat-flat-button color="primary" (click)="create()" [disabled]="busy" data-act="new-daily"><mat-icon>add</mat-icon> New daily report</button>
          }
        </div>
        <app-inspection-template [projectId]="projectId" kind="daily" [readOnly]="!view.mayWrite"></app-inspection-template>
        <div class="dt__card">
          <table class="dt__table" data-part="daily-list">
            <thead><tr><th>No</th><th>Day</th><th>Status</th><th>Reviewer</th><th>Approver</th><th></th></tr></thead>
            <tbody>
              @for (r of view.reports; track r.id) {
                <tr [attr.data-daily]="r.number">
                  <td><a [routerLink]="['/dashboard/daily-reports', projectId, r.id]">{{ r.number }}</a></td>
                  <td>{{ r.date | date:'EEE d MMM y' }}</td>
                  <td><span class="dd-status {{ chip(r.stage) }}" [title]="r.returned && r.stage === 'draft' ? 'Sent back: ' + r.returned.comment : ''">{{ r.status }}</span></td>
                  <td>{{ name(r.reviewer) }}</td>
                  <td>{{ name(r.approver) }}</td>
                  <td class="dt__acts">
                    <a mat-button [routerLink]="['/dashboard/daily-reports', projectId, r.id]" data-act="open-daily">{{ r.may.edit ? 'Open' : r.may.review || r.may.approve ? 'Review' : 'View' }}</a>
                    @if (r.pdf) { <button mat-icon-button (click)="pdf(r)" title="The approved PDF" aria-label="Download the PDF"><mat-icon>picture_as_pdf</mat-icon></button> }
                    @if (r.may.email) { <button mat-icon-button (click)="send(r)" title="Send it to people" aria-label="Send it"><mat-icon>forward_to_inbox</mat-icon></button> }
                    @if (r.may.remove) { <button mat-icon-button (click)="remove(r)" title="Delete this draft" aria-label="Delete"><mat-icon>delete_outline</mat-icon></button> }
                  </td>
                </tr>
              } @empty { <tr><td colspan="6" class="hint">No daily reports yet.</td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    }`,
  styles: [`
    .dt { display: grid; gap: 8px; align-content: start; }
    .dt__wait { padding: 16px; }
    .dt__head { display: flex; gap: 16px; align-items: flex-start; justify-content: space-between; padding: 8px 16px 0; }
    .dt__head h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .dt__card { margin: 0 16px 16px; background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: var(--dd-radius); overflow-x: auto; }
    .dt__table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    .dt__table th { text-align: left; font-size: 0.76rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); padding: 8px 10px; border-bottom: 1px solid var(--dd-line); }
    .dt__table td { padding: 6px 10px; border-bottom: 1px solid var(--dd-line); }
    .dt__acts { text-align: right; white-space: nowrap; }
    .hint { color: var(--dd-ink-2); font-size: 0.85rem; margin: 0; }
  `],
})
export class DailyTabComponent implements OnInit, OnDestroy {
  projectId = '';
  view: any = null;
  busy = false;
  private people = new Map<string, string>();
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, private route: ActivatedRoute, private router: Router, private toastr: ToastrService,
              private confirm: ConfirmDialog, private dialog: MatDialog) { }

  private get api() { return this.backend.platformApi.dailyHtml; }

  ngOnInit(): void {
    this.route.parent!.paramMap.pipe(map(p => p.get('projectId') || ''), distinctUntilChanged(), takeUntil(this.destroy$)).subscribe(id => {
      this.projectId = id; this.view = null; this.load();
    });
  }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  load(): void {
    const id = this.projectId;
    if (!id) { return; }
    this.api.overview(id).then(v => {
      if (id !== this.projectId) { return; }
      this.view = v;
      Object.entries(v.people || {}).forEach(([u, n]) => this.people.set(u, String(n)));
    }).catch(e => this.toastr.error('', e.message));
  }

  name(uid: string): string { return uid ? this.people.get(uid) || '…' : '–'; }
  chip(stage: string): string { return stage === 'approved' ? 'dd-status--ok' : stage === 'draft' ? '' : 'dd-status--watch'; }

  create(): void {
    this.busy = true;
    this.api.create(this.projectId, { copyCrew: true }).then(r => this.router.navigate(['/dashboard/daily-reports', this.projectId, r.id]))
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
  pdf(r: any): void {
    this.backend.fileUrl(r.pdf).then(url => window.open(url, '_blank')).catch(e => this.toastr.error('', e.message));
  }
  send(r: any): void {
    this.dialog.open(EmailTemplateComponent, { panelClass: 'no-border-radius-dialog', width: '50%', data: { reportId: r.id, projectId: this.projectId } });
  }
  remove(r: any): void {
    this.confirm.open(`Delete the draft daily report No ${r.number}?`, { title: 'Delete', trueButtonTitle: 'Delete' }).afterClosed().subscribe(ok => {
      if (!ok) { return; }
      this.api.remove(this.projectId, r.id).then(() => { this.toastr.success('', 'Deleted'); this.load(); }).catch(e => this.toastr.error('', e.message));
    });
  }
}
