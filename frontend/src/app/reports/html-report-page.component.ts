import { Component, ChangeDetectionStrategy, HostListener, OnDestroy, OnInit } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { EditorService, newBlock } from '../template-editor/editor.service';

const STATUS: Record<string, [string, string]> = {
  draft: ['Draft', ''], 'in review': ['Locked for review', 'dd-status--watch'], reviewed: ['Reviewed', 'dd-status--watch'],
  approved: ['Approved', 'dd-status--ok'], sealed: ['Sealed', 'dd-status--ok'], issued: ['Issued', 'dd-status--ok'], superseded: ['Superseded', 'dd-status--serious'],
};

/**
 * A formal report from an HTML template (/dashboard/reports/:id; the reports plan, R4; functions/src/api/html-reports.ts):
 * its wording edited (the details from the data stay as they are: they show as locked chips), its name and
 * distribution list, then locked for review, reviewed, approved and signed (the signatures reports have), sealed and
 * issued as the final PDF with its verification link. The PDF beside it: the draft, or the issued one.
 */
@Component({
  selector: 'app-html-report-page',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  providers: [EditorService],
  template: `
    @if (rep; as r) {
      <div class="hp">
        <header class="hp__bar">
          <button mat-icon-button (click)="back()" aria-label="Back" data-act="back"><mat-icon>arrow_back</mat-icon></button>
          <div class="hp__name"><b data-part="name">{{ r.name }}</b>
            <span class="dd-status {{ statusOf(r.status)[1] }}" data-part="status">{{ statusOf(r.status)[0] }}</span>
            <span class="mono" data-part="revision">Rev {{ r.revision }}</span></div>
          <span class="hp__spacer"></span>
          @if (r.may.edit && r.template.latestVersion && r.template.version && r.template.latestVersion > r.template.version) {
            <button mat-button (click)="useLatest()" [disabled]="busy" data-act="use-latest" title="Your wording edits are kept"><mat-icon>update</mat-icon> Use template v{{ r.template.latestVersion }}</button>
          }
          @if (r.may.lock) { <button mat-flat-button color="primary" (click)="lock(true)" [disabled]="busy || dirty || arrangeDirty" data-act="lock" [title]="dirty || arrangeDirty ? 'Save the wording and sections first' : ''"><mat-icon>lock</mat-icon> Lock for review</button> }
          @if (r.may.unlock) { <button mat-stroked-button (click)="lock(false)" [disabled]="busy" data-act="unlock"><mat-icon>lock_open</mat-icon> Unlock</button> }
          @if (r.may.review) { <button mat-stroked-button (click)="sign('reviewer')" [disabled]="busy" data-act="review"><mat-icon>fact_check</mat-icon> Mark reviewed</button> }
          @if (r.may.approve) { <button mat-flat-button color="primary" (click)="sign('approver')" [disabled]="busy" data-act="approve"><mat-icon>draw</mat-icon> Approve and sign</button> }
          @if (r.final?.hash) {
            <button mat-flat-button color="primary" (click)="downloadFinal()" data-act="download-final"><mat-icon>download</mat-icon> {{ r.supersededBy ? 'Superseded copy' : 'Final PDF' }}</button>
            <a mat-stroked-button [routerLink]="['/verify', r.final.verifyCode]" target="_blank" data-act="verify"><mat-icon>verified</mat-icon> Verification page</a>
          }
          @if (r.may.issue) { <button mat-stroked-button (click)="issueAgain()" [disabled]="busy" data-act="issue"><mat-icon>refresh</mat-icon> Issue the final PDF</button> }
          @if (r.may.remove && !r.frozen) {
            <button mat-icon-button [matMenuTriggerFor]="more" aria-label="More"><mat-icon>more_vert</mat-icon></button>
            <mat-menu #more="matMenu"><button mat-menu-item (click)="remove()" data-act="delete"><mat-icon>delete</mat-icon> Delete this draft</button></mat-menu>
          }
        </header>
        <p class="hp__step" data-part="step">{{ stepText(r) }}</p>
        @if (r.dataChanged) { <p class="err" data-part="data-changed"><mat-icon>warning</mat-icon> The inspection's data changed after the report was locked. Unlock it and lock it again before it is approved.</p> }
        @if (r.final?.failed) { <p class="err" data-part="failed">The final PDF couldn't be made: {{ r.final.failed }}</p> }
        <div class="hp__cols">
          <aside class="hp__left">
            <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false">
              <mat-tab label="Wording">
                <div class="hp__pane">
                  <p class="hint">{{ wordingHint }}</p>
                  @for (w of r.wording; track w.id) {
                    <div class="w" [class.w--h]="w.type === 'heading'" [attr.data-wording]="w.id">
                      @if (w.type === 'heading') {
                        <input class="w__h w__h{{ w.level }}" [value]="edits[w.id] ?? w.current" (input)="setHeading(w, $any($event.target).value)" [readonly]="!r.may.edit"
                               [attr.aria-label]="'Heading ' + w.current">
                      } @else {
                        @if (w.repeatsFor) { <span class="w__rep">Repeated for each {{ itemOf(w.repeatsFor) }}</span> }
                        @if (r.may.edit) {
                          <app-rich-text [html]="chips(w.current)" (htmlChange)="setText(w, $event)" [label]="'Text in ' + (w.section || 'the report')"></app-rich-text>
                        } @else { <div class="w__ro" [innerHTML]="chips(w.current)"></div> }
                      }
                      @if (w.edited || edits[w.id] !== undefined) {
                        <span class="w__meta">{{ edits[w.id] !== undefined ? 'Changed, not saved' : 'Wording changed' }}
                          @if (r.may.edit) { · <button type="button" class="link" (click)="reset(w)">the template's wording</button> }</span>
                      }
                    </div>
                  }
                  @if (r.may.edit) {
                    <div class="hp__save"><button mat-flat-button color="primary" (click)="saveWording()" [disabled]="!dirty || busy" data-act="save-wording">Save wording</button></div>
                  }
                </div>
              </mat-tab>
              <mat-tab label="Sections">
                <div class="hp__pane" data-part="arrange">
                  <p class="hint">{{ arrangeHint }}</p>
                  @if (r.may.edit) {
                    <div class="hp__arr-acts">
                      <button mat-stroked-button [matMenuTriggerFor]="addStd" data-act="add-standard"><mat-icon>library_add</mat-icon> Add a standard block</button>
                      <mat-menu #addStd="matMenu">
                        @for (c of standardChoices; track c.id) {
                          <button mat-menu-item (click)="addStandard(c)" [attr.data-standard]="c.key + (c.exact ? ':' + c.id : '')">{{ c.label }}</button>
                        } @empty { <button mat-menu-item disabled>No published standard blocks yet</button> }
                      </mat-menu>
                      <button mat-stroked-button [matMenuTriggerFor]="addLay" data-act="add-layout"><mat-icon>view_column</mat-icon> Add layout</button>
                      <mat-menu #addLay="matMenu">
                        @for (l of layoutChoices; track l.type) {
                          <button mat-menu-item (click)="addLayout(l.type)" [attr.data-layout-block]="l.type"><mat-icon>{{ l.icon }}</mat-icon> {{ l.label }}</button>
                        }
                      </mat-menu>
                      <a mat-button routerLink="/dashboard/admin/blocks" data-act="manage-blocks">Standard blocks…</a>
                    </div>
                    @if (layoutSelected) {
                      <div class="hp__lay" data-part="layout-settings"><app-block-props></app-block-props></div>
                    }
                  }
                  @if (ed.tpl) { <app-block-list [blocks]="ed.tpl.body" listId="body" [readOnly]="!r.may.edit"></app-block-list> }
                  @if (usedText.length) {
                    <p class="hint" data-part="standard-used">Standard blocks in this report: {{ usedText.join('; ') }}{{ r.frozen ? ' (fixed while it is locked)' : '' }}</p>
                  }
                  @if (r.may.edit) {
                    <div class="hp__save">
                      <button mat-button (click)="resetArrangement()" [disabled]="!arrangeDirty || busy" data-act="discard-arrangement">Undo changes</button>
                      <button mat-flat-button color="primary" (click)="saveArrangement()" [disabled]="!arrangeDirty || busy" data-act="save-arrangement">Save sections</button></div>
                  }
                </div>
              </mat-tab>
              <mat-tab label="Details">
                <div class="hp__pane">
                  <mat-form-field appearance="outline" class="w100"><mat-label>Report name</mat-label>
                    <input matInput [(ngModel)]="details.name" [readonly]="!r.may.edit" data-part="report-name"></mat-form-field>
                  <h4>Distribution</h4>
                  <p class="hint">Who receives the report (its distribution list, in the document control).</p>
                  @for (d of details.distribution; track $index; let i = $index) {
                    <div class="dist">
                      <input [(ngModel)]="d.name" placeholder="Name" aria-label="Name" [readonly]="!r.may.edit">
                      <input [(ngModel)]="d.organisation" placeholder="Organisation" aria-label="Organisation" [readonly]="!r.may.edit">
                      <input [(ngModel)]="d.copies" placeholder="Copies" aria-label="Copies" class="sm" [readonly]="!r.may.edit">
                      @if (r.may.edit) { <button type="button" class="x" (click)="details.distribution.splice(i, 1)" aria-label="Remove"><mat-icon>close</mat-icon></button> }
                    </div>
                  }
                  @if (r.may.edit) {
                    <button mat-button (click)="details.distribution.push({ name: '', organisation: '', email: '', copies: '1 (PDF)' })" data-act="add-recipient"><mat-icon>add</mat-icon> Add a recipient</button>
                    <div class="hp__save"><button mat-flat-button color="primary" (click)="saveDetails()" [disabled]="busy" data-act="save-details">Save details</button></div>
                  }
                  <h4>Made from</h4>
                  <p class="hint">{{ r.template.title }}{{ r.template.version ? ' v' + r.template.version : '' }}{{ r.template.starter ? ' (a starting template)' : '' }}.
                    @if (r.lockedAt) { The data was taken as it was on {{ r.lockedAt | date:'d MMM y, HH:mm' }}. } @else { It shows the inspection's data as it is now. }</p>
                </div>
              </mat-tab>
              <mat-tab label="Signatures">
                <div class="hp__pane">
                  <!-- who may sign, at which tier, relying on which qualification (qualifications.ts; blueprint 14.3) -->
                  @if (signing; as s) {
                    <div class="hp__signing" id="report-signing" data-part="signing">
                      <span class="tier" [class.t3]="s.tier === 'T3'">{{ s.tier === 'T3' ? 'T3 · safety / regulatory' : 'T2 · engineering' }}</span>
                      <div class="hint">{{ s.why }}</div>
                      @if (s.mayMark && !r.final?.hash) {
                        <div class="hp__tier">
                          @if (s.tier === 'T2' && !markingT3) { <button mat-button color="primary" (click)="markingT3 = true" id="mark-t3">Mark safety / regulatory</button> }
                          @if (s.marked?.tier === 'T3' && !s.critical.length) { <button mat-button (click)="markTier('T2')" [disabled]="busy">Back to T2</button> }
                          @if (markingT3) {
                            <mat-form-field appearance="outline" class="hp__reason"><input matInput [(ngModel)]="t3Reason" placeholder="Why (regulator, safety case…)" aria-label="Why it is safety / regulatory" id="t3-reason"></mat-form-field>
                            <button mat-button (click)="markingT3 = false">Cancel</button>
                            <button mat-flat-button color="primary" [disabled]="!t3Reason || busy" (click)="markTier('T3')" id="t3-save">Mark T3</button>
                          }
                        </div>
                      }
                      @if (r.may.approve || r.may.approveWhy) {
                        <p class="hint" data-part="may-sign">@if (s.sign.ok) { You may sign as {{ s.sign.role }}{{ s.sign.qualification ? ', relying on ' + s.sign.qualification.name : ' (no verified qualification recorded)' }}. }
                          @else { You can't sign: {{ s.sign.why }} }</p>
                      }
                    </div>
                  }
                  @for (a of r.approvals; track $index) {
                    <div class="sig" data-part="signature"><mat-icon>{{ a.role === 'Approved' ? 'draw' : 'fact_check' }}</mat-icon>
                      <div><b>{{ a.role }}</b> · {{ a.name }}@if (a.organisation) {, {{ a.organisation }}}
                        <div class="hint">{{ a.date | date:'d MMM y' }}@if (a.qualification) { · {{ a.qualification }}}</div></div></div>
                  } @empty { <p class="hint">No reviews or approvals yet.</p> }
                  @if (r.may.approveWhy) { <p class="hint" data-part="approve-why"><mat-icon>info</mat-icon> {{ r.may.approveWhy }}</p> }
                  <h4>How a report is issued</h4>
                  <ol class="hint steps"><li>The team edits its wording and details, then locks it: the data is taken as it is.</li>
                    <li>A reviewer marks it reviewed; an approver approves and signs (not its author).</li>
                    <li>Locked and approved, the inspection is sealed and the final PDF issued, with its verification link. Unlocking clears the signatures.</li>
                    <li>After that, changes go through a change request; the next revision supersedes this one.</li></ol>
                </div>
              </mat-tab>
            </mat-tab-group>
          </aside>
          <section class="hp__preview">
            <div class="hp__pbar"><span class="hint">{{ showing === 'final' ? (r.supersededBy ? 'The issued PDF, marked SUPERSEDED' : 'The issued PDF') : 'The draft (marked DRAFT)' }}</span>
              @if (pages) { <span class="hint"> · {{ pages }} pages</span> }
              <span class="hp__spacer"></span>
              @if (r.final?.hash) { <span class="mono hash" [title]="'SHA-256 of the issued PDF: ' + r.final.hash" data-part="hash">SHA-256 {{ r.final.hash.slice(0, 12) }}…</span> }
              <button mat-icon-button (click)="preview()" aria-label="Refresh" title="Refresh"><mat-icon>refresh</mat-icon></button></div>
            @for (a of advice; track a) { <p class="advice" data-part="report-advice"><mat-icon>info</mat-icon> {{ a }}</p> }
            @if (warnings.length) { <details class="warn"><summary>{{ warnings.length }} details with no value</summary><ul>@for (w of warnings; track w) { <li>{{ w }}</li> }</ul></details> }
            <div class="hp__frame">@if (loading) { <div class="hp__busy"><mat-spinner diameter="24"></mat-spinner></div> }
              @if (pdfUrl) { <iframe [src]="pdfUrl" title="Report" data-part="pdf"></iframe> }</div>
          </section>
        </div>
      </div>
    } @else { <div class="ws-page"><p class="hint">{{ error || 'Loading…' }}</p></div> }`,
  styles: [`
    .hp { display: grid; grid-template-rows: auto auto auto 1fr; height: calc(100vh - 56px); }
    .hp__bar { display: flex; gap: 8px; align-items: center; padding: 6px 12px; background: var(--dd-surface); border-bottom: 1px solid var(--dd-line); flex-wrap: wrap; }
    .hp__name { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 1.02rem; }
    .hp__spacer { flex: 1; }
    .hp__bar mat-icon { vertical-align: -5px; }
    .hp__step { margin: 0; padding: 6px 16px; font-size: 0.86rem; color: var(--dd-ink-2); background: var(--dd-raised); }
    .err { color: var(--dd-critical); margin: 0; padding: 4px 16px; font-size: 0.86rem; }
    .hp__cols { display: grid; grid-template-columns: minmax(340px, 480px) minmax(0, 1fr); min-height: 0; }
    @media (max-width: 1000px) { .hp__cols { grid-template-columns: 1fr; } .hp { height: auto; } }
    .hp__left { border-right: 1px solid var(--dd-line); overflow-y: auto; overflow-x: hidden; background: var(--dd-surface); min-height: 0; }
    .hp__pane { padding: 10px 14px 30px; }
    .hint { color: var(--dd-ink-2); font-size: 0.84rem; }
    .hint mat-icon { font-size: 16px; width: 16px; height: 16px; vertical-align: -3px; }
    h4 { font-size: 0.78rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); margin: 16px 0 4px; }
    .w { margin: 0 0 10px; }
    .w--h { margin-top: 16px; }
    .w__h { width: 100%; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--dd-primary); font: inherit; font-weight: 700; padding: 3px 4px; }
    .w__h:hover:not([readonly]), .w__h:focus { border-color: var(--dd-line); outline: none; }
    .w__h1 { font-size: 1.05rem; } .w__h2 { font-size: 0.95rem; } .w__h3 { font-size: 0.9rem; }
    .w__rep { display: inline-block; font-size: 0.74rem; color: var(--dd-ink-2); border: 1px dashed var(--dd-line); border-radius: 10px; padding: 0 8px; margin-bottom: 3px; }
    .w__ro { font-size: 0.9rem; padding: 4px 6px; border-left: 2px solid var(--dd-line); }
    .w__meta { font-size: 0.76rem; color: var(--dd-ink-2); }
    .link { border: 0; background: none; color: var(--dd-primary); cursor: pointer; padding: 0; font: inherit; text-decoration: underline; }
    ::ng-deep .hp .ph { display: inline-block; background: var(--dd-raised); border: 1px solid var(--dd-line); border-radius: 10px; padding: 0 7px; font-size: 0.82em;
      color: var(--dd-ink); user-select: all; cursor: default; }
    .hp__arr-acts { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
    .hp__lay { border: 1px solid var(--dd-primary); border-radius: var(--dd-radius-sm); padding: 8px 10px; margin-bottom: 8px; background: var(--dd-surface); }
    .hp__save { position: sticky; bottom: 0; background: var(--dd-surface); padding: 8px 0; display: flex; justify-content: flex-end; }
    .w100 { width: 100%; margin-top: 4px; }
    .dist { display: flex; gap: 6px; margin: 4px 0; }
    .dist input { flex: 1; min-width: 0; height: 30px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); padding: 0 8px; font: inherit; font-size: 0.86rem; }
    .dist .sm { flex: 0 0 80px; }
    .x { border: 0; background: transparent; color: var(--dd-ink-2); cursor: pointer; }
    .hp__signing { display: grid; gap: 4px; padding: 8px 10px; margin-bottom: 10px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); }
    .hp__signing .tier { justify-self: start; font-family: var(--dd-font-display); font-size: .75rem; font-weight: 600; letter-spacing: .04em;
                         padding: 1px 6px; border-radius: 3px; border: 1px solid var(--dd-primary); color: var(--dd-primary); }
    .hp__signing .tier.t3 { border-color: var(--dd-serious, #b3261e); color: var(--dd-serious, #b3261e); }
    .hp__tier { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; } .hp__reason { min-width: 260px; }
    .sig { display: flex; gap: 10px; align-items: flex-start; padding: 6px 0; border-bottom: 1px solid var(--dd-line); }
    .sig mat-icon { color: var(--dd-primary); }
    .steps { padding-left: 18px; }
    .hp__preview { display: flex; flex-direction: column; gap: 6px; padding: 8px 12px; min-height: 0; }
    .hp__pbar { display: flex; align-items: center; gap: 4px; }
    .hash { font-family: var(--dd-font-mono); font-size: 0.78rem; color: var(--dd-ink-2); }
    .warn { font-size: 0.84rem; color: var(--dd-ink-2); } .warn ul { columns: 2; }
    .advice { display: flex; gap: 6px; align-items: flex-start; font-size: 0.86rem; color: var(--dd-warn, #a86400); margin: 4px 0 6px; } .advice mat-icon { font-size: 18px; width: 18px; height: 18px; flex: none; }
    .hp__frame { position: relative; flex: 1; min-height: 420px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-viewer); }
    .hp__frame iframe { width: 100%; height: 100%; border: 0; }
    .hp__busy { position: absolute; top: 8px; right: 8px; }
  `],
})
export class HtmlReportPageComponent implements OnInit, OnDestroy {
  id = '';
  rep: any = null;
  /** who may sign and at which tier (GET /v1/inspections/:id/signing) */
  signing: any = null;
  markingT3 = false; t3Reason = '';
  error = '';
  busy = false;
  loading = false;
  edits: Record<string, string | null> = {};
  details: { name: string, distribution: any[] } = { name: '', distribution: [] };
  showing: 'draft' | 'final' = 'draft';
  pages = 0;
  warnings: string[] = [];
  /** What the report leaves out of the inspection's data (thickness readings it has no section for). */
  advice: string[] = [];
  pdfUrl: SafeResourceUrl | null = null;
  private objectUrl = '';
  private finalData: { pdf: string, name?: string } | null = null;
  private labels = new Map<string, string>();
  private items = new Map<string, string>();
  private run = 0;

  arrangeDirty = false;
  standardChoices: { id: string, key: string, exact: boolean, label: string, title: string }[] = [];

  constructor(private backend: BackendService, private route: ActivatedRoute, private router: Router, private sanitizer: DomSanitizer,
              private toastr: ToastrService, private confirm: ConfirmDialog, public ed: EditorService) {
    this.ed.arranging = true;
    this.ed.changes.subscribe(() => this.arrangeDirty = true);
  }

  get arrangeHint(): string {
    return this.rep?.may?.edit
      ? 'Arrange this report: drag its sections, and the parts inside them (a finding\'s details and images), into the order you want; remove what it doesn\'t need; add standard blocks, and columns, boxes, space and page breaks to lay them out (added after the chosen block: choose one inside a finding\'s section to lay out its parts). What each block shows is the template\'s.'
      : 'Locked: its sections can\'t change now.';
  }
  get usedText(): string[] {
    const used = this.rep?.standardBlocks || {};
    const LEVEL: Record<string, string> = { organisation: 'organisation', site: 'site', asset: 'asset' };
    return Object.values(used).map((u: any) => `${u.title} (${LEVEL[u.level] || u.level}, v${u.version})`);
  }

  private loadArrangement(r: any): void {
    this.ed.load({ title: r.name, body: JSON.parse(JSON.stringify(r.body || [])), brand: { cover: [], coverFoot: [], header: [], footer: [] } });
    this.arrangeDirty = false;
  }
  resetArrangement(): void { if (this.rep) { this.loadArrangement(this.rep); } }
  addStandard(c: { key: string, id: string, exact: boolean, title: string }): void {
    const b = newBlock('content');
    b.key = c.key; b.title = c.title;
    if (c.exact) { b.blockId = c.id; }
    const at = this.ed.selectedId ? this.ed.find(this.ed.selectedId) : null;
    const list = at && at.area === 'body' ? at.list : this.ed.tpl.body;
    if (at && at.list === list) { list.splice(at.index + 1, 0, b); } else { list.push(b); }
    this.ed.selectBlock(b.id);
    this.ed.changed();
  }
  readonly layoutChoices = [{ type: 'columns', label: 'Columns', icon: 'view_column' }, { type: 'box', label: 'Box', icon: 'crop_square' },
                            { type: 'spacer', label: 'Space', icon: 'height' }, { type: 'page-break', label: 'Page break', icon: 'insert_page_break' }];
  /** A layout block chosen: its layout (column widths, a box's frame, a space's height) changes here. */
  get layoutSelected(): boolean { return ['columns', 'box', 'spacer', 'page-break'].includes(this.ed.selected?.type); }
  addLayout(type: string): void {
    const b = newBlock(type);
    const at = this.ed.selectedId ? this.ed.find(this.ed.selectedId) : null;
    const list = at && at.area === 'body' ? at.list : this.ed.tpl.body;
    if (at && at.list === list) { list.splice(at.index + 1, 0, b); } else { list.push(b); }
    this.ed.selectBlock(b.id);
    this.ed.changed();
  }
  saveArrangement(): void {
    this.busy = true;
    this.api.arrange(this.id, this.ed.tpl.body).then(() => { this.toastr.success('', 'Sections saved'); return this.load(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  private get api() { return this.backend.platformApi.htmlReports; }
  get dirty(): boolean { return Object.keys(this.edits).length > 0; }

  ngOnInit(): void {
    this.id = this.route.snapshot.paramMap.get('reportId') || '';
    this.backend.platformApi.templates.catalogue().then(c => {
      this.ed.catalogue = c;
      c.fields.forEach((f: any) => this.labels.set(f.key, f.label));
      c.collections.forEach((col: any) => { this.items.set(col.key, col.item); col.fields.forEach((f: any) => this.labels.set(`${col.item}.${f.key}`, `${col.item}: ${f.label}`)); });
    }).catch(() => null).finally(() => this.load());
  }

  ngOnDestroy(): void { if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); } }

  @HostListener('window:beforeunload', ['$event'])
  unload(e: BeforeUnloadEvent): void { if (this.dirty) { e.preventDefault(); e.returnValue = ''; } }

  load(): Promise<void> {
    return this.api.get(this.id).then(r => {
      this.rep = r; this.edits = {};
      this.backend.platformApi.qualifications.signing(r.projectId, this.id).then(x => this.signing = x).catch(() => this.signing = null);
      this.loadArrangement(r);
      if (r.may?.edit && !this.standardChoices.length) {
        this.backend.platformApi.contentBlocks.forInspection(r.projectId).then(x => {
          const WHERE: Record<string, string> = { organisation: 'organisation', site: 'this site', asset: 'this asset' };
          this.standardChoices = [
            ...x.blocks.filter((b: any) => b.nearest).map((b: any) => ({ id: b.id, key: b.key, exact: false, title: b.title, label: `${b.title} (${WHERE[b.level]}'s)` })),
            ...x.blocks.filter((b: any) => !b.nearest).map((b: any) => ({ id: b.id, key: b.key, exact: true, title: b.title, label: `${b.title}: the ${WHERE[b.level]}'s version` })),
          ];
        }).catch(() => this.standardChoices = []);
      }
      this.details = { name: r.name, distribution: JSON.parse(JSON.stringify(r.distribution || [])) };
      this.showing = r.final?.hash ? 'final' : 'draft';
      this.preview();
    }).catch(e => this.error = e.message);
  }

  get wordingHint(): string {
    return this.rep?.may?.edit ? 'Change the wording of the report. Details that come from the data are shown as chips: they stay, and change only where they come from.'
      : 'Locked: the wording can\'t change now.';
  }

  statusOf(s: string): [string, string] { return STATUS[s] || [s, '']; }
  itemOf(source: string): string { return this.items.get(source) || source; }

  stepText(r: any): string {
    switch (r.status) {
      case 'draft': return 'Draft: edit the wording and details, then lock it for review. It shows the inspection\'s data as it is now.';
      case 'in review': return 'Locked for review: a reviewer marks it reviewed, an approver approves and signs. Unlock it to change it (that clears signatures).';
      case 'reviewed': return 'Reviewed: waiting for an approver to approve and sign.';
      case 'approved': return 'Approved: sealing…';
      case 'sealed': return 'Sealed: the final PDF is being issued.';
      case 'issued': return `Issued: the final PDF (PDF/A) is the record of revision ${r.revision}. Changes now go through a change request.`;
      case 'superseded': return `Superseded by revision ${r.supersededBy?.revision}: kept as it was issued.`;
      default: return '';
    }
  }

  /** Placeholders as chips that can't be edited (and back). */
  chips(html: string): string {
    return String(html || '').replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9.]*)\s*\}\}/g, (_m, k) =>
      `<span class="ph" contenteditable="false" data-ph="${k}">${(this.labels.get(k) || k).replace(/[<>&"]/g, '')}</span>`);
  }
  private unchip(html: string): string {
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    doc.querySelectorAll('span[data-ph]').forEach(s => s.replaceWith(doc.createTextNode(`{{${s.getAttribute('data-ph')}}}`)));
    return doc.body.firstElementChild!.innerHTML;
  }

  setText(w: any, html: string): void { this.edits[w.id] = this.unchip(html); }
  setHeading(w: any, v: string): void { this.edits[w.id] = v; }
  reset(w: any): void {
    this.edits = { ...this.edits, [w.id]: null };
    w.current = w.original;
  }

  saveWording(): void {
    this.busy = true;
    this.api.saveTexts(this.id, this.edits).then(() => { this.toastr.success('', 'Wording saved'); return this.load(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  saveDetails(): void {
    this.busy = true;
    this.api.saveDetails(this.id, this.details).then(() => { this.toastr.success('', 'Saved'); return this.load(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  useLatest(): void {
    this.busy = true;
    this.api.useLatest(this.id).then(r => {
      this.toastr.success('', `Now from version ${r.version}${r.droppedEdits ? `; ${r.droppedEdits} wording change(s) were for parts no longer there` : ''}`);
      return this.load();
    }).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  lock(on: boolean): void {
    const go = () => {
      this.busy = true;
      this.api.lock(this.id, on).then(r => { this.toastr.success('', on ? (r.sealed ? `Sealed as revision ${r.sealed.revision}` : 'Locked for review') : 'Unlocked'); return this.load(); })
        .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
    };
    if (on || !(this.rep.approvals || []).length) { go(); return; }
    this.confirm.open('Unlock the report? Its reviews and approvals are cleared: they were given for the report as it is now.', { title: 'Unlock', trueButtonTitle: 'Unlock' })
      .afterClosed().subscribe(yes => { if (yes) { go(); } });
  }

  sign(type: 'reviewer' | 'approver'): void {
    this.busy = true;
    this.api.sign(this.id, type).then(r => {
      this.toastr.success('', r?.sealed ? `Approved: sealed as revision ${r.sealed.revision} and issued` : type === 'approver' ? 'Approved and signed' : 'Marked reviewed');
      return this.load();
    }).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  /** The inspection's tier for signing: T3 (safety / regulatory: two T3 signatures) with a reason, or back to T2. */
  markTier(tier: 'T2' | 'T3'): void {
    this.busy = true;
    this.backend.platformApi.qualifications.markTier(this.rep.projectId, tier, tier === 'T3' ? this.t3Reason : undefined)
      .then(() => { this.markingT3 = false; this.t3Reason = ''; this.toastr.success('', tier === 'T3' ? 'Marked safety / regulatory (T3)' : 'Back to T2'); return this.load(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  issueAgain(): void {
    this.busy = true;
    this.api.issueAgain(this.id).then(() => this.load()).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  remove(): void {
    this.confirm.open('Delete this draft report?', { title: 'Delete', trueButtonTitle: 'Delete' }).afterClosed().subscribe(yes => {
      if (!yes) { return; }
      this.api.remove(this.id).then(() => this.router.navigate(['/dashboard/projects', this.rep.projectId, 'reports'])).catch(e => this.toastr.error('', e.message));
    });
  }

  back(): void {
    const go = () => this.router.navigate(['/dashboard/projects', this.rep.projectId, 'reports']);
    if (!this.dirty) { go(); return; }
    this.confirm.open('Leave without saving the wording?', { title: 'Unsaved changes', trueButtonTitle: 'Leave' }).afterClosed().subscribe(yes => { if (yes) { go(); } });
  }

  preview(): void {
    const mine = ++this.run;
    this.loading = true;
    this.api.pdf(this.id, this.showing).then(r => {
      if (mine !== this.run) { return; }
      if (this.showing === 'final') { this.finalData = { pdf: r.pdf, name: r.name }; }
      const bytes = Uint8Array.from(atob(r.pdf || ''), ch => ch.charCodeAt(0));
      if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); }
      this.objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.objectUrl);
      this.pages = r.pages || 0; this.warnings = r.warnings || []; this.advice = r.advice || [];
    }).catch(e => { if (mine === this.run) { this.toastr.error('', e.message); } }).finally(() => { if (mine === this.run) { this.loading = false; } });
  }

  downloadFinal(): void {
    const save = (b64: string, name?: string) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), ch => ch.charCodeAt(0))], { type: 'application/pdf' }));
      a.download = `${(name || this.rep.name).replace(/[\\/:*?"<>|]/g, '-')}.pdf`;
      a.click();
    };
    if (this.finalData) { save(this.finalData.pdf, this.finalData.name); return; }
    this.api.pdf(this.id, 'final').then(r => save(r.pdf, r.name)).catch(e => this.toastr.error('', e.message));
  }
}
