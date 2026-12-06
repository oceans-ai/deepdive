/**
 * An asset's environmental days and events as it sees them (steps E2b, E2c): layers of sources, the first preferred
 * hour by hour and measurement by measurement:
 *
 *   0. its own weather sensors (E3; sensors.ts: source 'sensors:<assetId>', from their hourly summaries), any edition
 *   1. its organisation's own provider, where it has one switched on (env_days source 'org:<orgId>')
 *   2. the installation's licensed provider, where the operators chose one (source 'provider')
 *   3. the installation's Open-Meteo source (source 'open-meteo')
 *
 * Every day says which measurements came from where (`from`: key → source). Providers are Professional and Enterprise.
 */
import type { Store } from '../api/store';
import { envDb } from './env-db';
import { summarise } from './pull';
import { sensorDays } from './sensors';

export const PUBLIC_SOURCE = 'open-meteo';
export const INSTALL_PROVIDER = '*';                 // the "organisation" whose provider is the installation's
export const INSTALL_SOURCE = 'provider';
export const orgSource = (orgId: string) => orgId === INSTALL_PROVIDER ? INSTALL_SOURCE : `org:${orgId}`;
/** The weather events of a source's days are kept under this source ('weather' for the installation's Open-Meteo). */
export const eventSource = (source: string) => source === PUBLIC_SOURCE ? 'weather' : source;

export interface Layer { source: string; label: string; attribution: string; }
export interface Layers { layers: Layer[]; own: Layer | null; installation: Layer | null; }
const isSensors = (s: string) => s.startsWith('sensors:');

/** An asset's layers of sources, first preferred. */
export async function layersOf(store: Store, asset: any, at?: { chain: string[], assetSensors: boolean }): Promise<Layers> {
  const out: Layer[] = [];
  let own: Layer | null = null, installation: Layer | null = null;
  const sensors = asset?.id ? (await store.records.list('sensors', { assetId: asset.id })).filter((x: any) => !x.deleted && x.measure) : [];
  // at a tag (E4): the weather sensors on it and on the tags up to the one giving its place, nearest first
  for (const tagId of at?.chain || []) {
    if (sensors.some((x: any) => x.tagId === tagId)) { out.push({ source: `sensors:${asset.id}:${tagId}`, label: 'On-site sensors', attribution: 'On-site sensors' }); }
  }
  // its own weather sensors (on the asset itself, not one of its tags), where the place is the asset's
  if ((!at || at.assetSensors) && sensors.some((x: any) => !x.tagId)) {
    out.push({ source: `sensors:${asset.id}`, label: 'On-site sensors', attribution: 'On-site sensors' });
  }
  if ((await require('../features').featureAllowed(store, 'weather-providers'))) {
    const orgId = asset?.domain || asset?.ownerOrg;
    const org = orgId ? await store.records.get('organisations', orgId).catch(() => null) : null;
    const p = org?.weatherProvider;
    if (p?.enabled) { own = { source: orgSource(orgId), label: p.label || 'Own provider', attribution: p.attribution || p.label || 'Own provider' }; out.push(own); }
    const ip = (await store.records.get('installation', 'environment').catch(() => null))?.provider;
    if (ip?.enabled) { installation = { source: INSTALL_SOURCE, label: ip.label || 'Provider', attribution: ip.attribution || ip.label || 'Provider' }; out.push(installation); }
  }
  out.push({ source: PUBLIC_SOURCE, label: 'Open-Meteo', attribution: '' });
  return { layers: out, own, installation };
}

/** The sources below one (what its days are merged with to work out their events). */
export async function layersBelow(store: Store, source: string): Promise<string[]> {
  const ip = (await store.records.get('installation', 'environment').catch(() => null))?.provider;
  const below = source.startsWith('org:') && ip?.enabled ? [INSTALL_SOURCE, PUBLIC_SOURCE] : [PUBLIC_SOURCE];
  return source === PUBLIC_SOURCE ? [] : below;
}

/** Days of several sources (first preferred) merged hour by hour; which measurements came from which. */
export function mergeDays(datas: ({ v?: any, s?: any } | null | undefined)[], sources: string[]): { v?: Record<string, (number | null)[]>, s: any, from: Record<string, string> } {
  const from: Record<string, string> = {};
  if (datas.some(d => d?.v)) {
    const v: Record<string, (number | null)[]> = {};
    const keys = new Set(datas.flatMap(d => Object.keys(d?.v || {})));
    keys.forEach(k => {
      const used = new Set<string>();
      v[k] = new Array(24).fill(null).map((_, h) => {
        for (let i = 0; i < datas.length; i++) {
          const x = datas[i]?.v?.[k]?.[h];
          if (x !== null && x !== undefined) { used.add(sources[i]); return x; }
        }
        return null;
      });
      from[k] = sources.filter(s => used.has(s)).join('+') || sources[sources.length - 1];
    });
    return { v, s: summarise(v), from };
  }
  // past the retention only the summaries are left: the first source's that has each
  const s: any = {};
  datas.forEach((d, i) => Object.entries(d?.s || {}).forEach(([k, x]) => { if (!(k in s)) { s[k] = x; from[k] = sources[i]; } }));
  return { s, from };
}

/** A cell's days between two days (inclusive; `from` excluded when asked), merged over the layers. */
export async function readDays(cell: string, layers: string[] | null, from: string, to: string, exclusiveFrom = false): Promise<{ day: string, quality: string, data: any, from: Record<string, string> }[]> {
  const ls = layers && layers.length ? layers : [PUBLIC_SOURCE];
  const db = await envDb();
  const rows = (await db.query(`select to_char(day, 'YYYY-MM-DD') as day, source, quality, data from env_days where cell = $1 and day ${exclusiveFrom ? '>' : '>='} $2 and day <= $3
                                and source = any($4) order by day`, [cell, from, to, ls.filter(x => !isSensors(x))])).rows;
  const byDay = new Map<string, Record<string, any>>();
  for (const r of rows) { const d = byDay.get(r.day) || {}; d[r.source] = r; byDay.set(r.day, d); }
  // the asset's own sensors' hours (sensors.ts), as a day of that source
  for (const src of ls.filter(isSensors)) {
    const first = exclusiveFrom ? new Date(Date.parse(`${from}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) : from;
    for (const [day, d] of await sensorDays(src.slice(8), first, to)) {
      const e = byDay.get(day) || {}; e[src] = { day, source: src, quality: 'final', data: { v: d.v, s: summarise(d.v) } }; byDay.set(day, e);
    }
  }
  return [...byDay.entries()].map(([day, d]) => {
    const present = ls.filter(s => d[s]);
    if (present.length === 1) {
      const r = d[present[0]];
      return { day, quality: r.quality, data: r.data, from: Object.fromEntries(Object.keys(r.data.s || r.data.v || {}).map(k => [k, present[0]])) };
    }
    const m = mergeDays(present.map(s => d[s].data), present);
    return { day, quality: present.every(s => d[s].quality === 'final') ? 'final' : 'preliminary', data: { ...(m.v ? { v: m.v } : {}), s: m.s }, from: m.from };
  });
}

/** A cell's events between two days: each day's weather events from its first layer that has data that day (worked out
 *  from that layer merged with those below); disasters as they are. */
export async function readEvents(cell: string, layers: string[] | null, from: string, to: string, exclusiveFrom = false): Promise<any[]> {
  const ls = (layers && layers.length ? layers : [PUBLIC_SOURCE]).filter(x => !isSensors(x));
  const db = await envDb();
  const cmp = exclusiveFrom ? '>' : '>=';
  const rows = (await db.query(`select to_char(day, 'YYYY-MM-DD') as day, kind, source, severity, peak, unit, hours, details from env_events
                                where cell = $1 and day ${cmp} $2 and day <= $3 and (source = 'gdacs' or source = any($4)) order by day`,
                               [cell, from, to, ls.map(eventSource)])).rows;
  if (ls.length === 1) { return rows; }
  const present = (await db.query(`select to_char(day, 'YYYY-MM-DD') as day, array_agg(source) as sources from env_days where cell = $1 and day ${cmp} $2 and day <= $3
                                   and source = any($4) group by day`, [cell, from, to, ls])).rows;
  // the sensors' days have no events of their own: the first other source's
  const top = new Map<string, string>(present.map((r: any) => [r.day, eventSource(ls.filter(x => !isSensors(x)).find(s => r.sources.includes(s)) || PUBLIC_SOURCE)]));
  return rows.filter((e: any) => e.source === 'gdacs' || e.source === (top.get(e.day) || 'weather'));
}
