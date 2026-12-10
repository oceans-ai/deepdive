import { Component, ChangeDetectionStrategy, HostListener, OnDestroy, OnInit } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { Subject } from 'rxjs';
import { debounceTime, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { BLOCKS, EditorService, NOT_IN_BLOCKS, copyBlock } from './editor.service';

const LEVEL: Record<string, string> = { organisation: 'Organisation template', site: 'Site version', inspection: 'This inspection\'s version' };
const BLOCK_LEVEL: Record<string, string> = { organisation: 'Organisation standard block', site: 'Site standard block', asset: 'Asset standard block' };
/** A field key as literal text inside a regular expression: every special character escaped. */
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The report template editor (/dashboard/templates/:id/edit; the reports plan, R3): the sections (blocks dragged in
 * from the palette, reordered, nested in repeating blocks, columns and boxes; their settings beside them), the brand
 * (colours, fonts, logo, cover, header and footer, page), the placeholders (dragged or clicked into text), and a live
 * PDF preview with made-up data or an inspection's. An organisation template's administrators change everything; a
 * site's or an inspection's version changes its sections only (the brand stays the organisation's). Saved as a
 * draft; published from here or the templates page (an inspection's version is in use as saved).
 */
@Component({
  selector: 'app-template-editor',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  providers: [EditorService],
  template: `
    @if (ed.tpl; as t) {
      <div class="te">
        <header class="te__bar">
          <button mat-button class="te__back" (click)="back()" [attr.aria-label]="'Back to ' + backLabel" data-act="back"><mat-icon>arrow_back</mat-icon> {{ backLabel }}</button>
          <input class="te__title" [(ngModel)]="t.title" (ngModelChange)="ed.changed()" aria-label="Template name" [readonly]="!mayChange" data-part="title">
          <span class="dd-status" data-part="level">{{ levelText }}</span>
          <span class="te__state" data-part="state">{{ stateText }}</span>
          <span class="te__spacer"></span>
          <button mat-button (click)="tab = 0; addOpen = true; tour.start()" data-act="tour" title="A short tour of the editor"><mat-icon>tour</mat-icon> Show me around</button>
          @if (mayChange) {
            <button mat-icon-button (click)="ed.undo()" [disabled]="!ed.canUndo" aria-label="Undo" title="Undo (Ctrl+Z)" data-act="undo"><mat-icon>undo</mat-icon></button>
            <button mat-icon-button (click)="ed.redo()" [disabled]="!ed.canRedo" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" data-act="redo"><mat-icon>redo</mat-icon></button>
            <button mat-stroked-button (click)="save()" [disabled]="!dirty || saving" data-act="save"><mat-icon>save</mat-icon> Save</button>
            @if (info.level !== 'inspection') {
              <button mat-flat-button color="primary" (click)="publish()" [disabled]="saving || (!dirty && !info.changedSincePublished && info.version)" data-act="publish">
                <mat-icon>publish</mat-icon> Publish{{ info.version ? ' v' + (info.version + 1) : '' }}</button>
            }
          }
        </header>
        <app-editor-tour #tour [kind]="ed.kind"></app-editor-tour>
        <div class="te__cols">
          <aside class="te__left">
            <mat-tab-group [(selectedIndex)]="tab" animationDuration="0ms" mat-stretch-tabs="false">
              <mat-tab label="Sections">
                <div class="te__pane te__pane--split">
                  @if (mayChange) {
                    <div class="te__add" data-part="add-panel">
                    <h4 class="area--fold" (click)="addOpen = !addOpen" tabindex="0" (keydown.enter)="addOpen = !addOpen" [attr.aria-expanded]="addOpen" data-act="fold-add"
                        title="Drag a block into the outline, or click one to add it after the chosen block">
                      <mat-icon>{{ addOpen ? 'expand_more' : 'chevron_right' }}</mat-icon>Add <span class="hint">drag in, or click to add after the chosen block</span></h4>
                    @if (addOpen && recipes.length) {
                      <div class="pal__mode" role="tablist" aria-label="Add blocks or ready-made sections">
                        <button type="button" role="tab" [class.on]="addMode === 'blocks'" [attr.aria-selected]="addMode === 'blocks'" (click)="addMode = 'blocks'" data-act="add-blocks">Blocks</button>
                        <button type="button" role="tab" [class.on]="addMode === 'sections'" [attr.aria-selected]="addMode === 'sections'" (click)="addMode = 'sections'" data-act="add-sections">Ready-made sections</button>
                      </div>
                    }
                    @if (addOpen && addMode === 'sections') {
                      <div class="rec" data-part="recipes">
                        @for (r of recipes; track r.key) {
                          <button type="button" class="rec__item" (click)="addRecipe(r)" [title]="r.description" [attr.data-recipe]="r.key">
                            <b>{{ r.title }}</b><span>{{ r.description }}</span></button>
                        }
                      </div>
                    }
                    <div class="pal" [hidden]="!addOpen || addMode === 'sections'" cdkDropList id="palette" [cdkDropListConnectedTo]="ed.listIds" cdkDropListSortingDisabled [cdkDropListEnterPredicate]="ed.noEnter">
                      @for (b of blocks; track b.type) {
                        <button type="button" class="pal__item" cdkDrag [cdkDragData]="{ new: b.type }" (click)="addFromPalette(b.type)" [title]="b.hint" [attr.data-palette]="b.type">
                          <mat-icon>{{ b.icon }}</mat-icon>{{ b.label }}
                          <div class="pal__ghost" *cdkDragPlaceholder><mat-icon>{{ b.icon }}</mat-icon>{{ b.label }}</div>
                        </button>
                      }
                    </div>
                    </div>
                  }
                  <div class="te__outline" cdkScrollable data-part="outline">
                  @if (info.level === 'organisation' && !ed.isBlock) {
                    @for (a of brandAreas; track a.key) {
                      <h4 class="area area--fold" [attr.data-area]="a.key" (click)="open[a.key] = !open[a.key]" tabindex="0" (keydown.enter)="open[a.key] = !open[a.key]"
                          [attr.aria-expanded]="!!open[a.key]">
                        <mat-icon>{{ open[a.key] ? 'expand_more' : 'chevron_right' }}</mat-icon>{{ a.title }} <span class="hint">{{ a.hint }} · {{ t.brand[a.key].length }}</span></h4>
                      @if (open[a.key]) { <app-block-list [blocks]="t.brand[a.key]" [listId]="a.key" [readOnly]="!ed.brandEditable"></app-block-list> }
                    }
                  }
                  <h4 class="area" data-area="body">{{ ed.isBlock ? 'The block' : 'The report' }} <span class="hint">{{ ed.isBlock ? 'what it puts into a report' : 'its sections, after the cover' }}</span></h4>
                  <app-block-list [blocks]="t.body" listId="body" [readOnly]="!mayChange"></app-block-list>
                  </div>
                </div>
              </mat-tab>
              @if (ed.kind === 'daily') {
                <mat-tab label="Fields">
                  <div class="te__pane" data-part="extra-fields">
                    <p class="hint">Fields of your own the daily report's form asks for, besides its usual ones (the day, crew, time log, safety…). Each is a
                      placeholder you can put in the report: <span class="mono">{{ '{{' }}day.extra.…{{ '}}' }}</span>.</p>
                    @for (x of extraFields; track $index; let i = $index; let first = $first; let last = $last) {
                      <div class="xf" [attr.data-extra]="x.key">
                        <div class="xf__row">
                          <input class="find" [(ngModel)]="x.label" (ngModelChange)="extraLabel(x)" placeholder="Label, e.g. Permit holder" aria-label="Label" [readonly]="!mayChange" data-prop="extra-label">
                          <select class="find xf__type" [(ngModel)]="x.type" (ngModelChange)="ed.changed()" aria-label="Kind of field" [disabled]="!mayChange" data-prop="extra-type">
                            @for (k of extraTypes; track k[0]) { <option [value]="k[0]">{{ k[1] }}</option> }
                          </select>
                        </div>
                        @if (x.type === 'choice') {
                          <input class="find" [ngModel]="(x.options || []).join(', ')" (ngModelChange)="x.options = splitChoices($event); ed.changed()"
                                 placeholder="Choices, separated by commas" aria-label="Choices" [readonly]="!mayChange" data-prop="extra-options">
                        }
                        <div class="xf__row xf__foot">
                          <span class="mono" [title]="'Placeholder: day.extra.' + x.key">day.extra.{{ x.key }}</span>
                          <label class="xf__req"><input type="checkbox" [(ngModel)]="x.required" (ngModelChange)="ed.changed()" [disabled]="!mayChange"> Required</label>
                          @if (mayChange) {
                            <button type="button" class="xf__b" (click)="moveExtra(i, -1)" [disabled]="first" aria-label="Move up"><mat-icon>arrow_upward</mat-icon></button>
                            <button type="button" class="xf__b" (click)="moveExtra(i, 1)" [disabled]="last" aria-label="Move down"><mat-icon>arrow_downward</mat-icon></button>
                            <button type="button" class="xf__b" (click)="removeExtra(i)" aria-label="Remove field" data-act="remove-extra"><mat-icon>close</mat-icon></button>
                          }
                        </div>
                      </div>
                    } @empty { <p class="hint">None yet.</p> }
                    @if (mayChange) { <button mat-stroked-button type="button" (click)="addExtra()" data-act="add-extra"><mat-icon>add</mat-icon> Add a field</button> }
                  </div>
                </mat-tab>
              }
              @if (!ed.isBlock) {
                <mat-tab label="Brand">
                  <div class="te__pane"><app-brand-panel [templateId]="id" [fonts]="ed.catalogue?.fonts || []"></app-brand-panel></div>
                </mat-tab>
              }
              <mat-tab label="Placeholders">
                <div class="te__pane">
                  <p class="hint">Drag one into a text, or click into a text box first and then click one. Each shows what it puts in for
                    {{ source === 'sample' ? 'the made-up data' : 'the inspection chosen for the preview' }}.</p>
                  <input class="find" [(ngModel)]="find" placeholder="Find a detail, e.g. client, date, logo" aria-label="Find a placeholder">
                  @for (g of placeholderGroups; track g.title) {
                    <h4>{{ g.title }}</h4>
                    <div class="chips">
                      @for (f of g.fields; track f.key) {
                        <span class="chip" draggable="true" (dragstart)="dragPlaceholder($event, f.key)" (mousedown)="$event.preventDefault()" (click)="clickPlaceholder(f.key)"
                              [title]="values[f.key] ? f.label + ': ' + values[f.key] : f.label"
                              [attr.data-placeholder]="f.key">{{ f.label }}@if (values[f.key]) { <em class="chip__v">{{ values[f.key] }}</em> }</span>
                      }
                    </div>
                  }
                </div>
              </mat-tab>
            </mat-tab-group>
          </aside>
          <section class="te__props" aria-label="Block settings"><app-block-props [templateId]="id" [readOnly]="!mayChange || (!ed.brandEditable && inBrand)"></app-block-props></section>
          <section class="te__preview" aria-label="Preview">
            <div class="te__pbar">
              <mat-button-toggle-group [(ngModel)]="source" (change)="preview()" aria-label="Data for the preview">
                <mat-button-toggle value="sample">Sample data</mat-button-toggle>
                <mat-button-toggle value="inspection" [disabled]="!inspections.length">An inspection</mat-button-toggle>
              </mat-button-toggle-group>
              @if (source === 'inspection') {
                <select class="find pick" [(ngModel)]="inspectionId" (ngModelChange)="preview()" aria-label="Inspection">
                  @for (p of inspections; track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select>
              }
              <span class="te__spacer"></span>
              <button mat-icon-button (click)="preview()" aria-label="Refresh the preview" title="Refresh" data-act="refresh"><mat-icon>refresh</mat-icon></button>
            </div>
            @if (problem) { <p class="err" data-part="problem">{{ problem }}</p> }
            @if (pages || checks.length) {
              <details class="checks" data-part="checks" [open]="checksOpen" (toggle)="checksOpen = $any($event.target).open">
                <summary>@if (fixCount) { <mat-icon class="checks__warn">error_outline</mat-icon> {{ fixCount }} to look at }
                  @else { <mat-icon class="checks__ok">check_circle</mat-icon> Looks good }
                  @if (infoCount) { <span class="hint"> · {{ infoCount }} note{{ infoCount === 1 ? '' : 's' }}</span> }</summary>
                <ul>
                  @for (c of checks; track c.text) {
                    <li [class.is-fix]="c.level === 'fix'" [attr.data-check]="c.key">
                      <mat-icon>{{ c.level === 'fix' ? 'error_outline' : 'info' }}</mat-icon><span>{{ c.text }}</span>
                      @for (a of c.acts || []; track a.label) { <button mat-button type="button" (click)="a.run()" [attr.data-fix]="a.label">{{ a.label }}</button> }
                    </li>
                  }
                </ul>
              </details>
            }
            <div class="te__frame">
              @if (busy) { <div class="te__busy"><mat-spinner diameter="24"></mat-spinner></div> }
              @if (pdfUrl) { <iframe [src]="pdfUrl" title="Preview" data-part="pdf"></iframe> }
            </div>
            @if (pages) { <p class="hint" data-part="pages">{{ pages }} pages · {{ source === 'sample' ? 'made-up data' : 'the inspection data' }}</p> }
          </section>
        </div>
      </div>
    } @else { <div class="ws-page"><p class="hint">{{ error || 'Loading…' }}</p></div> }`,
  styles: [`
    .te { display: grid; grid-template-rows: auto 1fr; height: calc(100vh - 56px); background: var(--dd-bg, transparent); }
    .te__bar { display: flex; align-items: center; gap: 8px; padding: 6px 12px; border-bottom: 1px solid var(--dd-line); background: var(--dd-surface); flex-wrap: wrap; }
    .te__title { font: inherit; font-size: 1.05rem; font-weight: 600; border: 1px solid transparent; border-radius: 4px; padding: 4px 6px; background: transparent; color: var(--dd-ink); min-width: 240px; }
    .te__title:hover, .te__title:focus { border-color: var(--dd-line); outline: none; }
    .te__state { font-size: 0.84rem; color: var(--dd-ink-2); }
    .te__spacer { flex: 1; }
    .te__bar mat-icon { vertical-align: -5px; }
    .te__cols { display: grid; grid-template-columns: minmax(280px, 340px) minmax(280px, 360px) minmax(0, 1fr); min-height: 0; }
    @media (max-width: 1100px) { .te__cols { grid-template-columns: 1fr; } .te { height: auto; } }
    .te__left, .te__props { border-right: 1px solid var(--dd-line); overflow-y: auto; overflow-x: hidden; min-height: 0; background: var(--dd-surface); }
    .te__props { padding: 12px; }
    .te__pane { padding: 8px 12px 24px; }
    .xf { border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); padding: 6px; margin-bottom: 6px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
    .xf__row { display: flex; gap: 4px; align-items: center; }
    .xf__row .find { flex: 1; min-width: 0; width: auto; }
    .xf__row .xf__type { width: 118px; flex: none; box-sizing: border-box; }
    .xf__row .find { box-sizing: border-box; }
    .xf__foot { font-size: 0.78rem; color: var(--dd-ink-2); }
    .xf__foot .mono { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .xf__req { display: inline-flex; gap: 3px; align-items: center; }
    .xf__b { border: 0; background: transparent; color: var(--dd-ink-2); width: 22px; height: 22px; padding: 0; cursor: pointer; }
    .xf__b mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .mono { font-family: var(--dd-font-mono); }
    /* the Add panel stays in view; only the outline scrolls under it */
    .te__left { display: flex; flex-direction: column; overflow: hidden; }
    .te__left mat-tab-group { flex: 1; min-height: 0; }
    :host ::ng-deep .te__left .mat-mdc-tab-body-wrapper { flex: 1; min-height: 0; }
    .te__pane--split { height: 100%; display: flex; flex-direction: column; padding-bottom: 0; box-sizing: border-box; }
    .te__add { flex: none; padding-bottom: 8px; border-bottom: 1px solid var(--dd-line); }
    .te__add h4 { margin-top: 4px; white-space: nowrap; overflow: hidden; }
    .te__add h4 .hint { overflow: hidden; text-overflow: ellipsis; }
    .te__outline { flex: 1; min-height: 0; overflow-y: auto; padding: 0 2px 24px 0; }
    @media (max-width: 1100px) { .te__left { overflow: visible; } .te__outline { overflow: visible; } }
    h4 { font-size: 0.78rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); margin: 12px 0 6px; }
    h4.area { color: var(--dd-ink); border-top: 1px solid var(--dd-line); padding-top: 10px; }
    h4 .hint { text-transform: none; letter-spacing: 0; font-weight: 400; }
    .area--fold { cursor: pointer; display: flex; align-items: center; gap: 2px; }
    .area--fold mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .area--fold .hint { margin-left: 4px; }
    .hint { color: var(--dd-ink-2); font-size: 0.8rem; }
    .pal { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
    .pal__mode { display: flex; gap: 2px; margin-bottom: 6px; border-bottom: 1px solid var(--dd-line); }
    .pal__mode button { border: 0; background: transparent; padding: 4px 8px; font: inherit; font-size: 0.8rem; color: var(--dd-ink-2); cursor: pointer; border-bottom: 2px solid transparent; }
    .pal__mode button.on { color: var(--dd-primary); border-bottom-color: var(--dd-primary); font-weight: 600; }
    .rec { display: grid; gap: 4px; max-height: 260px; overflow-y: auto; }
    .rec__item { display: grid; gap: 1px; text-align: left; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface);
      color: var(--dd-ink); padding: 5px 8px; font: inherit; font-size: 0.82rem; cursor: pointer; }
    .rec__item:hover { background: var(--dd-raised); border-color: var(--dd-primary); }
    .rec__item span { font-size: 0.74rem; color: var(--dd-ink-2); }
    .pal__item { display: flex; align-items: center; gap: 6px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink);
      padding: 3px 7px; font: inherit; font-size: 0.8rem; cursor: grab; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .pal__item:hover { background: var(--dd-raised); }
    .pal__item mat-icon { font-size: 18px; width: 18px; height: 18px; color: var(--dd-primary); }
    .pal__ghost { display: flex; align-items: center; gap: 6px; border: 1px dashed var(--dd-line); border-radius: var(--dd-radius-sm); padding: 5px 8px;
      font-size: 0.84rem; color: var(--dd-ink-2); opacity: .6; }
    .pal__ghost mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .find { width: 100%; height: 32px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); padding: 0 8px; font: inherit; font-size: 0.86rem; }
    .pick { width: 260px; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { font-size: 0.8rem; border: 1px solid var(--dd-line); border-radius: 12px; padding: 2px 9px; cursor: grab; background: var(--dd-raised); user-select: none; }
    .chip:hover { border-color: var(--dd-primary); }
    .chip__v { font-style: normal; color: var(--dd-ink-2); margin-left: 5px; max-width: 160px; display: inline-block; overflow: hidden; text-overflow: ellipsis;
      white-space: nowrap; vertical-align: bottom; font-size: 0.74rem; }
    .chip__v::before { content: '· '; }
    .checks { border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); padding: 4px 8px; font-size: 0.84rem; }
    .checks summary { cursor: pointer; display: flex; align-items: center; gap: 4px; }
    .checks summary mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .checks__ok { color: var(--dd-ok, #2e7d32); } .checks__warn { color: var(--dd-warn, #b26a00); }
    .checks ul { list-style: none; margin: 6px 0 2px; padding: 0; display: grid; gap: 2px; max-height: 180px; overflow-y: auto; }
    .checks li { display: flex; align-items: center; gap: 6px; }
    .checks li mat-icon { font-size: 16px; width: 16px; height: 16px; color: var(--dd-ink-2); flex: none; }
    .checks li.is-fix mat-icon { color: var(--dd-warn, #b26a00); }
    .checks li span { flex: 1; }
    .checks li button { flex: none; }
    .te__preview { display: flex; flex-direction: column; min-height: 0; padding: 8px 12px; gap: 6px; }
    .te__pbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .te__frame { position: relative; flex: 1; min-height: 420px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-viewer); }
    .te__frame iframe { width: 100%; height: 100%; border: 0; border-radius: var(--dd-radius); }
    .te__busy { position: absolute; top: 8px; right: 8px; }
    .err { color: var(--dd-critical); font-size: 0.86rem; margin: 0; }
    .warnbox { font-size: 0.84rem; color: var(--dd-ink-2); }
    .warnbox summary { cursor: pointer; }
    .warnbox ul { columns: 2; margin: 4px 0 0; padding-left: 18px; }
    ::ng-deep .te .mat-mdc-tab-body-wrapper { min-height: 0; }
  `],
})
export class TemplateEditorComponent implements OnInit, OnDestroy {
  id = '';
  info: any = null;
  error = '';
  tab = 0;
  get blocks() { return this.ed.isBlock ? BLOCKS.filter(b => !NOT_IN_BLOCKS.includes(b.type)) : BLOCKS; }
  brandAreas = [{ key: 'cover', title: 'Cover', hint: 'the first page' }, { key: 'coverFoot', title: 'Foot of the cover', hint: 'e.g. the revision table' },
                { key: 'header', title: 'Header', hint: 'on every page after the cover' }, { key: 'footer', title: 'Footer', hint: 'above the confidentiality line' }];
  /** Which of the cover, header and footer outlines are open (folded at first: the report's sections come first). */
  open: Record<string, boolean> = {};
  mayChange = false;
  dirty = false;
  saving = false;
  find = '';
  source: 'sample' | 'inspection' = 'sample';
  inspectionId = '';
  busy = false;
  problem = '';
  warnings: string[] = [];
  pages = 0;
  pdfUrl: SafeResourceUrl | null = null;
  private objectUrl = '';
  private run = 0;
  private destroy$ = new Subject<void>();

  constructor(public ed: EditorService, private backend: BackendService, private ui: UiService, private route: ActivatedRoute, private router: Router,
              private sanitizer: DomSanitizer, private toastr: ToastrService, private confirm: ConfirmDialog) { }

  private get api() { return this.backend.platformApi.templates; }

  get levelText(): string { return (this.ed.isBlock ? BLOCK_LEVEL : LEVEL)[this.info?.level] || ''; }
  get stateText(): string {
    if (this.saving) { return 'Saving…'; }
    if (this.dirty) { return 'Unsaved changes'; }
    if (this.info?.level === 'inspection') { return 'Saved · in use for this inspection'; }
    if (!this.info?.version) { return 'Draft, not published'; }
    return this.info.changedSincePublished ? `Published v${this.info.version} · saved changes not published` : `Published v${this.info.version}`;
  }
  /** The chosen block is in the cover, header or footer (the brand's). */
  get inBrand(): boolean { return !!this.ed.selectedId && this.ed.selectedArea !== 'body'; }
  get inspections(): any[] { return (this.ui.allProjects || []).filter((p: any) => !p.deleted); }

  get placeholderGroups(): { title: string, fields: any[] }[] {
    const cat = this.ed.catalogue;
    if (!cat) { return []; }
    const q = this.find.trim().toLowerCase();
    const has = (f: any) => !q || f.label.toLowerCase().includes(q) || f.key.toLowerCase().includes(q);
    const items = this.ed.collections.map((c: any) => ({ title: `Each ${c.item} (inside “Repeat for each ${c.item}”)`,
      fields: c.fields.map((f: any) => ({ key: `${c.item}.${f.key}`, label: f.label })).filter(has) }));
    const levels = this.ed.levelTitles.map(([l, title]) => ({ title, fields: this.ed.fields.filter((f: any) => f.level === l && f.type !== 'image').filter(has) }));
    const scoped = this.ed.selectedScope.length ? items.filter((g: any) => this.ed.selectedScope.some(s => g.title.startsWith(`Each ${this.ed.collection(s)?.item} `))) : [];
    return [...scoped, ...levels, ...items.filter((g: any) => !scoped.includes(g))].filter(g => g.fields.length);
  }

  ngOnInit(): void {
    this.id = this.route.snapshot.paramMap.get('templateId') || '';
    Promise.all([this.api.catalogue(this.backend.ORG_SETTINGS?.id), this.api.get(this.id)]).then(([cat, info]) => {
      this.ed.catalogue = cat;
      this.info = info;
      this.mayChange = !!info.mayChange && info.status !== 'retired';
      this.ed.isBlock = info.kind === 'block';
      this.ed.orgId = info.orgId || '';
      this.ed.brandEditable = this.mayChange && info.level === 'organisation' && !this.ed.isBlock;
      const t = info.draft;
      t.brand.coverStyle = t.brand.coverStyle || { frame: true };
      t.brand.headerStyle = t.brand.headerStyle || {};
      t.brand.footerStyle = t.brand.footerStyle || {};
      t.brand.coverFoot = t.brand.coverFoot || [];
      this.ed.load(t);
      // made with the wizard: previewed with one of the organisation's inspections at once
      if (this.route.snapshot.queryParamMap.get('preview') === 'inspection' && this.inspections.length) { this.source = 'inspection'; }
      this.savedExtras = (t.extraFields || []).map((x: any) => x.key);
      this.preview();
    }).catch(e => this.error = e.message);
    this.ed.changes.pipe(takeUntil(this.destroy$)).subscribe(() => { this.dirty = true; });
    this.ed.changes.pipe(debounceTime(1200), takeUntil(this.destroy$)).subscribe(() => this.preview());
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); } }

  @HostListener('window:beforeunload', ['$event'])
  unload(e: BeforeUnloadEvent): void { if (this.dirty) { e.preventDefault(); e.returnValue = ''; } }

  @HostListener('document:keydown', ['$event'])
  keys(e: KeyboardEvent): void {
    const inText = /input|textarea|select/i.test((e.target as HTMLElement)?.tagName || '') || (e.target as HTMLElement)?.isContentEditable;
    if (inText || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || !this.mayChange) { return; }
    e.preventDefault();
    if (e.shiftKey) { this.ed.redo(); } else { this.ed.undo(); }
  }

  // ---------- a daily template's own form fields
  readonly extraTypes = [['text', 'Short text'], ['long', 'Paragraphs'], ['number', 'Number'], ['date', 'Date'], ['choice', 'Choice from a list'], ['yesno', 'Yes / no']];
  get extraFields(): any[] { return this.ed.tpl?.extraFields || []; }
  addExtra(): void {
    const t = this.ed.tpl;
    t.extraFields = [...(t.extraFields || []), { key: this.keyFor('field'), label: '', type: 'text' }];
    this.ed.changed();
  }
  /** A new field's key follows its label until the template is saved with it (placeholders already using it keep working after). */
  extraLabel(x: any): void {
    if (!this.savedExtras.includes(x.key)) { x.key = this.keyFor(x.label || 'field', x); }
    this.ed.changed();
  }
  /** Keys of extra fields the saved template has (they stay as they are: placeholders may use them). */
  savedExtras: string[] = [];
  private keyFor(label: string, self?: any): string {
    const words = String(label).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 5);
    let base = (words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('') || 'field').replace(/^[0-9]+/, '') || 'field';
    base = base.slice(0, 36);
    const taken = new Set(this.extraFields.filter(x => x !== self).map(x => x.key));
    let k = base, n = 2;
    while (taken.has(k)) { k = `${base}${n++}`; }
    return k;
  }
  splitChoices(v: string): string[] { return String(v || '').split(',').map(x => x.trim()).filter(Boolean); }
  moveExtra(i: number, by: number): void {
    const list = this.extraFields, j = i + by;
    if (j < 0 || j >= list.length) { return; }
    [list[i], list[j]] = [list[j], list[i]];
    this.ed.changed();
  }
  removeExtra(i: number): void { this.extraFields.splice(i, 1); this.ed.changed(); }

  /** The Add panel open (it can be folded away to give the outline more room). */
  addOpen = true;
  // ---------- what the preview found (R7): values for the placeholder picker, checks with their fixes
  values: Record<string, string> = {};
  unknown: string[] = [];
  missing: string[] = [];
  counts: Record<string, number> = {};
  checksOpen = false;
  isItem(key: string): boolean { return this.ed.collections.some((c: any) => key.startsWith(`${c.item}.`)); }
  get fixCount(): number { return this.checks.filter(c => c.level === 'fix').length; }
  get infoCount(): number { return this.checks.filter(c => c.level === 'info').length; }

  /** Every block of the report (and of the brand's areas when they can change), with the list it is in and the
   *  collections it repeats in. */
  private allBlocks(): { b: any, list: any[], scope: string[] }[] {
    const out: { b: any, list: any[], scope: string[] }[] = [];
    const walk = (list: any[], scope: string[]) => (list || []).forEach(b => {
      out.push({ b, list, scope });
      if (b.type === 'repeat') { walk(b.blocks, [...scope, b.source]); }
      if (b.type === 'box') { walk(b.blocks, scope); }
      if (b.type === 'columns') { b.columns.forEach((c: any) => walk(c.blocks, scope)); }
    });
    walk(this.ed.tpl?.body || [], []);
    return out;
  }
  private uses(b: any, key: string): boolean {
    const tok = new RegExp(`\\{\\{\\s*${literal(key)}\\s*\\}\\}`);
    return (b.type === 'text' && tok.test(b.html || '')) || (b.type === 'heading' && tok.test(b.text || ''))
      || (b.type === 'fields' && (b.rows || []).some((r: any) => r.field === key)) || b.when === key || (b.type === 'image' && b.field === key);
  }
  showBlock(id: string): void {
    this.tab = 0;
    this.ed.selectBlock(id);
    setTimeout(() => document.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
  }
  private get brandTab(): number { return this.ed.kind === 'daily' ? 2 : 1; }

  get checks(): { key: string, level: 'fix' | 'info', text: string, acts?: { label: string, run: () => void }[] }[] {
    const t = this.ed.tpl;
    if (!t) { return []; }
    const out: any[] = [];
    const blocks = this.allBlocks();
    if (!(t.body || []).length) {
      out.push({ key: 'empty', level: 'fix', text: 'The report has no sections yet.', acts: [{ label: 'Add ready-made sections', run: () => { this.tab = 0; this.addOpen = true; this.addMode = 'sections'; } }] });
    }
    for (const k of this.unknown) {
      const at = blocks.find(x => this.uses(x.b, k));
      const acts: any[] = [];
      if (at) { acts.push({ label: 'Show me', run: () => this.showBlock(at.b.id) }); }
      if (at && (at.b.type === 'text' || at.b.type === 'heading')) {
        acts.push({ label: 'Remove it', run: () => {
          const tok = new RegExp(`\\{\\{\\s*${literal(k)}\\s*\\}\\}`, 'g');
          if (at.b.type === 'text') { at.b.html = at.b.html.replace(tok, ''); } else { at.b.text = at.b.text.replace(tok, ''); }
          this.unknown = this.unknown.filter(u => u !== k);
          this.warnings = this.warnings.filter(w => !w.includes(`{{${k}}}`));
          this.ed.changed();
        } });
      }
      out.push({ key: `unknown:${k}`, level: 'fix', text: `“{{${k}}}” isn't a detail reports know${at ? '' : ' (in the brand areas)'}: it shows nothing.`, acts });
    }
    for (const x of blocks) {
      const b = x.b;
      if (b.type === 'text' && /Write here\./.test(b.html || '')) {
        out.push({ key: `default:${b.id}`, level: 'fix', text: 'A text still has its example wording.', acts: [{ label: 'Show me', run: () => this.showBlock(b.id) }] });
      }
      if (b.type === 'heading' && b.text === 'New section') {
        out.push({ key: `heading:${b.id}`, level: 'fix', text: 'A heading is still called “New section”.', acts: [{ label: 'Show me', run: () => this.showBlock(b.id) }] });
      }
      if (['finding-image', 'timeline'].includes(b.type) && !x.scope.includes('findings')) {
        const rep = blocks.find(y => y.b.type === 'repeat' && y.b.source === 'findings');
        const acts: any[] = [{ label: 'Show me', run: () => this.showBlock(b.id) }];
        if (rep) { acts.push({ label: 'Move it into “For each finding”', run: () => { x.list.splice(x.list.indexOf(b), 1); rep.b.blocks.push(b); this.ed.changed(); this.showBlock(b.id); } }); }
        out.push({ key: `scope:${b.id}`, level: 'fix', text: `A ${b.type === 'timeline' ? 'timeline' : 'finding image'} is outside “For each finding”: it shows nothing.`, acts });
      }
      const src = ['table', 'repeat', 'gallery'].includes(b.type) ? b.source : null;
      if (src && this.pages && this.counts[src] === 0) {
        const label = this.ed.collection(src)?.label || src;
        out.push({ key: `none:${b.id}`, level: 'info', text: `${label}: none ${this.source === 'sample' ? 'in the made-up data' : 'for this inspection'}${b.empty ? `, so it says “${b.empty}”` : b.when ? ', so it is left out' : ''}.`,
                   acts: [{ label: 'Show me', run: () => this.showBlock(b.id) }] });
      }
    }
    const usesOrgLogo = JSON.stringify(t.brand || {}).includes('org.logo');
    if (this.ed.brandEditable && usesOrgLogo && !t.brand?.logo && this.pages && !this.values['org.logo']) {
      out.push({ key: 'logo', level: 'fix', text: 'The cover and header show your logo, but there is none yet.', acts: [{ label: 'Add a logo', run: () => this.tab = this.brandTab }] });
    }
    if (this.source === 'inspection' && this.missing.length) {
      const names = this.missing.slice(0, 6).map(k => this.ed.fieldLabel(k)).join(', ');
      out.push({ key: 'missing', level: 'info', text: `${this.missing.length} detail${this.missing.length === 1 ? ' has' : 's have'} no value for this inspection: ${names}${this.missing.length > 6 ? '…' : ''}. Fill them in where they come from (the asset, site, client or inspection), or leave them: they show blank.` });
    }
    // a Word file brought in: what didn't come in (until it is saved)
    (this.info?.importNotes || []).forEach((note: string, i: number) => out.push({ key: `import:${i}`, level: 'info', text: note }));
    // fixed wording that is one of the inspection's details: offered as its placeholder
    out.push(...this.matches(blocks));
    for (const w of this.warnings.filter(w => !/placeholder|no value|isn't a field/i.test(w))) { out.push({ key: `w:${w}`, level: 'info', text: w }); }
    return out;
  }

  /** Texts and headings whose fixed wording is a detail of the previewed data (a finished report brought in from
   *  Word): each offered as its placeholder, so it fills in for every report. */
  private matches(blocks: { b: any }[]): any[] {
    const out: any[] = [];
    if (!this.pages) { return out; }
    const plain = (h: string) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
    const fields = this.ed.fields.filter((f: any) => !['image', 'number', 'rich'].includes(f.type) && !f.key.startsWith('report.') && !f.key.startsWith('summary.'));
    const values = fields.map((f: any) => ({ f, v: this.values[f.key] })).filter((x: any) => x.v && x.v.length >= 4 && x.v.length < 80 && !/^[\d\s.,:-]+$/.test(x.v))
      .sort((a: any, b: any) => b.v.length - a.v.length);
    for (const { b } of blocks) {
      if (b.type !== 'text' && b.type !== 'heading') { continue; }
      const txt = plain(b.type === 'text' ? b.html : b.text);
      let here = 0;
      for (const { f, v } of values) {
        if (!txt.includes(v) || out.length >= 12 || here >= 4) { continue; }
        here++;
        const key = f.key;
        out.push({ key: `match:${b.id}:${key}`, level: 'fix', text: `“${v}” is your ${f.label.toLowerCase()} here: as a placeholder it fills in for each report.`,
          acts: [{ label: 'Show me', run: () => this.showBlock(b.id) }, { label: `Use {{${key}}}`, run: () => {
            const re = new RegExp(v.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&').replace(/&/g, '(?:&|&amp;)'), 'g');
            if (b.type === 'text') { b.html = b.html.replace(re, `{{${key}}}`); } else { b.text = b.text.replace(re, `{{${key}}}`); }
            this.ed.changed();
          } }] });
      }
    }
    return out;
  }

  // ---------- ready-made sections (R7: reports/recipes.ts)
  addMode: 'blocks' | 'sections' = 'blocks';
  get recipes(): any[] {
    const kind = this.ed.kind === 'daily' ? 'daily' : 'inspection';
    // the general ones and the organisation's industry packs' (packs plan, P3)
    const packs: string[] = this.backend.ORG_SETTINGS?.packs || ['generic'];
    return (this.ed.catalogue?.recipes || []).filter((r: any) => r.kind === kind && !(this.ed.isBlock && r.key === 'contents') && (!r.pack || packs.includes(r.pack)));
  }
  /** A ready-made section's blocks, after the chosen block (in its list), else at the end of the report. */
  addRecipe(r: any): void {
    const at = this.ed.selectedId ? this.ed.find(this.ed.selectedId) : null;
    const list = at && at.area === 'body' ? at.list : this.ed.tpl.body;
    const copies = r.blocks.map((b: any) => copyBlock(b));
    const i = at && at.list === list ? at.index + 1 : list.length;
    list.splice(i, 0, ...copies);
    this.ed.selectBlock(copies[0].id);
    this.ed.changed();
    this.toastr.success('', `“${r.title}” added`);
  }

  addFromPalette(type: string): void {
    const at = this.ed.selectedId ? this.ed.find(this.ed.selectedId) : null;
    this.ed.add(type, at && (at.area === 'body' || this.ed.brandEditable) ? at.list : this.ed.tpl.body);
  }

  dragPlaceholder(e: DragEvent, key: string): void { e.dataTransfer?.setData('text/plain', `{{${key}}}`); }
  clickPlaceholder(key: string): void {
    if (!this.ed.insertPlaceholder(key)) { this.toastr.info('', 'Click into a text box first, then the placeholder'); }
  }

  private payload(): any {
    const t = this.ed.tpl;
    return this.info.level === 'organisation' && !this.ed.isBlock ? t
      : { title: t.title, body: t.body, ...(t.kind === 'daily' ? { extraFields: t.extraFields || [] } : {}) };
  }

  save(): Promise<boolean> {
    this.saving = true;
    return this.api.save(this.id, this.payload())
      .then(() => this.api.get(this.id)).then(info => {
        this.info = { ...info, draft: undefined }; this.dirty = false; this.savedExtras = (this.ed.tpl.extraFields || []).map((x: any) => x.key); return true; })
      .catch(e => { this.toastr.error('', e.message); return false; })
      .finally(() => this.saving = false);
  }

  publish(): void {
    (this.dirty ? this.save() : Promise.resolve(true)).then(ok => {
      if (!ok) { return; }
      this.saving = true;
      this.api.publish(this.id).then(r => {
        this.toastr.success('', r.changed ? `Published as version ${r.version}` : 'Nothing new to publish');
        return this.api.get(this.id).then(info => this.info = { ...info, draft: undefined });
      }).catch(e => this.toastr.error('', e.message)).finally(() => this.saving = false);
    });
  }

  /** Where Back goes, as people call it: the page that opened the editor (?backLabel=), else its list. */
  get backLabel(): string {
    const q = this.route.snapshot.queryParamMap;
    const to = q.get('back') || '';
    return q.get('backLabel') || (to.endsWith('/admin/blocks') || (!to && this.ed.isBlock) ? 'Standard blocks' : to && !to.endsWith('/admin/templates') ? 'the previous page' : 'Report templates');
  }
  back(): void {
    const go = () => {
      const to = this.route.snapshot.queryParamMap.get('back');
      this.dirty = false;
      this.router.navigateByUrl(to && to.startsWith('/dashboard/') ? to : this.ed.isBlock ? '/dashboard/admin/blocks' : '/dashboard/admin/templates');
    };
    if (!this.dirty) { go(); return; }
    this.confirm.open('Leave without saving your changes?', { title: 'Unsaved changes', trueButtonTitle: 'Leave' }).afterClosed().subscribe(yes => { if (yes) { go(); } });
  }

  preview(): void {
    if (!this.ed.tpl) { return; }
    if (this.source === 'inspection' && !this.inspectionId) { this.inspectionId = this.inspections[0]?.id || ''; }
    const mine = ++this.run;
    this.busy = true;
    this.api.render({ template: this.ed.tpl, format: 'pdf', orgId: this.ed.orgId, withValues: true, ...(this.source === 'inspection' && this.inspectionId ? { inspectionId: this.inspectionId } : {}) } as any)
      .then(r => {
        if (mine !== this.run) { return; }
        const bytes = Uint8Array.from(atob(r.pdf || ''), ch => ch.charCodeAt(0));
        if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); }
        this.objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.objectUrl + '#view=FitH');
        this.warnings = [...(r.warnings || []), ...((r as any).advice || [])]; this.pages = r.pages || 0;   // advice: what the template leaves out of the data this.problem = '';
        const x = r as any;
        this.values = x.values || {}; this.unknown = x.unknown || []; this.missing = x.missing || []; this.counts = x.counts || {};
      })
      .catch(e => { if (mine === this.run) { this.problem = e.message; } })
      .finally(() => { if (mine === this.run) { this.busy = false; } });
  }
}
