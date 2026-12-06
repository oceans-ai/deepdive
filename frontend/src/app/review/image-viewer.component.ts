import { AfterViewInit, Component, ElementRef, EventEmitter, Input, NgZone, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import Konva from 'konva';
import { boundsOf, circleOutline, Geometry, labelAnchor, rectanglePoints } from './geometry';

export type Tool = 'select' | 'rectangle' | 'polygon' | 'circle' | 'line' | 'point' | 'measure' | 'snapshot';

/** Space left around a fitted image (screen pixels). */
const FIT_MARGIN = 12;

/** Where a viewer is looking, independent of the image's size: zoom relative to fitting it, and the image point at
 *  the centre of the view as a fraction of its width and height (to show two images the same way). */
export interface RelativeView { zoom: number; cx: number; cy: number; }

/** A plant layout drawn over the image: module outlines in image pixels (x0, y0, x1, y1, ...) with their IDs. */
export interface PlanOverlay { modules: { id: string, pts: number[] }[]; colour?: string; }

/** A finding as the viewer draws it. */
export interface ViewerShape { id: string; geometry: Geometry; colour: string; label: string; dim?: boolean; dashed?: boolean; }

/**
 * The review workspace's image viewer: the image's medium copy (whose pixels findings are stored in) with findings
 * drawn over it. Zoom with the wheel or the buttons (from half the fitted size to ten times it; the fit button or 0 fits it
 * again), pan by dragging the background, draw with the chosen tool, select and move
 * findings. It keeps its own state and reports what people do; the workspace saves it.
 *
 *   rectangle, circle, measure, snapshot   drag
 *   polygon    click the corners; click the first corner, double-click or Enter to close
 *   line       click the points; double-click or Enter to finish
 *   point      click
 *   Escape cancels a shape being drawn.
 */
@Component({
    selector: 'app-image-viewer',
    template: `
    <div class="iv" #host [class.drawing]="tool !== 'select'" (keydown)="key($event)" tabindex="0" aria-label="Image">
      <!-- Konva empties the element it draws in: it gets its own, the controls stay beside it -->
      <div class="iv__stage" #stageEl></div>
      @if (loading) {
        <div class="iv__loading">Loading image…</div>
      }
      @if (error) {
        <div class="iv__error">{{ error }}</div>
      }
      <div class="iv__zoom">
        <button type="button" #zoomInEl (click)="zoomBy(1.25)" aria-label="Zoom in" title="Zoom in"><mat-icon>add</mat-icon></button>
        <button type="button" #zoomOutEl (click)="zoomBy(0.8)" aria-label="Zoom out" title="Zoom out"><mat-icon>remove</mat-icon></button>
        <button type="button" (click)="fit()" aria-label="Fit image to view" title="Fit image to view (0)"><mat-icon>fit_screen</mat-icon></button>
        <button type="button" #zoomPctEl class="pct" (click)="fit()" title="Zoom, relative to the fitted image: click to fit">100 %</button>
      </div>
      @if (hint) {
        <div class="iv__hint">{{ hint }}</div>
      }
      <div class="iv__readout" #readoutEl hidden></div>
    </div>`,
    styles: [`
    :host { display: block; position: relative; width: 100%; height: 100%; }
    .iv { position: absolute; inset: 0; background: #1d2023; outline: none; overflow: hidden; }
    .iv.drawing { cursor: crosshair; }
    .iv__stage { position: absolute; inset: 0; }
    .iv__loading, .iv__error { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); color: #e3e3e3; font-size: 0.9rem; z-index: 2; }
    .iv__zoom { position: absolute; right: 10px; bottom: 10px; display: flex; flex-direction: column; gap: 4px; z-index: 2; }
    .iv__zoom button { width: 32px; height: 32px; border: none; border-radius: 4px; background: rgba(255, 255, 255, 0.92); cursor: pointer; color: var(--dd-ink);
                       display: flex; align-items: center; justify-content: center; padding: 0; }
    .iv__zoom button mat-icon { font-size: 20px; width: 20px; height: 20px; }
    .iv__zoom button[disabled] { color: #b7bcbe; cursor: default; }
    .iv__zoom .pct { height: 22px; font-size: 10px; font-family: var(--dd-font); }
    .iv__readout { position: absolute; z-index: 3; pointer-events: none; background: rgba(0, 0, 0, 0.75); color: #fff; font-size: 0.75rem;
                   padding: 1px 6px; border-radius: 3px; white-space: nowrap; transform: translate(12px, 12px); }
    .iv__hint { position: absolute; left: 50%; top: 10px; transform: translateX(-50%); background: rgba(0, 0, 0, 0.7); color: #fff;
                font-size: 0.8rem; padding: 4px 10px; border-radius: 12px; z-index: 2; pointer-events: none; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ImageViewerComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('host', { static: true }) host: ElementRef<HTMLDivElement>;
  @ViewChild('readoutEl', { static: true }) readoutEl: ElementRef<HTMLDivElement>;
  @ViewChild('stageEl', { static: true }) stageEl: ElementRef<HTMLDivElement>;
  @ViewChild('zoomInEl', { static: true }) zoomInEl: ElementRef<HTMLButtonElement>;
  @ViewChild('zoomOutEl', { static: true }) zoomOutEl: ElementRef<HTMLButtonElement>;
  @ViewChild('zoomPctEl', { static: true }) zoomPctEl: ElementRef<HTMLButtonElement>;
  /** Drawn over the image at its size (e.g. temperatures in a palette); null shows the image itself. */
  @Input() overlay: HTMLCanvasElement | null = null;
  /** Text to show at the pointer for a point of the image (e.g. its temperature), or null for none. */
  @Input() readout: ((x: number, y: number) => string | null) | null = null;
  @Input() src: string;
  /** The full-resolution original of `src` (a photo's medium copy): drawn in its place, at the same size, once the
   *  view zooms in past the medium copy's own detail. Shapes stay in the medium copy's pixels. */
  @Input() detailSrc: string | null = null;
  @Input() shapes: ViewerShape[] = [];
  @Input() selectedId: string = null;
  @Input() tool: Tool = 'select';
  @Input() readOnly = false;
  /** A temporary measurement line to show (cleared when the image changes). */
  @Input() measureLine: number[] = null;
  /** Plant layout modules over the image (IDs shown when a module is big enough on screen); null for none. */
  @Input() plan: PlanOverlay | null = null;
  /** The plan can be dragged to line it up with the image (planMoved reports the move in image pixels). */
  @Input() planMoving = false;
  /** Turn the image on screen by this many degrees (clockwise): Review's "Align to the plan". Its findings, outlines and
   *  the plant layout turn with it; labels stay upright; what is drawn is stored in the image's own pixels. */
  @Input() rotation = 0;
  @Output() planMoved = new EventEmitter<{ dx: number, dy: number }>();
  @Output() drawn = new EventEmitter<Geometry>();
  @Output() measured = new EventEmitter<number[]>();
  @Output() snapshot = new EventEmitter<{ x: number, y: number, w: number, h: number }>();
  @Output() select = new EventEmitter<string | null>();
  @Output() moved = new EventEmitter<{ id: string, dx: number, dy: number }>();
  /** The image's natural size (the medium copy), once loaded. */
  @Output() loaded = new EventEmitter<{ width: number, height: number }>();
  /** The view after the person zooms or pans (not after showView), outside Angular's zone. */
  @Output() viewChange = new EventEmitter<RelativeView>();

  loading = false;
  error = '';
  hint = '';
  private stage: Konva.Stage;   // four layers (image, plant layout, findings, shape being drawn) with the same transform
  private imageNode: Konva.Image;
  private overlayNode: Konva.Image;
  private planLayer: Konva.Layer;
  private shapeLayer: Konva.Layer;
  private draftLayer: Konva.Layer;
  private draft: { tool: Tool, points: number[], node?: Konva.Shape } = null;
  private resize: any;   // ResizeObserver (not in this TypeScript's DOM types)
  private natural = { width: 0, height: 0 };
  /** The original's state for the image shown: not yet asked for, on its way, shown, or not usable. */
  private detail: 'none' | 'loading' | 'shown' | 'failed' = 'none';

  constructor(private zone: NgZone) { }

  ngAfterViewInit(): void {
    const el = this.host.nativeElement;
    this.zone.runOutsideAngular(() => {
      this.stage = new Konva.Stage({ container: this.stageEl.nativeElement as any, width: el.clientWidth || 800, height: el.clientHeight || 600 });
      const base = new Konva.Layer();
      this.planLayer = new Konva.Layer({ listening: false });
      this.shapeLayer = new Konva.Layer();
      this.draftLayer = new Konva.Layer();
      this.imageNode = new Konva.Image({ image: null, x: 0, y: 0 });
      this.overlayNode = new Konva.Image({ image: null, x: 0, y: 0, listening: false, visible: false });
      base.add(this.imageNode); base.add(this.overlayNode);
      this.stage.add(base); this.stage.add(this.planLayer); this.stage.add(this.shapeLayer); this.stage.add(this.draftLayer);
      this.stage.on('wheel', e => this.wheel(e));
      this.stage.on('mousedown touchstart', e => this.down(e));
      this.stage.on('mousemove touchmove', () => { this.move(); this.showReadout(); });
      this.stage.on('mouseleave', () => this.readoutEl.nativeElement.hidden = true);
      this.stage.on('mouseup touchend', () => this.up());
      this.stage.on('dblclick dbltap', () => this.doubleClick());
      this.stage.on('dragmove', () => this.syncLayers());
      // a fitted image stays fitted when the space changes (a bar appears, the window is resized); a zoomed one keeps its view
      this.resize = new (window as any).ResizeObserver(() => this.zone.run(() => {
        const wasFitted = this.isFitted();
        this.stage.size({ width: el.clientWidth, height: el.clientHeight });
        if (wasFitted) { this.fit(); } else { this.stage.batchDraw(); }
      }));
      this.resize.observe(el);
    });
    this.applyTool();
    if (this.src) { this.load(this.src); }
  }

  ngOnChanges(c: SimpleChanges): void {
    if (!this.stage) { return; }
    if (c.src && this.src !== c.src.previousValue) { this.cancelDraft(); this.load(this.src); }
    else if (c.detailSrc && this.detail !== 'shown') { this.detail = 'none'; this.maybeDetail(this.scale); }
    if (c.shapes || c.selectedId || c.measureLine) { this.drawShapes(); }
    if (c.overlay) { this.applyOverlay(); }
    if (c.plan || c.planMoving || c.readOnly) { this.drawPlan(); }
    if (c.tool) { this.cancelDraft(); this.applyTool(); }
    if (c.rotation && (c.rotation.previousValue || 0) !== (this.rotation || 0)) { this.cancelDraft(); this.fit(); }
  }

  ngOnDestroy(): void { this.resize?.disconnect(); this.stage?.destroy(); }

  // ---------- view ----------

  private layers(): Konva.Layer[] { return this.stage.getLayers() as any; }

  private get scale(): number { return this.layers()[0].scaleX() || 1; }

  private get theta(): number { return (Number(this.rotation) || 0) * Math.PI / 180; }

  /** Image pixels → their place on screen relative to the layers' position, at a scale (turned by rotation). */
  private turned(x: number, y: number, scale = this.scale): { x: number, y: number } {
    const c = Math.cos(this.theta), sn = Math.sin(this.theta);
    return { x: (x * c - y * sn) * scale, y: (x * sn + y * c) * scale };
  }

  /** A point on screen → image pixels. */
  private toImage(p: { x: number, y: number }): { x: number, y: number } {
    const base = this.layers()[0], c = Math.cos(this.theta), sn = Math.sin(this.theta), s = this.scale;
    const dx = (p.x - base.x()) / s, dy = (p.y - base.y()) / s;
    return { x: dx * c + dy * sn, y: -dx * sn + dy * c };
  }

  /** The view at a scale with the image point (cx, cy) at the screen point (px, py). */
  private viewAt(scale: number, cx: number, cy: number, px = this.stage.width() / 2, py = this.stage.height() / 2, announce = true): void {
    const t = this.turned(cx, cy, scale);
    this.setView(scale, px - t.x, py - t.y, announce);
  }

  private setView(scale: number, x: number, y: number, announce = true): void {
    const r = Number(this.rotation) || 0;
    this.layers().forEach(l => { l.scale({ x: scale, y: scale }); l.position({ x, y }); l.rotation(r); });
    this.drawShapes();   // stroke widths and labels follow the zoom
    this.drawPlan();
    this.stage.batchDraw();
    this.showZoom(scale);
    this.maybeDetail(scale);
    if (announce) { this.announce(); }
  }

  /** Past 1.2 screen pixels per medium-copy pixel (the screen's own density counted), the original is fetched once and
   *  drawn in the copy's place: zooming in shows what the camera took, not an enlarged copy. */
  private maybeDetail(scale: number): void {
    const src = this.detailSrc;
    if (this.detail !== 'none' || !src || src === this.src || !this.natural.width) { return; }
    if (scale * (window.devicePixelRatio || 1) < 1.2) { return; }
    this.detail = 'loading';
    const seq = this.loadSeq, img = new Image();
    img.onload = () => {
      if (seq !== this.loadSeq) { return; }
      // the same picture: its shape matches the copy's (else, say, a raw thermal file: the copy stays)
      const same = img.naturalWidth > this.natural.width
        && Math.abs(img.naturalWidth / img.naturalHeight - this.natural.width / this.natural.height) < 0.01 * this.natural.width / this.natural.height;
      if (!same) { this.detail = 'failed'; return; }
      this.detail = 'shown';
      this.imageNode.image(img);
      this.imageNode.size(this.natural);
      this.imageNode.getLayer()?.batchDraw();
    };
    img.onerror = () => { if (seq === this.loadSeq) { this.detail = 'failed'; } };
    img.src = src;
  }

  /**
   * Zoom limits, relative to the fitted image: out to half of it; in to 10 times it, or 8 screen pixels per image
   * pixel when that is further (a small thermal image and a large photo both get to their detail).
   */
  private get minScale(): number { return this.fitScale * 0.5; }
  private get maxScale(): number { return Math.max(this.fitScale * 10, 8); }
  private clampScale(s: number): number { return this.natural.width ? Math.max(this.minScale, Math.min(this.maxScale, s)) : s; }

  /** The zoom readout and the buttons at the limits (set directly: zooming runs outside Angular). */
  private showZoom(scale: number): void {
    if (!this.natural.width) { return; }
    const near = (a: number, b: number) => Math.abs(a - b) / b < 0.005;
    this.zoomPctEl.nativeElement.textContent = `${Math.round(100 * scale / this.fitScale)} %`;
    this.zoomInEl.nativeElement.disabled = scale >= this.maxScale || near(scale, this.maxScale);
    this.zoomOutEl.nativeElement.disabled = scale <= this.minScale || near(scale, this.minScale);
  }

  private syncLayers(): void {
    const [base, ...rest] = this.layers();
    rest.forEach(l => l.position(base.position()));
    this.stage.batchDraw();
    this.announce();
  }

  /** The scale at which the whole image shows, with a small margin all round. */
  private get fitScale(): number {
    const c = Math.abs(Math.cos(this.theta)), sn = Math.abs(Math.sin(this.theta));
    const w = this.natural.width * c + this.natural.height * sn, h = this.natural.width * sn + this.natural.height * c;   // turned
    return Math.min((this.stage.width() - 2 * FIT_MARGIN) / w, (this.stage.height() - 2 * FIT_MARGIN) / h);
  }

  /** Whether the image is shown as fitted (not zoomed or moved since). */
  private isFitted(): boolean {
    if (!this.natural.width || !this.stage) { return false; }
    const s = this.scale, mid = this.toImage({ x: this.stage.width() / 2, y: this.stage.height() / 2 });
    return Math.abs(s - this.fitScale) / this.fitScale < 0.01
      && Math.abs(mid.x - this.natural.width / 2) * s < 2 && Math.abs(mid.y - this.natural.height / 2) * s < 2;
  }

  /** Where the viewer is looking (null before the image is loaded). */
  relativeView(): RelativeView | null {
    if (!this.stage || !this.natural.width) { return null; }
    const mid = this.toImage({ x: this.stage.width() / 2, y: this.stage.height() / 2 });
    return { zoom: this.scale / this.fitScale, cx: mid.x / this.natural.width, cy: mid.y / this.natural.height };
  }

  /** Look at the same place as another viewer (see RelativeView). */
  showView(v: RelativeView): void {
    if (!v || !this.stage || !this.natural.width) { return; }
    this.viewAt(this.clampScale(v.zoom * this.fitScale), v.cx * this.natural.width, v.cy * this.natural.height, undefined, undefined, false);
  }

  private announce(): void {
    if (this.viewChange.observers.length) { const v = this.relativeView(); if (v) { this.viewChange.emit(v); } }
  }

  fit(): void {
    if (!this.natural.width) { return; }
    this.viewAt(this.fitScale, this.natural.width / 2, this.natural.height / 2);
  }

  zoomBy(f: number, at?: { x: number, y: number }): void {
    const p = at || { x: this.stage.width() / 2, y: this.stage.height() / 2 };
    const old = this.scale, s = this.clampScale(old * f);
    if (s === old) { return; }
    const i = this.toImage(p);
    this.viewAt(s, i.x, i.y, p.x, p.y);
  }

  /** Show a region of the image (e.g. a finding) filling most of the view. */
  zoomTo(b: { x: number, y: number, w: number, h: number }): void {
    const w = this.stage.width(), h = this.stage.height();
    const s = this.clampScale(Math.min(w / Math.max(b.w * 3, 40), h / Math.max(b.h * 3, 40)));
    this.viewAt(s, b.x + b.w / 2, b.y + b.h / 2);
  }

  private wheel(e: Konva.KonvaEventObject<WheelEvent>): void {
    e.evt.preventDefault();
    this.zoomBy(e.evt.deltaY > 0 ? 1 / 1.15 : 1.15, this.stage.getPointerPosition());
  }

  /** The load in progress: an earlier one's result (an image switched before it came) is ignored. */
  private loadSeq = 0;

  private load(src: string): void {
    const seq = ++this.loadSeq;
    this.detail = 'none';
    this.error = '';
    // no source yet (the image's record still on its way): wait for it, nothing to fail
    if (!src || src === 'null' || src === 'undefined') { this.loading = true; return; }
    this.loading = true;
    const img = new Image();
    img.onload = () => this.zone.run(() => {
      if (seq !== this.loadSeq) { return; }
      this.loading = false; this.error = '';
      this.natural = { width: img.naturalWidth, height: img.naturalHeight };
      this.imageNode.image(img);
      this.imageNode.size(this.natural);
      this.applyOverlay();
      this.fit();
      this.loaded.emit(this.natural);
    });
    img.onerror = () => this.zone.run(() => { if (seq === this.loadSeq) { this.loading = false; this.error = 'The image could not be loaded.'; } });
    img.src = src;
  }

  private applyOverlay(): void {
    if (!this.overlayNode) { return; }
    this.overlayNode.image(this.overlay as any);
    this.overlayNode.visible(!!this.overlay && !!this.natural.width);
    if (this.natural.width) { this.overlayNode.size(this.natural); }
    this.overlayNode.getLayer()?.batchDraw();
  }

  private showReadout(): void {
    const el = this.readoutEl.nativeElement;
    if (!this.readout || !this.natural.width) { el.hidden = true; return; }
    const p = this.pointer(), s = this.stage.getPointerPosition();
    const text = p.x >= 0 && p.y >= 0 && p.x <= this.natural.width && p.y <= this.natural.height ? this.readout(p.x, p.y) : null;
    el.hidden = !text;
    if (text) { el.textContent = text; el.style.left = `${s.x}px`; el.style.top = `${s.y}px`; }
  }

  // ---------- plant layout ----------

  private drawPlan(): void {
    if (!this.planLayer) { return; }
    this.planLayer.destroyChildren();
    const plan = this.plan, moving = this.planMoving && !this.readOnly;
    this.planLayer.listening(moving);
    // while the plan is being lined up, the shapes above it (findings, and on a thermal image the visual images'
    // outlines over it) don't take the pointer: a drag moves the plan, and its release opens nothing
    this.shapeLayer?.listening(!moving);
    this.shapeLayer?.batchDraw();
    if (!plan?.modules.length || !this.natural.width) { this.planLayer.batchDraw(); return; }
    const k = 1 / this.scale, colour = plan.colour || '#00e5ff';
    const group = new Konva.Group({ draggable: moving });
    // only over the image (a group's clip moves with it when dragged, so it is set on a holder that stays)
    const holder = new Konva.Group({ clip: { x: 0, y: 0, width: this.natural.width, height: this.natural.height } });
    plan.modules.forEach(m => group.add(new Konva.Line({ points: m.pts, closed: true, stroke: colour, strokeWidth: 1.2 * k, perfectDrawEnabled: false,
                                                         fill: moving ? 'rgba(0, 229, 255, 0.12)' : undefined, listening: moving })));
    // IDs along each module's long side, when they fit on screen
    const fontPx = 10, charPx = 6.2;
    plan.modules.forEach(m => {
      const p = m.pts, e1 = Math.hypot(p[2] - p[0], p[3] - p[1]), e2 = Math.hypot(p[4] - p[2], p[5] - p[3]);
      const long = Math.max(e1, e2) * this.scale, short = Math.min(e1, e2) * this.scale;
      const textPx = m.id.length * charPx + 6;
      if (long < textPx || short < fontPx + 4) { return; }
      let a = e1 >= e2 ? Math.atan2(p[3] - p[1], p[2] - p[0]) : Math.atan2(p[5] - p[3], p[4] - p[2]);
      a = a * 180 / Math.PI + (Number(this.rotation) || 0);                 // readable on screen, the image turned or not
      a = ((a % 360) + 540) % 360 - 180;
      if (a > 90) { a -= 180; } else if (a < -90) { a += 180; }
      a -= Number(this.rotation) || 0;
      const cx = (p[0] + p[2] + p[4] + p[6]) / 4, cy = (p[1] + p[3] + p[5] + p[7]) / 4;
      const t = new Konva.Text({ text: m.id, x: cx, y: cy, fontSize: fontPx * k, fontFamily: 'Barlow, sans-serif', fill: '#ffffff',
                                 shadowColor: '#000000', shadowBlur: 2 * k, shadowOpacity: 0.9, rotation: a, listening: false, perfectDrawEnabled: false });
      t.offsetX(t.width() / 2); t.offsetY(t.height() / 2);
      group.add(t);
    });
    group.on('dragend', () => {
      const dx = group.x(), dy = group.y();
      this.zone.run(() => this.planMoved.emit({ dx, dy }));
    });
    holder.add(group);
    this.planLayer.add(holder);
    this.planLayer.batchDraw();
  }

  // ---------- shapes ----------

  private pointer(): { x: number, y: number } {
    const i = this.toImage(this.stage.getPointerPosition());
    return { x: Math.round(i.x * 100) / 100, y: Math.round(i.y * 100) / 100 };
  }

  /** A shape pressed or being dragged: redrawing would drop it, so new shapes wait for the drop (or the release). */
  private dragging = false;
  private pressing = false;
  /** Where an outline that can't be moved was pressed: moving from it pans the image. */
  private panFrom: { x: number, y: number } | null = null;
  private redrawAfterDrag = false;

  private drawShapes(): void {
    if (!this.shapeLayer) { return; }
    if (this.dragging || this.pressing) { this.redrawAfterDrag = true; return; }
    this.shapeLayer.destroyChildren();
    const k = 1 / this.scale;
    (this.shapes || []).forEach(s => {
      const selected = s.id === this.selectedId;
      const g = s.geometry;
      const common: any = { stroke: s.colour, strokeWidth: (selected ? 3.5 : 2) * k, opacity: s.dim ? 0.45 : 1, name: 'finding', id: s.id,
                            draggable: selected && !s.dashed && this.tool === 'select' && !this.readOnly, hitStrokeWidth: 12 * k,
                            dash: s.dashed ? [10 * k, 6 * k] : undefined };
      let node: Konva.Shape;
      if (g.shape === 'circle' && g.circle) {
        node = new Konva.Circle({ ...common, x: g.circle.cx, y: g.circle.cy, radius: g.circle.r, fill: selected ? this.tint(s.colour) : undefined });
      } else if (g.shape === 'point') {
        node = new Konva.Circle({ ...common, x: g.points[0], y: g.points[1], radius: 6 * k, fill: s.colour, strokeWidth: 2 * k, stroke: '#fff' });
      } else {
        node = new Konva.Line({ ...common, points: g.points, closed: g.shape !== 'line', fill: selected && g.shape !== 'line' ? this.tint(s.colour) : undefined });
      }
      let start: { x: number, y: number };
      node.on('click tap', e => { e.cancelBubble = true; if (this.tool === 'select') { this.zone.run(() => this.select.emit(s.id)); } });
      // pressing a shape that can't be moved (the outlines of other images over this one, findings not selected) and
      // moving pans the image as pressing the image itself does (panFrom, move()); a click on it still selects or opens it
      node.on('mousedown touchstart', () => {
        if (node.draggable()) { this.pressing = true; return; }
        if (this.tool === 'select' && this.layers()[0].draggable()) { this.panFrom = this.stage.getPointerPosition(); }
      });
      node.on('dragstart', () => { start = { x: node.x(), y: node.y() }; this.dragging = true; });
      node.on('dragend', () => {
        const dx = (node.x() - start.x), dy = (node.y() - start.y);
        this.dragging = false; this.pressing = false;
        this.zone.run(() => this.moved.emit({ id: s.id, dx: Math.round(dx * 100) / 100, dy: Math.round(dy * 100) / 100 }));
        if (this.redrawAfterDrag) { this.redrawAfterDrag = false; this.drawShapes(); }
      });
      this.shapeLayer.add(node);
      if (s.label) {
        const a = labelAnchor(g);
        // above its anchor on screen, upright whichever way the image is turned
        const label = new Konva.Label({ x: a.x, y: a.y, offsetY: 18 * k, rotation: -(Number(this.rotation) || 0), opacity: s.dim ? 0.5 : 1, listening: false });
        label.add(new Konva.Tag({ fill: s.colour, cornerRadius: 3 * k }));
        label.add(new Konva.Text({ text: s.label, fontSize: 12 * k, padding: 3 * k, fill: this.ink(s.colour), fontFamily: 'Barlow, sans-serif' }));
        this.shapeLayer.add(label);
      }
    });
    if (this.measureLine && this.measureLine.length === 4) {
      this.shapeLayer.add(new Konva.Line({ points: this.measureLine, stroke: '#fff', strokeWidth: 2 * k, dash: [8 * k, 5 * k], listening: false }));
    }
    this.shapeLayer.batchDraw();
  }

  private tint(colour: string): string {
    const m = /^#?([0-9a-f]{6})$/i.exec(colour || '');
    if (!m) { return 'color-mix(in srgb, var(--dd-primary) 15%, transparent)'; }
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, 0.18)`;
  }

  private ink(colour: string): string { return colour === '#fab219' ? '#0b0b0b' : '#ffffff'; }

  // ---------- drawing ----------

  private applyTool(): void {
    if (!this.stage) { return; }
    const base = this.layers()[0];
    // pan by dragging the background with the select tool; the other layers follow (syncLayers)
    base.draggable(this.tool === 'select');
    this.hint = ({ polygon: 'Click the corners; click the first corner or press Enter to close', line: 'Click the points; double-click or press Enter to finish',
                   measure: 'Drag along what you want to measure', snapshot: 'Drag around the area to keep as a snapshot',
                   rectangle: 'Drag to draw', circle: 'Drag from the centre', point: 'Click to place' } as any)[this.tool] || '';
    if (this.readOnly && this.tool !== 'select') { this.hint = 'Read only'; }
    this.drawShapes();
  }

  private down(e: Konva.KonvaEventObject<any>): void {
    if (this.tool === 'select') {
      if (e.target === this.stage || e.target === this.imageNode) { this.zone.run(() => this.select.emit(null)); }
      return;
    }
    if (this.readOnly || !this.natural.width) { return; }
    const p = this.pointer();
    if (this.tool === 'point') { this.emitShape({ shape: 'point', points: [p.x, p.y] }); return; }
    if (this.tool === 'polygon' || this.tool === 'line') {
      if (!this.draft) { this.draft = { tool: this.tool, points: [p.x, p.y, p.x, p.y] }; this.drawDraft(); return; }
      const pts = this.draft.points;
      const near = Math.hypot(pts[0] - p.x, pts[1] - p.y) < 10 / this.scale;
      if (this.tool === 'polygon' && near && pts.length >= 8) { this.finishPath(); return; }
      pts.splice(pts.length - 2, 2, p.x, p.y, p.x, p.y);
      this.drawDraft();
      return;
    }
    this.draft = { tool: this.tool, points: [p.x, p.y, p.x, p.y] };
    this.drawDraft();
  }

  private move(): void {
    // a press on an outline that has moved a few pixels: the image pans from here (a click without moving opens it)
    if (this.panFrom) {
      const at = this.stage.getPointerPosition(), base = this.layers()[0];
      if (!at || !base.draggable()) { this.panFrom = null; }
      else if (Math.hypot(at.x - this.panFrom.x, at.y - this.panFrom.y) > 3) { this.panFrom = null; if (!base.isDragging()) { base.startDrag(); } }
    }
    if (!this.draft) { return; }
    const p = this.pointer(), pts = this.draft.points;
    pts.splice(pts.length - 2, 2, p.x, p.y);
    this.drawDraft();
  }

  private up(): void {
    this.panFrom = null;
    if (this.pressing && !this.dragging) {          // pressed a shape without dragging it: redraw what waited
      this.pressing = false;
      if (this.redrawAfterDrag) { this.redrawAfterDrag = false; this.drawShapes(); }
    }
    if (!this.draft || this.draft.tool === 'polygon' || this.draft.tool === 'line') { return; }
    const [x1, y1, x2, y2] = this.draft.points, tool = this.draft.tool;
    this.cancelDraft();
    const big = Math.hypot(x2 - x1, y2 - y1) > 4 / this.scale;
    if (!big) { return; }
    if (tool === 'rectangle') { this.emitShape({ shape: 'rectangle', points: rectanglePoints(x1, y1, x2, y2) }); }
    if (tool === 'circle') {
      const r = Math.round(Math.hypot(x2 - x1, y2 - y1) * 100) / 100;
      this.emitShape({ shape: 'circle', points: circleOutline(x1, y1, r), circle: { cx: x1, cy: y1, r } });
    }
    if (tool === 'measure') { this.zone.run(() => this.measured.emit([x1, y1, x2, y2])); }
    if (tool === 'snapshot') {
      const b = boundsOf({ shape: 'rectangle', points: rectanglePoints(x1, y1, x2, y2) });
      this.zone.run(() => this.snapshot.emit(b));
    }
  }

  /** Two quick clicks finish a shape only when they are on the same spot (quick clicks on corners add corners). */
  private doubleClick(): void {
    const pts = this.draft?.points;
    if (!pts || pts.length < 6) { return; }
    const n = pts.length;   // ..., previous click, last click, pointer
    if (Math.hypot(pts[n - 4] - pts[n - 6], pts[n - 3] - pts[n - 5]) < 8 / this.scale) { this.finishPath(); }
  }

  /** Close a polygon or finish a line. */
  finishPath(): void {
    if (!this.draft || (this.draft.tool !== 'polygon' && this.draft.tool !== 'line')) { return; }
    const pts = this.draft.points.slice(0, -2);    // without the point following the pointer
    // a double-click adds the last point twice
    while (pts.length >= 4 && pts[pts.length - 1] === pts[pts.length - 3] && pts[pts.length - 2] === pts[pts.length - 4]) { pts.splice(-2, 2); }
    const tool = this.draft.tool;
    this.cancelDraft();
    if (tool === 'polygon' && pts.length >= 6) { this.emitShape({ shape: 'polygon', points: pts }); }
    if (tool === 'line' && pts.length >= 4) { this.emitShape({ shape: 'line', points: pts }); }
  }

  cancelDraft(): void {
    this.draft = null;
    this.draftLayer?.destroyChildren();
    this.draftLayer?.batchDraw();
  }

  private emitShape(g: Geometry): void { this.zone.run(() => this.drawn.emit(g)); }

  private drawDraft(): void {
    this.draftLayer.destroyChildren();
    const k = 1 / this.scale, d = this.draft;
    const style = { stroke: d.tool === 'snapshot' ? '#ffffff' : '#4456f9', strokeWidth: 2 * k, dash: d.tool === 'measure' || d.tool === 'snapshot' ? [8 * k, 5 * k] : undefined, listening: false };
    const [x1, y1, x2, y2] = d.points;
    if (d.tool === 'rectangle' || d.tool === 'snapshot') {
      this.draftLayer.add(new Konva.Line({ ...style, points: rectanglePoints(x1, y1, d.points[d.points.length - 2], d.points[d.points.length - 1]), closed: true }));
    } else if (d.tool === 'circle') {
      this.draftLayer.add(new Konva.Circle({ ...style, x: x1, y: y1, radius: Math.hypot(x2 - x1, y2 - y1) }));
    } else {
      this.draftLayer.add(new Konva.Line({ ...style, points: d.points, closed: false }));
    }
    this.draftLayer.batchDraw();
  }

  key(e: KeyboardEvent): void {
    if (e.key === 'Escape') { this.cancelDraft(); }
    if (e.key === 'Enter') { this.finishPath(); }
    if (e.key === '0' && !(e.target as HTMLElement)?.closest?.('input, textarea')) { this.fit(); }
  }
}
