/**
 * What changed (integrations plan I2; docs/CHANGES.md): every change to an organisation's sites, assets, tags,
 * inspections and findings, in order, so another system (a data warehouse, an asset register) keeps its copy up to date
 * without reading everything again. Removals too.
 *
 * A trigger on the records writes one row per change in the same transaction (record_changes), numbered in order: the
 * number is the cursor. Each row names the organisations it concerns (the record's workspace and owner, and its
 * asset's). Kept 90 days. Read through GET /v1/orgs/:orgId/changes (api/changes.ts).
 */
import { Pool } from 'pg';
import { ensureSchema } from './schema';

export const KEEP_DAYS = 90;
export const SETTLE_MS = 2000;
/** Public names of the kinds followed, and the records' kinds. */
export const CHANGE_KINDS: Record<string, string> = { site: 'sites', asset: 'assets', tag: 'asset_tags', inspection: 'projects', finding: 'findings' };
const STORED = Object.values(CHANGE_KINDS);
export const PUBLIC_OF: Record<string, string> = Object.fromEntries(Object.entries(CHANGE_KINDS).map(([k, v]) => [v, k]));

export const SCHEMA = `
create table if not exists record_changes (
  seq bigserial primary key,
  kind text not null,
  id text not null,
  op text not null,
  orgs text[] not null,
  asset text,
  at timestamptz not null default now()
);
create index if not exists record_changes_orgs on record_changes using gin (orgs);
create index if not exists record_changes_at on record_changes (at);
create or replace function records_changes() returns trigger as $$
declare
  k text := coalesce(new.kind, old.kind);
  d jsonb;
  a text;
  ad jsonb;
begin
  if k not in (${STORED.map(s => `'${s}'`).join(', ')}) then return null; end if;
  d := case when tg_op = 'DELETE' then old.data else new.data end;
  a := case when k = 'assets' then coalesce(new.id, old.id) else d->>'assetId' end;
  if k <> 'assets' and a is not null then
    select data into ad from records where kind = 'assets' and id = a;
  end if;
  insert into record_changes (kind, id, op, orgs, asset) values (
    k, coalesce(new.id, old.id),
    case when tg_op = 'DELETE' or coalesce(d->>'deleted', 'false') = 'true' then 'delete' else 'upsert' end,
    array(select distinct x from unnest(array[d->>'domain', d->>'ownerOrg', ad->>'domain', ad->>'ownerOrg']) as x where x is not null and x <> ''),
    a);
  return null;
end $$ language plpgsql;
drop trigger if exists records_changes on records;
create trigger records_changes after insert or update or delete on records for each row execute function records_changes();
`;

let pool: Pool | null = null;
let ready: Promise<void> | null = null;
/** The log, made (and its trigger) on first use; the API calls it at start so changes are kept from then on. */
export async function changesDb(): Promise<Pool> {
  if (!pool) {
    pool = new Pool({ connectionString: String(process.env.DATABASE_URL), max: 3 });
    ready = ensureSchema(pool, 'changes', SCHEMA, 'record_changes');
  }
  await ready;
  return pool;
}

let lastPrune = 0;
function prune(db: Pool) {
  if (Date.now() - lastPrune < 3600e3) { return; }
  lastPrune = Date.now();
  db.query(`delete from record_changes where at < now() - make_interval(days => $1)`, [KEEP_DAYS]).catch(() => 0);
}

export type ChangeRow = { seq: number, kind: string, id: string, op: 'upsert' | 'delete', asset: string | null, at: string };

/**
 * Rows after the cursor for the organisation, oldest first: the latest of each record only (a record changed twice in
 * a page is told once, as it is now). cursor 'now': none, and the cursor to start from.
 */
export async function changesAfter(o: { orgId: string, cursor: string | null, kinds: string[], limit: number }) {
  const db = await changesDb();
  prune(db);
  const settled = `at < now() - make_interval(secs => ${SETTLE_MS / 1000})`;
  if (o.cursor === 'now') {
    const last = (await db.query(`select coalesce(max(seq), 0) as seq from record_changes where ${settled}`)).rows[0].seq;
    return { rows: [] as ChangeRow[], cursor: String(last), more: false };
  }
  let after = 0;
  if (o.cursor) {
    if (!/^\d{1,18}$/.test(o.cursor)) { throw Object.assign(new Error('cursor: the cursor a page handed back, or now'), { status: 400 }); }
    after = Number(o.cursor);
  }
  const kinds = o.kinds.map(k => CHANGE_KINDS[k]).filter(Boolean);
  const rows = (await db.query(`select seq, kind, id, op, asset, at from record_changes where seq > $1 and orgs @> array[$2]::text[] and kind = any($3)
    and ${settled} order by seq limit $4`, [after, o.orgId, kinds, o.limit + 1])).rows;
  const more = rows.length > o.limit;
  const page = rows.slice(0, o.limit);
  const last = new Map<string, any>();
  page.forEach(r => { last.delete(`${r.kind}/${r.id}`); last.set(`${r.kind}/${r.id}`, r); });
  return { rows: [...last.values()].map(r => ({ seq: Number(r.seq), kind: r.kind, id: r.id, op: r.op, asset: r.asset, at: new Date(r.at).toISOString() })) as ChangeRow[],
           cursor: page.length ? String(page[page.length - 1].seq) : String(after), more };
}
