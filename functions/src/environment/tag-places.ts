/**
 * Tags with their own place (step E4; docs/ENVIRONMENT.md): a solar block, a string of turbines' foundations or a
 * pipeline's section kilometres from the asset's own point gets its own weather, conditions and alerts.
 *
 *   asset_tags.place = { lat, lon, from: 'hand' | 'file' | 'layout', setAt, setBy?, layoutId? }
 *     hand     set on a map (Tags & data map, the API)
 *     file     from a CSV of tags and places
 *     layout   from the asset's georeferenced plant layout: a tag drawn on it (asset_tags.plant { x, y }) at its point,
 *              a tag above such tags at the middle of theirs; worked out again when asked, never over a hand or file one
 *
 * Where a tag is: its own place, else the nearest tag above it with one, else the asset's (its own, else its site's:
 * pull.ts placeOf). Its weather is its place's grid cell's, with the weather sensors on the tags from it up to the tag
 * that gives the place on top (on the asset itself too when the place is the asset's).
 */
import type { Doc, Store } from '../api/store';
import { placeOf } from './pull';

const num = (v: any): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export interface TagPlace { lat: number; lon: number; from: string; tagId: string | null; tagName: string | null; chain: string[]; }

/** A place as given, checked: { lat, lon }. */
export function checkedPlace(b: any): { lat: number, lon: number } {
  const lat = num(b?.lat ?? b?.latitude), lon = num(b?.lon ?? b?.lng ?? b?.longitude);
  if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) { throw new Error('lat and lon: a latitude (-90 to 90) and a longitude (-180 to 180)'); }
  return { lat: Math.round(lat * 1e7) / 1e7, lon: Math.round(lon * 1e7) / 1e7 };
}

/**
 * Where a tag is, and the tags it takes its weather sensors from (chain: the tag, up to the one giving the place).
 * tags: the asset's (fetched when left out).
 */
export async function tagPlaceOf(store: Store, tag: Doc, asset: Doc, tags?: Doc[]): Promise<TagPlace | null> {
  const all = tags || (await store.records.list('asset_tags', { assetId: asset.id })).filter(t => !t.deleted);
  const byId = new Map(all.map(t => [t.id, t]));
  const chain: string[] = [];
  let t: Doc | undefined = tag, n = 0;
  while (t && n++ < 50) {
    chain.push(t.id);
    const p = t.place;
    if (p && num(p.lat) !== null && num(p.lon) !== null) {
      return { lat: Number(p.lat), lon: Number(p.lon), from: t.id === tag.id ? (p.from || 'hand') : 'parent tag', tagId: t.id, tagName: t.name || null, chain };
    }
    t = t.parentId ? byId.get(t.parentId) : undefined;
  }
  const a = await placeOf(store, asset);
  return a ? { lat: a.lat, lon: a.lon, from: a.from, tagId: null, tagName: null, chain } : null;
}

/** Every tag with its own place (for the weather pulls: their cells), with its asset. */
export async function placedTags(store: Store): Promise<{ tag: Doc, lat: number, lon: number }[]> {
  const { envDb } = require('./env-db');
  const db = await envDb();
  const rows = (await db.query(`select id, data from records where kind = 'asset_tags' and data ? 'place' and data->'place' <> 'null'::jsonb
                                and coalesce((data->>'deleted')::boolean, false) = false`)).rows;
  return rows.map((r: any) => ({ tag: { ...r.data, id: r.id }, lat: num(r.data.place?.lat)!, lon: num(r.data.place?.lon)! })).filter((x: any) => x.lat !== null && x.lon !== null);
}

/**
 * Places from the asset's georeferenced plant layouts: each tag drawn on one at its point, each tag above them at the
 * middle of theirs. Hand and file places are kept. Returns how many were set.
 */
export async function placesFromLayout(store: Store, asset: Doc, authorization = ''): Promise<{ placed: number, above: number, layouts: number, skipped: string[] }> {
  const tags = (await store.records.list('asset_tags', { assetId: asset.id })).filter(t => !t.deleted);
  const layouts = (await store.records.list('plant_layouts', { assetId: asset.id })).filter((l: any) => !l.deleted && l.current?.geo);
  const skipped: string[] = [];
  const got = new Map<string, { lat: number, lon: number, layoutId: string }>();
  for (const l of layouts) {
    const mine = tags.filter(t => t.plant?.layoutId === l.id && num(t.plant?.x) !== null && num(t.plant?.y) !== null);
    if (!mine.length) { continue; }
    const { signed } = require('../api/services');
    const axios = require('axios');
    const url = (process.env.PLANT_LAYOUT_URL || '').replace(/\/?$/, '/');
    const call = await signed({ geo: l.current.geo, points: mine.map(t => [Number(t.plant.x), Number(t.plant.y)]) }, authorization);
    const r = await axios.post(`${url}lonlat/`, call.data, { headers: call.headers, timeout: 120000, maxBodyLength: Infinity, maxContentLength: Infinity })
      .catch((e: any) => { skipped.push(`${l.fileName || l.id}: ${e?.response?.data?.message || e.message}`); return null; });
    if (!r) { continue; }
    (r.data.points || []).forEach((p: any, i: number) => { if (p) { got.set(mine[i].id, { lon: p[0], lat: p[1], layoutId: l.id }); } });
  }
  // the tags above: the middle of the places below them
  const byParent = new Map<string, string[]>();
  tags.forEach(t => { if (t.parentId) { (byParent.get(t.parentId) || byParent.set(t.parentId, []).get(t.parentId)!).push(t.id); } });
  const below = (id: string, seen = new Set<string>()): { lat: number, lon: number }[] => {
    if (seen.has(id)) { return []; }
    seen.add(id);
    return (byParent.get(id) || []).flatMap(k => got.has(k) ? [got.get(k)!] : below(k, seen));
  };
  const above = new Map<string, { lat: number, lon: number, layoutId: string }>();
  for (const t of tags) {
    if (got.has(t.id)) { continue; }
    const pts = below(t.id);
    if (pts.length) { above.set(t.id, { lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lon: pts.reduce((a, p) => a + p.lon, 0) / pts.length, layoutId: '' }); }
  }
  let placed = 0, up = 0;
  const now = new Date().toISOString();
  for (const [id, p] of [...got, ...above]) {
    const t = tags.find(x => x.id === id)!;
    if (t.place && t.place.from !== 'layout') { continue; }                    // a hand or file place stays
    await store.records.update('asset_tags', id, () => ({ place: { lat: Math.round(p.lat * 1e7) / 1e7, lon: Math.round(p.lon * 1e7) / 1e7, from: 'layout', setAt: now,
                                                                    ...(p.layoutId ? { layoutId: p.layoutId } : {}) } }));
    if (got.has(id)) { placed++; } else { up++; }
  }
  return { placed, above: up, layouts: layouts.length, skipped };
}

/** The asset's places: its own and each tag with one (for the "At" choice and the map). */
export async function placesOfAsset(store: Store, asset: Doc) {
  const { cellOf } = require('./env-db');
  const a = await placeOf(store, asset);
  const tags = (await store.records.list('asset_tags', { assetId: asset.id })).filter(t => !t.deleted && t.place && num(t.place.lat) !== null);
  const home = a ? cellOf(a.lat, a.lon).cell : null;
  return {
    asset: a ? { ...a, cell: home } : null,
    tags: tags.map(t => ({ id: t.id, name: t.name, code: t.code || null, parentId: t.parentId || null, lat: Number(t.place.lat), lon: Number(t.place.lon), from: t.place.from || 'hand',
                          cell: cellOf(Number(t.place.lat), Number(t.place.lon)).cell, ownCell: cellOf(Number(t.place.lat), Number(t.place.lon)).cell !== home }))
      .sort((x, y) => String(x.name).localeCompare(String(y.name), undefined, { numeric: true })),
  };
}
