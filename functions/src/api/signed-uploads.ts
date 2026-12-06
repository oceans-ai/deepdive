/**
 * Uploads straight to the file store with links the API signs. The API
 * checks the person may change the inspection and claims each file's record first, so the store needs no rules:
 *
 *   POST /v1/inspections/:id/uploads          { dataSetPath, files: [{ name, type, size, fingerprint?, kind?, fields? }] }
 *        → { signed: true, files: [{ id, state: 'made' | 'done' | 'busy', path?, uploadUrl? | multipart? }] }
 *        (a file of 64 MB or more is sent in parts: multipart.ts; the same person sending it again carries on)
 *   POST /v1/inspections/:id/uploads/stored   { ids, kind? }   the files are stored: each is marked so, and prepared by
 *                                                             the job (media/prepare.ts)
 *
 * A file with a fingerprint is images/{projectId}_{fingerprint} (videos the same), made once (uploads.ts describes
 * it): the same file again comes back 'done' (in the inspection already) or 'busy' (being uploaded). fields: a
 * snapshot's parentImgId, tagIds, snapshotArea; a video frame's videoId, frame.
 */
import { randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { handler } from './http';
import { projectFor } from './guards';
import { fileExists, writeLink, safeMedia } from './files';
import { MULTIPART_FROM, multipartFor } from './multipart';
import { present } from './uploads';

const bad = (m: string) => new AccessError(400, m);
const MAX_FILES = 500;
const MAX_BYTES = 20 * 1024 ** 3;
const EXT = /^[a-z0-9]{1,5}$/;

const extOf = (name: string, type: string) => {
  const e = (String(name).split('.').pop() || '').toLowerCase();
  if (EXT.test(e) && e !== String(name).toLowerCase()) { return e; }
  const t = (String(type).split('/').pop() || '').toLowerCase();
  return EXT.test(t) ? t : 'bin';
};
const kindOf = (f: any) => (f.kind === 'video' || String(f.type || '').startsWith('video/') ? 'videos' : 'images') as 'images' | 'videos';
const newId = () => randomBytes(10).toString('hex');

/** The extra fields a snapshot or a video frame carries (nothing else is taken from the browser). */
function extraFields(f: any): any {
  const x = f?.fields || {}, out: any = {};
  if (typeof x.parentImgId === 'string') { out.parentImgId = x.parentImgId; }
  if (Array.isArray(x.tagIds)) { out.initialTagIds = x.tagIds.filter((t: any) => typeof t === 'string').slice(0, 200); }
  if (x.snapshotArea && typeof x.snapshotArea === 'object') { out.snapshotArea = x.snapshotArea; }
  if (typeof x.videoId === 'string') { out.videoId = x.videoId; }
  if (x.frame != null && isFinite(Number(x.frame))) { out.frame = Number(x.frame); }
  // a video frame's line of the inspection's log (an ROV's): kept with the frame, as the older uploads did
  if (x.logFrame && typeof x.logFrame === 'object' && !Array.isArray(x.logFrame) && JSON.stringify(x.logFrame).length < 4000) { out.logFrame = x.logFrame; }
  return out;
}

export async function startUploads(store: Store, uid: string, projectId: string, body: any) {
  const project = await projectFor(store, projectId, uid, true);
  const setPath = String(body?.dataSetPath || '');
  if (!setPath.startsWith(`projects/${projectId}/folders/`) || setPath.split('/').length !== 4 || !(await store.dataSet(setPath))) {
    throw bad('A data set of the inspection is required');
  }
  const files = Array.isArray(body?.files) ? body.files : [];
  if (!files.length || files.length > MAX_FILES) { throw bad(`Send 1 to ${MAX_FILES} files at a time`); }
  // the organisation asks uploaders to say their photos show no one, or that they will mark those that do (photos.ts)
  const owner = (await store.asset(project.assetId).catch(() => null))?.ownerOrg || project.domain || null;
  if (body?.peopleDeclared !== true && await require('./photos').declarationNeeded(store, owner)) {
    throw Object.assign(bad('Your organisation asks you to confirm that these photos show no one, or that you will mark those that do'), { code: 'declare-people' });
  }
  const out: any[] = [];
  for (const f of files) {
    const type = String(f?.type || '');
    if (!safeMedia(type)) { throw bad(`${f?.name || 'A file'} is not a photo or a video deepdive takes (JPEG, PNG, TIFF, WebP, HEIC; MP4, MOV, WebM…)`); }
    if (!(Number(f.size) > 0 && Number(f.size) <= MAX_BYTES)) { throw bad(`${f?.name || 'A file'}: its size is needed (up to 20 GB)`); }
    const fp = typeof f.fingerprint === 'string' && /^[0-9a-f]{16,64}$/.test(f.fingerprint) ? f.fingerprint : null;
    // named after its fingerprint (no duplicates), unless a copy was asked for ("Upload all anyway")
    // (a copy keeps the fingerprint in its name, with a part of its own: as the uploads before signed links named them)
    const kind = kindOf(f), id = fp ? (f.copy === true ? `${projectId}_${fp}-${randomBytes(4).toString('hex')}` : `${projectId}_${fp}`) : newId();
    const path = `${kind}/projects/${id}.${extOf(f.name, type)}`;
    const rec = { projectId, assetId: project.assetId || null, folderPath: setPath, fileName: String(f.name || '').slice(0, 300), deleted: false,
      ...(fp ? { fingerprint: fp } : {}), ...extraFields(f), uploadStartedAt: new Date(),
      ...(body?.peopleDeclared === true ? { peopleDeclared: { by: uid, at: new Date().toISOString() } } : {}),
      upload: { state: 'uploading', path, contentType: type, size: Number(f.size), by: uid, at: store.now() } };
    // made once: a record there and not stale is this file in the inspection already (or being uploaded)
    const got = await store.records.transaction(async tx => {
      const cur = await tx.get(kind, id);
      // the same person sending a file again whose upload didn't arrive (a retry): a new link for the same record
      const retry = cur && !cur.deleted && !cur.fileUrl && cur.upload?.state === 'uploading' && cur.upload?.by === uid;
      if (present(cur) && !retry) { return { state: cur!.fileUrl ? 'done' as const : 'busy' as const }; }
      tx.set(kind, id, retry ? { ...rec, upload: { ...rec.upload, multipart: cur!.upload?.multipart || null } } : rec);
      return { state: 'made' as const, before: retry ? cur!.upload : null };
    });
    if (got.state !== 'made') { out.push({ id, state: got.state }); continue; }
    // sent before, but the page closed before it was marked stored: it is stored now
    if (got.before?.path === path && await fileExists(path)) {
      await store.records.update(kind, id, cur => (cur?.upload?.state === 'uploading'
        ? { uploadStartedAt: new Date(), upload: { ...cur.upload, state: 'stored', storedAt: store.now() } } : null));
      out.push({ id, state: 'done' });
      continue;
    }
    if (Number(f.size) >= MULTIPART_FROM) {
      const m = await multipartFor(path, type, Number(f.size), uid, got.before?.multipart?.uploadId);
      await store.records.update(kind, id, cur => (cur?.upload?.state === 'uploading' ? { upload: { ...cur.upload, multipart: { uploadId: m.uploadId } } } : null));
      out.push({ id, state: 'made', path, multipart: { token: m.token, partSize: m.partSize, parts: m.parts } });
    } else {
      out.push({ id, state: 'made', path, uploadUrl: await writeLink(path, type, 6 * 3600, Number(f.size)) });
    }
  }
  return { signed: true, files: out };
}

export async function uploadsStored(store: Store, uid: string, projectId: string, body: any) {
  await projectFor(store, projectId, uid, true);
  const kind = body?.kind === 'videos' ? 'videos' : 'images';
  const ids: string[] = (Array.isArray(body?.ids) ? body.ids : []).filter((x: any) => typeof x === 'string' && x && !x.includes('/'));
  if (!ids.length || ids.length > MAX_FILES) { throw bad(`Send 1 to ${MAX_FILES} ids at a time`); }
  const result: Record<string, string> = {};
  for (const id of ids) {
    const rec = await store.records.get(kind, id);
    if (!rec || rec.projectId !== projectId || rec.upload?.state !== 'uploading') { result[id] = rec?.upload?.state || 'unknown'; continue; }
    if (!(await fileExists(rec.upload.path))) { result[id] = 'missing'; continue; }
    await store.records.update(kind, id, cur => (cur?.upload?.state === 'uploading'
      ? { uploadStartedAt: new Date(), upload: { ...cur.upload, state: 'stored', storedAt: store.now() } } : null));
    result[id] = 'stored';
  }
  return { files: result };
}

export function signedUploadRoutes(store: Store): Router {
  const r = Router();
  r.post('/:id/uploads', handler(async (req, res) => { res.json(await startUploads(store, res.locals.uid, req.params.id, req.body || {})); }));
  r.post('/:id/uploads/stored', handler(async (req, res) => { res.json(await uploadsStored(store, res.locals.uid, req.params.id, req.body || {})); }));
  return r;
}
