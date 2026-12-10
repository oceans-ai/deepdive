/**
 * Report import (2026-12-02): what an old inspection report says, from its pages as the documents service read them
 * (services/documents reader/report.py). Pure: no store, no calls; api/report-imports.ts runs it.
 *
 *   thickness readings   from the report's tables by rules (a CML or location column and one or more reading columns,
 *                        continued over pages); the language model only when no table is recognised
 *   the report's details its date and number from the running headers by rules; the rest by the language model
 *   findings             by the language model, a few pages at a time, each with the page it is on and the photograph
 *                        on that page it shows
 *
 * Nothing the model says is kept unless the page says it too: a reading's value must be on its page, a finding's words
 * mostly so. Every item keeps its page, so the reviewer sees it beside the page's picture before anything is saved.
 */

export interface ReportPage { page: number | null; text: string; tables: { rows: string[][], doubtful?: number[][] }[]; image?: string | null;
                              photos: { file: string, box: number[] }[];
                              /** the text layer's words, [x0, y0, x1, y1, text] as fractions of the page (none on an OCR page) */
                              words?: any[]; }
export interface ReportRead { pages: number | null; title: string | null; running: string[]; pageItems: ReportPage[]; format: string; }

export interface Reading { cml: string; component: string; nominal: number | null; tmin: number | null; readings: number[];
                           page: number | null; from: 'table' | 'model'; }
export interface Finding { page: number | null; title: string; description: string; location: string; className: string;
                           level: number | null; severityText: string; action: string; photo: number | null; }
export interface Details { date: string | null; reportNumber: string | null; asset: string | null; assetTag: string | null;
                           company: string | null; inspector: string | null; method: string | null; summary: string | null; }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const clip = (v: any, n: number) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '';
const iso = (y: number, m: number, d: number) => {
  if (y < 1950 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) { return null; }
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 ? t.toISOString().slice(0, 10) : null;
};

/** The dates written in a line, as YYYY-MM-DD: 2019-03-14, 14 March 2019, March 14, 2019, 14/03/2019 or 14.03.2019 (day first). */
export function datesIn(t: string): string[] {
  const out: string[] = [];
  const s = String(t || '');
  for (const m of s.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) { out.push(iso(+m[1], +m[2], +m[3]) || ''); }
  for (const m of s.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/g)) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mo >= 0) { out.push(iso(+m[3], mo + 1, +m[1]) || ''); }
  }
  for (const m of s.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/g)) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    if (mo >= 0) { out.push(iso(+m[3], mo + 1, +m[2]) || ''); }
  }
  for (const m of s.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g)) { out.push(iso(+m[3], +m[2], +m[1]) || ''); }
  for (const m of s.matchAll(/\b(\d{1,2})-([A-Za-z]{3,9})-(\d{2}|\d{4})\b/g)) {      // 18-Dec-2020, 18-Dec-20
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()), y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (mo >= 0) { out.push(iso(y, mo + 1, +m[1]) || ''); }
  }
  return out.filter(Boolean);
}

/** The report's details by rules: its date (the running header's, else the first pages'), its number. */
export function detailsByRules(r: ReportRead): Details {
  const first = r.pageItems.slice(0, 2).map(p => p.text).join('\n');
  const date = datesIn(r.running.join('\n'))[0] || datesIn(first)[0] || null;
  const no = (r.running.join('\n') + '\n' + first).match(/\b(?:report|doc(?:ument)?)\s*(?:no\.?|number|#|ref\.?)?\s*[:#]?\s*([A-Z0-9][A-Z0-9_./-]{3,40}\d)\b/i);
  return { date, reportNumber: no ? no[1] : null, asset: null, assetTag: null, company: null, inspector: null, method: null, summary: null };
}

// ----------------------------------------------------------------------------------------------- thickness tables

const NUM = /^[<>~≈]?\s*(-?\d{1,3}(?:[.,]\d{1,3})?)\s*(mm|in|")?$/i;
export const numberOf = (c: string): number | null => {
  const m = String(c || '').trim().match(NUM);
  return m ? Number(m[1].replace(',', '.')) : null;
};

type Role = 'cml' | 'component' | 'nominal' | 'tmin' | 'reading' | null;
/** What a column holds, from its heading. */
export function roleOf(h: string): Role {
  const t = String(h || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) { return null; }
  // a heading wrapped mid-word in a narrow column ("Readin g 1"): read again without its spaces
  const r = roleOfText(t);
  return r || (t.includes(' ') ? roleOfText(t.replace(/ /g, '')) : null);
}
function roleOfText(t: string): Role {
  if (/t ?min\b|t-min|minimum (allowed|required|acceptable)|retire|required thickness|\btr\b|t ?req/.test(t)) { return 'tmin'; }
  if (/nominal|original|design|t ?nom|as[- ]built|new thickness/.test(t)) { return 'nominal'; }
  if (/measured|reading|actual|t ?meas|t ?act|recorded|min(imum)? (measured|reading)|thickness|wall|^\d{1,2} ?(o'?clock|h)$|^(n|e|s|w|top|bottom|left|right|a|b|c|d)$|^(pos(ition)?|point|reading) ?\d$|^\d{1,3}°$/.test(t)) { return 'reading'; }
  if (/\b(cml|tml|tp|test point|monitoring point|point (no|id)|ref)\b|^(no\.?|id|#)$|^point$/.test(t)) { return 'cml'; }
  if (/location|description|component|position|area|item|part|zone/.test(t)) { return 'component'; }
  return null;
}

const inches = (h: string) => /\b(in|inch|inches)\b|"|\(in\)/i.test(h) && !/\bmm\b/i.test(h);

interface Layout { roles: Role[]; inch: boolean[]; width: number; header: string[]; }

function layoutOf(header: string[]): Layout | null {
  const roles = header.map(roleOf);
  const reads = roles.filter(r => r === 'reading').length;
  if (!reads || !(roles.includes('cml') || roles.includes('component'))) { return null; }
  return { roles, inch: header.map(inches), width: header.length, header: header.map(h => String(h || '').trim().toLowerCase()) };
}

/** Thickness readings from the report's tables, by rules: a header naming a CML (or location) column and at least one
 *  reading column; a table on the next pages with as many columns and no header of its own continues it. */
export function readingsFromTables(r: ReportRead): Reading[] {
  const out: Reading[] = [];
  let last: Layout | null = null;
  for (const p of r.pageItems) {
    for (const t of p.tables) {
      const rows = t.rows || [];
      if (!rows.length) { continue; }
      let lay = layoutOf(rows[0]), body = rows.slice(1);
      if (!lay && last && rows[0].length === last.width) { lay = last; body = rows; }      // continued from an earlier page
      if (!lay) { last = null; continue; }
      last = lay;
      for (const row of body) {
        const idAt = lay.roles.indexOf('cml') >= 0 ? lay.roles.indexOf('cml') : lay.roles.indexOf('component');
        if (layoutOf(row) || String(row[idAt] || '').trim().toLowerCase() === lay.header[idAt]) { continue; }      // the header repeated
        const get = (role: Role) => row.filter((_, i) => lay!.roles[i] === role);
        const val = (role: Role) => {
          const i = lay!.roles.indexOf(role);
          const n = i >= 0 ? numberOf(row[i]) : null;
          return n === null ? null : Math.round((lay!.inch[i] ? n * 25.4 : n) * 1000) / 1000;
        };
        const readings = row.map((c, i) => lay!.roles[i] === 'reading' ? (numberOf(c) === null ? null : (lay!.inch[i] ? numberOf(c)! * 25.4 : numberOf(c)!)) : null)
          .filter((n): n is number => n !== null && n > 0).map(n => Math.round(n * 1000) / 1000);
        const id = clip(get('cml')[0] || '', 120), where = clip(get('component')[0] || '', 120);
        if (!readings.length || !(id || where)) { continue; }
        out.push({ cml: id || where, component: id ? where : '', nominal: val('nominal'), tmin: val('tmin'), readings, page: p.page, from: 'table' });
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ findings by rules

const DEFECT = /corro|rust|crack|pitting|\bpits?\b|deform|\bdents?\b|dented|buckl|damag|missing|broken|loose|leak|\bwear|worn|erosion|breakdown|discolou?r|blister|spall|fouling|marine growth|scour|delamin|fail|defect|anomal|degrad|bulg|thinn|wall loss|burn|hot ?spot|overheat|exposed|misalign|fractur|debris|depleti|staining|flak|peel/i;
const NONE = /\b(none|nil|no)\b[^.]{0,30}\b(noted|observed|found|seen|recorded|evident)\b|\bnot (noted|observed|found|seen)\b|good condition|satisfactory condition|no (visible )?(defects?|anomal\w*|damage)/i;
/** Words that record a defect, not its absence ("Corrosion noted", not "Pitting: none noted"), nor a cross-reference. */
export const isDefect = (t: string) => DEFECT.test(t || '') && !NONE.test(t || '') && !/^\s*see\b/i.test(t || '');

const stems = (name: string) => (String(name).toLowerCase().match(/[a-zà-ÿ]{4,}/g) || []).filter(w => !['with', 'from', 'item', 'other'].includes(w)).map(w => w.slice(0, 6));
/** The class whose name's words the text uses, the earliest in the text when several do (or none). */
export function classFor<C extends { name: string }>(text: string, classes: C[]): C | null {
  const t = String(text || '').toLowerCase();
  let best: C | null = null, at = Infinity;
  for (const c of classes) {
    for (const w of stems(c.name)) {
      const i = t.indexOf(w);
      if (i >= 0 && i < at) { best = c; at = i; }
    }
  }
  return best;
}

const PHOTO = /^(?:photo(?:graph)?|sketch|figure|fig\.?|image|picture|plate)\s*(?:no\.?|nr\.?|#)?\s*(\d{1,4})\s*[:.\-–]?\s*(.*)$/i;
const defectWord = (t: string) => { const m = String(t).match(DEFECT); return m ? m[0].charAt(0).toUpperCase() + m[0].slice(1).toLowerCase() : 'Finding'; };

/** A page's photo log captions ("Photo No.4 | …"), in the order the log numbers them; their count matches the page's
 *  photographs when each caption is its photograph's. */
export function photoCaptions(p: ReportPage): { n: number, text: string }[] {
  const caps: { n: number, text: string }[] = [];
  for (const t of p.tables) {
    for (const row of t.rows || []) {
      row.forEach((cell, i) => {
        const m = String(cell || '').trim().match(PHOTO);
        if (m) { caps.push({ n: Number(m[1]), text: (m[2] || String(row[i + 1] || '')).trim() }); }
      });
    }
  }
  // a caption in the text, with the lines it wraps onto (until its sentence ends, the next caption, a heading or a table)
  const lines = p.text.split('\n').map(l => l.trim());
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(PHOTO);
    if (!m || !m[2] || caps.some(c => c.n === Number(m[1]))) { continue; }
    let text = m[2].trim();
    for (let j = i + 1; j < lines.length && lines[j] && !/[.!?:]$/.test(text) && text.length < 400; j++) {
      if (PHOTO.test(lines[j]) || /^\[table/.test(lines[j]) || /^\d{1,2}(\.\d{1,2})*\.?\s+[A-Z]/.test(lines[j]) || /^[A-Z][A-Za-z /&()-]{2,40}:/.test(lines[j])) { break; }
      text += ' ' + lines[j];
    }
    caps.push({ n: Number(m[1]), text });
  }
  return caps;
}

/** Each photograph's caption (by its place on the page), or [] when the captions can't be matched to them. */
export function captionsByPhoto(p: ReportPage): string[] {
  const caps = photoCaptions(p);
  return caps.length === p.photos.length ? caps.map(c => c.text) : [];
}

/** The text inside a box drawn on a page ([x0, y0, x1, y1] fractions): its words whose middle is inside, line by line. */
export function textInBox(p: ReportPage, box: number[]): string {
  const [x0, y0, x1, y1] = box;
  const inside = (p.words || []).filter((w: any[]) => { const cx = (w[0] + w[2]) / 2, cy = (w[1] + w[3]) / 2; return cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1; })
    .sort((a: any[], b: any[]) => a[1] - b[1] || a[0] - b[0]);
  const lines: any[][] = [];
  for (const w of inside) {
    const l = lines.find(x => Math.abs(x[0][1] - w[1]) < (w[3] - w[1]) * 0.6);
    if (l) { l.push(w); } else { lines.push([w]); }
  }
  return lines.map(l => l.sort((a, b) => a[0] - b[0]).map(w => w[4]).join(' ')).join('\n').slice(0, 1000);
}

/** The text written just under a photograph on its page (its caption when the report has no numbered photo log): the
 *  text layer's lines starting close under it and overlapping it sideways, each line across its column (up to the
 *  photographs beside it, so side-by-side captions stay apart), continued while the next line follows on (a paragraph
 *  break or a gap ends it), at most 3 lines. */
export function textUnder(p: ReportPage, i: number): string {
  const ph = p.photos[i];
  if (!ph || !(p.words || []).length) { return ''; }
  const [x0, y0, x1, y1] = ph.box;
  // its column: between the photographs left and right of it on the same row
  const row = p.photos.filter((o, k) => k !== i && o.box[1] < y1 && o.box[3] > y0);
  const left = Math.max(0, ...row.filter(o => o.box[2] <= x0 + 0.01).map(o => o.box[2]));
  const right = Math.min(1, ...row.filter(o => o.box[0] >= x1 - 0.01).map(o => o.box[0]));
  // the next photograph below in its column ends it
  const below = p.photos.filter((o, k) => k !== i && o.box[1] >= y1 - 0.005 && o.box[0] < x1 && o.box[2] > x0).map(o => o.box[1]);
  const end = Math.min(y1 + 0.1, ...below);
  const ws = (p.words || []).filter((w: any[]) => { const cx = (w[0] + w[2]) / 2, cy = (w[1] + w[3]) / 2; return cx > left && cx < right && cy > y1 && cy < end; })
    .sort((a: any[], b: any[]) => a[1] - b[1] || a[0] - b[0]);
  const lines: any[][] = [];
  for (const w of ws) {
    const l = lines.find(x => Math.abs(x[0][1] - w[1]) < (w[3] - w[1]) * 0.6);
    if (l) { l.push(w); } else { lines.push([w]); }
  }
  const out: string[] = [];
  let last = y1;
  for (const l of lines) {
    const top = Math.min(...l.map(w => w[1])), h = Math.max(...l.map(w => w[3] - w[1]));
    // the first line close under the photograph (a caption left-aligned under a centred picture too); then only lines
    // that follow on
    if (!out.length && top - last > Math.max(h * 2.5, 0.03)) { break; }
    if (out.length && top - last > h * 0.6) { break; }
    out.push(l.sort((a, b) => a[0] - b[0]).map(w => w[4]).join(' '));
    last = Math.max(...l.map(w => w[3]));
    if (out.length >= 3) { break; }
  }
  return out.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

/** Each photograph's caption: the photo log's (when it matches the photographs), else the text just under it, else ''. */
export function photoTexts(p: ReportPage): string[] {
  const log = captionsByPhoto(p);
  return p.photos.map((_, i) => (log[i] || textUnder(p, i) || '').trim());
}

/** What a report says besides its findings: its recommendations, conclusions and notes, each with its page. */
export interface Remark { page: number | null; kind: 'recommendation' | 'conclusion' | 'note'; text: string; from: 'rules' | 'model'; }
export const REMARK_KINDS = ['recommendation', 'conclusion', 'note'] as const;

const REMARK_HEAD = /^((?:\d{1,2}(?:\.\d{1,2})*\.?|[A-Z]\.|[IVX]{1,4}\.)\s*)?((?:general\s+)?(?:recommendations?|recommended actions?|conclusions?|summary|remarks|comments|notes|observations?)(?:\s+(?:and|&)\s+(?:recommendations?|conclusions?|remarks|comments|observations?|notes))?)\s*([:.\-–])?\s*(.*)$/i;
/** A heading on its own line ("6. Recommendations"), or one with its text after a colon ("Remarks: ..."); not a sentence
 *  that starts with the word ("Comments were received ..."). */
const remarkHead = (l: string) => { const m = l.length <= 400 ? l.match(REMARK_HEAD) : null; return m && (!m[4] ? l.length <= 80 : /[:\-–]/.test(m[3] || '')) ? m : null; };
const BULLET = /^\s*(?:[-•*▪●◦–·]|\(?\d{1,2}[.)]|\(?[a-hA-H][.)]|\(?[ivx]{1,4}\))\s+/;
const ADVISES = /\brecommend|\bshould\b|\bshall\b|\bmust\b|\bto be\b|\brequire|\brepair|\breplace|\bmonitor|\bre-?inspect|\bre-?coat|\bclean|\bconsider|\b(?:measure|check|inspect|verify|tighten|paint|schedule|carry out|perform|undertake|install|remove|assess|repeat|add|continue|extend|reduce|increase|keep|review|update|investigate|survey)\b/i;
const kindOfHead = (h: string, item: string): Remark['kind'] => {
  const r = /recommend/i.test(h), c = /conclu|summary/i.test(h);
  if (r && !c) { return 'recommendation'; }
  if (c && !r) { return 'conclusion'; }
  if (r && c) { return ADVISES.test(item) ? 'recommendation' : 'conclusion'; }
  return ADVISES.test(item) ? 'recommendation' : 'note';
};

/**
 * The report's recommendations, conclusions and notes by rules: under a heading such as "6. Recommendations",
 * "Conclusions and recommendations", "Remarks" or "General notes:", up to the next section (the next number when the
 * heading has one, a heading in capitals, a table, a photograph, a signature block), over a page break if need be.
 * Bulleted or numbered lines are one item each; else the section is one item.
 */
export function remarksByRules(r: ReportRead): Remark[] {
  const out: Remark[] = [];
  const pages = r.pageItems.map(p => ({ page: p.page, lines: p.text.split('\n').map(l => l.trim()).filter(Boolean) }));
  const STOP = /^(\[table|\s*(?:photo(?:graph)?|figure|fig\.?|sketch|plate)\s*(?:no\.?|nr\.?|#)?\s*\d)|^(prepared|inspected|checked|reviewed|approved|verified)\s+by\b|^signature|^(appendix|annex|attachment)\b/i;
  // a table of contents names the sections without being them
  const contents = (ls: string[]) => ls.some(l => /^(table of )?contents$/i.test(l)) && ls.filter(l => /^\d{1,2}(\.\d{1,2})*\.?\s+\S/.test(l) && !/[.;]$/.test(l)).length >= 3;
  for (let pi = 0; pi < pages.length; pi++) {
    const lines = pages[pi].lines;
    if (contents(lines)) { continue; }
    for (let li = 0; li < lines.length; li++) {
      const m = remarkHead(lines[li]);
      if (!m) { continue; }
      const head = m[2], num = m[1] ? Number(String(m[1]).match(/^\d+/)?.[0]) : NaN;
      const endsAt = (l: string) => {
        if (STOP.test(l) || remarkHead(l)) { return true; }
        if (Number.isFinite(num)) { const n = l.match(/^(\d{1,2})(?:\.\d{1,2})*\.?\s+[A-Z]/); if (n && Number(n[1]) > num && !/[.;]$/.test(l)) { return true; } }
        return l.length >= 4 && l.length <= 60 && /[A-Z]{3}/.test(l) && l === l.toUpperCase();
      };
      const body: { page: number | null, text: string }[] = m[4] ? [{ page: pages[pi].page, text: m[4] }] : [];
      let pj = pi, lj = li + 1, ended = false;
      while (!ended && pj < pages.length && pj <= pi + 2 && body.length < 60) {
        const ls = pages[pj].lines;
        for (; lj < ls.length && body.length < 60; lj++) {
          if (endsAt(ls[lj])) { ended = true; break; }
          body.push({ page: pages[pj].page, text: ls[lj] });
        }
        if (!ended) { pj++; lj = 0; }
      }
      // items: one per bullet, else the section as one
      const items: { page: number | null, text: string }[] = [];
      const bulleted = body.some(b => BULLET.test(b.text));
      for (const b of body) {
        if (!items.length || (bulleted && BULLET.test(b.text))) { items.push({ page: b.page, text: b.text.replace(BULLET, '') }); }
        else { items[items.length - 1].text += ' ' + b.text; }
      }
      for (const it of items) {
        const t = it.text.replace(/\s+/g, ' ').trim().slice(0, 2000);
        if (t.length < 3 || /^(n\/?a|nil|none|-)$/i.test(t)) { continue; }
        if (!out.some(o => o.text === t)) { out.push({ page: it.page, kind: kindOfHead(head, t), text: t, from: 'rules' }); }
      }
      if (ended && pj === pi) { li = lj - 1; } else if (pj > pi) { li = lines.length; }
    }
  }
  return out.slice(0, 200);
}

/** Pages with a line that starts like a recommendations, conclusions or remarks section (not a finding's "Recommended
 *  action: ..."): the ones the model is asked about when rules found none there. */
export const speaksOfRemarks = (p: ReportPage) => /^\s*(?:\d{1,2}(?:\.\d{1,2})*\.?\s*)?(?:general\s+)?(?:recommendations|conclusions?|remarks|comments|notes|summary)\b/im.test(p.text);

export function remarksPrompt(pages: ReportPage[]) {
  return {
    system: 'You read old industrial inspection reports and answer only with JSON.',
    user: `${pages.map(p => pageText(p)).join('\n\n')}

List the report's recommendations, conclusions and general notes or remarks on these pages (not the findings themselves,
not the method, not headers): the page, the kind ("recommendation", "conclusion" or "note") and the text in the report's
own words.

Answer with one JSON object and nothing else:
{"remarks": [{"page": 7, "kind": "recommendation", "text": ""}]}
If there are none, answer {"remarks": []}.`,
  };
}

/** The model's remarks, checked: on one of the pages, in its words. */
export function remarksFrom(said: any, pages: ReportPage[]): Remark[] {
  const list: any[] = Array.isArray(said?.remarks) ? said.remarks : [];
  const out: Remark[] = [];
  for (const x of list.slice(0, 100)) {
    const pg = pages.find(p => (p.page ?? 1) === Number(x?.page)) || (pages.length === 1 ? pages[0] : null);
    const t = clip(x?.text, 2000);
    if (!pg || t.length < 3 || !onPage(t, pageText(pg, 1e6), 0.7)) { continue; }
    const kind = (REMARK_KINDS as readonly string[]).includes(x?.kind) ? x.kind : 'note';
    if (!out.some(o => o.text === t)) { out.push({ page: pg.page, kind, text: t, from: 'model' }); }
  }
  return out;
}

/**
 * Findings by rules, for the two shapes most inspection reports have:
 *   a photo log   "Photo No.4 | Side shell plating, port side: corrosion noted": each caption that records a defect, on
 *                 its photograph (the page's photographs in the order the log numbers them);
 *   a condition   "Deformation:" then "Noted on the lower ladder": each heading whose text records a defect, on its page
 *   summary       ("Pitting: None noted" is none).
 */
export function findingsByRules(r: ReportRead, classes: { name: string, levels: { level: number, label: string }[] }[]): Finding[] {
  const out: Finding[] = [];
  for (const p of r.pageItems) {
    const caps = photoCaptions(p);
    const placed = caps.length === p.photos.length;
    caps.forEach((c, i) => {
      if (!c.text || !isDefect(c.text)) { return; }
      const cls = classFor(c.text, classes);
      out.push({ page: p.page, title: `${cls?.name || defectWord(c.text)} (photo ${c.n})`, description: c.text.slice(0, 1000), location: '',
                 className: cls?.name || '', level: null, severityText: '', action: '', photo: placed ? i + 1 : null });
    });
    // condition headings in the page's text
    const lines = p.text.split('\n').map(l => l.trim());
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^([A-Z][A-Za-z /&()-]{2,40}):\s*(.*)$/);
      if (!m || !(DEFECT.test(m[1]) || classFor(m[1], classes))) { continue; }
      // its text: the rest of the line, else the lines under it, up to the next heading or table
      const head = (l: string) => /^[A-Z][A-Za-z /&()-]{2,40}:/.test(l) || /^\[table/.test(l);
      const parts = m[2] ? [m[2]] : [];
      for (let j = i + 1; j < lines.length && lines[j] && !head(lines[j]) && parts.join(' ').length < 400; j++) { parts.push(lines[j]); }
      const value = parts.join(' ').trim();
      if (!value || NONE.test(value) || /^\s*see\b/i.test(value) || /^(n\/?a|-|nil)$/i.test(value)) { continue; }
      const cls = classFor(m[1], classes) || classFor(value, classes);
      out.push({ page: p.page, title: m[1], description: `${m[1]}: ${value}`.slice(0, 1000), location: '', className: cls?.name || '',
                 level: null, severityText: '', action: '', photo: null });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------ the language model

/** The pages in groups that fit one question (about maxChars of text each). */
export function chunks(r: ReportRead, maxChars = 6000): ReportPage[][] {
  const out: ReportPage[][] = [];
  let cur: ReportPage[] = [], n = 0;
  for (const p of r.pageItems) {
    const size = pageText(p).length;
    if (cur.length && n + size > maxChars) { out.push(cur); cur = []; n = 0; }
    cur.push(p); n += size;
  }
  if (cur.length) { out.push(cur); }
  return out;
}

/** A page as the model reads it: its text with its tables written in, and how many photographs it has. */
export function pageText(p: ReportPage, max = 8000): string {
  let t = p.text;
  p.tables.forEach((tb, i) => { t = t.replace(`[table ${i + 1}]`, '\n' + tb.rows.map(r => r.join(' | ')).join('\n') + '\n'); });
  const head = `=== Page ${p.page ?? 1}${p.photos.length ? ` (photographs on this page: ${p.photos.length})` : ''} ===`;
  return `${head}\n${t}`.slice(0, max);
}

export function detailsPrompt(r: ReportRead, chars = 5000) {
  return {
    system: 'You read old industrial inspection reports and answer only with JSON.',
    user: `Here are the running headers and the first pages of an inspection report.

Headers and footers:
${r.running.slice(0, 12).join('\n') || '(none)'}

${r.pageItems.slice(0, 2).map(p => pageText(p, Math.floor(chars / 2))).join('\n\n')}

Answer with one JSON object and nothing else:
{"date": "YYYY-MM-DD (the date the inspection was done, else the report's date)", "reportNumber": "", "asset": "the asset's name",
 "assetTag": "its tag or number", "company": "who did the inspection", "inspector": "", "method": "the inspection method",
 "summary": "the report's conclusion in one or two sentences"}
Use "" for anything the report does not say. Do not guess.`,
  };
}

export function findingsPrompt(pages: ReportPage[], classes: { name: string, levels: { level: number, label: string }[] }[], hint = '') {
  const levels = classes[0]?.levels || [];
  return {
    system: 'You read old industrial inspection reports and list the defects and findings they record. You answer only with JSON.',
    user: `${pages.map(p => pageText(p)).join('\n\n')}

List every defect, anomaly or finding these pages record (not general text, not the method, not "no defects found").${hint ? `
The reviewer asks you to look for this in particular: ${clip(hint, 300)}` : ''}
For each: the page it is on; a short title; the description in the report's own words; where on the asset; the class
that fits best from this list (or "" if none fits): ${classes.map(c => JSON.stringify(c.name)).join(', ') || '(none)'};
the report's severity in its own words${levels.length ? ` and the level that fits best from: ${levels.map(l => `${l.level} = ${l.label}`).join('; ')}` : ''};
the recommended action; and, when the page has photographs, which one shows it (1 for the first on the page).

Answer with one JSON object and nothing else:
{"findings": [{"page": 3, "title": "", "description": "", "location": "", "class": "", "severityText": "", "level": null, "action": "", "photo": null}]}
If these pages record no findings, answer {"findings": []}.`,
  };
}

export function readingsPrompt(pages: ReportPage[]) {
  return {
    system: 'You read old ultrasonic thickness (UT) survey reports and answer only with JSON.',
    user: `${pages.map(p => pageText(p)).join('\n\n')}

List every thickness reading on these pages: the page; the measurement point (CML or TML number, else its location);
its location or component; the nominal and minimum allowed thickness when given; and the measured value(s), all in mm.

Answer with one JSON object and nothing else:
{"readings": [{"page": 2, "cml": "", "location": "", "nominal": null, "tmin": null, "readings": [0.0]}]}
If there are none, answer {"readings": []}.`,
  };
}

const words = (t: string) => String(t || '').toLowerCase().match(/[a-z0-9à-ÿ]{4,}/g) || [];

/** The same finding in other words: most of one's longer words are in the other's (either way). */
export function sameFinding(a: string, b: string, share = 0.7): boolean {
  const x = words(a), y = words(b);
  if (!x.length || !y.length) { return false; }
  const sx = new Set(x), sy = new Set(y);
  return x.filter(w => sy.has(w)).length / x.length >= share || y.filter(w => sx.has(w)).length / y.length >= share;
}

/** Most of what the model wrote (its longer words) is on the page. */
export function onPage(said: string, page: string, share = 0.6): boolean {
  const w = words(said);
  if (!w.length) { return false; }
  const have = new Set(words(page));
  return w.filter(x => have.has(x)).length / w.length >= share;
}

const valueOnPage = (n: number, page: string) => {
  const s = page.replace(/,(\d)/g, '.$1');
  return [String(n), n.toFixed(1), n.toFixed(2), n.toFixed(3)].some(v => new RegExp(`(^|[^\\d.])${v.replace('.', '\\.')}($|[^\\d])`).test(s));
};

/** The model's details, checked: a date it gives must be a date; empty strings are none. */
export function detailsFrom(said: any, rules: Details, text?: string): Details {
  const s = said && typeof said === 'object' ? said : {};
  // what the model names must be written in the pages it read (a small model fills fields with whatever is near);
  // its summary can't be checked so is not kept (one said "no issues" of a report recording corrosion throughout)
  const seen = (v: string) => !text || String(text).toLowerCase().replace(/\s+/g, ' ').includes(v.toLowerCase());
  const d = clip(s.date, 10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(d) && iso(+d.slice(0, 4), +d.slice(5, 7), +d.slice(8, 10)) ? d : null;
  const v = (k: string, n = 160) => { const x = clip(s[k], n); return x && seen(x) ? x : null; };
  const reportNumber = rules.reportNumber || v('reportNumber', 60);
  const tag = v('assetTag', 60);
  return { date: rules.date || date, reportNumber, asset: v('asset'), assetTag: tag && tag !== reportNumber ? tag : null,
           company: v('company'), inspector: v('inspector', 120), method: v('method', 120), summary: text === undefined ? v('summary', 600) : null };
}

/** The model's findings on a group of pages, checked against the pages: on one of them, its words mostly the page's,
 *  its class one of the inspection's, its level one of the scale's, its photograph one the page has. */
export function findingsFrom(said: any, pages: ReportPage[], classes: { name: string, levels: { level: number, label: string }[] }[]): Finding[] {
  const list: any[] = Array.isArray(said?.findings) ? said.findings : [];
  const out: Finding[] = [];
  for (const f of list.slice(0, 200)) {
    const pg = pages.find(p => (p.page ?? 1) === Number(f?.page)) || (pages.length === 1 ? pages[0] : null);
    const description = clip(f?.description, 1000), title = clip(f?.title, 160);
    if (!pg || !(description || title)) { continue; }
    const text = pageText(pg, 1e6);
    if (!onPage(description || title, text) || !isDefect(`${title} ${description}`)) { continue; }
    // the model's class, unless the finding's own words name another of the classes and not its choice (a small model
    // called corrosion a crack)
    const chosen = classes.find(c => c.name.toLowerCase() === clip(f?.class, 160).toLowerCase());
    const named = classFor(`${title} ${description}`, classes);
    const saysIt = (c: { name: string }) => stems(c.name).some(w => `${title} ${description}`.toLowerCase().includes(w));
    const cls = named && (!chosen || !saysIt(chosen)) ? named : chosen;
    const scale = cls?.levels || classes[0]?.levels || [];
    const sev = clip(f?.severityText, 120);
    let level = Number.isInteger(Number(f?.level)) && f?.level !== null && scale.some(l => l.level === Number(f.level)) ? Number(f.level) : null;
    if (level === null && sev) { level = scale.find(l => sev.toLowerCase().includes(l.label.toLowerCase()))?.level ?? null; }
    // the photograph: its place on the page (1 for the first), or the report's own number for it ("Photo No.33"), as
    // the page numbers its photographs in order
    const said = Number(f?.photo);
    const numbered = [...text.matchAll(/photo(?:graph)?\s*(?:no\.?|nr\.?|#)?\s*(\d{1,4})/gi)].map(m => Number(m[1]));
    const own = numbered.length === pg.photos.length ? numbered.indexOf(said) : -1;
    const photo = !Number.isInteger(said) ? null : own >= 0 ? own + 1 : said >= 1 && said <= pg.photos.length ? said : null;
    const item: Finding = { page: pg.page, title: title || description.slice(0, 80), description, location: clip(f?.location, 200),
                            className: cls?.name || '', level, severityText: sev, action: clip(f?.action, 400), photo };
    if (!out.some(o => o.page === item.page && o.description === item.description && o.title === item.title)) { out.push(item); }
  }
  // a page with as many photographs as findings and none chosen: each its own, in order
  for (const pg of pages) {
    const here = out.filter(f => f.page === pg.page);
    if (pg.photos.length && here.length === pg.photos.length && here.every(f => f.photo === null)) { here.forEach((f, i) => { f.photo = i + 1; }); }
  }
  return out;
}

/** The model's readings, checked: each value written on its page. */
export function readingsFrom(said: any, pages: ReportPage[]): Reading[] {
  const list: any[] = Array.isArray(said?.readings) ? said.readings : [];
  const out: Reading[] = [];
  const n = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 1000) / 1000;
  for (const r of list.slice(0, 2000)) {
    const pg = pages.find(p => (p.page ?? 1) === Number(r?.page)) || (pages.length === 1 ? pages[0] : null);
    if (!pg) { continue; }
    const text = pageText(pg, 1e6);
    const readings = (Array.isArray(r?.readings) ? r.readings : [r?.readings]).map(n).filter((x: number | null): x is number => x !== null && x > 0 && valueOnPage(x, text));
    const cml = clip(r?.cml, 120) || clip(r?.location, 120);
    if (!readings.length || !cml) { continue; }
    const nominal = n(r?.nominal), tmin = n(r?.tmin);
    out.push({ cml, component: clip(r?.cml, 120) ? clip(r?.location, 120) : '', readings, page: pg.page, from: 'model',
               nominal: nominal !== null && valueOnPage(nominal, text) ? nominal : null, tmin: tmin !== null && valueOnPage(tmin, text) ? tmin : null });
  }
  return out;
}
