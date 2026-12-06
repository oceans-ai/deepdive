/*
 * The standards assistant's rules and its checks on a language model's answers (functions/src/standards-assistant.ts),
 * without the stack: a made-up procedure's clauses, a real answer of a small model (Apertus 1.5B: loose JSON, the
 * clause number in the name, the "Severity" clause taken for a defect) and a made-up answer that makes things up.
 *
 *   docker run --rm -v "$PWD:/r:ro" -w /r/functions node:22 node /r/dev/smoke/standards_assistant_check.js
 */
const sa = require('/r/functions/lib/standards-assistant');
let ok = 0, all = 0;
const check = (what, pass) => { all++; if (pass) { ok++; } console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${what}`); };

const S = (number, title, level, page, text, tables = []) => ({ id: number, number, title, level, page, text, tables });
const sections = [
  S(null, 'Front matter', 1, 1, 'Example Wind Services'),
  S('4', 'Defect categories', 1, 4, 'Each defect is given one category from 1 (cosmetic) to 5 (stop the turbine).'),
  S('4.1', 'Leading edge erosion', 2, 4, 'Loss of coating or laminate on the leading edge.\n1 m from the tip is where it is usually first seen.\nRecord its length along the blade and its depth.'),
  S('4.2', 'Cracks', 2, 4, 'A crack in the laminate or the bond lines. Record its length and orientation.'),
  S('4.3', 'Lightning damage', 2, 4, 'Burn marks or holes at or near a receptor. Record the receptor and whether the tip is open.'),
  S('4.4', 'Severity', 2, 4, 'The category of a defect is set by the table below.', [{ id: 't1', page: 4, rows: [
    ['Category', 'Description', 'Action'], ['1', 'Cosmetic: coating only', 'No action'], ['2', 'Minor', 'Monitor'], ['3', 'Significant', 'Repair within 12 months'],
    ['4', 'Serious', 'Repair within 3 months'], ['5', 'Critical: structural damage', 'Stop the turbine']] }]),
  S('5', 'Measurements', 1, 4, 'Every defect is measured on the photograph.'),
  S('5.1', 'Length', 2, 5, 'In millimetres, along the longest direction.'),
  S('5.2', 'Distance from the root', 2, 5, 'In metres, along the pitch axis.'),
];

console.log('Rules');
const r = sa.byRules(sections);
check(`classes from the clauses under "Defect categories", not its "Severity": ${r.classes.map(c => c.name)}`,
  JSON.stringify(r.classes.map(c => c.name)) === JSON.stringify(['Leading edge erosion', 'Cracks', 'Lightning damage']));
check(`"record its length … and its depth" asks for both (${r.classes[0].measurements}); "1 m from the tip" isn't a measurement`,
  JSON.stringify(r.classes[0].measurements) === JSON.stringify(['Length', 'Depth']));
check(`a "Measurements" clause's own clauses, units from their words: ${r.measurements.map(m => m.label + ' ' + m.unit)}`,
  r.measurements.find(m => m.label === 'Length').unit === 'mm' && r.measurements.find(m => m.label === 'Distance from the root').unit === 'm');
check(`the severity table as levels: ${r.levels && r.levels.levels.map(l => l.condition)}`, r.levels && r.levels.levels.length === 5 && r.levels.source.table === 't1');
check('a table that isn\'t one of levels: none', sa.levelsOfTable([['Item', 'Value'], ['Bolt', '12'], ['Nut', '4']]) === null);

console.log('A small model\'s real answer (Apertus 1.5B)');
const real = '{"classes":[{"name":"4.1 Leading edge erosion","clause":"4.1 Leading edge erosion","description":"Loss of coating or laminate on the leading edge.","measurements":[{"label":"Length","unit":"m"},{"label":"Depth","unit":"mm"}]}],"classes":[{"name":"4.2 Cracks","clause":"4.2 Cracks","description":"A crack in the laminate or the bond lines.","measurements":[{"label":"Length","unit":"mm"},{"label":"Orientation","unit":"degrees"}]}],"classes":[{"name":"4.3 Lightning damage","clause":"4.3 Lightning damage","description":"Burn marks or holes at or near a receptor.","measurements":[{"label":"Receptor","unit":""},{"label":"Tip open","unit":""}]}],"classes":[{"name":"4.4 Severity","clause":"4.4 Severity","description":"The category of a defect is set by the table below.","measurements":[{"label":"Category","unit":""}]}]}';
const listed = sa.classesIn(real);
check(`every "classes" list read, though the key repeats (${listed.length})`, listed.length === 4);
const kept = sa.checkedModelClasses(sections, listed);
check(`kept: ${kept.classes.map(c => c.name + '@' + c.source.clause)}; the clause number taken out of the name; "Severity" left out (${kept.dropped})`,
  JSON.stringify(kept.classes.map(c => c.name)) === JSON.stringify(['Leading edge erosion', 'Cracks', 'Lightning damage']) && kept.dropped === 1);
check(`its measurements: dimensions or with a unit (${kept.classes.map(c => c.measurements.join('+'))}): not "Receptor" or "Tip open"`,
  kept.classes[1].measurements.includes('Orientation') && !kept.classes[2].measurements.length);

console.log('A made-up answer that makes things up');
const madeUp = { classes: [
  { name: 'Corrosion of the tower', clause: '4.2', description: 'Rust', measurements: [{ label: 'Wall loss', unit: 'mm' }] },   // not in clause 4.2
  { name: 'Leading edge erosion', clause: '9.9' },                                                                          // no such clause
  { name: 'Delamination', clause: '4.1' },                                                                                  // not in 4.1
  { name: 'Cracks', clause: '4.2', measurements: [{ label: 'Wall loss', unit: 'mm' }] },                                    // a measurement not in 4.2
] };
const k2 = sa.checkedModelClasses(sections, madeUp);
check(`only what the clause it names says is kept: ${k2.classes.map(c => c.name)} (${k2.dropped} left out)`,
  k2.classes.length === 1 && k2.classes[0].name === 'Cracks' && k2.dropped === 3 && !k2.classes[0].measurements.length);

console.log('Together, matched to a profile');
const profile = { key: 'p', version: 3, defectClasses: [{ key: 'crack', name: 'Crack' }, { key: 'le', name: 'Leading edge erosion' }], references: [], severityScale: { levels: [1, 2, 3, 4] } };
const p = sa.propose({ id: 'd', title: 'Blade procedure', code: 'EWS-PR-014', kind: 'own' }, sections, profile,
  [{ key: 'depth', label: 'Depth' }], { said: listed, name: 'Apertus 1.5B' });
const cls = p.items.filter(i => i.kind === 'class');
check(`"Cracks" matched to "Crack", "Leading edge erosion" to its own, "Lightning damage" new: ${cls.map(c => c.name + '→' + (c.match ? c.match.key : 'new'))}`,
  cls.find(c => c.name === 'Cracks').match.key === 'crack' && cls.find(c => c.name === 'Leading edge erosion').match.key === 'le' && !cls.find(c => c.name === 'Lightning damage').match);
const ms = p.items.filter(i => i.kind === 'measurement');
check(`Depth found as the organisation's; Orientation from the model, its unit in symbols: ${ms.map(m => m.label + ' ' + m.unit + ' ' + m.decision)}`,
  ms.find(m => m.label === 'Depth').decision === 'skip' && ms.find(m => m.label === 'Orientation').unit === '°');
const a = sa.applyProposal(profile, p, { [ms.find(m => m.label === 'Depth').id]: { decision: 'add' } });
check('one the organisation has is never added, even when asked', !a.measurements.some(m => m.label === 'Depth'));

console.log('S3: what a report must contain');
const rep = [S('6', 'Reporting', 1, 5, 'The report shall include:'), S('6.1', 'Contents of the report', 2, 5,
  'a) the turbine, the date and the inspector;\nb) each defect with its category, blade, side and distance from the root;\nc) a photograph of every defect of category 3 or above;\nd) the recommended action and its urgency.\ne) the weather on the day.')];
const rq = sa.reportRequirements(rep);
check(`list items, not the line introducing them (${rq.length}: ${rq.map(q => q.text.slice(0, 20))})`, rq.length === 5 && rq[0].text === 'the turbine, the date and the inspector');
check(`mapped to sections (the weather: none, so "To complete"): ${rq.map(q => sa.sectionsFor(q.text, 'wind').join('+'))}`,
  sa.sectionsFor(rq[1].text, 'wind').includes('wind-damage') && sa.sectionsFor(rq[2].text, 'wind')[0] === 'details' && sa.sectionsFor(rq[3].text, null)[0] === 'recommendations' && !sa.sectionsFor(rq[4].text, 'wind').length);
check(`"category 3 or above" (${sa.minSeverityIn(rq[2].text)})`, sa.minSeverityIn(rq[2].text) === 3 && sa.minSeverityIn('every defect') === null);

console.log('S4: values');
const lim = [S('4.5', 'Acceptance limits', 2, 4, 'The area of a lightning burn shall not exceed 400 mm². The depth must not exceed 9 mm.',
  [{ id: 't2', page: 4, rows: [['Measurement', 'Warning', 'Limit'], ['Depth (mm)', '1', '2'], ['Length (mm)', '100', '300']] }])];
const ls = sa.limitsByRules(lim);
check(`a table's limit and warning columns, units in brackets; a sentence's limit: ${ls.map(l => l.label + ' ' + l.warn + '/' + l.limit + ' ' + l.unit)}`,
  ls.length === 3 && ls[0].label === 'Depth' && ls[0].limit === 2 && ls[0].warn === 1 && ls[0].unit === 'mm' && ls.find(l => l.label === 'Area').unit === 'mm²');
check('the table wins over a sentence about the same measurement', ls.filter(l => l.label === 'Depth').length === 1);
check(`units converted: 400 mm² = ${sa.inUnit(400, 'mm²', 'cm²')} cm², 2 mm = ${sa.inUnit(2, 'mm', 'm')} m; °C to mm refused`,
  sa.inUnit(400, 'mm²', 'cm²') === 4 && sa.inUnit(2, 'mm', 'm') === 0.002 && sa.inUnit(3, '°C', 'mm') === null);

console.log('Values read from a scan (OCR)');
const scanned = [{ ...S('4.5', 'Acceptance limits', 2, 4, 'The area of a lightning burn shall not exceed 400 mm².',
  [{ id: 't2', page: 4, ocr: true, doubtful: [[1, 1]], rows: [['Measurement', 'Warning', 'Limit'], ['Depth (mm)', '4', '2'], ['Length (mm)', '100', '300']] }]), ocr: true }];
const sl = sa.limitsByRules(scanned);
check(`marked to check: the row OCR was unsure of 'unsure', the others and the sentence 'scan' (${sl.map(l => l.label + ':' + l.check)})`,
  sl.find(l => l.label === 'Depth').check === 'unsure' && sl.find(l => l.label === 'Length').check === 'scan' && sl.find(l => l.label === 'Area').check === 'scan');
check('typed documents: nothing to check', ls.every(l => l.check === null));
const sv = sa.byRules([S('4', 'Defect categories', 1, 4, ''), { ...S('4.4', 'Severity', 2, 4, '', [{ id: 't1', page: 4, ocr: true, doubtful: [],
  rows: [['Category', 'Description', 'Action'], ['1', 'Cosmetic', 'No action'], ['2', 'Minor', 'Monitor'], ['3', 'Serious', 'Repair']] }]) }]);
check(`levels from a scanned table marked 'scan' (${sv.levels && sv.levels.check})`, sv.levels && sv.levels.check === 'scan');

console.log(`${ok}/${all} checks passed`);
process.exit(ok === all ? 0 : 1);
