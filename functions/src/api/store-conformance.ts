/**
 * The same checks for every implementation of the API's store (store.ts): Postgres (pg-store.ts)
 * next. When both pass, the routes can move from one to the other unchanged. Uses made-up records, marked with the
 * run's id, and removes them.
 *
 *   node lib/api/conformance-main.js   (see that file for the settings)
 */
import { plainJson } from './http';
import { Change, Doc, Store } from './store';

type Check = (what: string, ok: any) => void;

/** Collect a watch's changes; `wait` until a condition holds over them (or time runs out). */
function recorder() {
  const changes: Change[] = [];
  return {
    changes,
    onChange: (c: Change) => { changes.push(c); },
    onError: (e: any) => { changes.push({ reset: true, upsert: [{ id: '__error__', message: String(e?.message || e) }], remove: [] }); },
    async wait(fn: (c: Change) => boolean, ms = 8000): Promise<Change | null> {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const hit = changes.find(fn);
        if (hit) { return hit; }
        await new Promise(r => setTimeout(r, 100));
      }
      return null;
    },
  };
}

/** removeDataSet: take away a data set made here (each store keeps them its own way). */
export async function conformance(store: Store, check: Check, removeDataSet: (path: string) => Promise<void>): Promise<void> {
  const run = `conf${Date.now().toString(36)}`;
  const db = store.records;
  const id = (n: string) => `${run}-${n}`;
  const made: [any, string][] = [];
  const put = async (kind: any, n: string, data: any) => { await db.create(kind, id(n), { run, ...data }); made.push([kind, id(n)]); };
  try {
    // ---- records
    await put('findings', 'a', { projectId: 'p1', imageId: 'i1', severity: 1, tags: ['x', 'y'], people: { u1: { role: 'owner' } }, assignedTo: null, createdAt: store.now() });
    await put('findings', 'b', { projectId: 'p1', imageId: 'i2', severity: 2, tags: ['y'], people: { u2: { role: 'viewer' } } });
    await put('findings', 'c', { projectId: 'p2', imageId: 'i1', severity: 3, tags: [], assignedTo: 'u3' });
    const a = await db.get('findings', id('a'));
    check('create and get: the fields, and the id', a && a.id === id('a') && a.severity === 1 && a.projectId === 'p1' && a.people.u1.role === 'owner');
    check('a time written as now() comes back as a time', /^\d{4}-\d\d-\d\dT/.test(String(plainJson(a?.createdAt))));
    let dup = false;
    try { await db.create('findings', id('a'), { run }); } catch { dup = true; }
    check('create refuses an id that exists', dup);
    const added = await db.add('comments', { run, text: 'made-up' });
    made.push(['comments', added]);
    check('add chooses an id', typeof added === 'string' && added.length >= 10 && (await db.get('comments', added))?.text === 'made-up');
    check('get: none for a missing record', (await db.get('findings', id('missing'))) === null);
    // a camera's metadata may end its text with NUL, which Postgres's jsonb refuses: stored without it
    await db.create('findings', id('nul'), { run, make: 'Panasonic\u0000\u0000', exif: { 'Model\u0000': 'DMC\u0000' } });
    const nul = await db.get('findings', id('nul'));
    check('text with NUL characters stored without them', nul?.make === 'Panasonic' && nul?.exif?.Model === 'DMC');
    await db.remove('findings', id('nul'));

    const ids = (l: Doc[]) => l.map(d => d.id).filter(x => x.startsWith(run)).sort().join(',');
    check('list: equal', ids(await db.list('findings', { run, projectId: 'p1' })) === [id('a'), id('b')].join(','));
    check('list: two fields', ids(await db.list('findings', { run, projectId: 'p1', imageId: 'i1' })) === id('a'));
    check('list: a list holding a value', ids(await db.list('findings', { run, tags: { $contains: 'y' } })) === [id('a'), id('b')].join(','));
    check('list: one of several values', ids(await db.list('findings', { run, severity: { $in: [1, 3] } })) === [id('a'), id('c')].join(','));
    check('list: a nested field', ids(await db.list('findings', { run, 'people.u1.role': 'owner' })) === id('a'));
    check('list: a nested field, one of', ids(await db.list('findings', { run, 'people.u2.role': { $in: ['owner', 'viewer'] } })) === id('b'));
    check('list: explicitly null (not missing)', ids(await db.list('findings', { run, assignedTo: null })) === id('a'));

    const before = await db.update('findings', id('a'), cur => ({ severity: (cur.severity as number) + 1, note: 'changed' }));
    const after = await db.get('findings', id('a'));
    check('update: gives the record before, sets the fields, keeps the rest', before?.severity === 1 && after?.severity === 2 && after?.note === 'changed' && after?.imageId === 'i1');
    check('update: none for a missing record', (await db.update('findings', id('missing'), () => ({ x: 1 }))) === null);
    await db.update('findings', id('a'), () => null);
    check('update: null changes nothing', (await db.get('findings', id('a')))?.severity === 2);
    // two changes at once: each reads what the other wrote (a transaction), so neither is lost
    await Promise.all([1, 2, 3, 4, 5].map(() => db.update('findings', id('b'), cur => ({ severity: (cur.severity as number) + 1 }))));
    check('update: changes at the same time all count (transactions)', (await db.get('findings', id('b')))?.severity === 7);
    await db.updateMany('findings', [id('a'), id('c')], { status: 'closed' });
    check('updateMany', (await db.get('findings', id('a')))?.status === 'closed' && (await db.get('findings', id('c')))?.status === 'closed'
      && (await db.get('findings', id('b')))?.status === undefined);
    await db.remove('findings', id('c'));
    check('remove', (await db.get('findings', id('c'))) === null);

    // ---- transactions over several records
    await put('annotations', 'ann', { polygons: [{ id: 'p1' }] });
    const moved = await store.records.transaction(async tx => {
      const ann = await tx.get('annotations', id('ann'));
      const missing = await tx.get('findings', id('nope'));
      tx.set('findings', id('tf'), { run, from: ann?.polygons?.[0]?.id, geometry: { shape: 'polygon' } });
      tx.update('annotations', id('ann'), { synced: true });
      return { found: !!ann, missing };
    });
    made.push(['findings', id('tf')]);
    check('transaction: reads, then writes to two records', moved.found && moved.missing === null
      && (await db.get('findings', id('tf')))?.from === 'p1' && (await db.get('annotations', id('ann')))?.synced === true);
    await store.records.transaction(async tx => { tx.set('findings', id('tf'), { geometry: { shape: 'circle' }, note: 'x' }, { merge: true }); });
    const tf = await db.get('findings', id('tf'));
    check('transaction: set with merge replaces the fields named (a map whole) and keeps the rest',
      tf?.from === 'p1' && tf?.note === 'x' && JSON.stringify(tf?.geometry) === JSON.stringify({ shape: 'circle' }));
    let rolledBack = false;
    try {
      await store.records.transaction(async tx => { await tx.get('findings', id('tf')); tx.set('findings', id('tf'), { note: 'not kept' }, { merge: true }); tx.update('findings', id('nope'), { x: 1 }); });
    } catch { rolledBack = true; }
    check('transaction: a failing write undoes the others', rolledBack && (await db.get('findings', id('tf')))?.note === 'x');
    await Promise.all([1, 2, 3, 4].map(() => store.records.transaction(async tx => {
      const a = await tx.get('annotations', id('ann'));
      tx.update('annotations', id('ann'), { n: (a?.n || 0) + 1 });
    })));
    check('transaction: at the same time, each sees the other\'s write', (await db.get('annotations', id('ann')))?.n === 4);

    // ---- watches
    const w = recorder();
    const stop = db.watch('findings', { run, projectId: 'p1' }, w.onChange, w.onError);
    const first = await w.wait(c => c.reset);
    check('watch: the set first', first && ids(first.upsert) === [id('a'), id('b')].join(','));
    await put('findings', 'd', { projectId: 'p1', severity: 0 });
    check('watch: a record made', await w.wait(c => !c.reset && c.upsert.some(d => d.id === id('d'))));
    await db.update('findings', id('d'), () => ({ severity: 9 }));
    check('watch: a record changed', await w.wait(c => !c.reset && c.upsert.some(d => d.id === id('d') && d.severity === 9)));
    await db.update('findings', id('d'), () => ({ projectId: 'p9' }));
    check('watch: a record no longer matching leaves the set', await w.wait(c => !c.reset && c.remove.includes(id('d'))));
    await put('findings', 'e', { projectId: 'elsewhere' });
    await db.remove('findings', id('b'));
    check('watch: a record removed', await w.wait(c => !c.reset && c.remove.includes(id('b'))));
    check('watch: records elsewhere never arrive', !w.changes.some(c => c.upsert.some(d => d.id === id('e'))));
    stop();
    const n = w.changes.length;
    await db.update('findings', id('a'), () => ({ severity: 5 }));
    await new Promise(r => setTimeout(r, 800));
    check('watch: nothing after it is stopped', w.changes.length === n);

    const one = recorder();
    const stopOne = db.watchOne('findings', id('a'), one.onChange, one.onError);
    check('watchOne: the record', await one.wait(c => c.upsert[0]?.id === id('a')));
    await db.update('findings', id('a'), () => ({ severity: 6 }));
    check('watchOne: its change', await one.wait(c => c.upsert[0]?.severity === 6));
    await db.remove('findings', id('a'));
    check('watchOne: gone: an empty set', await one.wait(c => c.reset && c.upsert.length === 0));
    stopOne();

    // ---- data sets, items, findings helpers
    const ds = recorder();
    const project = id('proj');
    const stopDs = db.watchDataSets(project, ds.onChange, ds.onError);
    await ds.wait(c => c.reset);
    const path = await store.addDataSet(project, { name: 'Made-up set', run });
    check('addDataSet: a path in the inspection', path.startsWith(`projects/${project}/folders/`));
    check('watchDataSets: arrives with its path', await ds.wait(c => c.upsert.some(d => d.path === path && d.name === 'Made-up set')));
    await store.updateDataSet(path, { note: 'made-up note' });
    check('dataSet and updateDataSet', (await store.dataSet(path))?.note === 'made-up note');
    stopDs();
    await put('images', 'img1', { projectId: project, folderPath: path, deleted: false });
    await put('images', 'img2', { projectId: project, folderPath: path, deleted: true });
    check('itemsIn: the set\'s items, not removed ones', (await store.itemsIn(project, path)).map(i => i.id).join(',') === id('img1'));
    const ann = await store.annotationFor(id('img1'), project);
    made.push(['annotations' as any, ann]);
    check('annotationFor: made once, then the same', ann && (await store.annotationFor(id('img1'), project)) === ann);
    await put('findings', 'g', { projectId: project, imageId: id('img1'), geometry: { shape: 'rectangle', points: [0, 0, 10, 0, 10, 10, 0, 10] } });
    check('listFindings', (await store.listFindings({ projectId: project, imageId: id('img1') })).map(f => f.id).join(',') === id('g'));
    const changed = await store.remeasure(id('img1'), { mmPerPx: 2, source: 'manual', errorPct: null });
    check(`remeasure: measured with the scale (${changed})`, changed === 1 && (await db.get('findings', id('g')))?.measurements?.lengthMm === 80);
    made.push(['datasets' as any, path]);
  } finally {
    for (const [kind, rid] of made) {
      await (kind === 'datasets' ? removeDataSet(rid) : db.remove(kind, rid)).catch(() => null);
    }
  }
}
