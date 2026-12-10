/**
 * Ready-made sections (the reports plan, R7: guided template building): whole sections of a report, each a few
 * ordinary blocks, put into a template with one click in the editor or chosen in the template wizard. Anything in
 * them can be changed afterwards.
 */
import { Block, ReportTemplate, normaliseTemplate } from './template';
import { COVER_LAYOUTS, STARTER_OF, addStarter } from './starters';
import { specFieldsOf } from '../packs';

export interface Recipe {
  key: string;
  title: string;
  description: string;
  kind: 'inspection' | 'daily';
  /** The industry pack it is for (packs.ts; none: any industry). */
  pack?: string;
  /** Chosen at first in the wizard for these readers. */
  defaultFor: ('client' | 'internal')[];
  blocks: Block[];
}

const h = (id: string, text: string, level: 1 | 2 | 3 = 1, extra: any = {}): Block => ({ id, type: 'heading', text, level, numbered: level < 3, ...extra });
const t = (id: string, html: string, extra: any = {}): Block => ({ id, type: 'text', html, ...extra });
const rows = (list: [string, string][]) => list.map(([label, field]) => ({ label, field }));

const FINDINGS_DETAIL: Block = { id: 'r-det', type: 'repeat', source: 'findings', filter: [{ field: 'severity', op: 'gte', value: 2 }], limit: 200, blocks: [
  { id: 'r-det-h', type: 'heading', text: '{{finding.ref}} · {{finding.class}}', level: 2, numbered: true },
  { id: 'r-det-f', type: 'fields', columns: 2, rows: rows([['Severity', 'finding.severityLabel'], ['Status', 'finding.status'], ['Location', 'finding.location'],
    ['Since the previous inspection', 'finding.change'], ['Measurements', 'finding.measurements']]) },
  { id: 'r-det-img', type: 'finding-image', mode: 'crop', with: 'twin', heightMm: 60, caption: true, outline: true },
  { id: 'r-det-note', type: 'text', html: '<p>{{finding.note}}</p>', when: 'finding.note' },
] } as Block;

/** A section of an equipment type's report: a table of its findings whose class has one of these words. */
function classSection(key: string, title: string, description: string, words: string, empty: string): Recipe[] {
  return [{ key, title, description, kind: 'inspection', pack: 'process', defaultFor: [], blocks: [
    h(`r-${key}-h`, title),
    { id: `r-${key}`, type: 'table', source: 'findings', filter: [{ field: 'class', op: 'contains', value: words }], empty, columns: [
      { label: 'Ref', field: 'ref', width: 9 }, { label: 'Defect class', field: 'class' }, { label: 'Location', field: 'location' },
      { label: 'Severity', field: 'severityLabel', width: 12 }, { label: 'Note', field: 'note' }] } as Block,
  ] }];
}

const RAW: Recipe[] = [
  { key: 'contents', title: 'Contents', description: 'The table of contents, with page numbers', kind: 'inspection', defaultFor: ['client'],
    blocks: [{ id: 'r-toc', type: 'toc', title: 'Contents', depth: 2 }, { id: 'r-toc-pb', type: 'page-break' }] },
  { key: 'introduction', title: 'Introduction and scope', description: 'What was inspected, when, by which methods, and the scope of work',
    kind: 'inspection', defaultFor: ['client', 'internal'], blocks: [
      h('r-in-h', 'Introduction'),
      t('r-in-t', '<p>This report presents the results of the {{inspection.type}} of {{asset.name}} at {{site.name}}, carried out on {{inspection.dates}} '
        + 'for {{client.name}}. It describes the findings, their severity and where they are.</p>'),
      h('r-in-s', 'Scope of work', 2, { when: 'inspection.scope' }), t('r-in-st', '<p>{{inspection.scope}}</p>', { when: 'inspection.scope' }),
    ] },
  { key: 'asset', title: 'The asset and site', description: 'The asset\'s details and where it is', kind: 'inspection', defaultFor: ['client', 'internal'], blocks: [
      h('r-as-h', 'The asset'),
      { id: 'r-as-f', type: 'fields', columns: 2, rows: rows([['Asset', 'asset.name'], ['Asset ID', 'asset.ref'], ['Type', 'asset.type'], ['Site', 'site.name'],
        ['Location', 'asset.location'], ['Commissioned', 'asset.commissioned']]) } as Block,
    ] },
  { key: 'client', title: 'Client and contacts', description: 'Who the report is for and who to contact', kind: 'inspection', defaultFor: ['client'], blocks: [
      h('r-cl-h', 'Client'),
      { id: 'r-cl-f', type: 'fields', columns: 2, rows: rows([['Client', 'client.name'], ['Address', 'client.address'], ['City', 'client.city'],
        ['Country', 'client.country'], ['Contact', 'client.contactName'], ['Email', 'client.contactEmail']]) } as Block,
    ] },
  { key: 'summary', title: 'Summary of findings', description: 'How many findings, how severe, and a table of them all', kind: 'inspection',
    defaultFor: ['client', 'internal'], blocks: [
      h('r-su-h', 'Summary of findings'),
      t('r-su-t', '<p>{{summary.findings}} findings were recorded ({{summary.bySeverity}}). The highest severity found was {{summary.highestSeverity}}.</p>'),
      { id: 'r-su-tab', type: 'table', source: 'findings', empty: 'No findings were recorded.', columns: [
        { label: 'Ref', field: 'ref', width: 10 }, { label: 'Defect class', field: 'class' }, { label: 'Severity', field: 'severityLabel', width: 16 },
        { label: 'Location', field: 'location' }] } as Block,
    ] },
  // ---------- the industry packs' own (the industry packs plan, P3)
  { key: 'solar-thermal', title: 'Thermal findings', description: 'The thermal findings with ΔT, irradiance and affected cells', kind: 'inspection', pack: 'solar',
    defaultFor: ['client', 'internal'], blocks: [
      h('r-st-h', 'Thermal findings'),
      t('r-st-t', '<p>The temperature differences below were read from the thermal images; irradiance and module temperature as recorded at capture. Severity follows the profile, informed by {{inspection.standard}}.</p>', { when: 'inspection.standard' }),
      { id: 'r-st', type: 'table', source: 'findings', filter: [{ field: 'method', op: 'eq', value: 'thermal' }], sort: [{ field: 'deltaT', dir: 'desc' }],
        empty: 'No thermal findings.', columns: [{ label: 'Ref', field: 'ref', width: 9 }, { label: 'Defect class', field: 'class' }, { label: 'Location', field: 'location' },
          { label: 'ΔT (K)', field: 'deltaT', width: 9 }, { label: 'Irradiance (W/m²)', field: 'irradiance', width: 12 }, { label: 'Cells', field: 'cellsAffected', width: 8 },
          { label: 'Severity', field: 'severityLabel', width: 12 }] } as Block,
    ] },
  { key: 'solar-per-string', title: 'A section per string', description: 'For each string (asset tags named “string”): its findings and their pictures',
    kind: 'inspection', pack: 'solar', defaultFor: [], blocks: [
      h('r-ss-h', 'Findings by string', 1, { when: 'tags' }),
      { id: 'r-ss', type: 'repeat', source: 'tags', filter: [{ field: 'name', op: 'contains', value: 'string' }], blocks: [
        h('r-ss-th', '{{tag.name}}', 2),
        { id: 'r-ss-tab', type: 'table', source: 'findings', columns: [{ label: 'Ref', field: 'ref', width: 9 }, { label: 'Defect class', field: 'class' },
          { label: 'ΔT (K)', field: 'deltaT', width: 9 }, { label: 'Severity', field: 'severityLabel', width: 14 }] } as Block,
        { id: 'r-ss-g', type: 'gallery', source: 'findings', columns: 3, mode: 'crop', heightMm: 36, caption: true, limit: 12 } as Block,
      ] } as Block,
    ] },
  { key: 'wind-per-blade', title: 'A section per blade', description: 'For each blade (asset tags named “blade”): its damage from root to tip, and the pictures',
    kind: 'inspection', pack: 'wind', defaultFor: ['client', 'internal'], blocks: [
      h('r-wb-h', 'Blades', 1),
      { id: 'r-wb-map', type: 'blade-map', blades: 'all', caption: true } as Block,
      { id: 'r-wb-tower', type: 'tower-map', caption: true } as Block,
      { id: 'r-wb-nacelle', type: 'nacelle-map', caption: true } as Block,
      { id: 'r-wb', type: 'repeat', source: 'tags', filter: [{ field: 'name', op: 'contains', value: 'blade' }], blocks: [
        h('r-wb-th', '{{tag.name}}', 2),
        t('r-wb-tt', '<p>{{tag.findings}} findings: {{tag.severe}} severe, {{tag.moderate}} moderate, {{tag.minor}} minor.</p>'),
        { id: 'r-wb-tab', type: 'table', source: 'findings', sort: [{ field: 'distanceFromRoot', dir: 'asc' }], columns: [{ label: 'Ref', field: 'ref', width: 9 },
          { label: 'Defect class', field: 'class' }, { label: 'From root (m)', field: 'distanceFromRoot', width: 12 }, { label: 'Side', field: 'bladeSide', width: 15 },
          { label: 'Chord (%)', field: 'chordPosition', width: 10 }, { label: 'Severity', field: 'severityLabel', width: 12 }] } as Block,
        { id: 'r-wb-g', type: 'gallery', source: 'findings', columns: 3, mode: 'crop', heightMm: 36, caption: true, limit: 12 } as Block,
      ] } as Block,
    ] },
  { key: 'wind-damage', title: 'Blade damage register', description: 'Every finding from root to tip: distance, side, area, severity', kind: 'inspection', pack: 'wind',
    defaultFor: ['internal'], blocks: [
      h('r-wd-h', 'Blade damage register'),
      { id: 'r-wd', type: 'table', source: 'findings', sort: [{ field: 'distanceFromRoot', dir: 'asc' }], empty: 'No findings.', columns: [
        { label: 'Ref', field: 'ref', width: 9 }, { label: 'Location', field: 'location' }, { label: 'Defect class', field: 'class' },
        { label: 'Blade', field: 'blade', width: 7 }, { label: 'From root (m)', field: 'distanceFromRoot', width: 11 }, { label: 'Side', field: 'bladeSide', width: 14 },
        { label: 'Area (cm²)', field: 'areaCm2', width: 10 },
        { label: 'Severity', field: 'severityLabel', width: 11 }] } as Block,
    ] },
  // an offshore turbine's (step D7): its substructure unrolled and the findings below the tower by elevation
  { key: 'wind-subsea', title: 'Support structure and subsea', description: 'An offshore turbine\'s substructure: the subsea map, and every finding with an elevation, top down',
    kind: 'inspection', pack: 'wind', defaultFor: ['client', 'internal'], blocks: [
      h('r-ws-h', 'Support structure and subsea'),
      { id: 'r-ws-map', type: 'subsea-map', caption: true } as Block,
      { id: 'r-ws', type: 'table', source: 'findings', filter: [{ field: 'elevation', op: 'present' }], sort: [{ field: 'elevation', dir: 'desc' }],
        empty: 'No findings with an elevation.', columns: [
        { label: 'Ref', field: 'ref', width: 9 }, { label: 'Location', field: 'location' }, { label: 'Defect class', field: 'class' },
        { label: 'Elevation (m)', field: 'elevation', width: 11 }, { label: 'Clock (h)', field: 'clockPosition', width: 9 },
        { label: 'Severity', field: 'severityLabel', width: 11 }] } as Block,
    ] },
  { key: 'offshore-anomalies', title: 'Anomaly register', description: 'Every anomaly: where (elevation, clock position), its class, severity and status',
    kind: 'inspection', pack: 'offshore', defaultFor: ['client', 'internal'], blocks: [
      h('r-oa-h', 'Anomaly register'),
      // a jacket's: its faces with the anomalies on their members (says nothing on other structures)
      { id: 'r-oa-map', type: 'jacket-map', faces: 'all', caption: true } as Block,
      { id: 'r-oa', type: 'table', source: 'findings', empty: 'No anomalies were recorded.', columns: [{ label: 'Ref', field: 'ref', width: 9 },
        { label: 'Defect class', field: 'class' }, { label: 'Location', field: 'location' }, { label: 'Member', field: 'jacketMember', width: 14 },
        { label: 'Elevation (m)', field: 'elevation', width: 11 }, { label: 'Clock (h)', field: 'clockPosition', width: 9 }, { label: 'Severity', field: 'severityLabel', width: 11 },
        { label: 'Status', field: 'status', width: 10 }] } as Block,
    ] },
  { key: 'offshore-wall', title: 'Wall thickness', description: 'Corrosion and wall loss: measured and nominal thickness, metal loss, pit depth',
    kind: 'inspection', pack: 'offshore', defaultFor: ['client', 'internal'], blocks: [
      h('r-ow-h', 'Wall thickness'),
      { id: 'r-ow', type: 'table', source: 'findings', filter: [{ field: 'class', op: 'contains', value: 'corrosion, metal loss, wall, thinning' }],
        sort: [{ field: 'metalLoss', dir: 'desc' }], empty: 'No corrosion or wall loss was recorded.', columns: [{ label: 'Ref', field: 'ref', width: 9 },
          { label: 'Location', field: 'location' }, { label: 'Nominal (mm)', field: 'nominalThickness', width: 11 }, { label: 'Measured (mm)', field: 'wallThickness', width: 11 },
          { label: 'Metal loss (%)', field: 'metalLoss', width: 11 }, { label: 'Pit depth (mm)', field: 'pitDepth', width: 11 }, { label: 'Severity', field: 'severityLabel', width: 11 }] } as Block,
    ] },
  { key: 'offshore-cp', title: 'Cathodic protection', description: 'CP readings: potential and where it was taken', kind: 'inspection', pack: 'offshore',
    defaultFor: ['client'], blocks: [
      h('r-oc-h', 'Cathodic protection'),
      { id: 'r-oc', type: 'table', source: 'findings', filter: [{ field: 'class', op: 'contains', value: 'cathodic, cp, anode' }], empty: 'No CP readings were recorded.',
        columns: [{ label: 'Ref', field: 'ref', width: 9 }, { label: 'Location', field: 'location' }, { label: 'CP potential (mV vs Ag/AgCl)', field: 'cpPotential', width: 16 },
          { label: 'Elevation (m)', field: 'elevation', width: 11 }, { label: 'Severity', field: 'severityLabel', width: 11 }] } as Block,
    ] },
  // the Oil & gas and process pack's (2026-11-22)
  { key: 'process-spec', title: 'Equipment specification', description: 'The asset\'s design: code, material, service, design and operating conditions, wall and insulation',
    kind: 'inspection', pack: 'process', defaultFor: ['client', 'internal'], blocks: [
      h('r-ps-h', 'Equipment specification'),
      { id: 'r-ps-f', type: 'fields', columns: 2, rows: rows([['Design code', 'asset.spec.designCode'], ['Material', 'asset.spec.material'],
        ['Service / fluid', 'asset.spec.service'], ['Subclass', 'asset.subClass'], ['Design pressure (barg)', 'asset.spec.designPressure'],
        ['Design temperature (°C)', 'asset.spec.designTemperature'], ['Operating pressure (barg)', 'asset.spec.operatingPressure'],
        ['Operating temperature (°C)', 'asset.spec.operatingTemperature'], ['Nominal wall (mm)', 'asset.spec.nominalThickness'],
        ['Corrosion allowance (mm)', 'asset.spec.corrosionAllowance'], ['Insulation', 'asset.spec.insulation'], ['Year built', 'asset.spec.yearBuilt']]) } as Block,
    ] },
  { key: 'process-thickness', title: 'Thickness readings', description: 'Corrosion and wall loss by CML: measured, nominal and minimum required thickness, metal loss',
    kind: 'inspection', pack: 'process', defaultFor: ['client', 'internal'], blocks: [
      h('r-pt-h', 'Thickness readings'),
      { id: 'r-pt', type: 'table', source: 'findings', filter: [{ field: 'class', op: 'contains', value: 'corrosion, metal loss, wall, thinning, pitting, erosion' }],
        sort: [{ field: 'metalLoss', dir: 'desc' }], empty: 'No corrosion or wall loss was recorded.', columns: [{ label: 'Ref', field: 'ref', width: 8 },
          { label: 'CML', field: 'cml', width: 9 }, { label: 'Location', field: 'location' }, { label: 'Nominal (mm)', field: 'nominalThickness', width: 10 },
          { label: 'Measured (mm)', field: 'wallThickness', width: 10 }, { label: 'tmin (mm)', field: 'minThickness', width: 9 },
          { label: 'Metal loss (%)', field: 'metalLoss', width: 10 }, { label: 'Severity', field: 'severityLabel', width: 10 }] } as Block,
    ] },
  // every pack (1.0.3): thickness readings are taken on any asset, not only process plant
  { key: 'process-cml', title: 'Thickness at each CML', description: 'Wall readings by CML (UT, PAUT): nominal, tmin, previous and this reading, corrosion rates, remaining life, next measurement; PEC screening apart',
    kind: 'inspection', defaultFor: ['client', 'internal'], blocks: [
      h('r-pm-h', 'Thickness at each CML', 1, { when: 'inspection.thicknessRules' }),
      { id: 'r-pm-r', type: 'text', html: '<p>{{inspection.thicknessRules}}</p>', when: 'inspection.thicknessRules' } as Block,
      { id: 'r-pm', type: 'table', source: 'cmls', empty: '', columns: [{ label: 'CML', field: 'name', width: 8 }, { label: 'Component', field: 'component', width: 10 },
        { label: 'Nominal (mm)', field: 'nominal', width: 8 }, { label: 'tmin (mm)', field: 'tmin', width: 7 }, { label: 'Previous (mm)', field: 'previous', width: 8 },
        { label: 'This (mm)', field: 'reading', width: 7 }, { label: 'Method', field: 'method', width: 6 }, { label: 'LT rate (mm/y)', field: 'longRate', width: 8 }, { label: 'ST rate (mm/y)', field: 'shortRate', width: 8 },
        { label: 'Remaining life (y)', field: 'remainingLife', width: 9 }, { label: 'Next', field: 'next', width: 10 }, { label: 'State', field: 'state' }] } as Block,
      // PEC screening (issue #4): apart from the wall readings, never in their rates
      h('r-pm-ph', 'PEC screening', 2, { when: 'pec' }),
      { id: 'r-pm-pt', type: 'text', when: 'pec', html: '<p>Pulsed eddy current, measured through the insulation: an average wall over each footprint, as a share of the nominal. It screens for wall loss and is not used in the corrosion rates above; a wall under 90 % of the nominal, or at tmin, is followed up with UT.</p>' } as Block,
      { id: 'r-pm-p', type: 'table', source: 'pec', when: 'pec', columns: [{ label: 'CML', field: 'name', width: 10 }, { label: 'Component', field: 'component', width: 12 },
        { label: 'Wall (%)', field: 'wallPercent', width: 8 }, { label: 'Wall, average (mm)', field: 'wall', width: 10 }, { label: 'Nominal (mm)', field: 'nominal', width: 9 },
        { label: 'Footprint (mm)', field: 'footprint', width: 9 }, { label: 'Insulation (mm)', field: 'insulation', width: 9 }, { label: 'Follow-up', field: 'followUp' }] } as Block,
    ] },
  { key: 'process-cui', title: 'Corrosion under insulation', description: 'What was found under or at the insulation: its condition and the wall where measured',
    kind: 'inspection', pack: 'process', defaultFor: ['client'], blocks: [
      h('r-pc-h', 'Corrosion under insulation'),
      { id: 'r-pc', type: 'table', source: 'findings', filter: [{ field: 'class', op: 'contains', value: 'insulation, cladding' }], empty: 'No corrosion under insulation was recorded.',
        columns: [{ label: 'Ref', field: 'ref', width: 8 }, { label: 'Location', field: 'location' }, { label: 'Insulation', field: 'insulationCondition', width: 16 },
          { label: 'Measured (mm)', field: 'wallThickness', width: 11 }, { label: 'Metal loss (%)', field: 'metalLoss', width: 11 }, { label: 'Severity', field: 'severityLabel', width: 11 }] } as Block,
    ] },
  { key: 'process-mechanisms', title: 'Damage mechanisms', description: 'The damage mechanisms the inspection looked for (the profile\'s classes), with the standard each comes from, and the standards applied',
    kind: 'inspection', pack: 'process', defaultFor: ['client', 'internal'], blocks: [
      h('r-pd-h', 'Damage mechanisms'),
      t('r-pd-t', '<p>The inspection looked for the damage mechanisms below ({{inspection.profile}}). Each says where it comes from; the number of findings and the worst found are this inspection\'s.</p>'),
      { id: 'r-pd', type: 'table', source: 'classes', columns: [{ label: 'Damage mechanism', field: 'name' }, { label: 'From', field: 'reference' },
        { label: 'Findings', field: 'findings', width: 10 }, { label: 'Worst found', field: 'highest', width: 14 }] } as Block,
      h('r-pd-sh', 'Standards applied', 2, { when: 'standards' }),
      { id: 'r-pd-s', type: 'table', source: 'standards', when: 'standards', columns: [{ label: 'Code', field: 'code', width: 25 }, { label: 'Title', field: 'title' }] } as Block,
      t('r-pd-v', '<p>{{inspection.thicknessValues}}</p>', { when: 'inspection.thicknessValues', size: 'small' }),
    ] },
  { key: 'process-schedule', title: 'Inspection intervals and next due', description: 'Each kind of inspection the asset needs: how often, when last done, when next due; and the next thickness measurement',
    kind: 'inspection', pack: 'process', defaultFor: ['client', 'internal'], blocks: [
      h('r-pn-h', 'Inspection intervals and next due', 1, { when: 'schedule' }),
      { id: 'r-pn', type: 'table', source: 'schedule', when: 'schedule', columns: [{ label: 'Inspection', field: 'title' }, { label: 'Interval', field: 'interval', width: 14 },
        { label: 'Last done', field: 'last', width: 14 }, { label: 'Next due', field: 'next', width: 14 }, { label: 'Interval set by', field: 'basis', width: 22 }] } as Block,
      t('r-pn-th', '<p>The earliest next thickness measurement, from the corrosion rates at the CMLs: {{inspection.thicknessNext}}.</p>', { when: 'inspection.thicknessNext' }),
    ] },
  { key: 'process-conclusions', title: 'Conclusions and recommendations', description: 'What was found in short, then the inspector\'s conclusions and recommendations, written in the report',
    kind: 'inspection', pack: 'process', defaultFor: ['client', 'internal'], blocks: [
      h('r-pz-h', 'Conclusions and recommendations'),
      t('r-pz-t', '<p>{{summary.findings}} findings were recorded; the highest severity found was {{summary.highestSeverity}}.</p>', { when: 'summary.findings' }),
      t('r-pz-b', '<p>CMLs at or below their minimum required thickness: {{inspection.thicknessBelowTmin}}.</p>', { when: 'inspection.thicknessBelowTmin' }),
      t('r-pz-w', '<p><em>The inspector\'s conclusions: whether the equipment is fit for continued service, repairs needed and by when, items for further assessment, and changes to the inspection plan.</em></p>'),
    ] },
  // a section for each pressure vessel, piping system and storage tank (step 3, 2026-11-23): their findings by area
  ...classSection('vessel-cracking', 'Cracking and environmental damage', 'Cracks, wet H₂S damage, high temperature hydrogen attack, fatigue and weld defects',
                  'crack, h₂s, h2s, hydrogen, htha, fatigue, weld', 'No cracking or environmental damage was recorded.'),
  ...classSection('vessel-internals', 'Linings, refractory and internals', 'Lining and refractory damage, deformation and bulging',
                  'lining, refractory, deformation, bulging', 'No damage to linings, refractory or internals was recorded.'),
  ...classSection('vessel-relief', 'Pressure relief devices', 'Defects of the vessel\'s pressure relief devices', 'relief',
                  'No pressure relief device defects were recorded.'),
  ...classSection('piping-points', 'Injection points, mixing points and dead legs', 'Corrosion at the piping\'s local corrosion sites',
                  'injection, mixing, dead-leg, dead leg', 'No corrosion at injection points, mixing points or dead legs was recorded.'),
  ...classSection('piping-supports', 'Supports and soil-to-air interfaces', 'Corrosion and defects at supports, hangers and where the piping enters the ground',
                  'support, hanger, soil', 'No defects at supports or soil-to-air interfaces were recorded.'),
  ...classSection('piping-joints', 'Flanges, bolting and vibration', 'Flange leaks, bolting defects, vibration and fatigue',
                  'flange, bolting, vibration, fatigue', 'No flange, bolting or vibration defects were recorded.'),
  ...classSection('tank-shell', 'Shell and nozzles', 'The shell\'s corrosion, distortion and welds, and its nozzles and appurtenances',
                  'shell, nozzle, appurtenance, weld', 'No shell or nozzle defects were recorded.'),
  ...classSection('tank-bottom', 'Bottom and foundation', 'Bottom corrosion, MIC, settlement, foundation and chime',
                  'bottom, settlement, foundation, chime, microbiolog', 'No bottom or foundation defects were recorded.'),
  ...classSection('tank-roof', 'Roof and seals', 'Roof corrosion, floating roof and seal defects', 'roof, seal', 'No roof or seal defects were recorded.'),
  ...classSection('tank-bund', 'Lining, coating and bund', 'Lining and coating breakdown, and the bund', 'lining, coating, bund',
                  'No lining, coating or bund defects were recorded.'),
  { key: 'details', title: 'Findings in detail', description: 'Each finding above the lowest severity level: its details, measurements and pictures',
    kind: 'inspection', defaultFor: ['client', 'internal'], blocks: [h('r-det-hh', 'Findings in detail', 1, { when: 'findings' }), FINDINGS_DETAIL] },
  { key: 'recommendations', title: 'Recommendations', description: 'What was decided about the defects: the action, when, why, and where it stands',
    kind: 'inspection', defaultFor: ['client', 'internal'], blocks: [
      h('r-rc-h', 'Recommendations', 1, { when: 'recommendations' }),
      { id: 'r-rc-t', type: 'table', source: 'recommendations', when: 'recommendations', columns: [
        { label: 'Findings', field: 'refs', width: 12 }, { label: 'Defect', field: 'defects', width: 18 }, { label: 'Action', field: 'action', width: 16 },
        { label: 'When', field: 'when', width: 16 }, { label: 'Why', field: 'reason' }, { label: 'Status', field: 'status', width: 12 }] } as Block,
    ] },
  { key: 'gallery', title: 'Picture gallery', description: 'The findings\' pictures in a grid', kind: 'inspection', defaultFor: [], blocks: [
      h('r-ga-h', 'Pictures', 1, { when: 'findings' }),
      { id: 'r-ga', type: 'gallery', source: 'findings', columns: 3, mode: 'crop', heightMm: 40, caption: true, limit: 24 } as Block,
    ] },
  { key: 'changes', title: 'Changes since the previous inspection', description: 'What is new, worse, better or gone since the last sealed inspection',
    kind: 'inspection', defaultFor: ['client'], blocks: [
      h('r-ch-h', 'Changes since the previous inspection', 1, { when: 'summary.previousInspection' }),
      t('r-ch-t', '<p>Compared with {{summary.previousInspection}} ({{summary.previousDate}}): {{summary.newFindings}} new, {{summary.worseFindings}} worse, '
        + '{{summary.betterFindings}} better and {{summary.resolvedFindings}} not found again.</p>', { when: 'summary.previousInspection' }),
      { id: 'r-ch-c', type: 'chart', chart: 'severity-history', heightMm: 55, when: 'summary.previousInspection' } as Block,
    ] },
  { key: 'classes', title: 'Defect classes and standards', description: 'The defect classes used, their severity levels, and the standards followed',
    kind: 'inspection', defaultFor: ['client'], blocks: [
      h('r-cs-h', 'Defect classes'),
      { id: 'r-cs-t', type: 'table', source: 'classes', columns: [{ label: 'Class', field: 'name' }, { label: 'Severity levels', field: 'levels' },
        { label: 'Findings', field: 'findings', width: 12 }] } as Block,
      h('r-cs-sh', 'Standards', 2, { when: 'standards' }),
      { id: 'r-cs-s', type: 'table', source: 'standards', when: 'standards', columns: [{ label: 'Code', field: 'code', width: 25 }, { label: 'Title', field: 'title' }] } as Block,
      t('r-cs-v1', '<p>{{inspection.thermalValues}}</p>', { when: 'inspection.thermalValues', size: 'small' }),
      t('r-cs-v2', '<p>{{inspection.thicknessValues}}</p>', { when: 'inspection.thicknessValues', size: 'small' }),
    ] },
  { key: 'by-severity', title: 'Findings by severity', description: 'The findings in three tables: severe, moderate, minor', kind: 'inspection', defaultFor: [], blocks: [
      h('r-bs-h', 'Findings by severity'),
      ...([[3, 'Severe', 'eq'], [2, 'Moderate', 'eq'], [1, 'Minor', 'lte']] as [number, string, string][]).flatMap(([v, label, op]) => [
        h(`r-bs-h${v}`, `${label} findings`, 2),
        { id: `r-bs-t${v}`, type: 'table', source: 'findings', filter: [{ field: 'severity', op, value: v }], empty: `No ${label.toLowerCase()} findings.`, columns: [
          { label: 'Ref', field: 'ref', width: 10 }, { label: 'Defect class', field: 'class' }, { label: 'Location', field: 'location' }, { label: 'Note', field: 'note' }] } as Block]),
    ] },
  { key: 'per-tag', title: 'A section per tag', description: 'For each asset tag with findings (a string, a blade, a deck…): its findings and their pictures',
    kind: 'inspection', defaultFor: [], blocks: [
      h('r-pt-h', 'Findings by location', 1, { when: 'tags' }),
      { id: 'r-pt', type: 'repeat', source: 'tags', blocks: [
        h('r-pt-th', '{{tag.name}}', 2),
        t('r-pt-tt', '<p>{{tag.findings}} findings: {{tag.severe}} severe, {{tag.moderate}} moderate, {{tag.minor}} minor.</p>'),
        { id: 'r-pt-tab', type: 'table', source: 'findings', columns: [{ label: 'Ref', field: 'ref', width: 10 }, { label: 'Defect class', field: 'class' },
          { label: 'Severity', field: 'severityLabel', width: 16 }, { label: 'Note', field: 'note' }] } as Block,
        { id: 'r-pt-g', type: 'gallery', source: 'findings', columns: 3, mode: 'crop', heightMm: 38, caption: true, limit: 12 } as Block,
      ] } as Block,
    ] },
  { key: 'per-view', title: 'A section per saved view', description: 'For each saved view of Review (e.g. “Leading edge”, “Hot spots to repair”): its findings and their pictures. Filter it by name to keep one',
    kind: 'inspection', defaultFor: [], blocks: [
      { id: 'r-pv', type: 'repeat', source: 'views', blocks: [
        h('r-pv-h', '{{view.name}}', 1),
        t('r-pv-t', '<p>{{view.findings}} findings ({{view.highest}} at worst).</p>'),
        { id: 'r-pv-g', type: 'gallery', source: 'findings', columns: 2, mode: 'crop', heightMm: 50, caption: true, limit: 24 } as Block,
      ] } as Block,
    ] },
  { key: 'equipment', title: 'Equipment used', description: 'The cameras, drones and other equipment used, with their calibration on the day',
    kind: 'inspection', defaultFor: ['client'], blocks: [
      h('r-eq-h', 'Equipment used'),
      { id: 'r-eq', type: 'table', source: 'equipment', empty: 'No equipment was recorded for this inspection.', columns: [
        { label: 'Equipment', field: 'name' }, { label: 'Kind', field: 'kind', width: 12 }, { label: 'Serial', field: 'serial', width: 14 },
        { label: 'Used for', field: 'usedFor' }, { label: 'Specifications', field: 'specifications' }, { label: 'Calibration', field: 'calibration' }] } as Block,
    ] },
  { key: 'data-sets', title: 'Data collected', description: 'Each data set: where its data came from, how much, and the equipment used',
    kind: 'inspection', defaultFor: [], blocks: [
      h('r-ds-h', 'Data collected'),
      { id: 'r-ds', type: 'table', source: 'dataSets', empty: 'No data sets.', columns: [
        { label: 'Data set', field: 'name' }, { label: 'Source', field: 'source', width: 18 }, { label: 'Images and videos', field: 'items', width: 12 },
        { label: 'Equipment', field: 'equipment' }] } as Block,
    ] },
  { key: 'conditions', title: 'Conditions during the inspection', description: 'The weather each data set was captured in, checked against the inspection\'s limits',
    kind: 'inspection', defaultFor: ['client'], blocks: [
      h('r-cd-h', 'Conditions during the inspection'),
      { id: 'r-cd', type: 'table', source: 'conditions', empty: 'No data sets, or no weather data for them.', columns: [
        { label: 'Data set', field: 'name' }, { label: 'Captured', field: 'captured', width: 20 }, { label: 'Air', field: 'air', width: 9 },
        { label: 'Wind', field: 'wind', width: 14 }, { label: 'Cloud', field: 'cloud', width: 7 }, { label: 'Irradiance', field: 'irradiance', width: 11 },
        { label: 'Rain', field: 'rain', width: 12 }, { label: 'Limits', field: 'state' }] } as Block,
      t('r-cd-n', '<p>{{inspection.conditionsCredit}}</p>', { when: 'inspection.conditionsCredit', size: 'small' }),
    ] },
  { key: 'team', title: 'Inspection team', description: 'Who did the inspection, and their roles', kind: 'inspection', defaultFor: ['client', 'internal'], blocks: [
      h('r-tm-h', 'Inspection team'),
      { id: 'r-tm', type: 'table', source: 'team', empty: 'No team members.', columns: [{ label: 'Name', field: 'name' }, { label: 'Role', field: 'role' },
        { label: 'Organisation', field: 'organisation' }] } as Block,
    ] },
  { key: 'signoff', title: 'Sign-off', description: 'Who reviewed and approved it, and who receives it', kind: 'inspection', defaultFor: ['client'], blocks: [
      { id: 'r-so-h', type: 'heading', text: 'Document control', level: 1, numbered: false },
      { id: 'r-so-a', type: 'table', source: 'approvals', empty: 'Not yet reviewed or approved.', columns: [{ label: '', field: 'role', width: 16 },
        { label: 'Name', field: 'name' }, { label: 'Qualification', field: 'qualification' }, { label: 'Date', field: 'date', width: 14 }] } as Block,
      { id: 'r-so-d', type: 'table', source: 'distribution', when: 'distribution', columns: [{ label: 'Sent to', field: 'name' }, { label: 'Organisation', field: 'organisation' }] } as Block,
    ] },

  // daily reports
  { key: 'day-work', title: 'The work and the people', description: 'Project, work permit, site, and the person in charge', kind: 'daily', defaultFor: ['client', 'internal'], blocks: [
      { id: 'r-dw', type: 'fields', columns: 2, rows: rows([['Project description', 'day.description'], ['Work permit No', 'day.workPermit'], ['Work site', 'day.workSite'],
        ['Location', 'day.location'], ['Person in charge', 'day.personnelName'], ['Company', 'day.personnelCompany']]) } as Block,
    ] },
  { key: 'day-progress', title: 'Weather, progress and plan', description: 'The weather, what was done, and what is next', kind: 'daily', defaultFor: ['client', 'internal'], blocks: [
      h('r-dp-w', 'Weather conditions', 2, { numbered: false, when: 'day.weather' }), t('r-dp-wt', '<p>{{day.weather}}</p>', { when: 'day.weather' }),
      h('r-dp-p', 'Progress achieved', 2, { numbered: false }), t('r-dp-pt', '<p>{{day.progress}}</p>'),
      h('r-dp-n', 'Planned for the next 24 hours', 2, { numbered: false }), t('r-dp-nt', '<p>{{day.next24h}}</p>'),
    ] },
  { key: 'day-time', title: 'Time log', description: 'What happened when', kind: 'daily', defaultFor: ['internal'], blocks: [
      h('r-dt-h', 'Time log', 2, { numbered: false }),
      { id: 'r-dt', type: 'table', source: 'timeLog', empty: 'No entries.', columns: [{ label: 'Time', field: 'time', width: 14 }, { label: 'What happened', field: 'description' },
        { label: 'Comment', field: 'comment' }] } as Block,
    ] },
  { key: 'day-crew', title: 'Crew and hours', description: 'Who worked, and the total hours', kind: 'daily', defaultFor: ['client', 'internal'], blocks: [
      h('r-dc-h', 'Crew', 2, { numbered: false }),
      { id: 'r-dc', type: 'table', source: 'crew', empty: 'No crew recorded.', columns: [{ label: 'Name', field: 'name' }, { label: 'Company', field: 'company' },
        { label: 'Role', field: 'role' }, { label: 'Hours', field: 'hours', width: 12 }] } as Block,
      t('r-dc-t', '<p><strong>Total hours: {{day.totalHours}}</strong></p>', { align: 'right', when: 'day.totalHours' }),
    ] },
  { key: 'day-safety', title: 'Safety', description: 'Incidents, near misses and notes', kind: 'daily', defaultFor: ['client', 'internal'], blocks: [
      h('r-ds-h', 'Safety', 2, { numbered: false }),
      { id: 'r-ds', type: 'fields', columns: 2, rows: rows([['Incidents', 'day.safetyIncidents'], ['Near misses', 'day.nearMisses']]) } as Block,
      t('r-ds-n', '<p>{{day.safetyNotes}}</p>', { when: 'day.safetyNotes' }),
    ] },
  { key: 'day-findings', title: 'The day\'s findings', description: 'Counted by class and severity, with a link and QR code to them on the platform',
    kind: 'daily', defaultFor: ['client', 'internal'], blocks: [
      h('r-df-h', 'Findings recorded this day', 2, { numbered: false }),
      { id: 'r-df', type: 'table', source: 'dayFindings', empty: 'No findings recorded this day.', columns: [{ label: 'Defect class', field: 'class' },
        { label: 'Severity', field: 'severityLabel', width: 20 }, { label: 'Findings', field: 'count', width: 14 }] } as Block,
      { id: 'r-df-w', type: 'columns', when: 'day.findingsLink', columns: [
        { width: 84, blocks: [t('r-df-wt', '<p>They are on deepdive, shown for this day: {{day.findingsLink}}</p>', { size: 'small' })] },
        { width: 16, blocks: [{ id: 'r-df-q', type: 'image', field: 'day.findingsQr', heightMm: 18, align: 'right', when: 'day.findingsQr' } as Block] }] } as Block,
    ] },
  { key: 'day-attention', title: 'Needing immediate attention', description: 'Findings the author marks, with a note and a link to each (only when there are any)',
    kind: 'daily', defaultFor: ['client', 'internal'], blocks: [
      h('r-da-h', 'Needing immediate attention', 2, { numbered: false, when: 'attention', tone: 'primary' }),
      { id: 'r-da', type: 'table', source: 'attention', when: 'attention', columns: [{ label: 'Ref', field: 'ref', width: 10 }, { label: 'Defect class', field: 'class' },
        { label: 'Location', field: 'location' }, { label: 'Note', field: 'note' }, { label: 'On deepdive', field: 'link', width: 12 }] } as Block,
    ] },
  { key: 'day-signoff', title: 'Review and approval', description: 'Who wrote, reviewed and approved it', kind: 'daily', defaultFor: ['client', 'internal'], blocks: [
      h('r-dso-h', 'Review and approval', 2, { numbered: false }),
      { id: 'r-dso', type: 'fields', columns: 2, rows: rows([['Written by', 'day.author'], ['Status', 'day.status'], ['Reviewer', 'day.reviewer'],
        ['Reviewed on', 'day.reviewed'], ['Approver', 'day.approver'], ['Approved on', 'day.approved']]) } as Block,
    ] },
];

/** The recipes, their blocks checked as a template's would be. */
export const RECIPES: Recipe[] = RAW.map(r => ({ ...r, blocks: normaliseTemplate({ title: r.title, kind: r.kind, body: r.blocks }).body }));
export const RECIPE_OF = new Map(RECIPES.map(r => [r.key, r]));

/** A copy of blocks with new ids (prefix), so a recipe can go into a template more than once. */
export function withIds(blocks: Block[], prefix: string): Block[] {
  const copy = JSON.parse(JSON.stringify(blocks));
  const renew = (b: any) => {
    b.id = `${prefix}${b.id}`;
    if (Array.isArray(b.blocks)) { b.blocks.forEach(renew); }
    if (b.type === 'columns' && Array.isArray(b.columns)) { b.columns.forEach((c: any) => (c.blocks || []).forEach(renew)); }
  };
  copy.forEach(renew);
  return copy;
}

export interface WizardAnswers { kind?: string, audience?: string, sections?: string[], cover?: string, primary?: string, title?: string }

/** A template from the wizard's answers: the starter's brand (its cover layout, the colour chosen), the sections
 *  chosen in the recipes' order. */
export function templateFromAnswers(a: WizardAnswers): ReportTemplate {
  const kind = a?.kind === 'daily' ? 'daily' : 'inspection';
  const base = STARTER_OF.get(kind === 'daily' ? 'daily' : 'standard')!.template;
  const brand: any = JSON.parse(JSON.stringify(base.brand));
  if (kind === 'inspection') {
    const cover = a?.cover === 'none' ? null : COVER_LAYOUTS.find(c => c.key === (a?.cover || 'classic')) || COVER_LAYOUTS[0];
    brand.cover = cover ? cover.cover : [];
    brand.coverFoot = cover ? cover.coverFoot : [];
    brand.coverStyle = cover ? cover.coverStyle : {};
  }
  if (typeof a?.primary === 'string' && /^#[0-9a-fA-F]{6}$/.test(a.primary)) { brand.colours.primary = a.primary.toLowerCase(); brand.colours.accent = a.primary.toLowerCase(); }
  if (a?.audience === 'internal') { delete brand.confidentiality; }
  const chosen = new Set(Array.isArray(a?.sections) ? a.sections.map(String) : RECIPES.filter(r => r.kind === kind && r.defaultFor.includes('client')).map(r => r.key));
  const body = RECIPES.filter(r => r.kind === kind && chosen.has(r.key)).flatMap(r => withIds(r.blocks, `${r.key}-`));
  if (kind === 'daily' && chosen.has('day-signoff')) {
    // the verification block of the daily starter, at the end
    const verify = base.body.find(b => b.id === 'verify');
    if (verify) { body.push(JSON.parse(JSON.stringify(verify))); }
  }
  const title = String(a?.title || '').trim().slice(0, 160) || (kind === 'daily' ? 'Daily report' : 'Inspection report');
  return normaliseTemplate({ kind, title, description: 'Built with the template wizard', brand, body });
}

/** Each industry pack's starter (P3): the usual sections with the pack's own, for a client. */
const PACK_STARTERS: { pack: string, key: string, title: string, sections: string[] }[] = [
  { pack: 'solar', key: 'solar', title: 'Solar PV inspection report', sections: ['solar-thermal', 'solar-per-string'] },
  { pack: 'wind', key: 'wind', title: 'Wind turbine inspection report', sections: ['wind-per-blade', 'wind-damage'] },
  { pack: 'offshore', key: 'offshore', title: 'Offshore structure inspection report', sections: ['offshore-anomalies', 'offshore-wall', 'offshore-cp'] },
  { pack: 'process', key: 'process', title: 'Process equipment inspection report', sections: ['process-spec', 'process-cml', 'process-thickness', 'process-cui'] },
];
for (const ps of PACK_STARTERS) {
  const t = templateFromAnswers({ kind: 'inspection', audience: 'client', cover: 'classic', title: ps.title,
    sections: ['contents', 'introduction', 'asset', 'client', 'summary', ...ps.sections, 'details', 'classes', 'equipment', 'team', 'signoff'] });
  addStarter({ key: ps.key, basedOn: `the ${ps.pack} industry pack`, pack: ps.pack,
               template: { ...t, description: `The usual sections and the ${ps.pack} pack's own: ${ps.sections.map(k => RECIPE_OF.get(k)?.title).join(', ')}.` } });
}

/**
 * A starter per kind of process equipment (step 3, 2026-11-23): the sections a report of that equipment usually has,
 * in their usual order. Laid out from common practice, not from the codes' text (no licensed copies yet); an
 * organisation changes them like any template.
 */
const PROCESS_COMMON_START = ['contents', 'introduction', 'asset', 'process-spec', 'client', 'summary', 'process-mechanisms', 'per-tag'];
const PROCESS_COMMON_END = ['process-cml', 'process-thickness', 'process-cui', 'changes', 'details', 'process-schedule', 'process-conclusions', 'equipment', 'team', 'signoff'];
const CLASS_STARTERS: { key: string, title: string, classes: string[], sections: string[] }[] = [
  { key: 'process-vessel', title: 'Pressure vessel inspection report', classes: ['pressure-vessel'], sections: ['vessel-cracking', 'vessel-internals', 'vessel-relief'] },
  { key: 'process-piping', title: 'Piping inspection report', classes: ['piping-system'], sections: ['piping-points', 'piping-supports', 'piping-joints'] },
  { key: 'process-tank', title: 'Storage tank inspection report', classes: ['storage-tank'], sections: ['tank-shell', 'tank-bottom', 'tank-roof', 'tank-bund'] },
];
for (const cs of CLASS_STARTERS) {
  const sections = [...PROCESS_COMMON_START, ...cs.sections, ...PROCESS_COMMON_END];
  const t = templateFromAnswers({ kind: 'inspection', audience: 'client', cover: 'classic', title: cs.title, sections });
  // templateFromAnswers keeps the recipes' order: put them in this one
  const order = new Map(sections.map((k, i) => [k, i]));
  // its specification: its own kind's fields (a tank's diameter and capacity, a line's size and schedule)
  const spec: Block[] = [h(`${cs.key}-spec-h`, 'Equipment specification'), { id: `${cs.key}-spec`, type: 'fields', columns: 2, rows: [
    ...specFieldsOf(cs.classes[0]).map(f => ({ label: `${f.label}${f.unit ? ` (${f.unit})` : ''}`, field: `asset.spec.${f.key}` })),
    { label: 'Subclass', field: 'asset.subClass' }] } as Block];
  const body = RECIPES.filter(r => order.has(r.key) && r.kind === 'inspection').sort((a, b) => order.get(a.key)! - order.get(b.key)!)
    .flatMap(r => r.key === 'process-spec' ? spec : withIds(r.blocks, `${r.key}-`));
  addStarter({ key: cs.key, basedOn: 'the Oil & gas and process industry pack', pack: 'process', classes: cs.classes,
               template: normaliseTemplate({ ...t, body, description: `For ${cs.title.replace(/ inspection report$/, '').toLowerCase()}s: the usual sections, `
                 + `the equipment's own (${cs.sections.map(k => RECIPE_OF.get(k)?.title).join(', ')}), thickness at each CML, intervals and conclusions.` }) });
}
