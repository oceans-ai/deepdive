/**
 * An image's temperature map (jobs/thermal.ts describes it). The thermal service reads the image and writes the map
 * file (thermal/{imageId}.i16) and reads no records: the API sends the image's record and its inspection's camera,
 * and writes the thermal record returned (images/{id}.thermal), which starts the scan (jobs/thermal.ts).
 *
 *   POST /v1/images/:id/temperatures   { conditions? }   (read again with the capture conditions given)
 *   POST /v1/inspections/:id/temperatures   { dataSetPath, conditions?, onlyMissing? }   a data set's, queued (work/kinds.ts read-temperatures)
 *
 * The upload pipeline (index.ts generateThumbnail) calls mapTemperatures in-process for each thermal image.
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { projectFor } from './guards';
import { Store } from './store';
import { handler } from './http';
import { longCall } from '../http';
import { signed } from './services';
import { enqueue, orgOf } from '../work/queue';
import type { WorkContext } from '../work/runner';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
const mapUrl = () => process.env.THERMAL_MAP_URL || 'http://localhost:5003/temperature_map/';

/** Reads an image's temperatures and records them; access is the caller's to check. Returns the thermal record. */
export async function mapTemperatures(store: Store, imageId: string, authorization: string, conditions?: any): Promise<any> {
  const image = await store.records.get('images', imageId);
  if (!image || image.deleted) { throw fail(404, 'No such image'); }
  const project = image.projectId ? await store.records.get('projects', image.projectId) : null;
  const call = await signed({
    imageId,
    image: { fileName: image.fileName || '', metaData: image.metaData || {}, rawFileUrl: image.rawFileUrl || null, fileUrl: image.fileUrl || null,
             thermal: { conditions: image.thermal?.conditions || null } },
    cameraModel: project?.cameraModel || '', ...(conditions != null ? { conditions } : {}),
  }, authorization);
  const r = await axios.post(mapUrl(), call.data, { headers: call.headers, timeout: 120000, ...longCall })
    .catch((e: any) => {
      const status = e?.response?.status;
      throw fail(status === 422 ? 422 : 502, e?.response?.data?.data?.message || 'The thermal service could not read the temperatures');
    });
  const thermal = r.data?.thermal;
  if (!thermal?.mapPath) { throw fail(502, 'The thermal service gave no temperatures'); }
  await store.records.update('images', imageId, cur => (cur && !cur.deleted ? { thermal } : null));
  return thermal;
}

const dataSetOf = (projectId: string, path: string) => {
  if (!path.startsWith(`projects/${projectId}/folders/`) || path.split('/').length !== 4) { throw fail(400, 'A data set of the inspection is required'); }
};

/** Queued: a data set's temperatures read again (with these capture conditions). */
export async function queueTemperatures(store: Store, uid: string, projectId: string, path: string, conditions: any, onlyMissing = false) {
  dataSetOf(projectId, path);
  const project = await projectFor(store, projectId, uid, true);
  const set = await store.dataSet(path);
  if (!set) { throw fail(404, 'This data set has been removed'); }
  return enqueue(store, { type: 'read-temperatures', uid, orgId: orgOf(project), projectId, assetId: project.assetId || null, subject: path,
                          key: `temperatures:${path}${onlyMissing ? ":missing" : ""}`, title: `Reading temperatures: ${set.name || 'a data set'}`, input: { projectId, path, conditions: conditions ?? null, onlyMissing } });
}

/** A data set's images' temperatures read, three at a time (the queue runs it). */
export async function readTemperaturesOf(store: Store, uid: string, projectId: string, path: string, conditions: any, ctx?: WorkContext, onlyMissing = false) {
  await projectFor(store, projectId, uid, true);
  const ids = (await store.records.list('images', { projectId, folderPath: path })).filter(d => !d.deleted && !d.parentImgId && !d.videoId && !(onlyMissing && d.thermal?.mapPath)).map(d => d.id);
  let next = 0, done = 0, failed = 0, reason = '';
  const worker = async () => {
    while (next < ids.length) {
      ctx?.check();
      const id = ids[next++];
      await mapTemperatures(store, id, '', conditions ?? undefined).then(() => { done++; })
        .catch((e: any) => { failed++; reason = e?.message || 'the temperatures could not be read'; });
      await ctx?.progress(`${done + failed} of ${ids.length}`, Math.round(100 * (done + failed) / Math.max(1, ids.length)));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { images: ids.length, done, failed, reason: reason || null };
}

export function temperatureRoutes(store: Store): { images: Router, inspections: Router } {
  const images = Router(), inspections = Router();
  inspections.post('/:id/temperatures', handler(async (req, res) => {
    res.json(await queueTemperatures(store, res.locals.uid, req.params.id, String(req.body?.dataSetPath || ''), req.body?.conditions, !!req.body?.onlyMissing));
  }));
  images.post('/:id/temperatures', handler(async (req, res) => {
    const image = await store.records.get('images', req.params.id);
    if (!image || image.deleted || !image.projectId) { throw fail(404, 'No such image'); }
    await projectFor(store, image.projectId, res.locals.uid, true);
    res.json({ success: true, thermal: await mapTemperatures(store, req.params.id, String(req.headers.authorization || ''), req.body?.conditions) });
  }));
  return { images, inspections };
}
