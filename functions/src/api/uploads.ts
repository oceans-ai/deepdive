/**
 * Uploads without duplicates (uploads.ts describes how files are named after their fingerprint), written against the
 * store; the platform API serves these, and checkUploads and findDuplicates are wrappers over the same code until the
 * app has moved off them.
 *
 *   POST /v1/inspections/:id/upload-check   { fingerprints }   which files are in this inspection already (and in which
 *                                                              data set), and which in another inspection of the asset
 *   GET  /v1/inspections/:id/duplicates                         images uploaded more than once, before fingerprints
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { projectFor } from './guards';

const STALE_MS = 3 * 60 * 1000;       // a record started this long ago without its files is taken as a failed upload
const ms = (v: any): number => {
  if (!v) { return 0; }
  if (typeof v.toMillis === 'function') { return v.toMillis(); }
  const d = new Date(v.$time || (v._seconds != null ? v._seconds * 1000 : v));
  return isNaN(d.getTime()) ? 0 : d.getTime();
};

/** Whether a record stands for a file in the inspection: not deleted, and finished or still being made. */
export function present(d: any): boolean {
  return !!d && !d.deleted && (!!d.fileUrl || Date.now() - ms(d.uploadStartedAt) < STALE_MS);
}

const chunks = <T>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** Data set names by path, read once each. */
function dataSetNames(store: Store) {
  const names = new Map<string, Promise<string>>();
  return (p: string): Promise<string> => {
    if (!p) { return Promise.resolve('Not in a data set'); }
    if (!names.has(p)) { names.set(p, store.dataSet(p).then(d => d?.name || 'Data set').catch(() => 'Data set')); }
    return names.get(p)!;
  };
}

export async function checkUploads(store: Store, uid: string, projectId: string, fingerprints: any) {
  const fps: string[] = Array.from(new Set((Array.isArray(fingerprints) ? fingerprints : []).map(String).filter((f: string) => /^[0-9a-f]{16,64}$/.test(f))));
  if (fps.length > 20000) { throw new AccessError(400, 'At most 20,000 files at a time'); }
  const project = await projectFor(store, projectId, uid, false);
  const here: any[] = [];
  for (const kind of ['images', 'videos'] as const) {
    for (const part of chunks(fps, 300)) {
      const docs = await Promise.all(part.map(f => store.records.get(kind, `${projectId}_${f}`)));
      // (one whose file never arrived isn't here: sending it again retries it)
      docs.forEach((d, k) => { if (present(d) && !(d!.upload?.state === 'uploading' && !d!.fileUrl)) { here.push({ fingerprint: part[k], folderPath: d!.folderPath || null, fileName: d!.fileName || '' }); } });
    }
  }
  const nameOf = dataSetNames(store);
  for (const h of here) { h.dataSet = h.folderPath ? await nameOf(h.folderPath) : 'Not in a data set'; }
  // the same files in another inspection of this asset
  const known = new Set(here.map(h => h.fingerprint));
  const elsewhere: any[] = [];
  const projects = new Map<string, any>();
  if (project.assetId) {
    for (const part of chunks(fps.filter(f => !known.has(f)), 30)) {
      for (const kind of ['images', 'videos'] as const) {
        for (const x of await store.records.list(kind, { fingerprint: { $in: part } })) {
          if (x.deleted || x.projectId === projectId) { continue; }
          if (!projects.has(x.projectId)) { projects.set(x.projectId, (await store.project(x.projectId)) || {}); }
          const p = projects.get(x.projectId);
          if (p.assetId === project.assetId && !p.deleted) { elsewhere.push({ fingerprint: x.fingerprint, inspection: p.name || 'Another inspection' }); }
        }
      }
    }
  }
  return { here, elsewhere };
}

/** Images uploaded more than once (before fingerprints): grouped by fingerprint, else by file name, capture time and
 *  image size; the copy to keep is the one people worked on (findings, reviewed, placed by hand), else the first. */
export async function findDuplicates(store: Store, uid: string, projectId: string) {
  await projectFor(store, projectId, uid, false);
  const images = (await store.records.list('images', { projectId })).filter(d => !d.deleted && !d.parentImgId && !d.videoId);
  const keyOf = (x: Doc) => {
    const m = x.metaData || {};
    if (x.fingerprint) { return `f:${x.fingerprint}`; }
    const taken = m.DateTimeOriginal || m.CreateDate;
    return x.fileName && taken ? `n:${x.fileName}|${taken}|${m.ExifImageWidth || m.ImageWidth || ''}x${m.ExifImageHeight || m.ImageHeight || ''}` : null;
  };
  const groups = new Map<string, Doc[]>();
  images.forEach(d => { const k = keyOf(d); if (k) { (groups.get(k) || groups.set(k, []).get(k))!.push(d); } });
  const repeated = Array.from(groups.values()).filter(g => g.length > 1);
  const evidence = new Map<string, any>();
  for (const part of chunks(repeated.flat(), 300)) {
    (await Promise.all(part.map(d => store.records.get('evidence', `images_${d.id}`)))).forEach((e, i) => evidence.set(part[i].id, e || {}));
  }
  const nameOf = dataSetNames(store);
  const out: any[] = [];
  for (const g of repeated) {
    const rank = (d: Doc) => {
      const e = evidence.get(d.id) || {};
      return [-(e.findingCount || 0), (e.reviewStatus || 'unreviewed') === 'unreviewed' ? 1 : 0, d.layout?.method === 'manual' ? 0 : 1,
              ms(e.createdAt) || ms(d.uploadStartedAt) || ms(d.created) || 0];
    };
    const sorted = g.slice().sort((a, b) => { const ra = rank(a), rb = rank(b); for (let i = 0; i < ra.length; i++) { if (ra[i] !== rb[i]) { return ra[i] - rb[i]; } } return 0; });
    const item = async (d: Doc) => ({ id: `images_${d.id}`, imageId: d.id, title: d.fileName || '', dataSet: await nameOf(d.folderPath || '') });
    out.push({ keep: await item(sorted[0]), extras: await Promise.all(sorted.slice(1).map(item)) });
  }
  return { groups: out, extras: out.reduce((n, g) => n + g.extras.length, 0) };
}

export function uploadsRoutes(store: Store): Router {
  const r = Router();
  r.post('/:id/upload-check', handler(async (req, res) => { res.json(await checkUploads(store, res.locals.uid, req.params.id, req.body?.fingerprints)); }));
  r.get('/:id/duplicates', handler(async (req, res) => { res.json(await findDuplicates(store, res.locals.uid, req.params.id)); }));
  return r;
}
