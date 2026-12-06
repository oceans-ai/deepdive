/**
 * The upload pipeline: an uploaded image or video made ready for review, written against the store and the
 * files layer (api/files.ts). The browser stores the file with a signed upload link from the API (api/signed-uploads.ts),
 * which then marks the record's upload stored; the job handler below prepares it:
 *
 *   images   a thumbnail (200 x 200 at most) and a medium copy (1280 wide), a JPEG copy of an image that isn't one (a
 *            radiometric TIFF keeps its original too), the EXIF metadata (GPS in decimal degrees, the ground the
 *            corners see), the camera and capture from the file name, the data set's camera and equipment, the
 *            organisation's storage use, and a thermal image's temperatures (api/temperatures.ts)
 *   videos   a poster frame (at 1 s)
 *
 * Records keep paths (fileUrl, rawFileUrl, mediumFileUrl, thumbFileUrl; posterImage), signed as the API sends them
 * (api/links.ts). The tools are ImageMagick (convert), ffmpeg and exiftool, in the job worker's image
 * (dev/jobs/Dockerfile). Safe to repeat: a record already prepared is left.
 */
import { enqueue } from '../work/queue';
import { classOfAsset, packOfClass } from '../packs';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Store } from '../api/store';
import { readFile, writeFile } from '../api/files';
import { captureOf, deviceOf, equipmentAmong, thermalSet } from '../cameras';
import { cornersOf, withDecimalGps } from './geo';
import { Handler } from '../jobs/handlers';

const run = promisify(execFile);
const probe = require('probe-image-size');
const THUMB = 200, MEDIUM_WIDTH = 1280;

/** The image's metadata as exiftool reads it (its default text, as the Firebase pipeline keeps it; no File: group). */
async function exifText(file: string): Promise<any> {
  const bin = process.env.EXIFTOOL || require('dist-exiftool');
  const { stdout } = await run(bin, ['-j', '--File:all', file], { maxBuffer: 32 * 1024 * 1024 }).catch(() => ({ stdout: '[]' }));
  try { const d = JSON.parse(stdout)[0] || {}; delete d.SourceFile; return d; } catch { return {}; }
}

/** A data set's camera and the register's equipment it is, noted once (cameras.ts noteDevice, on the store). */
async function noteDevice(store: Store, setPath: string, meta: any, domain: string | null): Promise<void> {
  const d = deviceOf(meta);
  if (!d || !setPath?.startsWith('projects/')) { return; }
  const set: any = await store.dataSet(setPath);
  if (!set) { return; }
  const same = (c: any) => c.make === d.make && c.model === d.model && (c.serial || null) === d.serial && (c.droneSerial || null) === d.droneSerial;
  if ((set.cameras || []).some(same)) { return; }
  const uses = domain ? equipmentAmong(d, await store.records.list('equipment', { domain })) : [];
  const known = new Set((set.equipment || []).map((u: any) => u.id));
  const fresh = uses.filter(u => !known.has(u.id));
  await store.updateDataSet(setPath, { cameras: [...(set.cameras || []), d], ...(fresh.length ? { equipment: [...(set.equipment || []), ...fresh] } : {}) });
}

/** The organisation's storage use, in GB. */
async function addStorageUse(store: Store, assetId: string | null, bytes: number): Promise<void> {
  if (!assetId || !bytes) { return; }
  const asset = await store.records.get('assets', assetId);
  if (!asset?.domain) { return; }
  await store.records.update('domain-users', asset.domain, cur => (cur ? { usedStorage: (Number(cur.usedStorage) || 0) + bytes / (1024 ** 3) } : null)).catch(() => null);
}

export async function prepareImage(store: Store, id: string): Promise<void> {
  const rec = await store.records.get('images', id);
  const up = rec?.upload;
  if (!rec || rec.deleted || up?.state !== 'stored' || !up.path) { return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-'));
  try {
    const ext = path.extname(up.path) || '.jpg';
    const local = path.join(dir, `source${ext}`);
    const data = await readFile(up.path);
    fs.writeFileSync(local, data);
    const folder = path.posix.dirname(up.path);
    const paths = { thumb: `${folder}/${id}-thumbnail.jpg`, medium: `${folder}/${id}-medium.jpg`, original: `${folder}/${id}-original.jpg` };
    const isJpeg = /\.jpe?g$/i.test(up.path) || /jpe?g$/i.test(up.contentType || '');
    const dims = probe.sync(data) || {};
    const turned = Number(dims.orientation) >= 5;
    const width = Number(dims.width) || 0, height = Number(dims.height) || 0;
    const mediumH = width ? Math.round(MEDIUM_WIDTH * height / width) : MEDIUM_WIDTH;
    const thumbLocal = path.join(dir, 'thumb.jpg'), mediumLocal = path.join(dir, 'medium.jpg'), originalLocal = path.join(dir, 'original.jpg');
    await run('convert', [local, '-thumbnail', `${THUMB}x${THUMB}>`, `jpg:${thumbLocal}`]);
    await run('convert', [local, '-resize', `${MEDIUM_WIDTH}x${mediumH}`, `jpg:${mediumLocal}`]);
    await writeFile(paths.thumb, fs.readFileSync(thumbLocal), 'image/jpeg');
    await writeFile(paths.medium, fs.readFileSync(mediumLocal), 'image/jpeg');
    if (!isJpeg) {
      await run('convert', [local, `jpg:${originalLocal}`]);
      await writeFile(paths.original, fs.readFileSync(originalLocal), 'image/jpeg');
    }
    const project = rec.projectId ? await store.records.get('projects', rec.projectId) : null;
    const exif = withDecimalGps(await exifText(local));
    const corners = cornersOf(exif, project?.cameraModel || '');
    const capture = captureOf(rec.fileName || '');
    const fields: any = {
      fileUrl: isJpeg ? up.path : paths.original, rawFileUrl: up.path, thumbFileUrl: paths.thumb, mediumFileUrl: paths.medium,
      originalFileSize: { width: turned ? height : width, height: turned ? width : height },
      mediumFileSize: { width: turned ? mediumH : MEDIUM_WIDTH, height: turned ? MEDIUM_WIDTH : mediumH },
      thumbFileSize: { width: THUMB, height: THUMB },
      metaData: exif, createdAt: new Date().toISOString(),
      ...(capture ? { camera: capture.camera, capture: capture.capture } : {}),
      ...(Array.isArray(corners) && corners.length ? { imageCornerGps: ([] as any[]).concat(...corners) } : {}),
    };
    let done = false;
    await store.records.update('images', id, cur => {
      if (!cur || cur.deleted || cur.upload?.state !== 'stored') { return null; }
      done = true;
      return { ...fields, upload: { ...cur.upload, state: 'prepared', preparedAt: store.now() } };
    });
    if (!done) { return; }       // removed, or prepared meanwhile
    await addStorageUse(store, rec.assetId || project?.assetId || null, Number(up.size) || data.length);
    const set = rec.folderPath ? await store.dataSet(rec.folderPath) : null;
    await noteDevice(store, rec.folderPath, exif, project?.domain || null).catch(e => console.error('camera not noted on the data set', e?.message || e));
    // the AI in use on new photos, when the organisation runs it on upload for their family (api/ai-detect.ts runOnUpload)
    await askAiOnUpload(store, rec, project, thermalSet(set, project) ? 'thermal' : 'visual').catch(e => console.warn('AI on upload not asked', e?.message || e));
    if (thermalSet(set, project)) {
      // temperatures read once (the thermal service); the scan follows (jobs/thermal.ts)
      const { mapTemperatures } = await import('../api/temperatures');
      await mapTemperatures(store, id, '').catch((e: any) => console.error('temperature map not made', id, e?.message || e));
    }
  } catch (e: any) {
    console.error('prepareImage', id, e?.message || e);
    await store.records.update('images', id, cur => (cur?.upload?.state === 'stored'
      ? { upload: { ...cur.upload, state: 'failed', error: String(e?.message || e).slice(0, 300) } } : null)).catch(() => null);
    throw e;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function prepareVideo(store: Store, id: string): Promise<void> {
  const rec = await store.records.get('videos', id);
  const up = rec?.upload;
  if (!rec || rec.deleted || up?.state !== 'stored' || !up.path) { return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-'));
  try {
    const local = path.join(dir, `source${path.extname(up.path) || '.mp4'}`);
    const data = await readFile(up.path);
    fs.writeFileSync(local, data);
    const posterLocal = path.join(dir, 'poster.jpg');
    const poster = `${path.posix.dirname(up.path)}/thumb_${id}.jpg`;
    await run('ffmpeg', ['-y', '-i', local, '-vframes', '1', '-an', '-s', '200x200', '-ss', '1', posterLocal]).catch(() =>
      run('ffmpeg', ['-y', '-i', local, '-vframes', '1', '-an', '-s', '200x200', posterLocal]));     // shorter than a second
    await writeFile(poster, fs.readFileSync(posterLocal), 'image/jpeg');
    let done = false;
    await store.records.update('videos', id, cur => {
      if (!cur || cur.deleted || cur.upload?.state !== 'stored') { return null; }
      done = true;
      return { fileUrl: up.path, posterImage: poster, created: new Date(), upload: { ...cur.upload, state: 'prepared', preparedAt: store.now() } };
    });
    if (!done) { return; }
    const project = rec.projectId ? await store.records.get('projects', rec.projectId) : null;
    await addStorageUse(store, rec.assetId || project?.assetId || null, Number(up.size) || data.length);
  } catch (e: any) {
    console.error('prepareVideo', id, e?.message || e);
    await store.records.update('videos', id, cur => (cur?.upload?.state === 'stored'
      ? { upload: { ...cur.upload, state: 'failed', error: String(e?.message || e).slice(0, 300) } } : null)).catch(() => null);
    throw e;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** One "AI on new photos" job per inspection and capture, asked for by each photo made ready while it waits. */
async function askAiOnUpload(store: Store, rec: any, project: any, modality: string): Promise<void> {
  if (!project?.domain || !rec.projectId) { return; }
  const org = await store.records.get('organisations', project.domain).catch(() => null);
  const on = Object.entries(org?.ai?.runOnUpload || {}).filter(([k, v]: any) => v?.on && k.endsWith(`-${modality}`));
  if (!on.length) { return; }
  const asset = project.assetId ? await store.records.get('assets', project.assetId).catch(() => null) : null;
  const family = `${packOfClass(classOfAsset(asset)).key}-${modality}`;
  const setting: any = (org?.ai?.runOnUpload || {})[family];
  if (!setting?.on) { return; }
  await enqueue(store, { type: 'detect-upload', uid: rec.upload?.by || setting.by, orgId: project.domain, projectId: rec.projectId, assetId: project.assetId || null,
                         key: `detect-upload:${rec.projectId}:${modality}`, title: 'AI on new photos',
                         input: { projectId: rec.projectId, modality, reportBase: setting.reportBase || process.env.PLATFORM_API_URL || '' } });
}

const stored = (d: any) => d?.upload?.state === 'stored';

/** Prepares an image whose file has just been stored. */
export const prepareUploadedImage: Handler = {
  name: 'prepare-uploaded-image', kind: 'images', on: ['create', 'update'],
  async run(store, c) { if (stored(c.after) && !stored(c.before)) { await prepareImage(store, c.id); } },
};

/** Prepares a video whose file has just been stored. */
export const prepareUploadedVideo: Handler = {
  name: 'prepare-uploaded-video', kind: 'videos', on: ['create', 'update'],
  async run(store, c) { if (stored(c.after) && !stored(c.before)) { await prepareVideo(store, c.id); } },
};

export const MEDIA_HANDLERS: Handler[] = [prepareUploadedImage, prepareUploadedVideo];
