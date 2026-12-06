/**
 * The modules an asset has switched on (the industry packs plan, P5: packs.ts MODULES): its owner organisation's
 * choice for its class (org.classModules), else that of the workspace it is worked on in (its domain), else its pack's. Work in a module that is off is refused; what is already
 * recorded stays.
 */
import { AccessError } from '../access';
import { additionsOf, Additions, classOfAsset, MODULES, modulesOf, packOfClass } from '../packs';
import { Store } from './store';

export async function modulesOfAsset(store: Store, asset: any): Promise<string[]> {
  const cls = classOfAsset(asset);
  // the owner's own choice for the class (a client's asset: the client's), else the workspace's it is worked on in
  for (const orgId of [...new Set([asset?.ownerOrg, asset?.domain].filter(Boolean))]) {
    const org = await store.records.get('organisations', orgId);
    if (cls && Array.isArray(org?.classModules?.[cls])) { return modulesOf(cls, org); }
  }
  return modulesOf(cls, null);
}

/** Whether the asset with this id has the module on (true when there is no such asset: nothing to switch). */
export async function moduleOn(store: Store, assetId: string | null | undefined, key: string): Promise<boolean> {
  const asset = assetId ? await store.records.get('assets', assetId) : null;
  return !asset || (await modulesOfAsset(store, asset)).includes(key);
}

/** Refuses new work in a module the asset has switched off (403, saying where it is switched on). */
export async function needModule(store: Store, asset: any, key: string): Promise<void> {
  if ((await modulesOfAsset(store, asset)).includes(key)) { return; }
  const m = MODULES.find(x => x.key === key);
  throw new AccessError(403, `${m?.name || key} is switched off for this kind of asset (${packOfClass(classOfAsset(asset)).name} pack). `
    + 'An administrator can switch it on under Admin › Organisation › Industry packs');
}

/** The additions that apply to an asset: its owner organisation's and its workspace's own (industry packs P7). */
export async function additionsOfAsset(store: Store, asset: any): Promise<Additions> {
  const ids = [...new Set([asset?.ownerOrg, asset?.domain].filter(Boolean))];
  return additionsOf(...await Promise.all(ids.map(id => store.records.get('organisations', id))));
}
/** additionsOfAsset for the asset with this id. */
export async function additionsOfAssetId(store: Store, assetId: string | null | undefined): Promise<Additions> {
  return additionsOfAsset(store, assetId ? await store.records.get('assets', assetId) : null);
}

/** needModule for the asset with this id. */
export async function needModuleOf(store: Store, assetId: string, key: string): Promise<void> {
  const asset = await store.records.get('assets', assetId);
  if (asset) { await needModule(store, asset, key); }
}
