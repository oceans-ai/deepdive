/**
 * An image's scale without anyone measuring: millimetres per pixel of its medium copy, from
 *   plan    its placement on the plant layout (layout.gsd: the camera calibrated per flight against the modules, the
 *           panels' height above the ground included; services/thermal/utils/layout_place.py)
 *   camera  its height above the take-off point and its lens (as layout_place.image_pose): only for images taken
 *           straight down (gimbal within 10° of nadir), since a tilted image has no single scale
 * A scale people set by measuring a known length (evidence.scale) always comes first.
 *
 * evidence/{id}.autoScale  { mmPerPx, source: 'plan' | 'camera', errorPct }   (null: neither applies)
 */


export type ScaleSource = 'manual' | 'plan' | 'camera';
export interface ImageScale { mmPerPx: number; source: ScaleSource; errorPct: number | null; }

/** Rough errors of each source (shown with measurements; not survey grade). */
const ERROR_PCT = { snapped: 3, plan: 5, camera: 10 };

function num(v: any): number | null {
  if (typeof v === 'number') { return Number.isFinite(v) ? v : null; }
  const m = String(v ?? '').match(/[-+]?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** Ground size of a pixel (metres) of an image `width` × `height` from its metadata; null unless taken straight down. */
export function cameraGsd(meta: any, width: number, height: number): number | null {
  const m = meta || {};
  const pitch = num(m.GimbalPitchDegree), roll = num(m.GimbalRollDegree) || 0;
  if (pitch === null || pitch > -80 || Math.abs(roll) > 10) { return null; }
  const alt = num(m.RelativeAltitude) || 0;
  if (!(alt > 2) || !(width > 0)) { return null; }
  const f = num(m.FocalLength) || 0, f35 = num(m.FocalLengthIn35mmFormat) || 0, fov = num(m.FOV) || 0;
  if (f > 0 && f35 > 0 && height > 0) { return alt * (43.27 * f / f35 / Math.hypot(width, height)) / f; }
  if (fov > 0 && fov < 180) { return 2 * alt * Math.tan(fov * Math.PI / 360) / width; }
  return null;
}

/** The scale an image gets from the plan or its camera (medium-copy pixels), or null. */
export function autoScaleOf(image: any): ImageScale | null {
  const mediumW = Number(image?.mediumFileSize?.width) || 0;
  if (!image || !mediumW || image.parentImgId || image.videoId) { return null; }   // snapshots and frames: not their own camera view
  const l = image.layout;
  if (l && l.method && l.method !== 'none' && l.gsd > 0 && l.w > 0) {
    return { mmPerPx: round(l.gsd * 1000 * l.w / mediumW), source: 'plan', errorPct: l.method === 'snapped' ? ERROR_PCT.snapped : ERROR_PCT.plan };
  }
  const m = image.metaData || {};
  const w = Number(m.ExifImageWidth || m.ImageWidth) || 0, h = Number(m.ExifImageHeight || m.ImageHeight) || 0;
  const gsd = cameraGsd(m, w, h);
  return gsd ? { mmPerPx: round(gsd * 1000 * w / mediumW), source: 'camera', errorPct: ERROR_PCT.camera } : null;
}

/** The scale measurements use: the one people set, else the automatic one. */
export function scaleOfEvidence(evidence: any): ImageScale | null {
  if (evidence?.scale?.mmPerPx > 0) { return { mmPerPx: evidence.scale.mmPerPx, source: 'manual', errorPct: null }; }
  return evidence?.autoScale?.mmPerPx > 0 ? evidence.autoScale : null;
}

const round = (v: number) => Math.round(v * 100000) / 100000;

function pairs(points: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < (points || []).length; i += 2) { out.push([points[i], points[i + 1]]); }
  return out;
}

/** A finding's measurements (as frontend/src/app/review/geometry.ts measure), with the scale's source. */
export function measureGeometry(g: any, scale: ImageScale | null): any {
  if (!g) { return null; }
  let length = 0, area = 0;
  if (g.shape === 'circle' && g.circle) { length = 2 * Math.PI * g.circle.r; area = Math.PI * g.circle.r * g.circle.r; } else {
    const p = pairs(g.points);
    for (let i = 1; i < p.length; i++) { length += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); }
    if (g.shape !== 'line' && g.shape !== 'point' && p.length > 2) {
      length += Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]);
      for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; area += x1 * y2 - x2 * y1; }
      area = Math.abs(area) / 2;
    }
  }
  const lengthPx = Math.round(length * 10) / 10, areaPx = Math.round(area);
  const m: any = { lengthPx, areaPx };
  if (scale && scale.mmPerPx > 0) {
    Object.assign(m, { lengthMm: Math.round(lengthPx * scale.mmPerPx * 10) / 10, areaMm2: Math.round(areaPx * scale.mmPerPx * scale.mmPerPx),
                       scaleSource: scale.source, errorPct: scale.errorPct ?? null });
  }
  return m;
}

