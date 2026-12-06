/**
 * MQTT inside the plant, through the gateway (docs/EDGE.md): for brokers the platform can't reach (the plant's own
 * network), Sparkplug B or plain JSON. The gateway only subscribes: it never publishes, so it never sends Sparkplug
 * commands (not even a Rebirth request). A gateway that starts after an edge node was born learns names sent by alias
 * at that node's next birth: until then those readings are counted as waiting.
 *
 *   settings  { url: "mqtt://broker.plant.local:1883" (mqtts://, ws://, wss://), format: "sparkplugb" | "json",
 *               groups: ["Plant1"] (Sparkplug; all when left out), topics: ["site/#"] (JSON), everyMetric?: false,
 *               clientId?, caFile?, insecure? }
 *   secrets   { username, password }
 *   address   Sparkplug: "<group>/<edge node>:<metric>" or "<group>/<edge node>/<device>:<metric>"
 *             JSON: the topic, or "<topic>/<field>" for a field of an object
 *
 * everyMetric: every metric (or JSON value) sent, those without a point named by their address, so the platform lists
 * them as source tags arriving unmapped. Births, data, deaths (NBIRTH, DBIRTH, NDATA, DDATA, NDEATH, DDEATH) followed;
 * each edge node's and device's state in the gateway's report. `every` is not used: readings come as published.
 */
const fs = require('fs');
const { decode, topicOf, valueOf } = require('../sparkplug');

function jsonReadings(topic, text) {
  const now = new Date().toISOString();
  let b; try { b = JSON.parse(text); } catch { return Number.isFinite(Number(text)) && text.trim() !== '' ? [[topic, now, Number(text)]] : []; }
  const t = o => o?.t ?? o?.ts ?? o?.timestamp ?? o?.time ?? now;
  const one = o => o?.v ?? o?.value ?? o?.val;
  const num = v => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  if (num(b) !== null) { return [[topic, now, num(b)]]; }
  if (Array.isArray(b)) { return b.map(x => Array.isArray(x) ? [topic, x[0], num(x[1])] : [topic, t(x), num(one(x))]).filter(r => r[2] !== null); }
  if (b && typeof b === 'object') {
    if (one(b) !== undefined) { const v = num(one(b)); return v === null ? [] : [[topic, t(b), v]]; }
    const f = b.values && typeof b.values === 'object' ? b.values : b;
    return Object.entries(f).filter(([k]) => !['t', 'ts', 'timestamp', 'time'].includes(k)).map(([k, v]) => [`${topic}/${k}`, t(b), num(v)]).filter(r => r[2] !== null);
  }
  return [];
}

module.exports = {
  kind: 'mqtt',
  start(connector, secrets, emit, report, log = () => null, ctx = {}) {
    const s = connector.settings || {};
    if (!s.url) { throw new Error('settings.url: the plant broker, e.g. mqtt://broker.plant.local:1883'); }
    const spb = (s.format || 'sparkplugb').toLowerCase().replace(/[^a-z]/g, '') === 'sparkplugb';
    const byAddress = new Map(connector.points.map(p => [p.address, p]));
    const aliases = new Map();                       // "<group>/<node>[/<device>]" → Map(alias → { name, datatype })
    const types = new Map();                         // the same → Map(name → datatype), from the births
    const nodes = new Map();                         // the same → { online, seq, at }
    const state = { messages: 0, readings: 0, waiting: 0, lastRead: null, error: null };
    const send = (address, t, v) => {
      const point = byAddress.get(address);
      if (point?.options?.as === 'state') {                  // an operating state (text or number): an event
        if (v !== null && v !== undefined && v !== '') { ctx.emitEvent?.({ source: point.source, t: new Date(t).toISOString(), code: String(v) }); state.readings++; }
        return;
      }
      if (v === null || v === undefined || typeof v === 'string') { return; }
      const value = typeof v === 'boolean' ? (v ? 1 : 0) : Number(v);
      if (!Number.isFinite(value)) { return; }
      const source = point?.source || (s.everyMetric ? address : null);
      if (!source) { return; }
      emit(source, typeof t === 'number' ? new Date(t).toISOString() : new Date(t).toISOString(), value);
      state.readings++;
    };
    const reportNow = () => {
      const offline = [...nodes.entries()].filter(([, n]) => !n.online).map(([k]) => k);
      report({ ok: !state.error && !offline.length, lastRead: state.lastRead,
               error: state.error || (offline.length ? `offline: ${offline.slice(0, 5).join(', ')}` : state.waiting ? `${state.waiting} readings waiting for a birth (names unknown)` : null),
               nodes: [...nodes.entries()].map(([k, n]) => ({ id: k, online: n.online })) });
    };
    const mqtt = require('mqtt');
    const client = mqtt.connect(s.url, { username: secrets.username, password: secrets.password, clientId: s.clientId || `deepdive-edge-${Math.random().toString(16).slice(2, 10)}`,
      clean: true, reconnectPeriod: 5000, connectTimeout: 15000, ca: s.caFile ? fs.readFileSync(s.caFile) : undefined, rejectUnauthorized: !s.insecure });
    client.on('connect', () => {
      state.error = null;
      const topics = spb ? (s.groups?.length ? s.groups : ['+']).map(g => `spBv1.0/${g}/#`) : (s.topics?.length ? s.topics : ['#']);
      client.subscribe(topics, { qos: 0 }, err => { if (err) { state.error = `subscribe: ${err.message}`; } });
      log(`${connector.id}: connected to ${new URL(s.url).host}, ${topics.join(', ')}`);
      reportNow();
    });
    client.on('error', e => { state.error = e.message; reportNow(); });
    client.on('close', () => { if (!state.error) { state.error = 'disconnected from the broker'; } reportNow(); });
    client.on('message', (topic, payload) => {
      state.messages++; state.lastRead = new Date().toISOString();
      try {
        if (!spb) { for (const [a, t, v] of jsonReadings(topic, payload.toString('utf8'))) { send(a, t, v); } return; }
        const tp = topicOf(topic);
        if (!tp || tp.type === 'STATE' || tp.type.endsWith('CMD')) { return; }
        const key = `${tp.group}/${tp.node}${tp.device ? '/' + tp.device : ''}`;
        if (tp.type === 'NDEATH' || tp.type === 'DDEATH') {
          for (const [k, n] of nodes) { if (k === key || (tp.type === 'NDEATH' && k.startsWith(key + '/'))) { n.online = false; } }
          nodes.set(key, { ...(nodes.get(key) || {}), online: false, at: state.lastRead });
          log(`${connector.id}: ${key} went offline (${tp.type})`);
          return;
        }
        const p = decode(payload);
        if (tp.type === 'NBIRTH' || tp.type === 'DBIRTH') {
          const map = new Map(), named = new Map();
          for (const m of p.metrics) {
            if (m.name && m.alias !== null) { map.set(m.alias, { name: m.name, datatype: m.datatype }); }
            if (m.name) { named.set(m.name, m.datatype); }
          }
          aliases.set(key, map); types.set(key, named);
          log(`${connector.id}: ${tp.type} ${key}, ${p.metrics.length} metrics`);
          nodes.set(key, { online: true, at: state.lastRead });
          state.waiting = 0;
        }
        if (!['NBIRTH', 'DBIRTH', 'NDATA', 'DDATA'].includes(tp.type)) { return; }
        if (!nodes.has(key)) { nodes.set(key, { online: true, at: state.lastRead }); }
        for (const m of p.metrics) {
          const born = m.alias !== null ? aliases.get(key)?.get(m.alias) : null;
          const name = m.name || born?.name;
          if (!name) { state.waiting++; continue; }
          if (name.startsWith('Node Control/') || name === 'bdSeq') { continue; }
          const datatype = m.datatype ?? born?.datatype ?? types.get(key)?.get(name) ?? null;
          send(`${key}:${name}`, m.timestamp || p.timestamp || Date.now(), m.datatype === null ? valueOf(m.raw, datatype) : m.value);
        }
      } catch (e) { state.error = `${topic}: ${e.message}`; }
    });
    const timer = setInterval(reportNow, 5000);
    return () => { clearInterval(timer); try { client.end(true); } catch { /* closed */ } };
  },
};
