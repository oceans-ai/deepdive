/**
 * An asset's schematics as surfaces of its Tags & data map (2026-11-17, after step D): the drawings the platform makes
 * from the asset's own description (a wind turbine's blade, tower and nacelle maps; an offshore one's subsea or jacket
 * map; a jacket's map), with the inspection's findings on them and the asset's tags tied to their regions by name, so
 * a turbine's tags have a data map without a drawing being uploaded or a label placed.
 *
 *   GET /v1/assets/:id/schematics?inspection=<id>   [{ key, title, svg, regions: [{id, label}], links: {tagId: [region]} }]:
 *       those who can see the asset (and the inspection, when one is given: its findings drawn)
 *
 * Regions are the drawings' data-region shapes (blade-map.ts, tower-map.ts, nacelle-map.ts, jacket-map.ts,
 * subsea-map.ts). A tag is tied to a region when its name names it: "Blade A", "Tower section 2", "Gearbox", "D2a Row A",
 * "Transition piece"; a name that names a whole ("Tower", "Nacelle cover", "Legs", "Braces") is tied to all its parts
 * when it names no single one.
 */
import { findingFilter } from './client-view';
import { Router } from 'express';
import { Store } from './store';
import { handler } from './http';
import { assetFor, projectFor } from './guards';
import { bladeMapFor, bladeMapNote } from './blade-map';
import { towerMapFor, towerMapNote } from './tower-map';
import { nacelleMapFor, nacelleMapNote } from './nacelle-map';
import { jacketMapFor, jacketMapNote } from './jacket-map';
import { subseaMapFor, subseaMapNote } from './subsea-map';
import { bladeMapSvg } from '../blade-map';
import { towerMapSvg } from '../tower-map';
import { nacelleMapSvg } from '../nacelle-map';
import { Jacket, findMember, membersOf } from '../jacket';
import { jacketMapSvg } from '../jacket-map';
import { foundationOf, isOffshoreTurbine } from '../subsea';
import { subseaMapSvg } from '../subsea-map';
import { NACELLE_INSIDE, NACELLE_OUTSIDE, classOfAsset } from '../packs';

export interface Region { id: string, label: string }
export interface Schematic { key: string, title: string, svg: string, regions: Region[], links: Record<string, string[]> }

const WIND = ['wind-turbine', 'floating-wind-turbine'];
const low = (s: any) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const has = (name: string, word: string) => new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(name);
const NACELLE_FACES = ['Nacelle front', 'Nacelle rear', 'Nacelle left side', 'Nacelle right side', 'Nacelle roof', 'Nacelle underside'];

/** The regions a tag's name names, for each kind of schematic: the most specific first, a whole when none. */
export function regionsOfTag(key: string, name0: string, regions: Region[], jacket?: Jacket | null): string[] {
  const name = low(name0);
  const ids = regions.map(r => r.id);
  switch (key) {
    case 'blades': {
      const m = /\bblade\s*[-_ ]?\s*([abc])\b/.exec(name) || /\b([abc])\s*[-_ ]?\s*blade\b/.exec(name);
      if (m) { return [`blade:${m[1].toUpperCase()}`].filter(r => ids.includes(r)); }
      return /\b(blades|rotor)\b/.test(name) ? ids.filter(r => r.startsWith('blade:')) : [];
    }
    case 'tower': {
      const m = /\btower\s*section\s*(\d+)\b/.exec(name) || /^section\s*(\d+)\b/.exec(name);
      if (m) { return [`tower:section:${m[1]}`].filter(r => ids.includes(r)); }
      if (/\bdoor\b/.test(name)) { return ids.includes('tower:door') ? ['tower:door'] : []; }
      return has(name, 'tower') ? ids.filter(r => r.startsWith('tower:section:')) : [];
    }
    case 'nacelle': {
      const out = new Set<string>();
      for (const loc of [...NACELLE_OUTSIDE, ...NACELLE_INSIDE]) { if (has(name, low(loc))) { out.add(`nacelle:${loc}`); } }
      if (has(name, 'hub') || has(name, 'spinner')) { out.add('nacelle:Spinner'); }
      if (has(name, 'pitch')) { out.add('nacelle:Pitch system'); }
      if (has(name, 'yaw')) { out.add('nacelle:Yaw system'); }
      if (has(name, 'drivetrain')) { ['Main bearing', 'Main shaft', 'Gearbox', 'Coupling', 'Brake'].forEach(p => out.add(`nacelle:${p}`)); }
      if (!out.size && (has(name, 'nacelle') || has(name, 'nacelle cover'))) { NACELLE_FACES.forEach(f => out.add(`nacelle:${f}`)); }
      return [...out].filter(r => ids.includes(r));
    }
    case 'jacket': {
      const one = jacket ? findMember(membersOf(jacket), name0) : null;
      if (one) { return [`jacket:${one.id}`]; }
      const all = regions.map(r => r.id);
      if (/\blegs?\b/.test(name)) { return all.filter(r => r.startsWith('jacket:Leg ')); }
      if (/\bbrac(e|es|ing)\b/.test(name)) { return all.filter(r => /^jacket:(H|D)\d/.test(r)); }
      if (/\bnodes?\b|\bwelds?\b/.test(name)) { return all.filter(r => r.startsWith('jacket:Node ')); }
      return [];
    }
    case 'subsea': {
      const out = new Set<string>();
      if (has(name, 'transition piece') || /\btp\b/.test(name)) { out.add('subsea:tp'); }
      if (/\b(monopile|pile|foundation|gravity base|suction bucket|tripod)\b/.test(name)) { out.add('subsea:pile'); }
      if (has(name, 'boat landing')) { out.add('subsea:boat-landing'); }
      if (/\bscour\b/.test(name)) { out.add('subsea:scour'); }
      if (/\banodes?\b/.test(name)) { out.add('subsea:anodes'); }
      const jt = /\bj[- ]?tubes?\b|\bcable entry\b/.test(name);
      const one = /\b(j\d+)\b/.exec(name);
      if (one) { out.add(`subsea:jtube:${one[1].toUpperCase()}`); } else if (jt) { ids.filter(r => r.startsWith('subsea:jtube:')).forEach(r => out.add(r)); }
      return [...out].filter(r => ids.includes(r));
    }
  }
  return [];
}

/** The regions an SVG draws (its data-region shapes), each once. */
function regionsIn(svg: string): Region[] {
  const seen = new Set<string>(), out: Region[] = [];
  for (const m of svg.matchAll(/data-region="([^"]+)"/g)) {
    const id = m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    if (!seen.has(id)) { seen.add(id); out.push({ id, label: id.split(':').slice(-1)[0] }); }
  }
  return out;
}

/** An asset's schematics, with an inspection's findings on them (none when it isn't given). */
export async function schematicsOf(store: Store, asset: any, project: any | null, test: ((f: any) => boolean) | null = null): Promise<Schematic[]> {
  const cls = String(classOfAsset(asset) || '');      // its class, or the older screens' type (assetType)
  const tags = (await store.records.list('asset_tags', { assetId: asset.id })).filter((t: any) => !t.deleted);
  const out: Schematic[] = [];
  const add = (key: string, title: string, svg: string, jacket?: Jacket | null) => {
    const regions = regionsIn(svg);
    const links: Record<string, string[]> = {};
    for (const t of tags) {
      const r = regionsOfTag(key, t.name, regions, jacket);
      if (r.length) { links[t.id] = r; }
    }
    out.push({ key, title, svg, regions, links });
  };
  const p = project || { id: '__none__', assetId: asset.id };
  if (WIND.includes(cls)) {
    const bm = await bladeMapFor(store, p, test);
    add('blades', 'Blade map', bladeMapSvg(bm.spec, project ? bm.items : [], { note: bladeMapNote(bm) }));
    const tm = await towerMapFor(store, p, test);
    add('tower', 'Tower map', towerMapSvg(tm.tower, project ? tm.items : [], { note: towerMapNote(tm) }));
    const nm = await nacelleMapFor(store, p, test);
    add('nacelle', 'Nacelle map', nacelleMapSvg(nm.nacelle, project ? nm.items : [], { note: nacelleMapNote(nm) }));
    if (isOffshoreTurbine(asset) && foundationOf(asset) !== 'jacket' && asset.substructure) {
      const sm = project ? await subseaMapFor(store, project, test) : null;
      add('subsea', 'Subsea map', subseaMapSvg(asset.substructure, foundationOf(asset), sm?.items || [], sm ? { note: subseaMapNote(sm) } : {}));
    }
  }
  if (asset.jacket && (cls === 'jacket' || foundationOf(asset) === 'jacket')) {
    const jm = project ? await jacketMapFor(store, project, test) : null;
    add('jacket', 'Jacket map', jacketMapSvg(asset.jacket, membersOf(asset.jacket), jm?.items || [], jm ? { note: jacketMapNote(jm) } : {}), asset.jacket);
  }
  return out;
}

export function schematicRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/assets/:id/schematics', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    const inspection = String(req.query.inspection || '');
    let project: any = null;
    if (inspection) {
      project = await projectFor(store, inspection, res.locals.uid, false).catch(() => null);
      if (project && project.assetId !== asset.id) { project = null; }
    }
    res.json({ schematics: await schematicsOf(store, asset, project, project ? await findingFilter(store, res.locals.uid, project) : null) });
  }));
  return r;
}
