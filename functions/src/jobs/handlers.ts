/**
 * Jobs that follow changes to records. The database records each change in an outbox (worker.ts), and the job queue
 * (pg-boss) runs the handlers subscribed to its kind, retrying a failed run. Each handler is written against the API's
 * store (api/store.ts). Handlers may run more than once for a change, and changes may come out of order, so each one
 * works from the record as it is now (in a transaction) and is safe to repeat. worker.ts lists them.
 */
import { Doc, Store } from '../api/store';

/** A change to a record: before and after (null when it didn't exist, or no longer does). */
export interface RecordChange { kind: string; id: string; before: Doc | null; after: Doc | null; }

export interface Handler {
  /** Its queue's name. */
  name: string;
  /** The kind of record it follows. */
  kind: string;
  /** Which changes: a record made, changed, removed. */
  on: ('create' | 'update' | 'delete')[];
  run(store: Store, change: RecordChange): Promise<void>;
}

/** The handler for a change, or nothing when it doesn't follow that kind of change. */
export function applies(h: Handler, c: RecordChange): boolean {
  const op = !c.before ? 'create' : !c.after ? 'delete' : 'update';
  return h.kind === c.kind && h.on.includes(op);
}

// ---- tags

/** A finding's or an item's tags: those linked, plus those chosen, minus those unlinked. */
export function tagsOf(linked: string[], manual: string[], excluded: string[]): string[] {
  return Array.from(new Set([...linked, ...manual])).filter(id => !excluded.includes(id));
}

/** The tags of a plant module a finding is on (its own, its table's, tracker's and so on, and the areas drawn by hand on
 *  the plant layout that hold it), unless it is outside. */
export function plantTagIdsOf(module: any): string[] {
  return module && !module.outside ? [...(module.tagIds || []), ...(module.tag ? [module.tag] : []), ...(module.areas || [])] : [];
}

/** Tag ids for an image (or a video): labels it is linked to on the asset's drawings and models, in this inspection. */
export async function linkedTagIds(store: Store, assetId: string, projectId: string, imageId: string, type: 'images' | 'videos' = 'images'): Promise<string[]> {
  const links = await store.records.list('link-images' as any, { assetId, projectId });
  const labelRefs: { refId: string, labelId: string }[] = [];
  links.forEach(data => {
    Object.keys(data).forEach(key => {
      const value = data[key];
      if (value && typeof value === 'object' && Array.isArray(value[type]) && value[type].includes(imageId)) {
        labelRefs.push({ refId: data.modelId, labelId: key });
      }
    });
  });
  if (!labelRefs.length) { return []; }
  const tags = await store.records.list('asset_tags', { assetId });
  return tags.filter(t => (t.placements || []).some((p: any) => labelRefs.some(l => l.labelId === p.labelId && (!l.refId || l.refId === p.refId))))
    .map(t => t.id);
}

const sameList = (a: any, b: any) => JSON.stringify(a || []) === JSON.stringify(b || []);
const choicesChanged = (c: RecordChange) => !sameList(c.before?.manualTagIds, c.after?.manualTagIds) || !sameList(c.before?.excludedTagIds, c.after?.excludedTagIds);

/** Someone chose or unlinked tags for an image or video: keep tagIds = linked + chosen - unlinked. */
export const refreshEvidenceTags: Handler = {
  name: 'refresh-evidence-tags', kind: 'evidence', on: ['update'],
  async run(store, c) {
    if (!c.after || !choicesChanged(c)) { return; }
    const a = c.after;
    const linked = await linkedTagIds(store, a.assetId, a.projectId, a.source?.id, a.source?.collection);
    // from the record as it is now: runs can come out of order (tags chosen and unchosen in quick succession)
    await store.records.update('evidence', c.id, now => {
      const tagIds = tagsOf(linked, now.manualTagIds || [], now.excludedTagIds || []);
      return sameList(tagIds, now.tagIds) ? null : { tagIds };
    });
  },
};

/** Someone chose or unlinked tags for a finding: keep assetTagIds = linked + plant + chosen - unlinked. */
export const refreshFindingTags: Handler = {
  name: 'refresh-finding-tags', kind: 'findings', on: ['update'],
  async run(store, c) {
    if (!c.after || !choicesChanged(c)) { return; }
    const a = c.after;
    const linked = await linkedTagIds(store, a.assetId, a.projectId, a.imageId);
    await store.records.update('findings', c.id, now => {
      const assetTagIds = tagsOf([...linked, ...plantTagIdsOf(now.module)], now.manualTagIds || [], now.excludedTagIds || []);
      return sameList(assetTagIds, now.assetTagIds) ? null : { assetTagIds };
    });
  },
};

/** Every handler the queue runs (worker.ts). */
export const HANDLERS: Handler[] = [refreshEvidenceTags, refreshFindingTags];

