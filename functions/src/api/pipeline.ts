/**
 * After an upload, a data set made ready for review on its own (pipeline.ts describes the steps), and an asset's data
 * sets placed on a newly confirmed layout, written against the store; the platform API serves them.
 *
 *   POST /v1/inspections/:id/process   { dataSetPath, expected? }   temperatures, placing, scanning, one after another
 *   POST /v1/layouts/:id/place-all                                   the asset's data sets placed on its layout
 *
 * Each step is recorded on the data set (pipeline), with a sign of life while waiting, so the app can tell work that
 * stopped (a restart) from work still going.
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { assetFor, projectFor } from './guards';
import { currentLayout, placeImagesOf } from './plantlayouts';
import { scanDataSetOf } from './scans';
import { moduleOn } from './modules';
import { thermalSet } from '../cameras';
import { canEditProject } from '../access';
import { mapTemperatures } from './temperatures';
import { enqueue, orgOf } from '../work/queue';
import type { WorkContext } from '../work/runner';

const fail = (status: number, message: string) => new AccessError(status, message);

const WAIT_FOR_MAPS_MS = 240000;     // the longest wait for temperatures to be read
const NO_PROGRESS_MS = 60000;        // ... and without another one read meanwhile
const BUDGET_MS = 3300000;           // placeAllDataSets stops starting data sets after this (the api function has an hour)

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const ms = (v: any): number => {
  if (!v) { return 0; }
  if (typeof v.toMillis === 'function') { return v.toMillis(); }
  const d = new Date(v.$time || (v._seconds != null ? v._seconds * 1000 : v));
  return isNaN(d.getTime()) ? 0 : d.getTime();
};

/** A data set's preparation that stopped without saying so (no step, heartbeat or progress for 10 minutes: a restart). */
function stalled(set: any): boolean {
  const last = Math.max(ms(set?.pipeline?.at), ms(set?.pipeline?.beat), Number(set?.progress?.at || 0) * 1000);
  return Date.now() - last > 600000;
}

/** The images of a data set that are photos of their own (not snapshots or video frames). */
async function imagesOf(store: Store, projectId: string, path: string): Promise<Doc[]> {
  return (await store.records.list('images', { projectId, folderPath: path })).filter(d => !d.deleted && !d.parentImgId && !d.videoId);
}

export async function processDataSet(store: Store, uid: string, authorization: string, projectId: string, path: string, expectedIn: any,
                                     ctx?: WorkContext): Promise<any> {
  if (!path.startsWith(`projects/${projectId}/folders/`) || path.split('/').length !== 4) { throw fail(400, 'A data set of the inspection is required'); }
  const project = await projectFor(store, projectId, uid, true);
  const set0 = await store.dataSet(path);
  if (!set0) { throw fail(404, 'This data set has been removed'); }
  const thermal = thermalSet(set0, project);
  try {
    // a data set removed meanwhile isn't made again: each step checks it is there (and the preparation stops)
    const step = async (status: string, text: string, more: any = {}) => {
      ctx?.check();
      if (!(await store.dataSet(path))) { throw fail(404, 'This data set has been removed'); }
      await store.updateDataSet(path, { pipeline: { status, step: text, at: store.now(), by: uid, ...more } });
    };
    // a sign of life while waiting (steps and the services' progress are others): the app takes work without one for
    // 10 minutes to have stopped (services/tasks.service.ts stalled)
    let lastBeat = Date.now();
    const pause = async () => {
      ctx?.check();
      await sleep(10000);
      if (Date.now() - lastBeat > 60000) {
        lastBeat = Date.now();
        const cur = await store.dataSet(path).catch(() => null) as any;
        if (cur) { await store.updateDataSet(path, { pipeline: { ...(cur.pipeline || {}), beat: store.now() } }).catch(() => null); }
      }
    };
    const out: any = {};
    const expected = Number(expectedIn) || 0;
    if (expected) {                 // the uploaded files' records are made as they arrive (the upload pipeline)
      await step('waiting', 'Waiting for the uploaded images');
      const start = Date.now();
      while ((await imagesOf(store, projectId, path)).length < expected && Date.now() - start < 300000) { await pause(); }
    }
    if (thermal) {      // temperatures are read as each image arrives: wait for them
      await step('temperatures', 'Reading temperatures');
      const start = Date.now();
      let last = -1, lastChange = Date.now(), missing = 0;
      for (;;) {
        missing = (await imagesOf(store, projectId, path)).filter(d => !d.thermal?.mapPath).length;
        if (!missing) { break; }
        if (missing !== last) { last = missing; lastChange = Date.now(); }
        if (Date.now() - start > WAIT_FOR_MAPS_MS || Date.now() - lastChange > NO_PROGRESS_MS) { break; }
        await pause();
      }
      if (missing) {        // still not read (their reading was lost or failed): read them now
        await step('temperatures', `Reading ${missing} temperatures`);
        const todo = (await imagesOf(store, projectId, path)).filter(d => !d.thermal?.mapPath).map(d => d.id);
        let next = 0;
        const worker = async () => {
          while (next < todo.length) {
            const id = todo[next++];
            await mapTemperatures(store, id, authorization).catch((e: any) => console.error('processDataSet: temperatures of', id, e?.message || e));
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        missing = (await imagesOf(store, projectId, path)).filter(d => !d.thermal?.mapPath).length;
      }
      out.missingTemperatures = missing;
    }
    // the plant layout as the asset's modules have it (industry packs P5)
    const layout = project.assetId && await moduleOn(store, project.assetId, 'plant-layout') ? await currentLayout(store, project.assetId) : null;
    const pairedWith = thermal ? ((await store.dataSet(path)) as any)?.pairedWith : null;
    if (layout && pairedWith) {
      // a dual camera's thermal images are placed from their visual twins: the visual data set first (its own
      // preparation places it: wait for that; if it isn't placed on this layout after all, place it here)
      await step('placing', 'Waiting for the visual images to be placed');
      const start = Date.now();
      let other: any = null;
      for (;;) {
        other = await store.dataSet(pairedWith);
        if (!other || other.deletedDate || !['waiting', 'temperatures', 'placing'].includes(other.pipeline?.status) || Date.now() - start > 900000
            || stalled(other)) { break; }
        await pause();
      }
      if (other && !other.deletedDate && !(other.placement?.layoutId === layout.id && other.placement?.version === layout.data.version)) {
        await step('placing', 'Placing the visual images on the plant layout');
        await placeImagesOf(store, projectId, pairedWith, project, layout, uid, authorization).catch(e => console.error('processDataSet: visual twins', e?.message || e));
      }
    }
    if (layout) {
      await step('placing', 'Placing the images on the plant layout', { missingTemperatures: out.missingTemperatures ?? null });
      out.placement = (await placeImagesOf(store, projectId, path, project, layout, uid, authorization)).summary;
    }
    if (thermal && (await imagesOf(store, projectId, path)).some(d => d.thermal?.mapPath)) {
      await step('scanning', layout ? 'Scanning the modules' : 'Scanning', { placement: out.placement ?? null });
      const scan = await scanDataSetOf(store, projectId, path, project, uid, authorization);
      out.scan = { method: scan.method, images: scan.images, found: scan.found };
    } else if (!thermal && layout && await moduleOn(store, project.assetId, 'pv-scan')) {
      // visual images on a plant layout: each module compared with its neighbours, those unlike them to classify
      await step('scanning', 'Looking at the modules', { placement: out.placement ?? null });
      const scan = await scanDataSetOf(store, projectId, path, project, uid, authorization)
        .catch(e => { console.error('processDataSet: visual scan', path, e?.message || e); return null; });
      if (scan) { out.scan = { method: scan.method, images: scan.images, found: scan.found }; }
    }
    await step('done', 'Ready for review', { missingTemperatures: out.missingTemperatures ?? null, placement: out.placement ?? null, scan: out.scan ?? null });
    return out;
  } catch (e: any) {
    if (!ctx) { console.error('processDataSet', path, e?.status || e?.code || '', e?.message || e); }
    if (await store.dataSet(path).catch(() => null)) {
      await store.updateDataSet(path, { pipeline: { status: 'failed', error: e?.message || 'failed', at: store.now() } }).catch(() => null);
    }
    throw e;
  }
}

export async function placeAllDataSets(store: Store, uid: string, authorization: string, layoutId: string, ctx?: WorkContext): Promise<any> {
  const rec = layoutId ? await store.records.get('plant_layouts', layoutId) : null;
  if (!rec) { throw fail(404, 'No such layout'); }
  await assetFor(store, rec.assetId, uid, true);
  const layout = await currentLayout(store, rec.assetId);
  if (!layout || layout.id !== layoutId) { throw fail(422, 'This layout is not the one in use'); }
  const start = Date.now();
  const projects = (await store.records.list('projects', { assetId: rec.assetId })).filter(p => !p.deleted && !p.deletedDate);
  let placed = 0, images = 0;
  const remaining: string[] = [];
  for (const project of projects) {
    if (!(await canEditProject(project, uid))) { continue; }      // inspections the caller can't change are left
    const found = Array.from(new Set((await store.records.list('images', { projectId: project.id }))
      .filter(d => !d.deleted && d.folderPath && d.metaData?.GPSLatitude && d.layout?.layoutId !== layout.id).map(d => d.folderPath as string)));
    // visual data sets first: a dual camera's thermal images are placed from their visual twins
    const thermalOf = new Map<string, boolean>();
    for (const path of found) { thermalOf.set(path, thermalSet(await store.dataSet(path), project)); }
    const sets = found.sort((a, b) => Number(thermalOf.get(a)) - Number(thermalOf.get(b)));
    for (const path of sets) {
      ctx?.check();
      // in the queue the work's own time limit applies; called directly, the function's hour
      if (!ctx && Date.now() - start > BUDGET_MS) { remaining.push(path); continue; }
      await ctx?.progress(`${placed} data sets placed (${images} images)`);
      const r = await placeImagesOf(store, project.id, path, project, layout, uid, authorization).catch(e => { console.error('placeAllDataSets', path, e?.message || e); return null; });
      if (r) { placed++; images += r.summary?.placed || 0; }
    }
  }
  return { dataSets: placed, images, remaining: remaining.length };
}

/** Queued: a data set's preparation (the same data set's preparation waiting: that one, with the newer count). */
export async function queuePreparation(store: Store, uid: string, projectId: string, path: string, expected: any) {
  if (!path.startsWith(`projects/${projectId}/folders/`) || path.split('/').length !== 4) { throw fail(400, 'A data set of the inspection is required'); }
  const project = await projectFor(store, projectId, uid, true);
  const set = await store.dataSet(path);
  if (!set) { throw fail(404, 'This data set has been removed'); }
  const q = await enqueue(store, { type: 'prepare-data-set', uid, orgId: orgOf(project), projectId, assetId: project.assetId || null, subject: path,
                                   key: `prepare:${path}`, title: `Preparing ${set.name || 'a data set'}`, input: { projectId, path, expected: Number(expected) || 0 } });
  if (!q.existing) {
    await store.updateDataSet(path, { pipeline: { status: 'queued', step: 'Waiting to start', at: store.now(), by: uid, taskId: q.taskId } });
  }
  return q;
}

export async function queuePlaceAll(store: Store, uid: string, layoutId: string) {
  const rec = layoutId ? await store.records.get('plant_layouts', layoutId) : null;
  if (!rec) { throw fail(404, 'No such layout'); }
  const asset = await assetFor(store, rec.assetId, uid, true);
  const layout = await currentLayout(store, rec.assetId);
  if (!layout || layout.id !== layoutId) { throw fail(422, 'This layout is not the one in use'); }
  return enqueue(store, { type: 'place-all', uid, orgId: orgOf(asset), assetId: rec.assetId, subject: `plant_layouts/${layoutId}`, key: `place-all:${layoutId}`,
                          input: { layoutId } });
}

export function pipelineRoutes(store: Store): { inspections: Router, layouts: Router } {
  const inspections = Router(), layouts = Router();
  // queued (the work queue: work/kinds.ts); the app follows the data set's record, or the task
  inspections.post('/:id/process', handler(async (req, res) => {
    res.json(await queuePreparation(store, res.locals.uid, req.params.id, String(req.body?.dataSetPath || ''), req.body?.expected));
  }));
  layouts.post('/:id/place-all', handler(async (req, res) => { res.json(await queuePlaceAll(store, res.locals.uid, req.params.id)); }));
  return { inspections, layouts };
}
