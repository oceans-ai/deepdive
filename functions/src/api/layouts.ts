/**
 * Tags placed by hand on a plant layout (the asset's Tags & data map on its plant layout): labels kept as an image
 * drawing's are (plant_layouts/{id}/annotations/labels { label: [{ id, title, point, area? }] }), each becoming a
 * placement of the asset's tag with that name (jobs/evidence.ts syncLabels). Positions are in layout metres (the
 * layout file's coordinates plus its origin: the drawing's own), so they stay put when a new version replaces the
 * layout. The layout's own tags (stations, tables, modules) come from its structure (plantstructure.ts), not here.
 *
 *   POST   /v1/layouts/:layoutId/labels            { id?, title, point: {x, y}, area?: {x, y, w, h} }   place or move
 *   DELETE /v1/layouts/:layoutId/labels/:labelId                                                         take it off
 *
 * For those who may change the asset.
 */
import { randomUUID } from 'crypto';
import { Router } from 'express';
import { AccessError, canEditAsset } from '../access';
import { Store } from './store';
import { handler } from './http';

const bad = (message: string) => new AccessError(400, message);
const num = (v: any) => typeof v === 'number' && isFinite(v);
const labelsPath = (layoutId: string) => `plant_layouts/${layoutId}/annotations/labels`;

export function layoutsRoutes(store: Store): Router {
  const r = Router();

  const layoutFor = async (layoutId: string, uid: string) => {
    const layout = await store.records.get('plant_layouts', layoutId);
    if (!layout || layout.deleted) { throw new AccessError(404, 'This plant layout has been removed'); }
    const asset = layout.assetId ? await store.asset(layout.assetId) : null;
    if (!asset || !(await canEditAsset({ ...asset, id: layout.assetId }, uid))) { throw new AccessError(403, 'You can\'t change this asset\'s tags'); }
    return layout;
  };

  r.post('/:layoutId/labels', handler(async (req, res) => {
    const b = req.body || {}, uid = res.locals.uid;
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    if (!title || title.length > 200) { throw bad('A tag needs a name (up to 200 characters)'); }
    if (!b.point || !num(b.point.x) || !num(b.point.y)) { throw bad('Say where the tag is (point: x, y in layout metres)'); }
    const a = b.area;
    if (a && !(num(a.x) && num(a.y) && num(a.w) && num(a.h) && a.w > 0 && a.h > 0)) { throw bad('An area needs x, y, w and h (layout metres)'); }
    await layoutFor(req.params.layoutId, uid);
    let id = '';
    await store.updateLabels(labelsPath(req.params.layoutId), labels => {
      const key = title.toLowerCase();
      const existing = labels.find(l => (b.id && l.id === b.id) || String(l.title || '').trim().toLowerCase() === key);
      id = existing?.id || (typeof b.id === 'string' && b.id) || randomUUID();
      const next = { id, title, point: { x: b.point.x, y: b.point.y }, ...(a ? { area: { x: a.x, y: a.y, w: a.w, h: a.h } } : {}) };
      return [...labels.filter(l => l !== existing), next];
    });
    res.status(201).json({ id });
  }));

  r.delete('/:layoutId/labels/:labelId', handler(async (req, res) => {
    await layoutFor(req.params.layoutId, res.locals.uid);
    await store.updateLabels(labelsPath(req.params.layoutId), labels =>
      labels.some(l => l.id === req.params.labelId) ? labels.filter(l => l.id !== req.params.labelId) : null);
    res.json({ ok: true });
  }));

  return r;
}
