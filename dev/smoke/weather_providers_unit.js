/*
 * Organisations' own weather providers (functions/src/commercial/weather-providers.ts, the commercial module; step E2b): each connector against a
 * made-up answer in its provider's documented format (no accounts needed), the units turned into ours, the key sent the
 * way the provider wants it, and private addresses refused.
 *
 *   docker run --rm -v "$PWD/functions:/w" -v "$PWD/dev/smoke:/smoke:ro" -w /w -e SECRETS_KEY=unit-test node:22 node /smoke/weather_providers_unit.js
 */
const path = require('path');
const lib = p => require(path.join('/w/lib', p));
const results = [];
const check = (what, ok) => { results.push(!!ok); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`); };

(async () => {
  const { seal } = lib('secret-box');
  const { fetchProvider, at, checkMapping, publicAddress } = lib('commercial/weather-providers');
  const seen = [];
  const answer = (url, init) => {
    seen.push({ url, headers: init?.headers || {} });
    const u = new URL(url);
    if (u.hostname === 'api.meteomatics.com') {
      const params = decodeURIComponent(u.pathname.split('/')[2]).split(',');
      return { data: params.map(p => ({ parameter: p, coordinates: [{ lat: 55.5, lon: 7.5, dates: [0, 1, 2].map(h => ({ date: `2026-11-26T0${h}:00:00Z`, value: p === 't_2m:C' ? 4 + h : p === 'wind_gusts_10m_1h:ms' ? 20 : p === 'uv:idx' ? -999 : 1 })) }] })) };
    }
    if (u.hostname === 'weather.visualcrossing.com') {
      const t0 = Date.UTC(2026, 10, 26) / 1000;
      return { days: [{ datetime: '2026-11-26', hours: [0, 1].map(h => ({ datetimeEpoch: t0 + h * 3600, temp: 3 + h, windgust: 72, windspeed: 36, snowdepth: 12, humidity: 90 })) }] };
    }
    if (u.hostname === 'example.org') { return { result: { hours: [{ at: '2026-11-26 00:00', w: { g: 50 }, t: 2 }, { at: '2026-11-26 01:00', w: { g: 60 }, t: 3 }] } }; }
    if (u.hostname === 'example.net') { return { h: { time: [1795651200, 1795654800], tc: [1.5, 2.5], rain: [0, 4] } }; }
    return null;
  };
  global.fetch = async (url, init) => {
    const body = answer(String(url), init);
    return { ok: !!body, status: body ? 200 : 404, text: async () => JSON.stringify(body || { message: 'no' }) };
  };
  // providers call through axios with the checked lookup (net-guard.ts, since the security review's phase 3)
  const axios = require('/w/node_modules/axios');
  const get = async (url, cfg) => {
    const body = answer(String(url), cfg);
    const text = JSON.stringify(body || { message: 'no' });
    return { status: body ? 200 : 404, data: cfg?.responseType === 'text' ? text : JSON.parse(text) };
  };
  axios.get = get; if (axios.default) { axios.default.get = get; }
  process.env.PROVIDERS_ALLOW_PRIVATE = '';
  const key = { sealed: await seal('s3cret-key'), hint: '…-key' };

  console.log('Paths');
  check('a.b and lists in lists', at({ a: { b: 3 } }, 'a.b') === 3 && JSON.stringify(at({ d: [{ h: [1, 2] }, { h: [3] }] }, 'd[].h[]')) === '[1,2,3]');

  console.log('Meteomatics');
  let h = await fetchProvider({ connector: 'meteomatics', label: 'M', attribution: '', user: 'acme', key, historyDays: 0, enabled: true }, 55.5, 7.5, '2026-11-26', '2026-11-26');
  const mm = seen.filter(s => s.url.includes('meteomatics'));
  check(`parameters in batches of 10 (${mm.length} requests), basic auth`, mm.length === 2 && mm.every(s => s.headers.authorization === 'Basic ' + Buffer.from('acme:s3cret-key').toString('base64')));
  check(`hourly values in our names (temp ${h.values.temp}, gust ${h.values.gust?.[0]} m/s), times ${h.time[0]}`, JSON.stringify(h.values.temp) === '[4,5,6]' && h.values.gust[0] === 20 && h.time[0] === '2026-11-26T00:00');
  check(`its "no value" (-999) left empty (uv ${h.values.uv})`, !h.values.uv);

  console.log('Visual Crossing');
  h = await fetchProvider({ connector: 'visual-crossing', label: 'VC', attribution: '', key, historyDays: 0, enabled: true }, 55.5, 7.5, '2026-11-26', '2026-11-26');
  const vc = seen.find(s => s.url.includes('visualcrossing'));
  check(`metric, hours, key in the address (${vc && new URL(vc.url).searchParams.get('unitGroup')})`, vc && new URL(vc.url).searchParams.get('key') === 's3cret-key' && new URL(vc.url).searchParams.get('include') === 'hours');
  check(`km/h → m/s (gust ${h.values.gust?.[0]}, wind ${h.values.wind?.[0]}), cm → m (snow depth ${h.values.snowDepth?.[0]}), epoch times (${h.time})`,
        h.values.gust[0] === 20 && h.values.wind[0] === 10 && h.values.snowDepth[0] === 0.12 && h.time.join() === '2026-11-26T00:00,2026-11-26T01:00');

  console.log('Another provider');
  const rowsMap = checkMapping({ url: 'https://example.org/v2?lat={lat}&lon={lon}&from={start}&to={end}', auth: 'header', keyName: 'X-Token', shape: 'rows', list: 'result.hours', time: 'at',
                                 fields: { gust: { path: 'w.g', factor: 0.27778 }, temp: { path: 't' }, nonsense: { path: 'x' } } });
  check(`a mapping checked (unknown measurements dropped: ${Object.keys(rowsMap.fields)})`, Object.keys(rowsMap.fields).join() === 'gust,temp');
  h = await fetchProvider({ connector: 'custom', label: 'R', attribution: '', key, custom: rowsMap, historyDays: 0, enabled: true }, 55.5, 7.5, '2026-11-26', '2026-11-26');
  const rq = seen.find(s => s.url.includes('example.org/v2'));
  check(`rows: the key in its header, the place and days in the address (${rq && rq.url})`, rq.headers['X-Token'] === 's3cret-key' && rq.url.includes('lat=55.5') && rq.url.includes('to=2026-11-26'));
  check(`rows: values with factors (gust ${h.values.gust}), times without a zone read as UTC (${h.time})`, h.values.gust[0] === 13.889 && h.time[1] === '2026-11-26T01:00' && h.values.temp[1] === 3);
  const colsMap = checkMapping({ url: 'https://example.net/{lat},{lon}?k={key}', auth: 'none', shape: 'columns', time: 'h.time', fields: { temp: { path: 'h.tc' }, precip: { path: 'h.rain' } } });
  h = await fetchProvider({ connector: 'custom', label: 'C', attribution: '', key, custom: colsMap, historyDays: 0, enabled: true }, 55.5, 7.5, '2026-11-26', '2026-11-26');
  check(`columns: values at the times' positions (temp ${h.values.temp}, rain ${h.values.precip}; ${h.time})`, h.values.temp.join() === '1.5,2.5' && h.values.precip.join() === '0,4' && h.time[0].endsWith('T00:00'));
  let refused = null;
  try { checkMapping({ url: 'https://example.org/no-place', shape: 'rows', time: 't', fields: { temp: { path: 't' } } }); } catch (e) { refused = e.message; }
  check(`an address without {lat} and {lon} refused (${refused})`, !!refused);

  console.log('Addresses');
  const bad = [];
  for (const u of ['http://example.org/x', 'https://127.0.0.1/x', 'https://10.1.2.3/x', 'https://169.254.169.254/latest', 'https://192.168.1.4/', 'https://[::1]/']) {
    try { await publicAddress(u); } catch (e) { bad.push(u); }
  }
  check(`plain http and private or local addresses refused (${bad.length} of 6)`, bad.length === 6);
  let fine = true;
  try { await publicAddress('https://1.1.1.1/x'); } catch { fine = false; }
  check('a public address allowed', fine);

  console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
  console.log('RESULT:', results.every(Boolean) ? 'PASS' : 'FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
