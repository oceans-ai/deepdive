import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { legalHtml } from '../terms/terms.component';

/**
 * The operators' Terms and privacy card (/operator#legal; functions/src/api/legal.ts; security review G1): who is
 * responsible for personal data here (the controller), and this installation's terms of use and privacy notice: the
 * operator's own, written or pasted here (deepdive offers no templates: the user's decision, 2026-12-02). Publishing a
 * new version asks everyone to accept it at their next visit.
 */
@Component({
  selector: 'app-legal-card',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>Terms and privacy</h2>
    <p class="sub">Who is responsible for the personal data this installation holds, and the terms of use and privacy notice everyone who signs in
      reads and accepts. They are yours: write them, or paste the ones your legal adviser prepared. deepdive offers none of its own.</p>
    @if (v) {
      @if (!v.published.terms || !v.published.privacy) {
        <p class="lg__warn" data-part="legal-missing">Until both are published, people use this installation without accepting any terms or reading how their
          personal data is handled; as its operator you carry the risk of that.</p>
      }
      @if (v) {
        <h3>Who is responsible (the controller)</h3>
        <div class="grid">
          <label>Name<input [(ngModel)]="c.name" placeholder="e.g. Northwind Inspection Ltd" data-field="name"></label>
          <label>Privacy contact (email)<input [(ngModel)]="c.email" placeholder="privacy@…" data-field="email"></label>
          <label class="wide">Address<input [(ngModel)]="c.address" data-field="address"></label>
          <label>Data protection officer<input [(ngModel)]="c.dpo" [placeholder]="v.defaults.dpo" data-field="dpo"></label>
          <label>Data protection authority<input [(ngModel)]="c.authority" placeholder="e.g. the ICO (ico.org.uk)" data-field="authority"></label>
          <label class="wide">Service providers who help run it<input [(ngModel)]="c.processors" [placeholder]="v.defaults.processors" data-field="processors"></label>
          <label class="wide">Transfers outside your country (if any)<textarea rows="2" [(ngModel)]="c.transfers" data-field="transfers"></textarea></label>
          <label class="wide">Liability (terms)<textarea rows="2" [(ngModel)]="c.liability" [placeholder]="v.defaults.liability" data-field="liability"></textarea></label>
          <label class="wide">Governing law (terms)<input [(ngModel)]="c.law" [placeholder]="v.defaults.law" data-field="law"></label>
        </div>
        <div class="lg__docs">
          @for (w of docs; track w.key) {
            <section [attr.data-doc]="w.key">
              <h3>{{ w.label }}
                <span class="chip" [class.ok]="!!v.published[w.key]">{{ v.published[w.key] ? 'Version ' + v.published[w.key].version + ', ' + (v.published[w.key].date | date:'d MMM y') : 'Not published' }}</span>
              </h3>
              <div class="lg__edit">
                <textarea rows="16" [(ngModel)]="draft[w.key]" [attr.data-field]="w.key + '-text'" [placeholder]="'Your ' + w.label.toLowerCase() + ', in plain text or Markdown (## headings, - lists, **bold**)'"></textarea>
                <div class="lg__preview" [innerHTML]="preview(w.key)"></div>
              </div>
            </section>
          }
        </div>
        <p class="sub">{{ marks }} and the other marks are filled in from the details above when people read it; the retention lines from this installation's settings.</p>
        <div class="row">
          <button mat-stroked-button (click)="save()" [disabled]="busy" data-action="save">Save</button>
          <button mat-flat-button color="primary" (click)="publish()" [disabled]="busy || !c.name || !c.email || !draft.terms?.trim() || !draft.privacy?.trim()" data-action="publish">Save and publish both</button>
        </div>
      }
    }`,
  styles: [`
    .sub { color: var(--dd-ink-2); } h3 { font-size: 1rem; margin: 16px 0 8px; display: flex; align-items: center; gap: 8px; }
    .lg__warn { padding: 8px 10px; border-left: 3px solid var(--dd-critical, #c62828); background: color-mix(in srgb, var(--dd-critical, #c62828) 7%, transparent); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 8px 12px; }
    .grid label { display: grid; gap: 4px; font-size: .85rem; } .grid .wide { grid-column: 1 / -1; }
    input, textarea { font: inherit; padding: 6px 8px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
    .lg__edit { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; } .lg__edit textarea { width: 100%; font-family: var(--dd-font-mono); font-size: .8rem; }
    .lg__preview { border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); padding: 8px 12px; max-height: 360px; overflow: auto; font-size: .85rem; }
    .chip { font-size: .72rem; padding: 1px 6px; border: 1px solid var(--dd-line); border-radius: 3px; color: var(--dd-ink-2); font-weight: 400; } .chip.ok { color: var(--dd-ok, #2E7D32); }
    .row { display: flex; gap: 8px; margin-top: 12px; }
    @media (max-width: 800px) { .lg__edit { grid-template-columns: 1fr; } }
  `],
})
export class LegalCardComponent implements OnInit {
  v: any = null;
  c: any = {};
  draft: any = { terms: '', privacy: '' };
  busy = false;
  marks = '{{controller.name}}';
  docs = [{ key: 'terms', label: 'Terms of use' }, { key: 'privacy', label: 'Privacy notice' }];
  constructor(private backend: BackendService, private toastr: ToastrService, private san: DomSanitizer, private cdr: ChangeDetectorRef) { }

  ngOnInit(): void { this.load(); }
  private take(v: any) { this.v = v; this.c = { ...(v?.controller || {}) }; this.draft = { ...(v?.draft || {}) }; this.cdr.markForCheck(); }
  load() { this.backend.platformApi.operator.legal().then(v => this.take(v)).catch(e => this.toastr.error(e.message)); }

  /** As people will read it: the marks filled from the details above (the server fills them for real). */
  preview(key: string): SafeHtml {
    const r = this.v?.retention || {};
    const text = String(this.draft[key] || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m: string, k: string) =>
      k.startsWith('controller.') ? (this.c[k.slice(11)] || this.v?.defaults?.[k.slice(11)] || '') : k.startsWith('retention.') ? (r[k.slice(10)] || '') : k === 'version' ? 'next' : k === 'date' ? 'when published' : '');
    return this.san.bypassSecurityTrustHtml(legalHtml(text));
  }

  save(): Promise<any> {
    this.busy = true;
    return this.backend.platformApi.operator.saveLegal({ controller: this.c, terms: this.draft.terms, privacy: this.draft.privacy })
      .then(v => { this.take(v); this.toastr.success('Saved'); })
      .catch(e => { this.toastr.error(e.message); throw e; }).finally(() => { this.busy = false; this.cdr.markForCheck(); });
  }
  publish() {
    if (!confirm('Publish the terms of use and privacy notice? Everyone accepts the new version at their next visit.')) { return; }
    this.save().then(() => { this.busy = true; return this.backend.platformApi.operator.publishLegal('both'); })
      .then(v => { this.take(v); this.toastr.success('Published: people accept the new version at their next visit'); })
      .catch(e => this.toastr.error(e.message)).finally(() => { this.busy = false; this.cdr.markForCheck(); });
  }
}
