/**
 * A UT thickness table read from a spreadsheet (the Thickness tab's import; Community edition).
 *
 * Contractors' reports rarely start with the table: a cover sheet first, the header row after the report's details,
 * and the table often printed in two halves side by side (Point No. … | Point No. …). So:
 *   - the sheet: the first whose rows hold a header row (a CML column and at least one reading column);
 *   - the header row: the first such row in the sheet's first rows;
 *   - halves: when the header row has the CML column more than once, with the same headers after each, each half's
 *     cells become rows of their own (left half first).
 * Columns are then guessed from the headers (the person can change them before importing).
 */

export const GUESS: [string, RegExp][] = [
  ['cml', /^(cml|tml|cml ?(no|id|number)|location|point|tp|test ?point)\b/i], ['component', /(component|equipment|item|part|zone)/i],
  ['nominal', /(nominal|t ?nom|original|design)/i], ['tmin', /(t ?min|minimum required|required thickness|retirement)/i], ['note', /(note|comment|remark)/i],
];
export const READING = /(reading|thk|thickness|measured|^t\d+$|^[0-9]+$|^(n|e|s|w|top|bottom|left|right|fwd|forward|aft|port|stbd|starboard)$|^\d+ ?o'?clock$)/i;
const HEAD_ROWS = 60;

const text = (c: any) => String(c ?? '').trim();
const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();

/** The columns guessed from a header row: {cml, component, nominal, tmin, note} and the reading columns. */
export function guessColumns(headers: string[]): { map: Record<string, number | null>, readings: number[] } {
  const map: Record<string, number | null> = { cml: null, component: null, nominal: null, tmin: null, note: null };
  GUESS.forEach(([k, re]) => {
    // a PEC wall "% of nominal" is not the nominal
    const i = headers.findIndex((h, j) => re.test(h) && !Object.values(map).includes(j) && !(k === 'nominal' && PEC_PERCENT.test(h)));
    if (i >= 0) { map[k] = i; }
  });
  const readings = headers.map((h, i) => i).filter(i => !Object.values(map).includes(i) && READING.test(headers[i]));
  return { map, readings };
}

/** The table in a sheet's rows (as sheet_to_json with header: 1 gives them), or null when none is found. */
export function tableOf(all: any[][]): { headers: string[], rows: any[][], headerRow: number, halves: number } | null {
  const rows = all.map(r => Array.from(r || [], c => c));
  for (let n = 0; n < Math.min(rows.length, HEAD_ROWS); n++) {
    const headers = rows[n].map(text);
    const g = guessColumns(headers);
    // a reading column, or (a PEC file) a wall given as a share of the nominal
    if (g.map['cml'] === null || (!g.readings.length && !headers.some(h => PEC_PERCENT.test(h)))) { continue; }
    const cmlRe = GUESS[0][1];
    const starts = headers.map((h, i) => i).filter(i => cmlRe.test(headers[i]));
    let halves = [[0, headers.length]];
    if (starts.length > 1) {
      const spans = starts.map((s, k) => [s, k + 1 < starts.length ? starts[k + 1] : headers.length]);
      const names = (s: number[]) => headers.slice(s[0], s[1]).map(norm).filter(Boolean).join('|');
      if (spans.every(s => names(s) === names(spans[0]))) { halves = spans; }
    }
    const width = halves[0][1] - halves[0][0];
    const head = headers.slice(halves[0][0], halves[0][1]);
    const body: any[][] = [];
    for (const half of halves) {
      for (const r of rows.slice(n + 1)) {
        const cells = Array.from({ length: width }, (_, i) => r[half[0] + i]);
        if (cells.some(c => text(c))) { body.push(cells); }
      }
    }
    return { headers: head, rows: body, headerRow: n, halves: halves.length };
  }
  return null;
}

/** A number written in a cell (a comma as the decimal point too, "mm" after it), or null: "NB1", "N/a" and empty
 *  cells are not readings. */
export function numberOf(c: any): string | null {
  const s = text(c).replace(',', '.').replace(/\s*mm$/i, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? s : null;
}

/** What measured a file's readings (1.0.3: thickness readings carry their method). */
export type UtMethod = 'UT' | 'PAUT' | 'PEC';
// the more particular first: a PAUT report says "ultrasonic" too, a PEC one may name its UT follow-up
const METHOD_WORDS: [UtMethod, RegExp][] = [
  ['PEC', /\bpec\b|pulsed[ -]?eddy|eddy[ -]?current/i],
  ['PAUT', /\bpaut\b|phased[ -]?array|\bc[ -]?scan\b|corrosion[ -]?map(ping)?\b|\bpa[ -]?ut\b/i],
  ['UT', /\but\b|ultrasonic|thickness gauge|\bdmt?\b|\btml\b/i],
];
/** The method a piece of text names (a Method column's cell, a line of a cover sheet), or null. */
export function methodIn(s: any): UtMethod | null {
  const t = text(s);
  if (!t) { return null; }
  for (const [m, re] of METHOD_WORDS) { if (re.test(t)) { return m; } }
  return null;
}
const METHOD_COLUMN = /^(ndt ?)?(method|technique|inspection method|test method)$/i;
// a wall given as a share (not "% loss" or "% reduction", which UT and PAUT reports have too), or PEC's own set-up
export const PEC_PERCENT = /^(?!.*(loss|reduction|red\.|thinning)).*(wall ?%|wall ?\(?%|% ?(of )?(nominal|wall|ref)|\bwt ?%|percent wall|wall percent)/i;
const PEC_COLUMN = new RegExp(`${PEC_PERCENT.source}|footprint|insulation|lift ?-?off|cladding`, 'i');

/**
 * The method of an imported file's readings, and why (said beside the import's Method, which the person can change):
 *   1. a Method or Technique column: each row's own (column given), the most common as the file's;
 *   2. what the workbook says: its name, its sheets' names and every cell of every sheet (a cover sheet's "TECHNIQUE:
 *      PAUT corrosion mapping"), the most particular method named (PEC, then PAUT, then UT);
 *   3. what the table holds: a wall in % of the nominal, a footprint, insulation or lift-off: PEC;
 *   4. else UT.
 */
export function detectMethod(fileName: string, sheets: { name: string, rows: any[][] }[], headers: string[], rows: any[][]):
  { method: UtMethod, why: string, column: number | null } {
  const col = headers.findIndex(h => METHOD_COLUMN.test(text(h)));
  if (col >= 0) {
    const counts = new Map<UtMethod, number>();
    rows.forEach(r => { const m = methodIn(r[col]); if (m) { counts.set(m, (counts.get(m) || 0) + 1); } });
    if (counts.size) {
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const mixed = counts.size > 1 ? ` (${[...counts.entries()].map(([m, n]) => `${n} ${m}`).join(', ')}: each row its own)` : '';
      return { method: top, why: `from the ${text(headers[col])} column${mixed}`, column: col };
    }
  }
  const found = new Map<UtMethod, string>();
  const look = (s: any, where: string) => {
    const t = text(s);
    if (!t || t.length > 300) { return; }
    for (const [m, re] of METHOD_WORDS) {
      if (!found.has(m) && re.test(t)) { found.set(m, `${where}: "${t.length > 60 ? t.slice(0, 57) + '…' : t}"`); }
    }
  };
  look(fileName, 'the file name');
  for (const sh of sheets) {
    look(sh.name, 'a sheet name');
    sh.rows.slice(0, 400).forEach(r => (r || []).forEach(c => look(c, `the sheet ${sh.name}`)));
  }
  for (const m of ['PEC', 'PAUT'] as UtMethod[]) { if (found.has(m)) { return { method: m, why: `from ${found.get(m)}`, column: null }; } }
  const pecCol = headers.find(h => PEC_COLUMN.test(text(h)));
  if (pecCol) { return { method: 'PEC', why: `from the column "${text(pecCol)}" (a wall in %, a footprint or insulation)`, column: null }; }
  if (found.has('UT')) { return { method: 'UT', why: `from ${found.get('UT')}`, column: null }; }
  return { method: 'UT', why: 'nothing in the file names another method', column: null };
}
