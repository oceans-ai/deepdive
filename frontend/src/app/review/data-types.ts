/**
 * Kinds of data a data set holds, shown as headings in the review navigator. Add a kind here (and, if it needs its
 * own viewer or processing, there) and it appears everywhere data sets are listed or edited.
 */
export interface DataType { key: string; label: string; icon: string; colour: string; method: string | null; }   // method: models/methods.ts (null: any)

export const DATA_TYPES: DataType[] = [
  { key: 'rgb', label: 'RGB images', icon: 'photo_camera', colour: '#4456f9', method: 'visual' },
  { key: 'thermal', label: 'Thermal', icon: 'device_thermostat', colour: '#e0592a', method: 'thermal' },
  { key: 'video', label: 'Videos', icon: 'videocam', colour: '#0b8a7a', method: 'visual' },
  { key: 'xray', label: 'X-ray', icon: 'blur_on', colour: '#7a4fc4', method: 'xray' },
  // C-scans, S-scans and corrosion maps exported as images (1.0.3): findings marked on them are PAUT findings
  { key: 'paut', label: 'PAUT / UT scans', icon: 'grid_on', colour: '#2f7fb8', method: 'paut' },
  { key: 'other', label: 'Other data', icon: 'folder', colour: '#5f6769', method: null },
];

/** What an item is, as an icon: videos, frames and snapshots their own, other images their data set's kind. */
export const ITEM_ICONS: Record<string, { icon: string, label: string }> = {
  video: { icon: 'videocam', label: 'Video' }, frame: { icon: 'theaters', label: 'Video frame' }, snapshot: { icon: 'crop', label: 'Snapshot' } };

export function dataType(key: string): DataType { return DATA_TYPES.find(t => t.key === key) || DATA_TYPES[DATA_TYPES.length - 1]; }

/**
 * A data set's kind: as set on it, else guessed from what it holds (only videos: videos; frames and snapshots are cut
 * from its other items, so don't count) and the inspection (a thermal inspection's images: thermal), else RGB images.
 */
export function dataTypeOf(dataSet: any, items: any[], thermalInspection: boolean): string {
  if (dataSet?.dataType && DATA_TYPES.some(t => t.key === dataSet.dataType)) { return dataSet.dataType; }
  const own = items.filter(e => e.kind !== 'frame' && e.kind !== 'snapshot');
  if (own.length && own.every(e => e.kind === 'video')) { return 'video'; }
  return thermalInspection ? 'thermal' : 'rgb';
}

/** The kind of a new data set made for an upload. */
export function dataTypeForFiles(files: File[], thermalInspection: boolean, scans = false): string {
  if (files.length && files.every(f => /^video\//.test(f.type || ''))) { return 'video'; }
  // an inspection using only ultrasonic or eddy current methods: its images are scans
  return thermalInspection ? 'thermal' : scans ? 'paut' : 'rgb';
}

/**
 * The inspection method of an item in the review workspace: an image with temperatures is thermal; frames and videos
 * are visual; otherwise its data set's type decides (null: any method, e.g. "Other data").
 */
export function itemMethod(item: any, dataSet: any, items: any[], thermalInspection: boolean, hasTemperatures = false): string | null {
  if (hasTemperatures) { return 'thermal'; }
  if (item?.kind === 'video' || item?.kind === 'frame') { return 'visual'; }
  const set = items.filter(e => e.folderPath && e.folderPath === item?.folderPath);
  return dataType(dataTypeOf(dataSet, set, thermalInspection)).method;
}
