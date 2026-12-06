/**
 * The API's store on Postgres: the interface store.ts describes.
 *
 * One table holds every kind: records(kind, id, data jsonb). Fields are matched in the JSON (equal, a list holding a
 * value, one of several values, nested paths like people.<uid>.role, explicit null). Times are stored as
 * {"$time": ISO text}, as the API already sends them to the browser. A trigger on the table sends NOTIFY records
 * {kind, id} on every change; one LISTEN connection per store passes them to the watches, which read the record again
 * and work out whether it entered, changed or left their set.
 *
 * Data sets are records of kind 'datasets' named by their path (projects/{id}/folders/{set}), with their projectId.
 *
 *   const store = await pgStore(process.env.DATABASE_URL)   // makes the table and trigger if missing
 */
import { randomBytes } from 'crypto';
import { Client, Pool, PoolClient } from 'pg';
import { ImageScale, measureGeometry } from '../imagescale';
import { Change, Doc, Kind, Store } from './store';
import { ensureSchema } from '../schema';

export const SCHEMA = `
create table if not exists records (
  kind text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (kind, id)
);
create index if not exists records_data on records using gin (data jsonb_path_ops);
create or replace function records_notify() returns trigger as $$
begin
  perform pg_notify('records', json_build_object('kind', coalesce(new.kind, old.kind), 'id', coalesce(new.id, old.id))::text);
  return null;
end $$ language plpgsql;
drop trigger if exists records_notify on records;
create trigger records_notify after insert or update or delete on records for each row execute function records_notify();
`;

type Where = Record<string, any>;

/** A value as stored: Dates and Firestore-style Timestamps as {$time}, undefined left out. */
export function toStored(v: any): any {
  if (v === undefined) { return undefined; }
  // Postgres's jsonb can't hold the NUL character (a camera's metadata may end its text with one): dropped
  if (typeof v === 'string') { return v.includes('\u0000') ? v.replace(/\u0000/g, '') : v; }
  if (v === null || typeof v !== 'object') { return v; }
  if (v instanceof Date) { return { $time: v.toISOString() }; }
  if (typeof v.toDate === 'function') { return { $time: v.toDate().toISOString() }; }
  if (Array.isArray(v)) { return v.map(toStored).filter(x => x !== undefined); }
  const out: any = {};
  Object.keys(v).forEach(k => { const x = toStored(v[k]); if (x !== undefined) { out[k.includes('\u0000') ? k.replace(/\u0000/g, '') : k] = x; } });
  return out;
}

const autoId = () => randomBytes(15).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 20).padEnd(20, '0');
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
const at = (doc: any, path: string) => path.split('.').reduce((v, k) => (v === null || v === undefined ? undefined : v[k]), doc);

/** Does the record match the conditions (as the SQL below does)? */
export function matches(doc: any, where: Where): boolean {
  return Object.keys(where).every(k => {
    const want = where[k], have = at(doc, k);
    if (want && typeof want === 'object' && '$contains' in want) { return Array.isArray(have) && have.some(x => same(x, want.$contains)); }
    if (want && typeof want === 'object' && '$in' in want) { return have !== undefined && (want.$in as any[]).some(x => same(x, have)); }
    if (want === null) { return have === null; }
    return have !== undefined && same(have, want);
  });
}

/** The conditions as SQL on `data`, numbering parameters from `first`. */
function sqlOf(where: Where, params: any[]): string {
  return Object.keys(where).map(k => {
    const want = where[k];
    params.push(k.split('.'));
    const path = `data #> $${params.length}::text[]`;
    if (want && typeof want === 'object' && '$contains' in want) {
      params.push(JSON.stringify([toStored(want.$contains)]));
      return `${path} @> $${params.length}::jsonb`;
    }
    if (want && typeof want === 'object' && '$in' in want) {
      params.push(JSON.stringify(toStored(want.$in)));
      return `${path} in (select jsonb_array_elements($${params.length}::jsonb))`;
    }
    params.push(JSON.stringify(toStored(want)));
    return `${path} = $${params.length}::jsonb`;
  }).join(' and ');
}

interface Watcher { kind: string; test: (doc: Doc) => boolean; ids: Set<string>; loading: string[] | null; onChange: (c: Change) => void;
                    onError: (e: any) => void; one: string | null; }

export async function pgStore(connectionString: string): Promise<Store & { close(): Promise<void> }> {
  const pool = new Pool({ connectionString, max: 10 });
  await ensureSchema(pool, 'records', SCHEMA, 'records');

  const doc = (row: any): Doc => ({ ...row.data, id: row.id });
  async function getRow(kind: string, id: string, c: Pool | PoolClient = pool): Promise<Doc | null> {
    const r = await c.query('select id, data from records where kind = $1 and id = $2', [kind, id]);
    return r.rows[0] ? doc(r.rows[0]) : null;
  }
  async function list(kind: string, where: Where = {}): Promise<Doc[]> {
    const params: any[] = [kind];
    const cond = Object.keys(where).length ? ` and ${sqlOf(where, params)}` : '';
    const r = await pool.query(`select id, data from records where kind = $1${cond} order by id`, params);
    return r.rows.map(doc);
  }
  async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try { await c.query('begin'); const out = await fn(c); await c.query('commit'); return out; }
    catch (e) { await c.query('rollback').catch(() => null); throw e; }
    finally { c.release(); }
  }
  const merge = (c: Pool | PoolClient, kind: string, id: string, set: any) =>
    c.query('update records set data = data || $3::jsonb, updated_at = now() where kind = $1 and id = $2', [kind, id, JSON.stringify(toStored(set))]);

  // ---- live: one LISTEN connection, the watches by kind
  const watchers = new Set<Watcher>();
  const listener = new Client({ connectionString });
  await listener.connect();
  await listener.query('listen records');
  const settle = async (w: Watcher, id: string) => {
    const d = await getRow(w.kind, id);
    if (w.one !== null) { w.onChange({ reset: true, upsert: d ? [d] : [], remove: [] }); return; }
    if (d && w.test(d)) { w.ids.add(id); w.onChange({ reset: false, upsert: [d], remove: [] }); }
    else if (w.ids.has(id)) { w.ids.delete(id); w.onChange({ reset: false, upsert: [], remove: [id] }); }
  };
  listener.on('notification', n => {
    let m: any;
    try { m = JSON.parse(n.payload || '{}'); } catch { return; }
    watchers.forEach(w => {
      if (w.kind !== m.kind || (w.one !== null && w.one !== m.id)) { return; }
      if (w.loading) { w.loading.push(m.id); return; }
      settle(w, m.id).catch(e => w.onError(e));
    });
  });
  listener.on('error', e => watchers.forEach(w => w.onError(e)));

  function follow(kind: string, where: Where, onChange: (c: Change) => void, onError: (e: any) => void, one: string | null = null): () => void {
    const w: Watcher = { kind, test: d => matches(d, where), ids: new Set(), loading: [], onChange, onError, one };
    watchers.add(w);
    (one !== null ? getRow(kind, one).then(d => d ? [d] : []) : list(kind, where)).then(async docs => {
      if (!watchers.has(w)) { return; }
      docs.forEach(d => w.ids.add(d.id));
      onChange({ reset: true, upsert: docs, remove: [] });
      const queued = Array.from(new Set(w.loading || []));
      w.loading = null;                       // changes made while loading: read again now
      for (const id of queued) { await settle(w, id); }
    }).catch(onError);
    return () => { watchers.delete(w); };
  }

  const pathId = (d: Doc): Doc => ({ ...d, id: String(d.id).split('/').pop() as string, path: d.id });

  const store: Store & { close(): Promise<void> } = {
    now: () => ({ $time: new Date().toISOString() }),
    records: {
      get: (kind, id) => getRow(kind, id),
      async add(kind, data) {
        const id = autoId();
        await pool.query('insert into records (kind, id, data) values ($1, $2, $3::jsonb)', [kind, id, JSON.stringify(toStored(data))]);
        return id;
      },
      async create(kind, id, data) {
        await pool.query('insert into records (kind, id, data) values ($1, $2, $3::jsonb)', [kind, id, JSON.stringify(toStored(data))]);
      },
      update: (kind, id, change) => tx(async c => {
        const r = await c.query('select id, data from records where kind = $1 and id = $2 for update', [kind, id]);
        if (!r.rows[0]) { return null; }
        const before = doc(r.rows[0]);
        const set = change(before);
        if (set && Object.keys(set).length) { await merge(c, kind, id, set); }
        return before;
      }),
      async updateMany(kind, ids, set) {
        await pool.query('update records set data = data || $3::jsonb, updated_at = now() where kind = $1 and id = any($2::text[])', [kind, ids, JSON.stringify(toStored(set))]);
      },
      async remove(kind, id) { await pool.query('delete from records where kind = $1 and id = $2', [kind, id]); },
      list: (kind, where) => list(kind, where),
      watch: (kind, where, onChange, onError) => follow(kind, where, onChange, onError),
      watchOne: (kind, id, onChange, onError) => follow(kind, {}, onChange, onError, id),
      transaction: fn => tx(async c => {
        const writes: (() => Promise<any>)[] = [];
        const out = await fn({
          get: async (kind, id) => {
            const r = await c.query('select id, data from records where kind = $1 and id = $2 for update', [kind, id]);
            return r.rows[0] ? doc(r.rows[0]) : null;
          },
          set: (kind, id, d, o) => { writes.push(() => c.query(o?.merge
            ? 'insert into records (kind, id, data) values ($1, $2, $3::jsonb) on conflict (kind, id) do update set data = records.data || excluded.data, updated_at = now()'
            : 'insert into records (kind, id, data) values ($1, $2, $3::jsonb) on conflict (kind, id) do update set data = excluded.data, updated_at = now()',
            [kind, id, JSON.stringify(toStored(d))])); },
          update: (kind, id, d) => { writes.push(async () => {
            const r = await merge(c, kind, id, d);
            if (!r.rowCount) { throw new Error(`No ${kind} record ${id} to update`); }
          }); },
          remove: (kind, id) => { writes.push(() => c.query('delete from records where kind = $1 and id = $2', [kind, id])); },
        });
        for (const w of writes) { await w(); }
        return out;
      }),
      watchDataSets: (projectId, onChange, onError) => follow('datasets', { projectId },
        c => onChange({ reset: c.reset, upsert: c.upsert.map(pathId), remove: c.remove.map(id => id.split('/').pop()!) }), onError),
    },
    user: uid => getRow('users', uid),
    project: id => getRow('projects', id),
    asset: id => getRow('assets', id),

    dataSet: path => getRow('datasets', path).then(d => d ? pathId(d) : null),
    async addDataSet(projectId, data) {
      const path = `projects/${projectId}/folders/${autoId()}`;
      await pool.query('insert into records (kind, id, data) values ($1, $2, $3::jsonb)', ['datasets', path, JSON.stringify(toStored({ ...data, projectId }))]);
      return path;
    },
    async updateDataSet(path, set) { await merge(pool, 'datasets', path, set); },
    watchLabels: (path, onChange, onError) => follow('labels' as Kind, {}, c => onChange(c.upsert[0] || null), onError, path),
    labels: path => getRow('labels', path).then(d => d ? { ...d, id: path } : null),
    async removeLabels(path) { await pool.query(`delete from records where kind = 'labels' and id = $1`, [path]); },
    // an inspection's documents and daily reports: records of their own kind, by the inspection
    projectChildren: (projectId, kind) => list(`project-${kind}`, { projectId }),
    addProjectChild: (projectId, kind, d) => store.records.add(`project-${kind}` as Kind, { ...d, projectId }),
    async removeProjectChild(projectId, kind, id) {
      await pool.query(`delete from records where kind = $1 and id = $2 and data->>'projectId' = $3`, [`project-${kind}`, id, projectId]);
    },
    projectChild: async (projectId, kind, id) => {
      const d = await store.records.get(`project-${kind}` as Kind, id);
      return d && d.projectId === projectId ? d : null;
    },
    updateProjectChild: (projectId, kind, id, change) =>
      store.records.update(`project-${kind}` as Kind, id, cur => cur.projectId === projectId ? change(cur) : null)
        .then(before => before && before.projectId === projectId ? before : null),
    watchProjectChildren: (projectId, kind, onChange, onError) => follow(`project-${kind}`, { projectId }, onChange, onError),
    // an organisation's own records: records of their own kind (org-{kind}), by the organisation
    orgChildren: (orgId, kind) => list(`org-${kind}`, { domain: orgId }),
    addOrgChild: (orgId, kind, d) => store.records.add(`org-${kind}` as Kind, { ...d, domain: orgId }),
    async updateOrgChild(orgId, kind, id, set) {
      await store.records.update(`org-${kind}` as Kind, id, cur => cur.domain === orgId ? set : null);
    },
    async removeOrgChild(orgId, kind, id) {
      await pool.query(`delete from records where kind = $1 and id = $2 and data->>'domain' = $3`, [`org-${kind}`, id, orgId]);
    },
    watchOrgChildren: (orgId, kind, onChange, onError) => follow(`org-${kind}`, { domain: orgId }, onChange, onError),
    // a standard definition's classes: records of their own kind, by the definition's name
    standardClasses: definition => list('standard_classes', { definition }),
    allLabels: () => list('labels', {}),
    updateLabels: (path, change) => store.records.transaction(async t => {
      const next = change((await t.get('labels' as Kind, path))?.label || []);
      if (next) { t.set('labels' as Kind, path, { label: next }, { merge: true }); }
    }),
    updateDataSets: changes => tx(async c => { for (const ch of changes) { await merge(c, 'datasets', ch.path, ch.set); } }),
    async itemsIn(projectId, folderPath) {
      const out: { kind: 'images' | 'videos', id: string }[] = [];
      for (const kind of ['images', 'videos'] as const) {
        (await list(kind, { projectId, folderPath })).filter(d => d.deleted !== true).forEach(d => out.push({ kind, id: d.id }));
      }
      return out;
    },

    listFindings: ({ projectId, imageId }) => list('findings', imageId ? { projectId, imageId } : { projectId }),
    async annotationFor(imageId, projectId) {
      const found = await list('annotations', { imageId });
      if (found.length) { return found[0].id; }
      await pool.query(`insert into records (kind, id, data) values ('annotations', $1, $2::jsonb) on conflict (kind, id) do nothing`,
        [imageId, JSON.stringify({ imageId, projectId, polygons: [] })]);
      return imageId;
    },
    async remeasure(imageId: string, scale: ImageScale | null) {
      let n = 0;
      for (const f of await list('findings', { imageId })) {
        if (!f.geometry) { continue; }
        const m = measureGeometry(f.geometry, scale);
        if (!same(m, f.measurements || null)) { await merge(pool, 'findings', f.id, { measurements: m }); n++; }
      }
      return n;
    },
    async close() { watchers.clear(); await listener.end().catch(() => null); await pool.end(); },
  };
  return store;
}
