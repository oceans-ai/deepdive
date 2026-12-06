import { Component, ChangeDetectionStrategy, OnDestroy, OnInit } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { ConfirmDialog } from '../shared/confirm-dialog';

const LEVELS = [{ v: 'organisation', l: 'Organisation' }, { v: 'site', l: 'A site' }, { v: 'asset', l: 'An asset' }];
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

/**
 * Standard blocks (/dashboard/admin/blocks; functions/src/api/content-blocks.ts): sections written once and put
 * into report templates and reports, at the organisation (its administrators), a site or an asset (their teams).
 * Blocks with the same key are versions of one another: a template or report naming the key gets the nearest for
 * the inspection (the asset's, the site's, the organisation's). Each is edited in the template editor, published,
 * previewed, retired.
 */
@Component({
  selector: 'app-content-blocks-page',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="ws-page">
      <div class="ws-bar"><div><h1>Standard blocks</h1>
        <div class="ws-bar__sub">Sections written once and put into reports: scope and method, safety rules, defect classes and standards, a site's or an asset's own</div></div>
        <button mat-flat-button color="primary" (click)="startNew()" data-act="new-block"><mat-icon>add</mat-icon> New block</button>
      </div>
      <div class="ws-body cb">
        <section class="cb__list">
          <div class="cb__scope">
            <mat-button-toggle-group [(ngModel)]="scope" (change)="scopeChanged()" aria-label="Whose blocks" data-part="scope">
              @for (l of levels; track l.v) { <mat-button-toggle [value]="l.v">{{ l.v === 'organisation' ? 'All' : l.l }}</mat-button-toggle> }
            </mat-button-toggle-group>
            @if (scope === 'site') {
              <select class="pick" [(ngModel)]="siteId" (ngModelChange)="load()" aria-label="Site" data-part="scope-site">
                @for (s of sites; track s.id) { <option [value]="s.id">{{ s.name }}</option> }</select>
            }
            @if (scope === 'asset') {
              <select class="pick" [(ngModel)]="assetId" (ngModelChange)="load()" aria-label="Asset" data-part="scope-asset">
                @for (a of assets; track a.id) { <option [value]="a.id">{{ a.assetName }}</option> }</select>
            }
          </div>
          @if (scope !== 'organisation') { <p class="hint">The organisation's blocks and this {{ scope }}'s own: where both have a key, reports for this {{ scope }} use its own.</p> }
          @for (g of grouped; track g.category) {
            <h2>{{ g.category }}</h2>
            @for (b of g.blocks; track b.id) {
              <button class="cb__card" [class.is-on]="picked?.id === b.id" [class.is-retired]="b.status === 'retired'" (click)="pick(b)" [attr.data-block]="b.title">
                <b>{{ b.title }}</b>
                <span class="cb__line">
                  <span class="dd-status" [attr.data-level]="b.level">{{ b.level === 'organisation' ? 'Organisation' : (b.level === 'site' ? 'Site' : 'Asset') + ' · ' + b.where }}</span>
                  @if (b.status === 'retired') { <span class="dd-status dd-status--watch">Retired</span> }
                  @else if (b.version) { <span class="dd-status dd-status--ok">Published v{{ b.version }}</span> }
                  @else { <span class="dd-status">Draft</span> }
                  @if (b.version && b.changedSincePublished && b.status !== 'retired') { <span class="dd-status" title="Saved changes not yet published">Changes</span> }
                  @if (overridden(b)) { <span class="dd-status" title="A site's or asset's own block with this key is used there instead">Has local versions</span> }
                </span>
                <span class="mono">{{ b.key }}</span>
                @if (b.references) { <span class="cb__refs"><mat-icon>menu_book</mat-icon>{{ b.references }}</span> }
              </button>
            }
          } @empty { <p class="hint" data-part="none">{{ loaded ? 'No standard blocks here yet.' : 'Loading…' }}</p> }
          @if (!showRetired) { <button mat-button (click)="showRetired = true; load()" data-act="show-retired">Show retired</button> }
        </section>

        <section class="cb__detail" aria-label="The block">
          @if (making) {
            <form class="cb__form" (ngSubmit)="create()" data-part="new-form">
              <h2>{{ making.copyOf ? 'A version of “' + making.copyTitle + '” for' : 'New standard block' }}</h2>
              <mat-form-field appearance="outline"><mat-label>Title</mat-label><input matInput name="t" [(ngModel)]="making.title" (ngModelChange)="autoKey()" data-field="title" required></mat-form-field>
              <div class="row">
                <mat-form-field appearance="outline"><mat-label>Kept at</mat-label>
                  <mat-select name="l" [(ngModel)]="making.level" data-field="level">
                    @for (l of levels; track l.v) { <mat-option [value]="l.v" [disabled]="l.v === 'organisation' && (!org.canEditSettings || !!making.copyOf)">{{ l.l }}</mat-option> }
                  </mat-select></mat-form-field>
                @if (making.level === 'site') {
                  <mat-form-field appearance="outline"><mat-label>Site</mat-label><mat-select name="s" [(ngModel)]="making.siteId" data-field="site">
                    @for (s of sites; track s.id) { <mat-option [value]="s.id">{{ s.name }}</mat-option> }</mat-select></mat-form-field>
                }
                @if (making.level === 'asset') {
                  <mat-form-field appearance="outline"><mat-label>Asset</mat-label><mat-select name="a" [(ngModel)]="making.assetId" data-field="asset">
                    @for (a of assets; track a.id) { <mat-option [value]="a.id">{{ a.assetName }}</mat-option> }</mat-select></mat-form-field>
                }
              </div>
              <div class="row">
                <mat-form-field appearance="outline"><mat-label>Category</mat-label><mat-select name="c" [(ngModel)]="making.category" data-field="category">
                  @for (c of categories; track c) { <mat-option [value]="c">{{ c }}</mat-option> }</mat-select></mat-form-field>
                <mat-form-field appearance="outline" [title]="'Blocks with the same key are versions of one another (the organisation\\'s, a site\\'s, an asset\\'s)'">
                  <mat-label>Key</mat-label><input matInput name="k" [(ngModel)]="making.key" (ngModelChange)="keyTouched = true" [readonly]="!!making.copyOf" data-field="key"></mat-form-field>
              </div>
              <mat-form-field appearance="outline" class="w"><mat-label>Standards and references (optional)</mat-label>
                <input matInput name="r" [(ngModel)]="making.references" placeholder="e.g. a standard and clause this text follows" data-field="references"></mat-form-field>
              <mat-form-field appearance="outline" class="w"><mat-label>What it is for (optional)</mat-label><input matInput name="d" [(ngModel)]="making.description"></mat-form-field>
              <div class="acts"><button mat-button type="button" (click)="making = null">Cancel</button>
                <button mat-flat-button color="primary" type="submit" [disabled]="busy || !making.title.trim()" data-act="create-block">Make it and edit</button></div>
            </form>
          } @else if (picked) {
            <div class="cb__head" data-part="detail">
              <div><h2 class="cb__title">{{ picked.title }}</h2>
                <p class="hint">{{ picked.description || 'Put into templates and reports as “' + picked.key + '”.' }}</p></div>
              @if (picked.mayChange) {
                <div class="acts">
                  @if (picked.status !== 'retired') {
                    <button mat-stroked-button [routerLink]="['/dashboard/templates', picked.id, 'edit']" [queryParams]="{ back: '/dashboard/admin/blocks' }" data-act="edit"><mat-icon>edit</mat-icon> Edit</button>
                    @if (!picked.version || picked.changedSincePublished) {
                      <button mat-flat-button color="primary" (click)="publish()" [disabled]="busy" data-act="publish"><mat-icon>publish</mat-icon> Publish{{ picked.version ? ' v' + (picked.version + 1) : '' }}</button>
                    }
                  }
                  <button mat-icon-button [matMenuTriggerFor]="more" aria-label="More" data-act="more"><mat-icon>more_vert</mat-icon></button>
                  <mat-menu #more="matMenu">
                    @if (picked.level !== 'asset') { <button mat-menu-item (click)="startVersion(picked)" data-act="local-version"><mat-icon>call_split</mat-icon> A version for a {{ picked.level === 'organisation' ? 'site or asset' : 'an asset' }}</button> }
                    @if (picked.version) { <button mat-menu-item (click)="retire(picked.status !== 'retired')" data-act="retire"><mat-icon>{{ picked.status === 'retired' ? 'unarchive' : 'archive' }}</mat-icon> {{ picked.status === 'retired' ? 'Back in use' : 'Retire' }}</button> }
                    @else { <button mat-menu-item (click)="remove()" data-act="remove"><mat-icon>delete</mat-icon> Remove</button> }
                  </mat-menu>
                </div>
              }
            </div>
            @if (picked.mayChange) {
              <div class="cb__meta">
                <label>Category <select [(ngModel)]="picked.category" (ngModelChange)="saveDetails({ category: $event })" data-part="category">
                  @for (c of categories; track c) { <option [value]="c">{{ c }}</option> }</select></label>
                <label>References <input [(ngModel)]="picked.references" (change)="saveDetails({ references: picked.references })" placeholder="Standards and clauses" data-part="references"></label>
              </div>
            }
            <div class="cb__pbar">
              <mat-button-toggle-group [(ngModel)]="which" (change)="preview()" aria-label="Which version">
                <mat-button-toggle value="published" [disabled]="!picked.version">Published</mat-button-toggle>
                <mat-button-toggle value="draft" [disabled]="!picked.mayChange">Draft</mat-button-toggle>
              </mat-button-toggle-group>
              <span class="hint">With made-up data, in the organisation's brand</span>
            </div>
            <div class="cb__frame">
              @if (previewing) { <mat-spinner diameter="24" class="spin"></mat-spinner> }
              @if (pdfUrl) { <iframe [src]="pdfUrl" title="Preview" data-part="pdf"></iframe> }
              @if (problem) { <p class="err">{{ problem }}</p> }
            </div>
          } @else {
            <div class="cb__empty"><mat-icon>library_books</mat-icon>
              <p>Choose a block, or make one. In a template, add a <b>Standard block</b> from the palette; on a report, <b>Arrange sections</b> adds them too.</p></div>
          }
        </section>
      </div>
    </div>`,
  styles: [`
    .cb { display: grid; grid-template-columns: minmax(300px, 420px) 1fr; gap: 16px; align-items: start; }
    @media (max-width: 900px) { .cb { grid-template-columns: 1fr; } }
    .cb__scope { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 6px; }
    .pick { height: 34px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); padding: 0 8px; min-width: 180px; }
    h2 { font-size: 0.8rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); margin: 14px 0 6px; }
    .cb__card { display: grid; gap: 4px; width: 100%; text-align: left; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-surface);
      color: var(--dd-ink); padding: 8px 10px; margin-bottom: 6px; cursor: pointer; font: inherit; }
    .cb__card:hover { background: var(--dd-raised); } .cb__card.is-on { border-color: var(--dd-primary); box-shadow: 0 0 0 1px var(--dd-primary); }
    .cb__card.is-retired { opacity: .65; }
    .cb__line { display: flex; flex-wrap: wrap; gap: 4px; }
    .cb__refs { display: flex; align-items: center; gap: 4px; font-size: 0.8rem; color: var(--dd-ink-2); }
    .cb__refs mat-icon { font-size: 15px; width: 15px; height: 15px; }
    .mono { font-family: var(--dd-font-mono); font-size: 0.76rem; color: var(--dd-ink-2); }
    .hint { color: var(--dd-ink-2); font-size: 0.84rem; }
    .cb__detail { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 12px 14px; min-height: 400px; }
    .cb__head { display: flex; gap: 10px; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; }
    .cb__title { font-size: 1.1rem; text-transform: none; letter-spacing: 0; color: var(--dd-ink); margin: 0 0 4px; }
    .acts { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
    .cb__meta { display: flex; gap: 14px; flex-wrap: wrap; font-size: 0.86rem; color: var(--dd-ink-2); margin: 6px 0; }
    .cb__meta label { display: flex; gap: 6px; align-items: center; }
    .cb__meta select, .cb__meta input { height: 30px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); padding: 0 6px; }
    .cb__meta input { min-width: 260px; }
    .cb__pbar { display: flex; gap: 10px; align-items: center; margin: 8px 0; flex-wrap: wrap; }
    .cb__frame { position: relative; height: 62vh; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-viewer); }
    .cb__frame iframe { width: 100%; height: 100%; border: 0; }
    .spin { position: absolute; top: 8px; right: 8px; }
    .err { color: var(--dd-critical); padding: 8px; }
    .cb__empty { display: grid; justify-items: center; gap: 6px; padding: 60px 20px; color: var(--dd-ink-2); text-align: center; }
    .cb__empty mat-icon { font-size: 40px; width: 40px; height: 40px; }
    .cb__form { display: grid; gap: 4px; max-width: 640px; }
    .cb__form h2 { text-transform: none; letter-spacing: 0; color: var(--dd-ink); font-size: 1.05rem; margin-top: 0; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; } .row mat-form-field { min-width: 220px; flex: 1; } .w { width: 100%; }
  `],
})
export class ContentBlocksPageComponent implements OnInit, OnDestroy {
  orgId = '';
  blocks: any[] = [];
  categories: string[] = [];
  loaded = false;
  showRetired = false;
  scope: 'organisation' | 'site' | 'asset' = 'organisation';
  siteId = '';
  assetId = '';
  picked: any = null;
  making: any = null;
  keyTouched = false;
  busy = false;
  which: 'published' | 'draft' = 'published';
  previewing = false;
  problem = '';
  pdfUrl: SafeResourceUrl | null = null;
  readonly levels = LEVELS;
  private objectUrl = '';
  private run = 0;
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, private ui: UiService, public org: OrgContextService, private sanitizer: DomSanitizer,
              private toastr: ToastrService, private confirm: ConfirmDialog, private route: ActivatedRoute, private router: Router) { }

  private get api() { return this.backend.platformApi.contentBlocks; }
  private get tapi() { return this.backend.platformApi.templates; }
  get sites(): any[] { return [...(this.ui.allSites || [])].sort((a, b) => String(a.name).localeCompare(String(b.name))); }
  get assets(): any[] { return (this.ui.allAssets || []).filter((a: any) => !a.deleted).sort((a: any, b: any) => String(a.assetName).localeCompare(String(b.assetName))); }

  get grouped(): { category: string, blocks: any[] }[] {
    const order = this.categories;
    const out = new Map<string, any[]>();
    for (const b of this.blocks) { const c = b.category || 'Other'; out.set(c, [...(out.get(c) || []), b]); }
    return [...out].sort((a, b) => (order.indexOf(a[0]) + 99) % 99 - (order.indexOf(b[0]) + 99) % 99).map(([category, blocks]) => ({ category, blocks }));
  }

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    if (q.get('siteId')) { this.scope = 'site'; this.siteId = q.get('siteId')!; }
    if (q.get('assetId')) { this.scope = 'asset'; this.assetId = q.get('assetId')!; }
    this.backend.orgSettings$.pipe(map((o: any) => o?.id), filter(Boolean), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe((id: string) => { this.orgId = id; this.load(); });
  }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); } }

  scopeChanged(): void {
    if (this.scope === 'site' && !this.siteId) { this.siteId = this.sites[0]?.id || ''; }
    if (this.scope === 'asset' && !this.assetId) { this.assetId = this.assets[0]?.id || ''; }
    this.load();
  }

  load(): Promise<void> {
    if (!this.orgId) { return Promise.resolve(); }
    const q = { retired: this.showRetired, ...(this.scope === 'site' ? { siteId: this.siteId } : {}), ...(this.scope === 'asset' ? { assetId: this.assetId } : {}) };
    return this.api.list(this.orgId, q).then(r => {
      // a site's view: the organisation's and the site's; an asset's: the organisation's, its site's and its own
      const asset = this.scope === 'asset' ? this.assets.find(a => a.id === this.assetId) : null;
      this.blocks = r.blocks.filter((b: any) => this.scope === 'organisation' || b.level === 'organisation'
        || (this.scope === 'site' && b.level === 'site' && b.siteId === this.siteId)
        || (this.scope === 'asset' && ((b.level === 'asset' && b.assetId === this.assetId) || (b.level === 'site' && asset?.siteId && b.siteId === asset.siteId))));
      this.categories = r.categories; this.loaded = true;
      if (this.picked) { const p = this.blocks.find(b => b.id === this.picked.id); if (p) { this.picked = p; } else { this.picked = null; } }
    }).catch(e => { this.toastr.error('', e.message); });
  }

  overridden(b: any): boolean { return b.level === 'organisation' && this.blocks.some(x => x.key === b.key && x.level !== 'organisation' && x.status !== 'retired'); }

  pick(b: any): void {
    this.making = null; this.picked = b; this.which = b.version ? 'published' : 'draft';
    this.preview();
  }

  startNew(): void {
    this.picked = null; this.keyTouched = false;
    this.making = { title: '', level: this.org.canEditSettings && this.scope === 'organisation' ? 'organisation' : this.scope === 'organisation' ? 'site' : this.scope,
                    siteId: this.siteId || this.sites[0]?.id || '', assetId: this.assetId || this.assets[0]?.id || '', category: 'Other', key: '', references: '', description: '' };
  }
  startVersion(b: any): void {
    this.picked = null; this.keyTouched = true;
    this.making = { title: b.title, copyOf: b.id, copyTitle: b.title, level: b.level === 'organisation' ? 'site' : 'asset', siteId: this.siteId || this.sites[0]?.id || '',
                    assetId: this.assetId || this.assets[0]?.id || '', category: b.category, key: b.key, references: b.references, description: b.description };
  }
  autoKey(): void { if (!this.keyTouched && !this.making.copyOf) { this.making.key = slug(this.making.title); } }

  create(): void {
    const m = this.making;
    this.busy = true;
    this.api.create(this.orgId, { level: m.level, siteId: m.level === 'site' ? m.siteId : undefined, assetId: m.level === 'asset' ? m.assetId : undefined,
                                  title: m.title.trim(), key: m.key || undefined, category: m.category, references: m.references, description: m.description,
                                  copyOf: m.copyOf })
      .then(r => this.router.navigate(['/dashboard/templates', r.id, 'edit'], { queryParams: { back: '/dashboard/admin/blocks' } }))
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  saveDetails(b: any): void {
    this.api.details(this.picked.id, b).then(() => this.toastr.success('', 'Saved')).catch(e => { this.toastr.error('', e.message); this.load(); });
  }

  publish(): void {
    this.busy = true;
    this.tapi.publish(this.picked.id).then(r => { this.toastr.success('', `Published as version ${r.version}`); this.which = 'published'; return this.load(); })
      .then(() => this.preview()).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
  retire(retired: boolean): void {
    this.tapi.retire(this.picked.id, retired).then(() => { this.toastr.success('', retired ? 'Retired: no longer put into new reports' : 'Back in use'); this.showRetired = this.showRetired || retired; this.load(); })
      .catch(e => this.toastr.error('', e.message));
  }
  remove(): void {
    this.confirm.open(`Remove “${this.picked.title}”? It was never published.`, { title: 'Remove the block', trueButtonTitle: 'Remove' }).afterClosed().subscribe(yes => {
      if (!yes) { return; }
      this.tapi.remove(this.picked.id).then(() => { this.picked = null; this.load(); }).catch(e => this.toastr.error('', e.message));
    });
  }

  preview(): void {
    if (!this.picked) { return; }
    const mine = ++this.run;
    this.previewing = true; this.problem = '';
    this.tapi.render({ templateId: this.picked.id, which: this.which, format: 'pdf' }).then(r => {
      if (mine !== this.run) { return; }
      const bytes = Uint8Array.from(atob(r.pdf || ''), ch => ch.charCodeAt(0));
      if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); }
      this.objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.objectUrl + '#view=FitH');
    }).catch(e => { if (mine === this.run) { this.problem = e.message; this.pdfUrl = null; } })
      .finally(() => { if (mine === this.run) { this.previewing = false; } });
  }
}
