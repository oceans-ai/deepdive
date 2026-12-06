import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { RouterModule } from '@angular/router';
import { BackendService } from '../services/backend.service';

/**
 * About deepdive (decided 2026-11-30; open before sign-in too): the product, its version and the edition this
 * installation runs (one version for every edition: functions/src/version.ts), whose product it is, the terms, the
 * licences and where its source can be had (the AGPL asks a network service to offer it), help and support.
 */
@Component({
  selector: 'app-about-page',
  imports: [RouterModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ab" data-part="about">
      <header class="ab__top">
        <a routerLink="/dashboard" class="ab__brand"><img src="assets/brand/deepdive-wordmark-on-dark.svg" alt="deepdive"></a>
        <a routerLink="/dashboard" class="ab__back">Back to deepdive</a>
      </header>
      <main class="ab__main">
        <h1>About deepdive</h1>
        <p class="ab__version" data-part="about-version">deepdive {{ v?.version || '…' }}<span>{{ edition }}</span></p>
        <p>Inspection and condition data for your assets: images, video, thermal, 3D and drawings, AI-assisted findings, assessments and reports.</p>
        <dl>
          <dt>Made by</dt>
          <dd data-part="about-by">oceans.ai, <a href="https://www.oceansai.tech/" target="_blank" rel="noopener">Oceans AI Pte Ltd</a></dd>
          <dt>Version</dt>
          <dd>{{ v?.version || '…' }}. Every edition runs the same version; the edition decides which features this installation has
            (<a routerLink="/help/editions">Editions</a>).</dd>
          <dt>Terms</dt>
          <dd><a routerLink="/terms">Terms of use</a> · <a routerLink="/privacy">Privacy notice</a></dd>
          <dt>Licences</dt>
          <dd>{{ v?.licence ? 'deepdive: ' + v.licence + '. ' : '' }}The open-source components deepdive uses, and their licences, are listed in
            THIRD_PARTY_NOTICES.md with deepdive's files.</dd>
          <dt>Source code</dt>
          <dd data-part="about-source">@if (v?.sourceUrl) { <a [href]="v.sourceUrl" target="_blank" rel="noopener">{{ v.sourceUrl }}</a> }
            @else { It comes with this installation's files; ask whoever runs it. }</dd>
          <dt>Help</dt>
          <dd><a routerLink="/help">The help centre</a>; in the app, <b>?</b> › Help on this screen (F1), and ? › Support for who to contact.</dd>
        </dl>
      </main>
    </div>
  `,
  styles: [`
    .ab { min-height: 100vh; background: var(--dd-canvas, #f4f4f6); color: var(--dd-ink, #1d1b20); }
    .ab__top { display: flex; align-items: center; justify-content: space-between; padding: 10px 24px; background: #1d1a2b; }
    .ab__brand img { height: 22px; display: block; } .ab__back { color: #fff; text-decoration: none; font-size: 0.9rem; }
    .ab__main { max-width: 720px; margin: 0 auto; padding: 32px 24px; line-height: 1.55; }
    h1 { font-size: 1.6rem; margin: 0 0 6px; }
    .ab__version { font-family: var(--dd-font-mono); font-size: 1.05rem; margin: 0 0 18px; } .ab__version span { margin-left: 10px; font-family: inherit; color: var(--dd-primary); }
    dl { display: grid; grid-template-columns: 140px 1fr; gap: 10px 18px; margin-top: 24px; } dt { color: var(--dd-ink-2); font-weight: 600; } dd { margin: 0; }
    a { color: var(--dd-primary); }
  `],
})
export class AboutPageComponent implements OnInit {
  v: any = null;
  constructor(private backend: BackendService, private cd: ChangeDetectorRef) { }
  get edition(): string { const e = this.v?.edition; return e ? e[0].toUpperCase() + e.slice(1) : ''; }
  ngOnInit(): void { this.backend.platformApi.account.version().then(v => { this.v = v; this.cd.markForCheck(); }).catch(() => null); }
}
