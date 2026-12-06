/**
 * An asset's own sensors and their readings (step E3; environment/sensors.ts; docs/ENVIRONMENT.md). People and service
 * accounts that may edit the asset add sensors and send readings; those who may see it read them.
 *
 *   GET    /v1/assets/:id/sensors                  its sensors, each with its latest reading; the organisation's allowance
 *   POST   /v1/assets/:id/sensors                  { name, measure? | label + unit, factor?, tagId?, serial?, note? }
 *   PATCH  /v1/sensors/:id                         the same fields
 *   DELETE /v1/sensors/:id                         removed, with its readings
 *   POST   /v1/sensors/:id/readings                { readings: [{ t, v }] | [[t, v]] }   up to 10,000; again: replaced
 *   GET    /v1/sensors/:id/readings?from=&to=&resolution=raw|hour   raw up to 7 days (while kept), else hourly
 *   POST   /v1/assets/:id/sensors/csv              a CSV (text/csv): time, then a column per sensor (its name or id); or
 *                                                  time, sensor, value rows
 *   POST   /v1/assets/:id/sensors/bulk             { csv, dryRun? }   many sensors from a mapping file: a row each, columns
 *                                                  name, measure (a core measurement) or label and unit, factor, tag (its
 *                                                  name, code or id), serial; every row checked first, nothing made while one
 *                                                  is wrong or the allowance would be passed; dryRun: what would be made
 */
import { Router } from 'express';
import { AccessError, canEditAsset, canReadAsset } from '../access';
import { Store } from './store';
import { handler } from './http';
import { envDb } from '../environment/env-db';
import { allowanceLeft, allowanceWire, momentOf, parseCsv, receive, sensorFrom, series } from '../environment/sensors';
import { ENV_VARIABLES } from '../environment/variables';
import { placeOf } from '../environment/pull';
import { zoneAt } from '../environment/capture';
import { alarmMeasurements, alarmView, limitsOf, statusOf } from '../environment/sensor-alarms';
import { isStaffIn } from '../access';

const fail = (status: number, m: string) => new AccessError(status, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/');

async function assetFor(store: Store, uid: string, id: string, edit: boolean) {
  const asset = okId(id) ? await store.records.get('assets', id) : null;
  if (!asset || asset.deleted) { throw fail(404, 'Not found'); }
  if (!(await (edit ? canEditAsset(asset, uid) : canReadAsset(asset, uid)))) { throw fail(403, edit ? 'Its editors (and service accounts given a role on it) do this' : 'You can\'t see this asset'); }
  return asset;
}
async function sensorFor(store: Store, uid: string, id: string, edit: boolean) {
  const s = okId(id) ? await store.records.get('sensors', id) : null;
  if (!s || s.deleted) { throw fail(404, 'No such sensor'); }
  await assetFor(store, uid, s.assetId, edit);
  return s;
}
const view = (s: any, limits?: any) => ({ id: s.id, assetId: s.assetId, tagId: s.tagId || null, name: s.name, measure: s.measure || null, kind: s.kind, label: s.label, unit: s.unit,
                            factor: s.factor ?? 1, serial: s.serial || '', note: s.note || '', source: s.source || null, measurement: s.measurement || null, templateId: s.templateId || null,
                            limits: s.limits || null, ...(limits !== undefined ? { effectiveLimits: limits } : {}),
                            alarm: s.alarmState && s.alarmState.level !== 'ok' ? { level: s.alarmState.level, alarmId: s.alarmState.alarmId || null } : null,
                            last: s.last || null, count: s.count || 0, createdAt: s.createdAt || null });

/** A sensor's measurement (a condition measurement of the asset class) and source tag (one sensor per tag in the organisation) checked. */
async function checkLinks(store: Store, asset: any, s: any, id: string | null) {
  if (s.measurement && !(await alarmMeasurements(store, asset)).some(m => m.key === s.measurement)) {
    throw fail(400, `measurement: one of this asset's condition measurements (${(await alarmMeasurements(store, asset)).map(m => m.key).join(', ') || 'none'})`);
  }
  if (s.source) {
    const same = (await store.records.list('sensors', { source: s.source })).filter(x => !x.deleted && x.id !== id && (x.domain || null) === (asset.domain || null));
    if (same.length) { throw fail(409, `source: "${s.source}" is already sensor ${same[0].name} (${same[0].assetId})`); }
  }
}

export function sensorRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/assets/:id/sensors', handler(async (req, res) => {
    const asset = await assetFor(store, res.locals.uid, req.params.id, false);
    const list = (await store.records.list('sensors', { assetId: asset.id })).filter(s => !s.deleted).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    // its place's time zone: cameras' local capture times (Review) read against its sensors in UTC
    const place = await placeOf(store, asset).catch(() => null);
    const lim = new Map<string, any>();
    for (const s of list) { lim.set(s.id, await limitsOf(store, s, asset).catch(() => null)); }
    res.json({ sensors: list.map(s => view(s, lim.get(s.id))), measurements: await alarmMeasurements(store, asset), allowance: asset.domain ? allowanceWire(await allowanceLeft(store, asset.domain)) : null, zone: place ? zoneAt(place.lat, place.lon) : null,
               measures: ENV_VARIABLES.map(v => ({ key: v.key, label: v.label, unit: v.unit })), canEdit: await canEditAsset(asset, res.locals.uid) });
  }));
  r.post('/v1/assets/:id/sensors', handler(async (req, res) => {
    const asset = await assetFor(store, res.locals.uid, req.params.id, true);
    const al = await allowanceLeft(store, asset.domain || '');
    if (al.used >= al.allowed) { throw fail(403, `Your organisation has ${al.used} sensors, as many as ${al.tier === 'community' ? 'Community' : 'its edition'} allows (${al.allowed})${al.tier === 'community' ? ': Professional allows 500' : ''}`); }
    let s: any;
    try { s = sensorFrom(req.body); } catch (e: any) { throw fail(400, e.message); }
    if (s.tagId && !(await store.records.get('asset_tags', s.tagId).then(t => t?.assetId === asset.id).catch(() => false))) { throw fail(400, 'tagId: one of this asset\'s tags'); }
    await checkLinks(store, asset, s, null);
    const id = await store.records.add('sensors', { ...s, assetId: asset.id, domain: asset.domain || null, createdBy: res.locals.uid, createdAt: store.now(), deleted: false, count: 0 });
    if (s.source && asset.domain) { await require('../environment/sensor-feeds').forgetUnknown(asset.domain, [s.source]); }
    res.status(201).json({ sensor: view({ ...s, id, assetId: asset.id }) });
  }));
  r.patch('/v1/sensors/:id', handler(async (req, res) => {
    const cur = await sensorFor(store, res.locals.uid, req.params.id, true);
    let s: any;
    try { s = sensorFrom(req.body, cur); } catch (e: any) { throw fail(400, e.message); }
    await checkLinks(store, await store.records.get('assets', cur.assetId), s, cur.id);
    await store.records.update('sensors', cur.id, () => ({ ...s, updatedBy: res.locals.uid, updatedAt: store.now() }));
    if (s.source && cur.domain) { await require('../environment/sensor-feeds').forgetUnknown(cur.domain, [s.source]); }
    res.json({ sensor: view({ ...cur, ...s }) });
  }));
  r.delete('/v1/sensors/:id', handler(async (req, res) => {
    const cur = await sensorFor(store, res.locals.uid, req.params.id, true);
    const db = await envDb();
    await require('../environment/sensor-store').forgetInArchive(db, cur);       // its archived days written again without it
    const n = (await db.query('delete from sensor_raw where sensor = $1', [cur.id])).rowCount || 0;
    await db.query('delete from sensor_hours where sensor = $1', [cur.id]);
    await store.records.update('sensors', cur.id, () => ({ deleted: true, deletedBy: res.locals.uid, deletedAt: store.now() }));
    res.json({ removed: true, readings: n });
  }));
  r.post('/v1/sensors/:id/readings', handler(async (req, res) => {
    const s = await sensorFor(store, res.locals.uid, req.params.id, true);
    let out: any;
    try { out = await receive(store, s, req.body?.readings, 'live', res.locals.uid); } catch (e: any) { throw fail(400, e.message); }
    res.json(out);
  }));
  r.get('/v1/sensors/:id/readings', handler(async (req, res) => {
    const s = await sensorFor(store, res.locals.uid, req.params.id, false);
    const to = momentOf(req.query?.to) || new Date(), from = momentOf(req.query?.from) || new Date(to.getTime() - 7 * 86400000);
    if (from > to) { throw fail(400, 'from is after to'); }
    const resolution = ['raw', 'hour'].includes(String(req.query?.resolution)) ? String(req.query.resolution) as any : 'auto';
    res.json({ sensor: view(s), from: from.toISOString(), to: to.toISOString(), ...(await series(s.id, from, to, resolution)) });
  }));
  r.post('/v1/assets/:id/sensors/csv', handler(async (req, res) => {
    const asset = await assetFor(store, res.locals.uid, req.params.id, true);
    const text = typeof req.body === 'string' ? req.body : String(req.body?.csv || '');
    if (!text.trim()) { throw fail(400, 'A CSV: a time column, then a column per sensor (its name or id)'); }
    const { header, rows, shape } = parseCsv(text);
    const sensors = (await store.records.list('sensors', { assetId: asset.id })).filter(s => !s.deleted);
    const find = (k: string) => sensors.find(s => s.id === k) || sensors.find(s => String(s.name).toLowerCase() === k.trim().toLowerCase());
    const batches = new Map<string, any[]>();
    const unknown = new Set<string>();
    if (shape === 'long') {
      rows.forEach(r => { const s = find(r[1] || ''); if (!s) { unknown.add(r[1]); return; } (batches.get(s.id) || batches.set(s.id, []).get(s.id)!).push([r[0], r[2]]); });
    } else {
      header.slice(1).forEach((h, c) => {
        const s = find(h);
        if (!s) { unknown.add(h); return; }
        batches.set(s.id, rows.map(r => [r[0], r[c + 1]]).filter(x => x[1] !== undefined && x[1] !== ''));
      });
    }
    if (!batches.size) { throw fail(400, `None of its columns is a sensor of this asset (${[...unknown].slice(0, 10).join(', ')}): add the sensors first, named as the columns`); }
    const results: any[] = [];
    for (const [id, list] of batches) {
      const s = sensors.find(x => x.id === id)!;
      for (let i = 0; i < list.length; i += 10000) {
        const out = await receive(store, s, list.slice(i, i + 10000), 'import', res.locals.uid).catch((e: any) => ({ accepted: 0, rejected: [{ i: 0, why: e.message }], hours: 0 }));
        results.push({ sensor: s.name, id, ...out });
      }
    }
    res.json({ shape, sensors: results.length, accepted: results.reduce((a, x) => a + x.accepted, 0), results, unknown: [...unknown] });
  }));
  r.post('/v1/assets/:id/sensors/bulk', handler(async (req, res) => {
    const asset = await assetFor(store, res.locals.uid, req.params.id, true);
    const { header, rows } = parseCsv(String(req.body?.csv || ''));
    const col = (names: string[]) => header.findIndex(h => names.includes(h.trim().toLowerCase()));
    const c = { name: col(['name', 'sensor']), measure: col(['measure', 'measurement']), label: col(['label', 'what']), unit: col(['unit']), factor: col(['factor']),
                tag: col(['tag', 'at', 'tag id', 'tagid']), serial: col(['serial']) };
    if (c.name < 0) { throw fail(400, 'A header row with at least a "name" column (and measure, or label and unit; factor, tag and serial if wanted)'); }
    if (rows.length > 2000) { throw fail(400, 'At most 2,000 sensors a file'); }
    const tags = (await store.records.list('asset_tags', { assetId: asset.id })).filter(t => !t.deleted);
    const tagOf = (k: string) => { const q = k.trim().toLowerCase(); return q ? tags.find(t => t.id === k.trim()) || tags.find(t => String(t.name).toLowerCase() === q) || tags.find(t => String(t.code || '').toLowerCase() === q) || null : undefined; };
    const existing = new Set((await store.records.list('sensors', { assetId: asset.id })).filter(x => !x.deleted).map(x => String(x.name).toLowerCase()));
    const seen = new Set<string>();
    const ok: any[] = [], errors: { line: number, why: string }[] = [];
    const cell = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '') : '').trim();
    rows.forEach((r, i) => {
      const line = i + 2;
      try {
        const tagKey = cell(r, c.tag), tag = tagOf(tagKey);
        if (tagKey && !tag) { throw new Error(`no tag "${tagKey}" on this asset`); }
        const s = sensorFrom({ name: cell(r, c.name), measure: cell(r, c.measure) || null, label: cell(r, c.label), unit: cell(r, c.unit),
                               ...(cell(r, c.factor) ? { factor: Number(cell(r, c.factor)) } : {}), tagId: tag?.id || null, serial: cell(r, c.serial) });
        const key = s.name.toLowerCase();
        if (existing.has(key) || seen.has(key)) { throw new Error(`a sensor "${s.name}" is already ${existing.has(key) ? 'on this asset' : 'in the file'}`); }
        seen.add(key);
        ok.push({ ...s, line, tagName: tag?.name || null });
      } catch (e: any) { errors.push({ line, why: e.message }); }
    });
    const al = await allowanceLeft(store, asset.domain || '');
    const room = al.allowed - al.used;
    const tooMany = ok.length > room;
    if (req.body?.dryRun || errors.length || tooMany) {
      res.status(req.body?.dryRun ? 200 : 400).json({ made: 0, would: ok.length, errors: errors.slice(0, 200), allowance: al,
        ...(tooMany ? { message: `${ok.length} sensors would pass your organisation's allowance (${al.used} of ${al.allowed} used)` } : errors.length && !req.body?.dryRun ? { message: `${errors.length} row${errors.length === 1 ? '' : 's'} to put right first: nothing was made` } : {}),
        preview: ok.slice(0, 50).map(x => ({ line: x.line, name: x.name, label: x.label, unit: x.unit, tag: x.tagName })) });
      return;
    }
    for (const x of ok) {
      const { line, tagName, ...sensor } = x;
      await store.records.add('sensors', { ...sensor, assetId: asset.id, domain: asset.domain || null, createdBy: res.locals.uid, createdAt: store.now(), deleted: false, count: 0, from: 'mapping file' });
    }
    res.status(201).json({ made: ok.length, errors: [] });
  }));

  // ---------- how readings are kept (environment/sensor-store.ts; docs/SENSOR-STORAGE.md): operators
  r.get('/v1/operator/sensor-storage', handler(async (_req: any, res) => {
    await require('./operator').requireOperator(store, res.locals.uid);
    res.json(await require('../environment/sensor-store').storageInfo());
  }));
  r.post('/v1/operator/sensor-storage/archive', handler(async (_req: any, res) => {
    await require('./operator').requireOperator(store, res.locals.uid);
    res.json(await require('../environment/sensor-store').archiveAndPrune(null));
  }));

  // ---------- alarms (environment/sensor-alarms.ts; docs/SENSOR-ALARMS.md)
  const wanted = (q: any) => {
    const v = String(q ?? 'open');
    return v === 'all' ? null : v === 'open' ? ['active', 'acknowledged', 'cleared'] : v.split(',').filter(x => ['active', 'acknowledged', 'cleared', 'closed'].includes(x));
  };
  const newestFirst = (a: any, b: any) => String(b.lastAt?.$time || b.lastAt || '').localeCompare(String(a.lastAt?.$time || a.lastAt || ''));
  r.get('/v1/orgs/:orgId/sensor-alarms', handler(async (req: any, res) => {
    const orgId = String(req.params.orgId);
    if (!okId(orgId) || !(await isStaffIn(orgId, res.locals.uid))) { throw fail(403, 'Its people see its alarms'); }
    const want = wanted(req.query.status);
    const all = (await store.records.list('sensor_alarms', { domain: orgId })).filter(a => !want || want.includes(a.status)).sort(newestFirst);
    const seen = new Map<string, any>(), out: any[] = [];
    for (const a of all) {
      if (!seen.has(a.assetId)) { const asset = await store.records.get('assets', a.assetId).catch(() => null);
        seen.set(a.assetId, asset && !asset.deleted && await canReadAsset(asset, res.locals.uid) ? { name: asset.assetName || a.assetId, edit: await canEditAsset(asset, res.locals.uid) } : null); }
      const as = seen.get(a.assetId);
      if (as) { out.push({ ...alarmView(a), assetName: as.name, canDecide: as.edit }); }
      if (out.length >= 500) { break; }
    }
    res.json({ alarms: out });
  }));
  r.get('/v1/assets/:id/sensor-alarms', handler(async (req: any, res) => {
    const asset = await assetFor(store, res.locals.uid, req.params.id, false);
    const want = wanted(req.query.status ?? 'all');
    res.json({ alarms: (await store.records.list('sensor_alarms', { assetId: asset.id })).filter(a => !want || want.includes(a.status)).sort(newestFirst).slice(0, 500).map(alarmView) });
  }));
  r.post('/v1/sensor-alarms/:id/acknowledge', handler(async (req: any, res) => {
    const a = okId(req.params.id) ? await store.records.get('sensor_alarms', req.params.id) : null;
    if (!a) { throw fail(404, 'No such alarm'); }
    await assetFor(store, res.locals.uid, a.assetId, true);
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : '';
    await store.records.update('sensor_alarms', a.id, cur => ({ acknowledged: true, acknowledgedBy: res.locals.uid, acknowledgedAt: store.now(), note: note || cur.note || '',
                                                              status: statusOf(!!cur.active, true) }));
    res.json({ alarm: alarmView((await store.records.get('sensor_alarms', a.id))!) });
  }));
  return r;
}
