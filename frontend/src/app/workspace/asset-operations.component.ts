import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { BackendService } from '../services/backend.service';

const COLOURS: Record<string, string> = { running: '#2e7d32', stopped: '#9e9e9e', fault: '#c62828', curtailed: '#ef8f00', maintenance: '#2f74c0', other: '#7e57c2' };
const NAMES: Record<string, string> = { running: 'Running', stopped: 'Stopped', fault: 'Fault', curtailed: 'Curtailed', maintenance: 'Maintenance', other: 'Other' };

/**
 * What an asset was doing and which alarms its control system raised (functions/src/environment/operations.ts;
 * docs/OPERATIONS.md): a band per state channel over the window, hours per category and availability, and its most
 * frequent alarms. Two uses: an asset's Overview (`assetId`) and a finding in Review (`findingId`: the alarms on its
 * part and the time in fault since the inspection before).
 */
@Component({
  selector: 'app-asset-operations',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="op" data-part="operations">
      @if (v && !v.channels.length) {
        @if (!findingId) { <p class="muted" data-part="no-channels">No operating states or alarm logs yet: add their channels in Details › Operating states and alarms, then send them from your SCADA or a deepdive Edge gateway.</p> }
      } @else if (v) {
        <div class="op__head">
          @if (findingId) {
            <b>{{ title || 'Operations before it was found' }}</b>
            <span class="muted">{{ v.since ? 'since the inspection on ' + v.since.date : 'the 90 days before' }}{{ v.tagIds?.length ? ', on its part and around it' : '' }}</span>
          } @else {
            @for (d of windows; track d) { <button type="button" class="chip" [class.on]="days === d" (click)="days = d; load()" [attr.data-window]="d">{{ d }} days</button> }
          }
          @if (v.availability !== null) { <span class="op__avail" data-part="availability" title="Time not in fault, stopped or maintenance, of the time with a known state">{{ v.availability }} % available</span> }
        </div>
        @for (ch of stateChannels; track ch.id) {
          <svg class="op__band" viewBox="0 0 1000 14" preserveAspectRatio="none" role="img" [attr.aria-label]="ch.name" [attr.data-band]="ch.id">
            @for (p of bandOf(ch.id); track $index) { <rect [attr.x]="p.x" [attr.width]="p.w" y="0" height="14" [attr.fill]="p.c"><title>{{ p.title }}</title></rect> }
          </svg>
        }
        <div class="op__hours" data-part="hours">
          @for (k of categories; track k) { <span class="cat"><i [style.background]="colour(k)"></i>{{ name(k) }} {{ v.hours[k] }} h</span> }
        </div>
        @if (v.topAlarms.length) {
          <table class="op__alarms" data-part="alarms">
            <thead><tr><th>Alarm</th><th>Times</th><th>Hours</th><th>Last</th></tr></thead>
            <tbody>
              @for (a of v.topAlarms.slice(0, findingId ? 6 : 12); track a.code) {
                <tr [attr.data-code]="a.code" [attr.data-severity]="a.severity"><td><b>{{ a.code }}</b>{{ a.label && a.label !== a.code ? ' · ' + a.label : '' }}{{ a.tagId && tagName(a.tagId) ? ' · ' + tagName(a.tagId) : '' }}</td>
                  <td>{{ a.count }}</td><td>{{ a.hours }}</td><td>{{ day(a.last) }}</td></tr>
              }
            </tbody>
          </table>
        } @else { <p class="muted" data-part="no-alarms">No alarms{{ findingId && v.tagIds?.length ? ' on its part' : '' }} in this time.</p> }
      }
    </div>
  `,
  styles: [`.op { display: flex; flex-direction: column; gap: 6px; font-size: .84rem; } .op__head { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .muted { color: var(--dd-ink-2); font-size: .8rem; margin: 0; } .op__avail { margin-left: auto; font-weight: 600; }
    .chip { font: inherit; font-size: .75rem; border: 1px solid var(--dd-line); border-radius: 10px; padding: 1px 8px; background: transparent; color: inherit; cursor: pointer; }
    .chip.on { border-color: var(--dd-primary); color: var(--dd-primary); }
    .op__band { width: 100%; height: 14px; border-radius: 3px; background: var(--dd-raised); }
    .op__hours { display: flex; gap: 10px; flex-wrap: wrap; font-size: .78rem; } .cat i { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 4px; }
    .op__alarms { border-collapse: collapse; font-size: .8rem; } .op__alarms th { text-align: left; font-size: .7rem; color: var(--dd-ink-3); padding: 2px 10px 2px 0; }
    .op__alarms td { padding: 3px 10px 3px 0; border-top: 1px solid var(--dd-line); } tr[data-severity=critical] b, tr[data-severity=fault] b { color: var(--dd-danger, #b3261e); }`],
})
export class AssetOperationsComponent implements OnChanges {
  @Input() assetId: string;
  @Input() findingId: string | null = null;
  @Input() title = '';
  @Input() tags: any[] = [];
  v: any = null;
  days = 30;
  readonly windows = [7, 30, 90, 365];
  constructor(private backend: BackendService, private cd: ChangeDetectorRef) { }
  ngOnChanges(): void { this.load(); }
  load(): void {
    const api = this.backend.platformApi.environment;
    const q = this.findingId ? api.findingOperations(this.findingId) : this.assetId ? api.assetOperations(this.assetId, new Date(Date.now() - this.days * 86400e3).toISOString()) : null;
    q?.then(v => { this.v = v; this.cd.markForCheck(); }).catch(() => { this.v = null; this.cd.markForCheck(); });
  }
  get stateChannels(): any[] { return (this.v?.channels || []).filter((c: any) => c.kind === 'state'); }
  get categories(): string[] { return Object.keys(this.v?.hours || {}).sort((a, b) => (this.v.hours[b] || 0) - (this.v.hours[a] || 0)); }
  colour(k: string): string { return COLOURS[k] || COLOURS.other; }
  name(k: string): string { return NAMES[k] || k; }
  day(t: string): string { return t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''; }
  tagName(id: string): string { return this.tags.find(t => t.id === id)?.name || ''; }
  bandOf(channel: string): any[] {
    const a = Date.parse(this.v.from), b = Date.parse(this.v.to), span = b - a || 1;
    return this.v.states.filter((p: any) => p.channel === channel).map((p: any) => ({
      x: ((Date.parse(p.from) - a) / span * 1000).toFixed(2), w: Math.max(0.5, (Date.parse(p.to) - Date.parse(p.from)) / span * 1000).toFixed(2),
      c: this.colour(p.category), title: `${p.label} (${this.name(p.category)}): ${new Date(p.from).toLocaleString()} – ${p.open ? 'now' : new Date(p.to).toLocaleString()}`,
    }));
  }
}
