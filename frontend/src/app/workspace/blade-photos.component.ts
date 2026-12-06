import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild } from '@angular/core';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

const SEV: Record<number, string> = { 3: '#D93A3A', 2: '#E59A1A', 1: '#2F9E6A' };
const SIDES = ['Pressure side', 'Suction side', 'Leading edge', 'Trailing edge'];

interface Pic {
  key: string, imageId: string, evidenceId: string | null, name: string, w: number, h: number, url: string | null, thumb?: string | null,
  place: any, findings: any[], zooms?: any[], part?: string | null, takenAt?: string | null,
}

/**
 * A wind turbine inspection's photos of its blades (step D3), beside the blade map:
 *   - zoom grids: a drone's wide shot with where each of its zoom shots lies on it (functions/src/zoom-grids.ts) and
 *     the findings of all its shots drawn on it; a zoom shot or a finding opens in Review;
 *   - photos: the others (phone, ground camera, single drone shots).
 * On either, a person can say where it looks on the blade: which blade and side, and two points on it with their
 * distances from the root. Its findings (a grid's: its zoom shots' too) then get their Blade, Distance from root and
 * Blade side from it (api/zoom-grids.ts), shown on the map.
 */
@Component({
    selector: 'app-blade-photos',
    template: `
    <div class="bp">
      @if (loading && !pics.length) { <p class="hint">Finding the photos…</p> }
      @else if (error) { <p class="error">{{ error }}</p> }
      @else if (!pics.length) {
        <p class="hint" data-part="blade-photos-empty">{{ mode === 'grids' ? 'No zoom grids in this inspection: a drone\\'s wide shot followed by zoom shots taken from the same spot (as DJI\\'s high-resolution grid takes them).' : 'No other photos in this inspection.' }}</p>
      } @else {
        <div class="bp__body" [class.focus]="!!focusImageId">
          @if (!focusImageId) {
          <div class="bp__list" role="listbox" [attr.aria-label]="mode === 'grids' ? 'Zoom grids' : 'Photos'">
            @for (p of pics; track p.key) {
              <button type="button" role="option" [class.on]="cur?.key === p.key" [attr.aria-selected]="cur?.key === p.key" (click)="pick(p)" [attr.data-pic]="p.imageId">
                @if (p.thumb || p.url) { <img [src]="p.thumb || p.url" alt="" loading="lazy"> }
                <span class="nm">{{ p.name }}</span>
                <span class="meta">
                  @if (p.zooms) { <span title="Zoom shots in the grid">▦ {{ p.zooms.length }}</span> }
                  @if (p.findings.length) { <span title="Findings">● {{ p.findings.length }}</span> }
                  @if (p.place) { <span class="said" [title]="placeText(p.place)">{{ p.place.part === 'tower' ? 'Tower' : p.place.blade }} · {{ p.place.marks[0].d | number:'1.0-0' }}–{{ p.place.marks[1].d | number:'1.0-0' }} m</span> }
                  @else if (p.part) { <span class="muted" title="What the turbine model's placement found it looks at">{{ partText(p.part) }}</span> }
                </span>
              </button>
            }
            @if (mode === 'photos' && total > pics.length) {
              <button type="button" class="link" (click)="more()">More ({{ total - pics.length }})</button>
            }
          </div>
          }
          @if (cur) {
            <div class="bp__view">
              <div class="bp__bar">
                <b>{{ cur.name }}</b>
                @if (cur.place && !editing) { <span class="said" data-part="photo-place">{{ placeText(cur.place) }}</span> }
                <span class="spacer"></span>
                @if (canEdit && !editing) {
                  <button type="button" class="link" (click)="startPlace()" data-act="photo-place"
                    [title]="cur.zooms ? 'Which blade (and side) or the tower this grid looks at, and two points with their distances from the root (or heights): its findings then get their place' : 'Which blade (and side) or the tower this photo looks at, and two points with their distances from the root (or heights): its findings then get their place'">
                    {{ cur.place ? 'Change where it looks' : 'Say where it looks' }}</button>
                  @if (cur.place) { <button type="button" class="link" (click)="clearPlace()" data-act="photo-place-clear">Clear</button> }
                }
                @if (cur.evidenceId) { <button type="button" class="link" (click)="openReview(cur.evidenceId, null)">Open in Review</button> }
              </div>
              @if (editing) {
                <div class="bp__edit" data-part="photo-place-form">
                  <select class="field" [(ngModel)]="editing.blade" aria-label="Blade or tower" data-part="place-part"><option value="">Blade or tower…</option>@for (b of ['A', 'B', 'C']; track b) { <option [value]="b">Blade {{ b }}</option> }<option value="tower">Tower</option></select>
                  @if (editing.blade === 'tower') {
                    <label class="mk">Faces <input class="field num" type="number" min="0" max="360" step="1" [(ngModel)]="editing.facing" aria-label="The bearing the side shown faces" data-part="place-facing"
                      title="The compass bearing the side of the tower in the picture faces (the camera looks the opposite way)"> °</label>
                  } @else {
                    <select class="field" [(ngModel)]="editing.bladeSide" aria-label="Side"><option value="">Side (if one)</option>@for (s of sides; track s) { <option [value]="s">{{ s }}</option> }</select>
                  }
                  @for (m of editing.marks; track $index; let i = $index) {
                    <label class="mk">Point {{ i + 1 }} <input class="field num" type="number" min="0" [attr.max]="editing.blade === 'tower' ? 250 : 150" step="0.1" [(ngModel)]="m.d" [attr.aria-label]="'Point ' + (i + 1) + (editing.blade === 'tower' ? ': height above the foot' : ': distance from the root')" [attr.data-mark]="i"> {{ editing.blade === 'tower' ? 'm up the tower' : 'm from the root' }}</label>
                  }
                  <span class="hint">{{ editing.marks.length < 2 ? 'Click point ' + (editing.marks.length + 1) + (editing.blade === 'tower' ? ' on the tower in the picture (two heights you know, such as a flange and the door).' : ' on the blade in the picture (towards the root, then the tip, or any two you know).') : 'Drag a point to move it.' }}</span>
                  <span class="spacer"></span>
                  <button type="button" class="link" (click)="editing = null">Cancel</button>
                  <button type="button" class="save" [disabled]="!canSave || saving" (click)="savePlace()" data-act="photo-place-save">Save</button>
                </div>
              }
              <div class="bp__pic" #pic [class.placing]="!!editing" (click)="picClick($event)" (pointermove)="markMove($event)" (pointerup)="markUp()">
                @if (cur.url) { <img [src]="cur.url" [alt]="cur.name" draggable="false"> }
                <svg [attr.viewBox]="'0 0 ' + cur.w + ' ' + cur.h" preserveAspectRatio="none" data-part="photo-overlay">
                  @for (z of cur.zooms || []; track z.imageId) {
                    @if (z.quad) {
                      <g class="zq" [class.has]="z.findings > 0" (click)="!editing && openReview(z.evidenceId, null); $event.stopPropagation()" [attr.data-zoom]="z.n">
                        <title>Zoom shot {{ z.n }}: {{ z.name }}{{ z.findings ? ' · ' + z.findings + ' finding' + (z.findings === 1 ? '' : 's') : '' }} (opens in Review)</title>
                        <polygon [attr.points]="quadPoints(z.quad)"></polygon>
                        <text [attr.x]="quadMid(z.quad)[0]" [attr.y]="quadMid(z.quad)[1]" [attr.font-size]="cur.w / 70">{{ z.n }}</text>
                      </g>
                    }
                  }
                  @for (f of cur.findings; track f.id) {
                    <g class="fd" (click)="!editing && openReview(f.evidenceId, f.id); $event.stopPropagation()" [attr.data-finding]="f.id">
                      <title>{{ f.ref }} {{ f.defectClass }}{{ f.blade && f.distanceFromRoot !== null ? ' · blade ' + f.blade + ', ' + f.distanceFromRoot + ' m from the root' : '' }}</title>
                      @if (f.points.length > 2) { <polygon [attr.points]="pts(f.points)" [attr.stroke]="sev(f.severity)" [attr.stroke-width]="cur.w / 400"></polygon> }
                      <circle [attr.cx]="mid(f.points)[0]" [attr.cy]="mid(f.points)[1]" [attr.r]="cur.w / 110" [attr.fill]="sev(f.severity)"></circle>
                      <text [attr.x]="mid(f.points)[0]" [attr.y]="mid(f.points)[1] - cur.w / 80" [attr.font-size]="cur.w / 75">{{ f.ref }}</text>
                    </g>
                  }
                  @if (editing) {
                    @if (editing.marks.length === 2) {
                      <line [attr.x1]="editing.marks[0].x * cur.w" [attr.y1]="editing.marks[0].y * cur.h" [attr.x2]="editing.marks[1].x * cur.w" [attr.y2]="editing.marks[1].y * cur.h" class="ml" [attr.stroke-width]="cur.w / 500"></line>
                    }
                    @for (m of editing.marks; track $index; let i = $index) {
                      <g class="mk" (pointerdown)="markDown($event, i)">
                        <circle [attr.cx]="m.x * cur.w" [attr.cy]="m.y * cur.h" [attr.r]="cur.w / 90"></circle>
                        <text [attr.x]="m.x * cur.w" [attr.y]="m.y * cur.h + cur.w / 260" [attr.font-size]="cur.w / 90">{{ i + 1 }}</text>
                      </g>
                    }
                  } @else if (cur.place) {
                    <line [attr.x1]="cur.place.marks[0].x * cur.w" [attr.y1]="cur.place.marks[0].y * cur.h" [attr.x2]="cur.place.marks[1].x * cur.w" [attr.y2]="cur.place.marks[1].y * cur.h" class="ml faint" [attr.stroke-width]="cur.w / 600"></line>
                  }
                </svg>
              </div>
              @if (cur.zooms) { <p class="hint">A numbered box is where a zoom shot lies (from the gimbal's angles: approximate). Click one to open it in Review; a finding opens itself.</p> }
            </div>
          }
        </div>
      }
    </div>`,
    styles: [`
    .bp { display: flex; flex-direction: column; gap: 10px; }
    .bp__body { display: grid; grid-template-columns: 230px minmax(0, 1fr); gap: 14px; align-items: start; }
    .bp__body.focus { grid-template-columns: minmax(0, 1fr); }
    @media (max-width: 800px) { .bp__body { grid-template-columns: 1fr; } }
    .bp__list { display: flex; flex-direction: column; gap: 6px; max-height: 72vh; overflow: auto; }
    .bp__list > button[role=option] { display: grid; grid-template-columns: 64px minmax(0, 1fr); grid-template-rows: auto auto; column-gap: 8px; text-align: left; border: 1px solid var(--dd-line);
      border-radius: 4px; background: var(--dd-surface); padding: 4px; cursor: pointer; font: inherit; font-size: 0.78rem; color: var(--dd-ink); }
    .bp__list > button.on { border-color: var(--dd-primary); box-shadow: 0 0 0 1px var(--dd-primary); }
    .bp__list img { grid-row: span 2; width: 64px; height: 48px; object-fit: cover; border-radius: 3px; }
    .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .meta { display: flex; gap: 8px; color: var(--dd-ink-2); flex-wrap: wrap; }
    .said { color: var(--dd-primary); font-size: 0.8rem; }
    .muted { color: var(--dd-ink-2); }
    .bp__view { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .bp__bar, .bp__edit { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; font-size: 0.84rem; }
    .bp__edit { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 8px 10px; }
    .field { font: inherit; font-size: 0.84rem; padding: 4px 6px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); }
    .num { width: 72px; }
    .mk { display: inline-flex; gap: 6px; align-items: center; }
    .save { border: 0; border-radius: 4px; background: var(--dd-primary); color: var(--dd-on-primary); padding: 5px 14px; font: inherit; cursor: pointer; }
    .save:disabled { opacity: .5; cursor: default; }
    .spacer { flex: 1; }
    .link { border: 0; background: none; padding: 0; font: inherit; font-size: 0.82rem; color: var(--dd-primary); cursor: pointer; }
    .hint { font-size: 0.8rem; color: var(--dd-ink-2); margin: 0; } .error { color: var(--dd-critical); font-size: 0.84rem; }
    .bp__pic { position: relative; border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; background: #111; user-select: none; }
    .bp__pic.placing { cursor: crosshair; }
    .placing .zq, .placing .fd { pointer-events: none; }
    .bp__pic img { display: block; width: 100%; height: auto; }
    .bp__pic svg { position: absolute; inset: 0; width: 100%; height: 100%; }
    .zq polygon { fill: rgba(255,255,255,0.02); stroke: rgba(255,255,255,0.75); stroke-width: 1.5; vector-effect: non-scaling-stroke; cursor: pointer; }
    .zq.has polygon { fill: rgba(229,154,26,0.12); stroke: #E59A1A; }
    .zq:hover polygon { fill: rgba(255,255,255,0.16); }
    .zq text { fill: #fff; text-anchor: middle; dominant-baseline: middle; paint-order: stroke; stroke: rgba(0,0,0,.6); stroke-width: 2px; pointer-events: none; }
    .fd { cursor: pointer; } .fd polygon { fill: none; }
    .fd text { fill: #fff; text-anchor: middle; font-weight: 700; paint-order: stroke; stroke: rgba(0,0,0,.7); stroke-width: 3px; }
    .ml { stroke: #7C4DFF; stroke-dasharray: 6 4; } .ml.faint { opacity: .6; }
    .mk circle { fill: #7C4DFF; stroke: #fff; stroke-width: 2; vector-effect: non-scaling-stroke; cursor: grab; }
    .mk text { fill: #fff; text-anchor: middle; dominant-baseline: middle; font-weight: 700; pointer-events: none; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class BladePhotosComponent implements OnChanges {
  @Input() projectId: string | null = null;
  @Input() mode: 'grids' | 'photos' = 'grids';
  @Input() canEdit = false;
  /** Review (step D3c moved there): only the grid this image is in, else this photo; opening an image is Review's. */
  @Input() focusImageId: string | null = null;
  @Output() openItem = new EventEmitter<{ evidenceId: string, findingId: string | null }>();
  @ViewChild('pic') picRef: ElementRef<HTMLElement>;

  pics: Pic[] = [];
  cur: Pic | null = null;
  total = 0;
  loading = false;
  error = '';
  saving = false;
  sides = SIDES;
  editing: { blade: string, bladeSide: string, facing?: number | null, marks: { x: number, y: number, d: number | null }[] } | null = null;
  private dragging = -1;
  private ask = 0;

  constructor(private backend: BackendService, private router: Router, private toastr: ToastrService) { }

  ngOnChanges(c: SimpleChanges): void {
    if (c.projectId || c.mode || c.focusImageId) { this.cur = null; this.editing = null; this.load(); }
  }

  load(keep?: string): void {
    if (!this.projectId) { this.pics = []; return; }
    const n = ++this.ask;
    this.loading = true; this.error = '';
    const api = this.backend.platformApi.models;
    const gridPic = (g: any): Pic => ({ key: g.id, imageId: g.wide.imageId, evidenceId: g.wide.evidenceId, name: g.wide.name, w: g.wide.w, h: g.wide.h,
      url: g.wide.url, thumb: g.wide.url, place: g.place, findings: g.findings, zooms: g.zooms, part: g.part, takenAt: g.takenAt });
    const id = this.focusImageId;
    const got: Promise<Pic[]> = id
      ? api.zoomGrids(this.projectId).then(r => {
          const g = r.grids.find((x: any) => x.wide.imageId === id || x.zooms.some((z: any) => z.imageId === id));
          return g ? [gridPic(g)] : api.bladePhotos(this.projectId, 0, id).then(p => p.photos.map((x: any) => ({ key: x.imageId, ...x })));
        })
      : this.mode === 'grids'
      ? api.zoomGrids(this.projectId).then(r => r.grids.map(gridPic))
      : api.bladePhotos(this.projectId, 0).then(r => { this.total = r.total; return r.photos.map((p: any) => ({ key: p.imageId, ...p })); });
    got.then(list => {
      if (n !== this.ask) { return; }
      this.loading = false;
      this.pics = list;
      this.cur = list.find(p => p.key === (keep || this.cur?.key)) || list[0] || null;
    }).catch(e => { if (n === this.ask) { this.loading = false; this.error = e?.message || 'Could not read the photos'; } });
  }

  more(): void {
    if (!this.projectId) { return; }
    this.backend.platformApi.models.bladePhotos(this.projectId, this.pics.length)
      .then(r => { this.total = r.total; this.pics = [...this.pics, ...r.photos.map((p: any) => ({ key: p.imageId, ...p }))]; }).catch(() => null);
  }

  pick(p: Pic): void { this.cur = p; this.editing = null; }

  // ---------- where it looks (D3)
  startPlace(): void {
    const p = this.cur?.place;
    this.editing = p ? { blade: p.part === 'tower' ? 'tower' : p.blade, bladeSide: p.bladeSide || '', facing: p.facing ?? null, marks: p.marks.map((m: any) => ({ ...m })) }
      : { blade: '', bladeSide: '', facing: null, marks: [] };
  }

  get canSave(): boolean {
    const e = this.editing;
    return !!e && !!e.blade && e.marks.length === 2 && e.marks.every(m => m.d !== null && m.d !== undefined && String(m.d) !== '' && Number(m.d) >= 0);
  }

  private at(ev: MouseEvent): [number, number] | null {
    const el = this.picRef?.nativeElement;
    if (!el) { return null; }
    const r = el.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))];
  }

  picClick(ev: MouseEvent): void {
    if (!this.editing || this.editing.marks.length >= 2) { return; }
    const p = this.at(ev);
    if (p) { this.editing.marks.push({ x: Math.round(p[0] * 10000) / 10000, y: Math.round(p[1] * 10000) / 10000, d: null }); }
  }
  markDown(ev: PointerEvent, i: number): void { ev.stopPropagation(); this.dragging = i; (ev.target as Element).setPointerCapture?.(ev.pointerId); }
  markMove(ev: PointerEvent): void {
    if (this.dragging < 0 || !this.editing) { return; }
    const p = this.at(ev);
    if (p) { this.editing.marks[this.dragging] = { ...this.editing.marks[this.dragging], x: Math.round(p[0] * 10000) / 10000, y: Math.round(p[1] * 10000) / 10000 }; }
  }
  markUp(): void { this.dragging = -1; }

  savePlace(): void {
    const e = this.editing, p = this.cur;
    if (!e || !p || !this.canSave) { return; }
    this.saving = true;
    const marks = e.marks.map(m => ({ x: m.x, y: m.y, d: Number(m.d) }));
    const tower = e.blade === 'tower';
    const body: any = tower ? { part: 'tower', facing: e.facing === null || e.facing === undefined || String(e.facing) === '' ? null : Number(e.facing), marks }
      : { blade: e.blade, bladeSide: e.bladeSide || null, marks };
    this.backend.platformApi.models.setBladePlace(p.imageId, body)
      .then(r => {
        this.saving = false; this.editing = null;
        const on = tower ? 'the tower' : `blade ${body.blade}`;
        this.toastr.success(r.written ? `${r.written} finding${r.written === 1 ? '' : 's'} placed on ${on}` : `Saved: findings marked on it will be placed on ${on}`, 'Where it looks');
        this.load(p.key);
      })
      .catch(err => { this.saving = false; this.toastr.error(err?.message || 'Could not save it', 'Where it looks'); });
  }

  clearPlace(): void {
    const p = this.cur;
    if (!p) { return; }
    this.backend.platformApi.models.setBladePlace(p.imageId, { clear: true })
      .then(() => { this.toastr.success('Cleared: its findings keep only the places given otherwise', 'Where it looks'); this.load(p.key); })
      .catch(err => this.toastr.error(err?.message || 'Could not clear it', 'Where it looks'));
  }

  openReview(evidenceId: string | null, findingId: string | null): void {
    if (!this.projectId || !evidenceId) { return; }
    if (this.focusImageId) { this.openItem.emit({ evidenceId, findingId }); return; }       // in Review: Review opens it
    this.router.navigate(['/dashboard/projects', this.projectId, 'review'], { queryParams: { item: evidenceId, ...(findingId ? { finding: findingId } : {}) } });
  }

  // ---------- drawing
  private sx(p: number[]): number[] { const w = this.cur?.w || 1, h = this.cur?.h || 1; return p.map((v, i) => i % 2 ? v * h : v * w); }
  pts(p: number[]): string { const s = this.sx(p); const o = []; for (let i = 0; i + 1 < s.length; i += 2) { o.push(`${s[i].toFixed(1)},${s[i + 1].toFixed(1)}`); } return o.join(' '); }
  quadPoints(q: number[]): string { return this.pts(q); }
  mid(p: number[]): [number, number] {
    const s = this.sx(p); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i + 1 < s.length; i += 2) { x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]); }
    return [(x0 + x1) / 2, (y0 + y1) / 2];
  }
  quadMid(q: number[]): [number, number] { return this.mid(q); }
  sev(s: number | null): string { return SEV[s as number] || '#7A7F8C'; }
  partText(p: string): string { return ['A', 'B', 'C'].includes(p) ? `Blade ${p} (model)` : `${p} (model)`; }
  placeText(p: any): string {
    if (p.part === 'tower') {
      return `Tower${p.facing !== null && p.facing !== undefined ? `, facing ${Math.round(p.facing)}°` : ''}: ${p.marks[0].d} to ${p.marks[1].d} m up (said by a person)`;
    }
    return `Blade ${p.blade}${p.bladeSide ? ', ' + String(p.bladeSide).toLowerCase() : ''}: ${p.marks[0].d} to ${p.marks[1].d} m from the root (said by a person)`;
  }
}
