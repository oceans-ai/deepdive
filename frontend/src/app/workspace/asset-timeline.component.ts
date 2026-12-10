import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { combineLatest, merge, Observable, of, Subject } from 'rxjs';
import { catchError, map, switchMap, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { fromReportText, inspectionKind } from '../models/methods';
import { UiService } from '../services/ui.service';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { CONDITIONS, conditionOf, conditionOfFinding, inkOn } from '../models/condition';
import { SeverityPoint } from './severity-chart.component';
import { exposureLine } from '../models/exposure';
import { thicknessOf } from './tag-thickness.component';
import { tagFamily } from '../compare/compare';

interface TimelineEvent { date: string; type: 'inspection' | 'report' | 'event' | 'weather'; title: string; detail?: string; link?: any[]; colour?: string; label?: string;
                         icon?: string; event?: any;
                         /** An inspection: what the asset went through since the one before (environment/exposure.ts). */
                         weather?: string; weatherFrom?: string;
                         /** An inspection: its findings by severity (worst first), its five worst, how many more, and where to review them. */
                         key?: string; counts?: { key: string, n: number, colour: string }[]; countsText?: string; worst?: any[]; more?: number;
                         inspectionId?: string; }
interface YearGroup { year: string; rows: TimelineEvent[]; summary: string; }
const SEVERITIES: ('severe' | 'moderate' | 'minor')[] = ['severe', 'moderate', 'minor'];

/** Lifecycle events (functions/src/api/lifecycle.ts): what each is called and its icon. */
export const EVENT_TYPES: { key: string, label: string, icon: string }[] = [
  { key: 'commissioning', label: 'Commissioning', icon: 'flag' }, { key: 'maintenance', label: 'Maintenance', icon: 'build' },
  { key: 'repair', label: 'Repair', icon: 'handyman' }, { key: 'replacement', label: 'Replacement', icon: 'swap_horiz' },
  { key: 'modification', label: 'Modification', icon: 'tune' }, { key: 'storm', label: 'Storm or extreme weather', icon: 'thunderstorm' },
  { key: 'incident', label: 'Incident', icon: 'warning' }, { key: 'decommissioning', label: 'Decommissioning', icon: 'power_settings_new' },
  { key: 'other', label: 'Other', icon: 'event_note' },
];

/**
 * What happened at an asset over time: its life in lanes, its trends, findings per inspection and the events, newest first in years (older years folded): one
 * row per inspection (its findings counted by severity, its five worst on demand), report and lifecycle event. The
 * large panels can be collapsed, remembered per browser (shared/panel.component.ts).
 * Lifecycle events (commissioning, maintenance, repairs, storms...: the timeline plan, B1) are added here by the asset's
 * editors and join the list; a maintenance event can name the schedule item it was done for.
 */
@Component({
    selector: 'app-asset-timeline',
    template: `
    @if (loaded) {
      <div class="ws-body">
        <div class="filters">
          <app-tag-picker class="filter tagf" [tags]="tags" [value]="tagFilter || null" noneLabel="All tags" (valueChange)="tagFilter = $event || ''; build()" data-part="timeline-tag"></app-tag-picker>
          <mat-select class="filter" [(value)]="typeFilter" (selectionChange)="build()" aria-label="Type">
            <mat-option value="">Everything</mat-option>
            <mat-option value="inspection">{{ org.terms.inspection.plural }}</mat-option>
            <mat-option value="report">Reports</mat-option>
            <mat-option value="event">Lifecycle events</mat-option>
            <mat-option value="weather">Weather and disasters</mat-option>
          </mat-select>
          <dd-data-layers scope="timeline" [layers]="layerDefs" (changed)="layersOn = $event"></dd-data-layers>
          <a class="to-compare" routerLink="../compare" data-act="compare-dates"><mat-icon>compare_arrows</mat-icon> Compare two dates</a>
        </div>
        <app-panel key="timeline.life" title="Over its life" data-part="lifeline"
                   [note]="'Each kind of data in its own lane: when it was done, when it was overdue, and when it is due next.' + (tagFilter ? ' Condition at the tag chosen.' : '')">
          <app-asset-lifeline [inspections]="inspectionsAsc" [conditions]="conditions" [schedule]="schedule" [events]="lifecycle"
                              [reports]="reportMarks" [ut]="layersOn.has('ut') ? ut : null" [utTags]="tagFilter ? utTagsOf(tagFilter) : null"
                              (open)="openLink($event)"></app-asset-lifeline>
        </app-panel>
        <app-panel key="timeline.trends" title="Trends" data-part="trends"
                   [note]="plant ? 'The plant by how each module is changing across the ' + org.terms.inspection.plural.toLowerCase() + ': pick a part or a module for its details and measurements.'
                                 : 'Each tag by its measurements across the ' + org.terms.inspection.plural.toLowerCase() + ': pick one for its trends, limits and defect histories.'">
          @if (plant === true) {
            <app-asset-plant-trends [embedded]="true"></app-asset-plant-trends>
          } @else if (plant === false) {
            <app-asset-tag-trends [assetId]="assetId" [findings]="findings" [inspections]="inspectionsAsc" [tags]="tags" [canEdit]="org.canEdit"
                                  [assetWord]="assetWord" [showUt]="layersOn.has('ut')"></app-asset-tag-trends>
          }
        </app-panel>
        @if (perInspection.length) {
          <app-panel key="timeline.per-inspection" [defaultClosed]="true" data-part="per-inspection"
                     [title]="org.terms.finding.plural + ' per ' + org.terms.inspection.singular.toLowerCase()"
                     [summary]="perInspection.length + ' ' + (perInspection.length === 1 ? org.terms.inspection.singular : org.terms.inspection.plural).toLowerCase()"
                     [note]="'By severity, ' + org.terms.inspection.singular.toLowerCase() + ' by ' + org.terms.inspection.singular.toLowerCase() + (tagFilter ? ', at the tag chosen.' : '.')">
            <app-severity-chart [points]="perInspection" [periodLabel]="org.terms.inspection.singular" ariaLabel="Findings by severity per inspection"></app-severity-chart>
          </app-panel>
        }
        <app-panel key="timeline.events" title="Events" data-part="events" [summary]="eventsSummary">
          @if (org.canEdit && !form) {
            <button panel-actions mat-stroked-button (click)="newEvent()" data-act="add-event"><mat-icon>add</mat-icon> Add a lifecycle event</button>
          }
          @if (form) {
            <form class="ev__form" (ngSubmit)="saveEvent()" data-part="event-form">
              <label>What<select name="type" [(ngModel)]="form.type" required data-field="type">
                @for (t of eventTypes; track t.key) { <option [value]="t.key">{{ t.label }}</option> }
              </select></label>
              <label>Date<input type="date" name="date" [(ngModel)]="form.date" required data-field="date"></label>
              <label>Until (optional)<input type="date" name="endDate" [(ngModel)]="form.endDate" data-field="endDate"></label>
              <label class="wide">Title<input name="title" [(ngModel)]="form.title" required maxlength="200" placeholder="e.g. Gearbox replaced" data-field="title"></label>
              @if (form.type === 'maintenance' && maintenanceItems.length) {
                <label>For<select name="scheduleKey" [(ngModel)]="form.scheduleKey" data-field="scheduleKey">
                  <option [ngValue]="null">Not a scheduled item</option>
                  @for (m of maintenanceItems; track m.key) { <option [ngValue]="m.key">{{ m.title }}</option> }
                </select></label>
              }
              <label class="wide">Tags (optional)<app-tag-picker [tags]="tags" [multiple]="true" [(values)]="form.tagIds" noneLabel="The whole asset" placeholder="The whole asset" data-field="tags"></app-tag-picker></label>
              <label class="wide">Note (optional)<textarea name="note" [(ngModel)]="form.note" rows="2" maxlength="5000" data-field="note"></textarea></label>
              <div class="ev__actions">
                <button mat-flat-button color="primary" type="submit" [disabled]="busy" data-act="save-event">{{ form.id ? 'Save' : 'Add' }}</button>
                <button mat-button type="button" (click)="form = null">Cancel</button>
              </div>
            </form>
          }
          @if (!events.length) {
            <p class="note">Nothing recorded yet.</p>
          }
          @for (g of years; track g.year) {
            <div class="yr" [attr.data-year]="g.year">
              <button type="button" class="yr__head" (click)="toggleYear(g.year)" [attr.aria-expanded]="isOpen(g.year)">
                <span class="yr__chev" [class.closed]="!isOpen(g.year)" aria-hidden="true">▾</span>
                <b>{{ g.year }}</b><span class="yr__sum">{{ g.summary }}</span>
              </button>
              @if (isOpen(g.year)) {
                <ol class="events">
                  @for (e of g.rows; track e) {
                    <li [class]="e.type" [attr.data-type]="e.type" [attr.data-sev]="e.label && e.type === 'weather' ? e.label.toLowerCase() : null">
                      <span class="date">{{ e.date || 'Undated' }}</span>
                      <mat-icon class="type">{{ e.icon || typeIcon[e.type] }}</mat-icon>
                      <span class="body">
                        <span class="line">
                          @if (e.link) {
                            <a [routerLink]="e.link">{{ e.title }}</a>
                          } @else {
                            {{ e.title }}
                          }
                          @if (e.label) {
                            <span class="chip small" [style.background]="e.colour" [style.color]="ink(e.colour)">{{ e.label }}</span>
                          }
                          @if (e.counts) {
                            <span class="counts" [attr.aria-label]="e.countsText" [title]="e.countsText">
                              @for (c of e.counts; track c.key) {
                                <span class="cnt" [attr.data-sev]="c.key"><span class="dot" [style.background]="c.colour"></span>{{ c.n }}</span>
                              }
                            </span>
                          }
                          @if (e.worst?.length) {
                            <button type="button" class="more" (click)="toggleRow(e.key)" [attr.aria-expanded]="openRows.has(e.key)" data-act="worst">
                              {{ openRows.has(e.key) ? 'Hide' : 'Worst ' + e.worst.length }}<span class="yr__chev" [class.closed]="!openRows.has(e.key)" aria-hidden="true">▾</span>
                            </button>
                          }
                        </span>
                        @if (e.detail) {
                          <span class="detail">{{ e.detail }}</span>
                        }
                        @if (e.weather) {
                          <span class="detail wx" data-part="since-before" [title]="'What the asset went through: ' + e.weatherFrom.toLowerCase() + ' (the weather at its place)'">
                            <mat-icon>thunderstorm</mat-icon>{{ e.weatherFrom }}: {{ e.weather }}</span>
                        }
                        @if (e.worst?.length && openRows.has(e.key)) {
                          <span class="worst" data-part="worst">
                            @for (f of e.worst; track f.id) {
                              <a class="wf" [routerLink]="['/dashboard/projects', f.projectId, 'review']" [queryParams]="{ item: 'images_' + f.imageId, finding: f.id }">
                                <span class="chip small0" [style.background]="sev(f).colour" [style.color]="ink(sev(f).colour)">{{ f.severityLabel || sev(f).label }}</span>
                                <span class="wf__name">{{ f.defectClass }}</span>
                                <span class="wf__at">{{ tagNames(f) || 'not at a tag' }}</span>
                              </a>
                            }
                            <a class="review" [routerLink]="['/dashboard/projects', e.inspectionId, 'review']" data-act="open-review">
                              Open in Review{{ e.more ? ' (' + e.more + ' more)' : '' }} →</a>
                          </span>
                        }
                      </span>
                      @if (e.event && org.canEdit) {
                        <span class="ev__acts">
                          <button mat-button (click)="editEvent(e.event)">Edit</button>
                          <button mat-button (click)="removeEvent(e.event)">Remove</button>
                        </span>
                      }
                    </li>
                  }
                </ol>
              }
            </div>
          }
        </app-panel>
        </div>
      }`,
    styles: [`
    .filters { display: flex; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; align-items: center; }
    .tagf { min-width: 220px; } .to-compare { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; font-size: .84rem; }
    .to-compare mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .filter { width: 220px; background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 4px; padding: 6px 10px; font-size: 0.86rem; }
    .note { font-size: 0.78rem; color: var(--dd-ink-2); margin: 0 0 12px; }
    .chip { display: inline-block; min-width: 72px; text-align: center; padding: 1px 8px; border-radius: 9px; font-size: 0.72rem; font-weight: 600; }
    .chip.small { min-width: 0; margin-left: 8px; }
    .muted { color: var(--dd-ink-3); }
    .events { list-style: none; padding: 0; margin: 0; }
    .events li { display: flex; align-items: flex-start; gap: 12px; padding: 8px 0; border-top: 1px solid var(--dd-line); font-size: 0.86rem; }
    .date { width: 92px; flex: none; color: var(--dd-ink-2); font-variant-numeric: tabular-nums; font-size: 0.8rem; padding-top: 2px; }
    .type { font-size: 18px; width: 18px; height: 18px; color: var(--dd-primary); flex: none; }
    .body { flex: 1; min-width: 0; }
    .body a { color: var(--dd-ink); } .body a:hover { color: var(--dd-primary); }
    .detail { display: block; font-size: 0.78rem; color: var(--dd-ink-2); margin-top: 2px; white-space: pre-line; }
    .yr { border-top: 1px solid var(--dd-line); }
    .yr:first-of-type { border-top: 0; }
    .yr__head { display: flex; align-items: baseline; gap: 10px; width: 100%; border: 0; background: none; padding: 8px 0; font: inherit; font-size: .86rem;
                color: var(--dd-ink); cursor: pointer; text-align: left; }
    .yr__head:hover b { color: var(--dd-primary); }
    .yr__head:focus-visible, .more:focus-visible { outline: 2px solid var(--dd-primary); outline-offset: 2px; border-radius: 3px; }
    .yr__sum { font-size: .76rem; color: var(--dd-ink-2); }
    .yr__chev { display: inline-block; font-size: .8rem; color: var(--dd-ink-3); width: 12px; transition: transform .15s; }
    .yr__chev.closed { transform: rotate(-90deg); }
    @media (prefers-reduced-motion: reduce) { .yr__chev { transition: none; } }
    .line { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; }
    .line .chip.small { margin-left: 0; }
    .counts { display: inline-flex; gap: 8px; font-size: .76rem; color: var(--dd-ink-2); font-variant-numeric: tabular-nums; }
    .cnt { display: inline-flex; align-items: center; gap: 3px; }
    .cnt .dot { width: 8px; height: 8px; border-radius: 50%; }
    .more { display: inline-flex; align-items: center; gap: 2px; border: 0; background: none; padding: 0 2px; font: inherit; font-size: .76rem; color: var(--dd-primary); cursor: pointer; }
    .worst { display: grid; gap: 0; margin-top: 6px; border-left: 2px solid var(--dd-line); padding-left: 10px; }
    .wf { display: flex; align-items: center; gap: 8px; padding: 4px 0; font-size: .8rem; color: var(--dd-ink); }
    .wf:hover { color: var(--dd-primary); text-decoration: none; }
    .small0 { min-width: 64px; font-size: .68rem; }
    .wf__name { flex: none; } .wf__at { color: var(--dd-ink-2); font-size: .74rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .review { font-size: .78rem; padding: 4px 0 2px; color: var(--dd-primary); }
    .ev__form { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px 14px; padding: 12px; margin-bottom: 12px;
                border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-bg); }
    .ev__form label { display: grid; gap: 4px; font-size: .78rem; color: var(--dd-ink-2); }
    .ev__form .wide { grid-column: 1 / -1; }
    .ev__form input, .ev__form select, .ev__form textarea { font: inherit; font-size: .86rem; padding: 6px 8px; border: 1px solid var(--dd-line-strong);
                border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
    .ev__actions { grid-column: 1 / -1; display: flex; gap: 8px; }
    .events li.event .type { color: var(--dd-watch); }
    .events li.weather .type { color: #c47300; } .events li.weather[data-sev=severe] .type { color: #c62828; }
    .wx { display: inline-flex; align-items: center; gap: 4px; color: var(--dd-ink-2); } .wx mat-icon { font-size: 14px; width: 14px; height: 14px; color: #c47300; }
    .ev__acts { flex: none; display: inline-flex; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AssetTimelineComponent implements OnInit, OnDestroy {
  loaded = false;
  tags: any[] = [];
  tagFilter = '';
  typeFilter = '';
  inspectionsAsc: any[] = [];
  events: TimelineEvent[] = [];
  years: YearGroup[] = [];
  eventsSummary = '';
  perInspection: SeverityPoint[] = [];
  /** Years opened or folded by hand (the newest is open, older ones folded, until people choose). */
  private yearChoice = new Map<string, boolean>();
  openRows = new Set<string>();
  readonly typeIcon = { inspection: 'travel_explore', report: 'description', event: 'event_note', weather: 'thunderstorm' };
  /** What the asset went through before each inspection (by its id), and its severe weather and disasters. */
  private gapLines = new Map<string, { text: string, first: boolean }>();
  private weatherEvents: any[] = [];
  readonly eventTypes = EVENT_TYPES;
  lifecycle: any[] = [];
  maintenanceItems: any[] = [];
  schedule: { items: any[], commissioned: string | null } | null = null;
  conditions: Record<string, any> = {};
  reportMarks: { date: string, title: string, link?: any[] }[] = [];
  form: any = null;
  busy = false;
  findings: any[] = [];
  /** The tag chosen and the tags inside it. */
  scope: Set<string> | null = null;
  /** Its kind has plant layouts (a solar block): trends on the plant; otherwise on its tags. null until known. */
  plant: boolean | null = null;
  assetWord = 'asset';
  private reports: any[] = [];
  assetId: string;
  /** The kinds of data shown (shared/data-layers.component.ts). */
  readonly layerDefs = [{ key: 'ut', label: 'Thickness' }];
  layersOn = new Set<string>(['ut']);
  /** The asset's UT (functions/src/api/thickness.ts): the lifeline's UT lane. */
  ut: any = null;
  private utTagCache = { key: '', set: null as Set<string> | null };
  utTagsOf(id: string): Set<string> {
    if (this.utTagCache.key !== id) { this.utTagCache = { key: id, set: tagFamily(this.tags || [], id) }; }
    return this.utTagCache.set!;
  }
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, public org: OrgContextService, private ui: UiService, private backend: BackendService,
              private toastr: ToastrService, private router: Router) { }

  ngOnInit(): void {
    merge(this.route.parent.paramMap, this.ui.changeAssetOrProjectData$).pipe(takeUntil(this.destroy$)).subscribe(() => this.loaded && this.build());
    this.route.parent.paramMap.pipe(
      map(p => p.get('assetId')),
      switchMap(id => {
        this.assetId = id;
        this.ut = null;
        thicknessOf(this.backend, id).then(d => { if (this.assetId === id) { this.ut = d; } });
        const ids = this.org.inspectionsOfAsset(id).map(p => p.id);
        const reports$: Observable<any[]> = ids.length
          ? combineLatest(ids.map(pid => this.backend.getReports(pid).pipe(catchError(() => of([]))))).pipe(map((lists: any[]) => [].concat(...lists)))
          : of([]);
        this.loadSchedule(id);
        this.loadWeather(id);
        this.plant = null;
        this.org.modulesOf(id).then(m => { if (id === this.assetId) { this.plant = m.includes('plant-layout'); } }).catch(() => { this.plant = false; });
        const a = this.ui.allAssets?.find((x: any) => x.id === id);
        this.assetWord = a ? this.org.assetWord(a).toLowerCase() : 'asset';
        return combineLatest([this.backend.getAssetTags(id), this.backend.getAssetFindings(id), reports$,
                              this.backend.assetEvents$(id).pipe(catchError(() => of([])))]);
      }),
      takeUntil(this.destroy$),
    ).subscribe(([tags, findings, reports, lifecycle]: any) => {
      this.tags = tags.slice().sort((a: any, b: any) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      // events move the schedule's dates (maintenance done, commissioning): read it again when they change
      if (this.loaded && JSON.stringify(this.lifecycle.map((e: any) => [e.id, e.date, e.type, e.scheduleKey])) !== JSON.stringify(lifecycle.map((e: any) => [e.id, e.date, e.type, e.scheduleKey]))) {
        this.loadSchedule(this.assetId);
      }
      this.findings = findings; this.reports = reports; this.lifecycle = lifecycle;
      this.loaded = true;
      this.build();
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  private loadSchedule(id: string): void {
    this.backend.platformApi.lifecycle.schedule(id).then((r: any) => {
      if (id !== this.assetId) { return; }
      this.schedule = { items: r.items, commissioned: r.commissioned || null };
      this.maintenanceItems = r.items.filter((i: any) => i.source === 'maintenance');
      if (this.loaded) { this.build(); }
    }).catch(() => null);
  }

  openLink(link: any[]): void { this.router.navigate(link); }

  /** The weather side: each inspection's period before it, and the severe events over its life (high and severe). */
  private loadWeather(id: string): void {
    this.gapLines = new Map(); this.weatherEvents = [];
    const env = this.backend.platformApi.environment;
    env.exposure(id).then((x: any) => {
      if (id !== this.assetId) { return; }
      (x?.gaps || []).filter((g: any) => g.projectId).forEach((g: any) => {
        const text = exposureLine(g.profile);
        if (text) { this.gapLines.set(g.projectId, { text, first: !g.previousId }); }
      });
      const first = (x?.gaps || [])[0]?.from;
      return env.environmentEvents(id, first || new Date(Date.now() - 2 * 365 * 86400000).toISOString().slice(0, 10), new Date().toISOString().slice(0, 10));
    }).then((r: any) => {
      if (id !== this.assetId || !r) { return; }
      this.weatherEvents = (r.events || []).filter((e: any) => (e.severity === 'high' || e.severity === 'severe') && e.kind !== 'freeze-thaw' && e.kind !== 'gale');
    }).catch(() => null).finally(() => { if (this.loaded && id === this.assetId) { this.build(); } });
  }

  // ---------- lifecycle events

  newEvent(): void {
    this.form = { id: null, type: 'maintenance', date: new Date().toISOString().slice(0, 10), endDate: '', title: '', note: '', tagIds: [], scheduleKey: null };
  }

  editEvent(e: any): void {
    this.form = { id: e.id, type: e.type, date: e.date, endDate: e.endDate || '', title: e.title, note: e.note || '', tagIds: [...(e.tagIds || [])], scheduleKey: e.scheduleKey || null };
  }

  saveEvent(): void {
    const f = this.form;
    if (!f.title?.trim() || !f.date) { this.toastr.warning('', 'A date and a title are needed'); return; }
    const body = { type: f.type, date: f.date, endDate: f.endDate || null, title: f.title.trim(), note: f.note || '', tagIds: f.tagIds || [],
                   scheduleKey: f.type === 'maintenance' ? f.scheduleKey || null : null };
    this.busy = true;
    const api = this.backend.platformApi.lifecycle;
    (f.id ? api.updateEvent(f.id, body) : api.addEvent(this.assetId, body))
      .then(() => { this.form = null; this.toastr.success('', f.id ? 'Event saved' : 'Event added'); })
      .catch(e => this.toastr.error(e?.message || 'Could not save the event', 'Lifecycle event'))
      .finally(() => this.busy = false);
  }

  removeEvent(e: any): void {
    this.backend.platformApi.lifecycle.removeEvent(e.id)
      .then(() => this.toastr.success('', 'Event removed'))
      .catch(err => this.toastr.error(err?.message || 'Could not remove it', 'Lifecycle event'));
  }

  ink(colour: string): string { return inkOn(colour); }

  sev(f: any) { return conditionOfFinding(f); }
  tagNames(f: any): string { return (f.assetTagIds || []).map((id: string) => this.tagName(id)).filter(Boolean).join(', '); }

  isOpen(year: string): boolean { return this.yearChoice.get(year) ?? year === this.years[0]?.year; }
  toggleYear(year: string): void { this.yearChoice.set(year, !this.isOpen(year)); }
  toggleRow(key: string): void { if (this.openRows.has(key)) { this.openRows.delete(key); } else { this.openRows.add(key); } }

  private tagName(id: string): string { return this.tags.find(t => t.id === id)?.name || ''; }

  /** The chosen tag and the tags inside it. */
  private tagScope(): Set<string> | null {
    if (!this.tagFilter) { return null; }
    const ids = new Set<string>();
    const add = (id: string) => { ids.add(id); this.tags.filter(t => t.parentId === id).forEach(t => add(t.id)); };
    add(this.tagFilter);
    return ids;
  }

  build(): void {
    const inspections = this.org.inspectionsOfAsset(this.assetId);
    this.inspectionsAsc = inspections.slice().sort((a, b) => String(a.inspectionDate || '').localeCompare(String(b.inspectionDate || '')));
    const scope = this.tagScope();
    this.scope = scope;
    const findings = this.findings.filter(f => !scope || (f.assetTagIds || []).some((id: string) => scope.has(id)));

    // the chart over the asset's life: each inspection's condition (at the tag chosen), the reports
    const conds: Record<string, any> = {};
    inspections.forEach(i => conds[i.id] = conditionOf(findings.filter(f => f.projectId === i.id)));
    this.conditions = conds;
    this.reportMarks = this.reports.map(r => ({ date: r.createdDate?.toDate ? r.createdDate.toDate().toISOString().slice(0, 10) : '',
      title: r.reportData?.name || r.title || 'Report', link: ['/dashboard/projects', r.reportData?.projectId, 'reports'] })).filter(r => r.date);

    // findings per inspection by severity (oldest first; at the tag chosen)
    const bucket = (f: any): string => { const k = conditionOfFinding(f).key; return k === 'unknown' ? 'minor' : k; };
    const types = new Set(this.inspectionsAsc.map(i => inspectionKind(i)));
    this.perInspection = findings.length ? this.inspectionsAsc.map(i => {
      const inThis = findings.filter(f => f.projectId === i.id);
      const n = (k: string) => inThis.filter(f => bucket(f) === k).length;
      return { label: (i.inspectionDate || 'Undated') + (types.size > 1 ? ` · ${inspectionKind(i)}` : ''), minor: n('minor'), moderate: n('moderate'), severe: n('severe') };
    }) : [];

    // events, newest first: one row per inspection (its findings counted, its worst on demand)
    const events: TimelineEvent[] = [];
    const want = (t: string) => !this.typeFilter || this.typeFilter === t;
    const word = this.org.terms.finding;
    inspections.slice().sort((a, b) => String(b.inspectionDate || '').localeCompare(String(a.inspectionDate || ''))).forEach(i => {
      const inThis = findings.filter(f => f.projectId === i.id);
      if (want('inspection')) {
        const c = conditionOf(inThis);
        const counts = SEVERITIES.map(k => ({ key: k, n: inThis.filter(f => bucket(f) === k).length, colour: CONDITIONS[k].colour })).filter(x => x.n);
        const sorted = inThis.slice().sort((a, b) => conditionOfFinding(b).rank - conditionOfFinding(a).rank || (b.severity || 0) - (a.severity || 0));
        events.push({ date: i.inspectionDate, type: 'inspection', title: i.name, link: ['/dashboard/projects', i.id], colour: c.colour, label: c.label,
          key: `i:${i.id}`, inspectionId: i.id, counts, worst: sorted.slice(0, 5), more: Math.max(0, sorted.length - 5),
          countsText: counts.map(x => `${x.n} ${CONDITIONS[x.key].label.toLowerCase()}`).join(', '),
          weather: this.gapLines.get(i.id)?.text, weatherFrom: this.gapLines.get(i.id)?.first ? 'In the year before' : `Since the previous ${this.org.terms.inspection.singular.toLowerCase()}`,
          ...(i.importedReport ? { icon: 'picture_as_pdf' } : {}),
          detail: [fromReportText(i), inThis.length ? `${inThis.length} ${inThis.length === 1 ? word.singular.toLowerCase() : word.plural.toLowerCase()}${scope ? ' at this tag' : ''}`
                                : scope ? `No ${word.plural.toLowerCase()} at this tag` : ''].filter(Boolean).join(' · ') });
      }
    });
    if (want('report') && !scope) {
      this.reports.forEach(r => {
        const date = r.createdDate?.toDate ? r.createdDate.toDate().toISOString().slice(0, 10) : '';
        events.push({ date, type: 'report', title: r.reportData?.name || r.title || 'Report',
          detail: r.freeze ? 'Issued (frozen)' : 'Draft', link: ['/dashboard/projects', r.reportData?.projectId, 'reports'] });
      });
    }
    if (want('event')) {
      this.lifecycle.filter(e => !scope || !(e.tagIds || []).length || (e.tagIds || []).some((id: string) => scope.has(id))).forEach(e => {
        const t = EVENT_TYPES.find(x => x.key === e.type) || EVENT_TYPES[EVENT_TYPES.length - 1];
        const item = e.scheduleKey ? this.maintenanceItems.find(m => m.key === e.scheduleKey)?.title : null;
        const tags = (e.tagIds || []).map((id: string) => this.tagName(id)).filter(Boolean).join(', ');
        events.push({ date: e.date, type: 'event', icon: t.icon, title: e.title, event: e,
          detail: [`${t.label}${e.endDate && e.endDate !== e.date ? ` until ${e.endDate}` : ''}${item ? ` · ${item}` : ''}${tags ? ` · ${tags}` : ''}`, e.note].filter(Boolean).join('\n') });
      });
    }
    // severe weather and disasters at its place (high and severe)
    if (want('weather')) {
      this.weatherEvents.forEach(e => {
        const disaster = String(e.kind).startsWith('disaster-');
        const peak = e.peak !== null && e.peak !== undefined && !disaster ? ` · ${e.kind === 'storm' ? 'gusts ' : ''}${e.peak} ${e.unit || ''}`.trimEnd() : '';
        events.push({ date: e.day, type: 'weather', icon: disaster ? 'warning' : e.kind === 'heavy-rain' ? 'water_drop' : e.kind === 'high-waves' ? 'waves' : e.kind === 'dust' ? 'blur_on' : 'thunderstorm',
          title: `${e.label || e.kind}${e.name ? ' ' + e.name : ''}`, label: e.severity === 'severe' ? 'Severe' : 'High', colour: e.severity === 'severe' ? '#c62828' : '#d97a00',
          detail: disaster ? `Reported ${e.zone ? 'with ' + e.zone : e.distanceKm !== undefined ? e.distanceKm + ' km away' : 'nearby'} (GDACS: automatic alert, not confirmed damage)` : `At its place${peak}${e.hours ? ` · ${e.hours} h` : ''}` });
      });
    }
    // stable newest-first order by date, in years
    this.events = events.map((e, n) => ({ e, n })).sort((a, b) => String(b.e.date || '').localeCompare(String(a.e.date || '')) || a.n - b.n).map(x => x.e);
    const byYear = new Map<string, TimelineEvent[]>();
    this.events.forEach(e => { const y = /^\d{4}/.test(e.date || '') ? e.date.slice(0, 4) : 'Undated'; (byYear.get(y) || byYear.set(y, []).get(y)).push(e); });
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    this.years = Array.from(byYear.entries()).map(([year, rows]) => {
      const n = (t: string) => rows.filter(r => r.type === t).length;
      const parts = [n('inspection') && plural(n('inspection'), this.org.terms.inspection.singular.toLowerCase(), this.org.terms.inspection.plural.toLowerCase()),
                     n('report') && plural(n('report'), 'report', 'reports'), n('event') && plural(n('event'), 'event', 'events'),
                     n('weather') && plural(n('weather'), 'severe weather event', 'severe weather events')].filter(Boolean);
      return { year, rows, summary: parts.join(' · ') };
    });
    this.eventsSummary = this.events.length ? `${this.events.length} in ${plural(this.years.length, 'year', 'years')}` : '';
  }
}
