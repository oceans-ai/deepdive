/**
 * What every historian connector shares: points grouped by how often they are read; each group read from where each
 * point got to (cursors.js; the first time, settings.backfillHours back, 1 by default; after an outage at most
 * settings.maxCatchUpHours, 168 by default) up to now, going back settings.overlapSeconds (30) before the cursor for
 * readings a historian stores late (stamped a little in the past): those not sent yet are sent; bad quality left out
 * unless settings.keepBadQuality. A kind gives open(connector, secrets, log) → { read(points, from, to) → Map(source →
 * [[iso, value]]), events?(points, from, to, errors) → Map(source → [{ t, code, … }]), close? }, reading many points at
 * once where its API can. A point's options.as: "state" (its values are operating states: an event each, not a
 * reading) or "alarms" (an alarm log, read by the kind's events()).
 */
const { Cursors } = require('../cursors');

/** A historian's value as a number: numbers, booleans, digital states ({ Name, Value }), numeric text; else null. */
function numberOf(v) {
  if (typeof v === 'number') { return Number.isFinite(v) ? v : null; }
  if (typeof v === 'boolean') { return v ? 1 : 0; }
  if (v && typeof v === 'object' && 'Value' in v) { return numberOf(v.Value); }
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) { return Number(v); }
  return null;
}

function historian(kind, open) {
  return {
    kind,
    start(connector, secrets, emit, report, log = () => null, ctx = {}) {
      const s = connector.settings || {};
      const cursors = new Cursors(ctx.dataDir || process.env.DATA_DIR || '/data', connector.id);
      const backfill = (Number(s.backfillHours) || 1) * 3600e3, maxCatchUp = (Number(s.maxCatchUpHours) || 168) * 3600e3;
      const overlap = (s.overlapSeconds === undefined ? 30 : Math.max(0, Number(s.overlapSeconds) || 0)) * 1000;
      const sentNear = new Map();                     // source → moments sent within the overlap (not sent twice)
      let client = null, stopped = false;
      const groups = new Map();
      for (const p of connector.points) { (groups.get(p.every) || groups.set(p.every, []).get(p.every)).push(p); }
      const pointErrors = new Map();
      const readGroup = async points => {
        if (stopped) { return; }
        try {
          client = client || await open(connector, secrets, log);
          const now = Date.now();
          const fromOf = p => { const c = cursors.get(p.source); const t = c ? Date.parse(c) : now - backfill; return Math.max(t, now - maxCatchUp); };
          const from = Math.min(...points.map(fromOf)) - overlap;
          const values = points.filter(p => p.options?.as !== 'alarms'), logs = points.filter(p => p.options?.as === 'alarms');
          const got = values.length ? await client.read(values, new Date(from).toISOString(), new Date(now).toISOString(), pointErrors) : new Map();
          let n = 0;
          for (const p of values) {
            const after = fromOf(p), seen = sentNear.get(p.source) || new Set();
            const rows = (got.get(p.source) || []).filter(([t]) => Date.parse(t) > after || (Date.parse(t) > after - overlap && cursors.get(p.source) && !seen.has(Date.parse(t))))
              .sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]));
            for (const [t, v] of rows) {
              if (v && typeof v === 'object' && 'state' in v) { if (ctx.emitEvent) { ctx.emitEvent({ source: p.source, t, code: String(v.state) }); } }
              else { emit(p.source, t, v); }
              n++;
            }
            if (rows.length) {
              const last = Math.max(after, ...rows.map(([t]) => Date.parse(t)));
              cursors.set(p.source, new Date(last).toISOString());
              rows.forEach(([t]) => seen.add(Date.parse(t)));
              for (const t of seen) { if (t <= last - overlap) { seen.delete(t); } }
              sentNear.set(p.source, seen);
            }
          }
          if (logs.length) {
            if (!client.events) { logs.forEach(p => pointErrors.set(p.source, `${kind} has no alarm log here`)); }
            else {
              const evs = await client.events(logs, new Date(Math.min(...logs.map(fromOf))).toISOString(), new Date(now).toISOString(), pointErrors);
              for (const p of logs) {
                const list = (evs.get(p.source) || []).filter(e => e.reread || Date.parse(e.t) > fromOf(p)).sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
                for (const { reread, ...e } of list) { if (ctx.emitEvent) { ctx.emitEvent({ source: p.source, ...e }); } n++; }
                const last = list.filter(e => !e.reread).pop();
                if (last) { cursors.set(p.source, last.t); }
              }
            }
          }
          cursors.save();
          const errs = [...pointErrors.entries()].map(([src, e]) => `${src}: ${e}`);
          report({ ok: errs.length === 0, lastRead: new Date(now).toISOString(), error: errs.length ? errs.slice(0, 3).join('; ') + (errs.length > 3 ? ` (+${errs.length - 3})` : '') : null });
          if (n) { log(`${connector.id}: ${n} readings`); }
        } catch (e) {
          report({ ok: false, error: e.message });
          log(`${connector.id}: ${e.message}`);
          // opened again on the next read: a new sign-in, a new database connection
          try { client?.close?.(); } catch { /* closed */ }
          client = null;
        }
      };
      const timers = [...groups.entries()].map(([every, points]) => {
        let busy = false;
        const tick = async () => { if (busy) { return; } busy = true; try { await readGroup(points); } finally { busy = false; } };
        tick();
        return setInterval(tick, every * 1000);
      });
      return () => { stopped = true; timers.forEach(clearInterval); try { client?.close?.(); } catch { /* closed */ } };
    },
  };
}
module.exports = { historian, numberOf };
