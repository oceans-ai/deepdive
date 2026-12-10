// The Thickness tab's import reading a contractor's UT report (frontend/src/app/models/ut-table.ts), on a made-up
// workbook: a cover sheet, the report's details above the header row, the table printed in two halves side by side,
// "NB1" where no reading was possible, footer rows. Optional: UT_FILES=a.xlsx,b.xlsx reads real files too (kept local).
//   docker run --rm -v "$PWD":/w -w /w node:22 sh -c "node frontend/node_modules/typescript/bin/tsc frontend/src/app/models/ut-table.ts \
//     --outDir /tmp/ut --module commonjs --target es2022 && node dev/smoke/ut_table_smoke.js"
const path = require('path');
const XLSX = require(path.resolve('frontend/node_modules/xlsx'));
const { tableOf, guessColumns, numberOf, detectMethod, methodIn } = require('/tmp/ut/ut-table.js');

let ok = 0, bad = 0;
const check = (what, cond, extra = '') => { if (cond) { ok++; } else { bad++; console.log('FAIL', what, extra); } };

const cover = [['ULTRASONIC EXAMINATION (UT)'], ['CLIENT:', '', 'REPORT NO:'], ['Example Co', '', 'R-001'], ['DEF. NO.', 'PROBE', 'ECHO HEIGHT']];
const tm = [
  ['WALL THICKNESS SURVEY'], ['Report No.:', 'R-001'], [], ['Material:', 'Carbon steel'],
  ['Point No.', 'Original Thickness', 'Measured Thickness', null, 'Reduction', null, '%', 'Max Allow', 'Accept / Reject', null, null,
   'Point No.', 'Original Thickness', 'Measured Thickness', null, 'Reduction', null, '%', 'Max Allow', 'Accept / Reject'],
  ['P01', 12.7, 12.1, null, 0.6, null, 4.7, 3.81, 'ACCEPT', null, null, 'P04', 12.7, '11,9', null, 0.8, null, 6.3, 3.81, 'ACCEPT'],
  ['P02', 12.7, null, null, null, null, null, null, null, null, null, 'P05', 12.7, 'NB1'],
  ['P03', 12.7, 12.4, null, 0.3, null, 2.4, 3.81, 'ACCEPT'],
  ['Max Allow.', 0.3], ['Comments: All measurements taken in mm'], ['Name:', 'A. Person'],
];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cover), 'UT');
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(tm), 'TM Form');
const read = XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), { type: 'array' });
const rowsOfSheet = n => XLSX.utils.sheet_to_json(read.Sheets[n], { header: 1, raw: true, blankrows: false });

check('cover sheet has no table', tableOf(rowsOfSheet('UT')) === null);
const t = tableOf(rowsOfSheet('TM Form'));
check('table found', !!t);
check('header row after the details', t && t.headerRow === 3, JSON.stringify(t && t.headerRow));
check('two halves', t && t.halves === 2);
const g = guessColumns(t.headers);
check('CML column', g.map.cml === 0);
check('original thickness is the nominal', g.map.nominal === 1, JSON.stringify(g.map));
check('max allow is not tmin', g.map.tmin === null);
check('one reading column: measured', JSON.stringify(g.readings) === '[2]', JSON.stringify(g.readings));
const rows = t.rows.map(r => ({ cml: String(r[0] ?? '').trim(), nominal: numberOf(r[1]), readings: g.readings.map(i => numberOf(r[i])).filter(Boolean) }))
  .filter(x => x.cml && x.readings.length);
check('rows from both halves, left first', rows.map(r => r.cml).join() === 'P01,P03,P04', rows.map(r => r.cml).join());
check('comma decimals read', rows.find(r => r.cml === 'P04')?.readings[0] === '11.9');
check('NB1 is not a reading', !rows.find(r => r.cml === 'P05'));
check('nominal read', rows[0].nominal === '12.7');
check('mm after a number', numberOf('8.5mm') === '8.5' && numberOf('8.5 mm') === '8.5');
const loc = tableOf([['Tank'], ['Location', 'TOP', 'BOTTOM', 'FORWARD', 'AFT'], [1, '8.5mm', '8.6mm', '8.7mm', '8.7mm'], ['Location', 'TOP', 'BOTTOM', 'FORWARD', 'AFT'], [2, '6.5mm', '6.7mm', '6.6mm', '6.6mm']]);
const lg = guessColumns(loc.headers);
check('sides as reading columns', JSON.stringify(lg.readings) === '[1,2,3,4]', JSON.stringify(lg.readings));
check('repeated header rows left out', loc.rows.filter(r => lg.readings.map(i => numberOf(r[i])).some(Boolean)).length === 2);
check('plain table still read', (() => { const p = tableOf([['CML', 'Component', 'T1', 'T2'], ['C1', 'Shell', 10.2, 10.1]]); return p && p.headerRow === 0 && p.halves === 1 && p.rows.length === 1; })());

// what measured the readings (1.0.3), detected from the file
const sh = (name, rows) => ({ name, rows });
const det = (file, sheets, table) => { const tt = tableOf(table); return detectMethod(file, sheets, tt.headers, tt.rows); };
const utCover = det('survey.xlsx', [sh('UT', cover), sh('TM Form', tm)], tm);
check('a UT report: UT, from its sheets', utCover.method === 'UT' && /UT|ULTRASONIC/.test(utCover.why), JSON.stringify(utCover));
check('its "%" (reduction) column is not PEC', utCover.method !== 'PEC');
const pautCover = [['PAUT CORROSION MAPPING REPORT'], ['TECHNIQUE:'], ['PAUT corrosion mapping, 0° linear scan, 1 mm grid']];
const pautRes = [['Point No.', 'Original Thickness (mm)', 'Measured Thickness (mm)', 'Reduction (mm)', '%', 'Accept / Reject'], ['B-01', 25, 24.5, 0.5, 2, 'ACCEPT']];
const paut = det('NDT-2611-BR12.xlsx', [sh('Cover', pautCover), sh('Results', pautRes)], pautRes);
check('a PAUT corrosion map: PAUT, from its cover sheet', paut.method === 'PAUT' && /Cover/.test(paut.why), JSON.stringify(paut));
const pecRows = [['CML', 'Wall (% of nominal)', 'Footprint (mm)', 'Insulation (mm)'], ['P-2101-03', 84, 90, 50], ['P-2101-04', 97, 90, 50]];
check('a PEC grid with only a wall % is a table', !!tableOf(pecRows));
check('a PEC wall % of nominal is not the nominal', guessColumns(pecRows[0]).map.nominal === null, JSON.stringify(guessColumns(pecRows[0]).map));
const pecCols = det('line-p2101.xlsx', [sh('Grid', pecRows)], pecRows);
check('a PEC file without the word: PEC, from its columns', pecCols.method === 'PEC' && /column/.test(pecCols.why), JSON.stringify(pecCols));
const pecName = det('PEC screening P-2101.csv', [sh('Sheet1', [['CML', 'Reading'], ['A', 7.1]])], [['CML', 'Reading'], ['A', 7.1]]);
check('PEC from the file name', pecName.method === 'PEC' && /file name/.test(pecName.why), JSON.stringify(pecName));
const mixed = [['CML', 'Method', 'Reading'], ['A', 'UT', 9.1], ['B', 'Phased array', 8.7], ['C', 'UT', 9.0]];
const mx = det('mixed.xlsx', [sh('S', mixed)], mixed);
check('a Method column: each row its own, the most common for the file', mx.method === 'UT' && mx.column === 1 && methodIn('Phased array') === 'PAUT' && /each row its own/.test(mx.why), JSON.stringify(mx));
const plain = det('readings.csv', [sh('S', [['CML', 'T1'], ['A', 9]])], [['CML', 'T1'], ['A', 9]]);
check('nothing said: UT', plain.method === 'UT' && /nothing/.test(plain.why), JSON.stringify(plain));

for (const f of (process.env.UT_FILES || '').split(',').filter(Boolean)) {
  const b = XLSX.read(require('fs').readFileSync(f), { type: 'buffer' });
  const sheet = b.SheetNames.find(n => tableOf(XLSX.utils.sheet_to_json(b.Sheets[n], { header: 1, raw: true, blankrows: false })));
  if (!sheet) { console.log(path.basename(f), ': no table'); continue; }
  const tt = tableOf(XLSX.utils.sheet_to_json(b.Sheets[sheet], { header: 1, raw: true, blankrows: false }));
  const gg = guessColumns(tt.headers);
  const rr = tt.rows.map(r => ({ cml: String(r[gg.map.cml] ?? '').trim(), nominal: numberOf(r[gg.map.nominal]), readings: gg.readings.map(i => numberOf(r[i])).filter(Boolean) }))
    .filter(x => x.cml && x.readings.length);
  console.log(path.basename(f), '|', sheet, '| halves', tt.halves, '|', rr.length, 'CMLs |', rr.slice(0, 3).map(x => `${x.cml} ${x.nominal}→${x.readings}`).join('; '));
}
console.log(`${ok}/${ok + bad} checks passed`);
process.exit(bad ? 1 : 0);
