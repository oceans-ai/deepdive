import { ChangeDetectionStrategy, Component, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { ASSET_CLASSES } from '../models/hierarchy';

const CALC_TEXT: Record<string, string> = {
  value: 'its value at the latest visit', change: 'its change since the visit before (the worse way)', rate: 'its change a year (the worse way)',
  spread: 'its change a year against the asset\'s usual (standard deviations)', count: 'how many more findings than at the visit before',
};

/**
 * Admin › AI › Methods (the AI plan, step F3; functions/src/api/ai-methods.ts): the organisation's own rules for what
 * matters across its data sets and visits. A method is drafted, tried on the organisation's history (what it would
 * have raised), approved by an administrator, then run in each asset's analysis; its hits are alerts.
 */
@Component({
  selector: 'app-ai-methods',
  template: `
    <section class="am" data-part="ai-methods">
      <div class="am__head"><h2>Methods</h2><span class="spacer"></span>
        @if (org.canEdit && !editing) { <button type="button" class="link" (click)="start()" data-act="method-new">New method</button> }</div>
      <p class="hint">Your own rules for what matters, across data sets and visits: what to look at, how to measure it, the limit, and the alert it raises.
        Try one on your history before an administrator approves it; then it runs whenever findings change, and every night.</p>
      @if (editing) {
        <div class="am__form" data-part="method-form">
          <div class="row">
            <label class="grow">Name <input class="field grow" [(ngModel)]="editing.name" data-field="m-name"></label>
            <label>Alert <select class="field" [(ngModel)]="editing.level" data-field="m-level"><option value="info">Information</option><option value="warning">Warning</option><option value="critical">Critical</option></select></label>
          </div>
          <div class="row">
            <label>Kind of asset <select class="field" [(ngModel)]="editing.assetClass" (ngModelChange)="editing.measure = ''" data-field="m-class">
              @for (c of classes; track c.id) { <option [value]="c.id">{{ c.word.singular }}</option> }</select></label>
            <label class="grow">Defect classes <input class="field grow" [(ngModel)]="editing.defectClasses" placeholder="any; or e.g. soiling, hot-spot" data-field="m-defects"></label>
            <label class="grow">At tags named <input class="field grow" [(ngModel)]="editing.tagWords" placeholder="any; or words, e.g. blade, string 4" data-field="m-tags"></label>
          </div>
          <div class="row">
            <label>Measure <select class="field" [(ngModel)]="editing.calculation" data-field="m-calc">
              @for (k of calcKeys; track k) { <option [value]="k">{{ calcText(k) }}</option> }</select></label>
            @if (editing.calculation !== 'count') {
              <label>of <select class="field" [(ngModel)]="editing.measure" data-field="m-measure">
                <option value="">…</option>
                @for (m of measures; track m.key) { <option [value]="m.key">{{ m.label }}{{ m.unit ? ' (' + m.unit + ')' : '' }}</option> }</select></label>
            }
            <label>alert when <select class="field" [(ngModel)]="editing.op" data-field="m-op">@for (o of ops; track o) { <option [value]="o">{{ o }}</option> }</select>
              <input class="field num" type="number" step="any" [(ngModel)]="editing.value" data-field="m-value"></label>
          </div>
          <label class="grow">Why it matters <input class="field grow" [(ngModel)]="editing.description" placeholder="optional: for whoever reads its alerts"></label>
          <div class="row"><span class="spacer"></span>
            <button type="button" class="link" (click)="editing = null">Cancel</button>
            <button type="button" class="save" [disabled]="saving || !editing.name || (editing.calculation !== 'count' && !editing.measure)" (click)="save()" data-act="method-save">Save draft</button></div>
        </div>
      }
      @for (m of methods; track m.id) {
        <div class="am__item" [attr.data-method]="m.id">
          <div class="am__line">
            <b>{{ m.name }}</b><span class="badge" [attr.data-status]="m.status">{{ m.status }}</span><span class="muted">v{{ m.version }} · {{ m.action?.level }}</span>
            <span class="spacer"></span>
            @if (org.canEdit && m.status !== 'retired') {
              <button type="button" class="link" (click)="tryIt(m)" [disabled]="busy === m.id" data-act="method-try">{{ busy === m.id ? 'Trying…' : 'Try on history' }}</button>
              <button type="button" class="link" (click)="start(m)">Change</button>
            }
            @if (org.canEditSettings && m.status === 'draft') {
              <button type="button" class="link" [disabled]="!m.lastTry || m.lastTry.version !== m.version" (click)="approve(m)" data-act="method-approve"
                [title]="m.lastTry && m.lastTry.version === m.version ? 'Run it from now on' : 'Try this version on your history first'">Approve</button>
            }
            @if (org.canEditSettings && m.status === 'active') { <button type="button" class="link warn" (click)="retire(m)" data-act="method-retire">Retire</button> }
            @if (org.canEdit && m.status !== 'active') { <button type="button" class="link warn" (click)="remove(m)">Remove</button> }
          </div>
          <div class="muted">{{ summary(m) }}</div>
          @if (m.lastTry) { <div class="muted">Tried on v{{ m.lastTry.version }}: {{ m.lastTry.hits }} alert{{ m.lastTry.hits === 1 ? '' : 's' }} on {{ m.lastTry.assetsHit }} of {{ m.lastTry.assets }} assets over your history.</div> }
          @if (tries[m.id]; as t) {
            <div class="am__try" data-part="method-try-result">
              <div><b>{{ t.hits }}</b> alert{{ t.hits === 1 ? '' : 's' }} on <b>{{ t.assetsHit }}</b> of {{ t.assets }} assets{{ t.capped ? ' (the first ' + t.assets + ')' : '' }}.
                @if (yearKeys(t).length) { By year: @for (y of yearKeys(t); track y) { <span>{{ y }}: {{ t.byYear[y] }}@if (!$last) {, }</span> } }</div>
              @for (x of t.examples.slice(0, 6); track $index) { <div class="ex">{{ x.assetName }} · {{ x.date }} · {{ x.reason }}</div> }
            </div>
          }
        </div>
      }
      @if (!methods.length && !editing) { <p class="hint">No methods yet.</p> }
    </section>`,
  styles: [`
    .am { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
    .am__head { display: flex; align-items: center; } h2 { font-size: 1.05rem; margin: 0; }
    .hint, .muted { color: var(--dd-ink-2); font-size: 0.82rem; margin: 0; }
    .spacer { flex: 1; }
    .link { border: 0; background: none; padding: 0; font: inherit; font-size: 0.82rem; color: var(--dd-primary); cursor: pointer; }
    .link.warn { color: var(--dd-critical); } .link:disabled { color: var(--dd-ink-2); cursor: default; }
    .am__form { border: 1px solid var(--dd-line); border-radius: 6px; padding: 10px; display: flex; flex-direction: column; gap: 8px; font-size: 0.84rem; }
    .row { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
    label { display: inline-flex; gap: 6px; align-items: center; color: var(--dd-ink-2); } label.grow { flex: 1; } .field.grow { flex: 1; min-width: 160px; }
    .field { font: inherit; font-size: 0.84rem; padding: 5px 7px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); }
    .num { width: 90px; }
    .save { border: 0; border-radius: 4px; background: var(--dd-primary); color: var(--dd-on-primary); padding: 5px 14px; font: inherit; cursor: pointer; }
    .save:disabled { opacity: .5; }
    .am__item { border-top: 1px solid var(--dd-line); padding-top: 8px; display: flex; flex-direction: column; gap: 3px; font-size: 0.86rem; }
    .am__line { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .badge { font-size: 0.7rem; padding: 1px 7px; border-radius: 8px; background: var(--dd-line); }
    .badge[data-status=active] { background: #dff3df; color: #116611; } .badge[data-status=draft] { background: #fff1d6; color: #7a5200; }
    .am__try { background: var(--dd-bg); border-radius: 4px; padding: 6px 8px; font-size: 0.82rem; display: flex; flex-direction: column; gap: 2px; }
    .ex { color: var(--dd-ink-2); }
  `],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class AiMethodsComponent implements OnInit {
  methods: any[] = [];
  editing: any = null;
  saving = false;
  busy: string | null = null;
  tries: Record<string, any> = {};
  ops = ['>', '>=', '<', '<='];
  calcKeys = Object.keys(CALC_TEXT);

  constructor(public org: OrgContextService, private backend: BackendService, private toastr: ToastrService) { }

  private get orgId(): string { return this.org.organisation?.id; }
  /** The kinds of asset the organisation has. */
  get classes(): any[] { return this.org.assetClasses?.length ? this.org.assetClasses : ASSET_CLASSES; }
  /** The kind chosen's measurements that are numbers, and the ones every finding has. */
  get measures(): { key: string, label: string, unit: string }[] {
    const own = (this.org.measurementsFor(this.editing?.assetClass) || []).filter((m: any) => m.type === 'number' && !m.computed || m.computed === 'metal-loss')
      .map((m: any) => ({ key: `values.${m.key}`, label: m.label, unit: m.unit || '' }));
    return [{ key: 'severity', label: 'Severity level', unit: '' }, { key: 'areaMm2', label: 'Area', unit: 'mm²' }, { key: 'lengthMm', label: 'Length', unit: 'mm' },
            { key: 'deltaT', label: 'ΔT', unit: 'K' }, ...own];
  }

  ngOnInit(): void { this.load(); }
  load(): void {
    if (!this.orgId) { setTimeout(() => this.load(), 500); return; }
    this.backend.platformApi.ai.methods(this.orgId).then(r => this.methods = r.methods).catch(() => null);
  }

  calcText(k: string): string { return CALC_TEXT[k] || k; }
  yearKeys(t: any): string[] { return Object.keys(t.byYear || {}).sort(); }
  summary(m: any): string {
    const cls = this.classes.find(c => c.id === m.scope?.assetClasses?.[0])?.word?.singular || m.scope?.assetClasses?.join(', ');
    const meas = m.calculation === 'count' ? 'findings' : (this.measureLabel(m.scope?.measure) || m.scope?.measure);
    const where = [m.scope?.defectClasses?.length ? m.scope.defectClasses.join(', ') : '', m.scope?.tagWords?.length ? `at tags named ${m.scope.tagWords.join(', ')}` : ''].filter(Boolean).join(' ');
    return `${cls}${where ? ' · ' + where : ''} · ${meas}: ${this.calcText(m.calculation)} ${m.limit?.op} ${m.limit?.value}`;
  }
  private measureLabel(k: string): string { return [{ key: 'severity', label: 'Severity level' }, { key: 'areaMm2', label: 'Area' }, { key: 'lengthMm', label: 'Length' }, { key: 'deltaT', label: 'ΔT' }]
    .find(x => x.key === k)?.label || (k?.startsWith('values.') ? k.slice(7) : k); }

  start(m?: any): void {
    this.editing = m ? { id: m.id, name: m.name, description: m.description, assetClass: m.scope.assetClasses[0], defectClasses: (m.scope.defectClasses || []).join(', '),
                         tagWords: (m.scope.tagWords || []).join(', '), measure: m.scope.measure, calculation: m.calculation, op: m.limit.op, value: m.limit.value, level: m.action.level }
      : { name: '', description: '', assetClass: this.classes[0]?.id, defectClasses: '', tagWords: '', measure: '', calculation: 'rate', op: '>', value: 0, level: 'warning' };
  }

  save(): void {
    const e = this.editing;
    const split = (s: string) => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
    const body = { name: e.name, description: e.description, calculation: e.calculation, limit: { op: e.op, value: Number(e.value) }, action: { level: e.level },
                   scope: { assetClasses: [e.assetClass], defectClasses: split(e.defectClasses), tagWords: split(e.tagWords), measure: e.calculation === 'count' ? '' : e.measure } };
    this.saving = true;
    const ai = this.backend.platformApi.ai;
    (e.id ? ai.changeMethod(this.orgId, e.id, body) : ai.addMethod(this.orgId, body))
      .then(() => { this.saving = false; this.editing = null; this.load(); })
      .catch(err => { this.saving = false; this.toastr.error('', err?.message || 'Could not save it'); });
  }

  tryIt(m: any): void {
    this.busy = m.id;
    this.backend.platformApi.ai.tryMethod(this.orgId, m.id)
      .then(r => { this.busy = null; this.tries[m.id] = r; this.load(); })
      .catch(err => { this.busy = null; this.toastr.error('', err?.message || 'Could not try it'); });
  }
  approve(m: any): void {
    this.backend.platformApi.ai.approveMethod(this.orgId, m.id)
      .then(r => { this.toastr.success('', `Approved: ${r.analysing} assets being analysed`); this.load(); })
      .catch(err => this.toastr.error('', err?.message || 'Could not approve it'));
  }
  retire(m: any): void {
    this.backend.platformApi.ai.retireMethod(this.orgId, m.id).then(() => this.load()).catch(err => this.toastr.error('', err?.message || 'Could not retire it'));
  }
  remove(m: any): void {
    this.backend.platformApi.ai.removeMethod(this.orgId, m.id).then(() => this.load()).catch(err => this.toastr.error('', err?.message || 'Could not remove it'));
  }
}
