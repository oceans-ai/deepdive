/**
 * Inspection methods: how a defect is found (seen in RGB images and video, measured in thermal images, X-ray...).
 * Each type of data belongs to a method (review/data-types.ts), each defect class applies to one or more methods
 * (class.methods, profile defectClasses[].methods), and each finding records the method it was marked with
 * (finding.method). The review workspace offers only the classes of the shown item's method, and conditions are
 * shown overall and per method. functions/src/methods.ts does the same on the server.
 */
export interface Method { key: string; label: string; icon: string; }

export const METHODS: Method[] = [
  { key: 'visual', label: 'Visual', icon: 'visibility' },
  { key: 'thermal', label: 'Thermal', icon: 'device_thermostat' },
  { key: 'xray', label: 'X-ray', icon: 'blur_on' },
  // ultrasonic and eddy current (1.0.3): a defect class can apply to them, a finding be marked with them, an inspection
  // use them; their wall readings are kept by CML with the same method (api/thickness.ts, issues #4 and #5)
  { key: 'ut', label: 'UT', icon: 'graphic_eq' },
  { key: 'paut', label: 'PAUT', icon: 'grid_on' },
  { key: 'pec', label: 'PEC', icon: 'sensors' },
];

/** The thickness-reading method (api/thickness.ts: 'UT' | 'PAUT' | 'PEC') of an inspection method, if it has one. */
export const READING_METHOD: Record<string, string> = { ut: 'UT', paut: 'PAUT', pec: 'PEC' };

/** Whether an inspection only uses ultrasonic or eddy current methods (its images are then scans, not photos). */
export function ndtOnly(methods: string[]): boolean {
  return !!methods.length && methods.every(m => !!READING_METHOD[m]);
}

export function methodOf(key: string): Method { return METHODS.find(m => m.key === key) || METHODS[0]; }

/** A class without methods set (older classes and profiles): temperature words mean thermal, otherwise visual. */
export function guessMethods(name: string): string[] {
  return /hot ?spot|overheat|temperature|thermal|bypass diode|module offline/i.test(name || '') ? ['thermal'] : ['visual'];
}

/** The methods a defect class applies to (inspection class: tag; profile class: name). */
export function classMethods(c: any): string[] {
  const own = (c?.methods || []).filter((m: string) => METHODS.some(x => x.key === m));
  return own.length ? own : guessMethods(c?.tag || c?.name);
}

/** The method a finding was marked with (older findings: thermal ones by kind, the rest visual). */
export function findingMethod(f: any): string {
  return f?.method && METHODS.some(m => m.key === f.method) ? f.method : f?.kind === 'thermal' ? 'thermal' : 'visual';
}

/** Whether a finding's class applies to the method it was marked with. */
export function classFits(classes: any[], f: any): boolean {
  const c = classes.find(x => x.tag === f.defectClass);
  return !c || classMethods(c).includes(findingMethod(f));
}

/** A method's label inside a sentence: "thermal", but "PAUT". */
export function methodWord(key: string): string { const l = methodOf(key).label; return l === l.toUpperCase() ? l : l.toLowerCase(); }

/** "Visual, thermal" */
export function methodsText(keys: string[]): string {
  return keys.map((k, i) => i ? methodWord(k) : methodOf(k).label).join(', ');
}

/** An inspection's methods: as recorded (it can hold thermal and visual data sets), else its type (older inspections). */
export function methodsOf(p: any): string[] {
  const own = (p?.methods || []).filter((m: string) => METHODS.some(x => x.key === m));
  return own.length ? own : [p?.projectType === 'thermal' ? 'thermal' : 'visual'];
}

/** "Aerial thermography" (its inspection type), else "Visual · Thermal inspection" (its methods). */
export function inspectionKind(p: any, word = 'inspection'): string {
  return p?.inspectionTypeTitle || `${methodsOf(p).map(k => methodOf(k).label).join(' · ')} ${word}`;
}

/** "From a report: TDA-0009.pdf" for an inspection whose data came from an old report (report import), else ''. */
export function fromReportText(p: any): string {
  const r = p?.importedReport;
  return r ? `From a report: ${r.reportNumber || r.fileName || 'imported'}` : '';
}

/** "Inspected 2026-11-01" or "Inspected 2026-11-01 to 2026-11-03" (a visit over several days). */
export function inspectedText(p: any): string {
  if (!p?.inspectionDate) { return 'No date'; }
  return p.inspectionEndDate && p.inspectionEndDate !== p.inspectionDate ? `Inspected ${p.inspectionDate} to ${p.inspectionEndDate}` : `Inspected ${p.inspectionDate}`;
}

/**
 * Settings an inspection has for a method (project.settings[method][key]), shown on its Setup page under the method,
 * started from its inspection type. Only settings the platform uses are listed. Thermal: the severity bands and the
 * equipment limit are read by the PV scan (functions/src/rulesets.ts withInspectionSettings, before the rule set's);
 * the limits by the per-image scan of other assets (functions/src/thermal.ts).
 */
export interface MethodSetting { key: string; label: string; unit?: string; hint?: string; }
/**
 * Capture limits (functions/src/environment/capture.ts CONDITION_LIMITS): data sets captured in weather outside them are
 * flagged in Review and the report. None are built in: the organisation's procedure, its equipment's limits or the
 * standard it holds decide them; thermal's minimum irradiance falls back on the PV rule set's.
 */
const CAPTURE_LIMITS = (method: string): MethodSetting[] => [
  { key: 'maxWind', label: 'Wind at most', unit: 'm/s',
    hint: 'Capture limits: data sets captured outside them are flagged in Review and the report. Take them from your procedure or your equipment\'s limits; left empty, not checked.' },
  { key: 'maxGust', label: 'Gusts at most', unit: 'm/s' },
  { key: 'maxRain', label: 'Rain at most', unit: 'mm/h' },
  { key: 'maxCloud', label: 'Cloud cover at most', unit: '%' },
  { key: 'maxWave', label: 'Waves at most', unit: 'm', hint: 'Offshore: significant wave height.' },
  ...(method === 'thermal' ? [{ key: 'minIrradiance', label: 'Irradiance at least', unit: 'W/m²',
    hint: 'Left empty: the PV rule set\'s minimum (IEA-PVPS T13 by default: 600 W/m²), where the asset has one.' }] : []),
];

export const METHOD_SETTINGS: Record<string, MethodSetting[]> = {
  visual: CAPTURE_LIMITS('visual'),
  thermal: [
    { key: 'monitorFrom', label: 'Monitor from', unit: 'K',
      hint: 'Temperature difference from the nearby modules (solar) from which a hotspot is filed at this level; less is normal.' },
    { key: 'abnormalFrom', label: 'Thermal abnormality from', unit: 'K' },
    { key: 'severeFrom', label: 'Safety-relevant abnormality from', unit: 'K' },
    { key: 'maxTemp', label: 'Equipment hotter than', unit: '°C',
      hint: 'Inverters, stations and combiner boxes on the plant layout, not the modules. For assets scanned image by image: anything hotter.' },
    { key: 'maxDeltaT', label: 'Hotspot above the image median by', unit: 'K',
      hint: 'Only for assets scanned image by image (no PV rule set or plant layout).' },
    ...CAPTURE_LIMITS('thermal'),
  ],
};

/** The severity bands' settings, in order (each must be above the one before). */
export const BAND_SETTINGS = ['monitorFrom', 'abnormalFrom', 'severeFrom'];

/** An inspection's setting for a method: its own, else (thermal's normal range) as older inspections kept it. */
export function settingOf(p: any, method: string, key: string): any {
  const own = p?.settings?.[method]?.[key];
  if (own !== undefined && own !== null) { return own; }
  return method === 'thermal' && key === 'maxTemp' ? p?.maxTemperature ?? null : null;
}
