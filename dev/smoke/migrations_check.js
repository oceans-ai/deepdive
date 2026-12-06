// Data migrations (functions/src/migrations; the safe-updates plan, M1), on a throwaway database beside the dev one:
// the baseline on an empty database; nothing again on a second run; ids checked; two runners at once run each once; a
// batched migration stopped half-way resumes where it stopped; a failed migration leaves nothing behind; the API's gate.
//   docker run --rm --network host -v "$PWD:/r" -v "$PWD/functions:/f" -v "$PWD/dev/smoke:/s:ro" -w /f node:22 node /s/migrations_check.js
const { Client } = require('/f/node_modules/pg');
const BASE = process.env.PG || 'postgresql://deepdive:local-dev-password@localhost:5434';
const DB = `deepdive_migtest_${process.pid}`;
const URL = `${BASE}/${DB}`;
const { runMigrations, state } = require('/f/lib/migrations/runner');
const { MIGRATIONS } = require('/f/lib/migrations/list');
let ok = 0, all = 0;
const check = (what, pass) => { all++; if (pass) { ok++; } console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${what}`); };
const quiet = () => {};

(async () => {
  const admin = new Client({ connectionString: `${BASE}/deepdive` }); await admin.connect();
  await admin.query(`create database ${DB}`);
  const db = new Client({ connectionString: URL }); await db.connect();
  try {
    console.log('The baseline');
    const ran = await runMigrations(URL, MIGRATIONS, 'check', quiet);
    const tables = (await db.query(`select table_name from information_schema.tables where table_schema = 'public'`)).rows.map(r => r.table_name);
    const need = ['records', 'record_events', 'api_events', 'audit_log', 'record_changes', 'schema_migrations', 'sensor_unknown_sources'];
    check(`on an empty database: ${ran.join(', ')}; its tables (${need.filter(t => tables.includes(t)).length}/${need.length})`, ran[0] === '0001-baseline' && need.every(t => tables.includes(t)));
    const row = (await db.query(`select * from schema_migrations where id = '0001-baseline'`)).rows[0];
    check(`recorded: done, by version ${row?.version}, ${row?.took_ms} ms`, row?.state === 'done' && !!row?.version && row?.took_ms >= 0);
    check(`a second run runs nothing (${(await runMigrations(URL, MIGRATIONS, 'check', quiet)).length})`, (await runMigrations(URL, MIGRATIONS, 'check', quiet)).length === 0);
    let refused = false;
    try { await runMigrations(URL, [...MIGRATIONS, { id: '0001-again', description: 'x', run: async () => {} }], 'check', quiet); } catch { refused = true; }
    check('ids out of order (or not 0001-name) refused', refused);

    console.log('Two at once');
    await db.query('create table m_count (n int)'); await db.query('insert into m_count values (0)');
    const slow = { id: '9002-count', description: 'counts once', run: async ({ db: c }) => { await c.query('select pg_sleep(1)'); await c.query('update m_count set n = n + 1'); } };
    const both = await Promise.all([runMigrations(URL, [...MIGRATIONS, slow], 'a', quiet), runMigrations(URL, [...MIGRATIONS, slow], 'b', quiet)]);
    const n = (await db.query('select n from m_count')).rows[0].n;
    check(`two runners at the same time: it ran once (${n}; ran by ${both.map(r => r.length).join(' and ')})`, n === 1 && both.flat().length === 1);

    console.log('In batches, stopped and resumed');
    await db.query(`insert into records (kind, id, data) select 'mtest', lpad(g::text, 5, '0'), '{"n": 0}'::jsonb from generate_series(1, 1200) g`);
    let calls = 0, stopAt = 2;
    const batched = { id: '9003-batched', description: 'adds one to n', batched: true,
      run: async ({ eachRecord }) => { await eachRecord('mtest', async rows => { calls++; if (calls === stopAt + 1) { throw new Error('stopped on purpose'); } return rows.map(r => ({ id: r.id, data: { ...r.data, n: r.data.n + 1 } })); }, 500); } };
    let failed = false;
    try { await runMigrations(URL, [...MIGRATIONS, slow, batched], 'check', quiet); } catch { failed = true; }
    const mid = (await db.query(`select state, progress, error from schema_migrations where id = '9003-batched'`)).rows[0];
    const done1 = (await db.query(`select count(*)::int c from records where kind = 'mtest' and (data->>'n')::int = 1`)).rows[0].c;
    check(`stopped part-way: failed, why kept, ${done1} of 1200 done, progress at ${mid?.progress?.mtest} (phase ${state.phase})`, failed && mid?.state === 'failed' && /stopped on purpose/.test(mid?.error || '') && done1 === 1000 && mid?.progress?.mtest === '01000' && state.phase === 'failed');
    stopAt = 1e9;
    await runMigrations(URL, [...MIGRATIONS, slow, batched], 'check', quiet);
    const counts = (await db.query(`select (data->>'n')::int n, count(*)::int c from records where kind = 'mtest' group by 1 order by 1`)).rows;
    check(`resumed where it stopped: every record changed exactly once (${JSON.stringify(counts)})`, counts.length === 1 && counts[0].n === 1 && counts[0].c === 1200);
    check(`then recorded done (${(await db.query(`select state from schema_migrations where id = '9003-batched'`)).rows[0].state})`,
          (await db.query(`select state from schema_migrations where id = '9003-batched'`)).rows[0].state === 'done');

    console.log('A failed migration leaves nothing behind');
    const bad = { id: '9004-half', description: 'makes a table, then fails', run: async ({ db: c }) => { await c.query('create table half_done (x int)'); throw new Error('no'); } };
    try { await runMigrations(URL, [...MIGRATIONS, slow, batched, bad], 'check', quiet); } catch { /* expected */ }
    const half = (await db.query(`select to_regclass('half_done') r`)).rows[0].r;
    check(`its table rolled back (${half}); recorded failed`, half === null && (await db.query(`select state from schema_migrations where id = '9004-half'`)).rows[0].state === 'failed');

    console.log('Data a newer version converted');
    await db.query(`update schema_migrations set version = '1.2.0' where id = '9003-batched'`);
    const before = (await db.query(`select count(*)::int c, sum((data->>'n')::int)::int s from records where kind = 'mtest'`)).rows[0];
    let newer = null;
    try { await runMigrations(URL, MIGRATIONS, 'check', quiet); } catch (e) { newer = e; }
    check(`an older version refuses it, naming the newer one (${state.phase}: ${String(newer?.message).slice(0, 90)}…)`,
          !!newer?.newerData && state.phase === 'newer-data' && /deepdive 1\.2\.0/.test(newer.message) && /restore/.test(newer.message) && state.newer?.by === '1.2.0');
    const after = (await db.query(`select count(*)::int c, sum((data->>'n')::int)::int s from records where kind = 'mtest'`)).rows[0];
    const rows = (await db.query(`select count(*)::int c from schema_migrations`)).rows[0].c;
    check(`and touches nothing (records ${after.c}/${after.s}, migrations recorded ${rows})`, after.c === before.c && after.s === before.s && rows === MIGRATIONS.length + 3);
    const { gate: g2 } = require('/f/lib/migrations/gate');
    const r2 = { code: 200, body: null, headers: {} }; r2.status = c => { r2.code = c; return r2; }; r2.json = b => { r2.body = b; return r2; }; r2.set = () => {};
    g2(() => false)({ path: '/v1/assets' }, r2, () => {});
    check(`the API says so (${r2.code} ${r2.body?.code}: ${String(r2.body?.message).slice(0, 60)}…)`, r2.code === 503 && r2.body?.code === 'data-newer' && r2.body?.newer?.by === '1.2.0');
    await runMigrations(URL, [...MIGRATIONS, slow, batched, { ...bad, run: async () => {} }], 'check', quiet);
    check(`the newer version itself still runs on it (${state.phase})`, state.phase === 'done');

    console.log('The gate');
    const { gate } = require('/f/lib/migrations/gate');
    const res = () => { const r = { code: 200, body: null, headers: {} }; r.status = c => { r.code = c; return r; }; r.json = b => { r.body = b; return r; }; r.set = (k, v) => { r.headers[k] = v; }; return r; };
    Object.assign(state, { phase: 'running', step: 2, of: 3, current: 'Converting the findings', error: null });
    let r = res(); gate(() => false)({ path: '/v1/assets' }, r, () => { r.code = 'next'; });
    check(`while running: 503 updating-data, step 2 of 3 (${r.code}: ${r.body?.message})`, r.code === 503 && r.body?.code === 'updating-data' && /step 2 of 3/.test(r.body?.message) && r.headers['Retry-After']);
    r = res(); gate(() => false)({ path: '/v1/version' }, r, () => { r.code = 'next'; });
    check('/v1/version still answers, saying so', r.code === 200 && r.body?.updating?.code === 'updating-data');
    Object.assign(state, { phase: 'failed', error: '9004-half: no' });
    r = res(); gate(() => false)({ path: '/v1/assets' }, r, () => { r.code = 'next'; });
    check(`failed: says why and what to do (${r.body?.code})`, r.code === 503 && r.body?.code === 'data-update-failed' && /restore/.test(r.body?.message));
    r = res(); gate(() => true)({ path: '/v1/assets' }, r, () => { r.code = 'next'; });
    check('done: passes through', r.code === 'next');
    console.log('The start-up fix-ups up to 0.9 (0002–0005), on records of before')
    const DB3 = `${DB}_fixups`;
    await admin.query(`create database ${DB3}`);
    const db3 = new Client({ connectionString: `${BASE}/${DB3}` }); await db3.connect();
    try {
      const { MIGRATIONS: list } = require('/f/lib/migrations/list');
      await runMigrations(`${BASE}/${DB3}`, list.slice(0, 1), 'check', quiet);
      const put = (kind, id, data) => db3.query('insert into records (kind, id, data) values ($1, $2, $3::jsonb)', [kind, id, JSON.stringify(data)]);
      await put('organisations', 'o-old', { name: 'Old', rolePack: 'solar', industryPreset: 'solar' });
      await put('organisations', 'o-proc', { name: 'Process', packs: ['generic'], industryPresets: ['generic'] });
      await put('organisations', 'o-off', { name: 'Took it off', packs: ['generic'], processSplit: true });
      await put('assets', 'a-pv', { name: 'PV', assetType: 'solar', domain: 'o-old', industry: 'General' });
      await put('assets', 'a-tank', { name: 'Tank', assetClass: 'storage-tank', domain: 'o-proc' });
      await put('assets', 'a-off', { name: 'Tank 2', assetClass: 'storage-tank', domain: 'o-off' });
      const ran3 = await runMigrations(`${BASE}/${DB3}`, list.slice(0, 5), 'check', quiet);
      const get = async (kind, id) => (await db3.query('select data from records where kind = $1 and id = $2', [kind, id])).rows[0]?.data;
      const [old, proc, off] = [await get('organisations', 'o-old'), await get('organisations', 'o-proc'), await get('organisations', 'o-off')];
      const [pv, tank] = [await get('assets', 'a-pv'), await get('assets', 'a-tank')];
      const ind = (await get('configuration', 'company'))?.industries || [];
      check(`ran ${ran3.join(', ')}`, ran3.join() === '0002-organisation-packs,0003-industries-list,0004-process-pack,0005-asset-industries');
      check(`an organisation made before packs: its packs (${old?.packs})`, Array.isArray(old?.packs) && old.packs[0] === 'solar');
      check(`process plant beside Generic: the new pack (${proc?.packs}), one that took it off keeps it off (${off?.packs})`,
            JSON.stringify(proc?.packs) === '["generic","process"]' && proc?.processSplit === true && JSON.stringify(off?.packs) === '["generic"]');
      check(`the industries list (${ind.length})`, ind.length === require('/f/lib/packs').INDUSTRIES.length);
      check(`assets: their industry from their kind (${pv?.industry}; ${tank?.industry})`, pv?.industry === 'Renewable energy' && tank?.industry === 'Oil and gas and process');
      const snap3 = async () => JSON.stringify((await db3.query(`select kind, id, data from records order by kind, id`)).rows);
      const before3 = await snap3();
      await db3.query(`delete from schema_migrations where id <> '0001-baseline'`);
      await runMigrations(`${BASE}/${DB3}`, list.slice(0, 5), 'check', quiet);
      check('run again: nothing changes', (await snap3()) === before3);
    } finally { await db3.end(); await admin.query(`drop database if exists ${DB3} with (force)`); }

    console.log('0006: every organisation on grants, no work without an organisation');
    const DB4 = `${DB}_grants`;
    await admin.query(`create database ${DB4}`);
    const db4 = new Client({ connectionString: `${BASE}/${DB4}` }); await db4.connect();
    try {
      const { MIGRATIONS: list } = require('/f/lib/migrations/list');
      await runMigrations(`${BASE}/${DB4}`, list.slice(0, 5), 'check', quiet);
      const put = (kind, id, data) => db4.query('insert into records (kind, id, data) values ($1, $2, $3::jsonb)', [kind, id, JSON.stringify(data)]);
      const get = async (kind, id) => (await db4.query('select data from records where kind = $1 and id = $2', [kind, id])).rows[0]?.data;
      const where = async (kind, q) => (await db4.query('select id, data from records where kind = $1 and data @> $2::jsonb', [kind, JSON.stringify(q)])).rows;
      // an organisation of member roles: its owner and engineer, an asset, an inspection's team, a pending invitation
      await put('organisations', 'ven', { name: 'Vendor', roles: { u1: 'owner', u2: 'engineer' }, people: { u1: { email: 'u1@x.example' }, u2: { email: 'u2@x.example' } },
                                          memberIds: ['u1', 'u2'], clientAccess: {} });
      await put('users', 'u1', { email: 'u1@x.example', domain: 'ven' }); await put('users', 'u2', { email: 'u2@x.example', domain: 'ven' });
      await put('assets', 'a1', { assetName: 'Turbine', domain: 'ven', users: ['u1'] });
      await put('projects', 'p1', { name: 'Visit', domain: 'ven', assetId: 'a1', people: { u1: { role: 'owner' }, u2: { role: 'editor' } } });
      await put('org_invites', 'inv1', { orgId: 'ven', email: 'later@x.example', role: 'viewer', status: 'pending' });
      // work of no organisation: a maker who has none, one who has, one unknown
      await put('users', 'u3', { email: 'solo@x.example', displayName: 'Solo' });
      await put('assets', 'a-solo', { assetName: 'Mine', users: ['u3'], createdBy: 'u3' });
      await put('projects', 'p-solo', { name: 'My visit', assetId: 'a-solo', people: { u3: { role: 'owner' } } });
      await put('assets', 'a-mine', { assetName: 'Theirs', createdBy: 'u1' });
      await put('sites', 's-x', { name: 'Nobody' });
      const ran4 = await runMigrations(`${BASE}/${DB4}`, list, 'check', quiet);
      check(`ran ${ran4.join(', ')}`, ran4.includes('0006-organisations-on-grants'));
      const ven = await get('organisations', 'ven');
      const grants = (await where('role_grants', { orgId: 'ven' })).map(r => r.data);
      check(`the member-roles organisation is on grants (${ven?.accessModel}): its owner an Organisation Admin, the inspection's team granted on it (${grants.length} grants)`,
            ven?.accessModel === 'grants' && grants.some(g => g.uid === 'u1' && g.roleId === 'ven--org-admin')
            && grants.some(g => g.uid === 'u2' && g.scope?.kind === 'inspection' && g.scope?.id === 'p1'));
      check(`its pending invitation expired, to be sent again (${(await get('org_invites', 'inv1'))?.status})`, (await get('org_invites', 'inv1'))?.status === 'expired');
      const [solo, mine, psolo, u3, sx] = [await get('assets', 'a-solo'), await get('assets', 'a-mine'), await get('projects', 'p-solo'), await get('users', 'u3'), await get('sites', 's-x')];
      const personal = await get('organisations', 'personal-u3');
      check(`no organisation, its maker none either: one made for them, on grants, theirs (${solo?.domain}; ${personal?.name}; ${u3?.domain})`,
            solo?.domain === 'personal-u3' && solo?.ownerOrg === 'personal-u3' && personal?.accessModel === 'grants' && u3?.domain === 'personal-u3'
            && (await where('role_grants', { orgId: 'personal-u3', uid: 'u3' })).some(r => r.data.roleId === 'personal-u3--org-admin'));
      check(`its inspection goes with its asset (${psolo?.domain})`, psolo?.domain === 'personal-u3');
      check(`its maker's organisation when they have one (${mine?.domain})`, mine?.domain === 'ven' && mine?.ownerOrg === 'ven');
      check(`an unknown maker: left, said in the log (${sx?.domain || 'none'})`, !sx?.domain);
      const snap4 = async () => JSON.stringify((await db4.query(`select kind, id, data from records where kind <> 'counted' order by kind, id`)).rows);
      const before4 = await snap4();
      await db4.query(`delete from schema_migrations where id = '0006-organisations-on-grants'`);
      await runMigrations(`${BASE}/${DB4}`, list, 'check', quiet);
      check('run again: nothing changes', (await snap4()) === before4);
    } finally { await db4.end(); await admin.query(`drop database if exists ${DB4} with (force)`); }

    console.log('Every migration in the list (docs/DATA-CHANGES.md)');
    const ids = MIGRATIONS.map(m => m.id);
    check(`numbered NNNN-name, in order, each once, each described (${ids.join(', ')})`,
          ids.every((id, i) => /^\d{4}-[a-z0-9-]+$/.test(id) && (i === 0 || id > ids[i - 1])) && MIGRATIONS.every(m => String(m.description || '').length >= 10));
    const DB2 = `${DB}_twice`;
    await admin.query(`create database ${DB2}`);
    const db2 = new Client({ connectionString: `${BASE}/${DB2}` }); await db2.connect();
    try {
      const snap = async () => JSON.stringify((await db2.query(`select table_name, column_name, data_type from information_schema.columns
        where table_schema = 'public' and table_name <> 'schema_migrations' order by 1, 2`)).rows) + JSON.stringify((await db2.query(`select count(*) from records`)).rows);
      await runMigrations(`${BASE}/${DB2}`, MIGRATIONS, 'check', quiet);
      const first = await snap();
      await db2.query('delete from schema_migrations');
      const again = await runMigrations(`${BASE}/${DB2}`, MIGRATIONS, 'check', quiet);
      check(`each safe to run twice: all ${again.length} ran again, nothing changed`, again.length === MIGRATIONS.length && (await snap()) === first);
    } finally { await db2.end(); await admin.query(`drop database if exists ${DB2} with (force)`); }
    const lock = require('child_process').spawnSync('node', ['/r/dev/release/lock-migrations.js', '--check'], { encoding: 'utf8' });
    check(`released migrations unchanged, all locked (${(lock.stdout + lock.stderr).trim()})`, lock.status === 0);
  } finally {
    await db.end(); await admin.query(`drop database if exists ${DB} with (force)`); await admin.end();
  }
  console.log(`\n${ok}/${all} checks passed`); console.log('RESULT:', ok === all ? 'PASS' : 'FAIL'); process.exit(ok === all ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
