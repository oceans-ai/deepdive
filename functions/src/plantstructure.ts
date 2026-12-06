/**
 * A PV plant's structure and naming, for its tags and reports: every module of the confirmed plant layout named as
 * the customer names it (a French O&M report's columns, for one):
 *
 *   A  PDT/PT (the station)                    from the layout (its stations)
 *   B  BJ (junction box)                       from the customer's spreadsheet
 *   C  string                                  from the customer's spreadsheet
 *   D  tracker                                 from the customer's spreadsheet
 *   E  table, from the tracker's drive         from the customer's spreadsheet: its side and number (E2, O1; N1, S3)
 *   F  module on the table, from its end       from the layout: counted from the naming rule's end (N1 is the northernmost)
 *   G  module row on the table                 from the layout: counted from the rule's side (1st from the south)
 *
 * The naming rule (plant_layouts/{id}.naming) has presets per tracker make: EXOSUN (tables E/O of the drive, modules
 * from the north end, rows from the south), AMPEX (tables N/S of the drive). The spreadsheet's lines, matched to the
 * layout by the drawing's own table or module names, are kept in plant-layouts/{id}/import.json.
 *
 * Built into plant-layouts/{id}/structure-v{n}.json (per layout version) and plant_layouts/{id}.structure, and into the
 * asset's tags (asset_tags, source 'plant'): stations, trackers and tables (the physical tree), junction boxes and
 * strings (the electrical one, under their station). A module's own tag is made when something attaches to it (a
 * finding: plantmodules.ts), its id from its place on the plant so it outlives the layout's versions.
 *
 *   POST plantStructure { layoutId, naming?, import?: { file, rows: ImportRow[] } }   → { summary, sample }
 */
import { AccessError } from './access';
import { layoutFile, renameModules, structureOf } from './jobs/plantmodules';
import { Store } from './api/store';
import { fileExists, readFile, removeFile, writeFile } from './api/files';
import { assetFor } from './api/guards';
import { nameKey } from './jobs/evidence';


type Compass = 'N' | 'S' | 'E' | 'W';
export interface PlantNaming {
  preset: 'exosun' | 'ampex' | 'custom';
  sides: [string, string];            // the letters of the drive's two sides (E/O, N/S)
  moduleFrom: Compass;                // the table end module 1 is at
  rowFrom: Compass;                   // module rows across a table counted from this side
}
export const NAMING_PRESETS: Record<string, PlantNaming> = {
  exosun: { preset: 'exosun', sides: ['E', 'O'], moduleFrom: 'N', rowFrom: 'S' },
  ampex: { preset: 'ampex', sides: ['N', 'S'], moduleFrom: 'N', rowFrom: 'S' },
};

/** A spreadsheet line, its columns mapped by the person uploading it: matched by the drawing's table (or module) name. */
export interface ImportRow {
  table?: string; module?: string; moduleFrom?: number; moduleTo?: number;
  pdt?: string; bj?: string; string?: string; tracker?: string; side?: string; number?: number | string;
}

const DIRS: Record<Compass, [number, number]> = { N: [0, 1], S: [0, -1], E: [1, 0], W: [-1, 0] };
const WORDS: Record<Compass, string> = { N: 'north', S: 'south', E: 'east', W: 'west' };
const MOST: Record<Compass, string> = { N: 'northernmost', S: 'southernmost', E: 'easternmost', W: 'westernmost' };
const clean = (v: any) => v === undefined || v === null ? '' : String(v).trim();
const docId = (assetId: string, level: string, key: string) => `plant_${assetId}_${level}_${key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`.slice(0, 1400);

/** The id of a module's own tag: from its place on the plant (layout metres, as findings record it), so it stays the
 *  same tag when a new version of the layout renames the module. */
export function moduleTagId(assetId: string, x: number, y: number): string {
  return `plant_${assetId}_m_${Math.round(x * 10)}_${Math.round(y * 10)}`;
}

/** The rule's words, for the top of a report. */
export function ruleText(n: PlantNaming): string {
  return `Tables are numbered from their tracker's drive, ${n.sides[0]} and ${n.sides[1]} for its two sides. `
       + `Modules are numbered along their table from its ${WORDS[n.moduleFrom]} end (${n.moduleFrom}1 is the ${MOST[n.moduleFrom]}), `
       + `rows of modules across a table from the ${WORDS[n.rowFrom]} (1 is the ${MOST[n.rowFrom]}).`;
}

export interface Structure {
  layoutId: string; version: number; naming: PlantNaming; rule: string;
  pdts: string[]; trackers: string[]; bjs: string[]; strings: string[];
  /** per layout row (table): [pdt index, tracker index (-1), side ('' unknown), number (0 unknown)] */
  tables: [number, number, string, number][];
  /** per module: [position along its table from the rule's end, its row across the table, string index (-1), junction box index (-1)] */
  modules: [number, number, number, number][];
  rowsAcross: number[];                // per table: how many rows of modules across it
  import: { file: string, lines: number, matched: number, unmatched: string[] } | null;
}

/** Each module's position along its table and its row across it, by the rule's ends (any table direction). */
function positions(f: any, n: PlantNaming): { pos: number[], lane: number[], lanes: number[] } {
  const byTable = new Map<number, number[]>();
  f.modules.forEach((m: any[], i: number) => (byTable.get(m[1]) || byTable.set(m[1], []).get(m[1])!).push(i));
  const pos = new Array(f.modules.length).fill(0), lane = new Array(f.modules.length).fill(0), lanes = new Array(f.rows.length).fill(1);
  const along = DIRS[n.moduleFrom], across = DIRS[n.rowFrom];
  const short = Math.min(f.moduleSize[0], f.moduleSize[1]);
  byTable.forEach((ids, t) => {
    // the table's axis: its longer extent (u along a module's long side, v across, in the plant frame)
    const r = f.rows[t] || [];
    const a = f.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const axis: [number, number] = r.length && Math.abs(r[4] - r[3]) >= Math.abs(r[6] - r[5]) ? [c, s] : [-s, c];
    const side: [number, number] = [-axis[1], axis[0]];
    // rows across: modules grouped by where they are across the axis (to half a module)
    const off = ids.map(i => f.modules[i][3] * side[0] + f.modules[i][4] * side[1]);
    const groups: { at: number, ids: number[] }[] = [];
    ids.forEach((i, k) => {
      const g = groups.find(x => Math.abs(x.at - off[k]) < short / 2);
      if (g) { g.ids.push(i); } else { groups.push({ at: off[k], ids: [i] }); }
    });
    const towards = (i: number, d: [number, number]) => f.modules[i][3] * d[0] + f.modules[i][4] * d[1];
    groups.sort((g1, g2) => towards(g2.ids[0], across) - towards(g1.ids[0], across));
    lanes[t] = groups.length;
    groups.forEach((g, gi) => {
      g.ids.sort((i, j) => towards(j, along) - towards(i, along));
      g.ids.forEach((i, k) => { pos[i] = k + 1; lane[i] = gi + 1; });
    });
  });
  return { pos, lane, lanes };
}

/** The structure from the layout, the rule and the spreadsheet's lines. */
export function buildStructure(f: any, layoutId: string, version: number, naming: PlantNaming, imp: { file: string, rows: ImportRow[] } | null): Structure {
  const pdts: string[] = (f.stations || []).map((s: any) => s.name || s.key);
  const { pos, lane, lanes } = positions(f, naming);
  const index = (list: string[], v: string) => { if (!v) { return -1; } let i = list.indexOf(v); if (i < 0) { i = list.push(v) - 1; } return i; };
  const tables: Structure['tables'] = f.rows.map((r: any[]) => [r[1] ?? -1, -1, '', 0]);
  const modules: Structure['modules'] = f.modules.map((_: any, i: number) => [pos[i], lane[i], -1, -1]);
  const trackers: string[] = [], bjs: string[] = [], strings: string[] = [];
  let matched = 0;
  const unmatched: string[] = [];
  if (imp) {
    const tableOf = new Map<string, number>(f.rows.map((r: any[], i: number) => [String(r[0]).toUpperCase(), i] as [string, number]));
    const moduleOf = new Map<string, number>(f.modules.map((m: any[], i: number) => [String(m[0]).toUpperCase(), i] as [string, number]));
    const byTable = new Map<number, number[]>();
    f.modules.forEach((m: any[], i: number) => (byTable.get(m[1]) || byTable.set(m[1], []).get(m[1])!).push(i));
    for (const row of imp.rows) {
      const mi = row.module ? moduleOf.get(clean(row.module).toUpperCase()) : undefined;
      const ti = mi !== undefined ? f.modules[mi][1] : row.table ? tableOf.get(clean(row.table).toUpperCase()) : undefined;
      if (ti === undefined) { if (unmatched.length < 50) { unmatched.push(clean(row.module || row.table) || '(no table or module)'); } continue; }
      matched++;
      const t = tables[ti];
      if (clean(row.pdt)) { t[0] = index(pdts, clean(row.pdt)); }
      if (clean(row.tracker)) { t[1] = index(trackers, `${pdts[t[0]] || ''}/${clean(row.tracker)}`); }
      if (clean(row.side)) { t[2] = clean(row.side).toUpperCase(); }
      if (row.number !== undefined && row.number !== null && clean(row.number)) { t[3] = Number(row.number) || 0; }
      const which = mi !== undefined ? [mi] : (byTable.get(ti) || []).filter(i => {
        const p = modules[i][0];
        return (!row.moduleFrom || p >= Number(row.moduleFrom)) && (!row.moduleTo || p <= Number(row.moduleTo));
      });
      const si = clean(row.string) ? index(strings, `${pdts[t[0]] || ''}/${clean(row.bj)}/${clean(row.string)}`) : -1;
      const bi = clean(row.bj) ? index(bjs, `${pdts[t[0]] || ''}/${clean(row.bj)}`) : -1;
      which.forEach(i => { if (si >= 0) { modules[i][2] = si; } if (bi >= 0) { modules[i][3] = bi; } });
    }
  }
  return { layoutId, version, naming, rule: ruleText(naming), pdts, trackers, bjs, strings, tables, modules, rowsAcross: lanes,
           import: imp ? { file: imp.file, lines: imp.rows.length, matched, unmatched } : null };
}

const last = (key: string) => key.split('/').pop() || key;

/** A module's names (columns A–G) from the structure. */
export function namesOf(s: Structure, f: any, i: number): Record<string, string> {
  const m = f.modules[i], t = s.tables[m[1]] || [-1, -1, '', 0], mod = s.modules[i] || [0, 0, -1, -1];
  return {
    A: s.pdts[t[0]] || '', B: mod[3] >= 0 ? last(s.bjs[mod[3]]) : '', C: mod[2] >= 0 ? last(s.strings[mod[2]]) : '',
    D: t[1] >= 0 ? last(s.trackers[t[1]]) : '', E: t[2] || t[3] ? `${t[2]}${t[3] || ''}` : '',
    F: mod[0] ? `${s.naming.moduleFrom}${mod[0]}` : '', G: (s.rowsAcross[m[1]] || 1) > 1 ? String(mod[1]) : '',
  };
}

/** The tags of a module's places in the trees (station, tracker, table; junction box, string), by their ids. */
export function placeTags(assetId: string, s: Structure, f: any, i: number): { station: string | null, tracker: string | null, table: string | null,
                                                                              bj: string | null, string: string | null } {
  const m = f.modules[i], t = s.tables[m[1]] || [-1, -1, '', 0], mod = s.modules[i] || [0, 0, -1, -1];
  const pdt = s.pdts[t[0]];
  return { station: pdt ? docId(assetId, 'station', pdt) : null, tracker: t[1] >= 0 ? docId(assetId, 'tracker', s.trackers[t[1]]) : null,
           table: f.rows[m[1]] ? docId(assetId, 'table', String(f.rows[m[1]][0])) : null,
           bj: mod[3] >= 0 ? docId(assetId, 'bj', s.bjs[mod[3]]) : null, string: mod[2] >= 0 ? docId(assetId, 'string', s.strings[mod[2]]) : null };
}

/** The structure's tags: made or updated, those of an earlier build no longer in it removed (a module's own stay). A tag
 *  made by people under one that goes (a table no longer in the layout) moves up to the nearest one that stays: those
 *  moved are listed. */
async function writeTags(store: Store, asset: any, assetId: string, s: Structure, f: any): Promise<{ written: number, movedUp: { name: string, from: string, to: string | null }[] }> {
  const want = new Map<string, any>();
  const add = (level: string, key: string, name: string, parent: string | null, extra: any = {}) =>
    want.set(docId(assetId, level, key), { name, parentId: parent, plant: { layoutId: s.layoutId, level, key, ...extra } });
  s.pdts.forEach(p => add('station', p, p, null));
  s.trackers.forEach(k => add('tracker', k, last(k), s.pdts.includes(k.split('/')[0]) ? docId(assetId, 'station', k.split('/')[0]) : null));
  f.rows.forEach((r: any[], i: number) => {
    const t = s.tables[i], pdt = s.pdts[t[0]];
    const parent = t[1] >= 0 ? docId(assetId, 'tracker', s.trackers[t[1]]) : pdt ? docId(assetId, 'station', pdt) : null;
    add('table', String(r[0]), String(r[0]), parent, { label: t[2] || t[3] ? `${t[2]}${t[3] || ''}` : null, row: i });
  });
  s.bjs.forEach(k => add('bj', k, `BJ ${last(k)}`, s.pdts.includes(k.split('/')[0]) ? docId(assetId, 'station', k.split('/')[0]) : null, { view: 'electrical' }));
  s.strings.forEach(k => {
    const [pdt, bj] = k.split('/');
    add('string', k, `String ${last(k)}`, bj ? docId(assetId, 'bj', `${pdt}/${bj}`) : pdt ? docId(assetId, 'station', pdt) : null, { view: 'electrical' });
  });
  const all = await store.records.list('asset_tags', { assetId });
  const existing = all.filter(t => t.source === 'plant');
  // in transactions of up to 400 writes
  const writes: ((tx: any) => void)[] = [];
  const flush = async () => {
    while (writes.length) {
      const part = writes.splice(0, 400);
      await store.records.transaction(async tx => { part.forEach(w => w(tx)); });
    }
  };
  let written = 0;
  for (const [id, t] of Array.from(want.entries())) {
    writes.push(tx => tx.set('asset_tags', id, {
      assetId, domain: asset.domain || null, companyId: asset.companyId || null, name: t.name, nameKey: nameKey(`plant ${t.plant.level} ${t.plant.key}`),
      kind: 'component', parentId: t.parentId, code: '', description: '', streams: [{ type: 'findings' }], source: 'plant', plant: t.plant,
      updatedAt: store.now(),
    }, { merge: true }));
    written++;
  }
  const going = new Set(existing.filter(d => !want.has(d.id) && d.plant?.level !== 'module').map(d => d.id));
  const movedUp: { name: string, from: string, to: string | null }[] = [];
  if (going.size) {
    // the nearest tag above that stays: up the earlier build's tree
    const before = new Map(existing.map(d => [d.id, d] as [string, any]));
    const keeps = (id: string) => !!id && !going.has(id);
    const above = (id: string): string | null => {
      for (let p = before.get(id)?.parentId, i = 0; p && i < 20; p = before.get(p)?.parentId, i++) { if (keeps(p)) { return p; } }
      return null;
    };
    for (const t of all) {
      if (t.source === 'plant' || !going.has(t.parentId)) { continue; }
      const to = above(t.parentId);
      writes.push(tx => tx.update('asset_tags', t.id, { parentId: to, updatedAt: store.now() }));
      movedUp.push({ name: t.name, from: before.get(t.parentId)?.name || '', to: to ? (want.get(to)?.name || before.get(to)?.name || null) : null });
    }
  }
  going.forEach(id => writes.push(tx => tx.remove('asset_tags', id)));
  await flush();
  return { written, movedUp };
}

/** Build a confirmed layout's structure (its current version) and tags; saved beside the layout. */
export async function rebuildStructure(store: Store, layoutId: string): Promise<{ summary: any, sample: any[] }> {
  const layout = await store.records.get('plant_layouts', layoutId);
  if (!layout?.layoutPath) { throw new AccessError(422, 'The plant layout is not confirmed yet'); }
  const { f } = await layoutFile(layout.layoutPath);
  const naming: PlantNaming = layout.naming || NAMING_PRESETS.exosun;
  const importPath = `plant-layouts/${layoutId}/import.json`;
  const imp = await fileExists(importPath) ? JSON.parse((await readFile(importPath)).toString()) : null;
  const version = Number(layout.version) || 1;
  const s = buildStructure(f, layoutId, version, naming, imp);
  const path = `plant-layouts/${layoutId}/structure-v${version}.json`;
  await writeFile(path, JSON.stringify(s));
  const asset = (await store.asset(layout.assetId)) || {};
  const { written: tags, movedUp } = await writeTags(store, asset, layout.assetId, s, f);
  const summary = { path, version, rule: s.rule, naming, stations: s.pdts.length, trackers: s.trackers.length, tables: f.rows.length,
                    junctionBoxes: s.bjs.length, strings: s.strings.length, modules: f.modules.length, tags, import: s.import, movedUp: movedUp.slice(0, 50),
                    at: store.now() };
  await store.records.update('plant_layouts', layoutId, () => ({ structure: summary }));
  // the layout's findings named again, with the structure as built now (jobs/plantmodules.ts)
  await renameModules(store, layoutId);
  // a few modules' names, to check the rule by: some the spreadsheet named first, then some from across the plant
  const fromSheet = s.modules.map((m, i) => (m[2] >= 0 || m[3] >= 0 || s.tables[f.modules[i][1]]?.[1] >= 0) ? i : -1).filter(i => i >= 0);
  const step = Math.max(1, Math.floor(f.modules.length / 4));
  const picks = Array.from(new Set([...fromSheet.slice(0, 2), ...fromSheet.slice(-2), 0, step, 2 * step, f.modules.length - 1]))
    .filter(i => i >= 0 && i < f.modules.length).slice(0, 7);
  const sample = picks.map(i => ({ module: f.modules[i][0], ...namesOf(s, f, i) }));
  return { summary: { ...summary, at: null }, sample };
}

/** The naming rule and the customer's spreadsheet (import: lines; null: removed), then the structure built again. */
export async function plantStructureRequest(store: Store, uid: string, layoutId: string, body: any): Promise<{ summary: any, sample: any[] }> {
  const layout = layoutId ? await store.records.get('plant_layouts', layoutId) : null;
  if (!layout) { throw new AccessError(404, 'No such plant layout'); }
  await assetFor(store, layout.assetId, uid, true);
  const n = body?.naming;
  if (n) {
    const base = NAMING_PRESETS[n.preset] || NAMING_PRESETS.exosun;
    const pick = (v: any, ok: string[], d: string) => ok.includes(v) ? v : d;
    const sides = Array.isArray(n.sides) && n.sides.length === 2 && n.sides.every((x: any) => clean(x)) ? n.sides.map((x: any) => clean(x).toUpperCase().slice(0, 3)) : base.sides;
    await store.records.update('plant_layouts', layoutId, () => ({ naming: { preset: pick(n.preset, ['exosun', 'ampex', 'custom'], 'custom'), sides,
      moduleFrom: pick(n.moduleFrom, ['N', 'S', 'E', 'W'], base.moduleFrom), rowFrom: pick(n.rowFrom, ['N', 'S', 'E', 'W'], base.rowFrom) } }));
  }
  const imp = body?.import;
  if (imp === null) { await removeFile(`plant-layouts/${layoutId}/import.json`); }
  if (imp) {
    if (!Array.isArray(imp.rows) || !imp.rows.length) { throw new AccessError(400, 'The spreadsheet has no lines to read'); }
    if (imp.rows.length > 300000) { throw new AccessError(413, 'Up to 300,000 lines at a time'); }
    const keep = ['table', 'module', 'moduleFrom', 'moduleTo', 'pdt', 'bj', 'string', 'tracker', 'side', 'number'];
    const rows = imp.rows.map((r: any) => Object.fromEntries(keep.filter(k => r?.[k] !== undefined && r?.[k] !== null && r?.[k] !== '').map(k => [k, r[k]])));
    await writeFile(`plant-layouts/${layoutId}/import.json`, JSON.stringify({ file: clean(imp.file).slice(0, 200), rows, by: uid }));
  }
  return rebuildStructure(store, layoutId);
}

export { structureOf };   // jobs/plantmodules.ts reads them (by path and when built)
