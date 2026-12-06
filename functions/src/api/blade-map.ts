/**
 * The blade map of an inspection of a wind turbine (step D2; the drawing: ../blade-map.ts).
 *
 *   GET /v1/assets/:id/blade-map?inspection=<id>&blades=A,B   the map (SVG) and its findings, for those who can see the
 *       asset and the inspection
 *
 * Where a finding is on a blade, the first known of:
 *   1. its place on the turbine's 3D model (turbine-models.ts, model-findings.ts): blade, distance from the root, side,
 *      chord position, how far its outline runs;
 *   2. given on the finding (the Wind pack's measurements): Blade, Distance from root, Blade side, Chord position;
 *   3. its blade from a tag ("Blade A") with its Distance from root given.
 * (2 includes values written from where a person said its photo looks, zoom-grids.ts: source 'photo'.)
 * Findings on the tower, nacelle or hub (from the model) are listed apart; those with no place on a blade are counted.
 * Findings are numbered as the reports number them (templates.ts liveFindings: F-001…).
 *
 * The blade's outline is the turbine model's sizes, else the reference blade at the length the findings reach.
 */
import { findingFilter } from './client-view';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { handler } from './http';
import { assetFor, projectFor } from './guards';
import { readFile } from './files';
import { liveFindings } from './templates';
import { BLADES, BladeSpec, MapItem, bladeMapSvg, specFromLength } from '../blade-map';

const fail = (status: number, message: string) => new AccessError(status, message);
const SIDES = ['Leading edge', 'Pressure side', 'Suction side', 'Trailing edge'];
const TAG_BLADE = [/\bblade\s*[-_ ]?\s*([abc])\b/i, /\b([abc])\s*[-_ ]?\s*blade\b/i];

export interface BladeMap {
  spec: BladeSpec, specFrom: 'model' | 'reference', modelId: string | null,
  items: (MapItem & { defectClass: string, severityLabel: string, evidenceId: string | null })[],
  others: { id: string, ref: string, part: string, heightM: number | null, label: string }[],
  unplaced: number,
}

// a model's placed findings, read once per placing
const docs = new Map<string, Promise<any[]>>();
function placementsOf(path: string, at: string): Promise<any[]> {
  const key = `${path}|${at}`;
  if (!docs.has(key)) {
    if (docs.size > 100) { docs.clear(); }
    docs.set(key, readFile(path).then(b => JSON.parse(b.toString('utf8')).placed || []).catch(e => { docs.delete(key); throw e; }));
  }
  return docs.get(key)!;
}

const num = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const stamp = (v: any) => +new Date(v?.$time || (typeof v?.toDate === 'function' ? v.toDate() : v) || 0) || 0;

/** The map's data for an inspection (its access checked by the caller). */
export async function bladeMapFor(store: Store, project: any, test: ((f: any) => boolean) | null = null): Promise<BladeMap> {
  const models = (await store.records.list('models', { assetId: project.assetId })).filter(m => !m.deleted && m.kind === 'turbine' && m.turbine?.spec);
  const ofThis = (m: any) => String(m.cameras?.dataSet || '').split('/')[1] === project.id;
  models.sort((a, b) => Number(ofThis(b)) - Number(ofThis(a)) || Number(!!a.visitOf) - Number(!!b.visitOf) || stamp(b.createdTime) - stamp(a.createdTime));
  const model = models[0] || null;
  // where the models put this inspection's findings
  const where = new Map<string, any>();
  for (const m of models.filter(ofThis)) {
    const r = m.findings3d;
    if (r?.status !== 'ready' || !r.path) { continue; }
    for (const p of await placementsOf(r.path, String(stamp(r.finishedAt))).catch(() => [])) {
      if (p?.where && !where.has(String(p.id))) { where.set(String(p.id), p.where); }
    }
  }
  const numbered = liveFindings(await store.listFindings({ projectId: project.id }).catch(() => [])).filter(x => !test || test(x.f));
  const tagIds = [...new Set(numbered.flatMap(({ f }) => [...(f.assetTagIds || []), ...(f.manualTagIds || [])]))].slice(0, 500);
  const tagNames = new Map((await Promise.all(tagIds.map(id => store.records.get('asset_tags', id)))).filter(Boolean).map(t => [t!.id, String(t!.name || '')]));
  const items: BladeMap['items'] = [], others: BladeMap['others'] = [];
  let unplaced = 0;
  for (const { f, ref } of numbered) {
    const base = { id: f.id, ref, severity: typeof f.severity === 'number' ? f.severity : null, label: f.defectClass || f.classKey || '',
                   defectClass: f.defectClass || f.classKey || '', severityLabel: f.severityLabel || '', evidenceId: f.evidenceId || null };
    const w = where.get(f.id);
    if (w?.part === 'blade' && BLADES.includes(w.blade)) {
      items.push({ ...base, blade: w.blade, distanceFromRoot: Number(w.distanceFromRoot) || 0, bladeSide: SIDES.includes(w.bladeSide) ? w.bladeSide : null,
                   chordPosition: num(w.chordPosition), spanM: Array.isArray(w.spanM) && w.spanM.length === 2 ? [Number(w.spanM[0]), Number(w.spanM[1])] : null, source: 'model' });
      continue;
    }
    if (w && ['tower', 'nacelle', 'hub'].includes(w.part)) {
      others.push({ id: f.id, ref, part: w.part, heightM: num(w.heightM), label: base.label });
      continue;
    }
    const v = f.values || {};
    const d = num(v.distanceFromRoot);
    let blade = BLADES.includes(v.blade) ? v.blade : null, source: MapItem['source'] = v.blade && f.valuesFrom?.blade === 'model' ? 'model' : v.blade && f.valuesFrom?.blade === 'photo' ? 'photo' : 'given';
    if (!blade && d !== null) {
      const names = [...(f.assetTagIds || []), ...(f.manualTagIds || [])].map((t: string) => tagNames.get(t) || '');
      for (const n of names) {
        const m = TAG_BLADE.map(re => re.exec(n)).find(Boolean);
        if (m) { blade = m[1].toUpperCase(); source = 'tag'; break; }
      }
    }
    if (!blade && typeof v.nacelleLocation === 'string' && v.nacelleLocation) {   // on the nacelle, given (D5): its own map
      others.push({ id: f.id, ref, part: /^spinner$/i.test(v.nacelleLocation) ? 'hub' : 'nacelle', heightM: null, label: base.label });
      continue;
    }
    if (!blade && num(v.towerHeight) !== null) {          // on the tower, given (D4): its own map
      others.push({ id: f.id, ref, part: 'tower', heightM: num(v.towerHeight), label: base.label });
      continue;
    }
    if (blade && d !== null) {
      items.push({ ...base, blade, distanceFromRoot: d, bladeSide: SIDES.includes(v.bladeSide) ? v.bladeSide : null, chordPosition: num(v.chordPosition), spanM: null, source });
    } else {
      unplaced++;
    }
  }
  let spec: BladeSpec, specFrom: BladeMap['specFrom'];
  if (model) {
    const s = model.turbine.spec;
    spec = { bladeLength: Number(s.bladeLength), maxChord: Number(s.maxChord), rootDiameter: Number(s.rootDiameter) };
    specFrom = 'model';
  } else {
    const far = Math.max(0, ...items.map(i => i.distanceFromRoot));
    spec = specFromLength(far > 0 ? Math.ceil(far * 1.1 / 5) * 5 : 50);
    specFrom = 'reference';
  }
  return { spec, specFrom, modelId: model?.id || null, items, others, unplaced };
}

/** The note under a map: what it was drawn from, what is not on it. */
export function bladeMapNote(m: BladeMap): string {
  const parts = [m.specFrom === 'model' ? `Blades ${Math.round(m.spec.bladeLength * 10) / 10} m, from the turbine's model.`
    : 'The blade\'s length is not known: drawn to the furthest finding, the shape a reference blade\'s.'];
  if (m.others.length) { parts.push(`Not on the blades: ${m.others.map(o => `${o.ref} (${o.part}${o.heightM !== null && o.part === 'tower' ? `, ${Math.round(o.heightM)} m up` : ''})`).join(', ')}.`); }
  if (m.unplaced) { parts.push(`${m.unplaced} finding${m.unplaced === 1 ? '' : 's'} without a place on a blade.`); }
  return parts.join(' ');
}

export function bladeMapRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/assets/:id/blade-map', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    const inspection = String(req.query.inspection || '');
    if (!inspection) { throw fail(400, 'Which inspection'); }
    const project = await projectFor(store, inspection, res.locals.uid, false);
    if (project.assetId !== asset.id) { throw fail(400, 'That inspection is of another asset'); }
    const blades = String(req.query.blades || '').split(',').map(b => b.trim().toUpperCase()).filter(b => (BLADES as string[]).includes(b)) as MapItem['blade'][];
    const m = await bladeMapFor(store, project, await findingFilter(store, res.locals.uid, project));
    res.json({ ...m, svg: bladeMapSvg(m.spec, m.items, { blades, note: bladeMapNote(m) }) });
  }));
  return r;
}
