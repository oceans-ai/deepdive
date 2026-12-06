/*
 * The new platform's other files off Firebase (functions/src/api/filelinks.ts), on the API with Postgres and the S3
 * store (api-pg), signed in with Keycloak (on the new stack, no Firebase emulators): a 3D model's and a plant layout's records made by the API with upload links, the files stored and
 * recorded; read links given only to people who may see the file; an equipment certificate for the organisation's
 * staff; an asset picture kept as a path and signed in the live asset list; a file bigger than the API allowed refused
 * by the store. Made-up data; removed after.
 *
 *   docker run --rm --network host -v "$PWD/functions:/functions:ro" -v "$PWD/dev/smoke:/smoke:ro" -e FILES_BACKEND=s3 \
 *     -e S3_ENDPOINT=http://localhost:8333 -e S3_BUCKET=deepdive -e S3_ACCESS_KEY=deepdive-local \
 *     -e S3_SECRET_KEY=local-dev-password-s3 deepdive-dev-jobs node /smoke/files_api_s3_smoke.js
 */
const WebSocket = require('/functions/node_modules/ws');
const { pgStore } = require('/functions/lib/api/pg-store.js');
const files = require('/functions/lib/api/files.js');

const API = 'http://localhost:5014/v1';
const DB = 'postgres://deepdive:local-dev-password@localhost:5434/deepdive';
const ASSET = 'e2e-files-asset', ORG = 'e2e-files.example';
const results = [];
const check = (what, ok) => { results.push(!!ok); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`); };

const KC = 'http://localhost:8180';
const form = o => new URLSearchParams(o).toString();
async function kcAdmin(method, p, body) {
  const t = (await (await fetch(`${KC}/realms/master/protocol/openid-connect/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'password', client_id: 'admin-cli', username: 'admin', password: 'local-dev-admin' }) })).json()).access_token;
  const r = await fetch(`${KC}/admin/realms/deepdive${p}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: body ? JSON.stringify(body) : undefined });
  return r.status === 204 || r.status === 201 ? null : r.json().catch(() => null);
}
const DEMO = ['tester@example.com', 'reviewer@example.com', 'client@client.example', 'engineer@example.com'];
const findPerson = async email => (await kcAdmin('GET', `/users?exact=true&email=${encodeURIComponent(email)}`)) || [];
// a Keycloak sign-in (password grant, allowed for checks in the local realm); made-up people are made on first use
async function signIn(email, password = 'local-dev-password') {
  if (!DEMO.includes(email)) {
    if (!(await findPerson(email)).length) {
      await kcAdmin('POST', '/users', { username: email, email, emailVerified: true, enabled: true, firstName: 'Made-up', lastName: 'Person', requiredActions: [],
        credentials: [{ type: 'password', value: password, temporary: false }] });
    }
  }
  const r = await (await fetch(`${KC}/realms/deepdive/protocol/openid-connect/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'password', client_id: 'deepdive-app', username: email, password }) })).json();
  const sub = r.access_token ? JSON.parse(Buffer.from(r.access_token.split('.')[1], 'base64url')).sub : undefined;
  return { token: r.access_token, uid: sub };
}
const removePerson = async email => { for (const u of await findPerson(email)) { await kcAdmin('DELETE', `/users/${u.id}`); } };
const api = async (token, method, p, body) => {
  const r = await fetch(`${API}${p}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const put = (url, body, type) => fetch(url, { method: 'PUT', body, headers: { 'content-type': type } });

function liveAsset(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(API.replace(/^http/, 'ws') + '/live');
    const t = setTimeout(() => { ws.close(); reject(new Error('no live answer')); }, 20000);
    ws.on('open', () => ws.send(JSON.stringify({ op: 'auth', token })));
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      if (m.op === 'ready') { ws.send(JSON.stringify({ op: 'sub', id: 's', topic: { type: 'scoped', kind: 'assets' } })); }
      if (m.op === 'change') { const a = (m.upsert || []).find(x => x.id === ASSET); if (a) { clearTimeout(t); ws.close(); resolve(a); } }
      if (m.op === 'denied' || m.op === 'error') { clearTimeout(t); ws.close(); reject(new Error(m.message)); }
    });
    ws.on('error', reject);
  });
}

(async () => {
  const store = await pgStore(DB);
  const owner = await signIn('tester@example.com'), outsider = await signIn('s3-outsider@made-up.example', 'made-up-pass-1');
  const made = { models: [], plant_layouts: [] }, paths = [];
  try {
    await store.records.transaction(async tx => {
      tx.set('organisations', ORG, { name: 'Files (e2e)', roles: { [owner.uid]: 'owner' } });
      tx.set('assets', ASSET, { assetName: 'Files (e2e)', domain: ORG, users: [owner.uid] });
    });

    console.log('A 3D model');
    const glb = Buffer.from('glTF made-up model bytes');
    const refused = await api(outsider.token, 'POST', `/assets/${ASSET}/models`, { fileName: 'm.glb', size: glb.length });
    check(`someone outside the asset can't add a model (${refused.status})`, refused.status === 403);
    const m = await api(owner.token, 'POST', `/assets/${ASSET}/models`, { title: 'Model (e2e)', fileName: 'm.glb', size: glb.length });
    made.models.push(m.body.modelId); paths.push(m.body.path);
    check(`record made, with an upload link (${m.status}, ${m.body.path})`, m.status === 200 && m.body.uploadUrl && /^models-source\//.test(m.body.path));
    const big = await put(m.body.uploadUrl, Buffer.concat([glb, Buffer.from('more bytes than allowed')]), 'application/octet-stream');
    check(`a bigger file than the API allowed is refused by the store (${big.status})`, big.status >= 400);
    check(`the file stored (${(await put(m.body.uploadUrl, glb, 'application/octet-stream')).status})`, await files.fileExists(m.body.path));
    const src = await api(owner.token, 'POST', `/models/${m.body.modelId}/source`, { engine: 'auto' });
    const rec = await store.records.get('models', m.body.modelId);
    check(`recorded (${rec?.source?.path}; tiling asked: ${src.status})`, rec?.source?.path === m.body.path && !rec.pendingSource && rec.createdBy === owner.uid);

    console.log('A plant layout');
    const dxf = Buffer.from('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n');
    const l = await api(owner.token, 'POST', `/assets/${ASSET}/plant-layouts`, { fileName: 'plant.dxf', size: dxf.length });
    made.plant_layouts.push(l.body.layoutId); paths.push(l.body.path);
    check(`record made, with an upload link (${l.status})`, l.status === 200 && l.body.uploadUrl && l.body.path === `plant-layouts/${l.body.layoutId}/source.dxf`);
    const early = await api(owner.token, 'POST', `/layouts/${l.body.layoutId}/source`, {});
    check(`not recorded before the drawing arrives (${early.status})`, early.status === 400);
    await put(l.body.uploadUrl, dxf, 'application/dxf');
    const ls = await api(owner.token, 'POST', `/layouts/${l.body.layoutId}/source`, {});
    const lrec = await store.records.get('plant_layouts', l.body.layoutId);
    check(`recorded (${ls.status}, ${lrec?.status}, ${lrec?.source?.path})`, ls.status === 200 && lrec?.status === 'uploaded' && lrec?.source?.path === l.body.path);
    const link = await api(owner.token, 'POST', '/files/link', { path: l.body.path });
    const got = link.body.url ? await fetch(link.body.url) : { status: 0, text: async () => '' };
    check(`the asset's people get a read link that works (${link.status}, ${got.status})`, link.status === 200 && got.status === 200 && (await got.text()).includes('ENTITIES'));
    const peek = await api(outsider.token, 'POST', '/files/link', { path: l.body.path });
    check(`someone outside the asset gets none (${peek.status})`, peek.status === 403);
    const odd = await api(owner.token, 'POST', '/files/link', { path: 'models-source/' + m.body.modelId + '/m.glb' });
    check(`no read link to a model's source (the tiler's alone) (${odd.status})`, odd.status === 403);

    console.log('An equipment certificate');
    const pdf = Buffer.from('%PDF-1.4 made up');
    const up = await api(owner.token, 'POST', '/files/upload', { purpose: 'equipment-certificate', orgId: ORG, equipmentId: 'cam1', name: 'cal cert.pdf', type: 'application/pdf', size: pdf.length });
    paths.push(up.body.path);
    check(`the organisation's editors get an upload link (${up.status}, ${up.body.path})`, up.status === 200 && up.body.uploadUrl && up.body.path.startsWith(`equipment/${ORG}/cam1/`));
    await put(up.body.uploadUrl, pdf, 'application/pdf');
    const no = await api(outsider.token, 'POST', '/files/upload', { purpose: 'equipment-certificate', orgId: ORG, equipmentId: 'cam1', name: 'x.pdf', type: 'application/pdf', size: 10 });
    check(`others don't (${no.status})`, no.status === 403);
    const notPdf = await api(owner.token, 'POST', '/files/upload', { purpose: 'equipment-certificate', orgId: ORG, equipmentId: 'cam1', name: 'x.exe', type: 'application/x-msdownload', size: 10 });
    check(`only a PDF or an image (${notPdf.status})`, notPdf.status === 400);
    const cl = await api(owner.token, 'POST', '/files/link', { path: up.body.path });
    check(`its read link works for the staff (${cl.status})`, cl.status === 200 && (await (await fetch(cl.body.url)).text()).startsWith('%PDF'));
    check(`and not for others (${(await api(outsider.token, 'POST', '/files/link', { path: up.body.path })).status})`,
          (await api(outsider.token, 'POST', '/files/link', { path: up.body.path })).status === 403);

    console.log('An asset picture');
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const pic = await api(owner.token, 'POST', '/files/upload', { purpose: 'asset-picture', name: 'p.jpg', type: 'image/jpeg', size: jpg.length });
    paths.push(pic.body.path);
    await put(pic.body.uploadUrl, jpg, 'image/jpeg');
    await store.records.update('assets', ASSET, () => ({ assetsImage: { link: pic.body.path, name: 'p.jpg' } }));
    const seen = await liveAsset(owner.token);
    const img = seen.assetsImage?.link ? await fetch(seen.assetsImage.link) : { status: 0 };
    check(`kept as a path, sent as a signed link that works (${img.status})`, /X-Amz-Signature/.test(seen.assetsImage?.link || '') && img.status === 200);
  } finally {
    for (const p of paths.filter(Boolean)) { await files.removeFile(p); }
    for (const [kind, ids] of Object.entries(made)) { for (const id of ids.filter(Boolean)) { await store.records.remove(kind, id).catch(() => null); } }
    await store.records.remove('assets', ASSET).catch(() => null);
    await store.records.remove('organisations', ORG).catch(() => null);
  }
  await removePerson('s3-outsider@made-up.example');
  console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
  console.log('RESULT:', results.every(Boolean) ? 'PASS' : 'FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(async e => { console.error('FAIL', e); await removePerson('s3-outsider@made-up.example').catch(() => null); process.exit(1); });
