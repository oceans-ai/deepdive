/**
 * The installation check (onboarding O1): whether a copy of deepdive has what it needs, for whoever installed it, on
 * the first run (/setup, with its setup code) and afterwards for its operators (/operator). Each check says ok, warn
 * (works, but something is missing or worth knowing) or fail (the platform can't work without it), with what to do.
 *
 * Also the installation's edition (the `installation` record `edition`): every copy starts on Basic; the features
 * that larger editions add are configured later (left as a place, not used yet).
 *
 *   checks:    database, sign-in (Keycloak admin client, and its own mail server), file storage (write, read, remove),
 *              the app's address (APP_URL), each optional service's address and whether it answers
 *   test mail: a `mail` record sent by the jobs worker (so it proves the worker and the mail server); its state read back
 */
import { randomBytes } from 'crypto';
import { Store } from './store';
import { keycloakConfigured, realmStatus } from '../identity/keycloak-admin';
import { limits, suggestedFor } from '../work/kinds';

export type CheckState = 'ok' | 'warn' | 'fail' | 'off';   // off: an optional part not running (not a problem)
export interface InstallCheck { key: string; label: string; state: CheckState; detail: string; fix?: string; }

const HOSTED = /\.a\.run\.app/;   // Oceans AI's own hosted services (the old defaults)

/** The optional services: the API's setting, what it falls back to, and what they do. */
const SERVICES: { key: string; label: string; env: string[]; fallback: string; does: string }[] = [
  { key: 'reports', label: 'Report service', env: ['REPORT_SERVICE_URL'], fallback: 'http://localhost:5001', does: 'report and daily report PDFs' },
  { key: 'thermal', label: 'Thermal service', env: ['THERMAL_MAP_URL'], fallback: 'http://localhost:5003/temperature_map/', does: 'temperature maps and thermal scans' },
  { key: 'plant-layout', label: 'Plant layout service', env: ['PLANT_LAYOUT_URL'], fallback: 'http://localhost:5006/', does: 'reading solar plant layouts (DXF, KMZ, KML, shapefiles)' },
  { key: 'tiler', label: '3D model tiler', env: ['MODEL_TILER_URL'], fallback: 'http://localhost:5012', does: 'streaming large 3D models' },
  { key: 'documents', label: 'Documents service', env: ['DOCUMENTS_URL'], fallback: 'http://localhost:5020', does: 'reading standards and procedures for the standards assistant' },
];

/** Whether something answers at the address (any HTTP reply counts: the services' own paths differ). */
async function answers(url: string): Promise<{ ok: boolean; error?: string }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    await fetch(new URL(url).origin + '/', { method: 'GET', signal: ctl.signal });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.name === 'AbortError' ? 'no reply in 4 seconds' : String(e?.cause?.code || e?.message || e).slice(0, 120) };
  } finally { clearTimeout(timer); }
}

/** The optional parts (deploy/compose.yaml profiles; ./deepdive parts): running or not, neither a problem. */
const PARTS: { key: string; label: string; env: string; does: string; part: string }[] = [
  { key: 'ai-detector', label: 'AI detector', env: 'AI_DETECTOR_URL', does: 'AI\'s first look and your own models in Review', part: 'ai' },
  { key: 'ai-trainer', label: 'AI trainer', env: 'AI_TRAINER_URL', does: 'training your own models and the checker', part: 'ai' },
  { key: 'llm', label: 'Language model', env: 'LLM_URL', does: 'the standards assistant', part: 'llm' },
  { key: 'photogrammetry', label: 'Photogrammetry', env: 'PHOTOGRAMMETRY_URL', does: '3D models from photos', part: 'photogrammetry' },
];

export async function partChecks(): Promise<InstallCheck[]> {
  return Promise.all(PARTS.map(async p => {
    const url = (process.env[p.env] || '').trim(), base = { key: `part:${p.key}`, label: p.label };
    if (!url) { return { ...base, state: 'off' as CheckState, detail: `Not part of this installation (optional): ${p.does}.` }; }
    const r = await answers(url);
    return r.ok ? { ...base, state: 'ok' as CheckState, detail: `Running: ${p.does}.` }
      : { ...base, state: 'off' as CheckState, detail: `Not running (optional): ${p.does} isn't available.`, fix: `On the server: ./deepdive parts (it lists them), e.g. ./deepdive parts ${p.part}.` };
  }));
}

export async function serviceChecks(): Promise<InstallCheck[]> {
  return Promise.all(SERVICES.map(serviceCheck));
}

async function serviceCheck(s: typeof SERVICES[number]): Promise<InstallCheck> {
  {
    const set = s.env.map(e => process.env[e]).find(Boolean);
    const url = set || s.fallback;
    const base: InstallCheck = { key: `service:${s.key}`, label: s.label, state: 'ok', detail: '' };
    if (!set && HOSTED.test(url)) {
      return { ...base, state: 'warn', detail: `Not set: ${s.does} would be sent to Oceans AI's hosted service.`,
               fix: `Run the service in this installation and set ${s.env[0]} to its address, or leave it off (${s.does} won't be available).` };
    }
    const r = await answers(url);
    return r.ok ? { ...base, detail: `${url} answers (${s.does}).` }
      : { ...base, state: 'warn', detail: `${url} doesn't answer (${r.error}): ${s.does} won't work.`,
          fix: `Start the service, or set ${s.env[0]} to where it runs. The rest of deepdive works without it.` };
  }
}

/**
 * Long work (the work queue: work/kinds.ts): a runner is there to take it (the jobs worker, its sign of life in the
 * last two minutes), and the limits fit the runners' machines (kinds.ts suggestedFor).
 */
async function processingCheck(store: Store): Promise<InstallCheck> {
  const label = 'Background processing';
  try {
    const runners = (await store.records.list('work_runners', {})).filter(r => Date.now() - Number(r.beatMs) < 120e3);
    if (!runners.length) {
      return { key: 'processing', label, state: 'fail', detail: 'No work runner is running: preparing data sets, scans and tiling wait in the queue.',
               fix: 'Start the jobs worker (node lib/jobs/worker.js), which runs the work queue.' };
    }
    const machines = Array.from(new Map(runners.map(r => [r.host, r])).values());      // each machine once
    const cores = machines.reduce((a, r) => a + Number(r.cores || 0), 0), mem = machines.reduce((a, r) => a + Number(r.memGB || 0), 0);
    const L = limits((await store.records.get('installation', 'processing').catch(() => null))?.limits);
    const want = suggestedFor(cores, mem);
    const over = (['medium', 'heavy'] as const).filter(c => L.running[c] > want[c]);
    const machine = `${runners.length} runner${runners.length === 1 ? '' : 's'} (${cores} cores, ${Math.round(mem)} GB)`;
    return over.length
      ? { key: 'processing', label, state: 'warn',
          detail: `${machine}: up to ${over.map(c => `${L.running[c]} ${c}`).join(' and ')} at once, more than suggested (${over.map(c => `${want[c]} ${c}`).join(', ')}).`,
          fix: 'Lower the limits on the Processing card, or give the runners more cores and memory.' }
      : { key: 'processing', label, state: 'ok',
          detail: `${machine}: up to ${L.running.medium} medium and ${L.running.heavy} heavy at once (suggested ${want.medium} and ${want.heavy}).` };
  } catch (e: any) {
    return { key: 'processing', label, state: 'warn', detail: `Could not read the work queue: ${String(e?.message || e).slice(0, 160)}` };
  }
}

export async function runChecks(store: Store): Promise<InstallCheck[]> {
  const checks: InstallCheck[] = [];

  // the database: answering this at all needs it; a read proves the records table
  try {
    await store.records.list('operators');
    checks.push({ key: 'database', label: 'Database', state: 'ok', detail: 'Postgres answers.' });
  } catch (e: any) {
    checks.push({ key: 'database', label: 'Database', state: 'fail', detail: `Postgres doesn't answer: ${String(e?.message || e).slice(0, 160)}`,
                  fix: 'Check DATABASE_URL and that the database is running.' });
  }

  // sign-in
  if (!keycloakConfigured()) {
    checks.push({ key: 'sign-in', label: 'Sign-in (Keycloak)', state: 'fail', detail: 'The API has no Keycloak admin client set.',
                  fix: 'Set KEYCLOAK_ADMIN_URL, KEYCLOAK_REALM, KEYCLOAK_ADMIN_CLIENT_ID and KEYCLOAK_ADMIN_CLIENT_SECRET.' });
  } else {
    const k = await realmStatus();
    checks.push(k.reachable ? { key: 'sign-in', label: 'Sign-in (Keycloak)', state: 'ok', detail: 'Keycloak answers and the API can manage accounts.' }
      : { key: 'sign-in', label: 'Sign-in (Keycloak)', state: 'fail', detail: `Keycloak doesn't answer the API: ${k.error || 'no access'}.`,
          fix: 'Check that Keycloak is running and the admin client\'s id and secret match the realm.' });
    if (k.reachable) {
      checks.push(k.smtp ? { key: 'sign-in-mail', label: 'Sign-in emails', state: 'ok', detail: 'Keycloak has a mail server for password resets and account set-up.' }
        : { key: 'sign-in-mail', label: 'Sign-in emails', state: 'warn', detail: 'Keycloak has no mail server: people can\'t reset a forgotten password.',
            fix: 'Set the mail server on the Email step (or Operator › Email): it sets sign-in\'s too.' });
    }
  }

  // sealed records (seals.ts, the security review of 2026-11-30, I5): each seal's fingerprint, signature and chain
  try {
    const v = await require('./seals').verifyAllSeals(store);
    checks.push(!v.bad.length ? { key: 'seals', label: 'Sealed records', state: 'ok', detail: v.seals ? `${v.seals} seal${v.seals === 1 ? '' : 's'} checked: each still matches its inspection${v.signed < v.seals ? ` (${v.seals - v.signed} from before seals were signed)` : ', signed and chained'}.` : 'No inspection sealed yet.' }
      : { key: 'seals', label: 'Sealed records', state: 'fail', detail: `${v.bad.length} of ${v.seals} seals no longer match: ${v.bad.slice(0, 3).map((b: any) => `inspection ${b.projectId} revision ${b.revision} (${b.why.join('; ')})`).join(', ')}.`,
          fix: 'A sealed inspection\'s data or its seal was changed outside deepdive. Find what changed with the audit log and the database\'s backups.' });
  } catch (e: any) {
    checks.push({ key: 'seals', label: 'Sealed records', state: 'warn', detail: `Could not check the seals: ${String(e?.message || e).slice(0, 120)}` });
  }

  // the audit log's chain (audit.ts, I6): each entry still what was written, none missing in between
  try {
    const a = await require('../audit').verifyAuditChain();
    checks.push(a.ok ? { key: 'audit-chain', label: 'Audit log', state: 'ok', detail: a.entries ? `${a.entries} entries chained and intact${a.from ? ` (from entry ${a.from})` : ''}.` : 'No entries yet.' }
      : { key: 'audit-chain', label: 'Audit log', state: 'fail', detail: `Entry ${a.brokenAt} breaks the chain: ${a.why}.`,
          fix: 'The audit log was changed in the database, outside deepdive. Keep a copy of it as it is, and compare it with a backup.' });
  } catch (e: any) {
    checks.push({ key: 'audit-chain', label: 'Audit log', state: 'warn', detail: `Could not check it: ${String(e?.message || e).slice(0, 120)}` });
  }

  // the mail server (mail-settings.ts): where emails go
  {
    const { mailSettings, MAIL_PROVIDERS } = require('../mail-settings');
    const m = await mailSettings(store, true);
    const name = MAIL_PROVIDERS.find((p: any) => p.key === m.provider)?.name;
    checks.push(!m.host ? { key: 'mail-server', label: 'Mail server', state: 'fail', detail: 'None set: no emails can be sent (invitations, alerts, password resets).',
                            fix: 'Set one on the Email step (or Operator › Email).' }
      : m.outbox ? { key: 'mail-server', label: 'Mail server', state: 'warn', detail: 'None yet: emails are kept on this machine (the outbox, http://127.0.0.1:8026 on the server), not delivered.',
                     fix: 'Set your email provider on the Email step (or Operator › Email) when you have its details.' }
      : { key: 'mail-server', label: 'Mail server', state: 'ok', detail: `${name ? name + ': ' : ''}${m.host}:${m.port}, sending as ${m.fromAddress}${m.source === 'installer' ? ' (from the installer)' : ''}.` });
  }

  // file storage: write, read back, remove
  try {
    const { writeFile, readFile, removeFile } = require('./files');
    const path = `_install-check/${randomBytes(6).toString('hex')}.txt`;
    const body = `install check ${new Date().toISOString()}`;
    await writeFile(path, body, 'text/plain');
    const back = String(await readFile(path));
    await removeFile(path).catch(() => null);
    checks.push(back === body ? { key: 'storage', label: 'File storage', state: 'ok', detail: 'Files can be written, read and removed.' }
      : { key: 'storage', label: 'File storage', state: 'fail', detail: 'A file written came back different.', fix: 'Check the storage settings (S3_*).' });
  } catch (e: any) {
    checks.push({ key: 'storage', label: 'File storage', state: 'fail', detail: `Files can't be stored: ${String(e?.message || e).slice(0, 160)}`,
                  fix: 'Check S3_ENDPOINT, S3_BUCKET and the S3 keys, and that the bucket exists.' });
  }

  // the app's address: links in emails go there
  const app = (process.env.APP_URL || '').trim();
  // who is responsible for personal data here, and the texts people accept (legal.ts; security review G1)
  try {
    const l = await require('./legal').legalState(store);
    checks.push(l.ok ? { key: 'legal', label: 'Terms and privacy', state: 'ok', detail: 'The controller is named; the terms of use and privacy notice are published.' }
      : { key: 'legal', label: 'Terms and privacy', state: 'warn', detail: `This installation runs without terms of use and a privacy notice for its users: as its operator, you carry the risk of that. Still to do: ${l.missing.join(', ')}.`,
          fix: 'Operator › Terms and privacy: say who you are, then publish your own terms of use and privacy notice (written or reviewed by your legal adviser). deepdive offers none of its own.' });
  } catch (e: any) {
    checks.push({ key: 'legal', label: 'Terms and privacy', state: 'warn', detail: `Could not check: ${String(e?.message || e).slice(0, 120)}` });
  }
  checks.push(!app ? { key: 'app-url', label: 'App address', state: 'warn', detail: 'Not set: links in emails won\'t work.', fix: 'Set APP_URL to the address people open deepdive at.' }
    : /localhost|127\.0\.0\.1/.test(app) ? { key: 'app-url', label: 'App address', state: 'warn', detail: `${app}: links in emails only work on this computer.`,
        fix: 'For anyone else to use it, set APP_URL to the address they open deepdive at.' }
    : { key: 'app-url', label: 'App address', state: 'ok', detail: `${app}: links in emails go here.` });

  checks.push(await processingCheck(store));
  checks.push(...await serviceChecks());
  checks.push(...await partChecks());
  return checks;
}

// ---------- the test email

export async function sendTestMail(store: Store, to: string): Promise<{ id: string }> {
  const id = `install-check-${randomBytes(6).toString('hex')}`;
  await store.records.create('mail', id, {
    to: [to], createdAt: new Date(), purpose: 'install-check',
    message: {
      subject: 'deepdive: test email',
      text: 'This is the test email from setting up deepdive. It reached you, so the platform can send email.',
      html: '<p>This is the test email from setting up deepdive.</p><p>It reached you, so the platform can send email.</p>',
    },
  });
  return { id };
}

/** The test email's state: waiting (the jobs worker hasn't sent it yet), sent, or failed with the mail server's reply. */
export async function testMailState(store: Store, id: string): Promise<{ state: 'waiting' | 'sent' | 'failed'; error?: string }> {
  if (!/^install-check-[0-9a-f]{12}$/.test(id)) { return { state: 'failed', error: 'Unknown test email' }; }
  const m = await store.records.get('mail', id);
  if (!m) { return { state: 'failed', error: 'Unknown test email' }; }
  const d = m.delivery || {};
  return d.state === 'SUCCESS' ? { state: 'sent' } : d.state === 'ERROR' ? { state: 'failed', error: String(d.error || 'not sent') } : { state: 'waiting' };
}

// ---------- the edition

export const BASIC_EDITION = { level: 'community', label: 'Community', features: [] as string[] };

/** The installation's edition as screens show it: from its licence (licence.ts), with the licence's state. */
export async function edition(store: Store) {
  const { licenceState } = require('../licence');
  const l = await licenceState(store);
  const LABEL: Record<string, string> = { community: 'Community', professional: 'Professional', enterprise: 'Enterprise' };
  return { ...BASIC_EDITION, level: l.tier, label: LABEL[l.tier], licence: l };
}

/** The installation's tier: Community without a valid licence, else the licence's edition (licence.ts; docs/EDITIONS.md).
 *  Features differing by tier ask this. */
export type Tier = 'community' | 'professional' | 'enterprise';
export async function editionTier(store: Store): Promise<Tier> {
  const { licenceState } = require('../licence');
  return (await licenceState(store)).tier;
}

export async function ensureEdition(store: Store, by: string) {
  if (!(await store.records.get('installation', 'edition'))) {
    await store.records.create('installation', 'edition', { ...BASIC_EDITION, createdAt: new Date(), createdBy: by });
  }
}
