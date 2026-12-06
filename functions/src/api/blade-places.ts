/**
 * Where on a blade each finding is, written into its measurements (step D3): when a turbine model's findings have
 * been placed (model-findings.ts; findings_place.py `where`), each finding on a blade gets the Wind pack's Blade,
 * Distance from root, Blade side and Chord position from it (on the tower, D4: Height on tower and Faces), so the findings export, report tables and Review show
 * them like values typed in.
 *
 * What a person typed is theirs: a value is written only where none is given or where the model wrote it before.
 * `valuesFrom {key: 'model' | 'photo'}` on the finding says which values the model (or a photo's place given by a
 * person, D3c, which the model does not replace) wrote; a person changing a value takes it
 * over (findings.ts PATCH drops its mark). A finding no longer on a blade loses the model's values. The finding's
 * rev and updatedAt are left alone: its content as marked has not changed. Sealed inspections are not touched.
 */
import { checkedValues, classOfAsset } from '../packs';
import { additionsOfAsset } from './modules';
import { readFile } from './files';
import { Store } from './store';

export const PLACE_KEYS = ['blade', 'distanceFromRoot', 'bladeSide', 'chordPosition', 'towerHeight', 'towerFacing', 'nacelleLocation'];
const SIDES = ['Leading edge', 'Pressure side', 'Suction side', 'Trailing edge'];
const num = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);

/** The values a model's `where` gives (none when it is not on a blade). */
export function valuesOfWhere(w: any): Record<string, any> {
  if ((w?.part === 'nacelle' || w?.part === 'hub') && typeof w.zone === 'string') { return { nacelleLocation: w.zone }; }   // D5
  if (w?.part === 'tower') {                       // the tower (D4): its height and the way it faces
    const h = num(w.heightM), b = num(w.bearing);
    return { ...(h !== null ? { towerHeight: Math.round(Math.max(0, h) * 10) / 10 } : {}), ...(b !== null ? { towerFacing: Math.round(((b % 360) + 360) % 360) % 360 } : {}) };
  }
  if (!w || w.part !== 'blade' || !['A', 'B', 'C'].includes(w.blade)) { return {}; }
  const out: Record<string, any> = { blade: w.blade };
  const d = num(w.distanceFromRoot);
  if (d !== null) { out.distanceFromRoot = Math.round(Math.max(0, d) * 10) / 10; }
  if (SIDES.includes(w.bladeSide)) { out.bladeSide = w.bladeSide; }
  const c = num(w.chordPosition);
  if (c !== null) { out.chordPosition = Math.round(Math.min(100, Math.max(0, c))); }
  return out;
}

/** A finding's values and marks with the model's place merged in; null when nothing changes. */
export type PlaceSource = 'model' | 'photo';
// which source a value may be replaced by: a person's (no mark) by none, the photo's place (D3c, a person's
// statement) by itself, the model's by either
const RANK: Record<string, number> = { model: 1, photo: 2 };
export function mergedPlace(values: Record<string, any> | null | undefined, from: Record<string, any> | null | undefined,
                            place: Record<string, any>, source: PlaceSource = 'model'): { values: Record<string, any>, valuesFrom: Record<string, any> } | null {
  const v = { ...(values || {}) }, f = { ...(from || {}) };
  let changed = false;
  for (const k of PLACE_KEYS) {
    const given = v[k] !== undefined && v[k] !== null && v[k] !== '';
    const rank = given ? (RANK[f[k]] || 99) : 0;
    if (rank > RANK[source]) { continue; }                       // a person's, or from a stronger source
    if (place[k] !== undefined) {
      if (v[k] !== place[k] || f[k] !== source) { v[k] = place[k]; f[k] = source; changed = true; }
    } else if (f[k] === source) {
      delete v[k]; delete f[k]; changed = true;
    }
  }
  return changed ? { values: v, valuesFrom: f } : null;
}

/** After a turbine model's findings were placed: their places written into their measurements. */
export async function writeBladePlaces(store: Store, modelId: string): Promise<{ written: number, sealed?: boolean }> {
  const model = await store.records.get('models', modelId);
  const r = model?.findings3d;
  const dataSet = model?.cameras?.dataSet || model?.reconstruction?.dataSet || '';
  if (!model || model.deleted || model.kind !== 'turbine' || r?.status !== 'ready' || !r.path || !dataSet) { return { written: 0 }; }
  const projectId = String(dataSet).split('/')[1];
  const project = await store.records.get('projects', projectId);
  if (!project) { return { written: 0 }; }
  if (project.sealed) { return { written: 0, sealed: true }; }
  const asset = await store.asset(model.assetId);
  const cls = classOfAsset(asset), add = await additionsOfAsset(store, asset);
  const placed: any[] = JSON.parse((await readFile(r.path)).toString('utf8')).placed || [];
  const where = new Map(placed.map(p => [String(p.id), p.where] as [string, any]));
  let written = 0;
  for (const f of await store.records.list('findings', { projectId })) {
    if (f.deleted) { continue; }
    let place: Record<string, any>;
    try { place = checkedValues(cls, {}, valuesOfWhere(where.get(f.id)), add); } catch { continue; }   // not this asset's measurements
    if (!mergedPlace(f.values, f.valuesFrom, place)) { continue; }
    let did = false;
    await store.records.update('findings', f.id, cur => {
      const m = cur && !cur.deleted ? mergedPlace(cur.values, cur.valuesFrom, place) : null;
      if (!m) { return null; }
      did = true;
      return m;
    });
    if (did) { written++; }
  }
  return { written };
}
