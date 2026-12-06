/**
 * Canary Historian through its Views Web API (v2) (docs/EDGE.md). Read-only.
 *
 *   settings  { url: "https://canary.plant.local:55236", caFile?, insecure?, backfillHours?, maxCatchUpHours?, keepBadQuality? }
 *   secrets   { apiToken } (an API token set up in Canary), or { username, password } (a user token asked for first)
 *   address   the tag's full path, e.g. "Plant.Site1.WTG01.Gearbox.Vibration"
 *
 * Raw data for a group's tags in one call (getTagData, following its continuation); qualities other than Good (192)
 * left out unless keepBadQuality. Built from Canary's published API description; checked against a made-up server
 * answering in that shape, not yet against a live Canary.
 */
const { request } = require('../http');
const { historian, numberOf } = require('./historian');

module.exports = historian('canary', async (connector, secrets) => {
  const s = connector.settings || {};
  if (!s.url) { throw new Error('settings.url: the Canary Views Web API address, e.g. https://canary.plant.local:55236'); }
  const base = s.url.replace(/\/$/, '');
  const opts = { caFile: s.caFile, insecure: !!s.insecure };
  const post = (p, body) => request(`${base}/api/v2/${p}`, { ...opts, method: 'POST', body });
  let auth;
  if (secrets.apiToken) { auth = { apiToken: secrets.apiToken }; }
  else if (secrets.username) {
    const t = await post('getUserToken', { username: secrets.username, password: secrets.password, application: 'deepdive-edge' });
    if (!t?.userToken) { throw Object.assign(new Error(`Canary refused the sign-in${t?.errors?.length ? ': ' + t.errors.join('; ') : ''}`), { status: 401 }); }
    auth = { userToken: t.userToken };
  } else { throw new Error('secrets: apiToken, or username and password'); }
  const good = q => q === undefined || q === null || q === 192 || q === 'Good';
  return {
    async read(points, from, to, errors) {
      const byTag = new Map(points.map(p => [p.address, p]));
      const out = new Map(points.map(p => [p.source, []]));
      let continuation = null, n = 0;
      do {
        const r = await post('getTagData', { ...auth, tags: [...byTag.keys()], startTime: from, endTime: to, includeQuality: true, maxSize: 10000, continuation });
        if (r?.statusCode && r.statusCode !== 'Good') { throw Object.assign(new Error(`Canary: ${r.statusCode}${r.errors?.length ? ' ' + r.errors.join('; ') : ''}`), { status: r.statusCode === 'BadUserToken' ? 401 : undefined }); }
        for (const [tag, rows] of Object.entries(r?.data || {})) {
          const p = byTag.get(tag);
          if (!p) { continue; }
          errors.delete(p.source);
          for (const x of rows || []) {
            if (!good(x.q) && !s.keepBadQuality) { continue; }
            const v = numberOf(x.v);
            if (v !== null) { out.get(p.source).push([new Date(x.t).toISOString(), v]); }
          }
        }
        for (const e of r?.errors || []) { const p = [...byTag.values()].find(x => String(e).includes(x.address)); if (p) { errors.set(p.source, String(e)); } }
        continuation = r?.continuation || null;
      } while (continuation && ++n < 100);
      return out;
    },
  };
});
