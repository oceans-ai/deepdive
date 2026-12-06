import { Component, ChangeDetectionStrategy, OnDestroy, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';

/**
 * Brand kits (/dashboard/admin/brand-kits; the reports plan, R7: functions/src/api/brand-kits.ts): the organisation's
 * own kit (how reports others make for it look) and the kits it keeps for its clients (used when a client has none
 * of its own). Templates set to the client's brand use them.
 */
@Component({
  selector: 'app-brand-kits-page',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="ws-page">
      <div class="ws-bar"><div><h1>Brand kits</h1>
        <div class="ws-bar__sub">A client's logo, colours and fonts, for reports made for them. Templates set to “the client's brand” use them.</div></div></div>
      @if (data?.locked) { <div class="bk__up"><dd-upsell feature="brand-kits"></dd-upsell></div> }
      <div class="ws-body bk">
        <section class="bk__list">
          <h2>Our own kit</h2>
          <p class="hint">How reports others make for us look.</p>
          <button class="bk__card" [class.is-on]="picked?.key === 'own'" (click)="pick('own', 'Our organisation')" data-kit="own">
            <b>Our organisation</b><span class="hint">{{ data?.own ? 'Kept' : 'None yet' }}</span></button>
          <h2>Our clients</h2>
          <p class="hint">Used when a client keeps no kit of its own.</p>
          @if ((data?.clients || []).length > 8) {
            <input class="bk__find" [(ngModel)]="find" placeholder="Find a client" aria-label="Find a client" data-field="find-client">
          }
          @for (c of shownClients; track c.key) {
            <button class="bk__card" [class.is-on]="picked?.key === c.key" (click)="pick(c.key, c.name)" [attr.data-kit]="c.key">
              <b>{{ c.name }}</b>
              <span class="hint">{{ c.theirs ? 'They keep their own: theirs is used' : c.kit ? 'Kept' : 'None yet' }}</span></button>
          } @empty { <p class="hint">No clients yet.</p> }
          @if (data?.hostedBy === 'client') { <p class="note"><mat-icon>info</mat-icon> This copy is run by the client: its reports are always in the client's brand.</p> }
        </section>
        @if (picked) {
          <section class="bk__edit" data-part="kit-editor">
            <h2>{{ picked.name }}</h2>
            <fieldset [disabled]="!data?.mayChange">
              <label>Name of the kit<input [(ngModel)]="f.name" placeholder="e.g. Contoso 2026" data-field="kit-name"></label>
              <h4>Logo</h4>
              <div class="row">
                @if (logoUrl) { <img class="thumb" [src]="logoUrl" alt="Logo" data-part="kit-logo"> }
                <button mat-stroked-button type="button" (click)="pickFile.click()" [disabled]="busy || !data?.mayChange" data-act="kit-logo">
                  <mat-icon>upload</mat-icon> {{ logoUrl ? 'Replace' : 'Upload' }} logo</button>
                <input #pickFile type="file" accept="image/png,image/jpeg,image/svg+xml" hidden (change)="upload(pickFile)">
              </div>
              <h4>Colours</h4>
              @for (c of colourNames; track c[0]) {
                <label class="col"><input type="color" [(ngModel)]="f.colours[c[0]]" [attr.data-colour]="c[0]"><span>{{ c[1] }}</span></label>
              }
              <h4>Fonts</h4>
              <div class="row">
                <label>Text<select [(ngModel)]="f.fonts.body" data-field="font-body"><option value="">As the template</option>@for (x of fonts; track x.name) { <option [value]="x.name">{{ x.name }}</option> }</select></label>
                <label>Headings<select [(ngModel)]="f.fonts.heading"><option value="">As the template</option>@for (x of fonts; track x.name) { <option [value]="x.name">{{ x.name }}</option> }</select></label>
              </div>
              <h4>How it looks</h4>
              <div class="swatch" [style.font-family]="f.fonts.heading || 'inherit'">
                <div class="swatch__band" [style.background]="f.colours.primary">@if (logoUrl) { <img [src]="logoUrl" alt=""> } <span>Inspection report</span></div>
                <div class="swatch__head" [style.background]="f.colours.tableHead" [style.color]="f.colours.tableHeadInk">Defect class · Severity · Location</div>
                <div class="swatch__row"><span [style.color]="f.colours.accent">F-001</span> Hot spot · Severe · Block A</div>
              </div>
            </fieldset>
            @if (data?.mayChange) {
              <div class="row bk__acts">
                <button mat-flat-button color="primary" (click)="save()" [disabled]="busy" data-act="kit-save">Save</button>
                @if (exists) { <button mat-button (click)="remove()" [disabled]="busy" data-act="kit-remove">Remove the kit</button> }
              </div>
            }
          </section>
        }
      </div>
    </div>`,
  styles: [`
    .bk__up { padding: 0 24px; }
    .bk { display: grid; grid-template-columns: minmax(260px, 340px) minmax(0, 620px); gap: 20px; align-items: start; }
    @media (max-width: 900px) { .bk { grid-template-columns: 1fr; } }
    .bk__list h2, .bk__edit h2 { font-size: 1rem; margin: 12px 0 4px; }
    .bk__card { display: grid; gap: 2px; width: 100%; text-align: left; padding: 8px 12px; margin-bottom: 6px; border: 1px solid var(--dd-line);
      border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); font: inherit; cursor: pointer; }
    .bk__card.is-on { border-color: var(--dd-primary); box-shadow: 0 0 0 1px var(--dd-primary) inset; }
    .bk__find { width: 100%; box-sizing: border-box; margin-bottom: 6px; }
    .bk__edit { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 8px 16px 16px; }
    fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: 6px; }
    label { display: grid; gap: 3px; font-size: 0.82rem; color: var(--dd-ink-2); }
    input:not([type=color]), select { font: inherit; padding: 5px 7px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
    h4 { margin: 10px 0 2px; font-size: 0.78rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); }
    .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .col { display: flex; gap: 8px; align-items: center; }
    .col input { width: 40px; height: 28px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); padding: 1px; }
    .thumb { max-height: 48px; max-width: 160px; border: 1px solid var(--dd-line); border-radius: 4px; padding: 2px; background: #fff; }
    .swatch { border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); overflow: hidden; background: #fff; color: #1d1d24; font-size: 0.85rem; }
    .swatch__band { display: flex; gap: 10px; align-items: center; padding: 10px 12px; color: #fff; font-weight: 600; }
    .swatch__band img { max-height: 28px; background: #fff; border-radius: 3px; padding: 2px; }
    .swatch__head { padding: 6px 12px; font-weight: 600; }
    .swatch__row { padding: 6px 12px; }
    .bk__acts { margin-top: 12px; }
    .hint { color: var(--dd-ink-2); font-size: 0.8rem; margin: 0 0 6px; }
    .note { display: flex; gap: 6px; align-items: center; font-size: 0.85rem; background: var(--dd-raised); padding: 6px 10px; border-radius: var(--dd-radius-sm); }
  `],
})
export class BrandKitsPageComponent implements OnInit, OnDestroy {
  orgId = '';
  data: any = null;
  picked: { key: string, name: string } | null = null;
  f: any = { name: '', colours: {}, fonts: {} };
  logoUrl = '';
  exists = false;
  busy = false;
  fonts: any[] = [];
  find = '';
  /** Clients with a kit first, then by name; narrowed by the search. */
  get shownClients(): any[] {
    const q = this.find.trim().toLowerCase();
    return (this.data?.clients || []).filter((c: any) => !q || String(c.name).toLowerCase().includes(q))
      .sort((a: any, b: any) => Number(!!b.kit || b.theirs) - Number(!!a.kit || a.theirs) || String(a.name).localeCompare(String(b.name)));
  }
  readonly colourNames = [['primary', 'Main colour (bands, headings)'], ['accent', 'Accent'], ['tableHead', 'Table headings'], ['tableHeadInk', 'Table heading text']];
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, private toastr: ToastrService) { }
  private get api() { return this.backend.platformApi.brandKits; }

  ngOnInit(): void {
    this.backend.platformApi.templates.catalogue().then(c => this.fonts = c.fonts || []).catch(() => null);
    this.backend.orgSettings$.pipe(map((o: any) => o?.id), filter(Boolean), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe((id: string) => { this.orgId = id; this.load(); });
  }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  load(): Promise<void> {
    return this.api.list(this.orgId).then(d => {
      this.data = d;
      if (this.picked) { this.pick(this.picked.key, this.picked.name); }
    }).catch(e => { this.toastr.error('', e.message); });
  }

  private kitOf(key: string): any { return key === 'own' ? this.data?.own : (this.data?.clients || []).find((c: any) => c.key === key)?.kit; }
  pick(key: string, name: string): void {
    this.picked = { key, name };
    const k = this.kitOf(key);
    this.exists = !!k;
    this.f = { name: k?.name || '', colours: { primary: '#3b2a6e', accent: '#2f6fde', tableHead: '#eceaf3', tableHeadInk: '#1d1d24', ...(k?.colours || {}) },
               fonts: { body: '', heading: '', ...(k?.fonts || {}) } };
    this.logoUrl = '';
    if (k?.logo) { this.api.logoLink(this.orgId, key).then(r => { if (this.picked?.key === key) { this.logoUrl = r.url; } }).catch(() => null); }
  }

  save(): void {
    if (!this.picked) { return; }
    this.busy = true;
    const fonts = Object.fromEntries(Object.entries(this.f.fonts).filter(([, v]) => !!v));
    this.api.save(this.orgId, this.picked.key, { name: this.f.name, colours: this.f.colours, fonts })
      .then(() => { this.toastr.success('', 'Brand kit saved'); return this.load(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
  upload(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !this.picked) { return; }
    this.busy = true;
    const key = this.picked.key;
    this.api.logo(this.orgId, key, file, file.name).then(() => this.load()).then(() => this.toastr.success('', 'Logo added'))
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
  remove(): void {
    if (!this.picked) { return; }
    this.busy = true;
    this.api.remove(this.orgId, this.picked.key).then(() => { this.toastr.success('', 'Removed'); return this.load(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
}
