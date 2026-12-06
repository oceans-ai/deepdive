import { Component, Input, OnChanges, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { BackendService } from '../services/backend.service';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { conditionOfFinding } from '../models/condition';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { sizeOf } from './compare';
import { areaText, lengthText } from '../review/geometry';
import { exposureLine } from '../models/exposure';

/**
 * A finding's defect history (in the review workspace's finding panel): the same defect in other inspections, linked
 * on the Compare tab (findings sharing defectId), oldest first, with how it changed; and a way to compare its tag.
 */
@Component({
    selector: 'app-defect-history',
    template: `
    <label class="lbl">Defect history</label>
    @if (chain.length > 1) {
      @if (trend) {
        <p class="trend">{{ trend }}</p>
      }
      @for (f of chain; track f) {
        <button type="button" class="row" [class.me]="f.id === finding.id" (click)="open(f)"
          [disabled]="f.id === finding.id" [title]="f.id === finding.id ? 'This one' : 'Open it in its inspection'">
          <span class="when">{{ f.inspection?.inspectionDate || '—' }}</span>
          <span class="what"><span class="dot" [style.background]="cond(f).colour"></span>{{ f.defectClass }} · {{ cond(f).label }}
          @if (size(f)) {
            <span class="muted"> · {{ size(f) }}</span>
          }</span>
          <span class="muted name">{{ f.id === finding.id ? 'this ' + word : f.inspection?.name }}</span>
        </button>
      }
    } @else {
      <p class="muted">Not linked to the same defect in another {{ word }}.</p>
    }
    @if (sinceLine) {
      <p class="since" data-part="since-first-seen" [title]="sinceTip"><mat-icon>thunderstorm</mat-icon><span><b>{{ sinceLabel }}:</b> {{ sinceLine }}</span></p>
    }
    @if (tagId) {
      <a class="cmp" (click)="compare()">Compare this tag with another {{ word }}</a>
    }`,
    styles: [`
    .lbl { display: block; font-size: 0.74rem; font-weight: 600; text-transform: uppercase; color: var(--dd-ink-2); margin: 14px 0 4px; }
    .trend { margin: 0 0 4px; font-size: 0.8rem; font-weight: 600; }
    .row { display: grid; grid-template-columns: 78px 1fr; gap: 0 6px; width: 100%; text-align: left; border: none; background: none;
           border-top: 1px solid var(--dd-line); padding: 4px 0; font-size: 0.8rem; color: var(--dd-ink); }
    .row:not([disabled]):hover { background: var(--dd-primary-soft); } .row.me { background: var(--dd-primary-soft); } .row[disabled] { opacity: 1; cursor: default; }
    .when { color: var(--dd-ink-2); font-variant-numeric: tabular-nums; } .name { grid-column: 2; font-size: 0.74rem; }
    .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; }
    .muted { color: var(--dd-ink-2); font-size: 0.78rem; margin: 0; }
    .since { display: flex; gap: 4px; align-items: flex-start; font-size: .78rem; color: var(--dd-ink-2); margin: 6px 0 0; }
    .since mat-icon { font-size: 15px; width: 15px; height: 15px; color: #c47300; flex: none; margin-top: 1px; }
    .cmp { display: inline-block; margin-top: 6px; color: var(--dd-primary); cursor: pointer; font-size: 0.8rem; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class DefectHistoryComponent implements OnInit, OnChanges, OnDestroy {
  @Input() finding: any;

  chain: any[] = [];
  trend = '';
  private sub: Subscription;
  private dataSub: Subscription;
  private key: string = null;
  private raw: any[] = [];
  /** What the asset went through since the defect was first seen (to this inspection; or since it was found, to now). */
  sinceLabel = ''; sinceLine = ''; sinceTip = '';
  private sinceFor = '';

  constructor(private router: Router, private org: OrgContextService, private ui: UiService, private backend: BackendService) { }

  // inspections' names and dates come with the dashboard's data (after a reload, possibly after the findings)
  ngOnInit(): void { this.dataSub = this.ui.changeAssetOrProjectData$.subscribe(() => this.place()); }

  get word(): string { return this.org.terms.inspection.singular.toLowerCase(); }
  get tagId(): string { return (this.finding?.assetTagIds || [])[0] || null; }

  ngOnChanges(): void {
    const key = `${this.finding?.id}|${this.finding?.defectId || ''}`;
    if (key === this.key) { this.chain = this.chain.map(f => f.id === this.finding.id ? { ...f, ...this.finding } : f); this.describe(); return; }
    this.key = key;
    this.sub?.unsubscribe();
    this.chain = []; this.raw = []; this.trend = '';
    const f = this.finding;
    if (!f?.defectId || !f.assetId) { return; }
    this.sub = this.backend.watchDefectFindings$(f.assetId, f.defectId).subscribe((list: any[]) => { this.raw = list.filter(x => !x.deleted); this.place(); }, () => this.chain = []);
  }

  private place(): void {
    if (!this.finding?.assetId) { return; }
    const all = this.org.inspectionsOfAsset(this.finding.assetId);
    this.chain = this.raw.map(x => ({ ...x, inspection: all.find((p: any) => p.id === x.projectId) || null }))
      .sort((a, b) => (a.inspection?.inspectionDate || '').localeCompare(b.inspection?.inspectionDate || ''));
    this.describe();
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); this.dataSub?.unsubscribe(); }

  cond(f: any) { return conditionOfFinding(f); }
  size(f: any): string { return sizeOf(f); }

  /** "Minor → Severe · 80 mm → 120 mm (+40 mm) over 2 years" */
  private describe(): void {
    this.describeSince();
    if (this.chain.length < 2) { this.trend = ''; return; }
    const first = this.chain[0], last = this.chain[this.chain.length - 1];
    const parts = [`${this.cond(first).label} → ${this.cond(last).label}`];
    const len = (x: any) => x.measurements?.areaMm2 || x.measurements?.lengthMm || null;
    if (len(first) && len(last) && !!first.measurements?.areaMm2 === !!last.measurements?.areaMm2) {
      const d = len(last) - len(first), change = first.measurements?.areaMm2 ? areaText(d) : lengthText(d);
      parts.push(`${sizeOf(first)} → ${sizeOf(last)} (${d > 0 ? '+' : ''}${change})`);
    }
    const years = (Date.parse(last.inspection?.inspectionDate) - Date.parse(first.inspection?.inspectionDate)) / (365.25 * 86400000);
    if (years > 0.05) { parts.push(years >= 1 ? `over ${Math.round(years * 10) / 10} years` : `over ${Math.round(years * 12)} months`); }
    this.trend = parts.join(' · ');
  }

  private describeSince(): void {
    const f = this.finding;
    if (!f?.assetId) { return; }
    const dayOf = (p: any) => String(p?.inspectionDate || '').slice(0, 10);
    const mine = this.org.inspectionsOfAsset(f.assetId).find((p: any) => p.id === f.projectId);
    const firstDay = this.chain.length > 1 ? dayOf(this.chain[0].inspection) : dayOf(mine);
    const today = new Date().toISOString().slice(0, 10);
    // linked: from first seen to this inspection (or to the latest, on the first); alone: since it was found, to today
    const lastDay = this.chain.length > 1 ? (dayOf(mine) > firstDay ? dayOf(mine) : dayOf(this.chain[this.chain.length - 1].inspection)) : today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDay) || !/^\d{4}-\d{2}-\d{2}$/.test(lastDay) || lastDay <= firstDay) { this.sinceLine = ''; return; }
    const key = `${f.assetId}|${firstDay}|${lastDay}`;
    if (key === this.sinceFor) { return; }
    this.sinceFor = key; this.sinceLine = '';
    this.backend.platformApi.environment.exposureBetween(f.assetId, firstDay, lastDay).then((r: any) => {
      if (key !== this.sinceFor) { return; }
      this.sinceLine = exposureLine(r?.profile);
      this.sinceLabel = this.chain.length > 1 ? `Since first seen (${firstDay})${lastDay === dayOf(mine) ? '' : ' to ' + lastDay}` : `Since it was found (${firstDay})`;
      this.sinceTip = `What the asset went through from ${firstDay} to ${lastDay}: the weather at its place, its severe events and disasters reported near it.`;
    }).catch(() => { this.sinceLine = ''; });
  }

  open(f: any): void {
    this.router.navigate(['/dashboard/projects', f.projectId, 'review'], { queryParams: { item: f.evidenceId || `images_${f.imageId}`, finding: f.id } });
  }

  compare(): void {
    this.router.navigate(['/dashboard/projects', this.finding.projectId, 'compare'], { queryParams: { mode: 'tag', tag: this.tagId } });
  }
}
