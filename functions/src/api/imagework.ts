/**
 * The older image screens' records, through the API: an image's annotations record (narration; removing a marked shape), its history,
 * the inspection's image groups, image relations and timelines, and video frames.
 *
 *   POST   /v1/images/:id/narration                 { narration, isGroupNarration?, groupNarration? }
 *   POST   /v1/images/:id/annotations/remove        { polygonId }   a marked shape removed (its finding follows)
 *   POST   /v1/images/video-frames                  { images: [{ imageId, videoId, frame, logFrame }] }   frames of videos
 *   POST   /v1/inspections/:id/history              { imageIds, action, type, reference? }
 *   PATCH  /v1/inspections/:id/image-groups/:gid    { add?: [imageIds], remove?: [imageIds], groupName? }
 *   DELETE /v1/inspections/:id/image-groups/:gid
 *   POST   /v1/inspections/:id/relations/remove     { parentImagePath, childImagePath }
 *   PUT    /v1/inspections/:id/timelines            { keyImageId, valueImageId, title, keyProjectInspectionDate,
 *                                                     valueProjectInspectionDate }   one per pair of images
 *
 * For those who may change the image's inspection.
 */
import { assertOpen } from './seals';
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';
import { projectFor } from './guards';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const text = (v: any, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const K = (k: string) => k as any;

/** The image, when the caller may change its inspection. */
async function imageFor(store: Store, id: string, uid: string): Promise<Doc> {
  const image = okId(id) ? await store.records.get('images', id) : null;
  if (!image) { throw new AccessError(404, 'Not found'); }
  await projectFor(store, image.projectId, uid, true);
  return image;
}

async function annotationsOf(store: Store, image: Doc): Promise<Doc | null> {
  return (await store.records.list(K('annotations'), { imageId: image.id }))[0] || null;
}

export async function narrate(store: Store, uid: string, id: string, b: any) {
  const image = await imageFor(store, id, uid);
  const me = await store.records.get('users', uid);
  const set = {
    narration: text(b?.narration, 20000), narrationModifiedBy: { displayName: me?.displayName || '', email: me?.email || '', uid },
    isGroupNarration: !!b?.isGroupNarration, groupNarration: Array.isArray(b?.groupNarration) ? fromWire(b.groupNarration).slice(0, 500) : [],
  };
  const a = await annotationsOf(store, image);
  if (a) { await store.records.update(K('annotations'), a.id, () => set); } else {
    await store.records.add(K('annotations'), { imageId: image.id, projectId: image.projectId, ...set });
  }
  return { ok: true };
}

export async function removeShape(store: Store, uid: string, id: string, b: any) {
  const image = await imageFor(store, id, uid);
  if (typeof b?.polygonId !== 'string' || !b.polygonId) { throw bad('Which shape (polygonId)'); }
  const a = await annotationsOf(store, image);
  if (!a) { return { removed: false }; }
  // (a sealed inspection's finding stays as sealed unless an amendment names it: the security review of 2026-11-30, I1)
  assertOpen(image.projectId ? await store.project(image.projectId) : null, { kind: 'finding', id: `${a.id}_${b.polygonId}` });
  let removed = false;
  await store.records.update(K('annotations'), a.id, cur => {
    const polygons = Array.isArray(cur.polygons) ? cur.polygons : [];
    const next = polygons.filter((p: any) => p?.id !== b.polygonId);
    removed = next.length !== polygons.length;
    return removed ? { polygons: next } : null;
  });
  return { removed };
}

export async function videoFrames(store: Store, uid: string, b: any) {
  const items: any[] = Array.isArray(b?.images) ? b.images : [];
  if (!items.length || items.length > 2000) { throw bad('images: a list'); }
  const checked = new Set<string>();
  for (const it of items) {
    if (!okId(it?.imageId) || !okId(it?.videoId)) { throw bad('Each: { imageId, videoId, frame, logFrame }'); }
    const image = await store.records.get('images', it.imageId);
    if (!image) { throw new AccessError(404, `No image ${it.imageId}`); }
    if (!checked.has(image.projectId)) { await projectFor(store, image.projectId, uid, true); checked.add(image.projectId); }
  }
  await store.records.transaction(async tx => {
    items.forEach(it => tx.update('images', it.imageId, { frame: fromWire(it.frame ?? null), videoId: it.videoId, logFrame: fromWire(it.logFrame ?? null) }));
  });
  return { changed: items.length };
}

export async function history(store: Store, uid: string, projectId: string, b: any) {
  await projectFor(store, projectId, uid, true);
  const ids: string[] = Array.isArray(b?.imageIds) ? b.imageIds : [];
  if (!ids.length || ids.length > 500 || ids.some(i => !okId(i))) { throw bad('imageIds: a list'); }
  for (const imageId of ids) {
    const image = await store.records.get('images', imageId);
    if (!image || image.projectId !== projectId) { continue; }     // only the inspection's own images
    await store.records.add(K('history'), { imageId, userId: uid, date: new Date(), projectId, action: text(b.action, 100),
                                            type: text(b.type, 100), reference: fromWire(b.reference ?? null) });
  }
  return { ok: true };
}

export async function changeGroup(store: Store, uid: string, projectId: string, gid: string, b: any) {
  await projectFor(store, projectId, uid, true);
  const add: string[] = Array.isArray(b?.add) ? b.add.filter(okId) : [];
  const remove: string[] = Array.isArray(b?.remove) ? b.remove.filter(okId) : [];
  const before = okId(gid) ? await store.updateProjectChild(projectId, 'image_groups', gid, cur => {
    const images = Array.from(new Set([...(cur.images || []), ...add])).filter(i => !remove.includes(i));
    return { images, ...(b?.groupName !== undefined ? { groupName: text(b.groupName, 300) } : {}) };
  }) : null;
  if (!before) { throw new AccessError(404, 'Not found'); }
  return { ok: true };
}

export async function removeGroup(store: Store, uid: string, projectId: string, gid: string) {
  await projectFor(store, projectId, uid, true);
  if (!okId(gid) || !(await store.projectChild(projectId, 'image_groups', gid))) { throw new AccessError(404, 'Not found'); }
  await store.removeProjectChild(projectId, 'image_groups', gid);
  return { ok: true };
}

export async function removeRelation(store: Store, uid: string, projectId: string, b: any) {
  await projectFor(store, projectId, uid, true);
  const parent = text(b?.parentImagePath, 1000), child = text(b?.childImagePath, 1000);
  if (!parent || !child) { throw bad('Which relation (parentImagePath, childImagePath)'); }
  const gone = (await store.projectChildren(projectId, 'relations')).filter(r => r.parentImagePath === parent && r.childImagePath === child);
  for (const r of gone) { await store.removeProjectChild(projectId, 'relations', r.id); }
  return { removed: gone.length };
}

export async function putTimeline(store: Store, uid: string, projectId: string, b: any) {
  await projectFor(store, projectId, uid, true);
  if (!okId(b?.keyImageId) || !okId(b?.valueImageId)) { throw bad('Which images (keyImageId, valueImageId)'); }
  const date = (v: any) => { const d = new Date(fromWire(v)); return isNaN(d.getTime()) ? null : d; };
  const set = { createdBy: uid, keyImageId: b.keyImageId, valueImageId: b.valueImageId, title: text(b.title, 300),
                keyProjectInspectionDate: date(b.keyProjectInspectionDate), valueProjectInspectionDate: date(b.valueProjectInspectionDate) };
  const existing = (await store.projectChildren(projectId, 'timelines')).find(t => t.keyImageId === b.keyImageId && t.valueImageId === b.valueImageId);
  if (existing) { await store.updateProjectChild(projectId, 'timelines', existing.id, () => set); return { id: existing.id }; }
  return { id: await store.addProjectChild(projectId, 'timelines', { ...set, projectId }) };
}

export function imageWorkRoutes(store: Store) {
  const images = Router(), inspections = Router();
  const uid = (res: any): string => res.locals.uid;
  images.post('/video-frames', handler(async (req, res) => { res.json(await videoFrames(store, uid(res), req.body)); }));
  images.post('/:id/narration', handler(async (req, res) => { res.json(await narrate(store, uid(res), req.params.id, req.body)); }));
  images.post('/:id/annotations/remove', handler(async (req, res) => { res.json(await removeShape(store, uid(res), req.params.id, req.body)); }));
  inspections.post('/:id/history', handler(async (req, res) => { res.json(await history(store, uid(res), req.params.id, req.body)); }));
  inspections.patch('/:id/image-groups/:gid', handler(async (req, res) => { res.json(await changeGroup(store, uid(res), req.params.id, req.params.gid, req.body)); }));
  inspections.delete('/:id/image-groups/:gid', handler(async (req, res) => { res.json(await removeGroup(store, uid(res), req.params.id, req.params.gid)); }));
  inspections.post('/:id/relations/remove', handler(async (req, res) => { res.json(await removeRelation(store, uid(res), req.params.id, req.body)); }));
  inspections.put('/:id/timelines', handler(async (req, res) => { res.json(await putTimeline(store, uid(res), req.params.id, req.body)); }));
  return { images, inspections };
}
