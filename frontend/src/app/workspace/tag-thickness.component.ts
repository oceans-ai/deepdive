import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { take } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';

/** An asset's thickness (the API's), kept for a short while: Review asks for it at every finding and photo. */
const cache = new Map<string, { at: number, value: Promise<any> }>();
const KEEP_MS = 30_000;
export function thicknessOf(backend: BackendService, assetId: string): Promise<any> {
  const hit = cache.get(assetId);
  if (hit && Date.now() - hit.at < KEEP_MS) { return hit.value; }
  const value = backend.platformApi.thickness.ofAsset(assetId).catch(() => null);
  cache.set(assetId, { at: Date.now(), value });
  return value;
}

/** Each CML's UT at a glance, by tag: its latest reading and state, with the colour and words a marker shows
 *  (Tags & data, the Overview, 2D and 3D alike). States without a verdict (no tmin, one reading) give no colour. */
export interface UtGlance { state: string; value: number | null; date: string | null; colour: string | null; text: string; rate: number | null; life: number | null }
const UT_COLOUR: Record<string, string> = { 'below-tmin': '#c62828', due: '#e0a100', 'low-life': '#e0a100', ok: '#2e7d32' };
const UT_WORDS: Record<string, string> = { 'below-tmin': 'at or below tmin', due: 'measurement due', 'low-life': 'under 2 years left', ok: 'fine', 'no-tmin': 'no tmin given',
                                           'one-reading': 'one reading so far', 'no-reading': 'no reading yet' };
export function utByTag(d: any): Map<string, UtGlance> {
  const out = new Map<string, UtGlance>();
  if (!d?.cmls?.length) { return out; }
  const byTag = new Map((d.assessment?.cmls || []).map((a: any) => [a.tagId, a]));
  for (const c of d.cmls) {
    const a: any = byTag.get(c.id) || {};
    const rs = (d.readings || []).filter((r: any) => r.tagId === c.id).sort((x: any, y: any) => String(x.date).localeCompare(String(y.date)));
    const last = rs[rs.length - 1] || null;
    // fine by the schedule but under two years of life left: amber, as the UT box marks it (its "y left" in red)
    const life = a.remainingLife ?? null;
    const state = a.state === 'ok' && life !== null && life < 2 ? 'low-life' : (a.state || 'no-reading');
    const rates = [a.shortRate, a.longRate].filter((v: any) => v !== null && v !== undefined);
    const rate = rates.length ? Math.max(...rates) : null;
    // its latest PEC screening (issue #4): said beside the UT; a UT follow-up colours a CML without a verdict of its own
    const ps = (d.pec || []).filter((p: any) => p.tagId === c.id);
    const pec = ps[ps.length - 1] || null;
    const due = !!pec?.screen && !pec.followedUp;
    const pecText = pec ? ` · PEC ${pec.wallPercent ?? '—'} %${due ? ': UT follow-up' : pec.screen ? `: followed up with ${pec.followedUp.method}` : ''}` : '';
    const colour = UT_COLOUR[state] || (due ? '#e0a100' : null);
    out.set(c.id, { state, value: last?.value ?? null, date: last?.date ?? null, colour, rate, life,
                    text: `UT ${last ? last.value + ' mm' : '—'}${rate !== null ? `, ${rate} mm/y` : ''}: ${UT_WORDS[state] || state}${pecText}` });
  }
  return out;
}

/**
 * UT at this place (the CML links step): the CMLs at a finding's or a photo's tags, and those under them (a finding at
 * "Nozzle N3" shows N3-01), each with its readings over the inspections, tmin, the long- and short-term rates, the
 * remaining life and its state (functions/src/api/thickness.ts), the reading of the photo's own inspection marked.
 * One component wherever a place is looked at (Review's finding and photo panels), so they read the same.
 */
@Component({
  selector: 'app-tag-thickness',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (rows.length) {
      <div class="tt" data-part="tag-thickness">
        <div class="tt__head"><b>{{ title }}</b>
          <a [routerLink]="['/dashboard/assets', assetId, 'thickness']" class="tt__link">Thickness</a></div>
        @for (r of rows; track r.id) {
          <div class="tt__row" [attr.data-cml]="r.name" [attr.data-state]="r.state">
            <div class="tt__name"><b>{{ r.name }}</b>@if (r.component) { <span class="muted"> · {{ r.component }}</span> }</div>
            <div class="tt__vals">
              @if (r.here) {
                <!-- this inspection's own reading first (a photo's, a side of Compare); the latest beside it when newer -->
                <span class="tt__latest" data-part="tt-here" [title]="'Reading in this inspection, ' + r.here.date">{{ r.here.value }} mm</span>
                @if (r.latest && r.latest !== r.here) { <span class="muted">latest {{ r.latest.value }} mm ({{ r.latest.date }})</span> }
              } @else {
                <span class="tt__latest" [title]="'Latest reading, ' + (r.latest?.date || '')">{{ r.latest ? r.latest.value + ' mm' : '—' }}</span>
                @if (projectId) { <span class="muted">not measured in this inspection</span> }
              }
              <span class="muted">tmin {{ r.tmin ?? '—' }}{{ r.tmin !== null ? ' mm' : '' }}</span>
              @if (r.rate !== null) { <span class="muted">{{ r.rate }} mm/y</span> }
              @if (r.life !== null) { <span class="tt__life" [class.bad]="r.life < 2">{{ r.life }} y left</span> }
              @if (r.state === 'below-tmin') { <span class="tt__life bad">at or below tmin</span> }
            </div>
            @if (r.pec) {
              <!-- PEC screening (issue #4): an average wall through insulation, apart from the readings and rates above -->
              <div class="tt__pec" data-part="tt-pec" [attr.data-screen]="r.pec.screen && !r.pec.followedUp" [title]="'Pulsed eddy current, ' + r.pec.date + ': an average wall over ' + (r.pec.footprint ? r.pec.footprint + ' mm' : 'its footprint') + ', not used in the rates'">
                PEC {{ r.pec.wallPercent ?? '—' }} % ({{ r.pec.value }} mm avg, {{ r.pec.date }})@if (r.pec.screen && !r.pec.followedUp) { <span class="tt__life"> · UT follow-up</span> } @else if (r.pec.screen) { <span> · followed up with {{ r.pec.followedUp.method }} ({{ r.pec.followedUp.value }} mm)</span> }
              </div>
            }
            <svg class="tt__spark" viewBox="0 0 160 36" [attr.aria-label]="r.name + ' readings'">
              @if (r.tminY !== null) { <line x1="0" x2="160" [attr.y1]="r.tminY" [attr.y2]="r.tminY" class="tmin"></line> }
              <polyline [attr.points]="r.line" class="line"></polyline>
              @for (p of r.points; track $index) {
                <circle [attr.cx]="p.x" [attr.cy]="p.y" [attr.r]="p.here ? 4 : 2.5" [class.here]="p.here"><title>{{ p.date }}: {{ p.value }} mm{{ p.here ? ' (this inspection)' : '' }}</title></circle>
              }
            </svg>
          </div>
        }
      </div>
    }
  `,
  styles: [`.tt { margin-top: 10px; border: 1px solid var(--dd-line); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
    .tt__head { display: flex; justify-content: space-between; align-items: baseline; font-size: 0.86rem; } .tt__link { font-size: 0.8rem; color: var(--dd-primary); }
    .tt__row { display: grid; grid-template-columns: 1fr 160px; gap: 2px 10px; align-items: center; border-top: 1px solid var(--dd-line); padding-top: 6px; }
    .tt__name { font-size: 0.84rem; } .tt__vals { display: flex; gap: 8px; flex-wrap: wrap; font-size: 0.8rem; grid-column: 1; }
    .tt__spark { grid-column: 2; grid-row: 1 / span 2; width: 160px; height: 36px; }
    .tt__pec { grid-column: 1; font-size: 0.78rem; color: var(--dd-ink-2); }
    .tt__latest { font-weight: 700; } .muted { color: var(--dd-ink-2); } .tt__life { font-weight: 600; color: #b06200; } .tt__life.bad { color: #c62828; }
    .line { fill: none; stroke: var(--dd-primary); stroke-width: 1.5; } .tmin { stroke: #c62828; stroke-dasharray: 3 3; }
    circle { fill: var(--dd-primary); } circle.here { fill: #c2410c; stroke: #fff; stroke-width: 1; }`],
})
export class TagThicknessComponent implements OnChanges {
  @Input() assetId: string | null = null;
  /** The finding's or photo's tags: their CMLs and the CMLs under them are shown. */
  @Input() tagIds: string[] | null = null;
  /** The inspection the finding or photo is from: its reading marked. */
  @Input() projectId: string | null = null;
  @Input() title = 'UT at this place';
  rows: any[] = [];
  constructor(private backend: BackendService, private cd: ChangeDetectorRef) { }

  ngOnChanges(): void {
    const ids = this.tagIds || [];
    if (!this.assetId || !ids.length) { this.rows = []; return; }
    const assetId = this.assetId;
    Promise.all([thicknessOf(this.backend, assetId), new Promise<any[]>(res => this.backend.getAssetTags(assetId).pipe(take(1)).subscribe(t => res(t || []), () => res([])))])
      .then(([d, tags]) => {
        if (assetId !== this.assetId || !d?.cmls?.length) { this.rows = []; this.cd.markForCheck(); return; }
        // the tags given and everything under them
        const under = new Set<string>(ids);
        let grew = true;
        while (grew) { grew = false; for (const t of tags) { if (t.parentId && under.has(t.parentId) && !under.has(t.id)) { under.add(t.id); grew = true; } } }
        const byTag = new Map((d.assessment?.cmls || []).map((a: any) => [a.tagId, a]));
        this.rows = d.cmls.filter((c: any) => under.has(c.id)).slice(0, 12).map((c: any) => {
          const a: any = byTag.get(c.id) || {};
          const rs = (d.readings || []).filter((r: any) => r.tagId === c.id).sort((x: any, y: any) => String(x.date).localeCompare(String(y.date)));
          const tmin = a.tmin ?? null;
          const vals = rs.map((r: any) => r.value).concat(tmin !== null ? [tmin] : []);
          const hi = Math.max(...vals, 0), lo = Math.min(...vals, hi);
          const span = hi - lo || 1;
          const y = (v: number) => Math.round((4 + (hi - v) / span * 28) * 10) / 10;
          const x = (i: number) => rs.length > 1 ? Math.round(6 + i * 148 / (rs.length - 1)) : 80;
          const points = rs.map((r: any, i: number) => ({ x: x(i), y: y(r.value), value: r.value, date: r.date, here: !!this.projectId && r.projectId === this.projectId }));
          const rate = [a.shortRate, a.longRate].filter((v: any) => v !== null && v !== undefined);
          const ps = (d.pec || []).filter((p: any) => p.tagId === c.id);
          const pec = (this.projectId ? ps.filter((p: any) => p.projectId === this.projectId).pop() : null) || ps[ps.length - 1] || null;
          return { id: c.id, name: c.name, component: c.component, latest: rs[rs.length - 1] || null, tmin, pec,
                   here: this.projectId ? rs.find((r: any) => r.projectId === this.projectId) || null : null, state: a.state || 'no-reading',
                   rate: rate.length ? Math.max(...rate) : null, life: a.remainingLife ?? null, points,
                   line: points.map((p: any) => `${p.x},${p.y}`).join(' '), tminY: tmin !== null ? y(tmin) : null };
        });
        this.cd.markForCheck();
      });
  }
}
