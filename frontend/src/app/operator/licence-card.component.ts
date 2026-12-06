import { ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, OnInit, Output } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * The installation's licence (Operator › Installation; functions/src/licence.ts; docs/EDITIONS.md): which edition it
 * runs and why, the licence's customer and expiry, adding or replacing one, removing it. Without a valid licence the
 * installation runs Community. Development stacks (DEEPDIVE_DEV_EDITIONS=1) also show the old edition switch.
 */
@Component({
  selector: 'app-licence-card',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>Licence</h2>
    @if (l) {
      <p class="lc__now" data-part="licence-edition" [attr.data-tier]="l.tier">
        This installation runs <b>{{ label(l.tier) }}</b>@if (l.state === 'none' && l.tier === 'community') {<span>, the free edition. Professional and Enterprise come with a licence from Oceans.ai.</span>}
      </p>
      @if (l.licence) {
        <dl class="lc__info" data-part="licence-info">
          <dt>Licence</dt><dd>{{ label(l.licence.edition) }}{{ l.licence.kind === 'evaluation' ? ' (trial)' : '' }}</dd>
          <dt>For</dt><dd>{{ l.licence.customer?.name }}</dd>
          <dt>Until</dt><dd>{{ l.licence.expires }}{{ l.licence.daysLeft >= 0 ? ' (' + l.licence.daysLeft + ' days)' : '' }}</dd>
          @if (l.licence.limits?.organisations) { <dt>Organisations</dt><dd>up to {{ l.licence.limits.organisations }}</dd> }
        </dl>
      }
      @if (l.commercial === false && l.tier !== 'community') {
        <div class="lc__warn" data-part="licence-upgrade">
          <b>One step left:</b> this installation runs the Community images, which don't include {{ label(l.tier) }}'s features. On the server, in
          deepdive's folder, run <code class="cmd" data-part="upgrade-command">./deepdive upgrade</code>
          <button mat-icon-button type="button" (click)="copy('./deepdive upgrade')" aria-label="Copy the command" matTooltip="Copy"><mat-icon>content_copy</mat-icon></button>
          It downloads the {{ label(l.tier) }} images with this licence and restarts; your data stays as it is.
        </div>
      }
      @if (l.why) { <p class="lc__warn" [class.bad]="l.state !== 'grace'" data-part="licence-why" [attr.data-state]="l.state">{{ l.why }}</p> }
      @if (!l.licence || l.state !== 'valid' || (l.licence.daysLeft ?? 99) <= 30) {
        <p class="sub" data-part="licence-contact">{{ l.licence ? 'To upgrade or renew' : 'For a trial of Professional, or a licence' }}, contact Oceans.ai with this installation's id:
          <code data-part="installation-id">{{ l.installation }}</code></p>
      }
      <label class="lc__add">{{ l.licence ? 'Replace it with a new licence' : 'Add a licence' }}
        <textarea rows="3" [(ngModel)]="text" placeholder="deepdive-licence-1.…" data-field="licence-text"></textarea></label>
      @if (text.trim()) {
        <label class="lc__accept"><input type="checkbox" [(ngModel)]="licenceAccept" data-field="licence-accept">
          I accept the <a href="/oceans-terms/licence" target="_blank" rel="noopener">licence terms</a>, including the access terms for the official images,
          for the organisation that runs this installation (a signed agreement with Oceans.ai comes first).</label>
      }
      <div class="row">
        <button mat-flat-button color="primary" (click)="add()" [disabled]="busy || !text.trim() || !licenceAccept" data-action="licence-add">{{ l.licence ? 'Replace' : 'Add' }}</button>
        @if (l.licence) { <button mat-button color="warn" (click)="remove()" [disabled]="busy" data-action="licence-remove">Remove the licence</button> }
      </div>
      @if (l.devSwitch) {
        <p class="sub dev" data-part="dev-switch">Development stack: the edition can also be switched without a licence.
          <select [ngModel]="l.tier" (ngModelChange)="switchTo($event)" data-field="edition">
            <option value="community">Community</option><option value="professional">Professional</option><option value="enterprise">Enterprise</option>
          </select></p>
      }
    }`,
  styles: [`
    .sub { color: var(--dd-ink-2); font-size: .88rem; } .lc__now { margin: 0 0 8px; }
    .lc__info { display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; margin: 0 0 8px; } .lc__info dt { color: var(--dd-ink-2); }
    .lc__warn { padding: 6px 10px; border-left: 3px solid var(--dd-warn, #a86400); } .lc__warn.bad { border-color: var(--dd-critical, #c62828); }
    .lc__add { display: grid; gap: 4px; margin-top: 8px; } .lc__add textarea { font-family: var(--dd-font-mono); font-size: .8rem; padding: 6px 8px;
      border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
    .row { display: flex; gap: 8px; margin-top: 8px; } code { font-size: .8rem; } .dev { margin-top: 12px; }
    .lc__accept { display: flex; gap: 6px; align-items: flex-start; font-size: .86rem; margin-top: 8px; } .lc__accept input { margin-top: 3px; }
    .cmd { font-size: .9rem; padding: 2px 6px; background: var(--dd-surface-2, rgba(0,0,0,.06)); border-radius: 4px; }
  `],
})
export class LicenceCardComponent implements OnInit {
  @Output() changed = new EventEmitter<any>();
  l: any = null; text = ''; busy = false; licenceAccept = false;
  private versions: Record<string, number> = {};
  constructor(private backend: BackendService, private toastr: ToastrService, private cdr: ChangeDetectorRef) { }
  ngOnInit(): void {
    this.load();
    // the version of Oceans.ai's licence terms accepted here (the server checks it is the current one)
    this.backend.platformApi.operator.oceansTerms('licence').then(t => this.versions['licence'] = t.version).catch(() => null);
  }
  label(t: string) { return ({ community: 'Community', professional: 'Professional', enterprise: 'Enterprise' } as any)[t] || t; }
  private take(l: any, said?: string) {
    const before = this.l?.tier;
    this.l = l; this.text = ''; this.cdr.markForCheck();
    if (said) { this.toastr.success('', said); }
    if (before && before !== l.tier) { this.changed.emit(l); setTimeout(() => location.reload(), 900); }   // the whole app follows the edition
  }
  load() { this.backend.platformApi.operator.licence().then(l => this.take(l)).catch(e => this.toastr.error('', e.message)); }
  add() {
    this.busy = true;
    this.backend.platformApi.operator.setLicence(this.text.trim(), this.versions['licence']).then(l => this.take(l, `Licence added: ${this.label(l.tier)}`))
      .catch(e => this.toastr.error('', e.message)).finally(() => { this.busy = false; this.cdr.markForCheck(); });
  }
  copy(t: string) { navigator.clipboard?.writeText(t).then(() => this.toastr.success('', 'Copied')).catch(() => null); }
  remove() {
    if (!window.confirm('Remove the licence? This installation runs Community from now on; every organisation\'s data is kept.')) { return; }
    this.busy = true;
    this.backend.platformApi.operator.removeLicence().then(l => this.take(l, 'Licence removed: Community'))
      .catch(e => this.toastr.error('', e.message)).finally(() => { this.busy = false; this.cdr.markForCheck(); });
  }
  switchTo(level: string) {
    this.backend.platformApi.operator.setEdition(level).then(() => this.backend.platformApi.operator.licence()).then(l => this.take(l, `Development: ${this.label(level)}`))
      .catch(e => this.toastr.error('', e.message));
  }
}
