import { Component, ElementRef, EventEmitter, Input, Output, ViewChild, ChangeDetectionStrategy } from '@angular/core';

export interface MapMarker {
  id: string; name: string; x: number; y: number; colour?: string; title?: string;
  area?: { x: number, y: number, w: number, h: number };
}
export interface MapPlacement { x: number; y: number; area?: { x: number, y: number, w: number, h: number }; }

/**
 * A drawing image with tags at their positions (label points and areas are in the image's pixel coordinates).
 * Used for an asset's data map (tags coloured by condition, click to select) and for placing tags:
 * with `placing` set, a click places a point and a drag marks an area; `placed` emits the position.
 */
@Component({
    selector: 'app-data-map',
    template: `
    @if (imageUrl) {
      <div class="map">
        <div class="map__frame" #frame [class.placing]="placing"
          (mousedown)="down($event)" (mousemove)="move($event)" (mouseup)="up($event)" (mouseleave)="cancelDrag()">
          <img [src]="imageUrl" alt="" (load)="onLoad($event)" draggable="false">
          @if (natural) {
            @for (m of areaMarkers; track m) {
              <div class="area" [class.selected]="m.id === selectedId"
                [style.left.%]="m.area.x / natural.w * 100" [style.top.%]="m.area.y / natural.h * 100"
                [style.width.%]="m.area.w / natural.w * 100" [style.height.%]="m.area.h / natural.h * 100"
              [style.border-color]="m.colour || '#4456f9'" [style.background]="tint(m.colour)"></div>
            }
            @for (m of markers; track m) {
              <button type="button" class="marker" [class.selected]="m.id === selectedId"
                [style.left.%]="m.x / natural.w * 100" [style.top.%]="m.y / natural.h * 100"
                [style.background]="m.colour || '#4456f9'" [attr.aria-label]="m.title || m.name" [title]="m.title || m.name"
                (mousedown)="$event.stopPropagation()" (click)="!placing && select.emit(m.id)">
                <span class="marker__label">{{ m.name }}</span>
              </button>
            }
            @if (drag) {
              <div class="area draft" [style.left.px]="dragBox.left" [style.top.px]="dragBox.top"
              [style.width.px]="dragBox.width" [style.height.px]="dragBox.height"></div>
            }
            @if (pending) {
              <div class="pending" [style.left.%]="pending.x / natural.w * 100" [style.top.%]="pending.y / natural.h * 100"></div>
            }
            @if (pending?.area) {
              <div class="area draft"
                [style.left.%]="pending.area.x / natural.w * 100" [style.top.%]="pending.area.y / natural.h * 100"
              [style.width.%]="pending.area.w / natural.w * 100" [style.height.%]="pending.area.h / natural.h * 100"></div>
            }
          }
        </div>
      </div>
    } @else {
      <div class="ws-empty map-empty">
        <h2>No drawing to map on</h2>
        <p>Add a 2D drawing image on the Models & drawings tab, then place tags on it here.</p>
      </div>
    }
    `,
    styles: [`
    .map { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 8px; }
    .map__frame { position: relative; line-height: 0; user-select: none; }
    .map__frame.placing { cursor: crosshair; }
    .map__frame img { width: 100%; height: auto; display: block; }
    .marker { position: absolute; width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%;
      border: 2px solid var(--dd-surface); box-shadow: 0 0 0 1px rgba(0,0,0,0.35); cursor: pointer; padding: 0; line-height: normal; z-index: 2; }
    .placing .marker { pointer-events: none; }   /* while placing, clicks go to the drawing */
    .marker.selected { width: 22px; height: 22px; margin: -11px 0 0 -11px; box-shadow: 0 0 0 3px color-mix(in srgb, var(--dd-primary) 45%, transparent); }
    .marker__label { position: absolute; left: 18px; top: -4px; white-space: nowrap; font-size: 0.72rem; font-weight: 600;
      background: rgba(255,255,255,0.9); padding: 1px 5px; border-radius: 3px; color: var(--dd-ink); pointer-events: none; }
    .area { position: absolute; border: 2px solid; border-radius: 3px; pointer-events: none; z-index: 1; }
    .area.selected { border-width: 3px; }
    .area.draft { border: 2px dashed var(--dd-primary); background: color-mix(in srgb, var(--dd-primary) 10%, transparent); }
    .pending { position: absolute; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%; background: var(--dd-primary);
      border: 3px solid var(--dd-surface); box-shadow: 0 0 0 2px var(--dd-primary); z-index: 3; }
    .map-empty { margin: 0; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class DataMapComponent {
  @Input() imageUrl: string;
  @Input() markers: MapMarker[] = [];
  @Input() selectedId: string;
  /** 'point' or 'area' while placing a tag; null otherwise. */
  @Input() placing: 'point' | 'area' | null = null;
  /** The position being placed (shown until the tag is saved or cancelled). */
  @Input() pending: MapPlacement | null = null;
  @Output() select = new EventEmitter<string>();
  @Output() placed = new EventEmitter<MapPlacement>();
  @ViewChild('frame') frame: ElementRef<HTMLElement>;
  natural: { w: number, h: number };
  drag: { x0: number, y0: number, x1: number, y1: number } | null = null;

  get areaMarkers(): MapMarker[] { return this.markers.filter(m => m.area); }

  get dragBox() {
    const d = this.drag;
    return { left: Math.min(d.x0, d.x1), top: Math.min(d.y0, d.y1), width: Math.abs(d.x1 - d.x0), height: Math.abs(d.y1 - d.y0) };
  }

  tint(colour: string): string {
    const c = (colour || '#4456f9').replace('#', '');
    const [r, g, b] = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16));
    return `rgba(${r}, ${g}, ${b}, 0.12)`;
  }

  onLoad(e: Event): void {
    const img = e.target as HTMLImageElement;
    this.natural = { w: img.naturalWidth, h: img.naturalHeight };
  }

  private local(e: MouseEvent): { x: number, y: number } {
    const r = this.frame.nativeElement.getBoundingClientRect();
    return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), y: Math.max(0, Math.min(r.height, e.clientY - r.top)) };
  }

  /** Screen position in the frame to image pixels. */
  private toImage(p: { x: number, y: number }): { x: number, y: number } {
    const r = this.frame.nativeElement.getBoundingClientRect();
    return { x: Math.round(p.x / r.width * this.natural.w), y: Math.round(p.y / r.height * this.natural.h) };
  }

  down(e: MouseEvent): void {
    if (!this.placing || !this.natural || e.button !== 0) { return; }
    e.preventDefault();
    const p = this.local(e);
    this.drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  }

  move(e: MouseEvent): void {
    if (!this.drag) { return; }
    const p = this.local(e);
    this.drag = { ...this.drag, x1: p.x, y1: p.y };
  }

  up(e: MouseEvent): void {
    if (!this.drag) { return; }
    const box = this.dragBox;
    this.drag = null;
    if (this.placing === 'area' && box.width > 6 && box.height > 6) {
      const a = this.toImage({ x: box.left, y: box.top });
      const b = this.toImage({ x: box.left + box.width, y: box.top + box.height });
      this.placed.emit({ x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2), area: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y } });
    } else if (this.placing === 'point') {
      this.placed.emit(this.toImage(this.local(e)));
    }
  }

  cancelDrag(): void { this.drag = null; }
}
