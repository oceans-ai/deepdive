import { Injectable } from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDropList, moveItemInArray, transferArrayItem } from '@angular/cdk/drag-drop';
import { Subject } from 'rxjs';

/** What a block is called, its icon, and what a new one starts as (functions/src/reports/template.ts). */
export const BLOCKS: { type: string, label: string, icon: string, hint: string }[] = [
  { type: 'heading', label: 'Heading', icon: 'title', hint: 'A section heading, numbered or not; headings make the contents' },
  { type: 'text', label: 'Text', icon: 'notes', hint: 'Paragraphs, lists, emphasis, links, with placeholders' },
  { type: 'fields', label: 'Details table', icon: 'view_list', hint: 'Labels and values: the asset, the client, the report' },
  { type: 'table', label: 'Table', icon: 'table_chart', hint: 'A row for each finding, team member or revision' },
  { type: 'repeat', label: 'Repeat for each', icon: 'repeat', hint: 'Blocks repeated for each finding, team member or revision' },
  { type: 'image', label: 'Image', icon: 'image', hint: 'A logo, or an image you upload' },
  { type: 'columns', label: 'Columns', icon: 'view_column', hint: 'Blocks side by side' },
  { type: 'box', label: 'Box / band', icon: 'crop_square', hint: 'A framed or coloured group of blocks' },
  { type: 'toc', label: 'Contents', icon: 'toc', hint: 'The table of contents, with page numbers' },
  { type: 'spacer', label: 'Space', icon: 'height', hint: 'Empty space' },
  { type: 'page-break', label: 'Page break', icon: 'insert_page_break', hint: 'Start a new page' },
  { type: 'finding-image', label: 'Finding image', icon: 'center_focus_strong', hint: 'The finding\'s image, outlined; beside its thermal / visual twin or the same spot before (inside "Repeat for each finding")' },
  { type: 'gallery', label: 'Image gallery', icon: 'grid_view', hint: 'Findings\' images in a grid, with captions' },
  { type: 'timeline', label: 'Timeline', icon: 'timeline', hint: 'The finding at each earlier sealed inspection (inside "Repeat for each finding")' },
  { type: 'chart', label: 'Severity chart', icon: 'bar_chart', hint: 'The asset\'s inspections: findings by severity' },
  { type: 'blade-map', label: 'Blade map', icon: 'wind_power', hint: 'A wind turbine\'s blades drawn flat, the findings numbered on them (all blades or one)' },
  { type: 'subsea-map', label: 'Subsea map', icon: 'waves', hint: 'An offshore wind turbine\'s substructure unrolled (elevation, clock position), the findings numbered on it' },
  { type: 'jacket-map', label: 'Jacket map', icon: 'account_tree', hint: 'An offshore jacket\'s faces in elevation, the findings numbered on their members (all faces or one)' },
  { type: 'nacelle-map', label: 'Nacelle map', icon: 'view_in_ar', hint: 'A wind turbine\'s nacelle unfolded (its faces, the spinner, the inside), the findings numbered on it' },
  { type: 'tower-map', label: 'Tower map', icon: 'cell_tower', hint: 'A wind turbine\'s tower unrolled (height up, compass bearing across), the findings numbered on it' },
  { type: 'content', label: 'Standard block', icon: 'library_books', hint: 'A standard block of content (Admin > Standard blocks): the nearest for the inspection (its asset\'s, its site\'s, the organisation\'s), or one chosen' },
];
/** What a standard block may hold (functions/src/reports/template.ts BLOCK_TYPES_IN_CONTENT). */
export const NOT_IN_BLOCKS = ['toc', 'content'];
export const BLOCK_OF = new Map(BLOCKS.map(b => [b.type, b]));

let counter = 0;
export const newId = () => `b${Date.now().toString(36)}${(counter++).toString(36)}`;

export function newBlock(type: string): any {
  const id = newId();
  switch (type) {
    case 'heading': return { id, type, text: 'New section', level: 1, numbered: true };
    case 'text': return { id, type, html: '<p>Write here. Drag placeholders in, like the asset\'s name.</p>' };
    case 'fields': return { id, type, columns: 2, rows: [{ label: 'Asset name', field: 'asset.name' }, { label: 'Site', field: 'site.name' }] };
    case 'table': return { id, type, source: 'findings', empty: 'None.', columns: [{ label: 'Ref', field: 'ref' }, { label: 'Defect class', field: 'class' },
      { label: 'Severity', field: 'severityLabel' }] };
    case 'repeat': return { id, type, source: 'findings', blocks: [{ id: newId(), type: 'heading', text: '{{finding.ref}} {{finding.class}}', level: 2 },
      { id: newId(), type: 'text', html: '<p>{{finding.note}}</p>' }] };
    case 'image': return { id, type, field: 'org.logo', heightMm: 20, align: 'left' };
    case 'columns': return { id, type, columns: [{ blocks: [] }, { blocks: [] }] };
    case 'box': return { id, type, blocks: [], padMm: 6 };
    case 'toc': return { id, type, title: 'Contents', depth: 2 };
    case 'spacer': return { id, type, heightMm: 10 };
    case 'finding-image': return { id, type, mode: 'crop', with: 'twin', heightMm: 60, caption: true, outline: true };
    case 'gallery': return { id, type, source: 'findings', columns: 3, mode: 'crop', heightMm: 40, caption: true, limit: 12 };
    case 'timeline': return { id, type, visits: 4, heightMm: 40 };
    case 'chart': return { id, type, chart: 'severity-history', heightMm: 60 };
    case 'blade-map': return { id, type, blades: 'all', caption: true };
    case 'tower-map': return { id, type, caption: true };
    case 'nacelle-map': return { id, type, caption: true };
    case 'jacket-map': return { id, type, faces: 'all', caption: true };
    case 'subsea-map': return { id, type, caption: true };
    case 'content': return { id, type, key: '', title: '' };
    default: return { id, type: 'page-break' };
  }
}

/** A copy of a block with new ids (its nested blocks too). */
export function copyBlock(b: any): any {
  const c = JSON.parse(JSON.stringify(b));
  // (a details table's columns is a number, a table's its columns: only a columns block's hold blocks)
  const renew = (x: any) => {
    x.id = newId();
    if (Array.isArray(x.blocks)) { x.blocks.forEach(renew); }
    if (x.type === 'columns' && Array.isArray(x.columns)) { x.columns.forEach((col: any) => (col.blocks || []).forEach(renew)); }
  };
  renew(c);
  return c;
}

const strip = (html: string) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The template editor's state (template-editor.component.ts): the template being edited, the block chosen, the drop
 * lists (nested ones first, so a block lands in the innermost list under the pointer), undo and redo, and where a
 * placeholder goes when one is clicked (the text box last in focus).
 */
@Injectable()
export class EditorService {
  tpl: any = null;
  catalogue: any = null;
  /** The organisation template's brand may change here (its administrators); not a site's or an inspection's. */
  brandEditable = false;
  /** The organisation the template is of (its standard blocks are offered). */
  orgId = '';
  /** Editing a standard block (no brand, no contents list, no standard blocks inside). */
  isBlock = false;
  /** Arranging a report's sections (reports/html-report-page.component.ts): blocks are moved, removed and standard
   *  blocks added; a block stays inside what it repeats for. */
  arranging = false;
  selectedId: string | null = null;
  selected: any = null;
  /** The collections the chosen block sits inside (repeating blocks): their items' fields are placeholders there. */
  selectedScope: string[] = [];
  /** Where the chosen block is: body, or the brand's cover, coverFoot, header, footer. */
  selectedArea = 'body';
  listIds: string[] = [];
  private depths = new Map<string, number>();
  readonly changes = new Subject<void>();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private last = '';
  private target: { insert: (s: string) => void } | null = null;

  load(tpl: any): void {
    this.tpl = tpl;
    this.last = JSON.stringify(tpl);
    this.undoStack = []; this.redoStack = [];
    this.selectedId = null; this.selected = null; this.selectedScope = [];
  }

  /** Something changed: kept for undo, and the preview and the save button told. */
  changed(): void {
    const now = JSON.stringify(this.tpl);
    if (now === this.last) { return; }
    this.undoStack.push(this.last);
    if (this.undoStack.length > 100) { this.undoStack.shift(); }
    this.redoStack = [];
    this.last = now;
    this.changes.next();
  }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  undo(): void { this.step(this.undoStack, this.redoStack); }
  redo(): void { this.step(this.redoStack, this.undoStack); }
  private step(from: string[], to: string[]): void {
    const prev = from.pop();
    if (prev === undefined) { return; }
    to.push(this.last);
    this.last = prev;
    this.tpl = JSON.parse(prev);
    const found = this.selectedId ? this.find(this.selectedId) : null;
    this.selected = found?.block || null; this.selectedScope = found?.scope || []; this.selectedArea = found?.area || 'body';
    if (!found) { this.selectedId = null; }
    this.changes.next();
  }

  // ---------- the drop lists

  // counted: a list drawn again (after undo) may register before the old one goes
  private counts = new Map<string, number>();
  register(id: string, depth: number): void { this.depths.set(id, depth); this.counts.set(id, (this.counts.get(id) || 0) + 1); this.sortLists(); }
  unregister(id: string): void {
    const n = (this.counts.get(id) || 1) - 1;
    if (n <= 0) { this.counts.delete(id); this.depths.delete(id); } else { this.counts.set(id, n); }
    this.sortLists();
  }
  private sortLists(): void {
    // a new array each time, so the lists see the change; deepest first
    this.listIds = ['palette', ...[...this.depths.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)];
  }
  /** A block can't be dropped inside itself. */
  canEnter = (listId: string) => (drag: CdkDrag, _drop: CdkDropList) => {
    const b = drag.data?.block;
    if (b && listId.split('~').includes(b.id)) { return false; }
    if (this.arranging && b && b.type !== 'content') { return this.scopeOfList(listId) === (this.find(b.id)?.scope || []).join('/'); }
    return true;
  };
  /** The collections a list's blocks repeat in (its innermost block's, and that block's own if it repeats). */
  scopeOfList(listId: string): string {
    const parts = listId.split('~').filter(p => p !== 'body' && !/^c\d+$/.test(p));
    const last = parts[parts.length - 1];
    if (!last) { return ''; }
    const f = this.find(last);
    if (!f) { return ''; }
    return [...f.scope, ...(f.block.type === 'repeat' ? [f.block.source] : [])].join('/');
  }
  noEnter = () => false;

  drop(e: CdkDragDrop<any[]>): void {
    const data = e.item.data;
    if (data?.new) {
      const b = newBlock(data.new);
      e.container.data.splice(e.currentIndex, 0, b);
      this.selectBlock(b.id);
    } else if (e.previousContainer === e.container) {
      moveItemInArray(e.container.data, e.previousIndex, e.currentIndex);
    } else {
      transferArrayItem(e.previousContainer.data, e.container.data, e.previousIndex, e.currentIndex);
    }
    this.changed();
  }

  // ---------- blocks

  /** Where a block is: its list, place, and the collections it sits inside. */
  find(id: string): { list: any[], index: number, block: any, scope: string[], area: string } | null {
    const walk = (list: any[], scope: string[]): any => {
      for (let i = 0; i < (list || []).length; i++) {
        const b = list[i];
        if (b.id === id) { return { list, index: i, block: b, scope }; }
        const inner = b.type === 'repeat' ? walk(b.blocks, [...scope, b.source]) : b.type === 'box' ? walk(b.blocks, scope)
          : b.type === 'columns' ? b.columns.reduce((f: any, c: any) => f || walk(c.blocks, scope), null) : null;
        if (inner) { return inner; }
      }
      return null;
    };
    const t = this.tpl;
    for (const [area, list] of [['body', t.body], ['cover', t.brand?.cover], ['coverFoot', t.brand?.coverFoot], ['header', t.brand?.header], ['footer', t.brand?.footer]] as [string, any[]][]) {
      const f = walk(list, []);
      if (f) { return { ...f, area }; }
    }
    return null;
  }

  selectBlock(id: string | null): void {
    const f = id ? this.find(id) : null;
    this.selectedId = f ? id : null; this.selected = f?.block || null; this.selectedScope = f?.scope || []; this.selectedArea = f?.area || 'body';
  }

  add(type: string, list: any[]): void {
    const at = this.selectedId ? this.find(this.selectedId) : null;
    const b = newBlock(type);
    if (at && at.list === list) { list.splice(at.index + 1, 0, b); } else { list.push(b); }
    this.selectBlock(b.id);
    this.changed();
  }
  move(list: any[], i: number, by: number): void {
    const j = i + by;
    if (j < 0 || j >= list.length) { return; }
    moveItemInArray(list, i, j);
    this.changed();
  }
  duplicate(list: any[], i: number): void {
    const c = copyBlock(list[i]);
    list.splice(i + 1, 0, c);
    this.selectBlock(c.id);
    this.changed();
  }
  remove(list: any[], i: number): void {
    const [gone] = list.splice(i, 1);
    if (gone && (gone.id === this.selectedId || this.find(this.selectedId || '') === null)) { this.selectBlock(null); }
    this.changed();
  }

  icon(type: string): string { return BLOCK_OF.get(type)?.icon || 'widgets'; }
  label(type: string): string { return BLOCK_OF.get(type)?.label || type; }

  collection(key: string): any { return (this.catalogue?.collections || []).find((c: any) => c.key === key); }
  /** The kind of template being edited (inspection, daily, block). */
  get kind(): string { return this.tpl?.kind || 'inspection'; }
  private fits = (x: any) => !x.kinds || x.kinds.includes(this.kind === 'block' ? 'inspection' : this.kind);
  /** The catalogue's fields this kind of template can use, with a daily template's own extra fields (day.extra.*). */
  get fields(): any[] {
    const extra = (this.tpl?.extraFields || []).filter((x: any) => x?.key)
      .map((x: any) => ({ key: `day.extra.${x.key}`, label: `${x.label || x.key} (extra field)`, type: x.type === 'long' ? 'rich' : x.type === 'number' ? 'number' : x.type === 'date' ? 'date' : 'text', level: 'day' }));
    return [...(this.catalogue?.fields || []).filter(this.fits), ...(this.kind === 'daily' ? extra : [])];
  }
  /** The collections this kind of template can repeat over. */
  get collections(): any[] { return (this.catalogue?.collections || []).filter(this.fits); }
  /** Placeholder groups by level, in the order this kind of template uses them. */
  get levelTitles(): [string, string][] {
    const all: [string, string][] = [['organisation', 'Your organisation'], ['client', 'Client'], ['site', 'Site'], ['asset', 'Asset'], ['inspection', 'Inspection'],
      ['report', 'Report'], ['summary', 'Summary']];
    return this.kind === 'daily' ? [['day', 'The day (daily report)'], ...all] : all;
  }
  fieldLabel(key: string): string {
    const f = this.fields.find((x: any) => x.key === key) || (this.catalogue?.fields || []).find((x: any) => x.key === key);
    if (f) { return f.label; }
    const [item, field] = String(key || '').split('.');
    const c = (this.catalogue?.collections || []).find((x: any) => x.item === item);
    return c?.fields.find((x: any) => x.key === field)?.label || key;
  }

  /** The kinds of picture a finding image can show (the catalogue's: thermal, visual, …). */
  get pictureKinds(): { key: string, label: string }[] {
    return this.catalogue?.pictureKinds || [{ key: 'thermal', label: 'Thermal' }, { key: 'visual', label: 'Visual' }];
  }
  kindLabel(k: string): string { return this.pictureKinds.find(x => x.key === k)?.label || k; }
  /** What a finding image shows, in words. */
  pictureText(b: any): string {
    if (b.with === 'previous') { return 'then and now'; }
    if (b.with === 'twin') { return `all cameras${b.first ? `, ${this.kindLabel(b.first).toLowerCase()} first` : ''}`; }
    if (b.picture === 'other') { return 'the other camera'; }
    if (b.picture && b.picture !== 'own') { return `${this.kindLabel(b.picture).toLowerCase()} only`; }
    return 'as found';
  }

  /**
   * A ready-made layout for a "for each finding" section: its heading first, then its details and pictures laid out
   * (columns side by side, or one above the other), then the rest of its blocks as they were. Columns directly inside
   * it are taken apart first, so one layout can follow another. Ordinary blocks: anything can be changed afterwards.
   */
  findingLayout(rep: any, layout: string): void {
    const flat: any[] = [];
    let colId = '';
    for (const x of rep.blocks) {
      if (x.type === 'columns') { colId = colId || x.id; x.columns.forEach((c: any) => flat.push(...c.blocks)); } else { flat.push(x); }
    }
    const take = (ok: (x: any) => boolean) => { const i = flat.findIndex(ok); return i < 0 ? null : flat.splice(i, 1)[0]; };
    const heading = take(x => x.type === 'heading');
    const details = take(x => x.type === 'fields') || { id: newId(), type: 'fields', columns: 2, rows: [
      { label: 'Severity', field: 'finding.severityLabel' }, { label: 'Status', field: 'finding.status' }, { label: 'Location', field: 'finding.location' }] };
    const images: any[] = [];
    for (let x = take(y => y.type === 'finding-image' && y.with !== 'previous'); x; x = take(y => y.type === 'finding-image' && y.with !== 'previous')) { images.push(x); }
    const base = images[0] || newBlock('finding-image');
    const image = (i: number, set: any) => {
      const b: any = { ...base, id: images[i]?.id || (i === 0 ? base.id : newId()), ...set };
      Object.keys(b).forEach(k => b[k] === undefined && delete b[k]);
      return b;
    };
    const pair = (heightMm = 62) => image(0, { with: 'twin', picture: undefined, heightMm, caption: true });
    const one = (i: number, picture: string | undefined, heightMm: number, caption = false) => image(i, { with: 'none', picture, first: undefined, heightMm, caption });
    const fields = (columns: 1 | 2) => ({ ...details, columns });
    const cols = (...c: [number, any[]][]) => ({ id: colId || newId(), type: 'columns', columns: c.map(([width, blocks]) => ({ width, blocks })) });
    const laid: Record<string, () => any[]> = {
      stacked: () => [fields(2), pair()],
      'pictures-left': () => [cols([58, [pair(52)]], [42, [fields(1)]])],
      'pictures-right': () => [cols([42, [fields(1)]], [58, [pair(52)]])],
      'three-across': () => [cols([35, [one(0, 'thermal', 48)]], [35, [one(1, 'visual', 48)]], [30, [fields(1)]])],
      'visual-above': () => [one(1, 'visual', 80, true), cols([50, [one(0, 'thermal', 55)]], [50, [fields(1)]])],
      compact: () => [cols([32, [one(0, undefined, 38)]], [68, [fields(2)]])],
    };
    if (!laid[layout]) { return; }
    rep.blocks = [...(heading ? [heading] : []), ...laid[layout](), ...flat];
    this.changed();
  }

  /** One line about a block, for the outline. */
  summary(b: any): string {
    switch (b.type) {
      case 'heading': return b.text || 'Heading';
      case 'text': return strip(b.html).slice(0, 60) || 'Text';
      case 'fields': return `Details: ${b.rows.map((r: any) => r.label).filter(Boolean).slice(0, 3).join(', ')}${b.rows.length > 3 ? '…' : ''}`;
      case 'table': return `Table of ${this.collection(b.source)?.label?.toLowerCase() || b.source} (${b.columns.length} columns)`;
      case 'repeat': return `For each ${this.collection(b.source)?.item || b.source}`;
      case 'image': return b.field ? this.fieldLabel(b.field) : `Image ${String(b.src || '').split('/').pop()?.replace(/^[0-9a-f]{8}-/, '') || ''}`;
      case 'columns': return `${b.columns.length} columns`;
      case 'box': return b.fill && b.fill !== 'none' ? `Band (${b.fill})` : 'Box';
      case 'toc': return b.title || 'Contents';
      case 'spacer': return `Space, ${b.heightMm} mm`;
      case 'finding-image': return `Finding image, ${this.pictureText(b)}`;
      case 'gallery': return `Gallery, ${b.columns} across${b.limit ? `, up to ${b.limit}` : ''}`;
      case 'timeline': return `Timeline, ${b.visits} visits`;
      case 'chart': return 'Severity by inspection (chart)';
      case 'tower-map': return 'Tower map';
      case 'nacelle-map': return 'Nacelle map';
      case 'subsea-map': return 'Subsea map';
      case 'jacket-map': return `Jacket map, ${b.faces === 'all' || !b.faces ? 'all faces' : b.faces}`;
      case 'blade-map': return `Blade map, ${b.blades === 'all' || !b.blades ? 'all blades' : 'blade ' + b.blades}`;
      case 'content': return `Standard block: ${b.title || b.key || 'choose one'}${b.blockId ? '' : b.key ? ' (nearest)' : ''}`;
      default: return 'Page break';
    }
  }

  // ---------- placeholders into the text box last in focus

  setTarget(t: { insert: (s: string) => void } | null): void { this.target = t; }
  insertPlaceholder(key: string): boolean {
    if (!this.target) { return false; }
    this.target.insert(`{{${key}}}`);
    return true;
  }
}
