import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, Output, ViewChild } from '@angular/core';
import { Condition, CONDITIONS, inkOn } from '../models/condition';

/** One lane's marks, in the chart's own coordinates. */
interface Mark { x: number; kind: 'done' | 'event' | 'report' | 'due'; colour?: string; label: string; tip: string; link?: any[]; icon?: string; }
interface Band { x1: number; x2: number; kind: 'condition' | 'overdue'; colour?: string; ink?: string; label: string; tip: string; }
interface Lane { key: string; title: string; sub: string; marks: Mark[]; bands: Band[]; }

const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const EVENT_ICON: Record<string, string> = { commissioning: '⚑', maintenance: '⚒', repair: '✚', replacement: '⇄', modification: '✎', storm: '☇',
                                             incident: '!', decommissioning: '⏻', other: '•' };

function ms(date: string): number { return new Date(`${String(date).slice(0, 10)}T00:00:00Z`).getTime(); }
function addMonths(date: string, months: number): string {
  const d = new Date(`${String(date).slice(0, 10)}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.toISOString().slice(0, 10);
}
const today = () => new Date().toISOString().slice(0, 10);
const every = (m: number) => m === 1 ? 'every month' : m % 12 === 0 ? (m === 12 ? 'every year' : `every ${m / 12} years`) : `every ${m} months`;

/**
 * The asset's life on one time axis (the timeline plan, B2): its condition over time (each inspection's worst
 * findings, the latest of each kind of inspection counting), a lane for each item of its schedule (when it was done,
 * stretches it was overdue, the next due date), other inspections, lifecycle events and reports, and today. Marks have
 * tooltips and take keyboard focus; an inspection's mark opens it. The event list below the chart is its table.
 */
@Component({
  selector: 'app-asset-lifeline',
  template: `
    <div class="ll__bar">
      <div class="ll__ranges" role="group" aria-label="Time range">
        @for (r of ranges; track r.key) {
          <button type="button" [class.on]="range === r.key" (click)="setRange(r.key)" [attr.aria-pressed]="range === r.key" [attr.data-range]="r.key">{{ r.label }}</button>
        }
      </div>
      <div class="ll__legend" aria-hidden="true">
        @for (c of legend; track c.key) { <span><i [style.background]="c.colour"></i>{{ c.label }}</span> }
        <span><i class="hatch"></i>Overdue</span>
        <span><i class="due"></i>Next due</span>
      </div>
    </div>
    <div class="ll" #box (mouseleave)="tip = null">
      @if (width) {
        <svg [attr.width]="width" [attr.height]="height" [attr.viewBox]="'0 0 ' + width + ' ' + height" role="img" [attr.aria-label]="summary">
          <defs>
            <pattern id="ll-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" class="hatch-bg"></rect><line x1="0" y1="0" x2="0" y2="6" class="hatch-line"></line>
            </pattern>
          </defs>
          <!-- years -->
          @for (t of ticks; track t.x) {
            <line class="grid" [attr.x1]="t.x" [attr.x2]="t.x" [attr.y1]="AXIS" [attr.y2]="height"></line>
            <text class="tick" [attr.x]="t.x + 4" [attr.y]="AXIS - 6">{{ t.label }}</text>
          }
          @for (l of lanes; track l.key; let i = $index) {
            <g [attr.transform]="'translate(0,' + (AXIS + i * LANE) + ')'" [attr.data-lane]="l.key">
              <line class="lane-line" [attr.x1]="left" [attr.x2]="width - 8" [attr.y1]="LANE" [attr.y2]="LANE"></line>
              <text class="lane-title" x="0" [attr.y]="LANE / 2 - 1">{{ l.title }}</text>
              <text class="lane-sub" x="0" [attr.y]="LANE / 2 + 12">{{ l.sub }}</text>
              @for (b of l.bands; track $index) {
                <rect [attr.x]="b.x1" [attr.y]="b.kind === 'condition' ? 6 : LANE / 2 - 7" [attr.width]="Math.max(2, b.x2 - b.x1 - 2)"
                      [attr.height]="b.kind === 'condition' ? LANE - 12 : 14" rx="3"
                      [attr.fill]="b.kind === 'overdue' ? 'url(#ll-hatch)' : b.colour" [class]="'band ' + b.kind" tabindex="0" [attr.aria-label]="b.tip"
                      (mouseenter)="show($event, b.tip)" (focus)="show($event, b.tip)" (blur)="tip = null"></rect>
                @if (b.kind === 'condition' && b.x2 - b.x1 > b.label.length * 6.5 + 12) {
                  <text class="band-label" [attr.x]="b.x1 + 6" [attr.y]="LANE / 2 + 4" [attr.fill]="b.ink">{{ b.label }}</text>
                }
              }
              @for (m of l.marks; track $index) {
                @if (m.kind === 'due') {
                  <path [attr.d]="diamond(m.x)" class="due" tabindex="0" [attr.aria-label]="m.tip"
                        (mouseenter)="show($event, m.tip)" (focus)="show($event, m.tip)" (blur)="tip = null"></path>
                } @else if (m.kind === 'event' || m.kind === 'report') {
                  <g class="ev" tabindex="0" [attr.aria-label]="m.tip" (mouseenter)="show($event, m.tip)" (focus)="show($event, m.tip)" (blur)="tip = null">
                    <rect [attr.x]="m.x - 9" [attr.y]="LANE / 2 - 9" width="18" height="18" rx="4" [class]="m.kind"></rect>
                    <text [attr.x]="m.x" [attr.y]="LANE / 2 + 4" text-anchor="middle" class="ev-icon">{{ m.icon }}</text>
                  </g>
                } @else {
                  <circle [attr.cx]="m.x" [attr.cy]="LANE / 2" r="6" [attr.fill]="m.colour" class="done" [class.link]="!!m.link" tabindex="0" [attr.aria-label]="m.tip"
                          (mouseenter)="show($event, m.tip)" (focus)="show($event, m.tip)" (blur)="tip = null" (click)="m.link && open.emit(m.link)"
                          (keydown.enter)="m.link && open.emit(m.link)"></circle>
                }
              }
            </g>
          }
          @if (todayX !== null) {
            <line class="today" [attr.x1]="todayX" [attr.x2]="todayX" [attr.y1]="AXIS - 18" [attr.y2]="height"></line>
            <text class="today-label" [attr.x]="todayX" [attr.y]="AXIS - 20" text-anchor="middle">Today</text>
          }
        </svg>
      }
      @if (tip) {
        <div class="ll__tip" role="tooltip" [style.left.px]="tip.x" [style.top.px]="tip.y">{{ tip.text }}</div>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .ll__bar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }
    .ll__ranges { display: inline-flex; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); overflow: hidden; }
    .ll__ranges button { border: 0; background: var(--dd-surface); color: var(--dd-ink-2); font: 500 .8rem var(--dd-font); padding: 5px 12px; cursor: pointer; }
    .ll__ranges button + button { border-left: 1px solid var(--dd-line); }
    .ll__ranges button.on { background: var(--dd-primary-soft); color: var(--dd-ink); font-weight: 600; }
    .ll__ranges button:focus-visible { outline: 2px solid var(--dd-primary); outline-offset: -2px; }
    .ll__legend { display: flex; gap: 12px; flex-wrap: wrap; font-size: .76rem; color: var(--dd-ink-2); }
    .ll__legend span { display: inline-flex; align-items: center; gap: 5px; }
    .ll__legend i { width: 12px; height: 10px; border-radius: 2px; display: inline-block; }
    .ll__legend i.hatch { background: repeating-linear-gradient(45deg, var(--dd-serious) 0 2px, transparent 2px 5px); border: 1px solid var(--dd-serious); }
    .ll__legend i.due { width: 9px; height: 9px; transform: rotate(45deg); border: 2px solid var(--dd-ink-2); border-radius: 1px; }
    .ll { position: relative; width: 100%; overflow: hidden; }
    svg { display: block; font-family: var(--dd-font); }
    .grid { stroke: var(--dd-line); stroke-width: 1; }
    .tick { fill: var(--dd-ink-3); font-size: 11px; font-variant-numeric: tabular-nums; }
    .lane-line { stroke: var(--dd-line); stroke-width: 1; }
    .lane-title { fill: var(--dd-ink); font-size: 12.5px; font-weight: 600; }
    .lane-sub { fill: var(--dd-ink-3); font-size: 11px; }
    .band.condition { stroke: var(--dd-surface); stroke-width: 2; }
    .band.overdue { stroke: var(--dd-serious); stroke-width: 1; }
    .hatch-bg { fill: var(--dd-serious-soft); } .hatch-line { stroke: var(--dd-serious); stroke-width: 2; }
    .band-label { font-size: 11px; font-weight: 600; pointer-events: none; }
    .done { stroke: var(--dd-surface); stroke-width: 2; }
    .done.link { cursor: pointer; }
    .due { fill: var(--dd-surface); stroke: var(--dd-ink-2); stroke-width: 2; }
    .ev rect.event { fill: var(--dd-surface); stroke: var(--dd-watch); stroke-width: 1.5; }
    .ev rect.report { fill: var(--dd-surface); stroke: var(--dd-primary); stroke-width: 1.5; }
    .ev-icon { font-size: 11px; fill: var(--dd-ink); pointer-events: none; }
    .today { stroke: var(--dd-primary); stroke-width: 2; stroke-dasharray: 4 3; }
    .today-label { fill: var(--dd-primary); font-size: 11px; font-weight: 600; }
    [tabindex]:focus { outline: none; } [tabindex]:focus-visible { stroke: var(--dd-primary); stroke-width: 3; }
    .ll__tip { position: absolute; transform: translate(-50%, calc(-100% - 10px)); background: var(--dd-ink); color: var(--dd-surface);
               font-size: .76rem; line-height: 1.35; padding: 5px 8px; border-radius: 4px; pointer-events: none; white-space: pre-line; max-width: 280px;
               box-shadow: 0 2px 8px rgba(0,0,0,.2); z-index: 2; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class AssetLifelineComponent implements OnChanges, AfterViewInit, OnDestroy {
  /** The asset's inspections (not deleted). */
  @Input() inspections: any[] = [];
  /** Each inspection's condition (its worst finding, in the tag chosen). */
  @Input() conditions: Record<string, Condition> = {};
  /** The asset's schedule (api/lifecycle.ts: items with what was done, next due; when commissioned). */
  @Input() schedule: { items: any[], commissioned: string | null } | null = null;
  @Input() events: any[] = [];
  @Input() reports: { date: string, title: string, link?: any[] }[] = [];
  /** The asset's UT (functions/src/api/thickness.ts), and the CMLs to show (the tag chosen and those inside it; null: all). */
  @Input() ut: any = null;
  @Input() utTags: Set<string> | null = null;
  @Output() open = new EventEmitter<any[]>();
  @ViewChild('box') box?: ElementRef<HTMLElement>;

  readonly Math = Math;
  readonly AXIS = 34;
  readonly LANE = 44;
  readonly ranges = [{ key: 'life', label: 'Whole life' }, { key: '5y', label: '5 years' }, { key: '2y', label: '2 years' }];
  readonly legend = ['none', 'minor', 'moderate', 'severe'].map(k => CONDITIONS[k as Condition['key']]);
  range = 'life';
  width = 0;
  height = 0;
  left = 210;
  lanes: Lane[] = [];
  ticks: { x: number, label: string }[] = [];
  todayX: number | null = null;
  summary = '';
  tip: { x: number, y: number, text: string } | null = null;
  private observer?: ResizeObserver;

  constructor(private cd: ChangeDetectorRef) { }

  ngAfterViewInit(): void {
    const el = this.box?.nativeElement;
    if (!el) { return; }
    this.observer = new ResizeObserver(() => { const w = Math.floor(el.clientWidth); if (w && w !== this.width) { this.width = w; this.build(); } });
    this.observer.observe(el);
    this.width = Math.floor(el.clientWidth);
    this.build();
  }

  ngOnChanges(): void { if (this.width) { this.build(); } }
  ngOnDestroy(): void { this.observer?.disconnect(); }

  setRange(r: string): void { this.range = r; this.build(); }

  diamond(x: number): string { const y = this.LANE / 2; return `M${x} ${y - 7} L${x + 7} ${y} L${x} ${y + 7} L${x - 7} ${y} Z`; }

  show(e: Event, text: string): void {
    const host = this.box?.nativeElement.getBoundingClientRect();
    const r = (e.target as Element).getBoundingClientRect();
    if (!host) { return; }
    this.tip = { x: Math.min(Math.max(r.left + r.width / 2 - host.left, 120), host.width - 120), y: r.top - host.top, text };
    this.cd.markForCheck();
  }

  /** The time the chart spans: the asset's whole life (with what is due next), or the last few years and the next. */
  private span(): [number, number] {
    const now = ms(today());
    const dates: number[] = [now];
    this.inspections.forEach(p => p.inspectionDate && dates.push(ms(p.inspectionDate)));
    this.events.forEach(e => e.date && dates.push(ms(e.date)));
    [...(this.ut?.readings || []), ...(this.ut?.pec || [])].forEach((r: any) => r.date && dates.push(ms(r.date)));
    (this.schedule?.items || []).forEach(i => i.nextDue && dates.push(ms(i.nextDue)));
    if (this.schedule?.commissioned) { dates.push(ms(this.schedule.commissioned)); }
    if (this.range === '5y') { return [now - 4 * 365 * DAY, now + 365 * DAY]; }
    if (this.range === '2y') { return [now - 1.5 * 365 * DAY, now + 0.5 * 365 * DAY]; }
    const lo = Math.min(...dates), hi = Math.max(...dates);
    const pad = Math.max(60 * DAY, (hi - lo) * 0.04);
    return [lo - pad, hi + pad];
  }

  build(): void {
    if (!this.width) { return; }
    this.left = this.width < 560 ? 130 : 210;
    const [t0, t1] = this.span();
    const right = this.width - 12;
    const x = (date: string) => this.left + (ms(date) - t0) / (t1 - t0) * (right - this.left);
    const inView = (date: string) => ms(date) >= t0 && ms(date) <= t1;
    const clamp = (v: number) => Math.max(this.left, Math.min(right, v));
    const now = today();
    const lanes: Lane[] = [];

    // condition over time: after each inspection, the worst of the latest inspection of each kind
    const asc = this.inspections.filter(p => p.inspectionDate).slice().sort((a, b) => String(a.inspectionDate).localeCompare(String(b.inspectionDate)));
    // as the asset's summary (functions/src/jobs/summaries.ts): an untyped inspection holding UT readings and no findings is a thickness one
    const kindOf = (p: any) => p.inspectionTypeKey || (p.hasThickness && !(this.conditions[p.id] && this.conditions[p.id] !== CONDITIONS.none) ? 'thickness'
      : (p.methods || []).includes('thermal') || p.projectType === 'thermal' ? 'thermal' : 'visual');
    const latest = new Map<string, Condition>();
    const cond: Band[] = [];
    asc.forEach((p, i) => {
      latest.set(kindOf(p), this.conditions[p.id] || CONDITIONS.none);
      const worst = Array.from(latest.values()).reduce((a, b) => (b.rank > a.rank ? b : a));
      const from = String(p.inspectionDate).slice(0, 10), to = i + 1 < asc.length ? String(asc[i + 1].inspectionDate).slice(0, 10) : now;
      const prev = cond[cond.length - 1];
      if (prev && prev.label === worst.label) { prev.x2 = clamp(x(to)); prev.tip = prev.tip.replace(/ to .*$/, ` to ${to}`); return; }
      cond.push({ x1: clamp(x(from)), x2: clamp(x(to)), kind: 'condition', colour: worst.colour, ink: inkOn(worst.colour), label: worst.label,
                  tip: `${worst.label} from ${from} to ${to}` });
    });
    lanes.push({ key: 'condition', title: 'Condition', sub: 'worst of the latest of each kind', marks: [], bands: cond.filter(b => b.x2 > b.x1) });

    // each item of the schedule
    const counted = new Set<string>();
    (this.schedule?.items || []).forEach(item => {
      const marks: Mark[] = [], bands: Band[] = [];
      (item.done || []).forEach((d: any) => {
        counted.add(d.id);
        const c = item.source === 'inspection' ? (this.conditions[d.id] || CONDITIONS.none) : null;
        if (inView(d.date)) {
          marks.push({ x: x(d.date), kind: 'done', colour: c ? c.colour : 'var(--dd-ink-2)', label: d.name,
                       tip: `${d.date}: ${d.name || item.title}${c ? ` · ${c.label}` : ''}`, link: item.source === 'inspection' ? ['/dashboard/projects', d.id] : undefined });
        }
      });
      if (!item.off) {
        // stretches it was overdue: after each time (or commissioning), from when it fell due to the next time (or today)
        const refs: string[] = [...(this.schedule?.commissioned ? [this.schedule.commissioned] : []), ...(item.done || []).map((d: any) => d.date)].sort();
        refs.forEach((r, k) => {
          const due = addMonths(r, item.everyMonths);
          const next = refs.find((q, j) => j > k && q >= r) || null;
          const until = next || now;
          if (until > due) {
            const days = Math.round((ms(until) - ms(due)) / DAY);
            bands.push({ x1: clamp(x(due)), x2: clamp(x(until)), kind: 'overdue', label: 'Overdue',
                         tip: next ? `Overdue ${days} days: due ${due}, done ${next}` : `Overdue: due ${due}, ${days} days ago` });
          }
        });
        if (item.nextDue && item.nextDue >= now && inView(item.nextDue)) {
          marks.push({ x: x(item.nextDue), kind: 'due', label: 'Next due', tip: `Next due ${item.nextDue}` });
        }
      }
      lanes.push({ key: `item:${item.key}`, title: item.title, sub: item.off ? 'not needed' : `${item.source === 'maintenance' ? 'maintenance, ' : ''}${every(item.everyMonths)}`,
                   marks, bands: bands.filter(b => b.x2 > b.x1) });
    });

    // inspections no item counts
    const others = asc.filter(p => !counted.has(p.id));
    if (others.length) {
      lanes.push({ key: 'other', title: 'Other inspections', sub: `${others.length} not in the schedule`, bands: [],
                   marks: others.filter(p => inView(p.inspectionDate)).map(p => {
                     const c = this.conditions[p.id] || CONDITIONS.none;
                     return { x: x(p.inspectionDate), kind: 'done' as const, colour: c.colour, label: p.name,
                              tip: `${String(p.inspectionDate).slice(0, 10)}: ${p.name} · ${c.label}`, link: ['/dashboard/projects', p.id] };
                   }) });
    }
    // Thickness (UT, PAUT, PEC): each day CMLs were measured (coloured by the worst of them), the next due and any stretch
    // overdue; a PEC screening that still asks for UT colours its day amber
    const cmls = (this.ut?.cmls || []).filter((c: any) => !this.utTags || this.utTags.has(c.id));
    if (cmls.length) {
      const ids = new Set(cmls.map((c: any) => c.id));
      const nameOf = new Map(cmls.map((c: any) => [c.id, c.name]));
      const as = new Map((this.ut.assessment?.cmls || []).filter((a: any) => ids.has(a.tagId)).map((a: any) => [a.tagId, a]));
      const byDay = new Map<string, any[]>();
      const pecs = (this.ut.pec || []).filter((p: any) => ids.has(p.tagId) && p.date);
      [...(this.ut.readings || []).filter((r: any) => ids.has(r.tagId) && r.date), ...pecs].forEach((r: any) => {
        const d = String(r.date).slice(0, 10); byDay.set(d, [...(byDay.get(d) || []), r]); });
      const methods = ['UT', 'PAUT', 'PEC'].filter(m => [...(this.ut.readings || []), ...pecs].some((r: any) => (r.method || 'UT') === m));
      const word = methods.length ? methods.join(', ') : 'UT';
      const marks: Mark[] = [], bands: Band[] = [];
      Array.from(byDay.entries()).sort((a, b) => a[0].localeCompare(b[0])).forEach(([d, rs]) => {
        if (!inView(d)) { return; }
        const wall = rs.filter((r: any) => r.method !== 'PEC'), pec = rs.filter((r: any) => r.method === 'PEC');
        const thin = (wall.length ? wall : rs).slice().sort((a: any, b: any) => a.value - b.value)[0];
        const tmin = (as.get(thin.tagId) as any)?.tmin ?? null;
        const open = pec.filter((p: any) => p.screen && !p.followedUp).length;
        const colour = wall.some((r: any) => { const t = (as.get(r.tagId) as any)?.tmin; return t != null && r.value <= t; }) ? '#c62828' : open ? '#e0a100' : '#2e7d32';
        const said = [wall.length ? `${wall.length} CML${wall.length === 1 ? '' : 's'} measured, thinnest ${nameOf.get(thin.tagId) || ''} ${thin.value} mm${tmin != null ? ` (tmin ${tmin} mm)` : ''}` : '',
                      pec.length ? `${pec.length} PEC screened${open ? `, ${open} asking for UT` : ''}` : ''].filter(Boolean).join('; ');
        marks.push({ x: x(d), kind: 'done', colour, label: `Thickness ${d}`, link: thin.projectId ? ['/dashboard/projects', thin.projectId, 'thickness'] : undefined,
                     tip: `${d}: ${said}` });
      });
      const next = Array.from(as.values()).map((a: any) => a.next).filter(Boolean).sort()[0] || null;
      if (next) {
        if (next >= now) { if (inView(next)) { marks.push({ x: x(next), kind: 'due', label: 'UT next due', tip: `Wall measurement next due ${next}` }); } }
        else { bands.push({ x1: clamp(x(next)), x2: clamp(x(now)), kind: 'overdue', label: 'Overdue', tip: `Overdue: wall measurement due ${next}, ${Math.round((ms(now) - ms(next)) / DAY)} days ago` }); }
      }
      lanes.push({ key: 'ut', title: `Thickness (${word})`, sub: `${cmls.length} CML${cmls.length === 1 ? '' : 's'}`, marks, bands: bands.filter(b => b.x2 > b.x1) });
    }
    if (this.events.length) {
      lanes.push({ key: 'events', title: 'Lifecycle events', sub: `${this.events.length} recorded`, bands: [],
                   marks: this.events.filter(e => e.date && inView(e.date)).map(e => ({ x: x(e.date), kind: 'event' as const, icon: EVENT_ICON[e.type] || '•',
                     label: e.title, tip: `${e.date}${e.endDate && e.endDate !== e.date ? ` to ${e.endDate}` : ''}: ${e.title} (${e.type})` })) });
    }
    if (this.reports.length) {
      lanes.push({ key: 'reports', title: 'Reports', sub: `${this.reports.length} made`, bands: [],
                   marks: this.reports.filter(r => r.date && inView(r.date)).map(r => ({ x: x(r.date), kind: 'report' as const, icon: '≡', label: r.title,
                     tip: `${r.date}: ${r.title}`, link: r.link })) });
    }

    // the years along the top (months when the span is short)
    const ticks: { x: number, label: string }[] = [];
    const years = (t1 - t0) / (365 * DAY);
    const d = new Date(t0); d.setUTCDate(1); d.setUTCMonth(years > 3 ? 0 : Math.floor(d.getUTCMonth() / 3) * 3); d.setUTCHours(0, 0, 0, 0);
    const step = years > 12 ? 24 : years > 3 ? 12 : 3;
    while (d.getTime() <= t1) {
      if (d.getTime() >= t0) { ticks.push({ x: x(d.toISOString().slice(0, 10)), label: step >= 12 ? `${d.getUTCFullYear()}` : `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` }); }
      d.setUTCMonth(d.getUTCMonth() + step);
    }
    // labels kept apart, and only those that fit before the right edge
    this.ticks = ticks.filter((t, i) => (i === 0 || t.x - ticks[i - 1].x > 46) && t.x + 4 + t.label.length * 7 <= this.width);
    this.todayX = inView(now) ? x(now) : null;
    this.lanes = lanes;
    this.height = this.AXIS + lanes.length * this.LANE + 4;
    const overdue = lanes.filter(l => l.bands.some(b => b.kind === 'overdue' && b.tip.startsWith('Overdue:'))).map(l => l.title);
    this.summary = `The asset's life: ${lanes.length} lanes${overdue.length ? `; overdue now: ${overdue.join(', ')}` : ''}`;
    this.cd.markForCheck();
  }
}
