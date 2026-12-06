import { Component, ChangeDetectionStrategy, EventEmitter, Input, OnChanges, Output } from '@angular/core';

export interface PlaceChoice { companyId: string | null; siteId: string | null; }
interface Group { clientId: string | null; name: string; sites: any[]; open: boolean; }

/**
 * Where a new asset goes (the user's decision, 2026-11-27: asked first when not known): the organisation's own or a
 * client's, in one of its sites or straight under it. A tree, Clients › Sites, with a search over every name; "New site
 * here…" for a place that isn't there yet.
 */
@Component({
  selector: 'app-place-picker',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="plp" data-part="place-picker">
      @if (groups.length > 1 || total > 8) {
        <input class="form-control plp__search" type="search" [(ngModel)]="query" (ngModelChange)="build()" [placeholder]="'Search ' + clientWord.toLowerCase() + 's and ' + siteWords.toLowerCase()" aria-label="Search places" data-part="place-search">
      }
      @for (g of shown; track g.clientId) {
        <div class="plp__group" [attr.data-client]="g.clientId || 'own'">
          @if (groups.length > 1) {
            <button type="button" class="plp__head" (click)="g.open = !g.open" [attr.aria-expanded]="g.open || !!query">
              <mat-icon>{{ g.open || query ? 'expand_more' : 'chevron_right' }}</mat-icon>
              <mat-icon class="plp__ic">{{ g.clientId ? 'domain' : 'home_work' }}</mat-icon>
              <span>{{ g.name }}</span>@if (g.clientId) { <em>{{ clientWord.toLowerCase() }}</em> }
              <span class="plp__n">{{ g.sites.length }} {{ g.sites.length === 1 ? siteWord.toLowerCase() : siteWords.toLowerCase() }}</span>
            </button>
          }
          @if (g.open || query || groups.length === 1) {
            <div class="plp__rows">
              @for (s of g.sites; track s.id) {
                <button type="button" class="plp__row" (click)="pick(g.clientId, s.id)" [attr.data-site]="s.id"><mat-icon>place</mat-icon> {{ s.name }}</button>
              }
              @if (!query || matches(g.name)) {
                <button type="button" class="plp__row plp__row--plain" (click)="pick(g.clientId, null)" [attr.data-site]="'none'">
                  <mat-icon>subdirectory_arrow_right</mat-icon> Not in a {{ siteWord.toLowerCase() }}@if (g.clientId) { , straight under {{ g.name }} }</button>
                @if (canAddSite) {
                  <button type="button" class="plp__row plp__row--new" (click)="newSite.emit(g.clientId)" data-act="place-new-site"><mat-icon>add</mat-icon> New {{ siteWord.toLowerCase() }} here…</button>
                }
              }
            </div>
          }
        </div>
      }
      @if (!shown.length) { <p class="plp__none">Nothing called “{{ query }}”.</p> }
    </div>`,
  styles: [`
    .plp { max-width: 720px; }
    .plp__search { margin-bottom: 10px; height: 38px; }
    .plp__group { border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-surface); margin-bottom: 8px; }
    .plp__head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 10px 12px; border: 0; background: none; cursor: pointer; font: inherit; font-weight: 600; text-align: left; color: var(--dd-ink); }
    .plp__head em { font-style: normal; font-weight: 400; color: var(--dd-ink-2); font-size: 0.8rem; }
    .plp__ic { color: var(--dd-ink-2); }
    .plp__n { margin-left: auto; font-weight: 400; color: var(--dd-ink-2); font-size: 0.8rem; }
    .plp__rows { display: flex; flex-direction: column; padding: 0 8px 8px 36px; }
    .plp__row { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 0; border-radius: var(--dd-radius-sm); background: none; cursor: pointer; font: inherit; text-align: left; color: var(--dd-ink); }
    .plp__row:hover, .plp__row:focus-visible { background: var(--dd-raised); }
    .plp__row mat-icon { font-size: 18px; width: 18px; height: 18px; color: var(--dd-ink-2); }
    .plp__row--plain { color: var(--dd-ink-2); }
    .plp__row--new { color: var(--dd-primary); }
    .plp__row--new mat-icon { color: var(--dd-primary); }
    .plp__none { color: var(--dd-ink-2); font-size: 0.86rem; }
  `],
})
export class PlacePickerComponent implements OnChanges {
  @Input() clients: any[] = [];
  @Input() sites: any[] = [];
  @Input() ownName = 'Our own organisation';
  @Input() clientWord = 'Client';
  @Input() siteWord = 'Site';
  @Input() siteWords = 'Sites';
  @Input() canAddSite = false;
  @Output() picked = new EventEmitter<PlaceChoice>();
  /** "New site here…": the client's id, null for the organisation's own. */
  @Output() newSite = new EventEmitter<string | null>();
  query = '';
  groups: Group[] = [];
  shown: Group[] = [];

  get total(): number { return (this.sites || []).length; }

  ngOnChanges(): void {
    const byName = (a: any, b: any) => String(a.name || a.companyName || '').localeCompare(String(b.name || b.companyName || ''));
    const own: Group = { clientId: null, name: this.ownName, sites: (this.sites || []).filter(s => !s.clientId).sort(byName), open: true };
    const clients = (this.clients || []).slice().sort(byName).map(c => ({ clientId: c.id, name: c.companyName || c.id,
      sites: (this.sites || []).filter(s => s.clientId === c.id).sort(byName), open: false }));
    // open them all when there are few
    if (clients.length <= 4) { clients.forEach(g => g.open = true); }
    this.groups = [own, ...clients];
    this.build();
  }

  matches(text: string): boolean { return String(text || '').toLowerCase().includes(this.query.trim().toLowerCase()); }

  build(): void {
    const q = this.query.trim();
    this.shown = !q ? this.groups : this.groups
      .map(g => this.matches(g.name) ? g : { ...g, sites: g.sites.filter(s => this.matches(s.name)) })
      .filter(g => this.matches(g.name) || g.sites.length);
  }

  pick(companyId: string | null, siteId: string | null): void { this.picked.emit({ companyId, siteId }); }
}
