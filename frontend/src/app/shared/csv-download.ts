/**
 * A CSV file handed to the person (import templates: the Thickness tab's, Details › Sensors', the Tags & data map's).
 * Values with a comma, quote or line break are quoted, as the importers read them; a UTF-8 mark first so Excel keeps
 * accents and units (mm, µm, °C).
 */
export function downloadCsv(fileName: string, rows: (string | number | null | undefined)[][]): void {
  const cell = (v: any) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A file name from a thing's name: letters, digits and dashes. */
export const fileSafe = (s: string) => String(s || 'deepdive').normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'deepdive';
