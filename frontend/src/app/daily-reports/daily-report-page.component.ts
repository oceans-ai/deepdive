import { Component, ChangeDetectionStrategy, OnDestroy, OnInit } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { debounceTime, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { MatDialog } from '@angular/material/dialog';
import { BackendService } from '../services/backend.service';
import { EmailTemplateComponent } from './email-template/email-template.component';

const SHORT: [string, string][] = [['projectName', 'Project'], ['projectLocation', 'Project location'], ['clientName', 'Client'],
  ['projectDescription', 'Project description'], ['workPermitNo', 'Work permit No'], ['workSite', 'Work site'], ['location', 'Location'],
  ['personnelName', 'Person in charge'], ['personnelCompany', 'Company'], ['position', 'Position']];

/**
 * A daily report (the reports plan, R6b: functions/src/api/daily-html.ts): its form beside the report as it will be
 * issued (drawn by the inspection's daily template), and its flow: the author sends it for review; the reviewer
 * marks it reviewed or sends it back; the approver approves it (fixed and issued as a PDF) or sends it back.
 * Changes are saved as they are made while it is a draft.
 */
@Component({
  selector: 'app-daily-report-page',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (r) {
      <div class="dp">
        <div class="dp__bar">
          <button mat-icon-button (click)="back()" aria-label="Back to the daily reports"><mat-icon>arrow_back</mat-icon></button>
          <b>Daily report No {{ r.number }}</b><span class="hint">{{ r.date | date:'EEE d MMM y' }}</span>
          <span class="dd-status {{ chip }}" data-part="daily-status">{{ r.status }}</span>
          <span class="hint" data-part="save-state">{{ saveState }}</span>
          <span class="dp__sp"></span>
          @if (may.submit) { <button mat-flat-button color="primary" (click)="step('submit')" [disabled]="busy" data-act="submit"><mat-icon>send</mat-icon> Send for review</button> }
          @if (may.review) { <button mat-flat-button color="primary" (click)="step('review')" [disabled]="busy" data-act="reviewed"><mat-icon>task_alt</mat-icon> Reviewed</button> }
          @if (may.approve) { <button mat-flat-button color="primary" (click)="step('approve')" [disabled]="busy" data-act="approve"><mat-icon>verified</mat-icon> Approve and issue</button> }
          @if (may.sendBack) { <button mat-stroked-button (click)="backOpen = !backOpen" [disabled]="busy" data-act="send-back"><mat-icon>undo</mat-icon> Send back</button> }
          @if (r.pdf) { <button mat-stroked-button (click)="openPdf()" data-act="final-pdf"><mat-icon>picture_as_pdf</mat-icon> PDF</button> }
          @if (may.email) { <button mat-stroked-button (click)="send()" data-act="send-to"><mat-icon>forward_to_inbox</mat-icon> Send to…</button> }
        </div>
        @if (backOpen) {
          <div class="dp__back" data-part="send-back">
            <textarea [(ngModel)]="backComment" rows="2" placeholder="What needs changing (the author sees this)" aria-label="What needs changing"></textarea>
            <button mat-flat-button color="warn" (click)="step('send-back', { comment: backComment })" [disabled]="busy || !backComment.trim()" data-act="confirm-send-back">Send back to the author</button>
          </div>
        }
        @if (r.returned && r.stage === 'draft') {
          <p class="dp__note" data-part="returned"><mat-icon>reply</mat-icon> Sent back by the {{ r.returned.as }} ({{ team[r.returned.by] || '' }}, {{ r.returned.at | date:'d MMM, HH:mm' }}): <i>{{ r.returned.comment }}</i></p>
        }
        @if (r.stage === 'approved' && r.verifyCode) {
          <p class="dp__note dp__note--ok"><mat-icon>verified</mat-icon> Approved and issued. Its code: <span class="mono">{{ r.verifyCode }}</span>; it doesn't change now.</p>
        }
        <div class="dp__cols">
          <section class="dp__form" aria-label="The daily report">
            <fieldset [disabled]="!may.edit">
            <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false">
              <mat-tab label="Day">
                <div class="dp__pane">
                  <div class="row2">
                    <label>Day<input type="date" [(ngModel)]="f.date" (ngModelChange)="changed()" [max]="today" data-field="date"></label>
                    <label>Revision<input [(ngModel)]="f.revision" (ngModelChange)="changed()" data-field="revision"></label>
                  </div>
                  @for (x of longDay; track x[0]) {
                    <label>{{ x[1] }}<textarea [(ngModel)]="f[x[0]]" (ngModelChange)="changed()" rows="3" [attr.data-field]="x[0]"></textarea></label>
                  }
                </div>
              </mat-tab>
              <mat-tab label="Work">
                <div class="dp__pane"><div class="row2">
                  @for (x of short; track x[0]) { <label>{{ x[1] }}<input [(ngModel)]="f[x[0]]" (ngModelChange)="changed()" [attr.data-field]="x[0]"></label> }
                </div></div>
              </mat-tab>
              <mat-tab label="Crew">
                <div class="dp__pane">
                  <h4>Crew <span class="hint">· {{ hours }} hours</span></h4>
                  @for (c of f.crew; track $index; let i = $index) {
                    <div class="rowl" data-part="crew-row">
                      <input [(ngModel)]="c.name" (ngModelChange)="changed()" placeholder="Name" aria-label="Name">
                      <input [(ngModel)]="c.company" (ngModelChange)="changed()" placeholder="Company" aria-label="Company">
                      <input [(ngModel)]="c.role" (ngModelChange)="changed()" placeholder="Role" aria-label="Role">
                      <input class="num" type="number" min="0" max="24" step="0.5" [(ngModel)]="c.hours" (ngModelChange)="changed()" placeholder="Hours" aria-label="Hours">
                      <button type="button" class="x" (click)="f.crew.splice(i, 1); changed()" aria-label="Remove"><mat-icon>close</mat-icon></button>
                    </div>
                  }
                  <button mat-button type="button" (click)="f.crew.push({ name: '', company: '', role: '', hours: null }); changed()" data-act="add-crew"><mat-icon>add</mat-icon> Add a person</button>
                  <h4>Time log</h4>
                  @for (t of f.timeLogs; track $index; let i = $index) {
                    <div class="rowl" data-part="time-row">
                      <input class="time" [(ngModel)]="t.time" (ngModelChange)="changed()" placeholder="08:30" aria-label="Time">
                      <input [(ngModel)]="t.description" (ngModelChange)="changed()" placeholder="What happened" aria-label="What happened">
                      <input [(ngModel)]="t.comment" (ngModelChange)="changed()" placeholder="Comment" aria-label="Comment">
                      <button type="button" class="x" (click)="f.timeLogs.splice(i, 1); changed()" aria-label="Remove"><mat-icon>close</mat-icon></button>
                    </div>
                  }
                  <button mat-button type="button" (click)="f.timeLogs.push({ time: '', description: '', comment: '' }); changed()" data-act="add-time"><mat-icon>add</mat-icon> Add an entry</button>
                </div>
              </mat-tab>
              <mat-tab label="Safety">
                <div class="dp__pane">
                  <p class="dp__guide" data-part="safety-guidance">Say what happened and what was done about it. Don't name anyone hurt or describe
                    their injury or health here: the report goes to the client and the team. Record those details in your organisation's
                    incident system.</p>
                  @for (x of longSafety; track x[0]) {
                    <label>{{ x[1] }}<textarea [(ngModel)]="f[x[0]]" (ngModelChange)="changed()" rows="3" [attr.data-field]="x[0]"></textarea></label>
                  }
                </div>
              </mat-tab>
              <mat-tab label="Findings">
                <div class="dp__pane" data-part="day-findings">
                  <p class="hint">The report counts the findings recorded this day ({{ findings.length }}) and says where they are; it doesn't repeat them.
                    @if (link) { <a [href]="link" target="_blank" rel="noopener">See them in Review</a>. }</p>
                  <p class="hint">Mark any that need immediate attention: the report lists them, with your note and a link to each.</p>
                  @for (x of findings; track x.id) {
                    <div class="fd" [attr.data-finding]="x.ref">
                      <label class="fd__pick"><input type="checkbox" [checked]="!!marked[x.id]" (change)="mark(x.id, $any($event.target).checked)">
                        <b>{{ x.ref }}</b> {{ x.class }} · {{ x.severityLabel }} <span class="hint">{{ x.location }}</span></label>
                      @if (marked[x.id]) {
                        <input [ngModel]="marked[x.id].note" (ngModelChange)="marked[x.id].note = $event; changed()" placeholder="Why it needs attention now" aria-label="Note" data-field="attention-note">
                      }
                    </div>
                  } @empty { <p class="hint">No findings were recorded this day.</p> }
                </div>
              </mat-tab>
              @if (extraFields.length) {
                <mat-tab label="More">
                  <div class="dp__pane" data-part="extra">
                    @for (x of extraFields; track x.key) {
                      <label>{{ x.label }}{{ x.required ? ' *' : '' }}
                        @switch (x.type) {
                          @case ('long') { <textarea [(ngModel)]="f.extra[x.key]" (ngModelChange)="changed()" rows="3" [attr.data-extra]="x.key"></textarea> }
                          @case ('number') { <input type="number" [(ngModel)]="f.extra[x.key]" (ngModelChange)="changed()" [attr.data-extra]="x.key"> }
                          @case ('date') { <input type="date" [(ngModel)]="f.extra[x.key]" (ngModelChange)="changed()" [attr.data-extra]="x.key"> }
                          @case ('choice') { <select [(ngModel)]="f.extra[x.key]" (ngModelChange)="changed()" [attr.data-extra]="x.key"><option [ngValue]="undefined"></option>
                            @for (o of x.options; track o) { <option [value]="o">{{ o }}</option> }</select> }
                          @case ('yesno') { <select [(ngModel)]="f.extra[x.key]" (ngModelChange)="changed()" [attr.data-extra]="x.key"><option [ngValue]="undefined"></option>
                            <option [ngValue]="true">Yes</option><option [ngValue]="false">No</option></select> }
                          @default { <input [(ngModel)]="f.extra[x.key]" (ngModelChange)="changed()" [attr.data-extra]="x.key"> }
                        }
                      </label>
                    }
                  </div>
                </mat-tab>
              }
              <mat-tab label="Review">
                <div class="dp__pane">
                  <div class="row2">
                    <!-- among the team in the roles that review and approve daily reports (the organisation's: Admin › Organisation) -->
                    <label>Reviewer<select [(ngModel)]="f.reviewer" (ngModelChange)="changed()" data-field="reviewer"><option value=""></option>
                      @for (m of people; track m.uid) { @if (m.review !== false) { <option [value]="m.uid">{{ m.name }}</option> } }</select></label>
                    <label>Approver<select [(ngModel)]="f.approver" (ngModelChange)="changed()" data-field="approver"><option value=""></option>
                      @for (m of people; track m.uid) { @if (m.approve !== false) { <option [value]="m.uid">{{ m.name }}</option> } }</select></label>
                  </div>
                  <p class="hint">Template: {{ tpl?.title }}. Sent for review, it can't change unless the reviewer or the approver sends it back.</p>
                  @if (r.history?.length) {
                    <h4>History</h4>
                    @for (h of r.history; track $index) { <p class="hint">{{ h.at | date:'d MMM, HH:mm' }} · {{ h.what }} by the {{ h.as }} ({{ team[h.by] || '' }}){{ h.comment ? ': ' + h.comment : '' }}</p> }
                  }
                </div>
              </mat-tab>
            </mat-tab-group>
            </fieldset>
          </section>
          <section class="dp__preview" aria-label="The report">
            <div class="dp__pbar"><span class="hint">{{ pages ? pages + ' pages' : '' }}{{ r.stage === 'approved' ? ' · as issued' : ' · DRAFT' }}</span>
              <button mat-icon-button (click)="preview()" aria-label="Refresh the preview" title="Refresh"><mat-icon>refresh</mat-icon></button></div>
            @if (problem) { <p class="err">{{ problem }}</p> }
            <div class="dp__frame">@if (pdfUrl) { <iframe [src]="pdfUrl" title="The daily report" data-part="daily-pdf"></iframe> }</div>
          </section>
        </div>
      </div>
    } @else if (error) { <p class="err dp__err">{{ error }}</p> }`,
  styles: [`
    .dp__guide { font-size: .85rem; color: var(--dd-ink-2); border-left: 3px solid var(--dd-line-strong); padding: 4px 10px; margin: 0 0 8px; }
    :host { display: block; height: 100%; }
    .dp { display: flex; flex-direction: column; height: calc(100vh - 52px); min-height: 0; }
    .dp__bar { display: flex; gap: 8px; align-items: center; padding: 6px 12px; background: var(--dd-surface); border-bottom: 1px solid var(--dd-line); flex-wrap: wrap; }
    .dp__sp { flex: 1; }
    .dp__bar mat-icon { vertical-align: -5px; }
    .dp__back { display: flex; gap: 8px; padding: 8px 12px; background: var(--dd-raised); align-items: center; }
    .dp__back textarea { flex: 1; font: inherit; padding: 6px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
    .dp__note { margin: 0; padding: 6px 16px; background: var(--dd-raised); font-size: 0.88rem; display: flex; gap: 6px; align-items: center; }
    .dp__note--ok mat-icon { color: var(--dd-ok, #2e7d32); }
    .dp__cols { flex: 1; display: grid; grid-template-columns: minmax(360px, 520px) minmax(0, 1fr); min-height: 0; }
    @media (max-width: 1000px) { .dp { height: auto; } .dp__cols { grid-template-columns: 1fr; } }
    .dp__form { border-right: 1px solid var(--dd-line); overflow-y: auto; background: var(--dd-surface); min-height: 0; }
    fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
    .dp__pane { padding: 10px 14px 24px; display: grid; gap: 8px; }
    label { display: grid; gap: 3px; font-size: 0.8rem; color: var(--dd-ink-2); }
    input, textarea, select { font: inherit; font-size: 0.9rem; color: var(--dd-ink); background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); padding: 5px 7px; min-width: 0; }
    textarea { resize: vertical; }
    .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .rowl { display: flex; gap: 4px; align-items: center; }
    .rowl input { flex: 1; }
    .rowl .num { flex: 0 0 64px; } .rowl .time { flex: 0 0 64px; }
    .x { border: 0; background: transparent; color: var(--dd-ink-2); cursor: pointer; padding: 0; width: 24px; height: 24px; }
    .x mat-icon { font-size: 18px; width: 18px; height: 18px; }
    h4 { margin: 8px 0 0; font-size: 0.8rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); }
    .fd { display: grid; gap: 4px; padding: 6px 0; border-bottom: 1px solid var(--dd-line); }
    .fd__pick { display: flex; gap: 6px; align-items: baseline; font-size: 0.88rem; color: var(--dd-ink); }
    .dp__preview { display: flex; flex-direction: column; min-height: 0; padding: 8px 12px; gap: 6px; }
    .dp__pbar { display: flex; align-items: center; justify-content: space-between; }
    .dp__frame { flex: 1; min-height: 420px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-viewer); }
    .dp__frame iframe { width: 100%; height: 100%; border: 0; }
    .hint { color: var(--dd-ink-2); font-size: 0.82rem; margin: 0; }
    .err { color: var(--dd-serious, #b3261e); }
    .dp__err { padding: 16px; }
    .mono { font-family: var(--dd-font-mono); }
  `],
})
export class DailyReportPageComponent implements OnInit, OnDestroy {
  projectId = '';
  id = '';
  r: any = null;
  may: any = {};
  f: any = {};
  tpl: any = null;
  findings: any[] = [];
  marked: Record<string, { note: string }> = {};
  people: { uid: string, name: string }[] = [];
  team: Record<string, string> = {};
  link: string | null = null;
  error = '';
  problem = '';
  busy = false;
  saveState = '';
  backOpen = false;
  backComment = '';
  pdfUrl: SafeResourceUrl | null = null;
  pages = 0;
  readonly short = SHORT;
  readonly longDay: [string, string][] = [['weatherConditions', 'Weather conditions'], ['dailyProgressAchieved', 'Progress achieved'],
    ['next24HourPlanning', 'Planned for the next 24 hours'], ['comments', 'Concerns and comments']];
  readonly longSafety: [string, string][] = [['safetyIncidents', 'Safety incidents'], ['nearMisses', 'Near misses'], ['safetyNotes', 'Safety notes']];
  readonly today = new Date().toISOString().slice(0, 10);
  private objectUrl = '';
  private changes$ = new Subject<void>();
  private destroy$ = new Subject<void>();
  private run = 0;

  constructor(private backend: BackendService, private route: ActivatedRoute, private router: Router, private toastr: ToastrService,
              private sanitizer: DomSanitizer, private dialog: MatDialog) { }

  private get api() { return this.backend.platformApi.dailyHtml; }
  get extraFields(): any[] { return this.tpl?.extraFields || []; }
  get hours(): number { return (this.f.crew || []).reduce((s: number, c: any) => s + (Number(c.hours) || 0), 0); }
  get chip(): string { return this.r?.stage === 'approved' ? 'dd-status--ok' : this.r?.stage === 'draft' ? '' : 'dd-status--watch'; }

  ngOnInit(): void {
    this.projectId = this.route.snapshot.paramMap.get('projectId') || '';
    this.id = this.route.snapshot.paramMap.get('reportId') || '';
    this.changes$.pipe(debounceTime(900), takeUntil(this.destroy$)).subscribe(() => this.save());
    this.load(true);
  }
  ngOnDestroy(): void {
    this.destroy$.next(); this.destroy$.complete();
    if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); }
  }

  private load(withPreview: boolean): Promise<void> {
    return this.api.get(this.projectId, this.id).then(d => {
      this.r = d.report; this.may = d.may; this.tpl = d.template; this.findings = d.findingsOfDay || []; this.link = d.findingsLink;
      this.people = d.team || [];
      this.team = Object.fromEntries(this.people.map(m => [m.uid, m.name]));
      const x = d.report;
      this.f = {
        date: x.date || '', revision: x.revision || '', reviewer: x.reviewer || '', approver: x.approver || '',
        ...Object.fromEntries([...SHORT, ...this.longDay, ...this.longSafety].map(([k]) => [k, x[k] || ''])),
        crew: JSON.parse(JSON.stringify(x.crew || [])), timeLogs: JSON.parse(JSON.stringify(x.timeLogs || [])), extra: { ...(x.extra || {}) },
      };
      this.marked = Object.fromEntries((x.attention || []).map((a: any) => [a.findingId, { note: a.note || '' }]));
      if (withPreview) { this.preview(); }
    }).catch(e => this.error = e.message);
  }

  changed(): void { if (this.may.edit) { this.saveState = 'Saving…'; this.changes$.next(); } }
  mark(id: string, on: boolean): void {
    if (on) { this.marked[id] = { note: '' }; } else { delete this.marked[id]; }
    this.changed();
  }

  private body(): any {
    const b: any = { ...this.f, attention: Object.entries(this.marked).map(([findingId, v]) => ({ findingId, note: v.note })) };
    b.extra = Object.fromEntries(Object.entries(this.f.extra || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    return b;
  }

  save(): Promise<void> {
    if (!this.may.edit) { return Promise.resolve(); }
    return this.api.save(this.projectId, this.id, this.body()).then(() => { this.saveState = 'Saved'; this.preview(); })
      .catch(e => { this.saveState = 'Not saved'; this.toastr.error('', e.message); });
  }

  preview(): void {
    const n = ++this.run;
    this.problem = '';
    this.api.preview(this.projectId, this.id, 'pdf').then(p => {
      if (n !== this.run) { return; }
      const bytes = Uint8Array.from(atob(p.pdf || ''), ch => ch.charCodeAt(0));
      if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); }
      this.objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.objectUrl);
      this.pages = p.pages || 0;
    }).catch(e => { if (n === this.run) { this.problem = e.message; } });
  }

  step(which: 'submit' | 'review' | 'approve' | 'send-back', b: any = {}): void {
    this.busy = true;
    const first = which === 'submit' && this.saveState === 'Saving…' ? this.save() : Promise.resolve();
    first.then(() => this.api.step(this.projectId, this.id, which, b)).then(() => {
      this.toastr.success('', { submit: 'Sent for review', review: 'Marked reviewed: the approver is told', approve: 'Approved and issued', 'send-back': 'Sent back to the author' }[which]);
      this.backOpen = false; this.backComment = '';
      return this.load(true);
    }).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  openPdf(): void { this.backend.fileUrl(this.r.pdf).then(url => window.open(url, '_blank')).catch(e => this.toastr.error('', e.message)); }
  send(): void {
    this.dialog.open(EmailTemplateComponent, { panelClass: 'no-border-radius-dialog', width: '50%', data: { reportId: this.id, projectId: this.projectId } });
  }
  back(): void { this.router.navigate(['/dashboard/projects', this.projectId, 'daily-reports']); }
}
