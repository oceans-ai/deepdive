/**
 * UT thickness readings and their assessment (Oil & gas and process, step 2; ../thickness.ts does the sums). Assets
 * whose kind has the Thickness module switched on (packs.ts MODULES 'thickness').
 *
 *   GET    /v1/assets/:id/thickness                  its CMLs, every reading, the assessment now: the asset's people
 *   GET    /v1/inspections/:id/thickness             the same as of the inspection's date, with its own readings
 *   POST   /v1/inspections/:id/thickness/readings    { rows: [{ cml | tagId, readings | reading, component?, nominal?, tmin?, note? }], dryRun? }
 *                                                    the inspection's editors: a reading per CML (again: replaced),
 *                                                    the CML found by name, else by its code (a client's register), else
 *                                                    made (asset tags of kind 'cml'), or the tag picked for the row (it
 *                                                    becomes a CML); components found by name or code, else made;
 *                                                    nominal and tmin set on the CML when given. dryRun: how each row
 *                                                    would be matched ({ rows: [{ cml, tagId, tagName, by: name | code |
 *                                                    picked | new, componentTagId, componentNew }] }), nothing written
 *   DELETE /v1/inspections/:id/thickness/readings/:tagId
 *   GET    /v1/orgs/:orgId/thickness-rules           the organisation's rules (draft defaults until confirmed): its staff
 *   PUT    /v1/orgs/:orgId/thickness-rules           its standards keepers
 *
 * A reading's record: ut_readings/{projectId}__{tagId} { assetId, projectId, tagId, value (the least point), points,
 * note, method: 'UT', domain, by, at }. Its date is the inspection's. A sealed inspection's readings change only in an
 * amendment that names them (seals.ts).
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
  const readings: (Reading & { note?: string })[] = rows.filter(r => dated.get(r.projectId)?.date)
    .map(r => ({ tagId: r.tagId, projectId: r.projectId, date: dated.get(r.projectId)!.date!, value: Number(r.value), points: r.points || [], note: r.note || '' }));
  const rules = rulesOf(org);
  const a = assess(cmls, readings, rules, asset.dateOfComm || null, asOf);
  const names = new Map(tags.map(t => [t.id, t.name]));
  return {
    assetId: asset.id, rules,
    cmls: cmls.map(t => ({ id: t.id, name: t.name, component: t.parentId ? names.get(t.parentId) || null : null, componentId: t.parentId || null })),
    readings: readings.filter(r => !asOf || r.date <= asOf),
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
  if (t.kind !== 'cml' && tags.some(x => x.parentId === t.id && !x.deleted)) { throw bad(`${at}: ${t.name} has parts under it; pick the CML itself`); }
  return t;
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
    const picked = tagId ? pickedTag(tags, tagId, at) : null;
    const cml = text(r?.cml, 120) || picked?.name || '';
    if (!cml) { throw bad(`${at}: which CML`); }
    try {
      const points = b?.dryRun && (r?.readings ?? r?.reading) === undefined ? [] : checkedPoints(r?.readings ?? r?.reading);
      const nominal = num(r?.nominal, `${at}: nominal`, 0.1, 500), tmin = num(r?.tmin, `${at}: tmin`, 0.1, 500);
      if (nominal !== null && tmin !== null && tmin > nominal) { throw new Error(`${at}: tmin above the nominal`); }
      return { cml, picked, points, component: text(r?.component, 120), nominal, tmin, note: text(r?.note, 300) };
    } catch (e: any) { throw bad(e.message.startsWith('Row') ? e.message : `${at} (${cml}): ${e.message}`); }
  });
  const keyOf = (r: any) => r.picked ? `id:${r.picked.id}` : (matchTag(tags, r.cml, 'cml')?.id ? `id:${matchTag(tags, r.cml, 'cml')!.id}` : `name:${nameKey(r.cml)}`);
  const dup = checked.find((r, i) => checked.findIndex(x => keyOf(x) === keyOf(r)) !== i);
  if (dup) { throw bad(`${dup.cml} is given twice: put its points in one row`); }
  // ?dryRun: how each row would be matched (the import's preview), nothing written
  if (b?.dryRun) {
    return { rows: checked.map(r => {
      const t = r.picked || matchTag(tags, r.cml, 'cml');
      const by = r.picked ? 'picked' : !t ? 'new' : nameKey(t.name) === nameKey(r.cml) ? 'name' : 'code';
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
    const id = `${project.id}__${tag.id}`;
    const data = { assetId: asset.id, projectId: project.id, tagId: tag.id, value: Math.min(...r.points), points: r.points, note: r.note, method: 'UT',
                   domain: project.domain || asset.domain || null, by: uid, at: new Date() };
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
    await store.records.remove('ut_readings', `${project.id}__${req.params.tagId}`);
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
