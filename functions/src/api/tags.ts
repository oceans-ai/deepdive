/**
 * Merging two tags that are the same thing (e.g. one made by hand before the plant layout's structure made its own):
 *
 *   POST /v1/tags/:id/merge  { into }
 *
 * The tag's placements (on drawings, models and the plant layout) join the other's, the findings and images at it
 * (linked, chosen or excluded) are at the other instead, the tags under it move under the other, and it is removed.
 * The jobs then work the rest out as for any change: tags from links follow the placements (handlers.ts), findings in
 * an area drawn on the plant layout follow the area (plantmodules.ts). Never automatic: by name, two different things
 * could be merged.
 *
 * For those who may change the asset. A tag the plant layout's structure made can't be merged away (the next build
 * would make it again): merge the other one into it.
 */
import { Router } from 'express';
import { AccessError, canEditAsset } from '../access';
import { Store } from './store';
import { handler } from './http';

const bad = (message: string) => new AccessError(400, message);

export function tagsRoutes(store: Store): Router {
  const r = Router();
  const db = store.records;

  r.post('/:id/merge', handler(async (req, res) => {
    const uid = res.locals.uid, into = typeof req.body?.into === 'string' ? req.body.into : '';
    const [src, dst] = await Promise.all([db.get('asset_tags', req.params.id), into ? db.get('asset_tags', into) : null]);
    if (!src) { throw new AccessError(404, 'This tag has been removed'); }
    if (!dst) { throw bad('Say which tag to merge it into (into)'); }
    if (src.id === dst.id || src.assetId !== dst.assetId) { throw bad('Merge a tag into another tag of the same asset'); }
    if (src.source === 'plant') { throw bad(`${src.name} comes from the plant layout: merge the other tag into it instead`); }
    const asset = await store.asset(src.assetId);
    if (!asset || !(await canEditAsset({ ...asset, id: src.assetId }, uid))) { throw new AccessError(403, 'You can\'t change this asset\'s tags'); }
    const tags = await db.list('asset_tags', { assetId: src.assetId });
    for (let p = dst.parentId, i = 0; p && i < 50; p = tags.find(t => t.id === p)?.parentId, i++) {
      if (p === src.id) { throw bad(`${dst.name} is inside ${src.name}: merge it the other way round`); }
    }

    // 1. its placements join the other's (the label jobs then find the other by them)
    const key = (p: any) => `${p.refType}|${p.refId}|${p.labelId}`;
    await db.update('asset_tags', dst.id, now => {
      const have = new Set((now.placements || []).map(key));
      const placements = [...(now.placements || []), ...(src.placements || []).filter((p: any) => !have.has(key(p)))];
      return { placements, refIds: Array.from(new Set(placements.map((p: any) => p.refId))), updatedAt: store.now() };
    });
    // 2. findings and images at it are at the other
    const swap = (list: any) => Array.isArray(list) && list.includes(src.id) ? Array.from(new Set(list.map((x: string) => x === src.id ? dst.id : x))) : null;
    let findings = 0, items = 0;
    for (const [kind, fields] of [['findings', ['assetTagIds', 'manualTagIds', 'excludedTagIds']], ['evidence', ['tagIds', 'manualTagIds', 'excludedTagIds']]] as const) {
      for (const d of await db.list(kind, { assetId: src.assetId })) {
        if (!fields.some(f => (d[f] || []).includes(src.id))) { continue; }
        await db.update(kind, d.id, now => {
          const set: any = {};
          fields.forEach(f => { const v = swap(now[f]); if (v) { set[f] = v; } });
          return Object.keys(set).length ? set : null;
        });
        if (kind === 'findings') { findings++; } else { items++; }
      }
    }
    // 3. the tags under it move under the other; 4. it goes
    const children = tags.filter(t => t.parentId === src.id);
    for (const c of children) { await db.update('asset_tags', c.id, () => ({ parentId: dst.id, updatedAt: store.now() })); }
    await db.remove('asset_tags', src.id);
    res.json({ ok: true, into: dst.id, findings, items, children: children.length });
  }));

  return r;
}
