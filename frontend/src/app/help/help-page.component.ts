import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { Subscription } from 'rxjs';
import { SignInService } from '../services/sign-in.service';
import { HelpService } from './help.service';
import { AREA_NAMES, EDITION_NAMES, HelpArticle, Hit, INDUSTRY_NAMES, mark, NO_CONTEXT, render, search, words } from './help-content';

/**
 * The help centre (/help, /help/:id): every article by area, searched as you type; an industry chosen shows its steps
 * (else all industries'). Before sign-in only the public ones (getting started, installing); signed in, all of them in
 * your organisation's words.
 */
@Component({
  selector: 'app-help-page',
  imports: [FormsModule, RouterModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="hc" data-part="help-centre">
      <header class="hc__top">
        <a routerLink="/help" class="hc__brand">deepdive <span>help</span></a>
        <input class="hc__q" type="search" [(ngModel)]="query" (ngModelChange)="find()" placeholder="Search the help: a task, a screen, a word…"
               aria-label="Search the help" data-field="help-centre-search" autofocus>
        <label class="hc__ind">For
          <select [(ngModel)]="industry" (ngModelChange)="showArticle()" data-field="help-industry">
            <option value="">every industry</option>
            @for (k of industryKeys; track k) { <option [value]="k">{{ industryNames[k] }}</option> }
          </select></label>
        @if (signedIn) { <a routerLink="/dashboard" class="hc__back">Back to deepdive</a> } @else { <a routerLink="/dashboard" class="hc__back">Sign in</a> }
      </header>
      <div class="hc__main">
        <nav class="hc__nav" aria-label="Help topics">
          @for (g of groups; track g.area) {
            <div class="hc__grp"><b>{{ g.name }}</b>
              @for (a of g.articles; track a.id) {
                <a [routerLink]="['/help', a.id]" [class.on]="a.id === article?.id" [attr.data-nav]="a.id">{{ title(a) }}</a>
              }
            </div>
          }
          @if (!signedIn) { <p class="hc__muted" data-part="help-sign-in">Sign in for help with every screen of the platform.</p> }
        </nav>
        <main class="hc__content" (click)="clicked($event)">
          @if (query.trim()) {
            <p class="hc__muted" data-part="help-count">{{ hits.length ? hits.length + ' articles' : 'Nothing found: try other words, or fewer' }}</p>
            @for (h of hits.slice(0, 50); track h.article.id) {
              <a class="hc__hit" [routerLink]="['/help', h.article.id]" (click)="query = ''" [attr.data-hit]="h.article.id">
                <b [innerHTML]="markText(title(h.article))"></b>
                <span class="hc__muted">{{ areaName(h.article.area) }}{{ h.heading ? ' › ' + h.heading : '' }}</span>
                <span [innerHTML]="markText(h.snippet)"></span>
              </a>
            }
          } @else if (article) {
            <p class="hc__crumb">{{ areaName(article.area) }}</p>
            <h1 data-part="help-title">{{ title(article) }}</h1>
            <p class="hc__sum">{{ summary(article) }}</p>
            <div class="hc__chips">
              @if (article.edition !== 'community') { <span class="chip ed">{{ editionNames[article.edition] }}</span> }
              @if (article.industries[0] !== 'all') { @for (i of article.industries; track i) { <span class="chip">{{ industryNames[i] }}</span> } }
            </div>
            <div class="hc__md help-md" [innerHTML]="html" data-part="help-article"></div>
          } @else if (loaded && locked) {
            <h1 data-part="help-locked">{{ locked.title }}</h1>
            <p>This article is about the platform's screens: <a routerLink="/dashboard">sign in</a> to read it.</p>
          } @else if (loaded) {
            <h1>{{ signedIn ? 'deepdive help' : 'Getting started with deepdive' }}</h1>
            <p>Search above, or pick a topic.</p>
          }
        </main>
      </div>
    </div>
  `,
  styles: [`
    .hc { min-height: 100vh; background: var(--dd-canvas, #f4f4f6); color: var(--dd-ink, #1d1b20); }
    .hc__top { position: sticky; top: 0; z-index: 2; display: flex; gap: 14px; align-items: center; padding: 10px 24px; background: #1d1a2b; color: #fff; }
    .hc__brand { color: #fff; font-weight: 700; font-size: 1.2rem; text-decoration: none; } .hc__brand span { font-weight: 400; color: #c9b8ff; }
    .hc__q { flex: 1; max-width: 640px; padding: 8px 12px; border-radius: 8px; border: 0; font: inherit; }
    .hc__ind { font-size: 0.85rem; } .hc__ind select { margin-left: 6px; padding: 5px; border-radius: 6px; }
    .hc__back { color: #c9b8ff; margin-left: auto; }
    .hc__main { display: grid; grid-template-columns: 290px 1fr; gap: 24px; max-width: 1280px; margin: 0 auto; padding: 20px 24px 60px; }
    .hc__nav { display: flex; flex-direction: column; gap: 14px; font-size: 0.86rem; position: sticky; top: 64px; align-self: start; max-height: calc(100vh - 80px); overflow: auto; }
    .hc__grp { display: flex; flex-direction: column; gap: 3px; } .hc__grp b { font-size: 0.78rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); }
    .hc__grp a { color: inherit; text-decoration: none; padding: 2px 6px; border-radius: 4px; } .hc__grp a:hover { background: rgba(0,0,0,.04); }
    .hc__grp a.on { background: var(--dd-primary, #6d4cc2); color: #fff; }
    .hc__content { background: var(--dd-surface, #fff); border: 1px solid var(--dd-line, #ddd); border-radius: 10px; padding: 24px 32px; max-width: 860px; line-height: 1.6; }
    .hc__content h1 { margin-top: 0; } .hc__crumb { color: var(--dd-ink-2); font-size: 0.8rem; margin: 0; } .hc__sum { color: var(--dd-ink-2); }
    .hc__hit { display: flex; flex-direction: column; gap: 2px; padding: 10px 0; border-bottom: 1px solid var(--dd-line); color: inherit; text-decoration: none; }
    .hc__muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .hc__chips { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 10px; }
    .chip { font-size: 0.74rem; border: 1px solid var(--dd-line); border-radius: 10px; padding: 1px 8px; } .chip.ed { border-color: #6d4cc2; color: #6d4cc2; }
    :host ::ng-deep mark { background: #ffe58f; color: inherit; }
    @media (max-width: 800px) { .hc__main { grid-template-columns: 1fr; } .hc__nav { position: static; max-height: none; } }
  `],
})
export class HelpPageComponent implements OnInit, OnDestroy {
  readonly industryNames = INDUSTRY_NAMES;
  readonly editionNames = EDITION_NAMES;
  readonly industryKeys = Object.keys(INDUSTRY_NAMES);
  signedIn = false;
  loaded = false;
  query = '';
  industry = '';
  hits: Hit[] = [];
  article: HelpArticle | null = null;
  /** An article asked for that needs signing in (a link shared before sign-in). */
  locked: HelpArticle | null = null;
  html: SafeHtml = '';
  groups: { area: string, name: string, articles: HelpArticle[] }[] = [];
  private id: string | null = null;
  private sub?: Subscription;
  constructor(private help: HelpService, private route: ActivatedRoute, private router: Router, private signIn: SignInService,
              private san: DomSanitizer, private cd: ChangeDetectorRef) { }

  ngOnInit(): void {
    Promise.all([this.help.load(), this.signIn.whenKnown().catch(() => null)]).then(([, user]) => {
      this.signedIn = !!user;
      this.loaded = true;
      const shown = this.visible();
      this.groups = Object.keys(AREA_NAMES).map(area => ({ area, name: AREA_NAMES[area], articles: shown.filter(a => a.area === area) })).filter(g => g.articles.length);
      this.sub = this.route.paramMap.subscribe(p => { this.id = p.get('id'); this.showArticle(); });
    });
  }
  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  /** The articles this reader may open: all signed in, the public ones before. */
  private visible(): HelpArticle[] { return this.help.articles.filter(a => this.signedIn || a.public); }
  private ctx() {
    const c = this.signedIn ? this.help.context() : NO_CONTEXT;
    return { ...c, industries: this.industry ? [this.industry] : [] };
  }

  showArticle(): void {
    const shown = this.visible();
    this.article = this.id ? shown.find(a => a.id === this.id) || null : shown[0] || null;
    this.locked = this.id && !this.article ? this.help.articles.find(a => a.id === this.id) || null : null;
    this.html = this.article ? this.san.bypassSecurityTrustHtml(render(this.article.body, this.ctx(), x => `/help/${x}`, { allIndustries: !this.industry })) : '';
    this.cd.markForCheck();
    if (this.route.snapshot.fragment) { setTimeout(() => document.getElementById(this.route.snapshot.fragment!)?.scrollIntoView(), 50); }
  }
  find(): void { this.hits = search(this.visible(), this.query, this.ctx()); this.cd.markForCheck(); }

  clicked(e: Event): void {
    const r = (e.target as HTMLElement).closest('a[data-route]') as HTMLAnchorElement | null;
    if (r) { e.preventDefault(); this.router.navigateByUrl(String(r.dataset['route'])); return; }
    const a = (e.target as HTMLElement).closest('a[data-help]') as HTMLAnchorElement | null;
    if (!a) { return; }
    e.preventDefault();
    const [id, anchor] = String(a.dataset['help']).split('#');
    this.router.navigate(['/help', id], anchor ? { fragment: anchor } : {});
  }

  title(a: HelpArticle): string { return words(a.title, this.ctx()); }
  summary(a: HelpArticle): string { return words(a.summary, this.ctx()); }
  areaName(a: string): string { return AREA_NAMES[a] || a; }
  markText(t: string): string { return mark(t, this.query); }
}
