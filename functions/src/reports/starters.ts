/**
 * The templates organisations start from (the reports plan, R1): the Word templates the retired Word engine filled
 * (New-Default-template.docx and Default-template.docx) as HTML templates. Same
 * cover, running header, confidentiality footer, contents and asset / company / contact tables, with the Word
 * placeholders mapped onto the catalogue (fields.ts LEGACY_FIELDS). The Word default's product introduction (about
 * the platform itself) is replaced by an introduction to the inspection, which reports to clients need.
 */
import { Block, ReportTemplate, normaliseTemplate } from './template';

let n = 0;
const id = (p: string) => `${p}${++n}`;
const h = (text: string, level: 1 | 2 | 3 = 1, numbered = true): Block => ({ id: id('h'), type: 'heading', text, level, numbered });
const text = (html: string, extra: any = {}): Block => ({ id: id('t'), type: 'text', html, ...extra });
const fields = (columns: 1 | 2, rows: [string, string][]): Block => ({ id: id('f'), type: 'fields', columns, rows: rows.map(([label, field]) => ({ label, field })) });
const logo = (field: string, heightMm: number, align: 'left' | 'center' | 'right' = 'center'): Block => ({ id: id('i'), type: 'image', field, heightMm, align, when: field });

const CONFIDENTIAL = 'None of the contents of this document shall be disclosed, except to those directly concerned with the subject, and no part of '
  + 'this document may be reproduced or transmitted in any way or stored in any retrieval system without the prior written permission of the Asset Owner.';

const WORD_BLUE = { primary: '#2f5496', accent: '#2f5496', ink: '#1d1d24', muted: '#5c5f6b', line: '#9a9ca6', tableHead: '#e8edf6', tableHeadInk: '#1d1d24' };

const REVISIONS: Block = { id: 'revisions', type: 'table', source: 'revisions', columns: [
  { label: 'Rev', field: 'rev', width: 8 }, { label: 'Date', field: 'date', width: 15 }, { label: 'Description', field: 'description', width: 20 },
  { label: 'Author', field: 'author' }, { label: 'Reviewer', field: 'reviewer' }, { label: 'Approver', field: 'approver' }] };

/** Document control (the reports plan, R4): who approved and reviewed it, who receives it. */
const DOCUMENT_CONTROL: Block[] = [
  { id: 'dc-h', type: 'heading', text: 'Document control', level: 1, numbered: false },
  { id: 'dc-approvals', type: 'table', source: 'approvals', empty: 'Not yet reviewed or approved.', columns: [
    { label: '', field: 'role', width: 16 }, { label: 'Name', field: 'name' }, { label: 'Organisation', field: 'organisation' },
    { label: 'Qualification', field: 'qualification' }, { label: 'Date', field: 'date', width: 14 }] },
  { id: 'dc-dist-h', type: 'heading', text: 'Distribution', level: 2, numbered: false, when: 'distribution' },
  { id: 'dc-dist', type: 'table', source: 'distribution', columns: [
    { label: 'Name', field: 'name' }, { label: 'Organisation', field: 'organisation' }, { label: 'Copies', field: 'copies', width: 14 }] },
];
/** At the foot of the cover: the revisions, and how to check the report is the one issued. */
const VERIFY: Block = { id: 'verify', type: 'columns', when: 'report.verifyUrl', columns: [
  { width: 15, blocks: [{ id: 'verify-qr', type: 'image', field: 'report.qr', heightMm: 20, when: 'report.qr' }] },
  { width: 85, blocks: [{ id: 'verify-t', type: 'text', size: 'small', html: '<p>Check this report is the one issued, and whether it is still current: '
    + '<a href="{{report.verifyUrl}}">{{report.verifyUrl}}</a> (code {{report.verifyCode}}).</p>' }] }] };

const RUNNING_HEADER: Block[] = [{ id: 'header', type: 'columns', boxed: true, columns: [
  { width: 16, blocks: [logo('client.logo', 11)] },
  { width: 38, blocks: [text('<p>{{inspection.name}}</p>', { align: 'center' })] },
  { width: 30, blocks: [fields(1, [['Doc No', 'report.documentNumber'], ['Rev', 'report.revision'], ['Date', 'report.date']])] },
  { width: 16, blocks: [logo('org.logo', 11)] },
] }];

const STANDARD = {
  kind: 'inspection', title: 'Standard inspection report',
  description: 'From the Word default template: cover with logos and revision table, contents, introduction, the asset, company and contact '
    + 'details, findings and the inspection team.',
  brand: {
    colours: WORD_BLUE, fonts: { body: 'Liberation Sans', heading: 'Liberation Sans', sizePt: 10 },
    page: { size: 'A4', orientation: 'portrait', marginsMm: { top: 34, right: 18, bottom: 26, left: 18 } },
    cover: [
      { id: 'cover-top', type: 'columns', boxed: true, columns: [
        { width: 22, blocks: [logo('org.logo', 14)] },
        { width: 48, blocks: [text('<p>{{inspection.name}}</p>', { align: 'center' })] },
        { width: 30, blocks: [fields(1, [['Project No', 'report.projectNumber'], ['Document No', 'report.documentNumber']])] },
      ] },
      { id: 'cover-gap', type: 'spacer', heightMm: 48 },
      logo('client.logo', 32),
      { id: 'cover-gap2', type: 'spacer', heightMm: 6 },
      { id: 'cover-title', type: 'box', align: 'center', padMm: 14, minHeightMm: 60, blocks: [
        text('<p>{{inspection.name}}</p>', { align: 'center', size: 'large' }),
        text('<p>{{report.title}}</p>', { align: 'center', when: 'report.title' }),
        text('<p>{{asset.name}} · {{site.name}}</p>', { align: 'center' }),
        text('<p>{{client.name}}</p>', { align: 'center', when: 'client.name' }),
      ] },
    ],
    coverFoot: [REVISIONS, VERIFY],
    header: RUNNING_HEADER,
    footer: [],
    confidentiality: CONFIDENTIAL,
    pageNumbers: true, locale: 'en-GB',
  },
  body: [
    { id: 'toc', type: 'toc', title: 'Table of Contents', depth: 2 },
    ...DOCUMENT_CONTROL,
    { id: 'dc-pb', type: 'page-break' },
    h('Introduction'),
    text('<p>This report presents the results of the {{inspection.type}} of {{asset.name}} at {{site.name}}, carried out by {{org.name}} '
      + 'for {{client.name}} ({{inspection.dates}}).</p>'
      + '<p>Replace or extend this introduction with the purpose of the inspection, the scope agreed with the client and any limitations.</p>'),
    { ...h('Scope of work', 2), when: 'inspection.scope' },
    text('{{inspection.scope}}', { when: 'inspection.scope' }),
    h('Asset being inspected'),
    h('Asset information', 2),
    fields(2, [['Asset ID', 'asset.ref'], ['Asset number', 'asset.number'], ['Asset name', 'asset.name'], ['Country', 'asset.country'],
      ['Industry', 'asset.industry'], ['Date of commissioning', 'asset.commissioned'], ['Equipment class', 'asset.class'],
      ['Equipment sub-class', 'asset.subClass'], ['Latitude', 'asset.latitude'], ['Longitude', 'asset.longitude'], ['Location', 'asset.location']]),
    h('Company information', 2),
    fields(2, [['Company name', 'client.name'], ['Address', 'client.address'], ['City', 'client.city'], ['State', 'client.state'],
      ['Country', 'client.country'], ['Postcode', 'client.zip'], ['Phone', 'client.phone']]),
    h('Contact information', 2),
    fields(2, [['Contact name', 'asset.contactName'], ['Email', 'asset.contactEmail'], ['Mobile', 'asset.mobileContact'],
      ['Work phone', 'asset.workContact'], ['Location', 'asset.location'], ['Department', 'asset.department']]),
    h('Findings'),
    text('<p>{{summary.findings}} findings were recorded ({{summary.bySeverity}}); {{summary.openFindings}} are still open. '
      + 'The most severe is {{summary.highestSeverity}}.</p>', { when: 'summary.findings' }),
    { id: 'findings', type: 'table', source: 'findings', empty: 'No findings were recorded.', columns: [
      { label: 'Ref', field: 'ref', width: 9 }, { label: 'Defect class', field: 'class', width: 20 }, { label: 'Severity', field: 'severityLabel', width: 13 },
      { label: 'Status', field: 'status', width: 11 }, { label: 'Location', field: 'location', width: 20 }, { label: 'Note', field: 'note' }] },
    { id: 'gallery', type: 'gallery', source: 'findings', columns: 3, mode: 'crop', heightMm: 40, caption: true, limit: 12,
      filter: [{ field: 'severity', op: 'gte', value: 2 }] },
    { ...h('Changes since the previous inspection'), id: 'chg-h', when: 'summary.previousInspection' },
    text('<p>Compared with {{summary.previousInspection}} ({{summary.previousDate}}): {{summary.newFindings}} new, {{summary.worseFindings}} worse, '
      + '{{summary.sameFindings}} unchanged and {{summary.betterFindings}} better; {{summary.resolvedFindings}} not found again.</p>', { id: 'chg-t', when: 'summary.previousInspection' }),
    { id: 'chg-chart', type: 'chart', chart: 'severity-history', heightMm: 55, when: 'summary.previousInspection' },
    { id: 'chg-hist', type: 'table', source: 'history', when: 'summary.previousInspection', columns: [
      { label: 'Inspection', field: 'name' }, { label: 'Date', field: 'date', width: 16 }, { label: 'Findings', field: 'findings', width: 12 },
      { label: 'Severe', field: 'severe', width: 11 }, { label: 'Moderate', field: 'moderate', width: 12 }, { label: 'Minor', field: 'minor', width: 11 }] },
    { ...h('Not found again', 2), id: 'res-h', when: 'resolved' },
    { id: 'res', type: 'table', source: 'resolved', columns: [
      { label: 'Ref then', field: 'ref', width: 14 }, { label: 'Defect class', field: 'class' }, { label: 'Severity then', field: 'severityLabel', width: 18 }] },
    { ...h('Findings in detail'), id: 'det-h', when: 'findings' },
    text('<p>Each finding above the lowest severity level: its details and measurements, its pictures, and the same spot at the previous inspection.</p>',
      { id: 'det-t', when: 'findings' }),
    { id: 'det', type: 'repeat', source: 'findings', filter: [{ field: 'severity', op: 'gte', value: 2 }], limit: 200, blocks: [
      { id: 'det-fh', type: 'heading', text: '{{finding.ref}} · {{finding.class}}', level: 2, numbered: true },
      { id: 'det-f', type: 'fields', columns: 2, rows: [{ label: 'Severity', field: 'finding.severityLabel' }, { label: 'Status', field: 'finding.status' },
        { label: 'Location', field: 'finding.location' }, { label: 'Since the previous inspection', field: 'finding.change' },
        { label: 'ΔT (°C)', field: 'finding.deltaT' }, { label: 'Length (mm)', field: 'finding.length' },
        // whatever sized it (a PAUT indication's length and through-wall height …); rows a finding hasn't are left out
        { label: 'Measurements', field: 'finding.measurements' }] },
      { id: 'det-img', type: 'finding-image', mode: 'crop', with: 'twin', heightMm: 62, caption: true, outline: true },
      { id: 'det-prev', type: 'finding-image', mode: 'crop', with: 'previous', heightMm: 55, caption: true, outline: true, when: 'finding.previousSeverity' },
      { id: 'det-note', type: 'text', html: '<p>{{finding.note}}</p>', when: 'finding.note' },
    ] },
    // thickness readings (UT, PAUT, PEC), when the inspection has some (1.0.3)
    { ...h('Wall thickness'), id: 'th-h', when: 'cmls' },
    { id: 'th-r', type: 'text', html: '<p>{{inspection.thicknessRules}}</p>', when: 'inspection.thicknessRules' },
    { id: 'th', type: 'table', source: 'cmls', columns: [{ label: 'CML', field: 'name', width: 12 }, { label: 'Component', field: 'component', width: 13 },
      { label: 'Nominal (mm)', field: 'nominal', width: 8 }, { label: 'tmin (mm)', field: 'tmin', width: 7 }, { label: 'Previous (mm)', field: 'previous', width: 8 },
      { label: 'This (mm)', field: 'reading', width: 7 }, { label: 'Method', field: 'method', width: 7 }, { label: 'Remaining life (y)', field: 'remainingLife', width: 9 },
      { label: 'Next', field: 'next', width: 10 }, { label: 'State', field: 'state' }] },
    { ...h('PEC screening', 2), id: 'th-ph', when: 'pec' },
    { id: 'th-p', type: 'table', source: 'pec', columns: [{ label: 'CML', field: 'name', width: 14 }, { label: 'Wall (%)', field: 'wallPercent', width: 9 },
      { label: 'Wall, average (mm)', field: 'wall', width: 11 }, { label: 'Nominal (mm)', field: 'nominal', width: 9 }, { label: 'Footprint (mm)', field: 'footprint', width: 10 },
      { label: 'Insulation (mm)', field: 'insulation', width: 10 }, { label: 'Follow-up', field: 'followUp' }] },
    h('Inspection team'),
    { id: 'team', type: 'table', source: 'team', empty: 'No team members.', columns: [
      { label: 'Name', field: 'name' }, { label: 'Role', field: 'role' }, { label: 'Organisation', field: 'organisation' }] },
  ],
};

const SHORT = {
  kind: 'inspection', title: 'Short inspection report',
  description: 'From the Word template Default-template.docx: cover, asset information, contents and the findings table.',
  brand: {
    ...STANDARD.brand,
    cover: [
      { id: 'cover-top', type: 'columns', boxed: true, columns: [
        { width: 24, blocks: [{ id: 'logos', type: 'columns', columns: [{ blocks: [logo('org.logo', 12)] }, { blocks: [logo('client.logo', 12)] }] }] },
        { width: 46, blocks: [text('<p>{{inspection.name}}</p>', { align: 'center' })] },
        { width: 30, blocks: [fields(1, [['Project No', 'report.projectNumber'], ['Document No', 'report.documentNumber']])] },
      ] },
      { id: 'cover-gap', type: 'spacer', heightMm: 70 },
      { id: 'cover-title', type: 'box', align: 'center', padMm: 16, minHeightMm: 60, blocks: [text('<p>{{inspection.name}}</p>', { align: 'center', size: 'large' })] },
    ],
  },
  body: [
    h('Asset Information', 2, false),
    fields(2, [['Asset ID', 'asset.ref'], ['Asset number', 'asset.number'], ['Asset name', 'asset.name'], ['Country', 'asset.country']]),
    { id: 'toc', type: 'toc', title: 'Table of Contents', depth: 2 },
    h('Findings'),
    { id: 'findings', type: 'table', source: 'findings', empty: 'No findings were recorded.', columns: [
      { label: 'Ref', field: 'ref', width: 10 }, { label: 'Defect class', field: 'class' }, { label: 'Severity', field: 'severityLabel', width: 16 },
      { label: 'Location', field: 'location' }] },
  ],
};

/**
 * The daily report (R6), from the daily HTML template used so far (dev/seed/templates/default/DailyReport-template.html):
 * a header with the logo, report number, project, date and client on every page; the work, the people, the day, the
 * crew and safety. Findings aren't repeated: the day's are counted, with where they are on the platform, and those
 * marked for immediate attention are listed with links to them.
 */
const DAILY = {
  kind: 'daily', title: 'Daily report',
  description: 'From the daily report template used so far: the day\'s work, crew, safety and planning; the day\'s findings counted, with a link to them on the platform.',
  brand: {
    colours: WORD_BLUE, fonts: { body: 'Liberation Sans', heading: 'Liberation Sans', sizePt: 9.5 },
    page: { size: 'A4', orientation: 'portrait', marginsMm: { top: 36, right: 14, bottom: 18, left: 14 } },
    cover: [], coverFoot: [],
    header: [{ id: 'dh', type: 'columns', boxed: true, columns: [
      { width: 20, blocks: [{ id: 'dh-logo', type: 'image', field: 'day.logo', heightMm: 14, align: 'left', when: 'day.logo' },
                            { id: 'dh-org', type: 'image', field: 'org.logo', heightMm: 14, align: 'left', when: 'org.logo' }] },
      { width: 50, blocks: [text('<p><strong>DAILY REPORT No {{day.number}}</strong></p><p>{{day.projectName}}</p><p>{{day.projectLocation}}</p>', { align: 'center' })] },
      { width: 30, blocks: [fields(1, [['Date', 'day.date'], ['Client', 'day.clientName'], ['Revision', 'day.revision']])] },
    ] }],
    footer: [],
    confidentiality: '',
  },
  body: [
    { id: 'd-work', type: 'fields', columns: 2, rows: [{ label: 'Project description', field: 'day.description' }, { label: 'Work permit No', field: 'day.workPermit' },
      { label: 'Work site', field: 'day.workSite' }, { label: 'Location', field: 'day.location' }] },
    { id: 'd-pers-h', type: 'heading', text: 'Personnel', level: 2, numbered: false },
    { id: 'd-pers', type: 'fields', columns: 2, rows: [{ label: 'Person in charge', field: 'day.personnelName' }, { label: 'Company', field: 'day.personnelCompany' },
      { label: 'Position', field: 'day.personnelPosition' }] },
    { id: 'd-weather-h', type: 'heading', text: 'Weather conditions', level: 2, numbered: false, when: 'day.weather' },
    { id: 'd-weather', type: 'text', html: '<p>{{day.weather}}</p>', when: 'day.weather' },
    { id: 'd-progress-h', type: 'heading', text: 'Progress achieved', level: 2, numbered: false },
    { id: 'd-progress', type: 'text', html: '<p>{{day.progress}}</p>' },
    { id: 'd-next-h', type: 'heading', text: 'Planned for the next 24 hours', level: 2, numbered: false },
    { id: 'd-next', type: 'text', html: '<p>{{day.next24h}}</p>' },
    { id: 'd-time-h', type: 'heading', text: 'Time log', level: 2, numbered: false },
    { id: 'd-time', type: 'table', source: 'timeLog', empty: 'No entries.', columns: [
      { label: 'Time', field: 'time', width: 14 }, { label: 'What happened', field: 'description' }, { label: 'Comment', field: 'comment' }] },
    { id: 'd-crew-h', type: 'heading', text: 'Crew', level: 2, numbered: false },
    { id: 'd-crew', type: 'table', source: 'crew', empty: 'No crew recorded.', columns: [
      { label: 'Name', field: 'name' }, { label: 'Company', field: 'company' }, { label: 'Role', field: 'role' }, { label: 'Hours', field: 'hours', width: 12 }] },
    { id: 'd-hours', type: 'text', html: '<p><strong>Total hours: {{day.totalHours}}</strong></p>', align: 'right', when: 'day.totalHours' },
    { id: 'd-safety-h', type: 'heading', text: 'Safety', level: 2, numbered: false },
    { id: 'd-safety', type: 'fields', columns: 2, rows: [{ label: 'Incidents', field: 'day.safetyIncidents' }, { label: 'Near misses', field: 'day.nearMisses' }] },
    { id: 'd-safety-n', type: 'text', html: '<p>{{day.safetyNotes}}</p>', when: 'day.safetyNotes' },
    { id: 'd-comments-h', type: 'heading', text: 'Concerns and comments', level: 2, numbered: false, when: 'day.comments' },
    { id: 'd-comments', type: 'text', html: '<p>{{day.comments}}</p>', when: 'day.comments' },
    { id: 'd-find-h', type: 'heading', text: 'Findings recorded this day', level: 2, numbered: false },
    { id: 'd-find', type: 'table', source: 'dayFindings', empty: 'No findings recorded this day.', columns: [
      { label: 'Defect class', field: 'class' }, { label: 'Severity', field: 'severityLabel', width: 20 }, { label: 'Findings', field: 'count', width: 14 }] },
    { id: 'd-where', type: 'columns', when: 'day.findingsLink', columns: [
      { width: 84, blocks: [{ id: 'd-where-t', type: 'text', size: 'small', html: '<p>{{day.findings}} findings recorded this day. They are on deepdive, in the inspection\'s review, shown for this day: {{day.findingsLink}}</p>' }] },
      { width: 16, blocks: [{ id: 'd-where-qr', type: 'image', field: 'day.findingsQr', heightMm: 18, align: 'right', when: 'day.findingsQr' }] }] },
    { id: 'd-att-h', type: 'heading', text: 'Needing immediate attention', level: 2, numbered: false, when: 'attention', tone: 'primary' },
    { id: 'd-att', type: 'table', source: 'attention', when: 'attention', columns: [
      { label: 'Ref', field: 'ref', width: 10 }, { label: 'Defect class', field: 'class' }, { label: 'Severity', field: 'severityLabel', width: 13 },
      { label: 'Location', field: 'location' }, { label: 'Note', field: 'note' }, { label: 'On deepdive', field: 'link', width: 12 }] },
    { id: 'd-sign-h', type: 'heading', text: 'Review and approval', level: 2, numbered: false },
    { id: 'd-sign', type: 'fields', columns: 2, rows: [{ label: 'Written by', field: 'day.author' }, { label: 'Status', field: 'day.status' },
      { label: 'Reviewer', field: 'day.reviewer' }, { label: 'Reviewed on', field: 'day.reviewed' }, { label: 'Approver', field: 'day.approver' },
      { label: 'Approved on', field: 'day.approved' }] },
    VERIFY,
  ],
};

/** A starting template; pack: the industry pack it is for (packs.ts; none: any). */
/** classes: the kinds of asset it is made for (packs.ts asset classes): an inspection of one starts from it, and a
 *  template made from it applies to them. */
export interface Starter { key: string, basedOn: string, template: ReportTemplate, pack?: string, classes?: string[] }

export const STARTERS: Starter[] = [
  { key: 'standard', basedOn: 'New-Default-template.docx', template: normaliseTemplate(STANDARD) },
  { key: 'short', basedOn: 'Default-template.docx', template: normaliseTemplate(SHORT) },
  { key: 'daily', basedOn: 'DailyReport-template.html', template: normaliseTemplate(DAILY) },
];
export const STARTER_OF = new Map(STARTERS.map(s => [s.key, s]));
/** An industry pack's starter (reports/recipes.ts makes them from its ready-made sections). */
export function addStarter(s: Starter): void { if (!STARTER_OF.has(s.key)) { STARTERS.push(s); STARTER_OF.set(s.key, s); } }

/** Cover layouts the brand editor offers (each replaces the cover's blocks and look; the brand's colours apply). */
export const COVER_LAYOUTS = [
  { key: 'classic', title: 'Classic', description: 'Framed page, logos and details at the top, title box, revision table at the foot (the Word default)',
    cover: STANDARD.brand.cover, coverFoot: STANDARD.brand.coverFoot, coverStyle: { frame: true } },
  { key: 'band', title: 'Colour band', description: 'A band of the primary colour with the title in white, logos above, details below',
    cover: [
      { id: 'cv-logos', type: 'columns', columns: [{ blocks: [logo('org.logo', 14, 'left')] }, { blocks: [logo('client.logo', 14, 'right')] }] },
      { id: 'cv-gap', type: 'spacer', heightMm: 55 },
      { id: 'cv-band', type: 'box', fill: 'primary', border: false, padMm: 12, minHeightMm: 70, blocks: [
        text('<p>{{report.title}}</p>', { size: 'normal', tone: 'light', when: 'report.title' }),
        text('<p>{{inspection.name}}</p>', { size: 'large', tone: 'light' }),
        text('<p>{{asset.name}} · {{site.name}}</p>', { tone: 'light' }),
        text('<p>{{client.name}}</p>', { tone: 'light', when: 'client.name' }),
      ] },
      { id: 'cv-gap2', type: 'spacer', heightMm: 8 },
      fields(2, [['Document No', 'report.documentNumber'], ['Revision', 'report.revision'], ['Date', 'report.date'], ['Project No', 'report.projectNumber']]),
    ],
    coverFoot: [REVISIONS], coverStyle: { frame: false } },
  { key: 'photo', title: 'Photo', description: 'A full-page photo behind a white title panel (upload the photo under Cover photo)',
    cover: [
      { id: 'cv-logos', type: 'columns', columns: [{ blocks: [logo('org.logo', 14, 'left')] }, { blocks: [logo('client.logo', 14, 'right')] }] },
      { id: 'cv-gap', type: 'spacer', heightMm: 120 },
      { id: 'cv-panel', type: 'box', fill: 'none', border: false, padMm: 10, blocks: [
        text('<p>{{inspection.name}}</p>', { size: 'large', tone: 'light' }),
        text('<p>{{asset.name}} · {{site.name}} · {{report.date}}</p>', { tone: 'light' }),
        text('<p>Document {{report.documentNumber}} · Rev {{report.revision}}</p>', { tone: 'light', size: 'small' }),
      ] },
    ],
    coverFoot: [], coverStyle: { bleed: true, frame: false, background: '#1d1d24' } },
].map(l => ({ ...l, cover: normaliseTemplate({ title: 'x', brand: { cover: l.cover, coverFoot: l.coverFoot } }).brand.cover,
              coverFoot: normaliseTemplate({ title: 'x', brand: { coverFoot: l.coverFoot } }).brand.coverFoot }));
