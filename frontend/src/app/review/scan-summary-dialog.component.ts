import { Component, Inject, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { take } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { latestRuleSets } from '../models/thermal-rules';
import { ReviewService } from './review.service';

const ACTION_WORDS: Record<string, string> = {
  monitor: 'Heated cells: monitor', replace: 'Hot spot: replace module', 'replace-diode': 'Bypass diode: replace module',
  'check-wiring': 'Warm module(s): check wiring',
};

/**
 * A data set's scan results (projects/{id}/folders/{set}.scan, functions/src/pvscan.ts): the method and its source,
 * the irradiance and whether differences were projected, notes on the conditions, findings by action, each image's
 * reference temperature through the flight (doubtful ones marked), the spread of temperature differences, the images
 * not scanned and the settings used. The findings can be judged again under another rule set (functions/src/rulesets.ts
 * rejudgeDataSet): previewed, then filed.
 */
@Component({
    selector: 'app-scan-summary-dialog',
    template: `
    <h2 mat-dialog-title>Scan of {{ set.name || 'the data set' }}</h2>
    <mat-dialog-content class="ss">
      <p class="meta">
        <b>{{ sc.method === 'pv-iea-t13' ? 'PV thermography' : 'Thermal limits' }}</b>
        @if (sc.ruleSet; as r) {
          <span> · judged under <b>{{ r.title }}</b>{{ r.version ? ' v' + r.version : '' }}{{ r.custom ? ' (adjusted by your organisation)' : '' }}</span>
        }
        @if (!sc.ruleSet && sc.source) {
          <span> · {{ sc.source }}</span>
          }<br>
          @if (sc.ruleSet?.source) {
            <span class="muted">Source: {{ sc.ruleSet.source }}{{ sc.ruleSet.profile ? ' · from ' + sc.ruleSet.profile : '' }}</span>
            }@if (sc.ruleSet?.source) {
            <br>
            }
            {{ sc.images }} images · {{ sc.found }} {{ sc.found === 1 ? 'finding' : 'findings' }} to confirm
            @if (sc.byName) {
              <span> · scanned by {{ sc.byName }}</span>
              }@if (sc.at?.toDate) {
              <span> on {{ sc.at.toDate() | date:'d MMM yyyy, HH:mm' }}</span>
            }
          </p>
    
          @if (sc.method === 'pv-iea-t13') {
            <div class="row">
              <div class="tile"><div class="k">Irradiance</div>
              <div class="v">{{ sc.irradiance ? (sc.irradiance | number:'1.0-0') + ' W/m²' : '—' }}</div>
              <div class="s">{{ sc.irradianceSource }}{{ sc.projectionFactor ? ' · differences ×' + (sc.projectionFactor | number:'1.2-2') + ' to ' + sc.settings?.nominalIrradiance + ' W/m²' : ' · not projected' }}</div></div>
              <div class="tile"><div class="k">Module size</div>
              <div class="v">{{ sc.modulePx ? (sc.modulePx | number:'1.0-0') + ' px' : 'not known' }}</div>
              <div class="s">{{ sc.modulePx ? 'from the frames along the rows' : 'patterns can’t be told: abnormalities judged as hot spots' }}</div></div>
              <div class="tile"><div class="k">Abnormal modules</div>
              <div class="v">{{ sc.abnormalShare != null ? (sc.abnormalShare * 100 | number:'1.0-1') + ' %' : '—' }}</div>
              <div class="s">investigate above {{ (sc.settings?.maxAbnormalShare || 0.1) * 100 | number:'1.0-0' }} %</div></div>
            </div>
            @if (sc.flags?.length) {
              <div class="notes">
                @for (f of sc.flags; track f) {
                  <div class="note"><mat-icon>report_problem</mat-icon>{{ f }}</div>
                }
              </div>
            }
            <h3>Findings by action</h3>
            @if (!actions.length) {
              <p class="muted">Nothing beyond the thresholds.</p>
            }
            @for (a of actions; track a) {
              <div class="act"><span>{{ a.label }}</span><b>{{ a.count }}</b></div>
            }
            <h3>Reference temperature through the flight</h3>
            <p class="muted">Each image's normal modules. Images far off the flight's trend are marked (passing clouds or wind) and their findings are worth a second look.</p>
            @if (refs.length > 1) {
              <svg class="chart" [attr.viewBox]="'0 0 ' + W + ' ' + H" role="img" aria-label="Reference temperature of each image through the flight">
                <line [attr.x1]="P" [attr.x2]="W - 8" [attr.y1]="H - P" [attr.y2]="H - P" class="axis"></line>
                <text [attr.x]="P - 6" [attr.y]="y(refMax) + 4" class="tick" text-anchor="end">{{ refMax | number:'1.0-1' }} °C</text>
                <text [attr.x]="P - 6" [attr.y]="y(refMin) + 4" class="tick" text-anchor="end">{{ refMin | number:'1.0-1' }} °C</text>
                <line [attr.x1]="P" [attr.x2]="W - 8" [attr.y1]="y(refMax)" [attr.y2]="y(refMax)" class="grid"></line>
                <polyline [attr.points]="refLine" class="line"></polyline>
                @for (r of refs; track r; let i = $index) {
                  <g class="pt" (click)="openImage(r.id)" tabindex="0" (keydown.enter)="openImage(r.id)">
                    <circle [attr.cx]="x(i)" [attr.cy]="y(r.reference)" r="9" class="hit"></circle>
                    <circle [attr.cx]="x(i)" [attr.cy]="y(r.reference)" r="4" [class.flag]="r.flagged" class="dot"></circle>
                    <title>{{ nameOf(r.id) }}: {{ r.reference | number:'1.1-1' }} °C{{ r.flagged ? ' (marked)' : '' }}</title>
                  </g>
                }
              </svg>
            }
            <h3>Temperature differences found</h3>
            <p class="muted">Every abnormal area against its image's reference{{ sc.projectionFactor ? ', projected to ' + sc.settings?.nominalIrradiance + ' W/m²' : '' }}, in 2.5 K steps (including those under the thresholds).</p>
            @if (hist.length) {
              <svg class="chart" [attr.viewBox]="'0 0 ' + W + ' ' + H" role="img" aria-label="How many abnormal areas had each temperature difference">
                <line [attr.x1]="P" [attr.x2]="W - 8" [attr.y1]="H - P" [attr.y2]="H - P" class="axis"></line>
                @for (b of hist; track b; let i = $index) {
                  <g>
                    <path [attr.d]="bar(i, b.count)" class="bar"></path>
                    @if (i % labelEvery === 0) {
                      <text [attr.x]="barX(i)" [attr.y]="H - P + 14" class="tick" text-anchor="middle">{{ b.from }}</text>
                    }
                    <rect [attr.x]="barX(i)" [attr.y]="12" [attr.width]="barW" [attr.height]="H - P - 12" class="hit"><title>{{ b.from }}–{{ b.from + 2.5 }} K: {{ b.count }}</title></rect>
                  </g>
                }
                <text [attr.x]="W - 8" [attr.y]="H - 2" class="tick" text-anchor="end">K</text>
              </svg>
            }
            <button mat-button class="tbl-toggle" (click)="table = !table">{{ table ? 'Hide' : 'Show' }} the values as a table</button>
            @if (table) {
              <table class="tbl">
                <tr><th>Image</th><th>Reference °C</th><th></th></tr>
                @for (r of refs; track r) {
                  <tr><td>{{ nameOf(r.id) }}</td><td>{{ r.reference | number:'1.1-1' }}</td><td>{{ r.flagged ? 'marked' : '' }}</td></tr>
                }
              </table>
            }
            @if (sc.notScanned?.length) {
              <h3>Not scanned ({{ sc.notScanned.length }})</h3>
              <p class="muted">No module surface found in these (e.g. only ground or roads in view).</p>
              @for (n of sc.notScanned; track n) {
                <a class="img" (click)="openImage(n.id)">{{ n.fileName }}</a>
              }
            }
            @if (sc.flaggedImages?.length) {
              <h3>Images to look at again</h3>
              @for (f of sc.flaggedImages; track f) {
                <div><a class="img" (click)="openImage(f.id)">{{ f.fileName }}</a> <span class="muted">{{ f.flags.join('; ') }}</span></div>
              }
            }
            <h3>Settings used</h3>
            @if (sc.settings; as s) {
              <p class="muted set">
                Minimum irradiance {{ s.minIrradiance }} W/m² · projected to {{ s.nominalIrradiance }} W/m²: {{ s.projectToNominal ? 'yes' : 'no' }}
                · assumed irradiance when none recorded: {{ s.assumedIrradiance ? s.assumedIrradiance + ' W/m²' : 'none (not projected)' }}
                · real difference from {{ s.minDeltaT }} K · natural gradient up to {{ s.naturalGradient }} K · reference jump {{ s.referenceJump }} K.
                Thresholds per pattern are the asset class profile's (Standards and profiles).
              </p>
            }
            @if (sc.ruleSet) {
              <h3>Judge under another rule set</h3>
              <p class="muted">The measured differences stay; only the thresholds change. Findings someone has confirmed or edited are kept.</p>
              <div class="rj">
                <select [(ngModel)]="use" (ngModelChange)="preview = null; rjError = ''" aria-label="Rule set">
                  <option value="profile">The asset class profile's</option>
                  @for (r of ruleSets; track r) {
                    <option [value]="'library:' + r.key">{{ r.title }} v{{ r.version }}{{ r.template ? ' (template)' : '' }}</option>
                  }
                </select>
                <button mat-stroked-button (click)="judge(false)" [disabled]="busy">Preview</button>
                @if (!data.readOnly) {
                  <button mat-flat-button color="primary" (click)="judge(true)" [disabled]="busy || !preview">Apply</button>
                }
              </div>
              @if (rjError) {
                <p class="rj-err">{{ rjError }}</p>
              }
              @if (preview) {
                <table class="tbl">
                  <tr><th></th><th>Now</th><th>{{ preview.ruleSet.title }}{{ preview.ruleSet.version ? ' v' + preview.ruleSet.version : '' }}{{ preview.ruleSet.custom ? ' (adjusted)' : '' }}</th></tr>
                  @for (k of compareKeys(); track k) {
                    <tr><td>{{ words(k) }}</td><td>{{ (sc.counts || {})[k] || 0 }}</td><td>{{ preview.counts[k] || 0 }}</td></tr>
                  }
                  <tr><td><b>All findings</b></td><td>{{ sc.found }}</td><td><b>{{ preview.found }}</b></td></tr>
                </table>
              }
            }
          }
        </mat-dialog-content>
        <mat-dialog-actions align="end"><button mat-button mat-dialog-close>Close</button></mat-dialog-actions>`,
    styles: [`
    .ss { font-family: var(--dd-font); font-size: 0.84rem; max-height: calc(90vh - 140px); overflow: auto; }
    .meta { color: var(--dd-ink); } .muted { color: var(--dd-ink-2); font-size: 0.78rem; margin: 0 0 6px; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; margin: 6px 0 10px; }
    .tile { flex: 1 1 180px; border: 1px solid var(--dd-line); border-radius: 6px; padding: 8px 10px; }
    .k { font-size: 0.7rem; text-transform: uppercase; color: var(--dd-ink-2); font-weight: 600; } .v { font-size: 1.1rem; font-weight: 600; } .s { font-size: 0.74rem; color: var(--dd-ink-2); }
    .notes { margin: 6px 0; } .note { display: flex; gap: 6px; align-items: flex-start; background: var(--dd-watch-soft); color: var(--dd-watch); border-radius: 4px; padding: 5px 8px; margin-bottom: 4px; }
    .note mat-icon { font-size: 16px; width: 16px; height: 16px; color: var(--dd-watch); flex: none; }
    h3 { font-size: 0.78rem; text-transform: uppercase; color: var(--dd-ink-2); font-weight: 700; margin: 14px 0 4px; }
    .act { display: flex; justify-content: space-between; border-top: 1px solid var(--dd-line); padding: 4px 0; max-width: 360px; }
    .chart { width: 100%; height: auto; max-height: 180px; display: block; }
    .axis { stroke: var(--dd-line-strong); stroke-width: 1; } .grid { stroke: var(--dd-line); stroke-width: 1; }
    .tick { font-size: 10px; fill: var(--dd-ink-2); font-family: var(--dd-font); }
    .line { fill: none; stroke: var(--dd-primary); stroke-width: 2; stroke-linejoin: round; }
    .dot { fill: var(--dd-primary); stroke: var(--dd-surface); stroke-width: 2; } .dot.flag { fill: var(--dd-critical); }
    .pt { cursor: pointer; } .hit { fill: transparent; } .pt:hover .dot, .pt:focus .dot { stroke: var(--dd-ink); }
    .bar { fill: var(--dd-primary); }
    .tbl-toggle { font-size: 0.78rem; padding: 0; }
    .tbl { font-size: 0.78rem; border-collapse: collapse; } .tbl td, .tbl th { padding: 2px 10px 2px 0; text-align: left; border-bottom: 1px solid var(--dd-line); }
    .rj { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 6px; }
    .rj select { font: inherit; padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 4px; max-width: 100%; }
    .rj-err { color: var(--dd-critical); font-size: 0.78rem; }
    .img { color: var(--dd-primary); cursor: pointer; margin-right: 10px; } .set { line-height: 1.6; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ScanSummaryDialogComponent {
  set: any;
  sc: any;
  refs: any[] = [];
  hist: { from: number, count: number }[] = [];
  actions: { label: string, count: number }[] = [];
  table = false;
  W = 640; H = 160; P = 44;
  refMin = 0; refMax = 1;
  barW = 10;
  ruleSets: any[] = [];
  use = 'profile';
  preview: { ruleSet: any, found: number, counts: Record<string, number> } = null;
  busy = false;
  rjError = '';
  get labelEvery(): number { return this.hist.length > 12 ? 4 : this.hist.length > 6 ? 2 : 1; }

  constructor(@Inject(MAT_DIALOG_DATA) public data: { dataSet: any, items: any[], open: (e: any) => void, projectId: string, readOnly: boolean },
              private ref: MatDialogRef<ScanSummaryDialogComponent>, private review: ReviewService, backend: BackendService) {
    backend.getThermalRuleSets$().pipe(take(1)).subscribe(r => this.ruleSets = latestRuleSets(r));
    this.set = data.dataSet || {};
    this.sc = this.set.scan || {};
    this.refs = this.sc.references || [];
    // every 2.5 K step from 0 to the largest, empty ones too (so the axis is to scale)
    const raw: { from: number, count: number }[] = this.sc.deltaTHistogram || [];
    const top = raw.length ? Math.max(...raw.map(b => b.from)) : -1;
    this.hist = Array.from({ length: Math.round(top / 2.5) + 1 }, (_, i) => ({ from: i * 2.5, count: raw.find(b => Math.abs(b.from - i * 2.5) < 0.01)?.count || 0 }));
    this.countActions();
    const vals = this.refs.map(r => r.reference);
    this.refMin = vals.length ? Math.floor(Math.min(...vals) - 0.5) : 0;
    this.refMax = vals.length ? Math.ceil(Math.max(...vals) + 0.5) : 1;
    this.barW = Math.max(6, Math.min(36, (this.W - this.P - 8) / Math.max(1, this.hist.length) - 2));
  }

  x(i: number): number { return this.P + 6 + i * (this.W - this.P - 20) / Math.max(1, this.refs.length - 1); }
  y(v: number): number { return 10 + (this.refMax - v) / Math.max(0.1, this.refMax - this.refMin) * (this.H - this.P - 10); }
  get refLine(): string { return this.refs.map((r, i) => `${this.x(i)},${this.y(r.reference)}`).join(' '); }

  barX(i: number): number { return this.P + 4 + i * (this.barW + 2); }
  /** A bar anchored to the baseline with a 4 px rounded top. */
  bar(i: number, count: number): string {
    const max = Math.max(...this.hist.map(b => b.count), 1), base = this.H - this.P, top = base - (count / max) * (base - 14);
    const x0 = this.barX(i), x1 = x0 + this.barW, r = Math.min(4, this.barW / 2, base - top);
    return `M${x0},${base} L${x0},${top + r} Q${x0},${top} ${x0 + r},${top} L${x1 - r},${top} Q${x1},${top} ${x1},${top + r} L${x1},${base} Z`;
  }

  private countActions(): void {
    this.actions = Object.keys(this.sc.counts || {}).map(k => ({ label: ACTION_WORDS[k] || k, count: this.sc.counts[k] })).sort((a, b) => b.count - a.count);
  }

  words(k: string): string { return ACTION_WORDS[k] || k; }
  compareKeys(): string[] { return Array.from(new Set([...Object.keys(this.sc.counts || {}), ...Object.keys(this.preview?.counts || {})])); }

  /** Preview (apply false) or file the findings another rule set makes of this scan's measurements. */
  async judge(apply: boolean): Promise<void> {
    this.busy = true; this.rjError = '';
    try {
      const r = await this.review.rejudgeDataSet(this.data.projectId, this.set.path, this.use, apply);
      if (apply) {
        this.sc = { ...this.sc, ruleSet: r.ruleSet, counts: r.counts, found: r.found };
        this.countActions();
        this.preview = null;
      } else { this.preview = r; }
    } catch (e) {
      this.rjError = e?.error?.data?.message || e?.error?.message || e?.message || 'Could not judge the data set again';
    }
    this.busy = false;
  }

  nameOf(id: string): string { return this.data.items.find(e => e.source?.id === id)?.title || id; }

  openImage(id: string): void {
    const e = this.data.items.find(x => x.source?.id === id);
    if (e) { this.data.open(e); this.ref.close(); }
  }
}
