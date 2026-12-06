/**
 * Many sensors at once, by their tags in the customer's own systems (integrations plan I3; docs/SENSOR-FEEDS.md):
 *
 *   intake      readings named by source tag (sensors.source: "WTG01.GBX.VIB", an MQTT topic…), for any of the
 *               organisation's sensors, in one call (api/sensor-feeds.ts) or from MQTT (the commercial module's mqtt-intake.ts). Tags that
 *               match no sensor are counted (sensor_unknown_sources), so an administrator sees what arrives unmapped
 *   templates   a mapping for a fleet: the sensors one turbine model or plant type has, with their source tag as a
 *               pattern ("{asset}.GBX.VIB"), tag, measurement, unit, factor and limits (records kind sensor_templates).
 *               Applied to assets: the missing sensors made, those that differ changed, none removed; applied again
 *               after a change, the whole fleet follows. All checked first; nothing made while one row is wrong.
 */
import type { Doc, Store } from '../api/store';
import { canEditAsset } from '../access';
import { envDb } from './env-db';
import { allowanceLeft, parseCsv, receive, sensorFrom } from './sensors';

export const MAX_READINGS = 50000;

// ---------- intake

/** Readings by source tag, as given: { readings: [{ source, t, v }] } or { series: [{ source, readings: [[t, v] | { t, v }] }] }. */
export function bySource(body: any): Map<string, any[]> {
  const out = new Map<string, any[]>();
  const add = (src: any, r: any) => {
    const k = typeof src === 'string' ? src.trim() : '';
    if (!k) { throw new Error('Each reading needs its source (the sensor\'s tag in your system)'); }
    (out.get(k) || out.set(k, []).get(k)!).push(r);
  };
  if (Array.isArray(body?.series)) {
    for (const s of body.series) { if (!Array.isArray(s?.readings)) { throw new Error('series: [{ source, readings: [[t, v]] }]'); } s.readings.forEach((r: any) => add(s.source, r)); }
  } else if (Array.isArray(body?.readings)) {
    body.readings.forEach((r: any) => add(r?.source ?? r?.tag, Array.isArray(r) ? r : { t: r?.t, v: r?.v }));
  } else { throw new Error('readings: [{ source, t, v }], or series: [{ source, readings: [[t, v]] }]'); }
  const n = [...out.values()].reduce((a, l) => a + l.length, 0);
  if (n > MAX_READINGS) { throw new Error(`At most ${MAX_READINGS.toLocaleString('en')} readings at a time`); }
  return out;
}

/** The organisation's sensors by source tag. */
export async function sensorsBySource(store: Store, orgId: string): Promise<Map<string, Doc>> {
  const db = await envDb();
  const rows = (await db.query(`select id, data from records where kind = 'sensors' and data->>'domain' = $1 and coalesce(data->>'source', '') <> ''
                                and coalesce((data->>'deleted')::boolean, false) = false`, [orgId])).rows;
  return new Map(rows.map((r: any) => [String(r.data.source), { ...r.data, id: r.id }]));
}

/**
 * Readings by source tag received for the organisation's sensors. uid: who sends them (each sensor's asset must be one
 * they may edit), or null for an intake set up by an administrator (MQTT).
 */
export async function ingestBySource(store: Store, orgId: string, uid: string | null, groups: Map<string, any[]>, via = 'api') {
  const sensors = await sensorsBySource(store, orgId);
  const may = new Map<string, boolean>();
  const out = { accepted: 0, corrected: 0, sensors: 0, unknown: [] as { source: string, readings: number }[], refused: [] as { source: string, why: string }[],
                rejected: [] as { source: string, i: number, why: string }[], alarms: { raised: 0, cleared: 0 } };
  for (const [source, list] of groups) {
    const s = sensors.get(source);
    if (!s) { out.unknown.push({ source, readings: list.length }); continue; }
    if (uid) {
      if (!may.has(s.assetId)) {
        const asset = await store.records.get('assets', s.assetId).catch(() => null);
        may.set(s.assetId, !!asset && !asset.deleted && await canEditAsset(asset, uid).catch(() => false));
      }
      if (!may.get(s.assetId)) { out.refused.push({ source, why: 'not an asset you may send readings for' }); continue; }
    }
    out.sensors++;
    for (let i = 0; i < list.length; i += 10000) {
      const r: any = await receive(store, s, list.slice(i, i + 10000), 'live', uid || via).catch((e: any) => ({ accepted: 0, rejected: [{ i: 0, why: e.message }] }));
      out.accepted += r.accepted || 0;
      out.corrected += r.corrected || 0;
      (r.rejected || []).forEach((x: any) => out.rejected.length < 100 && out.rejected.push({ source, i: x.i + i, why: x.why }));
      if (r.alarms) { out.alarms.raised += r.alarms.raised; out.alarms.cleared += r.alarms.cleared; }
    }
  }
  if (out.unknown.length) { await noteUnknownSources(orgId, out.unknown, via).catch(() => null); }
  return out;
}

/** Source tags that arrived matching no sensor, counted per organisation (the last 30 days shown). */
export async function noteUnknownSources(orgId: string, list: { source: string, readings: number }[], via: string) {
  const db = await envDb();
  await db.query(`create table if not exists sensor_unknown_sources (org text not null, source text not null, via text not null, readings bigint not null default 0,
                    first_at timestamptz not null default now(), last_at timestamptz not null default now(), primary key (org, source))`);
  const part = list.slice(0, 500);
  await db.query(`insert into sensor_unknown_sources (org, source, via, readings) select $1, s, $2, n from unnest($3::text[], $4::bigint[]) as u(s, n)
                  on conflict (org, source) do update set readings = sensor_unknown_sources.readings + excluded.readings, last_at = now(), via = excluded.via`,
                 [orgId, via, part.map(x => x.source.slice(0, 300)), part.map(x => x.readings)]);
}
export async function unknownSources(orgId: string): Promise<any[]> {
  const db = await envDb();
  const rows = (await db.query(`select source, via, readings, first_at, last_at from sensor_unknown_sources where org = $1 and last_at > now() - interval '30 days'
                                order by last_at desc limit 500`, [orgId]).catch(() => ({ rows: [] }))).rows;
  return rows.map((r: any) => ({ source: r.source, via: r.via, readings: Number(r.readings), firstAt: new Date(r.first_at).toISOString(), lastAt: new Date(r.last_at).toISOString() }));
}
/** Forgotten once a sensor has the source. */
export async function forgetUnknown(orgId: string, sources: string[]) {
  if (!sources.length) { return; }
  const db = await envDb();
  await db.query(`delete from sensor_unknown_sources where org = $1 and source = any($2::text[])`, [orgId, sources]).catch(() => null);
}

// ---------- templates

const COLS: Record<string, string[]> = {
  name: ['name', 'sensor'], source: ['source', 'source tag', 'tag in source', 'point'], measure: ['measure'], label: ['label', 'what'], unit: ['unit'],
  factor: ['factor'], tag: ['tag', 'at', 'part'], measurement: ['measurement'], serial: ['serial'],
  high: ['high', 'alarm above'], highWarn: ['highwarn', 'high warn', 'warn above'], low: ['low', 'alarm below'], lowWarn: ['lowwarn', 'low warn', 'warn below'], deadband: ['deadband'],
};

/** A template's rows checked (from a list, or a CSV with the columns above). Throws with every row's problem. */
export function templateRows(input: any): any[] {
  let rows: any[];
  if (typeof input?.csv === 'string') {
    const { header, rows: lines } = parseCsv(input.csv);
    const at = (names: string[]) => header.findIndex(h => names.includes(h.trim().toLowerCase()));
    const idx = Object.fromEntries(Object.entries(COLS).map(([k, names]) => [k, at(names)]));
    if (idx.name < 0) { throw new Error('A header row with at least "name" (and source, measure or label and unit, tag, measurement, factor, high, highWarn, low, lowWarn, deadband)'); }
    rows = lines.map(l => Object.fromEntries(Object.entries(idx).filter(([, i]) => i >= 0 && (l[i] ?? '').trim() !== '').map(([k, i]) => [k, l[i].trim()])));
  } else if (Array.isArray(input?.sensors)) { rows = input.sensors; }
  else { throw new Error('sensors: [{ name, source, measure | label + unit, tag, measurement, factor, limits }], or csv'); }
  if (!rows.length) { throw new Error('No sensors in it'); }
  if (rows.length > 2000) { throw new Error('At most 2,000 sensors a template'); }
  const errors: string[] = [], seen = new Set<string>(), sources = new Set<string>();
  const out = rows.map((r, i) => {
    try {
      const limits = r.limits !== undefined ? r.limits
        : ['high', 'highWarn', 'low', 'lowWarn', 'deadband'].some(k => r[k] !== undefined && r[k] !== '') ? Object.fromEntries(['high', 'highWarn', 'low', 'lowWarn', 'deadband'].filter(k => r[k] !== undefined && r[k] !== '').map(k => [k, Number(r[k])])) : null;
      const s = sensorFrom({ name: r.name, measure: r.measure || null, label: r.label, unit: r.unit, ...(r.factor !== undefined && r.factor !== '' ? { factor: Number(r.factor) } : {}),
                             serial: r.serial || '', note: r.note || '', limits, measurement: r.measurement || null, source: r.source || null });
      const key = s.name.toLowerCase();
      if (seen.has(key)) { throw new Error(`"${s.name}" twice`); }
      if (s.source && sources.has(s.source)) { throw new Error(`source "${s.source}" twice`); }
      seen.add(key); if (s.source) { sources.add(s.source); }
      const { tagId, ...rest } = s;
      return { ...rest, tag: String(r.tag || '').trim().slice(0, 200) || null };
    } catch (e: any) { errors.push(`row ${i + 1}: ${e.message}`); return null; }
  });
  if (errors.length) { throw new Error(errors.slice(0, 20).join('; ')); }
  return out;
}

/** A template's source pattern for an asset: {asset} is its code here. */
export const sourceFor = (pattern: string | null, code: string) => pattern ? pattern.replace(/\{asset\}/gi, code) : null;
const FIELDS = ['measure', 'kind', 'label', 'unit', 'factor', 'source', 'measurement', 'limits', 'tagId', 'serial', 'note'];
const same = (a: any, b: any) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * What applying a template to assets would do: for each asset, the sensors to make, those to change (made from this
 * template before, or of the same name) and those already as the template says; every problem. Nothing written.
 */
export async function planTemplate(store: Store, tpl: Doc, targets: { asset: Doc, code: string }[]) {
  const plan: any[] = [], errors: string[] = [];
  const orgId = tpl.orgId;
  const bySrc = await sensorsBySource(store, orgId);
  const planned = new Set<string>();
  for (const { asset, code } of targets) {
    const tags = (await store.records.list('asset_tags', { assetId: asset.id })).filter(t => !t.deleted);
    const tagOf = (k: string) => { const q = k.toLowerCase(); return tags.find(t => t.id === k) || tags.find(t => String(t.name).toLowerCase() === q) || tags.find(t => String(t.code || '').toLowerCase() === q) || null; };
    const mine = (await store.records.list('sensors', { assetId: asset.id })).filter(s => !s.deleted);
    const p = { assetId: asset.id, assetName: asset.assetName || asset.id, code, make: [] as any[], change: [] as any[], same: 0 };
    for (const row of tpl.sensors || []) {
      const where = `${asset.assetName || asset.id}, ${row.name}`;
      const tag = row.tag ? tagOf(row.tag) : null;
      if (row.tag && !tag) { errors.push(`${where}: no tag "${row.tag}" on this asset`); continue; }
      const source = sourceFor(row.source, code);
      const { tag: _t, ...fields } = row;
      const want = { ...fields, source, tagId: tag?.id || null };
      const cur = mine.find(s => s.templateId === tpl.id && String(s.templateRow || '').toLowerCase() === row.name.toLowerCase())
               || mine.find(s => String(s.name).toLowerCase() === row.name.toLowerCase());
      if (source) {
        const other = bySrc.get(source);
        if ((other && other.id !== cur?.id) || planned.has(source)) { errors.push(`${where}: source "${source}" is already ${other ? `${other.name} (${other.assetId})` : 'another sensor here'}`); continue; }
        planned.add(source);
      }
      if (!cur) { p.make.push({ name: row.name, source, tag: tag?.name || null, want }); continue; }
      const diff = FIELDS.filter(k => !same(cur[k], (want as any)[k]));
      if (diff.length || cur.templateId !== tpl.id) { p.change.push({ id: cur.id, name: cur.name, source, fields: diff, want }); } else { p.same++; }
    }
    plan.push(p);
  }
  return { plan, errors };
}

/** A template applied (after planTemplate found nothing wrong): the sensors made and changed. */
export async function applyPlan(store: Store, tpl: Doc, plan: any[], uid: string) {
  let made = 0, changed = 0;
  for (const p of plan) {
    const asset = await store.records.get('assets', p.assetId);
    for (const m of p.make) {
      await store.records.add('sensors', { ...m.want, name: m.name, assetId: p.assetId, domain: asset?.domain || null, templateId: tpl.id, templateRow: m.name,
                                           createdBy: uid, createdAt: store.now(), deleted: false, count: 0, from: `template ${tpl.name}` });
      made++;
    }
    for (const c of p.change) {
      await store.records.update('sensors', c.id, () => ({ ...c.want, templateId: tpl.id, templateRow: c.want.name, updatedBy: uid, updatedAt: store.now() }));
      changed++;
    }
  }
  const sources = plan.flatMap(p => [...p.make, ...p.change].map((x: any) => x.source).filter(Boolean));
  await forgetUnknown(tpl.orgId, sources);
  return { made, changed };
}

export { allowanceLeft };
