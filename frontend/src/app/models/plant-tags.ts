import { Observable, of } from 'rxjs';
import { distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import { conditionOf } from './condition';
import { PlantLayoutFile, PlantStructure } from './plant-layout';

/**
 * A solar asset's tags on its plant layout (the asset's Tags & data map and overview, on the plant layout as their
 * drawing). The plant's tags (functions/src/plantstructure.ts) are stations, trackers, tables, junction boxes and
 * strings, and a module's own tag once something attaches to it; each is a set of the layout's modules:
 *   module   its place (plant.x, plant.y: the module's centre in layout metres, as findings record it)
 *   table    its row of the layout (plant.row)
 *   station, tracker, junction box (bj), string   through the plant's structure (its tables' and modules' places in it)
 * A tag made by people that holds plant tags covers their modules.
 */
export class PlantTagIndex {
  private byPlace = new Map<string, number>();
  private byRow = new Map<number, number[]>();

  constructor(readonly layout: any, readonly file: PlantLayoutFile, readonly structure: PlantStructure | null, private assetId: string) {
    const o = file.origin;
    file.modules.forEach((m, i) => {
      this.byPlace.set(placeKey(m[3] + o[0], m[4] + o[1]), i);
      (this.byRow.get(m[1]) || this.byRow.set(m[1], []).get(m[1])).push(i);
    });
  }

  /** The module a finding is on (finding.module, functions/src/plantmodules.ts), or -1. */
  moduleOfFinding(f: any): number {
    const m = f?.module;
    return m && !m.outside && m.x != null && m.layoutId === this.layout.id ? this.byPlace.get(placeKey(m.x, m.y)) ?? -1 : -1;
  }

  /** A plant tag's modules on the layout (none for a tag that isn't one, or one the structure no longer has); for a tag
   *  drawn by hand as an area on the layout, the modules inside it (as the server counts its findings). */
  modulesOf(tag: any): number[] {
    const p = tag?.plant;
    if (!p) {
      const areas = (tag?.placements || []).filter((q: any) => q.refType === 'layout' && q.area).map((q: any) => q.area);
      if (!areas.length) { return []; }
      const o = this.file.origin;
      return this.file.modules.map((m, i) => ({ x: m[3] + o[0], y: m[4] + o[1], i }))
        .filter(m => areas.some((a: any) => m.x >= a.x && m.x <= a.x + a.w && m.y >= a.y && m.y <= a.y + a.h)).map(m => m.i);
    }
    if (p.layoutId && p.layoutId !== this.layout.id) { return []; }
    const s = this.structure, rows = (pick: (t: any[]) => boolean) =>
      s ? ([] as number[]).concat(...s.tables.map((t, r) => pick(t) ? this.byRow.get(r) || [] : [])) : [];
    switch (p.level) {
      case 'module': { const i = this.byPlace.get(placeKey(p.x, p.y)); return i == null ? [] : [i]; }
      case 'table': return this.byRow.get(Number(p.row)) || [];
      case 'station': { const k = s ? s.pdts.indexOf(p.key) : -1; return k < 0 ? [] : rows(t => t[0] === k); }
      case 'tracker': { const k = s ? s.trackers.indexOf(p.key) : -1; return k < 0 ? [] : rows(t => t[1] === k); }
      case 'bj': { const k = s ? s.bjs.indexOf(p.key) : -1; return k < 0 ? [] : this.file.modules.map((_, i) => i).filter(i => s.modules[i]?.[3] === k); }
      case 'string': { const k = s ? s.strings.indexOf(p.key) : -1; return k < 0 ? [] : this.file.modules.map((_, i) => i).filter(i => s.modules[i]?.[2] === k); }
    }
    return [];
  }

  /** A tag's modules and those of the tags under it (children: tags by their parent's id). */
  modulesOfTree(tag: any, children: Map<string, any[]>): number[] {
    const out = new Set<number>(), seen = new Set<string>();
    const walk = (t: any) => {
      if (!t || seen.has(t.id)) { return; }
      seen.add(t.id);
      this.modulesOf(t).forEach(i => out.add(i));
      if (t.plant?.level !== 'module') { (children.get(t.id) || []).forEach(walk); }   // a table's modules are its rows already
    };
    walk(tag);
    return Array.from(out);
  }

  /** The most specific tag at a module: its own (made when something attached to it), else its table's. */
  tagAt(i: number, tags: any[]): any | null {
    const m = this.file.modules[i];
    if (!m) { return null; }
    const o = this.file.origin, round = (v: number) => Math.round(v * 1000) / 1000;
    const own = moduleTagId(this.assetId, round(m[3] + o[0]), round(m[4] + o[1]));
    return tags.find(t => t.id === own) || tags.find(t => t.plant?.level === 'table' && Number(t.plant.row) === m[1]) || null;
  }

  /** Each module with findings, coloured by their condition (the worst). */
  marks(findings: any[]): Map<number, string> {
    const by = new Map<number, any[]>();
    findings.filter(f => !f.deleted && !f.duplicateOf).forEach(f => {
      const i = this.moduleOfFinding(f);
      if (i >= 0) { (by.get(i) || by.set(i, []).get(i)).push(f); }
    });
    const out = new Map<number, string>();
    by.forEach((fs, i) => out.set(i, conditionOf(fs).colour));
    return out;
  }
}

/** The asset's plant layout in use, as a PlantTagIndex (its layout file and, when built for it, its structure), or
 *  null without one. Read again when the layout or its structure changes. */
export function plantIndex$(backend: { getPlantLayouts$(id: string): Observable<any[]>, getPlantLayoutFile(path: string): Promise<any> },
                            assetId: string): Observable<PlantTagIndex | null> {
  return backend.getPlantLayouts$(assetId).pipe(
    map(list => (list || []).find((l: any) => l.layoutPath && l.status !== 'replaced' && !l.deleted) || null),
    distinctUntilChanged((a: any, b: any) => key(a) === key(b)),
    switchMap((cur: any) => {
      if (!cur) { return of(null); }
      return Promise.all([backend.getPlantLayoutFile(cur.layoutPath),
                          cur.structure?.path ? backend.getPlantLayoutFile(cur.structure.path).catch(() => null) : Promise.resolve(null)])
        .then(([file, structure]) => file ? new PlantTagIndex(cur, file, structure, assetId) : null)
        .catch(() => null);
    }));
}

const key = (l: any) => l ? `${l.id}|${l.layoutPath}|${l.structure?.path || ''}|${l.structure?.at?.seconds || ''}` : '';

/** Modules by place, as findings name them (5 cm). */
function placeKey(x: number, y: number): string { return `${Math.round(x * 20)},${Math.round(y * 20)}`; }

/** A module's own tag (functions/src/plantstructure.ts moduleTagId). */
function moduleTagId(assetId: string, x: number, y: number): string {
  return `plant_${assetId}_m_${Math.round(x * 10)}_${Math.round(y * 10)}`;
}
