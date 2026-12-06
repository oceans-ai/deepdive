/**
 * A finding's outline on another picture of the same spot (the reports plan: side-by-side pictures, 2026-11-12): the
 * other camera's image of the same capture (a dual camera's thermal and visual, its zoom), drawn in that picture's
 * own pixels. Two ways, the first that works:
 *
 *   ground   both images placed on the plant layout (images.layout: services/thermal/utils/layout_place.py, the same
 *            pose Review's coverage.ts uses): image pixels → drawing metres → the other image's pixels
 *   centre   the two cameras share the gimbal and look the same way: a point keeps its angle from the optical axis.
 *            Each image's half-diagonal field of view (its tangent) comes from its 35 mm focal length
 *            (EXIF FocalLengthIn35mmFormat, × any digital zoom), else from the camera's field of view in the
 *            equipment register (sensors' fov: "40.6 (horizontal)", "82.9 (diagonal)")
 *
 * Approximate either way (the lenses sit centimetres apart; lens distortion is left out): reports draw it dashed.
 */
export interface Shape { shape: string, points: number[], dashed?: boolean }
interface Pose { x: number; y: number; heading: number; gsd: number; w: number; h: number; }

const num = (v: any) => { const n = parseFloat(String(v ?? '')); return Number.isFinite(n) ? n : NaN; };

/** A placement usable for mapping (placed, not left unplaced): the same rule as Review's. */
export function poseOf(layout: any): Pose | null {
  if (!layout || layout.method === 'none') { return null; }
  const p = ['x', 'y', 'heading', 'gsd', 'w', 'h'].map(k => Number(layout[k]));
  return p.every(v => isFinite(v)) && p[3] > 0 && p[4] > 0 ? { x: p[0], y: p[1], heading: p[2], gsd: p[3], w: p[4], h: p[5] } : null;
}
function groundOf(p: Pose, u: number, v: number): [number, number] {
  const th = p.heading * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
  const du = (u - p.w / 2) * p.gsd, dv = (v - p.h / 2) * p.gsd;
  return [p.x + c * du - s * dv, p.y - s * du - c * dv];
}
function pixelOf(p: Pose, x: number, y: number): [number, number] {
  const th = p.heading * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
  const dx = x - p.x, dy = y - p.y;
  return [p.w / 2 + (dx * c - dy * s) / p.gsd, p.h / 2 - (dx * s + dy * c) / p.gsd];
}

/** The tangent of an image's half-diagonal field of view, or NaN when nothing says it. */
export function halfDiagonalTan(img: any, w: number, h: number, sensors: any[] = []): number {
  const m = img?.metaData || {};
  const f35 = num(m.FocalLengthIn35mmFormat ?? m.FocalLengthIn35mmFilm) * Math.max(1, num(m.DigitalZoomRatio) || 1);
  if (f35 > 0) { return 21.633 / f35; }                       // half the 35 mm frame's diagonal (43.27 mm)
  const cam = img?.camera || null;
  const sensor = (sensors || []).find((s: any) => s?.kind === cam) || (cam === 'wide' ? (sensors || []).find((s: any) => s?.kind === 'visual') : null);
  const spec = String(sensor?.fov || '');
  if (/[–-]\s*\d/.test(spec.replace(/^-/, ''))) { return NaN; }   // a zoom range: which one isn't known
  const deg = num(spec);
  if (!(deg > 0 && deg < 180) || !w || !h) { return NaN; }
  const t = Math.tan(deg / 2 * Math.PI / 180), diag = Math.hypot(w, h);
  if (/horizontal/i.test(spec)) { return t * diag / w; }
  if (/vertical/i.test(spec)) { return t * diag / h; }
  return t;                                                     // diagonal, or unsaid: the usual way it's given
}

/**
 * The outlines of a finding on `from` (its pixels at width fromW) mapped onto `to` (at toW × toH), dashed; [] when
 * neither way works or nothing lands on the other picture.
 */
export function mapOutlines(shapes: { shape: string, points: number[] }[],
                            from: { img: any, w: number, h: number, sensors?: any[] }, to: { img: any, w: number, h: number, sensors?: any[] }): Shape[] {
  if (!shapes.length || !from.w || !to.w) { return []; }
  let map: ((u: number, v: number) => [number, number]) | null = null;
  const pf = poseOf(from.img?.layout), pt = poseOf(to.img?.layout);
  if (pf && pt && from.img?.layout?.layoutId && from.img.layout.layoutId === to.img?.layout?.layoutId) {
    const kf = pf.w / from.w, kt = to.w / pt.w;
    map = (u, v) => { const [x, y] = groundOf(pf, u * kf, v * kf); const [a, b] = pixelOf(pt, x, y); return [a * kt, b * kt]; };
  } else {
    const tf = halfDiagonalTan(from.img, from.w, from.h, from.sensors), tt = halfDiagonalTan(to.img, to.w, to.h, to.sensors);
    if (tf > 0 && tt > 0) {
      const k = (Math.hypot(to.w, to.h) / Math.hypot(from.w, from.h)) * (tf / tt);
      map = (u, v) => [to.w / 2 + (u - from.w / 2) * k, to.h / 2 + (v - from.h / 2) * k];
    }
  }
  if (!map) { return []; }
  const out: Shape[] = [];
  for (const s of shapes) {
    const pts: number[] = [];
    for (let i = 0; i + 1 < s.points.length; i += 2) {
      const [a, b] = map(s.points[i], s.points[i + 1]);
      pts.push(Math.round(a * 10) / 10, Math.round(b * 10) / 10);
    }
    // kept when some of it lands on the picture
    let on = false;
    for (let i = 0; i + 1 < pts.length; i += 2) { if (pts[i] >= 0 && pts[i] <= to.w && pts[i + 1] >= 0 && pts[i + 1] <= to.h) { on = true; break; } }
    if (on) { out.push({ shape: s.shape, points: pts, dashed: true }); }
  }
  return out;
}
