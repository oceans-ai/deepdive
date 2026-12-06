/**
 * An inspection's findings as a table, for a spreadsheet (Excel or CSV, made in the browser): the columns one may
 * choose from, then the rows for the columns chosen, in the order chosen. The same findings and references as the
 * inspection's reports (templates.ts inspectionContext), so a spreadsheet and a report agree.
 *
 * The columns: the finding's own (reference, class, severity, review, note, dates), where it is (asset tags, the
 * plant's module names A–G, the image and its position), its defect class (description, standard class, the
 * standards the profile is informed by), what changed since the previous sealed inspection (not during a blind first
 * pass), and its measurements and other results: these are found in the findings themselves (any group of values a
 * finding holds, such as `measurements` or `thermal`, and any other test data or data-stream results that come to be
 * kept on findings later), so a new kind of result is offered without a change here.
 *
 *   GET  /v1/inspections/:id/findings-export/columns                 { columns: [{ key, label, group, type }], count }
 *   POST /v1/inspections/:id/findings-export   { columns: [key], filter?: { minSeverity?, methods?, statuses?,
 *                                                reviews? } }        { name, columns: [{ key, label, type }], rows }
 */
import { findingFilter } from './client-view';
import { allMeasurements } from '../packs';
import { additionsOfAssetId } from './modules';
import { Router } from 'express';
import { AccessError, blindNow, canReadProject } from '../access';
import { handler } from './http';
import { compareAndPicture } from './report-media';
import { liveFindings } from './templates';
import { Doc, Store } from './store';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(v);
const appUrl = () => (process.env.APP_URL || 'http://localhost:4200').replace(/\/$/, '');
const day = (v: any): string | null => {
  if (!v) { return null; }
  const d = new Date(v?.$time || (typeof v?.toDate === 'function' ? v.toDate() : v));
  return isNaN(+d) ? (typeof v === 'string' ? v : null) : d.toISOString().slice(0, 10);
};

export type ColumnType = 'text' | 'number' | 'date' | 'link';
export interface Column { key: string, label: string, group: string, type: ColumnType }

const SEVERITY = ['', 'Minor', 'Moderate', 'Severe'];
const REVIEW: Record<string, string> = { unreviewed: 'Not reviewed', reviewed: 'Reviewed', checked: 'Checked' };
/** The plant's module names (plant naming: the customer's columns). */
const NAMES: [string, string][] = [['A', 'PDT/PT'], ['B', 'BJ'], ['C', 'String'], ['D', 'Tracker'], ['E', 'Table'], ['F', 'Module'], ['G', 'Row']];

/** Recommendations as the export says them (recommendations.ts); decided ones only. */
const REC_SHOWN = ['approved', 'sent', 'in-progress', 'done', 'deferred'];
const REC_ACTION: Record<string, string> = { none: 'No action (record only)', monitor: 'Monitor', repair: 'Repair', replace: 'Replace', inspect: 'Inspect further',
                                              assess: 'Engineering assessment', 'make-safe': 'Make safe now' };
const REC_WHEN: Record<string, string> = { immediate: 'Immediately', 'next-outage': 'At the next planned maintenance', 'next-inspection': 'By the next inspection' };
const REC_STATUS: Record<string, string> = { approved: 'Approved', sent: 'Sent to maintenance', 'in-progress': 'In progress', done: 'Done', deferred: 'Deferred' };
const FIXED: Column[] = [
  { key: 'ref', label: 'Reference', group: 'Finding', type: 'text' },
  { key: 'class', label: 'Defect class', group: 'Finding', type: 'text' },
  { key: 'severity', label: 'Severity (level)', group: 'Finding', type: 'number' },
  { key: 'severityLabel', label: 'Severity', group: 'Finding', type: 'text' },
  { key: 'condition', label: 'Condition', group: 'Finding', type: 'text' },
  { key: 'method', label: 'Method', group: 'Finding', type: 'text' },
  { key: 'status', label: 'Status', group: 'Finding', type: 'text' },
  { key: 'review', label: 'Review', group: 'Finding', type: 'text' },
  { key: 'confidence', label: 'AI confidence', group: 'Finding', type: 'number' },
  { key: 'origin', label: 'Found by', group: 'Finding', type: 'text' },
  { key: 'note', label: 'Note', group: 'Finding', type: 'text' },
  { key: 'found', label: 'Date found', group: 'Finding', type: 'date' },
  { key: 'inspectionDate', label: 'Inspection date', group: 'Finding', type: 'date' },
  { key: 'link', label: 'Link to the finding', group: 'Finding', type: 'link' },
  { key: 'location', label: 'Location (asset tags)', group: 'Where', type: 'text' },
  { key: 'tagCodes', label: 'Asset tag codes', group: 'Where', type: 'text' },
  { key: 'module', label: 'Module (drawing)', group: 'Where', type: 'text' },
  ...NAMES.map(([k, l]) => ({ key: `names.${k}`, label: `${k} · ${l}`, group: 'Where', type: 'text' as ColumnType })),
  { key: 'image', label: 'Image', group: 'Where', type: 'text' },
  { key: 'imageTaken', label: 'Image taken', group: 'Where', type: 'text' },
  { key: 'latitude', label: 'Latitude (image)', group: 'Where', type: 'number' },
  { key: 'longitude', label: 'Longitude (image)', group: 'Where', type: 'number' },
  { key: 'classDescription', label: 'Class description', group: 'Defect class', type: 'text' },
  { key: 'standardClass', label: 'Standard class', group: 'Defect class', type: 'text' },
  { key: 'standards', label: 'Standards (informed by)', group: 'Defect class', type: 'text' },
  { key: 'change', label: 'Since the previous inspection', group: 'Compared with the previous inspection', type: 'text' },
  { key: 'previousSeverity', label: 'Severity then', group: 'Compared with the previous inspection', type: 'text' },
  { key: 'previousDate', label: 'Previous inspection', group: 'Compared with the previous inspection', type: 'date' },
  { key: 'recAction', label: 'Recommended action', group: 'Recommendation', type: 'text' },
  { key: 'recWhen', label: 'When', group: 'Recommendation', type: 'text' },
  { key: 'recStatus', label: 'Status', group: 'Recommendation', type: 'text' },
  { key: 'recReason', label: 'Why', group: 'Recommendation', type: 'text' },
  { key: 'recDecidedBy', label: 'Decided by', group: 'Recommendation', type: 'text' },
  { key: 'site', label: 'Site', group: 'Inspection', type: 'text' },
  { key: 'asset', label: 'Asset', group: 'Inspection', type: 'text' },
  { key: 'inspection', label: 'Inspection', group: 'Inspection', type: 'text' },
];
const COMPARISON = new Set(['change', 'previousSeverity', 'previousDate']);

/** Known result values, labelled; others are named from their keys. */
const KNOWN: Record<string, [string, ColumnType]> = {
  'measurements.lengthMm': ['Length (mm)', 'number'], 'measurements.areaMm2': ['Area (mm²)', 'number'],
  'measurements.errorPct': ['Measurement uncertainty (%)', 'number'], 'measurements.scaleSource': ['Scale from', 'text'],
  'measurements.lengthPx': ['Length (pixels)', 'number'], 'measurements.areaPx': ['Area (pixels)', 'number'],
  'thermal.max': ['T max (°C)', 'number'], 'thermal.min': ['T min (°C)', 'number'], 'thermal.mean': ['T mean (°C)', 'number'],
  'thermal.deltaT': ['ΔT (K)', 'number'], 'thermal.reference': ['Reference T (°C)', 'number'], 'thermal.count': ['Pixels measured', 'number'],
  'thermal.pv.patternText': ['Thermal pattern', 'text'], 'visual.patternText': ['Visual pattern', 'text'], 'visual.score': ['Visual score', 'number'],
  'visual.note': ['Visual scan note', 'text'],
};
// the industry packs' measurements (packs.ts; P2): finding.values.<key>, with their units
// which measurements the turbine's model wrote (blade-places.ts)
for (const [k, l] of [['blade', 'Blade'], ['distanceFromRoot', 'Distance from root'], ['bladeSide', 'Blade side'], ['chordPosition', 'Chord position'], ['towerHeight', 'Height on tower'], ['towerFacing', 'Faces'], ['nacelleLocation', 'Where on the nacelle']]) { KNOWN[`valuesFrom.${k}`] = [`${l}: from`, 'text']; }
for (const m of allMeasurements()) { KNOWN[`values.${m.key}`] = [`${m.label}${m.unit ? ` (${m.unit})` : ''}`, m.type === 'number' ? 'number' : 'text']; }
const GROUP_OF: Record<string, string> = { measurements: 'Measurements', values: 'Measurements', thermal: 'Thermal', visual: 'Visual scan' };
/** A finding's own fields that aren't results (or are offered above). */
const NOT_RESULTS = new Set(['geometry', 'module', 'views', 'createdAt', 'updatedAt', 'linkedAt', 'together', 'scanModule', 'excludedTagIds',
  'assetTagIds', 'manualTagIds', 'polygon', 'points', 'scope', 'sealed', 'amend']);
const humane = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase());

/** The scalar values a finding holds in its groups of results (two levels down), by dotted key. */
function resultsOf(f: Doc): Record<string, string | number | boolean> {
  const out: Record<string, any> = {};
  const walk = (v: any, path: string, depth: number) => {
    if (v === null || v === undefined) { return; }
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') {
      if (typeof v !== 'string' || v.length <= 500) { out[path] = v; }
      return;
    }
    if (depth < 2 && typeof v === 'object' && !Array.isArray(v) && !v.$time) {
      for (const [k, x] of Object.entries(v)) { if (/^[A-Za-z][\w-]{0,60}$/.test(k)) { walk(x, `${path}.${k}`, depth + 1); } }
    }
  };
  for (const [k, v] of Object.entries(f)) {
    if (!NOT_RESULTS.has(k) && v && typeof v === 'object' && !Array.isArray(v) && !(v as any).$time) { walk(v, k, 0); }
  }
  return out;
}

/** Degrees, minutes and seconds as the camera writes them ("8 deg 52' 30.53\" S") in decimal degrees. */
function decimal(v: any): number | null {
  if (typeof v === 'number') { return v; }
  const m = /(-?\d+(?:\.\d+)?)\s*deg\s*(\d+(?:\.\d+)?)?'?\s*(\d+(?:\.\d+)?)?"?\s*([NSEW])?/i.exec(String(v || ''));
  if (!m) { return null; }
  const d = Math.abs(+m[1]) + (+(m[2] || 0)) / 60 + (+(m[3] || 0)) / 3600;
  const neg = +m[1] < 0 || /[SW]/i.test(m[4] || '');
  return Math.round((neg ? -d : d) * 1e7) / 1e7;
}

export function findingsExportRoutes(store: Store): Router {
  const r = Router();

  async function inspection(id: string, uid: string): Promise<Doc> {
    if (!okId(id)) { throw bad('Which inspection?'); }
    const project = await store.project(id);
    if (!project || !(await canReadProject(project, uid))) { throw new AccessError(404, 'No such inspection'); }
    return project;
  }

  /** The live findings, numbered as the reports number them, with the values every column is made from. */
  async function table(project: Doc, uid: string, wanted: Set<string> | null, compare: boolean) {
    // numbered as the reports number them, then what this reader sees (a client: client-view.ts)
    const test = await findingFilter(store, uid, project);
    const numbered = liveFindings(await store.listFindings({ projectId: project.id }).catch(() => [] as Doc[])).filter(x => !test || test(x.f));
    const live = numbered.map(x => x.f);
    const need = (k: string) => !wanted || wanted.has(k);
    const blind = await blindNow(uid, project);
    const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
    const site = asset?.siteId ? await store.records.get('sites', asset.siteId) : null;
    const tagIds = [...new Set(live.flatMap(f => [...(f.assetTagIds || []), ...(f.manualTagIds || [])]))].slice(0, 2000);
    const tags = new Map((await Promise.all(tagIds.map(id => store.records.get('asset_tags', id)))).filter(Boolean).map(t => [t!.id, t!]));
    const images = new Map<string, Doc | null>();
    if (['image', 'imageTaken', 'latitude', 'longitude'].some(need)) {
      for (const id of [...new Set(live.map(f => f.imageId).filter(Boolean))].slice(0, 5000)) { images.set(id, await store.records.get('images', id)); }
    }
    // the inspection's defect classes (their descriptions) and the profile's (standard classes, standards)
    const classes = new Map<string, Doc>();
    for (const t of await store.records.list('tags', { projectId: project.id }).catch(() => [] as Doc[])) {
      for (const c of Array.isArray(t.tags) ? t.tags : [t]) { if (c?.tag) { classes.set(String(c.tag).toLowerCase(), c); } }
    }
    const profile = project.profile?.id ? await store.records.get('asset_profiles', project.profile.id).catch(() => null) : null;
    const standardClasses = new Map((Array.isArray(profile?.defectClasses) ? profile!.defectClasses : []).map((c: any) => [c.key, c]));
    const codes = (Array.isArray(profile?.references) ? profile!.references : []).map((x: any) => x?.code).filter(Boolean).join(', ');
    const cmp = compare && !blind && [...COMPARISON].some(need) ? await compareAndPicture(store, project, live) : null;
    // what was decided about each finding's defect (recommendations.ts): decided ones only, the newest standing
    const recs = ['recAction', 'recWhen', 'recStatus', 'recReason', 'recDecidedBy'].some(need) && project.assetId
      ? (await store.records.list('recommendations', { assetId: project.assetId })).filter((r: any) => !r.deleted && REC_SHOWN.includes(r.status))
          .sort((a: any, b: any) => String(b.proposedAt?.$time || b.proposedAt).localeCompare(String(a.proposedAt?.$time || a.proposedAt)))
      : [];
    const recOf = (f: any) => recs.find((r: any) => (r.findingIds || []).includes(f.id) || (r.caseIds || []).includes(f.defectId || f.id)) || null;

    const rows = numbered.map(({ f, ref }) => {
      const own = [...(f.assetTagIds || []), ...(f.manualTagIds || [])].map((t: string) => tags.get(t)).filter(Boolean) as Doc[];
      const img = f.imageId ? images.get(f.imageId) : null;
      const meta = img?.metaData || {};
      const cls = classes.get(String(f.defectClass || '').toLowerCase());
      const std: any = standardClasses.get(f.standardClassKey || f.classKey);
      const rec: any = recOf(f);
      const v: Record<string, any> = {
        ...(rec ? { recAction: REC_ACTION[rec.action] || rec.action, recWhen: rec.urgency?.kind === 'by' ? `By ${rec.urgency.date}` : REC_WHEN[rec.urgency?.kind] || '',
                    recStatus: REC_STATUS[rec.status] || rec.status, recReason: rec.reason || '', recDecidedBy: rec.decidedByName || '' } : {}),
        ref, class: f.defectClass || f.classKey || '', severity: typeof f.severity === 'number' ? f.severity : null,
        severityLabel: f.severityLabel ? f.severityLabel.replace(/^./, (c: string) => c.toUpperCase()) : SEVERITY[f.severity] || '',
        condition: typeof f.condition === 'string' ? f.condition : '', method: f.method || f.kind || '', status: f.status || '',
        review: REVIEW[f.reviewStatus || 'unreviewed'] || f.reviewStatus || '', confidence: typeof f.confidence === 'number' ? f.confidence : null,
        origin: f.origin || '', note: f.note || '', found: day(f.createdAt), inspectionDate: day(f.inspectionDate || project.inspectionDate),
        link: f.imageId ? `${appUrl()}/dashboard/projects/${project.id}/review?item=${encodeURIComponent(f.imageId)}&finding=${encodeURIComponent(f.id)}` : '',
        location: own.map(t => t.name).join(' · ') || f.module?.label || '',
        tagCodes: own.map(t => t.code).filter(Boolean).join(' · '),
        module: f.module?.id || '',
        image: img?.fileName || '', imageTaken: meta.DateTimeOriginal ? String(meta.DateTimeOriginal).replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3') : '',
        latitude: decimal(meta.GPSLatitude), longitude: decimal(meta.GPSLongitude),
        classDescription: cls?.description || std?.description || '', standardClass: std?.name || '',
        standards: codes ? `informed by ${codes}` : '',
        change: cmp?.change[f.id]?.change || '', previousSeverity: cmp?.change[f.id]?.previousSeverity || '',
        previousDate: cmp?.change[f.id]?.previousDate || null,
        site: site?.name || '', asset: asset?.assetName || '', inspection: project.name || '',
      };
      for (const [k] of NAMES) { v[`names.${k}`] = f.module?.names?.[k] || ''; }
      for (const [k, x] of Object.entries(resultsOf(f))) { v[k] = x; }
      return v;
    });
    return { rows, blind };
  }

  /** The organisation's own measurements' labels (packs P7), for the inspection's asset. */
  async function ownLabels(project: Doc): Promise<Record<string, [string, ColumnType]>> {
    const add = await additionsOfAssetId(store, project.assetId);
    return Object.fromEntries(add.measurements.map(m => [`values.${m.key}`, [`${m.label}${m.unit ? ` (${m.unit})` : ''}`, (m.type === 'number' ? 'number' : 'text') as ColumnType]]));
  }

  /** The columns one may choose: the fixed ones that have something to show, then the results the findings hold. */
  function columnsOf(rows: Record<string, any>[], blind: boolean, own: Record<string, [string, ColumnType]> = {}): Column[] {
    const has = (k: string) => rows.some(r => r[k] !== '' && r[k] !== null && r[k] !== undefined);
    const always = new Set(['ref', 'class', 'severity', 'severityLabel', 'status', 'review', 'note', 'location', 'site', 'asset', 'inspection',
      'found', 'link', 'standards', 'image']);
    // comparison columns are worked out only for an export (the previous inspection's images): offered unless blind
    const fixed = FIXED.filter(c => (COMPARISON.has(c.key) ? !blind : always.has(c.key) || has(c.key)));
    const seen = new Map<string, ColumnType>();
    for (const r of rows) {
      for (const [k, x] of Object.entries(r)) {
        if (k.includes('.') && !k.startsWith('names.') && !seen.has(k)) { seen.set(k, typeof x === 'number' ? 'number' : 'text'); }
      }
    }
    const results = [...seen].map(([k, t]): Column => {
      const top = k.split('.')[0];
      const known = KNOWN[k] || own[k];
      return { key: k, label: known?.[0] || humane(k.split('.').slice(1).join(' ')), group: GROUP_OF[top] || humane(top), type: known?.[1] || t };
    }).sort((a, b) => a.group.localeCompare(b.group) || (KNOWN[a.key] ? 0 : 1) - (KNOWN[b.key] ? 0 : 1) || a.label.localeCompare(b.label));
    return [...fixed, ...results];
  }

  r.get('/:id/findings-export/columns', handler(async (req, res) => {
    const project = await inspection(String(req.params.id), res.locals.uid);
    const { rows, blind } = await table(project, res.locals.uid, null, false);
    res.json({ columns: columnsOf(rows, blind, await ownLabels(project)), count: rows.length, blind });
  }));

  r.post('/:id/findings-export', handler(async (req, res) => {
    const project = await inspection(String(req.params.id), res.locals.uid);
    const keys: string[] = Array.isArray(req.body?.columns) ? req.body.columns.filter((k: any) => typeof k === 'string' && k.length <= 120).slice(0, 200) : [];
    if (!keys.length) { throw bad('Choose at least one column'); }
    const f = req.body?.filter || {};
    const { rows, blind } = await table(project, res.locals.uid, new Set(keys), true);
    const all = new Map(columnsOf(rows, blind, await ownLabels(project)).map(c => [c.key, c]));
    // a column chosen that these findings don't have (a remembered choice): kept, empty
    const columns = [...new Set(keys)].filter(k => !(blind && COMPARISON.has(k)))
      .map(k => all.get(k) || FIXED.find(c => c.key === k) || { key: k, label: humane(k.split('.').pop() || k), group: '', type: 'text' as ColumnType });
    const list = (v: any) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
    const methods = list(f.methods), statuses = list(f.statuses), reviews = list(f.reviews);
    const min = typeof f.minSeverity === 'number' ? f.minSeverity : null;
    const kept = rows.filter(r => (min === null || (r.severity ?? 0) >= min) && (!methods.length || methods.includes(r.method))
      && (!statuses.length || statuses.includes(r.status)) && (!reviews.length || reviews.includes(r.review)));
    res.json({
      name: [project.name || 'inspection', day(project.inspectionDate)].filter(Boolean).join(' '),
      columns: columns.map(({ key, label, type }) => ({ key, label, type })),
      rows: kept.map(r => columns.map(c => r[c.key] ?? null)),
    });
  }));

  return r;
}
