import { AfterViewChecked, ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { BackendService } from '../services/backend.service';

/**
 * The asset's schematics as a surface of the Tags & data map (functions/src/api/schematics.ts): a wind turbine's blade,
 * tower and nacelle maps (an offshore one's subsea or jacket map too), a jacket's map. Each region the asset's tags name
 * ("Blade A", "Tower section 2", "Gearbox", "D2a Row A", "Transition piece") is filled in its tag's condition in the
 * chosen inspection; a region picks its tag, the chosen tag's regions are outlined; the inspection's findings are on
 * it, a dot opening its finding. Tags that name no region are counted. What the schematics are drawn from (a turbine's
 * sizes and tower, its substructure, a jacket's structure) is given in the asset's Details (asset-structure.component.ts).
 */
/** The name a new tag takes from a part, so it is tied to it (api/schematics.ts reads the names back). */
export function nameOfRegion(id: string): string {
  const [kind, ...rest] = id.split(':');
  const v = rest.join(':');
  if (kind === 'blade') { return `Blade ${v}`; }
  if (kind === 'tower') { return v === 'door' ? 'Tower door' : `Tower section ${v.split(':')[1]}`; }
  if (kind === 'subsea') {
    const fixed: Record<string, string> = { tp: 'Transition piece', pile: 'Monopile', 'boat-landing': 'Boat landing', scour: 'Scour protection', anodes: 'Anodes' };
    return fixed[v] || (v.startsWith('jtube:') ? `J-tube ${v.slice(6)}` : v);
  }
  return v;                                   // nacelle parts and jacket members: their own names
}

@Component({
    selector: 'app-schematic-surface',
    template: `
    <div class="ss">
      @if (loading && !schematics.length) { <p class="hint">Drawing the schematics…</p> }
      @else if (error) { <p class="error">{{ error }}</p> }
      @else if (!schematics.length) { <p class="hint" data-part="schematic-none">This {{ word }} has no schematic yet{{ none }}</p> }
      @else {
        <div class="ss__bar">
          <div class="chips" role="tablist" aria-label="Schematic">
            @for (s of schematics; track s.key) {
              <button type="button" role="tab" [class.active]="cur?.key === s.key" [attr.aria-selected]="cur?.key === s.key" (click)="pick(s)" [attr.data-schematic]="s.key">{{ s.title }}</button>
            }
          </div>
          <button type="button" class="link" (click)="download()" data-act="schematic-download" title="This map as it is shown, to keep or put in a document">Download (SVG)</button>
          <span class="hint" data-part="schematic-tags" [title]="unlinkedNames">{{ hereCount }} on this map · {{ linkedCount }} of {{ tags.length }} tag{{ tags.length === 1 ? '' : 's' }} on the schematics{{ unlinkedText }}</span>
        </div>
        <div class="ss__map" #host [class.picking]="picking" [innerHTML]="svg" (click)="clicked($event)" data-part="schematic"></div>
      }
    </div>`,
    styles: [`
    .ss { display: flex; flex-direction: column; gap: 8px; }
    .ss__bar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
    .chips { display: inline-flex; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); overflow: hidden; }
    .chips button { border: 0; background: var(--dd-surface); padding: 5px 12px; font: inherit; font-size: 0.82rem; color: var(--dd-ink-2); cursor: pointer; }
    .chips button.active { background: var(--dd-primary); color: var(--dd-on-primary); }
    .ss__map { border: 1px solid var(--dd-line); border-radius: 6px; overflow: auto; background: #fff; max-height: 72vh; }
    .ss__map ::ng-deep svg { display: block; width: 100%; height: auto; }
    .ss__map ::ng-deep [data-region].linked { cursor: pointer; }
    .ss__map.picking ::ng-deep [data-region] { cursor: crosshair; }
    .ss__map.picking ::ng-deep [data-region]:hover { stroke: var(--dd-primary) !important; stroke-width: 3px !important; }
    .ss__map ::ng-deep [data-region].chosen { stroke: #1F2430 !important; stroke-width: 3px !important; }
    .link { border: 0; background: none; padding: 0; font: inherit; font-size: 0.8rem; color: var(--dd-primary); cursor: pointer; }
    .hint { font-size: 0.8rem; color: var(--dd-ink-2); margin: 0; } .error { color: var(--dd-critical); font-size: 0.84rem; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class SchematicSurfaceComponent implements OnChanges, AfterViewChecked {
  @Input() asset: any;
  @Input() inspectionId: string | null = null;
  @Input() tags: any[] = [];
  /** A tag's condition in the chosen inspection (the page works it out: its subtree's findings included). */
  @Input() conditionOf: (tag: any) => { colour: string, label: string, rank: number };
  @Input() selectedId: string | null = null;
  /** Bumped by the page when conditions change (a refresh). */
  @Input() stamp = 0;
  @Output() select = new EventEmitter<string>();
  /** A new tag being made: a click on a part gives its name (the name ties the tag to the part). */
  @Input() picking = false;
  @Output() part = new EventEmitter<{ region: string, name: string }>();
  @Output() openFinding = new EventEmitter<string>();
  @ViewChild('host') host: ElementRef<HTMLElement>;

  schematics: any[] = [];
  cur: any = null;
  svg: SafeHtml = null;
  loading = false;
  error = '';
  private painted = '';
  private ask = 0;

  constructor(private backend: BackendService, private sanitizer: DomSanitizer) { }

  get word(): string { return this.asset?.assetClass === 'jacket' ? 'jacket' : 'asset'; }
  /** The map as shown (its regions in their tags' conditions, the findings on it), as an SVG file. */
  download(): void {
    const svg = this.host?.nativeElement.querySelector('svg');
    if (!svg) { return; }
    const text = svg.outerHTML.includes('xmlns=') ? svg.outerHTML : svg.outerHTML.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    const name = `${String(this.asset?.assetName || 'asset').replace(/[^\w.-]+/g, '_')}-${String(this.cur?.key || 'map').replace(/[^\w.-]+/g, '_')}.svg`;
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
    const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  get none(): string {
    return this.asset?.assetClass === 'jacket' ? ': describe its structure under Details › Jacket.' : '.';
  }

  private tagKey = '';
  ngOnChanges(c: SimpleChanges): void {
    // the tags changed (one added, renamed, removed): their ties to the parts again
    const key = (this.tags || []).map(t => `${t.id}:${t.name}`).join('|');
    if (c.asset || c.inspectionId || (c.tags && this.tagKey && key !== this.tagKey)) { this.load(); }
    this.tagKey = key;
    if (c.selectedId || c.stamp || c.tags) { this.painted = ''; }
  }

  load(): void {
    if (!this.asset) { return; }
    const n = ++this.ask;
    this.loading = true; this.error = '';
    this.backend.platformApi.models.schematics(this.asset.id, this.inspectionId)
      .then(r => {
        if (n !== this.ask) { return; }
        this.loading = false;
        this.schematics = r.schematics || [];
        const keep = this.schematics.find(s => s.key === this.cur?.key) || this.schematics[0] || null;
        this.pick(keep);
      })
      .catch(e => { if (n === this.ask) { this.loading = false; this.error = e?.message || 'Could not draw the schematics'; } });
  }

  pick(s: any): void {
    this.cur = s;
    // drawn by our own API (the map drawings: shapes and escaped text only)
    this.svg = s ? this.sanitizer.bypassSecurityTrustHtml(s.svg) : null;
    this.painted = '';
  }

  /** Its regions by tag, and the tags by region. */
  private get byRegion(): Map<string, any[]> {
    const m = new Map<string, any[]>();
    const links = this.cur?.links || {};
    for (const t of this.tags) { for (const r of links[t.id] || []) { (m.get(r) || m.set(r, []).get(r)!).push(t); } }
    return m;
  }

  /** Tags on the map shown; on any of the asset's schematics; on none (their names name no part: told, not hidden). */
  get hereCount(): number { const links = this.cur?.links || {}; return this.tags.filter(t => links[t.id]).length; }
  private get onAny(): Set<string> { return new Set(this.schematics.flatMap(s => Object.keys(s.links || {}))); }
  get linkedCount(): number { const on = this.onAny; return this.tags.filter(t => on.has(t.id)).length; }
  get unlinkedText(): string { const n = this.tags.length - this.linkedCount; return n ? `; ${n} name${n === 1 ? 's' : ''} no part of them` : ''; }
  get unlinkedNames(): string { const on = this.onAny; return this.tags.filter(t => !on.has(t.id)).map(t => t.name).join(', '); }

  /** The regions filled in their tags' worst condition, the chosen tag's outlined (after each render). */
  ngAfterViewChecked(): void {
    const el = this.host?.nativeElement;
    if (!el || !this.cur || !this.conditionOf) { return; }
    const key = `${this.cur.key}|${this.selectedId}|${this.stamp}|${this.tags.length}|${el.childElementCount}`;
    if (key === this.painted) { return; }
    this.painted = key;
    const by = this.byRegion;
    const chosen = new Set<string>(this.selectedId ? this.cur.links?.[this.selectedId] || [] : []);
    el.querySelectorAll<SVGElement>('[data-region]').forEach(node => {
      const id = node.getAttribute('data-region') || '';
      const tags = by.get(id) || [];
      node.classList.toggle('linked', tags.length > 0);
      node.classList.toggle('chosen', chosen.has(id));
      if (!tags.length) { return; }
      const worst = tags.map(t => this.conditionOf(t)).reduce((a, b) => (b.rank > a.rank ? b : a));
      const line = node.tagName.toLowerCase() === 'line';
      if (line) { node.style.stroke = worst.colour; } else { node.style.fill = worst.colour; node.style.opacity = '0.45'; }
      let title: Element | null = node.querySelector('title');
      if (!title) { title = document.createElementNS('http://www.w3.org/2000/svg', 'title'); node.appendChild(title); }
      title.textContent = `${tags.map(t => t.name).join(', ')}: ${worst.label}`;
    });
  }

  clicked(ev: MouseEvent): void {
    const t = ev.target as Element;
    const f = t?.closest?.('[data-finding]');
    if (f) { this.openFinding.emit(f.getAttribute('data-finding') || ''); return; }
    const r = t?.closest?.('[data-region]');
    if (this.picking) {
      if (r) { const id = r.getAttribute('data-region') || ''; this.part.emit({ region: id, name: nameOfRegion(id) }); }
      return;
    }
    const tags = r ? this.byRegion.get(r.getAttribute('data-region') || '') || [] : [];
    if (!tags.length) { return; }
    // the most particular tag of the region (the one that names the fewest regions)
    const links = this.cur.links || {};
    const best = [...tags].sort((a, b) => (links[a.id]?.length || 0) - (links[b.id]?.length || 0))[0];
    this.select.emit(best.id);
  }
}
