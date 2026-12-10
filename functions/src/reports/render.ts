/**
 * A report template and a report's data, as one HTML document for print (the reports plan, R1): the report service
 * turns it into a PDF (WeasyPrint: CSS paged media, running header and footer, page counters, contents with page
 * numbers). Everything the document needs is inside it (images as data: URIs); the service is told to fetch nothing.
 *
 * Values are escaped; rich text is cleaned (sanitise.ts); placeholders not in the catalogue (fields.ts) are left out
 * and reported back, as are fields the report has no value for, so the template's author can see what's missing.
 */
import { COLLECTION_OF, FIELD_OF, FieldType, knownField, OWN_FIELD } from './fields';
import { cleanRichText } from './sanitise';
import { pictureKind, pictureKindLabel } from '../cameras';
import { Block, Brand, FONTS, Filter, ReportTemplate, Sort, eachBlock } from './template';
import { BladeSpec, MapItem, bladeMapSvg } from '../blade-map';
import { TowerItem, TowerSpec, towerMapSvg } from '../tower-map';
import { NacelleItem, NacelleSpec, nacelleMapSvg } from '../nacelle-map';
import { JacketItem, jacketMapSvg } from '../jacket-map';
import { SubseaItem, subseaMapSvg } from '../subsea-map';
import { Substructure } from '../subsea';
import { Jacket, membersOf } from '../jacket';

/** Finding fields that are measurements of one method or another: a fields row for one the finding hasn't is left out. */
const MEASURE_ROWS = new Set(['finding.deltaT', 'finding.maxTemp', 'finding.length', 'finding.area', 'finding.measurements', 'finding.imageMeasurements']);

/** A stored image and the outlines on it, in the frame of the image as stored (the 1280 px medium copy). */
/** shapes: outlines in the image's pixels; dashed: mapped from another picture of the same spot (outline-map.ts). */
export interface ImageRef { path: string, w: number, h: number, shapes: { shape: string, points: number[], dashed?: boolean }[], camera?: string | null,
  /** thermal, visual, … (cameras.ts pictureKind); older reports' references have only the camera. */
  kind?: string | null;
  /** Measurements saved on the image with Review's measuring tool: drawn with their lengths. */
  lines?: { points: number[], text: string }[] }
/** A finding's pictures: its own image, the other cameras' images of the same capture (twin: the first of them, not a
 *  zoom; older reports have only it), the same spot before. */
export interface FindingMedia {
  own?: ImageRef;
  twin?: ImageRef;
  others?: ImageRef[];
  previous?: { image?: ImageRef, date: string | null, name: string, severityLabel: string, change: string };
  timeline?: { image?: ImageRef, date: string | null, name: string, severityLabel: string }[];
}
/** An image the API puts in after rendering (the marker in the HTML): cropped to view, outlines drawn. */
export interface ImageSpec { path: string, w: number, h: number, view: [number, number, number, number], shapes: ImageRef['shapes'], lines?: ImageRef['lines'] }

export interface ReportContext {
  /** Field values by key ('asset.name'); images as data: URIs. */
  values: Record<string, any>;
  /** The collections' items, each an object of the collection's fields. */
  collections: Record<string, Record<string, any>[]>;
  /** Stored files a template names (an image block's src, the brand logo), as data: URIs. */
  files?: Record<string, string>;
  /** Findings' pictures, by the finding (its item's _key). */
  media?: Record<string, FindingMedia>;
  /** Types of fields not in the catalogue: a daily template's extra fields (day.extra.<key>). */
  types?: Record<string, FieldType>;
  /** A wind turbine's inspection: where its findings are on the blades (api/blade-map.ts), for the blade-map block. */
  bladeMap?: { spec: BladeSpec, items: MapItem[], note: string } | null;
  /** The same for its tower (api/tower-map.ts), for the tower-map block. */
  towerMap?: { tower: TowerSpec, items: TowerItem[], note: string } | null;
  /** And its nacelle (api/nacelle-map.ts), for the nacelle-map block. */
  nacelleMap?: { nacelle: NacelleSpec, items: NacelleItem[], note: string } | null;
  /** A jacket's inspection: where its findings are on its members (api/jacket-map.ts), for the jacket-map block. */
  jacketMap?: { jacket: Jacket, items: JacketItem[], note: string } | null;
  /** An offshore wind turbine's substructure (api/subsea-map.ts), for the subsea-map block. */
  subseaMap?: { foundation: string, substructure: Substructure, items: SubseaItem[], note: string } | null;
}

export interface RenderOptions {
  /** Across every page (DRAFT, PREVIEW). */
  watermark?: string;
}

export interface Rendered { html: string, warnings: string[], unknown: string[], missing: string[], images: ImageSpec[], advice: string[] }

/** The marker an image takes in the HTML until the API puts it in (images.ts). */
export const imageMarker = (n: number) => `@@DDIMG${n}@@`;

/** The part of an image to show: the whole, or around its outlines (with room around them, about 4:3). */
export function viewOf(r: ImageRef, mode: 'crop' | 'whole'): [number, number, number, number] {
  const pts = r.shapes.flatMap(s => s.points);
  if (mode === 'whole' || pts.length < 2) { return [0, 0, r.w, r.h]; }
  const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2 === 1);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let w = Math.max((x1 - x0) * 3, r.w * 0.22), h = Math.max((y1 - y0) * 3, r.h * 0.22);
  if (w / h > 4 / 3) { h = w * 3 / 4; } else { w = h * 4 / 3; }
  w = Math.min(w, r.w); h = Math.min(h, r.h);
  const x = Math.max(0, Math.min(r.w - w, (x0 + x1) / 2 - w / 2)), y = Math.max(0, Math.min(r.h - h, (y0 + y1) / 2 - h / 2));
  return [Math.round(x), Math.round(y), Math.round(w), Math.round(h)];
}

const TOKEN = /\{\{\s*([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*){0,3})\s*\}\}/g;
const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const PAGE_MM = { A4: [210, 297], Letter: [215.9, 279.4] } as const;
const empty = (v: any) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

export function renderReport(t: ReportTemplate, ctx: ReportContext, opts: RenderOptions = {}): Rendered {
  const unknown = new Set<string>(), missing = new Set<string>();
  // what the template uses that the catalogue hasn't, found before anything is drawn (a placeholder in a block
  // that turns out empty is still reported)
  eachBlock(t, (b, within) => {
    const check = (k?: string) => { if (k && !knownField(k, within) && !COLLECTION_OF.has(k)) { unknown.add(k); } };
    const texts = b.type === 'heading' ? [b.text] : b.type === 'text' ? [b.html] : b.type === 'fields' ? b.rows.map(r => r.label) : [];
    texts.forEach(s => { for (const m of (s || '').matchAll(TOKEN)) { check(m[1]); } });
    check(b.when);
    if (b.type === 'fields') { b.rows.forEach(r => check(r.field)); }
    if (b.type === 'image') { check(b.field); }
    if ((b.type === 'table' || b.type === 'repeat') && !COLLECTION_OF.has(b.source)) { unknown.add(b.source); }
    if (b.type === 'table' && COLLECTION_OF.has(b.source)) {
      const c = COLLECTION_OF.get(b.source)!;
      b.columns.forEach(col => { if (!c.fields.some(x => x.key === col.field) && !(c.item === 'finding' && OWN_FIELD.test(col.field))) { unknown.add(`${c.item}.${col.field}`); } });
    }
  });

  const brand = t.brand, locale = brand.locale;
  const dateFmt = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const typeOf = (key: string, scope: Scope): FieldType | undefined => {
    if (FIELD_OF.has(key)) { return FIELD_OF.get(key)!.type; }
    if (ctx.types?.[key]) { return ctx.types[key]; }
    const [item, field] = key.split('.');
    for (const s of scope) { if (s.item === item) { return COLLECTION_OF.get(s.source)?.fields.find(x => x.key === field)?.type; } }
    return undefined;
  };
  type Scope = { item: string, source: string, value: Record<string, any> }[];
  const raw = (key: string, scope: Scope): any => {
    const [item, field] = key.split('.');
    for (let i = scope.length - 1; i >= 0; i--) { if (scope[i].item === item) { return scope[i].value[field]; } }
    if (COLLECTION_OF.has(key)) { return ctx.collections[key] || []; }
    return ctx.values[key];
  };
  const asDate = (v: any): Date | null => {
    if (v instanceof Date) { return isNaN(+v) ? null : v; }
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) { const d = new Date(v.length === 10 ? `${v}T00:00:00Z` : v); return isNaN(+d) ? null : d; }
    return null;
  };
  /** A field's value as HTML. */
  const show = (key: string, scope: Scope): string => {
    if (!knownField(key, scope.map(s => s.source))) { return ''; }
    const v = raw(key, scope), type = typeOf(key, scope);
    // a finding without a ΔT, a member without an email: usual, not worth a note (only the report's own details are)
    if (empty(v)) { if (FIELD_OF.has(key)) { missing.add(key); } return ''; }
    switch (type) {
      case 'date': { const d = asDate(v); return esc(d ? dateFmt.format(d) : v); }
      case 'daterange': {
        const [a, z] = (Array.isArray(v) ? v : [v]).map(asDate);
        if (!a) { return ''; }
        return esc(z && +z !== +a ? (dateFmt as any).formatRange(a, z) : dateFmt.format(a));
      }
      case 'number': return esc(typeof v === 'number' ? v.toLocaleString(locale, { maximumFractionDigits: 2 }) : v);
      case 'list': return esc(Array.isArray(v) ? v.join(', ') : v);
      case 'rich': return cleanRichText(String(v));
      case 'image': return typeof v === 'string' && v.startsWith('data:image/') ? `<img src="${esc(v)}" alt="">` : '';
      // link: a row's ("Open"); url: one shown as itself
      case 'link': return /^https?:\/\//.test(String(v)) ? `<a href="${esc(v)}">Open</a>` : esc(v);
      case 'url': return /^https?:\/\//.test(String(v)) ? `<a href="${esc(v)}">${esc(v)}</a>` : esc(v);
      default: return esc(v);
    }
  };
  const fill = (text: string, scope: Scope) => esc(text).replace(TOKEN, (_m, k) => show(k, scope));
  const fillHtml = (html: string, scope: Scope) => cleanRichText(html).replace(TOKEN, (_m, k) => show(k, scope));
  const present = (key: string, scope: Scope) => !empty(raw(key, scope));

  const matches = (item: Record<string, any>, fs?: Filter[]) => (fs || []).every(f => {
    const v = item[f.field];
    switch (f.op) {
      case 'present': return !empty(v);
      case 'ne': return String(v ?? '') !== String(f.value ?? '');
      case 'gte': return Number(v) >= Number(f.value);
      case 'lte': return Number(v) <= Number(f.value);
      case 'in': return (Array.isArray(f.value) ? f.value : [f.value]).map(String).includes(String(v ?? ''));
      // text holding any of the words (comma separated), in any case: "blade", "corrosion, metal loss"
      case 'contains': return String(f.value ?? '').split(',').map(w => w.trim().toLowerCase()).filter(Boolean)
        .some(w => String(v ?? '').toLowerCase().includes(w));
      default: return String(v ?? '') === String(f.value ?? '');
    }
  });
  const ordered = (items: Record<string, any>[], source: string, sorts?: Sort[]) => {
    const s = sorts?.length ? sorts : (COLLECTION_OF.get(source)?.sort ? [COLLECTION_OF.get(source)!.sort!] : []);
    if (!s.length) { return items; }
    return [...items].sort((a, b) => {
      for (const { field, dir } of s) {
        const x = a[field], y = b[field], sign = dir === 'desc' ? -1 : 1;
        if (empty(x) && empty(y)) { continue; }
        if (empty(x)) { return 1; }
        if (empty(y)) { return -1; }
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), locale, { numeric: true });
        if (c) { return c * sign; }
      }
      return 0;
    });
  };
  const itemsOf = (b: { source: string, filter?: Filter[], sort?: Sort[], limit?: number }, scope: Scope) => {
    let all = raw(b.source, scope);
    // findings inside a repeat over groups of them (each tag, each saved view): that group's findings only
    if (b.source === 'findings' && Array.isArray(all)) {
      const group = [...scope].reverse().find(s => Array.isArray(s.value?._findings));
      if (group) { const keys = new Set(group.value._findings); all = all.filter((f: any) => keys.has(f._key)); }
    }
    return ordered((Array.isArray(all) ? all : []).filter(i => matches(i, b.filter)), b.source, b.sort).slice(0, b.limit || 5000);
  };

  // headings: numbered as they come (1, 1.1, 1.1.1), each with an id for the contents
  // images put in by the API after rendering; figures numbered as they come
  const images: ImageSpec[] = [];
  let figures = 0;
  const picture = (r: ImageRef | undefined, mode: 'crop' | 'whole', heightMm: number, outline = true): string => {
    if (!r) { return `<div class="noimg" style="height:${Math.round(heightMm * 0.6)}mm">No image</div>`; }
    images.push({ path: r.path, w: r.w, h: r.h, view: viewOf(r, mode), shapes: outline ? r.shapes : [], ...(r.lines?.length ? { lines: r.lines } : {}) });
    return `<img class="fig-img" src="${imageMarker(images.length - 1)}" alt="" style="max-height:${heightMm}mm">`;
  };
  const caption = (text: string) => `<div class="cap">Figure ${++figures} · ${text}</div>`;
  const findingOf = (scope: Scope) => [...scope].reverse().find(s => s.source === 'findings')?.value;
  const describe = (f: any) => esc([f.ref, f.class, f.severityLabel ? `(${f.severityLabel})` : '', f.location ? `· ${f.location}` : ''].filter(Boolean).join(' '));
  const dateText = (v: any) => { const d = asDate(v); return d ? dateFmt.format(d) : esc(v || ''); };
  const kindOf = (r?: ImageRef) => (r ? r.kind || pictureKind(r.camera) : null);
  const othersOf = (m: FindingMedia): ImageRef[] => m.others || (m.twin ? [m.twin] : []);
  /** The picture a finding image block asks for: own, other (the other camera, not a zoom), or of a kind. */
  const pick = (m: FindingMedia, which?: string): ImageRef | undefined => {
    if (!which || which === 'own') { return m.own; }
    if (which === 'other') { return m.twin || othersOf(m).find(r => kindOf(r) !== 'zoom'); }
    return [m.own, ...othersOf(m)].find(r => r && kindOf(r) === which);
  };

  const notFound = new Set<string>();
  const numbers = [0, 0, 0];
  const headings: { id: string, level: number, label: string }[] = [];
  const tocs: { id: string, depth: number, title: string }[] = [];

  const blocks = (list: Block[], scope: Scope): string => list.map(b => block(b, scope)).join('');
  const block = (b: Block, scope: Scope): string => {
    if (b.when && !present(b.when, scope)) { return ''; }
    switch (b.type) {
      case 'heading': {
        let num = '';
        if (b.numbered) {
          numbers[b.level - 1]++;
          for (let i = b.level; i < 3; i++) { numbers[i] = 0; }
          num = numbers.slice(0, b.level).join('.');
        }
        const id = `h${headings.length + 1}`, text = fill(b.text, scope);
        headings.push({ id, level: b.level, label: (num ? `<span class="num">${num}</span>` : '') + text });
        const cls = ['h', b.tone ? `t-${b.tone}` : '', b.align && b.align !== 'left' ? `a-${b.align}` : ''].filter(Boolean).join(' ');
        return `<h${b.level} id="${id}" class="${cls}">${num ? `<span class="num">${num}</span>` : ''}${text}</h${b.level}>`;
      }
      case 'text':
        return `<div class="text${b.align ? ` a-${b.align}` : ''}${b.size && b.size !== 'normal' ? ` s-${b.size}` : ''}${b.tone ? ` t-${b.tone}` : ''}">${fillHtml(b.html, scope)}</div>`;
      case 'fields': {
        // a finding's measurements belong to the method that took them (ΔT to thermal, a length to a photo's outline,
        // its measurements to whatever sized it): a row for one it doesn't have is left out, not shown empty
        const shown = b.rows.filter(r => !MEASURE_ROWS.has(r.field) || !!show(r.field, scope));
        const cells = shown.map(r => `<th>${fill(r.label, scope)}</th><td>${show(r.field, scope) || '<span class="none">—</span>'}</td>`);
        const rows: string[] = [];
        for (let i = 0; i < cells.length; i += b.columns) { rows.push(`<tr>${cells.slice(i, i + b.columns).join('')}${b.columns === 2 && i + 1 >= cells.length ? '<th></th><td></td>' : ''}</tr>`); }
        return `<table class="fields c${b.columns}"><tbody>${rows.join('')}</tbody></table>`;
      }
      case 'table': {
        const c = COLLECTION_OF.get(b.source);
        if (!c) { return ''; }
        const items = itemsOf(b, scope);
        if (!items.length) { return b.empty ? `<p class="empty">${fill(b.empty, scope)}</p>` : ''; }
        const head = b.columns.map(col => `<th${col.width ? ` style="width:${col.width}%"` : ''}>${esc(col.label)}</th>`).join('');
        const body = items.map(it => `<tr>${b.columns.map(col => `<td>${show(`${c.item}.${col.field}`, [...scope, { item: c.item, source: c.key, value: it }])}</td>`).join('')}</tr>`).join('');
        return `<table class="grid"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
      }
      case 'repeat': {
        const c = COLLECTION_OF.get(b.source);
        if (!c) { return ''; }
        const items = itemsOf(b, scope);
        if (!items.length) { return b.empty ? `<p class="empty">${fill(b.empty, scope)}</p>` : ''; }
        return items.map(it => `<div class="item${b.pageEach ? ' page-each' : ''}">${blocks(b.blocks, [...scope, { item: c.item, source: c.key, value: it }])}</div>`).join('');
      }
      case 'image': {
        const src = b.field ? raw(b.field, scope) : (b.src ? ctx.files?.[b.src] : null);
        if (typeof src !== 'string' || !src.startsWith('data:image/')) { if (b.field) { missing.add(b.field); } return ''; }
        // a set height (not max-height): an image's own width would otherwise widen the table cell it sits in
        const size = [b.heightMm ? `height:${b.heightMm}mm;width:auto` : '', b.widthMm ? `max-width:${b.widthMm}mm` : ''].filter(Boolean).join(';');
        return `<div class="img a-${b.align || 'left'}"><img src="${esc(src)}" alt=""${size ? ` style="${size}"` : ''}></div>`;
      }
      case 'columns': {
        const total = b.columns.reduce((s, c) => s + (c.width || 1), 0);
        const cells = b.columns.map(c => `<td style="width:${(((c.width || 1) / total) * 100).toFixed(2)}%">${blocks(c.blocks, scope)}</td>`).join('');
        return `<table class="cols${b.boxed ? ' boxed' : ''}"><tbody><tr>${cells}</tr></tbody></table>`;
      }
      case 'box': {
        const style = [b.padMm !== undefined ? `padding:${b.padMm}mm` : '', b.minHeightMm ? `min-height:${b.minHeightMm}mm` : ''].filter(Boolean).join(';');
        const cls = ['box', `a-${b.align || 'left'}`, b.fill ? `f-${b.fill}` : '', b.border === false ? 'no-border' : ''].filter(Boolean).join(' ');
        return `<div class="${cls}"${style ? ` style="${style}"` : ''}>${blocks(b.blocks, scope)}</div>`;
      }
      case 'toc': {
        const id = `toc${tocs.length + 1}`;
        tocs.push({ id, depth: b.depth || 2, title: b.title ?? 'Contents' });
        return `<!--${id}-->`;
      }
      case 'spacer': return `<div style="height:${b.heightMm}mm"></div>`;
      case 'page-break': return '<div class="pb"></div>';
      case 'finding-image': {
        const f = findingOf(scope);
        if (!f) { return ''; }
        const m = ctx.media?.[f._key] || {};
        const sub = (r: ImageRef | undefined) => `<div class="sub">${esc(pictureKindLabel(kindOf(r)))}</div>`;
        const pair = b.with === 'twin' ? [m.own, ...othersOf(m).filter(r => kindOf(r) !== 'zoom')].filter(Boolean) as ImageRef[] : [];
        if (pair.length > 1) {
          if (b.first) { pair.sort((x, y) => Number(kindOf(y) === b.first) - Number(kindOf(x) === b.first)); }
          // each picture's outlines are in its own pixels: the finding's, and on the others the same outline mapped (dashed)
          const cell = (r: ImageRef) => `<td><div class="fig">${picture(r, b.mode, b.heightMm, b.outline)}${sub(r)}</div></td>`;
          return `<div class="figure"><table class="pair"><tr>${pair.slice(0, 4).map(cell).join('')}</tr></table>${b.caption ? caption(describe(f)) : ''}</div>`;
        }
        if (b.with === 'none' && b.picture && b.picture !== 'own') {
          const r = pick(m, b.picture);
          const name = b.picture === 'other' ? 'other camera' : pictureKindLabel(b.picture).toLowerCase();
          const img = r ? picture(r, b.mode, b.heightMm, b.outline)
            : `<div class="noimg" style="height:${Math.round(b.heightMm * 0.6)}mm">No ${esc(name)} image</div>`;
          return `<div class="figure"><div class="fig">${img}${r ? sub(r) : ''}</div>${b.caption ? caption(describe(f)) : ''}</div>`;
        }
        if (b.with === 'previous') {
          const p = m.previous;
          const then = p ? `<td><div class="fig">${picture(p.image, b.mode, b.heightMm, b.outline)}<div class="sub">${esc(p.name)} · ${dateText(p.date)} · ${esc(p.severityLabel || '')}</div></div></td>`
            : `<td><div class="fig"><div class="noimg" style="height:${Math.round(b.heightMm * 0.6)}mm">Not seen at the previous inspection</div></div></td>`;
          const now = `<td><div class="fig">${picture(m.own, b.mode, b.heightMm, b.outline)}<div class="sub">This inspection · ${esc(f.severityLabel || '')}</div></div></td>`;
          const chip = f.change ? ` <span class="chg chg-${esc(f.change)}">${esc(f.change)}</span>` : '';
          return `<div class="figure"><table class="pair"><tr>${then}${now}</tr></table>${b.caption ? caption(describe(f) + chip) : ''}</div>`;
        }
        return `<div class="figure">${picture(m.own, b.mode, b.heightMm, b.outline)}${b.caption ? caption(describe(f)) : ''}</div>`;
      }
      case 'gallery': {
        const items = itemsOf(b, scope);
        if (!items.length) { return ''; }
        const cells = items.map(f => `<td style="width:${(100 / b.columns).toFixed(2)}%"><div class="fig">${picture(ctx.media?.[f._key]?.own, b.mode, b.heightMm)}`
          + `${b.caption ? caption(describe(f)) : ''}</div></td>`);
        const rows: string[] = [];
        for (let i = 0; i < cells.length; i += b.columns) {
          rows.push(`<tr>${cells.slice(i, i + b.columns).join('')}${'<td></td>'.repeat(Math.max(0, b.columns - cells.slice(i, i + b.columns).length))}</tr>`);
        }
        return `<table class="gallery">${rows.join('')}</table>`;
      }
      case 'timeline': {
        const f = findingOf(scope);
        if (!f) { return ''; }
        const m = ctx.media?.[f._key] || {};
        const visits = [...(m.timeline || []).slice(-(b.visits - 1)), { image: m.own, date: null, name: 'This inspection', severityLabel: f.severityLabel || '' }];
        if (visits.length < 2) { return '<p class="empty">Not seen at an earlier inspection.</p>'; }
        const cells = visits.map(v => `<td><div class="fig">${picture(v.image, 'crop', b.heightMm)}<div class="sub">${esc(v.name)}${v.date ? ` · ${dateText(v.date)}` : ''}`
          + `<br><b>${esc(v.severityLabel || '')}</b></div></div></td>`).join('');
        return `<div class="figure"><table class="pair tl"><tr>${cells}</tr></table>${caption(`${describe(f)} over time`)}</div>`;
      }
      case 'content':
        // put in place before rendering (api/content-blocks.ts expandContent); here only when none was found
        notFound.add(`Standard block "${b.title || b.key || b.blockId}": none found for this report`);
        return '';
      case 'blade-map': {
        const bm = ctx.bladeMap;
        if (!bm) { notFound.add('Blade map: this inspection is not of a wind turbine'); return ''; }
        const svg = bladeMapSvg(bm.spec, bm.items, { blades: b.blades === 'all' ? undefined : [b.blades] })
          .replace(/ width="\d+" height="\d+"/, ' style="width:100%;height:auto"');
        return `<div class="figure">${svg}${b.caption ? caption(bm.note) : ''}</div>`;
      }
      case 'tower-map': {
        const tm = ctx.towerMap;
        if (!tm) { notFound.add('Tower map: this inspection is not of a wind turbine'); return ''; }
        const svg = towerMapSvg(tm.tower, tm.items).replace(/ width="\d+" height="\d+"/, ' style="width:100%;height:auto"');
        return `<div class="figure">${svg}${b.caption ? caption(tm.note) : ''}</div>`;
      }
      case 'subsea-map': {
        const sm = ctx.subseaMap;
        if (!sm) { notFound.add('Subsea map: this inspection is not of an offshore wind turbine whose substructure is described'); return ''; }
        const svg = subseaMapSvg(sm.substructure, sm.foundation, sm.items).replace(/ width="\d+" height="\d+"/, ' style="width:100%;height:auto"');
        return `<div class="figure">${svg}${b.caption ? caption(sm.note) : ''}</div>`;
      }
      case 'jacket-map': {
        const jm = ctx.jacketMap;
        if (!jm) { notFound.add('Jacket map: this inspection is not of a jacket whose structure is described (Details › Jacket on the asset)'); return ''; }
        const svg = jacketMapSvg(jm.jacket, membersOf(jm.jacket), jm.items, { faces: b.faces && b.faces !== 'all' ? [b.faces] : undefined })
          .replace(/ width="\d+" height="\d+"/, ' style="width:100%;height:auto"');
        return `<div class="figure">${svg}${b.caption ? caption(jm.note) : ''}</div>`;
      }
      case 'nacelle-map': {
        const nm = ctx.nacelleMap;
        if (!nm) { notFound.add('Nacelle map: this inspection is not of a wind turbine'); return ''; }
        const svg = nacelleMapSvg(nm.nacelle, nm.items).replace(/ width="\d+" height="\d+"/, ' style="width:100%;height:auto"');
        return `<div class="figure">${svg}${b.caption ? caption(nm.note) : ''}</div>`;
      }
      case 'chart': {
        const rows = ordered(ctx.collections.history || [], 'history');
        if (!rows.length) { return ''; }
        return `<div class="figure">${severityChart(rows, b.heightMm, locale, t.brand)}${caption('Findings by severity, by inspection')}</div>`;
      }
    }
  };

  const cs = brand.coverStyle || {};
  const photo = cs.image ? ctx.files?.[cs.image] : null;
  const coverCss = [cs.background ? `background-color:${cs.background}` : '',
    photo && photo.startsWith('data:image/') ? `background-image:url('${photo}');background-size:cover;background-position:center` : ''].filter(Boolean).join(';');
  const cover = brand.cover.length || brand.coverFoot.length || coverCss
    ? `<section class="cover${cs.bleed ? ' bleed' : ''}${cs.frame === false || cs.bleed ? ' no-frame' : ''}"${coverCss ? ` style="${esc(coverCss)}"` : ''}>${blocks(brand.cover, [])}`
      + `<div class="cover-foot">${blocks(brand.coverFoot, [])}</div></section>` : '';
  const header = `<div class="run-header">${blocks(brand.header, [])}</div>`;
  const footer = `<div class="run-footer">${blocks(brand.footer, [])}<table class="foot-line"><tr><td>${brand.confidentiality ? esc(brand.confidentiality) : ''}</td>`
    + `${brand.pageNumbers ? '<td class="pageno"></td>' : ''}</tr></table></div>`;
  let body = blocks(t.body, []);
  for (const toc of tocs) {
    const entries = headings.filter(h => h.level <= toc.depth)
      .map(h => `<li class="l${h.level}"><a href="#${h.id}">${h.label}</a></li>`).join('');
    body = body.replace(`<!--${toc.id}-->`, `<nav class="toc">${toc.title ? `<h1 class="toc-title">${esc(toc.title)}</h1>` : ''}<ul>${entries || '<li class="empty">No headings yet</li>'}</ul></nav>`);
  }
  const watermark = opts.watermark ? `<div class="watermark">${esc(opts.watermark)}</div>` : '';

  const html = `<!doctype html><html lang="${esc(locale.split('-')[0])}"><head><meta charset="utf-8"><title>${fill(t.title, [])}</title>`
    + `<style>${css(brand)}</style></head><body>${watermark}${cover}${header}${footer}<main>${body}</main></body></html>`;
  const warnings = [
    ...[...unknown].map(k => `{{${k}}} isn't a field reports know`),
    ...[...missing].filter(k => !unknown.has(k)).map(k => `No value for ${labelOf(k)}`),
    ...notFound,
  ];
  return { html, warnings, unknown: [...unknown], missing: [...missing].filter(k => !unknown.has(k)), images, advice: adviceOf(t, ctx) };
}

/** Every block of a template, those inside repeats, boxes and columns too. */
function allBlocks(list: any[] = []): any[] {
  return list.flatMap((b: any) => [b, ...allBlocks(b?.blocks), ...(Array.isArray(b?.columns) ? b.columns.flatMap((c: any) => allBlocks(c?.blocks)) : [])]);
}

/**
 * What the report leaves out of the inspection's data (1.0.3): thickness readings (UT, PAUT, PEC) the template has no
 * section for. Said beside the preview, so whoever makes the report can add the section.
 */
export function adviceOf(t: ReportTemplate, ctx: ReportContext): string[] {
  const out: string[] = [];
  const cmls = (ctx.collections?.cmls || []).filter((c: any) => c.reading !== null && c.reading !== undefined).length;
  const pec = (ctx.collections?.pec || []).length;
  const shows = new Set(allBlocks(t.body).map((b: any) => b?.source).filter(Boolean));
  if ((cmls && !shows.has('cmls')) || (pec && !shows.has('pec'))) {
    const what = [cmls ? `${cmls} CML${cmls === 1 ? '' : 's'} with wall readings` : '', pec ? `${pec} PEC screening reading${pec === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
    out.push(`This inspection has thickness readings (${what}) that this report doesn't show. Add the ready-made section Thickness at each CML `
      + `to its template (Admin › Report templates › the template › Sections › Add › Ready-made sections) and publish it; then Use template on the report, or make a new one.`);
  }
  return out;
}

/** A field's name for people: the catalogue's label, or "Findings: Location (tags)" for a collection's field. */
function labelOf(key: string): string {
  if (FIELD_OF.has(key)) { return FIELD_OF.get(key)!.label; }
  const [item, field] = key.split('.');
  for (const c of COLLECTION_OF.values()) {
    if (c.item === item) { const f = c.fields.find(x => x.key === field); if (f) { return `${c.label}: ${f.label} (some)`; } }
  }
  return key;
}

/** Findings by severity per inspection, as stacked bars (an SVG drawn here: no data leaves the report). */
function severityChart(rows: Record<string, any>[], heightMm: number, locale: string, brand: Brand): string {
  const W = 600, H = Math.round(heightMm * 4), pad = { l: 34, r: 8, t: 16, b: 34 };
  const max = Math.max(1, ...rows.map(r => (r.severe || 0) + (r.moderate || 0) + (r.minor || 0)));
  const bw = Math.min(60, (W - pad.l - pad.r) / rows.length * 0.6), step = (W - pad.l - pad.r) / rows.length;
  const y = (v: number) => H - pad.b - (v / max) * (H - pad.t - pad.b);
  const colours = { severe: '#b3261e', moderate: '#d97a00', minor: '#7a8a99' };
  const fmt = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const e = (s: any) => String(s ?? '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' } as any)[c]);
  let bars = '';
  rows.forEach((r, i) => {
    const x = pad.l + i * step + (step - bw) / 2;
    let base = 0;
    for (const k of ['minor', 'moderate', 'severe'] as const) {
      const v = r[k] || 0;
      if (v) { bars += `<rect x="${x.toFixed(1)}" y="${y(base + v).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(base) - y(base + v)).toFixed(1)}" fill="${colours[k]}"/>`; }
      base += v;
    }
    const d = r.date ? new Date(String(r.date).length === 10 ? `${r.date}T00:00:00Z` : r.date) : null;
    bars += `<text x="${(x + bw / 2).toFixed(1)}" y="${y(base) - 3}" font-size="10" text-anchor="middle" fill="${brand.colours.ink}">${base}</text>`;
    bars += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - pad.b + 13}" font-size="10" text-anchor="middle" fill="${brand.colours.muted}">${e(d && !isNaN(+d) ? fmt.format(d) : r.name)}${r.current ? ' (this)' : ''}</text>`;
  });
  const legend = (['severe', 'moderate', 'minor'] as const).map((k, i) => `<rect x="${pad.l + i * 90}" y="${H - 12}" width="9" height="9" fill="${colours[k]}"/>`
    + `<text x="${pad.l + 13 + i * 90}" y="${H - 4}" font-size="10" fill="${brand.colours.muted}">${k[0].toUpperCase() + k.slice(1)}</text>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="Liberation Sans, Arial, sans-serif">`
    + `<line x1="${pad.l}" y1="${H - pad.b}" x2="${W - pad.r}" y2="${H - pad.b}" stroke="${brand.colours.line}"/>`
    + `<text x="${pad.l - 6}" y="${y(max) + 4}" font-size="10" text-anchor="end" fill="${brand.colours.muted}">${max}</text>${bars}${legend}</svg>`;
  return `<img class="fig-img" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" alt="" style="width:100%;max-height:${heightMm}mm">`;
}

function css(b: Brand): string {
  const c = b.colours, m = b.page.marginsMm;
  const [w, h] = b.page.orientation === 'landscape' ? [PAGE_MM[b.page.size][1], PAGE_MM[b.page.size][0]] : PAGE_MM[b.page.size];
  const coverMargin = b.coverStyle?.bleed ? 0 : 12;
  const band = (x: any, edge: 'bottom' | 'top') => [x?.background ? `background:${x.background};padding:2mm 3mm` : '', x?.ink ? `color:${x.ink}` : '',
    x?.rule ? `border-${edge}:1.2pt solid ${x.rule};padding-${edge}:1.5mm` : ''].filter(Boolean).join(';');
  const tones = `.t-ink { color: ${c.ink}; } .t-primary { color: ${c.primary}; } .t-accent { color: ${c.accent}; } .t-muted { color: ${c.muted}; } .t-light, .t-light h1, .t-light h2 { color: #ffffff; }
h1.t-ink, h2.t-ink, h3.t-ink { color: ${c.ink}; } h1.t-accent, h2.t-accent, h3.t-accent { color: ${c.accent}; } h1.t-muted, h2.t-muted, h3.t-muted { color: ${c.muted}; }
h1.t-light, h2.t-light, h3.t-light { color: #ffffff; }
.f-primary { background: ${c.primary}; color: #ffffff; } .f-accent { background: ${c.accent}; color: #ffffff; } .f-ink { background: ${c.ink}; color: #ffffff; }
.f-tableHead { background: ${c.tableHead}; color: ${c.tableHeadInk}; }
.f-primary h1, .f-primary h2, .f-primary h3, .f-accent h1, .f-accent h2, .f-accent h3, .f-ink h1, .f-ink h2, .f-ink h3 { color: #ffffff; }
.box.no-border { border: 0; }
.cover.no-frame { border: 0; }
.cover.bleed { padding: 14mm; }
.cover.bleed .cover-foot { left: 14mm; right: 14mm; bottom: 12mm; }
h1.a-center, h2.a-center, h3.a-center { text-align: center; } h1.a-right, h2.a-right, h3.a-right { text-align: right; }
.run-header { ${band(b.headerStyle, 'bottom')} }
.run-footer { ${b.footerStyle?.background ? `background:${b.footerStyle.background};padding:2mm 3mm;` : ''}${b.footerStyle?.ink ? `color:${b.footerStyle.ink} !important;` : ''} }
${b.footerStyle?.rule ? `.foot-line { border-top: 1.2pt solid ${b.footerStyle.rule} !important; }` : ''}
`;
  return tones + `
@page { size: ${w}mm ${h}mm; margin: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm;
  @top-center { content: element(header); width: 100%; vertical-align: bottom; padding-bottom: 4mm; }
  @bottom-center { content: element(footer); width: 100%; vertical-align: top; padding-top: 3mm; } }
@page cover { margin: ${coverMargin}mm; @top-center { content: none; } @bottom-center { content: none; } }
html { font-family: ${FONTS[b.fonts.body].family}; font-size: ${b.fonts.sizePt}pt; color: ${c.ink}; line-height: 1.4; }
body { margin: 0; }
.cover { page: cover; position: relative; height: ${(h - coverMargin * 2 - 0.5).toFixed(1)}mm; border: 0.75pt solid ${c.ink}; padding: 4mm; box-sizing: border-box; }
.cover-foot { position: absolute; left: 4mm; right: 4mm; bottom: 4mm; }
.run-header { position: running(header); }
.run-footer { position: running(footer); font-size: 0.8em; color: ${c.muted}; }
.foot-line { width: 100%; border-collapse: collapse; border-top: 0.5pt solid ${c.line}; margin-top: 1mm; }
.foot-line td { padding: 1mm 0 0; vertical-align: top; font-size: 0.85em; }
.pageno { text-align: right; white-space: nowrap; width: 22mm; }
.pageno::after { content: "Page " counter(page) " of " counter(pages); }
h1, h2, h3 { font-family: ${FONTS[b.fonts.heading].family}; color: ${c.primary}; line-height: 1.2; break-after: avoid; }
h1 { font-size: 1.55em; margin: 0 0 3mm; } h2 { font-size: 1.25em; margin: 5mm 0 2mm; } h3 { font-size: 1.08em; margin: 4mm 0 1.5mm; }
main > h1.h { margin-top: 6mm; }
h1 .num, h2 .num, h3 .num { display: inline-block; min-width: 9mm; }
main h1.h { bookmark-level: 1; } main h2.h { bookmark-level: 2; } main h3.h { bookmark-level: 3; }
p { margin: 0 0 2.2mm; }
.text.a-center, .a-center { text-align: center; } .text.a-right, .a-right { text-align: right; }
.s-small { font-size: 0.85em; } .s-large { font-size: 1.6em; font-weight: 700; }
a { color: ${c.accent}; text-decoration: none; }
table { border-collapse: collapse; }
table.fields, table.grid { width: 100%; margin: 1.5mm 0 4mm; font-size: 0.92em; }
table.fields th, table.fields td, table.grid th, table.grid td { border: 0.5pt solid ${c.line}; padding: 1.2mm 2mm; text-align: left; vertical-align: top; }
table.fields th { background: ${c.tableHead}; color: ${c.tableHeadInk}; font-weight: 600; width: 22%; }
table.fields.c1 th { width: 32%; }
table.grid thead th { background: ${c.tableHead}; color: ${c.tableHeadInk}; font-weight: 600; }
table.grid tr { break-inside: avoid; }
.none { color: ${c.muted}; }
table.cols { width: 100%; table-layout: fixed; }
table.cols > tbody > tr > td { vertical-align: middle; padding: 1mm 2mm; box-sizing: border-box; }
table.cols.boxed > tbody > tr > td { border: 0.75pt solid ${c.ink}; }
table.cols table.fields { margin: 0; }
table.cols table.fields th { width: 1%; white-space: nowrap; }
.img img { max-width: 100%; }
.img.a-center { text-align: center; } .img.a-right { text-align: right; }
.box { border: 0.75pt solid ${c.ink}; box-sizing: border-box; }
.item { margin-bottom: 4mm; break-inside: avoid; }
.item.page-each { break-before: page; }
.empty { color: ${c.muted}; font-style: italic; }
.pb { break-before: page; }
.toc ul { list-style: none; margin: 0; padding: 0; }
.toc li { margin: 0 0 1.4mm; }
.toc li.l2 { padding-left: 8mm; } .toc li.l3 { padding-left: 16mm; font-size: 0.95em; }
.toc a { color: ${c.ink}; }
.toc a::after { content: leader('.') target-counter(attr(href), page); }
.toc li.l1 > a { font-weight: 600; }
.toc .num { display: inline-block; min-width: 9mm; }
.toc + * { break-before: page; }
.figure { margin: 2mm 0 5mm; break-inside: avoid; text-align: center; }
.fig-img { max-width: 100%; display: inline-block; }
.cap { font-size: 0.85em; color: ${c.muted}; margin-top: 1.5mm; text-align: center; }
.sub { font-size: 0.8em; color: ${c.muted}; margin-top: 1mm; }
table.pair, table.gallery { width: 100%; table-layout: fixed; border-collapse: collapse; }
table.pair td, table.gallery td { vertical-align: top; text-align: center; padding: 1mm 1.5mm; }
table.gallery td { break-inside: avoid; }
table.gallery tr { break-inside: avoid; }
.noimg { display: flex; align-items: center; justify-content: center; border: 0.5pt dashed ${c.line}; color: ${c.muted}; font-size: 0.85em; }
.chg { font-size: 0.85em; font-weight: 700; padding: 0 1.5mm; border-radius: 1mm; text-transform: uppercase; }
.chg-new, .chg-worse { color: #b3261e; } .chg-better { color: #1f7a4d; } .chg-same { color: ${c.muted}; }
.watermark { position: fixed; top: 38%; left: 0; right: 0; text-align: center; font-size: 96pt; font-weight: 700; color: ${c.primary};
  opacity: 0.08; transform: rotate(-32deg); z-index: -1; }
`;
}
