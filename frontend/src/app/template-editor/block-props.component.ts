import { Component, ChangeDetectionStrategy, Input } from '@angular/core';
import { CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { ToastrService } from 'ngx-toastr';
import { DomSanitizer } from '@angular/platform-browser';
import { BackendService } from '../services/backend.service';
import { EditorService } from './editor.service';

const TONES = [['', 'Default'], ['ink', 'Text colour'], ['primary', 'Primary'], ['accent', 'Accent'], ['muted', 'Muted'], ['light', 'White (on colour)']];
const FILLS = [['none', 'None (framed box)'], ['primary', 'Primary colour'], ['accent', 'Accent colour'], ['tableHead', 'Table heading colour'], ['ink', 'Text colour (dark)']];
const OPS = [['eq', 'is'], ['ne', 'is not'], ['gte', 'at least'], ['lte', 'at most'], ['in', 'one of (comma separated)'], ['contains', 'contains (any of, comma separated)'], ['present', 'has a value']];

// small pictures of the finding layouts: H heading, P picture (T thermal, V visual), D details
const box = (x: number, y: number, w: number, h: number, kind: 'h' | 'p' | 'd', t = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5" fill="${kind === 'p' ? 'var(--dd-primary)' : 'none'}" fill-opacity="${kind === 'p' ? 0.35 : 0}"
     stroke="${kind === 'h' ? 'none' : 'currentColor'}" stroke-opacity=".6"/>` + (kind === 'h' ? `<rect x="${x}" y="${y + 1}" width="${w * 0.6}" height="2.5" rx="1" fill="currentColor"/>` : '')
  + (kind === 'd' ? [0, 1, 2].map(i => `<rect x="${x + 2}" y="${y + 2.5 + i * 4}" width="${w - 4}" height="1.4" fill="currentColor" opacity=".45"/>`).join('') : '')
  + (t ? `<text x="${x + w / 2}" y="${y + h / 2 + 2.5}" font-size="7" text-anchor="middle" fill="currentColor">${t}</text>` : '');
const svg = (inner: string) => `<svg viewBox="0 0 46 34" aria-hidden="true">${inner}</svg>`;
const LAYOUTS = [
  { key: 'stacked', label: 'Stacked', hint: 'Details, then the pictures side by side below', pic: svg(box(2, 1, 42, 4, 'h') + box(2, 7, 42, 9, 'd') + box(2, 18, 20.5, 14, 'p', 'T') + box(23.5, 18, 20.5, 14, 'p', 'V')) },
  { key: 'pictures-left', label: 'Pictures left', hint: 'The pictures on the left, the details on the right', pic: svg(box(2, 1, 42, 4, 'h') + box(2, 8, 12, 14, 'p', 'T') + box(15, 8, 12, 14, 'p', 'V') + box(29, 8, 15, 14, 'd')) },
  { key: 'pictures-right', label: 'Pictures right', hint: 'The details on the left, the pictures on the right', pic: svg(box(2, 1, 42, 4, 'h') + box(2, 8, 15, 14, 'd') + box(19, 8, 12, 14, 'p', 'T') + box(32, 8, 12, 14, 'p', 'V')) },
  { key: 'three-across', label: 'Three across', hint: 'Thermal, visual and the details in three columns', pic: svg(box(2, 1, 42, 4, 'h') + box(2, 8, 13, 14, 'p', 'T') + box(16.5, 8, 13, 14, 'p', 'V') + box(31, 8, 13, 14, 'd')) },
  { key: 'visual-above', label: 'Visual above', hint: 'A large visual picture, then the thermal picture and the details', pic: svg(box(2, 1, 42, 4, 'h') + box(2, 7, 42, 13, 'p', 'V') + box(2, 22, 20.5, 11, 'p', 'T') + box(23.5, 22, 20.5, 11, 'd')) },
  { key: 'compact', label: 'Compact', hint: 'A small picture (the camera it was found on) beside the details', pic: svg(box(2, 1, 42, 4, 'h') + box(2, 8, 12, 10, 'p') + box(16, 8, 28, 10, 'd')) },
];

/**
 * The chosen block's settings (template editor): what each kind of block has, the placeholders it may use where it
 * is (inside a repeating block, the items' fields too), and when it shows. Changes go straight into the template;
 * the preview follows.
 */
@Component({
  selector: 'app-block-props',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (ed.selected; as b) {
      <div class="bp" [attr.data-props]="b.type">
        <h3><mat-icon>{{ ed.icon(b.type) }}</mat-icon> {{ ed.label(b.type) }}</h3>
        <fieldset [disabled]="readOnly">
        @switch (b.type) {
          @case ('heading') {
            <mat-form-field appearance="outline" class="w"><mat-label>Heading</mat-label>
              <input matInput [(ngModel)]="b.text" (ngModelChange)="ed.changed()" ddPlaceholderTarget data-prop="text"></mat-form-field>
            <div class="row">
              <mat-form-field appearance="outline"><mat-label>Level</mat-label>
                <mat-select [(ngModel)]="b.level" (selectionChange)="ed.changed()"><mat-option [value]="1">1 · Section</mat-option><mat-option [value]="2">2 · Sub-section</mat-option><mat-option [value]="3">3</mat-option></mat-select></mat-form-field>
              <mat-checkbox [(ngModel)]="b.numbered" (change)="ed.changed()">Numbered</mat-checkbox>
            </div>
            <ng-container *ngTemplateOutlet="toneAlign; context: { b: b }"></ng-container>
          }
          @case ('text') {
            <app-rich-text [html]="b.html" (htmlChange)="b.html = $event; ed.changed()" label="Text block"></app-rich-text>
            <div class="row">
              <mat-form-field appearance="outline"><mat-label>Size</mat-label>
                <mat-select [ngModel]="b.size || 'normal'" (ngModelChange)="b.size = $event === 'normal' ? undefined : $event; ed.changed()"><mat-option value="normal">Normal</mat-option><mat-option value="small">Small</mat-option><mat-option value="large">Large (title)</mat-option></mat-select></mat-form-field>
            </div>
            <ng-container *ngTemplateOutlet="toneAlign; context: { b: b }"></ng-container>
          }
          @case ('fields') {
            <mat-form-field appearance="outline"><mat-label>Columns</mat-label>
              <mat-select [(ngModel)]="b.columns" (selectionChange)="ed.changed()"><mat-option [value]="1">One pair per row</mat-option><mat-option [value]="2">Two pairs per row</mat-option></mat-select></mat-form-field>
            <div cdkDropList (cdkDropListDropped)="reorder(b.rows, $event)" class="dl" data-part="rows">
            @for (r of b.rows; track $index; let i = $index) {
              <div class="pair" cdkDrag [cdkDragDisabled]="readOnly" [attr.data-row]="r.field">
                <mat-icon class="grip" cdkDragHandle title="Drag to reorder">drag_indicator</mat-icon>
                <input class="mini" [(ngModel)]="r.label" (ngModelChange)="ed.changed()" placeholder="Label" aria-label="Label" ddPlaceholderTarget>
                <select class="mini" [(ngModel)]="r.field" (ngModelChange)="onField(r, $event)" aria-label="Shows">
                  @for (g of fieldGroups; track g.title) { <optgroup [label]="g.title">@for (f of g.fields; track f.key) { <option [value]="f.key">{{ f.label }}</option> }</optgroup> }
                </select>
                <button type="button" class="x" (click)="b.rows.splice(i, 1); ed.changed()" aria-label="Remove row"><mat-icon>close</mat-icon></button>
              </div>
            }
            </div>
            <button mat-button type="button" (click)="b.rows.push({ label: 'Asset name', field: 'asset.name' }); ed.changed()" data-act="add-row"><mat-icon>add</mat-icon> Add a row</button>
          }
          @case ('table') {
            <ng-container *ngTemplateOutlet="source; context: { b: b }"></ng-container>
            <h4>Columns</h4>
            <div cdkDropList (cdkDropListDropped)="reorder(b.columns, $event)" class="dl" data-part="table-columns">
            @for (c of b.columns; track $index; let i = $index) {
              <div class="pair" cdkDrag [cdkDragDisabled]="readOnly" [attr.data-column]="c.field">
                <mat-icon class="grip" cdkDragHandle title="Drag to reorder">drag_indicator</mat-icon>
                <input class="mini" [(ngModel)]="c.label" (ngModelChange)="ed.changed()" placeholder="Heading" aria-label="Column heading">
                <select class="mini" [(ngModel)]="c.field" (ngModelChange)="onColumn(c, b, $event)" aria-label="Shows">
                  @for (f of itemFields(b.source); track f.key) { <option [value]="f.key">{{ f.label }}</option> }
                </select>
                <input class="tiny" type="number" min="1" max="100" [(ngModel)]="c.width" (ngModelChange)="ed.changed()" placeholder="%" aria-label="Width %" title="Width, % (blank: shared)">
                <button type="button" class="x" (click)="b.columns.splice(i, 1); ed.changed()" aria-label="Remove column"><mat-icon>close</mat-icon></button>
              </div>
            }
            </div>
            <button mat-button type="button" (click)="addColumn(b)" data-act="add-column"><mat-icon>add</mat-icon> Add a column</button>
            <ng-container *ngTemplateOutlet="filters; context: { b: b }"></ng-container>
          }
          @case ('repeat') {
            <ng-container *ngTemplateOutlet="source; context: { b: b }"></ng-container>
            <p class="hint">The blocks inside (in the outline) repeat for each one; inside them, its fields are placeholders: <span class="mono">{{ ed.collection(b.source)?.item }}.…</span></p>
            <mat-checkbox [(ngModel)]="b.pageEach" (change)="ed.changed()">Each on a new page</mat-checkbox>
            @if (b.source === 'findings') {
              <div class="lay" data-part="finding-layouts"><span class="lab">Layout</span>
                @for (l of layouts; track l.key) {
                  <button type="button" class="lay__btn" (click)="ed.findingLayout(b, l.key)" [title]="l.hint" [attr.data-layout]="l.key">
                    <span class="lay__pic" [innerHTML]="l.pic"></span>{{ l.label }}</button>
                }
                <p class="hint">Lays out each finding's heading, details and pictures; change anything afterwards (Undo goes back).</p>
              </div>
            }
            <ng-container *ngTemplateOutlet="filters; context: { b: b }"></ng-container>
          }
          @case ('image') {
            <mat-button-toggle-group [value]="b.field ? 'field' : 'file'" (change)="imageKind(b, $event.value)" aria-label="Image from">
              <mat-button-toggle value="field">A logo or image field</mat-button-toggle><mat-button-toggle value="file">An image you upload</mat-button-toggle>
            </mat-button-toggle-group>
            @if (b.field) {
              <mat-form-field appearance="outline" class="w"><mat-label>Shows</mat-label>
                <mat-select [(ngModel)]="b.field" (selectionChange)="b.when = b.field; ed.changed()">@for (f of imageFields; track f.key) { <mat-option [value]="f.key">{{ f.label }}</mat-option> }</mat-select></mat-form-field>
            } @else {
              <div class="row">
                <button mat-stroked-button type="button" (click)="pick.click()" [disabled]="uploading" data-act="upload-image"><mat-icon>upload</mat-icon> {{ b.src ? 'Replace' : 'Upload' }} image</button>
                <input #pick type="file" accept="image/png,image/jpeg,image/svg+xml" hidden (change)="upload(b, pick)">
                @if (b.src) { <span class="mono">{{ fileName(b.src) }}</span> }
              </div>
            }
            <div class="row">
              <mat-form-field appearance="outline"><mat-label>Height (mm)</mat-label><input matInput type="number" min="2" max="280" [(ngModel)]="b.heightMm" (ngModelChange)="ed.changed()"></mat-form-field>
              <mat-form-field appearance="outline"><mat-label>Max width (mm)</mat-label><input matInput type="number" min="2" max="280" [(ngModel)]="b.widthMm" (ngModelChange)="ed.changed()"></mat-form-field>
            </div>
            <ng-container *ngTemplateOutlet="alignOnly; context: { b: b }"></ng-container>
          }
          @case ('columns') {
            @for (c of b.columns; track $index; let i = $index) {
              <div class="pair"><span class="lab">Column {{ i + 1 }} width</span>
                <input class="tiny" type="number" min="1" max="100" [(ngModel)]="c.width" (ngModelChange)="ed.changed()" placeholder="1" aria-label="Width share">
                <button type="button" class="x" (click)="b.columns.splice(i, 1); ed.changed()" [disabled]="b.columns.length < 2" aria-label="Remove column"><mat-icon>close</mat-icon></button></div>
            }
            <button mat-button type="button" (click)="b.columns.push({ blocks: [] }); ed.changed()" [disabled]="b.columns.length >= 6"><mat-icon>add</mat-icon> Add a column</button>
            <mat-checkbox [(ngModel)]="b.boxed" (change)="ed.changed()">Cells framed (like the Word header)</mat-checkbox>
          }
          @case ('box') {
            <mat-form-field appearance="outline" class="w"><mat-label>Fill</mat-label>
              <mat-select [ngModel]="b.fill || 'none'" (ngModelChange)="b.fill = $event === 'none' ? undefined : $event; ed.changed()" data-prop="fill">@for (f of fills; track f[0]) { <mat-option [value]="f[0]">{{ f[1] }}</mat-option> }</mat-select></mat-form-field>
            <mat-checkbox [checked]="b.border !== false" (change)="b.border = $event.checked ? undefined : false; ed.changed()">Frame</mat-checkbox>
            <div class="row">
              <mat-form-field appearance="outline"><mat-label>Padding (mm)</mat-label><input matInput type="number" min="0" max="50" [(ngModel)]="b.padMm" (ngModelChange)="ed.changed()"></mat-form-field>
              <mat-form-field appearance="outline"><mat-label>Min height (mm)</mat-label><input matInput type="number" min="0" max="280" [(ngModel)]="b.minHeightMm" (ngModelChange)="ed.changed()"></mat-form-field>
            </div>
            <ng-container *ngTemplateOutlet="alignOnly; context: { b: b }"></ng-container>
          }
          @case ('toc') {
            <mat-form-field appearance="outline" class="w"><mat-label>Title</mat-label><input matInput [(ngModel)]="b.title" (ngModelChange)="ed.changed()"></mat-form-field>
            <mat-form-field appearance="outline"><mat-label>Headings shown</mat-label>
              <mat-select [(ngModel)]="b.depth" (selectionChange)="ed.changed()"><mat-option [value]="1">Sections</mat-option><mat-option [value]="2">Sections and sub-sections</mat-option><mat-option [value]="3">All three levels</mat-option></mat-select></mat-form-field>
          }
          @case ('spacer') {
            <mat-form-field appearance="outline"><mat-label>Height (mm)</mat-label><input matInput type="number" min="1" max="250" [(ngModel)]="b.heightMm" (ngModelChange)="ed.changed()"></mat-form-field>
          }
          @case ('finding-image') {
            @if (!inFindings) { <p class="warn" data-part="needs-repeat"><mat-icon>info</mat-icon> Put it inside a "Repeat for each finding": it shows that finding.</p> }
            <mat-form-field appearance="outline" class="w"><mat-label>Which picture</mat-label>
              <mat-select [ngModel]="showOf(b)" (ngModelChange)="setShow(b, $event)" data-prop="picture">
                <mat-option value="pair">Every camera of the capture, side by side</mat-option>
                <mat-option value="own">The camera it was found on</mat-option>
                <mat-option value="other">The other camera</mat-option>
                @for (k of ed.pictureKinds; track k.key) { <mat-option [value]="'kind:' + k.key">{{ k.label }} only</mat-option> }
                <mat-option value="previous">Then and now (the previous sealed inspection)</mat-option>
              </mat-select></mat-form-field>
            @if (b.with === 'twin') {
              <mat-form-field appearance="outline" class="w"><mat-label>Order</mat-label>
                <mat-select [ngModel]="b.first || ''" (ngModelChange)="b.first = $event || undefined; ed.changed()" data-prop="first">
                  <mat-option value="">As found (the finding's camera first)</mat-option>
                  @for (k of ed.pictureKinds; track k.key) { <mat-option [value]="k.key">{{ k.label }} first</mat-option> }
                </mat-select></mat-form-field>
            }
            @if (b.with === 'none' && b.picture && b.picture !== 'own') {
              <p class="hint">The outline is drawn on the image the finding was marked on; another camera's picture shows without it. A finding with no such picture shows an empty frame, so layouts stay in line.</p>
            }
            <ng-container *ngTemplateOutlet="picture; context: { b: b }"></ng-container>
            <mat-checkbox [(ngModel)]="b.outline" (change)="ed.changed()">Outline the finding</mat-checkbox>
            <mat-checkbox [(ngModel)]="b.caption" (change)="ed.changed()">Caption (figure number, reference, class, severity)</mat-checkbox>
          }
          @case ('gallery') {
            <mat-form-field appearance="outline"><mat-label>Across</mat-label>
              <mat-select [(ngModel)]="b.columns" (selectionChange)="ed.changed()"><mat-option [value]="1">1</mat-option><mat-option [value]="2">2</mat-option>
                <mat-option [value]="3">3</mat-option><mat-option [value]="4">4</mat-option></mat-select></mat-form-field>
            <ng-container *ngTemplateOutlet="picture; context: { b: b }"></ng-container>
            <mat-checkbox [(ngModel)]="b.caption" (change)="ed.changed()">Captions</mat-checkbox>
            <ng-container *ngTemplateOutlet="filters; context: { b: b }"></ng-container>
          }
          @case ('timeline') {
            @if (!inFindings) { <p class="warn"><mat-icon>info</mat-icon> Put it inside a "Repeat for each finding".</p> }
            <div class="row">
              <mat-form-field appearance="outline"><mat-label>Visits shown</mat-label><input matInput type="number" min="2" max="8" [(ngModel)]="b.visits" (ngModelChange)="ed.changed()"></mat-form-field>
              <mat-form-field appearance="outline"><mat-label>Image height (mm)</mat-label><input matInput type="number" min="15" max="120" [(ngModel)]="b.heightMm" (ngModelChange)="ed.changed()"></mat-form-field>
            </div>
            <p class="hint">The same spot at each sealed inspection of the asset before this one (matched on its asset tags or module), then now.</p>
          }
          @case ('chart') {
            <mat-form-field appearance="outline"><mat-label>Height (mm)</mat-label><input matInput type="number" min="30" max="150" [(ngModel)]="b.heightMm" (ngModelChange)="ed.changed()"></mat-form-field>
            <p class="hint">Findings by severity at each of the asset's sealed inspections, and this one.</p>
          }
          @case ('blade-map') {
            <mat-form-field appearance="outline"><mat-label>Blades</mat-label>
              <mat-select [(ngModel)]="b.blades" (ngModelChange)="ed.changed()" data-prop="blade-map-blades">
                <mat-option value="all">All three</mat-option><mat-option value="A">Blade A</mat-option><mat-option value="B">Blade B</mat-option><mat-option value="C">Blade C</mat-option>
              </mat-select></mat-form-field>
            <mat-checkbox [(ngModel)]="b.caption" (change)="ed.changed()">Caption (what it was drawn from, what isn't on it)</mat-checkbox>
            <p class="hint">A wind turbine's blades drawn flat, root to tip: leading edge, pressure side, suction side, trailing edge, with the
              inspection's findings numbered as in the findings list. Their places come from the turbine's 3D model, or the Blade and Distance
              from root given on each finding.</p>
          }
          @case ('tower-map') {
            <mat-checkbox [(ngModel)]="b.caption" (change)="ed.changed()">Caption (what it was drawn from, what isn't on it)</mat-checkbox>
            <p class="hint">A wind turbine's tower unrolled: its height up the side, the compass bearing across, its flanges and door, with the
              inspection's findings numbered as in the findings list. Their places come from the turbine's 3D model, or the Height on tower and
              Faces given on each finding.</p>
          }
          @case ('subsea-map') {
            <mat-checkbox [(ngModel)]="b.caption" (change)="ed.changed()">Caption (the datum; findings without a clock position)</mat-checkbox>
            <p class="hint">An offshore wind turbine's substructure (monopile, gravity base, suction bucket or tripod) unrolled from the transition
              piece's top to the seabed: the waterline, the boat landing, J-tubes and anodes, with the inspection's findings at their elevation and
              clock position. Only for turbines whose foundation says offshore and whose substructure is described (Details › Substructure).</p>
          }
          @case ('jacket-map') {
            <mat-form-field appearance="outline"><mat-label>Faces</mat-label>
              <mat-select [(ngModel)]="b.faces" (ngModelChange)="ed.changed()" data-prop="jacket-map-faces">
                <mat-option value="all">All faces</mat-option>
                @for (f of ['Row A', 'Row B', 'Row 1', 'Row 2', 'Face A-B', 'Face B-C', 'Face C-A']; track f) { <mat-option [value]="f">{{ f }}</mat-option> }
              </mat-select></mat-form-field>
            <mat-checkbox [(ngModel)]="b.caption" (change)="ed.changed()">Caption (the datum; what isn't on it)</mat-checkbox>
            <p class="hint">An offshore jacket's faces in elevation (legs, horizontals, diagonals, nodes; the datum and the seabed), with the
              inspection's findings numbered on their members from their Member or node, Face and elevation. The jacket's structure is
              described once in the asset's Details › Jacket.</p>
          }
          @case ('nacelle-map') {
            <mat-checkbox [(ngModel)]="b.caption" (change)="ed.changed()">Caption (its sizes; left and right)</mat-checkbox>
            <p class="hint">A wind turbine's nacelle unfolded like a box (roof, front with the spinner, rear, sides, underside) and its inside along
              the drivetrain, with the inspection's findings numbered as in the findings list. Their places come from the turbine's 3D model, or
              the Where on the nacelle given on each finding.</p>
          }
          @case ('content') {
            <mat-form-field appearance="outline" class="w"><mat-label>Block</mat-label>
              <mat-select [ngModel]="contentChoice(b)" (ngModelChange)="pickContent(b, $event)" data-prop="content-block">
                @if (keyChoices.length) {
                  <mat-optgroup label="The nearest for the inspection (its asset's, its site's, else the organisation's)">
                    @for (k of keyChoices; track k.key) { <mat-option [value]="'key:' + k.key">{{ k.title }} <span class="hint">· {{ k.count }} version{{ k.count === 1 ? '' : 's' }}</span></mat-option> }
                  </mat-optgroup>
                  <mat-optgroup label="Always this one">
                    @for (x of standardBlocks; track x.id) { <mat-option [value]="'id:' + x.id">{{ x.title }} · {{ x.where }}</mat-option> }
                  </mat-optgroup>
                }
              </mat-select></mat-form-field>
            @if (standardBlocks && !standardBlocks.length) { <p class="hint">No published standard blocks yet: make them in Admin › Standard blocks.</p> }
            <p class="hint">Put in place when a report is made (their latest published version), fixed when the report is locked. Their wording is the organisation's: it isn't changed in the report.</p>
          }
          @default { <p class="hint">The next block starts on a new page.</p> }
        }
        <mat-form-field appearance="outline" class="w when"><mat-label>Show only when this has a value</mat-label>
          <mat-select [ngModel]="b.when || ''" (ngModelChange)="b.when = $event || undefined; ed.changed()" data-prop="when"><mat-option value="">Always show</mat-option>
            @for (g of fieldGroups; track g.title) { <mat-optgroup [label]="g.title">@for (f of g.fields; track f.key) { <mat-option [value]="f.key">{{ f.label }}</mat-option> }</mat-optgroup> }
          </mat-select></mat-form-field>
        </fieldset>
      </div>

      <ng-template #toneAlign let-b="b">
        <div class="row">
          <mat-form-field appearance="outline"><mat-label>Colour</mat-label>
            <mat-select [ngModel]="b.tone || ''" (ngModelChange)="b.tone = $event || undefined; ed.changed()" data-prop="tone">@for (t of tones; track t[0]) { <mat-option [value]="t[0]">{{ t[1] }}</mat-option> }</mat-select></mat-form-field>
          <ng-container *ngTemplateOutlet="alignOnly; context: { b: b }"></ng-container>
        </div>
      </ng-template>
      <ng-template #alignOnly let-b="b">
        <mat-button-toggle-group [ngModel]="b.align || 'left'" (ngModelChange)="b.align = $event; ed.changed()" aria-label="Alignment" class="align">
          <mat-button-toggle value="left" aria-label="Left"><mat-icon>format_align_left</mat-icon></mat-button-toggle>
          <mat-button-toggle value="center" aria-label="Centre"><mat-icon>format_align_center</mat-icon></mat-button-toggle>
          <mat-button-toggle value="right" aria-label="Right"><mat-icon>format_align_right</mat-icon></mat-button-toggle>
        </mat-button-toggle-group>
      </ng-template>
      <ng-template #picture let-b="b">
        <div class="row">
          <mat-button-toggle-group [(ngModel)]="b.mode" (change)="ed.changed()" aria-label="How much of the image">
            <mat-button-toggle value="crop">Around the finding</mat-button-toggle><mat-button-toggle value="whole">The whole image</mat-button-toggle>
          </mat-button-toggle-group>
          <mat-form-field appearance="outline"><mat-label>Height (mm)</mat-label><input matInput type="number" min="15" max="240" [(ngModel)]="b.heightMm" (ngModelChange)="ed.changed()"></mat-form-field>
        </div>
      </ng-template>
      <ng-template #source let-b="b">
        <mat-form-field appearance="outline" class="w"><mat-label>For each</mat-label>
          <mat-select [(ngModel)]="b.source" (selectionChange)="sourceChanged(b)" data-prop="source">@for (c of ed.collections; track c.key) { <mat-option [value]="c.key">{{ c.label }}</mat-option> }</mat-select></mat-form-field>
      </ng-template>
      <ng-template #filters let-b="b">
        <h4>Only those where</h4>
        @for (f of b.filter || []; track $index; let i = $index) {
          <div class="pair">
            <select class="mini" [(ngModel)]="f.field" (ngModelChange)="ed.changed()" aria-label="Field">@for (x of itemFields(b.source); track x.key) { <option [value]="x.key">{{ x.label }}</option> }</select>
            <select class="mini" [(ngModel)]="f.op" (ngModelChange)="ed.changed()" aria-label="Is">@for (o of ops; track o[0]) { <option [value]="o[0]">{{ o[1] }}</option> }</select>
            @if (f.op !== 'present') { <input class="mini" [ngModel]="valueText(f)" (ngModelChange)="setValue(f, $event)" aria-label="Value" placeholder="value"> }
            <button type="button" class="x" (click)="b.filter.splice(i, 1); ed.changed()" aria-label="Remove condition"><mat-icon>close</mat-icon></button>
          </div>
        }
        <button mat-button type="button" (click)="addFilter(b)" data-act="add-filter"><mat-icon>add</mat-icon> Add a condition</button>
        <h4>In order of</h4>
        <div class="pair">
          <select class="mini" [ngModel]="b.sort?.[0]?.field || ''" (ngModelChange)="setSort(b, $event, b.sort?.[0]?.dir)" aria-label="Order by">
            <option value="">The usual order</option>@for (x of itemFields(b.source); track x.key) { <option [value]="x.key">{{ x.label }}</option> }</select>
          @if (b.sort?.[0]?.field) {
            <select class="mini" [ngModel]="b.sort[0].dir || 'asc'" (ngModelChange)="setSort(b, b.sort[0].field, $event)" aria-label="Direction">
              <option value="asc">Lowest / A first</option><option value="desc">Highest / Z first</option></select>
          }
        </div>
        <div class="row">
          <mat-form-field appearance="outline"><mat-label>At most</mat-label><input matInput type="number" min="1" [(ngModel)]="b.limit" (ngModelChange)="ed.changed()"></mat-form-field>
          <mat-form-field appearance="outline" class="grow"><mat-label>When there are none</mat-label><input matInput [(ngModel)]="b.empty" (ngModelChange)="ed.changed()"></mat-form-field>
        </div>
      </ng-template>
    } @else {
      <p class="hint" data-part="no-block">Choose a block in the outline to change it, or drag one in from Add.</p>
    }`,
  styles: [`
    .lay { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 10px 0; }
    .lay .lab, .lay .hint { grid-column: 1 / -1; margin: 0; }
    .lay__btn { display: grid; justify-items: center; gap: 3px; padding: 6px 4px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm);
      background: var(--dd-surface); color: var(--dd-ink); font: inherit; font-size: 0.76rem; cursor: pointer; }
    .lay__btn:hover { background: var(--dd-raised); border-color: var(--dd-primary); }
    .lay__pic { display: block; width: 46px; height: 34px; }
    .lay__pic svg { width: 100%; height: 100%; }
    .bp h3 { display: flex; align-items: center; gap: 6px; font-size: 0.95rem; margin: 0 0 10px; }
    .bp h3 mat-icon { color: var(--dd-primary); }
    h4 { font-size: 0.8rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); margin: 12px 0 4px; }
    fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
    .w { width: 100%; }
    .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin: 4px 0; }
    .row mat-form-field { width: 150px; }
    .row .grow { flex: 1; min-width: 160px; }
    .pair { display: flex; gap: 6px; align-items: center; margin: 3px 0; }
    .mini { flex: 1; min-width: 0; height: 32px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink);
      padding: 0 8px; font: inherit; font-size: 0.86rem; }
    .tiny { width: 56px; height: 32px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); padding: 0 6px; font: inherit; }
    .lab { flex: 1; font-size: 0.86rem; }
    .dl { display: grid; gap: 2px; }
    .grip { cursor: grab; color: var(--dd-ink-2); font-size: 18px; width: 18px; height: 18px; flex: none; }
    .pair.cdk-drag-preview { background: var(--dd-surface); box-shadow: 0 4px 12px rgba(0,0,0,.2); }
    .x { border: 0; background: transparent; color: var(--dd-ink-2); cursor: pointer; width: 28px; height: 28px; border-radius: 4px; display: inline-flex; align-items: center; justify-content: center; }
    .x:hover { background: var(--dd-raised); }
    .x mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .hint { color: var(--dd-ink-2); font-size: 0.86rem; }
    .warn { display: flex; gap: 6px; align-items: center; font-size: 0.84rem; color: var(--dd-serious, #b35c00); }
    .warn mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .mono { font-family: var(--dd-font-mono); font-size: 0.8rem; color: var(--dd-ink-2); }
    .when { margin-top: 14px; }
    .align mat-icon { font-size: 18px; width: 18px; height: 18px; }
  `],
})
export class BlockPropsComponent {
  @Input() templateId = '';
  @Input() readOnly = false;
  tones = TONES; fills = FILLS; ops = OPS;
  uploading = false;

  constructor(public ed: EditorService, private backend: BackendService, private toastr: ToastrService, private sanitizer: DomSanitizer) { }

  /** The organisation's published standard blocks (loaded once, when a standard block is chosen). */
  standardBlocks: any[] | null = null;
  keyChoices: { key: string, title: string, count: number }[] = [];
  private loadingBlocks = false;
  private loadBlocks(): void {
    if (this.standardBlocks || this.loadingBlocks || !this.ed.orgId) { return; }
    this.loadingBlocks = true;
    this.backend.platformApi.contentBlocks.list(this.ed.orgId).then(r => {
      this.standardBlocks = r.blocks.filter((x: any) => x.version && x.status !== 'retired');
      const keys = new Map<string, { key: string, title: string, count: number }>();
      for (const x of this.standardBlocks) {
        const k = keys.get(x.key) || { key: x.key, title: x.title, count: 0 };
        k.count++; if (x.level === 'organisation') { k.title = x.title; }
        keys.set(x.key, k);
      }
      this.keyChoices = [...keys.values()].sort((a, b) => a.title.localeCompare(b.title));
    }).catch(() => this.standardBlocks = []).finally(() => this.loadingBlocks = false);
  }
  contentChoice(b: any): string { this.loadBlocks(); return b.blockId ? `id:${b.blockId}` : b.key ? `key:${b.key}` : ''; }
  pickContent(b: any, v: string): void {
    const [kind, val] = [v.slice(0, v.indexOf(':')), v.slice(v.indexOf(':') + 1)];
    if (kind === 'id') { const x = this.standardBlocks?.find(y => y.id === val); b.blockId = val; b.key = x?.key; b.title = x?.title || ''; }
    else { delete b.blockId; b.key = val; b.title = this.keyChoices.find(k => k.key === val)?.title || val; }
    this.ed.changed();
  }
  reorder(list: any[], e: CdkDragDrop<any>): void { moveItemInArray(list, e.previousIndex, e.currentIndex); this.ed.changed(); }

  /** The placeholders the chosen block can show: its collections' item fields first, then the catalogue by level. */
  get fieldGroups(): { title: string, fields: { key: string, label: string }[] }[] {
    const cat = this.ed.catalogue;
    if (!cat) { return []; }
    const items = this.ed.selectedScope.map(src => this.ed.collection(src)).filter(Boolean)
      .map((c: any) => ({ title: `Each ${c.item}`, fields: c.fields.map((f: any) => ({ key: `${c.item}.${f.key}`, label: f.label })) }));
    const levels = this.ed.levelTitles.map(([l, title]) => ({ title, fields: this.ed.fields.filter((f: any) => f.level === l && f.type !== 'image') }));
    return [...items, ...levels];
  }
  get imageFields() { return this.ed.fields.filter((f: any) => f.type === 'image'); }
  /** The chosen block is inside a repeating block over findings. */
  /** Ready-made layouts of a finding (EditorService.findingLayout), each with a small picture of it. */
  private laid: any[] | null = null;
  get layouts(): any[] { return this.laid ||= LAYOUTS.map(l => ({ ...l, pic: this.sanitizer.bypassSecurityTrustHtml(l.pic) })); }
  showOf(b: any): string {
    if (b.with === 'twin') { return 'pair'; }
    if (b.with === 'previous') { return 'previous'; }
    return !b.picture || b.picture === 'own' ? 'own' : b.picture === 'other' ? 'other' : `kind:${b.picture}`;
  }
  setShow(b: any, v: string): void {
    delete b.picture; delete b.first;
    if (v === 'pair') { b.with = 'twin'; } else if (v === 'previous') { b.with = 'previous'; } else {
      b.with = 'none';
      if (v !== 'own') { b.picture = v.startsWith('kind:') ? v.slice(5) : v; }
    }
    this.ed.changed();
  }
  get inFindings(): boolean { return this.ed.selectedScope.includes('findings'); }
  itemFields(source: string) { return this.ed.collection(source)?.fields || []; }

  onField(r: any, key: string): void {
    // a new field: its label too, unless one was written
    const old = this.ed.fieldLabel(r.field);
    if (!r.label || r.label === old) { r.label = this.ed.fieldLabel(key); }
    r.field = key;
    this.ed.changed();
  }
  onColumn(c: any, b: any, key: string): void {
    const label = (k: string) => this.itemFields(b.source).find((f: any) => f.key === k)?.label || k;
    if (!c.label || c.label === label(c.field)) { c.label = label(key); }
    c.field = key;
    this.ed.changed();
  }
  addColumn(b: any): void {
    const f = this.itemFields(b.source).find((x: any) => !b.columns.some((c: any) => c.field === x.key)) || this.itemFields(b.source)[0];
    b.columns.push({ label: f?.label || '', field: f?.key || '' });
    this.ed.changed();
  }
  sourceChanged(b: any): void {
    // fields of the old collection don't exist in the new one
    const keys = new Set(this.itemFields(b.source).map((f: any) => f.key));
    if (b.columns) { b.columns = b.columns.filter((c: any) => keys.has(c.field)); if (!b.columns.length) { this.addColumn(b); } }
    if (b.filter) { b.filter = b.filter.filter((f: any) => keys.has(f.field)); }
    if (b.sort) { b.sort = b.sort.filter((s: any) => keys.has(s.field)); }
    this.ed.changed();
  }
  addFilter(b: any): void {
    b.filter = b.filter || [];
    b.filter.push({ field: this.itemFields(b.source)[0]?.key || '', op: 'eq', value: '' });
    this.ed.changed();
  }
  valueText(f: any): string { return Array.isArray(f.value) ? f.value.join(', ') : (f.value ?? ''); }
  setValue(f: any, v: string): void { f.value = f.op === 'in' ? v.split(',').map(x => x.trim()).filter(Boolean) : v; this.ed.changed(); }
  setSort(b: any, field: string, dir?: string): void { b.sort = field ? [{ field, dir: dir || 'asc' }] : undefined; this.ed.changed(); }

  imageKind(b: any, kind: string): void {
    if (kind === 'field') { delete b.src; b.field = 'org.logo'; b.when = 'org.logo'; } else { delete b.field; if (b.when === 'org.logo' || b.when === 'client.logo') { delete b.when; } }
    this.ed.changed();
  }
  fileName(p: string): string { return String(p || '').split('/').pop()!.replace(/^[0-9a-f]{8}-/, ''); }

  upload(b: any, input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) { return; }
    this.uploading = true;
    this.backend.platformApi.templates.addImage(this.templateId, file, file.name)
      .then(r => { b.src = r.path; this.ed.changed(); })
      .catch(e => this.toastr.error('', e.message))
      .finally(() => this.uploading = false);
  }
}
