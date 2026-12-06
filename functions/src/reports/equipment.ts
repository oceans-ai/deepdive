/**
 * The equipment an inspection used, for reports (the reports plan, R8: the "Equipment used" section of the retired
 * Word report editor, frontend/src/app/reports/equipment-section.ts, as the report engine's `equipment` collection).
 *
 * The inspection's equipment (project.equipment: used throughout) and its data sets' (datasets.equipment), each once,
 * with the data sets each was used for, its key specifications, and whether its calibration applied on the
 * inspection's date; cameras the images named that aren't in the register are listed as such. Kinds and their
 * specifications: packs.ts EQUIPMENT_KINDS.
 */
import { Additions, equipmentKindOf, NO_ADDITIONS } from '../packs';

interface Field { key: string, label: string, unit?: string }

const SENSOR_LABELS: Record<string, string> = { thermal: 'Thermal', wide: 'Wide', zoom: 'Zoom', visual: 'Visual' };
const SENSOR_FIELDS: Record<string, Field[]> = {
  thermal: [{ key: 'resolution', label: 'Resolution', unit: 'px' }, { key: 'netd', label: 'NETD', unit: 'mK' }, { key: 'accuracy', label: 'Accuracy' },
            { key: 'range', label: 'Measurement range', unit: '°C' }, { key: 'band', label: 'Spectral band', unit: 'µm' }, { key: 'fov', label: 'Field of view', unit: '°' },
            { key: 'focal', label: 'Focal length', unit: 'mm' }],
  wide: [{ key: 'resolution', label: 'Resolution', unit: 'MP' }, { key: 'sensor', label: 'Sensor' }, { key: 'fov', label: 'Field of view', unit: '°' }],
  zoom: [{ key: 'resolution', label: 'Resolution', unit: 'MP' }, { key: 'zoom', label: 'Zoom' }, { key: 'fov', label: 'Field of view', unit: '°' }],
  visual: [{ key: 'resolution', label: 'Resolution', unit: 'MP' }, { key: 'sensor', label: 'Sensor' }, { key: 'fov', label: 'Field of view', unit: '°' }],
};
const CALIBRATION_TEXT: Record<string, string> = { ok: 'In calibration', 'due-soon': 'Calibration due soon', overdue: 'Calibration out of date', none: 'No calibration recorded' };

function calibrationState(c: any, on: string): string {
  if (!c?.due) { return 'none'; }
  if (c.due < on) { return 'overdue'; }
  const soon = new Date(on); soon.setDate(soon.getDate() + 30);
  return c.due <= soon.toISOString().slice(0, 10) ? 'due-soon' : 'ok';
}
function specsOf(u: any, add: Additions = NO_ADDITIONS): string[] {
  const value = (f: Field, v: any) => {
    if (v === undefined || v === null || v === '') { return null; }
    const m = /^(.*?)(\s*\(.*\))?$/.exec(String(v))!;
    return `${f.label} ${m[1]}${f.unit ? ' ' + f.unit : ''}${m[2] || ''}`;
  };
  if (u.kind === 'camera') {
    return (u.sensors || []).map((s: any) => {
      const parts = (SENSOR_FIELDS[s.kind] || []).map(f => value(f, s[f.key])).filter(Boolean);
      return parts.length ? `${SENSOR_LABELS[s.kind] || s.kind}: ${parts.join(', ')}` : null;
    }).filter(Boolean) as string[];
  }
  return equipmentKindOf(u.kind, add).specs.map(f => value(f, u.specs?.[f.key])).filter(Boolean) as string[];
}
const cameraName = (c: any) => [c?.make, c?.model].filter(Boolean).join(' ') || 'Camera';

/** The rows of the `equipment` collection. on: the inspection's date (YYYY-MM-DD). */
export function equipmentItems(project: any, dataSets: { name: string, equipment?: any[], cameras?: any[] }[], on: string | null,
                               add: Additions = NO_ADDITIONS): Record<string, any>[] {
  const rows = new Map<string, { use: any, camera?: any, sets: string[], whole?: boolean }>();
  const keyOf = (u: any) => u.id || `${u.make}|${u.model}|${u.serial || ''}`;
  (Array.isArray(project?.equipment) ? project.equipment : []).forEach((u: any) => rows.set(keyOf(u), { use: u, sets: [], whole: true }));
  for (const d of dataSets) {
    const uses: any[] = Array.isArray(d.equipment) ? d.equipment : [];
    uses.forEach(u => {
      const row = rows.get(keyOf(u)) || { use: u, sets: [] };
      if (!row.sets.includes(d.name)) { row.sets.push(d.name); }
      rows.set(keyOf(u), row);
    });
    if (!uses.some(u => u.kind === 'camera')) {
      (Array.isArray(d.cameras) ? d.cameras : []).forEach((c: any) => {
        const k = `cam|${c.make || ''}|${c.model || ''}|${c.serial || ''}`;
        const row = rows.get(k) || { use: null, camera: c, sets: [] };
        if (!row.sets.includes(d.name)) { row.sets.push(d.name); }
        rows.set(k, row);
      });
    }
  }
  const usedFor = (r: { sets: string[], whole?: boolean }) => (r.whole ? 'Whole inspection' + (r.sets.length ? ': ' + r.sets.join(', ') : '') : r.sets.join(', '));
  return [...rows.values()].map(r => {
    if (!r.use) {
      return { name: cameraName(r.camera), model: cameraName(r.camera), kind: 'Camera', serial: r.camera?.serial || '', usedFor: usedFor(r),
               specifications: 'Named by the images; not in the equipment register', calibration: 'Not recorded', calibrationState: 'none', certificate: '', owner: '' };
    }
    const u = r.use, c = u.calibration;
    const state = on ? calibrationState(c, on) : (c?.due ? 'ok' : 'none');
    const dates = [c?.date ? `calibrated ${c.date}` : '', c?.due ? `due ${c.due}` : '', c?.by ? `by ${c.by}` : ''].filter(Boolean).join(', ');
    const model = [u.make, u.model].filter(Boolean).join(' ');
    return {
      name: u.name || model, model, kind: equipmentKindOf(u.kind, add).label, serial: u.serial || '', usedFor: usedFor(r),
      specifications: specsOf(u, add).join('; '),
      calibration: (state === 'none' ? CALIBRATION_TEXT.none : `${CALIBRATION_TEXT[state]}${on ? ' on ' + on : ''}`) + (dates ? ` (${dates})` : ''),
      calibrationState: state, certificate: c?.certificateName || '', owner: u.owner?.kind === 'client' && u.owner.name ? u.owner.name : '',
    };
  });
}
