import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { applyMapSettings } from '../shared/location-picker';

/**
 * Where the app's maps come from (Operator › Installation › Maps; functions/src/maps-settings.ts; security review
 * G4): OpenStreetMap's public servers, the installation's own, or off. Every browser fetches map pictures and sends
 * address searches to them; the privacy notice says which.
 */
@Component({
  selector: 'app-maps-card',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>Maps</h2>
    <p class="sub">People's browsers fetch map pictures and send address searches to these servers, which see their address. The privacy notice says which.</p>
    @if (v) {
      <div class="mp__modes" data-part="maps-mode">
        <label><input type="radio" name="mpmode" [checked]="mode === 'public'" (change)="mode = 'public'" data-mode="public"> <b>OpenStreetMap</b>: its public servers</label>
        <label><input type="radio" name="mpmode" [checked]="mode === 'own'" (change)="mode = 'own'" data-mode="own"> <b>Our own</b>: this installation's tile server and address search</label>
        <label><input type="radio" name="mpmode" [checked]="mode === 'off'" (change)="mode = 'off'" data-mode="off"> <b>Off</b>: no map pictures, no address search (places by coordinates)</label>
      </div>
      @if (mode === 'own') {
        <div class="grid">
          <label class="wide">Tile server<input [(ngModel)]="form.tiles" placeholder="https://tiles.example.com/{z}/{x}/{y}.png" data-field="tiles"></label>
          <label class="wide">Address search (a Nominatim server)<input [(ngModel)]="form.geocoder" placeholder="https://nominatim.example.com" data-field="geocoder"></label>
          <label class="wide">Attribution<input [(ngModel)]="form.attribution" placeholder="© OpenStreetMap contributors" data-field="attribution"></label>
        </div>
      }
      <button mat-stroked-button (click)="save()" [disabled]="busy" data-action="save-maps">Save</button>
    }`,
  styles: [`
    .sub { color: var(--dd-ink-2); } .mp__modes { display: grid; gap: 6px; margin-bottom: 8px; }
    .grid { display: grid; gap: 8px; margin-bottom: 8px; } .grid label { display: grid; gap: 4px; font-size: .85rem; }
    input[type=text], .grid input { font: inherit; padding: 6px 8px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); }
  `],
})
export class MapsCardComponent implements OnInit {
  v: any = null; mode = 'public'; form: any = {}; busy = false;
  constructor(private backend: BackendService, private toastr: ToastrService, private cdr: ChangeDetectorRef) { }
  ngOnInit(): void {
    this.backend.platformApi.operator.maps().then(v => this.take(v)).catch(e => this.toastr.error(e.message));
  }
  private take(v: any) {
    this.v = v; this.mode = v.mode;
    this.form = v.mode === 'own' ? { tiles: v.tiles || '', geocoder: v.geocoder || '', attribution: v.attribution || '' } : { tiles: '', geocoder: '', attribution: '' };
    this.cdr.markForCheck();
  }
  save() {
    this.busy = true;
    this.backend.platformApi.operator.setMaps({ mode: this.mode, ...(this.mode === 'own' ? this.form : {}) })
      .then(v => { this.take(v); applyMapSettings(v); this.toastr.success('Saved: maps open with it from now on'); })
      .catch(e => this.toastr.error(e.message)).finally(() => { this.busy = false; this.cdr.markForCheck(); });
  }
}
