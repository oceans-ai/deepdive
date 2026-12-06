/**
 * Photos that show people (security review G8; decided 2026-11-30: flag and hold, a manual blur now; automatic
 * flagging and face blurring with a bundled model later). A photo's EXIF (time, place, camera) is kept: the platform
 * needs it.
 *
 * - An organisation can ask for a declaration with every upload (organisations.photos.declare): the uploader says the
 *   photos show no one, or that they will mark those that do (signed-uploads.ts refuses an upload without it).
 * - An image marked "shows people" (images.showsPeople) is held back from clients and from reports until it is
 *   blurred (heldBack).
 * - Blurring: an editor draws boxes over the people; the jobs worker blurs them in every copy of the file (original,
 *   medium, thumbnail; EXIF kept), and the hold lifts (images.blurred).
 *
 *   PUT  /v1/orgs/:orgId/photo-policy   { declare }                 administrators
 *   POST /v1/images/:id/people          { showsPeople }             the inspection's editors
 *   POST /v1/images/:id/blur            { regions: [{ x, y, w, h }] }   fractions of the image (0..1), up to 50
 */
import { Router } from 'express';
import { AccessError, can, canEditProject } from '../access';
import { Store } from './store';
import { handler } from './http';
import { Handler } from '../jobs/handlers';

/** Held back from clients and reports: marked as showing people, and not blurred since. */
export const heldBack = (img: any): boolean => !!img?.showsPeople && !img?.blurred;

/** Whether this organisation asks uploaders to declare that photos show no one (or will be marked). */
export async function declarationNeeded(store: Store, orgId: string | null): Promise<boolean> {
  const o: any = orgId ? await store.records.get('organisations', orgId).catch(() => null) : null;
  return !!o?.photos?.declare;
}

async function editableImage(store: Store, uid: string, id: string, changesFile = false) {
  const img = /^[A-Za-z0-9_.-]{3,200}$/.test(id) ? await store.records.get('images', id) : null;
  if (!img || img.deleted) { throw new AccessError(404, 'No such image'); }
  const project = img.projectId ? await store.project(img.projectId) : null;
  if (!project || !(await canEditProject(project, uid))) { throw new AccessError(403, 'The inspection\'s editors do this'); }
  // a sealed inspection's photo can be held back (marked), never changed: its sealed copy stays as it was sealed
  if (changesFile && project.sealed) { throw new AccessError(409, `This inspection is sealed (revision ${project.sealed.revision}): mark the photo as showing people to hold it back from clients and reports`); }
  return img;
}

export function photoRoutes(store: Store): Router {
  const r = Router();
  r.put('/v1/orgs/:orgId/photo-policy', handler(async (req: any, res) => {
    const orgId = String(req.params.orgId);
    if (!(await can(res.locals.uid, 'administer', { orgId }, 'organisation'))) { throw new AccessError(403, 'Its administrators set this'); }
    const declare = req.body?.declare === true;
    await store.records.update('organisations', orgId, cur => ({ photos: { ...(cur?.photos || {}), declare, setBy: res.locals.uid, setAt: new Date().toISOString() } }));
    res.json({ declare });
  }));
  r.post('/v1/images/:id/people', handler(async (req: any, res) => {
    const img = await editableImage(store, res.locals.uid, String(req.params.id));
    const on = req.body?.showsPeople === true;
    await store.records.update('images', img.id, () => ({ showsPeople: on, showsPeopleBy: res.locals.uid, showsPeopleAt: new Date().toISOString() }));
    res.json({ id: img.id, showsPeople: on, heldBack: on && !img.blurred });
  }));
  r.post('/v1/images/:id/blur', handler(async (req: any, res) => {
    const img = await editableImage(store, res.locals.uid, String(req.params.id), true);
    const regions = (Array.isArray(req.body?.regions) ? req.body.regions : []).slice(0, 50).map((x: any) => ({
      x: Number(x?.x), y: Number(x?.y), w: Number(x?.w), h: Number(x?.h) }))
      .filter((x: any) => [x.x, x.y, x.w, x.h].every(Number.isFinite) && x.w > 0 && x.h > 0 && x.x >= 0 && x.y >= 0 && x.x + x.w <= 1.0001 && x.y + x.h <= 1.0001);
    if (!regions.length) { throw new AccessError(400, 'regions: boxes over the people, as fractions of the image (x, y, w, h between 0 and 1)'); }
    if (!img.fileUrl) { throw new AccessError(409, 'The image is still being prepared'); }
    await store.records.update('images', img.id, () => ({ blurRequest: { regions, by: res.locals.uid, at: new Date().toISOString() } }));
    res.status(202).json({ id: img.id, queued: true });
  }));
  return r;
}

/** The blur itself, in the jobs worker (ImageMagick): each copy of the file, the boxes blurred, its EXIF kept. */
export async function blurImage(store: Store, id: string): Promise<void> {
  const img = await store.records.get('images', id);
  const req = img?.blurRequest;
  if (!img || !req?.regions?.length) { return; }
  const fs = require('fs'), os = require('os'), path = require('path');
  const { execFile } = require('child_process');
  const run = (args: string[]) => new Promise<void>((ok, bad) => execFile('convert', args, { timeout: 300000 }, (e: any) => e ? bad(e) : ok()));
  const { readFile, writeFile, pathOf } = require('./files');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blur-'));
  try {
    const copies = [...new Set(['fileUrl', 'rawFileUrl', 'mediumFileUrl', 'thumbFileUrl'].map(k => pathOf(img[k])).filter(Boolean))] as string[];
    const probe = require('probe-image-size');
    for (const p of copies) {
      if (!/\.(jpe?g|png|tiff?|webp)$/i.test(p)) { continue; }           // (a raw file of another kind: its JPEG copies are blurred)
      const data: Buffer = await readFile(p);
      const dims = probe.sync(data) || {};
      const turned = Number(dims.orientation) >= 5;
      const W = turned ? Number(dims.height) : Number(dims.width), H = turned ? Number(dims.width) : Number(dims.height);
      if (!W || !H) { continue; }
      const ext = path.extname(p) || '.jpg';
      const src = path.join(dir, `in${ext}`), out = path.join(dir, `out${ext}`);
      fs.writeFileSync(src, data);
      // boxes in the image as people see it (EXIF orientation applied); a blur strong enough that no face can be read
      const sigma = Math.max(8, Math.round(Math.max(W, H) / 60));
      const args = [src, '-auto-orient'];
      for (const g of req.regions) {
        const x = Math.max(0, Math.round(g.x * W)), y = Math.max(0, Math.round(g.y * H));
        const w = Math.max(1, Math.round(g.w * W)), h = Math.max(1, Math.round(g.h * H));
        args.push('-region', `${w}x${h}+${x}+${y}`, '-blur', `0x${sigma}`, '+region');
      }
      args.push('-orient', 'TopLeft', out);        // (turned already: its EXIF says so; the rest of the EXIF kept)
      await run(args);
      await writeFile(p, fs.readFileSync(out), /png$/i.test(ext) ? 'image/png' : /webp$/i.test(ext) ? 'image/webp' : /tiff?$/i.test(ext) ? 'image/tiff' : 'image/jpeg');
    }
    await store.records.update('images', id, cur => ({ blurRequest: null, blurred: { at: new Date().toISOString(), by: req.by, boxes: req.regions.length,
                                                                                    before: cur?.blurred ? (cur.blurred.boxes || 0) : 0 } }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export const blurOnRequest: Handler = {
  name: 'blur-image', kind: 'images', on: ['update'],
  async run(store, c) { if (c.after?.blurRequest && JSON.stringify(c.after.blurRequest) !== JSON.stringify(c.before?.blurRequest || null)) { await blurImage(store, c.id); } },
};
