import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { combineLatest, from, Observable, of, Subject, Subscription } from 'rxjs';
import { catchError, distinctUntilChanged, map, switchMap, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { conditionOfFinding, inkOn } from '../models/condition';
import { methodOf, fromReportText, methodsOf } from '../models/methods';
import { plantIndex$, PlantTagIndex } from '../models/plant-tags';
import { levelsOf, Level, shortName } from '../models/plant-trends';
import { LimitDef, MeasureDef, trendsOf } from '../models/trends';
import { itemMethod } from '../review/data-types';
import { Change, tagFamily, UT_NOISE_MM, utStep, UtStep, worseChange } from './compare';
import { thicknessOf } from '../workspace/tag-thickness.component';
import { CHANGE_ORDER, changeLabel, countChanges, defaultDates, KindSides, ModuleChange, moduleChanges, SideData, sidesFor, TagChange, tagChanges } from './asset-compare';
import { EVENT_TYPES } from '../workspace/asset-timeline.component';
import { exposureCounts, exposureFacts, exposureLine } from '../models/exposure';

interface MeasureRow { tag: string; tagId: string; label: string; unit: string; decimals: number; from: number | null; to: number | null; fromDate: string; toDate: string;
                       worse: boolean | null; state: string; }
/** A tag's row, with its UT between the two dates when it has some. */
type TagRowUt = TagChange & { ut?: UtStep | null };
interface GroupRow { key: string; name: string; counts: Record<string, number>; indices: number[]; }

/** The map's colour for each change: the trend scale (worse warm, better cool), grey where nothing new is known. */
const CHANGE_TOKEN: Record<string, string> = {
  new: '--dd-trend-w3', worse: '--dd-trend-w2', same: '--dd-trend-mid', better: '--dd-trend-b2', cleared: '--dd-trend-b3', 'not-before': '--dd-ink-3', 'not-now': '--dd-line-strong',
};

/**
 * The asset's Compare tab (the timeline plan, B5): the asset at any two dates. Each side is, per kind of data, the
 * latest inspection of that kind on or before its date (compare/asset-compare.ts), and people can choose another; what
 * changed at each tag (and, on a solar plant, at each module and each part of the plant), how the measurements moved,
 * and what happened in between (lifecycle events, other inspections). A tag opens the two inspections' images side by
 * side (the inspection's Compare page). The classic side-by-side viewer stays one link away.
 */
@Component({
  selector: 'app-asset-compare',
  template: `
    <div class="ws-body ac">
      <div class="ac__bar" data-part="dates">
        <label>From <input type="date" [value]="from" (change)="setDates($any($event.target).value, to)" [max]="to" aria-label="From" data-field="from"></label>
        <mat-icon class="arrow" aria-hidden="true">arrow_forward</mat-icon>
        <label>To <input type="date" [value]="to" (change)="setDates(from, $any($event.target).value)" [min]="from" aria-label="To" data-field="to"></label>
        <span class="presets" role="group" aria-label="Quick choices">
          <button type="button" (click)="preset('latest')" data-preset="latest">Latest two</button>
          <button type="button" (click)="preset('year')" data-preset="year">A year back</button>
          <button type="button" (click)="preset('life')" data-preset="life">Whole life</button>
        </span>
        <span class="spacer"></span>
        <dd-data-layers scope="asset-compare" [layers]="layerDefs" (changed)="layersOn = $event; build()"></dd-data-layers>
      </div>

      @if (!inspections.length) {
        <p class="empty">Not inspected yet: there is nothing to compare.</p>
      } @else {
        <app-panel key="compare.data" title="Data compared" [summary]="dataSummary"
                   note="Each side is the latest data of each kind on or before its date. Choose another where you need to.">
          <table class="tbl kinds" data-part="kinds">
            <thead><tr><th>Kind</th><th>On {{ from }}</th><th>On {{ to }}</th><th></th></tr></thead>
            <tbody>
              @for (s of sides; track s.key) {
                <tr [attr.data-kind]="s.key">
                  <td><mat-icon class="mi">{{ icon(s.key) }}</mat-icon>{{ label(s.key) }}</td>
                  @for (side of ['from', 'to']; track side) {
                    <td>
                      <!-- each option says whether it is chosen: a value set on the select would come before its options -->
                      <select (change)="override(side, s.key, $any($event.target).value)" [attr.data-side]="side"
                              [attr.aria-label]="label(s.key) + ' ' + side">
                        @if (!$any(s)[side]) { <option value="" selected>None yet</option> }
                        @for (p of ofKind(s.key); track p.id) {
                          <option [value]="p.id" [selected]="p.id === $any(s)[side]?.id">{{ p.inspectionDate }} · {{ p.name }}</option>
                        }
                      </select>
                      @if ($any(s.chosen)[side]) { <span class="chosen" title="Chosen by hand">chosen</span> }
                    </td>
                  }
                  <td class="state">
                    @if (!s.from) { <span class="muted">Nothing before</span> }
                    @else if (!s.reinspected) { <span class="warn" data-part="not-reinspected">Not re-inspected in between</span> }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </app-panel>

        @if (loading) { <p class="muted">Reading the data…</p> }

        <div class="tiles" data-part="tiles" role="group" [attr.aria-label]="'Changes by ' + unitWord">
          @for (c of order; track c) {
            <button type="button" class="tile" [class.on]="only === c" [class.zero]="!counts[c]" (click)="only = only === c ? null : c; buildShown()"
                    [attr.data-change]="c" [attr.aria-pressed]="only === c">
              <span class="sw" [style.background]="colour(c)"></span>
              <span class="n">{{ counts[c] || 0 }}</span>
              <span class="l">{{ changeLabel(c) }}</span>
            </button>
          }
          <span class="tiles__unit">{{ unitWord }}</span>
        </div>

        @if (plant) {
          <app-panel key="compare.plant" title="On the plant" data-part="plant" [summary]="plantSummary">
            <div class="plant">
              <div class="plant__map">
                <app-plant-plan [file]="plant.file" [showFootprints]="false" [quiet]="true" [marks]="marks" [rings]="rings" selectionStyle="outline"
                                [selection]="groupPicked?.indices || []" [selected]="moduleIx" (picked)="pickModule($event.module)"></app-plant-plan>
              </div>
              <aside class="plant__side">
                @if (pickedModule; as m) {
                  <div data-part="module">
                    <b>Module {{ plant.file.modules[m.index][0] }}</b>
                    <span class="ch"><span class="dot" [style.background]="colour(m.change)"></span>{{ changeLabel(m.change) }}</span>
                    @for (k of m.kinds; track k.key) {
                      <div class="kline"><span class="muted">{{ label(k.key) }}</span> {{ k.from.label }} → {{ k.to.label }}</div>
                    }
                    @for (f of m.findings.to.concat(m.findings.from); track f.id) {
                      <a class="wf" [routerLink]="['/dashboard/projects', f.projectId, 'review']" [queryParams]="{ item: 'images_' + f.imageId, finding: f.id }">
                        <span class="chip" [style.background]="sev(f).colour" [style.color]="ink(sev(f).colour)">{{ f.severityLabel || sev(f).label }}</span>
                        {{ f.defectClass }} <span class="muted">{{ f.inspectionDate || dateOfInspection(f.projectId) }}</span>
                      </a>
                    }
                    <button type="button" class="link" (click)="moduleIx = -1; pickedModule = null">Back to the parts</button>
                  </div>
                } @else {
                  <label class="lvl">Parts by <select [value]="levelKey" (change)="levelKey = $any($event.target).value; buildGroups()" aria-label="Level">
                    @for (l of levels; track l.key) { <option [value]="l.key">{{ l.label }}</option> }
                  </select></label>
                  <div class="groups" data-part="groups">
                    @for (g of groups; track g.key) {
                      <button type="button" class="grow" [class.on]="groupPicked?.key === g.key" (click)="groupPicked = groupPicked?.key === g.key ? null : g">
                        <span class="gname">{{ g.name }}</span>
                        <span class="gcounts">
                          @for (c of order; track c) {
                            @if (g.counts[c]) { <span class="gc" [title]="changeLabel(c)"><span class="dot" [style.background]="colour(c)"></span>{{ g.counts[c] }}</span> }
                          }
                        </span>
                      </button>
                    }
                    @if (!groups.length) { <p class="muted">No changes on the plant.</p> }
                  </div>
                }
              </aside>
            </div>
            <p class="note">Modules with a finding on either side, coloured by what changed; a ring: not re-inspected. Pick a module for its findings.</p>
          </app-panel>
        }

        <app-panel key="compare.tags" title="By tag" data-part="tags" [summary]="tagSummary">
          <label class="only" panel-actions><input type="checkbox" [checked]="onlyChanges" (change)="onlyChanges = !onlyChanges; buildShown()" data-field="only-changes"> Only changes</label>
          <table class="tbl" data-part="tag-table">
            <thead><tr><th>Tag</th>@for (s of sides; track s.key) { <th>{{ label(s.key) }}</th> }<th>Change</th></tr></thead>
            <tbody>
              @for (r of shownTags; track r.tag.id) {
                <tr [attr.data-tag]="r.tag.id" [attr.data-change]="r.change" (click)="openTag(r)" (keydown.enter)="openTag(r)" tabindex="0"
                    [title]="'See ' + r.tag.name + ' in both inspections'">
                  <td class="tname">{{ r.tag.name }}</td>
                  @for (s of sides; track s.key) {
                    <td>
                      @if (kindOf(r, s.key); as k) {
                        <span class="dot" [style.background]="k.from.colour"></span>{{ k.inspectedFrom ? k.from.label : '—' }}
                        <span class="muted">→</span>
                        <span class="dot" [style.background]="k.to.colour"></span>{{ k.inspectedTo ? k.to.label : '—' }}
                      } @else { <span class="muted">—</span> }
                    </td>
                  }
                  <td><span class="ch"><span class="dot" [style.background]="colour(r.change)"></span>{{ changeLabel(r.change) }}</span>
                    @if (utOf(r); as u) { <div class="muted" data-part="ut-change" [attr.data-ut-change]="u.change">{{ u.text }}</div> }</td>
                </tr>
              }
              @if (!shownTags.length) {
                <tr><td [attr.colspan]="sides.length + 2" class="muted">{{ tagRows.length ? 'No tags with this change.' : 'No findings or images at a tag on either side.' }}</td></tr>
              }
            </tbody>
          </table>
          @if (moreTags) { <button type="button" class="link" (click)="tagLimit = tagLimit + 200; buildShown()">Show {{ moreTags }} more</button> }
        </app-panel>

        @if (measures.length) {
          <app-panel key="compare.measures" title="Measurements" data-part="measures" [summary]="measureSummary">
            <table class="tbl">
              <thead><tr><th>Tag</th><th>Measurement</th><th class="n">On {{ from }}</th><th class="n">On {{ to }}</th><th class="n">Change</th><th>Limit</th></tr></thead>
              <tbody>
                @for (m of measures; track m) {
                  <tr [attr.data-measure]="m.tagId + ':' + m.label">
                    <td>{{ m.tag }}</td><td>{{ m.label }}</td>
                    <td class="n">{{ fmt(m.from, m) }}@if (m.fromDate) { <span class="muted d"> {{ m.fromDate }}</span> }</td>
                    <td class="n">{{ fmt(m.to, m) }}@if (m.toDate) { <span class="muted d"> {{ m.toDate }}</span> }</td>
                    <td class="n">
                      @if (m.from !== null && m.to !== null && m.toDate !== m.fromDate) {
                        <span class="delta" [class.worse]="m.worse === true" [class.better]="m.worse === false">
                          <mat-icon>{{ m.to > m.from ? 'trending_up' : m.to < m.from ? 'trending_down' : 'trending_flat' }}</mat-icon>{{ delta(m) }}<span class="vh">{{ m.worse === true ? ' worse' : m.worse === false ? ' better' : '' }}</span>
                        </span>
                      } @else { <span class="muted">{{ m.from !== null && m.to !== null ? 'Not re-measured' : '—' }}</span> }
                    </td>
                    <td><span class="st" [class]="m.state">{{ stateText[m.state] }}</span></td>
                  </tr>
                }
              </tbody>
            </table>
          </app-panel>
        }

        <app-panel key="compare.exposure" title="What it went through between them" data-part="exposure-between" [summary]="exposureSummary"
                   note="The weather at its place between the two dates, from its sources; events are the severe ones and disasters reported near it.">
          @if (!exposure) { <p class="muted">{{ exposureNote }}</p> }
          @else {
            <div class="xfacts">
              @for (f of exposureTiles; track f.key) {
                <div class="xfact" [attr.data-exp]="f.key" [title]="f.tip"><span class="xv">{{ f.value }}</span><span class="xl">{{ f.label }}</span></div>
              }
            </div>
            @if (exposureKinds.length) {
              <div class="xcounts">@for (c of exposureKinds; track c.kind) { <span class="xcount" [attr.data-count]="c.kind">{{ c.label }} × {{ c.n }}</span> }</div>
            }
            @if (exposure.events?.worst?.length) {
              <ol class="between">
                @for (e of exposure.events.worst; track $index) {
                  <li data-type="weather"><span class="date">{{ e.day }}</span><mat-icon class="type">thunderstorm</mat-icon>{{ e.label }}{{ e.name ? ' ' + e.name : '' }}
                    <span class="muted">{{ e.severity }}{{ e.peak !== null && e.peak !== undefined ? ' · ' + e.peak + ' ' + (e.unit || '') : '' }}{{ e.distanceKm !== undefined && e.distanceKm !== null ? ' · reported ' + e.distanceKm + ' km away' : '' }}</span></li>
                }
              </ol>
            }
            <p class="muted small">Data for {{ exposure.coverage.withData }} of {{ exposure.coverage.days }} days{{ exposureSource ? ' · ' + exposureSource : '' }}.</p>
          }
        </app-panel>
        <app-panel key="compare.between" title="Between the dates" data-part="between" [summary]="betweenSummary">
          @if (!between.length) { <p class="muted">Nothing recorded between {{ from }} and {{ to }}.</p> }
          <ol class="between">
            @for (e of between; track e) {
              <li [attr.data-type]="e.type">
                <span class="date">{{ e.date }}</span><mat-icon class="type">{{ e.icon }}</mat-icon>
                @if (e.link) { <a [routerLink]="e.link">{{ e.title }}</a> } @else { {{ e.title }} }
                <span class="muted">{{ e.detail }}</span>
              </li>
            }
          </ol>
        </app-panel>
      }
    </div>
  `,
  styles: [`
    .ac__bar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 12px; margin-bottom: 16px; }
    .ac__bar label { display: inline-flex; align-items: center; gap: 6px; font-size: .84rem; color: var(--dd-ink-2); }
    .ac__bar input[type=date] { font: inherit; font-size: .86rem; padding: 5px 8px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm);
                                background: var(--dd-surface); color: var(--dd-ink); }
    .arrow { color: var(--dd-ink-3); font-size: 18px; width: 18px; height: 18px; }
    .presets { display: inline-flex; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); overflow: hidden; }
    .presets button { border: 0; border-left: 1px solid var(--dd-line); background: var(--dd-surface); padding: 5px 10px; font: inherit; font-size: .8rem; color: var(--dd-ink-2); cursor: pointer; }
    .presets button:first-child { border-left: 0; } .presets button:hover { color: var(--dd-primary); }
    .spacer { flex: 1; }
    .empty { color: var(--dd-ink-2); }
    .muted { color: var(--dd-ink-2); font-size: .8rem; }
    .tbl { width: 100%; border-collapse: collapse; font-size: .84rem; }
    .tbl th { text-align: left; font-size: .72rem; font-weight: 600; color: var(--dd-ink-2); padding: 6px 10px; border-bottom: 1px solid var(--dd-line); white-space: nowrap; }
    .tbl td { padding: 6px 10px; border-bottom: 1px solid var(--dd-line); vertical-align: middle; }
    .tbl .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    [data-part=tag-table] tbody tr { cursor: pointer; } [data-part=tag-table] tbody tr:hover { background: var(--dd-raised); }
    [data-part=tag-table] tbody tr:focus-visible { outline: 2px solid var(--dd-primary); outline-offset: -2px; }
    .tname { overflow-wrap: anywhere; }
    .kinds select { font: inherit; font-size: .82rem; padding: 3px 6px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface);
                    color: var(--dd-ink); max-width: 320px; }
    .mi { font-size: 16px; width: 16px; height: 16px; vertical-align: -3px; margin-right: 6px; color: var(--dd-ink-2); }
    .chosen { font-size: .7rem; color: var(--dd-primary); margin-left: 6px; }
    .warn { font-size: .78rem; font-weight: 600; color: var(--dd-watch); }
    .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; vertical-align: 0; flex: none; }
    .ch { display: inline-flex; align-items: center; font-weight: 600; font-size: .8rem; white-space: nowrap; }
    .tiles { display: flex; flex-wrap: wrap; gap: 8px; align-items: stretch; margin-bottom: 16px; }
    .tile { display: grid; grid-template-columns: auto auto; grid-template-rows: auto auto; column-gap: 8px; align-items: center; text-align: left;
            padding: 8px 14px 8px 12px; border: 1px solid var(--dd-line); border-radius: 6px; background: var(--dd-surface); cursor: pointer; font: inherit; color: var(--dd-ink); min-width: 110px; }
    .tile .sw { grid-row: 1 / span 2; width: 10px; height: 28px; border-radius: 3px; }
    .tile .n { font-size: 1.25rem; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1.1; }
    .tile .l { font-size: .74rem; color: var(--dd-ink-2); }
    .tile.zero { opacity: .55; } .tile.on { border-color: var(--dd-primary); box-shadow: 0 0 0 1px var(--dd-primary) inset; }
    .tile:focus-visible { outline: 2px solid var(--dd-primary); outline-offset: 2px; }
    .tiles__unit { align-self: center; font-size: .78rem; color: var(--dd-ink-2); }
    .plant { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 14px; }
    @media (max-width: 1000px) { .plant { grid-template-columns: 1fr; } }
    .plant__map app-plant-plan { display: block; height: 520px; border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; }
    .plant__side { max-height: 520px; overflow: auto; display: grid; gap: 6px; align-content: start; font-size: .84rem; }
    .lvl { display: flex; align-items: center; gap: 6px; font-size: .8rem; color: var(--dd-ink-2); }
    .lvl select { font: inherit; font-size: .8rem; padding: 3px 6px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
    .groups { display: grid; }
    .grow { display: flex; justify-content: space-between; gap: 8px; align-items: center; border: 0; border-bottom: 1px solid var(--dd-line); background: none; padding: 6px 4px;
            font: inherit; font-size: .82rem; color: var(--dd-ink); cursor: pointer; text-align: left; }
    .grow:hover { background: var(--dd-raised); } .grow.on { background: var(--dd-primary-soft); font-weight: 600; }
    .gcounts { display: inline-flex; gap: 8px; font-size: .74rem; font-variant-numeric: tabular-nums; color: var(--dd-ink-2); }
    .gc { display: inline-flex; align-items: center; } .gc .dot { width: 7px; height: 7px; margin-right: 3px; }
    .kline { font-size: .8rem; }
    .wf { display: flex; align-items: center; gap: 6px; font-size: .8rem; color: var(--dd-ink); padding: 3px 0; }
    .chip { display: inline-block; min-width: 60px; text-align: center; padding: 1px 6px; border-radius: 9px; font-size: .68rem; font-weight: 600; }
    .link { border: 0; background: none; padding: 4px 0; font: inherit; font-size: .8rem; color: var(--dd-primary); cursor: pointer; text-align: left; }
    .note { font-size: .78rem; color: var(--dd-ink-2); margin: 8px 0 0; }
    .only { display: inline-flex; align-items: center; gap: 6px; font-size: .8rem; color: var(--dd-ink-2); }
    .delta { display: inline-flex; align-items: center; gap: 3px; font-weight: 600; color: var(--dd-ink); }
    .delta mat-icon { font-size: 16px; width: 16px; height: 16px; color: var(--dd-ink-3); }
    .delta.worse mat-icon { color: var(--dd-trend-w3); } .delta.better mat-icon { color: var(--dd-trend-b3); }
    .d { font-size: .7rem; }
    .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .st { font-size: .76rem; font-weight: 600; color: var(--dd-ink-3); }
    .st.past-limit { color: var(--dd-critical); } .st.past-warning { color: var(--dd-watch); } .st.ok { color: var(--dd-ok); }
    .xfacts { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
    .xfact { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; }
    .xv { font-size: 1.1rem; font-weight: 700; font-variant-numeric: tabular-nums; } .xl { font-size: .74rem; color: var(--dd-ink-2); }
    .xcounts { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 4px; } .xcount { font-size: .76rem; border: 1px solid var(--dd-line); border-radius: 10px; padding: 1px 8px; }
    .small { font-size: .74rem; margin-top: 6px; }
    .between { list-style: none; margin: 0; padding: 0; }
    .between li { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-top: 1px solid var(--dd-line); font-size: .84rem; }
    .between li:first-child { border-top: 0; }
    .between .date { width: 92px; flex: none; color: var(--dd-ink-2); font-size: .8rem; font-variant-numeric: tabular-nums; }
    .between .type { font-size: 18px; width: 18px; height: 18px; color: var(--dd-primary); flex: none; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class AssetCompareComponent implements OnInit, OnDestroy {
  assetId = '';
  inspections: any[] = [];
  from = '';
  to = '';
  sides: KindSides[] = [];
  private overrides: Record<string, string> = {};
  loading = false;
  readonly order = CHANGE_ORDER;
  readonly changeLabel = changeLabel;
  counts: Record<string, number> = {};
  only: Change | null = null;
  unitWord = 'tags';
  dataSummary = '';

  tags: any[] = [];
  private findings: any[] = [];
  private events: any[] = [];
  private data = new Map<string, SideData>();
  private dataSub: Subscription | null = null;
  tagRows: TagChange[] = [];
  shownTags: TagChange[] = [];
  onlyChanges = true;
  tagLimit = 200;
  moreTags = 0;
  tagSummary = '';

  plant: PlantTagIndex | null = null;
  modules: ModuleChange[] = [];
  marks = new Map<number, string>();
  rings = new Set<number>();
  levels: Level[] = [];
  levelKey = '';
  groups: GroupRow[] = [];
  groupPicked: GroupRow | null = null;
  moduleIx = -1;
  pickedModule: ModuleChange | null = null;
  plantSummary = '';

  private defs: MeasureDef[] = [];
  private classLimits: Record<string, LimitDef> = {};
  private tagLimits: { id: string, limits: any, nominals: any }[] = [];
  measures: MeasureRow[] = [];
  measureSummary = '';
  readonly stateText: Record<string, string> = { 'past-limit': 'Past its limit', 'past-warning': 'Past its warning', ok: 'Within', 'no-limit': 'No limit set',
                                                'below-tmin': 'At or below tmin', due: 'Measurement due', 'no-tmin': 'No tmin given', 'one-reading': 'Within', 'no-reading': '—' };
  /** The kinds of data shown (shared/data-layers.component.ts): findings always; UT on or off. */
  readonly layerDefs = [{ key: 'ut', label: 'UT' }, { key: 'report', label: 'From reports' }];
  layersOn = new Set<string>(['ut', 'report']);
  /** The asset's UT (functions/src/api/thickness.ts). */
  private ut: any = null;
  utOf(r: any): UtStep | null { return this.layersOn.has('ut') ? (r as TagRowUt).ut || null : null; }

  /** Each CML's reading on or before each date: the change in between (the same reading twice: not re-measured). */
  private utAt(family: Set<string>): UtStep | null {
    return utStep(family, this.ut, rs => {
      const upTo = (d: string) => rs.filter((x: any) => String(x.date).slice(0, 10) <= d).pop() || null;
      const a = upTo(this.from), b = upTo(this.to);
      return { from: a, to: b && b !== a ? b : null };
    });
  }

  between: { date: string, type: string, title: string, detail: string, icon: string, link?: any[] }[] = [];
  /** What the asset went through between the two dates (environment/exposure.ts). */
  exposure: any = null;
  exposureTiles: any[] = [];
  exposureKinds: any[] = [];
  exposureSummary = '';
  exposureNote = 'Loading…';
  exposureSource = '';
  private exposureFor = '';
  betweenSummary = '';

  private children = new Map<string, any[]>();
  private families = new Map<string, Set<string>>();
  private colours: Record<string, string> = {};
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, private router: Router, public org: OrgContextService, private ui: UiService,
              private backend: BackendService, private cd: ChangeDetectorRef) { }

  ngOnInit(): void {
    const asset$ = this.route.parent.paramMap.pipe(map(p => p.get('assetId') || ''), distinctUntilChanged(), takeUntil(this.destroy$));
    asset$.subscribe(id => {
      this.assetId = id; this.overrides = {}; this.data.clear(); this.from = ''; this.to = '';
      this.backend.platformApi.lifecycle.limits(id).then(r => { this.defs = r.measurements; this.classLimits = r.limits; this.tagLimits = r.tags; this.build(); }).catch(() => null);
    });
    asset$.pipe(switchMap(id => combineLatest([this.backend.getAssetTags(id), this.backend.getAssetFindings(id),
                                               this.backend.assetEvents$(id).pipe(catchError(() => of([])))])), takeUntil(this.destroy$))
      .subscribe(([tags, findings, events]: any) => {
        this.tags = tags || []; this.findings = (findings || []).filter((f: any) => !f.deleted); this.events = events || [];
        const aid = this.assetId;
        thicknessOf(this.backend, aid).then(d => { if (this.assetId === aid) { this.ut = d; this.build(); } });
        this.children = new Map(); this.families.clear();
        this.tags.forEach(t => { if (t.parentId) { (this.children.get(t.parentId) || this.children.set(t.parentId, []).get(t.parentId)).push(t); } });
        this.start();
      });
    asset$.pipe(switchMap(id => from(this.org.modulesOf(id)).pipe(switchMap(m => m.includes('plant-layout') ? plantIndex$(this.backend, id) : of(null)),
                                                                   catchError(() => of(null)))), takeUntil(this.destroy$))
      .subscribe(ix => {
        this.plant = ix;
        this.levels = ix ? levelsOf(ix.file, ix.structure) : [];
        if (!this.levels.some(l => l.key === this.levelKey)) { this.levelKey = this.levels[0]?.key || ''; }
        this.build();
      });
    this.ui.changeAssetOrProjectData$.pipe(takeUntil(this.destroy$)).subscribe(() => this.start());
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); this.dataSub?.unsubscribe(); }

  label(k: string): string { return methodOf(k).label; }
  icon(k: string): string { return methodOf(k).icon; }
  sev(f: any) { return conditionOfFinding(f); }
  ink(c: string): string { return inkOn(c); }
  colour(c: string): string { return this.colours[c] || '#999'; }
  ofKind(k: string): any[] { return this.inspections.filter(p => methodsOf(p).includes(k)).slice().reverse(); }
  kindOf(r: TagChange, k: string) { return r.kinds.find(x => x.key === k) || null; }
  dateOfInspection(id: string): string { return this.inspections.find(p => p.id === id)?.inspectionDate || ''; }

  /** The inspections and the dates (from the address, else the latest two of a kind). */
  private start(): void {
    if (!this.assetId) { return; }
    this.inspections = this.org.inspectionsOfAsset(this.assetId).filter(p => p.inspectionDate)
      .sort((a, b) => String(a.inspectionDate).localeCompare(String(b.inspectionDate)));
    if (!this.from || !this.to) {
      const q = this.route.snapshot.queryParamMap, d = defaultDates(this.inspections);
      const ok = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
      this.from = ok(q.get('from')) ? q.get('from') : d?.from || '';
      this.to = ok(q.get('to')) ? q.get('to') : d?.to || '';
    }
    this.load();
  }

  setDates(from: string, to: string): void {
    if (!from || !to) { return; }
    [this.from, this.to] = from <= to ? [from, to] : [to, from];
    this.router.navigate([], { relativeTo: this.route, queryParams: { from: this.from, to: this.to }, replaceUrl: true });
    this.load();
  }

  preset(k: 'latest' | 'year' | 'life'): void {
    this.overrides = {};
    const last = this.inspections[this.inspections.length - 1]?.inspectionDate?.slice(0, 10);
    if (!last) { return; }
    if (k === 'latest') { const d = defaultDates(this.inspections); this.setDates(d.from, d.to); }
    if (k === 'year') { const y = new Date(`${last}T00:00:00Z`); y.setUTCFullYear(y.getUTCFullYear() - 1); this.setDates(y.toISOString().slice(0, 10), last); }
    if (k === 'life') { this.setDates(this.inspections[0].inspectionDate.slice(0, 10), last); }
  }

  override(side: string, kind: string, id: string): void {
    if (id) { this.overrides[`${side}:${kind}`] = id; } else { delete this.overrides[`${side}:${kind}`]; }
    this.load();
  }

  /** Each side's inspections, and their images (to know which tags each looked at). */
  private loadExposure(): void {
    const key = `${this.assetId}|${this.from}|${this.to}`;
    if (!this.assetId || !this.from || !this.to || key === this.exposureFor) { return; }
    this.exposureFor = key; this.exposure = null; this.exposureNote = 'Loading…'; this.exposureSummary = '';
    this.backend.platformApi.environment.exposureBetween(this.assetId, this.from, this.to).then((r: any) => {
      if (key !== this.exposureFor) { return; }
      const p = r?.profile;
      if (!r?.place) { this.exposureNote = 'This asset has no place yet: give it (or its site) a location to see its weather.'; }
      else if (!p?.coverage?.withData) { this.exposureNote = 'No weather data held for these dates (the installation keeps data from when its source was chosen, back as far as its operators set).'; }
      else {
        this.exposure = p; this.exposureTiles = exposureFacts(p); this.exposureKinds = exposureCounts(p);
        this.exposureSummary = exposureLine(p).split(' · ').slice(0, 3).join(' · ');
        this.exposureSource = r.source ? `${r.source.label} first, then the installation's sources` : '';
      }
      this.cd.markForCheck();
    }).catch(() => { this.exposureNote = 'Could not read the weather for these dates.'; this.cd.markForCheck(); });
  }

  private load(): void {
    this.loadExposure();
    this.sides = sidesFor(this.inspections, this.from, this.to, this.overrides);
    const ids = Array.from(new Set(this.sides.flatMap(s => [s.from?.id, s.to?.id]).filter(Boolean))) as string[];
    const missing = ids.filter(id => !this.data.has(id));
    this.dataSub?.unsubscribe();
    if (!missing.length) { this.build(); return; }
    this.loading = true; this.cd.markForCheck();
    this.dataSub = combineLatest(missing.map(id => this.side$(id))).subscribe(list => {
      list.forEach((items, n) => this.data.set(missing[n], { items, findings: [] }));
      this.loading = false;
      this.build();
    });
  }

  private side$(projectId: string): Observable<any[]> {
    const p = this.inspections.find(x => x.id === projectId);
    return combineLatest([this.backend.getInspectionEvidence$(this.assetId, projectId).pipe(catchError(() => of([]))),
                          this.backend.watchDataSets$(projectId).pipe(catchError(() => of([])))]).pipe(
      map(([items, sets]: any) => (Array.isArray(items) ? items : []).map((e: any) => ({ ...e,
        method: itemMethod(e, (sets || []).find((d: any) => d.path === e.folderPath), items, p?.projectType === 'thermal') }))));
  }

  private family = (id: string): Set<string> => {
    let ids = this.families.get(id);
    if (!ids) {
      ids = new Set<string>();
      const add = (x: string) => { if (ids.has(x)) { return; } ids.add(x); (this.children.get(x) || []).forEach(t => add(t.id)); };
      add(id);
      this.families.set(id, ids);
    }
    return ids;
  };

  build(): void {
    const css = getComputedStyle(document.documentElement);
    Object.entries(CHANGE_TOKEN).forEach(([k, v]) => this.colours[k] = css.getPropertyValue(v).trim());
    if (!this.sides.length) { this.cd.markForCheck(); return; }
    // each inspection's findings (all of them: the asset's list)
    // findings from old reports (report import) shown or not (the From reports layer)
    this.data.forEach((d, id) => d.findings = this.findings.filter(f => f.projectId === id && (this.layersOn.has('report') || f.origin !== 'report-import')));
    this.dataSummary = this.sides.map(s => `${this.label(s.key)}: ${s.reinspected ? (s.from ? `${s.from.inspectionDate} → ${s.to.inspectionDate}` : `only ${s.to.inspectionDate}`) : 'not re-inspected'}`).join(' · ');

    // tags: on a solar plant its own tags are its modules and parts, compared on the plant; the table has the others
    const tags = this.plant ? this.tags.filter(t => !t.plant) : this.tags;
    const rows: TagRowUt[] = this.loading ? [] : tagChanges(tags, this.family, this.sides, this.data);
    if (!this.loading && this.ut && this.layersOn.has('ut')) {
      // its UT too: a CML that got thinner (or reached tmin) is a change, like a worse finding (the rule of 2026-12-01)
      const byId = new Map(rows.map(r => [r.tag.id, r]));
      for (const t of tags) {
        const u = this.utAt(tagFamily(tags, t.id));
        if (!u) { continue; }
        const r = byId.get(t.id);
        if (r) { r.ut = u; r.change = worseChange(r.change, u.change === 'not-now' ? null : u.change); }
        else { rows.push({ tag: t, kinds: [], change: u.change === 'not-now' ? 'same' : u.change, ut: u }); }
      }
    }
    this.tagRows = rows
      .sort((a, b) => this.order.indexOf(a.change) - this.order.indexOf(b.change) || String(a.tag.name).localeCompare(String(b.tag.name), undefined, { numeric: true }));
    const tagCounts = countChanges(this.tagRows);
    this.tagSummary = this.summaryOf(tagCounts, 'tag');

    // the plant's modules
    if (this.plant) {
      this.modules = moduleChanges(this.plant.file, this.sides, this.findings, f => this.plant.moduleOfFinding(f));
      this.marks = new Map(this.modules.filter(m => m.change !== 'not-now').map(m => [m.index, this.colour(m.change)]));
      this.rings = new Set(this.modules.filter(m => m.change === 'not-now').map(m => m.index));
      this.counts = countChanges(this.modules);
      this.unitWord = 'modules';
      this.plantSummary = this.summaryOf(this.counts, 'module');
      this.buildGroups();
      if (this.pickedModule) { this.pickedModule = this.modules.find(m => m.index === this.pickedModule.index) || null; }
    } else {
      this.counts = tagCounts;
      this.unitWord = 'tags';
    }
    this.buildShown();
    this.buildMeasures();
    this.buildBetween();
    this.cd.markForCheck();
  }

  private summaryOf(n: Record<string, number>, word: string): string {
    const total = Object.values(n).reduce((a, b) => a + b, 0);
    const att = (n['new'] || 0) + (n['worse'] || 0);
    return total ? `${total} ${word}${total === 1 ? '' : 's'}${att ? ` · ${att} new or worse` : ''}` : '';
  }

  buildShown(): void {
    let rows = this.tagRows;
    if (this.onlyChanges) { rows = rows.filter(r => r.change !== 'same'); }
    if (this.only && !this.plant) { rows = rows.filter(r => r.change === this.only); }
    this.moreTags = Math.max(0, rows.length - this.tagLimit);
    this.shownTags = rows.slice(0, this.tagLimit);
    if (this.plant) {
      const keep = this.only ? this.modules.filter(m => m.change === this.only) : this.modules;
      this.marks = new Map(keep.filter(m => m.change !== 'not-now').map(m => [m.index, this.colour(m.change)]));
      this.rings = new Set(keep.filter(m => m.change === 'not-now').map(m => m.index));
      this.buildGroups();
    }
    this.cd.markForCheck();
  }

  buildGroups(): void {
    const level = this.levels.find(l => l.key === this.levelKey);
    if (!this.plant || !level) { this.groups = []; return; }
    const by = new Map<string, GroupRow>();
    const mods = this.only ? this.modules.filter(m => m.change === this.only) : this.modules;
    mods.forEach(m => {
      const key = level.of(m.index) || '';
      if (!key) { return; }
      const g = by.get(key) || by.set(key, { key, name: shortName(key), counts: {}, indices: [] }).get(key);
      g.counts[m.change] = (g.counts[m.change] || 0) + 1;
    });
    // each part's modules (for its outline on the map)
    if (by.size) { this.plant.file.modules.forEach((_, i) => { const g = by.get(level.of(i) || ''); if (g) { g.indices.push(i); } }); }
    const att = (g: GroupRow) => (g.counts['new'] || 0) * 2 + (g.counts['worse'] || 0) * 2 + (g.counts['not-before'] || 0);
    this.groups = Array.from(by.values()).sort((a, b) => att(b) - att(a) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (this.groupPicked) { this.groupPicked = this.groups.find(g => g.key === this.groupPicked.key) || null; }
    this.cd.markForCheck();
  }

  pickModule(i: number): void {
    this.moduleIx = i;
    this.pickedModule = this.modules.find(m => m.index === i) || null;
    this.cd.markForCheck();
  }

  /** A tag in both inspections, side by side (the inspection's Compare page, tag by tag), for its most telling kind. */
  openTag(r: TagChange): void {
    const k = r.kinds.find(x => x.change === r.change) || r.kinds[0];
    const s = this.sides.find(x => x.key === k?.key);
    if (!s) { return; }
    const later = s.reinspected ? s.to : s.from, earlier = s.reinspected ? s.from : null;
    if (!later) { return; }
    this.router.navigate(['/dashboard/projects', later.id, earlier ? 'compare' : 'review'],
      { queryParams: earlier ? { with: earlier.id, mode: 'tag', tag: r.tag.id } : {} });
  }

  // ---------- measurements

  private buildMeasures(): void {
    const fromIds = new Set(this.sides.map(s => s.from?.id).filter(Boolean)), toIds = new Set(this.sides.map(s => s.to?.id).filter(Boolean));
    const dates = new Map(this.inspections.map(p => [p.id, String(p.inspectionDate).slice(0, 10)]));
    const used = this.findings.filter(f => fromIds.has(f.projectId) || toIds.has(f.projectId));
    const trends = this.defs.length ? trendsOf(used, id => dates.get(id) || null, this.defs, this.classLimits, this.tagLimits) : [];
    const name = (id: string) => this.tags.find(t => t.id === id)?.name || 'A tag';
    // UT: each CML's wall thickness on each date (its reading on or before it)
    const utRows: MeasureRow[] = !this.ut?.cmls?.length || !this.layersOn.has('ut') ? [] : this.ut.cmls.map((c: any) => {
      const rs = (this.ut.readings || []).filter((r: any) => r.tagId === c.id).sort((x: any, y: any) => String(x.date).localeCompare(String(y.date)));
      const upTo = (d: string) => rs.filter((x: any) => String(x.date).slice(0, 10) <= d).pop() || null;
      const a = upTo(this.from), b = upTo(this.to);
      if (!a && !b) { return null; }
      const st = (this.ut.assessment?.cmls || []).find((x: any) => x.tagId === c.id)?.state || 'no-reading';
      return { tag: c.name, tagId: c.id, label: 'Wall thickness (UT)', unit: 'mm', decimals: 1, from: a?.value ?? null, to: b?.value ?? null,
               fromDate: a ? String(a.date).slice(0, 10) : '', toDate: b ? String(b.date).slice(0, 10) : '',
               worse: a && b && a !== b ? (b.value < a.value - UT_NOISE_MM ? true : null) : null, state: st };
    }).filter(Boolean);
    this.measures = trends.map((t): MeasureRow => {
      const pf = t.points.filter(p => fromIds.has(p.projectId)).pop() || null, pt = t.points.filter(p => toIds.has(p.projectId)).pop() || null;
      const d = pf && pt ? pt.value - pf.value : 0;
      return { tag: name(t.tagId), tagId: t.tagId, label: t.def.label, unit: t.def.unit, decimals: t.def.decimals,
               from: pf?.value ?? null, to: pt?.value ?? null, fromDate: pf?.date || '', toDate: pt?.date || '',
               worse: !d ? null : (t.def.worse === 'up' ? d > 0 : d < 0), state: t.state };
    }).concat(utRows).sort((a, b) => Number(b.worse === true) - Number(a.worse === true) || a.tag.localeCompare(b.tag, undefined, { numeric: true }));
    const worse = this.measures.filter(m => m.worse === true).length;
    this.measureSummary = `${this.measures.length} measurement${this.measures.length === 1 ? '' : 's'}${worse ? ` · ${worse} worse` : ''}`;
  }

  fmt(v: number | null, m: MeasureRow): string { return v === null ? '—' : `${v.toFixed(m.decimals)} ${m.unit}`.trim(); }
  delta(m: MeasureRow): string { const d = m.to - m.from; return `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d).toFixed(m.decimals)} ${m.unit}`.trim(); }

  // ---------- between the dates

  private buildBetween(): void {
    const inRange = (d: string) => !!d && d > this.from && d <= this.to;
    const used = new Set(this.sides.flatMap(s => [s.from?.id, s.to?.id]).filter(Boolean));
    const evs = this.events.filter(e => !e.deleted && inRange(e.date)).map(e => {
      const t = EVENT_TYPES.find(x => x.key === e.type) || EVENT_TYPES[EVENT_TYPES.length - 1];
      return { date: e.date, type: 'event', title: e.title, detail: t.label, icon: t.icon };
    });
    const insp = this.inspections.filter(p => inRange(String(p.inspectionDate).slice(0, 10))).map(p => ({
      date: String(p.inspectionDate).slice(0, 10), type: 'inspection', title: p.name, icon: 'travel_explore', link: ['/dashboard/projects', p.id],
      detail: [used.has(p.id) ? 'compared here' : `${methodsOf(p).map(k => this.label(k)).join(' · ')}: not compared`, fromReportText(p)].filter(Boolean).join(' · ') }));
    this.between = [...evs, ...insp].sort((a, b) => a.date.localeCompare(b.date));
    this.betweenSummary = this.between.length ? `${evs.length} event${evs.length === 1 ? '' : 's'} · ${insp.length} ${insp.length === 1 ? this.org.terms.inspection.singular.toLowerCase() : this.org.terms.inspection.plural.toLowerCase()}` : '';
  }
}
