/**
 * AVEVA PI through PI Web API (docs/EDGE.md). Read-only: GETs only.
 *
 *   settings  { url: "https://pi.plant.local/piwebapi", caFile?, insecure?, backfillHours?, maxCatchUpHours?, keepBadQuality? }
 *   secrets   { username, password }   (Basic; Kerberos-only servers need a Basic-enabled endpoint for the gateway)
 *   address   a PI point's path  \\PISERVER\WTG01.GBX.VIB_RMS   (options.as "state": a digital tag's states as operating states)
 *             an AF attribute's  \\AFSERVER\Database\Site\WTG01|Gearbox|Vibration
 *             or a WebId         webid:F1DP…
 *
 * Each address is looked up once (points?path= or attributes?path=) for its WebId; a group's points are read in one
 * call (streamsets/recorded, every WebId, from the earliest cursor), each kept from its own cursor. Values: numbers,
 * digital states (their number), booleans; readings PI marks not Good left out unless keepBadQuality.
 *
 * Alarm logs (options.as "alarms"): PI Event Frames. The address is an AF database (\\AFSERVER\Database), and
 * options.element an element name filter (WTG01*): each event frame is an alarm (its template, else its name, as
 * the code; its severity), raised at its start and cleared at its end; frames still open are read again until
 * they close.
 */
const { request } = require('../http');
const { historian, numberOf } = require('./historian');

module.exports = historian('pi-web-api', async (connector, secrets) => {
  const s = connector.settings || {};
  if (!s.url) { throw new Error('settings.url: the PI Web API address, e.g. https://pi.plant.local/piwebapi'); }
  const base = s.url.replace(/\/$/, '');
  const opts = { auth: secrets.username ? { username: secrets.username, password: secrets.password } : undefined, caFile: s.caFile, insecure: !!s.insecure };
  const get = p => request(`${base}${p}`, opts);
  const webIds = new Map();
  const webIdOf = async address => {
    if (webIds.has(address)) { return webIds.get(address); }
    let id;
    if (/^webid:/i.test(address)) { id = address.slice(6); }
    else {
      const kind = address.includes('|') ? 'attributes' : 'points';
      id = (await get(`/${kind}?path=${encodeURIComponent(address)}&selectedFields=WebId`)).WebId;
    }
    if (!id) { throw new Error('not found'); }
    webIds.set(address, id);
    return id;
  };
  const dbIds = new Map(), openSince = new Map();
  const webIdOfDb = async path => {
    if (!dbIds.has(path)) { dbIds.set(path, (await get(`/assetdatabases?path=${encodeURIComponent(path)}&selectedFields=WebId`)).WebId); }
    return dbIds.get(path);
  };
  return {
    async read(points, from, to, errors) {
      const ids = new Map();
      for (const p of points) {
        try { ids.set(await webIdOf(p.address), p); errors.delete(p.source); }
        catch (e) { errors.set(p.source, `${p.address}: ${e.status === 404 ? 'not found' : e.message}`); }
      }
      const out = new Map();
      if (!ids.size) { return out; }
      const q = [...ids.keys()].map(id => `webId=${encodeURIComponent(id)}`).join('&');
      let r = await get(`/streamsets/recorded?${q}&startTime=${encodeURIComponent(from)}&endTime=${encodeURIComponent(to)}&maxCount=100000`
                        + '&selectedFields=Items.WebId;Items.Items.Timestamp;Items.Items.Value;Items.Items.Good');
      for (const item of r.Items || []) {
        const p = ids.get(item.WebId);
        if (!p) { continue; }
        const rows = [];
        for (const x of item.Items || []) {
          if (x.Good === false && !s.keepBadQuality) { continue; }
          if (p.options?.as === 'state') {
            const st = x.Value && typeof x.Value === 'object' ? (x.Value.Name ?? x.Value.Value) : x.Value;
            if (st !== null && st !== undefined && st !== '') { rows.push([new Date(x.Timestamp).toISOString(), { state: String(st) }]); }
            continue;
          }
          const v = numberOf(x.Value);
          if (v !== null) { rows.push([new Date(x.Timestamp).toISOString(), v]); }
        }
        out.set(p.source, rows);
      }
      return out;
    },
    async events(points, from, to, errors) {
      const out = new Map();
      for (const p of points) {
        try {
          const db = await webIdOfDb(p.address);
          const since = openSince.get(p.source) && openSince.get(p.source) < from ? openSince.get(p.source) : from;
          const q = `startTime=${encodeURIComponent(since)}&endTime=${encodeURIComponent(to)}&searchMode=Overlapped&searchFullHierarchy=true&maxCount=10000`
            + (p.options?.element ? `&referencedElementNameFilter=${encodeURIComponent(p.options.element)}` : '')
            + '&selectedFields=Items.WebId;Items.Name;Items.TemplateName;Items.StartTime;Items.EndTime;Items.Severity;Items.Description';
          const r = await get(`/assetdatabases/${encodeURIComponent(db)}/eventframes?${q}`);
          const list = [];
          let oldestOpen = null;
          for (const f of r.Items || []) {
            const end = f.EndTime && !String(f.EndTime).startsWith('9999') ? new Date(f.EndTime).toISOString() : null;
            const t = new Date(f.StartTime).toISOString();
            if (!end && (!oldestOpen || t < oldestOpen)) { oldestOpen = t; }
            const sev = String(f.Severity || '').toLowerCase();
            list.push({ t, code: f.TemplateName || f.Name, text: f.Description || f.Name, severity: sev === 'critical' ? 'critical' : sev === 'major' || sev === 'minor' ? 'fault' : sev === 'warning' ? 'warning' : sev ? 'info' : undefined,
                        id: f.WebId, ...(end ? { end } : {}), reread: Date.parse(t) <= Date.parse(from) });
          }
          if (oldestOpen) { openSince.set(p.source, oldestOpen); } else { openSince.delete(p.source); }
          out.set(p.source, list);
          errors.delete(p.source);
        } catch (e) { errors.set(p.source, `${p.address}: ${e.status === 404 ? 'not found' : e.message}`); }
      }
      return out;
    },
  };
});
