/**
 * UT thickness readings and their assessment (Oil & gas and process, step 2; ../thickness.ts does the sums). Assets
 * whose kind has the Thickness module switched on (packs.ts MODULES 'thickness').
 *
 *   GET    /v1/assets/:id/thickness                  its CMLs, every reading, the assessment now: the asset's people
 *   GET    /v1/inspections/:id/thickness             the same as of the inspection's date, with its own readings
 *   POST   /v1/inspections/:id/thickness/readings    { rows: [{ cml | tagId, readings | reading, component?, nominal?, tmin?, note?,
 *                                                    method?, wallPercent?, footprint?, insulation? }], method?, dryRun? }
 *                                                    the inspection's editors: a reading per CML (again: replaced),
 *                                                    the CML found by name, else by its code (a client's register), else
 *                                                    made (asset tags of kind 'cml'), or the tag picked for the row (it
 *                                                    becomes a CML); components found by name or code, else made;
 *                                                    nominal and tmin set on the CML when given. dryRun: how each row
 *                                                    would be matched ({ rows: [{ cml, tagId, tagName, by: name | code |
 *                                                    picked | new, componentTagId, componentNew }] }), nothing written
 *   DELETE /v1/inspections/:id/thickness/readings/:tagId?method=   (UT when not given)
 *   GET    /v1/orgs/:orgId/thickness-rules           the organisation's rules (draft defaults until confirmed): its staff
 *   PUT    /v1/orgs/:orgId/thickness-rules           its standards keepers
 *
 * A reading's record: ut_readings/{projectId}__{tagId} (UT), {projectId}__{tagId}__paut or __pec { assetId, projectId,
 * tagId, value (the least point), points, note, method: 'UT' | 'PAUT' | 'PEC', pec?: { wallPercent, footprint,
 * insulation }, domain, by, at }. Its date is the inspection's. A sealed inspection's readings change only in an
 * amendment that names them (seals.ts).
 *
 * Methods (issues #4, #5): UT and PAUT (a corrosion map's least wall) measure the wall itself: one history per CML, its
 * rates and remaining life. PEC gives an average wall over its footprint, through insulation: kept apart, never in a
 * rate; a PEC wall under PEC_SCREEN % of the nominal (or at or below tmin) asks for UT there.
 */
import { Router } from 'express';
import { AccessError, isStaffIn } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { assetFor, nameOf, projectFor } from './guards';
import { needModule } from './modules';
import { keepsStandards } from './profiles';
import { assertOpen } from './seals';
import { assess, checkedPoints, checkedRules, dateOf, Reading, rulesOf } from '../thickness';
import { inspectionAccess } from './client-view';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const text = (v: any, n = 200) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, n);
const nameKey = (n: any) => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
const MAX_ROWS = 2000;
export const METHODS = ['UT', 'PAUT', 'PEC'] as const;
export type Method = typeof METHODS[number];
/** A PEC wall under this share of the nominal is screened for UT. */
export const PEC_SCREEN = 90;
const methodOf = (v: any, at: string): Method => {
  if (v === undefined || v === null || v === '') { return 'UT'; }
  const m = String(v).trim().toUpperCase();
  if (!(METHODS as readonly string[]).includes(m)) { throw bad(`${at}: the method is UT, PAUT or PEC`); }
  return m as Method;
};
/** A reading's record id: UT's as before, the others' with their method. */
export const readingId = (projectId: string, tagId: string, method: Method) => `${projectId}__${tagId}${method === 'UT' ? '' : '__' + method.toLowerCase()}`;
const isPec = (r: any) => String(r?.method || '').toUpperCase() === 'PEC';

async function orgOfAsset(store: Store, asset: Doc) {
  const id = asset.ownerOrg || asset.domain;
  return id ? store.records.get('organisations', id) : null;
}

/** An asset's CMLs, readings (dated by their inspections) and the assessment, as of a date (none: now). */
export async function thicknessOf(store: Store, asset: Doc, asOf: string | null = null, uid: string | null = null) {
  const [tags, rows, all, org] = await Promise.all([
    store.records.list('asset_tags', { assetId: asset.id }), store.records.list('ut_readings', { assetId: asset.id }),
    store.records.list('projects', { assetId: asset.id }), orgOfAsset(store, asset)]);
  // someone reading it (uid): only the inspections they may see (an engagement's history limit, the blind first pass)
  const access = uid ? inspectionAccess(store, uid) : null;
  const projects = access ? (await Promise.all(all.map(async p => (await access(p.id)) === 'none' ? null : p))).filter(Boolean) as Doc[] : all;
  const dated = new Map(projects.filter(p => !p.deleted).map(p => [p.id, { date: dateOf(p.inspectionDate), name: p.name || '' }]));
  const cmls = tags.filter(t => t.kind === 'cml').sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  const live = rows.filter(r => !r.deleted && dated.get(r.projectId)?.date);
  // the wall measured (UT, PAUT): the rates; PEC beside them, never in a rate
  const readings: (Reading & { note?: string, method?: string })[] = live.filter(r => !isPec(r))
    .map(r => ({ tagId: r.tagId, projectId: r.projectId, date: dated.get(r.projectId)!.date!, value: Number(r.value), points: r.points || [], note: r.note || '',
                 method: r.method || 'UT' }));
  const tmins = new Map(tags.map(t => [t.id, { nominal: t.nominals?.wallThickness ?? null, tmin: t.limits?.wallThickness?.limit ?? null }]));
  const pec = live.filter(isPec).map(r => {
    const lim = tmins.get(r.tagId) || { nominal: null, tmin: null };
    const pct = r.pec?.wallPercent ?? (lim.nominal ? Math.round(Number(r.value) / lim.nominal * 1000) / 10 : null);
    return { tagId: r.tagId, projectId: r.projectId, date: dated.get(r.projectId)!.date!, value: Number(r.value), note: r.note || '', method: 'PEC',
             wallPercent: pct, footprint: r.pec?.footprint ?? null, insulation: r.pec?.insulation ?? null,
             screen: (pct !== null && pct < PEC_SCREEN) || (lim.tmin !== null && Number(r.value) <= lim.tmin) };
  }).filter(r => !asOf || r.date <= asOf).sort((a, b) => String(a.date).localeCompare(String(b.date)))
    // a screened wall followed up: the first UT or PAUT reading there on or after it (up to the as-of date)
    .map(p => {
      const f = p.screen ? readings.filter(r => r.tagId === p.tagId && r.date >= p.date && (!asOf || r.date <= asOf))
        .sort((x, y) => String(x.date).localeCompare(String(y.date)))[0] : null;
      return { ...p, followedUp: f ? { method: f.method || 'UT', value: f.value, date: f.date, projectId: f.projectId } : null };
    });
  const rules = rulesOf(org);
  const a = assess(cmls, readings, rules, asset.dateOfComm || null, asOf);
  const names = new Map(tags.map(t => [t.id, t.name]));
  return {
    assetId: asset.id, rules,
    cmls: cmls.map(t => ({ id: t.id, name: t.name, component: t.parentId ? names.get(t.parentId) || null : null, componentId: t.parentId || null })),
    readings: readings.filter(r => !asOf || r.date <= asOf),
    pec, pecScreen: PEC_SCREEN,
    inspections: [...dated.entries()].filter(([, v]) => v.date).map(([id, v]) => ({ id, ...v })).sort((x, y) => String(x.date).localeCompare(String(y.date))),
    assessment: a,
  };
}

/** A tag of the asset by name, made when there is none (a component, or a CML under it). */
async function tagNamed(store: Store, asset: Doc, tags: Doc[], name: string, kind: 'cml' | 'component', parentId: string | null, uid: string): Promise<Doc> {
  const found = matchTag(tags, name, kind);
  if (found) {
    if (kind === 'cml' && parentId && found.parentId !== parentId) {
      await store.records.update('asset_tags', found.id, () => ({ parentId, updatedAt: new Date() }));
      found.parentId = parentId;
    }
    return found;
  }
  const key = nameKey(name);
  const data = { name: name.slice(0, 200), nameKey: key, kind, parentId, code: '', description: '', assetId: asset.id, domain: asset.domain || null,
                 companyId: asset.companyId || null, placements: [], streams: [{ type: 'findings' }], source: kind === 'cml' ? 'thickness' : 'manual',
                 createdBy: uid, createdAt: new Date(), updatedAt: new Date() };
  const id = await store.records.add('asset_tags', data);
  const t = { id, ...data } as Doc;
  tags.push(t);
  return t;
}

/** The asset's tag a file's CML or component names: by its name, else by its code (a client's CML register numbers
 *  them), ignoring case and spacing; a CML among the CMLs, a component among the other tags. */
export function matchTag(tags: Doc[], name: string, kind: 'cml' | 'component'): Doc | null {
  const key = nameKey(name);
  if (!key) { return null; }
  const pool = tags.filter(t => !t.deleted && (kind === 'cml' ? t.kind === 'cml' : t.kind !== 'cml'));
  return pool.find(t => nameKey(t.name) === key) || pool.find(t => t.code && nameKey(t.code) === key) || null;
}

/** A tag picked for a row (the import's preview): one of the asset's; a tag with parts under it can't hold readings. */
function pickedTag(tags: Doc[], id: string, at: string): Doc {
  const t = tags.find(x => x.id === id && !x.deleted);
  if (!t) { throw bad(`${at}: no such tag on this asset`); }
  return heldBy(tags, t, at);
}
const heldBy = (tags: Doc[], t: Doc, at: string): Doc => {
  if (t.kind !== 'cml' && tags.some(x => x.parentId === t.id && !x.deleted)) { throw bad(`${at}: ${t.name} has parts under it; pick the CML itself`); }
  return t;
};

/** A typed name that is no CML but another tag of the asset (a weld, a label on a drawing, a tag made by hand): that
 *  tag, which becomes the CML, as when it is picked; never a second tag of the same name (issue #1). */
function namedOther(tags: Doc[], cml: string, at: string): Doc | null {
  if (matchTag(tags, cml, 'cml')) { return null; }
  const other = matchTag(tags, cml, 'component');
  return other ? heldBy(tags, other, at) : null;
}

const num = (v: any, what: string, lo: number, hi: number): number | null => {
  if (v === null || v === undefined || v === '') { return null; }
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) { throw new Error(`${what}: between ${lo} and ${hi} mm`); }
  return Math.round(n * 1000) / 1000;
};

export async function saveReadings(store: Store, uid: string, projectId: string, b: any) {
  const project = await projectFor(store, projectId, uid, true);
  assertOpen(project, { kind: 'readings' } as any);
  const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
  if (!asset) { throw bad('The inspection has no asset'); }
  await needModule(store, asset, 'thickness');
  const rows: any[] = Array.isArray(b?.rows) ? b.rows : [];
  if (!rows.length) { throw bad('No readings (rows)'); }
  if (rows.length > MAX_ROWS) { throw bad(`Up to ${MAX_ROWS} readings at a time`); }
  // all checked before anything is written
  const tags = await store.records.list('asset_tags', { assetId: asset.id });
  const checked = rows.map((r, i) => {
    const at = `Row ${i + 1}`;
    // a tag picked for the row (the import's preview), else the CML named
    const tagId = typeof r?.tagId === 'string' && r.tagId ? r.tagId : null;
    const chosen = tagId ? pickedTag(tags, tagId, at) : null;
    const cml = text(r?.cml, 120) || chosen?.name || '';
    if (!cml) { throw bad(`${at}: which CML`); }
    const named = chosen ? null : namedOther(tags, cml, at);
    const picked = chosen || named;
    try {
      const method = methodOf(r?.method ?? b?.method, at);
      const nominal = num(r?.nominal, `${at}: nominal`, 0.1, 500), tmin = num(r?.tmin, `${at}: tmin`, 0.1, 500);
      if (nominal !== null && tmin !== null && tmin > nominal) { throw new Error(`${at}: tmin above the nominal`); }
      const given = r?.readings ?? r?.reading;
      let points: number[] = [], pec: any = null;
      if (method === 'PEC') {
        // PEC: the wall as a share of the nominal (the reference it was calibrated on) and/or in mm; its footprint and insulation
        const pct = r?.wallPercent === undefined || r?.wallPercent === null || r?.wallPercent === '' ? null : Number(r.wallPercent);
        if (pct !== null && !(Number.isFinite(pct) && pct > 0 && pct <= 150)) { throw new Error('wall %: between 0 and 150'); }
        const ref = nominal ?? (picked || matchTag(tags, cml, 'cml'))?.nominals?.wallThickness ?? null;
        points = given !== undefined && given !== null && given !== '' ? checkedPoints(given)
          : pct !== null && ref ? [Math.round(ref * pct / 100 * 1000) / 1000]
          : b?.dryRun ? [] : (() => { throw new Error('a PEC wall: in mm, or as a % with the nominal'); })();
        pec = { wallPercent: pct ?? (ref && points.length ? Math.round(Math.min(...points) / ref * 1000) / 10 : null),
                footprint: num(r?.footprint, 'footprint', 1, 5000), insulation: num(r?.insulation, 'insulation', 0, 1000) };
      } else {
        points = b?.dryRun && given === undefined ? [] : checkedPoints(given);
      }
      return { cml, picked, byName: !!named, points, method, pec, component: text(r?.component, 120), nominal, tmin, note: text(r?.note, 300) };
    } catch (e: any) { throw bad(e.message.startsWith('Row') ? e.message : `${at} (${cml}): ${e.message}`); }
  });
  const keyOf = (r: any) => (r.picked ? `id:${r.picked.id}` : (matchTag(tags, r.cml, 'cml')?.id ? `id:${matchTag(tags, r.cml, 'cml')!.id}` : `name:${nameKey(r.cml)}`)) + `|${r.method}`;
  const dup = checked.find((r, i) => checked.findIndex(x => keyOf(x) === keyOf(r)) !== i);
  if (dup) { throw bad(`${dup.cml} is given twice: put its points in one row`); }
  // ?dryRun: how each row would be matched (the import's preview), nothing written
  if (b?.dryRun) {
    return { rows: checked.map(r => {
      const t = r.picked || matchTag(tags, r.cml, 'cml');
      const by = r.picked && !r.byName ? 'picked' : !t ? 'new' : nameKey(t.name) === nameKey(r.cml) ? 'name' : 'code';
      const comp = r.component ? matchTag(tags, r.component, 'component') : null;
      return { cml: r.cml, tagId: t?.id || null, tagName: t?.name || null, by, component: r.component || null, componentTagId: comp?.id || null, componentNew: !!r.component && !comp };
    }) };
  }
  let made = 0;
  // the tags this call adds (a tag picked that becomes a CML isn't one)
  const before = new Set(tags.map(t => t.id));
  const count = (k: 'cml' | 'other') => tags.filter(t => !before.has(t.id) && (t.kind === 'cml') === (k === 'cml')).length;
  const cmlsBefore = 0, othersBefore = 0;
  for (const r of checked) {
    const parent = r.component ? await tagNamed(store, asset, tags, r.component, 'component', null, uid) : null;
    let tag: Doc;
    if (r.picked) {
      tag = r.picked;
      // a tag picked that wasn't a CML (a label on a drawing, a tag made by hand) becomes one: it holds readings now
      if (tag.kind !== 'cml' || (parent && tag.parentId !== parent.id)) {
        const patch = { kind: 'cml', ...(parent && tag.parentId !== parent.id ? { parentId: parent.id } : {}), updatedAt: new Date() };
        await store.records.update('asset_tags', tag.id, () => patch);
        Object.assign(tag, patch);
      }
    } else {
      tag = await tagNamed(store, asset, tags, r.cml, 'cml', parent?.id || null, uid);
    }
    if (r.nominal !== null || r.tmin !== null) {
      await store.records.update('asset_tags', tag.id, cur => ({
        ...(r.nominal !== null ? { nominals: { ...(cur.nominals || {}), wallThickness: r.nominal } } : {}),
        ...(r.tmin !== null ? { limits: { ...(cur.limits || {}), wallThickness: { limit: r.tmin, warn: cur.limits?.wallThickness?.warn ?? null } } } : {}),
        updatedAt: new Date(),
      }));
    }
    const id = readingId(project.id, tag.id, r.method);
    const data: any = { assetId: asset.id, projectId: project.id, tagId: tag.id, value: Math.min(...r.points), points: r.points, note: r.note, method: r.method,
                        domain: project.domain || asset.domain || null, by: uid, at: new Date() };
    if (r.pec) { data.pec = r.pec; }
    const had = await store.records.get('ut_readings', id);
    if (had) { await store.records.update('ut_readings', id, () => data); } else { await store.records.create('ut_readings', id, data); }
    made++;
  }
  // the inspection holds thickness readings: an untyped one with no findings is then its own kind (summaries.ts,
  // assess.ts, the Timeline): a UT campaign made with Custom doesn't hide the last visual inspection's findings
  if (made && !project.hasThickness) { await store.records.update('projects', project.id, () => ({ hasThickness: true })).catch(() => null); }
  return { readings: made, cmlsMade: count('cml') - cmlsBefore, componentsMade: count('other') - othersBefore };
}

export function thicknessRoutes(store: Store) {
  const r = Router();
  const uid = (res: any) => res.locals.uid;
  r.get('/v1/assets/:id/thickness', handler(async (req, res) => {
    const asset = await assetFor(store, req.params.id, uid(res), false);
    res.json(await thicknessOf(store, asset, null, uid(res)));
  }));
  r.get('/v1/inspections/:id/thickness', handler(async (req, res) => {
    const project = await projectFor(store, req.params.id, uid(res), false);
    const asset = project.assetId ? await store.records.get('assets', project.assetId) : null;
    if (!asset) { throw bad('The inspection has no asset'); }
    const date = dateOf(project.inspectionDate);
    const out = await thicknessOf(store, { ...asset, id: project.assetId }, date, uid(res));
    res.json({ ...out, date, own: out.readings.filter(x => x.projectId === project.id) });
  }));
  r.post('/v1/inspections/:id/thickness/readings', handler(async (req, res) => { res.json(await saveReadings(store, uid(res), req.params.id, req.body)); }));
  r.delete('/v1/inspections/:id/thickness/readings/:tagId', handler(async (req, res) => {
    const project = await projectFor(store, req.params.id, uid(res), true);
    assertOpen(project, { kind: 'readings' } as any);
    if (!okId(req.params.tagId)) { throw bad('Which CML'); }
    await store.records.remove('ut_readings', readingId(project.id, req.params.tagId, methodOf(req.query.method, 'The reading')));
    res.json({ removed: true });
  }));
  r.get('/v1/orgs/:orgId/thickness-rules', handler(async (req, res) => {
    if (!okId(req.params.orgId) || !(await isStaffIn(req.params.orgId, uid(res)))) { throw new AccessError(403, 'Only the organisation\'s staff'); }
    const org = await store.records.get('organisations', req.params.orgId);
    res.json({ rules: rulesOf(org), own: !!org?.thicknessRules });
  }));
  r.put('/v1/orgs/:orgId/thickness-rules', handler(async (req, res) => {
    const org = await keepsStandards(store, req.params.orgId, uid(res));
    let rules;
    try { rules = checkedRules(req.body || {}); } catch (e: any) { throw bad(e.message); }
    // who confirmed them, and when: kept while they stay confirmed with the same basis
    const had = org.thicknessRules || {};
    const same = rules.confirmed && had.confirmed && had.basis === rules.basis && had.confirmedBy;
    const who = rules.confirmed && !same ? await store.records.get('users', uid(res)).catch(() => null) : null;
    const confirmation = !rules.confirmed ? { confirmedBy: null, confirmedByName: null, confirmedAt: null }
      : same ? { confirmedBy: had.confirmedBy, confirmedByName: had.confirmedByName || null, confirmedAt: had.confirmedAt || null }
      : { confirmedBy: uid(res), confirmedByName: nameOf(who) || null, confirmedAt: new Date() };
    await store.records.update('organisations', org.id, () => ({ thicknessRules: { ...rules, ...confirmation, by: uid(res), at: new Date() } }));
    res.json({ rules: rulesOf({ thicknessRules: { ...rules, ...confirmation } }), own: true });
  }));
  return r;
}
