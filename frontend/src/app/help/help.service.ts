import { Injectable } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { filter } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { ASSET_CLASSES } from '../models/hierarchy';
import { forScreen, HelpArticle, HelpContext, industryOfPreset, NO_CONTEXT } from './help-content';

/**
 * The help (help/README.md): its articles (assets/help/index.json, written by dev/help/build.py), the reader's context
 * (their organisation's words, the screen's industry, their edition and what they may do) and the context help panel's
 * state ("?" › Help on this screen, or F1).
 */
@Injectable({ providedIn: 'root' })
export class HelpService {
  private loaded: Promise<HelpArticle[]> | null = null;
  articles: HelpArticle[] = [];
  /** The panel: open, and the article shown in it (null: the screen's). */
  readonly panel$ = new BehaviorSubject<{ open: boolean, articleId: string | null }>({ open: false, articleId: null });
  private me: { operator: boolean, edition: string } | null = null;
  private meAsked = false;

  constructor(private backend: BackendService, private org: OrgContextService, private ui: UiService, private router: Router) {
    // the panel follows the screen: a new screen shows its own help
    this.router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => {
      const p = this.panel$.value;
      if (p.open && p.articleId) { this.panel$.next({ open: true, articleId: null }); }
    });
  }

  load(): Promise<HelpArticle[]> {
    if (!this.loaded) {
      this.loaded = fetch('/assets/help/index.json', { cache: 'no-cache' }).then(r => r.json()).then(d => (this.articles = d.articles || []))
        .catch(() => { this.loaded = null; return []; });
    }
    return this.loaded;
  }

  open(articleId: string | null = null): void { this.panel$.next({ open: true, articleId }); }
  close(): void { this.panel$.next({ open: false, articleId: null }); }
  toggle(): void { this.panel$.value.open ? this.close() : this.open(); }

  /** The screen now: its path (with the asset's or inspection's id) and the tab open (#key). */
  screen(): { path: string, tab: string | null } {
    const t = this.router.parseUrl(this.router.url);
    const path = '/' + (t.root.children['primary']?.segments || []).map(s => s.path).join('/');
    // the tab open: #key (shared/section-tabs), or ?tab=key (pages that keep it in the query)
    return { path, tab: t.fragment || t.queryParams['tab'] || null };
  }

  /** The articles for the screen now, its own first. */
  forThisScreen(): HelpArticle[] { const s = this.screen(); return forScreen(this.articles, s.path, s.tab); }

  /** Who is reading, on which screen: their words, the industries that apply, their edition, what they may do. */
  context(): HelpContext {
    if (!this.backend.getCurrentUser()?.uid) { return NO_CONTEXT; }
    if (!this.meAsked) {
      this.meAsked = true;
      this.backend.platformApi.operator.me().then(m => { this.me = m; }).catch(() => null);
    }
    const lw = (level: any, plural = false) => (this.org.label(level, plural) || '').toLowerCase();
    return {
      words: { asset: lw('asset'), assets: lw('asset', true), site: lw('site'), sites: lw('site', true), client: lw('client'), clients: lw('client', true) },
      industries: this.industries(),
      edition: this.me?.edition || null,
      may: { edit: this.org.canEdit, settings: this.org.canEditSettings, standards: this.org.managesStandards, operator: !!this.me?.operator },
    };
  }

  /** The screen's industry (an asset's, or an inspection's asset's), else the organisation's packs. */
  private industries(): string[] {
    const segs = this.screen().path.split('/');
    let asset: any = null;
    const ai = segs.indexOf('assets'), pi = segs.indexOf('projects');
    if (ai >= 0 && segs[ai + 1] && segs[ai + 1] !== 'new') { asset = (this.ui.allAssets || []).find((a: any) => a.id === segs[ai + 1]); }
    if (!asset && pi >= 0 && segs[pi + 1]) {
      const p = (this.ui.allProjects || []).find((x: any) => x.id === segs[pi + 1]);
      asset = p ? (this.ui.allAssets || []).find((a: any) => a.id === p.assetId) : null;
    }
    if (asset) {
      const cls = ASSET_CLASSES.find(c => c.id === (asset.assetClass || asset.assetType));
      const ind = industryOfPreset(cls?.presetId);
      if (ind) { return [ind]; }
    }
    const packs = this.org.packs || [];
    return packs.filter(p => ['wind', 'solar', 'offshore', 'process', 'generic'].includes(p));
  }
}
