/**
 * Evidence over HTTP (/v1/evidence): what people change on an image's or video's record (functions/src/evidence.ts
 * makes and keeps it): its review status, its scale (a known length), a video's narration, and the tags it is at.
 *
 * Who may: people who may edit the asset (as the security rules allowed the browser before). A scale also measures
 * the image's findings again; the server notes who did what and when.
 */
import { Router } from 'express';
import { AccessError, canEditAsset } from '../access';
import { measureGeometry, scaleOfEvidence } from '../imagescale';
import { Store } from './store';
import { handler } from './http';

const REVIEW = ['unreviewed', 'reviewed', 'checked'];
const MAX_ITEMS = 2000;
const bad = (message: string) => new AccessError(400, message);
const nameOf = (u: any) => u?.displayName || [u?.firstName || u?.fistName, u?.lastName].filter(Boolean).join(' ') || u?.email || '';

const tagIdOf = (v: any) => {
  if (typeof v !== 'string' || !v || v.length > 128 || v.includes('/')) { throw bad('Say which tag'); }
  return v;
};
const idsOf = (v: any): string[] => {
  const ids = Array.isArray(v) ? Array.from(new Set(v.filter((x: any) => typeof x === 'string' && x && !x.includes('/')))) as string[] : [];
  if (!ids.length || ids.length > MAX_ITEMS) { throw bad(`Say which items (up to ${MAX_ITEMS})`); }
  return ids;
};
const tagChange = (cur: any, tagId: string, action: 'link' | 'unlink', uid: string) => {
  const manual: string[] = cur.manualTagIds || [], excluded: string[] = cur.excludedTagIds || [];
  return action === 'link'
    ? { manualTagIds: Array.from(new Set([...manual, tagId])), excludedTagIds: excluded.filter(t => t !== tagId), updatedBy: uid }
    : { manualTagIds: manual.filter(t => t !== tagId), excludedTagIds: Array.from(new Set([...excluded, tagId])), updatedBy: uid };
};

export function evidenceRoutes(store: Store): Router {
  const r = Router();
  const db = store.records;

  /** The records, if the caller may edit each one's asset (403 naming none of them otherwise). */
  async function editable(ids: string[], uid: string): Promise<any[]> {
    const list = await Promise.all(ids.map(id => db.get('evidence', id)));
    if (list.some(e => !e)) { throw new AccessError(404, ids.length === 1 ? 'Not found' : 'Some of the items have been removed'); }
    const allowed = new Map<string, Promise<boolean>>();
    for (const e of list) {
      if (!allowed.has(e!.assetId)) { allowed.set(e!.assetId, store.asset(e!.assetId).then(a => canEditAsset(a, uid))); }
      if (!(await allowed.get(e!.assetId))) { throw new AccessError(403, 'You can\'t change items of this asset'); }
    }
    return list;
  }

  // Change one: any of { reviewStatus, scale: mm per pixel | null, narration: text (a video's) }.
  r.patch('/:id', handler(async (req, res) => {
    const b = req.body || {};
    const unknown = Object.keys(b).filter(k => !['reviewStatus', 'scale', 'narration'].includes(k));
    if (unknown.length) { throw bad(`These can't be changed here: ${unknown.join(', ')}`); }
    if (!Object.keys(b).length) { throw bad('Nothing to change'); }
    const uid = res.locals.uid;
    const [e] = await editable([req.params.id], uid);
    const set: any = { updatedBy: uid };
    if ('reviewStatus' in b) {
      if (!REVIEW.includes(b.reviewStatus)) { throw bad('Review status is unreviewed, reviewed or checked'); }
      Object.assign(set, { reviewStatus: b.reviewStatus, reviewedBy: uid, reviewedAt: store.now() });
    }
    const name = 'scale' in b || 'narration' in b ? nameOf(await store.user(uid)) : '';
    if ('scale' in b) {
      if (e.source?.collection !== 'images') { throw bad('Only an image has a scale'); }
      if (b.scale !== null && !(typeof b.scale === 'number' && Number.isFinite(b.scale) && b.scale > 0 && b.scale < 1e6)) { throw bad('A scale is millimetres per pixel'); }
      set.scale = b.scale === null ? null : { mmPerPx: b.scale, by: uid, byName: name, at: new Date() };
    }
    if ('narration' in b) {
      if (e.kind !== 'video') { throw bad('Only a video has a narration'); }
      if (typeof b.narration !== 'string' || b.narration.length > 20000) { throw bad('A narration is text'); }
      set.narration = b.narration.trim() ? { text: b.narration.trim(), byName: name, at: new Date() } : null;
    }
    await db.update('evidence', e.id, () => set);
    const changed = 'scale' in set ? await store.remeasure(e.source.id, scaleOfEvidence({ ...e, scale: set.scale })) : undefined;
    res.json({ ok: true, ...(changed !== undefined ? { remeasured: changed } : {}) });
  }));

  // Measurements made with Review's measuring tool, saved on the image (the industry packs plan, P2): { points:
  // [x1, y1, x2, y2] in the image's medium copy's pixels, label }; their length in mm by the image's scale (when it
  // has one), kept as measured. Reports draw them on the image's pictures.
  r.post('/:id/measurements', handler(async (req, res) => {
    const b = req.body || {};
    const pts = Array.isArray(b.points) ? b.points.map(Number) : [];
    if (pts.length !== 4 || !pts.every((v: number) => Number.isFinite(v) && v >= -100000 && v <= 100000)) { throw bad('A measurement is a line: points [x1, y1, x2, y2]'); }
    const label = typeof b.label === 'string' ? b.label.trim().slice(0, 80) : '';
    const uid = res.locals.uid;
    const [e] = await editable([req.params.id], uid);
    if (e.source?.collection !== 'images') { throw bad('Only an image keeps measurements'); }
    if ((e.savedMeasurements || []).length >= 50) { throw bad('Up to 50 measurements on an image'); }
    const m = measureGeometry({ shape: 'line', points: pts }, scaleOfEvidence(e));
    const one = { id: Math.random().toString(36).slice(2, 10), points: pts, label, lengthPx: m.lengthPx ?? null, lengthMm: m.lengthMm ?? null,
                  scaleSource: m.scaleSource || null, by: uid, byName: nameOf(await store.user(uid)), at: new Date().toISOString() };
    await db.update('evidence', e.id, cur => ({ savedMeasurements: [...(cur.savedMeasurements || []), one], updatedBy: uid }));
    res.json({ ok: true, measurement: one });
  }));
  r.delete('/:id/measurements/:mid', handler(async (req, res) => {
    const uid = res.locals.uid;
    const [e] = await editable([req.params.id], uid);
    if (!(e.savedMeasurements || []).some((m: any) => m.id === req.params.mid)) { throw new AccessError(404, 'No such measurement'); }
    await db.update('evidence', e.id, cur => ({ savedMeasurements: (cur.savedMeasurements || []).filter((m: any) => m.id !== req.params.mid), updatedBy: uid }));
    res.json({ ok: true });
  }));

  // Put one at a tag or take it off one: { tagId, action: 'link' | 'unlink' }.
  r.post('/:id/tags', handler(async (req, res) => {
    const tagId = tagIdOf(req.body?.tagId), action = req.body?.action;
    if (!['link', 'unlink'].includes(action)) { throw bad('Link or unlink'); }
    const [e] = await editable([req.params.id], res.locals.uid);
    await db.update('evidence', e.id, cur => tagChange(cur, tagId, action, res.locals.uid));
    res.json({ ok: true });
  }));

  // Many at once: { ids, status } reviewed; { ids, tagId } put at a tag.
  r.post('/review', handler(async (req, res) => {
    const ids = idsOf(req.body?.ids), status = req.body?.status;
    if (!REVIEW.includes(status)) { throw bad('Review status is unreviewed, reviewed or checked'); }
    await editable(ids, res.locals.uid);
    await db.updateMany('evidence', ids, { reviewStatus: status, reviewedBy: res.locals.uid, reviewedAt: store.now(), updatedBy: res.locals.uid });
    res.json({ ok: true, changed: ids.length });
  }));

  r.post('/tags', handler(async (req, res) => {
    const ids = idsOf(req.body?.ids), tagId = tagIdOf(req.body?.tagId);
    await editable(ids, res.locals.uid);
    for (let i = 0; i < ids.length; i += 50) {
      await Promise.all(ids.slice(i, i + 50).map(id => db.update('evidence', id, cur => tagChange(cur, tagId, 'link', res.locals.uid))));
    }
    res.json({ ok: true, changed: ids.length });
  }));

  return r;
}
