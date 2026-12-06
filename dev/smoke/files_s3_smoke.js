/*
 * The S3 file backend (functions/src/api/files.ts, links.ts) against the local SeaweedFS store: write, read, copy,
 * signed read and upload links as a browser uses them (CORS), a tampered link refused, older Firebase links read as
 * paths, a folder removed. Needs the S3 store (docker compose up -d files files-bucket)
 * and the functions compiled:
 *
 *   docker run --rm --network host -v "$PWD/functions:/functions:ro" -v "$PWD/dev/smoke:/smoke:ro" -e FILES_BACKEND=s3 \
 *     -e S3_ENDPOINT=http://localhost:8333 -e S3_BUCKET=deepdive -e S3_ACCESS_KEY=deepdive-local \
 *     -e S3_SECRET_KEY=local-dev-password-s3 node:22-bookworm-slim node /smoke/files_s3_smoke.js
 */
const f = require('/functions/lib/api/files.js');
const { linkFor } = require('/functions/lib/api/links.js');
(async () => {
  const ok = (what, v) => console.log(v ? 'PASS' : 'FAIL', what);
  await f.writeFile('e2e-files/a.json', '{"x":1}');
  ok('read back', (await f.readFile('e2e-files/a.json')).toString() === '{"x":1}');
  ok('exists', await f.fileExists('e2e-files/a.json'));
  ok('missing is not there', !(await f.fileExists('e2e-files/none.json')));
  await f.copyFile('e2e-files/a.json', 'e2e-files/b.json');
  ok('copied', (await f.readFile('e2e-files/b.json')).toString() === '{"x":1}');
  const link = await f.readLink('e2e-files/a.json', 600);
  const r = await fetch(link, { headers: { Origin: 'http://localhost:4200' } });
  ok(`signed read link works (${r.status}, CORS ${r.headers.get('access-control-allow-origin')})`, r.status === 200 && (await r.text()) === '{"x":1}' && !!r.headers.get('access-control-allow-origin'));
  const bad = await fetch(link.replace(/X-Amz-Signature=[0-9a-f]{4}/, 'X-Amz-Signature=0000'));
  ok(`a tampered link is refused (${bad.status})`, bad.status === 403);
  const pre = await fetch(link, { method: 'OPTIONS', headers: { Origin: 'http://localhost:4200', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' } });
  ok(`CORS preflight answered (${pre.status})`, pre.status < 300);
  const put = await f.writeLink('e2e-files/up.jpg', 'image/jpeg', 600);
  const u = await fetch(put, { method: 'PUT', body: Buffer.from('jpegbytes'), headers: { 'content-type': 'image/jpeg', Origin: 'http://localhost:4200' } });
  ok(`signed upload link stores the file (${u.status})`, u.status === 200 && (await f.readFile('e2e-files/up.jpg')).toString() === 'jpegbytes');
  const l1 = await linkFor('e2e-files/a.json'), l2 = await linkFor('e2e-files/a.json');
  ok('the same file gets the same link within a window', l1 === l2 && l1.includes('X-Amz-Signature'));
  ok('an older Firebase link is read as its path', (await linkFor('http://localhost:9199/v0/b/x/o/e2e-files%2Fa.json?alt=media&token=t')).includes('/deepdive/e2e-files/a.json'));
  await f.removeFolder('e2e-files/');
  ok('folder removed', !(await f.fileExists('e2e-files/a.json')) && !(await f.fileExists('e2e-files/up.jpg')));
})().catch(e => { console.error('FAIL', e); process.exit(1); });
