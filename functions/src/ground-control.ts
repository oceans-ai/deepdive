/**
 * Ground control for a 3D model built here (step C4c): points measured on the ground (a GNSS survey) and marked on the
 * photos, so the model sits where it really is (centimetres, not the drone's few metres of GPS) and its scale is
 * checked. Read before the build is queued, so a file that can't be used is refused with the reason.
 *
 * Accepted:
 *   ODM's gcp_list.txt   the first line the coordinate system (EPSG:32631, WGS84 UTM 31N, +proj=…), then per mark
 *                        "x y z px py image [name]" (WebODM's GCP Interface writes it); for EPSG:4326 x is the
 *                        longitude, y the latitude
 *   a table (CSV)        a header naming its columns: name; x/easting/lon/longitude; y/northing/lat/latitude;
 *                        z/elevation/height/alt; image/photo/file; px/pixel_x/image_x/u; py/pixel_y/image_y/v
 *                        (comma, semicolon or tab); the coordinate system given with it (EPSG code), or WGS 84 when
 *                        the columns are longitude and latitude
 * Pixel positions are from the photo's top-left corner, in the photo as taken.
 *
 * Marks are matched to the data set's photos by file name (any folder or case, else without its extension); marks on
 * other photos are left out and counted. ODM needs at least 3 points, each marked on at least 2 photos (3 or more is
 * better), so fewer is refused and points on one photo only are said.
 */

export interface GcpMark { x: number, y: number, z: number, px: number, py: number, image: string, name: string }
export interface GroundControl {
  crs: string;
  format: 'odm' | 'csv';
  marks: GcpMark[];
  /** In the build's photo names; summary for the model. */
  summary: { points: number, marks: number, photos: number, leftOut: number, onePhotoOnly: string[] };
}

export class GroundControlError extends Error { }

const MAX_MARKS = 20000;
const num = (v: string) => { const n = Number(String(v).trim().replace(/^"|"$/g, '')); return Number.isFinite(n) ? n : NaN; };

/** A coordinate system line as ODM takes it (EPSG:x, WGS84 UTM 31N, a proj string). */
export function crsLine(s: string): string | null {
  const t = String(s || '').trim();
  if (/^EPSG:\d{4,6}$/i.test(t)) { return t.toUpperCase(); }
  if (/^\d{4,6}$/.test(t)) { return `EPSG:${t}`; }
  const utm = /^WGS ?84 UTM (\d{1,2}) ?([NS])$/i.exec(t);
  if (utm && +utm[1] >= 1 && +utm[1] <= 60) { return `WGS84 UTM ${+utm[1]}${utm[2].toUpperCase()}`; }
  if (/^\+proj=\S+( \+\S+)*$/.test(t) && t.length < 400) { return t; }
  return null;
}

const COLUMNS: Record<string, string[]> = {
  name: ['name', 'label', 'id', 'gcp', 'point', 'gcp_name'],
  x: ['x', 'easting', 'east', 'e', 'lon', 'long', 'longitude', 'geo_x'],
  y: ['y', 'northing', 'north', 'n', 'lat', 'latitude', 'geo_y'],
  z: ['z', 'elevation', 'height', 'alt', 'altitude', 'h', 'geo_z'],
  image: ['image', 'photo', 'file', 'filename', 'image_name', 'picture'],
  px: ['px', 'pixel_x', 'image_x', 'im_x', 'u', 'col', 'column'],
  py: ['py', 'pixel_y', 'image_y', 'im_y', 'v', 'row'],
};

function parseOdm(lines: string[]): { crs: string, marks: GcpMark[] } {
  const crs = crsLine(lines[0]);
  if (!crs) { throw new GroundControlError(`The first line of a gcp_list.txt is its coordinate system (e.g. EPSG:32631 or WGS84 UTM 31N), not "${lines[0].slice(0, 60)}"`); }
  const marks: GcpMark[] = [];
  lines.slice(1).forEach((line, i) => {
    const p = line.trim().split(/\s+/);
    if (p.length < 6) { throw new GroundControlError(`Line ${i + 2}: a mark is "x y z px py image [name]"`); }
    const [x, y, z, px, py] = p.slice(0, 5).map(num);
    if ([x, y, z, px, py].some(v => !Number.isFinite(v))) { throw new GroundControlError(`Line ${i + 2}: x, y, z, px and py must be numbers`); }
    marks.push({ x, y, z, px, py, image: p[5], name: p[6] || '' });
  });
  return { crs, marks };
}

function parseCsv(lines: string[], crsGiven: string | null): { crs: string, marks: GcpMark[] } {
  const sep = [',', ';', '\t'].map(s => ({ s, n: lines[0].split(s).length })).sort((a, b) => b.n - a.n)[0].s;
  const head = lines[0].split(sep).map(h => h.trim().replace(/^"|"$/g, '').toLowerCase().replace(/[\s-]+/g, '_'));
  const col: Record<string, number> = {};
  for (const [k, names] of Object.entries(COLUMNS)) {
    const i = head.findIndex(h => names.includes(h));
    if (i >= 0) { col[k] = i; }
  }
  const missing = ['x', 'y', 'z', 'image', 'px', 'py'].filter(k => col[k] === undefined);
  if (missing.length) { throw new GroundControlError(`The table has no column for ${missing.join(', ')} (its header: ${head.join(', ').slice(0, 120)})`); }
  const geographic = ['lon', 'long', 'longitude'].includes(head[col.x]);
  const crs = crsLine(crsGiven || '') || (geographic ? 'EPSG:4326' : null);
  if (!crs) { throw new GroundControlError('Say which coordinate system the table is in (an EPSG code, e.g. 32631)'); }
  const marks: GcpMark[] = [];
  lines.slice(1).forEach((line, i) => {
    const p = line.split(sep).map(v => v.trim().replace(/^"|"$/g, ''));
    const v = { x: num(p[col.x]), y: num(p[col.y]), z: num(p[col.z]), px: num(p[col.px]), py: num(p[col.py]) };
    if (Object.values(v).some(n => !Number.isFinite(n))) { throw new GroundControlError(`Row ${i + 2}: x, y, z and the pixel position must be numbers`); }
    if (!p[col.image]) { throw new GroundControlError(`Row ${i + 2}: which photo`); }
    marks.push({ ...v, image: p[col.image], name: col.name !== undefined ? p[col.name] : '' });
  });
  return { crs, marks };
}

const base = (n: string) => String(n).replace(/\\/g, '/').split('/').pop()!.toLowerCase();
const stem = (n: string) => base(n).replace(/\.[^.]+$/, '');

/** The file read, its marks matched to the build's photos ({name in the build, original name}) and checked. */
export function readGroundControl(text: string, fileName: string, crsGiven: string | null, photos: { name: string, original: string }[]): GroundControl {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  if (lines.length < 2) { throw new GroundControlError('The ground control file is empty'); }
  if (lines.length > MAX_MARKS + 1) { throw new GroundControlError(`At most ${MAX_MARKS} marks`); }
  // a gcp_list.txt that starts with a mark (no coordinate system line) is said so, not read as a table without a header
  const first = lines[0].split(/\s+/);
  if (first.length >= 6 && first.slice(0, 5).every(v => Number.isFinite(num(v)))) {
    throw new GroundControlError('The first line of a gcp_list.txt is its coordinate system (e.g. EPSG:32631 or WGS84 UTM 31N); this file starts with a mark');
  }
  const csv = /\.(csv|tsv)$/i.test(fileName) || /[,;\t]/.test(lines[0]) && !crsLine(lines[0]);
  const { crs, marks } = csv ? parseCsv(lines, crsGiven) : parseOdm(lines);
  if (marks.some(m => m.px < 0 || m.py < 0)) { throw new GroundControlError('Pixel positions are from the photo\'s top-left corner: none is negative'); }
  if (/^EPSG:4326$/.test(crs) && marks.some(m => Math.abs(m.x) > 180 || Math.abs(m.y) > 90)) {
    throw new GroundControlError('In WGS 84 (EPSG:4326) x is the longitude and y the latitude, in degrees');
  }
  // the build's photos by file name, else by name without extension (each name of one photo only)
  const byBase = new Map<string, string[]>(), byStem = new Map<string, string[]>();
  for (const p of photos) {
    byBase.set(base(p.original), [...(byBase.get(base(p.original)) || []), p.name]);
    byStem.set(stem(p.original), [...(byStem.get(stem(p.original)) || []), p.name]);
  }
  const kept: GcpMark[] = [];
  let leftOut = 0;
  for (const m of marks) {
    const c = byBase.get(base(m.image)) || byStem.get(stem(m.image)) || [];
    if (c.length === 1) { kept.push({ ...m, image: c[0] }); } else { leftOut++; }
  }
  // points: by name, else by their coordinates
  const key = (m: GcpMark) => m.name || `${m.x.toFixed(3)} ${m.y.toFixed(3)} ${m.z.toFixed(3)}`;
  const photosOfPoint = new Map<string, Set<string>>();
  kept.forEach(m => photosOfPoint.set(key(m), (photosOfPoint.get(key(m)) || new Set()).add(m.image)));
  const usable = Array.from(photosOfPoint.entries()).filter(([, s]) => s.size >= 2);
  if (!kept.length) { throw new GroundControlError(`None of the ${marks.length} marks is on a photo of this data set (are the photo names as uploaded?)`); }
  if (usable.length < 3) {
    throw new GroundControlError(`At least 3 ground control points marked on 2 or more photos each are needed (this file has ${usable.length} such point${usable.length === 1 ? '' : 's'}${leftOut ? `; ${leftOut} marks are on photos not in the data set` : ''})`);
  }
  return {
    crs, format: csv ? 'csv' : 'odm', marks: kept,
    summary: { points: photosOfPoint.size, marks: kept.length, photos: new Set(kept.map(m => m.image)).size, leftOut,
               onePhotoOnly: Array.from(photosOfPoint.entries()).filter(([, s]) => s.size < 2).map(([k]) => k).slice(0, 20) },
  };
}

/** ODM's gcp_list.txt for the build (tab separated, the build's photo names). */
export function gcpListText(g: GroundControl): string {
  return [g.crs, ...g.marks.map(m => [m.x, m.y, m.z, m.px, m.py, m.image, m.name || ''].join('\t').trimEnd())].join('\n') + '\n';
}
