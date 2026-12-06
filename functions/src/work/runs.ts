/**
 * What runs each kind of work (kinds.ts). The services are called with signed calls (api/services.ts), which need no
 * sign-in: the work runs after the person who queued it has moved on, under their access (checked again here).
 */
import { Store } from '../api/store';
import type { WorkContext } from './runner';
import type { WorkItem } from './kinds';

/** Waits input.seconds (at most 120), saying so, stopping when asked. */
async function check(_store: Store, item: WorkItem, ctx: WorkContext): Promise<any> {
  const n = Math.min(120, Math.max(0, Number(item.input?.seconds) || 1));
  for (let i = 0; i < n; i++) {
    ctx.check();
    await ctx.progress(`${i} of ${n} seconds`, Math.round(100 * i / n));
    await new Promise(r => setTimeout(r, 1000));
  }
  return { seconds: n };
}

export const RUNS: Record<string, (store: Store, item: WorkItem, ctx: WorkContext) => Promise<any>> = {
  'import-report': async (store, item, ctx) => (await import('../api/report-imports')).readImport(store, item.uid, item.input, ctx),
  'save-report-import': async (store, item, ctx) => (await import('../api/report-imports')).saveImport(store, item.uid, item.input, ctx),
  'prepare-data-set': async (store, item, ctx) => {
    const { processDataSet } = await import('../api/pipeline');
    const i = item.input || {};
    return processDataSet(store, item.uid, '', String(i.projectId), String(i.path), i.expected, ctx);
  },
  'place-all': async (store, item, ctx) => {
    const { placeAllDataSets } = await import('../api/pipeline');
    return placeAllDataSets(store, item.uid, '', String(item.input?.layoutId), ctx);
  },
  'read-temperatures': async (store, item, ctx) => {
    const { readTemperaturesOf } = await import('../api/temperatures');
    const i = item.input || {};
    return readTemperaturesOf(store, item.uid, String(i.projectId), String(i.path), i.conditions, ctx, !!i.onlyMissing);
  },
  'scan-data-set': async (store, item, ctx) => {
    const { scanDataSet } = await import('../api/scans');
    ctx.check();
    const r: any = await scanDataSet(store, item.uid, '', String(item.input?.projectId), String(item.input?.path));
    return { method: r?.method ?? null, images: r?.images ?? null, found: r?.found ?? 0, summary: r?.summary ?? null, message: r?.message ?? null };
  },
  'place-data-set': async (store, item, ctx) => {
    const { placeDataSet } = await import('../api/plantlayouts');
    ctx.check();
    return placeDataSet(store, item.uid, '', String(item.input?.projectId), String(item.input?.path));
  },
  'analyse-layout': async (store, item, ctx) => {
    const { analyseLayout } = await import('../api/plantlayouts');
    ctx.check();
    return analyseLayout(store, item.uid, '', String(item.input?.layoutId), item.input?.settings, true);
  },
  'switch-llm': async (store, item, ctx) => {
    const { switchLlm } = await import('../api/llm');
    return switchLlm(store, item.uid, item.input, ctx);
  },
  'tile-model': async (store, item, ctx) => {
    const { tileModel } = await import('../api/models');
    return tileModel(store, item.uid, item.input, ctx);
  },
  'reconstruct': async (store, item, ctx) => {
    const { reconstructModel } = await import('../api/reconstructions');
    return reconstructModel(store, item.uid, item.input, ctx);
  },
  'import-cameras': async (store, item, ctx) => {
    const { importModelCameras } = await import('../api/model-cameras');
    return importModelCameras(store, item.uid, item.input, ctx);
  },
  'model-regions': async (store, item, ctx) => {
    const { runRegions } = await import('../api/model-regions');
    return runRegions(store, item.uid, item.input, ctx);
  },
  'place-findings': async (store, item, ctx) => {
    const { placeModelFindings } = await import('../api/model-findings');
    return placeModelFindings(store, item.uid, item.input, ctx);
  },
  'detect': async (store, item, ctx) => {
    const { runDetect } = await import('../api/ai-detect');
    return runDetect(store, item.uid, item.input, ctx);
  },
  'webhook': async (store, item) => {
    const { deliverWebhook } = await import('../api/maintenance');
    return deliverWebhook(store, item.input);
  },
  'crop-pictures': async (store, item) => {
    const { makeCrops } = await import('../api/assess-pictures');
    return makeCrops(store, item.input);
  },
  'detect-upload': async (store, item) => {
    const { runOnUpload } = await import('../api/ai-detect');
    return runOnUpload(store, item.uid, item.input);
  },
  'training-set': async (store, item, ctx) => {
    const { buildTrainingSet } = await import('../api/ai-training');
    return buildTrainingSet(store, item.uid, item.input, ctx);
  },
  'train-checker': async (store, item, ctx) => {
    const { runTrainChecker } = await import('../api/ai-checkers');
    return runTrainChecker(store, item.uid, item.input, ctx);
  },
  'score-checkers': async (store, item, ctx) => {
    const { runScoreCheckers } = await import('../api/ai-checkers');
    return runScoreCheckers(store, item.uid, item.input, ctx);
  },
  'sample-org': async (store, item, ctx) => {
    const { buildSample } = await import('../sample/sample-org');
    return buildSample(store, item.uid, item.input, ctx);
  },
  'check-findings': async (store, item, ctx) => {
    const { runCheckFindings } = await import('../api/ai-checkers');
    return runCheckFindings(store, item.uid, item.input, ctx);
  },
  'train-model': async (store, item, ctx) => {
    const { runTraining } = await import('../api/ai-models');
    return runTraining(store, item.uid, item.input, ctx);
  },
  'evaluate-model': async (store, item, ctx) => {
    const { runComparison } = await import('../api/ai-models');
    return runComparison(store, item.uid, item.input, ctx);
  },
  'progression': async (store, item, ctx) => {
    const { runProgression } = await import('../api/progression');
    return runProgression(store, item.uid, item.input, ctx);
  },
  'place-turbine-photos': async (store, item, ctx) => {
    const { runTurbinePhotos } = await import('../api/turbine-models');
    return runTurbinePhotos(store, item.uid, item.input, ctx);
  },
  'queue-check': check,
  'queue-check-heavy': check,
};

// the commercial module's work (extensions.ts): data export, …; absent in a public build, so such work isn't taken up
for (const x of require('../extensions').extensions()) { Object.assign(RUNS, x.work || {}); }
