/**
 * Evidence records and drawing/model label tags kept in step, as job handlers (handlers.ts explains how they run),
 * written against the store; the job queue runs them (jobs/worker.ts), and api/admin.ts's repairs call them.
 *
 * Runs can come out of order, so each works from the records as they are now, not from the change that started it:
 *   - an image's or video's evidence is rebuilt from the image or video as it is now, in a transaction with the
 *     evidence record (people's choices kept);
 *   - a drawing's or model's labels are read as they are now, so an older run can't put back a label since removed.
 */
import { randomBytes } from 'crypto';
import { autoScaleOf, scaleOfEvidence } from '../imagescale';
import { Store } from '../api/store';
import { imagePlantTags } from './plantmodules';
import { Handler, linkedTagIds, tagsOf } from './handlers';
import { same } from './same';

type Collection = 'images' | 'videos';
export const evidenceId = (collection: Collection, id: string) => `${collection}_${id}`;

// ---- EXIF

/** EXIF "2023:05:01 10:00:00" (optionally with a zone) as a Date. */
export function exifDate(v: any): Date | null {
  const m = String(v || '').match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) { return null; }
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return isNaN(d.getTime()) ? null : d;
}

/** EXIF GPS as decimal degrees: a number, "52.1234", or "52 deg 3' 4.00\" N". */
export function exifDegrees(v: any, ref?: any): number | null {
  const hemi = (h: any, n: number) => /[SW]/i.test(String(h || '').trim().charAt(0)) ? -Math.abs(n) : n;
  if (typeof v === 'number') { return hemi(ref, v); }   // a plain number takes its hemisphere from the ref too
  const s = String(v || '');
  const dms = s.match(/(\d+(?:\.\d+)?)\s*deg\s*(\d+(?:\.\d+)?)'\s*(\d+(?:\.\d+)?)"?\s*([NSEW])?/i);
  let n = dms ? +dms[1] + +dms[2] / 60 + +dms[3] / 3600 : parseFloat(s);
  if (isNaN(n)) { return null; }
  return hemi((dms && dms[4]) || ref, n);
}

export function fromExif(meta: any): { capturedAt: Date | null, device: any, geo: any } {
  const m = meta || {};
  const lat = exifDegrees(m.GPSLatitude, m.GPSLatitudeRef), lng = exifDegrees(m.GPSLongitude, m.GPSLongitudeRef);
  return {
    capturedAt: exifDate(m.DateTimeOriginal || m.CreateDate),
    device: m.Make || m.Model ? { make: String(m.Make || ''), model: String(m.Model || '') } : null,
    geo: lat != null && lng != null && (lat || lng) ? { lat, lng } : null,
  };
}

/** A stored time as a Date: a Firestore Timestamp, a Date, Postgres's {$time}, or a string. */
const toDate = (v: any): Date | null => {
  if (!v) { return null; }
  if (typeof v.toDate === 'function') { return v.toDate(); }
  if (v instanceof Date) { return v; }
  const d = new Date(typeof v === 'object' && v.$time ? v.$time : v);
  return isNaN(d.getTime()) ? null : d;
};

// ---- evidence

/** Bring one image's or video's evidence record in line with it as it is now (removed when it is gone or deleted). */
export async function syncEvidence(store: Store, collection: Collection, id: string): Promise<void> {
  const db = store.records, eid = evidenceId(collection, id);
  const source = await db.get(collection, id);
  const project = source?.projectId ? await store.project(source.projectId) : null;
  if (!source || source.deleted || !project?.assetId) {
    await db.transaction(async tx => {
      const s = await tx.get(collection, id);
      if (!s || s.deleted) { tx.remove('evidence', eid); }   // not brought back meanwhile
    });
    return;
  }
  const asset = (await store.asset(project.assetId)) || {};
  // its tags: labels it is linked to on drawings and models, and, placed on the plant layout, the plant's (the tables,
  // strings and stations it shows: plantmodules.ts imagePlantTags), as its findings are at theirs
  const linked = [...await linkedTagIds(store, project.assetId, source.projectId, id, collection),
                  ...(collection === 'images' ? await imagePlantTags(store, source).catch(() => [] as string[]) : [])];
  const camera = project.cameraModel ? { make: project.cameraType || '', model: project.cameraModel } : null;

  const changed = await db.transaction(async tx => {
    const [data, prior] = await Promise.all([tx.get(collection, id), tx.get('evidence', eid)]);
    if (!data || data.deleted || data.projectId !== source.projectId) { return null; }   // changed since: its own run follows
    const manual: string[] = prior?.manualTagIds || data.initialTagIds || [];
    const excluded: string[] = prior?.excludedTagIds || [];
    const exif = fromExif(data.metaData);
    const kind = collection === 'videos' ? 'video' : data.videoId ? 'frame' : data.parentImgId ? 'snapshot' : 'image';
    const parentId = kind === 'frame' ? evidenceId('videos', data.videoId) : kind === 'snapshot' ? evidenceId('images', data.parentImgId) : null;
    const autoScale = collection === 'images' ? autoScaleOf(data) : null;
    tx.set('evidence', eid, {
      assetId: project.assetId, domain: project.domain || asset.domain || null, companyId: project.companyId || asset.companyId || null,
      projectId: data.projectId, inspectionDate: project.inspectionDate || null,
      kind, source: { collection, id }, parentId, area: data.snapshotArea || null,
      frameTime: kind === 'frame' ? Number(data.frame ?? data.metaData?.customMetadata?.frame ?? 0) : null,
      title: data.fileName || '', fileUrl: data.fileUrl || null, folderPath: data.folderPath || null,
      thumbUrl: data.thumbFileUrl || data.mediumFileUrl || data.posterImage || null,
      capturedAt: exif.capturedAt || toDate(data.createdAt) || toDate(data.created) || prior?.capturedAt || store.now(),
      device: exif.device || camera, origin: data.origin || 'upload', geo: exif.geo,
      tagIds: tagsOf(linked, manual, excluded), manualTagIds: manual, excludedTagIds: excluded,
      narration: prior?.narration || null, findingCount: prior?.findingCount || 0,
      // placed on the plant layout: whether any panels are in view (null: not placed)
      panels: data.layout ? (data.layout.modules === 0 ? 'none' : data.layout.modules > 0 ? 'some' : null) : null,
      autoScale,
      createdAt: prior?.createdAt || store.now(), updatedAt: store.now(),
    }, { merge: true });
    // a better scale (placed on the plan after upload, placed again): the findings' sizes follow, unless people set one
    return collection === 'images' && !prior?.scale?.mmPerPx && !same(prior?.autoScale, autoScale) ? { autoScale } : null;
  });
  if (changed) { await store.remeasure(id, scaleOfEvidence(changed)); }
}

const evidenceHandler = (collection: Collection): Handler => ({
  name: `sync-${collection === 'images' ? 'image' : 'video'}-evidence`, kind: collection, on: ['create', 'update', 'delete'],
  async run(store, c) { await syncEvidence(store, collection, c.id); },
});
/** An image or video made, changed or removed: its evidence record follows. */
export const syncImageEvidence = evidenceHandler('images');
export const syncVideoEvidence = evidenceHandler('videos');

/** Images and videos linked to or unlinked from labels: their tags change. */
export const syncEvidenceTagsOnLink: Handler = {
  name: 'sync-evidence-tags-on-link', kind: 'link-images', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const of = (data: any, type: Collection) => Object.values(data || {}).flatMap((v: any) => (v && Array.isArray(v[type])) ? v[type] : []);
    for (const type of ['images', 'videos'] as Collection[]) {
      const ids = Array.from(new Set([...of(c.before, type), ...of(c.after, type)])) as string[];
      for (const id of ids) {
        const e = await store.records.get('evidence', evidenceId(type, id));
        if (!e) { await syncEvidence(store, type, id); continue; }
        const img = type === 'images' ? await store.records.get('images', id) : null;
        const linked = [...await linkedTagIds(store, e.assetId, e.projectId, id, type), ...(img ? await imagePlantTags(store, img).catch(() => [] as string[]) : [])];
        await store.records.update('evidence', e.id, now => {
          const tagIds = tagsOf(linked, now.manualTagIds || [], now.excludedTagIds || []);
          return same(tagIds, now.tagIds) ? null : { tagIds };
        });
      }
    }
  },
};

/** An image's annotation: its narration and how many findings are marked on it, from the annotation as it is now. */
export const syncEvidenceFromAnnotation: Handler = {
  name: 'sync-evidence-from-annotation', kind: 'annotations', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const imageId = (c.after || c.before)?.imageId;
    if (!imageId) { return; }
    await store.records.transaction(async tx => {
      const [a, e] = await Promise.all([tx.get('annotations', c.id), tx.get('evidence', evidenceId('images', imageId))]);
      if (!e) { return; }
      const now = a && a.imageId === imageId ? a : null;
      const text = String(now?.narration || '').trim();
      const narration = text ? { text, byName: now?.narrationModifiedBy?.displayName || '', at: now?.narrationModifiedAt || e.narration?.at || store.now() } : null;
      const findingCount = (now?.polygons || []).filter((p: any) => p && p.tag && p.tag !== 'context').length;
      const narrationSame = (!narration && !e.narration) || (narration && e.narration && narration.text === e.narration.text && narration.byName === e.narration.byName);
      if (narrationSame && findingCount === (e.findingCount || 0)) { return; }
      tx.update('evidence', e.id, { narration: narrationSame ? e.narration : narration, findingCount });
    });
  },
};

// ---- label tags (tags.ts describes asset tags and their placements)

/** Where labels are placed: an image drawing, a 3D model, or a plant layout (placed by hand on it, in layout metres:
 *  the drawing's own coordinates, so a placement stays where it is when a new version of the layout replaces it). */
export type RefType = 'drawing' | 'model' | 'layout';
export const REF_COLLECTION = { drawing: 'technical-drawing', model: 'models', layout: 'plant_layouts' } as const;
/** Where a drawing's or model's labels are kept (the id of their 'labels' record). */
export const labelsPath = (refType: RefType, refId: string) => `${REF_COLLECTION[refType]}/${refId}/annotations/labels`;
/** The drawing or model a labels path belongs to. */
export function refOfLabels(path: string): { refType: RefType, refId: string } | null {
  const m = String(path || '').match(/^(technical-drawing|models|plant_layouts)\/([^/]+)\/annotations\/labels$/);
  return m ? { refType: m[1] === 'models' ? 'model' : m[1] === 'plant_layouts' ? 'layout' : 'drawing', refId: m[2] } : null;
}

export const nameKey = (name: any) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
const refIdsOf = (placements: any[]) => Array.from(new Set((placements || []).map((p: any) => p.refId)));
const newId = () => randomBytes(15).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 20).padEnd(20, '0');

function placementOf(refType: RefType, refId: string, label: any) {
  const p: any = { refType, refId, labelId: label.id };
  if (label.point) { p.point = { x: Number(label.point.x), y: Number(label.point.y) }; }
  if (label.area) { p.area = { x: Number(label.area.x), y: Number(label.area.y), w: Number(label.area.w), h: Number(label.area.h) }; }
  if (Array.isArray(label.point3d)) { p.point3d = label.point3d.map(Number); }
  // Firestore has no nested arrays: polygon points are {xyz: [x, y, z]}
  if (Array.isArray(label.polygon3d)) { p.polygon3d = label.polygon3d.map((q: any) => ({ xyz: (q.xyz || q).map(Number) })); }
  if (label.camPos) { p.camPos = label.camPos; }
  if (label.lookAt) { p.lookAt = label.lookAt; }
  return p;
}

/** A drawing or model that no longer exists: remove its placements from every tag. How many tags changed. */
export async function dropPlacementsOf(store: Store, refId: string): Promise<number> {
  let n = 0;
  for (const t of await store.records.list('asset_tags', { refIds: { $contains: refId } })) {
    await store.records.update('asset_tags', t.id, now => {
      const placements = (now.placements || []).filter((p: any) => p.refId !== refId);
      if (placements.length === (now.placements || []).length) { return null; }
      n++;
      return { placements, refIds: refIdsOf(placements), updatedAt: store.now() };
    });
  }
  return n;
}

/** Bring the asset's tags in step with the labels on one drawing or model as they are now. */
export async function syncLabels(store: Store, refType: RefType, refId: string): Promise<{ created: number, updated: number }> {
  const db = store.records;
  const ref = await db.get(REF_COLLECTION[refType], refId);
  if (!ref?.assetId) { return { created: 0, updated: await dropPlacementsOf(store, refId) }; }
  const labels = (await store.labels(labelsPath(refType, refId)))?.label || [];
  const asset = (await store.asset(ref.assetId)) || {};
  const tags = (await db.list('asset_tags', { assetId: ref.assetId })).map(t => ({ id: t.id, data: t as any, isNew: false }));
  const valid = (Array.isArray(labels) ? labels : []).filter((l: any) => l && l.id && nameKey(l.title));
  const writes = new Map<string, any>();
  let created = 0, updated = 0;

  for (const label of valid) {
    const placement = placementOf(refType, refId, label);
    const samePlacement = (p: any) => p.refType === refType && p.refId === refId && p.labelId === label.id;
    const existing = tags.find(t => (t.data.placements || []).some(samePlacement))
      || tags.find(t => t.data.nameKey === nameKey(label.title));
    if (existing) {
      const others = (existing.data.placements || []).filter((p: any) => !samePlacement(p));
      const placements = [...others, placement];
      const update: any = { placements, refIds: refIdsOf(placements), updatedAt: store.now() };
      // a renamed label renames its tag when the tag has no other placements
      if (others.length === 0 && existing.data.nameKey !== nameKey(label.title)) {
        update.name = String(label.title).trim(); update.nameKey = nameKey(label.title);
      }
      if (!same(existing.data.placements, placements) || update.name) {
        existing.data = { ...existing.data, ...update };
        writes.set(existing.id, existing.isNew ? existing.data : { ...(writes.get(existing.id) || {}), ...update });
        if (!existing.isNew) { updated++; }
      }
    } else {
      const id = newId();
      const data = {
        assetId: ref.assetId, domain: asset.domain || null, companyId: asset.companyId || null,
        name: String(label.title).trim(), nameKey: nameKey(label.title), kind: 'point', parentId: null,
        code: '', description: '', placements: [placement], refIds: [refId], streams: [{ type: 'findings' }],
        source: 'label', createdAt: store.now(), updatedAt: store.now(),
      };
      tags.push({ id, data, isNew: true });
      writes.set(id, data);
      created++;
    }
  }
  // labels removed from this drawing or model: drop their placements (the tag itself stays)
  const labelIds = new Set(valid.map((l: any) => l.id));
  for (const t of tags) {
    const kept = (t.data.placements || []).filter((p: any) => !(p.refType === refType && p.refId === refId && !labelIds.has(p.labelId)));
    if (kept.length !== (t.data.placements || []).length) {
      const update = { placements: kept, refIds: refIdsOf(kept), updatedAt: store.now() };
      t.data = { ...t.data, ...update };
      writes.set(t.id, t.isNew ? t.data : { ...(writes.get(t.id) || {}), ...update });
      if (!t.isNew) { updated++; }
    }
  }
  if (writes.size) {
    const isNew = new Set(tags.filter(t => t.isNew).map(t => t.id));
    await db.transaction(async tx => {
      writes.forEach((set, id) => isNew.has(id) ? tx.set('asset_tags', id, set) : tx.update('asset_tags', id, set));
    });
  }
  return { created, updated };
}

/** Labels placed, moved, renamed or removed on a drawing or model (the 'labels' record, named by its path). */
export const syncLabelTags: Handler = {
  name: 'sync-label-tags', kind: 'labels', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const r = refOfLabels(c.id);
    if (r) { await syncLabels(store, r.refType, r.refId); }
  },
};

const dropPlacements = (kind: 'technical-drawing' | 'models'): Handler => ({
  name: `drop-${kind === 'models' ? 'model' : 'drawing'}-placements`, kind, on: ['delete'],
  async run(store, c) { await dropPlacementsOf(store, c.id); },
});
/** A drawing or model removed: its labels' placements go with it. */
export const dropDrawingPlacements = dropPlacements('technical-drawing');
export const dropModelPlacements = dropPlacements('models');

export const EVIDENCE_HANDLERS: Handler[] = [
  syncImageEvidence, syncVideoEvidence, syncEvidenceTagsOnLink, syncEvidenceFromAnnotation,
  syncLabelTags, dropDrawingPlacements, dropModelPlacements,
];
