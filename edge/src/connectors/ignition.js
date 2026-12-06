/**
 * Inductive Automation Ignition, read from its Tag Historian's database (docs/EDGE.md): the tables every Ignition
 * historian writes (sqlth_te: tags; sqlth_partitions: monthly tables sqlt_data_<driver>_<yyyy>_<mm>), with a database
 * account that may only read them. Read-only: SELECTs only.
 *
 *   settings  { database: "postgres" | "mssql" | "mysql", host, port?, name (the database), user, ssl?, backfillHours?,
 *               maxCatchUpHours?, keepBadQuality? }
 *   secrets   { password }
 *   address   the tag's path as Ignition keeps it, e.g. "wtg01/gearbox/vibration" (any case; with or without its
 *             provider in [brackets])
 *
 * Values from floatvalue, else intvalue; dataintegrity other than 192 (Good) left out unless keepBadQuality.
 *
 * Alarm logs (options.as "alarms"): its Alarm Journal (settings.alarmTable, alarm_events by default, in the same
 * database or settings.journal { database, host, port, name, user }). The address is a source prefix
 * ("prov:default:/tag:wtg01/"): each active event an alarm raised (its display path, else its source, as the code;
 * its priority as severity), each clear event clears it (by the event's id); acknowledgements left out.
 * Checked against a made-up historian database on Postgres; SQL Server and MySQL use the same queries through their
 * drivers, not yet checked against a live Ignition.
 */
const { historian } = require('./historian');

/** A connection to the historian's database; a dropped one (a restart, a network blip) marks it broken, not the gateway down. */
async function connect(s, password, log) {
  const kind = s.database || 'postgres';
  const state = { broken: null };
  const lost = e => { state.broken = e?.message || String(e); log(`ignition: the historian database connection dropped (${state.broken}); connecting again`); };
  if (kind === 'postgres') {
    const { Client } = require('pg');
    const c = new Client({ host: s.host, port: Number(s.port) || 5432, database: s.name, user: s.user, password, ssl: s.ssl ? { rejectUnauthorized: s.ssl !== 'no-verify' } : undefined });
    c.on('error', lost);
    await c.connect();
    return { state, q: async (sql, args) => (await c.query(sql.replace(/\?/g, (() => { let i = 0; return () => `$${++i}`; })()), args)).rows, close: () => c.end() };
  }
  if (kind === 'mysql') {
    const mysql = require('mysql2/promise');
    const c = await mysql.createConnection({ host: s.host, port: Number(s.port) || 3306, database: s.name, user: s.user, password, ssl: s.ssl ? {} : undefined });
    c.on('error', lost);
    return { state, q: async (sql, args) => (await c.query(sql, args))[0], close: () => c.end() };
  }
  if (kind === 'mssql') {
    const sql = require('mssql');
    const pool = await sql.connect({ server: s.host, port: Number(s.port) || 1433, database: s.name, user: s.user, password, options: { encrypt: !!s.ssl, trustServerCertificate: s.ssl === 'no-verify' } });
    pool.on('error', lost);
    return {
      state,
      q: async (text, args) => { const r = pool.request(); let i = 0; const t = text.replace(/\?/g, () => { r.input(`p${i}`, args[i]); return `@p${i++}`; }); return (await r.query(t)).recordset; },
      close: () => pool.close(),
    };
  }
  throw new Error(`settings.database: postgres, mssql or mysql, not ${kind}`);
}
const pathKey = p => String(p || '').replace(/^\[[^\]]*\]/, '').trim().toLowerCase();

module.exports = historian('ignition', async (connector, secrets, log) => {
  const s = connector.settings || {};
  if (!s.host || !s.name || !s.user) { throw new Error('settings: database (postgres, mssql, mysql), host, name and user of the historian database'); }
  const db = await connect(s, secrets.password, log);
  return {
    async read(points, from, to, errors) {
      if (db.state.broken) { throw new Error(`the historian database connection dropped: ${db.state.broken}`); }
      const fromMs = Date.parse(from), toMs = Date.parse(to);
      const tags = await db.q('select id, tagpath from sqlth_te', []);
      const ids = new Map();                                  // tag id → point (retired ids too: the same tag's history)
      for (const p of points) {
        const mine = tags.filter(t => pathKey(t.tagpath) === pathKey(p.address));
        if (!mine.length) { errors.set(p.source, `${p.address}: no such tag in the historian`); continue; }
        errors.delete(p.source);
        mine.forEach(t => ids.set(Number(t.id), p));
      }
      const out = new Map(points.map(p => [p.source, []]));
      if (!ids.size) { return out; }
      const parts = (await db.q('select pname from sqlth_partitions where end_time >= ? and start_time <= ?', [fromMs, toMs])).map(r => r.pname).filter(n => /^[A-Za-z0-9_]+$/.test(n));
      const list = [...ids.keys()];
      const marks = list.map(() => '?').join(',');
      for (const table of parts) {
        const rows = await db.q(`select tagid, floatvalue, intvalue, dataintegrity, t_stamp from ${table} where tagid in (${marks}) and t_stamp > ? and t_stamp <= ? order by t_stamp`,
                                [...list, fromMs, toMs]);
        for (const r of rows) {
          if (Number(r.dataintegrity) !== 192 && !s.keepBadQuality) { continue; }
          const v = r.floatvalue !== null && r.floatvalue !== undefined ? Number(r.floatvalue) : r.intvalue !== null && r.intvalue !== undefined ? Number(r.intvalue) : null;
          if (v === null || !Number.isFinite(v)) { continue; }
          out.get(ids.get(Number(r.tagid)).source).push([new Date(Number(r.t_stamp)).toISOString(), v]);
        }
      }
      return out;
    },
    async events(points, from, to, errors) {
      const table = String(s.alarmTable || 'alarm_events');
      if (!/^[A-Za-z0-9_.]+$/.test(table)) { throw new Error('settings.alarmTable: a table name'); }
      const out = new Map();
      for (const p of points) {
        try {
          const rows = await db.q(`select eventid, source, displaypath, priority, eventtype, eventtime from ${table} where source like ? and eventtime > ? and eventtime <= ? and eventtype in (0, 1) order by eventtime`,
                                  [`${p.address}%`, new Date(from), new Date(to)]);
          const sev = ['info', 'info', 'warning', 'fault', 'critical'];
          out.set(p.source, rows.map(r => {
            const t = new Date(r.eventtime).toISOString();
            return Number(r.eventtype) === 1 ? { t, id: String(r.eventid), cleared: true }
              : { t, id: String(r.eventid), code: r.displaypath || String(r.source).split('/').pop(), text: r.displaypath || r.source, severity: sev[Number(r.priority)] || 'warning' };
          }));
          errors.delete(p.source);
        } catch (e) { errors.set(p.source, `alarm journal: ${e.message}`); }
      }
      return out;
    },
    close: () => db.close(),
  };
});
