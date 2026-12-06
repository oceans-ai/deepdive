import { Component, ChangeDetectionStrategy, OnInit } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { BackendService } from '../services/backend.service';

/**
 * A report's verification page (/verify/:code, no sign-in; the reports plan, R4; functions/src/api/html-reports.ts
 * verify): what was issued under the code printed on the report (its QR code), whether it is still the current
 * revision, and a check that a PDF one has is the one issued: its SHA-256, worked out here in the browser (the file
 * isn't sent anywhere).
 */
@Component({
  selector: 'app-verify-page',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <main class="vp">
      <img src="assets/brand/deepdive-wordmark.svg" alt="deepdive" class="vp__logo dd-on-light">
      <img src="assets/brand/deepdive-wordmark-on-dark.svg" alt="deepdive" class="vp__logo dd-on-dark">
      <h1>Report verification</h1>
      @if (info) {
        <section class="vp__card" data-part="verified">
          <div class="vp__state" [class.is-old]="info.status !== 'current'" data-part="state">
            <mat-icon>{{ info.status === 'current' ? 'verified' : 'history' }}</mat-icon>
            {{ info.status === 'current' ? 'Issued, and the current revision' : 'Issued, and since superseded' }}
          </div>
          <dl>
            <dt>Report</dt><dd>{{ info.title }}</dd>
            @if (info.documentNumber) { <dt>Document number</dt><dd class="mono">{{ info.documentNumber }}</dd> }
            <dt>Revision</dt><dd>{{ info.revision }}</dd>
            <dt>Issued</dt><dd>{{ info.issuedAt | date:'d MMM y, HH:mm' }}@if (info.issuedBy) { by {{ info.issuedBy }}}</dd>
            @if (info.supersededBy) {
              <dt>Superseded by</dt><dd>Revision {{ info.supersededBy.revision }}@if (info.supersededBy.issuedAt) {, issued {{ info.supersededBy.issuedAt | date:'d MMM y' }}}
                @if (info.supersededBy.verifyCode) { · <a [routerLink]="['/verify', info.supersededBy.verifyCode]">its verification</a>}</dd>
            }
            <dt>SHA-256 of the issued PDF</dt><dd class="mono hash" data-part="sha">{{ info.sha256 }}</dd>
            @if (info.record?.sealed) {
              <dt>Sealed record</dt>
              <dd data-part="record" [attr.data-intact]="info.record.intact">
                @if (info.record.intact) { Still matches its seal: unchanged since it was sealed, its signature good. }
                @else { Doesn't match its seal: {{ info.record.problems?.join('; ') }}. Ask whoever issued it. }
              </dd>
            }
          </dl>
          <div class="vp__drop" (dragover)="$event.preventDefault()" (drop)="dropped($event)">
            <p>Check a copy: choose the PDF you have, or drop it here. It is checked in your browser and not sent anywhere.</p>
            <input type="file" accept="application/pdf" (change)="picked($any($event.target).files?.[0])" data-part="file" aria-label="The PDF to check">
            @if (result) {
              <p class="vp__result" [class.ok]="result === 'match'" data-part="result">
                <mat-icon>{{ result === 'match' ? 'check_circle' : 'error' }}</mat-icon>
                {{ result === 'match' ? 'This file is the PDF that was issued, unchanged.' : 'This file is not the PDF that was issued: it differs from it (or is another revision, or a copy marked superseded).' }}
              </p>
            }
          </div>
        </section>
      } @else if (error) {
        <section class="vp__card" data-part="unknown"><div class="vp__state is-old"><mat-icon>help</mat-icon> {{ error }}</div>
          <p>Check the code on the report, or ask whoever issued it.</p></section>
      } @else { <p>Checking…</p> }
    </main>`,
  styles: [`
    .vp { max-width: 720px; margin: 40px auto; padding: 0 16px; color: var(--dd-ink); }
    .vp__logo { height: 32px; }
    h1 { font-size: 1.4rem; margin: 12px 0 16px; }
    .vp__card { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 16px 18px; }
    .vp__state { display: flex; align-items: center; gap: 8px; font-weight: 700; color: var(--dd-ok, #1f7a4d); margin-bottom: 10px; }
    .vp__state.is-old { color: var(--dd-serious, #b35c00); }
    dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 0 0 14px; }
    dt { color: var(--dd-ink-2); font-size: 0.88rem; } dd { margin: 0; }
    .mono { font-family: var(--dd-font-mono); } .hash { font-size: 0.8rem; word-break: break-all; }
    .vp__drop { border: 1px dashed var(--dd-line); border-radius: var(--dd-radius); padding: 10px 12px; }
    .vp__drop p { margin: 0 0 8px; font-size: 0.9rem; }
    .vp__result { display: flex; gap: 6px; align-items: center; color: var(--dd-critical, #b00020); font-weight: 600; margin-top: 10px !important; }
    .vp__result.ok { color: var(--dd-ok, #1f7a4d); }
  `],
})
export class VerifyPageComponent implements OnInit {
  info: any = null;
  error = '';
  result: 'match' | 'differs' | null = null;

  constructor(private backend: BackendService, private route: ActivatedRoute) { }

  ngOnInit(): void {
    this.route.paramMap.subscribe(p => {
      this.info = null; this.error = ''; this.result = null;
      this.backend.platformApi.htmlReports.verify(p.get('code') || '').then(i => this.info = i).catch(e => this.error = e.message || 'Not found');
    });
  }

  dropped(e: DragEvent): void { e.preventDefault(); this.picked(e.dataTransfer?.files?.[0]); }

  picked(file?: File): void {
    if (!file) { return; }
    file.arrayBuffer().then(buf => crypto.subtle.digest('SHA-256', buf)).then(d => {
      const hex = Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join('');
      this.result = hex === this.info?.sha256 ? 'match' : 'differs';
    });
  }
}
