/**
 * An organisation's usage counters (domain-users/{domain}: assets, projects, invitedUsers, usedStorage; against its plan,
 * organisations.ts DEFAULT_PLAN; deletion.ts gives them back) and the clean-up when a 3D model is deleted, as job
 * handlers (handlers.ts explains how they run), written against the store.
 *
 * A counter goes up once per record: the run marks the record counted (counted/{kind}_{id}) in the same transaction as
 * the increment, so a repeated run (the queue delivers at least once) doesn't count it twice. An organisation without a
 * counters record has nothing to count.
 */
import { Store } from '../api/store';
import { Handler } from './handlers';

const K = (k: string) => k as any;

/** Add one to an organisation's counter for a record, once. Whether it was added. */
export async function countOnce(store: Store, domain: string | null | undefined, field: string, kind: string, id: string): Promise<boolean> {
  if (!domain) { return false; }
  return store.records.transaction(async tx => {
    const mark = `${kind}_${id}`;
    const [done, counters] = await Promise.all([tx.get(K('counted'), mark), tx.get(K('domain-users'), domain)]);
    if (done || !counters) { return false; }
    tx.update(K('domain-users'), domain, { [field]: (Number(counters[field]) || 0) + 1 });
    tx.set(K('counted'), mark, { kind, id, domain, field, at: store.now() });
    return true;
  });
}

/** Someone invited to join: the inviting organisation's count of invited people. */
export const countInvite: Handler = {
  name: 'count-invite', kind: 'prospective_members', on: ['create'],
  async run(store, c) {
    const by = c.after?.invited_by ? await store.user(c.after.invited_by) : null;
    await countOnce(store, by?.domain, 'invitedUsers', 'prospective_members', c.id);
  },
};

/** An asset made: its organisation's count of assets. */
export const countAsset: Handler = {
  name: 'count-asset', kind: 'assets', on: ['create'],
  async run(store, c) { await countOnce(store, c.after?.domain, 'assets', 'assets', c.id); },
};

/** An inspection made: its asset's organisation's count of inspections. */
export const countProject: Handler = {
  name: 'count-project', kind: 'projects', on: ['create'],
  async run(store, c) {
    const asset = c.after?.assetId ? await store.asset(c.after.assetId) : null;
    await countOnce(store, asset?.domain, 'projects', 'projects', c.id);
  },
};

/** A 3D model deleted: its labels go; inspections aligned to an asset's older-style (Cesium) model lose that
 *  alignment (deleting a new-pipeline model, pipeline 'v2', leaves them). Its tags' placements go with
 *  dropModelPlacements (evidence.ts). */
export const onDeleteModel: Handler = {
  name: 'on-delete-model', kind: 'models', on: ['delete'],
  async run(store, c) {
    const m = c.before;
    await store.removeLabels(`models/${c.id}/annotations/labels`);
    if (!m?.assetId || m.pipeline === 'v2') { return; }
    for (const p of await store.records.list('projects', { assetId: m.assetId })) {
      await store.records.update('projects', p.id, now => {
        const o = now.modelOptions;
        const aligned = now.isAligned != null || (o && ['rotation', 'scale', 'translate'].some(k => o[k] !== undefined));
        if (!aligned) { return null; }                       // nothing to reset (or reset already)
        const { rotation, scale, translate, ...rest } = o || {};
        return { isAligned: null, ...(o ? { modelOptions: rest } : {}) };
      });
    }
  },
};

export const COUNTER_HANDLERS: Handler[] = [countInvite, countAsset, countProject, onDeleteModel];
