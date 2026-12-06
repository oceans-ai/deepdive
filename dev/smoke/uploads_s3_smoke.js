/*
 * Uploads off Firebase, on the new stack: the platform API on Postgres with the S3 store and Keycloak sign-ins (api-pg, jobs, files):
 * a made-up photo (with GPS) and video are claimed (POST /v1/inspections/:id/uploads), stored with the signed links,
 * marked stored, and prepared by the job worker (functions/src/media/prepare.ts): thumbnail, medium copy, EXIF, poster
 * frame; the records keep paths and the live connection sends signed links that work; the same photo again adds
 * nothing; someone who can't change the inspection is refused. Made-up data only; it removes what it made.
 *
 *   docker compose up -d --build files files-bucket jobs api-pg      (in dev/)
 *   docker run --rm --network host -v "$PWD/functions:/functions:ro" -v "$PWD/dev/smoke:/smoke:ro" -e FILES_BACKEND=s3 \
 *     -e S3_ENDPOINT=http://localhost:8333 -e S3_BUCKET=deepdive -e S3_ACCESS_KEY=deepdive-local \
 *     -e S3_SECRET_KEY=local-dev-password-s3 deepdive-dev-jobs node /smoke/uploads_s3_smoke.js
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const WebSocket = require('/functions/node_modules/ws');
const { pgStore } = require('/functions/lib/api/pg-store.js');

const API = 'http://localhost:5014/v1';
const DB = 'postgres://deepdive:local-dev-password@localhost:5434/deepdive';
const P = 'e2e-s3-uploads', ASSET = 'e2e-s3-asset', ORG = 'e2e-s3.example';
const results = [];
const check = (what, ok) => { results.push(!!ok); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

/** One record over the live connection, as the browser gets it. */
function live(token, kind, id) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(API.replace(/^http/, 'ws') + '/live');
    const t = setTimeout(() => { ws.close(); reject(new Error('no live answer')); }, 20000);
    ws.on('open', () => ws.send(JSON.stringify({ op: 'auth', token })));
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      if (m.op === 'ready') { ws.send(JSON.stringify({ op: 'sub', id: 's', topic: { type: 'record', kind, id } })); }
      if (m.op === 'change' && m.upsert?.length) { clearTimeout(t); ws.close(); resolve(m.upsert[0]); }
      if (m.op === 'denied' || m.op === 'error') { clearTimeout(t); ws.close(); reject(new Error(m.message)); }
    });
    ws.on('error', reject);
  });
}

(async () => {
  const store = await pgStore(DB);
  const owner = await signIn('tester@example.com'), outsider = await signIn('s3-outsider@made-up.example', 'made-up-pass-1');
  const work = fs.mkdtempSync('/tmp/s3up-');
  // made-up files: a 640 x 480 photo with GPS, a 2-second video
  const photo = path.join(work, 'DJI_20260701101500_0001_W.JPG'), video = path.join(work, 'clip.mp4');
  execFileSync('convert', ['-size', '640x480', 'gradient:steelblue-white', photo]);
  execFileSync(require('/functions/node_modules/dist-exiftool'), ['-overwrite_original', '-GPSLatitude=51.5', '-GPSLatitudeRef=N', '-GPSLongitude=0.12', '-GPSLongitudeRef=W', photo]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=10', '-pix_fmt', 'yuv420p', video]);
  const fp = 'e2e5' + 'a'.repeat(28);
  let setPath = '';
  try {
    await store.records.transaction(async tx => {
      tx.set('assets', ASSET, { name: 'S3 uploads (e2e)', domain: ORG });
      tx.set('projects', P, { name: 'S3 uploads (e2e)', assetId: ASSET, domain: ORG, deleted: false, people: { [owner.uid]: { role: 'owner', readonly: false } } });
      tx.set('domain-users', ORG, { usedStorage: 0 });
    });
    setPath = await store.addDataSet(P, { name: 'Flight (e2e)', kind: 'dataset', dataType: 'rgb' });

    console.log('Claiming');
    const files = [{ name: path.basename(photo), type: 'image/jpeg', size: fs.statSync(photo).size, fingerprint: fp },
                   { name: 'clip.mp4', type: 'video/mp4', size: fs.statSync(video).size, kind: 'video' }];
    const refused = await api(outsider.token, 'POST', `/inspections/${P}/uploads`, { dataSetPath: setPath, files });
    check(`someone who can't change the inspection is refused (${refused.status})`, refused.status === 403);
    const c = await api(owner.token, 'POST', `/inspections/${P}/uploads`, { dataSetPath: setPath, files });
    const [im, vi] = c.body.files || [];
    check(`claimed with signed upload links (${c.status}, ${im?.state}, ${vi?.state})`, c.status === 200 && c.body.signed && im?.uploadUrl && vi?.uploadUrl);
    check(`the photo is named after its fingerprint (${im?.id})`, im?.id === `${P}_${fp}`);

    console.log('Storing');
    for (const [f, local, type] of [[im, photo, 'image/jpeg'], [vi, video, 'video/mp4']]) {
      const put = await fetch(f.uploadUrl, { method: 'PUT', body: fs.readFileSync(local), headers: { 'content-type': type, origin: 'http://localhost:4200' } });
      check(`${path.basename(local)} stored with its link (${put.status})`, put.status === 200);
    }
    const s1 = await api(owner.token, 'POST', `/inspections/${P}/uploads/stored`, { ids: [im.id] });
    const s2 = await api(owner.token, 'POST', `/inspections/${P}/uploads/stored`, { ids: [vi.id], kind: 'videos' });
    check(`marked stored (${s1.body.files?.[im.id]}, ${s2.body.files?.[vi.id]})`, s1.body.files?.[im.id] === 'stored' && s2.body.files?.[vi.id] === 'stored');

    console.log('Prepared by the job');
    let img, vid;
    for (let k = 0; k < 60; k++) {
      img = await store.records.get('images', im.id); vid = await store.records.get('videos', vi.id);
      if (img?.upload?.state !== 'stored' && vid?.upload?.state !== 'stored') { break; }
      await sleep(1000);
    }
    check(`the photo prepared (${img?.upload?.state}${img?.upload?.error ? ': ' + img.upload.error : ''})`, img?.upload?.state === 'prepared');
    check(`its record keeps paths, not links (${img?.thumbFileUrl})`, img?.thumbFileUrl === `images/projects/${im.id}-thumbnail.jpg` && img?.fileUrl === im.path && img?.mediumFileUrl.endsWith('-medium.jpg'));
    check(`sizes (${JSON.stringify(img?.originalFileSize)}, medium ${JSON.stringify(img?.mediumFileSize)})`, img?.originalFileSize?.width === 640 && img?.originalFileSize?.height === 480 && img?.mediumFileSize?.width === 1280);
    check(`EXIF with GPS in decimal degrees (${img?.metaData?.GpsLatitude}, ${img?.metaData?.GpsLongitude})`, Math.abs(Number(img?.metaData?.GpsLatitude) - 51.5) < 1e-6 && Math.abs(Number(img?.metaData?.GpsLongitude) + 0.12) < 1e-6);
    check(`camera and capture from the file name (${img?.camera}, ${img?.capture})`, img?.camera === 'wide' && !!img?.capture);
    check(`the video prepared, with a poster frame (${vid?.upload?.state}, ${vid?.posterImage})`, vid?.upload?.state === 'prepared' && vid?.posterImage === `videos/projects/thumb_${vi.id}.jpg`);
    const use = (await store.records.get('domain-users', ORG))?.usedStorage;
    check(`the organisation's storage use counted (${use} GB)`, use > 0);

    console.log('Sent to the browser');
    const seen = await live(owner.token, 'images', im.id);
    check('the live record carries signed links, not paths', /^http:\/\/localhost:8333\/deepdive\/images\/projects\/.*X-Amz-Signature/.test(seen.thumbFileUrl || ''));
    const thumb = await fetch(seen.thumbFileUrl);
    const tb = Buffer.from(await thumb.arrayBuffer());
    check(`the thumbnail loads from its link (${thumb.status}, ${tb.length} bytes, JPEG ${tb[0] === 0xff && tb[1] === 0xd8})`, thumb.status === 200 && tb[0] === 0xff && tb[1] === 0xd8);
    const again = await live(owner.token, 'images', im.id);
    check('sent again, the same link (the browser cache keeps working)', again.thumbFileUrl === seen.thumbFileUrl);
    const poster = await fetch((await live(owner.token, 'videos', vi.id)).posterImage);
    check(`the poster frame loads (${poster.status})`, poster.status === 200);
    const peek = await live(outsider.token, 'images', im.id).then(() => 'sent', e => e.message);
    check(`someone outside the inspection gets no links (${peek})`, peek !== 'sent');

    console.log('The same photo again');
    const dup = await api(owner.token, 'POST', `/inspections/${P}/uploads`, { dataSetPath: setPath, files: [files[0]] });
    check(`not added again (${dup.body.files?.[0]?.state}, no link)`, dup.body.files?.[0]?.state === 'done' && !dup.body.files?.[0]?.uploadUrl);
  } finally {
    const { removeFolder, removeFile } = require('/functions/lib/api/files.js');
    for (const kind of ['images', 'videos']) {
      for (const d of await store.records.list(kind, { projectId: P })) {
        for (const f of ['fileUrl', 'rawFileUrl', 'mediumFileUrl', 'thumbFileUrl', 'posterImage']) { if (d[f]) { await removeFile(d[f]); } }
        if (d.upload?.path) { await removeFile(d.upload.path); }
        await store.records.remove(kind, d.id);
      }
    }
    void removeFolder;
    await store.records.remove('projects', P).catch(() => null);
    await store.records.remove('assets', ASSET).catch(() => null);
    await store.records.remove('domain-users', ORG).catch(() => null);
    fs.rmSync(work, { recursive: true, force: true });
  }
  await removePerson('s3-outsider@made-up.example');
  console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
  console.log('RESULT:', results.every(Boolean) ? 'PASS' : 'FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(async e => { console.error('FAIL', e); await removePerson('s3-outsider@made-up.example').catch(() => null); process.exit(1); });
