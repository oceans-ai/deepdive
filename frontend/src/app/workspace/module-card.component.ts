import { AfterViewChecked, Component, ElementRef, Input, OnChanges, QueryList, ViewChildren, ChangeDetectionStrategy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { conditionOfFinding } from '../models/condition';
import { ImagePlacement, layoutToImage, moduleNames, NAME_COLUMNS, placedModuleCorners, PlantLayoutFile, PlantStructure } from '../models/plant-layout';

/** One image's view of the module: where it is in the image and how far from the centre (0 centre, 1 corner). */
interface ModuleView { image: any; pose: ImagePlacement; view: number; }

/**
 * One PV module across the inspection's methods (the Plant map's side panel): the module as the thermal and the
 * visual images see it (cut out of the image where it is nearest the centre, the best view, the others a click away),
 * its findings by method, and those of earlier inspections on the same module. Each view and finding opens in Review.
 *
 * A module is seen in an image placed on the plant layout (images/{id}.layout) when all its corners are in it; zoom
 * images aren't placed. The cut-out is turned so the module's long side is across, its outline and the image's findings
 * on it drawn over it.
 */
@Component({
    selector: 'app-module-card',
    template: `
    <div class="mc">
      <h3>{{ moduleId }}</h3>
      @if (place) {
        <p class="muted">{{ place }}</p>
      }
      <!-- its names in the customer's report columns (the plant's naming rule and spreadsheet) -->
      @if (names; as n) {
        <dl class="names" [title]="structure?.rule || ''">
          @for (c of columns; track c) {
            @if (n[c.key]) {
              <div><dt>{{ c.key }} · {{ c.label }}</dt><dd>{{ n[c.key] }}</dd></div>
            }
          }
        </dl>
      }
      <p class="muted small">Dashed: the module, where the visual scan found it in the photo (else from the image's placement, which can be a few decimetres out).</p>
      <div class="views">
        @for (cam of cams; track cam; let ci = $index) {
          <figure [class.empty]="!views[cam.key].length">
            <figcaption>
              <b>{{ cam.label }}</b>
              @if (views[cam.key].length; as n) {
                <span class="muted">{{ at[cam.key] === 0 ? 'best of ' + n : (at[cam.key] + 1) + ' of ' + n }} {{ n === 1 ? 'view' : 'views' }}</span>
                @if (n > 1) {
                  <span class="nav">
                    <button type="button" (click)="step(cam.key, -1)" [disabled]="at[cam.key] === 0" aria-label="Previous view">‹</button>
                    <button type="button" (click)="step(cam.key, 1)" [disabled]="at[cam.key] === n - 1" aria-label="Next view">›</button></span>
                  }
                }
              </figcaption>
              @if (views[cam.key].length) {
                <a [routerLink]="['../review']" [queryParams]="{ item: 'images_' + shown(cam.key).image.id }"
                  [title]="'Open ' + shown(cam.key).image.fileName + ' in Review'">
                  <canvas #cut [attr.data-cam]="cam.key" width="288" height="150"></canvas></a>
                } @else {
                  <p class="muted none">Not in any placed {{ cam.label.toLowerCase() }} image.</p>
                }
                @if (views[cam.key].length) {
                  <p class="muted small" [title]="'The dashed outline is where the placement of the image on the plant layout puts the module: it can be a few decimetres out. ' + shown(cam.key).image.fileName">
                  {{ shown(cam.key).image.fileName }}{{ shown(cam.key).view > edge ? ' · near the image’s edge' : '' }}{{ $any(shown(cam.key).pose).turning ? ' · taken turning' : '' }}{{ cam.key === 'visual' && !aligned(shown(cam.key)) ? ' · outline from the placement' : '' }}</p>
                }
              </figure>
            }
          </div>
    
          @for (cam of cams; track cam) {
            <h4>{{ cam.label }} {{ termPlural.toLowerCase() }} <span class="muted">({{ byMethod[cam.key].length }})</span></h4>
            @if (!byMethod[cam.key].length) {
              <p class="muted">None on this module.</p>
            }
            @for (f of byMethod[cam.key]; track f) {
              <a class="f" [routerLink]="['../review']" [queryParams]="{ item: 'images_' + f.imageId, finding: f.id }">
                <i [style.background]="cond(f).colour"></i>
                <span>{{ f.defectClass }} <span class="muted">{{ detail(f) }}</span></span>
                <span class="chev">›</span></a>
              }
            }
    
            <!-- a thermal and a visual finding of the module as one defect (functions/src/defects.ts linkFindings) -->
            @if (groups.length || pairs.length) {
              <h4>One defect, both methods</h4>
              @for (g of groups; track groupKey($index, g)) {
                <div class="together">
                  <mat-icon>link</mat-icon>
                  <span>{{ g.map(titleOf).join(' + ') }}</span>
                  @if (canEdit) {
                    <button type="button" class="link" (click)="unlink(g[0])" [disabled]="busy">Unlink</button>
                  }
                </div>
              }
              @if (canEdit) {
                @for (p of pairs; track pairKey($index, p)) {
                  <button type="button" class="pair" (click)="link(p)" [disabled]="busy"
                    title="Count them as one defect: the hot spot and what the photo shows on the module">
                    <mat-icon>add_link</mat-icon> Link {{ titleOf(p[0]) }} and {{ titleOf(p[1]) }} as one defect</button>
                  }
                }
              }
    
              <h4>Earlier {{ inspectionPlural.toLowerCase() }}</h4>
              @if (!earlier.length) {
                <p class="muted">Nothing found on this module before.</p>
              }
              @for (p of earlier; track p) {
                <div class="past">
                  <p class="muted">{{ p.name }}{{ p.date ? ' · ' + p.date : '' }}</p>
                  @for (f of p.findings; track f) {
                    <div class="f h">
                      <i [style.background]="cond(f).colour"></i><span>{{ f.defectClass }} <span class="muted">{{ methodOf(f) }} · {{ f.severityLabel || cond(f).label }}</span></span>
                    </div>
                  }
                </div>
              }
            </div>`,
    styles: [`
    .mc h3 { margin: 4px 0 0; } .mc h4 { margin: 14px 0 4px; font-size: 0.85rem; }
    .muted { color: var(--dd-ink-2); font-size: 0.78rem; margin: 2px 0; } .small { font-size: 0.7rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .views { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
    figure { margin: 0; } figcaption { display: flex; align-items: center; gap: 6px; font-size: 0.8rem; margin-bottom: 3px; }
    figcaption .nav { margin-left: auto; } figcaption .nav button { border: 1px solid var(--dd-line); background: var(--dd-surface); border-radius: 4px; width: 24px; cursor: pointer; }
    figcaption .nav button:disabled { opacity: 0.4; cursor: default; }
    canvas { display: block; width: 288px; height: 150px; border-radius: 4px; background: #1d2023; }
    .none { padding: 10px; background: var(--dd-surface); border: 1px dashed var(--dd-line); border-radius: 4px; }
    .f { display: flex; align-items: center; gap: 8px; padding: 5px 4px; border-radius: 4px; color: inherit; text-decoration: none; font-size: 0.82rem; }
    .f:hover:not(.h) { background: var(--dd-primary-soft); } .f i { flex: none; width: 10px; height: 10px; border-radius: 50%; } .f span { flex: 1; min-width: 0; }
    .chev { flex: none !important; color: var(--dd-ink-2); }
    .past { margin-bottom: 6px; }
    .together { display: flex; align-items: center; gap: 6px; font-size: 0.8rem; background: var(--dd-bg); border-radius: 6px; padding: 5px 8px; margin-bottom: 4px; }
    .together mat-icon, .pair mat-icon { font-size: 16px; width: 16px; height: 16px; color: var(--dd-primary); flex: none; }
    .together span { flex: 1; } .link { border: 0; background: none; color: var(--dd-primary); cursor: pointer; font: inherit; font-size: 0.78rem; }
    .pair { display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; border: 1px dashed var(--dd-line); background: var(--dd-surface); color: var(--dd-ink);
            border-radius: 6px; padding: 5px 8px; margin-bottom: 4px; cursor: pointer; font: inherit; font-size: 0.8rem; }
    .pair:hover { background: var(--dd-primary-soft); }
    .names { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 6px 0 0; padding: 6px 8px; background: var(--dd-bg); border-radius: 6px; }
    .names div { display: flex; flex-direction: column; } .names dt { font-size: 0.64rem; color: var(--dd-ink-2); } .names dd { margin: 0; font-size: 0.82rem; font-weight: 600; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ModuleCardComponent implements OnChanges, AfterViewChecked {
  @Input() file: PlantLayoutFile;
  @Input() index: number;
  /** This inspection's findings on the module (one per defect), and earlier inspections' findings on it. */
  @Input() findings: any[] = [];
  @Input() history: any[] = [];
  /** All this inspection's findings on the module, each defect's other views too (drawn on the image they are on). */
  @Input() drawn: any[] = null;
  /** This inspection's images placed on the layout (with their placement, camera and data set). */
  @Input() images: any[] = [];
  /** Whether an image is a thermal one (by its camera, else its data set's kind). */
  @Input() thermalOf: (image: any) => boolean = () => false;
  @Input() place = '';
  /** The plant's structure (its names for every module), when built. */
  @Input() structure: PlantStructure = null;
  readonly columns = NAME_COLUMNS;
  get names(): Record<string, string> | null {
    return this.structure && this.file && this.structure.modules.length === this.file.modules.length ? moduleNames(this.structure, this.file, this.index) : null;
  }
  @Input() projectName: (id: string) => string = () => 'Another inspection';
  @Input() termPlural = 'Findings';
  @Input() inspectionPlural = 'Inspections';
  @Input() canEdit = false;
  /** This module's findings linked as one defect (by their group), and thermal–visual pairs that could be. */
  groups: any[][] = [];
  pairs: [any, any][] = [];
  busy = false;
  @ViewChildren('cut') canvases: QueryList<ElementRef<HTMLCanvasElement>>;

  readonly cams = [{ key: 'thermal', label: 'Thermal' }, { key: 'visual', label: 'Visual' }];
  readonly edge = 0.6;                     // a view further out than this is near the image's edge (module_scan CORE_VIEW)
  views: Record<string, ModuleView[]> = { thermal: [], visual: [] };
  at: Record<string, number> = { thermal: 0, visual: 0 };
  byMethod: Record<string, any[]> = { thermal: [], visual: [] };
  earlier: { name: string, date: string, findings: any[] }[] = [];
  moduleId = '';
  private painted = new Map<string, string>();
  private lastIndex = -1;
  private imgs = new Map<string, HTMLImageElement>();

  constructor(private host: ElementRef, private backend: BackendService, private toastr: ToastrService) { }

  groupKey(_: number, g: any[]): string { return g.map(f => f.id).join('|'); }
  pairKey(_: number, p: any[]): string { return p[0].id + '|' + p[1].id; }

  titleOf = (f: any) => `${f.defectClass}${f.severityLabel ? ' · ' + f.severityLabel : ''}`;

  link(p: [any, any]): void { this.call({ findingIds: [p[0].id, p[1].id] }, 'Linked as one defect'); }
  unlink(f: any): void { this.call({ findingIds: [f.id], unlink: true }, 'Unlinked'); }

  private call(body: any, done: string): void {
    this.busy = true;
    this.backend.defects.together(body.findingIds, !!body.unlink).then(() => this.toastr.success('', done))
      .catch(e => this.toastr.error('', e?.message || 'Could not link them')).finally(() => this.busy = false);
  }

  ngOnChanges(): void {
    const m = this.file?.modules[this.index];
    this.moduleId = m ? m[0] : '';
    const prev = this.views, same = this.index === this.lastIndex;
    this.lastIndex = this.index;
    this.views = { thermal: [], visual: [] };
    if (m) {
      for (const im of this.images) {
        const pose = im.layout as ImagePlacement;
        if (!pose || pose.method === 'none' || im.camera === 'zoom') { continue; }
        const cs = placedModuleCorners(this.file, m[3], m[4], pose).map(([x, y]) => layoutToImage(pose, x, y));
        if (!cs.every(([u, v]) => u >= 0 && v >= 0 && u <= pose.w && v <= pose.h)) { continue; }
        const [cu, cv] = layoutToImage(pose, m[3], m[4]);
        const view = Math.hypot(cu - pose.w / 2, cv - pose.h / 2) / Math.hypot(pose.w / 2, pose.h / 2);
        this.views[this.thermalOf(im) ? 'thermal' : 'visual'].push({ image: im, pose, view });
      }
      // nearest the centre, the steadiest placements first: a shot taken turning, or placed less surely, is further down
      const rank = (v: ModuleView) => v.view + ((v.pose as any).turning ? 0.5 : 0) + (v.pose.confidence && v.pose.confidence !== 'high' ? 0.3 : 0)
                                      + (['snapped', 'manual', 'twin'].includes(v.pose.method) ? 0 : 0.3);
      Object.values(this.views).forEach(v => v.sort((a, b) => rank(a) - rank(b)));
    }
    // a new module starts at its best views; the same one (its data updated) keeps the view chosen
    for (const k of Object.keys(this.at)) {
      const was = prev[k]?.[this.at[k]]?.image.id;
      const i = this.views[k].findIndex(v => v.image.id === was);
      this.at[k] = same && i >= 0 ? i : 0;
    }
    this.painted.clear();
    const method = (f: any) => this.isThermal(f) ? 'thermal' : 'visual';
    const rank = (f: any) => conditionOfFinding(f).rank * 100 + (Number(f.severity) || 0);
    this.byMethod = { thermal: [], visual: [] };
    [...(this.findings || [])].sort((a, b) => rank(b) - rank(a)).forEach(f => this.byMethod[method(f)].push(f));
    // linked groups, and the pairs of a thermal and a visual finding not linked yet (the worst first)
    const byGroup = new Map<string, any[]>();
    (this.findings || []).filter(f => f.together?.id).forEach(f => byGroup.set(f.together.id, [...(byGroup.get(f.together.id) || []), f]));
    this.groups = Array.from(byGroup.values()).filter(g => g.length > 1);
    const free = (f: any) => !f.together?.id || !byGroup.has(f.together.id) || byGroup.get(f.together.id).length < 2;
    this.pairs = [];
    for (const t of this.byMethod.thermal.filter(free)) {
      for (const v of this.byMethod.visual.filter(free)) { if (this.pairs.length < 4) { this.pairs.push([t, v]); } }
    }
    const past = new Map<string, any[]>();
    (this.history || []).forEach(f => past.set(f.projectId, [...(past.get(f.projectId) || []), f]));
    this.earlier = Array.from(past.entries()).map(([id, fs]) => ({ name: this.projectName(id), date: String(fs[0].inspectionDate || ''), findings: fs.sort((a, b) => rank(b) - rank(a)) }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  ngAfterViewChecked(): void {
    this.canvases?.forEach(ref => {
      const key = ref.nativeElement.getAttribute('data-cam'), v = this.shown(key);
      if (!v) { return; }
      const id = `${v.image.id}|${this.index}`;
      if (this.painted.get(key) === id && ref.nativeElement.getAttribute('data-drawn') === id) { return; }
      this.painted.set(key, id);
      this.draw(ref.nativeElement, v, id);
    });
  }

  shown(key: string): ModuleView | null { return this.views[key]?.[this.at[key]] || null; }

  step(key: string, d: number): void { this.at[key] = Math.max(0, Math.min(this.views[key].length - 1, this.at[key] + d)); }

  cond(f: any) { return conditionOfFinding(f); }

  isThermal(f: any): boolean { return f.method === 'thermal' || f.kind === 'thermal' || f.origin === 'thermal-scan'; }
  methodOf(f: any): string { return this.isThermal(f) ? 'Thermal' : 'Visual'; }

  /** A finding's line: its level and what the scan measured (thermal: ΔT and pattern; visual: what differs). */
  detail(f: any): string {
    const pv = f.thermal?.pv, dt = f.thermal?.deltaT;
    const parts = [f.severityLabel || conditionOfFinding(f).label,
                   dt != null ? `ΔT ${Number(dt).toFixed(1)} K` : '', pv?.patternText || f.visual?.patternText || '',
                   Math.max(f.views || 1, pv?.views?.seen || 0, f.visual?.views?.seen || 0) > 1
                     ? `seen in ${Math.max(f.views || 1, pv?.views?.seen || 0, f.visual?.views?.seen || 0)} images` : ''];
    return parts.filter(Boolean).join(' · ');
  }

  /**
   * Where the module really is in a visual image: the visual scan's alignment of the image to the modules it shows
   * (images/{id}.visualAlign, services/thermal/utils/visual_scan.py aligned), when it was found for this placement:
   * turned and sized about the image's centre, shifted, then the module's table's shift, in the pixels of the image
   * scanned. Else (not scanned, or placed again since) the placement's place, a few decimetres out on visual photos.
   */
  private alignOf(v: ModuleView, width: number, row: number): (p: [number, number]) => [number, number] {
    const al = v.image.visualAlign, p = v.pose as any;
    const same = al && al.layoutId === p.layoutId && al.pose && ['x', 'y', 'heading', 'gsd'].every(k => Math.abs(Number(al.pose[k]) - Number(p[k])) < 1e-6);
    if (!same || !al.w) { return q => q; }
    const k = al.w / width, a = (Number(al.rot) || 0) * Math.PI / 180, sc = Number(al.scale) || 1;
    const c = Math.cos(a) * sc, sn = Math.sin(a) * sc, ax = al.w / 2, ay = al.h / 2;
    const t = (al.tables || {})[String(row)] || [0, 0], dx = (al.d?.[0] || 0) + t[0], dy = (al.d?.[1] || 0) + t[1];
    return ([x, y]) => {
      const u = x * k - ax, w = y * k - ay;
      return [(c * u - sn * w + ax + dx) / k, (sn * u + c * w + ay + dy) / k];
    };
  }

  aligned(v: ModuleView): boolean {
    const al = v?.image?.visualAlign, p = v?.pose as any;
    return !!al && al.layoutId === p?.layoutId && !!al.pose && Math.abs(al.pose.x - p.x) < 1e-6 && Math.abs(al.pose.y - p.y) < 1e-6;
  }

  /** The module cut out of the image: turned long side across, about half the canvas wide, outlined, with the
   *  image's findings on it. Drawn once the image (its medium copy) is loaded. */
  private draw(canvas: HTMLCanvasElement, v: ModuleView, id: string): void {
    const url = v.image.mediumFileUrl || v.image.fileUrl;
    const paint = (img: HTMLImageElement) => {
      if (this.painted.get(canvas.getAttribute('data-cam')) !== id) { return; }      // another view chosen meanwhile
      const m = this.file.modules[this.index], s = img.naturalWidth / v.pose.w;
      const fit = this.alignOf(v, img.naturalWidth, m[1]);
      const cs = placedModuleCorners(this.file, m[3], m[4], v.pose).map(([x, y]) => fit(layoutToImage(v.pose, x, y, s)));
      const [cx, cy] = fit(layoutToImage(v.pose, m[3], m[4], s));
      const a = Math.atan2(cs[1][1] - cs[0][1], cs[1][0] - cs[0][0]), len = Math.hypot(cs[1][0] - cs[0][0], cs[1][1] - cs[0][1]);
      const W = canvas.width, H = canvas.height, z = 0.5 * W / Math.max(len, 1);
      const ctx = canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#1d2023'; ctx.fillRect(0, 0, W, H);
      ctx.translate(W / 2, H / 2); ctx.rotate(-a); ctx.scale(z, z); ctx.translate(-cx, -cy);
      ctx.drawImage(img, 0, 0);
      const path = (pts: number[][]) => { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); };
      ctx.lineWidth = 2 / z; ctx.strokeStyle = '#ffffff'; ctx.setLineDash([6 / z, 4 / z]); path(cs); ctx.stroke(); ctx.setLineDash([]);
      // findings are stored in the medium copy's pixels: the image drawn here
      (this.drawn || this.findings || []).filter(f => f.imageId === v.image.id && f.geometry?.points?.length).forEach(f => {
        const p = f.geometry.points, pts: number[][] = [];
        for (let i = 0; i + 1 < p.length; i += 2) { pts.push([p[i], p[i + 1]]); }
        ctx.lineWidth = 2.5 / z; ctx.strokeStyle = conditionOfFinding(f).colour; path(pts); ctx.stroke();
      });
      canvas.setAttribute('data-drawn', id);
    };
    const cached = this.imgs.get(url);
    if (cached?.complete) { paint(cached); return; }
    const img = new Image();
    img.onload = () => { this.imgs.set(url, img); paint(img); };
    img.src = url;
  }
}
