/**
 * Which images of one camera another camera's image covers, from their placements on the plant layout
 * (images/{id}.layout, services/thermal/utils/layout_place.py to_pixels: the camera straight down at x, y, turned by
 * heading, gsd metres a pixel at the placed width w). A dual camera's wide image spans several thermal images (its own
 * twin and its neighbours along the track and the next line): side by side shows them all on it.
 * The lens's distortion (k1) is left out: an outline a few pixels out at the image's edge.
 */

export interface Pose { x: number; y: number; heading: number; gsd: number; w: number; h: number; }

/** A placement usable for this (placed on the modules, not left unplaced). */
export function poseOf(layout: any): Pose | null {
  if (!layout || layout.method === 'none') { return null; }
  const p = ['x', 'y', 'heading', 'gsd', 'w', 'h'].map(k => Number(layout[k]));
  return p.every(v => isFinite(v)) && p[3] > 0 && p[4] > 0 ? { x: p[0], y: p[1], heading: p[2], gsd: p[3], w: p[4], h: p[5] } : null;
}

/** Image pixels (at the placed width) → drawing metres. */
export function groundOf(p: Pose, u: number, v: number): [number, number] {
  const th = p.heading * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
  const du = (u - p.w / 2) * p.gsd, dv = (v - p.h / 2) * p.gsd;
  return [p.x + c * du - s * dv, p.y - s * du - c * dv];
}

/** Drawing metres → image pixels (at the placed width). */
export function pixelOf(p: Pose, x: number, y: number): [number, number] {
  const th = p.heading * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
  const dx = x - p.x, dy = y - p.y;
  return [p.w / 2 + (dx * c - dy * s) / p.gsd, p.h / 2 - (dx * s + dy * c) / p.gsd];
}

export function footprint(p: Pose): [number, number][] {
  return [[0, 0], [p.w, 0], [p.w, p.h], [0, p.h]].map(([u, v]) => groundOf(p, u, v));
}

function inside(poly: [number, number][], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) { hit = !hit; }
  }
  return hit;
}

/** How much of b's footprint lies in a's (0 to 1, sampled on a grid). */
export function coveredShare(a: Pose, b: Pose): number {
  const poly = footprint(a);
  let n = 0;
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) {
      const [x, y] = groundOf(b, (i + 0.5) / 5 * b.w, (j + 0.5) / 5 * b.h);
      if (inside(poly, x, y)) { n++; }
    }
  }
  return n / 25;
}

/** Points (x, y, x, y...) in one image's pixels at width fromW → another's at width toW, through the ground. */
export function mapPoints(points: number[], from: Pose, fromW: number, to: Pose, toW: number): number[] {
  const out: number[] = [];
  const f = from.w / (fromW || from.w), t = (toW || to.w) / to.w;
  for (let i = 0; i + 1 < points.length; i += 2) {
    const [x, y] = groundOf(from, points[i] * f, points[i + 1] * f);
    const [u, v] = pixelOf(to, x, y);
    out.push(Math.round(u * t * 10) / 10, Math.round(v * t * 10) / 10);
  }
  return out;
}

/** Whether two images' footprints overlap at all, even a sliver (separating axes of two convex quadrilaterals: they
 *  don't overlap exactly when some edge's normal separates them). */
export function footprintsOverlap(a: Pose, b: Pose): boolean {
  const pa = footprint(a), pb = footprint(b);
  for (const poly of [pa, pb]) {
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
      const nx = y2 - y1, ny = x1 - x2;
      const range = (p: [number, number][]) => p.reduce(([lo, hi], [x, y]) => { const d = x * nx + y * ny; return [Math.min(lo, d), Math.max(hi, d)]; }, [Infinity, -Infinity]);
      const [alo, ahi] = range(pa), [blo, bhi] = range(pb);
      if (ahi <= blo || bhi <= alo) { return false; }
    }
  }
  return true;
}

/** A polygon (pixel corners) cut to the rectangle 0..w, 0..h (Sutherland–Hodgman): the part on the image. */
export function clipToImage(poly: number[][], w: number, h: number): number[][] {
  const edges: [(p: number[]) => boolean, (a: number[], b: number[]) => number[]][] = [
    [p => p[0] >= 0, (a, b) => { const t = a[0] / (a[0] - b[0]); return [0, a[1] + t * (b[1] - a[1])]; }],
    [p => p[0] <= w, (a, b) => { const t = (w - a[0]) / (b[0] - a[0]); return [w, a[1] + t * (b[1] - a[1])]; }],
    [p => p[1] >= 0, (a, b) => { const t = a[1] / (a[1] - b[1]); return [a[0] + t * (b[0] - a[0]), 0]; }],
    [p => p[1] <= h, (a, b) => { const t = (h - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), h]; }],
  ];
  let out = poly;
  for (const [inside, cut] of edges) {
    const src = out; out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[(i + src.length - 1) % src.length], b = src[i];
      if (inside(b)) { if (!inside(a)) { out.push(cut(a, b)); } out.push(b); } else if (inside(a)) { out.push(cut(a, b)); }
    }
    if (!out.length) { break; }
  }
  return out;
}

/**
 * Without a plant layout: a dual camera's two images of one capture share the gimbal and look the same way, so a point
 * keeps its angle from the optical axis (functions/src/outline-map.ts does the same for reports). Each image's
 * half-diagonal field of view (its tangent): its 35 mm focal length (× any digital zoom), else its camera's field of
 * view in the equipment register (sensors' fov: "40.6 (horizontal)", "82.9 (diagonal)"); NaN when nothing says.
 */
export function halfDiagonalTan(img: any, w: number, h: number, sensors: any[] = []): number {
  const num = (v: any) => { const n = parseFloat(String(v ?? '')); return isFinite(n) ? n : NaN; };
  const m = img?.metaData || {};
  const f35 = num(m.FocalLengthIn35mmFormat ?? m.FocalLengthIn35mmFilm) * Math.max(1, num(m.DigitalZoomRatio) || 1);
  if (f35 > 0) { return 21.633 / f35; }
  const cam = img?.camera || null;
  const sensor = (sensors || []).find((s: any) => s?.kind === cam) || (cam === 'wide' ? (sensors || []).find((s: any) => s?.kind === 'visual') : null);
  const spec = String(sensor?.fov || '');
  if (/[–-]\s*\d/.test(spec.replace(/^-/, ''))) { return NaN; }
  const deg = num(spec);
  if (!(deg > 0 && deg < 180) || !w || !h) { return NaN; }
  const t = Math.tan(deg / 2 * Math.PI / 180), diag = Math.hypot(w, h);
  return /horizontal/i.test(spec) ? t * diag / w : /vertical/i.test(spec) ? t * diag / h : t;
}

/** Points (x, y, …) on one image (w × h) → the other's (tw × th) about their centres, by their fields of view; null
 *  when either field of view isn't known. */
export function centreMap(points: number[], from: { img: any, w: number, h: number, sensors?: any[] },
                          to: { img: any, w: number, h: number, sensors?: any[] }): number[] | null {
  const tf = halfDiagonalTan(from.img, from.w, from.h, from.sensors), tt = halfDiagonalTan(to.img, to.w, to.h, to.sensors);
  if (!(tf > 0 && tt > 0) || !from.w || !to.w) { return null; }
  const k = (Math.hypot(to.w, to.h) / Math.hypot(from.w, from.h)) * (tf / tt);
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    out.push(Math.round((to.w / 2 + (points[i] - from.w / 2) * k) * 10) / 10, Math.round((to.h / 2 + (points[i + 1] - from.h / 2) * k) * 10) / 10);
  }
  return out;
}
