import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges, OnDestroy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { debounceTime, skip } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';

const FROM_TEXT: Record<string, string> = { profile: 'profile', organisation: 'organisation', asset: 'this asset' };

/**
 * An asset's schedule (functions/src/schedule.ts, api/lifecycle.ts; the timeline plan, B1): each inspection and
 * maintenance item, how often (from the profile, the organisation or this asset), its last time and when it is next due.
 * The asset's editors set its own interval for an item (or "not needed"), or go back to the organisation's.
 */
@Component({
  selector: 'app-asset-schedule',
  template: `
    <div class="sc__head">
      @if (!bare) { <h3>Schedule</h3> }
      @if (draft) {
        <span class="draft" title="Drafted from the standards the profile references, for your industry experts to review">Draft intervals</span>
      }
    </div>
    @if (!loaded) {
      <p class="note">Reading the schedule…</p>
    } @else if (!items.length) {
      <p class="note">No schedule yet: this asset's class has no profile with one. Choose its class on the asset's form.</p>
    } @else {
      <table class="sc" data-part="schedule">
        <thead><tr><th>What</th><th>Every</th><th>Last</th><th>Next due</th>@if (canEdit) { <th></th> }</tr></thead>
        <tbody>
          @for (i of items; track i.key) {
            <tr [attr.data-item]="i.key">
              <td>
                <mat-icon class="src" [title]="i.source === 'maintenance' ? 'Maintenance' : 'Inspection'">{{ i.source === 'maintenance' ? 'build' : 'travel_explore' }}</mat-icon>
                <span [title]="i.basis || ''">{{ i.title }}</span>
              </td>
              <td>
                @if (editing === i.key) {
                  <span class="edit">
                    <input type="number" min="1" max="600" [(ngModel)]="months" [disabled]="off" aria-label="Months apart" data-cell="months"> months
                    <label class="off"><input type="checkbox" [(ngModel)]="off" data-cell="off"> not needed</label>
                  </span>
                } @else {
                  {{ i.off ? 'Not needed' : every(i.everyMonths) }}
                  <span class="from" [title]="'Default: ' + every(i.defaultMonths).toLowerCase() + ' (the profile)'">{{ fromText[i.from] }}</span>
                }
              </td>
              <td>{{ i.last || '—' }}@if (i.lastName) { <span class="from">{{ i.lastName }}</span> }</td>
              <td>
                @if (i.nextDue) {
                  {{ i.nextDue }} <span class="state" [class]="state(i.nextDue)">{{ stateText(i.nextDue) }}</span>
                } @else {
                  <span class="muted" [title]="i.off ? '' : 'Known once it has been done once, or once the commissioning is recorded'">{{ i.off ? '—' : 'Not known yet' }}</span>
                }
              </td>
              @if (canEdit) {
                <td class="act">
                  @if (editing === i.key) {
                    <button mat-button (click)="save(i)" [disabled]="busy" data-act="save">Save</button>
                    @if (i.from === 'asset') { <button mat-button (click)="reset(i)" [disabled]="busy" data-act="reset">Use the organisation's</button> }
                    <button mat-button (click)="editing = null">Cancel</button>
                  } @else {
                    <button mat-button (click)="edit(i)" data-act="change">Change</button>
                  }
                </td>
              }
            </tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: [`
    :host { display: block; }
    .sc__head { display: flex; align-items: baseline; gap: 10px; }
    h3 { font-size: 0.92rem; font-weight: 600; color: var(--dd-ink); margin: 0 0 8px; }
    .note { font-size: 0.8rem; color: var(--dd-ink-2); margin: 0; }
    .draft { font-size: .7rem; border: 1px solid var(--dd-watch); color: var(--dd-watch); border-radius: 3px; padding: 0 6px; cursor: help; }
    .sc { width: 100%; border-collapse: collapse; font-size: .85rem; }
    .sc th { text-align: left; font-size: .72rem; text-transform: uppercase; letter-spacing: .05em; color: var(--dd-ink-3); font-weight: 600; padding: 6px; border-bottom: 1px solid var(--dd-line); }
    .sc td { padding: 7px 6px; border-bottom: 1px solid var(--dd-line); vertical-align: middle; font-variant-numeric: tabular-nums; }
    .src { font-size: 16px; width: 16px; height: 16px; vertical-align: -3px; color: var(--dd-ink-3); margin-right: 6px; }
    .from { display: block; font-size: .72rem; color: var(--dd-ink-3); }
    .muted { color: var(--dd-ink-3); }
    .state { font-size: .72rem; font-weight: 600; margin-left: 6px; }
    .state.late { color: var(--dd-critical); } .state.soon { color: var(--dd-watch); } .state.ok { color: var(--dd-ink-3); font-weight: 500; }
    .act { text-align: right; white-space: nowrap; }
    .edit input[type=number] { width: 64px; font: inherit; padding: 2px 6px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
    .off { display: block; font-size: .78rem; color: var(--dd-ink-2); margin-top: 2px; }
    @media (max-width: 700px) { .sc { display: block; overflow-x: auto; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class AssetScheduleComponent implements OnChanges, OnDestroy {
  @Input() assetId: string;
  @Input() canEdit = false;
  /** Inside a panel that carries the title (shared/panel.component.ts). */
  @Input() bare = false;
  items: any[] = [];
  loaded = false;
  editing: string | null = null;
  months = 12;
  off = false;
  busy = false;
  readonly fromText = FROM_TEXT;
  private sub?: Subscription;

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  get draft(): boolean { return this.items.some(i => i.draft && i.from === 'profile'); }

  ngOnChanges(): void {
    this.sub?.unsubscribe();
    if (!this.assetId) { return; }
    this.load();
    // events (maintenance done, commissioning) move the due dates: read again when they change
    this.sub = this.backend.assetEvents$(this.assetId).pipe(skip(1), debounceTime(1500)).subscribe(() => this.load());
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  private load(): void {
    this.backend.platformApi.lifecycle.schedule(this.assetId)
      .then(r => { this.items = r.items; this.loaded = true; this.cd.markForCheck(); })
      .catch(() => { this.loaded = true; this.cd.markForCheck(); });
  }

  every(m: number): string { return m === 1 ? 'Every month' : m % 12 === 0 ? (m === 12 ? 'Every year' : `Every ${m / 12} years`) : `Every ${m} months`; }

  private days(date: string): number {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((new Date(`${date}T00:00:00`).getTime() - t.getTime()) / 86400000);
  }
  state(date: string): string { const d = this.days(date); return d < 0 ? 'late' : d <= 30 ? 'soon' : 'ok'; }
  stateText(date: string): string {
    const d = this.days(date);
    return d < 0 ? `${-d} days overdue` : d === 0 ? 'today' : d <= 30 ? `in ${d} days` : '';
  }

  edit(i: any): void { this.editing = i.key; this.months = i.off ? i.defaultMonths : i.everyMonths; this.off = i.off; }

  private put(change: Record<string, number | null>): void {
    this.busy = true;
    this.backend.platformApi.lifecycle.setSchedule(this.assetId, change)
      .then(r => { this.items = r.items; this.editing = null; this.toastr.success('', 'Schedule saved'); })
      .catch(e => this.toastr.error(e?.message || 'Could not save it', 'Schedule'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }

  save(i: any): void {
    const m = this.off ? 0 : Math.round(Number(this.months));
    if (!this.off && !(m >= 1 && m <= 600)) { this.toastr.warning('', 'Months apart: from 1 to 600'); return; }
    this.put({ [i.key]: m });
  }

  reset(i: any): void { this.put({ [i.key]: null }); }
}
