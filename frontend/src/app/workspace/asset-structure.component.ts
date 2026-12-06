import { ChangeDetectionStrategy, Component, Input, OnChanges, SimpleChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { TasksService } from '../services/tasks.service';
import { OrgContextService } from '../services/org-context.service';
import { TURBINE_TYPES } from './turbine-model.component';

/** Wind turbine classes (the Wind pack's): described by their type and sizes. */
export const TURBINE_CLASSES = ['wind-turbine', 'floating-wind-turbine'];

/**
 * What an offshore or wind structure is, in the asset's Details (its facts, not an inspection's): a wind turbine's type
 * and sizes and its tower (functions/src/api/turbine-models.ts: kept on the asset, its 3D model made from them), an
 * offshore turbine's substructure (api/subsea-map.ts), a jacket's structure (api/jacket-map.ts). The maps drawn from
 * them are on the Tags & data map; what each inspection's flight found (the rotor's pose, the photos placed) is on the
 * turbine's 3D model in Models & drawings.
 */
@Component({
    selector: 'app-asset-structure',
    template: `
    @if (isTurbine) {
      <div class="st" data-part="turbine-setup">
        <h3>Turbine</h3>
        <p class="hint">{{ turbineHint }}</p>
        @if (t) {
          <div class="row">
            <label>Type <select class="field" [ngModelOptions]="{ standalone: true }" [(ngModel)]="type" (ngModelChange)="pickType($event)" [disabled]="!canEdit" aria-label="Turbine type" data-part="turbine-type">
              <option [ngValue]="null">{{ form.type && !type ? form.type : 'Pick a type, or give its sizes' }}</option>
              @for (x of types; track x.name) { <option [ngValue]="x">{{ x.name }}</option> }
            </select></label>
            <label>Rotor <input class="field num" type="number" min="5" max="320" step="0.1" [ngModelOptions]="{ standalone: true }" [(ngModel)]="form.rotorDiameter" [readonly]="!canEdit" data-part="rotor"> m</label>
            <label>Hub height <input class="field num" type="number" min="5" max="250" step="0.1" [ngModelOptions]="{ standalone: true }" [(ngModel)]="form.hubHeight" [readonly]="!canEdit" data-part="hub"> m</label>
            <button type="button" class="link" (click)="more = !more">{{ more ? 'Fewer sizes' : 'More sizes' }}</button>
          </div>
          @if (more) {
            <div class="row">
              <label>Blade length <input class="field num" type="number" step="0.1" [ngModelOptions]="{ standalone: true }" [(ngModel)]="form.bladeLength" [readonly]="!canEdit" data-part="blade-length"> m</label>
              <label>Widest chord <input class="field num" type="number" step="0.01" [ngModelOptions]="{ standalone: true }" [(ngModel)]="form.maxChord" [readonly]="!canEdit"> m</label>
              <label>Blade root <input class="field num" type="number" step="0.01" [ngModelOptions]="{ standalone: true }" [(ngModel)]="form.rootDiameter" [readonly]="!canEdit"> m</label>
              <label>Tower foot <input class="field num" type="number" step="0.01" [ngModelOptions]="{ standalone: true }" [(ngModel)]="form.towerBaseDiameter" [readonly]="!canEdit"> m</label>
              <label>Tower top <input class="field num" type="number" step="0.01" [ngModelOptions]="{ standalone: true }" [(ngModel)]="form.towerTopDiameter" [readonly]="!canEdit"> m</label>
            </div>
          }
          <div class="row">
            <label>Tower flanges at <input class="field wide" [ngModelOptions]="{ standalone: true }" [(ngModel)]="form.flanges" placeholder="e.g. 21.6, 45.0, 68.2" [readonly]="!canEdit" aria-label="Flange heights" data-part="tower-flanges"> m above the foot</label>
            <label>Door faces <input class="field num" type="number" min="0" max="360" [ngModelOptions]="{ standalone: true }" [(ngModel)]="form.door" placeholder="—" [readonly]="!canEdit" aria-label="Door bearing" data-part="tower-door"> °</label>
          </div>
          <div class="row foot">
            <span class="status" data-part="turbine-model-status">
              @if (t.modelsOn === false) { 3D models are switched off for this kind of asset: the sizes are kept for the maps. }
              @else if (t.model) { 3D model: {{ t.model.title || 'Turbine from its sizes' }}{{ modelState(t.model.status) }} }
              @else if (t.sizes) { No 3D model yet: Save makes it. }
              @else { Give at least its rotor and hub height: Save then makes its 3D model. }
              @if (!hasPlace && t.modelsOn !== false) { <span class="warn"> Give its latitude and longitude above to place drone photos on it.</span> }
            </span>
          </div>
        } @else { <p class="hint">Loading…</p> }
      </div>
    }
    @if (isOffshoreTurbine) {
      <div class="st" data-part="substructure-setup">
        <h3>Substructure</h3>
        <p class="hint">Its foundation below the tower: elevations in metres to the datum, negative below it. It draws the turbine's subsea map.</p>
        @if (sub) {
          <div class="row">
            <label>Datum <select class="field small" [ngModelOptions]="{ standalone: true }" [(ngModel)]="sub.datum" [disabled]="!canEdit"><option value="LAT">LAT</option><option value="MSL">MSL</option></select></label>
            <label title="The transition piece's top: the tower's bottom flange">Interface <input class="field num" type="number" step="0.1" [ngModelOptions]="{ standalone: true }" [(ngModel)]="sub.interface" [readonly]="!canEdit" data-part="subsea-interface"> m</label>
            <label>Transition piece bottom <input class="field num" type="number" step="0.1" [ngModelOptions]="{ standalone: true }" [(ngModel)]="sub.tpBottom" placeholder="none" [readonly]="!canEdit"> m</label>
            <label>Seabed <input class="field num" type="number" step="0.1" [ngModelOptions]="{ standalone: true }" [(ngModel)]="sub.seabed" [readonly]="!canEdit" data-part="subsea-seabed"> m</label>
            <label>Pile Ø <input class="field num" type="number" step="0.1" min="0" [ngModelOptions]="{ standalone: true }" [(ngModel)]="sub.diameter" [readonly]="!canEdit" data-part="subsea-diameter"> m</label>
          </div>
          <div class="row">
            <label>Boat landing faces <input class="field num" type="number" min="0" max="360" [ngModelOptions]="{ standalone: true }" [(ngModel)]="sub.boatLanding" placeholder="none" [readonly]="!canEdit"> °</label>
            <label title="name@bearing, e.g. J1@60, J2@300">J-tubes <input class="field wide" [ngModelOptions]="{ standalone: true }" [(ngModel)]="sub.jTubesText" placeholder="J1@60, J2@300" [readonly]="!canEdit" data-part="subsea-jtubes"></label>
            <label>Anodes at <input class="field wide" [ngModelOptions]="{ standalone: true }" [(ngModel)]="sub.anodesText" placeholder="-12, -20" [readonly]="!canEdit" data-part="subsea-anodes"> m</label>
          </div>
          <div class="row foot">
            <span class="status">{{ subSaved ? 'Described.' : 'Not described yet: example values, saved once you change them.' }}</span>
          </div>
        } @else { <p class="hint">Loading…</p> }
      </div>
    }
    @if (isJacket) {
      <div class="st" data-part="jacket-setup">
        <h3>Jacket</h3>
        <p class="hint">Its structure: the map names its faces and members from it (Row A, Row 1, D2a…), elevations in metres to the datum.</p>
        @if (jk) {
          <div class="row">
            <label>Legs <select class="field small" [ngModelOptions]="{ standalone: true }" [(ngModel)]="jk.legs" [disabled]="!canEdit" data-part="jacket-legs"><option [ngValue]="4">4</option><option [ngValue]="3">3</option></select></label>
            <label>Bracing <select class="field small" [ngModelOptions]="{ standalone: true }" [(ngModel)]="jk.bracing" [disabled]="!canEdit" data-part="jacket-bracing"><option value="X">X</option><option value="K">K</option><option value="single">Single diagonal</option></select></label>
            <label>Datum <select class="field small" [ngModelOptions]="{ standalone: true }" [(ngModel)]="jk.datum" [disabled]="!canEdit"><option value="LAT">LAT</option><option value="MSL">MSL</option></select></label>
            <label>Seabed <input class="field num" type="number" step="0.1" [ngModelOptions]="{ standalone: true }" [(ngModel)]="jk.seabed" [readonly]="!canEdit" data-part="jacket-seabed"> m</label>
            <label>Leg spacing: top <input class="field num" type="number" step="0.1" min="0" [ngModelOptions]="{ standalone: true }" [(ngModel)]="jk.topSpacing" [readonly]="!canEdit" data-part="jacket-top"> m, seabed
              <input class="field num" type="number" step="0.1" min="0" [ngModelOptions]="{ standalone: true }" [(ngModel)]="jk.bottomSpacing" [readonly]="!canEdit" data-part="jacket-bottom"> m</label>
          </div>
          <div class="row">
            <span class="lbl">Framing levels (top first)</span>
            @for (l of jk.levels; track $index; let i = $index) {
              <span class="lv"><input class="field name" [ngModelOptions]="{ standalone: true }" [(ngModel)]="l.name" [readonly]="!canEdit" [attr.aria-label]="'Level ' + (i + 1) + ' name'">
                <input class="field num" type="number" step="0.1" [ngModelOptions]="{ standalone: true }" [(ngModel)]="l.elevation" [readonly]="!canEdit" [attr.aria-label]="'Level ' + (i + 1) + ' elevation'" [attr.data-level]="i"> m
                @if (canEdit && jk.levels.length > 2) { <button type="button" class="x" (click)="jk.levels.splice(i, 1)" [attr.aria-label]="'Remove level ' + (i + 1)">×</button> }</span>
            }
            @if (canEdit && jk.levels.length < 12) { <button type="button" class="link" (click)="addLevel()" data-act="jacket-add-level">Add a level</button> }
          </div>
          <div class="row foot">
            <span class="status">{{ jkSaved ? 'Described: ' + members + ' members named.' : 'Not described yet: example values, saved once you change them.' }}</span>
          </div>
        } @else { <p class="hint">Loading…</p> }
      </div>
    }`,
    styles: [`
    .st { border-top: 1px solid var(--dd-line); padding-top: 12px; margin-top: 4px; }
    .st h3 { font-size: 0.95rem; font-weight: 600; margin: 0 0 6px; }
    .st .row { display: flex; align-items: center; gap: 10px 16px; flex-wrap: wrap; margin-bottom: 10px; padding: 0 14px; }
    .st label { font-size: 0.84rem; color: var(--dd-ink-2); display: inline-flex; align-items: center; gap: 6px; }
    .field { font: inherit; font-size: 0.88rem; padding: 6px 8px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); min-width: 200px; }
    .field.num { min-width: 0; width: 90px; } .field.small { min-width: 0; } .field.wide { min-width: 220px; } .field.name { min-width: 0; width: 70px; }
    .hint { font-size: 0.82rem; color: var(--dd-ink-2); margin: 0 0 12px; max-width: 100ch; }
    .lbl { font-size: 0.82rem; color: var(--dd-ink-2); width: 100%; }
    .lv { display: inline-flex; align-items: center; gap: 4px; font-size: 0.82rem; }
    .x { border: 0; background: none; cursor: pointer; color: var(--dd-ink-2); font-size: 1rem; }
    .link { border: 0; background: none; padding: 0; font: inherit; font-size: 0.84rem; color: var(--dd-primary); cursor: pointer; }
    .foot { justify-content: space-between; padding-bottom: 6px; }
    .status { font-size: 0.82rem; color: var(--dd-ink-2); } .warn { color: var(--dd-watch); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AssetStructureComponent implements OnChanges {
  @Input() asset: any;
  @Input() canEdit = false;
  types = TURBINE_TYPES;
  type: { name: string, rotor: number } | null = null;
  t: any = null;                    // GET /assets/:id/turbine
  form: any = {};
  more = false;
  sub: any = null; subSaved = false;
  jk: any = null; jkSaved = false; members = 0;
  private tSnap = ''; private subSnap = ''; private jkSnap = '';
  private loadedFor = '';

  constructor(private backend: BackendService, private tasks: TasksService, private toastr: ToastrService, private org: OrgContextService) { }

  private get cls(): string | null { return this.org.classOf(this.asset)?.id || this.asset?.assetClass || null; }

  get turbineHint(): string {
    return 'Its type and sizes, from its data sheet. They draw the turbine\'s blade, tower and nacelle maps'
      + (this.t?.modelsOn === false ? '.' : ' and make its 3D model, on which each inspection\'s drone photos and findings are placed.');
  }
  get isTurbine(): boolean { return TURBINE_CLASSES.includes(this.cls); }
  /** An offshore turbine on a foundation other than a jacket (a jacket foundation is described as a jacket). */
  get isOffshoreTurbine(): boolean { const f = this.asset?.foundation; return this.isTurbine && !!f && f !== 'onshore' && f !== 'jacket'; }
  get isJacket(): boolean { return this.cls === 'jacket' || (this.isTurbine && this.asset?.foundation === 'jacket'); }
  get hasPlace(): boolean {
    const a = this.asset, lat = Number(a?.latitude), lon = Number(a?.longitude);
    return a?.latitude !== null && a?.latitude !== undefined && a?.latitude !== '' && Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0);
  }

  ngOnChanges(_: SimpleChanges): void {
    const key = `${this.asset?.id}|${this.cls}|${this.asset?.foundation}`;
    if (!this.asset?.id || key === this.loadedFor) { return; }
    this.loadedFor = key;
    const api = this.backend.platformApi.models;
    if (this.isTurbine) { this.loadTurbine(); }
    if (this.isOffshoreTurbine) {
      api.substructure(this.asset.id).then(r => {
        const s = r.substructure;
        this.subSaved = !!s;
        this.sub = s ? { ...s, jTubesText: (s.jTubes || []).map((j: any) => `${j.name}@${j.bearing}`).join(', '), anodesText: (s.anodes || []).join(', ') }
          : { datum: 'LAT', interface: 18, tpBottom: -6, seabed: -28, diameter: 7, boatLanding: null, jTubesText: '', anodesText: '' };
        this.subSnap = JSON.stringify(this.sub);
      }).catch(e => this.toastr.error(e?.message || 'Could not read it', 'Substructure'));
    }
    if (this.isJacket) {
      api.jacket(this.asset.id).then(r => {
        const j = r.jacket;
        this.jkSaved = !!j; this.members = (r.members || []).length;
        this.jk = j ? { ...j, levels: j.levels.map((l: any) => ({ ...l })) }
          : { legs: 4, bracing: 'X', datum: 'LAT', seabed: -50, topSpacing: 12, bottomSpacing: 20,
              levels: [{ name: 'L1', elevation: 10 }, { name: 'L2', elevation: -12 }, { name: 'L3', elevation: -30 }, { name: 'L4', elevation: -48 }] };
        this.jkSnap = JSON.stringify(this.jk);
      }).catch(e => this.toastr.error(e?.message || 'Could not read it', 'Jacket'));
    }
  }

  private loadTurbine(): void {
    this.backend.platformApi.models.turbineOfAsset(this.asset.id).then(r => {
      this.t = r;
      const s = r.sizes || {};
      this.form = { ...s, type: r.type || null, flanges: (r.tower?.flanges || []).join(', '), door: r.tower?.doorBearing ?? null };
      this.type = this.types.find(x => x.name === r.type) || null;
      this.more = ['bladeLength', 'maxChord', 'rootDiameter', 'towerBaseDiameter', 'towerTopDiameter'].some(k => s[k] !== undefined);
      this.tSnap = JSON.stringify(this.form);
    }).catch(e => this.toastr.error(e?.message || 'Could not read it', 'Turbine'));
  }

  pickType(x: { name: string, rotor: number } | null): void {
    this.form.type = x?.name || null;
    if (x) { this.form.rotorDiameter = x.rotor; }
  }

  modelState(s: string | null): string {
    return s === 'ready' ? '' : s === 'failed' ? ' (could not be made)' : s ? ' (being made…)' : '';
  }

  /** What the page's Save saves here: the parts changed since they were read (their names, for the page's message).
   *  A part that can't be saved rejects with { part, message }. */
  async save(): Promise<string[]> {
    const done: string[] = [];
    if (this.isTurbine && this.t && JSON.stringify(this.form) !== this.tSnap) { await this.saveTurbine(); done.push('turbine'); }
    if (this.isOffshoreTurbine && this.sub && JSON.stringify(this.sub) !== this.subSnap) { await this.saveSub(); done.push('substructure'); }
    if (this.isJacket && this.jk && JSON.stringify(this.jk) !== this.jkSnap) { await this.saveJacket(); done.push('jacket'); }
    return done;
  }

  private failed(part: string) { return (e: any) => { throw { part, message: e?.message || 'Could not save it' }; }; }

  private async saveTurbine(): Promise<void> {
    const f = this.form, sizes: Record<string, number> = {};
    for (const k of ['rotorDiameter', 'hubHeight', 'bladeLength', 'maxChord', 'rootDiameter', 'towerBaseDiameter', 'towerTopDiameter']) {
      const v = f[k];
      if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) { sizes[k] = Number(v); }
    }
    if (!sizes.rotorDiameter || !sizes.hubHeight) { throw { part: 'turbine', message: 'Give the turbine\'s rotor and hub height (or pick its type)' }; }
    const flanges = String(f.flanges || '').split(/[,;\s]+/).filter(Boolean).map(Number);
    const door = f.door === null || f.door === undefined || String(f.door) === '' ? null : Number(f.door);
    const r = await this.backend.platformApi.models.setTurbineOfAsset(this.asset.id, { type: f.type || null, sizes, tower: { flanges, doorBearing: door } })
      .catch(this.failed('turbine'));
    if (r.modelId && r.made !== 'same') {
      this.tasks.followOnly({ title: `3D model: ${this.asset.assetName || 'turbine'}`, link: ['/dashboard/assets', this.asset.id, 'models'] },
                            'model-tiling', `models/${r.modelId}`);
    }
    this.loadTurbine();
  }

  private async saveSub(): Promise<void> {
    const e = this.sub;
    const nOrNull = (v: any) => v === null || v === undefined || String(v) === '' ? null : Number(v);
    const jTubes = String(e.jTubesText || '').split(/[,;]+/).map(x => x.trim()).filter(Boolean).map(x => {
      const [name, b] = x.includes('@') ? x.split('@') : ['', x];
      return { name: name.trim(), bearing: Number(b) };
    });
    const anodes = String(e.anodesText || '').split(/[,;\s]+/).filter(Boolean).map(Number);
    await this.backend.platformApi.models.setSubstructure(this.asset.id, { datum: e.datum, interface: Number(e.interface), tpBottom: nOrNull(e.tpBottom),
      seabed: Number(e.seabed), diameter: Number(e.diameter), boatLanding: nOrNull(e.boatLanding), jTubes, anodes }).catch(this.failed('substructure'));
    this.subSaved = true; this.subSnap = JSON.stringify(this.sub);
  }

  addLevel(): void {
    const ls = this.jk.levels, last = ls[ls.length - 1];
    ls.push({ name: `L${ls.length + 1}`, elevation: Math.round((Number(last?.elevation) || 0) - 15) });
  }

  private async saveJacket(): Promise<void> {
    const e = this.jk;
    const body = { ...e, legs: Number(e.legs), seabed: Number(e.seabed), topSpacing: Number(e.topSpacing), bottomSpacing: Number(e.bottomSpacing),
                   levels: e.levels.map((l: any) => ({ name: l.name, elevation: Number(l.elevation) })) };
    const r = await this.backend.platformApi.models.setJacket(this.asset.id, body).catch(this.failed('jacket'));
    this.jkSaved = true; this.members = (r.members || []).length; this.jkSnap = JSON.stringify(this.jk);
  }
}
