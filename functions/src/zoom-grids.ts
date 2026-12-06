/**
 * Zoom grids (step D3): a drone's wide shot and the zoom shots taken from the same hover just after it (DJI's
 * high-resolution grid: one wide shot, then rows × columns of zoom shots of what was boxed on it; any wide shot
 * followed by zoom shots from where it was taken counts), and where each zoom shot lies on the wide shot.
 *
 * Which images: by what each records (exiftool's XMP ImageSource WideCamera / ZoomCamera), else by name (_W wide;
 * _Z, _SUPR zoom). In time order, a wide shot starts a grid; zoom shots after it join while each is at most
 * GAP_S after the one before and taken within NEAR_M of the wide shot. Two zoom shots at least.
 *
 * Where a zoom shot lies: the two cameras share the gimbal and the drone hovers, so a ray keeps its direction: each
 * corner of the zoom shot is turned into a direction from its gimbal angles (yaw, pitch, roll) and its field of view
 * (35 mm focal length × digital zoom) and seen by the wide shot's camera. Approximate (the lenses sit centimetres
 * apart; distortion and the gimbal's reading left out): a few of the wide shot's pixels.
 */
const GAP_S = 90, NEAR_M = 6;
const rad = Math.PI / 180;
const num = (v: any) => { const n = parseFloat(String(v ?? '')); return Number.isFinite(n) ? n : NaN; };

export type Role = 'wide' | 'zoom' | null;
export function roleOf(img: any): Role {
  const src = String(img?.metaData?.ImageSource || '');
  if (/zoom/i.test(src)) { return 'zoom'; }
  if (/wide/i.test(src)) { return 'wide'; }
  const name = String(img?.fileName || '');
  if (img?.camera === 'zoom' || /_(Z|SUPR)\.(jpe?g)$/i.test(name)) { return 'zoom'; }
  if (img?.camera === 'wide' || /_W\.(jpe?g)$/i.test(name)) { return 'wide'; }
  return null;
}

/** When it was taken (seconds), from its metadata, else its DJI name. */
export function takenAt(img: any): number {
  const m = /(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(String(img?.metaData?.DateTimeOriginal || ''));
  if (m) { return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000; }
  const n = /_(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_/.exec(String(img?.fileName || ''));
  return n ? Date.UTC(+n[1], +n[2] - 1, +n[3], +n[4], +n[5], +n[6]) / 1000 : NaN;
}

function gpsOf(img: any): [number, number] | null {
  // decimal: DJI's XMP GpsLatitude, or the one prepare.ts works out from the EXIF's degrees, minutes and seconds
  const m = img?.metaData || {};
  const la = num(m.GpsLatitude), lo = num(m.GpsLongitude);
  return Number.isFinite(la) && Number.isFinite(lo) ? [la, lo] : null;
}
function metres(a: [number, number], b: [number, number]): number {
  const dy = (a[0] - b[0]) * 111320, dx = (a[1] - b[1]) * 111320 * Math.cos(a[0] * rad);
  return Math.hypot(dx, dy);
}

interface Cam { r: number[][], f: number, w: number, h: number }
/** A camera's axes [right, down, forward] in east-north-up, and its focal length in its own (medium) pixels. */
export function cameraOf(img: any, w: number, h: number): Cam | null {
  const m = img?.metaData || {};
  const yaw = num(m.GimbalYawDegree), pitch = num(m.GimbalPitchDegree), roll = num(m.GimbalRollDegree) || 0;
  const f35 = num(m.FocalLengthIn35mmFormat ?? m.FocalLengthIn35mmFilm) * Math.max(1, num(m.DigitalZoomRatio) || 1);
  if (![yaw, pitch, f35].every(Number.isFinite) || !(f35 > 0) || !w || !h) { return null; }
  const y = yaw * rad, p = pitch * rad, q = roll * rad;
  const fwd = [Math.sin(y) * Math.cos(p), Math.cos(y) * Math.cos(p), Math.sin(p)];
  const right0 = [Math.cos(y), -Math.sin(y), 0];
  const down0 = [Math.sin(y) * Math.sin(p), Math.cos(y) * Math.sin(p), -Math.cos(p)];
  // roll: clockwise as the camera sees it
  const right = right0.map((v, i) => Math.cos(q) * v - Math.sin(q) * down0[i]);
  const down = down0.map((v, i) => Math.sin(q) * right0[i] + Math.cos(q) * v);
  const f = Math.hypot(w, h) / 2 / (21.633 / f35);
  return { r: [right, down, fwd], f, w, h };
}

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** A pixel of `from` seen by `to` (pixels of `to`), or null behind it. */
export function across(from: Cam, to: Cam, u: number, v: number): [number, number] | null {
  const x = u - from.w / 2, y = v - from.h / 2;
  const d = [0, 1, 2].map(i => x * from.r[0][i] + y * from.r[1][i] + from.f * from.r[2][i]);
  const z = dot(d, to.r[2]);
  if (z <= 0) { return null; }
  return [to.w / 2 + to.f * dot(d, to.r[0]) / z, to.h / 2 + to.f * dot(d, to.r[1]) / z];
}

export interface GridImage { id: string, img: any, w: number, h: number }
export interface Grid { wide: GridImage, zooms: (GridImage & { quad: number[] | null })[] }

const sizeOf = (img: any) => ({ w: Number(img?.mediumFileSize?.width) || 0, h: Number(img?.mediumFileSize?.height) || 0 });

/** A data set's grids (its images, any order). */
export function gridsOf(images: any[]): Grid[] {
  const seq = images.filter(i => !i.deleted && roleOf(i) && Number.isFinite(takenAt(i)))
    .sort((a, b) => takenAt(a) - takenAt(b) || String(a.fileName).localeCompare(String(b.fileName)));
  const out: Grid[] = [];
  let cur: { wide: any, zooms: any[], last: number } | null = null;
  const close = () => { if (cur && cur.zooms.length >= 2) { out.push(build(cur.wide, cur.zooms)); } cur = null; };
  for (const im of seq) {
    const role = roleOf(im), t = takenAt(im);
    if (role === 'wide') { close(); cur = { wide: im, zooms: [], last: t }; continue; }
    if (!cur) { continue; }
    const g0 = gpsOf(cur.wide), g1 = gpsOf(im);
    if (t - cur.last > GAP_S || (g0 && g1 && metres(g0, g1) > NEAR_M)) { close(); continue; }
    cur.zooms.push(im); cur.last = t;
  }
  close();
  return out;
}

function build(wide: any, zooms: any[]): Grid {
  const ws = sizeOf(wide), wc = cameraOf(wide, ws.w, ws.h);
  return {
    wide: { id: wide.id, img: wide, ...ws },
    zooms: zooms.map(z => {
      const zs = sizeOf(z), zc = cameraOf(z, zs.w, zs.h);
      let quad: number[] | null = null;
      if (wc && zc) {
        const c = [[0, 0], [zs.w, 0], [zs.w, zs.h], [0, zs.h]].map(([u, v]) => across(zc, wc, u, v));
        if (c.every(Boolean)) { quad = ([] as number[]).concat(...c.map(p => [p![0] / ws.w, p![1] / ws.h])).map(v => Math.round(v * 10000) / 10000); }
      }
      return { id: z.id, img: z, ...zs, quad };
    }),
  };
}

/** A point of a zoom shot (its medium pixels) on the wide shot (0–1 of its width and height), or null. */
export function onWide(grid: Grid, zoomId: string, u: number, v: number): [number, number] | null {
  const z = grid.zooms.find(x => x.id === zoomId);
  const wc = cameraOf(grid.wide.img, grid.wide.w, grid.wide.h), zc = z ? cameraOf(z.img, z.w, z.h) : null;
  if (!z || !wc || !zc) { return null; }
  const p = across(zc, wc, u, v);
  return p ? [p[0] / grid.wide.w, p[1] / grid.wide.h] : null;
}
