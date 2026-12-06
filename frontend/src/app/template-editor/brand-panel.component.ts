import { Component, ChangeDetectionStrategy, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { EditorService } from './editor.service';

const COLOURS: [string, string][] = [['primary', 'Primary (headings, bands)'], ['accent', 'Accent (links)'], ['ink', 'Text'], ['muted', 'Muted text'],
  ['line', 'Table lines'], ['tableHead', 'Table headings'], ['tableHeadInk', 'Table heading text']];
const LOCALES: [string, string][] = [['en-GB', 'English (UK): 27 Jul 2026'], ['en-US', 'English (US): Jul 27, 2026'], ['de-DE', 'Deutsch'], ['fr-FR', 'Français'],
  ['es-ES', 'Español'], ['it-IT', 'Italiano'], ['nl-NL', 'Nederlands'], ['nb-NO', 'Norsk'], ['da-DK', 'Dansk'], ['sv-SE', 'Svenska'], ['pt-PT', 'Português'], ['pl-PL', 'Polski']];

/** WCAG contrast of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) { return 21; }
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/**
 * The brand of a template (template editor): colours (with a warning when text would be hard to read), fonts, the
 * logo, the page, the cover's layout and look (background colour or photo, full bleed), the header's and footer's
 * look, the confidentiality line, page numbers and how dates read. Only an organisation template's administrators
 * change it; a site's or an inspection's version shows the organisation's.
 */
@Component({
  selector: 'app-brand-panel',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (ed.tpl?.brand; as br) {
      @if (!ed.brandEditable) {
        <p class="note" data-part="brand-locked"><mat-icon>lock</mat-icon> The brand is the organisation's: its administrators change it in the organisation's template.
          This version has its own sections only.</p>
      }
      <fieldset [disabled]="!ed.brandEditable" class="bb">
        <h4>Colours</h4>
        @for (c of colours; track c[0]) {
          <label class="col"><input type="color" [(ngModel)]="br.colours[c[0]]" (ngModelChange)="ed.changed()" [attr.aria-label]="c[1]" [attr.data-colour]="c[0]">
            <span>{{ c[1] }}</span><input class="hex" [ngModel]="br.colours[c[0]]" (change)="hex(br.colours, c[0], $any($event.target).value)" [attr.aria-label]="c[1] + ' (hex)'"></label>
        }
        @for (w of warnings(br); track w) { <p class="warn" data-part="contrast"><mat-icon>warning</mat-icon> {{ w }}</p> }

        <h4>Fonts</h4>
        <div class="row">
          <mat-form-field appearance="outline"><mat-label>Text</mat-label>
            <mat-select [(ngModel)]="br.fonts.body" (selectionChange)="ed.changed()">@for (f of fonts; track f.name) { <mat-option [value]="f.name">{{ f.name }} · {{ f.note }}</mat-option> }</mat-select></mat-form-field>
          <mat-form-field appearance="outline"><mat-label>Headings</mat-label>
            <mat-select [(ngModel)]="br.fonts.heading" (selectionChange)="ed.changed()">@for (f of fonts; track f.name) { <mat-option [value]="f.name">{{ f.name }}</mat-option> }</mat-select></mat-form-field>
          <mat-form-field appearance="outline" class="sm"><mat-label>Size (pt)</mat-label><input matInput type="number" min="7" max="14" step="0.5" [(ngModel)]="br.fonts.sizePt" (ngModelChange)="ed.changed()"></mat-form-field>
        </div>

        <h4>Logo</h4>
        <div class="row">
          @if (logoUrl) { <img class="thumb" [src]="logoUrl" alt="Logo" data-part="logo"> }
          <button mat-stroked-button type="button" (click)="logoPick.click()" [disabled]="busy" data-act="upload-logo"><mat-icon>upload</mat-icon> {{ br.logo ? 'Replace' : 'Upload' }} logo</button>
          <input #logoPick type="file" accept="image/png,image/jpeg,image/svg+xml" hidden (change)="upload(logoPick, 'logo')">
          @if (br.logo) { <button mat-button type="button" (click)="br.logo = null; logoUrl = ''; ed.changed()">Remove</button> }
        </div>
        <p class="hint">Your organisation's logo, wherever the template shows "Organisation logo". Client logos come from each client.</p>

        <h4>Whose brand</h4>
        <mat-button-toggle-group [value]="br.use || 'ours'" (change)="br.use = $event.value === 'client' ? 'client' : undefined; ed.changed()" aria-label="Whose brand reports use" data-part="brand-use">
          <mat-button-toggle value="ours" data-use="ours">Ours</mat-button-toggle>
          <mat-button-toggle value="client" data-use="client">The client's, when they have a kit</mat-button-toggle>
        </mat-button-toggle-group>
        <p class="hint">With the client's: their logo, colours and fonts from their brand kit (Admin › Brand kits); your logo stays where this
          template places it. Where the client runs the platform itself, reports are always in the client's brand.</p>

        <h4>Cover</h4>
        <div class="layouts">
          @for (l of ed.catalogue?.covers || []; track l.key) {
            <button type="button" class="layout" (click)="useCover(l)" [title]="l.description" [attr.data-cover]="l.key"><b>{{ l.title }}</b><span>{{ l.description }}</span></button>
          }
        </div>
        <div class="row">
          <label class="col"><input type="color" [ngModel]="br.coverStyle.background || '#ffffff'" (ngModelChange)="br.coverStyle.background = $event; ed.changed()" aria-label="Cover background">
            <span>Background</span></label>
          @if (br.coverStyle.background) { <button mat-button type="button" (click)="br.coverStyle.background = null; ed.changed()">No colour</button> }
        </div>
        <div class="row">
          @if (coverUrl) { <img class="thumb wide" [src]="coverUrl" alt="Cover photo"> }
          <button mat-stroked-button type="button" (click)="coverPick.click()" [disabled]="busy" data-act="upload-cover"><mat-icon>add_photo_alternate</mat-icon> {{ br.coverStyle.image ? 'Replace' : 'Add' }} cover photo</button>
          <input #coverPick type="file" accept="image/png,image/jpeg" hidden (change)="upload(coverPick, 'cover')">
          @if (br.coverStyle.image) { <button mat-button type="button" (click)="br.coverStyle.image = null; coverUrl = ''; ed.changed()">Remove</button> }
        </div>
        <mat-checkbox [(ngModel)]="br.coverStyle.bleed" (change)="ed.changed()">To the page edges (no margin)</mat-checkbox>
        <mat-checkbox [ngModel]="br.coverStyle.frame !== false" (change)="br.coverStyle.frame = $event.checked; ed.changed()">Frame around the cover</mat-checkbox>
        <p class="hint">What the cover shows is in Sections, under Cover (click it to open).</p>

        <h4>Header and footer</h4>
        @for (band of bands; track band[0]) {
          <div class="band"><b>{{ band[1] }}</b>
            <label class="col"><input type="color" [ngModel]="br[band[0]].background || '#ffffff'" (ngModelChange)="br[band[0]].background = $event; ed.changed()" [attr.aria-label]="band[1] + ' background'"><span>Background</span></label>
            <label class="col"><input type="color" [ngModel]="br[band[0]].ink || br.colours.ink" (ngModelChange)="br[band[0]].ink = $event; ed.changed()" [attr.aria-label]="band[1] + ' text'"><span>Text</span></label>
            <label class="col"><input type="color" [ngModel]="br[band[0]].rule || br.colours.line" (ngModelChange)="br[band[0]].rule = $event; ed.changed()" [attr.aria-label]="band[1] + ' line'"><span>Line</span></label>
            <button mat-button type="button" (click)="br[band[0]] = {}; ed.changed()">Plain</button>
          </div>
        }
        <mat-form-field appearance="outline" class="w"><mat-label>Confidentiality line (in the footer)</mat-label>
          <textarea matInput rows="3" [(ngModel)]="br.confidentiality" (ngModelChange)="ed.changed()"></textarea></mat-form-field>
        <mat-checkbox [(ngModel)]="br.pageNumbers" (change)="ed.changed()">Page numbers ("Page 2 of 9")</mat-checkbox>

        <h4>Page</h4>
        <div class="row">
          <mat-form-field appearance="outline" class="sm"><mat-label>Size</mat-label>
            <mat-select [(ngModel)]="br.page.size" (selectionChange)="ed.changed()"><mat-option value="A4">A4</mat-option><mat-option value="Letter">Letter</mat-option></mat-select></mat-form-field>
          <mat-form-field appearance="outline"><mat-label>Orientation</mat-label>
            <mat-select [(ngModel)]="br.page.orientation" (selectionChange)="ed.changed()"><mat-option value="portrait">Portrait</mat-option><mat-option value="landscape">Landscape</mat-option></mat-select></mat-form-field>
        </div>
        <div class="row">
          @for (m of margins; track m[0]) {
            <mat-form-field appearance="outline" class="xs"><mat-label>{{ m[1] }} mm</mat-label>
              <input matInput type="number" min="5" max="60" [(ngModel)]="br.page.marginsMm[m[0]]" (ngModelChange)="ed.changed()"></mat-form-field>
          }
        </div>
        <mat-form-field appearance="outline" class="w"><mat-label>Dates and numbers</mat-label>
          <mat-select [(ngModel)]="br.locale" (selectionChange)="ed.changed()">@for (l of locales; track l[0]) { <mat-option [value]="l[0]">{{ l[1] }}</mat-option> }</mat-select></mat-form-field>
      </fieldset>
    }`,
  styles: [`
    h4 { font-size: 0.8rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); margin: 16px 0 6px; }
    h4:first-of-type { margin-top: 4px; }
    .bb { border: 0; padding: 0; margin: 0; min-width: 0; }
    .col { display: flex; align-items: center; gap: 8px; font-size: 0.86rem; margin: 3px 0; }
    .col input[type=color] { width: 34px; height: 26px; border: 1px solid var(--dd-line); border-radius: 4px; padding: 0; background: none; cursor: pointer; }
    .col span { flex: 1; }
    .hex { width: 84px; height: 26px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); color: var(--dd-ink); font-family: var(--dd-font-mono); font-size: 0.8rem; padding: 0 6px; }
    .warn { display: flex; gap: 6px; align-items: center; color: var(--dd-serious, #b35c00); font-size: 0.82rem; margin: 4px 0; }
    .warn mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .note { display: flex; gap: 8px; align-items: flex-start; font-size: 0.86rem; background: var(--dd-raised); padding: 8px 10px; border-radius: var(--dd-radius-sm); }
    .note mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 4px 0; }
    .row mat-form-field { flex: 1; min-width: 120px; }
    .row .sm { flex: 0 0 110px; min-width: 0; } .row .xs { flex: 0 0 78px; min-width: 0; }
    .w { width: 100%; margin-top: 8px; }
    .thumb { height: 40px; max-width: 120px; object-fit: contain; border: 1px solid var(--dd-line); border-radius: 4px; background: #fff; }
    .thumb.wide { height: 50px; max-width: 90px; object-fit: cover; }
    .hint { color: var(--dd-ink-2); font-size: 0.8rem; margin: 4px 0; }
    .layouts { display: grid; gap: 6px; margin-bottom: 6px; }
    .layout { text-align: left; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); padding: 6px 8px; cursor: pointer; font: inherit; display: grid; }
    .layout:hover:not([disabled]) { background: var(--dd-raised); }
    .layout span { font-size: 0.78rem; color: var(--dd-ink-2); }
    .band { display: grid; gap: 2px; border-top: 1px solid var(--dd-line); padding: 6px 0; }
    .band b { font-size: 0.86rem; }
    .band button { justify-self: start; }
    mat-checkbox { display: block; }
  `],
})
export class BrandPanelComponent implements OnChanges {
  @Input() templateId = '';
  @Input() fonts: { name: string, note: string }[] = [];
  colours = COLOURS; locales = LOCALES;
  bands: [string, string][] = [['headerStyle', 'Header'], ['footerStyle', 'Footer']];
  margins: [string, string][] = [['top', 'Top'], ['right', 'Right'], ['bottom', 'Bottom'], ['left', 'Left']];
  busy = false;
  logoUrl = '';
  coverUrl = '';
  private shown = { logo: '', cover: '' };

  constructor(public ed: EditorService, private backend: BackendService, private toastr: ToastrService, private confirm: ConfirmDialog) { }

  ngOnChanges(): void { this.thumbs(); }

  /** Thumbnails of the logo and cover photo (links signed for the editor). */
  thumbs(): void {
    const br = this.ed.tpl?.brand;
    if (!br || !this.templateId) { return; }
    const show = (path: string | null, k: 'logo' | 'cover') => {
      if (!path) { if (k === 'logo') { this.logoUrl = ''; } else { this.coverUrl = ''; } return; }
      if (this.shown[k] === path) { return; }
      this.shown[k] = path;
      this.backend.platformApi.templates.imageLink(this.templateId, path).then(r => { if (k === 'logo') { this.logoUrl = r.url; } else { this.coverUrl = r.url; } }).catch(() => null);
    };
    show(br.logo, 'logo'); show(br.coverStyle?.image, 'cover');
  }

  hex(obj: any, key: string, v: string): void {
    const x = v.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(x)) { obj[key] = x; this.ed.changed(); } else { this.toastr.warning('', 'A colour like #3b2a6e'); }
  }

  warnings(br: any): string[] {
    const c = br.colours, out: string[] = [];
    if (contrast(c.ink, '#ffffff') < 4.5) { out.push('Text on white is hard to read: choose a darker text colour.'); }
    if (contrast(c.primary, '#ffffff') < 3) { out.push('White on the primary colour (bands) and primary headings on white are hard to read.'); }
    if (contrast(c.tableHeadInk, c.tableHead) < 4.5) { out.push('Table heading text is hard to read on its background.'); }
    if (contrast(c.muted, '#ffffff') < 3) { out.push('Muted text (footer) is very light.'); }
    return out;
  }

  useCover(l: any): void {
    this.confirm.open(`Use the “${l.title}” cover? It replaces what the cover shows now (Undo brings it back).`, { title: 'Cover layout', trueButtonTitle: 'Use it' })
      .afterClosed().subscribe(yes => {
        if (!yes) { return; }
        const br = this.ed.tpl.brand;
        br.cover = JSON.parse(JSON.stringify(l.cover)); br.coverFoot = JSON.parse(JSON.stringify(l.coverFoot));
        br.coverStyle = { ...br.coverStyle, ...l.coverStyle };
        this.ed.selectBlock(null);
        this.ed.changed();
      });
  }

  upload(input: HTMLInputElement, what: 'logo' | 'cover'): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) { return; }
    this.busy = true;
    this.backend.platformApi.templates.addImage(this.templateId, file, file.name).then(r => {
      const br = this.ed.tpl.brand;
      if (what === 'logo') { br.logo = r.path; } else { br.coverStyle.image = r.path; }
      this.ed.changed();
      this.thumbs();
    }).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
}
