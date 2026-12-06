/**
 * Which camera took an uploaded image, so a flight folder dropped whole is sorted into data sets by camera.
 *
 * DJI dual-camera drones name every capture's images alike, with the camera at the end: DJI_20231031105412_0001_T.JPG
 * (thermal), _W (wide), _Z (zoom), _V (visible); older radiometric cameras use _R; senseFly's Duet T names its thermal image _THM. Images named otherwise are told by
 * their size: thermal sensors are small (640×512 and the like). The name without the camera is the capture: a thermal
 * image and its wide twin share it (functions/src/cameras.ts reads the same from the stored file name).
 */
export type Camera = 'thermal' | 'wide' | 'zoom' | 'visual';

const SUFFIX: Record<string, Camera> = { T: 'thermal', R: 'thermal', W: 'wide', V: 'wide', Z: 'zoom', THM: 'thermal' };
const NAMED = /^(.*)_([TRWVZ]|THM)\.(jpe?g|tiff?)$/i;
const THERMAL_SIZES = ['640x512', '1280x1024', '640x480', '336x256', '320x256', '384x288', '160x120'];

/** The camera a file name gives (null: not a camera-suffixed name). */
export function cameraOfName(name: string): Camera | null {
  const m = NAMED.exec(name || '');
  return m ? SUFFIX[m[2].toUpperCase()] : null;
}

/** The capture a file belongs to (its name without the camera and extension), null when the name has no camera. */
export function captureOf(name: string): string | null {
  const m = NAMED.exec(name || '');
  return m ? m[1].toUpperCase() : null;
}

/**
 * Whether two captures (names without the camera) are one: the same name, or (DJI_{yyyyMMddHHmmss}_{nnnn}) the same
 * capture number with times at most TWIN_SECONDS apart: a capture's thermal and wide images can be named a second
 * apart when the shot falls on a second's turn (DJI_20230713151249_0324_T and DJI_20230713151250_0324_W).
 */
export const TWIN_SECONDS = 3;
const DJI_CAPTURE = /^(.*?)(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_(\d+)$/;
export function captureParts(capture: string): { seq: string, at: number } | null {
  const m = DJI_CAPTURE.exec(capture || '');
  return m ? { seq: `${m[1]}${m[8]}`, at: Date.UTC(+m[2], +m[3] - 1, +m[4], +m[5], +m[6], +m[7]) / 1000 } : null;
}
export function sameCapture(a: string, b: string): boolean {
  if (!a || !b) { return false; }
  if (a === b) { return true; }
  const pa = captureParts(a), pb = captureParts(b);
  return !!pa && !!pb && pa.seq === pb.seq && Math.abs(pa.at - pb.at) <= TWIN_SECONDS;
}

/** A JPEG's width and height, from its frame header (the segments before it are skipped, not read). */
export async function jpegSize(file: Blob): Promise<{ width: number, height: number } | null> {
  const bytes = async (at: number, n: number) => new Uint8Array(await new Response(file.slice(at, at + n)).arrayBuffer());
  const head = await bytes(0, 2);
  if (head[0] !== 0xff || head[1] !== 0xd8) { return null; }
  let at = 2;
  for (let k = 0; k < 200 && at < file.size; k++) {
    const s = await bytes(at, 9);
    if (s.length < 4 || s[0] !== 0xff) { return null; }
    const marker = s[1], len = (s[2] << 8) | s[3];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {      // a frame header
      return { height: (s[5] << 8) | s[6], width: (s[7] << 8) | s[8] };
    }
    at += 2 + len;
  }
  return null;
}

/** The camera of a file: by its name, else by its size (a camera of a single drone image: visual), null for videos. */
export async function cameraOf(file: File): Promise<Camera | null> {
  if (!/^image\//.test(file.type || '')) { return null; }
  const named = cameraOfName(file.name);
  if (named) { return named; }
  const size = await jpegSize(file).catch(() => null);
  return size && THERMAL_SIZES.includes(`${size.width}x${size.height}`) ? 'thermal' : 'visual';
}

export interface SortedUpload { thermal: File[]; visual: File[]; zoom: File[]; videos: File[]; }

/** An upload's files by camera: thermal, visual (wide and single-camera images), zoom, and videos. */
export async function sortByCamera(files: File[]): Promise<SortedUpload> {
  const out: SortedUpload = { thermal: [], visual: [], zoom: [], videos: [] };
  for (const f of files) {
    const c = await cameraOf(f);
    (c === null ? out.videos : c === 'thermal' ? out.thermal : c === 'zoom' ? out.zoom : out.visual).push(f);
  }
  return out;
}

/** DJI cameras' model codes as people know them. */
const KNOWN: Record<string, string> = {
  ZH20T: 'Zenmuse H20T', ZH20N: 'Zenmuse H20N', ZH20: 'Zenmuse H20', H30T: 'Zenmuse H30T', XT2: 'Zenmuse XT2', 'XT S': 'Zenmuse XT S',
  M3T: 'Mavic 3T', M3E: 'Mavic 3E', M30T: 'M30T', 'MAVIC2-ENTERPRISE-ADVANCED': 'Mavic 2 Enterprise Advanced',
};

/** A camera as the data set records it ({ make, model, ... }), as a name: "DJI Zenmuse H20T". */
export function cameraName(c: { make?: string, model?: string }): string {
  const model = KNOWN[String(c?.model || '').toUpperCase()] || c?.model || '';
  return [c?.make, model].filter(Boolean).join(' ');
}

/** How a capture's twin images are shown in Review: one of them, or both side by side (the list then shows thermal). */
export type CaptureView = 'thermal' | 'visual' | 'side';

/**
 * Each image's twin (the same capture by the other camera: a thermal image and its wide image), among Review's items:
 * in the same data set (older uploads held both) or in the data set it is paired with (sorted on upload). Zoom images
 * have no twin. A map both ways: id → the twin item.
 */
export function twinsOf(items: any[], dataSets: any[]): Map<string, any> {
  const paired = new Map<string, string>(dataSets.filter(d => d.pairedWith).map(d => [d.path, d.pairedWith] as [string, string]));
  const flight = (path: string) => paired.has(path) ? [path, paired.get(path)].sort().join('|') : path || '';
  // by flight and capture number (sameCapture: names can be a second apart), then each thermal image with its wide one
  const groups = new Map<string, { thermal: any[], wide: any[] }>();
  items.filter(e => !e.kind || e.kind === 'image').forEach(e => {
    const capture = captureOf(e.title), camera = cameraOfName(e.title);
    if (!capture || (camera !== 'thermal' && camera !== 'wide')) { return; }
    const key = `${flight(e.folderPath)}#${captureParts(capture)?.seq || capture}`;
    const g = groups.get(key) || { thermal: [], wide: [] };
    g[camera].push({ e, capture });
    groups.set(key, g);
  });
  const out = new Map<string, any>();
  groups.forEach(g => g.thermal.forEach(t => {
    const w = g.wide.find(x => !out.has(x.e.id) && sameCapture(t.capture, x.capture));
    if (w && !out.has(t.e.id)) { out.set(t.e.id, w.e); out.set(w.e.id, t.e); }
  }));
  return out;
}

/**
 * Each capture's zoom images (_Z: a close look at one spot) with its wide image, among Review's items: in the same data
 * set or the one it is paired with (sameCapture: names can be a second apart). wide: wide image id → its zoom items;
 * of: zoom image id → its wide item. A zoom image without a wide one of its capture is in neither.
 */
export function zoomsOf(items: any[], dataSets: any[]): { wide: Map<string, any[]>, of: Map<string, any> } {
  const paired = new Map<string, string>(dataSets.filter(d => d.pairedWith).map(d => [d.path, d.pairedWith] as [string, string]));
  const flight = (path: string) => paired.has(path) ? [path, paired.get(path)].sort().join('|') : path || '';
  const wides = new Map<string, { e: any, capture: string }[]>();
  const zooms: { e: any, capture: string, key: string }[] = [];
  items.filter(e => !e.kind || e.kind === 'image').forEach(e => {
    const capture = captureOf(e.title), camera = cameraOfName(e.title);
    if (!capture || (camera !== 'wide' && camera !== 'zoom')) { return; }
    const key = `${flight(e.folderPath)}#${captureParts(capture)?.seq || capture}`;
    if (camera === 'wide') { wides.set(key, [...(wides.get(key) || []), { e, capture }]); } else { zooms.push({ e, capture, key }); }
  });
  const wide = new Map<string, any[]>(), of = new Map<string, any>();
  zooms.forEach(z => {
    const w = (wides.get(z.key) || []).find(x => sameCapture(x.capture, z.capture));
    if (w) { wide.set(w.e.id, [...(wide.get(w.e.id) || []), z.e]); of.set(z.e.id, w.e); }
  });
  wide.forEach(list => list.sort((a, b) => String(a.title).localeCompare(String(b.title), undefined, { numeric: true })));
  return { wide, of };
}

/** Whether an item is a zoom camera's (by its name). */
export function isZoomImage(e: any): boolean { return cameraOfName(e?.title) === 'zoom'; }

/** Whether an item is the thermal one of its capture (by its name). */
export function isThermalImage(e: any): boolean { return cameraOfName(e?.title) === 'thermal'; }
