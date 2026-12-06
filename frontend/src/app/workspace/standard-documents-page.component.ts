import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, take, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';

const KINDS = [
  { key: 'own', label: 'Our own procedure', hint: 'A procedure, work instruction or guideline your organisation wrote' },
  { key: 'client', label: 'A client\'s specification', hint: 'A specification or contract requirement a client gave you' },
  { key: 'published', label: 'A published standard', hint: 'ISO, IEC, DNV, API and others: only where your licence allows it' },
];

/**
 * Admin › Standards documents (the standards assistant, step S1; functions/src/api/standard-documents.ts): an
 * organisation's own procedures and clients' specifications uploaded under a declaration and read into their clauses
 * and tables. Later steps propose defect classes, measurements and report contents from them.
 */
import { UpsellComponent } from '../shared/upsell.component';
@Component({
  selector: 'app-standard-documents-page',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, MatIconModule, MatButtonModule, UpsellComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sd" data-part="standard-documents">
      <h1>Standards documents</h1>
      <p class="sub">Upload your own procedures and your clients' specifications. deepdive reads each one into its clauses and tables so that,
        in the next steps, it can propose defect classes, measurements and report contents for your profiles, each with the clause it
        came from. Nothing changes in your profiles until one of your standards keepers accepts it.</p>
      <p class="sub keep"><mat-icon>lock</mat-icon> Your documents stay in your organisation. They are read on this platform only, never used to
        train AI for anyone else and never shared. You can remove a document at any time.</p>

      @if (!data && editionLocked) { <dd-upsell feature="standards-assistant"></dd-upsell> }
      @else if (!data) { <p class="sub">Loading…</p> }
      @if (data) {
        @if (data.locked) { <dd-upsell feature="standards-assistant"></dd-upsell> } @else {
        <section class="sd__new" data-part="upload">
          <h2>Upload a document</h2>
          <div class="kinds" role="radiogroup" aria-label="What kind of document">
            @for (k of kinds; track k.key) {
              <label class="kind" [class.on]="form.kind === k.key" [class.off]="k.key === 'published' && !data.publishedOffered" [title]="k.hint" [attr.data-kind]="k.key">
                <input type="radio" name="kind" [value]="k.key" [(ngModel)]="form.kind" (ngModelChange)="ticked = []"
                       [disabled]="k.key === 'published' && !data.publishedOffered"> {{ k.label }}
              </label>
            }
          </div>
          @if (!data.publishedOffered) {
            <p class="sub note">Published standards can't be uploaded here: this installation's operators haven't switched them on (publishers' licences differ on whether their standards may be read by AI).</p>
          }
          <div class="grid">
            <label>Title<input [(ngModel)]="form.title" placeholder="Blade inspection procedure" data-field="title"></label>
            <label>Code<input [(ngModel)]="form.code" placeholder="EWS-PR-014" data-field="code"></label>
            <label>{{ form.kind === 'published' ? 'Edition you hold' : 'Revision or edition' }}<input [(ngModel)]="form.edition" placeholder="rev 2" data-field="edition"></label>
            @if (form.kind === 'client') { <label>Client<input [(ngModel)]="form.clientName" data-field="clientName"></label> }
            @if (form.kind === 'published') { <label>Publisher<input [(ngModel)]="form.publisher" data-field="publisher"></label> }
          </div>
          <label class="file">PDF or Word file (up to {{ data.maxMB }} MB)
            <input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" (change)="pick($event)" data-field="file">
          </label>
          <fieldset class="declare" data-part="declaration">
            <legend>Declaration</legend>
            @for (w of words(); track $index) {
              <label><input type="checkbox" [checked]="ticked[$index]" (change)="tick($index, $event)" [attr.data-declare]="$index"> {{ w }}</label>
            }
            <p class="sub">You are responsible for having the right to upload this document. Your name and the time are recorded with it.</p>
          </fieldset>
          <button mat-flat-button color="primary" [disabled]="!ready() || busy" (click)="upload()" data-action="upload">
            <mat-icon>upload_file</mat-icon> Upload and read</button>
          @if (error) { <p class="err" data-part="error">{{ error }}</p> }
        </section>
        }

        <section>
          <h2>Your documents</h2>
          @if (!data.documents.length) { <p class="sub">None yet.</p> }
          @for (d of data.documents; track d.id) {
            <div class="doc" [attr.data-doc]="d.id" [attr.data-status]="d.status" [class.removed]="d.status === 'removed'">
              <div class="doc__head">
                <mat-icon>{{ d.file?.format === 'docx' ? 'description' : 'picture_as_pdf' }}</mat-icon>
                <div class="doc__name">
                  <b>{{ d.title }}</b>@if (d.code) { <span> · {{ d.code }}</span> }@if (d.edition) { <span> · {{ d.edition }}</span> }
                  <div class="sub">{{ kindLabel(d.kind) }}@if (d.clientName) { <span> · {{ d.clientName }}</span> }@if (d.publisher) { <span> · {{ d.publisher }}</span> }
                    · declared by {{ d.declaration?.byName || 'someone' }} {{ d.declaration?.at | date:'d MMM y, HH:mm' }}</div>
                </div>
                <span class="chip" [class.warn]="d.status === 'failed' || d.status === 'refused' || d.read?.warnings?.length" [title]="statusHint(d)" data-part="status">{{ statusText(d) }}</span>
                @if (d.status === 'ready' && d.read?.ocr?.read) {
                  <span class="chip scan" [class.warn]="(d.read.ocr.confidence ?? 0) < 70" [title]="ocrHint(d.read.ocr)" data-part="ocr"><mat-icon>document_scanner</mat-icon>{{ d.read.ocr.pages - d.read.ocr.skipped - d.read.ocr.failed }}</span>
                }
                <div class="doc__actions">
                  @if (d.status === 'ready') { <button mat-stroked-button (click)="toggle(d)" data-action="open">{{ open[d.id] ? 'Close' : 'Clauses' }}</button> }
                  @if (d.file && d.status !== 'removed') { <button mat-icon-button (click)="openFile(d)" title="Open the file" data-action="file"><mat-icon>open_in_new</mat-icon></button> }
                  @if (d.status === 'failed' && !data.locked) { <button mat-icon-button (click)="readAgain(d)" title="Read it again" data-action="again"><mat-icon>refresh</mat-icon></button> }
                  @if (d.status !== 'removed') { <button mat-icon-button (click)="remove(d)" title="Remove the document and what was read from it" data-action="remove"><mat-icon>delete</mat-icon></button> }
                </div>
              </div>
              @if (d.status === 'refused') {
                <div class="refused" data-part="refused"><mat-icon>block</mat-icon>
                  <div>{{ d.error }}@if (d.refused?.signs?.length) { It shows:
                    <ul>@for (x of d.refused.signs; track x.text) { <li><span class="sub">{{ signLabel(x.kind) }}:</span> “{{ x.text }}”</li> }</ul> }
                    <span class="sub">If this is wrong (your own document that quotes a standard's notice, say), take the notice out of the copy you upload.</span></div></div>
              }
              @if (d.read?.warnings?.length) { <ul class="warns">@for (w of d.read.warnings; track w) { <li>{{ w }}</li> }</ul> }
              @if (d.removed) { <p class="sub">{{ d.removed.why === 'removed by the organisation' ? 'Removed by ' + (d.removed.byName || 'someone') : 'Taken down by the platform operator' }}
                {{ d.removed.at | date:'d MMM y' }}. Only the record of who declared and removed it is kept.</p> }
              @if (d.status === 'ready') {
                <div class="prop" data-part="propose">
                  <mat-icon>auto_awesome</mat-icon>
                  @if (!d.proposal || d.proposal.status === 'failed' || d.proposal.status === 'applied') {
                    <span>Propose defect classes and measurements for</span>
                    <select [(ngModel)]="pick$[d.id]" data-field="profile">
                      <option [ngValue]="undefined" disabled>a profile…</option>
                      @for (p of profiles; track p.key) { <option [ngValue]="p.key">{{ p.title }} (v{{ p.version }})</option> }
                    </select>
                    @if (!data.locked) { <button mat-stroked-button [disabled]="!pick$[d.id]" (click)="propose(d)" data-action="propose">Propose</button> }
                  }
                  @if (d.proposal?.status === 'queued' || d.proposal?.status === 'working') { <span data-part="proposing">{{ d.proposal.step || 'Working…' }}</span> }
                  @if (d.proposal?.status === 'failed') { <span class="err">{{ d.proposal.error }}</span> }
                  @if (d.proposal?.status === 'ready') {
                    <span data-part="proposed">For {{ d.proposal.profileTitle }}: {{ d.proposal.counts?.classes }} classes, {{ d.proposal.counts?.measurements }} measurements{{ d.proposal.counts?.levels ? ', severity levels' : '' }}{{ d.proposal.counts?.limits ? ', ' + d.proposal.counts.limits + ' limits' : '' }}{{ d.proposal.counts?.template ? ', a report template' : '' }}
                      · {{ d.proposal.method === 'rules+model' ? 'from its structure and ' + d.proposal.model : 'from its structure' }}</span>
                    <button mat-flat-button color="primary" (click)="review(d)" data-action="review">{{ reviewing[d.id] ? 'Hide' : 'Review' }}</button>
                  }
                  @if (d.proposal?.status === 'applied') {
                    <span class="sub" data-part="applied">Last applied to {{ d.proposal.profileTitle }} as v{{ d.proposal.appliedVersion }} by {{ d.proposal.appliedByName }} {{ d.proposal.appliedAt | date:'d MMM y' }}</span>
                  }
                </div>
              }
              @if (reviewing[d.id]; as r) {
                <div class="rev" data-part="review">
                  @if (r.loading) { <p class="sub">Loading…</p> }
                  @if (!r.loading && r.p) {
                    <p class="sub">For <b>{{ r.profile?.title }}</b> v{{ r.p.profileVersion }}. Nothing changes until you apply it; applying makes the profile's next version.
                      Items marked <span class="ai">AI</span> came from the language model; every item shows the clause it came from.</p>
                    @for (n of r.p.notes; track n) { <p class="sub note">{{ n }}</p> }
                    @for (it of r.p.items; track it.id) {
                      @switch (it.kind) {
                        @case ('reference') {
                          <label class="row" data-item="reference"><input type="checkbox" [checked]="r.d[it.id].decision === 'add'" [disabled]="it.exists"
                              (change)="r.d[it.id].decision = $any($event.target).checked ? 'add' : 'skip'">
                            <span>Add <b>{{ it.code }}</b> to the profile's references{{ it.always ? ' (always applied)' : '' }}{{ it.exists ? ': it is there already' : '' }}</span></label>
                        }
                        @case ('levels') {
                          <div class="block" data-item="levels">
                            <label class="row"><input type="checkbox" [checked]="r.d[it.id].decision === 'use'" (change)="r.d[it.id].decision = $any($event.target).checked ? 'use' : 'skip'">
                              <span>Use the document's levels (<b>{{ it.name }}</b>) for the classes added from it</span>
                              <span class="src" [title]="clauseText(d, it.source)">{{ it.source.clause }} · p {{ it.source.page }}</span>
                              @if (it.check) { <span class="scan-check" [class.unsure]="it.check === 'unsure'" [title]="checkHint(it)" data-part="scan-check"><mat-icon>document_scanner</mat-icon></span> }</label>
                            <p class="sub">The profile's own scale ({{ it.profileLevels }} levels) stays as it is for its other classes.</p>
                            <table class="tbl nohead"><tbody>@for (l of it.levels; track l.level) { <tr><td>{{ l.level }}</td><td>{{ l.label }}</td><td>{{ l.action }}</td><td class="cond">{{ l.condition }}</td></tr> }</tbody></table>
                          </div>
                        }
                      }
                    }
                    <h3>Defect classes</h3>
                    @for (it of classItems(r.p); track it.id) {
                      <div class="row cls" [attr.data-item]="it.id" [attr.data-name]="it.name">
                        <select [(ngModel)]="r.d[it.id].decision" data-field="decision">
                          <option value="add">Add as a new class</option>
                          @if (it.match) { <option value="merge">Same as "{{ it.match.name }}"</option> }
                          <option value="skip">Leave out</option>
                        </select>
                        @if (r.d[it.id].decision === 'add') { <input class="nm" [(ngModel)]="r.d[it.id].name" data-field="name"> } @else { <b class="nm">{{ it.name }}</b> }
                        @if (it.by === 'model') { <span class="ai" title="Suggested by the language model, checked against the clause">AI</span> }
                        <span class="src" [title]="clauseText(d, it.source)">{{ it.source.clause }} · p {{ it.source.page }}</span>
                        <div class="desc">{{ it.description }}@if (it.measurements.length) { <span class="sub"> · asks for {{ it.measurements.join(', ') }}</span> }</div>
                      </div>
                    }
                    @if (!classItems(r.p).length) { <p class="sub">None.</p> }
                    <h3>Measurements</h3>
                    @for (it of measurementItems(r.p); track it.id) {
                      <div class="row" [attr.data-item]="it.id" [attr.data-name]="it.label">
                        <input type="checkbox" [checked]="r.d[it.id].decision === 'add'" [disabled]="!!it.match" (change)="r.d[it.id].decision = $any($event.target).checked ? 'add' : 'skip'">
                        <b>{{ it.label }}</b>
                        <input class="unit" [(ngModel)]="r.d[it.id].unit" placeholder="unit" data-field="unit">
                        @if (it.by === 'model') { <span class="ai">AI</span> }
                        <span class="src" [title]="clauseText(d, it.source)">{{ it.source.clause }} · p {{ it.source.page }}</span>
                        @if (it.match) { <span class="sub">you have "{{ it.match.label }}" already</span> }
                        @if (it.askedFor.length) { <span class="sub">for {{ it.askedFor.join(', ') }}</span> }
                      </div>
                    }
                    @if (!measurementItems(r.p).length) { <p class="sub">None.</p> }
                    @for (it of r.p.items; track it.id) {
                      @if (it.kind === 'template') {
                        <h3>Report template</h3>
                        <div class="block" data-item="template">
                          <label class="row"><input type="checkbox" [checked]="r.d[it.id].decision === 'make'" (change)="r.d[it.id].decision = $any($event.target).checked ? 'make' : 'skip'">
                            <span>Draft a report template, <b>{{ it.title }}</b>, from what the document asks a report to contain</span></label>
                          <table class="tbl nohead req"><tbody>
                            @for (q of it.requirements; track $index) {
                              <tr [attr.data-requirement]="$index"><td>{{ q.text }} <span class="src" [title]="clauseText(d, q.source)">{{ q.source.clause }} · p {{ q.source.page }}</span></td>
                                <td>@for (k of q.sections; track k) { <span class="sec">{{ it.titles[k] || k }}</span> } @empty { <i>none: listed under "To complete"</i> }</td></tr>
                            }
                          </tbody></table>
                          <p class="sub">Its sections: {{ sectionTitles(it) }}.@if (it.minSeverity) { Pictures only of findings of category {{ it.minSeverity }} or above. }
                            It is a draft: change it in the template editor, then publish it and say what it's for.</p>
                        </div>
                      }
                    }
                    @if (limitItems(r.p).length) {
                      <h3>Limits</h3>
                      <p class="sub">Values from the document, added to the profile as drafts. Measurement limits shows them; your organisation's own limits there still win.</p>
                      @for (it of limitItems(r.p); track it.id) {
                        <div class="row" [attr.data-item]="it.id" [attr.data-name]="it.label">
                          <input type="checkbox" [checked]="r.d[it.id].decision === 'add'" (change)="r.d[it.id].decision = $any($event.target).checked ? 'add' : 'skip'">
                          <b>{{ it.label }}</b>
                          <span class="sub">warn</span><input class="unit" type="number" [(ngModel)]="r.d[it.id].warn" data-field="warn">
                          <span class="sub">limit</span><input class="unit" type="number" [(ngModel)]="r.d[it.id].limit" data-field="limit">
                          <span>{{ it.unit }}</span>
                          <span class="src" [title]="clauseText(d, it.source)">{{ it.source.clause }}{{ it.source.table ? ' table' : '' }} · p {{ it.source.page }}</span>
                          @if (it.check) { <span class="scan-check" [class.unsure]="it.check === 'unsure'" [title]="checkHint(it)" data-part="scan-check"><mat-icon>document_scanner</mat-icon></span> }
                          @if (it.existing) { <span class="sub">the profile has {{ it.existing.limit }} now</span> }
                          @if (it.measurement.item) { <span class="sub">needs the new measurement above</span> }
                        </div>
                      }
                    }
                    <div class="apply">
                      @if (!data.locked) { <button mat-flat-button color="primary" (click)="apply(d)" [disabled]="busy" data-action="apply">Apply to {{ r.profile?.title }}</button> }
                      @if (r.result) { <ul class="result" data-part="result">@for (c of r.result; track c) { <li>{{ c }}</li> }</ul> }
                      @if (r.template) { <a mat-stroked-button [routerLink]="['/dashboard/templates', r.template.id, 'edit']" data-action="edit-template">Open the report template</a> }
                    </div>
                  }
                </div>
              }
              @if (open[d.id]) {
                <div class="clauses" data-part="clauses">
                  @if (!sections[d.id]) { <p class="sub">Loading…</p> }
                  @for (s of sections[d.id] || []; track s.id) {
                    <details class="clause" [style.margin-left.px]="(s.level - 1) * 18" [attr.data-clause]="s.number || s.title">
                      <summary><span class="num">{{ s.number || '' }}</span> {{ s.title }}
                        @if (s.page) { <span class="pg">p {{ s.page }}@if (s.pageEnd && s.pageEnd !== s.page) {–{{ s.pageEnd }}}</span> }
                        @if (s.tables?.length) { <span class="pg" [title]="s.tables.length + ' table(s)'"><mat-icon>table_chart</mat-icon>{{ s.tables.length }}</span> }</summary>
                      @if (s.text) { <p class="txt">{{ s.text }}</p> }
                      @for (t of s.tables; track t.id) {
                        <table class="tbl"><tbody>@for (r of t.rows; track $index; let ri = $index) { <tr>@for (c of r; track $index; let ci = $index) {
                          <td [class.doubt]="doubtful(t, ri, ci)" [attr.title]="doubtful(t, ri, ci) ? 'Read by OCR with low confidence: check it against the file (page ' + t.page + ')' : null">{{ c }}</td> }</tr> }</tbody></table>
                      }
                    </details>
                  }
                </div>
              }
            </div>
          }
        </section>
      }
    </div>
  `,
  styles: [`
    .sd { padding: 8px 4px 24px; max-width: 1100px; }
    .sd h1 { margin: 0 0 4px; } .sd h2 { margin: 22px 0 8px; font-size: 1.1rem; }
    .sub { color: var(--dd-ink-2); font-size: 0.86rem; margin: 0 0 8px; }
    .keep { display: flex; gap: 6px; align-items: center; } .keep mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .sd__new { border: 1px solid var(--dd-line); border-radius: 8px; padding: 12px 16px 16px; }
    .kinds { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
    .kind { border: 1px solid var(--dd-line); border-radius: 18px; padding: 4px 12px; cursor: pointer; font-size: 0.88rem; }
    .kind.on { border-color: var(--dd-primary, #6a3fd0); background: rgba(106, 63, 208, .08); }
    .kind.off { opacity: .5; cursor: not-allowed; }
    .note { font-style: italic; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px 12px; margin: 8px 0; }
    .grid label, .file { display: flex; flex-direction: column; font-size: 0.8rem; color: var(--dd-ink-2); gap: 2px; }
    .grid input { font: inherit; font-size: 0.9rem; padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: var(--dd-surface, transparent); color: var(--dd-ink); }
    .file { margin: 8px 0; }
    .declare { border: 1px solid var(--dd-line); border-radius: 6px; margin: 8px 0 12px; padding: 6px 12px; }
    .declare label { display: flex; gap: 8px; align-items: flex-start; font-size: 0.88rem; margin: 6px 0; }
    .err { color: var(--dd-danger, #c62828); }
    .doc { border-bottom: 1px solid var(--dd-line); padding: 8px 0; }
    .doc.removed { opacity: .65; }
    .doc__head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .doc__name { flex: 1; min-width: 220px; }
    .doc__actions { display: flex; gap: 4px; align-items: center; }
    .chip { display: inline-block; padding: 1px 8px; border-radius: 10px; font-size: 0.78rem; background: var(--dd-ok-bg, rgba(46, 160, 67, .14)); white-space: nowrap; }
    .chip.warn { background: var(--dd-warn-bg, rgba(210, 153, 34, .2)); }
    .refused { display: flex; gap: 8px; margin: 6px 0 0 34px; font-size: 0.86rem; padding: 8px 10px; border-radius: 6px; background: var(--dd-warn-bg, rgba(210, 153, 34, .14)); }
    .refused ul { margin: 4px 0; padding-left: 18px; } .refused mat-icon { flex: none; }
    .warns { margin: 4px 0 0 34px; font-size: 0.84rem; color: var(--dd-ink-2); }
    .clauses { margin: 8px 0 4px 34px; }
    .clause summary { cursor: pointer; font-size: 0.9rem; padding: 2px 0; }
    .num { display: inline-block; min-width: 56px; font-variant-numeric: tabular-nums; color: var(--dd-ink-2); }
    .pg { margin-left: 8px; font-size: 0.76rem; color: var(--dd-ink-2); display: inline-flex; align-items: center; gap: 2px; }
    .pg mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .txt { white-space: pre-line; font-size: 0.86rem; margin: 4px 0 8px 56px; }
    .tbl { border-collapse: collapse; margin: 4px 0 10px 56px; font-size: 0.82rem; }
    .tbl td { border: 1px solid var(--dd-line); padding: 3px 6px; vertical-align: top; }
    .tbl:not(.nohead) tr:first-child td { font-weight: 600; }
    .prop { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 6px 0 0 34px; font-size: 0.86rem; }
    .prop mat-icon { font-size: 18px; width: 18px; height: 18px; color: var(--dd-primary, #6a3fd0); }
    .prop select, .rev select { font: inherit; padding: 4px 6px; border: 1px solid var(--dd-line); border-radius: 6px; background: var(--dd-surface, transparent); color: var(--dd-ink); }
    .rev { margin: 8px 0 8px 34px; padding: 10px 14px; border: 1px solid var(--dd-line); border-radius: 8px; }
    .rev h3 { font-size: 0.95rem; margin: 14px 0 6px; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 0.88rem; margin: 4px 0; }
    .cls { border-bottom: 1px dashed var(--dd-line); padding-bottom: 6px; }
    .nm { min-width: 200px; } input.nm, input.unit { font: inherit; padding: 3px 6px; border: 1px solid var(--dd-line); border-radius: 6px; background: var(--dd-surface, transparent); color: var(--dd-ink); }
    input.unit { width: 70px; }
    .desc { flex-basis: 100%; color: var(--dd-ink-2); font-size: 0.84rem; margin-left: 4px; }
    .src { font-size: 0.74rem; border: 1px solid var(--dd-line); border-radius: 10px; padding: 0 6px; color: var(--dd-ink-2); cursor: help; }
    .chip.scan mat-icon, .scan-check mat-icon { font-size: 15px; width: 15px; height: 15px; vertical-align: -3px; margin-right: 2px; }
    .scan-check { color: var(--dd-ink-2); cursor: help; }
    .scan-check.unsure { color: var(--dd-warn, #b3261e); }
    td.doubt { background: rgba(179, 38, 30, .08); text-decoration: underline dotted; cursor: help; }
    .ai { font-size: 0.7rem; font-weight: 600; border-radius: 6px; padding: 0 5px; background: rgba(106, 63, 208, .14); color: var(--dd-primary, #6a3fd0); }
    .block .tbl { margin-left: 24px; } .cond { color: var(--dd-ink-2); font-style: italic; }
    .apply { margin-top: 14px; } .result { font-size: 0.86rem; }
    .req td { font-size: 0.84rem; } .sec { display: inline-block; font-size: 0.74rem; border-radius: 10px; padding: 0 7px; margin: 1px 3px 1px 0; background: rgba(46, 160, 67, .14); }
    @media (max-width: 760px) { .prop, .rev { margin-left: 0; } .clauses, .warns { margin-left: 0; } .txt, .tbl { margin-left: 0; } .tbl { display: block; overflow-x: auto; } }
  `],
})
export class StandardDocumentsPageComponent implements OnInit, OnDestroy {
  /** Its list refused for the edition (a build without the paid features): the teaser instead. */
  editionLocked = false;
  kinds = KINDS;
  data: { documents: any[], declarations: Record<string, string[]>, declarationVersion: number, publishedOffered: boolean, maxMB: number } | null = null;
  form = { kind: 'own', title: '', code: '', edition: '', clientName: '', publisher: '' };
  file: File | null = null;
  ticked: boolean[] = [];
  busy = false;
  error = '';
  open: Record<string, boolean> = {};
  sections: Record<string, any[] | null> = {};
  profiles: { key: string, title: string, version: number }[] = [];
  pick$: Record<string, string | undefined> = {};
  reviewing: Record<string, { loading: boolean, p?: any, profile?: any, d: Record<string, any>, result?: string[], template?: { id: string, title: string } | null } | null> = {};
  private orgId = '';
  private timer: any = null;
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, private cd: ChangeDetectorRef) { }

  private get api() { return this.backend.platformApi.standardDocuments; }

  ngOnInit(): void {
    this.backend.orgSettings$.pipe(map((o: any) => o?.id), filter(Boolean), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe((id: string) => {
        this.orgId = id; this.load();
        this.backend.getOrgProfiles$(id).pipe(take(1)).toPromise().then((all: any[] = []) => {
          this.profiles = all.filter(p => p.status === 'active').map(p => ({ key: p.key, title: p.title, version: p.version }))
            .sort((a, b) => a.title.localeCompare(b.title));
          this.cd.markForCheck();
        }).catch(() => null);
      });
  }

  ngOnDestroy(): void { clearTimeout(this.timer); this.destroy$.next(); this.destroy$.complete(); }

  load(): void {
    if (!this.orgId) { return; }
    this.api.list(this.orgId).then(d => {
      this.data = d;
      this.cd.markForCheck();
      clearTimeout(this.timer);
      // while one is being read, look again shortly (the task list shows its progress too)
      if (d.documents.some(x => ['queued', 'reading'].includes(x.status) || ['queued', 'working'].includes(x.proposal?.status))) { this.timer = setTimeout(() => this.load(), 3000); }
    }).catch(e => { this.error = e.message; this.editionLocked = e?.code === 'edition'; this.cd.markForCheck(); });
  }

  words(): string[] { return this.data?.declarations?.[this.form.kind] || []; }
  tick(i: number, e: Event): void { this.ticked = [...this.ticked]; this.ticked[i] = (e.target as HTMLInputElement).checked; }
  pick(e: Event): void { this.file = (e.target as HTMLInputElement).files?.[0] || null; }

  ready(): boolean {
    const w = this.words();
    const f = this.form;
    return !!this.file && !!f.title.trim() && w.length > 0 && w.every((_, i) => this.ticked[i] === true)
      && (f.kind !== 'published' || (!!f.publisher.trim() && !!f.edition.trim()));
  }

  async upload(): Promise<void> {
    if (!this.ready() || !this.data) { return; }
    this.busy = true; this.error = ''; this.cd.markForCheck();
    try {
      const f = this.form;
      const d = await this.api.create(this.orgId, { title: f.title, code: f.code, edition: f.edition, kind: f.kind,
        clientName: f.kind === 'client' ? f.clientName : undefined, publisher: f.kind === 'published' ? f.publisher : undefined,
        declaration: { version: this.data.declarationVersion, ticked: this.words().map((_, i) => this.ticked[i] === true) } });
      await this.api.upload(d.id, this.file as File, (this.file as File).name);
      this.form = { kind: f.kind, title: '', code: '', edition: '', clientName: '', publisher: '' };
      this.file = null; this.ticked = [];
      const input = document.querySelector('[data-field=file]') as HTMLInputElement | null;
      if (input) { input.value = ''; }
      this.load();
    } catch (e: any) {
      this.error = e.message || 'The document could not be uploaded';
    } finally {
      this.busy = false; this.cd.markForCheck();
    }
  }

  toggle(d: any): void {
    this.open = { ...this.open, [d.id]: !this.open[d.id] };
    if (this.open[d.id] && !this.sections[d.id]) {
      this.api.get(d.id).then(r => { this.sections = { ...this.sections, [d.id]: r.sections || [] }; this.cd.markForCheck(); }).catch(() => null);
    }
  }

  openFile(d: any): void { this.api.fileLink(d.id).then(l => window.open(l.url, '_blank', 'noopener')).catch(e => { this.error = e.message; this.cd.markForCheck(); }); }
  readAgain(d: any): void { this.api.read(d.id).then(() => this.load()).catch(e => { this.error = e.message; this.cd.markForCheck(); }); }

  remove(d: any): void {
    if (!confirm(`Remove "${d.title}"? Its file and everything read from it are deleted. The record of who uploaded and declared it is kept.`)) { return; }
    this.api.remove(d.id).then(() => { delete this.sections[d.id]; this.open = { ...this.open, [d.id]: false }; this.load(); })
      .catch(e => { this.error = e.message; this.cd.markForCheck(); });
  }

  propose(d: any): void {
    const key = this.pick$[d.id];
    if (!key) { return; }
    this.reviewing = { ...this.reviewing, [d.id]: null };
    this.api.propose(d.id, key).then(() => this.load()).catch(e => { this.error = e.message; this.cd.markForCheck(); });
  }

  /** The proposal opened for review: each item's decision as proposed, to change before applying. */
  review(d: any): void {
    if (this.reviewing[d.id]) { this.reviewing = { ...this.reviewing, [d.id]: null }; return; }
    this.reviewing = { ...this.reviewing, [d.id]: { loading: true, d: {} } };
    if (!this.sections[d.id]) { this.api.get(d.id).then(r => { this.sections = { ...this.sections, [d.id]: r.sections || [] }; this.cd.markForCheck(); }).catch(() => null); }
    this.api.proposal(d.id).then(r => {
      const dec: Record<string, any> = {};
      for (const it of r.proposal.items) {
        dec[it.id] = { decision: it.decision, ...(it.kind === 'class' ? { name: it.name } : {}), ...(it.kind === 'measurement' ? { unit: it.unit } : {}),
                       ...(it.kind === 'limit' ? { limit: it.limit, warn: it.warn } : {}) };
      }
      this.reviewing = { ...this.reviewing, [d.id]: { loading: false, p: r.proposal, profile: r.profile, d: dec } };
      this.cd.markForCheck();
    }).catch(e => { this.error = e.message; this.reviewing = { ...this.reviewing, [d.id]: null }; this.cd.markForCheck(); });
  }

  classItems(p: any): any[] { return (p?.items || []).filter((i: any) => i.kind === 'class'); }
  measurementItems(p: any): any[] { return (p?.items || []).filter((i: any) => i.kind === 'measurement'); }
  limitItems(p: any): any[] { return (p?.items || []).filter((i: any) => i.kind === 'limit'); }
  sectionTitles(t: any): string { return (t.sections || []).map((k: string) => t.titles?.[k] || k).join(', '); }

  /** The clause an item came from, to show on hover. */
  clauseText(d: any, src: any): string {
    const s = (this.sections[d.id] || []).find((x: any) => x.number === src?.clause);
    return s ? `${s.number} ${s.title}\n${String(s.text || '').slice(0, 400)}` : `${src?.clause || ''} ${src?.title || ''}`;
  }

  apply(d: any): void {
    const r = this.reviewing[d.id];
    if (!r?.p || !r.profile) { return; }
    this.busy = true; this.cd.markForCheck();
    this.api.apply(d.id, r.profile.version, r.d).then(res => {
      const lines = [...res.changes, ...(res.measurementsAdded ? [`${res.measurementsAdded} measurement${res.measurementsAdded === 1 ? '' : 's'} added to your organisation's own`] : []), ...res.notes];
      this.reviewing = { ...this.reviewing, [d.id]: { ...r, result: [`${r.profile.title} is now v${res.version}.`, ...lines], template: res.template } };
      const p = this.profiles.find(x => x.key === r.profile.key);
      if (p) { p.version = res.version; }
      this.load();
    }).catch(e => { this.error = e.message; }).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  kindLabel(k: string): string { return KINDS.find(x => x.key === k)?.label || k; }

  statusText(d: any): string {
    switch (d.status) {
      case 'waiting-file': return 'Waiting for its file';
      case 'queued': return 'Waiting to be read';
      case 'reading': return 'Reading…';
      case 'failed': return 'Couldn\'t be read';
      case 'removed': return 'Removed';
      case 'refused': return 'Refused: a published standard';
      case 'ready': {
        const c = d.read?.counts || {};
        return `${c.sections ?? 0} clauses · ${c.tables ?? 0} tables${d.read?.pages ? ' · ' + d.read.pages + ' pages' : ''}`;
      }
      default: return d.status;
    }
  }

  signLabel(k: string): string {
    return ({ copyright: 'A publisher\'s copyright line', notice: 'A publisher\'s reproduction notice', licence: 'A licence watermark',
              number: 'A standard\'s number on every page', cover: 'A standard\'s number on its cover' } as Record<string, string>)[k] || k;
  }

  ocrHint(o: any): string {
    const lang = ({ eng: 'English', deu: 'German', fra: 'French', nld: 'Dutch' } as Record<string, string>)[o.language] || o.language || '';
    return `${o.pages - o.skipped - o.failed} scanned page(s) read by OCR${lang ? ' (' + lang + ')' : ''}, confidence ${o.confidence ?? '?'} %`
      + `${o.tables ? ', ' + o.tables + ' ruled table(s)' : ''}. Check values against the file: cells OCR was unsure of are marked in Clauses.`;
  }

  checkHint(it: any): string {
    return it.check === 'unsure'
      ? `Read from a scan, and OCR was unsure of it: check it against page ${it.source.page} of the file before you tick it`
      : `Read from a scan: check it against page ${it.source.page} of the file`;
  }

  doubtful(t: any, r: number, c: number): boolean { return !!t.doubtful?.some((x: number[]) => x[0] === r && x[1] === c); }

  statusHint(d: any): string { return d.status === 'failed' ? d.error || '' : (d.read?.warnings || []).join('; '); }
}
