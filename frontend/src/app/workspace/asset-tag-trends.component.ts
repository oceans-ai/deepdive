import { sensorsOf } from './tag-sensors.component';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { BackendService } from '../services/backend.service';
import { LimitDef, MeasureDef, Trend, trendsOf } from '../models/trends';

interface Row { id: string; name: string; depth: number; state: Trend['state'] | 'worse' | null; count: number; sensors?: number; }

const STATE: Record<string, { text: string, cls: string }> = {
  'past-limit': { text: '! past its limit', cls: 'crit' }, 'past-warning': { text: 'past its warning', cls: 'watch' },
  'worse': { text: 'getting worse', cls: 'worse' }, 'ok': { text: 'within its limits', cls: 'ok' }, 'no-limit': { text: 'no limit set', cls: '' },
};

/**
 * Trends on an asset without a plant map (the timeline plan, B3; its Timeline tab): its tags as a tree, each with the worst
 * state of the measurements under it (past its limit, past its warning, getting worse), and for the tag chosen (or the
 * whole asset) its measurement trends, limits and defect histories (asset-trends, in its side panel form).
 */
@Component({
  selector: 'app-asset-tag-trends',
  template: `
    <div class="att" [class.empty]="!rows.length" data-part="tag-trends">
      <nav class="att__tree" aria-label="Tags with measurements or sensors">
        <button type="button" class="tt-row" [class.on]="!chosen" (click)="choose(null)" data-tag="">
          <span class="nm">Whole {{ assetWord }}</span>
          @if (rootState; as st) { <span class="st" [class]="st.cls">{{ st.text }}</span> }
        </button>
        @for (r of rows; track r.id) {
          <button type="button" class="tt-row" [class.on]="chosen === r.id" [style.padding-left.px]="10 + r.depth * 14" (click)="choose(r.id)" [attr.data-tag]="r.id">
            <span class="nm">{{ r.name }}@if (r.count) { <span class="n"> · {{ r.count }}</span> }@if (r.sensors) { <mat-icon class="sic" [title]="r.sensors + ' sensor' + (r.sensors === 1 ? '' : 's') + ' here'">sensors</mat-icon> }</span>
            @if (r.state && stateOf(r.state); as st) { <span class="st" [class]="st.cls">{{ st.text }}</span> }
          </button>
        }
        @if (!rows.length) { <p class="note">No measurements, UT readings or sensors at tags yet.</p> }
      </nav>
      <aside class="att__side">
        <h3>{{ chosen ? tagName(chosen) : 'Whole ' + assetWord }}</h3>
        @if (chosen && showUt) {
          <!-- the UT at the chosen tag and the CMLs under it, every visit (workspace/tag-thickness.component.ts) -->
          <app-tag-thickness [assetId]="assetId" [tagIds]="[chosen]" title="UT thickness"></app-tag-thickness>
        }
        <app-tag-sensors [assetId]="assetId" [tagIds]="chosen ? [chosen] : null" [showEmpty]="false"
                         [title]="chosen ? 'Sensors at ' + tagName(chosen) : 'Sensors on the ' + assetWord + ' as a whole'"></app-tag-sensors>
        <app-asset-trends [assetId]="assetId" [findings]="withReadings" [inspections]="inspections" [tags]="tags" [compact]="true"
                          [tagScope]="scope" [tagFilter]="chosen || ''" [canEdit]="canEdit"></app-asset-trends>
      </aside>
    </div>
  `,
  styles: [`
    .sic { font-size: 13px; width: 13px; height: 13px; vertical-align: -2px; margin-left: 4px; color: var(--dd-primary); }
    :host { display: block; }
    .att { display: grid; grid-template-columns: minmax(220px, 1fr) minmax(0, 1.5fr); border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; background: var(--dd-surface); min-height: 360px; max-height: 720px; }
    @media (max-width: 900px) { .att { grid-template-columns: 1fr; max-height: none; } }
    .att.empty { min-height: 0; }
    .att__tree { overflow-y: auto; overflow-x: hidden; padding: 6px 0; border-right: 1px solid var(--dd-line); }
    .tt-row { box-sizing: border-box; display: flex; justify-content: space-between; align-items: center; gap: 10px; width: 100%; text-align: left; border: 0; background: none;
           padding: 7px 12px 7px 10px; font: inherit; font-size: .84rem; color: var(--dd-ink); cursor: pointer; border-bottom: 1px solid var(--dd-line); }
    .tt-row:hover { background: var(--dd-raised); } .tt-row.on { background: var(--dd-primary-soft); font-weight: 600; }
    .nm { min-width: 0; overflow-wrap: anywhere; } .n { color: var(--dd-ink-3); font-weight: 400; }
    .st { font-size: .72rem; font-weight: 600; white-space: nowrap; color: var(--dd-ink-3); }
    .st.crit { color: var(--dd-critical); } .st.watch { color: var(--dd-watch); } .st.worse { color: var(--dd-trend-w3); } .st.ok { color: var(--dd-ok); }
    .att__side { overflow: auto; padding: 12px; display: grid; gap: 8px; align-content: start; }
    h3 { margin: 0; font-size: 1rem; overflow-wrap: anywhere; }
    .note { font-size: .78rem; color: var(--dd-ink-2); padding: 8px 12px; margin: 0; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class AssetTagTrendsComponent implements OnChanges {
  @Input() assetId: string;
  @Input() findings: any[] = [];
  @Input() inspections: any[] = [];
  @Input() tags: any[] = [];
  @Input() canEdit = false;
  @Input() assetWord = 'asset';
  /** UT shown (the Timeline's Show chips). */
  @Input() showUt = true;

  rows: Row[] = [];
  chosen: string | null = null;
  scope: Set<string> | null = null;
  rootState: { text: string, cls: string } | null = null;
  private defs: MeasureDef[] = [];
  private classLimits: Record<string, LimitDef> = {};
  private tagLimits: { id: string, limits: any, nominals: any }[] = [];
  private loadedFor = '';
  /** Its UT readings as wall thickness at their CMLs. */
  private utReadings: any[] = [];
  /** The findings and the UT readings, as the charts read them (kept as one array until either changes). */
  withReadings: any[] = [];

  /** Tags with sensors: how many each. */
  sensorTags = new Map<string, number>();
  constructor(private backend: BackendService, private cd: ChangeDetectorRef) { }

  ngOnChanges(): void {
    if (this.assetId && this.assetId !== this.loadedFor) {
      this.loadedFor = this.assetId;
      // the tags with sensors are listed too (E3a): their readings show beside the measurements
      sensorsOf(this.backend, this.assetId).then(v => { this.sensorTags = new Map(); (v?.sensors || []).filter((x: any) => x.tagId).forEach((x: any) => this.sensorTags.set(x.tagId, (this.sensorTags.get(x.tagId) || 0) + 1)); this.build(); this.cd.markForCheck(); }).catch(() => null);
      // UT readings at its CMLs (functions/src/api/thickness.ts) are wall thickness at those tags, as a finding's would be
      this.utReadings = [];
      this.backend.platformApi.thickness.ofAsset(this.assetId)
        .then(t => {
          this.utReadings = [
            ...(t?.readings || []).map((r: any) => ({ id: `ut-${r.projectId}-${r.tagId}`, projectId: r.projectId, assetTagIds: [r.tagId],
                                                     values: { wallThickness: r.value }, defectClass: `${r.method || 'UT'} reading` })),
            // PEC (issue #4): a series of its own, the wall as a share of the nominal, never with the measured wall
            ...(t?.pec || []).filter((p: any) => p.wallPercent !== null && p.wallPercent !== undefined)
              .map((p: any) => ({ id: `pec-${p.projectId}-${p.tagId}`, projectId: p.projectId, assetTagIds: [p.tagId], values: { pecWallPercent: p.wallPercent }, defectClass: 'PEC reading' })),
          ];
          this.build(); this.cd.markForCheck();
        })
        .catch(() => null);
      this.backend.platformApi.lifecycle.limits(this.assetId).then(r => {
        this.defs = r.measurements; this.classLimits = r.limits; this.tagLimits = r.tags;
        this.build();
      }).catch(() => null);
    }
    this.build();
  }

  stateOf(s: string) { return STATE[s] || null; }
  tagName(id: string): string { return this.tags.find(t => t.id === id)?.name || 'A tag'; }

  private subtree(id: string): Set<string> {
    const ids = new Set<string>();
    const add = (x: string) => { ids.add(x); this.tags.filter(t => t.parentId === x).forEach(t => add(t.id)); };
    add(id);
    return ids;
  }

  choose(id: string | null): void {
    this.chosen = id;
    this.scope = id ? this.subtree(id) : null;
    this.cd.markForCheck();
  }

  /** The worst of a set of trends: past a limit, past a warning, getting worse, within limits, no limit. */
  private worst(ts: Trend[]): Row['state'] {
    if (!ts.length) { return null; }
    if (ts.some(t => t.state === 'past-limit')) { return 'past-limit'; }
    if (ts.some(t => t.state === 'past-warning')) { return 'past-warning'; }
    if (ts.some(t => t.worsening)) { return 'worse'; }
    return ts.some(t => t.state === 'ok') ? 'ok' : 'no-limit';
  }

  private build(): void {
    const dates = new Map(this.inspections.map(p => [p.id, p.inspectionDate ? String(p.inspectionDate).slice(0, 10) : null]));
    this.withReadings = this.utReadings.length ? [...this.findings, ...this.utReadings] : this.findings;
    const trends = this.defs.length ? trendsOf(this.withReadings, id => dates.get(id) || null, this.defs, this.classLimits, this.tagLimits) : [];
    this.rootState = this.stateOf(this.worst(trends) || '') ;
    // the tags with measurements, and those above them, in the tree's order
    // tags with UT readings are listed too, whether or not the profile has a wall-thickness measurement (the rule of 2026-12-01)
    const withTrends = new Set([...trends.map(t => t.tagId), ...this.sensorTags.keys(), ...(this.showUt ? this.utReadings.map((r: any) => r.assetTagIds[0]) : [])]);
    const keep = new Set<string>();
    withTrends.forEach(id => { let t = this.tags.find(x => x.id === id); while (t && !keep.has(t.id)) { keep.add(t.id); t = this.tags.find(x => x.id === t.parentId); } });
    const rows: Row[] = [];
    const walk = (parent: string | null, depth: number) => this.tags
      .filter(t => (t.parentId || null) === parent && keep.has(t.id))
      .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }))
      .forEach(t => {
        const sub = this.subtree(t.id);
        const ts = trends.filter(x => sub.has(x.tagId));
        rows.push({ id: t.id, name: t.name, depth, state: this.worst(ts), count: trends.filter(x => x.tagId === t.id).length, sensors: this.sensorTags.get(t.id) || 0 });
        walk(t.id, depth + 1);
      });
    walk(null, 0);
    // tags whose parent isn't known (or is gone) at the top
    this.tags.filter(t => keep.has(t.id) && t.parentId && !this.tags.some(x => x.id === t.parentId) && !rows.some(r => r.id === t.id)).forEach(t => {
      const ts = trends.filter(x => this.subtree(t.id).has(x.tagId));
      rows.push({ id: t.id, name: t.name, depth: 0, state: this.worst(ts), count: trends.filter(x => x.tagId === t.id).length });
    });
    this.rows = rows;
    if (this.chosen && !rows.some(r => r.id === this.chosen)) { this.choose(null); }
    this.cd.markForCheck();
  }
}
