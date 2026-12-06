/**
 * The equipment register: an organisation's drones, cameras, meters and ROVs, with their specifications and
 * calibration, for reports (what was used, and whether it was in calibration) and for correlating inspections.
 *
 *   equipment/{id}  { domain, kind, make, model, modelCodes, serial, name, owner, specs, sensors, calibration, note,
 *                     retired, createdBy, createdAt, updatedBy, updatedAt }
 *
 * The register belongs to the organisation that keeps it (domain): a service provider's holds its fleet, and can
 * hold a client's own equipment (owner: that client); a company inspecting its own assets keeps its own. Inspections
 * and data sets keep a copy of the equipment used (EquipmentUse), as it was then: a report states the calibration
 * that applied, and a client sees the equipment used on their inspections without seeing the register.
 *
 * Data sets are linked on upload by the cameras their images' metadata names (functions/src/cameras.ts): a camera
 * or drone serial in the register, else a model only one registered item has.
 */
/** A kind of equipment: the industry packs' (functions/src/packs.ts EQUIPMENT_KINDS), e.g. camera, drone, rov, ut-gauge. */
export type EquipmentKind = string;
export type SensorKind = 'thermal' | 'wide' | 'zoom' | 'visual';

export interface Sensor { kind: SensorKind; [spec: string]: any; }
export interface Calibration { date?: string | null; due?: string | null; by?: string; certificatePath?: string | null; certificateName?: string | null; }

export interface Equipment {
  id?: string;
  domain: string;
  kind: EquipmentKind;
  make: string;
  model: string;
  /** The model as cameras write it in their images (EXIF Model: ZH20T, M3T...), for matching uploads. */
  modelCodes?: string[];
  serial?: string;
  name?: string;
  owner?: { kind: 'organisation' | 'client', clientId?: string | null, name?: string };
  specs?: Record<string, any>;
  sensors?: Sensor[];
  calibration?: Calibration;
  note?: string;
  retired?: boolean;
  createdBy?: string; createdAt?: any; updatedBy?: string; updatedAt?: any;
}

/** Equipment as an inspection or data set used it: a copy of the register's record then, and how it was linked. */
export interface EquipmentUse {
  id: string; kind: EquipmentKind; name: string; make: string; model: string; serial?: string | null;
  owner?: Equipment['owner'] | null; specs?: Record<string, any>; sensors?: Sensor[]; calibration?: Calibration | null;
  linkedBy: 'serial' | 'model' | 'hand';
}

export interface SpecField { key: string; label: string; unit?: string; }

export interface KindInfo { key: EquipmentKind, label: string, icon: string, specs: SpecField[] }

/**
 * Every kind of equipment and its specifications (a camera's are per sensor): the packs' catalogue once it is loaded
 * (setEquipmentKinds, from GET /v1/packs), these until then.
 */
export const KINDS: KindInfo[] = [
  { key: 'camera', label: 'Camera', icon: 'photo_camera', specs: [] },
  { key: 'drone', label: 'Drone', icon: 'flight', specs: [{ key: 'registration', label: 'Registration' }, { key: 'operator', label: 'Operator' }, { key: 'maxWind', label: 'Max wind', unit: 'm/s' }] },
  { key: 'irradiance-meter', label: 'Irradiance meter', icon: 'wb_sunny', specs: [{ key: 'range', label: 'Range', unit: 'W/m²' }, { key: 'accuracy', label: 'Accuracy' }, { key: 'class', label: 'Class' }] },
  { key: 'rov', label: 'ROV', icon: 'scuba_diving', specs: [{ key: 'depthRating', label: 'Depth rating', unit: 'm' }, { key: 'class', label: 'Class' }, { key: 'cameras', label: 'Cameras' }] },
  { key: 'other', label: 'Other', icon: 'handyman', specs: [{ key: 'description', label: 'Description' }] },
];
/** The packs' kinds (all of them, each once), replacing the built-in list. */
export function setEquipmentKinds(list: KindInfo[]): void {
  if (!list?.length) { return; }
  const seen = new Set<string>();
  const kinds = list.filter(k => k?.key && !seen.has(k.key) && !!seen.add(k.key));
  const other = kinds.find(k => k.key === 'other');
  KINDS.splice(0, KINDS.length, ...kinds.filter(k => k.key !== 'other'), ...(other ? [other] : [KINDS.find(k => k.key === 'other')!]));
}
export const kindOf = (k: string) => KINDS.find(x => x.key === k) || KINDS[KINDS.length - 1];
/** The specifications asked for a kind. */
export const specFieldsOf = (k: string): SpecField[] => kindOf(k).specs || [];

export const SENSOR_LABELS: Record<SensorKind, string> = { thermal: 'Thermal', wide: 'Wide', zoom: 'Zoom', visual: 'Visual' };
export const SENSOR_FIELDS: Record<SensorKind, SpecField[]> = {
  thermal: [{ key: 'resolution', label: 'Resolution', unit: 'px' }, { key: 'netd', label: 'NETD', unit: 'mK' }, { key: 'accuracy', label: 'Accuracy' },
            { key: 'range', label: 'Measurement range', unit: '°C' }, { key: 'band', label: 'Spectral band', unit: 'µm' }, { key: 'fov', label: 'Field of view', unit: '°' },
            { key: 'focal', label: 'Focal length', unit: 'mm' }],
  wide: [{ key: 'resolution', label: 'Resolution', unit: 'MP' }, { key: 'sensor', label: 'Sensor' }, { key: 'fov', label: 'Field of view', unit: '°' }],
  zoom: [{ key: 'resolution', label: 'Resolution', unit: 'MP' }, { key: 'zoom', label: 'Zoom' }, { key: 'fov', label: 'Field of view', unit: '°' }],
  visual: [{ key: 'resolution', label: 'Resolution', unit: 'MP' }, { key: 'sensor', label: 'Sensor' }, { key: 'fov', label: 'Field of view', unit: '°' }],
};

/**
 * Common equipment, to start a record from: the manufacturers' published figures (check them against the unit's own
 * datasheet and calibration certificate; firmware and gain modes change some).
 */
export const TEMPLATES: Equipment[] = [
  { domain: '', kind: 'camera', make: 'DJI', model: 'Zenmuse H20T', modelCodes: ['ZH20T'], sensors: [
    { kind: 'thermal', resolution: '640×512', netd: '≤50', accuracy: '±2 °C or ±2 % (high gain)', range: '-40 to 150 (high gain), -40 to 550 (low gain)', band: '8–14', fov: '40.6 (horizontal)', focal: '13.5' },
    { kind: 'wide', resolution: '12', sensor: '1/2.3" CMOS', fov: '82.9 (diagonal)' },
    { kind: 'zoom', resolution: '20', zoom: '23× optical', fov: '66.6–4 (diagonal)' }] },
  { domain: '', kind: 'camera', make: 'DJI', model: 'Zenmuse H30T', modelCodes: ['H30T', 'ZH30T'], sensors: [
    { kind: 'thermal', resolution: '1280×1024', netd: '≤50', accuracy: '±2 °C or ±2 % (high gain)', range: '-20 to 150 (high gain), 0 to 500 (low gain)', band: '8–14', fov: '45.2 (diagonal)' },
    { kind: 'wide', resolution: '48', sensor: '1/1.3" CMOS', fov: '82.1 (diagonal)' },
    { kind: 'zoom', resolution: '40', zoom: '34× optical', fov: '' }] },
  { domain: '', kind: 'camera', make: 'DJI', model: 'Mavic 3T camera', modelCodes: ['M3T'], sensors: [
    { kind: 'thermal', resolution: '640×512', netd: '≤50', accuracy: '±2 °C or ±2 % (high gain)', range: '-20 to 150 (high gain), 0 to 500 (low gain)', band: '8–14', fov: '61 (diagonal)', focal: '' },
    { kind: 'wide', resolution: '48', sensor: '1/2" CMOS', fov: '84 (diagonal)' },
    { kind: 'zoom', resolution: '12', zoom: '56× hybrid', fov: '15 (diagonal)' }] },
  { domain: '', kind: 'camera', make: 'DJI', model: 'M30T camera', modelCodes: ['M30T'], sensors: [
    { kind: 'thermal', resolution: '640×512', netd: '≤50', accuracy: '±2 °C or ±2 % (high gain)', range: '-20 to 150 (high gain), 0 to 500 (low gain)', band: '8–14', fov: '61 (diagonal)' },
    { kind: 'wide', resolution: '12', sensor: '1/2" CMOS', fov: '84 (diagonal)' },
    { kind: 'zoom', resolution: '48', zoom: '16× optical', fov: '' }] },
  { domain: '', kind: 'camera', make: 'DJI', model: 'Mavic 2 Enterprise Advanced camera', modelCodes: ['MAVIC2-ENTERPRISE-ADVANCED'], sensors: [
    { kind: 'thermal', resolution: '640×512', netd: '≤50', accuracy: '±2 °C or ±2 % (high gain)', range: '-10 to 140 (high gain), -10 to 400 (low gain)', band: '8–14', fov: '57 (horizontal)' },
    { kind: 'wide', resolution: '48', sensor: '1/2" CMOS', fov: '84 (diagonal)' }] },
  { domain: '', kind: 'camera', make: 'DJI', model: 'Zenmuse XT2', modelCodes: ['XT2'], sensors: [
    { kind: 'thermal', resolution: '640×512', netd: '<50', accuracy: '±5 °C or ±5 %', range: '-25 to 135 (high gain), -40 to 550 (low gain)', band: '7.5–13.5', fov: '', focal: '' },
    { kind: 'visual', resolution: '12', sensor: '1/1.7" CMOS', fov: '57.12 × 42.44' }] },
  { domain: '', kind: 'drone', make: 'DJI', model: 'Matrice 300 RTK', modelCodes: ['M300 RTK', 'M300'] },
  { domain: '', kind: 'drone', make: 'DJI', model: 'Matrice 350 RTK', modelCodes: ['M350 RTK', 'M350'] },
  { domain: '', kind: 'drone', make: 'DJI', model: 'Mavic 3 Thermal', modelCodes: ['M3T'] },
  { domain: '', kind: 'drone', make: 'DJI', model: 'Matrice 30T', modelCodes: ['M30T'] },
];

/** Equipment's name as people say it: its own name, else make and model (and serial). */
export function equipmentName(e: { name?: string, make?: string, model?: string, serial?: string | null }): string {
  return e?.name || [e?.make, e?.model].filter(Boolean).join(' ') + (e?.serial ? ` (${e.serial})` : '');
}

export type CalibrationState = 'ok' | 'due-soon' | 'overdue' | 'none';

/** Whether equipment was (or will be) in calibration on a day: due within 30 days of it is "due soon". */
export function calibrationState(c: Calibration | null | undefined, on: string = new Date().toISOString().slice(0, 10)): CalibrationState {
  if (!c?.due) { return 'none'; }
  if (c.due < on) { return 'overdue'; }
  const soon = new Date(on); soon.setDate(soon.getDate() + 30);
  return c.due <= soon.toISOString().slice(0, 10) ? 'due-soon' : 'ok';
}

export const CALIBRATION_TEXT: Record<CalibrationState, string> = {
  ok: 'In calibration', 'due-soon': 'Calibration due soon', overdue: 'Calibration out of date', none: 'No calibration recorded',
};

/** The copy an inspection or data set keeps. */
export function useOf(e: Equipment, linkedBy: EquipmentUse['linkedBy']): EquipmentUse {
  return JSON.parse(JSON.stringify({ id: e.id, kind: e.kind, name: equipmentName(e), make: e.make, model: e.model, serial: e.serial || null,
                                     owner: e.owner || null, specs: e.specs || {}, sensors: e.sensors || [], calibration: e.calibration || null, linkedBy }));
}
