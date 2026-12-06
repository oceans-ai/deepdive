/**
 * A Word file (.docx) as a report template's sections (the reports plan, R7c; decision 2026-11-12: Word templates
 * with {{placeholders}} and finished old reports). Headings become headings; paragraphs and lists become texts;
 * label / placeholder tables become details tables; other tables stay tables inside a text; pictures become images;
 * page breaks and the table of contents become theirs. The Word placeholders ({{assetName}}) are mapped onto the
 * catalogue's (fields.ts LEGACY_FIELDS). A finished report keeps its fixed wording: the editor's checks then offer
 * placeholders where its text matches the inspection's details.
 *
 * WordprocessingML is read with a small reader (no XML library): elements, their attributes and text.
 */
import { LEGACY_FIELDS } from './fields';
import { Block } from './template';

interface Node { name: string, attrs: string, kids: Node[], text?: string }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
const unxml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#'
  ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m);
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);

/** The XML as a tree (namespaced names kept as written: w:p). */
export function parseXml(xml: string): Node {
  const root: Node = { name: '#root', attrs: '', kids: [] };
  const stack: Node[] = [root];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^>]*?)?)(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|<[!?][^>]*>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[6] !== undefined) { if (top.name === 'w:t' || top.name === 'w:instrText') { top.kids.push({ name: '#text', attrs: '', kids: [], text: unxml(m[6]) }); } continue; }
    if (m[5] !== undefined) { top.kids.push({ name: '#text', attrs: '', kids: [], text: m[5] }); continue; }
    if (!m[2]) { continue; }
    if (m[1]) { while (stack.length > 1 && stack.pop()!.name !== m[2]) { /* unbalanced: closed */ } continue; }
    const node: Node = { name: m[2], attrs: m[3] || '', kids: [] };
    top.kids.push(node);
    if (!m[4]) { stack.push(node); }
  }
  return root;
}
const attr = (n: Node | undefined, a: string) => { const m = n ? new RegExp(`${a.replace(':', '\\:')}="([^"]*)"`).exec(n.attrs) : null; return m ? unxml(m[1]) : null; };
const kid = (n: Node | undefined, name: string) => n?.kids.find(k => k.name === name);
const kids = (n: Node | undefined, name: string) => (n?.kids || []).filter(k => k.name === name);
function find(n: Node, name: string, out: Node[] = []): Node[] { for (const k of n.kids) { if (k.name === name) { out.push(k); } else { find(k, name, out); } } return out; }

export interface DocxParts { document: string, styles?: string, rels?: string, media: Record<string, Buffer> }
export interface Imported { blocks: Block[], images: { ref: string, target: string }[], notes: string[], placeholders: { known: string[], unknown: string[] } }

const FIELD = /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*){0,3}$/;

/** {{ assetName }} as {{asset.name}}; returns the text and what it found. */
function mapPlaceholders(s: string, found: { known: Set<string>, unknown: Set<string> }, known: (k: string) => boolean): string {
  return s.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_m, k: string) => {
    const key = LEGACY_FIELDS[k] || k;
    if (FIELD.test(key) && known(key)) { found.known.add(key); } else { found.unknown.add(k); }
    return `{{${key}}}`;
  });
}

/**
 * The document's body as blocks. `known`: whether a placeholder is in the catalogue. Images are named by their
 * relationship (ref) and file in the package (target); the caller stores them and puts their paths in (`src`).
 */
export function importDocx(parts: DocxParts, known: (k: string) => boolean): Imported {
  const doc = parseXml(parts.document);
  const body = find(doc, 'w:body')[0];
  if (!body) { throw new Error('No document body'); }
  // style ids → names (heading 1, Title, List Paragraph, toc 1…)
  const styles = new Map<string, string>();
  if (parts.styles) { for (const s of find(parseXml(parts.styles), 'w:style')) { styles.set(attr(s, 'w:styleId') || '', (attr(kid(s, 'w:name'), 'w:val') || '').toLowerCase()); } }
  const rels = new Map<string, string>();
  if (parts.rels) { for (const r of find(parseXml(parts.rels), 'Relationship')) { rels.set(attr(r, 'Id') || '', attr(r, 'Target') || ''); } }

  const blocks: Block[] = [], notes: string[] = [], images: { ref: string, target: string }[] = [];
  const found = { known: new Set<string>(), unknown: new Set<string>() };
  let n = 0, html: string[] = [], list: string[] = [], toc = false, tables = 0, skippedImages = 0;
  const id = (p: string) => `w${p}${++n}`;
  const flushList = () => { if (list.length) { html.push(`<ul>${list.map(l => `<li>${l}</li>`).join('')}</ul>`); list = []; } };
  const flush = () => { flushList(); if (html.length) { blocks.push({ id: id('t'), type: 'text', html: html.join('') } as Block); html = []; } };

  /** A paragraph's content as HTML (bold, italic, underline, line breaks), its plain text, its pictures, a page break. */
  const runs = (p: Node) => {
    let out = '', plain = '', page = false;
    const pics: string[] = [];
    const walk = (node: Node) => {
      for (const k of node.kids) {
        if (k.name === 'w:r') {
          const rp = kid(k, 'w:rPr');
          const on = (t: string) => { const x = kid(rp, t); return !!x && !/w:val="(0|false|none)"/.test(x.attrs); };
          let t = '';
          for (const c of k.kids) {
            if (c.name === 'w:t') { t += c.kids.map(x => x.text || '').join(''); }
            else if (c.name === 'w:tab') { t += ' '; }
            else if (c.name === 'w:br') { if (/w:type="page"/.test(c.attrs)) { page = true; } else { t += '\n'; } }
            else if (c.name === 'w:drawing' || c.name === 'w:pict') {
              const blip = find(c, 'a:blip')[0] || find(c, 'v:imagedata')[0];
              const ref = attr(blip, 'r:embed') || attr(blip, 'r:id');
              if (ref) { pics.push(ref); }
            }
          }
          plain += t;
          let h = esc(t).replace(/\n/g, '<br>');
          if (h.trim()) {
            if (on('w:b')) { h = `<strong>${h}</strong>`; }
            if (on('w:i')) { h = `<em>${h}</em>`; }
            if (on('w:u')) { h = `<u>${h}</u>`; }
          }
          out += h;
        } else if (['w:hyperlink', 'w:smartTag', 'w:ins', 'w:fldSimple', 'w:sdt', 'w:sdtContent'].includes(k.name)) { walk(k); }
      }
    };
    walk(p);
    // a placeholder split across differently formatted runs would be broken: such paragraphs go in as plain text
    if (plain.includes('{{')) { out = esc(plain).replace(/\n/g, '<br>'); }
    return { html: mapPlaceholders(out, found, known), plain: mapPlaceholders(plain, found, known), pics, page };
  };

  const styleOf = (p: Node) => { const s = attr(kid(kid(p, 'w:pPr'), 'w:pStyle'), 'w:val') || ''; return styles.get(s) || s.toLowerCase(); };
  const cellText = (tc: Node) => kids(tc, 'w:p').map(p => runs(p).plain.trim()).filter(Boolean).join(' ');

  const para = (p: Node) => {
    const style = styleOf(p);
    const r = runs(p);
    if (/^toc ?\d|^table of contents|^toc heading/.test(style)) {
      if (!toc) { flush(); blocks.push({ id: id('c'), type: 'toc', title: 'Contents', depth: 2 } as Block); toc = true; }
      return;
    }
    const hm = /^(?:heading|titre|überschrift|kop)\s*(\d)$/.exec(style) || (style === 'title' ? [null, '1'] : null);
    if (hm && r.plain.trim()) {
      flush();
      blocks.push({ id: id('h'), type: 'heading', text: r.plain.trim().slice(0, 300), level: Math.min(3, Math.max(1, Number(hm[1]))) as 1 | 2 | 3,
                    numbered: style !== 'title' && !/^\d+(\.\d+)*\s/.test(r.plain.trim()) } as Block);
    } else if (kid(kid(p, 'w:pPr'), 'w:numPr') || /list/.test(style)) {
      if (r.html.trim()) { list.push(r.html); }
    } else if (r.html.trim()) {
      flushList();
      html.push(`<p>${r.html}</p>`);
    }
    for (const ref of r.pics) {
      const target = rels.get(ref);
      if (!target || !/\.(png|jpe?g)$/i.test(target)) { skippedImages++; continue; }
      flush();
      images.push({ ref, target: target.replace(/^\.?\//, '') });
      blocks.push({ id: id('i'), type: 'image', src: `docx:${ref}`, heightMm: 45, align: 'center' } as any);
    }
    if (r.page) { flush(); blocks.push({ id: id('p'), type: 'page-break' } as Block); }
  };

  const table = (tbl: Node) => {
    const rows = kids(tbl, 'w:tr').map(tr => kids(tr, 'w:tc').map(cellText));
    if (!rows.length) { return; }
    // labels beside placeholders (2 or 4 cells a row): a details table
    const pairs = rows.every(r => r.length === 2 || r.length === 4)
      && rows.flatMap(r => r.filter((_c, i) => i % 2 === 1)).filter(c => c).every(c => /^\{\{[^{}]+\}\}$/.test(c.trim()));
    if (pairs && rows.some(r => r.some(c => c.includes('{{')))) {
      flush();
      const list2 = rows.flatMap(r => (r.length === 4 ? [[r[0], r[1]], [r[2], r[3]]] : [[r[0], r[1]]])).filter(([, v]) => /^\{\{[^{}]+\}\}$/.test(v.trim()));
      blocks.push({ id: id('f'), type: 'fields', columns: rows.some(r => r.length === 4) ? 2 : 1,
                    rows: list2.map(([label, v]) => ({ label: label.slice(0, 120), field: v.trim().slice(2, -2) })) } as Block);
      return;
    }
    tables++;
    flushList();
    const head = rows[0], rest = rows.slice(1);
    html.push(`<table><thead><tr>${head.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rest.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
  };

  const walk = (node: Node) => {
    for (const k of node.kids) {
      if (k.name === 'w:p') { para(k); }
      else if (k.name === 'w:tbl') { table(k); }
      else if (k.name === 'w:sdt') {
        const gallery = find(k, 'w:docPartGallery')[0];
        if (gallery && /table of contents/i.test(attr(gallery, 'w:val') || '')) {
          if (!toc) { flush(); blocks.push({ id: id('c'), type: 'toc', title: 'Contents', depth: 2 } as Block); toc = true; }
        } else { walk(kid(k, 'w:sdtContent') || k); }
      }
    }
  };
  walk(body);
  flush();

  if (tables) { notes.push(`${tables} table${tables === 1 ? '' : 's'} came in as fixed tables inside texts. Where one lists findings, team or other data, use a ready-made section or a Table block instead, so it fills in by itself.`); }
  if (skippedImages) { notes.push(`${skippedImages} picture${skippedImages === 1 ? ' was' : 's were'} left out (not PNG or JPEG).`); }
  if (found.unknown.size) { notes.push(`Placeholders the reports don't know: ${[...found.unknown].slice(0, 8).map(k => `{{${k}}}`).join(', ')}. The checks show where they are.`); }
  notes.push('The Word header, footer and cover aren\'t brought in: the template uses your organisation\'s brand (Brand tab).');
  if (!found.known.size) { notes.push('No placeholders were found: if this was a finished report, the checks suggest placeholders where its text matches your inspection\'s details.'); }
  return { blocks, images, notes, placeholders: { known: [...found.known], unknown: [...found.unknown] } };
}
