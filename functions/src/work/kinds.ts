/**
 * The work queue (the plan's step A, 2026-11-13): long processes queued on the server, run by the work runner
 * (runner.ts) under limits so the platform isn't overloaded and no one person's queue holds up everyone else's.
 *
 * Each kind of work has a cost class:
 *   light    quick record jobs (tags, counters, emails, thumbnails)
 *   medium   temperatures, scans, a data set's preparation, reports, reading drawings
 *   heavy    placing a whole asset's data sets, tiling large models, photogrammetry, AI
 * and runs in a pool (the service or machines that do it). The runner starts work only while it fits:
 *   - the platform's limit for its class (how many run at once), and its pool's;
 *   - the person's limit for its class, and their organisation's;
 *   - people with work waiting take turns (whoever started work least recently goes next); a person's own work in
 *     their order.
 * The limits are operator settings (defaults below; WORK_LIMITS, JSON, overrides them).
 */
export type CostClass = 'light' | 'medium' | 'heavy';

export interface WorkKind {
  cls: CostClass;
  pool: string;
  /** Longer than this running: stopped and failed. */
  timeoutMs: number;
  /** How many more tries after a failure the runner can tell is passing (a service down, the platform restarted). */
  retries: number;
  /** What the task list calls it. */
  label: string;
}

export const WORK_KINDS: Record<string, WorkKind> = {
  // a data set made ready for review after an upload (api/pipeline.ts processDataSet)
  'prepare-data-set': { cls: 'medium', pool: 'processing', timeoutMs: 2 * 3600e3, retries: 2, label: 'Preparing a data set' },
  // the asset's data sets placed on a newly confirmed plant layout (api/pipeline.ts placeAllDataSets)
  'place-all': { cls: 'heavy', pool: 'processing', timeoutMs: 6 * 3600e3, retries: 1, label: 'Placing the asset\'s images on the layout' },
  // a data set's temperatures read (again) (api/temperatures.ts readTemperaturesOf)
  'read-temperatures': { cls: 'medium', pool: 'thermal', timeoutMs: 2 * 3600e3, retries: 2, label: 'Reading temperatures' },
  // a data set's thermal (or PV) scan (api/scans.ts scanDataSet)
  'scan-data-set': { cls: 'medium', pool: 'thermal', timeoutMs: 2 * 3600e3, retries: 2, label: 'Scanning a data set' },
  // a data set placed on the plant layout (api/plantlayouts.ts placeDataSet)
  'place-data-set': { cls: 'medium', pool: 'processing', timeoutMs: 2 * 3600e3, retries: 2, label: 'Placing a data set on the layout' },
  // a plant layout drawing read (api/plantlayouts.ts analyseLayout)
  'analyse-layout': { cls: 'medium', pool: 'plant-layout', timeoutMs: 2 * 3600e3, retries: 1, label: 'Reading a plant layout' },
  // a standard, procedure or specification read into its clauses (api/standard-documents.ts readDocument)
  'read-standard': { cls: 'medium', pool: 'documents', timeoutMs: 3600e3, retries: 1, label: 'Reading a standard' },
  // an old inspection report read page by page and its readings or findings found (api/report-imports.ts readImport)
  'import-report': { cls: 'medium', pool: 'documents', timeoutMs: 3600e3, retries: 1, label: 'Reading an old report' },
  // an imported report's pages, readings or findings saved into an inspection (api/report-imports.ts saveImport)
  'save-report-import': { cls: 'light', pool: 'processing', timeoutMs: 3600e3, retries: 0, label: 'Saving an imported report' },
  // what a read document proposes for a profile: rules, then the language model (api/standard-documents.ts proposeFromDocument)
  'propose-standard': { cls: 'medium', pool: 'documents', timeoutMs: 3600e3, retries: 0, label: 'Proposals from a standard' },
  // the installation's language model switched: held until the llm service has downloaded and loaded it (api/llm.ts switchLlm)
  'switch-llm': { cls: 'light', pool: 'llm', timeoutMs: 12 * 3600e3, retries: 0, label: 'Switching the language model' },
  // a 3D model tiled (api/models.ts tileModel): held until the tiler reports it ready or failed
  'tile-model': { cls: 'heavy', pool: '3d', timeoutMs: 12 * 3600e3, retries: 1, label: 'Tiling a 3D model' },
  // a 3D model built from a data set's photos (api/reconstructions.ts reconstructModel): held until the photogrammetry
  // service reports it built or failed; then its tiling is queued
  'reconstruct': { cls: 'heavy', pool: 'photogrammetry', timeoutMs: 24 * 3600e3, retries: 1, label: 'Building a 3D model' },
  // a model's camera file read, matched to its photos and put in its frame (api/model-cameras.ts importModelCameras): the
  // photogrammetry service's own light workers, never behind a build
  'import-cameras': { cls: 'light', pool: 'cameras', timeoutMs: 3600e3, retries: 2, label: 'Reading a 3D model\'s cameras' },
  // the findings on a model's photos placed on it through its cameras (api/model-findings.ts placeModelFindings)
  'place-findings': { cls: 'light', pool: 'cameras', timeoutMs: 3600e3, retries: 2, label: 'Placing findings on a 3D model' },
  // where a 3D model's parts are in its photos, for AI to look only there (api/model-regions.ts; the AI plan F4a part 2e)
  'model-regions': { cls: 'light', pool: 'cameras', timeoutMs: 3600e3, retries: 2, label: 'Seeing a 3D model from its photos' },
  // a data set's drone photos placed on a turbine's model from what the drone recorded (api/turbine-models.ts)
  'place-turbine-photos': { cls: 'light', pool: 'cameras', timeoutMs: 3600e3, retries: 2, label: 'Placing photos on a turbine' },
  // an inspection's images sent to a detector engine, held until it reports (api/ai-detect.ts; the AI plan F4a)
  'detect': { cls: 'heavy', pool: 'ai', timeoutMs: 12 * 3600e3, retries: 1, label: 'Looking for defects (AI)' },
  // new photos looked at by the AI in use when the organisation runs it on upload (api/ai-detect.ts runOnUpload)
  // a signed call to a webhook of the organisation (api/maintenance.ts: work requests; events.ts: the event catalogue); retried
  'webhook': { cls: 'light', pool: 'processing', timeoutMs: 60e3, retries: 5, label: 'Calling a webhook' },
  // an organisation's records written to its own storage (data-export.ts; docs/DATA-EXPORT.md)
  'data-export': { cls: 'light', pool: 'processing', timeoutMs: 1800e3, retries: 2, label: 'Exporting data' },
  // a defect's place cut from its pictures' originals, for Assess (api/assess-pictures.ts)
  'crop-pictures': { cls: 'light', pool: 'processing', timeoutMs: 600e3, retries: 1, label: 'Cropping pictures' },
  'detect-upload': { cls: 'light', pool: 'ai', timeoutMs: 600e3, retries: 1, label: 'AI on new photos' },
  // an organisation's reviewed findings made into a training set of one model family (api/ai-training.ts; the AI plan F4a)
  'training-set': { cls: 'light', pool: 'analysis', timeoutMs: 3600e3, retries: 1, label: 'Making a training set (AI)' },
  // a detector trained on a training set by the trainer, held until it reports (api/ai-models.ts; the AI plan F4a)
  'train-model': { cls: 'heavy', pool: 'ai', timeoutMs: 24 * 3600e3, retries: 0, label: 'Training a model (AI)' },
  // the checker learnt from review decisions on candidates, and candidates checked by it (api/ai-checkers.ts; relearning step 3)
  'train-checker': { cls: 'heavy', pool: 'ai', timeoutMs: 2 * 3600e3, retries: 0, label: 'Learning a checker (AI)' },
  'score-checkers': { cls: 'light', pool: 'ai', timeoutMs: 3600e3, retries: 1, label: 'Scoring checkers on the test set (AI)' },
  'check-findings': { cls: 'light', pool: 'ai', timeoutMs: 2 * 3600e3, retries: 1, label: 'Checking candidates (AI)' },
  // the model in use scored on a candidate's held-out test images, so the two compare on the same images (api/ai-models.ts; F4a part 2c)
  'evaluate-model': { cls: 'heavy', pool: 'ai', timeoutMs: 4 * 3600e3, retries: 0, label: 'Comparing models (AI)' },
  // an asset's defects' change between visits measured, its alerts made again (api/progression.ts; the AI plan F2)
  'progression': { cls: 'light', pool: 'analysis', timeoutMs: 600e3, retries: 2, label: 'Analysing an asset (progression, methods)' },
  // the made-up sample organisation built (sample/sample-org.ts): its profiles, assets, inspections, photos and findings, UT campaigns
  'sample-org': { cls: 'light', pool: 'processing', timeoutMs: 1800e3, retries: 0, label: 'Making the sample organisation' },
  // the queue checking itself (dev/smoke/work_queue_smoke.py): waits a few seconds; no endpoint queues these
  'queue-check': { cls: 'medium', pool: 'check', timeoutMs: 300e3, retries: 1, label: 'Queue check' },
  'queue-check-heavy': { cls: 'heavy', pool: 'check', timeoutMs: 300e3, retries: 1, label: 'Queue check (heavy)' },
};

export interface Limits {
  /** At once on the platform, by class. */
  running: Record<CostClass, number>;
  /** At once in a pool (none: only the class limits). */
  pools: Record<string, number>;
  /** At once for one person, by class. */
  perUser: Record<CostClass, number>;
  /** At once for one organisation, by class. */
  perOrg: Record<CostClass, number>;
  /** Waiting (not light) for one person at most: more is refused, "your queue is full". */
  waitingPerUser: number;
}

export const DEFAULT_LIMITS: Limits = {
  running: { light: 8, medium: 4, heavy: 1 },
  pools: {},
  perUser: { light: 8, medium: 2, heavy: 1 },
  perOrg: { light: 8, medium: 4, heavy: 2 },
  waitingPerUser: 20,
};

/** A runner's lease on work it is running: renewed this often, and taken back (the runner stopped) after LEASE_MS. */
export const BEAT_MS = 30e3;
export const LEASE_MS = 120e3;

/**
 * The limits in force: the defaults, then the deployment's WORK_LIMITS (JSON), then what the installation's operators
 * saved on the Processing card (the `installation` record `processing`: `saved`).
 */
export function limits(saved?: any): Limits {
  let env: any = {};
  try { env = JSON.parse(process.env.WORK_LIMITS || '{}'); } catch { env = {}; }
  const m = (...xs: any[]) => Object.assign({}, ...xs.map(x => (x && typeof x === 'object' ? x : {})));
  const s = saved && typeof saved === 'object' ? saved : {};
  const waiting = [s.waitingPerUser, env.waitingPerUser].map(Number).find(n => n > 0);
  return {
    running: m(DEFAULT_LIMITS.running, env.running, s.running), pools: m(DEFAULT_LIMITS.pools, env.pools, s.pools),
    perUser: m(DEFAULT_LIMITS.perUser, env.perUser, s.perUser), perOrg: m(DEFAULT_LIMITS.perOrg, env.perOrg, s.perOrg),
    waitingPerUser: waiting || DEFAULT_LIMITS.waitingPerUser,
  };
}

/** A work runner's sign of life, with what its machine has (kind 'work_runners', its id; the operators' page). */
export interface RunnerInfo { host: string; cores: number; memGB: number; pools: string[]; beatMs: number; running: number; }

/**
 * What a machine of this size can take at once, as a starting point: medium work (temperatures, scans, preparing data
 * sets) about one for each two cores, and 3 GB of memory each; heavy work (tiling, photogrammetry, AI) one for each
 * 16 GB of memory and 8 cores, at least one of each.
 */
export function suggestedFor(cores: number, memGB: number): Record<CostClass, number> {
  return {
    light: 8,
    medium: Math.max(1, Math.min(Math.floor(cores / 2), Math.floor(memGB / 3))),
    heavy: Math.max(1, Math.min(Math.floor(memGB / 16), Math.floor(cores / 8))),
  };
}

/** The work record (kind 'work'): times in ms, for the runner's choice in SQL. */
export interface WorkItem {
  id: string;
  type: string;
  title: string;
  cls: CostClass;
  pool: string;
  uid: string;
  orgId: string;
  projectId?: string | null;
  assetId?: string | null;
  /** The record the work is about, which the app also follows (a data set's path, a layout). */
  subject?: string | null;
  /** The same work queued twice runs once (a data set's preparation). */
  key?: string | null;
  input: any;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  /** The person's own order (smaller first). */
  rank: number;
  queuedMs: number;
  /** Not started before (waiting to try again). */
  notBeforeMs?: number | null;
  startedMs?: number | null;
  finishedMs?: number | null;
  leaseMs?: number | null;
  runner?: string | null;
  attempts: number;
  cancel?: boolean;
  /** Moved to the front by an operator: started before others (still within the limits). */
  priority?: boolean;
  progress?: { text?: string, pct?: number | null } | null;
  result?: any;
  error?: string | null;
}

/** An error the runner may try again (a service unavailable, a gateway timeout, a dropped connection). */
export function passing(e: any): boolean {
  const s = Number(e?.status || e?.response?.status || 0);
  return [502, 503, 504].includes(s) || ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN'].includes(String(e?.code || ''));
}
