import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { Subscription } from 'rxjs';
import { HelpService } from './help.service';
import { EDITION_NAMES, HelpArticle, Hit, INDUSTRY_NAMES, mark, render, search, words } from './help-content';

/**
 * Context help ("?" › Help on this screen, or F1): a panel beside the screen with what it is for and what you can do
 * there, for your industry and role, and a search over all help. Links between articles open in the panel; the help
 * centre (/help) has the same articles in full.
 */
@Component({
  selector: 'app-help-panel',
  imports: [FormsModule, RouterModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open) {
      <aside class="hp" role="complementary" aria-label="Help" data-part="help-panel">
        <header class="hp__head">
          <b>Help</b>
          <input #q class="hp__q" type="search" [(ngModel)]="query" (ngModelChange)="find()" placeholder="Search all help" aria-label="Search all help" data-field="help-search">
          <button type="button" class="hp__x" (click)="help.close()" aria-label="Close help" data-act="help-close"><mat-icon>close</mat-icon></button>
        </header>
        <div class="hp__body" #body (click)="clicked($event)">
          @if (query.trim()) {
            <p class="hp__muted">{{ hits.length ? hits.length + ' found' : 'Nothing found: try other words' }}</p>
            @for (h of hits.slice(0, 30); track h.article.id) {
              <button type="button" class="hp__hit" (click)="show(h.article.id)" [attr.data-hit]="h.article.id">
                <b [innerHTML]="markText(title(h.article))"></b>
                <span class="hp__muted">{{ area(h.article) }}{{ h.heading ? ' › ' + h.heading : '' }}</span>
                <span [innerHTML]="markText(h.snippet)"></span>
              </button>
            }
          } @else if (article) {
            @if (others.length) {
              <div class="hp__others" data-part="help-others">
                @for (a of screenArticles; track a.id) {
                  <button type="button" [class.on]="a.id === article.id" (click)="show(a.id)">{{ title(a) }}</button>
                }
              </div>
            }
            <h2 class="hp__title" data-part="help-title">{{ title(article) }}</h2>
            <div class="hp__chips">
              @if (article.edition !== 'community') { <span class="chip ed">{{ editionName(article.edition) }}</span> }
              @for (i of shownIndustries; track i) { <span class="chip">{{ industryName(i) }}</span> }
            </div>
            <div class="hp__md help-md" [innerHTML]="html" data-part="help-article"></div>
          } @else if (loaded) {
            <p class="hp__muted" data-part="help-none">No help written for this screen yet. Search above, or open the help centre.</p>
          }
        </div>
        <footer class="hp__foot">
          <a [routerLink]="['/help', article?.id || '']" (click)="help.close()" data-act="help-centre">Open in the help centre</a>
          <span class="hp__muted">F1 opens and closes this</span>
        </footer>
      </aside>
    }
  `,
  styles: [`
    .hp { position: fixed; top: 52px; right: 0; bottom: 0; width: min(460px, 100vw); z-index: 1000; display: flex; flex-direction: column;
          background: var(--dd-surface, #fff); color: var(--dd-ink); border-left: 1px solid var(--dd-line); box-shadow: -8px 0 24px rgba(0,0,0,.12); }
    .hp__head { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-bottom: 1px solid var(--dd-line); }
    .hp__q { flex: 1; padding: 6px 10px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent; color: inherit; font: inherit; }
    .hp__x { border: 0; background: transparent; cursor: pointer; color: inherit; }
    .hp__body { flex: 1; overflow: auto; padding: 12px 16px; font-size: 0.9rem; line-height: 1.5; }
    .hp__foot { display: flex; justify-content: space-between; padding: 8px 14px; border-top: 1px solid var(--dd-line); font-size: 0.82rem; }
    .hp__foot a { color: var(--dd-primary); }
    .hp__muted { color: var(--dd-ink-2); font-size: 0.8rem; }
    .hp__hit { display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left; border: 0; border-bottom: 1px solid var(--dd-line); background: transparent;
               padding: 8px 2px; cursor: pointer; color: inherit; font: inherit; }
    .hp__hit:hover { background: var(--dd-raised, rgba(0,0,0,.03)); }
    .hp__others { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
    .hp__others button { border: 1px solid var(--dd-line); background: transparent; border-radius: 12px; padding: 2px 10px; font-size: 0.78rem; cursor: pointer; color: inherit; }
    .hp__others button.on { border-color: var(--dd-primary); color: var(--dd-primary); font-weight: 600; }
    .hp__title { font-size: 1.15rem; margin: 4px 0 4px; }
    .hp__chips { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 6px; }
    .chip { font-size: 0.72rem; border: 1px solid var(--dd-line); border-radius: 10px; padding: 1px 8px; } .chip.ed { border-color: #6d4cc2; color: #6d4cc2; }
    :host ::ng-deep .hp__md mark, :host ::ng-deep .hp__hit mark { background: #ffe58f; color: inherit; }
  `],
})
export class HelpPanelComponent implements OnInit, OnDestroy {
  @ViewChild('q') q?: ElementRef<HTMLInputElement>;
  open = false;
  loaded = false;
  query = '';
  hits: Hit[] = [];
  article: HelpArticle | null = null;
  screenArticles: HelpArticle[] = [];
  html: SafeHtml = '';
  private sub?: Subscription;
  constructor(public help: HelpService, private router: Router, private san: DomSanitizer, private cd: ChangeDetectorRef) { }

  get others(): HelpArticle[] { return this.screenArticles.filter(a => a.id !== this.article?.id); }
  get shownIndustries(): string[] { return this.article && this.article.industries[0] !== 'all' ? this.article.industries : []; }

  ngOnInit(): void {
    this.sub = this.help.panel$.subscribe(p => {
      this.open = p.open;
      if (!p.open) { this.cd.markForCheck(); return; }
      this.help.load().then(() => {
        this.loaded = true;
        this.screenArticles = this.help.forThisScreen();
        this.show(p.articleId || this.screenArticles[0]?.id || null, false);
        setTimeout(() => this.q?.nativeElement.focus(), 50);
      });
    });
  }
  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  @HostListener('document:keydown', ['$event'])
  key(e: KeyboardEvent): void {
    if (e.key === 'F1') { e.preventDefault(); this.help.toggle(); }
    else if (e.key === 'Escape' && this.open) { this.help.close(); }
  }

  show(id: string | null, clearQuery = true): void {
    if (clearQuery) { this.query = ''; this.hits = []; }
    this.article = id ? this.help.articles.find(a => a.id === id) || null : null;
    this.html = this.article ? this.san.bypassSecurityTrustHtml(render(this.article.body, this.help.context(), x => `/help/${x}`)) : '';
    this.cd.markForCheck();
  }
  find(): void { this.hits = search(this.help.articles, this.query, this.help.context()); this.cd.markForCheck(); }

  /** A link to another article opens it here; a heading link scrolls to it. */
  clicked(e: Event): void {
    const r = (e.target as HTMLElement).closest('a[data-route]') as HTMLAnchorElement | null;
    if (r) { e.preventDefault(); this.help.close(); this.router.navigateByUrl(String(r.dataset['route'])); return; }
    const a = (e.target as HTMLElement).closest('a[data-help]') as HTMLAnchorElement | null;
    if (!a) { return; }
    e.preventDefault();
    const [id, anchor] = String(a.dataset['help']).split('#');
    this.show(id);
    if (anchor) { setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }), 30); }
  }

  title(a: HelpArticle): string { return words(a.title, this.help.context()); }
  area(a: HelpArticle): string { return a.area.replace(/-/g, ' '); }
  markText(t: string): string { return mark(t, this.query); }
  industryName(i: string): string { return INDUSTRY_NAMES[i] || i; }
  editionName(e: string): string { return EDITION_NAMES[e] || e; }
}
