/**
 * The platform's other files: links signed by the API after it has
 * checked the person may read or store the file.
 *
 *   POST /v1/files/link     { path }                       a read link: plant layout files (the asset's people), a
 *                                                          thermal image's temperatures (the inspection's people), an
 *                                                          equipment certificate (the organisation's staff), report
 *                                                          templates, asset pictures, profile photos and drawing labels (anyone signed in)
 *   POST /v1/files/upload   { purpose, name, type, size, ... }   an upload link:
 *        equipment-certificate { orgId, equipmentId }   the organisation's editors; a PDF or an image up to 20 MB
 *        asset-picture                                    an image up to 10 MB (assets/{id})
 *        profile-picture                                  the caller's photo: an image up to 10 MB (profile/{id})
 *        logo                                             a logo for a report: an image up to 10 MB (logos/{id})
 *        technical-drawing                                a reference drawing (an image, DXF, KML or zipped shape file)
 *                                                          up to 500 MB (technical-drawing/…)
 *        screenshot                                       a drawing's or model's screenshot: an image up to 10 MB (baseFiles/screens/…)
 *        rc-file                                          a model's reality-capture file (CSV or text) up to 50 MB (baseFiles/rc_files/…)
 *        link-file             { assetId }                 a DXF's linked images, JSON up to 50 MB (DXF_data/…), the asset's editors
 *        drawing-labels        { drawingId }               a drawing's labels (labels/{id}.json), editors of its asset
 *        qualification-certificate { orgId }              a person's certificate: a PDF or an image up to 20 MB
 *                                                          (qualifications/{orgId}/{uid}/…), the organisation's people
 *        project-document      { projectId }               a scope document or certificate: a PDF or an image up to
 *                                                          50 MB (project-documents/{projectId}/…), the inspection's editors
 *   POST /v1/assets/:id/models            { title?, upAxis?, projectId?, fileName, size, resume? }   a 3D model's record and
 *                                                          where to upload its source (models-source/{id}/{file});
 *                                                          resume: the id of one's own model whose upload of this same
 *                                                          file stopped: carried on (stored: true when it had arrived)
 *   POST /v1/models/:id/source            { fileName, size, engine? }   the source is stored: recorded, tiling started
 *   POST /v1/assets/:id/plant-layouts     { fileName, size }   a plant layout's record and where to upload its drawing
 *   POST /v1/layouts/:id/source           { fileName, size }   the drawing is stored: recorded (then read: /analyse)
 *
 * Upload links bind the file's size (files.ts writeLink): the store takes no bigger file than the API allowed. A model
 * source or drawing of 64 MB or more is sent in parts instead (multipart.ts: `multipart` in place of `uploadUrl`).
 */
import { randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError, can, canEditInOrg, isStaffIn, membershipIn } from '../access';
import { Store } from './store';
import { apiBase, handler } from './http';
import { assetFor, projectFor } from './guards';
import { needModule } from './modules';
import { fileExists, readLink, writeLink, SAFE_IMAGE } from './files';
import { MULTIPART_FROM, multipartFor } from './multipart';
import { startTiling } from './models';

const bad = (m: string) => new AccessError(400, m);
const denied = (m = 'You can\'t use this file') => new AccessError(403, m);
const MB = 1024 * 1024;
const safeName = (n: any) => String(n || 'file').replace(/[^\w.-]+/g, '_').slice(-120) || 'file';
const sizeOf = (v: any, max: number, what: string) => {
  const n = Number(v);
  if (!(n > 0 && n <= max)) { throw bad(`${what} up to ${Math.round(max / MB)} MB`); }
  return n;
};

/** Whether the caller may read a stored file, by where it is. */
async function mayRead(store: Store, uid: string, path: string): Promise<boolean> {
  const parts = path.split('/');
  if (path.includes('..') || parts.some(p => !p)) { return false; }
  switch (parts[0]) {
    case 'plant-layouts': {
      const layout = await store.records.get('plant_layouts', parts[1]);
      return !!layout && (await assetFor(store, layout.assetId, uid, false).then(() => true, () => false));
    }
    case 'thermal': {
      const image = await store.records.get('images', parts[1].replace(/\.i16$/, ''));
      return !!image?.projectId && (await projectFor(store, image.projectId, uid, false).then(() => true, () => false));
    }
    case 'equipment': return isStaffIn(parts[1], uid);
    case 'qualifications':      // qualifications/{orgId}/{uploader}/{file}: the uploader, whose it is, who verifies
      if (parts[2] === uid || await can(uid, 'manage-access', { orgId: parts[1] })) { return true; }
      return (await store.records.list('qualifications', { uid })).some(q => q.file === path);
    case 'project-documents':
      return projectFor(store, parts[1], uid, false).then(() => true, () => false);
    case 'templates': case 'assets': case 'labels': case 'profile': case 'logos': case 'technical-drawing': case 'baseFiles': case 'DXF_data':
    case 'standardImages': return true;     // as the storage rules have them: anyone signed in (standardImages: a class's example images)
    default: return false;
  }
}

export async function fileLink(store: Store, uid: string, path: string) {
  if (typeof path !== 'string' || !path) { throw bad('Which file (path)'); }
  if (!(await mayRead(store, uid, path))) { throw denied(); }
  return { signed: true, url: await readLink(path, 3600) };
}

export async function uploadLink(store: Store, uid: string, b: any) {
  const type = String(b?.type || '');
  let path: string, size: number;
  switch (b?.purpose) {
    case 'equipment-certificate': {
      if (typeof b.orgId !== 'string' || typeof b.equipmentId !== 'string' || !b.orgId || !b.equipmentId
          || [b.orgId, b.equipmentId].some((x: string) => x.includes('/') || x.includes('..'))) { throw bad('Which item (orgId, equipmentId)'); }
      if (!(await canEditInOrg(b.orgId, uid))) { throw denied('You can\'t change this organisation\'s equipment'); }
      if (!(type === 'application/pdf' || SAFE_IMAGE.test(type))) { throw bad('A certificate is a PDF or an image'); }
      size = sizeOf(b.size, 20 * MB, 'A certificate is');
      path = `equipment/${b.orgId}/${b.equipmentId}/${Date.now()}-${safeName(b.name)}`;
      break;
    }
    case 'qualification-certificate': {
      if (typeof b.orgId !== 'string' || !b.orgId || b.orgId.includes('/') || b.orgId.includes('..')) { throw bad('Which organisation (orgId)'); }
      if (!(await membershipIn(b.orgId, uid))) { throw denied('Only the organisation\'s people add qualifications'); }
      if (!(type === 'application/pdf' || SAFE_IMAGE.test(type))) { throw bad('A certificate is a PDF or an image'); }
      size = sizeOf(b.size, 20 * MB, 'A certificate is');
      path = `qualifications/${b.orgId}/${uid}/${Date.now()}-${safeName(b.name)}`;
      break;
    }
    case 'asset-picture':
      if (!SAFE_IMAGE.test(type)) { throw bad('A picture is an image'); }
      size = sizeOf(b.size, 10 * MB, 'A picture is');
      path = `assets/${randomBytes(10).toString('hex')}`;
      break;
    case 'profile-picture':
      if (!SAFE_IMAGE.test(type)) { throw bad('A picture is an image'); }
      size = sizeOf(b.size, 10 * MB, 'A picture is');
      path = `profile/${randomBytes(10).toString('hex')}`;
      break;
    case 'technical-drawing': {
      size = sizeOf(b.size, 500 * MB, 'A drawing is');
      const ext = String(b.name || '').split('.').pop()!.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
      path = `technical-drawing/${randomBytes(10).toString('hex')}${ext ? '.' + ext : ''}`;
      break;
    }
    case 'class-image':          // an example image of a class or of one of its severity levels (the Classes tab)
      if (!SAFE_IMAGE.test(type)) { throw bad('A class\'s example is an image'); }
      size = sizeOf(b.size, 10 * MB, 'An example image is');
      path = `standardImages/${randomBytes(10).toString('hex')}`;
      break;
    case 'screenshot':
      if (!SAFE_IMAGE.test(type)) { throw bad('A screenshot is an image'); }
      size = sizeOf(b.size, 10 * MB, 'A screenshot is');
      path = `baseFiles/screens/${randomBytes(10).toString('hex')}`;
      break;
    case 'rc-file':
      size = sizeOf(b.size, 50 * MB, 'An RC file is');
      path = `baseFiles/rc_files/${randomBytes(8).toString('hex')}_${safeName(b.name)}`;
      break;
    case 'link-file': {
      if (typeof b.assetId !== 'string' || !b.assetId || b.assetId.includes('/')) { throw bad('Which asset (assetId)'); }
      await assetFor(store, b.assetId, uid, true);
      if (type !== 'application/json') { throw bad('Linked images are JSON'); }
      size = sizeOf(b.size, 50 * MB, 'Linked images are');
      path = `DXF_data/LinkedImage_json/${b.assetId}-${randomBytes(8).toString('hex')}.json`;
      break;
    }
    case 'logo':
      if (!SAFE_IMAGE.test(type)) { throw bad('A logo is an image'); }
      size = sizeOf(b.size, 10 * MB, 'A logo is');
      path = `logos/${randomBytes(10).toString('hex')}`;
      break;
    case 'drawing-labels': {
      const drawing = typeof b.drawingId === 'string' ? await store.records.get('technical-drawing', b.drawingId) : null;
      if (!drawing) { throw new AccessError(404, 'No such drawing'); }
      await assetFor(store, drawing.assetId, uid, true);
      size = sizeOf(b.size, 50 * MB, 'Labels are');
      path = `labels/${b.drawingId}.json`;
      break;
    }
    case 'project-document': {
      if (typeof b.projectId !== 'string' || !b.projectId || b.projectId.includes('/') || b.projectId.includes('..')) { throw bad('Which inspection (projectId)'); }
      await projectFor(store, b.projectId, uid, true);
      if (!(type === 'application/pdf' || SAFE_IMAGE.test(type))) { throw bad('A document is a PDF or an image'); }
      size = sizeOf(b.size, 50 * MB, 'A document is');
      path = `project-documents/${b.projectId}/${randomBytes(8).toString('hex')}-${safeName(b.name)}`;
      break;
    }
    default: throw bad('What the file is for (purpose)');
  }
  return { signed: true, path, uploadUrl: await writeLink(path, type || 'application/octet-stream', 3600, size) };
}

/** A new 3D model of the asset (its source to upload next), or one's own stopped upload of the same file carried on. */
export async function newModel(store: Store, uid: string, assetId: string, b: any) {
  const asset = await assetFor(store, assetId, uid, true);
  await needModule(store, asset, 'model-3d');
  const size = sizeOf(b?.size, 20 * 1024 * MB, 'A model file is');
  if (b?.projectId) { await projectFor(store, String(b.projectId), uid, false); }
  const fileName = String(b?.fileName || '');
  // carried on: one's own model of this asset still waiting for this same file
  const was = typeof b?.resume === 'string' && /^[0-9a-f]{20}$/.test(b.resume) ? await store.records.get('models', b.resume) : null;
  const resumed = !!was && !was.deleted && was.assetId === asset.id && was.createdBy === uid && was.tiling?.status === 'uploading'
    && was.pendingSource?.fileName === fileName && Number(was.pendingSource?.size) === size;
  const id = resumed ? was!.id : randomBytes(10).toString('hex');
  const path = resumed ? String(was!.pendingSource.path) : `models-source/${id}/${safeName(b?.fileName)}`;
  if (resumed && await fileExists(path)) { return { modelId: id, path, signed: true, stored: true, resumed: true }; }
  if (!resumed) {
    await store.records.create('models', id, {
      assetId: asset.id, type: '3D', pipeline: 'v2', title: String(b?.title || b?.fileName || 'Model').trim().slice(0, 200),
      upAxis: b?.upAxis || null, tiling: { status: 'uploading' }, projectId: b?.projectId || null, createdBy: uid, createdTime: new Date(),
      pendingSource: { path, fileName, size },
    });
  }
  if (size >= MULTIPART_FROM) {
    const m = await multipartFor(path, 'application/octet-stream', size, uid, resumed ? was!.pendingSource?.multipart?.uploadId : null);
    await store.records.update('models', id, cur => cur?.pendingSource ? { pendingSource: { ...cur.pendingSource, multipart: { uploadId: m.uploadId } } } : null);
    return { modelId: id, path, signed: true, resumed, multipart: { token: m.token, partSize: m.partSize, parts: m.parts } };
  }
  return { modelId: id, path, signed: true, resumed, uploadUrl: await writeLink(path, 'application/octet-stream', 6 * 3600, size) };
}

/** A model's source is stored: recorded, and tiling started. */
export async function modelSourceStored(store: Store, uid: string, authorization: string, modelId: string, b: any, reportBase: string) {
  const model = await store.records.get('models', modelId);
  if (!model || model.deleted) { throw new AccessError(404, 'Not found'); }
  await assetFor(store, model.assetId, uid, true);
  const p = model.pendingSource;
  if (!p?.path) { throw bad('This model has no upload waiting'); }
  if (!(await fileExists(p.path))) { throw bad('The file has not arrived'); }
  await store.records.update('models', modelId, cur => ({ source: { path: p.path, fileName: p.fileName, sizeMB: Math.round(p.size / 104857.6) / 10 },
    pendingSource: null, tiling: { ...(cur.tiling || {}), status: 'uploaded' } }));
  return startTiling(store, uid, authorization, modelId, { engine: b?.engine || 'auto' }, reportBase);
}

/** A new plant layout of the asset (its drawing to upload next). */
export async function newPlantLayout(store: Store, uid: string, assetId: string, b: any) {
  const asset = await assetFor(store, assetId, uid, true);
  await needModule(store, asset, 'plant-layout');
  const size = sizeOf(b?.size, 500 * MB, 'A drawing is');
  const id = randomBytes(10).toString('hex');
  const path = `plant-layouts/${id}/source.dxf`;
  await store.records.create('plant_layouts', id, { assetId: asset.id, domain: asset.domain || null, companyId: asset.companyId || null,
    fileName: String(b?.fileName || 'drawing.dxf').slice(0, 300), status: 'uploading', createdBy: uid, createdAt: new Date(), pendingSize: size });
  if (size >= MULTIPART_FROM) {
    const m = await multipartFor(path, 'application/dxf', size, uid);
    return { layoutId: id, path, signed: true, multipart: { token: m.token, partSize: m.partSize, parts: m.parts } };
  }
  return { layoutId: id, path, signed: true, uploadUrl: await writeLink(path, 'application/dxf', 6 * 3600, size) };
}

/** A layout's drawing is stored: recorded (the app then asks for it to be read). */
export async function layoutSourceStored(store: Store, uid: string, layoutId: string) {
  const layout = await store.records.get('plant_layouts', layoutId);
  if (!layout) { throw new AccessError(404, 'No such layout'); }
  await assetFor(store, layout.assetId, uid, true);
  if (layout.status !== 'uploading') { throw bad('This layout has no upload waiting'); }
  const path = `plant-layouts/${layoutId}/source.dxf`;
  if (!(await fileExists(path))) { throw bad('The drawing has not arrived'); }
  await store.records.update('plant_layouts', layoutId, () => ({ status: 'uploaded', pendingSize: null,
    source: { path, fileName: layout.fileName, sizeMB: Math.round((Number(layout.pendingSize) || 0) / 104857.6) / 10 } }));
  return { ok: true };
}


export function fileRoutes(store: Store): { files: Router, assets: Router, models: Router, layouts: Router } {
  const files = Router(), assets = Router(), models = Router(), layouts = Router();
  const auth = (req: any) => String(req.headers.authorization || '');
  files.post('/link', handler(async (req, res) => { res.json(await fileLink(store, res.locals.uid, req.body?.path)); }));
  files.post('/upload', handler(async (req, res) => { res.json(await uploadLink(store, res.locals.uid, req.body || {})); }));
  assets.post('/:id/models', handler(async (req, res) => { res.json(await newModel(store, res.locals.uid, req.params.id, req.body || {})); }));
  assets.post('/:id/plant-layouts', handler(async (req, res) => { res.json(await newPlantLayout(store, res.locals.uid, req.params.id, req.body || {})); }));
  models.post('/:id/source', handler(async (req, res) => {
    res.json(await modelSourceStored(store, res.locals.uid, auth(req), req.params.id, req.body || {}, apiBase(req)));
  }));
  layouts.post('/:id/source', handler(async (req, res) => { res.json(await layoutSourceStored(store, res.locals.uid, req.params.id)); }));
  return { files, assets, models, layouts };
}
