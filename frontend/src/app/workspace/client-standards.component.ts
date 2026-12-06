import { Component, ChangeDetectionStrategy, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';

/**
 * The standards a client's inspections apply to start with (its contract; client.defaultStandards; decision
 * 2026-11-12, functions/src/standards-applied.ts): a new inspection of its asset starts from them (a repeated one from
 * the last inspection's), and its team can still change them. Chosen from the organisation's packs' and its own
 * standards, or the client's own specification.
 */
@Component({
  selector: 'app-client-standards',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <section class="cs" data-part="client-standards">
      <h2>Standards for this {{ word }}'s inspections</h2>
      <p class="hint">New inspections of its {{ org.label('asset', true).toLowerCase() }} start with these (a repeated one with the last inspection's);
        their team can still change them. None: each starts with its profile's.</p>
      <div class="cs__list">
        @for (s of list; track s.code; let i = $index) {
          <span class="cs__chip" [attr.data-default]="s.code" [title]="s.title">{{ s.code }}@if (s.custom) { <em> · {{ word }}'s specification</em> }
            @if (canEdit) { <button type="button" (click)="remove(i)" [attr.aria-label]="'Remove ' + s.code"><mat-icon>close</mat-icon></button> }</span>
        }
        @if (!list.length) { <span class="hint">None set.</span> }
      </div>
      @if (canEdit) {
        <div class="cs__add">
          @if (choices.length) {
            <select class="form-control" (change)="pick($any($event.target).value); $any($event.target).value = ''" aria-label="Add a standard" data-part="client-standard-pick">
              <option value="">Add a standard…</option>
              @for (st of choices; track st.code) { <option [value]="st.code">{{ st.code }} · {{ st.title }}</option> }
            </select>
          }
          <input class="form-control" [(ngModel)]="spec.code" [placeholder]="specPlaceholder" aria-label="Specification code" data-part="client-spec-code">
          <input class="form-control" [(ngModel)]="spec.title" placeholder="Title" aria-label="Specification title">
          <button mat-button type="button" color="primary" (click)="addSpec()" [disabled]="!spec.code.trim()">Add</button>
          <span class="cs__sp"></span>
          <button mat-flat-button color="primary" type="button" (click)="save()" [disabled]="!dirty || saving" data-act="save-client-standards">{{ saving ? 'Saving…' : 'Save' }}</button>
        </div>
      }
    </section>`,
  styles: [`
    .cs { margin-top: 24px; padding: 16px 20px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-surface); }
    .cs h2 { font-size: 1rem; font-weight: 600; margin: 0 0 4px; }
    .hint { color: var(--dd-ink-2); font-size: 0.82rem; margin: 0 0 8px; }
    .cs__list { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 10px; }
    .cs__chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px 2px 10px; border: 1px solid var(--dd-line); border-radius: 14px; font-size: 0.84rem; }
    .cs__chip em { font-style: normal; color: var(--dd-ink-2); }
    .cs__chip button { border: 0; background: none; cursor: pointer; display: inline-flex; color: var(--dd-ink-2); padding: 0; }
    .cs__chip mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .cs__add { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    .cs__add .form-control { height: 34px; font-size: 0.86rem; max-width: 280px; }
    .cs__sp { flex: 1; }
  `],
})
export class ClientStandardsComponent implements OnChanges {
  @Input() client: any;
  list: { code: string, title: string, custom?: boolean }[] = [];
  spec = { code: '', title: '' };
  dirty = false;
  saving = false;

  constructor(public org: OrgContextService, private backend: BackendService, private toastr: ToastrService) { }

  get word(): string { return this.org.label('client'); }
  get specPlaceholder(): string { return `Or the ${this.word.toLowerCase()}'s specification: code`; }
  get canEdit(): boolean { return this.org.canEdit; }
  /** The organisation's packs' and own standards not chosen yet. */
  get choices(): any[] {
    const all = this.org.myStandards.filter(s => !this.list.some(x => x.code === s.code));
    const key = all.map(s => s.code).join('|');
    if (key !== this.cKey) { this.cKey = key; this.cList = all; }
    return this.cList;
  }
  private cKey = ''; private cList: any[] = [];

  ngOnChanges(): void {
    if (!this.dirty) { this.list = JSON.parse(JSON.stringify(this.client?.defaultStandards || [])); }
  }
  pick(code: string): void {
    const st = this.org.myStandards.find(s => s.code === code);
    if (st) { this.list = [...this.list, { code: st.code, title: st.title || '' }]; this.dirty = true; }
  }
  addSpec(): void {
    const code = this.spec.code.trim();
    if (code && !this.list.some(x => x.code.toLowerCase() === code.toLowerCase())) { this.list = [...this.list, { code, title: this.spec.title.trim(), custom: true }]; this.dirty = true; }
    this.spec = { code: '', title: '' };
  }
  remove(i: number): void { this.list = this.list.filter((_, j) => j !== i); this.dirty = true; }
  save(): void {
    this.saving = true;
    this.backend.platformApi.account.saveClient(this.client.id, { defaultStandards: this.list }).then(() => {
      this.dirty = false;
      if (this.client) { this.client.defaultStandards = this.list; }
      this.toastr.success('', `${this.client?.companyName || this.word}: its inspections' standards saved`);
    }).catch(e => this.toastr.error('', e?.message || 'Could not save')).finally(() => this.saving = false);
  }
}
