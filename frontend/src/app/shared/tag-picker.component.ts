import { FormsModule } from '@angular/forms';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, EventEmitter, HostListener, Input, OnChanges, Output, ViewChild } from '@angular/core';

interface Node { tag: any; depth: number; children: number; open: boolean; match: boolean; }

/**
 * Choosing one of an asset's tags from its tree (the sensors' "At"; any long list of tags): a button showing the choice;
 * open, a search over every tag's name and code (what matches shown with the way to it opened, the match marked;
 * Enter picks the first) and the tree folded to its top levels, each branch opened or folded, with how many tags it
 * holds. "The asset as a whole" (none) on top. Three ways: a choice (value), an action ("Add a tag…": each tag picked is
 * given out and the button starts again; those already there greyed), several (values, ticked in the tree). Made for trees of thousands of tags (a solar plant's tables and modules):
 * only what is open is drawn, and a search shows at most MAX_MATCHES.
 */
@Component({
  selector: 'app-tag-picker',
  // standalone, so standalone screens (Thickness) choose tags the same way as every other screen
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tp" [class.open]="open">
      <button type="button" class="tp__btn" (click)="toggle()" [attr.aria-expanded]="open" aria-haspopup="tree" [disabled]="disabled" data-part="tag-picker">
        @if (multiple) {
          <span class="tp__val">{{ values.length ? chosenNames() : placeholder || noneLabel }}</span>
        } @else if (action) {
          <span class="tp__val ph">{{ placeholder || 'Add a tag…' }}</span>
        } @else {
          <span class="tp__val" [class.ph]="!chosen && !!placeholder">{{ chosen ? chosen.name : (placeholder || noneLabel) }}{{ chosen && notes?.[chosen.id] ? ' · ' + notes[chosen.id] : '' }}</span>
          @if (chosen && pathOf(chosen)) { <span class="tp__path">{{ pathOf(chosen) }}</span> }
        }
        <span class="tp__chev" aria-hidden="true">▾</span>
      </button>
      @if (open) {
        <div class="tp__panel" role="dialog" aria-label="Choose a tag" [class.right]="alignRight">
          <input #q class="tp__search" type="search" [(ngModel)]="query" (ngModelChange)="build()" (keydown.enter)="$event.preventDefault(); pickFirst()"
                 (keydown.escape)="close()" [placeholder]="'Search ' + tags.length + ' tags by name or code'" aria-label="Search the tags" data-field="tag-search">
          @if (query && found !== null) { <div class="tp__note">{{ found === 0 ? 'No tag matches' : found > max ? 'The first ' + max + ' of ' + found + ' matches' : found + (found === 1 ? ' match' : ' matches') }}</div> }
          <div class="tp__list" role="tree">
            @if (!query && showNone && !action) {
              <button type="button" class="tp__row none" role="treeitem" [class.on]="multiple ? !values.length : !value" (click)="pick(null)" data-tag="">{{ noneLabel }}</button>
            }
            @for (n of rows; track n.tag.id) {
              <div class="tp__row" role="treeitem" [attr.aria-expanded]="n.children ? n.open : null" [class.on]="multiple ? values.includes(n.tag.id) : n.tag.id === value" [style.padding-left.px]="8 + n.depth * 16"
                   [attr.data-tag]="n.tag.id">
                @if (n.children) {
                  <button type="button" class="tp__fold" (click)="fold(n)" [attr.aria-label]="(n.open ? 'Fold ' : 'Open ') + n.tag.name">{{ n.open ? '▾' : '▸' }}</button>
                } @else { <span class="tp__fold sp"></span> }
                @if (multiple) { <input type="checkbox" class="tp__tick" [checked]="values.includes(n.tag.id)" (change)="pick(n.tag)" [attr.aria-label]="n.tag.name"> }
                <button type="button" class="tp__name" (click)="pick(n.tag)" [class.match]="n.match" [disabled]="isExcluded(n.tag.id)" [title]="isExcluded(n.tag.id) ? excludeNote : ''">
                  <span [innerHTML]="label(n.tag)"></span>
                  @if (n.children) { <span class="tp__n">{{ n.children }}</span> }
                </button>
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
  styles: [`.tp { position: relative; }
    .tp__btn { width: 100%; display: flex; align-items: baseline; gap: 6px; padding: 5px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent;
               color: var(--dd-ink); font: inherit; font-size: .86rem; cursor: pointer; text-align: left; }
    .tp__val { flex: none; } .tp__path { flex: 1; min-width: 0; color: var(--dd-ink-3); font-size: .74rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tp__chev { margin-left: auto; color: var(--dd-ink-2); }
    .tp__panel { position: absolute; z-index: 30; top: calc(100% + 4px); left: 0; width: max(100%, 340px); max-width: 520px; background: var(--dd-surface);
                 border: 1px solid var(--dd-line); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.18); padding: 6px; }
    .tp__panel.right { left: auto; right: 0; }
    .tp__search { width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 6px; font: inherit; font-size: .86rem;
                  background: transparent; color: var(--dd-ink); }
    .tp__note { font-size: .72rem; color: var(--dd-ink-2); padding: 4px 2px 0; }
    .tp__list { max-height: 320px; overflow: auto; margin-top: 6px; }
    .tp__row { display: flex; align-items: center; gap: 2px; border-radius: 4px; }
    .tp__row.on, .tp__row:hover { background: var(--dd-primary-soft); }
    .tp__row.none { border: 0; background: none; width: 100%; text-align: left; padding: 5px 8px; font: inherit; font-size: .84rem; color: var(--dd-ink-2); cursor: pointer; }
    .tp__row.none.on { background: var(--dd-primary-soft); }
    .tp__fold { border: 0; background: none; width: 18px; flex: none; color: var(--dd-ink-2); cursor: pointer; padding: 0; font-size: .8rem; } .tp__fold.sp { display: inline-block; }
    .tp__name { flex: 1; min-width: 0; border: 0; background: none; text-align: left; padding: 4px 4px; font: inherit; font-size: .84rem; color: var(--dd-ink); cursor: pointer;
                display: flex; gap: 6px; align-items: baseline; }
    .tp__name.match { font-weight: 600; } .tp__name[disabled] { color: var(--dd-ink-3); cursor: default; }
    .tp__val.ph { color: var(--dd-ink-2); } .tp__tick { margin: 0 2px; } .tp__n { font-size: .7rem; color: var(--dd-ink-3); }
    :host ::ng-deep mark { background: #ffe58a; color: inherit; padding: 0; }`],
})
export class TagPickerComponent implements OnChanges {
  /** The asset's tags (flat, each with its parentId). */
  @Input() tags: any[] = [];
  @Input() value: string | null = null;
  @Input() noneLabel = 'The asset as a whole';
  @Input() disabled = false;
  /** The button's words while nothing is chosen (else the none row's). */
  @Input() placeholder = '';
  /** Whether "none" (noneLabel) can be chosen. */
  @Input() showNone = true;
  /** An action: each tag picked is given out (picked) and nothing stays chosen. */
  @Input() action = false;
  /** Tags already there (an action's): shown greyed, not picked again. */
  @Input() exclude: string[] | null = null;
  /** Why an excluded tag can't be picked (its tooltip). */
  @Input() excludeNote = 'Already there';
  /** Several: values ticked in the tree (valuesChange). */
  @Input() multiple = false;
  @Input() values: string[] = [];
  @Output() valuesChange = new EventEmitter<string[]>();
  @Output() picked = new EventEmitter<string>();
  /** A word after some tags' names (e.g. Compare's change: "worse"). */
  @Input() notes: Record<string, string> | null = null;
  @Output() valueChange = new EventEmitter<string | null>();
  @ViewChild('q') q: ElementRef<HTMLInputElement>;
  readonly max = 300;
  open = false;
  query = '';
  rows: Node[] = [];
  found: number | null = null;
  private kids = new Map<string, any[]>();
  private byId = new Map<string, any>();
  private openIds = new Set<string>();
  constructor(private cd: ChangeDetectorRef, private el: ElementRef) { }

  get chosen(): any { return this.value ? this.byId.get(this.value) || null : null; }

  ngOnChanges(): void {
    this.byId = new Map(this.tags.map(t => [t.id, t]));
    this.kids = new Map();
    const byName = (a: any, b: any) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true });
    this.tags.forEach(t => { const p = t.parentId && this.byId.has(t.parentId) ? t.parentId : ''; (this.kids.get(p) || this.kids.set(p, []).get(p)!).push(t); });
    this.kids.forEach(list => list.sort(byName));
    if (this.open) { this.build(); }
  }

  @HostListener('document:mousedown', ['$event'])
  outside(e: MouseEvent): void { if (this.open && !this.el.nativeElement.contains(e.target)) { this.close(); } }

  /** Opened towards the left when there is no room on the right. */
  alignRight = false;
  toggle(): void {
    if (this.open) { this.close(); return; }
    const r = (this.el.nativeElement as HTMLElement).getBoundingClientRect();
    this.alignRight = r.left + 360 > window.innerWidth - 16;
    this.open = true; this.openPath(this.value); this.build(); setTimeout(() => this.q?.nativeElement.focus()); }
  close(): void { this.open = false; this.query = ''; this.cd.markForCheck(); }

  /** The chosen tag's ancestors opened, so it shows. */
  private openPath(id: string | null): void {
    let t = id ? this.byId.get(id) : null, n = 0;
    while (t?.parentId && this.byId.has(t.parentId) && n++ < 50) { this.openIds.add(t.parentId); t = this.byId.get(t.parentId); }
  }

  /** "Rotor › Blade A": the way to a tag. */
  pathOf(t: any): string {
    const names: string[] = [];
    let p = t?.parentId ? this.byId.get(t.parentId) : null, n = 0;
    while (p && n++ < 50) { names.unshift(p.name); p = p.parentId ? this.byId.get(p.parentId) : null; }
    return names.join(' › ');
  }

  build(): void {
    const q = this.query.trim().toLowerCase();
    const rows: Node[] = [];
    const count = (id: string): number => (this.kids.get(id) || []).reduce((s, c) => s + 1 + count(c.id), 0);
    if (!q) {
      this.found = null;
      const walk = (parent: string, depth: number) => (this.kids.get(parent) || []).forEach(t => {
        const n = (this.kids.get(t.id) || []).length, open = this.openIds.has(t.id);
        rows.push({ tag: t, depth, children: n ? count(t.id) : 0, open, match: false });
        if (n && open) { walk(t.id, depth + 1); }
      });
      walk('', 0);
    } else {
      // the matches, and the way to each opened
      const hits = this.tags.filter(t => String(t.name || '').toLowerCase().includes(q) || String(t.code || '').toLowerCase().includes(q));
      this.found = hits.length;
      const shown = new Set<string>(), matched = new Set<string>();
      hits.slice(0, this.max).forEach(t => {
        matched.add(t.id);
        let x = t, n = 0;
        while (x && n++ < 50) { shown.add(x.id); x = x.parentId ? this.byId.get(x.parentId) : null; }
      });
      const walk = (parent: string, depth: number) => (this.kids.get(parent) || []).filter(t => shown.has(t.id)).forEach(t => {
        const kids = (this.kids.get(t.id) || []).filter(c => shown.has(c.id)).length;
        rows.push({ tag: t, depth, children: kids ? count(t.id) : 0, open: kids > 0, match: matched.has(t.id) });
        if (kids) { walk(t.id, depth + 1); }
      });
      walk('', 0);
    }
    this.rows = rows;
    this.cd.markForCheck();
  }

  fold(n: Node): void {
    if (this.query) { return; }
    if (this.openIds.has(n.tag.id)) { this.openIds.delete(n.tag.id); } else { this.openIds.add(n.tag.id); }
    this.build();
  }

  isExcluded(id: string): boolean { return !!this.exclude?.includes(id); }
  chosenNames(): string { const n = this.values.map(id => this.byId.get(id)?.name).filter(Boolean); return n.length > 3 ? `${n.slice(0, 3).join(', ')} and ${n.length - 3} more` : n.join(', '); }
  pick(t: any | null): void {
    if (t && this.isExcluded(t.id)) { return; }
    if (this.multiple) {                                   // ticked or unticked; the panel stays open
      this.values = !t ? [] : this.values.includes(t.id) ? this.values.filter(x => x !== t.id) : [...this.values, t.id];
      this.valuesChange.emit(this.values);
      if (!t) { this.close(); } else { this.cd.markForCheck(); }
      return;
    }
    if (this.action) { if (t) { this.picked.emit(t.id); } this.close(); return; }
    this.value = t?.id || null; this.valueChange.emit(this.value); this.close();
  }
  pickFirst(): void { const first = this.rows.find(r => r.match && !this.isExcluded(r.tag.id)) || this.rows.find(r => !this.isExcluded(r.tag.id)); if (first) { this.pick(first.tag); } }

  /** Its name, the search's match marked (the name escaped). */
  label(t: any): string {
    const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
    const name = String(t.name || ''), q = this.query.trim();
    const code = (t.code && t.code !== name ? ` <small>${esc(String(t.code))}</small>` : '') + (this.notes?.[t.id] ? ` <small class="tp__note2">${esc(this.notes[t.id])}</small>` : '');
    if (!q) { return esc(name) + code; }
    const i = name.toLowerCase().indexOf(q.toLowerCase());
    return (i < 0 ? esc(name) : esc(name.slice(0, i)) + '<mark>' + esc(name.slice(i, i + q.length)) + '</mark>' + esc(name.slice(i + q.length))) + code;
  }
}
