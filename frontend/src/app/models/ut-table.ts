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
    const i = headers.findIndex((h, j) => re.test(h) && !Object.values(map).includes(j));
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
    if (g.map['cml'] === null || !g.readings.length) { continue; }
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
