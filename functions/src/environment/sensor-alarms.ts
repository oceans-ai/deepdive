/**
 * Sensor alarms (integrations plan I3, finishing E3b; docs/SENSOR-ALARMS.md): a sensor's readings checked against its
 * limits as they come in (the API, a CSV, many sensors at once, MQTT), and an alarm raised while one is past them.
 *
 *   limits     the sensor's own: sensors.limits = { high?, highWarn?, low?, lowWarn?, deadband? } (in its unit), else,
 *              for a sensor measuring one of the asset class's condition measurements (sensors.measurement: vibration,
 *              wall thickness…), that measurement's limit: its tag's own, then the organisation's, then the profile's
 *              (limits.ts), a ceiling or a floor by which way is worse
 *   levels     warning (past highWarn / lowWarn), alarm (past high / low); back inside (by the deadband) clears it
 *   alarms     records kind sensor_alarms, one per episode: raised when a reading first passes a limit, escalated when a
 *              warning becomes an alarm, cleared when the readings come back; acknowledged by the asset's editors.
 *              status: active (past a limit, not acknowledged), acknowledged (still past it), cleared (back, not
 *              acknowledged), closed (back and acknowledged)
 *   when       only readings from the last LOOK_BACK_HOURS: sending last year's readings raises nothing
 *   told       the asset's editors by notification when it reaches alarm (not for warnings); the sensor.alarm event
 *              (raised, escalated, cleared) by webhook and in the feed (jobs/events.ts)
 */
import type { Doc, Store } from '../api/store';
import { classLimits } from '../limits';
import { canEditAsset } from '../access';

export const LOOK_BACK_HOURS = 24;
export type Level = 'ok' | 'warning' | 'alarm';
export interface Limits { high: number | null; highWarn: number | null; low: number | null; lowWarn: number | null; deadband: number; from: string | null; basis?: string | null; }
const RANK: Record<Level, number> = { ok: 0, warning: 1, alarm: 2 };
const num = (v: any): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const LIMIT_KEYS = ['high', 'highWarn', 'low', 'lowWarn', 'deadband'] as const;

/** A sensor's own limits as given, checked: { high?, highWarn?, low?, lowWarn?, deadband? } or null (none). */
export function checkedSensorLimits(v: any): any {
  if (v === null || v === undefined) { return null; }
  if (typeof v !== 'object' || Array.isArray(v)) { throw new Error('limits: { high?, highWarn?, low?, lowWarn?, deadband? }'); }
  const out: any = {};
  for (const k of LIMIT_KEYS) {
    if (v[k] === undefined || v[k] === null || v[k] === '') { continue; }
    const n = num(v[k]);
    if (n === null) { throw new Error(`limits.${k}: a number`); }
    out[k] = n;
  }
  if (out.deadband !== undefined && out.deadband < 0) { throw new Error('limits.deadband: 0 or more'); }
  if (out.high !== undefined && out.highWarn !== undefined && out.highWarn > out.high) { throw new Error('limits: highWarn comes before high (lower)'); }
  if (out.low !== undefined && out.lowWarn !== undefined && out.lowWarn < out.low) { throw new Error('limits: lowWarn comes before low (higher)'); }
  if (out.high !== undefined && out.low !== undefined && out.low >= out.high) { throw new Error('limits: low below high'); }
  return Object.keys(out).filter(k => k !== 'deadband').length ? out : null;
}

/** The limits a sensor is checked against: its own, else its measurement's (its tag's, the organisation's, the profile's). */
export async function limitsOf(store: Store, sensor: Doc, asset?: Doc | null): Promise<Limits | null> {
  const own = sensor.limits;
  if (own && LIMIT_KEYS.some(k => k !== 'deadband' && num(own[k]) !== null)) {
    return { high: num(own.high), highWarn: num(own.highWarn), low: num(own.low), lowWarn: num(own.lowWarn), deadband: num(own.deadband) || 0, from: 'sensor' };
  }
  if (!sensor.measurement) { return null; }
  const a = asset !== undefined ? asset : await store.records.get('assets', sensor.assetId).catch(() => null);
  if (!a) { return null; }
  const { measurementsOf } = require('../packs');
  const { additionsOfAsset } = require('../api/modules');
  const m = (measurementsOf(a.assetClass, await additionsOfAsset(store, a).catch(() => undefined)) as any[]).find(x => x.key === sensor.measurement);
  if (!m?.worse) { return null; }
  const tag = sensor.tagId ? await store.records.get('asset_tags', sensor.tagId).catch(() => null) : null;
  let limit: number | null = null, warn: number | null = null, from: string | null = null, basis: string | null = null;
  const t = tag?.limits?.[sensor.measurement];
  if (t && num(t.limit) !== null) { limit = num(t.limit); warn = num(t.warn); from = 'tag'; }
  else {
    const c = (await classLimits(store, a))[sensor.measurement];
    if (c) {
      if (c.relativeTo === 'nominal') {
        const nominal = num(tag?.nominals?.[sensor.measurement]) ?? num(tag?.nominals?.nominalThickness);
        if (nominal === null) { return null; }
        limit = c.limit * nominal / 100; warn = c.warn === null ? null : c.warn * nominal / 100;
      } else { limit = c.limit; warn = c.warn; }
      from = c.from; basis = c.basis;
    }
  }
  if (limit === null) { return null; }
  return m.worse === 'down' ? { high: null, highWarn: null, low: limit, lowWarn: warn, deadband: 0, from, basis }
                            : { high: limit, highWarn: warn, low: null, lowWarn: null, deadband: 0, from, basis };
}

/** The asset class's condition measurements a sensor may measure (and so be checked against their limits). */
export async function alarmMeasurements(store: Store, asset: Doc): Promise<{ key: string, label: string, unit: string, worse: string }[]> {
  const { measurementsOf } = require('../packs');
  const { additionsOfAsset } = require('../api/modules');
  return (measurementsOf(asset.assetClass, await additionsOfAsset(store, asset).catch(() => undefined)) as any[])
    .filter(m => m.type === 'number' && m.worse && !m.computed).map(m => ({ key: m.key, label: m.label, unit: m.unit || '', worse: m.worse }));
}

/** How a reading stands against the limits: the level, which way and the limit passed. */
export function levelOf(v: number, l: Limits): { level: Level, direction: 'above' | 'below' | null, limit: number | null } {
  if (l.high !== null && v >= l.high) { return { level: 'alarm', direction: 'above', limit: l.high }; }
  if (l.low !== null && v <= l.low) { return { level: 'alarm', direction: 'below', limit: l.low }; }
  if (l.highWarn !== null && v >= l.highWarn) { return { level: 'warning', direction: 'above', limit: l.highWarn }; }
  if (l.lowWarn !== null && v <= l.lowWarn) { return { level: 'warning', direction: 'below', limit: l.lowWarn }; }
  return { level: 'ok', direction: null, limit: null };
}
/** Back inside: past no limit by more than the deadband. */
function backInside(v: number, l: Limits): boolean {
  const d = l.deadband || 0;
  const hi = l.highWarn ?? l.high, lo = l.lowWarn ?? l.low;
  return (hi === null || v < hi - d) && (lo === null || v > lo + d);
}
export const statusOf = (active: boolean, acknowledged: boolean) => active ? (acknowledged ? 'acknowledged' : 'active') : (acknowledged ? 'closed' : 'cleared');

/**
 * New readings (in the sensor's stored unit: after its factor) checked against its limits, oldest first: alarms raised,
 * escalated and cleared. The sensor keeps where it stands (sensors.alarmState = { level, at, alarmId }).
 */
export async function checkReadings(store: Store, sensor: Doc, points: [number, number][]): Promise<{ raised: number, cleared: number }> {
  if (!points.length) { return { raised: 0, cleared: 0 }; }
  const asset = await store.records.get('assets', sensor.assetId).catch(() => null);
  if (!asset || asset.deleted) { return { raised: 0, cleared: 0 }; }
  const limits = await limitsOf(store, sensor, asset);
  const cur = (await store.records.get('sensors', sensor.id).catch(() => null)) || sensor;
  const state = cur.alarmState || { level: 'ok', at: 0, alarmId: null };
  const since = Math.max(+state.at || 0, Date.now() - LOOK_BACK_HOURS * 3600e3);
  const fresh = points.filter(p => p[0] > since).sort((a, b) => a[0] - b[0]);
  if (!fresh.length) { return { raised: 0, cleared: 0 }; }
  let level: Level = state.level || 'ok', alarmId: string | null = state.alarmId || null, at = +state.at || 0;
  let alarm: any = alarmId ? await store.records.get('sensor_alarms', alarmId).catch(() => null) : null;
  let raised = 0, cleared = 0, toTell = false;
  const changed: any = {};
  // no limits (removed while an alarm was on): the alarm clears with the next reading
  for (const [t, v] of fresh) {
    at = t;
    const s = limits ? levelOf(v, limits) : { level: 'ok' as Level, direction: null, limit: null };
    if (alarm && alarm.active) {
      const inside = !limits || (s.level === 'ok' && backInside(v, limits));
      if (inside) {
        Object.assign(alarm, { active: false, clearedAt: new Date(t), current: 'ok', status: statusOf(false, !!alarm.acknowledged), last: { t: new Date(t), v } });
        changed[alarm.id] = alarm; cleared++; level = 'ok'; alarmId = null;
        alarm = null;
        continue;
      }
      const worse = alarm.direction === 'below' ? v < alarm.peak : v > alarm.peak;
      if (worse) { alarm.peak = v; alarm.peakAt = new Date(t); }
      alarm.last = { t: new Date(t), v };
      alarm.lastAt = new Date(t);
      if (s.level !== 'ok') { alarm.current = s.level; }
      if (RANK[s.level] > RANK[alarm.level as Level]) {
        Object.assign(alarm, { level: s.level, limit: s.limit, direction: s.direction, escalatedAt: new Date(t) });
        if (s.level === 'alarm') { toTell = true; }
      }
      level = (s.level === 'ok' ? alarm.current : s.level) as Level;
      changed[alarm.id] = alarm;
      continue;
    }
    if (s.level === 'ok') { level = 'ok'; continue; }
    const id = `${sensor.id}~${t}`;
    alarm = { id, sensorId: sensor.id, assetId: asset.id, domain: asset.domain || null, tagId: sensor.tagId || null, sensorName: sensor.name, source: sensor.source || null,
              label: sensor.label || '', unit: sensor.unit || '', level: s.level, current: s.level, direction: s.direction, limit: s.limit, limitsFrom: limits!.from,
              firstAt: new Date(t), lastAt: new Date(t), peak: v, peakAt: new Date(t), first: { t: new Date(t), v }, last: { t: new Date(t), v },
              active: true, acknowledged: false, status: 'active', created: true };
    changed[id] = alarm; raised++; level = s.level; alarmId = id;
    if (s.level === 'alarm') { toTell = true; }
  }
  for (const a of Object.values(changed) as any[]) {
    const { id, created, ...fields } = a;
    if (created) { await store.records.create('sensor_alarms', id, { ...fields, createdAt: store.now() }); }
    else { await store.records.update('sensor_alarms', id, () => ({ ...fields, updatedAt: store.now() })); }
  }
  await store.records.update('sensors', sensor.id, () => ({ alarmState: { level, at, alarmId } }));
  if (toTell) { await tellEditors(store, asset, sensor, Object.values(changed).find((a: any) => a.active && a.level === 'alarm')).catch(e => console.warn('sensor alarm notify', e?.message || e)); }
  return { raised, cleared };
}

/** An alarm told to the asset's people who may edit it. */
async function tellEditors(store: Store, asset: Doc, sensor: Doc, a: any): Promise<void> {
  if (!a) { return; }
  const people: string[] = [];
  for (const uid of Array.from(new Set<string>([...(Array.isArray(asset.users) ? asset.users : []), asset.createdBy].filter(Boolean)))) {
    if (await canEditAsset(asset, uid).catch(() => false)) { people.push(uid); }
  }
  if (!people.length) { return; }
  const { notify } = require('../jobs/activity');
  await notify(store, people, {
    type: 'sensor', title: `${asset.assetName || 'An asset'}: ${sensor.name} ${a.direction} its limit`,
    body: `${sensor.label || sensor.name} reached ${round(a.peak)} ${a.unit} (limit ${round(a.limit)} ${a.unit}) at ${new Date(a.lastAt).toISOString().slice(0, 16).replace('T', ' ')} UTC. Acknowledge it on Home.`,
    link: { assetId: asset.id }, projectId: '', actorName: 'deepdive',
  });
}
const round = (v: any) => Math.round(Number(v) * 1000) / 1000;

/** An alarm as the API gives it. */
export const alarmView = (a: any) => ({
  id: a.id, sensorId: a.sensorId, assetId: a.assetId, tagId: a.tagId || null, sensorName: a.sensorName, source: a.source || null, label: a.label || '', unit: a.unit || '',
  level: a.level, current: a.current || a.level, direction: a.direction, limit: a.limit, limitsFrom: a.limitsFrom || null, status: a.status, active: !!a.active,
  acknowledged: !!a.acknowledged, acknowledgedBy: a.acknowledgedBy || null, acknowledgedAt: iso(a.acknowledgedAt), note: a.note || '',
  firstAt: iso(a.firstAt), lastAt: iso(a.lastAt), clearedAt: iso(a.clearedAt), peak: a.peak, peakAt: iso(a.peakAt), last: a.last ? { t: iso(a.last.t), v: a.last.v } : null,
});
function iso(v: any): string | null {
  if (!v) { return null; }
  const d = new Date(v?.$time || v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
