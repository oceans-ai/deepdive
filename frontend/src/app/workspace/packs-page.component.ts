import { Component, ChangeDetectionStrategy, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { ASSET_CLASSES } from '../models/hierarchy';

/**
 * Admin › Industry packs (the industry packs plan, P7): the organisation's packs (the main one first), the modules each
 * kind of asset has (P5), and its own additions on top of its packs, never changing them (functions/src/packs.ts
 * Additions): measurements its findings can carry (and the defect classes that ask for them), standards, kinds of
 * equipment with their specifications, and data sources. Each can be for one of its packs or all of them.
 */
@Component({
  selector: 'app-packs-page',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="ws-page">
      <div class="ws-bar"><div><h1>Industry packs</h1>
        <div class="ws-bar__sub">What your packs bring, the tools each kind of asset has, and what you add of your own</div></div></div>
      <div class="ws-body">
        <mat-card appearance="outlined" class="pk-card">
          <h2>Your packs</h2>
          <p class="lead">Choose one or more. Each brings its kinds of asset and their words, role names, qualification types, profiles,
            measurements, standards, equipment and data sources. The first you choose is the main one: your role names come from it.</p>
          <div class="preset-grid" role="group" aria-label="Industry packs" data-part="org-packs">
            @for (p of org.packList; track p.key) {
              <button type="button" class="choice" role="checkbox" [attr.aria-checked]="packIds.includes(p.key)" [attr.data-pack]="p.key"
                [class.selected]="packIds.includes(p.key)" [disabled]="!mayChange" (click)="togglePack(p.key)">
                <span class="choice__head"><mat-icon class="check">{{ packIds.includes(p.key) ? 'check_box' : 'check_box_outline_blank' }}</mat-icon>
                <span class="choice__title">{{ p.name }}</span>@if (packIds[0] === p.key) { <span class="dd-status dd-status--ok main-pack">Main</span> }</span>
                <span class="types">{{ p.summary }}</span>
                <span class="types">{{ classWords(p) }}</span>
                @if (packIds[0] === p.key) { <span class="types">Roles: {{ p.roleNames.join(', ') }}</span> }
              </button>
            }
          </div>
          <div class="pk-actions">
            @if (!mayChange) { <span class="note">Only an organisation admin can change these.</span> }
            <button mat-button (click)="packChoice = null" [disabled]="!packsDirty || savingPacks">Discard</button>
            <button mat-flat-button color="primary" (click)="savePacks()" [disabled]="!packsDirty || savingPacks || !mayChange" data-act="save-packs">
              {{ savingPacks ? 'Saving…' : 'Save packs' }}</button>
          </div>
          <app-class-modules [packs]="org.packs.join()"></app-class-modules>
        </mat-card>

        <mat-card appearance="outlined" class="pk-card" data-part="additions">
          <h2>Your own additions</h2>
          <p class="lead">What your work needs beyond your packs: they appear with the packs' own everywhere (findings, reports, exports, the
            equipment register, data sets, profiles), and the packs stay as they are.</p>

          <h3>Measurements</h3>
          <p class="hint">A finding can carry these. "Asked for" names words of the defect classes that ask for it first (e.g. "bolt, flange").</p>
          @for (m of draft.measurements; track m; let i = $index) {
            <div class="pk-row" [attr.data-own-measurement]="i">
              <input class="form-control w-label" [(ngModel)]="m.label" placeholder="Name, e.g. Bolt torque" aria-label="Measurement name" [disabled]="!mayChange">
              <select class="form-control w-type" [(ngModel)]="m.type" aria-label="Kind of value" [disabled]="!mayChange">
                <option value="number">Number</option><option value="choice">Choice</option><option value="yesno">Yes / no</option><option value="text">Text</option></select>
              @if (m.type === 'number') {
                <input class="form-control w-unit" [(ngModel)]="m.unit" placeholder="Unit" aria-label="Unit" [disabled]="!mayChange">
                <input class="form-control w-num" type="number" [(ngModel)]="m.min" placeholder="Lowest" aria-label="Lowest" [disabled]="!mayChange">
                <input class="form-control w-num" type="number" [(ngModel)]="m.max" placeholder="Highest" aria-label="Highest" [disabled]="!mayChange">
              }
              @if (m.type === 'choice') {
                <input class="form-control w-opts" [(ngModel)]="m.optionsText" placeholder="Choices, separated by commas" aria-label="Choices" [disabled]="!mayChange">
              }
              <select class="form-control w-pack" [(ngModel)]="m.pack" aria-label="For" [disabled]="!mayChange">
                <option [ngValue]="null">All packs</option>@for (p of myPacks; track p.key) { <option [ngValue]="p.key">{{ p.name }}</option> }</select>
              <input class="form-control w-asked" [(ngModel)]="m.askedText" placeholder="Asked for by…" aria-label="Asked for by" [disabled]="!mayChange">
              @if (mayChange) { <button mat-icon-button type="button" (click)="draft.measurements.splice(i, 1); changed()" aria-label="Remove"><mat-icon>close</mat-icon></button> }
            </div>
          }
          @if (mayChange) { <button mat-button color="primary" type="button" (click)="addMeasurement()" data-act="add-measurement"><mat-icon>add</mat-icon> Add a measurement</button> }

          <h3>Standards</h3>
          <p class="hint">Your own procedures and specifications, offered with your packs' when a profile's references are chosen.</p>
          @for (s of draft.standards; track s; let i = $index) {
            <div class="pk-row" [attr.data-own-standard]="i">
              <input class="form-control w-code" [(ngModel)]="s.code" placeholder="Code, e.g. OPS-INS-014" aria-label="Code" [disabled]="!mayChange">
              <input class="form-control w-title" [(ngModel)]="s.title" placeholder="Title" aria-label="Title" [disabled]="!mayChange">
              <select class="form-control w-pack" [(ngModel)]="s.pack" aria-label="For" [disabled]="!mayChange">
                <option [ngValue]="null">All packs</option>@for (p of myPacks; track p.key) { <option [ngValue]="p.key">{{ p.name }}</option> }</select>
              @if (mayChange) { <button mat-icon-button type="button" (click)="draft.standards.splice(i, 1); changed()" aria-label="Remove"><mat-icon>close</mat-icon></button> }
            </div>
          }
          @if (mayChange) { <button mat-button color="primary" type="button" (click)="draft.standards.push({ code: '', title: '', pack: null }); changed()" data-act="add-standard"><mat-icon>add</mat-icon> Add a standard</button> }

          <h3>Kinds of equipment</h3>
          <p class="hint">Offered in the equipment register with your packs' kinds. Specifications: separated by commas, a unit in brackets, e.g. "Range (Nm), Accuracy".</p>
          @for (k of draft.equipmentKinds; track k; let i = $index) {
            <div class="pk-row" [attr.data-own-kind]="i">
              <input class="form-control w-label" [(ngModel)]="k.label" placeholder="Name, e.g. Torque wrench" aria-label="Kind of equipment" [disabled]="!mayChange">
              <input class="form-control w-title" [(ngModel)]="k.specsText" placeholder="Specifications" aria-label="Specifications" [disabled]="!mayChange">
              @if (mayChange) { <button mat-icon-button type="button" (click)="draft.equipmentKinds.splice(i, 1); changed()" aria-label="Remove"><mat-icon>close</mat-icon></button> }
            </div>
          }
          @if (mayChange) { <button mat-button color="primary" type="button" (click)="draft.equipmentKinds.push({ label: '', specsText: '' }); changed()" data-act="add-kind"><mat-icon>add</mat-icon> Add a kind of equipment</button> }

          <h3>Data sources</h3>
          <p class="hint">Where a data set's data can come from, with your packs' (a data set's Source in Review).</p>
          @for (d of draft.dataSources; track d; let i = $index) {
            <div class="pk-row" [attr.data-own-source]="i">
              <input class="form-control w-label" [(ngModel)]="d.label" placeholder="Name, e.g. Crawler camera" aria-label="Data source" [disabled]="!mayChange">
              <select class="form-control w-type" [(ngModel)]="d.dataType" aria-label="Type of data" [disabled]="!mayChange">
                <option value="rgb">Images</option><option value="thermal">Thermal images</option><option value="video">Video</option><option value="xray">X-ray</option><option value="paut">PAUT / UT scans</option></select>
              <select class="form-control w-pack" [(ngModel)]="d.pack" aria-label="For" [disabled]="!mayChange">
                <option [ngValue]="null">All packs</option>@for (p of myPacks; track p.key) { <option [ngValue]="p.key">{{ p.name }}</option> }</select>
              @if (mayChange) { <button mat-icon-button type="button" (click)="draft.dataSources.splice(i, 1); changed()" aria-label="Remove"><mat-icon>close</mat-icon></button> }
            </div>
          }
          @if (mayChange) { <button mat-button color="primary" type="button" (click)="draft.dataSources.push({ label: '', dataType: 'rgb', pack: null }); changed()" data-act="add-source"><mat-icon>add</mat-icon> Add a data source</button> }

          @if (mayChange) {
            <div class="pk-actions">
              <button mat-button (click)="load()" [disabled]="saving">Discard</button>
              <button mat-flat-button color="primary" (click)="saveAdditions()" [disabled]="saving" data-act="save-additions">{{ saving ? 'Saving…' : 'Save additions' }}</button>
            </div>
          }
        </mat-card>
      </div>
    </div>`,
  styles: [`
    .pk-card { padding: 24px 28px; margin-bottom: 16px; }
    .pk-card h2 { font-size: 1.05rem; font-weight: 600; margin: 0 0 4px; }
    .pk-card h3 { font-size: 0.95rem; font-weight: 600; margin: 20px 0 2px; }
    .lead { color: var(--dd-ink-2); font-size: 0.86rem; margin: 0 0 12px; }
    .hint { color: var(--dd-ink-2); font-size: 0.8rem; margin: 0 0 6px; }
    .note { color: var(--dd-ink-2); font-size: 0.8rem; margin-right: auto; }
    .preset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
    .choice { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; text-align: left; padding: 14px 16px;
      border: 1px solid var(--dd-line); border-radius: 6px; background: var(--dd-surface); cursor: pointer; font-family: inherit; }
    .choice:hover:not([disabled]) { border-color: var(--dd-primary); }
    .choice.selected { border: 2px solid var(--dd-primary); padding: 13px 15px; background: var(--dd-primary-soft); }
    .choice[disabled] { cursor: default; opacity: 0.75; }
    .choice__head { display: flex; align-items: center; gap: 6px; }
    .choice .check { font-size: 20px; width: 20px; height: 20px; color: var(--dd-primary); }
    .choice__title { font-weight: 600; font-size: 0.92rem; color: var(--dd-ink); }
    .types { font-size: 0.76rem; color: var(--dd-ink-2); }
    .main-pack { margin-left: 8px; }
    .pk-actions { display: flex; gap: 8px; justify-content: flex-end; align-items: center; margin-top: 14px; }
    .pk-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 4px 0; }
    .pk-row .form-control { height: 34px; font-size: 0.86rem; }
    .w-label { width: 220px; } .w-type { width: 130px; } .w-unit { width: 80px; } .w-num { width: 90px; } .w-opts { width: 240px; }
    .w-pack { width: 130px; } .w-asked { width: 180px; } .w-code { width: 170px; } .w-title { flex: 1; min-width: 220px; }
  `],
})
export class PacksPageComponent implements OnInit {
  packChoice: string[] | null = null;
  savingPacks = false;
  saving = false;
  mayChange = false;
  draft: any = { measurements: [], standards: [], equipmentKinds: [], dataSources: [] };

  constructor(public org: OrgContextService, private backend: BackendService, private toastr: ToastrService) { }

  ngOnInit(): void { this.load(); }

  get packIds(): string[] { return this.packChoice || this.org.packs; }
  get packsDirty(): boolean { return this.packIds.join() !== this.org.packs.join(); }
  get myPacks(): any[] { return this.org.packList.filter(p => this.org.packs.includes(p.key)); }
  classWords(p: any): string { return ASSET_CLASSES.filter(c => (p.assetClasses || []).includes(c.id)).map(c => c.word.plural).join(', '); }
  togglePack(key: string): void {
    const ids = this.packIds.includes(key) ? this.packIds.filter(k => k !== key) : [...this.packIds, key];
    if (!ids.length) { this.toastr.info('', 'Keep at least one'); return; }
    this.packChoice = ids;
  }
  savePacks(): void {
    const id = this.org.organisation?.id;
    this.savingPacks = true;
    // its word sets and the main one's role names follow (functions/src/api/packs.ts)
    this.backend.platformApi.packs.set(id, this.packIds).then(r => {
      if (this.backend.ORG_SETTINGS) { this.backend.ORG_SETTINGS.packs = r.packs; this.backend.ORG_SETTINGS.industryPresets = r.industryPresets; }
      this.packChoice = null;
      this.toastr.success('', 'Industry packs saved');
    }).catch(e => this.toastr.error('', e?.message || 'Could not save')).finally(() => this.savingPacks = false);
  }

  /** The additions as the form edits them (lists as text). */
  load(): void {
    const id = this.org.organisation?.id;
    if (!id) { setTimeout(() => this.load(), 500); return; }
    this.backend.platformApi.packs.ofOrg(id).then((r: any) => {
      this.mayChange = !!r.mayChange;
      const a = r.additions || {};
      this.draft = {
        measurements: (a.measurements || []).map((m: any) => ({ ...m, pack: m.pack || null, optionsText: (m.options || []).join(', '), askedText: (m.askedFor || []).join(', ') })),
        standards: (a.standards || []).map((s: any) => ({ ...s, pack: s.pack || null })),
        equipmentKinds: (a.equipmentKinds || []).map((k: any) => ({ ...k, specsText: (k.specs || []).map((f: any) => f.unit ? `${f.label} (${f.unit})` : f.label).join(', ') })),
        dataSources: (a.dataSources || []).map((d: any) => ({ ...d, pack: d.pack || null })),
      };
      this.org.setAdditions(a);
    }).catch(() => null);
  }
  changed(): void { }
  addMeasurement(): void { this.draft.measurements.push({ label: '', type: 'number', unit: '', min: null, max: null, pack: null, optionsText: '', askedText: '' }); }

  saveAdditions(): void {
    const split = (t: string) => String(t || '').split(',').map(x => x.trim()).filter(Boolean);
    const body = {
      measurements: this.draft.measurements.filter((m: any) => String(m.label || '').trim()).map((m: any) => ({
        key: m.key, label: m.label, type: m.type, unit: m.type === 'number' ? m.unit || '' : '', min: m.type === 'number' ? m.min : null,
        max: m.type === 'number' ? m.max : null, decimals: m.decimals, options: m.type === 'choice' ? split(m.optionsText) : [], pack: m.pack, askedFor: split(m.askedText) })),
      standards: this.draft.standards.filter((s: any) => String(s.code || '').trim()).map((s: any) => ({ code: s.code.trim(), title: s.title || '', pack: s.pack })),
      equipmentKinds: this.draft.equipmentKinds.filter((k: any) => String(k.label || '').trim()).map((k: any) => ({
        key: k.key, label: k.label, icon: k.icon, specs: split(k.specsText).map(t => {
          const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(t);
          const old = (k.specs || []).find((f: any) => f.label === (m ? m[1] : t));
          return { ...(old?.key ? { key: old.key } : {}), label: m ? m[1] : t, ...(m && m[2] ? { unit: m[2] } : {}) };
        }) })),
      dataSources: this.draft.dataSources.filter((d: any) => String(d.label || '').trim()).map((d: any) => ({ key: d.key, label: d.label, dataType: d.dataType, pack: d.pack })),
    };
    this.saving = true;
    this.backend.platformApi.packs.setAdditions(this.org.organisation.id, body).then(r => {
      this.toastr.success('', 'Your additions are saved');
      this.org.setAdditions(r.additions);
      this.load();
    }).catch(e => this.toastr.error('', e?.message || 'Could not save')).finally(() => this.saving = false);
  }
}
