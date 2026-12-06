import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { TasksService } from '../services/tasks.service';

/** Turbine types by their rotor's diameter (in the type's name): a start, the hub's height still to give. */
export const TURBINE_TYPES: { name: string, rotor: number }[] = [
  { name: 'Vestas V90', rotor: 90 }, { name: 'Vestas V100', rotor: 100 }, { name: 'Vestas V110', rotor: 110 }, { name: 'Vestas V112', rotor: 112 },
  { name: 'Vestas V117', rotor: 117 }, { name: 'Vestas V126', rotor: 126 }, { name: 'Vestas V136', rotor: 136 }, { name: 'Vestas V150', rotor: 150 },
  { name: 'Vestas V162', rotor: 162 }, { name: 'Nordex N117', rotor: 117 }, { name: 'Nordex N131', rotor: 131 }, { name: 'Nordex N149', rotor: 149 },
  { name: 'Nordex N163', rotor: 163 }, { name: 'Siemens Gamesa G87', rotor: 87 }, { name: 'Siemens Gamesa G90', rotor: 90 },
  { name: 'Siemens Gamesa G97', rotor: 97 }, { name: 'Siemens Gamesa G114', rotor: 114 }, { name: 'Siemens Gamesa SG 132', rotor: 132 },
  { name: 'Siemens Gamesa SG 145', rotor: 145 }, { name: 'Senvion MM92', rotor: 92.5 }, { name: 'Enercon E-82', rotor: 82 },
  { name: 'Enercon E-115', rotor: 115 }, { name: 'Enercon E-138', rotor: 138 }, { name: 'GE 2.x-116', rotor: 116 }, { name: 'GE 2.x-120', rotor: 120 },
  { name: 'Acciona AW82', rotor: 82 }, { name: 'Ecotècnia ECO80', rotor: 80 }, { name: 'Nordtank NTK 500/41', rotor: 41 },
  { name: 'Siemens Gamesa SG 8.0-167', rotor: 167 }, { name: 'Vestas V164', rotor: 164 }, { name: 'GE Haliade-X 220', rotor: 220 }, { name: 'Vestas V236', rotor: 236 },
];

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const PART_TEXT: Record<string, string> = { A: 'blade A', B: 'blade B', C: 'blade C', tower: 'tower', nacelle: 'nacelle' };

/**
 * A wind turbine's model from its specification and the drone photos placed on it (step D1; functions/src/api/
 * turbine-models.ts, services/photogrammetry/turbine): under a turbine model's view, what it was made from, its
 * photos placed (how well, the model drawn over some of them), and each inspection's pose: the way the rotor faced,
 * where blade A was, the pitch. The turbine's type, sizes and tower are the asset's, given in its Details
 * (asset-structure.component.ts), which makes the model.
 */
@Component({
    selector: 'app-turbine-model',
    template: `
    @if (model?.turbine; as t) {
      @if (visits.length > 1) {
        <div class="add__row visits" data-part="turbine-visits">
          <label>Inspection <select class="field" [ngModel]="model.id" (ngModelChange)="visit.emit($event)" aria-label="Which inspection's visit of the turbine" data-part="turbine-visit">
            @for (v of visits; track v.id) { <option [ngValue]="v.id">{{ visitName(v) }}</option> }
          </select></label>
          <span class="hint">The rotor stands differently on each visit: each inspection's photos are placed on the turbine posed for that flight.</span>
        </div>
      }
      <div class="quality" data-part="turbine-spec">
        <b>Turbine from its sizes</b>
        <span>rotor {{ t.spec?.rotorDiameter }} m · hub {{ t.spec?.hubHeight }} m · blades {{ round1(t.spec?.bladeLength) }} m</span>
        <span [title]="'The rotor faces ' + t.spec?.yaw + '° (from north)'">rotor facing {{ compass(t.spec?.yaw) }}</span>
        <span>blade A at {{ round0(t.spec?.azimuth) }}° from up · pitch {{ round0(t.spec?.pitch) }}°</span>
        @if (canEdit) { <button type="button" class="link" (click)="openChange()" data-part="turbine-change" title="Which way the rotor faced, where blade A was and the pitch, on this inspection's flight">Change the pose</button> }
        <a class="link" [routerLink]="['/dashboard/assets', asset?.id, 'details']" title="The turbine's type, sizes and tower are the asset's: in its Details">Sizes in Details</a>
      </div>
      @if (changing) {
        <form class="add" (ngSubmit)="saveChange()">
          <div class="add__row sizes">
            <label>Rotor faces <input class="field num" name="yaw" type="number" step="0.1" [(ngModel)]="form.yaw"> °</label>
            <label>Blade A <input class="field num" name="az" type="number" step="0.1" [(ngModel)]="form.azimuth"> ° from up</label>
            <label>Pitch <input class="field num" name="pitch" type="number" step="1" [(ngModel)]="form.pitch"> °</label>
          </div>
          <div class="add__row"><span class="spacer"></span>
            <button mat-button type="button" (click)="changing = false">Cancel</button>
            <button mat-flat-button class="save-button" type="submit" [disabled]="saving">{{ saving ? 'Saving…' : 'Make it again' }}</button>
          </div>
        </form>
      }
      <div class="quality" data-part="turbine-photos">
        @if (model.cameras; as c) {
          @if (c.status === 'ready' && t.fit; as f) {
            <b>{{ c.align ? 'Photos placed through ' + (c.align.title || 'a photogrammetry model') : 'Photos placed from the drone\\'s records' }}</b>
            <span>{{ c.count }} photos{{ c.dataSetName ? ' in ' + c.dataSetName : '' }}</span>
            <span [class.warn]="f.quality?.onModel < c.count * 0.6" title="Photos whose centre looks at the model as fitted">{{ f.quality?.onModel }} look at the model ({{ f.quality?.medianMissDeg }}° off, median)</span>
            @if (f.quality?.withRange) { <span title="Photos with the range finder's distance to their centre">{{ f.quality.withRange }} with a range, {{ f.quality.rangeOffM }} m off the model</span> }
            <span>{{ partsText(f.quality?.byPart) }}</span>
            @if (f.site?.scale) { <span title="The photogrammetry model's units to metres, from the hub's height and the ground">scale {{ f.site.scale }}</span> }
            @for (n of f.notes || []; track n) { <span class="note">{{ n }}</span> }
          } @else if (c.status === 'failed') {
            <b>Photos</b><span class="error" data-part="turbine-photos-error">{{ c.error }}</span>
          } @else if (c.status) {
            <b>Photos</b><span>{{ (c.step || 'Waiting to start') }}…</span>
          }
        } @else {
          <span>No photos placed on it yet.</span>
        }
        @if (canEdit && !busy) {
          <button type="button" class="link" (click)="openPlace()" data-part="turbine-place">{{ model.cameras?.status === 'ready' ? 'Place photos again' : 'Place a data set\\'s photos on it' }}</button>
          @if (model.cameras?.status === 'ready') {
            <button type="button" class="link" (click)="openPlace(true)" data-part="turbine-place-other">Place another inspection's photos</button>
          }
          @if (model.cameras?.status === 'ready') {
            <button type="button" class="link" (click)="turnRound()" data-part="turbine-turn" title="Fit the photos again with the rotor facing the other way (its pressure side faces the wind)">Turn the rotor round</button>
            <button type="button" class="link" (click)="nextBlade()" data-part="turbine-rename" title="The blades' letters moved on by one, to match the turbine's own marking">Call the next blade A</button>
          }
        }
      </div>
      @if (placing) {
        <form class="add" (ngSubmit)="place()" data-part="turbine-place-form">
          <div class="add__row">
            <select class="field" name="proj" [(ngModel)]="placing.projectId" (ngModelChange)="loadSets($event)" aria-label="Inspection">
              <option [ngValue]="null">Which inspection's photos…</option>
              @for (p of projects; track p.id) { <option [ngValue]="p.id">{{ p.name }}</option> }
            </select>
            @if (placing.projectId) {
              <select class="field" name="set" [(ngModel)]="placing.dataSet" aria-label="Data set" data-part="turbine-place-set">
                <option [ngValue]="null">{{ placing.sets.length ? 'Which data set…' : 'No data set of photos' }}</option>
                @for (d of placing.sets; track d.path) { <option [ngValue]="d.path">{{ d.name }}</option> }
              </select>
            }
            @if (buildsOf(placing.projectId).length) {
              <select class="field" name="how" [(ngModel)]="placing.from" aria-label="Placed from" data-part="turbine-place-how">
                <option [ngValue]="null">From the drone's records (GPS, gimbal)</option>
                @for (b of buildsOf(placing.projectId); track b.id) { <option [ngValue]="b.id">Through the photogrammetry model {{ b.title || '' }}</option> }
              </select>
            }
            <label>Rotor faces <input class="field num" name="yaw" type="number" step="0.1" min="0" max="360" [(ngModel)]="placing.yaw" placeholder="find out"> °</label>
            <label>Blade A <input class="field num" name="az" type="number" step="0.1" min="0" max="360" [(ngModel)]="placing.azimuth" placeholder="find out"> ° from up</label>
          </div>
          <p class="hint">Each photo is placed from its GPS, its gimbal's angles and, on drones that have one, its range finder; the turbine's
            heading, its blades' positions and the GPS's offset are fitted to them. Give the way the rotor faces (the turbine's SCADA has it)
            when the photos were all taken from one side, as with zoom grids from a hover. Photos without GPS: build a 3D model from them
            (photogrammetry) and place them through it: the ground gives up and the hub's height the scale; north isn't known.</p>
          <div class="add__row"><span class="spacer"></span>
            <button mat-button type="button" (click)="placing = null">Cancel</button>
            <button mat-flat-button class="save-button" type="submit" [disabled]="!(placing.dataSet || placing.from) || saving" data-act="turbine-place-go">Place them</button>
          </div>
        </form>
      }
      @if (checks.length) {
        <div class="checks" data-part="turbine-checks" aria-label="The model drawn over some of the photos">
          @for (k of checks; track k.url) {
            <button type="button" (click)="big = k" [title]="k.name + ': ' + partText(k.part)"><img [src]="k.url" [alt]="'The model over ' + k.name" loading="lazy"><span>{{ partText(k.part) }}</span></button>
          }
        </div>
      }
      @if (nudgeCount && canEdit && !busy) {
        <p class="hint" data-part="turbine-nudges">{{ nudgeCount }} capture{{ nudgeCount === 1 ? '' : 's' }} nudged by hand.
          <button type="button" class="link" (click)="undoAll()" data-act="turbine-unnudge-all">Undo the nudges</button></p>
      }
      @if (big) {
        @if (!nudging) {
          <div class="big" role="dialog" aria-label="The model over a photo" (click)="big = null">
            <img [src]="big.url" [alt]="'The model over ' + big.name">
            <div class="cap">{{ big.name }} · {{ partText(big.part) }}{{ big.nudged ? ' · nudged' : '' }} · click to close
              @if (big.layer && canEdit && !busy) {
                <button type="button" class="biglink" (click)="$event.stopPropagation(); startNudge()" data-act="turbine-nudge"
                  title="Drag the model onto the turbine in the photo: this capture's camera angles are corrected and its photos placed again">Nudge</button>
                @if (big.nudged) { <button type="button" class="biglink" (click)="$event.stopPropagation(); undoCapture()" data-act="turbine-unnudge">Undo its nudge</button> }
              }
            </div>
          </div>
        } @else {
          <div class="big nudge" role="dialog" aria-label="Nudge the model onto the photo" data-part="turbine-nudge-view">
            <div class="stage" #stage tabindex="0" (pointerdown)="dragFrom($event)" (pointermove)="dragMove($event)" (pointerup)="dragEnd()" (pointercancel)="dragEnd()"
                 (keydown)="nudgeKey($event)" aria-label="Drag the model, or move it with the arrow keys">
              <img class="photo" [src]="big.photo" [alt]="big.name" draggable="false" (load)="stageReady()">
              <img class="layer" [src]="big.layer" alt="The model" draggable="false" [style.transform]="'translate(' + shift.x + 'px,' + shift.y + 'px)'">
            </div>
            <div class="cap">Drag the coloured model onto the turbine in the photo (or use the arrow keys), then save: this capture's photos are placed again with the turbine kept where it is.
              <button type="button" class="biglink" (click)="nudging = false; big = null">Cancel</button>
              <button type="button" class="biglink strong" [disabled]="saving || (!shift.x && !shift.y)" (click)="saveNudge()" data-act="turbine-nudge-save">Save the nudge</button>
            </div>
          </div>
        }
      }
    }`,
    styles: [`
    .add { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 14px 16px; margin-top: 6px; }
    .add__row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 6px; }
    .add label { font-size: 0.82rem; color: var(--dd-ink-2); display: inline-flex; align-items: center; gap: 6px; }
    .field { font: inherit; font-size: 0.86rem; padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); min-width: 200px; }
    .field.num { min-width: 0; width: 90px; }
    .visits { margin-top: 6px; } .visits .hint { margin: 0; }
    .sizes { margin-top: 8px; }
    .spacer { flex: 1; }
    .hint { font-size: 0.78rem; color: var(--dd-ink-2); margin: 6px 0; max-width: 100ch; }
    .quality { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline; font-size: 0.78rem; color: var(--dd-ink-2); margin-top: 6px; }
    .quality b { color: var(--dd-ink); font-weight: 600; } .quality .warn { color: var(--dd-watch); font-weight: 600; }
    .quality .note { font-style: italic; } .error { color: var(--dd-critical); }
    .link { border: 0; background: none; padding: 0; font: inherit; font-size: 0.8rem; color: var(--dd-primary); cursor: pointer; }
    .checks { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
    .checks button { border: 1px solid var(--dd-line); border-radius: 4px; padding: 0; background: var(--dd-surface); cursor: zoom-in; position: relative; }
    .checks img { display: block; height: 96px; width: auto; border-radius: 4px; }
    .checks span { position: absolute; left: 4px; bottom: 4px; font-size: 0.7rem; background: var(--dd-surface); color: var(--dd-ink); padding: 1px 6px; border-radius: 8px; }
    .big { position: fixed; inset: 0; background: rgba(0,0,0,.8); display: flex; flex-direction: column; align-items: center; justify-content: center; z-index: 1000; cursor: zoom-out; padding: 16px; }
    .big img { max-width: 100%; max-height: calc(100% - 40px); }
    .big .cap { color: #fff; font-size: 0.82rem; margin-top: 8px; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; justify-content: center; max-width: 100ch; text-align: center; }
    .biglink { border: 1px solid rgba(255,255,255,.6); background: none; color: #fff; border-radius: 4px; padding: 3px 10px; font: inherit; font-size: 0.8rem; cursor: pointer; }
    .biglink.strong { background: var(--dd-primary); border-color: var(--dd-primary); color: var(--dd-on-primary); }
    .biglink:disabled { opacity: .5; cursor: default; }
    .big.nudge { cursor: default; }
    .stage { position: relative; max-width: 100%; max-height: calc(100% - 70px); overflow: hidden; cursor: grab; touch-action: none; outline: none; }
    .stage:focus-visible { box-shadow: 0 0 0 2px var(--dd-primary); }
    .stage .photo { display: block; max-width: 100%; max-height: calc(100vh - 110px); user-select: none; }
    .stage .layer { position: absolute; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; user-select: none; }
    .save-button { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); min-width: 110px; }
    .save-button[disabled] { background: var(--dd-raised); color: var(--dd-ink-3); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TurbineModelComponent implements OnChanges {
  @Input() asset: any;
  @Input() model: any;
  @Input() projects: any[] = [];
  @Input() canEdit = false;
  /** The turbine model and its visits (each inspection's posed copy), the turbine model first. */
  @Input() visits: any[] = [];
  /** Photogrammetry models of the asset (ready): photos placed through their cameras. */
  @Input() builds: any[] = [];
  /** A visit to show (its id): picked, or made by placing another inspection's photos. */
  @Output() visit = new EventEmitter<string>();

  form: any = { pitch: 0 };
  saving = false;
  changing = false;
  placing: { projectId: string | null, sets: any[], dataSet: string | null, yaw: number | null, azimuth: number | null, from: string | null } | null = null;
  checks: { name: string, part: string, url: string, layer?: string, photo?: string, nudged?: boolean }[] = [];
  big: { name: string, part: string, url: string, layer?: string, photo?: string, nudged?: boolean } | null = null;
  nudgeCount = 0;
  nudging = false;
  shift = { x: 0, y: 0 };
  private drag: { x: number, y: number, sx: number, sy: number } | null = null;
  @ViewChild('stage') stage: ElementRef<HTMLElement>;
  private checksFor = '';

  constructor(private backend: BackendService, private tasks: TasksService, private toastr: ToastrService) { }



  get busy(): boolean { return ['queued', 'processing'].includes(this.model?.cameras?.status); }

  ngOnChanges(_: SimpleChanges): void {
    // the check pictures again when the fit changed
    const f = this.model?.turbine?.fit;
    const stamp = `${this.model?.id}|${f?.at?.toMillis?.() || f?.at?.seconds || ''}|${f?.checks?.length || 0}`;
    if (f?.checks?.length && stamp !== this.checksFor) {
      this.checksFor = stamp;
      this.backend.platformApi.models.turbineChecks(this.model.id).then(r => { this.checks = r.checks; this.nudgeCount = r.nudges || 0; }).catch(() => this.checks = []);
    } else if (!f?.checks?.length) {
      this.checks = []; this.nudgeCount = 0;
    }
  }

  private spec(f: any): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(f || {})) {
      if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) { out[k] = Number(v); }
    }
    return out;
  }

  openChange(): void {
    const s = this.model?.turbine?.spec || {};
    this.form = { yaw: s.yaw, azimuth: s.azimuth, pitch: s.pitch };
    this.changing = !this.changing;
  }

  private change(spec: Record<string, number>, done?: string): Promise<void> {
    this.saving = true;
    return this.backend.platformApi.models.changeTurbine(this.model.id, { spec })
      .then(() => {
        this.saving = false; this.changing = false;
        this.tasks.followOnly({ title: `3D model: ${this.model.title || 'turbine'}`, link: ['/dashboard/assets', this.asset.id, 'models'] }, 'model-tiling', `models/${this.model.id}`);
        if (done) { this.toastr.success(done, 'Turbine model'); }
      })
      .catch(e => { this.saving = false; this.toastr.error(e?.message || 'Could not change it', 'Turbine model'); });
  }

  saveChange(): void { this.change(this.spec(this.form)); }

  /** The letters moved on: blade B is called A (its azimuth is A's now). */
  nextBlade(): void {
    const az = Number(this.model?.turbine?.spec?.azimuth) || 0;
    this.change({ azimuth: (az + 120) % 360 }, 'The blades\' letters moved on by one: the findings are placed again');
  }

  /** Fitted again with the rotor facing the other way. */
  turnRound(): void {
    const c = this.model?.cameras;
    const yaw = ((Number(this.model?.turbine?.spec?.yaw) || 0) + 180) % 360;
    if (!c?.dataSet) { return; }
    this.send({ dataSet: c.dataSet, yaw, azimuth: null, from: c.align?.modelId || null });
  }

  /** Its photos placed (again), or (other) another inspection's: its own visit of the turbine. */
  openPlace(other = false): void {
    const ds = other ? null : this.model?.cameras?.dataSet || null;
    const mine = ds ? String(ds).split('/')[1] : null;
    const placed = new Set(this.visits.map(v => this.projectOf(v)).filter(Boolean));
    const choices = (this.projects || []).filter(p => !other || !placed.has(p.id));
    const projectId = mine || (choices.length === 1 ? choices[0].id : null);
    this.placing = { projectId, sets: [], dataSet: ds, yaw: other ? null : this.model?.cameras?.given?.yaw ?? null, azimuth: null,
                     from: other ? null : this.model?.cameras?.align?.modelId || null };
    if (projectId) { this.loadSets(projectId); }
  }

  /** The inspection a turbine model's (or visit's) photos are of. */
  projectOf(m: any): string | null { return String(m?.cameras?.dataSet || '').split('/')[1] || m?.visitProject || null; }
  visitName(m: any): string {
    const p = this.projectOf(m);
    const name = p ? (this.projects || []).find(x => x.id === p)?.name || 'An inspection' : 'No photos placed yet';
    return m.cameras?.status && m.cameras.status !== 'ready' ? `${name} (${m.cameras.status === 'failed' ? 'failed' : 'placing…'})` : name;
  }
  /** The asset's photogrammetry models built from this inspection's photos. */
  buildsOf(projectId: string | null): any[] {
    return projectId ? (this.builds || []).filter(b => String(b.reconstruction?.dataSet || '').split('/')[1] === projectId) : [];
  }

  loadSets(projectId: string | null): void {
    if (!this.placing) { return; }
    this.placing.sets = [];
    // photos without GPS place best through a photogrammetry model of them, when there is one
    this.placing.from = this.buildsOf(projectId).some(b => b.id === this.placing.from) ? this.placing.from : (this.buildsOf(projectId)[0]?.id || null);
    if (!projectId) { this.placing.dataSet = null; return; }
    this.backend.dataSetsOf(projectId).then(s => {
      if (!this.placing) { return; }
      this.placing.sets = s.filter(d => !d.dataType || ['rgb', 'visual', 'thermal'].includes(d.dataType));
      if (this.placing.dataSet && !this.placing.sets.some(d => d.path === this.placing.dataSet)) { this.placing.dataSet = null; }
    }).catch(() => null);
  }

  place(): void {
    const p = this.placing;
    if (!p?.dataSet && !p?.from) { return; }
    this.send({ dataSet: p.dataSet, yaw: p.yaw, azimuth: p.azimuth, from: p.from });
  }

  private send(b: { dataSet: string | null, yaw: number | null, azimuth: number | null, from?: string | null }): void {
    this.saving = true;
    const body: any = b.from ? { from: b.from } : { dataSet: b.dataSet };
    if (b.yaw !== null && b.yaw !== undefined && String(b.yaw) !== '') { body.yaw = Number(b.yaw); }
    if (b.azimuth !== null && b.azimuth !== undefined && String(b.azimuth) !== '') { body.azimuth = Number(b.azimuth); }
    const api = this.backend.platformApi.models;
    (b.from ? api.alignTurbine(this.model.id, body) : api.placeTurbinePhotos(this.model.id, body))
      .then(r => {
        this.saving = false; this.placing = null;
        const id = r?.modelId || this.model.id;
        this.tasks.followOnly({ title: `Photos onto ${this.model.title || 'the turbine'}`, link: ['/dashboard/assets', this.asset.id, 'models'] },
                              'turbine-photos', `models/${id}`);
        if (id !== this.model.id) { this.visit.emit(id); }
      })
      .catch(e => { this.saving = false; this.toastr.error(e?.message || 'Could not start', 'Photos'); });
  }

  // ---------- nudging a capture on its check picture (D3)
  startNudge(): void { this.shift = { x: 0, y: 0 }; this.nudging = true; }
  stageReady(): void { setTimeout(() => this.stage?.nativeElement.focus()); }
  dragFrom(e: PointerEvent): void {
    this.drag = { x: e.clientX, y: e.clientY, sx: this.shift.x, sy: this.shift.y };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  }
  dragMove(e: PointerEvent): void {
    if (this.drag) { this.shift = { x: this.drag.sx + e.clientX - this.drag.x, y: this.drag.sy + e.clientY - this.drag.y }; }
  }
  dragEnd(): void { this.drag = null; }
  nudgeKey(e: KeyboardEvent): void {
    const step = e.shiftKey ? 10 : 1;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (d[e.key]) { e.preventDefault(); this.shift = { x: this.shift.x + d[e.key][0], y: this.shift.y + d[e.key][1] }; }
    if (e.key === 'Escape') { this.nudging = false; this.big = null; }
  }
  saveNudge(): void {
    const el = this.stage?.nativeElement, big = this.big;
    if (!el || !big) { return; }
    const r = el.getBoundingClientRect();
    this.nudge({ photo: big.name, dx: this.shift.x / r.width, dy: this.shift.y / r.height }, 'Nudged: its photos are being placed again');
  }
  undoCapture(): void { if (this.big) { this.nudge({ photo: this.big.name, clear: true }, 'Its nudge undone: the photos are being placed again'); } }
  undoAll(): void { this.nudge({ clearAll: true }, 'The nudges undone: the photos are being placed again'); }
  private nudge(body: any, done: string): void {
    this.saving = true;
    this.backend.platformApi.models.nudgeTurbine(this.model.id, body)
      .then(() => {
        this.saving = false; this.nudging = false; this.big = null;
        this.toastr.success(done, 'Turbine model');
        this.tasks.followOnly({ title: `Photos onto ${this.model.title || 'the turbine'}`, link: ['/dashboard/assets', this.asset.id, 'models'] },
                              'turbine-photos', `models/${this.model.id}`);
      })
      .catch(e => { this.saving = false; this.toastr.error(e?.message || 'Could not nudge it', 'Turbine model'); });
  }

  compass(deg: any): string {
    const d = ((Number(deg) || 0) % 360 + 360) % 360;
    return `${COMPASS[Math.round(d / 45) % 8]} (${Math.round(d)}°)`;
  }
  round0(v: any): number { return Math.round(Number(v) || 0); }
  round1(v: any): number { return Math.round((Number(v) || 0) * 10) / 10; }
  partText(p: string): string { return PART_TEXT[p] || p; }
  partsText(by: Record<string, number> | null | undefined): string {
    return Object.entries(by || {}).filter(([, n]) => n > 0).map(([k, n]) => `${PART_TEXT[k] || k} ${n}`).join(' · ');
  }
}
