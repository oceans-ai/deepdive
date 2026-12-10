/**
 * The placeholders a report template can use (the reports plan, R1): the fields of each level a report draws on
 * (the reporting organisation, its client, the site, the asset, the inspection, the report itself) and the
 * collections repeating blocks go over (findings, team, revisions). A daily report's (R6) are the day's fields and its
 * lists (time log, crew, the day's findings counted, findings marked for immediate attention), for daily templates. The template editor lists them; the renderer
 * refuses what isn't here; the context builder (api/templates.ts) fills them in.
 *
 * The Word templates' placeholders map onto these (LEGACY_FIELDS), for turning Word templates into HTML ones.
 */

import { allMeasurements, allSpecFields } from '../packs';

export type FieldType = 'text' | 'date' | 'daterange' | 'number' | 'image' | 'rich' | 'list' | 'link' | 'url';
export type Level = 'organisation' | 'client' | 'site' | 'asset' | 'inspection' | 'report' | 'summary' | 'day';
/** Which kinds of template a field or collection is for (none: all). */
type Kinds = ('inspection' | 'daily')[];

export interface FieldDef { key: string, label: string, type: FieldType, level: Level, kinds?: Kinds }
export interface CollectionDef {
  key: string;
  label: string;
  kinds?: Kinds;
  /** What one of them is called inside a repeating block: {{finding.severity}}. */
  item: string;
  fields: { key: string, label: string, type: FieldType }[];
  /** A sensible order when the template gives none. */
  sort?: { field: string, dir: 'asc' | 'desc' };
}

const f = (level: Level, key: string, label: string, type: FieldType = 'text'): FieldDef => ({ key: `${level === 'organisation' ? 'org' : level}.${key}`, label, type, level,
  ...(level === 'day' ? { kinds: ['daily'] as Kinds } : {}) });

export const FIELDS: FieldDef[] = [
  f('organisation', 'name', 'Organisation name'),
  f('organisation', 'logo', 'Organisation logo', 'image'),

  f('client', 'name', 'Client name'),
  f('client', 'logo', 'Client logo', 'image'),
  f('client', 'address', 'Client address'),
  f('client', 'city', 'Client city'),
  f('client', 'state', 'Client state / region'),
  f('client', 'zip', 'Client postcode'),
  f('client', 'country', 'Client country'),
  f('client', 'phone', 'Client phone'),
  f('client', 'contactName', 'Client contact'),
  f('client', 'contactEmail', 'Client contact email'),

  f('site', 'name', 'Site name'),
  f('site', 'type', 'Site type'),
  f('site', 'location', 'Site location'),
  f('site', 'description', 'Site description'),
  f('site', 'latitude', 'Site latitude', 'number'),
  f('site', 'longitude', 'Site longitude', 'number'),

  f('asset', 'name', 'Asset name'),
  f('asset', 'ref', 'Asset ID'),
  f('asset', 'number', 'Asset number'),
  f('asset', 'type', 'Asset type'),
  f('asset', 'industry', 'Industry'),
  f('asset', 'class', 'Equipment class'),
  f('asset', 'subClass', 'Equipment sub-class'),
  f('asset', 'location', 'Asset location'),
  f('asset', 'country', 'Asset country'),
  f('asset', 'commissioned', 'Date of commissioning', 'date'),
  f('asset', 'latitude', 'Asset latitude', 'number'),
  f('asset', 'longitude', 'Asset longitude', 'number'),
  f('asset', 'contactName', 'Asset contact'),
  f('asset', 'contactEmail', 'Asset contact email'),
  f('asset', 'workContact', 'Asset contact, work phone'),
  f('asset', 'mobileContact', 'Asset contact, mobile'),
  f('asset', 'department', 'Asset contact, department'),
  // its specification (Details › Specification; the industry packs' fields for its class, 2026-11-22)
  f('asset', 'specification', 'Asset specification (each field given)', 'list'),
  ...allSpecFields().map(s => f('asset', `spec.${s.key}`, `Asset ${s.label.charAt(0).toLowerCase()}${s.label.slice(1)}${s.unit ? ` (${s.unit})` : ''}`,
                                s.type === 'number' ? 'number' : 'text')),

  f('inspection', 'name', 'Inspection name'),
  f('inspection', 'thicknessRules', 'Thickness assessment rules (and whether confirmed)'),
  f('inspection', 'thermalValues', 'Where the thermal (PV) values come from (free default, or entered from a licensed copy)'),
  f('inspection', 'conditionsCredit', 'Capture conditions: where the weather data comes from, and what it is'),
  f('inspection', 'thicknessValues', 'Where the thickness rules come from (draft, or confirmed by whom)'),
  f('inspection', 'thicknessNext', 'Thickness: the earliest next measurement', 'date'),
  f('inspection', 'thicknessBelowTmin', 'Thickness: CMLs at or below tmin', 'number'),
  f('inspection', 'nextDue', 'Next inspection due (the soonest of the asset\'s schedule)', 'date'),
  f('inspection', 'type', 'Inspection type'),
  f('inspection', 'methods', 'Methods', 'list'),
  f('inspection', 'start', 'Inspection start', 'date'),
  f('inspection', 'end', 'Inspection end', 'date'),
  f('inspection', 'dates', 'Inspection dates (start – end)', 'daterange'),
  f('inspection', 'profile', 'Asset class profile'),
  f('inspection', 'standard', 'Standard the profile is informed by'),
  f('inspection', 'scope', 'Scope of work', 'rich'),

  f('report', 'title', 'Report title'),
  f('report', 'documentNumber', 'Document number'),
  f('report', 'projectNumber', 'Project number'),
  f('report', 'contractNumber', 'Contract number'),
  f('report', 'revision', 'Revision'),
  f('report', 'date', 'Report date', 'date'),
  f('report', 'author', 'Author'),
  f('report', 'checker', 'Reviewer'),
  f('report', 'approver', 'Approver'),
  f('report', 'status', 'Status (Draft, Final, Superseded)'),
  f('report', 'issued', 'Date issued (final)', 'date'),
  f('report', 'verifyUrl', 'Verification link'),
  f('report', 'verifyCode', 'Verification code'),
  f('report', 'qr', 'Verification QR code', 'image'),

  f('summary', 'findings', 'Findings, total', 'number'),
  f('summary', 'openFindings', 'Findings still open', 'number'),
  f('summary', 'highestSeverity', 'Highest severity found'),
  f('summary', 'bySeverity', 'Findings by severity'),
  f('summary', 'previousInspection', 'Previous inspection (sealed)'),
  f('summary', 'previousDate', 'Previous inspection date', 'date'),
  f('summary', 'newFindings', 'New since the previous inspection', 'number'),
  f('summary', 'worseFindings', 'Worse since the previous inspection', 'number'),
  f('summary', 'sameFindings', 'Unchanged since the previous inspection', 'number'),
  f('summary', 'betterFindings', 'Better since the previous inspection', 'number'),
  f('summary', 'resolvedFindings', 'Not found again (resolved)', 'number'),

  // a daily report (the reports plan, R6): what its form holds; extra fields a template asks for are day.extra.<key>
  f('day', 'number', 'Daily report number'),
  f('day', 'date', 'Day', 'date'),
  f('day', 'revision', 'Revision'),
  f('day', 'projectName', 'Project (as written on the daily report)'),
  f('day', 'projectLocation', 'Project location'),
  f('day', 'clientName', 'Client (as written on the daily report)'),
  f('day', 'description', 'Project description'),
  f('day', 'workPermit', 'Work permit number'),
  f('day', 'workSite', 'Work site'),
  f('day', 'location', 'Location'),
  f('day', 'personnelName', 'Person in charge'),
  f('day', 'personnelCompany', 'Person in charge, company'),
  f('day', 'personnelPosition', 'Person in charge, position'),
  f('day', 'weather', 'Weather conditions', 'rich'),
  f('day', 'progress', 'Progress achieved', 'rich'),
  f('day', 'next24h', 'Planned for the next 24 hours', 'rich'),
  f('day', 'comments', 'Concerns and comments', 'rich'),
  f('day', 'safetyIncidents', 'Safety incidents', 'rich'),
  f('day', 'nearMisses', 'Near misses', 'rich'),
  f('day', 'safetyNotes', 'Safety notes', 'rich'),
  f('day', 'totalHours', 'Crew hours, total', 'number'),
  f('day', 'findings', 'Findings recorded this day', 'number'),
  f('day', 'findingsLink', 'Where the day\'s findings are (link)', 'url'),
  f('day', 'findingsQr', 'Where the day\'s findings are (QR code)', 'image'),
  f('day', 'author', 'Written by'),
  f('day', 'reviewer', 'Reviewer'),
  f('day', 'reviewed', 'Reviewed on', 'date'),
  f('day', 'approver', 'Approver'),
  f('day', 'approved', 'Approved on', 'date'),
  f('day', 'status', 'Status'),
  f('day', 'logo', 'Company logo (on the daily report)', 'image'),
];

export const COLLECTIONS: CollectionDef[] = [
  {
    key: 'findings', label: 'Findings', item: 'finding', sort: { field: 'severity', dir: 'desc' },
    fields: [
      { key: 'ref', label: 'Reference', type: 'text' },
      { key: 'class', label: 'Defect class', type: 'text' },
      { key: 'severity', label: 'Severity (number)', type: 'number' },
      { key: 'severityLabel', label: 'Severity', type: 'text' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'review', label: 'Review', type: 'text' },
      { key: 'method', label: 'Method', type: 'text' },
      { key: 'location', label: 'Location (tags)', type: 'text' },
      { key: 'note', label: 'Note', type: 'text' },
      { key: 'length', label: 'Length (mm)', type: 'number' },
      { key: 'area', label: 'Area (mm²)', type: 'number' },
      { key: 'deltaT', label: 'ΔT (°C)', type: 'number' },
      { key: 'maxTemp', label: 'Max temperature (°C)', type: 'number' },
      { key: 'found', label: 'Found', type: 'date' },
      { key: 'change', label: 'Since the previous inspection (new, worse, same, better)', type: 'text' },
      { key: 'previousSeverity', label: 'Severity at the previous inspection', type: 'text' },
      { key: 'previousDate', label: 'Previous inspection date', type: 'date' },
      { key: 'imageMeasurements', label: 'Measurements saved on its image', type: 'text' },
      { key: 'measurements', label: 'Its measurements (each with its unit: a PAUT indication\'s length and through-wall height …)', type: 'text' },
      // the industry packs' measurements (packs.ts; P2): each with its unit
      ...allMeasurements().filter(m => m.computed !== 'thermal.deltaT')
        .map(m => ({ key: m.key, label: `${m.label}${m.unit ? ` (${m.unit})` : ''}`, type: (m.type === 'number' ? 'number' : 'text') as FieldType })),
    ],
  },
  {
    // what was decided about the defects (api/recommendations.ts): approved and after, for this inspection's findings
    key: 'recommendations', label: 'Recommendations (decided)', item: 'recommendation', sort: { field: 'order', dir: 'asc' },
    fields: [
      { key: 'refs', label: 'Findings (references)', type: 'text' },
      { key: 'defects', label: 'Defects', type: 'text' },
      { key: 'location', label: 'Where', type: 'text' },
      { key: 'action', label: 'Action', type: 'text' },
      { key: 'when', label: 'When', type: 'text' },
      { key: 'reason', label: 'Why', type: 'text' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'decidedBy', label: 'Decided by', type: 'text' },
      { key: 'decidedAt', label: 'Decided', type: 'date' },
      { key: 'workOrder', label: 'Work order', type: 'text' },
      { key: 'outcome', label: 'What was done', type: 'text' },
      { key: 'critical', label: 'Critical (yes / no)', type: 'text' },
    ],
  },
  {
    key: 'resolved', label: 'Resolved (in the previous inspection, not found again)', item: 'resolved', sort: { field: 'severity', dir: 'desc' },
    fields: [
      { key: 'ref', label: 'Reference (then)', type: 'text' },
      { key: 'class', label: 'Defect class', type: 'text' },
      { key: 'severity', label: 'Severity (number)', type: 'number' },
      { key: 'severityLabel', label: 'Severity then', type: 'text' },
      { key: 'location', label: 'Location (tags)', type: 'text' },
    ],
  },
  {
    key: 'history', label: 'The asset\'s inspections (sealed, and this one)', item: 'visit', sort: { field: 'date', dir: 'asc' },
    fields: [
      { key: 'name', label: 'Inspection', type: 'text' },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'revision', label: 'Revision', type: 'text' },
      { key: 'findings', label: 'Findings', type: 'number' },
      { key: 'severe', label: 'Severe (highest level)', type: 'number' },
      { key: 'moderate', label: 'Moderate (middle)', type: 'number' },
      { key: 'minor', label: 'Minor (lowest)', type: 'number' },
      { key: 'current', label: 'This inspection', type: 'text' },
    ],
  },
  {
    key: 'classes', label: 'Defect classes (the inspection\'s)', item: 'class', sort: { field: 'name', dir: 'asc' },
    fields: [
      { key: 'name', label: 'Class', type: 'text' },
      { key: 'description', label: 'Description', type: 'text' },
      { key: 'levels', label: 'Severity levels', type: 'text' },
      { key: 'standardClass', label: 'Standard class', type: 'text' },
      { key: 'reference', label: 'Standard reference (clause)', type: 'text' },
      { key: 'findings', label: 'Findings of this class', type: 'number' },
      { key: 'highest', label: 'Highest severity found', type: 'text' },
    ],
  },
  {
    key: 'standards', label: 'Standards applied (the inspection is informed by)', item: 'standard', sort: { field: 'code', dir: 'asc' },
    fields: [
      { key: 'code', label: 'Code', type: 'text' },
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'custom', label: 'Client specification (marked)', type: 'text' },
    ],
  },
  {
    key: 'tags', label: 'Asset tags with findings (a section each: put \u201cfor each finding\u201d inside)', item: 'tag', kinds: ['inspection'], sort: { field: 'name', dir: 'asc' },
    fields: [
      { key: 'name', label: 'Tag', type: 'text' },
      { key: 'findings', label: 'Findings', type: 'number' },
      { key: 'severe', label: 'Severe', type: 'number' },
      { key: 'moderate', label: 'Moderate', type: 'number' },
      { key: 'minor', label: 'Minor', type: 'number' },
      { key: 'highest', label: 'Highest severity', type: 'text' },
    ],
  },
  {
    key: 'views', label: 'Saved views (a section each: put \u201cfor each finding\u201d inside)', item: 'view', kinds: ['inspection'], sort: { field: 'name', dir: 'asc' },
    fields: [
      { key: 'name', label: 'View', type: 'text' },
      { key: 'findings', label: 'Findings', type: 'number' },
      { key: 'severe', label: 'Severe', type: 'number' },
      { key: 'moderate', label: 'Moderate', type: 'number' },
      { key: 'minor', label: 'Minor', type: 'number' },
      { key: 'highest', label: 'Highest severity', type: 'text' },
      { key: 'scope', label: 'Saved for (this inspection, the organisation)', type: 'text' },
    ],
  },
  {
    key: 'equipment', label: 'Equipment used (the inspection\'s and its data sets\')', item: 'equipment', kinds: ['inspection'],
    fields: [
      { key: 'name', label: 'Equipment', type: 'text' },
      { key: 'model', label: 'Make and model', type: 'text' },
      { key: 'kind', label: 'Kind', type: 'text' },
      { key: 'serial', label: 'Serial', type: 'text' },
      { key: 'usedFor', label: 'Used for (data sets)', type: 'text' },
      { key: 'specifications', label: 'Specifications', type: 'text' },
      { key: 'calibration', label: 'Calibration on the inspection\'s date', type: 'text' },
      { key: 'calibrationState', label: 'Calibration state (ok, due-soon, overdue, none)', type: 'text' },
      { key: 'certificate', label: 'Calibration certificate', type: 'text' },
      { key: 'owner', label: 'Owned by (the client\'s)', type: 'text' },
    ],
  },
  {
    // where the inspection's data came from (industry packs P6: a data set's source from its asset's pack)
    key: 'dataSets', label: 'Data sets (where the data came from)', item: 'dataSet', kinds: ['inspection'], sort: { field: 'name', dir: 'asc' },
    fields: [
      { key: 'name', label: 'Data set', type: 'text' },
      { key: 'source', label: 'Source (ROV video, drone video, thermal images…)', type: 'text' },
      { key: 'type', label: 'Type of data', type: 'text' },
      { key: 'items', label: 'Images and videos', type: 'number' },
      { key: 'equipment', label: 'Equipment used', type: 'text' },
      { key: 'note', label: 'Note', type: 'text' },
      { key: 'date', label: 'Added on', type: 'date' },
    ],
  },
  {
    // the weather each data set was captured in, and its checks against the inspection's limits (environment/capture.ts)
    key: 'conditions', label: 'Conditions during the inspection (each data set\'s weather)', item: 'conditions', kinds: ['inspection'], sort: { field: 'name', dir: 'asc' },
    fields: [
      { key: 'name', label: 'Data set', type: 'text' },
      { key: 'type', label: 'Type of data', type: 'text' },
      { key: 'captured', label: 'Captured (local time)', type: 'text' },
      { key: 'air', label: 'Air temperature', type: 'text' },
      { key: 'wind', label: 'Wind and gusts', type: 'text' },
      { key: 'cloud', label: 'Cloud cover', type: 'text' },
      { key: 'irradiance', label: 'Solar irradiance', type: 'text' },
      { key: 'rain', label: 'Rain (and the 24 hours before)', type: 'text' },
      { key: 'waves', label: 'Waves', type: 'text' },
      { key: 'checks', label: 'Checks against the limits', type: 'text' },
      { key: 'state', label: 'Within or outside the limits', type: 'text' },
      { key: 'events', label: 'Weather events and disasters in the days before', type: 'text' },
    ],
  },
  {
    // UT thickness at each CML as of the inspection (the Thickness module: functions/src/thickness.ts)
    key: 'cmls', label: 'Thickness at each CML (UT, PAUT)', item: 'cml', kinds: ['inspection'], sort: { field: 'name', dir: 'asc' },
    fields: [
      { key: 'name', label: 'CML', type: 'text' },
      { key: 'component', label: 'Component', type: 'text' },
      { key: 'nominal', label: 'Nominal (mm)', type: 'number' },
      { key: 'tmin', label: 'tmin (mm)', type: 'number' },
      { key: 'previous', label: 'Previous reading (mm)', type: 'number' },
      { key: 'previousDate', label: 'Previous reading on', type: 'date' },
      { key: 'reading', label: 'This inspection\'s reading (mm)', type: 'number' },
      { key: 'points', label: 'Points measured (mm)', type: 'text' },
      { key: 'longRate', label: 'Long-term rate (mm/y)', type: 'number' },
      { key: 'shortRate', label: 'Short-term rate (mm/y)', type: 'number' },
      { key: 'remainingLife', label: 'Remaining life (years)', type: 'number' },
      { key: 'next', label: 'Next measurement', type: 'date' },
      { key: 'state', label: 'State', type: 'text' },
      { key: 'method', label: 'Method of this inspection\'s reading (UT, PAUT)', type: 'text' },
    ],
  },
  {
    // PEC screening at each CML in the inspection (issue #4): an average wall through insulation, never in a rate
    key: 'pec', label: 'PEC screening at each CML', item: 'pec', kinds: ['inspection'], sort: { field: 'name', dir: 'asc' },
    fields: [
      { key: 'name', label: 'CML', type: 'text' },
      { key: 'component', label: 'Component', type: 'text' },
      { key: 'wallPercent', label: 'Wall (% of nominal)', type: 'number' },
      { key: 'wall', label: 'Wall, average (mm)', type: 'number' },
      { key: 'nominal', label: 'Nominal (mm)', type: 'number' },
      { key: 'tmin', label: 'tmin (mm)', type: 'number' },
      { key: 'footprint', label: 'Footprint (mm)', type: 'number' },
      { key: 'insulation', label: 'Insulation (mm)', type: 'number' },
      { key: 'followUp', label: 'UT follow-up', type: 'text' },
    ],
  },
  {
    key: 'schedule', label: 'Inspection intervals (the asset\'s schedule, as of this inspection)', item: 'due', kinds: ['inspection'],
    fields: [
      { key: 'title', label: 'Inspection', type: 'text' },
      { key: 'interval', label: 'Interval', type: 'text' },
      { key: 'everyMonths', label: 'Interval (months)', type: 'number' },
      { key: 'last', label: 'Last done', type: 'date' },
      { key: 'next', label: 'Next due', type: 'date' },
      { key: 'basis', label: 'Interval set by (draft profile, organisation, asset)', type: 'text' },
    ],
  },
  {
    key: 'team', label: 'Team', item: 'member', sort: { field: 'name', dir: 'asc' },
    fields: [
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' },
      { key: 'role', label: 'Role on the inspection', type: 'text' },
      { key: 'organisation', label: 'Organisation', type: 'text' },
    ],
  },
  {
    key: 'approvals', label: 'Approvals and reviews', item: 'approval',
    fields: [
      { key: 'role', label: 'Reviewed / approved', type: 'text' },
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'organisation', label: 'Organisation', type: 'text' },
      { key: 'qualification', label: 'Qualification', type: 'text' },
      { key: 'date', label: 'Date', type: 'date' },
    ],
  },
  {
    key: 'distribution', label: 'Distribution', item: 'recipient',
    fields: [
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'organisation', label: 'Organisation', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' },
      { key: 'copies', label: 'Copies', type: 'text' },
    ],
  },
  {
    key: 'timeLog', label: 'Time log (the day\'s)', item: 'entry', kinds: ['daily'],
    fields: [
      { key: 'time', label: 'Time', type: 'text' },
      { key: 'description', label: 'What happened', type: 'text' },
      { key: 'comment', label: 'Comment', type: 'text' },
    ],
  },
  {
    key: 'crew', label: 'Crew (the day\'s)', item: 'person', kinds: ['daily'],
    fields: [
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'company', label: 'Company', type: 'text' },
      { key: 'role', label: 'Role', type: 'text' },
      { key: 'hours', label: 'Hours', type: 'number' },
    ],
  },
  {
    key: 'dayFindings', label: 'Findings recorded this day, counted by class and severity', item: 'group', kinds: ['daily'],
    sort: { field: 'severity', dir: 'desc' },
    fields: [
      { key: 'class', label: 'Defect class', type: 'text' },
      { key: 'severityLabel', label: 'Severity', type: 'text' },
      { key: 'severity', label: 'Severity (number)', type: 'number' },
      { key: 'count', label: 'Findings', type: 'number' },
    ],
  },
  {
    key: 'attention', label: 'Findings needing immediate attention (marked on the daily report)', item: 'flagged', kinds: ['daily'],
    fields: [
      { key: 'ref', label: 'Reference', type: 'text' },
      { key: 'class', label: 'Defect class', type: 'text' },
      { key: 'severityLabel', label: 'Severity', type: 'text' },
      { key: 'location', label: 'Location (tags)', type: 'text' },
      { key: 'note', label: 'Note', type: 'text' },
      { key: 'link', label: 'Link to it on the platform', type: 'link' },
    ],
  },
  {
    key: 'revisions', label: 'Revisions', item: 'revision',
    fields: [
      { key: 'rev', label: 'Revision', type: 'text' },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'description', label: 'Description', type: 'text' },
      { key: 'author', label: 'Author', type: 'text' },
      { key: 'reviewer', label: 'Reviewer', type: 'text' },
      { key: 'approver', label: 'Approver', type: 'text' },
    ],
  },
];

export const FIELD_OF = new Map(FIELDS.map(x => [x.key, x]));
export const COLLECTION_OF = new Map(COLLECTIONS.map(c => [c.key, c]));

/** The Word templates' placeholders ({{assetName}}) and what they are now. */
export const LEGACY_FIELDS: Record<string, string> = {
  projectName: 'inspection.name', projectNumber: 'report.projectNumber', documentNumber: 'report.documentNumber', revision: 'report.revision',
  date: 'report.date', author: 'report.author', checker: 'report.checker', approver: 'report.approver', contractNumber: 'report.contractNumber',
  assetId: 'asset.ref', assetName: 'asset.name', assetNumber: 'asset.number', country: 'asset.country', industry: 'asset.industry',
  eqClass: 'asset.class', eqSubClass: 'asset.subClass', dateOfComm: 'asset.commissioned', latitude: 'asset.latitude', longitude: 'asset.longitude',
  location: 'asset.location', contactName: 'asset.contactName', email: 'asset.contactEmail', workContact: 'asset.workContact',
  mobileContact: 'asset.mobileContact', department: 'asset.department',
  companyName: 'client.name', address: 'client.address', city: 'client.city', state: 'client.state', zip: 'client.zip', phone: 'client.phone',
  fax: 'client.phone',
};

/** Whether a placeholder is one a template can use where it is: a field of the catalogue, or (inside repeating
 *  blocks over these collections) a field of their items. */
export const EXTRA_FIELD = /^day\.extra\.[a-zA-Z][a-zA-Z0-9]{0,40}$/;
/** An organisation's own measurement on a finding (industry packs P7: packs.ts ownKey). */
export const OWN_FIELD = /^own[A-Z][A-Za-z0-9]{0,40}$/;
export function knownField(key: string, within: string[]): boolean {
  if (FIELD_OF.has(key) || EXTRA_FIELD.test(key)) { return true; }
  if (key.startsWith('finding.') && OWN_FIELD.test(key.slice(8)) && within.some(src => COLLECTION_OF.get(src)?.item === 'finding')) { return true; }
  const [item, field] = key.split('.');
  return within.some(src => { const c = COLLECTION_OF.get(src); return !!c && c.item === item && c.fields.some(x => x.key === field); });
}
