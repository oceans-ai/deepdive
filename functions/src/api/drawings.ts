/**
 * Reference drawings (technical-drawing: images, DXF, KML and shape files) and the images linked to a drawing's or
 * model's labels for an inspection (link-images), through the API. For those who may change the asset; reading a panel, the
 * inspection's people.
 *
 *   POST   /v1/assets/:id/drawings          { fileName, fileUrl, isDXFFile?, isKMLFile?, isShapeFile? }   { id }
 *   POST   /v1/drawings/:id/screens         { fileUrl }   a screenshot added
 *   PUT    /v1/drawings/:id/screens         { screens: [{ fileUrl, title }] }
 *   POST   /v1/drawings/:id/manual-linking  images are placed on it by hand from now on
 *   PUT    /v1/drawings/:id/labels          { labels: [...], replace? }   labels added (same id or title: changed), or
 *                                           all replaced (a DXF's own); a label has a point {x, y} or latitude/longitude
 *   POST   /v1/link-images                  { assetId, modelId, projectId, modelType?, labelId?, type?, images?, mode }
 *                                           mode add: the images join the label's; set: the label's list is these (in
 *                                           this order); ensure: the record exists
 *   POST   /v1/link-images/remove-labels    { assetId, modelId, labelIds }   the labels' links gone, in every inspection
 *   PUT    /v1/link-images/file             { assetId, modelId, projectId, path }   a DXF's links, kept as a file
 *   DELETE /v1/assets/:id/link-images       every link of the asset's drawings and models
 *   GET    /v1/inspections/:id/panels/:handleId   the panel a DXF handle is, or null
 *   POST   /v1/drawings/:id/qr-labels       a ZIP of a QR code per location label of the drawing (QR_<title>.png), kept on
 *   POST   /v1/models/:id/qr-labels         the drawing or model (qrZip, qrStatus, qrAt): { link, count }.
 */
import { randomUUID } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { assetFor, projectFor } from './guards';
import { needModule } from './modules';
import { readLink, writeFile } from './files';
import * as QRCode from 'qrcode';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const okKey = (v: any) => typeof v === 'string' && /^[\w-]{1,200}$/.test(v);
const num = (v: any) => typeof v === 'number' && Number.isFinite(v);
const text = (v: any, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const K = (k: string) => k as any;

/** A stored file a record points at: a path under one of these folders, or an older download link. */
function fileRef(v: any, folders: string[], what: string): string {
  const s = text(v, 3000);
  if (/^https?:\/\//.test(s)) { return s; }
  if (!s || s.includes('..') || !folders.some(f => s.startsWith(`${f}/`))) { throw bad(`Which stored file (${what})`); }
  return s;
}

async function drawingFor(store: Store, id: string, uid: string): Promise<Doc> {
  const d = okId(id) ? await store.records.get('technical-drawing', id) : null;
  if (!d || d.deleted) { throw new AccessError(404, 'Not found'); }
  await assetFor(store, d.assetId, uid, true);
  return d;
}

export async function addDrawing(store: Store, uid: string, assetId: string, b: any) {
  await needModule(store, await assetFor(store, assetId, uid, true), 'drawings');
  const fileUrl = fileRef(b?.fileUrl, ['technical-drawing'], 'fileUrl');
  const isShapeFile = !!b?.isShapeFile;
  const id = await store.records.add('technical-drawing', {
    assetId, fileName: text(b?.fileName, 300), fileUrl, ...(isShapeFile ? { shp_zipfileUrl: fileUrl } : {}),
    createdBy: uid, createdTime: new Date(), isDXFFile: isShapeFile || !!b?.isDXFFile, isKMLFile: isShapeFile || !!b?.isKMLFile, isShapeFile });
  return { id };
}

const screen = (s: any) => {
  if (!s || typeof s !== 'object') { throw bad('A screenshot: { fileUrl, title }'); }
  return { fileUrl: fileRef(s.fileUrl, ['baseFiles'], 'fileUrl'), title: text(s.title, 300) };
};

export async function addScreen(store: Store, uid: string, id: string, b: any) {
  await drawingFor(store, id, uid);
  const s = screen({ fileUrl: b?.fileUrl, title: '' });
  await store.records.update('technical-drawing', id, cur => (cur.screens || []).some((x: any) => x?.fileUrl === s.fileUrl) ? null
    : { screens: [...(cur.screens || []), s] });
  return { ok: true };
}

export async function setScreens(store: Store, uid: string, id: string, b: any) {
  await drawingFor(store, id, uid);
  if (!Array.isArray(b?.screens) || b.screens.length > 500) { throw bad('screens: a list'); }
  const screens = b.screens.map(screen);
  await store.records.update('technical-drawing', id, () => ({ screens }));
  return { ok: true };
}

export async function manualLinking(store: Store, uid: string, id: string) {
  await drawingFor(store, id, uid);
  await store.records.update('technical-drawing', id, () => ({ manualLinking: true }));
  return { ok: true };
}

/** A label as kept: an id, a title and where it is (a point on the drawing, or a place on a map). */
function drawingLabel(l: any): any {
  if (!l || typeof l !== 'object') { throw bad('A label'); }
  const title = text(l.title, 300).trim();
  if (!title) { throw bad('A label has a title'); }
  const out: any = { ...l, id: okId(l.id) ? l.id : randomUUID(), title };
  if (l.point !== undefined && !(num(l.point?.x) && num(l.point?.y))) { throw bad('A label\'s point is { x, y }'); }
  if ((l.latitude !== undefined || l.longitude !== undefined) && !(num(l.latitude) && num(l.longitude))) { throw bad('latitude and longitude are numbers'); }
  if (JSON.stringify(out).length > 20000) { throw bad('A label is too big'); }
  return out;
}

export async function putLabels(store: Store, uid: string, id: string, b: any) {
  await drawingFor(store, id, uid);
  if (!Array.isArray(b?.labels) || b.labels.length > 20000) { throw bad('labels: a list'); }
  const given = b.labels.map(drawingLabel);
  await store.updateLabels(`technical-drawing/${id}/annotations/labels`, labels => {
    if (b.replace) { return given; }
    const key = (l: any) => String(l.title || '').trim().toLowerCase();
    const kept = labels.filter(l => !given.some((g: any) => g.id === l.id || key(g) === key(l)));
    return [...kept, ...given];
  });
  return { ids: given.map((g: any) => g.id) };
}

// ---------- images linked to labels

async function linksOf(store: Store, uid: string, b: any) {
  const { assetId, modelId, projectId } = b || {};
  if (!okId(assetId) || !okId(modelId)) { throw bad('Which asset and drawing or model (assetId, modelId)'); }
  await assetFor(store, assetId, uid, true);
  if (projectId !== undefined) {
    if (!okId(projectId)) { throw bad('Which inspection (projectId)'); }
    const project = await store.records.get('projects', projectId);
    if (!project || (project.assetId && project.assetId !== assetId)) { throw bad('That inspection isn\'t of this asset'); }
  }
  return { assetId, modelId, projectId };
}

export async function link(store: Store, uid: string, b: any) {
  const { assetId, modelId, projectId } = await linksOf(store, uid, b);
  if (!projectId) { throw bad('Which inspection (projectId)'); }
  const mode = b?.mode;
  if (!['add', 'set', 'ensure'].includes(mode)) { throw bad('mode: add, set or ensure'); }
  let set: any = null;
  if (mode !== 'ensure') {
    if (!okKey(b.labelId) || !okKey(b.type)) { throw bad('Which label and list (labelId, type)'); }
    if (!Array.isArray(b.images) || b.images.length > 10000 || b.images.some((i: any) => !okId(i))) { throw bad('images: a list of ids'); }
    set = { labelId: b.labelId, type: b.type, images: Array.from(new Set(b.images as string[])) };
  }
  const existing = (await store.records.list(K('link-images'), { assetId, modelId, projectId }))[0];
  if (!existing) {
    const id = await store.records.add(K('link-images'), {
      assetId, modelId, projectId, ...(b.modelType ? { modelType: text(b.modelType, 10) } : {}),
      ...(set ? { [set.labelId]: { [set.type]: set.images } } : {}) });
    return { id };
  }
  if (set) {
    await store.records.update(K('link-images'), existing.id, cur => {
      const was: string[] = cur[set.labelId]?.[set.type] || [];
      const images = mode === 'add' ? Array.from(new Set([...was, ...set.images])) : set.images;
      return { [set.labelId]: { ...(cur[set.labelId] || {}), [set.type]: images } };
    });
  }
  return { id: existing.id };
}

export async function removeLabelLinks(store: Store, uid: string, b: any) {
  const { assetId, modelId } = await linksOf(store, uid, { assetId: b?.assetId, modelId: b?.modelId });
  const ids: string[] = Array.isArray(b?.labelIds) ? b.labelIds : [];
  if (!ids.length || ids.length > 20000 || ids.some(i => !okKey(i))) { throw bad('labelIds: a list'); }
  let changed = 0;
  for (const r of await store.records.list(K('link-images'), { assetId, modelId })) {
    if (!ids.some(i => r[i] !== undefined)) { continue; }
    await store.records.transaction(async tx => {
      const cur = await tx.get(K('link-images'), r.id);
      if (!cur) { return; }
      const { id: _, ...rest } = cur;
      ids.forEach(i => delete (rest as any)[i]);
      tx.set(K('link-images'), r.id, rest);
    });
    changed++;
  }
  return { changed };
}

export async function linkFile(store: Store, uid: string, b: any) {
  const { assetId, modelId, projectId } = await linksOf(store, uid, b);
  if (!projectId) { throw bad('Which inspection (projectId)'); }
  const path = fileRef(b?.path, ['DXF_data'], 'path');
  const existing = (await store.records.list(K('link-images'), { assetId, modelId, projectId }))[0];
  if (existing) { await store.records.update(K('link-images'), existing.id, () => ({ linkFile: path })); return { id: existing.id }; }
  return { id: await store.records.add(K('link-images'), { linkFile: path, assetId, modelId, projectId, modelType: '2D' }) };
}

export async function clearAssetLinks(store: Store, uid: string, assetId: string) {
  await assetFor(store, assetId, uid, true);
  const all = await store.records.list(K('link-images'), { assetId });
  for (const r of all) { await store.records.remove(K('link-images'), r.id); }
  return { removed: all.length };
}

export async function panel(store: Store, uid: string, projectId: string, handleId: string) {
  await projectFor(store, projectId, uid, false);
  if (!handleId || handleId.length > 300) { throw bad('Which handle'); }
  const p = (await store.records.list(K('panel-annotations'), { projectId, handleId }))[0];
  return { panel: p || null };
}

/** A ZIP of a QR code (PNG) per location label of a drawing ('technical-drawing') or 3D model ('models'), each code
 *  the label's title; kept on the drawing or model, and a link to it. For those who may change the asset. */
export async function qrLabels(store: Store, uid: string, holder: 'technical-drawing' | 'models', id: string) {
  const d = okId(id) ? await store.records.get(holder, id) : null;
  if (!d || d.deleted) { throw new AccessError(404, 'Not found'); }
  await assetFor(store, d.assetId, uid, true);
  const titles = [...new Set(((await store.labels(`${holder}/${id}/annotations/labels`))?.label || [])
    .map((l: any) => text(l?.title, 300).trim()).filter(Boolean))] as string[];
  if (!titles.length) { throw bad('It has no location labels yet'); }
  await store.records.update(holder, id, () => ({ qrStatus: 'processing' }));
  try {
    const JSZip = require('jszip');
    const zip = new JSZip(), used = new Set<string>();
    for (const t of titles) {
      const base = `QR_${t.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').slice(0, 120)}`;
      let name = base;
      for (let n = 2; used.has(name.toLowerCase()); n++) { name = `${base}_${n}`; }
      used.add(name.toLowerCase());
      zip.file(`${name}.png`, await QRCode.toBuffer(t, { type: 'png', errorCorrectionLevel: 'M', margin: 2, width: 512 }));
    }
    const path = `QR-Images/${d.assetId}/${holder === 'models' ? 'model' : 'drawing'}-${id}.zip`;
    await writeFile(path, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), 'application/zip');
    await store.records.update(holder, id, () => ({ qrStatus: 'success', qrZip: path, qrAt: new Date() }));
    return { link: await readLink(path), count: titles.length };
  } catch (e) {
    await store.records.update(holder, id, () => ({ qrStatus: 'failed' }));
    throw e;
  }
}

export function drawingRoutes(store: Store) {
  const assets = Router(), drawings = Router(), links = Router(), inspections = Router(), models = Router();
  const uid = (res: any): string => res.locals.uid;
  assets.post('/:id/drawings', handler(async (req, res) => { res.status(201).json(await addDrawing(store, uid(res), req.params.id, req.body)); }));
  assets.delete('/:id/link-images', handler(async (req, res) => { res.json(await clearAssetLinks(store, uid(res), req.params.id)); }));
  drawings.post('/:id/screens', handler(async (req, res) => { res.json(await addScreen(store, uid(res), req.params.id, req.body)); }));
  drawings.put('/:id/screens', handler(async (req, res) => { res.json(await setScreens(store, uid(res), req.params.id, req.body)); }));
  drawings.post('/:id/manual-linking', handler(async (req, res) => { res.json(await manualLinking(store, uid(res), req.params.id)); }));
  drawings.put('/:id/labels', handler(async (req, res) => { res.json(await putLabels(store, uid(res), req.params.id, req.body)); }));
  drawings.post('/:id/qr-labels', handler(async (req, res) => { res.json(await qrLabels(store, uid(res), 'technical-drawing', req.params.id)); }));
  models.post('/:id/qr-labels', handler(async (req, res) => { res.json(await qrLabels(store, uid(res), 'models', req.params.id)); }));
  links.post('/', handler(async (req, res) => { res.json(await link(store, uid(res), req.body)); }));
  links.post('/remove-labels', handler(async (req, res) => { res.json(await removeLabelLinks(store, uid(res), req.body)); }));
  links.put('/file', handler(async (req, res) => { res.json(await linkFile(store, uid(res), req.body)); }));
  inspections.get('/:id/panels/:handleId', handler(async (req, res) => { res.json(await panel(store, uid(res), req.params.id, req.params.handleId)); }));
  return { assets, drawings, links, inspections, models };
}
