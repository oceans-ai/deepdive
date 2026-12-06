/**
 * Cameras and captures of uploaded images, and which data sets hold thermal images.
 *
 * A dual-camera drone names a capture's images alike, with the camera at the end (DJI_20231031105412_0001_T.JPG
 * thermal, _W wide, _Z zoom, _V visible, _R older radiometric cameras; senseFly's Duet T names its thermal image _THM, its visual twin plainly), so the name without the camera is the capture
 * a thermal image shares with its visual twin (frontend/src/app/review/cameras.ts sorts uploads by the same names).
 * An inspection can hold thermal and visual data sets: a data set's kind (dataType), not the inspection's type,
 * decides whether temperatures are read and what is scanned. Data sets without a kind follow the inspection, as before.
 * Each data set records the cameras (with drone and serials, when the images say) that took its images: `cameras`.
 */

const SUFFIX: Record<string, string> = { T: 'thermal', R: 'thermal', W: 'wide', V: 'wide', Z: 'zoom', THM: 'thermal' };
const NAMED = /^(.*)_([TRWVZ]|THM)\.(jpe?g|tiff?)$/i;

/** An image's camera and capture from its file name, or nothing for a name without a camera. */
export function captureOf(fileName: string): { camera: string, capture: string } | null {
  const m = NAMED.exec(fileName || '');
  return m ? { camera: SUFFIX[m[2].toUpperCase()], capture: m[1].toUpperCase() } : null;
}

/**
 * Whether two captures are one: the same name, or (DJI_{yyyyMMddHHmmss}_{nnnn}) the same capture number with times at
 * most TWIN_SECONDS apart (a capture's thermal and wide images can be named a second apart: frontend/src/app/review/cameras.ts).
 */
const TWIN_SECONDS = 3;
const DJI_CAPTURE = /^(.*?)(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_(\d+)$/;
/** A zoom camera's image (_Z): a close look at one spot, not placed on a layout or scanned with the survey's images. */
export function isZoomImage(im: { camera?: string, fileName?: string }): boolean {
  return im?.camera === 'zoom' || captureOf(im?.fileName || '')?.camera === 'zoom';
}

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

/** Whether a data set holds thermal images: by its kind, else as its inspection is. */
export function thermalSet(dataSet: any, project: any): boolean {
  return dataSet?.dataType ? dataSet.dataType === 'thermal' : project?.projectType === 'thermal';
}

/** The camera (and drone) an image's metadata names, for the data set's record of what took its images (and, with
 *  the equipment register, matching them to registered equipment). null when the image doesn't say. */
export function deviceOf(meta: any): { make: string, model: string, serial: string | null, drone: string | null, droneSerial: string | null } | null {
  const make = String(meta?.Make || '').trim(), model = String(meta?.Model || meta?.CameraModel || '').trim();
  if (!make && !model) { return null; }
  const drone = String(meta?.DroneModel || '').trim(), droneSerial = String(meta?.DroneSerialNumber || '').trim();
  const serial = String(meta?.CameraSerialNumber || (meta?.SerialNumber !== droneSerial ? meta?.SerialNumber : '') || '').trim();
  return { make, model, serial: serial || null, drone: drone || null, droneSerial: droneSerial || null };
}

/** The same, among an organisation's equipment records. */
export function equipmentAmong(d: { model: string, serial: string | null, drone: string | null, droneSerial: string | null }, all: any[]): any[] {
  const items = all.filter(e => !e.retired);
  const up = (v: any) => String(v || '').trim().toUpperCase();
  const find = (kind: string, serial: string | null, model: string | null) => {
    const bySerial = serial ? items.find(e => up(e.serial) === up(serial)) : null;
    if (bySerial) { return { e: bySerial, linkedBy: 'serial' }; }
    const byModel = model ? items.filter(e => e.kind === kind && (e.modelCodes || []).map(up).includes(up(model))) : [];
    return byModel.length === 1 ? { e: byModel[0], linkedBy: 'model' } : null;
  };
  const found = [find('camera', d.serial, d.model), find('drone', d.droneSerial, d.drone)].filter(Boolean) as { e: any, linkedBy: string }[];
  return found.filter((f, i) => found.findIndex(g => g.e.id === f.e.id) === i).map(({ e, linkedBy }) => JSON.parse(JSON.stringify({
    id: e.id, kind: e.kind, name: e.name || `${e.make} ${e.model}`.trim() + (e.serial ? ` (${e.serial})` : ''), make: e.make, model: e.model,
    serial: e.serial || null, owner: e.owner || null, specs: e.specs || {}, sensors: e.sensors || [], calibration: e.calibration || null, linkedBy })));
}

/**
 * The kinds of picture a report can ask for (reports/template.ts finding-image `picture` and `first`): a finding's
 * image and the other cameras' images of the same capture, each of a kind. Kinds are slugs, so pictures of kinds not
 * listed here (a new camera, data-stream stills) are asked for the same way; the list is what the template editor offers.
 */
export const PICTURE_KINDS: { key: string, label: string }[] = [
  { key: 'thermal', label: 'Thermal' }, { key: 'visual', label: 'Visual' }, { key: 'zoom', label: 'Zoom' },
  { key: 'uv', label: 'UV' }, { key: 'el', label: 'Electroluminescence' },
];
export const PICTURE_KIND = /^[a-z][a-z0-9-]{0,30}$/;
/** A picture's kind from its camera (cameras' names: captureOf) or its data set's kind; null when neither says. */
export function pictureKind(camera?: string | null, dataType?: string | null): string | null {
  const c = String(camera || '').toLowerCase();
  if (c === 'thermal' || c === 'radiometric') { return 'thermal'; }
  if (c === 'wide' || c === 'visible' || c === 'visual' || c === 'rgb') { return 'visual'; }
  if (c && PICTURE_KIND.test(c)) { return c; }
  const d = String(dataType || '').toLowerCase();
  if (d === 'thermal') { return 'thermal'; }
  if (d === 'visual' || d === 'rgb') { return 'visual'; }
  return d && PICTURE_KIND.test(d) ? d : null;
}
/** A kind's name in reports: the listed one, else the slug in words. */
export function pictureKindLabel(kind?: string | null): string {
  if (!kind) { return 'Image'; }
  const k = PICTURE_KINDS.find(x => x.key === kind);
  return k ? k.label : kind.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase());
}
