import { EXPOSURE_BANDS, driversText, rankTip } from '../models/fleet-exposure';
import { Component, Input, OnChanges, ChangeDetectionStrategy, TemplateRef } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { Condition, CONDITIONS, inkOn } from '../models/condition';
import { findPreset } from '../models/hierarchy';
import { OrgContextService } from '../services/org-context.service';
import { BackendService } from '../services/backend.service';
import { SeverityPoint } from './severity-chart.component';

import { BAR_ORDER, daysUntil, overdueText } from './home-rollup';
export { daysUntil } from './home-rollup';

type FilterKey = 'all' | Condition['key'] | 'overdue';
interface Row { asset: any; condition: Condition; latest: any; spark: number[]; last: string; nextDue: string; dueDays: number; }
interface Group { key: string; title: string; link?: any[]; rows: Row[]; worst: Condition; byCondition: Record<string, number>; overdue: number; }

const RANK = (c: Condition) => c.rank;

/**
 * A set of assets (organisation, client or site) as one view: status filters that are also the headline
 * figures, the assets grouped by site with condition, latest findings, trend and inspection dates (click to
 * open an asset's dashboard), and insights beside them. Built from assets' `summary` (functions/src/summaries.ts).
 */
@Component({
    selector: 'app-portfolio',
    template: `
    @if (showFilters) {
    <div class="filters" role="toolbar" aria-label="Show">
      @for (f of filterButtons; track f) {
        @if (f.key === 'none') {
          <span class="filters__sep" aria-hidden="true"></span>
        }
        <button type="button" class="filter" [class.active]="filter === f.key" [class.zero]="f.count === 0 && f.key !== 'all'"
          [attr.aria-pressed]="filter === f.key" (click)="setFilter(f.key)" [title]="f.title">
          @if (f.colour) {
            <span class="dot" [style.background]="f.colour"></span>
          }
          @if (f.icon) {
            <mat-icon class="ficon">{{ f.icon }}</mat-icon>
          }
          <span class="filter__label">{{ f.label }}</span><span class="filter__count">{{ f.count }}</span><span class="filter__unit">{{ f.unit }}</span>
        </button>
      }
    </div>
    }

    <div class="layout">
      <div class="main">
      <section class="list" [class.xpcol]="!!exposure" [attr.aria-label]="w('asset', true)">
        <div class="list__head">
          <span>{{ w('asset') }}</span><span>Condition</span><span>Latest {{ org.terms.finding.plural.toLowerCase() }}</span>
          <span>Trend</span><span>Last inspection</span><span>Next due</span>
          @if (exposure) {
            <button type="button" class="sorter" (click)="sortExposure = !sortExposure; build()" [attr.aria-pressed]="sortExposure" data-act="sort-exposure"
              title="Exposure over the last 12 months against your other placed assets: click to put the harshest first">Exposure{{ sortExposure ? ' ▾' : '' }}</button>
          }
        </div>
        @if (!visibleCount) {
          <p class="empty">No {{ w('asset', true).toLowerCase() }} match this filter.</p>
        }
        @for (g of groups; track g) {
          @if (g.rows.length && showGroups) {
            <div class="group" [attr.data-group]="g.key">
              <button type="button" class="fold" (click)="toggle(g.key)" [attr.aria-expanded]="!collapsed.has(g.key)" [attr.aria-label]="(collapsed.has(g.key) ? 'Show ' : 'Hide ') + g.title">
                <mat-icon>{{ collapsed.has(g.key) ? 'chevron_right' : 'expand_more' }}</mat-icon></button>
              @if (g.link) {
                <a [routerLink]="g.link" class="group__title">{{ g.title }}</a>
              } @else {
                <span class="group__title">{{ g.title }}</span>
              }
              <span class="group__meta">{{ g.rows.length }} {{ g.rows.length === 1 ? w('asset').toLowerCase() : w('asset', true).toLowerCase() }}
                <span class="gbar" aria-hidden="true">@for (k of barOrder; track k) { @if (g.byCondition[k]) {
                  <i [style.flex]="g.byCondition[k]" [style.background]="sev[k].colour" [title]="g.byCondition[k] + ' ' + sev[k].label"></i> } }</span>
                @for (k of barOrder; track k) { @if (g.byCondition[k]) { <span class="gcount"><i [style.background]="sev[k].colour"></i>{{ g.byCondition[k] }}</span> } }
                @if (g.overdue) { <span class="glate">{{ g.overdue }} overdue</span> }
              </span>
              <span class="chip small" [style.background]="g.worst.colour" [style.color]="ink(g.worst.colour)">{{ g.worst.label }}</span>
            </div>
          }
          @for (r of (collapsed.has(g.key) && showGroups ? [] : g.rows); track r) {
            <a class="asset" [routerLink]="['/dashboard/assets', r.asset.id]" [attr.aria-label]="r.asset.assetName + ', ' + r.condition.label">
              <span class="asset__name">
                <span class="name">{{ r.asset.assetName }}</span>
                <span class="type">{{ org.assetWord(r.asset) }}</span>
              </span>
              <span><span class="chip" [style.background]="r.condition.colour" [style.color]="ink(r.condition.colour)">{{ r.condition.label }}</span></span>
              <span class="findings" [title]="r.latest.severe + ' severe, ' + r.latest.moderate + ' moderate, ' + r.latest.minor + ' minor'">
                @if (r.latest.total) {
                  <span class="mini">
                    @if (r.latest.severe) {
                      <i [style.flex-grow]="r.latest.severe" [style.background]="sev.severe.colour"></i>
                    }
                    @if (r.latest.moderate) {
                      <i [style.flex-grow]="r.latest.moderate" [style.background]="sev.moderate.colour"></i>
                    }
                    @if (r.latest.minor) {
                      <i [style.flex-grow]="r.latest.minor" [style.background]="sev.minor.colour"></i>
                    }
                  </span>
                }
                <span class="count">{{ r.latest.total || '—' }}</span>
              </span>
              <span class="spark">
                @if (r.spark.length > 1) {
                  <svg viewBox="0 0 64 20" aria-hidden="true">
                    <polyline [attr.points]="sparkPoints(r.spark)" fill="none" style="stroke: var(--dd-ink-3)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline>
                    <circle [attr.cx]="64 - 3" [attr.cy]="sparkY(r.spark, r.spark.length - 1)" r="3" style="fill: var(--dd-primary); stroke: var(--dd-surface)" stroke-width="1.5"></circle>
                  </svg>
                }
                @if (r.spark.length <= 1) {
                  <span class="muted">—</span>
                }
              </span>
              <span class="date last">{{ r.last || '—' }}</span>
              <span class="date" [class.late]="r.dueDays !== null && r.dueDays < 0" [class.soon]="r.dueDays !== null && r.dueDays >= 0 && r.dueDays <= 90">
                {{ r.nextDue || '—' }}@if (r.dueDays !== null && r.dueDays < 0) {
                <small>{{ late(r) }}</small>
              }</span>
              @if (exposure) {
                <span class="xp" [attr.data-exposure]="exposure.assets[r.asset.id]?.band || 'none'" [title]="tipOf(r.asset.id)">
                  @if (exposure.assets[r.asset.id]?.band; as b) { <span class="chip small" [style.background]="bands[b].colour" style="color:#fff">{{ bands[b].label }}</span> }
                  @else { <span class="muted">—</span> }
                </span>
              }
            </a>
          }
        }
      </section>
      <!-- what its page adds under the list and under the side panels (Home: Your work, Recent activity) -->
      @if (mainAfter) { <ng-container [ngTemplateOutlet]="mainAfter"></ng-container> }
      </div>

      <aside class="side" [class.flow]="!!sideAfter">
        <section class="panel">
          <h3>{{ org.terms.finding.plural }} by year</h3>
          <app-severity-chart [points]="trend" [width]="320" [height]="190" periodLabel="Year" ariaLabel="Findings by severity per year"></app-severity-chart>
        </section>
        <section class="panel">
          <h3>Due and overdue</h3>
          @if (!due.length) {
            <p class="note">Nothing due in the next 90 days.</p>
          }
          @for (d of due; track d) {
            <a class="due-row" [routerLink]="['/dashboard/assets', d.asset.id]">
              <span class="due" [class.late]="d.dueDays < 0">{{ d.dueDays < 0 ? lateOf(d.dueDays, d.asset.summary?.nextDue) : 'in ' + d.dueDays + ' days' }}</span>
              <span class="due-name">{{ d.asset.assetName }}</span>
            </a>
          }
          @if (org.canEditSettings && due.length) {
            <button mat-button color="primary" class="mt-1" (click)="emailList()" [disabled]="emailing">
              <mat-icon>mail</mat-icon> {{ emailing ? 'Sending…' : 'Email me this list' }}</button>
            }
          </section>
          @if (sideAfter) { <ng-container [ngTemplateOutlet]="sideAfter"></ng-container> }
        </aside>
      </div>`,
    styles: [`
    :host { display: block; }
    .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 16px; }
    .filters__sep { width: 1px; height: 24px; background: var(--dd-raised); margin: 0 4px; }
    .filter__unit { font-size: 0.75rem; color: var(--dd-ink-2); margin-left: -4px; }
    .filter.zero { color: var(--dd-ink-2); }
    .filter { display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-surface);
      font-family: inherit; font-size: 0.85rem; color: var(--dd-ink); cursor: pointer; }
    .filter:hover { border-color: var(--dd-primary); }
    .filter.active { border-color: var(--dd-primary); box-shadow: inset 0 0 0 1px var(--dd-primary); background: var(--dd-primary-soft); }
    .filter__count { font-weight: 600; font-variant-numeric: tabular-nums; }
    .ficon { font-size: 16px; width: 16px; height: 16px; color: var(--dd-critical); }
    .dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 20px; align-items: start; }
    .main { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
    .side.flow { position: static; }   /* (taller with what its page adds: scrolls with the page) */
    .list { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; }
    .list__head, .asset { display: grid; grid-template-columns: minmax(180px, 2fr) 110px 120px 80px 100px 120px; gap: 12px; align-items: center; padding: 10px 16px; }
    .list.xpcol .list__head, .list.xpcol .asset { grid-template-columns: minmax(180px, 2fr) 110px 120px 80px 100px 120px 110px; }
    .sorter { border: 0; background: none; padding: 0; font: inherit; color: inherit; text-transform: inherit; letter-spacing: inherit; cursor: pointer; text-align: left; }
    .sorter[aria-pressed=true] { color: var(--dd-primary); }
    .list__head { font-size: 0.72rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--dd-ink-2); border-bottom: 1px solid var(--dd-line); }
    .group { display: flex; align-items: center; gap: 10px; padding: 12px 16px 6px; background: var(--dd-raised); border-top: 1px solid var(--dd-line); }
    .group__title { font-weight: 600; font-size: 0.9rem; color: var(--dd-ink); }
    a.group__title:hover { color: var(--dd-primary); }
    .group__meta { font-size: 0.78rem; color: var(--dd-ink-2); margin-right: auto; display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .fold { border: 0; background: none; padding: 0; cursor: pointer; color: var(--dd-ink-2); display: inline-flex; }
    .gbar { display: inline-flex; gap: 1px; width: 90px; height: 7px; border-radius: 4px; overflow: hidden; background: var(--dd-line); }
    .gbar i { display: block; min-width: 3px; }
    .gcount { display: inline-flex; align-items: center; gap: 3px; } .gcount i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
    .glate { color: var(--dd-critical); font-weight: 600; }
    .asset { border-top: 1px solid var(--dd-line); color: var(--dd-ink); font-size: 0.86rem; }
    .asset:hover { background: var(--dd-primary-soft); text-decoration: none; color: var(--dd-ink); }
    .asset:focus-visible { outline: 2px solid var(--dd-primary); outline-offset: -2px; }
    .asset__name { display: flex; flex-direction: column; min-width: 0; }
    .name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .type { font-size: 0.74rem; color: var(--dd-ink-2); text-transform: capitalize; }
    .chip { display: inline-block; min-width: 84px; text-align: center; padding: 2px 8px; border-radius: 10px; font-size: 0.72rem; font-weight: 600; }
    .chip.small { min-width: 0; }
    .findings { display: flex; align-items: center; gap: 8px; }
    .mini { display: flex; gap: 2px; width: 64px; height: 8px; }
    .mini i { display: block; min-width: 3px; }
    .mini i:first-child { border-radius: 4px 0 0 4px; } .mini i:last-child { border-radius: 0 4px 4px 0; } .mini i:only-child { border-radius: 4px; }
    .count { font-variant-numeric: tabular-nums; font-weight: 600; }
    .spark svg { width: 64px; height: 20px; display: block; overflow: visible; }
    .date { font-variant-numeric: tabular-nums; font-size: 0.82rem; display: flex; flex-direction: column; }
    .date small { font-size: 0.7rem; }
    .date.late { color: var(--dd-critical); font-weight: 600; } .date.soon { color: var(--dd-watch); }
    .muted { color: var(--dd-ink-3); }
    .empty { padding: 24px 16px; color: var(--dd-ink-2); font-size: 0.88rem; margin: 0; }
    .side { display: flex; flex-direction: column; gap: 16px; position: sticky; top: 16px; }
    .panel { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 16px 18px; }
    .panel h3 { font-size: 0.92rem; font-weight: 600; color: var(--dd-ink); margin: 0 0 8px; }
    .note { font-size: 0.8rem; color: var(--dd-ink-2); margin: 0; }
    .due-row { display: flex; gap: 10px; padding: 7px 0; border-top: 1px solid var(--dd-line); font-size: 0.85rem; color: var(--dd-ink); }
    .due-row:hover { color: var(--dd-primary); text-decoration: none; }
    .due { min-width: 110px; font-size: 0.78rem; font-weight: 600; color: var(--dd-watch); }
    .due.late { color: var(--dd-critical); }
    .due-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    @media (max-width: 1200px) { .layout { grid-template-columns: 1fr; } .side { position: static; } }
    @media (max-width: 900px) {
      .list__head { display: none; }
      .asset { grid-template-columns: minmax(0, 1fr) auto auto auto; column-gap: 14px; }
      .spark, .last { display: none; }
    }
    @media (max-width: 560px) {
      .asset { grid-template-columns: minmax(0, 1fr) auto; row-gap: 6px; }
      .findings { display: none; }
    }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class PortfolioComponent implements OnChanges {
  @Input() assets: any[] = [];
  @Input() projects: any[] = [];
  /** A site's type when showing one site: its words are used (e.g. "Blocks" in a solar plant). */
  @Input() presetId: string = null;
  /** How to group the list: by site (asset owner), by client and site (service provider), or not at all. */
  @Input() groupBy: 'site' | 'client' | 'none' = 'site';
  /** The status filter buttons above the list (Home's overview has its own filter bar). */
  @Input() showFilters = true;
  /** Which assets live hardest (models/fleet-exposure.ts): a column, and the harshest first when chosen. */
  @Input() exposure: any = null;
  /** Shown under the list, and under the side panels (Home's Your work and Recent activity). */
  @Input() mainAfter: TemplateRef<any> | null = null;
  @Input() sideAfter: TemplateRef<any> | null = null;
  sortExposure = false;
  readonly bands = EXPOSURE_BANDS;
  tipOf(id: string): string {
    const r = this.exposure?.assets?.[id];
    if (!r) { return 'Not ranked: no place, or no weather data for the last 12 months'; }
    if (!r.band) { return `Ranked once there are ${this.exposure.minAssets} placed assets to compare`; }
    const why = driversText(r, this.exposure.drivers);
    return `${EXPOSURE_BANDS[r.band].label}${why ? ': ' + why : ''}\n\n${rankTip(r, this.exposure.drivers, this.exposure.compared)}`;
  }

  readonly barOrder = BAR_ORDER;
  collapsed = new Set<string>();
  toggle(key: string): void { if (this.collapsed.has(key)) { this.collapsed.delete(key); } else { this.collapsed.add(key); } }
  late(r: Row): string { return overdueText(r.dueDays, r.nextDue); }
  lateOf(days: number, nextDue: string): string { return overdueText(days, nextDue); }

  readonly sev = CONDITIONS;
  filter: FilterKey = 'all';
  filterButtons: { key: FilterKey, label: string, count: number, unit: string, colour?: string, icon?: string, title?: string }[] = [];
  groups: Group[] = [];
  trend: SeverityPoint[] = [];
  due: { asset: any, dueDays: number }[] = [];
  emailing = false;
  private rows: Row[] = [];

  constructor(public org: OrgContextService, private backend: BackendService, private toastr: ToastrService) { }

  get showGroups(): boolean { return this.groupBy !== 'none'; }
  get visibleCount(): number { return this.groups.reduce((n, g) => n + g.rows.length, 0); }

  ink(colour: string): string { return inkOn(colour); }

  /** The word for a level: the given site type's, else that of the one kind of asset shown, else the
   *  organisation's (neutral when kinds are mixed). */
  w(level: 'site' | 'asset', plural = false): string {
    const presetId = this.presetId || this.shownPreset;
    if (!presetId) { return this.org.label(level, plural); }
    const l = findPreset(presetId).labels[level];
    return plural ? l.plural : l.singular;
  }

  private shownPreset: string = null;

  ngOnChanges(): void {
    const kinds = new Set(this.assets.map(a => this.org.classOf(a)?.presetId).filter(Boolean));
    this.shownPreset = kinds.size === 1 ? Array.from(kinds)[0] as string : null;
    this.rows = this.assets.map(a => {
      const s = a.summary || {};
      const condition = CONDITIONS[s.condition] || CONDITIONS.unknown;
      return {
        asset: a, condition, latest: s.latest || { minor: 0, moderate: 0, severe: 0, total: 0 },
        spark: (s.trend || []).map((t: any) => t.minor + t.moderate + t.severe).slice(-8),
        last: s.lastInspectionDate || '', nextDue: s.nextDue || '', dueDays: s.nextDue ? daysUntil(s.nextDue) : null,
      };
    });
    // severities count findings (in each asset's latest inspection of each type) and show the assets that have
    // them; no findings, not inspected and overdue count assets
    const count = (k: FilterKey) => this.rows.filter(r => this.matches(r, k)).length;
    const findings = (k: string) => this.rows.reduce((n, r) => n + (r.latest[k] || 0), 0);
    const assets = this.w('asset', true).toLowerCase(), finding = this.org.terms.finding;
    const unit = (n: number, singular: string, plural: string) => n === 1 ? singular : plural;
    const assetUnit = (n: number) => unit(n, this.w('asset').toLowerCase(), assets);
    const findingUnit = (n: number) => unit(n, finding.singular.toLowerCase(), finding.plural.toLowerCase());
    const total = findings('severe') + findings('moderate') + findings('minor');
    this.filterButtons = [
      { key: 'all', label: 'All', count: total, unit: findingUnit(total), title: `All ${this.rows.length} ${assetUnit(this.rows.length)}` },
      ...(['severe', 'moderate', 'minor'] as const).map(k => ({
        key: k as FilterKey, label: CONDITIONS[k].label, count: findings(k), unit: findingUnit(findings(k)), colour: CONDITIONS[k].colour,
        title: `${count(k)} ${assetUnit(count(k))} with ${k} ${finding.plural.toLowerCase()}` })),
      ...(['none', 'unknown'] as const).map(k => ({
        key: k as FilterKey, label: CONDITIONS[k].label, count: count(k), unit: assetUnit(count(k)), colour: CONDITIONS[k].colour,
        title: k === 'unknown' ? `${assets} not inspected yet` : `${assets} inspected with no ${finding.plural.toLowerCase()}` })),
      { key: 'overdue', label: 'Overdue', count: count('overdue'), unit: assetUnit(count('overdue')), icon: 'schedule',
        title: `${assets} past their next inspection date` },
    ];

    // per year, each asset's latest inspection of each type in that year (as "now" uses the latest of each type),
    // so a re-inspection in the same year doesn't count the same defects twice
    const byYear = new Map<string, SeverityPoint>();
    this.assets.forEach(a => {
      const lastInYear = new Map<string, any>();
      (a.summary?.trend || []).forEach((t: any) => lastInYear.set(`${String(t.date || '').slice(0, 4)}|${t.type || 'visual'}`, t));
      lastInYear.forEach(t => {
        const y = String(t.date || '').slice(0, 4) || 'Undated';
        const p = byYear.get(y) || { label: y, minor: 0, moderate: 0, severe: 0 };
        p.minor += t.minor; p.moderate += t.moderate; p.severe += t.severe;
        byYear.set(y, p);
      });
    });
    this.trend = Array.from(byYear.values()).sort((a, b) => a.label.localeCompare(b.label)).slice(-6);
    this.due = this.rows.filter(r => r.dueDays !== null && r.dueDays <= 90)
      .sort((a, b) => a.dueDays - b.dueDays).slice(0, 6).map(r => ({ asset: r.asset, dueDays: r.dueDays }));
    this.build();
  }

  setFilter(k: FilterKey): void { this.filter = k; this.build(); }

  private matches(r: Row, k: FilterKey): boolean {
    if (k === 'all') { return true; }
    if (k === 'overdue') { return r.dueDays !== null && r.dueDays < 0; }
    if (k === 'severe' || k === 'moderate' || k === 'minor') { return r.latest[k] > 0; }
    return r.condition.key === k;
  }

  build(): void {
    const visible = this.rows.filter(r => this.matches(r, this.filter))
      .sort((a, b) => (this.sortExposure ? (this.exposure?.assets?.[b.asset.id]?.score ?? -1) - (this.exposure?.assets?.[a.asset.id]?.score ?? -1) : 0)
        || RANK(b.condition) - RANK(a.condition) || (b.latest.total - a.latest.total) || a.asset.assetName.localeCompare(b.asset.assetName));
    const groups = new Map<string, Group>();
    const add = (key: string, title: string, link: any[], r: Row) => {
      const g = groups.get(key) || { key, title, link, rows: [], worst: CONDITIONS.unknown, byCondition: {}, overdue: 0 };
      g.rows.push(r);
      g.byCondition[r.condition.key] = (g.byCondition[r.condition.key] || 0) + 1;
      if (r.dueDays !== null && r.dueDays < 0) { g.overdue++; }
      if (r.condition.rank > g.worst.rank) { g.worst = r.condition; }
      groups.set(key, g);
    };
    visible.forEach(r => {
      if (this.groupBy === 'none') { add('all', '', null, r); return; }
      const site = this.org.siteOf(r.asset);
      const client = this.org.clientOf(r.asset);
      const siteTitle = site ? site.name : `Not in a ${this.org.label('site').toLowerCase()}`;   // neutral when kinds are mixed
      if (this.groupBy === 'client') {
        const clientTitle = client ? client.companyName : `No ${this.org.label('client').toLowerCase()}`;
        add(`${client?.id || '-'}|${site?.id || '-'}`, `${clientTitle} · ${siteTitle}`, site ? ['/dashboard/sites', site.id] : client ? ['/dashboard/clients', client.id] : null, r);
      } else {
        add(site?.id || '-', siteTitle, site ? ['/dashboard/sites', site.id] : null, r);
      }
    });
    // worst groups first; assets outside a site last
    this.groups = Array.from(groups.values()).sort((a, b) =>
      (a.key.endsWith('-') ? 1 : 0) - (b.key.endsWith('-') ? 1 : 0) || RANK(b.worst) - RANK(a.worst) || a.title.localeCompare(b.title));
  }

  sparkY(values: number[], i: number): number {
    const max = Math.max(1, ...values);
    return 17 - (values[i] / max) * 14;
  }

  sparkPoints(values: number[]): string {
    const step = 58 / Math.max(1, values.length - 1);
    return values.map((v, i) => `${3 + i * step},${this.sparkY(values, i)}`).join(' ');
  }

  emailList(): void {
    this.emailing = true;
    this.backend.emailDueList(this.org.organisation.id)
      .then(r => this.toastr.success('', r.count ? 'Sent to your email' : 'Nothing due within 30 days'))
      .catch(e => this.toastr.error('', e.message))
      .finally(() => this.emailing = false);
  }
}
