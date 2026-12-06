/**
 * A PV plant layout file (services/plant-layout main.py: plant-layouts/{id}/draft.json and v{n}.json): modules by
 * centre in metres from `origin` (the drawing's own coordinates), all of one size and angle; rows by their extent in
 * the plant's frame (u along a module's long side, v across it, absolute drawing metres); image footprints from
 * GPS and heading.
 */
export interface PlantLayoutFile {
  origin: [number, number];
  angle: number;                                    // degrees, a module's long side from the drawing's x axis
  moduleSize: [number, number];                     // long, short (m)
  stations: { key: string, name: string }[];
  rows: [string, number, number, number, number, number, number][];   // id, station index, number, u0, u1, v0, v1
  modules: [string, number, number, number, number, number?][];       // id, row index, index in row, x, y, string index (-1: none)
  strings?: string[];                                                 // string IDs
  footprints: { imageId: string, projectId: string, file: string, pts: [number, number][] }[];
  geo: any;
}

export interface PlantModule { id: string; row: number; index: number; x: number; y: number; }

/** Station colours in a fixed order (more stations than colours share grey). */
export const STATION_COLOURS = ['#4456f9', '#e07a2f', '#1f9e89', '#c2408f', '#8c6d1f', '#6a51a3', '#2b83ba', '#d7301f'];
export const OTHER_COLOUR = '#9aa1a3';

export function stationColour(i: number): string { return STATION_COLOURS[i] || OTHER_COLOUR; }

/** The four corners of a module (x, y from origin). */
export function moduleCorners(f: PlantLayoutFile, x: number, y: number): [number, number][] {
  const a = f.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const hl = f.moduleSize[0] / 2, hs = f.moduleSize[1] / 2;
  return [[-hl, -hs], [hl, -hs], [hl, hs], [-hl, hs]].map(([u, v]) => [x + u * c - v * s, y + u * s + v * c] as [number, number]);
}

/** A row's corners (from origin), from its extent in the plant frame. */
export function rowCorners(f: PlantLayoutFile, r: PlantLayoutFile['rows'][0]): [number, number][] {
  const a = f.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const [, , , u0, u1, v0, v1] = r;
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => [u * c - v * s - f.origin[0], u * s + v * c - f.origin[1]] as [number, number]);
}

/** Finds the module under a point quickly: a grid of module centres. */
export class ModuleIndex {
  private cell: number;
  private grid = new Map<string, number[]>();
  constructor(private f: PlantLayoutFile) {
    this.cell = Math.max(f.moduleSize[0], 1) * 2;
    f.modules.forEach((m, i) => {
      const k = `${Math.floor(m[3] / this.cell)},${Math.floor(m[4] / this.cell)}`;
      (this.grid.get(k) || this.grid.set(k, []).get(k)).push(i);
    });
  }

  /** The index of the module containing (x, y), or -1. */
  at(x: number, y: number): number {
    const a = this.f.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const i of this.grid.get(`${cx + dx},${cy + dy}`) || []) {
          const m = this.f.modules[i], px = x - m[3], py = y - m[4];
          if (Math.abs(px * c + py * s) <= this.f.moduleSize[0] / 2 && Math.abs(-px * s + py * c) <= this.f.moduleSize[1] / 2) { return i; }
        }
      }
    }
    return -1;
  }
}

/**
 * Where an image is on a layout (images/{id}.layout, functions/src/layouts.ts placeDataSet): the ground under its
 * centre (x, y metres from the layout's origin), the direction its top faces (heading, degrees clockwise from the
 * layout's +y), the ground size of a pixel (gsd, m) at the size it was placed at (w x h pixels).
 */
export interface ImagePlacement {
  layoutId: string; version: number; x: number; y: number; heading: number; gsd: number; w: number; h: number;
  method: 'snapped' | 'flight' | 'gps' | 'manual' | 'none'; confidence?: 'high' | 'medium' | 'low'; reason?: string; score?: number;
  k1?: number;            // the lens's radial distortion (services/thermal/utils/layout_place.py to_pixels)
  wf?: number;            // the share of the panels' width seen across the row (trackers turned, racks tilted)
  across?: number[];      // the direction across the rows (drawing)
  auto?: ImagePlacement; byName?: string;
}

export const PLACEMENT_METHODS: Record<string, string> = {
  snapped: 'Fitted to the modules in the image', flight: "From the flight's GPS correction (no clear modules to fit)",
  gps: 'From GPS and heading only', manual: 'Placed by hand', none: 'Not placed',
};

/** A layout point (metres from origin) → image pixel at `scale` times the placed size, with the lens's distortion. */
export function layoutToImage(p: ImagePlacement, x: number, y: number, scale = 1): [number, number] {
  const t = p.heading * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), dx = x - p.x, dy = y - p.y;
  let u = (dx * c - dy * s) / p.gsd, v = -(dx * s + dy * c) / p.gsd;
  if (p.k1) { const f = 1 + p.k1 * (u * u + v * v) / ((p.w / 2) ** 2 + (p.h / 2) ** 2); u *= f; v *= f; }
  return [(p.w / 2 + u) * scale, (p.h / 2 + v) * scale];
}

/** An image pixel (at `scale` times the placed size) → layout point (the lens's distortion taken out). */
export function imageToLayout(p: ImagePlacement, u: number, v: number, scale = 1): [number, number] {
  const t = p.heading * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  let du = u / scale - p.w / 2, dv = v / scale - p.h / 2;
  if (p.k1) {
    const d2 = (p.w / 2) ** 2 + (p.h / 2) ** 2, u0 = du, v0 = dv;
    for (let i = 0; i < 6; i++) { const f = 1 + p.k1 * (du * du + dv * dv) / d2; du = u0 / f; dv = v0 / f; }
  }
  const right = du * p.gsd, up = -dv * p.gsd;
  return [p.x + right * c + up * s, p.y - right * s + up * c];
}

/** A module's corners as seen on a placed image: narrowed across the row to the share of its width seen (wf). */
export function placedModuleCorners(f: PlantLayoutFile, x: number, y: number, p: ImagePlacement): [number, number][] {
  const cs = moduleCorners(f, x, y);
  const wf = p.wf ?? 1, a = p.across;
  if (wf >= 1 || !a) { return cs; }
  return cs.map(([cx, cy]) => {
    const o = (cx - x) * a[0] + (cy - y) * a[1];
    return [cx - o * (1 - wf) * a[0], cy - o * (1 - wf) * a[1]] as [number, number];
  });
}

/**
 * A plant's structure (functions/src/plantstructure.ts: plant-layouts/{id}/structure-v{n}.json): each module's names in
 * the customer's report columns, from the naming rule and the customer's spreadsheet.
 */
export interface PlantStructure {
  layoutId: string; version: number; rule: string; naming: { preset: string, sides: [string, string], moduleFrom: string, rowFrom: string };
  pdts: string[]; trackers: string[]; bjs: string[]; strings: string[];
  tables: [number, number, string, number][]; modules: [number, number, number, number][]; rowsAcross: number[];
}

export const NAME_COLUMNS = [
  { key: 'A', label: 'PDT/PT' }, { key: 'B', label: 'BJ' }, { key: 'C', label: 'String' }, { key: 'D', label: 'Tracker' },
  { key: 'E', label: 'Table' }, { key: 'F', label: 'Module' }, { key: 'G', label: 'Row' }];

/** A module's names (columns A–G), as the server gives them. */
export function moduleNames(s: PlantStructure, f: PlantLayoutFile, i: number): Record<string, string> {
  const m = f.modules[i], t = s.tables[m[1]] || [-1, -1, '', 0], mod = s.modules[i] || [0, 0, -1, -1];
  const last = (k: string) => (k || '').split('/').pop() || '';
  return {
    A: s.pdts[t[0]] || '', B: mod[3] >= 0 ? last(s.bjs[mod[3]]) : '', C: mod[2] >= 0 ? last(s.strings[mod[2]]) : '',
    D: t[1] >= 0 ? last(s.trackers[t[1]]) : '', E: t[2] || t[3] ? `${t[2]}${t[3] || ''}` : '',
    F: mod[0] ? `${s.naming.moduleFrom}${mod[0]}` : '', G: (s.rowsAcross[m[1]] || 1) > 1 ? String(mod[1]) : '',
  };
}
