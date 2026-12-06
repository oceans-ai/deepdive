import { savedIndustry } from '../shared/industry-tabs.component';
import { Component, ChangeDetectionStrategy, OnDestroy, OnInit } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { MatDialog } from '@angular/material/dialog';
import { TemplateWizardComponent } from './template-wizard.component';
import { Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, switchMap, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { latestByKey } from './profiles-page.component';

const NO_APPLIES = { default: false, industries: [], assetTypes: [], standards: [], siteIds: [], assetIds: [] };

/**
 * Report templates (/dashboard/admin/templates; the reports plan, R1–R2; functions/src/api/templates.ts and
 * template-library.ts): the organisation's own templates (draft, published versions, retired), where each applies
 * (by default, industries, asset types, standards, sites, assets), the starting templates (the Word templates as
 * HTML), each previewed as the PDF a report would be, with made-up data or an inspection's, and the placeholders.
 * Administrators change the organisation's templates (Edit: the template editor, template-editor/); a site's team
 * makes the site's version.
 */
@Component({
  selector: 'app-report-templates-page',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="ws-page">
      <div class="ws-bar"><div><h1>Report templates</h1>
        <div class="ws-bar__sub">How reports look: cover, header and footer, sections, and the details each report fills in</div>
        <mat-button-toggle-group class="rt__kind" [value]="kind" (change)="setKind($event.value)" aria-label="Kind of report" data-part="kind">
          <mat-button-toggle value="inspection" data-kind="inspection">Inspection reports</mat-button-toggle>
          <mat-button-toggle value="daily" data-kind="daily">Daily reports</mat-button-toggle>
        </mat-button-toggle-group></div>
        @if (org.canEditSettings) {
          <button mat-flat-button color="primary" [matMenuTriggerFor]="newMenu" data-act="new"><mat-icon>add</mat-icon> New template</button>
          <mat-menu #newMenu="matMenu">
            <button mat-menu-item (click)="wizard()" data-new="wizard"><mat-icon>auto_awesome</mat-icon> Step by step (a few questions)</button>
            <button mat-menu-item (click)="wordPick.click()" data-new="word"><mat-icon>upload_file</mat-icon> From a Word file (a template or an old report)</button>
            @for (s of starters; track s.key) { <button mat-menu-item (click)="create({ starter: s.key })" [attr.data-new]="s.key">From “{{ s.title }}”</button> }
            @if (picked?.type === 'mine') { <button mat-menu-item (click)="create({ copyOf: picked.id })" data-new="copy">A copy of “{{ picked.title }}”</button> }
          </mat-menu>
          <input #wordPick type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden (change)="importWord(wordPick)" data-part="word-file">
        }
      </div>
      <div class="ws-body rt">
        <section class="rt__list">
          <h2>Your templates</h2>
          @for (t of mine; track t.id) {
            <button class="rt__card" [class.is-on]="picked?.id === t.id" [class.is-retired]="t.status === 'retired'" (click)="pickMine(t)" [attr.data-template]="t.title">
              <b>{{ t.title }}</b>
              <span class="rt__line">
                @if (t.status === 'retired') { <span class="dd-status dd-status--watch">Retired</span> }
                @else if (t.version) { <span class="dd-status dd-status--ok">Published v{{ t.version }}</span> }
                @else { <span class="dd-status">Draft</span> }
                @if (t.version && t.changedSincePublished && t.status !== 'retired') { <span class="dd-status" title="Saved changes not yet published">Changes</span> }
                @if (t.level === 'site') { <span class="dd-status" title="A site's version: its own sections, the organisation's brand">Site · {{ siteName(t.siteId) }}</span> }
              </span>
              @if (t.level === 'organisation') { <span class="rt__applies">{{ appliesText(t.applies) }}</span> }
            </button>
          } @empty { <p class="hint" data-part="none">{{ orgId ? 'None yet.' : 'Loading…' }} {{ org.canEditSettings ? 'Start one from a starting template below.' : '' }}</p> }
          @if (retiredCount && !showRetired) { <button mat-button (click)="showRetired = true; load()" data-act="show-retired">Show {{ retiredCount }} retired</button> }

          <h2 class="rt__h2">Starting templates</h2>
          <app-industry-tabs [tabs]="starterTabs" [(selected)]="industry"></app-industry-tabs>
          <p class="hint">{{ kind === 'daily' ? 'Made from the daily report template used so far.' : 'Made from the Word templates reports used so far, and one for each of your industry packs.' }}</p>
          @for (s of shownStarters; track s.key) {
            <button class="rt__card" [class.is-on]="picked?.type === 'starter' && picked.key === s.key" (click)="pickStarter(s)" [attr.data-starter]="s.key">
              <b>{{ s.title }}</b><span>{{ s.description }}</span>
              <span class="rt__from" [title]="'Converted from ' + s.basedOn"><mat-icon>description</mat-icon>{{ s.basedOn }}</span>
            </button>
          } @empty { <p class="hint">{{ error || 'Loading…' }}</p> }

          @if (catalogue) {
            <h2 class="rt__h2">Placeholders</h2>
            <p class="hint">What a template can show. Placeholders are written like <span class="mono" ngNonBindable>{{asset.name}}</span>.</p>
            @for (g of groups; track g.level) {
              <details class="rt__group" [attr.data-level]="g.level"><summary>{{ g.title }} <span class="n">{{ g.fields.length }}</span></summary>
                @for (f of g.fields; track f.key) { <div class="rt__field" [title]="f.label"><span>{{ f.label }}</span><span class="mono">{{ f.key }}</span></div> }
              </details>
            }
            @for (c of catalogue.collections; track c.key) {
              <details class="rt__group" [attr.data-collection]="c.key"><summary>{{ c.label }}, repeated <span class="n">{{ c.fields.length }}</span></summary>
                @for (f of c.fields; track f.key) { <div class="rt__field"><span>{{ f.label }}</span><span class="mono">{{ c.item }}.{{ f.key }}</span></div> }
              </details>
            }
          }
        </section>

        <section class="rt__preview" aria-label="Preview">
          @if (picked?.type === 'starter') {
            <div class="rt__head" data-part="starter-detail">
              <div><h2 class="rt__title">{{ picked.title }}</h2>
                <p class="hint">A starting template, shared by every organisation on the platform, so it stays as it is.
                  {{ starterHint }}</p></div>
              @if (org.canEditSettings) {
                <div class="rt__acts"><button mat-flat-button color="primary" (click)="editStarter(picked.key)" [disabled]="busyAct" data-act="edit-starter">
                  <mat-icon>edit</mat-icon> Edit{{ copyOf(picked.key) ? ' your copy' : '' }}</button></div>
              }
            </div>
          }
          @if (picked?.type === 'mine') {
            <div class="rt__head" data-part="detail">
              @if (!renaming) {
                <div><h2 class="rt__title">{{ picked.title }}</h2>@if (picked.description) { <p class="hint">{{ picked.description }}</p> }</div>
              } @else {
                <form class="rt__rename" (ngSubmit)="rename()">
                  <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Name</mat-label><input matInput name="t" [(ngModel)]="edit.title" id="tpl-title"></mat-form-field>
                  <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Description</mat-label><input matInput name="d" [(ngModel)]="edit.description"></mat-form-field>
                  <button mat-button type="button" (click)="renaming = false">Cancel</button>
                  <button mat-flat-button color="primary" type="submit" [disabled]="busyAct || !edit.title.trim()" id="tpl-rename-save">Save</button>
                </form>
              }
              @if (picked.mayChange && !renaming) {
                <div class="rt__acts">
                  @if (picked.status !== 'retired') {
                    <button mat-stroked-button [routerLink]="['/dashboard/templates', picked.id, 'edit']" data-act="edit"><mat-icon>edit</mat-icon> Edit</button>
                    @if (!picked.version || picked.changedSincePublished) {
                      <button mat-flat-button color="primary" (click)="publish()" [disabled]="busyAct" data-act="publish"><mat-icon>publish</mat-icon> Publish{{ picked.version ? ' v' + (picked.version + 1) : '' }}</button>
                    }
                    @if (picked.level === 'organisation') {
                      <button mat-stroked-button (click)="openApplies()" data-act="applies"><mat-icon>account_tree</mat-icon> Where it applies</button>
                    }
                  }
                  <button mat-icon-button [matMenuTriggerFor]="more" aria-label="More" data-act="more"><mat-icon>more_vert</mat-icon></button>
                  <mat-menu #more="matMenu">
                    @if (picked.status !== 'retired') { <button mat-menu-item (click)="startRename()" data-act="rename"><mat-icon>edit</mat-icon> Rename</button> }
                    @if (picked.level === 'organisation') { <button mat-menu-item (click)="create({ copyOf: picked.id })" data-act="copy"><mat-icon>content_copy</mat-icon> Make a copy</button> }
                    @if (picked.level === 'organisation' && picked.version && picked.status !== 'retired') {
                      <button mat-menu-item (click)="siteFor = sites[0]?.id || ''; siteAsk = true" data-act="site-version"><mat-icon>place</mat-icon> Make a site version</button>
                    }
                    @if (picked.version) {
                      <button mat-menu-item (click)="retire(picked.status !== 'retired')" data-act="retire"><mat-icon>{{ picked.status === 'retired' ? 'unarchive' : 'archive' }}</mat-icon>
                        {{ picked.status === 'retired' ? 'Put back in use' : 'Retire' }}</button>
                    } @else { <button mat-menu-item (click)="remove()" data-act="delete"><mat-icon>delete</mat-icon> Delete draft</button> }
                  </mat-menu>
                </div>
              }
            </div>
            @if (siteAsk) {
              <div class="rt__applies-form" data-part="site-form">
                <h3>A site's version of “{{ picked.title }}”</h3>
                <p class="hint">Its own sections for one site; always this template's brand. Inspections at the site use it.</p>
                <div class="rt__acts">
                  <mat-form-field appearance="outline" subscriptSizing="dynamic" class="rt__pick"><mat-label>Site</mat-label>
                    <mat-select [(ngModel)]="siteFor" data-part="site">@for (s of sites; track s.id) { <mat-option [value]="s.id">{{ s.name }}</mat-option> }</mat-select></mat-form-field>
                  <button mat-button (click)="siteAsk = false">Cancel</button>
                  <button mat-flat-button color="primary" (click)="makeSiteVersion()" [disabled]="busyAct || !siteFor" data-act="make-site-version">Make it and edit</button>
                </div>
              </div>
            }
            @if (versions.length) {
              <p class="hint" data-part="versions">Published: @for (v of versions.slice(0, 4); track v.version) {<span class="mono">v{{ v.version }}</span> {{ v.publishedAt | date:'d MMM y' }}{{ $last ? '' : ' · ' }}}
                {{ versions.length > 4 ? '…' : '' }} Reports keep the version they were made with.</p>
            }
            @if (applying) {
              <div class="rt__applies-form" data-part="applies-form">
                <h3>Where it applies</h3>
                <p class="hint">An inspection's report uses the most specific template: one chosen for the inspection, then the asset, the site, its standard,
                  asset type, industry, and last the organisation's default.</p>
                <mat-checkbox [(ngModel)]="appliesEdit.default" data-part="default">The organisation's default</mat-checkbox>
                <div class="rt__grid">
                  <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Industries</mat-label>
                    <mat-select multiple [(ngModel)]="appliesEdit.industries" data-part="industries">@for (i of industries; track i) { <mat-option [value]="i">{{ i }}</mat-option> }</mat-select></mat-form-field>
                  <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Asset types</mat-label>
                    <mat-select multiple [(ngModel)]="appliesEdit.assetTypes">@for (i of assetTypes; track i) { <mat-option [value]="i">{{ i }}</mat-option> }</mat-select></mat-form-field>
                  <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Standards (asset class profiles)</mat-label>
                    <mat-select multiple [(ngModel)]="appliesEdit.standards">@for (p of profiles; track p.key) { <mat-option [value]="p.key">{{ p.title }}</mat-option> }</mat-select></mat-form-field>
                  <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Sites</mat-label>
                    <mat-select multiple [(ngModel)]="appliesEdit.siteIds">@for (s of sites; track s.id) { <mat-option [value]="s.id">{{ s.name }}</mat-option> }</mat-select></mat-form-field>
                  <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Assets</mat-label>
                    <mat-select multiple [(ngModel)]="appliesEdit.assetIds">@for (a of assets; track a.id) { <mat-option [value]="a.id">{{ a.assetName }}</mat-option> }</mat-select></mat-form-field>
                </div>
                <div class="rt__acts rt__acts--end">
                  <button mat-button (click)="applying = false">Cancel</button>
                  <button mat-flat-button color="primary" (click)="saveApplies()" [disabled]="busyAct" data-act="save-applies">Save</button>
                </div>
              </div>
            }
          }
          @if (picked) {
            <div class="rt__controls">
              <mat-button-toggle-group [(ngModel)]="source" (change)="preview()" aria-label="Data for the preview" data-part="source">
                <mat-button-toggle value="sample">Sample data</mat-button-toggle>
                <mat-button-toggle value="inspection" [disabled]="!inspections.length">An inspection</mat-button-toggle>
              </mat-button-toggle-group>
              @if (source === 'inspection') {
                <mat-form-field appearance="outline" class="rt__pick" subscriptSizing="dynamic"><mat-label>Inspection</mat-label>
                  <mat-select [(ngModel)]="inspectionId" (selectionChange)="preview()" data-part="inspection">
                    @for (p of inspections; track p.id) { <mat-option [value]="p.id">{{ p.name }}</mat-option> }
                  </mat-select></mat-form-field>
              }
              @if (picked.type === 'mine' && picked.version && picked.changedSincePublished && picked.mayChange) {
                <mat-button-toggle-group [(ngModel)]="which" (change)="preview()" aria-label="Which to preview" data-part="which">
                  <mat-button-toggle value="draft">Saved changes</mat-button-toggle><mat-button-toggle value="published">Published</mat-button-toggle>
                </mat-button-toggle-group>
              }
              <span class="rt__spacer"></span>
              <button mat-stroked-button (click)="download()" [disabled]="!pdfData || busy" data-act="download"><mat-icon>download</mat-icon> Download PDF</button>
            </div>
            @if (warnings.length) {
              <details class="rt__warn" data-part="warnings"><summary><mat-icon>info</mat-icon> {{ warnings.length }} detail{{ warnings.length === 1 ? '' : 's' }} with no value
                {{ source === 'inspection' ? 'for this inspection' : '' }}</summary>
                <ul>@for (w of warnings; track w) { <li>{{ w }}</li> }</ul></details>
            }
            <div class="rt__frame">
              @if (busy) { <div class="rt__busy"><mat-spinner diameter="28"></mat-spinner> Making the PDF…</div> }
              @if (pdfUrl) { <iframe [src]="pdfUrl" title="Report preview" data-part="pdf"></iframe> }
            </div>
            @if (pages) { <p class="hint" data-part="pages">{{ pages }} page{{ pages === 1 ? '' : 's' }} · marked {{ source === 'sample' ? 'SAMPLE' : 'DRAFT' }} on every page</p> }
          }
        </section>
      </div>
    </div>`,
  styles: [`
    .rt__kind { margin-top: 8px; }
    .rt { display: grid; grid-template-columns: minmax(260px, 340px) minmax(0, 1fr); gap: 20px; align-items: start; }
    @media (max-width: 900px) { .rt { grid-template-columns: 1fr; } }
    h2 { font-size: 0.95rem; margin: 0 0 6px; }
    h3 { font-size: 0.92rem; margin: 0 0 4px; }
    .rt__h2 { margin-top: 18px; }
    .hint { color: var(--dd-ink-2); font-size: 0.86rem; margin: 0 0 10px; }
    .rt__card { display: grid; gap: 4px; width: 100%; text-align: left; background: var(--dd-surface); color: var(--dd-ink); border: 1px solid var(--dd-line);
      border-radius: var(--dd-radius); padding: 10px 12px; margin-bottom: 8px; cursor: pointer; font: inherit; }
    .rt__card:hover { background: var(--dd-raised); }
    .rt__card.is-on { border-color: var(--dd-primary); box-shadow: inset 3px 0 0 var(--dd-primary); }
    .rt__card.is-retired b { color: var(--dd-ink-2); }
    .rt__card span { font-size: 0.84rem; color: var(--dd-ink-2); }
    .rt__line { display: flex; gap: 6px; flex-wrap: wrap; }
    .rt__applies { font-size: 0.8rem !important; }
    .rt__from { display: flex; align-items: center; gap: 4px; font-family: var(--dd-font-mono); font-size: 0.76rem !important; }
    .rt__from mat-icon { font-size: 15px; width: 15px; height: 15px; }
    .rt__group { border-top: 1px solid var(--dd-line); padding: 6px 0; }
    .rt__group summary { cursor: pointer; font-size: 0.88rem; font-weight: 600; display: flex; align-items: center; gap: 6px; }
    .n { margin-left: auto; font-family: var(--dd-font-mono); font-size: 12px; background: var(--dd-raised); border-radius: 10px; padding: 0 7px; line-height: 20px; }
    .rt__field { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; font-size: 0.82rem; padding: 2px 0 2px 8px; }
    .rt__field span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mono { font-family: var(--dd-font-mono); font-size: 0.78rem; color: var(--dd-ink-2); }
    .rt__head { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; margin-bottom: 6px; }
    .rt__title { font-size: 1.05rem; margin: 0 0 2px; }
    .rt__rename { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; flex: 1; }
    .rt__acts { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .rt__acts--end { justify-content: flex-end; margin-top: 8px; }
    .rt__acts mat-icon { font-size: 18px; width: 18px; height: 18px; vertical-align: -4px; }
    .rt__applies-form { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 12px 14px; margin-bottom: 12px; }
    .rt__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; margin-top: 10px; }
    .rt__controls { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-bottom: 10px; }
    .rt__pick { width: 300px; max-width: 100%; }
    .rt__spacer { flex: 1; }
    .rt__warn { font-size: 0.86rem; color: var(--dd-ink-2); margin-bottom: 8px; }
    .rt__warn summary { cursor: pointer; display: flex; align-items: center; gap: 6px; }
    .rt__warn mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .rt__warn ul { columns: 2; margin: 6px 0 0; padding-left: 20px; }
    .rt__frame { position: relative; height: calc(100vh - 260px); min-height: 520px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-viewer); }
    .rt__frame iframe { width: 100%; height: 100%; border: 0; border-radius: var(--dd-radius); }
    .rt__busy { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 10px; color: var(--dd-ink-2); }
  `],
})
export class ReportTemplatesPageComponent implements OnInit, OnDestroy {
  starters: any[] = [];
  mine: any[] = [];
  /** Which kind of templates are shown: inspection reports or daily reports (R6). */
  kind: 'inspection' | 'daily' = 'inspection';
  private allStarters: any[] = [];
  private allMine: any[] = [];
  setKind(k: 'inspection' | 'daily'): void {
    this.kind = k;
    this.filterKind();
    this.picked = null;
    const first = this.mine[0] || null;
    if (first) { this.pickMine(first); } else if (this.starters[0]) { this.pickStarter(this.starters[0]); }
  }
  private filterKind(): void {
    // the general starters and the organisation's industry packs' (packs plan, P3)
    const packs: string[] = this.org.packs;
    this.starters = this.allStarters.filter(x => (x.template?.kind || 'inspection') === this.kind && (!x.pack || packs.includes(x.pack)));
    this.mine = this.allMine.filter(x => (x.kind || 'inspection') === this.kind);
  }
  retiredCount = 0;
  showRetired = false;
  catalogue: any = null;
  groups: { level: string, title: string, fields: any[] }[] = [];
  profiles: { key: string, title: string }[] = [];
  /** What is shown: a starter ({ type: 'starter', key, ... }) or one of the organisation's ({ type: 'mine', ...the template }). */
  picked: any = null;
  versions: any[] = [];
  orgId = '';
  source: 'sample' | 'inspection' = 'sample';
  which: 'draft' | 'published' = 'draft';
  inspectionId = '';
  busy = false;
  busyAct = false;
  error = '';
  warnings: string[] = [];
  pages = 0;
  pdfData: Blob | null = null;
  pdfUrl: SafeResourceUrl | null = null;
  renaming = false;
  edit = { title: '', description: '' };
  applying = false;
  siteAsk = false;
  siteFor = '';
  appliesEdit: any = { ...NO_APPLIES };
  private objectUrl = '';
  private run = 0;
  private destroy$ = new Subject<void>();

  /** Starting templates by industry (shared/industry-tabs.component.ts): the general ones show under every industry. */
  industry = savedIndustry();
  get starterTabs() {
    const packs = [...new Set((this.starters || []).map((x: any) => x.pack).filter(Boolean))] as string[];
    return packs.map(k => ({ key: k, label: this.org.packList.find((p: any) => p.key === k)?.name || k, count: this.starters.filter((x: any) => x.pack === k).length }));
  }
  get shownStarters() { return this.industry === 'all' ? this.starters : (this.starters || []).filter((x: any) => !x.pack || x.pack === this.industry); }

  constructor(private backend: BackendService, private ui: UiService, public org: OrgContextService, private sanitizer: DomSanitizer,
              private toastr: ToastrService, private confirm: ConfirmDialog, private router: Router, private dialog: MatDialog) { }

  private get api() { return this.backend.platformApi.templates; }

  /** The inspections, sites and assets one can see (the dashboard loads them; they may come after this page opens). */
  get inspections(): any[] { return this.cachedList('p', this.ui.allProjects, (all: any[]) => all.filter(p => !p.deleted).sort((a, b) => String(a.name).localeCompare(String(b.name)))); }
  get sites(): any[] { return this.cachedList('s', this.ui.allSites, (all: any[]) => [...all].sort((a, b) => String(a.name).localeCompare(String(b.name)))); }
  get assets(): any[] { return this.cachedList('a', this.ui.allAssets, (all: any[]) => all.filter(a => !a.deleted).sort((a, b) => String(a.assetName).localeCompare(String(b.assetName)))); }
  /** The kinds of asset of the organisation's packs (pressure-vessel…) and the types assets have. */
  get assetTypes(): string[] {
    const kinds = this.cachedList('tk', this.org.packList, (all: any[]) => all.flatMap((p: any) => p.assetClasses || []));
    const types = this.cachedList('t', this.ui.allAssets, (all: any[]) => all.map(a => a.assetType));
    if (this.typesFrom[0] !== kinds || this.typesFrom[1] !== types) {
      this.typesFrom = [kinds, types, [...new Set([...kinds, ...types].filter(Boolean))].sort() as string[]];
    }
    return this.typesFrom[2];
  }
  private typesFrom: [any[] | null, any[] | null, string[]] = [null, null, []];
  get industries(): string[] { return this.backend.industries || []; }
  private cache: Record<string, { from: any, out: any[] }> = {};
  private cachedList(k: string, from: any[] | undefined, fn: (all: any[]) => any[]): any[] {
    const src = from || [];
    if (this.cache[k]?.from !== src) { this.cache[k] = { from: src, out: fn(src) }; }
    return this.cache[k].out;
  }

  ngOnInit(): void {
    const TITLES: Record<string, string> = { organisation: 'Your organisation', client: 'Client', site: 'Site', asset: 'Asset', inspection: 'Inspection',
                                             report: 'Report', summary: 'Summary' };
    this.api.catalogue().then(c => {
      this.catalogue = c;
      this.groups = Object.keys(TITLES).map(level => ({ level, title: TITLES[level], fields: c.fields.filter((f: any) => f.level === level) }));
    }).catch(() => null);
    this.api.starters().then(s => { this.allStarters = s; this.filterKind(); if (this.starters.length && !this.picked) { this.pickStarter(this.starters[0]); } })
      .catch(e => this.error = e.message);
    const orgId$ = this.backend.orgSettings$.pipe(map((o: any) => o?.id), filter(Boolean), distinctUntilChanged(), takeUntil(this.destroy$));
    orgId$.subscribe((id: string) => { this.orgId = id; this.load(); });
    orgId$.pipe(switchMap((id: string) => this.backend.getOrgProfiles$(id))).subscribe((ps: any[]) => {
      this.profiles = Array.from(latestByKey(ps).values()).map(p => ({ key: p.key, title: p.title })).sort((a, b) => a.title.localeCompare(b.title));
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); } }

  load(): Promise<void> {
    if (!this.orgId) { return Promise.resolve(); }
    return this.api.list(this.orgId, true).then(all => {
      this.retiredCount = all.filter(t => t.status === 'retired' && (t.kind || 'inspection') === this.kind).length;
      this.allMine = this.showRetired ? all : all.filter(t => t.status !== 'retired');
      this.filterKind();
    }).catch(e => this.error = e.message);
  }

  siteName(id: string): string { return (this.ui.allSites || []).find((s: any) => s.id === id)?.name || 'site'; }

  appliesText(a: any): string {
    if (!a) { return ''; }
    const parts: string[] = [];
    const n = (list: any[], one: string) => `${list.length} ${one}${list.length === 1 ? '' : 's'}`;
    if (a.default) { parts.push('Default'); }
    if (a.industries?.length) { parts.push(a.industries.join(', ')); }
    if (a.assetTypes?.length) { parts.push(n(a.assetTypes, 'asset type')); }
    if (a.standards?.length) { parts.push(n(a.standards, 'standard')); }
    if (a.siteIds?.length) { parts.push(n(a.siteIds, 'site')); }
    if (a.assetIds?.length) { parts.push(n(a.assetIds, 'asset')); }
    return parts.length ? `Applies to: ${parts.join(' · ')}` : 'Not applied anywhere yet';
  }

  pickStarter(s: any): void {
    this.picked = { type: 'starter', ...s };
    this.versions = []; this.applying = false; this.renaming = false;
    this.preview();
  }

  pickMine(t: any): Promise<void> {
    this.applying = false; this.renaming = false;
    return this.api.get(t.id).then(full => {
      this.picked = { type: 'mine', ...full };
      this.which = full.version && !(full.changedSincePublished && full.mayChange) ? 'published' : 'draft';
      this.api.versions(t.id).then(v => this.versions = v).catch(() => this.versions = []);
      this.preview();
    }).catch(e => { this.toastr.error('', e.message); });
  }

  private refreshPicked(): Promise<void> {
    const id = this.picked?.id;
    return this.load().then(() => id ? this.pickMine({ id }) : undefined);
  }

  private act(p: Promise<any>, ok: string): Promise<any> {
    this.busyAct = true;
    return p.then(r => { if (ok) { this.toastr.success('', ok); } return r; })
      .catch(e => { this.toastr.error('', e.message); throw e; })
      .finally(() => this.busyAct = false);
  }

  get starterHint(): string {
    if (!this.org.canEditSettings || this.picked?.type !== 'starter') { return ''; }
    return this.copyOf(this.picked.key) ? 'Edit opens your organisation\'s copy of it.' : 'Edit makes your organisation\'s own copy and opens it.';
  }

  /** The organisation's own copy of a starting template (the latest made, not retired), if it has one. */
  copyOf(key: string): any { return this.mine.filter(t => t.basedOn?.starter === key && t.status !== 'retired').sort((a, b) => String(b.updatedAt?.$time || b.updatedAt || '').localeCompare(String(a.updatedAt?.$time || a.updatedAt || '')))[0] || null; }

  /** Edit a starting template: its copy for this organisation, made the first time. */
  editStarter(key: string): void {
    const have = this.copyOf(key);
    if (have) { this.router.navigate(['/dashboard/templates', have.id, 'edit']); return; }
    this.act(this.api.create(this.orgId, { starter: key }), 'Your copy made')
      .then(r => this.router.navigate(['/dashboard/templates', r.id, 'edit'])).catch(() => null);
  }

  /** A template from a Word file (R7c): opened in the editor, previewed with an inspection; what didn't come in is noted there. */
  importWord(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) { return; }
    if (!/\.docx$/i.test(file.name)) { this.toastr.error('', 'A Word file (.docx): save older .doc files as .docx first'); return; }
    this.busyAct = true;
    this.api.importWord(this.orgId, file, file.name).then(r => {
      this.toastr.success('', `Brought in: ${r.blocks} blocks, ${r.placeholders.known.length} placeholders`);
      this.router.navigate(['/dashboard/templates', r.id, 'edit'], { queryParams: { preview: 'inspection', back: '/dashboard/admin/templates' } });
    }).catch(e => this.toastr.error('', e.message)).finally(() => this.busyAct = false);
  }

  /** A template from a few questions (template-wizard.component.ts); it opens in the editor. */
  wizard(): void {
    this.dialog.open(TemplateWizardComponent, { data: { orgId: this.orgId, catalogue: this.catalogue, kind: this.kind }, maxWidth: '96vw', autoFocus: false });
  }

  create(b: { starter?: string, copyOf?: string }): void {
    this.act(this.api.create(this.orgId, b), 'Template added as a draft')
      .then(r => this.load().then(() => this.pickMine({ id: r.id }))).catch(() => null);
  }

  publish(): void {
    this.act(this.api.publish(this.picked.id), '').then(r => {
      this.toastr.success('', `Published as version ${r.version}`);
      return this.refreshPicked();
    }).catch(() => null);
  }

  retire(retired: boolean): void {
    const go = () => this.act(this.api.retire(this.picked.id, retired), retired ? 'Retired' : 'Back in use').then(() => this.refreshPicked()).catch(() => null);
    if (!retired) { go(); return; }
    this.confirm.open(`Retire “${this.picked.title}”? New reports stop using it; reports already made keep it.`, { title: 'Retire a template', trueButtonTitle: 'Retire' })
      .afterClosed().subscribe(yes => { if (yes) { go(); } });
  }

  remove(): void {
    this.confirm.open(`Delete the draft “${this.picked.title}”?`, { title: 'Delete a draft', trueButtonTitle: 'Delete' }).afterClosed().subscribe(yes => {
      if (!yes) { return; }
      this.act(this.api.remove(this.picked.id), 'Deleted').then(() => { this.picked = null; this.pdfUrl = null; this.pages = 0; return this.load(); })
        .then(() => { if (this.starters[0]) { this.pickStarter(this.starters[0]); } }).catch(() => null);
    });
  }

  startRename(): void { this.edit = { title: this.picked.title, description: this.picked.description || '' }; this.renaming = true; }

  rename(): void {
    const t = this.picked.draft;
    if (!t) { return; }
    const body = this.picked.level === 'organisation' ? { ...t, title: this.edit.title.trim(), description: this.edit.description.trim() }
      : { title: this.edit.title.trim(), body: t.body };
    this.act(this.api.save(this.picked.id, body), 'Saved').then(() => { this.renaming = false; return this.refreshPicked(); }).catch(() => null);
  }

  makeSiteVersion(): void {
    this.act(this.api.siteVersion(this.siteFor, this.picked.id), 'Site version made')
      .then(r => this.router.navigate(['/dashboard/templates', r.id, 'edit'])).catch(() => null);
  }

  openApplies(): void { this.appliesEdit = JSON.parse(JSON.stringify({ ...NO_APPLIES, ...(this.picked.applies || {}) })); this.applying = true; }

  saveApplies(): void {
    this.act(this.api.setApplies(this.picked.id, this.appliesEdit), 'Saved where it applies').then(() => { this.applying = false; return this.refreshPicked(); }).catch(() => null);
  }

  preview(): void {
    if (!this.picked) { return; }
    if (this.source === 'inspection' && !this.inspectionId) { this.inspectionId = this.inspections[0]?.id || ''; }
    const mine = ++this.run;
    this.busy = true;
    const what = this.picked.type === 'starter' ? { starter: this.picked.key } : { templateId: this.picked.id, which: this.which };
    this.api.render({ ...what, format: 'pdf', ...(this.source === 'inspection' && this.inspectionId ? { inspectionId: this.inspectionId } : {}) })
      .then(r => {
        if (mine !== this.run) { return; }
        const bytes = Uint8Array.from(atob(r.pdf || ''), ch => ch.charCodeAt(0));
        this.pdfData = new Blob([bytes], { type: 'application/pdf' });
        if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); }
        this.objectUrl = URL.createObjectURL(this.pdfData);
        this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.objectUrl);
        this.warnings = r.warnings || [];
        this.pages = r.pages || 0;
      })
      .catch(e => { if (mine === this.run) { this.toastr.error('', e.message); } })
      .finally(() => { if (mine === this.run) { this.busy = false; } });
  }

  download(): void {
    if (!this.objectUrl) { return; }
    const a = document.createElement('a');
    a.href = this.objectUrl;
    a.download = `${this.picked.title} (${this.source === 'sample' ? 'sample' : 'draft'}).pdf`;
    a.click();
  }
}
