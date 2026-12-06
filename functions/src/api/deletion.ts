/**
 * Deleting, only while nothing depends on it, written against the store (the platform API serves it):
 *
 * An asset's tags, reference drawings and 3D models (references.ts describes what counts as linked):
 *   GET    /v1/asset-items/:kind/:id/usage     kind: tag | drawing | model   → what is linked to it, whether it can go
 *   DELETE /v1/asset-items/:kind/:id                                          (409 while anything is linked)
 * Assets and inspections (deletion.ts describes who may and what counts as data):
 *   GET    /v1/deletion/:kind/:id              kind: asset | inspection       → { mayDelete, canDelete, isCreator, blockers, … }
 *   DELETE /v1/inspections/:id
 *   DELETE /v1/assets/:id                      the asset and its (empty) inspections
 *   POST   /v1/inspections/:id/orphan-findings  findings left on deleted images, and of polygons no longer there
 */
import { Router } from 'express';
import { AccessError, isManagerOf } from '../access';
import { assetFor, projectFor } from './guards';
import { Doc, Store } from './store';
import { handler } from './http';
import { pathOf, removeFile, removeFolder } from './files';
import { dropFindingsOf, syncAnnotationFindings } from '../jobs/findings';

const K = (k: string) => k as any;
const fail = (status: number, message: string) => new AccessError(status, message);
const live = (x: any) => !x.deleted && !x.deletedDate && !x.deletedBy;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const names = (list: string[]) => list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', ');

// ---------- an asset's tags, drawings and models

type ItemKind = 'tag' | 'drawing' | 'model';
const ITEM: Record<ItemKind, string> = { tag: 'asset_tags', drawing: 'technical-drawing', model: 'models' };

export interface Usage {
  kind: ItemKind; id: string; assetId: string; name: string;
  findings: number; linkedImages: number; childTags: number; placedTags: string[];
  canDelete: boolean; reasons: string[];
}

/** Images linked to labels in link-images records ({labelId: {images: [...]}} per drawing or model). */
function countImages(data: any, labelIds?: Set<string>): number {
  return Object.keys(data).reduce((n, key) => {
    const value = data[key];
    if (!value || typeof value !== 'object' || !Array.isArray(value.images)) { return n; }
    return labelIds && !labelIds.has(key) ? n : n + value.images.length;
  }, 0);
}

export async function usageOf(store: Store, kind: ItemKind, id: string): Promise<Usage> {
  if (!ITEM[kind] || !id) { throw fail(400, 'Say what to check'); }
  const db = store.records;
  const item = await db.get(K(ITEM[kind]), id);
  if (!item) { throw fail(404, 'Not found'); }
  const assetId = item.assetId;
  const usage: Usage = { kind, id, assetId, name: item.name || item.title || item.fileName || '', findings: 0, linkedImages: 0,
                         childTags: 0, placedTags: [], canDelete: true, reasons: [] };
  if (kind === 'tag') {
    const [findings, children, links] = await Promise.all([
      db.list('findings', { assetId, assetTagIds: { $contains: id } }),
      db.list('asset_tags', { assetId, parentId: id }),
      db.list(K('link-images'), { assetId }),
    ]);
    usage.findings = findings.length;
    usage.childTags = children.length;
    const placements: any[] = item.placements || [];
    links.forEach(data => {
      const labelIds = new Set(placements.filter(p => !data.modelId || p.refId === data.modelId).map(p => p.labelId));
      usage.linkedImages += countImages(data, labelIds);
    });
    if (usage.findings) { usage.reasons.push(`${usage.findings} finding${usage.findings === 1 ? ' is' : 's are'} linked to it`); }
    if (usage.linkedImages) { usage.reasons.push(`${usage.linkedImages} inspection image${usage.linkedImages === 1 ? ' is' : 's are'} linked to it`); }
    if (usage.childTags) { usage.reasons.push(`${usage.childTags} tag${usage.childTags === 1 ? ' is' : 's are'} inside it`); }
  } else {
    const [tags, links] = await Promise.all([db.list('asset_tags', { refIds: { $contains: id } }), db.list(K('link-images'), { modelId: id })]);
    usage.placedTags = tags.map(t => t.name).filter(Boolean);
    if (kind === 'model' && item.pipeline !== 'v2') {
      // inspections aligned to the asset's older-style model lose their alignment when it goes
      const aligned = (await db.list('projects', { assetId, isAligned: true })).length;
      if (aligned) { usage.reasons.push(`${aligned} inspection${aligned === 1 ? ' is' : 's are'} aligned to it`); }
    }
    usage.linkedImages = links.reduce((n, d) => n + countImages(d), 0);
    const n = usage.placedTags.length;
    if (n) { usage.reasons.push(`${n} tag${n === 1 ? ' is' : 's are'} placed on it (${usage.placedTags.slice(0, 3).join(', ')}${n > 3 ? ', ...' : ''})`); }
    if (usage.linkedImages) { usage.reasons.push(`${usage.linkedImages} inspection image${usage.linkedImages === 1 ? ' is' : 's are'} linked to it`); }
  }
  usage.canDelete = !usage.reasons.length;
  return usage;
}

/** Delete a tag (its labels taken off what it is placed on first, so the label jobs can't bring it back), or a drawing
 *  or model (its labels, files and baseline setting with it). */
async function deleteItem(store: Store, kind: ItemKind, id: string): Promise<void> {
  const db = store.records;
  const item = await db.get(K(ITEM[kind]), id);
  if (!item) { return; }
  if (kind === 'tag') {
    const byRef = new Map<string, { refType: string, refId: string, labelIds: Set<string> }>();
    (item.placements || []).forEach((p: any) => {
      const key = `${p.refType}/${p.refId}`;
      const entry = byRef.get(key) || { refType: p.refType, refId: p.refId, labelIds: new Set<string>() };
      entry.labelIds.add(p.labelId);
      byRef.set(key, entry);
    });
    for (const e of Array.from(byRef.values())) {
      const coll = e.refType === 'model' ? 'models' : e.refType === 'layout' ? 'plant_layouts' : 'technical-drawing';
      await store.updateLabels(`${coll}/${e.refId}/annotations/labels`, labels =>
        labels.some(l => e.labelIds.has(l.id)) ? labels.filter(l => !e.labelIds.has(l.id)) : null);
    }
    await db.remove('asset_tags', id);
    return;
  }
  if (kind === 'model' && item.kind === 'turbine' && !item.visitOf) {
    // a turbine model's visits (each inspection's posed copy: turbine-models.ts) go with it
    for (const v of (await db.list('models', { assetId: item.assetId })).filter((m: any) => m.visitOf === id)) { await deleteItem(store, 'model', v.id); }
  }
  await store.removeLabels(`${ITEM[kind]}/${id}/annotations/labels`);
  const field = kind === 'model' ? 'baselineModelId' : 'baselineDrawingId';
  await db.update('assets', item.assetId, a => a[field] === id ? { [field]: null } : null);
  await db.remove(K(ITEM[kind]), id);
  if (kind === 'model') { await removeFolder(`models-source/${id}/`); await removeFolder(`tilesets/${id}/`); }
  const path = pathOf(item.fileUrl);
  if (path) { await removeFile(path); }
}

export async function assetItemUsage(store: Store, uid: string, kind: any, id: any): Promise<Usage> {
  const usage = await usageOf(store, kind, String(id || ''));
  await assetFor(store, usage.assetId, uid, false);
  return usage;
}

export async function deleteAssetItem(store: Store, uid: string, kind: any, id: any): Promise<void> {
  const usage = await usageOf(store, kind, String(id || ''));
  await assetFor(store, usage.assetId, uid, true);
  if (!usage.canDelete) { throw fail(409, `It can't be deleted: ${usage.reasons.join('; ')}.`); }
  await deleteItem(store, usage.kind, usage.id);
}

// ---------- assets and inspections

export interface Blocker { text: string; where?: string; projectId?: string; }

/** The images and videos findings are on that are deleted (or gone): findings left there before they went with them. */
async function deletedItemsWithFindings(store: Store, findings: Doc[]): Promise<Set<string>> {
  const ids = Array.from(new Set(findings.map(f => f.imageId).filter(Boolean))) as string[];
  const gone = new Set<string>();
  for (const id of ids) {
    const [im, vid] = await Promise.all([store.records.get('images', id), store.records.get('videos', id)]);
    const rec = im || vid;
    if (!rec || rec.deleted) { gone.add(id); }
  }
  return gone;
}

/** What data an inspection holds and where it is (empty when it holds none). */
export async function inspectionData(store: Store, projectId: string): Promise<Blocker[]> {
  const db = store.records;
  const liveOf = (p: Promise<Doc[]>) => p.then(l => l.filter(live));
  let [images, videos, findings, reports, documents, daily] = await Promise.all([
    liveOf(db.list('images', { projectId })), liveOf(db.list('videos', { projectId })), liveOf(db.list('findings', { projectId })),
    liveOf(db.list(K('reports'), { 'reportData.projectId': projectId })).then(r => r.filter(d => !d.isTemplate)),
    liveOf(store.projectChildren(projectId, 'documents')), liveOf(store.projectChildren(projectId, 'daily-reports')),
  ]);
  /** "in data sets Block A (10), not in a data set (2)" */
  const bySet = async (docs: Doc[]) => {
    const counts = new Map<string, number>();
    docs.forEach(d => counts.set(d.folderPath || '', (counts.get(d.folderPath || '') || 0) + 1));
    const parts: string[] = [];
    for (const [path, n] of Array.from(counts.entries())) {
      const name = path ? ((await store.dataSet(path).catch(() => null))?.name || 'a data set') : '';
      parts.push(path ? `"${name}" (${n})` : `not in a data set (${n})`);
    }
    return `Review, data sets: ${parts.join(', ')}`;
  };
  const left = await deletedItemsWithFindings(store, findings);         // findings on deleted images don't count
  findings = findings.filter(f => !left.has(f.imageId));
  const out: Blocker[] = [];
  if (images.length) { out.push({ text: plural(images.length, 'image', 'images'), where: await bySet(images) }); }
  if (videos.length) { out.push({ text: plural(videos.length, 'video', 'videos'), where: await bySet(videos) }); }
  if (findings.length) { out.push({ text: plural(findings.length, 'finding', 'findings'), where: 'Review, on the images and videos' }); }
  if (reports.length) { out.push({ text: plural(reports.length, 'report', 'reports'), where: `Reports: ${names(reports.map(d => `"${d.title || d.name || 'untitled'}"`))}` }); }
  if (documents.length) { out.push({ text: plural(documents.length, 'document', 'documents'), where: 'Details, Scope and documents' }); }
  if (daily.length) { out.push({ text: plural(daily.length, 'daily report', 'daily reports'), where: 'Daily reports' }); }
  // UT thickness readings (api/thickness.ts)
  const ut = await db.list('ut_readings', { projectId });
  if (ut.length) { out.push({ text: plural(ut.length, 'thickness reading', 'thickness readings'), where: 'Thickness' }); }
  return out;
}

/** What keeps an asset from being deleted, and its inspections (all must be empty). */
async function assetData(store: Store, assetId: string): Promise<{ blockers: Blocker[], inspections: Doc[] }> {
  const db = store.records;
  const [models, drawings, layouts, projects] = await Promise.all([
    db.list('models', { assetId }).then(l => l.filter(live)),
    db.list('technical-drawing', { assetId }).then(l => l.filter(live)),
    db.list('plant_layouts', { assetId }).then(l => l.filter(d => live(d) && ['ready', 'review'].includes(d.status))),
    db.list('projects', { assetId }),
  ]);
  const blockers: Blocker[] = [];
  if (models.length) { blockers.push({ text: plural(models.length, '3D model', '3D models'), where: `Models & drawings, 3D model: ${names(models.map(d => `"${d.title || d.name || 'untitled'}"`))}` }); }
  if (drawings.length) { blockers.push({ text: plural(drawings.length, 'drawing', 'drawings'), where: `Models & drawings, 2D drawings: ${names(drawings.map(d => `"${d.fileName || d.name || 'untitled'}"`))}` }); }
  if (layouts.length) { blockers.push({ text: 'a plant layout', where: `Models & drawings, Plant layout: "${layouts[0].fileName || 'layout'}"` }); }
  const inspections = projects.filter(live);
  for (const d of inspections) {
    const held = await inspectionData(store, d.id);
    if (held.length) {
      blockers.push({ text: `the inspection "${d.name || d.id}" holds ${held.map(h => h.text).join(', ')}`,
                      where: held.map(h => `${h.text}: ${h.where}`).join('; '), projectId: d.id });
    }
  }
  return { blockers, inspections };
}

/** Who created an inspection: createdBy, or for older ones (made before it was recorded) its owner. */
function inspectionCreator(project: any): string | null {
  if (project.createdBy) { return project.createdBy; }
  const owners = Object.keys(project.people || {}).filter(u => project.people[u]?.role === 'owner');
  return owners.length === 1 ? owners[0] : null;
}

/** The creator, or an owner or admin of the record's organisation. */
async function mayDelete(record: any, creator: string | null, uid: string): Promise<{ may: boolean, isCreator: boolean }> {
  const isCreator = !!creator && creator === uid;
  return { may: isCreator || await isManagerOf(record, uid), isCreator };
}

const summary = (blockers: Blocker[]) => blockers.map(b => b.text).join('; ');

/** The organisation's allowance given back (domain-users counters). */
async function giveBack(store: Store, domain: string | null, field: 'assets' | 'projects', n: number): Promise<void> {
  if (!domain || !n) { return; }
  await store.records.update(K('domain-users'), domain, c => ({ [field]: (Number(c[field]) || 0) - n })).catch(() => null);
}

/** Findings left on deleted images and videos, and findings of annotation polygons no longer there. */
export async function dropOrphans(store: Store, projectId: string): Promise<{ findings: number, stale: number }> {
  const findings = await store.records.list('findings', { projectId });
  const dropped = await dropFindingsOf(store, Array.from(await deletedItemsWithFindings(store, findings)));
  // findings of annotation polygons no longer there (a sync that ran out of order brought them back): each annotation's
  // findings made again from it as it is
  const stale = findings.filter(f => f.inAnnotation !== false && f.annotationId && !f.deleted);
  let gone = 0;
  for (const id of Array.from(new Set(stale.map(f => f.annotationId as string)))) {
    const a = await store.records.get('annotations', id);
    const before = stale.filter(f => f.annotationId === id).length;
    const kept = await syncAnnotationFindings(store, id, a || undefined);
    gone += Math.max(0, before - kept);
  }
  return { findings: dropped, stale: gone };
}

export async function orphanFindings(store: Store, uid: string, projectId: string) {
  require('./seals').assertOpen(await projectFor(store, projectId, uid, true), { kind: 'finding' });   // (I1)
  return dropOrphans(store, projectId);
}

export async function deletionCheck(store: Store, uid: string, kind: any, id: string): Promise<any> {
  if (kind === 'inspection') {
    const project = await projectFor(store, id, uid, false);
    const { may, isCreator } = await mayDelete(project, inspectionCreator(project), uid);
    const held = may ? await inspectionData(store, id) : [];
    return { mayDelete: may, isCreator, canDelete: may && !held.length, blockers: held };
  }
  if (kind === 'asset') {
    const asset = await assetFor(store, id, uid, false);
    const { may, isCreator } = await mayDelete(asset, asset.createdBy || null, uid);
    const { blockers, inspections } = may ? await assetData(store, id) : { blockers: [], inspections: [] };
    return { mayDelete: may, isCreator, canDelete: may && !blockers.length, blockers, inspections: inspections.length };
  }
  throw fail(400, 'Say what to check: an asset or an inspection');
}

export async function deleteInspection(store: Store, uid: string, id: string): Promise<void> {
  const project = await projectFor(store, id, uid, false);
  if (!(await mayDelete(project, inspectionCreator(project), uid)).may) {
    throw fail(403, 'Only the person who created this inspection, or an owner or admin of its organisation, can delete it');
  }
  if (project.deletedDate || project.deleted) { return; }
  const held = await inspectionData(store, id);
  if (held.length) { throw fail(409, `This inspection can't be deleted: it has ${summary(held)}`); }
  await dropOrphans(store, id);           // findings left on its deleted images, so the summaries stop counting them
  let marked = false;
  await store.records.update('projects', id, cur => {
    if (cur.deleted || cur.deletedDate) { return null; }           // deleted meanwhile (by another request)
    marked = true;
    return { deleted: true, deletedBy: uid, deletedDate: new Date() };
  });
  if (marked) { await giveBack(store, (await store.asset(project.assetId))?.domain || null, 'projects', 1); }
}

export async function deleteAsset(store: Store, uid: string, id: string): Promise<{ inspections: number }> {
  const asset = await assetFor(store, id, uid, false);
  if (!(await mayDelete(asset, asset.createdBy || null, uid)).may) {
    throw fail(403, 'Only the person who created this asset, or an owner or admin of its organisation, can delete it');
  }
  if (asset.deleted) { return { inspections: 0 }; }
  const { blockers, inspections } = await assetData(store, id);
  if (blockers.length) { throw fail(409, `This asset can't be deleted: ${summary(blockers)}`); }
  const now = new Date(), mark = { deleted: true, deletedBy: uid, deletedDate: now };
  const others = asset.companyId ? (await store.records.list('assets', { companyId: asset.companyId })).filter(d => d.id !== id && !d.deleted) : [];
  let marked = false;
  await store.records.transaction(async tx => {
    const [cur, company] = await Promise.all([tx.get('assets', id), asset.companyId && !others.length ? tx.get('assets-company', asset.companyId) : null]);
    if (!cur || cur.deleted) { return; }
    marked = true;
    inspections.forEach(p => tx.update('projects', p.id, mark));
    tx.update('assets', id, mark);
    if (company && company.domain === asset.domain) { tx.update('assets-company', company.id, mark); }     // the company record goes with its last asset (its own organisation's only)
  });
  if (marked) {
    await giveBack(store, asset.domain || null, 'assets', 1);
    await giveBack(store, asset.domain || null, 'projects', inspections.length);
  }
  return { inspections: marked ? inspections.length : 0 };
}

export function deletionRoutes(store: Store): { items: Router, deletion: Router, inspections: Router, assets: Router } {
  const items = Router(), deletion = Router(), inspections = Router(), assets = Router();
  items.get('/:kind/:id/usage', handler(async (req, res) => { res.json(await assetItemUsage(store, res.locals.uid, req.params.kind, req.params.id)); }));
  items.delete('/:kind/:id', handler(async (req, res) => { await deleteAssetItem(store, res.locals.uid, req.params.kind, req.params.id); res.json({ deleted: true }); }));
  deletion.get('/:kind/:id', handler(async (req, res) => { res.json(await deletionCheck(store, res.locals.uid, req.params.kind, req.params.id)); }));
  inspections.delete('/:id', handler(async (req, res) => { await deleteInspection(store, res.locals.uid, req.params.id); res.json({ deleted: true }); }));
  inspections.post('/:id/orphan-findings', handler(async (req, res) => { res.json(await orphanFindings(store, res.locals.uid, req.params.id)); }));
  assets.delete('/:id', handler(async (req, res) => { res.json({ deleted: true, ...(await deleteAsset(store, res.locals.uid, req.params.id)) }); }));
  return { items, deletion, inspections, assets };
}
