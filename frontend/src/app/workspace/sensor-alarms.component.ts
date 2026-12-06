import { ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, Output } from '@angular/core';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * Sensors past their limits (functions/src/environment/sensor-alarms.ts; docs/SENSOR-ALARMS.md), on Home: each with
 * its asset, how far past and since when, whether it is still past (active) or came back (cleared), and Acknowledge
 * (seen, dealt with). An acknowledged alarm that came back is closed and leaves the list.
 */
@Component({
  selector: 'app-sensor-alarms',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sa" data-part="sensor-alarms">
      <div class="sa__head"><b>Sensors past their limits</b>
        <span class="muted">Still past them, or come back and not yet acknowledged. Acknowledge each once it is seen to.</span></div>
      @for (a of alarms; track a.id) {
        <div class="sa__row" [attr.data-alarm]="a.id" [attr.data-status]="a.status" [attr.data-level]="a.level">
          <mat-icon class="lv">{{ a.level === 'alarm' ? 'error' : 'warning' }}</mat-icon>
          <div class="sa__what">
            <span><a class="asset" (click)="open(a)">{{ a.assetName }}</a> · <b>{{ a.sensorName }}</b> {{ a.direction }} its {{ a.level === 'alarm' ? 'limit' : 'warning' }}</span>
            <span class="muted">{{ a.direction === 'below' ? 'Lowest' : 'Highest' }} {{ fmt(a.peak) }} {{ a.unit }} (limit {{ fmt(a.limit) }} {{ a.unit }}) · since {{ when(a.firstAt) }}{{ a.active ? '' : ', back ' + when(a.clearedAt) }}</span>
          </div>
          <div class="sa__act">
            <span class="chip" [class.on]="a.active">{{ a.active ? (a.acknowledged ? 'Active, acknowledged' : 'Active') : 'Came back' }}</span>
            @if (!a.acknowledged && a.canDecide !== false) { <button mat-button type="button" (click)="ack(a)" data-act="sa-ack">Acknowledge</button> }
          </div>
        </div>
      }
      @if (!alarms.length) { <p class="muted">None open.</p> }
    </div>
  `,
  styles: [`.sa { display: flex; flex-direction: column; gap: 6px; } .sa__head { display: flex; flex-direction: column; gap: 2px; margin-bottom: 4px; }
    .sa__row { display: flex; gap: 10px; align-items: center; background: var(--dd-surface); border: 1px solid var(--dd-line); border-left: 4px solid #d97a00; border-radius: 8px; padding: 8px 10px; flex-wrap: wrap; }
    .sa__row[data-level=alarm] { border-left-color: #c62828; } .sa__row[data-status=cleared], .sa__row[data-status=acknowledged] { opacity: .85; }
    .lv { color: #d97a00; } .sa__row[data-level=alarm] .lv { color: #c62828; }
    .sa__what { flex: 1; min-width: 240px; display: flex; flex-direction: column; gap: 1px; font-size: .86rem; }
    .asset { font-weight: 700; cursor: pointer; color: var(--dd-primary); } .muted { color: var(--dd-ink-2); font-size: .8rem; }
    .sa__act { display: flex; gap: 4px; align-items: center; } .chip { font-size: .74rem; border: 1px solid var(--dd-line); border-radius: 10px; padding: 1px 8px; }
    .chip.on { border-color: #c62828; color: #c62828; }`],
})
export class SensorAlarmsComponent {
  @Input() alarms: any[] = [];
  @Output() changed = new EventEmitter<void>();
  constructor(private backend: BackendService, private router: Router, private toastr: ToastrService, private cd: ChangeDetectorRef) { }
  fmt(x: any): string { const v = Number(x); return !Number.isFinite(v) ? '' : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2); }
  when(t: string | null): string { return t ? new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; }
  open(a: any): void { this.router.navigate(['/dashboard/assets', a.assetId, 'details'], { fragment: 'sensors' }); }
  ack(a: any): void {
    this.backend.platformApi.environment.acknowledgeAlarm(a.id)
      .then(() => { this.toastr.success('', 'Acknowledged'); this.changed.emit(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not acknowledge it'))
      .finally(() => this.cd.markForCheck());
  }
}
