/**
 * Findings and annotations kept in step, as job handlers (handlers.ts explains how they run), written against the
 * store; the job queue runs them (jobs/worker.ts).
 *
 * A finding is one polygon of an image's annotation (findings/{annotationId}_{polygonId}). The review workspace edits
 * findings, which findingToAnnotation writes into the annotation (rev counts the edits); the classic canvas and the AI
 * edit annotations, which syncAnnotationFindings writes into findings. Runs can come out of order, so both work in
 * transactions from the records as they are now:
 *   - each finding is written from its polygon in the annotation as it is now, not as the change that started the run;
 *   - a workspace edit not yet in the annotation (a higher rev) keeps its content;
 *   - a polygon written from a finding is marked fromFinding: when its finding is gone it was removed, so it isn't
 *     made again while its polygon is on its way out;
 *   - a removed finding always takes its polygon away.
 */
import { measureGeometry, scaleOfEvidence } from '../imagescale';
import { Store } from '../api/store';
import { plainJson } from '../api/http';
import { Handler, linkedTagIds, plantTagIdsOf, RecordChange, tagsOf } from './handlers';

interface ClassInfo { classKey: string | null; standardClassKey: string | null; levels: Record<number, { label: string, condition: string | null }>; }

/** An inspection's defect classes by name: their profile key, the standard class they count under, and their levels. */
export async function classInfo(store: Store, projectId: string): Promise<Record<string, ClassInfo>> {
  const out: Record<string, ClassInfo> = {};
  (await store.records.list('tags', { projectId })).forEach(d => (d.tags || []).forEach((c: any) => {
    const classKey = c.profileClassKey || null;
    out[c.tag] = { classKey, standardClassKey: classKey || (c.local ? c.rollsUpTo || null : null), levels: {} };
    (c.levels || []).forEach((l: any) => out[c.tag].levels[Number(l.level)] = { label: l.label ?? l.title ?? '', condition: l.condition || null });
  }));
  return out;
}

/** A polygon's shape as a finding's geometry. */
export function geometryOf(p: any): any {
  const g = p.polygon || p;
  const points = (g.points || []).map(Number);
  if (p.circle) { return { shape: 'circle', points, circle: { cx: Number(p.circle.cx), cy: Number(p.circle.cy), r: Number(p.circle.r) } }; }
  return { shape: g.closedType || p.closedType || (points.length === 2 ? 'point' : points.length === 8 ? 'rectangle' : 'polygon'), points };
}

/** A finding as an annotation polygon (keeping the polygon's other fields, e.g. hasContext). */
export function polygonOf(f: any, prior: any): any {
  const g = f.geometry || { shape: 'polygon', points: [] };
  const out: any = {
    ...(prior || {}), id: f.polygonId, tag: f.defectClass, sensitive: String(Number(f.severity) || 0),
    polygon: { ...(prior?.polygon || {}), points: (g.points || []).map((n: number) => String(Math.round(n * 100) / 100)),
               closedType: g.shape === 'circle' ? 'polygon' : g.shape },
    note: f.note || '', rev: Number(f.rev) || 0, hasContext: prior?.hasContext || false,
    fromFinding: true,   // written from a finding, which exists whenever this is written (see syncAnnotationFindings)
    lastModifiedBy: f.updatedByName ? { uid: f.updatedBy || null, displayName: f.updatedByName } : (prior?.lastModifiedBy || null),
  };
  if (g.shape === 'circle' && g.circle) { out.circle = g.circle; } else { delete out.circle; }
  return out;
}

const polygonsOf = (a: any) => [
  ...(a?.polygons || []).map((p: any) => ({ ...p, kind: 'visual' })),
  ...(a?.thermalPolygons || []).map((p: any) => ({ ...p, kind: 'thermal' })),
].filter(p => p && p.id && p.tag);

/** A value as text whatever order its keys are in (Postgres keeps an object's keys in an order of its own). */
function canonical(v: any): string {
  const sorted = (x: any): any => Array.isArray(x) ? x.map(sorted)
    : x && typeof x === 'object' ? Object.keys(x).sort().reduce((o: any, k) => { if (x[k] !== undefined) { o[k] = sorted(x[k]); } return o; }, {}) : x;
  return JSON.stringify(sorted(plainJson(v))) ?? 'undefined';
}

/** An annotation's findings, made or changed from its polygons; findings whose polygon is gone are removed. How many
 *  findings it has. */
/** A sealed inspection with no amendment open: its findings stay as sealed (the security review of 2026-11-30, I1). */
export const sealedShut = (project: any): boolean => !!project?.sealed && project?.amendment?.status !== 'open';

export async function syncAnnotationFindings(store: Store, annotationId: string, annotation: any | undefined): Promise<number> {
  const db = store.records;
  const existing = await db.list('findings', { annotationId });
  const polygons = annotation ? polygonsOf(annotation) : [];
  const image = annotation?.imageId ? await db.get('images', annotation.imageId) : null;
  const project = image?.projectId ? await store.project(image.projectId) : null;
  // a sealed inspection's findings are neither changed nor removed by its annotations changing
  const sealedProject = project || (existing[0]?.projectId ? await store.project(existing[0].projectId) : null);
  if (sealedShut(sealedProject)) {
    console.warn('findings of a sealed inspection kept as sealed:', annotationId);
    return existing.length;
  }
  const keep = new Set<string>();

  if (image && project && polygons.length) {
    const assetId = image.assetId || project.assetId;
    const asset = (await store.asset(assetId)) || {};
    const linkedTags = await linkedTagIds(store, assetId, image.projectId, annotation.imageId);
    const classes = await classInfo(store, image.projectId);
    const scale = scaleOfEvidence(await db.get('evidence', `images_${annotation.imageId}`));
    // each finding read and written in one transaction with the annotation as it is now
    await Promise.all(polygons.map(seen => db.transaction(async tx => {
      const id = `${annotationId}_${seen.id}`;
      const [a, prior] = await Promise.all([tx.get('annotations', annotationId), tx.get('findings', id)]);
      const list = seen.kind === 'thermal' ? a?.thermalPolygons : a?.polygons;
      const current = (Array.isArray(list) ? list : []).find((q: any) => q && q.id === seen.id);
      if (!current || !current.tag) { return; }   // gone from the annotation since: not kept, so removed below
      // a polygon written from a finding whose finding is gone: the finding was removed and its polygon is on its way out
      if (!prior && current.fromFinding) { return; }
      keep.add(id);
      const p = { ...current, kind: seen.kind };
      const manual: string[] = prior?.manualTagIds || [];
      const excluded: string[] = prior?.excludedTagIds || [];
      const severity = Number(p.sensitive) || 0;
      // a review workspace edit that isn't in the annotation yet keeps its content
      const ahead = prior && prior.updatedVia === 'workspace' && (Number(prior.rev) || 0) > (Number(p.rev) || 0);
      const content = ahead ? {} : {
        defectClass: p.tag, severity, severityLabel: classes[p.tag]?.levels[severity]?.label || '',
        condition: classes[p.tag]?.levels[severity]?.condition || null,
        classKey: classes[p.tag]?.classKey || null, standardClassKey: classes[p.tag]?.standardClassKey || null,
        geometry: geometryOf(p), measurements: measureGeometry(geometryOf(p), scale), note: p.note || '', confidence: p.confidence ?? null,
        rev: Number(p.rev) || Number(prior?.rev) || 0,
      };
      const next: any = {
        assetId, domain: project.domain || asset.domain || null, companyId: project.companyId || asset.companyId || null,
        projectId: image.projectId, inspectionDate: project.inspectionDate || null,
        imageId: annotation.imageId, annotationId, polygonId: p.id, kind: p.kind, evidenceId: `images_${annotation.imageId}`,
        ...content,
        assetTagIds: tagsOf([...linkedTags, ...plantTagIdsOf(prior?.module)], manual, excluded), manualTagIds: manual, excludedTagIds: excluded,
        status: prior?.status || 'open', createdBy: p.lastModifiedBy?.uid || prior?.createdBy || null,
        createdAt: prior?.createdAt || store.now(),
        // an AI proposal keeps where it came from (engine, model, version, what it proposed): the AI plan F1
        ...(p.ai && !prior?.ai ? { ai: p.ai } : {}),
        inAnnotation: true, updatedVia: 'sync', origin: prior?.origin || (p.ai || p.aiEngineGenerated ? 'ai' : 'annotation'), reviewStatus: prior?.reviewStatus || 'unreviewed',
      };
      // nothing of it changed (the annotation changed for another of its polygons): not written again. Each write runs
      // the finding's jobs, and an image with hundreds of findings would rewrite them all on every polygon's change.
      // A finding the workspace changed last stays so marked (updatedVia), as the annotation holds what it holds.
      const same = (k: string) => k === 'updatedVia' || canonical(prior?.[k]) === canonical(next[k]);
      if (prior && Object.keys(next).every(same)) { return; }
      tx.set('findings', id, { ...next, updatedAt: store.now() }, { merge: true });
    })));
  }
  // findings whose polygon is gone from the annotation as it is now (a polygon added since keeps its finding); a finding
  // the workspace has just made isn't in the annotation yet
  const now = await db.get('annotations', annotationId);
  const present = new Set(polygonsOf(now).map((q: any) => `${annotationId}_${q.id}`));
  for (const f of existing) {
    if (!keep.has(f.id) && !present.has(f.id) && f.inAnnotation !== false) { await db.remove('findings', f.id); }
  }
  return keep.size;
}

/** Take polygons out of an image's annotation (a scan's replaced findings), so the annotation can't bring them back. */
export async function dropPolygons(store: Store, annotationId: string, kind: 'visual' | 'thermal', polygonIds: string[]): Promise<void> {
  if (!annotationId || !polygonIds.length) { return; }
  const list = kind === 'thermal' ? 'thermalPolygons' : 'polygons';
  await store.records.transaction(async tx => {
    const a = await tx.get('annotations', annotationId);
    if (!a || !Array.isArray(a[list])) { return; }
    const kept = a[list].filter((p: any) => !(p && polygonIds.includes(p.id)));
    if (kept.length !== a[list].length) { tx.update('annotations', annotationId, { [list]: kept }); }
  });
}

/** Bring an inspection's findings in line with its defect classes (levels, keys). How many changed. */
export async function refreshInspectionSeverities(store: Store, projectId: string): Promise<number> {
  const [classes, findings] = await Promise.all([classInfo(store, projectId), store.records.list('findings', { projectId })]);
  let changed = 0;
  for (const f of findings) {
    const c = classes[f.defectClass];
    const level = c?.levels[Number(f.severity) || 0];
    const next = { severityLabel: level?.label || '', condition: level?.condition || null, classKey: c?.classKey || null, standardClassKey: c?.standardClassKey || null };
    if ((f.severityLabel || '') === next.severityLabel && (f.condition ?? null) === next.condition && (f.classKey ?? null) === next.classKey
        && (f.standardClassKey ?? null) === next.standardClassKey) { continue; }
    await store.records.update('findings', f.id, () => ({ ...next, updatedAt: store.now() }));
    changed++;
  }
  return changed;
}

/** Remove the findings on these images or videos (each removal also takes the finding out of its annotation and the
 *  summaries); how many went. */
export async function dropFindingsOf(store: Store, ids: string[]): Promise<number> {
  let n = 0;
  for (const id of ids) {
    for (const f of await store.records.list('findings', { imageId: id })) {
      if (sealedShut(f.projectId ? await store.project(f.projectId) : null)) { continue; }   // a sealed inspection's stay
      await store.records.remove('findings', f.id); n++;
    }
  }
  return n;
}

// ---------- handlers

/** A finding changed in the review workspace (or removed): write it into its image's annotation. */
export const findingToAnnotation: Handler = {
  name: 'finding-to-annotation', kind: 'findings', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const before: any = c.before, after: any = c.after;
    const f = after || before;
    if (!f?.annotationId || !f.polygonId) { return; }
    if (after && (after.updatedVia !== 'workspace' || (before && (Number(before.rev) || 0) === (Number(after.rev) || 0) && before.inAnnotation !== false))) {
      return;   // from the annotation, or only review fields changed
    }
    const list = f.kind === 'thermal' ? 'thermalPolygons' : 'polygons';
    await store.records.transaction(async tx => {
      // the finding as it is now: an edit's run arriving after the finding was removed must not put its polygon back
      const [a, latest] = await Promise.all([tx.get('annotations', f.annotationId), tx.get('findings', c.id)]);
      const polygons: any[] = Array.isArray(a?.[list]) ? [...a![list]] : [];
      const i = polygons.findIndex(p => p && p.id === f.polygonId);
      if (!after) {
        // removed: its polygon goes, even if a sync that began before the removal has briefly made it again
        if (i < 0) { return; }
        polygons.splice(i, 1);
      } else if (!latest) {
        return;
      } else if (i < 0) {
        polygons.push(polygonOf(latest, null));
      } else {
        polygons[i] = polygonOf(latest, polygons[i]);
      }
      tx.set('annotations', f.annotationId, { imageId: f.imageId, projectId: f.projectId, [list]: polygons }, { merge: true });
    });
  },
};

/** An annotation changed (classic canvas, AI): its findings follow, from the annotation as it is now. */
export const syncFindings: Handler = {
  name: 'sync-findings', kind: 'annotations', on: ['create', 'update', 'delete'],
  async run(store, c) { await syncAnnotationFindings(store, c.id, (await store.records.get('annotations', c.id)) || undefined); },
};

/** Images linked to or unlinked from labels: their findings' tags change. */
export const syncFindingTagsOnLink: Handler = {
  name: 'sync-finding-tags-on-link', kind: 'link-images', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const imagesOf = (data: any) => Object.values(data || {}).flatMap((v: any) => (v && Array.isArray(v.images)) ? v.images : []);
    const imageIds = Array.from(new Set([...imagesOf(c.before), ...imagesOf(c.after)])) as string[];
    for (const imageId of imageIds) {
      for (const a of await store.records.list('annotations', { imageId })) { await syncAnnotationFindings(store, a.id, a); }
    }
  },
};

/** An inspection's defect classes changed: its findings' severity labels, conditions and class keys follow. */
export const refreshFindingSeverities: Handler = {
  name: 'refresh-finding-severities', kind: 'tags', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const projectId = (c.after || c.before)?.projectId;
    const levels = (doc: any) => JSON.stringify((doc?.tags || []).map((x: any) => [x.tag, x.levels || [], x.profileClassKey || null, !!x.local, x.rollsUpTo || null]));
    if (!projectId || levels(c.before) === levels(c.after)) { return; }
    await refreshInspectionSeverities(store, projectId);
  },
};

const deletedNow = (c: RecordChange) => !c.before?.deleted && !!c.after?.deleted;

/** An image or a video removed (in Review, with its data set, or its inspection): its findings go with it. */
export const dropFindingsOfDeletedImage: Handler = {
  name: 'drop-findings-of-deleted-image', kind: 'images', on: ['update'],
  async run(store, c) { if (deletedNow(c)) { await dropFindingsOf(store, [c.id]); } },
};
export const dropFindingsOfDeletedVideo: Handler = {
  name: 'drop-findings-of-deleted-video', kind: 'videos', on: ['update'],
  async run(store, c) { if (deletedNow(c)) { await dropFindingsOf(store, [c.id]); } },
};

export const FINDINGS_HANDLERS: Handler[] = [findingToAnnotation, syncFindings, syncFindingTagsOnLink, refreshFindingSeverities,
                                             dropFindingsOfDeletedImage, dropFindingsOfDeletedVideo];
