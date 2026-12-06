import { Component, OnInit, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { BackendService } from '../services/backend.service';

/** Escaped, then the few marks the legal texts use: ## headings, - lists, **bold**, paragraphs. */
export function legalHtml(md: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const out: string[] = [];
  let list = false, para: string[] = [];
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } if (list) { out.push('</ul>'); list = false; } };
  for (const raw of String(md || '').split('\n')) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const h = /^(#{2,4})\s+(.*)$/.exec(line);
    if (h) { flush(); out.push(`<h4>${inline(h[2])}</h4>`); continue; }
    const li = /^[-*]\s+(.*)$/.exec(line);
    if (li) { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(li[1])}</li>`); continue; }
    if (list) { out.push('</ul>'); list = false; }
    para.push(line);
  }
  flush();
  return out.join('\n');
}

/**
 * The installation's terms of use (/terms) and privacy notice (/privacy), as its operator published them
 * (functions/src/api/legal.ts); Oceans.ai's own terms on an installation Oceans.ai runs.
 */
@Component({
    selector: 'app-terms',
    templateUrl: './terms.component.html',
    styleUrls: ['./terms.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TermsComponent implements OnInit {
  origin = window.location.origin;
  which: 'terms' | 'privacy' = 'terms';
  controller: any = null;
  version = 0;
  html: SafeHtml = '';
  constructor(private route: ActivatedRoute, private backend: BackendService, private san: DomSanitizer, private cdr: ChangeDetectorRef) { }

  /** Oceans.ai's own terms (/oceans-terms/:which): the Community terms, the licence's, shared training's. */
  oceans: { title: string, version: number, date: string | null } | null = null;

  ngOnInit(): void {
    const own = this.route.snapshot.paramMap.get('which');
    if (this.route.snapshot.data?.['oceans'] && own) {
      this.backend.platformApi.operator.oceansTerms(own).then(t => {
        this.oceans = { title: t.title, version: t.version, date: t.date };
        this.html = this.san.bypassSecurityTrustHtml(legalHtml(t.text || ''));
        this.cdr.markForCheck();
      }).catch(() => { this.oceans = { title: 'Not found', version: 0, date: null }; this.cdr.markForCheck(); });
      return;
    }
    this.which = this.route.snapshot.data?.['which'] === 'privacy' ? 'privacy' : 'terms';
    this.backend.platformApi.operator.published().then(l => {
      this.controller = l?.controller || null;
      const t = l?.[this.which] || {};
      this.version = t.version || 0;
      this.html = this.san.bypassSecurityTrustHtml(legalHtml(t.text || ''));
      this.cdr.markForCheck();
    }).catch(() => { this.cdr.markForCheck(); });
  }
}
