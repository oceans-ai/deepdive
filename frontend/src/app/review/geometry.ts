/**
 * Shapes of findings in the review workspace, in the pixels of the image's medium copy (the classic canvas uses the
 * same space, so both read the same annotations). functions/src/findings.ts describes the stored geometry.
 */
export type Shape = 'rectangle' | 'polygon' | 'line' | 'point' | 'circle';

export interface Geometry {
  shape: Shape;
  points: number[];                          // x, y, x, y, ... (a circle's outline, for older screens)
  circle?: { cx: number, cy: number, r: number };
}

export interface Measurements { lengthPx: number; areaPx: number; lengthMm?: number; areaMm2?: number; scaleSource?: ScaleSource; errorPct?: number | null; }

/**
 * An image's scale: millimetres per pixel of its medium copy, set by people measuring a known length (evidence.scale),
 * else from its placement on the plan or its drone's height and lens (evidence.autoScale, functions/src/imagescale.ts).
 */
export type ScaleSource = 'manual' | 'plan' | 'camera';
export interface ImageScale { mmPerPx: number; source: ScaleSource; errorPct: number | null; }

export function scaleOf(evidence: any): ImageScale | null {
  if (evidence?.scale?.mmPerPx > 0) { return { mmPerPx: evidence.scale.mmPerPx, source: 'manual', errorPct: null }; }
  return evidence?.autoScale?.mmPerPx > 0 ? evidence.autoScale : null;
}

/** Where a scale comes from, for people: "from the plan, ±3%". */
export function scaleNote(s: ImageScale | null, byName?: string): string {
  if (!s) { return ''; }
  const err = s.errorPct ? `, ±${s.errorPct}%` : '';
  return s.source === 'manual' ? `set by ${byName || 'someone'} measuring a known length`
    : s.source === 'plan' ? `from the image's placement on the plan${err}` : `from the drone's height and lens${err}`;
}

/** "152 mm" or "1.64 m". */
export function lengthText(mm: number): string {
  return Math.abs(mm) < 1000 ? `${(Math.round(mm * 10) / 10).toLocaleString()} mm` : `${(Math.round(mm / 10) / 100).toLocaleString()} m`;
}

/** "1,840 mm²" or "2.35 m²". */
export function areaText(mm2: number): string {
  return Math.abs(mm2) < 1e6 ? `${Math.round(mm2).toLocaleString()} mm²` : `${(Math.round(mm2 / 1e4) / 100).toLocaleString()} m²`;
}

/** Points around a circle (stored with the circle so screens without circles show its outline). */
export function circleOutline(cx: number, cy: number, r: number, n = 32): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push(Math.round((cx + r * Math.cos(a)) * 100) / 100, Math.round((cy + r * Math.sin(a)) * 100) / 100);
  }
  return out;
}

export function rectanglePoints(x1: number, y1: number, x2: number, y2: number): number[] {
  const [l, r] = [Math.min(x1, x2), Math.max(x1, x2)], [t, b] = [Math.min(y1, y2), Math.max(y1, y2)];
  return [l, t, r, t, r, b, l, b];
}

function pairs(points: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < points.length; i += 2) { out.push([points[i], points[i + 1]]); }
  return out;
}

/** Path length: a line's length, a closed shape's perimeter (a circle's circumference). */
export function lengthOf(g: Geometry): number {
  if (g.shape === 'circle' && g.circle) { return 2 * Math.PI * g.circle.r; }
  const p = pairs(g.points);
  let n = 0;
  for (let i = 1; i < p.length; i++) { n += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); }
  if (g.shape !== 'line' && p.length > 2) { n += Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]); }
  return n;
}

/** Enclosed area (0 for lines and points). */
export function areaOf(g: Geometry): number {
  if (g.shape === 'circle' && g.circle) { return Math.PI * g.circle.r * g.circle.r; }
  if (g.shape === 'line' || g.shape === 'point') { return 0; }
  const p = pairs(g.points);
  let a = 0;
  for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}

/** Measurements of a shape; in millimetres when the image has a scale (functions/src/imagescale.ts measureGeometry). */
export function measure(g: Geometry, scale?: ImageScale | null): Measurements {
  const lengthPx = Math.round(lengthOf(g) * 10) / 10, areaPx = Math.round(areaOf(g));
  const m: Measurements = { lengthPx, areaPx };
  if (scale?.mmPerPx > 0) {
    m.lengthMm = Math.round(lengthPx * scale.mmPerPx * 10) / 10;
    m.areaMm2 = Math.round(areaPx * scale.mmPerPx * scale.mmPerPx);
    m.scaleSource = scale.source; m.errorPct = scale.errorPct ?? null;
  }
  return m;
}

/** "152 mm · 1,840 mm²", "≈ 1.64 m" (a scale nobody measured) or "152 px · 1,840 px²" (the measures that apply to the shape). */
export function measureText(g: Geometry, m: Measurements): string {
  const mm = m.lengthMm != null, about = mm && m.scaleSource && m.scaleSource !== 'manual' ? '≈ ' : '';
  const len = mm ? lengthText(m.lengthMm) : `${m.lengthPx.toLocaleString()} px`;
  if (g.shape === 'point') { return ''; }
  if (g.shape === 'line') { return about + len; }
  const area = mm ? areaText(m.areaMm2) : `${m.areaPx.toLocaleString()} px²`;
  return about + (g.shape === 'circle' && g.circle ? `⌀ ${mm ? lengthText(g.circle.r * 2 * (m.lengthMm / m.lengthPx)) : `${Math.round(g.circle.r * 2).toLocaleString()} px`} · ${area}`
    : `${len} perimeter · ${area}`);
}

/** Top-left of the shape's bounding box (where its label goes). */
export function labelAnchor(g: Geometry): { x: number, y: number } {
  if (g.shape === 'circle' && g.circle) { return { x: g.circle.cx - g.circle.r, y: g.circle.cy - g.circle.r }; }
  const p = pairs(g.points);
  return { x: Math.min(...p.map(q => q[0])), y: Math.min(...p.map(q => q[1])) };
}

/** Bounding box (for snapshots and zooming to a finding). */
export function boundsOf(g: Geometry): { x: number, y: number, w: number, h: number } {
  if (g.shape === 'circle' && g.circle) { const { cx, cy, r } = g.circle; return { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r }; }
  const p = pairs(g.points), xs = p.map(q => q[0]), ys = p.map(q => q[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Move a shape by dx, dy. */
export function moved(g: Geometry, dx: number, dy: number): Geometry {
  const points = g.points.map((n, i) => Math.round((n + (i % 2 ? dy : dx)) * 100) / 100);
  return g.circle ? { ...g, points, circle: { ...g.circle, cx: g.circle.cx + dx, cy: g.circle.cy + dy } } : { ...g, points };
}
