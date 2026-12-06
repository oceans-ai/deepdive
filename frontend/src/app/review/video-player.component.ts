import { Component, ElementRef, EventEmitter, HostListener, Input, OnChanges, Output, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { take } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { Geometry } from './geometry';

/** A frame captured from the video, with what was marked on it (review-workspace builds these). */
export interface VideoFrame {
  item: any;                       // the frame's evidence item
  time: number;                    // seconds into the video
  findings: { id: string, label: string, colour: string, geometry: Geometry }[];
  tags: { id: string, name: string }[];
}

/** How long around a frame's time its tags and findings show while the video plays. */
const HOLD_S = 1;

/**
 * The review workspace's video player, with its own controls so captured frames can be marked on the progress bar
 * (coloured by their worst finding; click to go there) and full screen keeps what is drawn over the video: while
 * playing past a frame, its tags and findings.
 */
@Component({
    selector: 'app-video-player',
    template: `
    <div class="vp" #box [class.full]="isFull">
      <div class="vp__stage" (click)="toggle()">
        <video #vid [src]="record.fileUrl" crossorigin="anonymous" [poster]="record.posterImage" preload="metadata"
          (loadedmetadata)="meta()" (durationchange)="durationKnown()" (timeupdate)="tick()" (seeked)="tick()" (progress)="loadedTo()"
        (play)="playing = true" (pause)="playing = false" (ended)="playing = false" (volumechange)="muted = vid.muted"></video>
        @for (f of active; track f) {
          @if (spaceOf(f); as sp) {
            <svg class="vp__ov" [attr.viewBox]="'0 0 ' + sp.w + ' ' + sp.h" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
              @for (s of f.findings; track s) {
                <ng-container>
                  @if (s.geometry.shape === 'circle' && s.geometry.circle) {
                    <circle [attr.cx]="s.geometry.circle.cx" [attr.cy]="s.geometry.circle.cy"
                      [attr.r]="s.geometry.circle.r" [attr.stroke]="s.colour" />
                  }
                  @if (s.geometry.shape === 'point') {
                    <circle class="pt" [attr.cx]="s.geometry.points[0]" [attr.cy]="s.geometry.points[1]" [attr.r]="sp.w / 160" [attr.fill]="s.colour" />
                  }
                  @if (s.geometry.shape === 'line') {
                    <polyline [attr.points]="pts(s.geometry)" [attr.stroke]="s.colour" />
                  }
                  @if (s.geometry.shape === 'rectangle' || s.geometry.shape === 'polygon') {
                    <polygon [attr.points]="pts(s.geometry)" [attr.stroke]="s.colour" />
                  }
                  <text [attr.x]="s.geometry.points[0]" [attr.y]="s.geometry.points[1] - sp.h / 100" [attr.font-size]="sp.h / 32" [attr.fill]="s.colour">{{ s.label }}</text>
                </ng-container>
              }
            </svg>
          }
        }
        @if (active.length) {
          <div class="vp__now">
            @for (f of active; track f) {
              @for (t of f.tags; track t) {
                <span class="tag"><mat-icon>sell</mat-icon>{{ t.name }}</span>
              }
              <button type="button" class="open" (click)="openFrame.emit(f.item); $event.stopPropagation()">Frame at {{ clock(f.time) }} · open</button>
            }
          </div>
        }
        @if (!playing && !t) {
          <mat-icon class="vp__big">play_circle</mat-icon>
        }
      </div>
    
      <div class="vp__ctl">
        <div class="vp__track" role="slider" aria-label="Position in the video" [attr.aria-valuemin]="0" [attr.aria-valuemax]="duration | number:'1.0-1'"
          [attr.aria-valuenow]="t | number:'1.0-1'" [attr.aria-valuetext]="clock(t)" tabindex="0" (keydown)="trackKey($event)"
          (pointerdown)="dragStart($event)" (pointermove)="dragMove($event)" (pointerup)="dragEnd($event)" (pointercancel)="dragEnd($event)"
          [title]="frames.length ? 'Marks are captured frames: click one to go there, double-click to open it' : ''">
          <div class="rail"></div>
          <div class="buf" [style.width.%]="pct(buffered)"></div>
          <div class="played" [style.width.%]="pct(t)"></div>
          @if (duration) {
            @for (f of frames; track f) {
              <button type="button" class="mark" [style.left.%]="pct(f.time)" [style.background]="markColour(f)"
                [class.on]="active.includes(f)" [attr.aria-label]="markText(f)" [title]="markText(f)"
              (pointerdown)="$event.stopPropagation()" (click)="seek(f.time)" (dblclick)="openFrame.emit(f.item)"></button>
            }
          }
          <div class="knob" [style.left.%]="pct(t)"></div>
        </div>
        <div class="vp__row">
          <button type="button" class="ib" (click)="toggle()" [attr.aria-label]="playing ? 'Pause' : 'Play'" [title]="playing ? 'Pause' : 'Play'">
            <mat-icon>{{ playing ? 'pause' : 'play_arrow' }}</mat-icon></button>
            <button type="button" class="ib" (click)="stepFrame(-1)" aria-label="Back one frame" title="Back one frame"><mat-icon>skip_previous</mat-icon></button>
            <button type="button" class="ib" (click)="stepFrame(1)" aria-label="Forward one frame" title="Forward one frame"><mat-icon>skip_next</mat-icon></button>
            <span class="time">{{ clock(t, true) }} / {{ duration ? clock(duration) : '–:––' }}</span>
            <select class="speed" [ngModel]="rate" (ngModelChange)="setRate($event)" aria-label="Speed" title="Speed">
              @for (r of rates; track r) {
                <option [ngValue]="r">{{ r }}×</option>
              }
            </select>
            <span class="spacer"></span>
            @if (!readOnly) {
              <button mat-stroked-button color="primary" class="cap" (click)="capture.emit(vid)" [disabled]="capturing"
                title="Save this frame as an image, ready to mark findings on">
                <mat-icon>photo_camera</mat-icon> {{ capturing ? 'Capturing…' : 'Capture this frame' }}</button>
              }
              <button type="button" class="ib" (click)="vid.muted = !vid.muted" [attr.aria-label]="muted ? 'Sound on' : 'Mute'" [title]="muted ? 'Sound on' : 'Mute'">
                <mat-icon>{{ muted ? 'volume_off' : 'volume_up' }}</mat-icon></button>
                <button type="button" class="ib" (click)="fullScreen()" [attr.aria-label]="isFull ? 'Leave full screen' : 'Full screen'" [title]="isFull ? 'Leave full screen' : 'Full screen'">
                  <mat-icon>{{ isFull ? 'fullscreen_exit' : 'fullscreen' }}</mat-icon></button>
                </div>
              </div>
            </div>`,
    styles: [`
    :host { display: block; height: 100%; }
    .vp { display: flex; flex-direction: column; height: 100%; background: var(--dd-surface); }
    .vp.full { background: var(--dd-ink); }
    .vp__stage { position: relative; flex: 1; min-height: 0; background: var(--dd-ink); cursor: pointer; }
    .vp__stage video { width: 100%; height: 100%; display: block; background: var(--dd-ink); }
    .vp__ov { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .vp__ov polygon, .vp__ov polyline, .vp__ov circle { fill: none; stroke-width: 3; vector-effect: non-scaling-stroke; }
    .vp__ov circle.pt { stroke: #fff; stroke-width: 1.5; }
    .vp__ov text { font-family: var(--dd-font); font-weight: 600; paint-order: stroke; stroke: rgba(0, 0, 0, 0.6); stroke-width: 3px; }
    .vp__now { position: absolute; top: 8px; left: 8px; right: 8px; display: flex; flex-wrap: wrap; gap: 4px; pointer-events: none; }
    .vp__now .tag { display: inline-flex; align-items: center; gap: 3px; background: color-mix(in srgb, var(--dd-primary) 92%, transparent); color: #fff; border-radius: 12px; padding: 2px 9px 2px 6px; font-size: 0.78rem; }
    .vp__now .tag mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .vp__now .open { pointer-events: auto; border: none; background: rgba(255, 255, 255, 0.92); color: var(--dd-primary-hover); border-radius: 12px; padding: 2px 9px; font-size: 0.76rem; }
    .vp__big { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); font-size: 64px; width: 64px; height: 64px; color: rgba(255, 255, 255, 0.85); pointer-events: none; }
    .vp__ctl { flex: none; background: var(--dd-surface); padding: 4px 12px 2px; border-top: 1px solid var(--dd-line); }
    .vp__track { position: relative; height: 22px; cursor: pointer; touch-action: none; outline: none; }
    .vp__track:focus-visible .rail { box-shadow: 0 0 0 2px #c5cbf9; }
    .rail, .buf, .played { position: absolute; left: 0; top: 9px; height: 4px; border-radius: 2px; pointer-events: none; }
    .rail { right: 0; background: var(--dd-raised); } .buf { background: var(--dd-raised); } .played { background: var(--dd-primary); }
    .vp__track:hover .rail, .vp__track:hover .buf, .vp__track:hover .played { top: 8px; height: 6px; }
    .knob { position: absolute; top: 5px; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; background: var(--dd-primary); border: 2px solid var(--dd-surface);
            box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.2); pointer-events: none; }
    .mark { position: absolute; top: 3px; width: 8px; height: 16px; margin-left: -4px; border: 1.5px solid var(--dd-surface); border-radius: 3px; padding: 0; z-index: 1;
            box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.3); cursor: pointer; }
    .mark:hover, .mark.on { transform: scale(1.25); }
    .vp__row { display: flex; align-items: center; gap: 2px; min-height: 40px; }
    .ib { border: none; background: none; padding: 4px; line-height: 0; border-radius: 4px; color: var(--dd-ink); }
    .ib:hover { background: var(--dd-bg); color: var(--dd-primary); }
    .time { font-size: 0.8rem; color: var(--dd-ink); font-variant-numeric: tabular-nums; margin: 0 8px; white-space: nowrap; }
    .speed { border: 1px solid var(--dd-line); border-radius: 4px; font-size: 0.78rem; padding: 1px 2px; }
    .spacer { flex: 1; }
    .cap { margin-right: 6px; line-height: 32px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class VideoPlayerComponent implements OnChanges {
  @Input() record: any;
  @Input() frames: VideoFrame[] = [];
  @Input() readOnly = false;
  @Input() capturing = false;
  @Output() capture = new EventEmitter<HTMLVideoElement>();
  @Output() openFrame = new EventEmitter<any>();
  @ViewChild('vid') vid: ElementRef<HTMLVideoElement>;
  @ViewChild('box') box: ElementRef<HTMLElement>;

  t = 0;
  duration = 0;
  buffered = 0;
  playing = false;
  muted = false;
  isFull = false;
  rate = 1;
  rates = [0.25, 0.5, 1, 1.5, 2];
  private dragging = false;
  active: VideoFrame[] = [];
  /** Each frame image's pixel space (its medium copy's size), which its findings' shapes are in. */
  private spaces = new Map<string, { w: number, h: number }>();
  private asked = new Set<string>();

  constructor( private backend: BackendService) { }

  ngOnChanges(): void {
    (this.frames || []).forEach(f => {
      const id = f.item.source?.id;
      if (!id || this.asked.has(id)) { return; }
      this.asked.add(id);
      this.backend.getImage(id).pipe(take(1)).toPromise().then((d: any) => {
        const r: any = d || {};
        const m = r.mediumFileUrl && r.mediumFileSize;
        if (m?.width && m?.height) { this.spaces.set(id, { w: Number(m.width), h: Number(m.height) }); }
      }).catch(() => { });
    });
    this.tick();
  }

  meta(): void {
    const v = this.vid?.nativeElement;
    if (!v) { return; }
    if (isFinite(v.duration)) { this.duration = v.duration; }   // else (e.g. WebM recorded in a browser) once the browser knows it
    this.tick();
  }

  durationKnown(): void {
    const v = this.vid?.nativeElement;
    if (!v || !isFinite(v.duration) || !(v.duration > 0)) { return; }
    this.duration = v.duration;
  }

  tick(): void {
    this.t = this.vid?.nativeElement.currentTime || 0;
    const now = (this.frames || []).filter(f => Math.abs(f.time - this.t) <= HOLD_S && (f.tags.length || f.findings.length));
    if (now.length !== this.active.length || now.some((f, i) => f !== this.active[i])) { this.active = now; }
  }

  /** Go to a time (seconds), paused there so what was marked shows. */
  seek(time: number): void {
    const v = this.vid?.nativeElement;
    if (!v) { return; }
    v.pause();
    v.currentTime = Math.max(0, Math.min(time, v.duration || time));
  }

  // ---------- controls ----------

  toggle(): void {
    const v = this.vid?.nativeElement;
    if (!v) { return; }
    v.paused || v.ended ? v.play().catch(() => { }) : v.pause();
  }

  /** One frame back or forward (frame rate isn't known to the browser: 1/25 s). */
  stepFrame(d: number): void {
    const v = this.vid?.nativeElement;
    if (v) { this.seek(v.currentTime + d / 25); }
  }

  setRate(r: number): void { this.rate = r; if (this.vid) { this.vid.nativeElement.playbackRate = r; } }

  fullScreen(): void {
    // the player's box, not the video, so the tags and findings drawn over it stay in view
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => { }); } else { this.box?.nativeElement.requestFullscreen?.().catch(() => { }); }
  }

  @HostListener('document:fullscreenchange')
  fullScreenChanged(): void { this.isFull = !!document.fullscreenElement && document.fullscreenElement === this.box?.nativeElement; }

  loadedTo(): void {
    const b = this.vid?.nativeElement.buffered;
    this.buffered = b && b.length ? b.end(b.length - 1) : 0;
  }

  pct(time: number): number { return this.duration ? Math.max(0, Math.min(100, (time / this.duration) * 100)) : 0; }

  private timeAt(ev: PointerEvent): number {
    const box = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.max(0, Math.min(1, (ev.clientX - box.left) / box.width)) * this.duration;
  }

  dragStart(ev: PointerEvent): void {
    if (!this.duration) { return; }
    this.dragging = true;
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    this.seek(this.timeAt(ev));
  }

  dragMove(ev: PointerEvent): void { if (this.dragging) { this.seek(this.timeAt(ev)); } }

  dragEnd(ev: PointerEvent): void {
    this.dragging = false;
    (ev.currentTarget as HTMLElement).releasePointerCapture?.(ev.pointerId);
  }

  trackKey(ev: KeyboardEvent): void {
    const d = ({ ArrowLeft: -5, ArrowRight: 5, Home: -1e9, End: 1e9 } as any)[ev.key];
    if (d === undefined) { return; }
    ev.preventDefault(); ev.stopPropagation();   // the workspace's arrow keys move between items
    this.seek((this.vid?.nativeElement.currentTime || 0) + d);
  }

  /** A frame's pixel space: its medium copy's size, else the video's (frames are captured at the video's size). */
  spaceOf(f: VideoFrame): { w: number, h: number } {
    const v = this.vid?.nativeElement;
    return this.spaces.get(f.item.source?.id) || (v?.videoWidth ? { w: v.videoWidth, h: v.videoHeight } : null);
  }

  pts(g: Geometry): string {
    const out: string[] = [];
    for (let i = 0; i + 1 < g.points.length; i += 2) { out.push(`${g.points[i]},${g.points[i + 1]}`); }
    return out.join(' ');
  }

  markColour(f: VideoFrame): string { return f.findings[0]?.colour || (f.tags.length ? '#4456f9' : '#9aa3a6'); }

  markText(f: VideoFrame): string {
    const what = [...f.findings.map(x => x.label), ...f.tags.map(x => x.name)];
    return `${this.clock(f.time)}: ${what.length ? what.join(', ') : 'nothing marked'}`;
  }

  /** m:ss (with tenths when paused between seconds, e.g. stepping frames). */
  clock(s: number, tenths = false): string {
    const x = Math.max(0, Number(s) || 0);
    const n = tenths ? Math.floor(x) : Math.round(x);
    const base = `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
    return tenths && !this.playing && x % 1 > 0.05 ? `${base}.${Math.floor((x % 1) * 10)}` : base;
  }
}
