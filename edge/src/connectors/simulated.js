/**
 * Made-up readings, for trying a gateway out and for the checks: each point's address says what it gives:
 *   sine[:amplitude[:periodSeconds[:offset]]]   a sine wave       counter   1, 2, 3 …      constant:<v>   always v
 *   random[:min:max]                           a random value
 *   state:<A,B,C>:<seconds>     an operating state, the next of the list every so many seconds (an event)
 *   alarms:<A,B>:<seconds>      an alarm raised every so many seconds, cleared half way (events with an id)
 * Read-only like every connector: it only reads (here, makes up) values.
 */
function valueOf(address, n, t) {
  const [kind, a, b, c] = String(address || 'sine').split(':');
  if (kind === 'counter') { return n; }
  if (kind === 'constant') { return Number(a) || 0; }
  if (kind === 'random') { const lo = Number(a) || 0, hi = Number(b) || 1; return Math.round((lo + Math.random() * (hi - lo)) * 1000) / 1000; }
  const amp = Number(a) || 1, period = Number(b) || 600, off = Number(c) || 0;
  return Math.round((off + amp * Math.sin((2 * Math.PI * t) / (period * 1000))) * 1000) / 1000;
}

module.exports = {
  kind: 'simulated',
  /** Started: each point read on its own interval; emit(source, isoTime, value). Returns stop(). */
  start(connector, _secrets, emit, report, _log, ctx = {}) {
    const timers = connector.points.map(p => {
      let n = 0;
      const [kind, list, secs] = String(p.address || '').split(':');
      if ((kind === 'state' || kind === 'alarms') && ctx.emitEvent) {
        const codes = String(list || 'Running,Stopped').split(','), period = (Number(secs) || 60) * 1000;
        const tick = () => {
          const t = Date.now(), i = n++ % codes.length, iso = new Date(t).toISOString();
          if (kind === 'state') { ctx.emitEvent({ source: p.source, t: iso, code: codes[i] }); }
          else {
            const id = `sim-${p.source}-${t}`;
            ctx.emitEvent({ source: p.source, t: iso, code: codes[i], id, severity: 'fault' });
            setTimeout(() => ctx.emitEvent({ source: p.source, t: new Date().toISOString(), id, cleared: true }), period / 2);
          }
          report({ ok: true, lastRead: iso });
        };
        tick();
        return setInterval(tick, period);
      }
      const read = () => { const t = Date.now(); n++; emit(p.source, new Date(t).toISOString(), valueOf(p.address, n, t)); report({ ok: true, lastRead: new Date(t).toISOString() }); };
      return setInterval(read, p.every * 1000);
    });
    return () => timers.forEach(clearInterval);
  },
};
