/**
 * How long personal data is kept (security review G3, G6; docs/PRIVACY.md), run nightly by the jobs worker
 * (retention) and stated in the privacy notice from the same settings (api/legal.ts retentionText):
 *
 *   MAIL_KEEP_DAYS      30   an email's content and recipients cleared that long after it was sent (or failed); its
 *                            subject line, purpose and delivery state kept
 *   PURGE_AFTER_DAYS    30   a deleted inspection or asset removed for good: its records and stored files (never one
 *                            with a seal)
 *   PROBLEM_KEEP_DAYS   365  a problem report marked done removed
 *   AUDIT_ADDRESS_DAYS  90   the audit log's addresses and browsers cleared (the chain keeps their digest: audit.ts)
 *
 * The audit log itself is kept as the installation's security record (AUDIT_KEEP_DAYS, audit.ts).
 */
import { Store } from './api/store';

const days = (k: string, d: number) => { const v = Number(process.env[k]); return Number.isFinite(v) && v > 0 ? v : d; };
const FILE_FIELDS = ['fileUrl', 'mediumFileUrl', 'thumbFileUrl', 'rawFileUrl', 'url', 'path', 'mapPath', 'thermalMapPath'];

async function db() { const { envDb } = require('./environment/env-db'); return envDb(); }

/** Emails' content and recipients cleared after MAIL_KEEP_DAYS. */
export async function clearOldMail(): Promise<number> {
  const d = await db();
  const r = await d.query(`update records set data = (data - 'message' - 'to' - 'cc' - 'bcc')
                             || jsonb_build_object('message', jsonb_build_object('subject', left(coalesce(data->'message'->>'subject', ''), 200), 'cleared', true),
                                                   'to', '[]'::jsonb, 'clearedAt', jsonb_build_object('$time', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
                           where kind = 'mail' and coalesce(data->'message'->>'cleared', '') <> 'true'
                             and updated_at < now() - make_interval(days => $1)`, [days('MAIL_KEEP_DAYS', 30)]);
  return r.rowCount || 0;
}

const deletedBefore = (rec: any, cutoff: number) => {
  const t = rec?.deletedDate?.$time || rec?.deletedDate || rec?.deletedAt?.$time || rec?.deletedAt;
  return !!t && new Date(t).getTime() < cutoff;
};

/** A record's stored files (its file fields that are paths in the store). */
function filesOf(data: any): string[] {
  const { pathOf } = require('./api/files');
  return FILE_FIELDS.map(f => pathOf(data?.[f])).filter((p: any) => typeof p === 'string' && !!p);
}

/** Every record pointing at one of these (by field), and their files, removed. How many records. */
async function removeAllOf(field: 'projectId' | 'assetId', ids: string[]): Promise<number> {
  if (!ids.length) { return 0; }
  const { removeFile, removeFolder } = require('./api/files');
  const d = await db();
  const rows = (await d.query(`select kind, id, data from records where data->>$1 = any($2::text[]) and kind not in ('seals', 'installation')`, [field, ids])).rows;
  for (const r of rows) {
    for (const p of filesOf(r.data)) { await removeFile(p).catch(() => null); }
    if (r.kind === 'models') { await removeFolder(`models-source/${r.id}/`).catch(() => null); await removeFolder(`tilesets/${r.id}/`).catch(() => null); }
    if (r.kind === 'plant_layouts') { await removeFolder(`plant-layouts/${r.id}/`).catch(() => null); }
  }
  if (rows.length) {
    await d.query(`delete from records where data->>$1 = any($2::text[]) and kind not in ('seals', 'installation')`, [field, ids]);
  }
  return rows.length;
}

/** Inspections and assets deleted more than PURGE_AFTER_DAYS ago removed for good, with what they held. */
export async function purgeDeleted(store: Store, only: string[] | null = null): Promise<{ inspections: number, assets: number, records: number }> {
  const cutoff = Date.now() - days('PURGE_AFTER_DAYS', 30) * 86400e3;
  const d = await db();
  const sealed = new Set((await d.query(`select distinct data->>'projectId' as p from records where kind = 'seals'`)).rows.map((r: any) => r.p));
  const projects = (await d.query(`select id, data from records where kind = 'projects' and (data->>'deleted')::boolean is true`)).rows
    .filter((r: any) => deletedBefore(r.data, cutoff) && !r.data.sealed && !sealed.has(r.id) && (!only || only.includes(r.id))).map((r: any) => r.id);
  const assets = (await d.query(`select id, data from records where kind = 'assets' and (data->>'deleted')::boolean is true`)).rows
    .filter((r: any) => deletedBefore(r.data, cutoff) && (!only || only.includes(r.id))).map((r: any) => r.id);
  // an asset's inspections that are sealed keep it (and themselves)
  const keepAssets = new Set((await d.query(`select data->>'assetId' as a from records where kind = 'projects' and id = any($1::text[])`, [[...sealed]])).rows.map((r: any) => r.a));
  const goAssets = assets.filter((a: string) => !keepAssets.has(a));
  let records = await removeAllOf('projectId', projects);
  if (projects.length) { await d.query(`delete from records where kind = 'projects' and id = any($1::text[])`, [projects]); }
  records += await removeAllOf('assetId', goAssets);
  if (goAssets.length) { await d.query(`delete from records where kind = 'assets' and id = any($1::text[])`, [goAssets]); }
  await d.query(`delete from records where kind = 'assets-company' and (data->>'deleted')::boolean is true and updated_at < now() - make_interval(days => $1)`, [days('PURGE_AFTER_DAYS', 30)]);
  return { inspections: projects.length, assets: goAssets.length, records };
}

/** Problem reports marked done more than PROBLEM_KEEP_DAYS ago removed. */
export async function purgeProblems(): Promise<number> {
  const d = await db();
  const r = await d.query(`delete from records where kind = 'problem_reports' and data->>'status' = 'done' and updated_at < now() - make_interval(days => $1)`,
                          [days('PROBLEM_KEEP_DAYS', 365)]);
  return r.rowCount || 0;
}

/** The nightly run: what each step did. */
export async function runRetention(store: Store, only: string[] | null = null) {
  const out: any = {};
  out.mail = await clearOldMail().catch((e: any) => `failed: ${e?.message || e}`);
  out.purged = await purgeDeleted(store, only).catch((e: any) => `failed: ${e?.message || e}`);
  out.problems = await purgeProblems().catch((e: any) => `failed: ${e?.message || e}`);
  out.auditAddresses = await require('./audit').clearOldAddresses().catch((e: any) => `failed: ${e?.message || e}`);
  console.log('retention', JSON.stringify(out));
  return out;
}
