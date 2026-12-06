import { AfterViewInit, Component, ElementRef, EventEmitter, Input, NgZone, OnChanges, OnDestroy, Output, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { ImagePlacement, ModuleIndex, moduleCorners, PlantLayoutFile, rowCorners, stationColour } from '../models/plant-layout';

/** An image drawn on the plan where it was placed (img: its loaded picture at any size). */
/** A tag placed by hand on the plan (layout metres, as the modules): a point, or an area (its lower left corner and size). */
export interface PlanPin { id: string; x: number; y: number; label: string; colour: string; area?: { x: number, y: number, w: number, h: number } | null; }
export interface PlanBackdrop { pose: ImagePlacement; img: HTMLImageElement; }
/**
 * A part of the plant drawn as one box (the plant map's trend roll-ups: a PDT, BJ or string): around its modules, filled
 * in a colour (or only outlined while its modules show their own), named, with a badge ("5↑ !") and a red outline when
 * alert (something in it past its limit). A click on a filled box reports it (groupPicked).
 */
export interface PlanGroup { key: string; label: string; indices: number[]; fill: string | null; badge: string; alert: boolean; tip: string; }

/**
 * A PV plant layout drawn on a canvas (models/plant-layout.ts): every module coloured by station (rows when zoomed
 * out too far to see modules), row numbers and module numbers as they fit, image footprints, control points.
 * Drag to pan, wheel or the buttons to zoom; hovering a module names it; a click reports the point (for control
 * points) and the module under it. In select mode a dragged box (or a click) selects modules (selectedModules).
 * The plant map (plant-map.component.ts) adds placed images under the modules (backdrop) and colours modules by their
 * findings (marks), shown as markers when zoomed out too far to see modules.
 */
@Component({
    selector: 'app-plant-plan',
    template: `
    <div class="pp" #box>
      <canvas #cv [class.pick]="picking || selecting || placing" (mousedown)="down($event)" (mousemove)="move($event)" (mouseleave)="hover = null; groupHover = null; draw()"
      (wheel)="wheel($event)" (click)="click($event)" role="img" [attr.aria-label]="ariaLabel"></canvas>
      <div class="tools">
        <button type="button" (click)="zoom(1.5)" aria-label="Zoom in" title="Zoom in"><mat-icon>add</mat-icon></button>
        <button type="button" (click)="zoom(1 / 1.5)" aria-label="Zoom out" title="Zoom out"><mat-icon>remove</mat-icon></button>
        <button type="button" (click)="fit(); draw()" aria-label="Fit the plant" title="Fit the plant"><mat-icon>fit_screen</mat-icon></button>
      </div>
      @if (file?.stations?.length > 1 || file?.footprints?.length) {
        <div class="legend">
          @for (s of file.stations; track s; let i = $index) {
            <span class="lg"><i [style.background]="colour(i)"></i>{{ s.name || 'Modules' }}</span>
          }
          @if (showFootprints && file.footprints?.length) {
            <span class="lg"><i class="fp"></i>Image footprints ({{ file.footprints.length }})</span>
          }
        </div>
      }
      @if (hover) {
        <div class="tip" [style.left.px]="hover.sx + 14" [style.top.px]="hover.sy + 10">
          <b>{{ hover.id }}</b><br>{{ hover.station }} row {{ hover.row }} · module {{ hover.index }}@if (hover.string) {
          <br>string {{ hover.string }}
          }
        </div>
      }
      @if (groupHover) {
        <div class="tip pre" [style.left.px]="groupHover.sx + 14" [style.top.px]="groupHover.sy + 10">{{ groupHover.tip }}</div>
      }
      @if (band) {
        <div class="band" [style.left.px]="band.x" [style.top.px]="band.y" [style.width.px]="band.w" [style.height.px]="band.h"></div>
      }
    </div>`,
    styles: [`
    .pp { position: relative; width: 100%; height: 100%; min-height: 320px; background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; }
    canvas { display: block; width: 100%; height: 100%; cursor: grab; } canvas.pick { cursor: crosshair; }
    .tools { position: absolute; top: 8px; right: 8px; display: flex; flex-direction: column; gap: 4px; }
    .tools button { width: 32px; height: 32px; border: 1px solid var(--dd-line); border-radius: 6px; background: var(--dd-surface); cursor: pointer; display: flex; align-items: center; justify-content: center; color: var(--dd-ink-2); }
    .tools mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .legend { position: absolute; left: 8px; bottom: 8px; display: flex; flex-wrap: wrap; gap: 4px 10px; background: rgba(255,255,255,0.92); padding: 4px 8px; border-radius: 6px; font-size: 0.74rem; color: var(--dd-ink); max-width: calc(100% - 60px); }
    .lg { display: inline-flex; align-items: center; gap: 4px; } .lg i { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
    .lg i.fp { background: none; border: 2px solid #d03b3b; }
    .band { position: absolute; border: 1.5px dashed #111; background: color-mix(in srgb, var(--dd-primary) 8%, transparent); pointer-events: none; z-index: 1; }
    .tip { position: absolute; pointer-events: none; background: #222; color: #fff; font-size: 0.74rem; padding: 4px 8px; border-radius: 4px; white-space: nowrap; z-index: 2; }
    .tip.pre { white-space: pre-line; max-width: 280px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class PlantPlanComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() file: PlantLayoutFile;
  @Input() showFootprints = true;
  @Input() picking = false;
  @Input() points: { x: number, y: number, label: string }[] = [];
  @Input() selected = -1;
  @Input() selecting = false;                 // select mode: drag a box (or click) to select modules
  @Input() selection: number[] = [];          // modules shown as selected
  @Input() selectionStyle: 'fill' | 'outline' = 'fill';   // outline: their colours (marks) stay visible, e.g. a tag's modules
  @Input() pins: PlanPin[] = [];               // tags placed by hand: a click on one reports it (pinPicked)
  @Input() selectedPin: string = null;
  @Input() placing: 'point' | 'area' | null = null;   // placing a tag: a click places a point, a drag marks an area
  @Output() placed = new EventEmitter<{ x: number, y: number, area?: { x: number, y: number, w: number, h: number } }>();
  @Output() pinPicked = new EventEmitter<string>();
  @Input() backdrop: PlanBackdrop[] = [];       // images under the modules
  @Input() marks: Map<number, string> = null;   // module index → colour (e.g. its worst finding)
  @Input() quiet = false;                       // modules without a mark in a neutral colour (only the marks stand out)
  @Input() groups: PlanGroup[] = [];            // parts of the plant as boxes (trend roll-ups)
  @Input() rings: Set<number> = null;           // modules ringed (recurring faults)
  @Input() alerts: Set<number> = null;          // modules outlined in red (past their limit)
  @Output() groupPicked = new EventEmitter<string>();
  /** The backdrop being moved by hand: dragging moves it (backdropMoved, metres) instead of the view; turn in degrees
   *  clockwise about its centre. */
  @Input() moving = false;
  @Input() backdropShift: { dx: number, dy: number, turn: number } = null;
  @Output() backdropMoved = new EventEmitter<{ dx: number, dy: number }>();
  @Output() selectedModules = new EventEmitter<number[]>();
  @Output() picked = new EventEmitter<{ x: number, y: number, module: number }>();
  @ViewChild('cv') cv: ElementRef<HTMLCanvasElement>;
  @ViewChild('box') box: ElementRef<HTMLDivElement>;

  hover: { sx: number, sy: number, id: string, station: string, row: number, index: number, string?: string } = null;
  /** The filled group under the pointer (its tip). */
  groupHover: { sx: number, sy: number, tip: string } = null;
  private boxesKey: PlanGroup[] = null;
  private boxes: { g: PlanGroup, x0: number, y0: number, x1: number, y1: number }[] = [];

  /** Each group's box in layout metres (its modules' extent, a module's width around). */
  private groupBoxes() {
    if (this.boxesKey === this.groups) { return this.boxes; }
    const f = this.file, pad = f ? f.moduleSize[0] * 0.9 : 0;
    this.boxes = (this.groups || []).map(g => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const i of g.indices) { const m = f?.modules[i]; if (m) { x0 = Math.min(x0, m[3]); x1 = Math.max(x1, m[3]); y0 = Math.min(y0, m[4]); y1 = Math.max(y1, m[4]); } }
      return { g, x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
    }).filter(b => isFinite(b.x0));
    this.boxesKey = this.groups;
    return this.boxes;
  }
  /** The group under a point: filled ones always; outlined ones (their modules shown) only away from a module. */
  private groupAt(x: number, y: number, onModule = false) {
    const inside = (b: { x0: number, y0: number, x1: number, y1: number }) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
    return this.groupBoxes().find(b => b.g.fill && inside(b)) || (onModule ? null : this.groupBoxes().find(b => !b.g.fill && inside(b))) || null;
  }
  band: { x: number, y: number, w: number, h: number, x0: number, y0: number } = null;   // the box being dragged
  private index: ModuleIndex;
  private k = 1; private vx = 0; private vy = 0;       // pixels per metre, the view's centre in metres
  private fitK = 1;
  private cellsKey: PlanBackdrop[] = null;
  private cells: number[][][] = null;

  /** Each backdrop image's part of the plant (layout metres): its footprint, less what is nearer another image's centre. */
  private cellsOf(backdrop: PlanBackdrop[]): number[][][] {
    if (this.cellsKey === this.backdrop && this.cells?.length === backdrop.length) { return this.cells; }
    const foot = (p: ImagePlacement) => {
      const t = p.heading * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
      return [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, b]) => {
        const r = a * p.w / 2 * p.gsd, u = b * p.h / 2 * p.gsd;
        return [p.x + r * c + u * s, p.y - r * s + u * c];
      });
    };
    // keep the side of the line halfway between two centres that is nearer this centre (Sutherland-Hodgman)
    const clip = (poly: number[][], cx: number, cy: number, ox: number, oy: number) => {
      const nx = ox - cx, ny = oy - cy, mx = (cx + ox) / 2, my = (cy + oy) / 2;
      const side = (q: number[]) => (q[0] - mx) * nx + (q[1] - my) * ny;          // <= 0: nearer this centre
      const out: number[][] = [];
      poly.forEach((a, k) => {
        const b = poly[(k + 1) % poly.length], sa = side(a), sb = side(b);
        if (sa <= 0) { out.push(a); }
        if ((sa <= 0) !== (sb <= 0)) { const f = sa / (sa - sb); out.push([a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])]); }
      });
      return out;
    };
    this.cells = backdrop.map(bi => {
      const p = bi.pose, reach = Math.hypot(p.w, p.h) * p.gsd;
      let poly = foot(p);
      for (const bj of backdrop) {
        const o = bj.pose;
        if (bj === bi || Math.hypot(o.x - p.x, o.y - p.y) > reach) { continue; }
        poly = clip(poly, p.x, p.y, o.x, o.y);
        if (poly.length < 3) { break; }
      }
      return poly;
    });
    this.cellsKey = this.backdrop;
    return this.cells;
  }                                     // pixels per metre when the plant fits
  private w = 0; private h = 0; private dpr = 1;
  private dragging: { x: number, y: number, vx: number, vy: number, moved: boolean } = null;
  private observer: any;
  private upHandler = () => {
    if (this.band) { this.zone.run(() => this.finishBox()); }
    if (this.dragging) { setTimeout(() => this.dragging = null); }
  };

  constructor(private zone: NgZone) { }

  get ariaLabel(): string {
    return this.file ? `Plant layout: ${this.file.modules.length} modules in ${this.file.rows.length} rows` : 'Plant layout';
  }

  colour(i: number): string { return stationColour(i); }

  ngAfterViewInit(): void {
    const RO = (window as any).ResizeObserver;
    if (RO) { this.observer = new RO(() => this.zone.run(() => this.resize())); this.observer.observe(this.box.nativeElement); }
    window.addEventListener('mouseup', this.upHandler);
    this.resize(true);
  }

  ngOnChanges(ch: any): void {
    if (ch.moving && this.cv) { this.cv.nativeElement.style.cursor = this.moving ? 'move' : ''; }
    if (ch.file && this.file) { this.index = new ModuleIndex(this.file); if (this.w) { this.fit(); } }
    if (this.w) { this.draw(); }
  }

  ngOnDestroy(): void { this.observer?.disconnect(); window.removeEventListener('mouseup', this.upHandler); }

  private resize(first = false): void {
    const el = this.box.nativeElement, c = this.cv.nativeElement;
    this.dpr = window.devicePixelRatio || 1;
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) { return; }
    const was = this.w;
    this.w = w; this.h = h;
    c.width = Math.round(w * this.dpr); c.height = Math.round(h * this.dpr);
    if (first || !was) { this.fit(); }
    this.draw();
  }

  fit(): void {
    if (!this.file?.modules.length || !this.w) { return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const m of this.file.modules) { x0 = Math.min(x0, m[3]); x1 = Math.max(x1, m[3]); y0 = Math.min(y0, m[4]); y1 = Math.max(y1, m[4]); }
    const pad = this.file.moduleSize[0] * 2;
    this.vx = (x0 + x1) / 2; this.vy = (y0 + y1) / 2;
    this.k = this.fitK = Math.min(this.w / (x1 - x0 + 2 * pad), this.h / (y1 - y0 + 2 * pad));
  }

  zoom(f: number, sx = this.w / 2, sy = this.h / 2): void {
    const [mx, my] = this.toWorld(sx, sy);
    this.k = Math.max(this.fitK * 0.5, Math.min(this.k * f, Math.max(this.fitK * 10, 400)));   // half the fitted plant to module detail
    this.vx = mx - (sx - this.w / 2) / this.k;
    this.vy = my + (sy - this.h / 2) / this.k;
    this.draw();
  }

  /** Bring some modules into view (e.g. a tag's): fitted to them, no closer than a few modules across. */
  fitTo(indices: number[]): void {
    const f = this.file;
    if (!f || !this.w || !indices?.length) { return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of indices) { const m = f.modules[i]; if (m) { x0 = Math.min(x0, m[3]); x1 = Math.max(x1, m[3]); y0 = Math.min(y0, m[4]); y1 = Math.max(y1, m[4]); } }
    if (!isFinite(x0)) { return; }
    const pad = f.moduleSize[0] * 3;
    this.vx = (x0 + x1) / 2; this.vy = (y0 + y1) / 2;
    this.k = Math.max(this.fitK, Math.min(this.w / (x1 - x0 + 2 * pad), this.h / (y1 - y0 + 2 * pad), Math.max(this.fitK * 10, 400)));
    this.draw();
  }

  /** Show a module close up (picked from a list). */
  focus(i: number): void {
    const m = this.file?.modules[i];
    if (!m) { return; }
    this.selected = i;
    this.k = Math.max(this.k, Math.min(Math.max(this.fitK * 10, 400), 60 / this.file.moduleSize[1]));
    this.vx = m[3]; this.vy = m[4];
    this.draw();
  }

  private toWorld(sx: number, sy: number): [number, number] { return [this.vx + (sx - this.w / 2) / this.k, this.vy - (sy - this.h / 2) / this.k]; }
  private sx(x: number): number { return (x - this.vx) * this.k + this.w / 2; }
  private sy(y: number): number { return this.h / 2 - (y - this.vy) * this.k; }

  wheel(e: WheelEvent): void {
    e.preventDefault();
    const r = this.cv.nativeElement.getBoundingClientRect();
    this.zoom(e.deltaY < 0 ? 1.25 : 0.8, e.clientX - r.left, e.clientY - r.top);
  }

  down(e: MouseEvent): void {
    if (this.selecting || this.placing === 'area') {
      const r = this.cv.nativeElement.getBoundingClientRect();
      this.band = { x: e.clientX - r.left, y: e.clientY - r.top, w: 0, h: 0, x0: e.clientX - r.left, y0: e.clientY - r.top };
      return;
    }
    this.dragging = { x: e.clientX, y: e.clientY, vx: this.vx, vy: this.vy, moved: false };
    this.dragFrom = { x: e.clientX, y: e.clientY };
  }
  private dragFrom: { x: number, y: number } = null;

  /** The modules whose centres are in the dragged box. */
  private finishBox(): void {
    const b = this.band;
    this.band = null;
    if (!b || b.w < 4 || b.h < 4) { return; }
    const [x0, y1] = this.toWorld(b.x, b.y), [x1, y0] = this.toWorld(b.x + b.w, b.y + b.h);
    if (this.placing === 'area') {
      this.boxed = true;
      this.placed.emit({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, area: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
      return;
    }
    const inside = this.file.modules.map((m, i) => (m[3] >= x0 && m[3] <= x1 && m[4] >= y0 && m[4] <= y1) ? i : -1).filter(i => i >= 0);
    this.boxed = true;
    this.selectedModules.emit(inside);
    this.draw();
  }
  private boxed = false;

  move(e: MouseEvent): void {
    const r = this.cv.nativeElement.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (this.band) {
      if (!(e.buttons & 1)) { this.finishBox(); return; }
      this.band = { ...this.band, x: Math.min(sx, this.band.x0), y: Math.min(sy, this.band.y0), w: Math.abs(sx - this.band.x0), h: Math.abs(sy - this.band.y0) };
      return;
    }
    if (this.dragging && (e.buttons & 1) && this.moving) {
      // moving the images, not the view: report the step in metres
      const dx = e.clientX - this.dragFrom.x, dy = e.clientY - this.dragFrom.y;
      this.dragFrom = { x: e.clientX, y: e.clientY };
      this.dragging.moved = true;
      this.backdropMoved.emit({ dx: dx / this.k, dy: -dy / this.k });
      return;
    }
    if (this.dragging && (e.buttons & 1)) {
      const dx = e.clientX - this.dragging.x, dy = e.clientY - this.dragging.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) { this.dragging.moved = true; }
      this.vx = this.dragging.vx - dx / this.k; this.vy = this.dragging.vy + dy / this.k;
      this.hover = null;
      this.draw();
      return;
    }
    // a filled group under the pointer: its tip (the modules inside aren't shown one by one)
    const [wx, wy] = this.toWorld(sx, sy);
    const grp = this.groupAt(wx, wy, !!this.index && this.index.at(wx, wy) >= 0);
    if (grp) { this.hover = null; this.groupHover = { sx, sy, tip: grp.g.tip }; this.cv.nativeElement.style.cursor = 'pointer'; this.draw(); return; }
    if (this.groupHover) { this.groupHover = null; this.cv.nativeElement.style.cursor = ''; }
    const i = this.index ? this.index.at(...this.toWorld(sx, sy)) : -1;
    if (i < 0) { if (this.hover) { this.hover = null; this.draw(); } return; }
    const m = this.file.modules[i], row = this.file.rows[m[1]] || [];
    this.hover = { sx, sy, id: m[0], station: this.file.stations?.[row[1]]?.name || '', row: row[2], index: m[2],
                   string: m[5] != null && m[5] >= 0 ? this.file.strings?.[m[5]] : null };
    this.draw(i);
  }

  click(e: MouseEvent): void {
    if (this.boxed) { this.boxed = false; return; }
    if (this.dragging?.moved) { return; }
    const r = this.cv.nativeElement.getBoundingClientRect();
    const [x, y] = this.toWorld(e.clientX - r.left, e.clientY - r.top);
    if (this.placing) { if (this.placing === 'point') { this.placed.emit({ x, y }); } return; }
    // a hand-placed tag under the pointer (its marker, or inside its area) before the module under it
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const pin = (this.pins || []).find(p => Math.hypot(this.sx(p.x) - sx, this.sy(p.y) - sy) <= 9)
      || (this.pins || []).find(p => p.area && x >= p.area.x && x <= p.area.x + p.area.w && y >= p.area.y && y <= p.area.y + p.area.h
                                    && !(this.index && this.index.at(x, y) >= 0));
    if (pin) { this.pinPicked.emit(pin.id); return; }
    // a group: a filled one (its modules not shown one by one), or an outlined one clicked away from its modules
    const module = this.index ? this.index.at(x, y) : -1;
    const grp = this.groupAt(x, y, module >= 0);
    if (grp) { this.groupPicked.emit(grp.g.key); return; }
    this.picked.emit({ x, y, module });
    if (this.selecting) { this.selectedModules.emit(module >= 0 ? [module] : []); }
  }

  draw(hovered = -1): void {
    const c = this.cv?.nativeElement;
    if (!c || !this.w) { return; }
    const g = c.getContext('2d');
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // the viewer's ground (light or dark with the app)
    g.fillStyle = getComputedStyle(this.box.nativeElement).getPropertyValue('--dd-viewer').trim() || '#fff';
    g.fillRect(0, 0, this.w, this.h);
    const f = this.file;
    if (!f?.modules?.length) { return; }
    const short = f.moduleSize[1] * this.k;
    const visible = (x: number, y: number, pad: number) => { const px = this.sx(x), py = this.sy(y); return px > -pad && px < this.w + pad && py > -pad && py < this.h + pad; };
    const backdrop = (this.backdrop || []).filter(b => b.img?.naturalWidth);
    const mv = this.backdropShift && (this.backdropShift.dx || this.backdropShift.dy || this.backdropShift.turn) ? this.backdropShift : null;
    let mcx = 0, mcy = 0;
    if (mv) { backdrop.forEach(b => { mcx += b.pose.x / backdrop.length; mcy += b.pose.y / backdrop.length; }); }
    const movedPose = (p: ImagePlacement): ImagePlacement => {
      if (!mv) { return p; }
      const t = mv.turn * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), dx = p.x - mcx, dy = p.y - mcy;
      return { ...p, x: mcx + dx * c + dy * s + mv.dx, y: mcy - dx * s + dy * c + mv.dy, heading: p.heading + mv.turn };
    };
    // each image shows only where it is the nearest to the ground (its centre nearest), as an orthomosaic's seamlines:
    // the plant is seen through the middle of the images, not their bent and leaning edges (not while moving them)
    const cells = mv || this.moving ? null : this.cellsOf(backdrop);
    backdrop.forEach((b, i) => {
      // the image's pixels (u, v at its loaded size) to the screen: an affine map (models/plant-layout.ts layoutToImage)
      const p = movedPose(b.pose), q = b.img.naturalWidth / p.w, t = p.heading * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
      const a = this.k * p.gsd / q, d = this.dpr;
      const x0 = p.x - p.w / 2 * p.gsd * c + p.h / 2 * p.gsd * s, y0 = p.y + p.w / 2 * p.gsd * s + p.h / 2 * p.gsd * c;   // top left corner
      if (!visible(p.x, p.y, Math.hypot(p.w, p.h) * p.gsd * this.k)) { return; }
      const cell = cells?.[i];
      if (cells && (!cell || cell.length < 3)) { return; }
      g.save();
      if (cell) {
        g.setTransform(d, 0, 0, d, 0, 0);
        g.beginPath();
        cell.forEach(([x, y], j) => j ? g.lineTo(this.sx(x), this.sy(y)) : g.moveTo(this.sx(x), this.sy(y)));
        g.closePath(); g.clip();
      }
      g.setTransform(d * a * c, d * a * s, -d * a * s, d * a * c, d * this.sx(x0), d * this.sy(y0));
      g.drawImage(b.img, 0, 0);
      g.restore();
    });
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.moving) {                                   // the images' outlines while they are moved
      g.strokeStyle = '#4456f9'; g.lineWidth = 1.5;
      for (const b of backdrop) {
        const p = movedPose(b.pose), t = p.heading * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
        g.beginPath();
        [[-1, 1], [1, 1], [1, -1], [-1, -1]].forEach(([a, d], i) => {
          const r = a * p.w / 2 * p.gsd, u = d * p.h / 2 * p.gsd;
          const x = p.x + r * c + u * s, y = p.y - r * s + u * c;
          if (i) { g.lineTo(this.sx(x), this.sy(y)); } else { g.moveTo(this.sx(x), this.sy(y)); }
        });
        g.closePath(); g.stroke();
      }
    }
    const fade = backdrop.length ? (this.moving ? 0.6 : 0.35) : 0.85;          // modules over images: see the images through them
    const css = getComputedStyle(this.box.nativeElement);
    const base = (i: number) => this.quiet ? css.getPropertyValue('--dd-line-strong').trim() || '#c9ccd3' : stationColour(i);

    if (short < 1.5) {
      // too small to see modules: rows
      const byStation = new Map<number, Path2D>();
      for (const r of f.rows || []) {
        const p = byStation.get(r[1]) || byStation.set(r[1], new Path2D()).get(r[1]);
        const cs = rowCorners(f, r);
        p.moveTo(this.sx(cs[0][0]), this.sy(cs[0][1]));
        for (let i = 1; i < 4; i++) { p.lineTo(this.sx(cs[i][0]), this.sy(cs[i][1])); }
        p.closePath();
      }
      byStation.forEach((p, i) => { g.fillStyle = base(i); g.globalAlpha = backdrop.length ? 0.35 : 1; g.fill(p); g.globalAlpha = 1; });
    } else {
      const pad = f.moduleSize[0] * this.k;
      const byStation = new Map<number, Path2D>();
      f.modules.forEach(m => {
        if (!visible(m[3], m[4], pad)) { return; }
        const st = f.rows[m[1]]?.[1] || 0;
        const p = byStation.get(st) || byStation.set(st, new Path2D()).get(st);
        const cs = moduleCorners(f, m[3], m[4]);
        p.moveTo(this.sx(cs[0][0]), this.sy(cs[0][1]));
        for (let i = 1; i < 4; i++) { p.lineTo(this.sx(cs[i][0]), this.sy(cs[i][1])); }
        p.closePath();
      });
      byStation.forEach((p, i) => {
        g.fillStyle = base(i);
        g.globalAlpha = fade; g.fill(p); g.globalAlpha = 1;
        if (short > 5) { g.strokeStyle = '#ffffff'; g.lineWidth = 1; g.stroke(p); }
      });
      // module numbers once they fit, row numbers at each row's first module
      g.font = '10px Barlow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (short > 14) {
        g.fillStyle = this.quiet ? css.getPropertyValue('--dd-ink-2').trim() || '#555' : '#fff';
        f.modules.forEach(m => { if (visible(m[3], m[4], 0)) { g.fillText(String(m[2]), this.sx(m[3]), this.sy(m[4])); } });
      }
      if (short > 3) {
        g.fillStyle = '#222'; g.font = '600 11px Barlow, sans-serif';
        const seen = new Set<number>();
        f.modules.forEach(m => {
          if (m[2] !== 1 || seen.has(m[1]) || !visible(m[3], m[4], 0)) { return; }
          seen.add(m[1]);
          const row = f.rows[m[1]];
          if (!row) { return; }
          g.fillText(short > 14 ? row[0] : `T${row[2]}`, this.sx(m[3]), this.sy(m[4]) - Math.max(12, short));
        });
      }
    }
    if (this.marks?.size) {
      // modules with findings: filled in their colour; markers when too small to see (every one stays findable)
      const byColour = new Map<string, number[]>();
      this.marks.forEach((col, i) => (byColour.get(col) || byColour.set(col, []).get(col)).push(i));
      byColour.forEach((list, col) => {
        const p = new Path2D();
        for (const i of list) {
          const m = f.modules[i];
          if (!m || !visible(m[3], m[4], 12)) { continue; }
          if (short >= 3) {
            const cs = moduleCorners(f, m[3], m[4]);
            p.moveTo(this.sx(cs[0][0]), this.sy(cs[0][1]));
            for (let j = 1; j < 4; j++) { p.lineTo(this.sx(cs[j][0]), this.sy(cs[j][1])); }
            p.closePath();
          } else {
            p.moveTo(this.sx(m[3]) + 4, this.sy(m[4]));
            p.arc(this.sx(m[3]), this.sy(m[4]), 4, 0, 2 * Math.PI);
          }
        }
        g.fillStyle = col; g.fill(p);
        g.strokeStyle = '#ffffff'; g.lineWidth = 1.5; g.stroke(p);
      });
    }
    // recurring faults ringed, modules past their limit outlined in red (only where modules show)
    if (short >= 3 && (this.rings?.size || this.alerts?.size)) {
      const css = getComputedStyle(this.box.nativeElement);
      g.lineWidth = 2;
      this.alerts?.forEach(i => {
        const m = f.modules[i];
        if (!m || !visible(m[3], m[4], 12)) { return; }
        const cs = moduleCorners(f, m[3], m[4]);
        g.beginPath(); g.moveTo(this.sx(cs[0][0]), this.sy(cs[0][1]));
        for (let j = 1; j < 4; j++) { g.lineTo(this.sx(cs[j][0]), this.sy(cs[j][1])); }
        g.closePath(); g.strokeStyle = css.getPropertyValue('--dd-critical').trim() || '#b3261e'; g.lineWidth = 2.5; g.stroke();
      });
      this.rings?.forEach(i => {
        const m = f.modules[i];
        if (!m || !visible(m[3], m[4], 12)) { return; }
        const r = Math.max(3, Math.min(short, f.moduleSize[0] * this.k) * 0.28);
        g.beginPath(); g.arc(this.sx(m[3]), this.sy(m[4]), r, 0, 2 * Math.PI);
        g.strokeStyle = '#111'; g.lineWidth = 1.4; g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 0.6; g.stroke();
      });
    }
    // parts of the plant as boxes (trend roll-ups): filled when their modules aren't shown one by one, named, a badge
    if (this.groups?.length) {
      const css = getComputedStyle(this.box.nativeElement);
      const crit = css.getPropertyValue('--dd-critical').trim() || '#b3261e';
      for (const b of this.groupBoxes()) {
        const x0 = this.sx(b.x0), x1 = this.sx(b.x1), y0 = this.sy(b.y1), y1 = this.sy(b.y0);
        if (x1 < -40 || x0 > this.w + 40 || y1 < -40 || y0 > this.h + 40) { continue; }
        const w = x1 - x0, h = y1 - y0;
        if (b.g.fill) { g.globalAlpha = 0.85; g.fillStyle = b.g.fill; g.fillRect(x0, y0, w, h); g.globalAlpha = 1; }
        g.strokeStyle = b.g.alert ? crit : 'rgba(255,255,255,0.95)'; g.lineWidth = b.g.alert ? 3 : 1.5; g.strokeRect(x0, y0, w, h);
        const fs = Math.max(10, Math.min(14, h / 5));
        if (w > 40 && h > 18) {
          g.font = `600 ${fs}px Barlow, sans-serif`; g.textAlign = 'left'; g.textBaseline = 'top';
          g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,0.55)'; g.strokeText(b.g.label, x0 + 5, y0 + 4);
          g.fillStyle = '#fff'; g.fillText(b.g.label, x0 + 5, y0 + 4);
        }
        if (b.g.badge && w > 30) {
          g.font = `600 ${fs - 1}px Barlow, sans-serif`;
          const tw = g.measureText(b.g.badge).width + 12, bh = fs + 6, bx = x1 - tw - 4, by = y0 + 4;
          g.beginPath(); (g as any).roundRect ? (g as any).roundRect(bx, by, tw, bh, bh / 2) : g.rect(bx, by, tw, bh);
          g.fillStyle = b.g.alert ? crit : '#ffffff'; g.fill(); g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1; g.stroke();
          g.fillStyle = b.g.alert ? '#fff' : '#111'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(b.g.badge, bx + tw / 2, by + bh / 2 + 0.5);
        }
      }
    }
    if (this.selection?.length) {
      const p = new Path2D();
      for (const i of this.selection) {
        const m = f.modules[i];
        if (!m || !visible(m[3], m[4], f.moduleSize[0] * this.k)) { continue; }
        const cs = moduleCorners(f, m[3], m[4]);
        p.moveTo(this.sx(cs[0][0]), this.sy(cs[0][1]));
        for (let i2 = 1; i2 < 4; i2++) { p.lineTo(this.sx(cs[i2][0]), this.sy(cs[i2][1])); }
        p.closePath();
      }
      if (this.selectionStyle === 'outline') {
        // dark, not a station's colour: the modules' own colours (their condition) stay readable inside
        g.fillStyle = 'rgba(0, 0, 0, 0.06)'; g.fill(p);
        g.strokeStyle = '#1a1a1a'; g.lineWidth = short > 3 ? 2.5 : 1.2; g.stroke(p);
      } else {
        g.fillStyle = 'rgba(17, 17, 17, 0.55)'; g.fill(p);
        if (short > 3) { g.strokeStyle = '#ffeb3b'; g.lineWidth = 1.5; g.stroke(p); }
      }
    }
    const sel = hovered >= 0 ? hovered : this.selected;
    if (sel >= 0 && f.modules[sel]) {
      const m = f.modules[sel], cs = moduleCorners(f, m[3], m[4]);
      g.beginPath(); g.moveTo(this.sx(cs[0][0]), this.sy(cs[0][1]));
      for (let i = 1; i < 4; i++) { g.lineTo(this.sx(cs[i][0]), this.sy(cs[i][1])); }
      g.closePath(); g.strokeStyle = '#111'; g.lineWidth = 2; g.stroke();
    }
    if (this.showFootprints && f.footprints?.length) {
      g.strokeStyle = 'rgba(208,59,59,0.85)'; g.lineWidth = 1.2;
      for (const fp of f.footprints) {
        g.beginPath(); g.moveTo(this.sx(fp.pts[0][0]), this.sy(fp.pts[0][1]));
        for (let i = 1; i < fp.pts.length; i++) { g.lineTo(this.sx(fp.pts[i][0]), this.sy(fp.pts[i][1])); }
        g.closePath(); g.stroke();
      }
    }
    // tags placed by hand: areas outlined in their colour, points as markers with their names
    for (const p of this.pins || []) {
      const on = p.id === this.selectedPin;
      if (p.area) {
        const ax = this.sx(p.area.x), ay = this.sy(p.area.y + p.area.h), aw = p.area.w * this.k, ah = p.area.h * this.k;
        g.fillStyle = p.colour + (on ? '33' : '1a'); g.fillRect(ax, ay, aw, ah);
        g.setLineDash(on ? [] : [6, 4]); g.strokeStyle = p.colour; g.lineWidth = on ? 2.5 : 1.5; g.strokeRect(ax, ay, aw, ah); g.setLineDash([]);
      }
      const px = this.sx(p.x), py = this.sy(p.y);
      if (px < -50 || py < -20 || px > this.w + 50 || py > this.h + 20) { continue; }
      g.fillStyle = p.colour; g.beginPath(); g.arc(px, py, on ? 7 : 5.5, 0, 2 * Math.PI); g.fill();
      g.strokeStyle = on ? '#111' : '#fff'; g.lineWidth = 2; g.stroke();
      g.font = `${on ? 700 : 600} 11px Barlow, sans-serif`; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,0.9)'; g.strokeText(p.label, px + 9, py);
      g.fillStyle = '#111'; g.fillText(p.label, px + 9, py);
    }
    for (const p of this.points || []) {
      const px = this.sx(p.x), py = this.sy(p.y);
      g.fillStyle = '#111'; g.beginPath(); g.arc(px, py, 6, 0, 2 * Math.PI); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
      g.fillStyle = '#fff'; g.font = '600 9px Barlow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(p.label, px, py);
    }
    // scale bar
    const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].find(n => n * this.k >= 60) || 5000;
    g.strokeStyle = '#5f6769'; g.lineWidth = 2; g.beginPath(); g.moveTo(this.w - 20 - nice * this.k, this.h - 16); g.lineTo(this.w - 20, this.h - 16); g.stroke();
    g.fillStyle = '#5f6769'; g.font = '10px Barlow, sans-serif'; g.textAlign = 'right'; g.textBaseline = 'bottom';
    g.fillText(`${nice} m`, this.w - 20, this.h - 20);
  }
}
