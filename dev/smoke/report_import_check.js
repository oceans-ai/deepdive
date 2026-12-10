/*
 * Report import's rules and its checks on a language model's answers (functions/src/report-import.ts), without the
 * stack: made-up report pages (as services/documents reader/report.py gives them), tables in several layouts, and
 * model answers that are right, loose, or made up.
 *
 *   docker run --rm -v "$PWD:/r:ro" node:22 node /r/dev/smoke/report_import_check.js
 */
const ri = require('/r/functions/lib/report-import');
let ok = 0, all = 0;
const check = (what, pass) => { all++; if (pass) { ok++; } console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${what}`); };
const P = (page, text, tables = [], photos = 0) => ({ page, text, tables: tables.map(rows => ({ rows })), image: `pages/p${page}.jpg`,
  photos: Array.from({ length: photos }, (_, i) => ({ file: `pages/p${page}-${i + 1}.jpg`, box: [0.1, 0.2, 0.6, 0.5] })) });
const R = (pageItems, running = []) => ({ pages: pageItems.length, title: null, running, pageItems, format: 'pdf' });

console.log('Dates and details by rules');
check('dates in several forms', JSON.stringify(ri.datesIn('Surveyed 14 March 2019; issued March 20, 2019; 2019-04-02; 05/06/2019; 31/02/2019'))
  === JSON.stringify(['2019-04-02', '2019-03-14', '2019-03-20', '2019-06-05']));
const d = ri.detailsByRules(R([P(1, 'Ultrasonic thickness survey\nIssued 01.09.2021')], ['Acme · Report No: ACM-UT-21-007 · Tank T-3 · 12 August 2021']));
check(`the running header's date before the first page's, its number: ${JSON.stringify(d)}`, d.date === '2021-08-12' && d.reportNumber === 'ACM-UT-21-007');

console.log('Thickness tables');
const t1 = R([
  P(1, 'Readings\n[table 1]', [[['TML', 'Description', 'Nominal (mm)', 't min (mm)', '12 o\'clock', '3 o\'clock', '6 o\'clock', '9 o\'clock'],
                                ['1', 'Elbow 2"', '5.5', '3.0', '5,2', '5.1', '4.9', '5.3'], ['2', 'Pipe 2"', '5.5', '3.0', '5.4', '-', '5.3', '5.4']]]),
  P(2, '[table 1]', [[['3', 'Tee 2"', '5.5', '3.0', '5.0', '5.1', '5.2', '5.2'], ['TML', 'Description', 'Nominal (mm)', 't min (mm)', '12', '3', '6', '9'],
                      ['4', 'Reducer', '5.5', '3.0', '4.8', '4.9', '4.7', '4.8']]]),
  P(3, 'Summary\n[table 1]', [[['Item', 'Result'], ['Lowest', '4.7']]]),
]);
const rows = ri.readingsFromTables(t1);
check(`four points, clock positions as readings, decimal comma, a dash left out: ${JSON.stringify(rows.map(r => [r.cml, r.readings.length, r.page]))}`,
  rows.length === 4 && rows[0].readings.join() === '5.2,5.1,4.9,5.3' && rows[1].readings.length === 3 && rows[0].nominal === 5.5 && rows[0].tmin === 3);
check('continued on the next page without its header, the header repeated skipped', rows[2].cml === '3' && rows[2].page === 2 && rows[3].cml === '4');
check('a summary table is not readings', !rows.some(r => r.cml === 'Lowest'));
const ids = ri.readingsFromTables(R([P(1, '[table 1]', [[['CML', 'Location', 'Measured (mm)'], ['CML-01', 'Shell', '11.4'], ['TML 2', 'Head', '12.1']]])]));
check(`points named like their column ("CML-01", "TML 2") are readings, not a repeated header: ${ids.map(r => r.cml)}`, ids.length === 2);
const inch = ri.readingsFromTables(R([P(1, '[table 1]', [[['CML', 'Location', 'Actual (in)'], ['A1', 'Shell', '0.500']]])]));
check(`inches made millimetres: ${inch[0]?.readings}`, inch[0]?.readings[0] === 12.7);
const noid = ri.readingsFromTables(R([P(1, '[table 1]', [[['Location', 'Measured thickness'], ['North shell', '9.8']]])]));
check(`no CML column: the location names the point: ${JSON.stringify(noid)}`, noid[0]?.cml === 'North shell' && noid[0]?.component === '');
check('a table with no reading column is none', ri.readingsFromTables(R([P(1, '[table 1]', [[['Item', 'Description'], ['1', 'Shell']]])])).length === 0);

console.log('The model\'s readings, checked against the page');
const up = [P(2, 'CML 7 on the bottom head measured 10.9 mm against 12.0 nominal. CML 8 at the nozzle read 6,2 mm.')];
const mr = ri.readingsFrom({ readings: [
  { page: 2, cml: 'CML 7', location: 'bottom head', nominal: 12, tmin: null, readings: [10.9] },
  { page: 2, cml: 'CML 8', location: 'nozzle', readings: [6.2] },
  { page: 2, cml: 'CML 9', location: 'top head', readings: [11.3] },              // not on the page
  { page: 9, cml: 'CML 7', readings: [10.9] },                                     // a page not asked about: the one page
] }, up);
check(`values on the page kept (a decimal comma too), made-up ones dropped: ${JSON.stringify(mr.map(r => [r.cml, r.readings]))}`,
  mr.length === 3 && mr[0].nominal === 12 && mr[1].readings[0] === 6.2 && !mr.some(r => r.cml === 'CML 9'));

console.log('The model\'s findings, checked against the pages');
const classes = [{ name: 'Corrosion', levels: [{ level: 1, label: 'Low' }, { level: 2, label: 'Medium' }, { level: 3, label: 'High' }] },
                 { name: 'Coating damage', levels: [{ level: 1, label: 'Low' }, { level: 2, label: 'Medium' }, { level: 3, label: 'High' }] }];
const fp = [P(2, 'Finding F-1\nCoating breakdown with surface rust on the bottom head, about 300 x 200 mm\nSeverity: Medium. Recommended action: Repaint within 12 months.', [], 1),
            P(3, 'Finding F-2\nPitting at nozzle N1 weld, deepest pit 1.2 mm\nSeverity: High. Recommended action: UT the nozzle and assess within 3 months.', [], 1)];
const fs = ri.findingsFrom({ findings: [
  { page: 2, title: 'Coating breakdown', description: 'Coating breakdown with surface rust on the bottom head, about 300 x 200 mm', location: 'bottom head',
    class: 'coating damage', severityText: 'Medium', level: null, action: 'Repaint within 12 months', photo: null },
  { page: 3, title: 'Pitting', description: 'Pitting at nozzle N1 weld, deepest pit 1.2 mm', class: 'Cracking', severityText: 'High', level: 7, photo: 4 },
  { page: 3, title: 'Leak', description: 'Active leak from the manway gasket with hydrocarbon staining', class: 'Corrosion', level: 3 },   // made up
  { page: 2, title: 'Coating breakdown', description: 'Coating breakdown with surface rust on the bottom head, about 300 x 200 mm', class: 'Coating damage' },  // twice
] }, fp, classes);
check(`two kept, the made-up leak and the repeat dropped: ${fs.map(f => f.title)}`, fs.length === 2 && !fs.some(f => /leak/i.test(f.title)));
check(`class matched whatever its case; level from the report's own word: ${fs[0].className} ${fs[0].level}`, fs[0].className === 'Coating damage' && fs[0].level === 2);
check(`a class not the inspection's left to choose; a level outside the scale from the word instead: "${fs[1].className}" ${fs[1].level}`, fs[1].className === '' && fs[1].level === 3);
check(`each on its page's only photograph (a photograph the page doesn't have refused): ${fs.map(f => f.photo)}`, fs[0].photo === 1 && fs[1].photo === 1);
check('nothing from an answer that is not JSON', ri.findingsFrom(null, fp, classes).length === 0 && ri.readingsFrom('sorry', up).length === 0);

const pn = [P(17, 'Photo No.33 | Fast Boat landing. Corrosion, discolouration & deformation noted | Photo No.34 | Fast Boat landing. Corrosion & discolouration noted', [], 2)];
const fn = ri.findingsFrom({ findings: [{ page: 17, title: 'Corrosion', description: 'Fast Boat landing. Corrosion & discolouration noted', photo: 34 }] }, pn, classes);
check(`the report's own photograph number ("Photo No.34") is the page's second: ${fn.map(f => f.photo)}`, fn[0]?.photo === 2);
check(`dates like 18-Dec-2020 and 18-12-2020: ${ri.datesIn('Date: 18-Dec-2020; 18-12-2020; 3-Jan-21')}`, ri.datesIn('Date: 18-Dec-2020; 18-12-2020; 3-Jan-21').join() === '2020-12-18,2020-12-18,2021-01-03');

console.log('Findings by rules: a photo log and a condition summary');
const jc = [{ name: 'Corrosion', levels: [] }, { name: 'Coating breakdown', levels: [] }, { name: 'Dent or deformation', levels: [] }, { name: 'Crack', levels: [] }];
const log = R([
  P(4, 'External appurtenances\nGeneral Condition:\nAll appear to be in good condition.\nDeformation:\nNoted on lower parts of the boat landing\nladder systems\nPitting:\nNone noted\nCoating:\nSee corrosion\nCorrosion:\nNoted on the riser monitor platforms'),
  P(6, '[table 1]', [[['Photo No.1', 'Side shell plating, port side FWD', 'Photo No.2', 'Side shell plating, port side FWD. Corrosion noted'],
                      ['Photo No.3', 'Boat landing. Corrosion, discolouration & deformation noted', 'Photo No.4', 'No defects noted']]], 4),
]);
const rf = ri.findingsByRules(log, jc);
check(`the summary's headings that record a defect, not "None noted", "See corrosion" or "good condition": ${rf.filter(f => f.page === 4).map(f => f.title)}`,
  rf.filter(f => f.page === 4).map(f => f.title).join() === 'Deformation,Corrosion');
check(`its text over two lines: ${rf[0]?.description}`, rf[0]?.description === 'Deformation: Noted on lower parts of the boat landing ladder systems' && rf[0]?.className === 'Dent or deformation');
const ph = rf.filter(f => f.page === 6);
check(`each caption that records a defect on its own photograph, the earliest class named: ${ph.map(f => [f.photo, f.className])}`,
  ph.length === 2 && ph[0].photo === 2 && ph[1].photo === 3 && ph[1].className === 'Corrosion');
check('the model\'s "finding" that records no defect dropped (a method description)', ri.findingsFrom({ findings: [{ page: 2, title: 'GVI',
  description: 'Coating breakdown with surface rust on the bottom head, about 300 x 200 mm' }, { page: 2, title: 'Inspection', description: 'Severity: Medium. Recommended action: Repaint within 12 months.' }] }, fp, classes).length === 1);

check('the same finding in other words', ri.sameFinding('Minor corrosion noted on the pedestal crane.', 'REXTHULLAW01b- External Appurtenances. STBD side. Pedestal crane. Minor corrosion noted')
  && !ri.sameFinding('Paint flaking on the stair stringer', 'Corrosion noted on the riser platform'));
const cr = ri.findingsFrom({ findings: [{ page: 12, title: 'Corrosion', description: 'Pedestal crane. Minor corrosion noted', class: 'Crack' }] },
  [P(12, 'Photo No.8 | Pedestal crane. Minor corrosion noted')], jc);
check(`a class its words don't name gives way to the one they do (Crack → ${cr[0]?.className})`, cr[0]?.className === 'Corrosion');

console.log('Details from the model');
const dm = ri.detailsFrom({ date: '2019-02-30', reportNumber: 'X', asset: ' Separator V-101 ', summary: '' }, { date: '2019-03-14', reportNumber: null });
check(`the rules' date kept over the model's (an impossible one refused anyway); empty is none: ${JSON.stringify(dm)}`,
  dm.date === '2019-03-14' && dm.asset === 'Separator V-101' && dm.summary === null && dm.reportNumber === 'X');

const dv = ri.detailsFrom({ asset: 'PSVM FPSO', assetTag: 'TDA-0009', company: 'Acme Inspection', summary: 'no issues', method: 'GVI' },
  { date: null, reportNumber: 'TDA-0009' }, 'PSVM FPSO hull GVI report TDA-0009');
check(`details checked against the pages: a name not in them, the number as the tag and the summary left out: ${JSON.stringify(dv)}`,
  dv.asset === 'PSVM FPSO' && dv.assetTag === null && dv.company === null && dv.summary === null && dv.method === 'GVI');
const sk = ri.findingsByRules(R([P(11, '[table 1]', [[['Sketch No.31', 'Shell plating. Corrosion noted', 'Photo No.32', 'Shell plating FWD. Corrosion noted']]], 2)]), jc);
check(`a sketch numbered with the photographs: ${sk.map(f => f.photo)}`, sk.map(f => f.photo).join() === '1,2');

console.log('Questions in pieces');
const big = R(Array.from({ length: 9 }, (_, i) => P(i + 1, 'word '.repeat(400))));
const ch = ri.chunks(big, 6000);
check(`pages grouped to fit (${ch.map(c => c.length)}), none left out`, ch.length > 1 && ch.flat().length === 9);
check('a page with photographs says how many', ri.pageText(fp[0]).startsWith('=== Page 2 (photographs on this page: 1) ==='));
check('tables written into the page where they sit', ri.pageText(t1.pageItems[0]).includes('TML | Description'));

console.log('The report\'s words besides its findings: captions, recommendations, notes');
const h = 0.012, L = (x, y, t) => t.split(' ').map((w, i) => [x + i * 0.06, y, x + i * 0.06 + 0.05, y + h, w]);
const cp = { page: 1, text: '', tables: [], photos: [{ file: 'a', box: [0.3, 0.2, 0.7, 0.4] }],
  words: [...L(0.07, 0.405, 'General view of the vessel'), ...L(0.07, 0.42, 'from the east'), ...L(0.07, 0.445, 'Note: paint flaking')] };
check(`a caption under a centred photograph, its second line too, not the paragraph after: ${ri.photoTexts(cp)}`, ri.photoTexts(cp)[0] === 'General view of the vessel from the east');
const sb = { page: 2, text: '', tables: [], photos: [{ file: 'a', box: [0.1, 0.2, 0.45, 0.4] }, { file: 'b', box: [0.55, 0.2, 0.9, 0.4] }],
  words: [...L(0.12, 0.405, 'Left one'), ...L(0.57, 0.405, 'Right one')] };
check(`side-by-side captions kept apart: ${JSON.stringify(ri.photoTexts(sb))}`, JSON.stringify(ri.photoTexts(sb)) === '["Left one","Right one"]');
const far = { ...cp, words: L(0.07, 0.6, 'Page footer text') };
check('text far under a photograph is not its caption', ri.photoTexts(far)[0] === '');
const logged = P(3, 'Photo No.4 Shell plating: corrosion noted', [], 1);
check(`a photo log's caption first: ${ri.photoTexts(logged)}`, ri.photoTexts(logged)[0] === 'Shell plating: corrosion noted');
const rr = ri.remarksByRules(R([
  P(1, 'Inspection report\nContents\n1. Introduction\n5. Findings\n6. Recommendations'),
  P(1.5, '1. Introduction\nComments were received from the client on the scope.'),
  P(2, '5. Findings\nCorrosion on the shell.\n6. Conclusions and Recommendations\n- The shell is in fair condition overall.\n- Repair the coating on the north\nside within 6 months.\n7. Appendix A'),
  P(3, 'Remarks: access to the roof was restricted.\nGENERAL NOTES\nAll readings in mm.\nPrepared by J. Doe'),
  P(4, '8. Summary\nThe tank may stay in service\nuntil the next inspection.'),
]));
check(`recommendations, conclusions and notes by their headings, a bullet each, wrapped lines joined: ${JSON.stringify(rr.map(x => [x.page, x.kind, x.text]))}`,
  JSON.stringify(rr.map(x => [x.page, x.kind, x.text])) === JSON.stringify([
    [2, 'conclusion', 'The shell is in fair condition overall.'], [2, 'recommendation', 'Repair the coating on the north side within 6 months.'],
    [3, 'note', 'access to the roof was restricted.'], [3, 'note', 'All readings in mm.'], [4, 'conclusion', 'The tank may stay in service until the next inspection.']]));
check('"Comments were received ..." is not a heading; a contents line has nothing under it', !rr.some(x => /client|Findings/.test(x.text)));
const over = ri.remarksByRules(R([P(1, 'Recommendations\n1. Replace the gasket.'), P(2, '2. Monitor the nozzle.\nAPPENDIX')]));
check(`a section continued over a page break: ${JSON.stringify(over.map(x => [x.page, x.text]))}`,
  JSON.stringify(over.map(x => [x.page, x.text])) === JSON.stringify([[1, 'Replace the gasket.'], [2, 'Monitor the nozzle.']]));
check('pages with such a heading are the ones asked about', ri.speaksOfRemarks(P(1, 'x\n5. Conclusions\ny')) && !ri.speaksOfRemarks(P(1, 'Severity: High. Recommended action: repair.')));
const rm = ri.remarksFrom({ remarks: [{ page: 1, kind: 'recommendation', text: 'Replace the gasket.' }, { page: 1, kind: 'odd', text: 'Remove the vessel from service now.' },
                                      { page: 1, kind: 'weird', text: 'Monitor the nozzle.' }] }, [P(1, 'Recommendations\nReplace the gasket.\nMonitor the nozzle.')]);
check(`the model's remarks kept only when on the page, an unknown kind a note: ${JSON.stringify(rm.map(x => [x.kind, x.text]))}`,
  JSON.stringify(rm.map(x => [x.kind, x.text])) === JSON.stringify([['recommendation', 'Replace the gasket.'], ['note', 'Monitor the nozzle.']]));

const wrapped = P(5, 'Photo 3: Pitting corrosion on the top flange, deepest pit\nabout 1.5 mm.\nPhoto 4: Drain line, in good\ncondition.\n3. Condition summary', [], 2);
check(`a photo log caption wrapped over lines read whole: ${JSON.stringify(ri.photoTexts(wrapped))}`,
  JSON.stringify(ri.photoTexts(wrapped)) === JSON.stringify(['Pitting corrosion on the top flange, deepest pit about 1.5 mm.', 'Drain line, in good condition.']));
const mixed = ri.remarksByRules(R([P(1, 'Conclusions and recommendations\n- The rack is fit for use.\n- Measure the flange by UT at the next inspection.\n- Repeat the survey within 12 months.')]));
check(`under a mixed heading, what asks for something is a recommendation: ${JSON.stringify(mixed.map(x => x.kind))}`, JSON.stringify(mixed.map(x => x.kind)) === '["conclusion","recommendation","recommendation"]');

check('a heading wrapped mid-word in a narrow column still read', ri.roleOf('Readin\ng 1') === 'reading' && ri.roleOf('Nomin al (mm)') === 'nominal' && ri.roleOf('Lowest (mm)') === null);

console.log(`\n${ok}/${all} checks passed`);
console.log(ok === all ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(ok === all ? 0 : 1);
