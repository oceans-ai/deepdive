/**
 * Report templates as HTML (the reports plan, R1; functions/src/reports): what a template can use, the starters, and
 * a template made into a report: with an inspection's data, or with made-up data to preview it.
 *
 *   GET  /v1/templates/catalogue        the placeholders by level, the collections repeating blocks go over, the kinds
 *                                       of block, the fonts, and the Word placeholders each one replaces
 *   GET  /v1/templates/starters         the templates organisations start from (the Word templates, as HTML)
 *   POST /v1/templates/render  { template | starter | templateId (+ which: draft | published, version?), inspectionId?,
 *                                format: html | pdf | check }   with only an inspection: the template it uses
 *                                (template-library.ts resolveFor), and which one that was (used)
 *                                       html: { html, warnings }; pdf: { pdf (base64), pages, warnings }; check: what the
 *                                       template uses that reports don't know, and fields the data has no value for.
 *                                       With an inspection: those who can see it, its data, marked DRAFT; without:
 *                                       made-up data, marked SAMPLE.
 *
 * The report service only turns the HTML into a PDF, fetching nothing (dataOnly): images go in as data: URIs.
 * Saving templates, where they apply and who may change which layer: R2.
 */
import { pendingProposal } from '../ai-pending';
import { thicknessOf } from './thickness';
import { duesOf, scheduleOf, soonest } from '../schedule';
import { thermalValues, thicknessValues } from '../standards-values';
import { captureConditions } from '../environment/capture';
import { dateOf } from '../thickness';
import { PICTURE_KINDS } from '../cameras';
import { additionsOf, allMeasurements, allSpecFields, classOfAsset, industryOfClass, dataSetSourcesOf, specLines } from '../packs';
import { additionsOfAsset } from './modules';
import { appliedOf, classApplies } from '../standards-applied';
import { RECIPES } from '../reports/recipes';
import { equipmentItems } from '../reports/equipment';
import { groupOf, inView, needsImages } from '../reports/groups';
import { applyBrandKit } from './brand-kits';
import { dailyContext, dayOf, sampleExtras } from './daily-context';
import axios from 'axios';
import { Router } from 'express';
import { AccessError, can, canReadProject, isStaffIn } from '../access';
import { COLLECTIONS, FIELDS, LEGACY_FIELDS } from '../reports/fields';
import { ReportContext, renderReport } from '../reports/render';
import { sampleContext } from '../reports/sample';
import { COVER_LAYOUTS, STARTERS, STARTER_OF } from '../reports/starters';
import { BLOCK_TYPES, FILLS, FONTS, ReportTemplate, TONES, TemplateError, imagesOf, normaliseTemplate } from '../reports/template';
import { pathOf, readFile } from './files';
import { compareAndPicture, putImagesIn } from './report-media';
import { expandContent } from './content-blocks';
import { reportingOrg, resolveFor, templateForRender } from './template-library';
import { handler } from './http';
import { signed } from './services';
import { Doc, Store } from './store';
import { seesAll } from './client-view';

const serviceUrl = () => (process.env.REPORT_SERVICE_URL || 'http://localhost:5001').replace(/\/$/, '');
const bad = (m: string) => new AccessError(400, m);
const MAX_IMAGE = 4 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
const SEVERITY = ['', 'Minor', 'Moderate', 'Severe'];
const TEAM_ROLE: Record<string, string> = { owner: 'Lead', editor: 'Inspector', client: 'Client', readonly: 'Observer' };

/** A stored image as a data: URI (a path, or an older record's download link); null when it isn't one. */
async function imageOf(v: any): Promise<string | null> {
  const path = pathOf(typeof v === 'object' && v ? (v.link || v.path || v.url) : v);
  if (!path) { return null; }
  const type = IMAGE_TYPES[path.split('.').pop()!.toLowerCase()];
  if (!type) { return null; }
  try {
    const data = await readFile(path);
    return data.length <= MAX_IMAGE ? `data:${type};base64,${data.toString('base64')}` : null;
  } catch { return null; }
}

const when = (v: any): string | null => {
  if (!v) { return null; }
  const d = v instanceof Date ? v : typeof v?.toDate === 'function' ? v.toDate() : new Date(v?.$time || v);
  return isNaN(+d) ? (typeof v === 'string' ? v : null) : d.toISOString().slice(0, 10);
};
const stamp = (v: any) => +new Date(v?.$time || (typeof v?.toDate === "function" ? v.toDate() : v) || 0) || 0;
const created = (d: Doc) => stamp(d.createdTime) || stamp(d.createdAt);

/** An inspection's data, as the catalogue names it (reports/fields.ts). */
/** logo: the template's own logo, already a data: URI (render checks whose files a template may use). */
/** An inspection's live findings (not removed or rejected), oldest first, with their references (F-001…): as the
 *  reports and the findings export (findings-export.ts) number them. */

/** A data set's capture conditions as a report row (the report's "Conditions during the inspection"). */
export function conditionsRow(c: any): Record<string, any> {
  const TYPE: Record<string, string> = { rgb: 'Visual', thermal: 'Thermal', video: 'Video', xray: 'X-ray', other: 'Other' };
  const local = (iso: string, o: any) => new Date(iso).toLocaleString('en-GB', { timeZone: c.zone, ...o });
  const range = (a: number | null, b: number | null, u: string) => a === null ? '' : a === b ? `${a} ${u}` : `${a}–${b} ${u}`;
  const w = c.weather;
  const out = (c.checks || []).filter((k: any) => k.ok === false);
  return {
    name: c.name, type: TYPE[c.dataType] || '',
    captured: c.start ? `${local(c.start, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}–${local(c.end, { hour: '2-digit', minute: '2-digit' })} (${c.zone})` : '',
    air: w ? range(w.temp.min, w.temp.max, '°C') : '', wind: w ? `${w.wind} m/s, gusts ${w.gust} m/s` : '', cloud: w ? `${w.cloud.mean} %` : '',
    irradiance: c.recorded?.irradiance !== undefined ? `${c.recorded.irradiance} W/m² (on site)` : w ? range(w.solar.min, w.solar.max, 'W/m²') : '',
    rain: w ? `${w.rain} mm (24 h before: ${w.rainBefore} mm)` : '', waves: w && w.wave !== null ? `${w.wave} m` : '',
    checks: (c.checks || []).map((k: any) => `${k.label} ${k.value ?? '—'} ${k.unit}, ${k.worst === 'max' ? 'at most' : 'at least'} ${k.limit} (${k.source}): ${k.ok === false ? 'outside' : k.ok ? 'within' : 'unknown'}`).join('; '),
    state: c.state === 'outside' ? `Outside the limits: ${out.map((k: any) => k.label.toLowerCase()).join(', ')}` : c.state === 'within' ? 'Within the limits'
      : c.state === 'no-limits' ? 'No limits set' : c.state === 'partly' ? 'Partly checked' : c.state === 'no-times' ? 'No capture times' : c.state === 'no-place' ? 'The asset has no place' : 'No weather data',
    events: (c.events || []).map((e: any) => `${e.label}${e.name ? ' ' + e.name : ''} (${e.day})`).join(', '),
  };
}

export function liveFindings(all: Doc[]): { f: Doc, ref: string }[] {
  // not an AI proposal no one accepted yet (../ai-pending.ts)
  return all.filter(f => !f.deletedBy && f.status !== 'rejected' && f.decision !== 'rejected' && !pendingProposal(f)).sort((a, b) => created(a) - created(b))
    .map((f, i) => ({ f, ref: f.ref || `F-${String(i + 1).padStart(3, '0')}` }));
}

/** An asset class's name for people (frontend models/hierarchy.ts ASSET_CLASSES), not its key ("generic-asset"). */
const CLASS_NAMES: Record<string, string> = {
  'wind-turbine': 'Wind turbine', 'offshore-substation': 'Offshore substation', 'met-mast': 'Met mast', 'solar-block': 'Solar block',
  'inverter-station': 'Inverter station', platform: 'Platform', jacket: 'Jacket', flare: 'Flare', pipeline: 'Pipeline', riser: 'Riser',
  'subsea-structure': 'Subsea structure', 'subsea-cable': 'Subsea cable', 'process-unit': 'Process unit', 'storage-tank': 'Storage tank',
  'pressure-vessel': 'Pressure vessel', 'piping-system': 'Piping system', vessel: 'Vessel', bridge: 'Bridge', 'telecom-tower': 'Telecom tower',
  building: 'Building', 'generic-asset': 'General asset' };
export function classNameOf(key: string | null | undefined): string {
  if (!key) { return ''; }
  return CLASS_NAMES[key] || key.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase());
}

export async function inspectionContext(store: Store, project: Doc, logo?: string | null, opts: { pictures?: boolean } = {}): Promise<ReportContext> {
  const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
  const [site, vendor, owner, initialsAll, findingsAll] = await Promise.all([
    asset?.siteId ? store.records.get('sites', asset.siteId) : null,
    project.domain ? store.records.get('organisations', project.domain) : null,
    asset?.ownerOrg ? store.records.get('organisations', asset.ownerOrg) : null,
    store.projectChildren(project.id, 'initials').catch(() => [] as Doc[]),
    store.listFindings({ projectId: project.id }).catch(() => [] as Doc[]),
  ]);
  const profile = project.profile?.id ? await store.records.get('asset_profiles', project.profile.id).catch(() => null) : null;
  // the standards the inspection applies (its own choice; older ones: all its profile's): standards-applied.ts
  const applied = appliedOf(project, profile);
  const standards = applied.map(r => r.code).join(', ');
  const initials: any = initialsAll.sort((a, b) => created(b) - created(a))[0] || {};
  const company = asset?.ownerOrg ? (await store.records.list('assets-company', { enterpriseId: asset.ownerOrg }))[0] || null : null;
  const self = !!owner && !!vendor && owner.id === vendor.id;

  const numbered = liveFindings(findingsAll);
  const live = numbered.map(x => x.f);
  const tagIds = [...new Set(live.flatMap(f => [...(f.assetTagIds || []), ...(f.manualTagIds || [])]))].slice(0, 500);
  const tags = new Map((await Promise.all(tagIds.map(id => store.records.get('asset_tags', id)))).filter(Boolean).map(t => [t!.id, t!.name]));
  // daily reports don't show findings' pictures or history: not looked up for them
  const cmp = opts.pictures === false ? { media: {}, change: {} as Record<string, any>, resolved: [], history: [], summary: {} } : await compareAndPicture(store, project, live);
  // each finding's measurements in words (the pack's and the organisation's own, with units): what was sized, whatever
  // the method (a PAUT indication's length and through-wall height, a blade crack's length …)
  const measureDefs = allMeasurements(asset ? await additionsOfAsset(store, asset) : undefined).filter(m => m.computed !== 'thermal.deltaT');
  const measuresOf = (f: any): string => measureDefs.filter(m => f.values && f.values[m.key] !== undefined && f.values[m.key] !== null && f.values[m.key] !== '')
    .map(m => `${m.label} ${m.type === 'yesno' ? (f.values[m.key] ? 'yes' : 'no') : f.values[m.key]}${m.unit && m.type === 'number' ? (m.unit === '%' ? ' %' : ` ${m.unit}`) : ''}`).join(' · ');
  const findings = numbered.map(({ f, ref }) => ({
    _key: f.id, change: cmp.change[f.id]?.change || '', previousSeverity: cmp.change[f.id]?.previousSeverity || '', previousDate: cmp.change[f.id]?.previousDate || null,
    ref, class: f.defectClass || f.classKey || '', severity: typeof f.severity === 'number' ? f.severity : null,
    severityLabel: f.severityLabel || SEVERITY[f.severity] || '', status: f.status || '', review: f.reviewStatus || '', method: f.method || f.kind || '',
    // each tag once (a tag set by hand is often also among the matched ones), none taken off the finding
    location: [...new Set<string>([...(f.assetTagIds || []), ...(f.manualTagIds || [])])].filter(t => !(f.excludedTagIds || []).includes(t))
      .map((t: string) => tags.get(t)).filter(Boolean).join(' · ') || f.module?.label || '',
    note: f.note || '', length: f.measurements?.lengthMm ?? null, area: f.measurements?.areaMm2 ?? null,
    deltaT: f.thermal?.deltaT ?? null, maxTemp: f.thermal?.max ?? null, found: when(f.createdAt),
    // the industry packs' measurements, and those saved on its image (P2)
    ...(f.values && typeof f.values === 'object' ? f.values : {}),
    imageMeasurements: (cmp.media[f.id]?.own?.lines || []).map((l: any) => l.text).join('; '),
    measurements: measuresOf(f),
  }));
  const counts: Record<string, number> = {};
  findings.forEach(f => { if (f.severityLabel) { counts[f.severityLabel] = (counts[f.severityLabel] || 0) + 1; } });
  // a wind turbine's: where its findings are on the blades (the blade-map block; api/blade-map.ts)
  let bladeMap: ReportContext['bladeMap'] = null, towerMap: ReportContext['towerMap'] = null, nacelleMap: ReportContext['nacelleMap'] = null;
  let jacketMap: ReportContext['jacketMap'] = null, subseaMap: ReportContext['subseaMap'] = null;
  if (asset?.substructure) {            // an offshore turbine's substructure (the subsea-map block; api/subsea-map.ts)
    const { subseaMapFor, subseaMapNote } = require('./subsea-map');
    const sm = await subseaMapFor(store, project).catch((e: any) => { console.warn('subsea map', e?.message); return null; });
    if (sm) { subseaMap = { foundation: sm.foundation, substructure: sm.substructure, items: sm.items, note: subseaMapNote(sm) }; }
  }
  if (asset?.jacket) {                  // a jacket's members (the jacket-map block; api/jacket-map.ts)
    const { jacketMapFor, jacketMapNote } = require('./jacket-map');
    const jm = await jacketMapFor(store, project).catch((e: any) => { console.warn('jacket map', e?.message); return null; });
    if (jm) { jacketMap = { jacket: jm.jacket, items: jm.items, note: jacketMapNote(jm) }; }
  }
  if (['wind-turbine', 'floating-wind-turbine'].includes(String(classOfAsset(asset) || ''))) {
    const { bladeMapFor, bladeMapNote } = require('./blade-map');
    const bm = await bladeMapFor(store, project).catch((e: any) => { console.warn('blade map', e?.message); return null; });
    if (bm) { bladeMap = { spec: bm.spec, items: bm.items, note: bladeMapNote(bm) }; }
    const { towerMapFor, towerMapNote } = require('./tower-map');
    const tm = await towerMapFor(store, project).catch((e: any) => { console.warn('tower map', e?.message); return null; });
    if (tm) { towerMap = { tower: tm.tower, items: tm.items, note: towerMapNote(tm) }; }
    const { nacelleMapFor, nacelleMapNote } = require('./nacelle-map');
    const nm = await nacelleMapFor(store, project).catch((e: any) => { console.warn('nacelle map', e?.message); return null; });
    if (nm) { nacelleMap = { nacelle: nm.nacelle, items: nm.items, note: nacelleMapNote(nm) }; }
  }
  const worst = findings.reduce((m: any, f) => (f.severity !== null && (m === null || f.severity > m.severity) ? f : m), null);

  const people = Object.entries(project.people || {}) as [string, any][];
  const team = (await Promise.all(people.map(async ([uid, p]) => {
    const u = await store.records.get('users', uid);
    return u ? { name: u.displayName || u.email || '', email: u.email || '', role: TEAM_ROLE[p?.role] || p?.role || '', organisation: vendor?.name || '' } : null;
  }))).filter(Boolean) as Record<string, any>[];

  const report = {
    title: initials.reportTitle || '', documentNumber: initials.documentNumber || '', projectNumber: initials.projectNumber || '',
    contractNumber: initials.contractNumber || '', revision: initials.revision || String((project.sealed?.revision || 0) + 1), date: when(initials.date) || new Date().toISOString().slice(0, 10),
    author: initials.author || '', checker: initials.checker || '', approver: initials.approver || '', status: 'draft',
  };
  const values: Record<string, any> = {
    'org.name': vendor?.name || '', 'org.logo': logo || (await imageOf(initials.yourLogo)),
    'client.name': self ? (company?.companyName || asset?.companyName || owner?.name || '') : (owner?.name || company?.companyName || asset?.companyName || ''),
    'client.logo': await imageOf(initials.clientLogo),
    'client.address': company?.address || '', 'client.city': company?.city || '', 'client.state': company?.state || '', 'client.zip': company?.zip || '',
    'client.country': company?.country || '', 'client.phone': company?.phone || company?.contactPhone || '', 'client.contactName': company?.contactName || '',
    'client.contactEmail': company?.contactEmail || '',
    'site.name': site?.name || '', 'site.type': site?.siteType || '', 'site.location': site?.location || '', 'site.description': site?.description || '',
    'site.latitude': site?.latitude ?? null, 'site.longitude': site?.longitude ?? null,
    'asset.name': asset?.assetName || '', 'asset.ref': asset?.assetId || '', 'asset.number': asset?.assetNumber || '', 'asset.type': asset?.assetType || '',
    'asset.industry': asset?.industry || industryOfClass(classOfAsset(asset)) || '', 'asset.class': asset?.eqClass || classNameOf(asset?.assetClass) || '', 'asset.subClass': asset?.eqSubClass || '',
    'asset.location': asset?.location || '', 'asset.country': asset?.country || '', 'asset.commissioned': when(asset?.dateOfComm),
    'asset.latitude': asset?.latitude ?? null, 'asset.longitude': asset?.longitude ?? null, 'asset.contactName': asset?.contactName || '',
    'asset.contactEmail': asset?.email || '', 'asset.workContact': asset?.workContact || '', 'asset.mobileContact': asset?.mobileContact || '',
    'asset.department': asset?.department || '',
    'asset.specification': specLines(asset),
    ...Object.fromEntries(allSpecFields().map(f => [`asset.spec.${f.key}`, asset?.spec?.[f.key] ?? (f.type === 'number' ? null : '')])),
    'inspection.name': project.name || '',
    'inspection.type': project.inspectionTypeTitle || project.inspectionType
      || (Array.isArray(project.methods) && project.methods.length ? `${project.methods.join(' and ')} inspection` : project.projectType ? `${project.projectType} inspection` : ''),
    'inspection.methods': Array.isArray(project.methods) ? project.methods : [], 'inspection.start': when(project.inspectionDate),
    'inspection.end': when(project.inspectionEndDate),
    'inspection.dates': project.inspectionDate ? [when(project.inspectionDate), when(project.inspectionEndDate) || when(project.inspectionDate)] : null, 'inspection.profile': project.profile?.title || '',
    'inspection.standard': standards ? `informed by ${standards}` : '', 'inspection.scope': project.scope || project.projectScope || '',
    ...Object.fromEntries(Object.entries(report).map(([k, v]) => [`report.${k}`, v])),
    'summary.findings': findings.length, 'summary.openFindings': findings.filter(f => f.status !== 'closed').length,
    'summary.highestSeverity': worst?.severityLabel || '',
    'summary.bySeverity': Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', '),
  };
  // the inspection's defect classes (their profile's standard classes) and the standards the profile is informed by
  // (an inspection made from the library's profile: that version's classes)
  const classesFrom = profile || (project.profile?.key ? await store.records.get('profile_library', `${project.profile.key}__v${project.profile.version}`).catch(() => null) : null);
  const profileClasses = new Map((Array.isArray(classesFrom?.defectClasses) ? classesFrom!.defectClasses : []).map((c: any) => [c.key, c]));
  const classDocs = await store.records.list('tags', { projectId: project.id }).catch(() => [] as Doc[]);
  const classes = classDocs.flatMap(d => (Array.isArray(d.tags) ? d.tags : [])).filter((c: any) => c?.tag && c.status !== 'deleted' && c.status !== 'de-active')
    .map((c: any) => {
      const std: any = profileClasses.get(c.profileClassKey || c.rollsUpTo);
      const mine = findings.filter(f => f.class === c.tag);
      const top = mine.reduce((m: any, f) => (f.severity !== null && (!m || f.severity > m.severity) ? f : m), null);
      return { name: c.tag, description: c.description || std?.description || '',
               levels: (Array.isArray(c.levels) ? c.levels : []).map((l: any) => `${l.level} ${l.label ?? l.title ?? ''}`.trim()).join(' · '),
               standardClass: std?.name || '', reference: c.reference || std?.reference || '', findings: mine.length, highest: top?.severityLabel || '',
               _applies: classApplies({ standards: c.standards || std?.standards }, applied) };
    })
    // classes of standards it doesn't apply only where findings use them
    .filter((c: any) => c._applies || c.findings > 0).map(({ _applies, ...c }: any) => c);
  // where the thermal values come from (a free default, values entered from a licensed copy…): standards-values.ts
  const tv = thermalValues((classesFrom as any)?.thermal?.pv);
  if (tv) { values['inspection.thermalValues'] = tv.text; }
  const standardsList = applied.map(r => ({ code: r.code, title: r.title || '', custom: r.custom ? 'Client specification' : '' }));
  const revisions = report.revision || report.author
    ? [{ rev: report.revision, date: report.date, description: '', author: report.author, reviewer: report.checker, approver: report.approver }] : [];
  // the findings by asset tag, and by the inspection's saved views (reports/groups.ts): sections per group
  const byTag = new Map<string, Record<string, any>[]>();
  numbered.forEach(({ f }, i) => [...new Set<string>([...(f.assetTagIds || []), ...(f.manualTagIds || [])])]
    .forEach(t => { if (tags.has(t)) { byTag.set(t, [...(byTag.get(t) || []), findings[i]]); } }));
  const tagGroups = [...byTag.entries()].map(([t, items]) => groupOf(tags.get(t) || '', items))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const savedViews = [...await store.records.list('saved_views', { projectId: project.id }).catch(() => [] as Doc[]),
                      ...(project.domain ? (await store.records.list('saved_views', { domain: project.domain }).catch(() => [] as Doc[])).filter(v => !v.projectId) : [])];
  const imagesOf = new Map<string, Doc | null>();
  const viewGroups: Record<string, any>[] = [];
  for (const v of savedViews) {
    const kept: Record<string, any>[] = [];
    for (let i = 0; i < numbered.length; i++) {
      const f = numbered[i].f;
      let img: Doc | null = null;
      if (needsImages(v.filter) && f.imageId) {
        if (!imagesOf.has(f.imageId)) { imagesOf.set(f.imageId, await store.records.get('images', f.imageId).catch(() => null)); }
        img = imagesOf.get(f.imageId) || null;
      }
      if (inView(f, img, v.filter)) { kept.push(findings[i]); }
    }
    viewGroups.push(groupOf(v.name || 'View', kept, { scope: v.projectId ? 'This inspection' : 'The organisation' }));
  }
  viewGroups.sort((a, b) => a.name.localeCompare(b.name));

  // the equipment used (the inspection's and its data sets'), with its calibration on the inspection's date
  const sets = await store.records.list('datasets' as any, { projectId: project.id }).catch(() => [] as Doc[]);
  const add = await additionsOfAsset(store, asset);      // the organisation's own kinds and sources (packs P7)
  const equipment = equipmentItems(project, sets.filter(d => !d.deletedDate).map(d => ({ name: d.name || String(d.id).split('/').pop(), equipment: d.equipment, cameras: d.cameras })),
                                   when(project.inspectionDate), add);
  // the data sets: where the data came from (their source, from the asset's pack), how much, the equipment used
  const sources = new Map(dataSetSourcesOf(classOfAsset(asset), add).map(d => [d.key, d.label]));
  const TYPE: Record<string, string> = { rgb: 'Visual', thermal: 'Thermal', video: 'Video', xray: 'X-ray', other: 'Other' };
  const setItems = new Map<string, number>();
  (await store.records.list('images', { projectId: project.id }).catch(() => [] as Doc[]))
    .filter(d => !d.deleted && !d.parentImgId).forEach(d => setItems.set(d.folderPath || '', (setItems.get(d.folderPath || '') || 0) + 1));
  const dataSets = sets.filter(d => !d.deletedDate).map(d => ({
    name: d.name || String(d.id).split('/').pop(), source: (d.dataSource && sources.get(d.dataSource)) || (d.dataType ? TYPE[d.dataType] || '' : ''),
    type: TYPE[d.dataType] || '', items: setItems.get(d.id) || 0, equipment: (d.equipment || []).map((u: any) => u?.name).filter(Boolean).join(', '),
    note: d.note || '', date: when(d.createdAt),
  }));
  // the conditions each data set was captured in (environment/capture.ts: the weather at the asset, the limits)
  const cc: any = await captureConditions(store, project, { fetch: true }).catch(() => null);
  const conditions = (cc?.sets || []).map((c: any) => conditionsRow(c));
  if (cc?.sets?.some((c: any) => c.weather)) { values['inspection.conditionsCredit'] = [cc.note, ...(cc.credits || [])].join(' '); }
  // UT thickness at each CML as of the inspection's date (the Thickness module)
  const th = asset ? await thicknessOf(store, { ...asset, id: project.assetId }, dateOf(project.inspectionDate)).catch(() => null) : null;
  const STATE_TEXT: Record<string, string> = { 'below-tmin': 'At or below tmin', due: 'Measurement due', 'no-tmin': 'No tmin given',
                                               'one-reading': 'One reading', 'no-reading': 'Not measured', ok: 'Within tmin' };
  // a CML only PEC has screened so far is in the PEC table, not here as "not measured" (as on the Thickness tab)
  const walled = new Set((th?.readings || []).map((r: any) => r.tagId));
  const pecOnly = new Set((th?.pec || []).map((p: any) => p.tagId).filter((id: string) => !walled.has(id)));
  const cmls = (th?.cmls || []).filter((c: any) => !pecOnly.has(c.id)).map((c: any) => {
    const a: any = th!.assessment.cmls.find((x: any) => x.tagId === c.id) || {};
    const mine: any = th!.readings.find((r: any) => r.tagId === c.id && r.projectId === project.id);
    const before = mine ? a.previous : a.latest;
    return { name: c.name, component: c.component || '', nominal: a.nominal ?? null, tmin: a.tmin ?? null, previous: before?.value ?? null,
             previousDate: before?.date || '', reading: mine ? mine.value : null, points: (mine?.points || []).join(', '), longRate: a.longRate ?? null,
             shortRate: a.shortRate ?? null, remainingLife: a.remainingLife ?? null, next: a.next || '', state: STATE_TEXT[a.state] || '',
             method: mine?.method || '' };
  });
  // PEC screening (issue #4): this inspection's PEC readings, kept apart from the wall readings and their rates
  const names = new Map((th?.cmls || []).map((c: any) => [c.id, c]));
  const pec = (th?.pec || []).filter((p: any) => p.projectId === project.id).map((p: any) => {
    const c: any = names.get(p.tagId) || {};
    const a: any = th!.assessment.cmls.find((x: any) => x.tagId === p.tagId) || {};
    return { name: c.name || '', component: c.component || '', wallPercent: p.wallPercent ?? null, wall: p.value ?? null, nominal: a.nominal ?? null,
             tmin: a.tmin ?? null, footprint: p.footprint ?? null, insulation: p.insulation ?? null, followUp: !p.screen ? '' : p.followedUp ? `Measured with ${p.followedUp.method}: ${p.followedUp.value} mm (${String(p.followedUp.date).slice(0, 10)})` : 'UT follow-up' };
  }).sort((x: any, y: any) => String(x.name).localeCompare(String(y.name), undefined, { numeric: true }));
  if (pec.length) { values['inspection.pecFollowUp'] = pec.filter((p: any) => p.followUp === 'UT follow-up').length; }
  // the asset's schedule as of the inspection: what was done up to its date, and when each kind is next due
  let schedule: any[] = [];
  if (asset) {
    const upTo = dateOf(project.inspectionEndDate || project.inspectionDate);
    const [items, ps, evs] = await Promise.all([
      scheduleOf(store, { ...asset, id: project.assetId }).catch(() => []),
      store.records.list('projects', { assetId: project.assetId }).then(l => l.filter(p => !p.deleted && !p.deletedDate && !p.deletedBy
        && (!upTo || String(dateOf(p.inspectionDate) || '') <= upTo))).catch(() => [] as Doc[]),
      store.records.list('asset_events', { assetId: project.assetId }).then(l => l.filter(e => !e.deleted && (!upTo || String(e.date || '') <= upTo))).catch(() => [] as Doc[]),
    ]);
    const dues = duesOf(items, ps, evs).filter(d => !d.off);
    const every = (m: number) => m % 12 === 0 ? `${m / 12} year${m === 12 ? '' : 's'}` : `${m} months`;
    schedule = dues.map(d => ({ title: d.title, interval: every(d.everyMonths), everyMonths: d.everyMonths, last: d.last, next: d.nextDue,
                                basis: d.from === 'asset' ? 'This asset' : d.from === 'organisation' ? 'The organisation' : d.draft ? 'Profile (draft)' : 'Profile' }));
    values['inspection.nextDue'] = soonest(dues) || '';
  }
  if (th && cmls.length) {
    values['inspection.thicknessRules'] = `Next measurement at ${Math.round(th.rules.fraction * 100)} % of the remaining life, at most ${th.rules.maxYears} years, by the `
      + `${th.rules.rate === 'long' ? 'long-term' : th.rules.rate === 'short' ? 'short-term' : 'higher of the long- and short-term'} rate`
      + `${th.rules.baseline === 'nominal' ? ', from the nominal at commissioning' : ''}. ${th.rules.confirmed ? th.rules.basis : 'Draft rules, not yet confirmed by the organisation.'}`;
    values['inspection.thicknessNext'] = th.assessment.next || '';
    values['inspection.thicknessValues'] = thicknessValues(th.rules).text;
    values['inspection.thicknessBelowTmin'] = th.assessment.belowTmin;
  }
  // what was decided about this inspection's defects (recommendations.ts): approved and after, most urgent first
  const refOf = new Map(numbered.map(({ f, ref }) => [f.id, ref] as [string, string]));
  const chainOf = new Map(numbered.map(({ f }) => [f.defectId || f.id, f.id] as [string, string]));
  const URG: Record<string, number> = { immediate: 0, by: 1, 'next-outage': 2, 'next-inspection': 3 };
  const ACT: Record<string, string> = { none: 'No action (record only)', monitor: 'Monitor', repair: 'Repair', replace: 'Replace', inspect: 'Inspect further',
                                        assess: 'Engineering assessment', 'make-safe': 'Make safe now' };
  const WHEN: Record<string, string> = { immediate: 'Immediately', 'next-outage': 'At the next planned maintenance', 'next-inspection': 'By the next inspection' };
  const STATUS: Record<string, string> = { approved: 'Approved', sent: 'Sent to maintenance', 'in-progress': 'In progress', done: 'Done', deferred: 'Deferred' };
  const OUT: Record<string, string> = { repaired: 'Repaired', replaced: 'Replaced', 'no-defect-found': 'No defect found on site', 'worse-than-reported': 'Worse than reported', other: 'Done' };
  const recs = project.assetId ? (await store.records.list('recommendations', { assetId: project.assetId }).catch(() => [] as Doc[]))
    .filter((r: any) => !r.deleted && STATUS[r.status] && (r.projectId === project.id || (r.findingIds || []).some((id: string) => refOf.has(id))
      || (r.caseIds || []).some((c: string) => chainOf.has(c)))) : [];
  const recommendations = recs.map((r: any) => {
    const ids = [...(r.findingIds || []), ...(r.caseIds || []).map((c: string) => chainOf.get(c)).filter(Boolean)];
    const refs = Array.from(new Set(ids.map((id: string) => refOf.get(id)).filter(Boolean)));
    return { _key: r.id, order: (URG[r.urgency?.kind] ?? 9) * 10 + (r.critical ? 0 : 1), refs: refs.join(', '),
             defects: (r.cases || []).map((c: any) => [c.defectClass, c.severityLabel].filter(Boolean).join(' · ')).join('; '),
             location: (r.cases || []).map((c: any) => c.placeText).filter(Boolean).join('; '),
             action: `${ACT[r.action] || r.action}${r.method ? ` (${r.method})` : ''}`, when: r.urgency?.kind === 'by' ? `By ${r.urgency.date}` : WHEN[r.urgency?.kind] || '',
             reason: r.reason || '', status: STATUS[r.status], decidedBy: r.decidedByName || '', decidedAt: r.decidedAt?.$time || r.decidedAt || null,
             workOrder: r.external ? `${r.external.workOrder} (${r.external.system})` : '', critical: r.critical ? 'Yes' : 'No',
             outcome: r.outcome ? `${OUT[r.outcome.kind] || r.outcome.kind}${r.outcome.completedAt ? ` on ${String(r.outcome.completedAt).slice(0, 10)}` : ''}` : '' };
  }).sort((a, b) => a.order - b.order);
  return { values: { ...values, ...cmp.summary },
           collections: { findings, recommendations, team, revisions, resolved: cmp.resolved, history: cmp.history, classes, standards: standardsList, equipment, dataSets, conditions, cmls, pec, schedule,
                          tags: tagGroups, views: viewGroups }, media: cmp.media, bladeMap, towerMap, nacelleMap, jacketMap, subseaMap };
}

function templateFrom(b: any): ReportTemplate {
  if (b?.starter) {
    const s = STARTER_OF.get(String(b.starter));
    if (!s) { throw bad(`No starter "${String(b.starter).slice(0, 40)}" (${STARTERS.map(x => x.key).join(', ')})`); }
    return s.template;
  }
  if (!b?.template) { throw bad('A template, or a starter'); }
  try { return normaliseTemplate(b.template); } catch (e: any) {
    if (e instanceof TemplateError) { const err: any = bad(`The template isn't usable: ${e.message}`); err.problems = e.problems; throw err; }
    throw e;
  }
}

/** The images a template names, as data: URIs: only an organisation's template images (templates/<orgId>/…), of
 *  the saved template's own organisation, or (a template sent as it is) of an organisation the caller works in. */
export async function filesFor(t: ReportTemplate, savedOrg: string | null, uid: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const ok = new Map<string, boolean>();
  for (const path of imagesOf(t)) {
    const org = /^templates\/([^/]+)\//.exec(path)?.[1];
    if (!org || path.includes('..')) { continue; }
    if (!ok.has(org)) { ok.set(org, org === savedOrg || await isStaffIn(org, uid)); }
    if (!ok.get(org)) { continue; }
    const data = await imageOf(path);
    if (data) { out[path] = data; }
  }
  return out;
}

/** HTML into a PDF, by the report service; the PDF and its number of pages. */
export async function htmlToPdf(html: string, authorization: string, pdfVariant?: string): Promise<{ pdf: Buffer, pages: number }> {
  const call = await signed({ html, dataOnly: true, ...(pdfVariant ? { pdfVariant } : {}) }, authorization);
  // reports with images are large: the HTML carries them (data: URIs)
  const r = await axios.post(`${serviceUrl()}/v2/render-pdf`, call.data, { headers: call.headers, timeout: 600000, responseType: 'arraybuffer',
                                                                           maxContentLength: 400 * 1024 * 1024, maxBodyLength: 400 * 1024 * 1024 })
    .catch((e: any) => {
      console.error('render-pdf', e?.response?.status || '', e?.code || '', e?.message || e, `${Math.round(call.data.length / 1024)} KB`);
      throw new AccessError(502, e?.response?.status === 403 ? 'The report service refused the call'
        : e?.response?.status === 413 ? 'The report is too large for the report service' : 'The report service is not available');
    });
  return { pdf: Buffer.from(r.data), pages: Number(r.headers['x-pages']) || 0 };
}

export async function render(store: Store, uid: string, b: any, authorization: string) {
  const format = ['html', 'pdf', 'check'].includes(b?.format) ? b.format : 'html';
  let project: Doc | null = null;
  if (b?.inspectionId) {
    project = typeof b.inspectionId === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(b.inspectionId) ? await store.project(b.inspectionId) : null;
    if (!project || !(await canReadProject(project, uid))) { throw new AccessError(404, 'No such inspection'); }
    // a draft holds every finding and photo: those who work on the inspection (a client reads its issued reports,
    // made of what they may see: client-view.ts)
    if (!(await seesAll(uid, project)) && !(await can(uid, 'review', { project })) && !(await can(uid, 'approve', { project }))) { throw new AccessError(403, 'Report drafts are for the inspection\'s team: its issued reports are under Reports'); }
  }
  // which template: one given, a saved one (its draft or a published version), or the one the inspection uses
  let template: ReportTemplate, used: any = null, orgId: string | null = null;
  if (b?.templateId) {
    const r = await templateForRender(store, String(b.templateId), uid, b.which === 'draft' ? 'draft' : 'published', Number(b.version) || undefined);
    template = r.template; orgId = r.orgId;
  } else if (b?.starter || b?.template) {
    template = templateFrom(b);
  } else if (project) {
    const r = await resolveFor(store, project, b?.kind === 'daily' ? 'daily' : 'inspection');
    template = r.template; orgId = r.templateId ? reportingOrg(project) : null;
    used = { templateId: r.templateId, version: r.version, title: r.title, because: r.because };
  } else { throw bad('A template, a starter, a saved template (templateId) or an inspection'); }
  // standard blocks put in place: the template's organisation's (the inspection's, or one the caller works in)
  const blockOrg = orgId || (project ? reportingOrg(project) : null)
    || (typeof b?.orgId === 'string' && /^[A-Za-z0-9_.@-]{1,120}$/.test(b.orgId) && await isStaffIn(b.orgId, uid) ? b.orgId : null);
  template = (await expandContent(store, template, blockOrg, project)).template;
  const files = await filesFor(template, orgId || blockOrg, uid);
  const logo = template.brand.logo ? files[template.brand.logo] || null : null;
  // a daily template (R6): the day's data, from the daily report asked for or the inspection's latest one
  let ctx: ReportContext;
  if (template.kind === 'daily' && project) {
    const days = await store.projectChildren(project.id, 'daily-reports').catch(() => [] as Doc[]);
    const d = (typeof b?.dailyReportId === 'string' ? days.find(x => x.id === b.dailyReportId) : null)
      || days.sort((x, y) => String(dayOf(y.reportDate) || '').localeCompare(String(dayOf(x.reportDate) || '')))[0] || null;
    ctx = await dailyContext(store, project, d, template, logo);
  } else {
    ctx = project ? await inspectionContext(store, project, logo) : sampleContext();
    if (!project && template.kind === 'daily') { sampleExtras(ctx, template); }
  }
  ctx.files = files;
  if (logo) { ctx.values['org.logo'] = logo; }
  // the client's brand kit, when the template asks for it or the client runs the installation (brand-kits.ts)
  if (project) { template = (await applyBrandKit(store, template, ctx, project)).template; }
  const out = renderReport(template, ctx, { watermark: b?.watermark === false ? undefined : project ? 'DRAFT' : 'SAMPLE' });
  // for the editor's checks and placeholder picker (R7): what is unknown, what has no value here, how many items each
  // list has, and (asked for) each field's value as text
  const extra = { unknown: out.unknown, missing: out.missing, counts: Object.fromEntries(Object.entries(ctx.collections || {}).map(([k, v]) => [k, (v || []).length])),
                  ...(b?.withValues ? { values: valuesAsText(ctx.values) } : {}) };
  if (format === 'check') { return { warnings: out.warnings, advice: out.advice || [], used, ...extra }; }
  const html = await putImagesIn(out.html, out.images);
  if (format === 'html') { return { html, warnings: out.warnings, advice: out.advice || [], used, ...extra }; }
  const { pdf, pages } = await htmlToPdf(html, authorization);
  return { pdf: pdf.toString('base64'), pages, warnings: out.warnings, advice: out.advice || [], used, ...extra };
}

/** Field values as short text (the placeholder picker shows what each would put in): images as "(image)". */
function valuesAsText(values: Record<string, any>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values || {})) {
    if (v === null || v === undefined || v === '') { continue; }
    if (typeof v === 'string' && v.startsWith('data:image/')) { out[k] = '(image)'; continue; }
    const s = Array.isArray(v) ? v.join(', ') : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    out[k] = s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  return out;
}

export function templateRoutes(store: Store) {
  const r = Router();
  r.get('/catalogue', handler(async (req, res) => {
    // ?orgId=: the organisation's own measurements as finding fields too (packs P7), for its staff
    const orgId = typeof req.query.orgId === 'string' ? req.query.orgId : '';
    const org = orgId && await isStaffIn(orgId, res.locals.uid) ? await store.records.get('organisations', orgId) : null;
    const own = additionsOf(org).measurements;
    const collections = own.length ? COLLECTIONS.map(c => c.key !== 'findings' ? c : { ...c, fields: [...c.fields,
      ...own.map(m => ({ key: m.key, label: `${m.label}${m.unit ? ` (${m.unit})` : ''}`, type: m.type === 'number' ? 'number' : 'text' }))] }) : COLLECTIONS;
    res.json({ fields: FIELDS, collections, blocks: BLOCK_TYPES, fonts: Object.entries(FONTS).map(([name, f]) => ({ name, note: f.note })),
               legacy: LEGACY_FIELDS, covers: COVER_LAYOUTS, tones: TONES, fills: FILLS, pictureKinds: PICTURE_KINDS,
               recipes: RECIPES.map(r => ({ key: r.key, title: r.title, description: r.description, kind: r.kind, pack: r.pack || null, defaultFor: r.defaultFor, blocks: r.blocks })) });
  }));
  r.get('/starters', handler(async (_req, res) => {
    res.json(STARTERS.map(s => ({ key: s.key, basedOn: s.basedOn, title: s.template.title, description: s.template.description || '', template: s.template, pack: s.pack || null, classes: s.classes || null })));
  }));
  r.post('/render', handler(async (req, res) => { res.json(await render(store, res.locals.uid, req.body, String(req.headers.authorization || ''))); }));
  return r;
}
