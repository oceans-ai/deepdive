/**
 * The installation's language model, chosen by its operators (the Operator page, Language model; docs/AI.md, "The language
 * model"). Only the chosen model is downloaded, on this machine, from its maker's repository (../llm-catalogue.ts).
 *
 *   GET  /v1/operator/llm              (the installation's operators) the models, whether each fits the machine's GPU, the one
 *                                      chosen and what the llm services report
 *   POST /v1/operator/llm/choose { model } (operators) another model: downloaded and switched to in the
 *                                      background (work switch-llm: the task list shows its progress)
 *   POST /v1/llm/launcher              (the llm services, signed with SERVICE_SECRET) a launcher's report: its state; the
 *                                      answer is what it should serve
 *
 * The llm services (services/llm/launcher.py, one per runtime: standard vLLM, Swiss AI's build for Apertus 1.5) ask
 * this API every few seconds what to serve and say how far they are: downloading (bytes), loading, ready, failed. The
 * platform never controls Docker: a launcher stops its own vLLM and starts the next. The model in use keeps answering
 * while the next downloads; it stops while the next loads (a GPU holds one).
 *
 * Who: the installation's operators (its Operator page: the model serves every organisation on it). An organisation's own language model stays its own choice
 * (its AI engines, ai-engines.ts). The Hugging Face token gated models need is the server's (HF_TOKEN), never typed here.
 */
import { createHmac, timingSafeEqual } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { requireOperator } from './operator';
import { Store } from './store';
import { handler } from './http';
import { serviceSecret } from './services';
import { enqueue } from '../work/queue';
import type { WorkContext } from '../work/runner';
import { COMPANIONS_GB, DEFAULT_LLM, fitOf, GpuInfo, LLM_CATALOGUE, llmEntry, LlmRuntime, LlmTier } from '../llm-catalogue';
import { setChosenLlm } from '../ai-provenance';

const fail = (status: number, message: string) => new AccessError(status, message);
const RUNTIMES: LlmRuntime[] = ['vllm', 'apertus-1.5'];
const STATES = ['idle', 'downloading', 'loading', 'ready', 'failed'];
const STALE_MS = 60e3;        // a launcher not heard from for this long isn't running

/** An installation record written whole (made when it isn't there). */
const put = (store: Store, id: string, data: any) => store.records.transaction(async tx => { tx.set('installation', id, data); });

/** The model chosen: the operator's choice, else LLM_MODEL, else the default (Apertus 8B). */
export async function chosen(store: Store): Promise<{ model: string, by: string | null, at: any, how: 'chosen' | 'setting' | 'default' }> {
  const r = await store.records.get('installation', 'llm').catch(() => null);
  if (r?.model) { setChosenLlm(r.model); return { model: r.model, by: r.by || null, at: r.at || null, how: 'chosen' }; }
  setChosenLlm(null);
  return process.env.LLM_MODEL ? { model: process.env.LLM_MODEL, by: null, at: null, how: 'setting' } : { model: DEFAULT_LLM, by: null, at: null, how: 'default' };
}

async function runtimes(store: Store): Promise<Record<string, any>> {
  const out: Record<string, any> = {};
  for (const rt of RUNTIMES) {
    const r = await store.records.get('installation', `llm-runtime-${rt}`).catch(() => null);
    out[rt] = r ? { ...r, running: Date.now() - Number(r.seenMs || 0) < STALE_MS } : { running: false };
  }
  return out;
}

/** The machine's GPU as the installer found it (DEEPDIVE_GPU_NAME, DEEPDIVE_GPU_MB: one figure per GPU), when no
 *  language model service has reported one: the Operator page shows it either way. */
export function installedGpu(): GpuInfo | null {
  const mb = String(process.env.DEEPDIVE_GPU_MB || '').split(',').map(x => Number(x.trim())).filter(x => x > 0).slice(0, 16);
  return mb.length ? { name: String(process.env.DEEPDIVE_GPU_NAME || 'GPU').slice(0, 80), count: mb.length, memoryMB: mb } : null;
}
const gpuOf = (rts: Record<string, any>): GpuInfo | null => Object.values(rts).find((r: any) => r.running && r.gpu?.count)?.gpu
  || Object.values(rts).find((r: any) => r.gpu?.count)?.gpu || installedGpu();
/** The edition the model is sized for (what else runs on the GPU beside it). */
async function tierOf(store: Store): Promise<LlmTier> {
  try { return (await require('../licence').licenceState(store)).tier; } catch { return 'community'; }
}

/** Whether the language model leaves room on the GPU for the detector, photogrammetry and training: false when the chosen
 *  model fits only on its own (they then use the processor: photogrammetry is told --no-gpu). */
export async function gpuForOthers(store: Store): Promise<boolean> {
  const [sel, rts, tier] = await Promise.all([chosen(store), runtimes(store), tierOf(store)]);
  const m = llmEntry(sel.model);
  if (!m || !rts[m.runtime]?.running) { return true; }
  return fitOf(m, gpuOf(rts), tier).level !== 'alone';
}

export async function llmOverview(store: Store, uid: string) {
  await requireOperator(store, uid);
  const [sel, rts, tier] = await Promise.all([chosen(store), runtimes(store), tierOf(store)]);
  const gpu = gpuOf(rts);
  const entry = llmEntry(sel.model);
  const rt = entry?.runtime || 'vllm';
  const serving = rts[rt];
  const hfToken = Object.values(rts).some((r: any) => r.hfToken);
  return {
    chosen: sel, gpu, runtimes: rts, hfToken, tier, companionsGB: COMPANIONS_GB[tier],
    // Enterprise is set up for each customer: any model may be chosen there (the sizes are guidance)
    anyModel: tier === 'enterprise',
    inUse: serving?.running ? { model: serving.serving || null, state: serving.state, step: serving.step || null, error: serving.error || null,
                                done: serving.done ?? null, total: serving.total ?? null } : null,
    models: LLM_CATALOGUE.map(m => ({
      id: m.id, name: m.name, family: m.family, size: m.size, maker: m.maker, country: m.country, licence: m.licence, url: m.url,
      images: m.images, downloadGB: m.downloadGB, minGpuGB: m.minGpuGB, runtime: m.runtime, gated: m.gated, tested: m.tested,
      note: m.note || null, isDefault: !!m.isDefault, fit: fitOf(m, gpu, tier),
      runtimeRunning: !!rts[m.runtime]?.running, downloaded: (rts[m.runtime]?.downloaded || []).includes(m.id),
    })),
  };
}

export async function chooseLlm(store: Store, uid: string, body: any) {
  await requireOperator(store, uid);
  const m = llmEntry(String(body?.model || ''));
  if (!m) { throw fail(400, 'Choose one of the listed models'); }
  const [rts, tier] = await Promise.all([runtimes(store), tierOf(store)]);
  const gpu = rts[m.runtime]?.gpu || gpuOf(rts);
  // a model that doesn't fit the GPU at all: not on Community or Professional (Enterprise is set up for each customer)
  const fit = fitOf(m, gpu, tier);
  if (fit.fits === false && tier !== 'enterprise') { throw fail(422, `${m.name} doesn't fit this machine: ${fit.why}`); }
  if (m.gated && rts[m.runtime]?.running && !rts[m.runtime]?.hfToken) {
    throw fail(422, `${m.name} is gated by its maker: set HF_TOKEN on the server (an account that accepted its terms), then choose it again`);
  }
  await put(store, 'llm', { model: m.id, by: uid, at: store.now() });
  setChosenLlm(m.id);
  const q = await enqueue(store, { type: 'switch-llm', uid, orgId: '', subject: 'installation/llm', key: `switch-llm:${m.id}`,
                                   title: `Language model: ${m.name}`, input: { model: m.id } });
  return { ...q, overview: await llmOverview(store, uid) };
}

/**
 * The work (work/kinds.ts switch-llm): held until the llm service serving the model reports it ready (or failed),
 * its progress the download's and then the loading's.
 */
export async function switchLlm(store: Store, _uid: string, input: any, ctx: WorkContext) {
  const m = llmEntry(String(input?.model || ''));
  if (!m) { throw fail(400, 'Not a listed model'); }
  const started = Date.now();
  for (;;) {
    ctx.check();
    if ((await chosen(store)).model !== m.id) { return { skipped: 'Another model was chosen' }; }
    const r = (await runtimes(store))[m.runtime];
    if (!r.running) {
      if (Date.now() - started > 3 * STALE_MS) {
        throw fail(503, m.runtime === 'apertus-1.5'
          ? 'The Apertus 1.5 service isn\'t running: add it on the server (./deepdive parts with llm and llm-apertus15, e.g. ./deepdive parts ai,llm,llm-apertus15), then choose the model again'
          : 'The language model service isn\'t running: add it on the server (./deepdive parts with llm, e.g. ./deepdive parts ai,llm), then choose the model again');
      }
      await ctx.progress('Waiting for the language model service', 2);
    } else if (r.target === m.id) {
      if (r.state === 'ready' && r.serving === m.id) { return { model: m.id, ready: true }; }
      if (r.state === 'failed') { throw fail(422, r.error || `${m.name} couldn't be started`); }
      if (r.state === 'downloading') {
        const pct = r.total ? Math.min(70, 5 + Math.round(65 * Number(r.done || 0) / Number(r.total))) : 5;
        await ctx.progress(`Downloading ${m.name}${r.total ? ` (${(Number(r.done || 0) / 1e9).toFixed(1)} of ${(Number(r.total) / 1e9).toFixed(1)} GB)` : ''}`, pct);
      } else if (r.state === 'loading') {
        await ctx.progress(`Loading ${m.name} onto the GPU`, 80);
      }
    } else {
      await ctx.progress('Waiting for the language model service to take the change', 3);
    }
    await new Promise(res => setTimeout(res, 3000));
  }
}

/** A call a launcher signed (the scheme services.ts signs the API's calls with). */
async function signedByService(req: any): Promise<boolean> {
  const parts = Object.fromEntries(String(req.header('x-deepdive-signature') || '').split(',').map((p: string) => p.split('=', 2) as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 600 || !parts.s) { return false; }
  const want = createHmac('sha256', await serviceSecret()).update(`call:${t}.${req.rawBody || ''}`).digest('hex');
  return parts.s.length === want.length && timingSafeEqual(Buffer.from(parts.s), Buffer.from(want));
}

const num = (v: any) => Number.isFinite(Number(v)) ? Number(v) : null;
const str = (v: any, n: number) => typeof v === 'string' ? v.slice(0, n) : null;

/** A launcher's report, kept; the answer: the model it should serve (null: none, another runtime serves the choice). */
export async function launcherReport(store: Store, body: any) {
  const runtime = String(body?.runtime || '') as LlmRuntime;
  if (!RUNTIMES.includes(runtime)) { throw fail(400, 'Unknown runtime'); }
  const g = body?.gpu;
  const gpu: GpuInfo | null = g && Array.isArray(g.memoryMB)
    ? { name: str(g.name, 80) || 'GPU', count: Math.min(16, Number(g.count) || g.memoryMB.length), memoryMB: g.memoryMB.slice(0, 16).map((x: any) => Number(x) || 0) } : null;
  await put(store, `llm-runtime-${runtime}`, {
    runtime, seenMs: Date.now(), state: STATES.includes(body?.state) ? body.state : 'idle', target: str(body?.target, 200), serving: str(body?.serving, 200),
    step: str(body?.step, 200), error: str(body?.error, 600), done: num(body?.done), total: num(body?.total), gpu, hfToken: !!body?.hfToken,
    downloaded: Array.isArray(body?.downloaded) ? body.downloaded.slice(0, 50).map((x: any) => String(x).slice(0, 200)) : [],
    version: str(body?.version, 60),
  });
  const sel = await chosen(store);
  const m = llmEntry(sel.model);
  const rt: LlmRuntime = m?.runtime || 'vllm';
  if (rt !== runtime) { return { model: null }; }
  // a model named by LLM_MODEL but not on the list: served as it is, with no extra arguments
  const fit = fitOf(m || { minGpuGB: 0 } as any, gpu, await tierOf(store));
  return { model: sel.model, choice: sel.at ? String(sel.at?.toDate ? sel.at.toDate().toISOString() : sel.at) : sel.how,
           // its share of the GPU: small enough to leave the detector, photogrammetry (and training) room beside it
           share: m ? fit.share : null,
           args: [...(m?.args || []), ...(fit.gpus > 1 ? ['--tensor-parallel-size', String(fit.gpus)] : [])], ignore: m?.ignore || [], gated: !!m?.gated,
           fits: m ? fit.fits : null, why: fit.why };
}

/** The launchers' route: mounted before the sign-in check (signed instead), its raw body kept. */
export function llmLauncherRoute(store: Store): Router {
  const r = Router();
  r.post('/v1/llm/launcher', require('express').json({ limit: '256kb', verify: (req: any, _res: any, buf: Buffer) => { req.rawBody = buf.toString('utf8'); } }),
    handler(async (req, res) => {
      if (!(await signedByService(req))) { throw fail(403, 'Only the llm services report here'); }
      res.json(await launcherReport(store, req.body || {}));
    }));
  return r;
}

export function llmAdminRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/operator/llm', handler(async (_req, res) => { res.json(await llmOverview(store, res.locals.uid)); }));
  r.post('/v1/operator/llm/choose', handler(async (req, res) => { res.json(await chooseLlm(store, res.locals.uid, req.body)); }));
  return r;
}
