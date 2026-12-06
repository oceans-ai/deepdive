import { Component, EventEmitter, Input, OnChanges, Output, ChangeDetectionStrategy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { imageToLayout, ImagePlacement, layoutToImage, ModuleIndex, placedModuleCorners, PLACEMENT_METHODS, PlantLayoutFile } from '../models/plant-layout';
import { PlanOverlay } from './image-viewer.component';

const SHOW_KEY = 'deepdive.review.layout';
const CONFIDENCE: Record<string, string> = { high: 'Placed', medium: 'Probably placed', low: 'Roughly placed' };

/**
 * The plant layout over an image in Review: where the image was placed on the asset's layout (images/{id}.layout,
 * placed per data set from the navigator), how and how surely, the modules drawn over it with their IDs, and
 * adjusting it by hand (drag the outlines, turn them, save). The viewer draws what planChange gives it.
 */
@Component({
    selector: 'app-layout-bar',
    template: `
    @if (placement) {
      <div class="lb">
        @if (usable) {
          <label class="show"><input type="checkbox" [(ngModel)]="show" (ngModelChange)="remember(); emit()"> Layout</label>
        }
        @if (usable) {
          <span class="chip" [ngClass]="moving ? 'manual' : placement.confidence" [title]="methodText">{{ moving ? 'Adjusting' : confidenceWord }}</span>
          <span class="why" [title]="methodText">{{ moving ? 'Drag the outlines onto the modules; turn them with the arrows' : methodText }}</span>
          @if (!readOnly) {
            @if (!moving) {
              <button mat-button (click)="startMove()" [disabled]="!show">Adjust</button>
              @if (placement.method === 'manual' && placement.auto) {
                <button mat-button (click)="reset()" [disabled]="saving">Back to automatic</button>
              }
            }
            @if (moving) {
              <button mat-icon-button (click)="turn(0.5)" aria-label="Turn the outlines anticlockwise" title="Turn anticlockwise (0.5°)"><mat-icon>rotate_left</mat-icon></button>
              <button mat-icon-button (click)="turn(-0.5)" aria-label="Turn the outlines clockwise" title="Turn clockwise (0.5°)"><mat-icon>rotate_right</mat-icon></button>
              <button mat-button color="primary" (click)="save()" [disabled]="saving">{{ saving ? 'Saving…' : 'Save position' }}</button>
              <button mat-button (click)="cancel()" [disabled]="saving">Cancel</button>
            }
          }
        } @else {
          <span class="why">{{ otherText }}</span>
        }
      </div>
    }`,
    styles: [`
    .lb { display: flex; align-items: center; gap: 8px; padding: 2px 10px; background: var(--dd-surface); border-bottom: 1px solid var(--dd-line); font-size: 0.8rem;
          color: var(--dd-ink-2); min-height: 36px; flex-wrap: nowrap; white-space: nowrap; }
    .show { display: flex; align-items: center; gap: 4px; margin: 0; color: var(--dd-ink); font-weight: 600; }
    .chip { border-radius: 10px; padding: 1px 8px; font-size: 0.72rem; white-space: nowrap; }
    .chip.high { background: var(--dd-ok-soft); color: var(--dd-ok); }
    .chip.medium { background: var(--dd-watch-soft); color: var(--dd-watch); }
    .chip.low { background: var(--dd-critical-soft); color: var(--dd-critical); }
    .chip.manual { background: var(--dd-primary-soft); color: var(--dd-primary); }
    .why { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1 1 auto; }
    .lb button { flex: none; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class LayoutBarComponent implements OnChanges {
  @Input() record: any;                       // the image record
  @Input() layout: any;                       // the asset's plant layout in use (plant_layouts record)
  @Input() file: PlantLayoutFile | null = null;
  @Input() readOnly = true;
  @Input() imageWidth = 0;                    // the shown image's width (pixels): the placement may be for another size
  @Output() planChange = new EventEmitter<PlanOverlay | null>();
  @Output() movingChange = new EventEmitter<boolean>();

  show = true;
  moving = false;
  saving = false;
  private draft: ImagePlacement = null;
  private index: ModuleIndex = null;
  private indexFor: PlantLayoutFile = null;

  constructor(private backend: BackendService, private toastr: ToastrService) {
    try { this.show = localStorage.getItem(SHOW_KEY) !== 'off'; } catch { /* storage blocked: shown */ }
  }

  ngOnChanges(): void {
    if (this.moving && this.draft && this.record?.id !== (this.draft as any).imageId) { this.stopMoving(); }
    if (this.file && this.file !== this.indexFor) { this.index = new ModuleIndex(this.file); this.indexFor = this.file; }
    this.emit();
  }

  get placement(): ImagePlacement | null { return this.record?.layout || null; }

  /** Placed on the layout now in use (another version of it has the same modules, only other names). */
  get usable(): boolean {
    const p = this.placement;
    return !!(p && p.method !== 'none' && this.layout && this.file && p.layoutId === this.layout.id);
  }

  get otherText(): string {
    const p = this.placement;
    if (p.method === 'none') { return `Not on the layout: ${p.reason || 'not placed'}`; }
    if (this.layout && p.layoutId !== this.layout.id) { return 'Placed on an earlier layout: place the data set again from its menu'; }
    return this.layout ? 'Loading the layout…' : '';
  }

  get confidenceWord(): string { return this.placement.method === 'manual' ? 'Placed by hand' : CONFIDENCE[this.placement.confidence] || 'Placed'; }

  get methodText(): string {
    const p = this.placement;
    const text = p.method === 'manual' && p.byName ? `Placed by hand by ${p.byName}` : PLACEMENT_METHODS[p.method] || '';
    return p.reason ? `${text}: ${p.reason}` : text;
  }

  private get pose(): ImagePlacement { return this.moving && this.draft ? this.draft : this.placement; }

  private get scale(): number { return this.imageWidth && this.pose?.w ? this.imageWidth / this.pose.w : 1; }

  remember(): void { try { localStorage.setItem(SHOW_KEY, this.show ? 'on' : 'off'); } catch { /* not kept */ } }

  emit(): void {
    if (!this.usable || !this.show) { this.planChange.emit(null); return; }
    const p = this.pose, f = this.file, k = this.scale;
    const reach = Math.hypot(p.w, p.h) / 2 * p.gsd + Math.hypot(f.moduleSize[0], f.moduleSize[1]);
    const modules: PlanOverlay['modules'] = [];
    for (const m of f.modules) {
      if (Math.abs(m[3] - p.x) > reach || Math.abs(m[4] - p.y) > reach) { continue; }
      const pts: number[] = [];
      placedModuleCorners(f, m[3], m[4], p).forEach(([x, y]) => pts.push(...layoutToImage(p, x, y, k)));
      modules.push({ id: m[0], pts });
    }
    this.planChange.emit({ modules });
  }

  /** The module under an image pixel (of the shown image), for the pointer readout. */
  moduleAt(u: number, v: number): string | null {
    if (!this.usable || !this.show || !this.index) { return null; }
    const [x, y] = imageToLayout(this.pose, u, v, this.scale);
    const i = this.index.at(x, y);
    if (i < 0) { return null; }
    const m = this.file.modules[i], s = m[5] != null && m[5] >= 0 ? this.file.strings?.[m[5]] : null;
    return s ? `${m[0]} (string ${s})` : m[0];
  }

  startMove(): void {
    this.draft = { ...this.placement, imageId: this.record.id } as any;
    this.moving = true;
    this.movingChange.emit(true);
    this.emit();
  }

  /** The outlines were dragged dx, dy pixels (shown image): the image's centre is over what was dx, dy the other way. */
  nudge(d: { dx: number, dy: number }): void {
    if (!this.moving || !this.draft) { return; }
    const p = this.draft, k = this.scale;
    const [x, y] = imageToLayout(p, p.w / 2 * k - d.dx, p.h / 2 * k - d.dy, k);
    this.draft = { ...p, x, y };
    this.emit();
  }

  /** Turn the outlines (degrees, anticlockwise on screen positive): the image's heading turns the other way. */
  turn(deg: number): void {
    if (!this.draft) { return; }
    this.draft = { ...this.draft, heading: this.draft.heading + deg };
    this.emit();
  }

  save(): void {
    const p = this.draft;
    this.saving = true;
    this.backend.placeImage(this.record.id, { x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000, heading: Math.round(p.heading * 1000) / 1000 })
      .then(() => { this.toastr.success('', 'Position saved'); this.stopMoving(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save the position'))
      .finally(() => this.saving = false);
  }

  cancel(): void { this.stopMoving(); }

  reset(): void {
    this.saving = true;
    this.backend.placeImage(this.record.id, { reset: true })
      .then(() => this.toastr.success('', 'Back to the automatic position'))
      .catch(e => this.toastr.error('', e?.message || 'Could not reset the position'))
      .finally(() => this.saving = false);
  }

  private stopMoving(): void {
    this.moving = false;
    this.draft = null;
    this.movingChange.emit(false);
    this.emit();
  }
}
