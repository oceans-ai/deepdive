import { Geometry } from './geometry';

/**
 * Temperature maps in the browser (functions/src/thermal.ts describes the format): °C x 100 as Int16, row by row,
 * -32768 where there is no reading. Findings are drawn on the image's medium copy, so shapes are scaled from its
 * pixels to the map's.
 */
export const MAP_SCALE = 100;
export const NO_DATA = -32768;

export interface TempMap { data: Int16Array; width: number; height: number; median: number; min: number; max: number; }
export interface TempStats { min: number; max: number; mean: number; deltaT: number; reference: number; count: number; }

export function toMap(buf: ArrayBuffer, width: number, height: number, median?: number): TempMap {
  const data = new Int16Array(buf, 0, Math.min(width * height, Math.floor(buf.byteLength / 2)));
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < data.length; i++) { const v = data[i]; if (v !== NO_DATA) { if (v < min) { min = v; } if (v > max) { max = v; } } }
  return { data, width, height, min: min / MAP_SCALE, max: max / MAP_SCALE, median: median ?? (min + max) / 2 / MAP_SCALE };
}

/** The temperature at a point of the medium copy (null where there is no reading). */
export function tempAt(map: TempMap, x: number, y: number, mediumWidth: number): number | null {
  const k = map.width / mediumWidth;
  const mx = Math.floor(x * k), my = Math.floor(y * k);
  if (mx < 0 || my < 0 || mx >= map.width || my >= map.height) { return null; }
  const v = map.data[my * map.width + mx];
  return v === NO_DATA ? null : v / MAP_SCALE;
}

function inside(px: number, py: number, pts: number[]): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [pts[i], pts[i + 1], pts[j], pts[j + 1]];
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) { c = !c; }
  }
  return c;
}

/** Temperatures inside a shape (along a line, at a point), and how far its hottest is above the image's median. */
export function statsIn(map: TempMap, g: Geometry, mediumWidth: number): TempStats | null {
  const k = map.width / mediumWidth;
  const vals: number[] = [];
  const read = (mx: number, my: number) => {
    if (mx < 0 || my < 0 || mx >= map.width || my >= map.height) { return; }
    const v = map.data[my * map.width + mx]; if (v !== NO_DATA) { vals.push(v); }
  };
  const p = g.points.map(n => n * k);
  if (g.shape === 'point') {
    read(Math.floor(p[0]), Math.floor(p[1]));
  } else if (g.shape === 'line') {
    for (let i = 2; i < p.length; i += 2) {
      const steps = Math.max(1, Math.ceil(Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])));
      for (let s = 0; s <= steps; s++) { read(Math.floor(p[i - 2] + (p[i] - p[i - 2]) * s / steps), Math.floor(p[i - 1] + (p[i + 1] - p[i - 1]) * s / steps)); }
    }
  } else {
    const c = g.shape === 'circle' && g.circle ? { cx: g.circle.cx * k, cy: g.circle.cy * k, r: g.circle.r * k } : null;
    const xs = p.filter((_, i) => i % 2 === 0), ys = p.filter((_, i) => i % 2 === 1);
    const [x0, x1, y0, y1] = c ? [c.cx - c.r, c.cx + c.r, c.cy - c.r, c.cy + c.r] : [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(map.height - 1, Math.ceil(y1)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(map.width - 1, Math.ceil(x1)); x++) {
        const ok = c ? Math.hypot(x + 0.5 - c.cx, y + 0.5 - c.cy) <= c.r : inside(x + 0.5, y + 0.5, p);   // pixel centres inside the shape
        if (ok) { read(x, y); }
      }
    }
  }
  if (!vals.length) { return null; }
  let min = Infinity, max = -Infinity, sum = 0;
  vals.forEach(v => { if (v < min) { min = v; } if (v > max) { max = v; } sum += v; });
  const r = (n: number) => Math.round(n * 10) / 10;
  return { min: r(min / MAP_SCALE), max: r(max / MAP_SCALE), mean: r(sum / vals.length / MAP_SCALE), reference: r(map.median),
           deltaT: r(max / MAP_SCALE - map.median), count: vals.length };
}

/** "34.1–78.4 °C" (or one value for a point). */
export function rangeText(s: TempStats): string {
  return s.min === s.max ? `${s.max} °C` : `${s.min}–${s.max} °C`;
}

// ironbow-like palette: black, purple, red, orange, yellow, white
const IRON = [[0, 0, 0], [40, 0, 90], [130, 0, 140], [200, 30, 60], [240, 110, 0], [255, 190, 0], [255, 240, 120], [255, 255, 255]];

function colour(t: number, palette: 'iron' | 'grey'): number[] {
  const v = Math.max(0, Math.min(1, t));
  if (palette === 'grey') { const g = Math.round(v * 255); return [g, g, g]; }
  const f = v * (IRON.length - 1), i = Math.floor(f), w = f - i, a = IRON[i], b = IRON[Math.min(IRON.length - 1, i + 1)];
  return [0, 1, 2].map(c => Math.round(a[c] + (b[c] - a[c]) * w));
}

/** The map drawn in a palette between two temperatures (°C), as a canvas at the map's size. */
export function paletteCanvas(map: TempMap, palette: 'iron' | 'grey', min: number, max: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = map.width; canvas.height = map.height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(map.width, map.height);
  const span = Math.max(0.01, max - min);
  const lut = new Map<number, number[]>();
  for (let i = 0; i < map.data.length; i++) {
    const v = map.data[i], o = i * 4;
    if (v === NO_DATA) { img.data[o + 3] = 0; continue; }
    const key = Math.round(((v / MAP_SCALE - min) / span) * 255);
    let c = lut.get(key);
    if (!c) { c = colour(key / 255, palette); lut.set(key, c); }
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** CSS gradient for the palette's legend. */
export function paletteGradient(palette: 'iron' | 'grey'): string {
  const stops = palette === 'grey' ? ['#000', '#fff'] : IRON.map(c => `rgb(${c.join(',')})`);
  return `linear-gradient(to right, ${stops.join(', ')})`;
}
