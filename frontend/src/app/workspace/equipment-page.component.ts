import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { EquipmentService } from '../services/equipment.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import {
  CALIBRATION_TEXT, calibrationState, Equipment, EquipmentKind, equipmentName, KINDS, kindOf, SENSOR_FIELDS, SENSOR_LABELS, SensorKind,
  specFieldsOf, TEMPLATES,
} from '../models/equipment';

/**
 * The organisation's equipment register (/dashboard/admin/equipment; models/equipment.ts): drones, cameras,
 * meters and ROVs by kind, with calibration state; added from a template of common equipment or from scratch, kept by
 * engineers and above. Opened with ?make=&model=&serial=&code= (Review's "Add it to the register" for a camera found
 * in uploaded images), it starts a new item with those.
 */
@Component({
    selector: 'app-equipment-page',
    template: `
    <div class="ws-page">
      <div class="ws-bar"><div><h1>Equipment</h1>
      <div class="ws-bar__sub">Drones, cameras and meters used on {{ org.terms.inspection.plural.toLowerCase() }}, with their specifications and calibration</div></div>
      @if (org.canEdit && !editing) {
        <button mat-flat-button color="primary" (click)="start()"><mat-icon>add</mat-icon> Add equipment</button>
      }</div>
      <div class="ws-body ws-form wide-form">
    
        @if (editing) {
          <section class="ws-form__section editor">
            <h2>{{ editing.id ? 'Change ' + name(editing) : 'New equipment' }}</h2>
            <div class="ws-form__grid">
              @if (!editing.id) {
                <div class="field"><label class="dlg-label">Start from</label>
                <select class="form-control" [(ngModel)]="templateKey" (ngModelChange)="useTemplate()" aria-label="Start from">
                  <option value="">Nothing: fill it in</option>
                  @for (t of templates; track t) {
                    <option [value]="t.model">{{ t.make }} {{ t.model }}</option>
                  }
                </select></div>
              }
              <div class="field"><label class="dlg-label">Kind</label>
              <select class="form-control" [(ngModel)]="editing.kind" aria-label="Kind">
                @for (k of kinds; track k.key) {
                  <option [value]="k.key">{{ k.label }}</option>
                }</select></div>
                <div class="field"><label class="dlg-label">Make</label><input class="form-control" [(ngModel)]="editing.make" aria-label="Make"></div>
                <div class="field"><label class="dlg-label">Model</label><input class="form-control" [(ngModel)]="editing.model" aria-label="Model"></div>
                <div class="field"><label class="dlg-label">Serial number</label><input class="form-control" [(ngModel)]="editing.serial" aria-label="Serial number"></div>
                <div class="field"><label class="dlg-label">Name (optional)</label><input class="form-control" [(ngModel)]="editing.name" aria-label="Name" placeholder="e.g. Drone 2"></div>
                <div class="field"><label class="dlg-label">Owned by</label>
                <select class="form-control" [(ngModel)]="ownerKey" aria-label="Owned by">
                  <option value="">{{ orgName }}</option>
                  @for (c of clients; track c) {
                    <option [value]="c.id">{{ c.companyName }} ({{ org.label('client').toLowerCase() }})</option>
                  }
                </select></div>
                <div class="field"><label class="dlg-label">Model as written in images</label>
                <input class="form-control" [(ngModel)]="codesText" aria-label="Model as written in images" placeholder="e.g. ZH20T">
                <div class="field-hint">Uploaded images naming this model are linked to it when no serial matches.</div></div>
                @for (s of specFields(editing.kind); track s) {
                  <div class="field"><label class="dlg-label">{{ s.label }}{{ s.unit ? ' (' + s.unit + ')' : '' }}</label>
                  <input class="form-control" [(ngModel)]="editing.specs[s.key]" [attr.aria-label]="s.label"></div>
                }
              </div>
              @if (editing.kind === 'camera') {
                <h3>Sensors</h3>
                @for (s of editing.sensors; track s; let i = $index) {
                  <div class="sensor">
                    <div class="sensor__head">
                      <select class="form-control sensor__kind" [(ngModel)]="s.kind" [attr.aria-label]="'Sensor ' + (i + 1)">
                        @for (k of sensorKinds; track k) {
                          <option [value]="k">{{ sensorLabel(k) }}</option>
                        }</select>
                        <button mat-icon-button type="button" (click)="editing.sensors.splice(i, 1)" [attr.aria-label]="'Remove sensor ' + (i + 1)"><mat-icon>close</mat-icon></button>
                      </div>
                      <div class="ws-form__grid">
                        @for (f of sensorFields(s.kind); track f) {
                          <div class="field"><label class="dlg-label">{{ f.label }}{{ f.unit ? ' (' + f.unit + ')' : '' }}</label>
                          <input class="form-control" [(ngModel)]="s[f.key]" [attr.aria-label]="sensorLabel(s.kind) + ' ' + f.label"></div>
                        }
                      </div>
                    </div>
                  }
                  <button mat-button color="primary" type="button" (click)="editing.sensors.push({ kind: 'thermal' })"><mat-icon>add</mat-icon> Sensor</button>
                }
                <h3>Calibration</h3>
                <div class="ws-form__grid">
                  <div class="field"><label class="dlg-label">Calibrated on</label><input class="form-control" type="date" [(ngModel)]="editing.calibration.date" aria-label="Calibrated on"></div>
                  <div class="field"><label class="dlg-label">Due</label><input class="form-control" type="date" [(ngModel)]="editing.calibration.due" aria-label="Calibration due"></div>
                  <div class="field"><label class="dlg-label">By</label><input class="form-control" [(ngModel)]="editing.calibration.by" aria-label="Calibrated by" placeholder="Laboratory or service centre"></div>
                  <div class="field"><label class="dlg-label">Certificate</label>
                  <div class="cert">
                    @if (editing.calibration.certificatePath) {
                      <a (click)="openCertificate(editing)" class="link">{{ editing.calibration.certificateName }}</a>
                    }
                    <label class="link">{{ certificateFile ? certificateFile.name : editing.calibration.certificatePath ? 'Replace' : 'Attach a PDF or image' }}
                      <input type="file" accept="application/pdf,image/*" hidden (change)="certificateFile = $any($event.target).files[0] || null"></label>
                    </div></div>
                  </div>
                  <div class="field wide"><label class="dlg-label">Note</label><textarea class="form-control" rows="2" [(ngModel)]="editing.note" aria-label="Note"></textarea></div>
                  <p class="hint">Template figures are the manufacturer's published ones: check them against the unit's datasheet and calibration certificate.</p>
                  <div class="ws-form__actions">
                    @if (editing.id) {
                      <button mat-button type="button" (click)="retire(editing, !editing.retired)">{{ editing.retired ? 'Back in use' : 'Retire' }}</button>
                    }
                    <span class="spacer"></span>
                    <button mat-button type="button" (click)="editing = null">Cancel</button>
                    <button mat-flat-button color="primary" type="button" [disabled]="!editing.make?.trim() || !editing.model?.trim() || saving" (click)="save()">
                    {{ saving ? 'Saving…' : 'Save' }}</button>
                  </div>
                </section>
              }
    
              @for (g of groups; track g) {
                <section class="ws-form__section">
                  <h2><mat-icon>{{ g.icon }}</mat-icon> {{ g.label }} ({{ g.items.length }})</h2>
                  <table class="grid-table">
                    <tr><th>Equipment</th><th>Serial</th><th>Owned by</th><th>Calibration</th><th></th></tr>
                    @for (e of g.items; track e) {
                      <tr class="eq-row">
                        <td><b>{{ name(e) }}</b>@if (e.name) {
                        <div class="muted">{{ e.make }} {{ e.model }}</div>
                      }</td>
                      <td>{{ e.serial || '—' }}</td>
                      <td>{{ ownerName(e) }}</td>
                      <td><span class="cal cal--{{ cal(e) }}"><mat-icon>{{ calIcon(e) }}</mat-icon>{{ calText(e) }}</span>
                      @if (e.calibration?.due) {
                        <div class="muted">due {{ e.calibration.due }}</div>
                      }</td>
                      <td class="actions">@if (org.canEdit) {
                        <button mat-button color="primary" (click)="edit(e)">Change</button>
                      }</td>
                    </tr>
                  }
                </table>
              </section>
            }
            @if (loaded && !groups.length && !editing) {
              <p class="hint">No equipment yet. Add the drones, cameras and meters your teams use: {{ org.terms.inspection.plural.toLowerCase() }}
              then record what was used, and its calibration.</p>
            }
            @if (retired.length) {
              <section class="ws-form__section">
                <h2>Retired ({{ retired.length }})</h2>
                <p class="hint">No longer offered. {{ org.terms.inspection.plural }} that used them keep their record.</p>
                @for (e of retired; track e) {
                  <div class="eq-retired">{{ name(e) }} @if (org.canEdit) {
                    <button mat-button color="primary" (click)="edit(e)">Change</button>
                  }</div>
                }
              </section>
            }
          </div>
        </div>`,
    styles: [`
    .ws-bar { display: flex; align-items: center; justify-content: space-between; }
    h2 mat-icon { vertical-align: middle; font-size: 20px; width: 20px; height: 20px; color: var(--dd-primary); }
    h3 { font-size: 0.86rem; font-weight: 600; margin: 14px 0 6px; }
    .field-hint { color: var(--dd-ink-2); font-size: 0.74rem; margin-top: 2px; }
    .sensor { border: 1px solid var(--dd-line); border-radius: 8px; padding: 8px 12px; margin-bottom: 8px; }
    .sensor__head { display: flex; align-items: center; gap: 8px; } .sensor__kind { width: 160px; }
    .cert { display: flex; gap: 12px; align-items: center; min-height: 34px; }
    .link { color: var(--dd-primary); cursor: pointer; text-decoration: underline; font-size: 0.84rem; margin: 0; }
    .spacer { flex: 1; } .ws-form__actions { display: flex; gap: 8px; align-items: center; }
    .muted { color: var(--dd-ink-2); font-size: 0.76rem; }
    .actions { text-align: right; }
    .cal { display: inline-flex; align-items: center; gap: 4px; font-size: 0.8rem; font-weight: 500; }
    .cal mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .cal--ok { color: var(--dd-ok); } .cal--due-soon { color: var(--dd-watch); } .cal--overdue { color: var(--dd-critical); } .cal--none { color: var(--dd-ink-2); }
    .eq-retired { font-size: 0.86rem; color: var(--dd-ink-2); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class EquipmentPageComponent implements OnInit, OnDestroy {
  /** The kinds the organisation's industry packs use (and the one being edited, if it is another's). */
  get kinds() {
    const mine = this.org.equipmentKinds;
    const k = this.editing?.kind;
    return k && !mine.some(x => x.key === k) ? [...mine, kindOf(k)] : mine;
  }
  private all: Equipment[] = [];
  /** The register by kind (any pack's kind: items of kinds the organisation no longer uses stay listed). */
  get groups(): { key: string, label: string, icon: string, items: Equipment[] }[] {
    // worked out again only when the register or the kinds change (the same objects otherwise: rows stay put)
    const key = KINDS.map(k => k.key).join();
    if (this.groupsOf[0] !== this.all || this.groupsOf[1] !== key) {
      this.groupsOf = [this.all, key];
      this.groupsList = KINDS.map(k => ({ ...k, items: this.all.filter(e => !e.retired && kindOf(e.kind).key === k.key) })).filter(g => g.items.length);
    }
    return this.groupsList;
  }
  private groupsOf: [Equipment[], string] = [null, ''];
  private groupsList: { key: string, label: string, icon: string, items: Equipment[] }[] = [];
  sensorKinds = Object.keys(SENSOR_LABELS) as SensorKind[];
  retired: Equipment[] = [];
  loaded = false;
  editing: Equipment = null;
  templateKey = '';
  ownerKey = '';
  codesText = '';
  certificateFile: File = null;
  saving = false;
  private destroy$ = new Subject<void>();

  constructor(private equipment: EquipmentService, public org: OrgContextService, private ui: UiService, private toastr: ToastrService,
              private route: ActivatedRoute, private router: Router) { }

  templates = TEMPLATES;
  get clients(): any[] { return this.ui.allCompanies || []; }
  get orgName(): string { return this.org.organisation?.name || 'Our organisation'; }

  ngOnInit(): void {
    this.equipment.items$.pipe(takeUntil(this.destroy$)).subscribe(all => {
      this.retired = all.filter(e => e.retired);
      this.all = all;
      this.loaded = this.equipment.loaded$.value;
    });
    const q = this.route.snapshot.queryParamMap;
    if (q.get('model') || q.get('code')) {
      this.start();
      const code = (q.get('code') || '').toUpperCase();
      const t = TEMPLATES.find(x => x.kind === (q.get('kind') || 'camera') && (x.modelCodes || []).includes(code));
      if (t) { this.templateKey = t.model; this.useTemplate(); }
      else { this.editing.make = q.get('make') || ''; this.editing.model = q.get('model') || code; this.codesText = code; }
      this.editing.kind = (q.get('kind') as EquipmentKind) || this.editing.kind;
      this.editing.serial = q.get('serial') || '';
    }
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  name(e: Equipment): string { return equipmentName({ ...e, serial: null }); }
  specFields(k: EquipmentKind) { return specFieldsOf(k); }
  sensorFields(k: SensorKind) { return SENSOR_FIELDS[k] || []; }
  sensorLabel(k: SensorKind) { return SENSOR_LABELS[k]; }
  cal(e: Equipment) { return calibrationState(e.calibration); }
  calText(e: Equipment) { return CALIBRATION_TEXT[this.cal(e)]; }
  calIcon(e: Equipment) { return { ok: 'verified', 'due-soon': 'schedule', overdue: 'error', none: 'remove_circle_outline' }[this.cal(e)]; }
  ownerName(e: Equipment): string { return e.owner?.kind === 'client' ? (e.owner.name || 'A client') : this.orgName; }
  kindLabel(k: string) { return kindOf(k).label; }

  start(): void {
    this.editing = { domain: this.equipment.orgId, kind: 'camera', make: '', model: '', serial: '', name: '', specs: {}, sensors: [], calibration: {}, note: '' };
    this.templateKey = ''; this.ownerKey = ''; this.codesText = ''; this.certificateFile = null;
  }

  edit(e: Equipment): void {
    this.editing = JSON.parse(JSON.stringify({ specs: {}, sensors: [], calibration: {}, ...e }));
    this.templateKey = ''; this.certificateFile = null;
    this.ownerKey = e.owner?.kind === 'client' ? e.owner.clientId || '' : '';
    this.codesText = (e.modelCodes || []).join(', ');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  useTemplate(): void {
    const t = TEMPLATES.find(x => x.model === this.templateKey);
    if (!t || !this.editing) { return; }
    const keep = { serial: this.editing.serial, name: this.editing.name, calibration: this.editing.calibration, note: this.editing.note };
    this.editing = { ...JSON.parse(JSON.stringify(t)), domain: this.equipment.orgId, specs: { ...(t.specs || {}) }, sensors: JSON.parse(JSON.stringify(t.sensors || [])), ...keep };
    this.codesText = (t.modelCodes || []).join(', ');
  }

  async save(): Promise<void> {
    const e = this.editing;
    this.saving = true;
    try {
      const client = this.clients.find(c => c.id === this.ownerKey);
      e.owner = client ? { kind: 'client', clientId: client.id, name: client.companyName } : { kind: 'organisation', clientId: null, name: this.orgName };
      e.modelCodes = this.codesText.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
      e.make = e.make.trim(); e.model = e.model.trim(); e.serial = (e.serial || '').trim();
      e.calibration = { date: e.calibration?.date || null, due: e.calibration?.due || null, by: e.calibration?.by || '',
                        certificatePath: e.calibration?.certificatePath || null, certificateName: e.calibration?.certificateName || null };
      if (e.kind !== 'camera') { e.sensors = []; }
      const id = await this.equipment.save(e);
      if (this.certificateFile) {
        const path = await this.equipment.uploadCertificate(id, this.certificateFile);
        await this.equipment.save({ ...e, id, calibration: { ...e.calibration, certificatePath: path, certificateName: this.certificateFile.name } });
      }
      this.toastr.success('', `${this.name(e)} saved`);
      this.editing = null;
      if (this.route.snapshot.queryParamMap.keys.length) { this.router.navigate([], { queryParams: {}, replaceUrl: true }); }
    } catch (err) {
      this.toastr.error('', `Could not save: ${err?.message || err}`);
    }
    this.saving = false;
  }

  retire(e: Equipment, retired: boolean): void {
    this.equipment.setRetired(e.id, retired).then(() => { this.toastr.info('', `${this.name(e)} ${retired ? 'retired' : 'back in use'}`); this.editing = null; })
      .catch(err => this.toastr.error('', err?.message || 'Could not change it'));
  }

  openCertificate(e: Equipment): void {
    this.equipment.certificateUrl(e.calibration.certificatePath).then(url => window.open(url, '_blank'));
  }
}
