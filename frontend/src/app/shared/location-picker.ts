/**
 * Picking a place on a map (asset Details, site form, a plant layout's control points): search an address, the pin
 * goes where it is found; click or drag the pin to the exact spot; "Use this place" gives its latitude and longitude
 * (and the address, when one was found or is looked up for it).
 *
 *   locationPicker.open({ lat, lon, query? }).afterClosed() → { lat, lon, address } | undefined
 *
 * The map's tiles and the address search come from OpenStreetMap by default (the tile servers and Nominatim, used as
 * their policies ask: attribution shown, a search only when asked for, never as you type). An installation can point
 * both elsewhere (its own tile server and Nominatim, for sovereignty or on premises): environment.maps { tiles,
 * attribution, geocoder }. Every map in the app uses these (TILES, ATTRIBUTION): this picker, the drawing screen's map
 * views, the older 3D viewer's globe. What a person types in the search box goes to that geocoder, from their browser.
 * Leaflet is bundled with the app (angular.json scripts: global L), so maps need nothing from a CDN.
 */
import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Inject, Injectable, OnDestroy, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { environment } from '../../environments/environment';

declare const L: any;

export interface PickedPlace { lat: number; lon: number; address: string | null; }
export interface PlaceAsk { lat?: number | string | null; lon?: number | string | null; query?: string | null; title?: string; }

const MAPS = (environment as any).maps || {};
// live bindings: the installation's choice (Operator › Installation › Maps; functions/src/maps-settings.ts) replaces
// them when the app starts (applyMapSettings); off: no tiles, no address search (security review G4)
export let TILES: string = MAPS.tiles || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export let ATTRIBUTION: string = MAPS.attribution || '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
export let GEOCODER: string = String(MAPS.geocoder || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
export let MAPS_MODE: 'public' | 'own' | 'off' = 'public';
export function applyMapSettings(s: { mode?: string, tiles?: string | null, geocoder?: string | null, attribution?: string } | null): void {
  if (!s?.mode) { return; }
  MAPS_MODE = s.mode === 'off' ? 'off' : s.mode === 'own' ? 'own' : 'public';
  TILES = MAPS_MODE === 'off' ? '' : (s.tiles || TILES);
  GEOCODER = MAPS_MODE === 'off' ? '' : String(s.geocoder || '').replace(/\/$/, '');
  ATTRIBUTION = MAPS_MODE === 'off' ? '' : s.mode === 'public' ? ATTRIBUTION : String(s.attribution || '').replace(/</g, '&lt;');
}

const num = (v: any): number | null => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);

@Component({
    selector: 'app-location-picker',
    imports: [MatDialogModule, MatButtonModule, MatIconModule, FormsModule],
    template: `
    <h2 mat-dialog-title>{{ data.title || 'Pick its place on the map' }}</h2>
    <mat-dialog-content class="lp">
      @if (geocoderOn) {
      <form class="lp__search" (ngSubmit)="search()">
        <input class="lp__field" name="q" [(ngModel)]="query" placeholder="Search an address or place, e.g. Esbjerg harbour" aria-label="Search an address"
          data-part="place-search" autocomplete="off">
        <button mat-stroked-button type="submit" [disabled]="!query.trim() || searching" data-act="place-search">
          <mat-icon>search</mat-icon> {{ searching ? 'Searching…' : 'Search' }}</button>
      </form>
      } @else { <p class="lp__off" data-part="maps-off">Address search is off on this installation: click the map, or type the coordinates.</p> }
      @if (results.length) {
        <ul class="lp__results" data-part="place-results">
          @for (r of results; track $index) {
            <li><button type="button" (click)="choose(r)" [class.on]="r === chosen">{{ r.display_name }}</button></li>
          }
        </ul>
      } @else if (searched && !searching) {
        <p class="lp__note" data-part="place-none">{{ error || 'Nothing found: try fewer words, or click the place on the map.' }}</p>
      }
      <div class="lp__map" #map data-part="place-map"></div>
      <div class="lp__foot">
        <span class="lp__note">{{ pin ? 'Drag the pin, or click the map, to put it exactly on the ' + (data.title ? 'place' : 'asset') + '.' : 'Search, or click the map to drop a pin.' }}</span>
        <label>Lat <input class="lp__field num" type="number" step="any" name="lat" [ngModel]="pin?.lat" (ngModelChange)="typed('lat', $event)" data-part="place-lat"></label>
        <label>Lon <input class="lp__field num" type="number" step="any" name="lon" [ngModel]="pin?.lon" (ngModelChange)="typed('lon', $event)" data-part="place-lon"></label>
      </div>
      <p class="lp__credit">Map and search: {{ geocoderHost }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" [mat-dialog-close]="undefined">Cancel</button>
      <button mat-flat-button color="primary" type="button" (click)="use()" [disabled]="!pin || finishing" data-act="place-use">
        {{ finishing ? 'Finding its address…' : 'Use this place' }}</button>
    </mat-dialog-actions>`,
    styles: [`
    .lp { display: flex; flex-direction: column; gap: 8px; }
    .lp__search { display: flex; gap: 8px; align-items: center; }
    .lp__field { font: inherit; font-size: 0.9rem; padding: 7px 9px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm);
      background: var(--dd-surface); color: var(--dd-ink); flex: 1; min-width: 0; }
    .lp__field.num { width: 120px; flex: none; }
    .lp__results { list-style: none; margin: 0; padding: 0; max-height: 132px; overflow: auto; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); }
    .lp__results button { display: block; width: 100%; text-align: left; border: 0; background: var(--dd-surface); color: var(--dd-ink); font: inherit;
      font-size: 0.84rem; padding: 6px 10px; cursor: pointer; border-bottom: 1px solid var(--dd-line); }
    .lp__results button:hover, .lp__results button.on { background: var(--dd-primary-soft); }
    .lp__map { height: 380px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); }
    .lp__foot { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; font-size: 0.84rem; color: var(--dd-ink-2); }
    .lp__foot label { display: inline-flex; gap: 6px; align-items: center; }
    .lp__note { font-size: 0.82rem; color: var(--dd-ink-2); margin: 0; flex: 1; min-width: 200px; }
    .lp__credit { font-size: 0.72rem; color: var(--dd-ink-3); margin: 0; }
    :host ::ng-deep .lp-pin { width: 26px; height: 26px; border-radius: 50% 50% 50% 0; background: var(--dd-primary); border: 2px solid #fff;
      transform: rotate(-45deg); box-shadow: 0 1px 4px rgba(0,0,0,.4); }
    :host ::ng-deep .lp-pin::after { content: ''; position: absolute; left: 7px; top: 7px; width: 8px; height: 8px; border-radius: 50%; background: #fff; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
})
export class LocationPickerComponent implements AfterViewInit, OnDestroy {
  @ViewChild('map') mapEl: ElementRef<HTMLElement>;
  query = '';
  results: any[] = [];
  chosen: any = null;
  searching = false;
  searched = false;
  finishing = false;
  error = '';
  pin: { lat: number, lon: number } | null = null;
  private address: string | null = null;
  private map: any;
  private marker: any;

  constructor(@Inject(MAT_DIALOG_DATA) public data: PlaceAsk, private ref: MatDialogRef<LocationPickerComponent, PickedPlace>,
              private cd: ChangeDetectorRef) {
    const lat = num(data?.lat), lon = num(data?.lon);
    if (lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)) { this.pin = { lat, lon }; }
    this.query = data?.query || '';
  }

  get geocoderOn(): boolean { return !!GEOCODER; }
  get geocoderHost(): string { try { return new URL(GEOCODER).host; } catch { return GEOCODER; } }

  ngAfterViewInit(): void {
    if (typeof L === 'undefined') { this.error = 'The map could not be loaded'; return; }
    this.map = L.map(this.mapEl.nativeElement, { zoomControl: true, worldCopyJump: true })
      .setView(this.pin ? [this.pin.lat, this.pin.lon] : [50, 5], this.pin ? 15 : 4);
    if (TILES) { L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(this.map); }
    this.map.on('click', (e: any) => this.place(e.latlng.lat, e.latlng.lng, null));
    if (this.pin) { this.drawPin(); }
    setTimeout(() => this.map?.invalidateSize(), 150);            // the dialog has its size only once open
    if (!this.pin && this.query.trim()) { this.search(); }
  }

  ngOnDestroy(): void { this.map?.remove(); }

  /** One search, when asked for (the geocoder's policy: no search as you type). */
  search(): void {
    const q = this.query.trim();
    if (!q || this.searching || !GEOCODER) { return; }
    this.searching = true; this.error = '';
    fetch(`${GEOCODER}/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`, { headers: { 'Accept-Language': navigator.language || 'en' } })
      .then(r => r.ok ? r.json() : Promise.reject(new Error(`The address search answered ${r.status}`)))
      .then((list: any[]) => {
        this.results = Array.isArray(list) ? list : [];
        if (this.results.length) { this.choose(this.results[0]); }
      })
      .catch(e => { this.results = []; this.error = e?.message || 'The address search is not available: click the place on the map'; })
      .finally(() => { this.searching = false; this.searched = true; this.cd.markForCheck(); });
  }

  choose(r: any): void {
    this.chosen = r;
    this.place(Number(r.lat), Number(r.lon), r.display_name || null);
    const bb = r.boundingbox;
    if (Array.isArray(bb) && bb.length === 4) {
      this.map?.fitBounds([[Number(bb[0]), Number(bb[2])], [Number(bb[1]), Number(bb[3])]], { maxZoom: 17 });
    } else { this.map?.setView([Number(r.lat), Number(r.lon)], 16); }
  }

  typed(k: 'lat' | 'lon', v: any): void {
    const n = num(v);
    if (n === null) { return; }
    const p = { lat: this.pin?.lat ?? 0, lon: this.pin?.lon ?? 0, [k]: n };
    if (Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) { return; }
    this.place(p.lat, p.lon, null);
    this.map?.panTo([p.lat, p.lon]);
  }

  private place(lat: number, lon: number, address: string | null): void {
    this.pin = { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(((lon + 540) % 360 - 180) * 1e6) / 1e6 };
    this.address = address;
    if (!address) { this.chosen = null; }
    this.drawPin();
    this.cd.markForCheck();
  }

  private drawPin(): void {
    if (!this.map || !this.pin) { return; }
    if (!this.marker) {
      const icon = L.divIcon({ className: '', html: '<div class="lp-pin"></div>', iconSize: [26, 26], iconAnchor: [13, 30] });
      this.marker = L.marker([this.pin.lat, this.pin.lon], { draggable: true, icon, title: 'Drag to the exact place' }).addTo(this.map);
      this.marker.on('dragend', () => { const p = this.marker.getLatLng(); this.place(p.lat, p.lng, null); });
    } else { this.marker.setLatLng([this.pin.lat, this.pin.lon]); }
  }

  /** The place, with its address: the one found, else looked up for the pin (once; none if the lookup fails). */
  use(): void {
    if (!this.pin) { return; }
    const done = (address: string | null) => this.ref.close({ lat: this.pin!.lat, lon: this.pin!.lon, address });
    if (this.address || !GEOCODER) { done(this.address); return; }
    this.finishing = true;
    fetch(`${GEOCODER}/reverse?format=jsonv2&lat=${this.pin.lat}&lon=${this.pin.lon}`, { headers: { 'Accept-Language': navigator.language || 'en' } })
      .then(r => r.ok ? r.json() : null).then(r => done(r?.display_name || null)).catch(() => done(null));
  }
}

@Injectable({ providedIn: 'root' })
export class LocationPicker {
  constructor(private dialog: MatDialog) { }

  open(ask: PlaceAsk = {}): MatDialogRef<LocationPickerComponent, PickedPlace> {
    return this.dialog.open(LocationPickerComponent, { data: ask, width: '820px', maxWidth: '96vw', autoFocus: 'first-tabbable' });
  }
}
