import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { take } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';

/** An asset's sensors, kept a moment so the views of one page share one request. */
const cache = new Map<string, { at: number, p: Promise<any> }>();
export function sensorsOf(backend: BackendService, assetId: string): Promise<any> {
  const hit = cache.get(assetId);
  if (hit && Date.now() - hit.at < 30000) { return hit.p; }
  const p = backend.platformApi.environment.sensors(assetId);
  cache.set(assetId, { at: Date.now(), p });
  return p;
}
/** Forget an asset's sensors (one added, removed or given readings). */
export function forgetSensors(assetId: string): void { cache.delete(assetId); }

/**
 * The sensors at a tag (step E3a; functions/src/api/sensors.ts): on Tags & data map and Timeline › Trends, those at the
 * tag and the parts under it; in Review, those at a finding's tags and the parts they are in, read at the moment its
 * image was captured. Each with its reading (latest, or at that moment) and its hours around it; managed in the asset's
 * Overview › On-site sensors.
 */
@Component({
  selector: 'app-tag-sensors',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown.length || (!at && showEmpty && loaded)) {
      <div class="ts" data-part="tag-sensors">
        <div class="ts__head"><mat-icon>sensors</mat-icon><b>{{ title }}</b>
          <a class="ts__manage" [routerLink]="['/dashboard/assets', assetId, 'details']" fragment="sensors">{{ shown.length ? 'Manage' : 'Add one' }}</a></div>
        @if (!shown.length) { <p class="muted">No sensors here.</p> }
        @for (s of shown; track s.id) {
          <div class="ts__row" [attr.data-tag-sensor]="s.id">
            <div class="ts__what"><span class="nm">{{ s.name }}</span>
              <span class="muted">{{ s.label }}{{ s.tagId && s.tagId !== single ? ' · at ' + tagName(s.tagId) : '' }}</span></div>
            <span class="ts__val" [attr.data-value]="values[s.id]?.v ?? ''" [title]="values[s.id]?.tip || ''">
              {{ values[s.id] ? fmt(values[s.id].v) + ' ' + s.unit : '—' }}<span class="muted">{{ values[s.id]?.when ? ' ' + values[s.id].when : '' }}</span></span>
            <svg class="ts__chart" viewBox="0 0 160 30" preserveAspectRatio="none" aria-hidden="true">
              @if (charts[s.id]; as c) {
                <path [attr.d]="c.d" fill="none" stroke="var(--dd-primary)" stroke-width="1.4" vector-effect="non-scaling-stroke"></path>
                @if (c.mark !== null) { <line [attr.x1]="c.mark" [attr.x2]="c.mark" y1="0" y2="30" stroke="#c47300" stroke-width="1" vector-effect="non-scaling-stroke"></line> }
              }
            </svg>
          </div>
        }
      </div>
    }
  `,
  styles: [`.ts { border: 1px solid var(--dd-line); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; margin: 8px 0; background: var(--dd-surface); }
    .ts__head { display: flex; align-items: center; gap: 6px; font-size: .84rem; } .ts__head mat-icon { font-size: 16px; width: 16px; height: 16px; color: var(--dd-primary); }
    .ts__manage { margin-left: auto; font-size: .76rem; cursor: pointer; }
    .ts__row { display: flex; align-items: center; gap: 8px; font-size: .8rem; }
    .ts__what { flex: 1; min-width: 0; display: flex; flex-direction: column; } .nm { font-weight: 600; }
    .ts__val { white-space: nowrap; font-variant-numeric: tabular-nums; } .ts__chart { width: 120px; height: 28px; flex: none; }
    .muted { color: var(--dd-ink-2); font-size: .74rem; margin: 0; }`],
})
export class TagSensorsComponent implements OnChanges {
  @Input() assetId: string;
  /** The tags (empty or null: the asset as a whole, its sensors with no tag). */
  @Input() tagIds: string[] | null = null;
  /** 'below': at the tags and the parts under them (a tag's views); 'above': at them and the parts they are in (a finding). */
  @Input() scope: 'below' | 'above' = 'below';
  /** A moment (ISO): the readings then (a finding's capture), else the latest. */
  @Input() at: string | null = null;
  /** The moment is a camera's local time written as if UTC (images' capturedAt): read in the asset's zone. */
  @Input() atLocal = false;
  @Input() showEmpty = true;
  @Input() title = 'Sensors here';
  shown: any[] = [];
  loaded = false;
  values: Record<string, { v: number, when: string, tip: string }> = {};
  charts: Record<string, { d: string, mark: number | null }> = {};
  private tags: any[] = [];
  private key = '';
  get single(): string | null { return this.tagIds?.length === 1 ? this.tagIds[0] : null; }
  constructor(private backend: BackendService, private cd: ChangeDetectorRef) { }

  ngOnChanges(): void {
    if (!this.assetId) { return; }
    const key = JSON.stringify([this.assetId, this.tagIds, this.scope, this.at]);
    if (key === this.key) { return; }
    this.key = key;
    this.backend.getAssetTags(this.assetId).pipe(take(1)).subscribe(t => { this.tags = t || []; this.load(key); }, () => this.load(key));
  }

  private load(key: string): void {
    sensorsOf(this.backend, this.assetId).then(v => {
      if (key !== this.key) { return; }
      const want = this.wanted();
      this.zone = v?.zone || null;
      this.shown = (v?.sensors || []).filter((s: any) => want === null ? !s.tagId : !!s.tagId && want.has(s.tagId));
      this.loaded = true; this.values = {}; this.charts = {};
      this.cd.markForCheck();
      this.shown.forEach(s => this.read(s, key));
    }).catch(() => { this.loaded = true; this.cd.markForCheck(); });
  }

  /** The tags whose sensors show: the tags, and the parts under them (below) or they are in (above); null: none (the asset). */
  private wanted(): Set<string> | null {
    if (!this.tagIds?.length) { return null; }
    const out = new Set<string>(this.tagIds);
    if (this.scope === 'below') {
      const kids = new Map<string, string[]>();
      this.tags.forEach(t => { if (t.parentId) { (kids.get(t.parentId) || kids.set(t.parentId, []).get(t.parentId)!).push(t.id); } });
      const add = (id: string, n = 0) => (kids.get(id) || []).forEach(k => { if (!out.has(k) && n < 50) { out.add(k); add(k, n + 1); } });
      this.tagIds.forEach(id => add(id));
    } else {
      const byId = new Map(this.tags.map(t => [t.id, t]));
      this.tagIds.forEach(id => { let t = byId.get(id), n = 0; while (t?.parentId && n++ < 50) { out.add(t.parentId); t = byId.get(t.parentId); } });
    }
    return out;
  }

  private zone: string | null = null;
  /** A local time (its digits as if UTC) as the real moment in a zone, summer time included (capture.ts's localToUtc). */
  private utcOf(localMs: number, zone: string): number {
    const off = (ms: number) => {
      const p: any = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
        .formatToParts(new Date(ms)).reduce((o: any, x) => (o[x.type] = x.value, o), {});
      return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
    };
    const first = localMs - off(localMs);
    return localMs - off(first);
  }

  private read(s: any, key: string): void {
    const raw = this.at ? Date.parse(this.at) : null;
    const at = raw !== null && this.atLocal && this.zone ? this.utcOf(raw, this.zone) : raw;
    const to = at ? at + 3.5 * 86400000 : Date.now(), from = to - 7 * 86400000;
    this.backend.platformApi.environment.readings(s.id, new Date(from).toISOString(), new Date(Math.min(to, Date.now())).toISOString(), 'hour').then(r => {
      if (key !== this.key) { return; }
      const sum = s.measure === 'precip' || s.measure === 'rain';
      const pts = (r.points || []).map((p: any) => ({ t: Date.parse(p.t), v: sum ? p.sum : p.mean })).filter((p: any) => p.v !== null && p.v !== undefined);
      if (at) {
        // the hour of the moment, else the nearest within 3 hours
        const near = pts.slice().sort((a: any, b: any) => Math.abs(a.t + 1800000 - at) - Math.abs(b.t + 1800000 - at))[0];
        if (near && Math.abs(near.t + 1800000 - at) <= 3 * 3600000) {
          this.values[s.id] = { v: near.v, when: 'at capture', tip: `The hour ${new Date(near.t).toISOString().slice(0, 13).replace('T', ' ')}:00 UTC (${sum ? 'total' : 'mean'}), the image taken ${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC` };
        }
      } else if (s.last) {
        this.values[s.id] = { v: s.last.v, when: this.ago(s.last.t), tip: `Latest reading, ${s.last.t}` };
      }
      if (pts.length > 1) {
        const lo = Math.min(...pts.map((p: any) => p.v)), hi = Math.max(...pts.map((p: any) => p.v)), span = hi - lo || 1;
        const x = (t: number) => ((t - from) / (to - from) * 160);
        this.charts[s.id] = { d: pts.map((p: any, i: number) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${(28 - (p.v - lo) / span * 26).toFixed(1)}`).join(''),
                              mark: at ? x(at) : null };
      }
      this.cd.markForCheck();
    }).catch(() => null);
  }

  tagName(id: string): string { return this.tags.find(t => t.id === id)?.name || 'a tag'; }
  fmt(x: number): string { return Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2); }
  private ago(t: string): string {
    const m = Math.round((Date.now() - Date.parse(t)) / 60000);
    return m < 2 ? 'just now' : m < 120 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  }
}
