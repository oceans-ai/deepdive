/**
 * OPC UA (docs/EDGE.md): a PLC's, SCADA's or historian's OPC UA server, read through a subscription (each point a
 * monitored item, sampled every `every` seconds, a reading on each change). Read-only: the gateway creates a session,
 * a subscription and monitored items, reads, and reads history; it never writes a value or calls a method.
 *
 *   settings  { endpoint: "opc.tcp://plc.plant.local:4840", securityMode: "None" | "Sign" | "SignAndEncrypt",
 *               securityPolicy: "None" | "Basic256Sha256" | "Aes128_Sha256_RsaOaep" | "Aes256_Sha256_RsaPss",
 *               trustServer?: false (accept the server's certificate the first time; else put it in
 *               DATA_DIR/pki/<connector>/trusted/certs), historyCatchUp?: true, maxCatchUpHours?: 168, keepBadQuality? }
 *   secrets   { username, password } (anonymous when left out)
 *   address   a NodeId: "ns=2;s=WTG01.Gearbox.Vibration", "ns=3;i=1001" (options.as "state": its values, text or
 *             enumeration, are operating states)
 *
 * After a lost connection or a server restart the connector starts again (5, 10 … 60 s apart); with historyCatchUp,
 * each point's gap since its last reading (its cursor on the gateway's disk) is read from the server's history
 * (HistoryRead, raw values) where the server keeps it. The gateway's own certificate is made on first start, in
 * DATA_DIR/pki/<connector>/own: give it to the server's administrator to trust when security is on.
 */
const path = require('path');
const { Cursors } = require('../cursors');
const { numberOf } = require('./historian');

module.exports = {
  kind: 'opcua',
  start(connector, secrets, emit, report, log = () => null, ctx = {}) {
    const ua = require('node-opcua-client');
    const s = connector.settings || {};
    if (!s.endpoint) { throw new Error('settings.endpoint: the OPC UA server, e.g. opc.tcp://plc.plant.local:4840'); }
    const dataDir = ctx.dataDir || process.env.DATA_DIR || '/data';
    const cursors = new Cursors(dataDir, connector.id);
    const maxCatchUp = (Number(s.maxCatchUpHours) || 168) * 3600e3;
    const bySource = new Map(connector.points.map(p => [p.source, p]));
    const itemErrors = new Map();
    const state = { readings: 0, lastRead: null };
    let client = null, session = null, stopped = false, fails = 0, timer = null, saver = null, restarting = false;

    const good = dv => ua.StatusCodes.Good === dv.statusCode || dv.statusCode?.isGood?.() || (dv.statusCode?.value ?? 1) === 0;
    const keep = (p, dv) => {
      if (!good(dv) && !s.keepBadQuality) { return; }
      if (p.options?.as === 'state') {                       // an operating state: an event, not a reading
        const st = dv.value?.value, t = (dv.sourceTimestamp || dv.serverTimestamp || new Date()).toISOString();
        const c = cursors.get(p.source);
        if (st === null || st === undefined || (c && Date.parse(t) <= Date.parse(c))) { return; }
        ctx.emitEvent?.({ source: p.source, t, code: String(st?.text ?? st) });
        cursors.set(p.source, t); state.readings++; state.lastRead = new Date().toISOString();
        return;
      }
      const v = numberOf(dv.value?.value);
      if (v === null) { return; }
      const t = (dv.sourceTimestamp || dv.serverTimestamp || new Date()).toISOString();
      const c = cursors.get(p.source);
      if (c && Date.parse(t) <= Date.parse(c)) { return; }
      emit(p.source, t, v);
      cursors.set(p.source, t);
      state.readings++; state.lastRead = new Date().toISOString();
    };
    const reportNow = (error = null) => {
      const errs = [...itemErrors.entries()].map(([src, e]) => `${src}: ${e}`);
      report({ ok: !!session && !error && !errs.length, readings: state.readings, lastRead: state.lastRead,
               error: error || (errs.length ? errs.slice(0, 3).join('; ') + (errs.length > 3 ? ` (+${errs.length - 3})` : '') : session ? null : 'connecting') });
    };

    /** Each point's gap since its cursor, from the server's history. */
    const catchUp = async () => {
      if (s.historyCatchUp === false) { return; }
      const now = Date.now();
      for (const p of connector.points) {
        const c = cursors.get(p.source);
        if (!c) { continue; }
        const from = new Date(Math.max(Date.parse(c) + 1, now - maxCatchUp));
        try {
          let cont = null, n = 0;
          do {
            const res = await session.readHistoryValue({ nodeId: p.address, ...(cont ? { continuationPoint: cont } : {}) }, from, new Date(now),
                                                       { numValuesPerNode: 10000, returnBounds: false, isReadModified: false, timestampsToReturn: ua.TimestampsToReturn.Both });
            if (!res || !(res.statusCode?.isGood?.() ?? res.statusCode === ua.StatusCodes.Good)) {
              log(`${connector.id}: no history for ${p.address} (${res?.statusCode?.name || 'none'}): the gap stays`); break;
            }
            for (const dv of res.historyData?.dataValues || []) { keep(p, dv); }
            cont = res.continuationPoint && res.continuationPoint.length ? res.continuationPoint : null;
          } while (cont && ++n < 100);
        } catch (e) { log(`${connector.id}: history of ${p.address}: ${e.message || e.name || String(e)}`); }
      }
      cursors.save();
    };

    const run = async () => {
      if (stopped) { return; }
      try {
        const { OPCUACertificateManager } = require('node-opcua-certificate-manager');
        const certificateManager = new OPCUACertificateManager({ rootFolder: path.join(dataDir, 'pki', connector.id), automaticallyAcceptUnknownCertificate: !!s.trustServer });
        client = ua.OPCUAClient.create({
          applicationName: 'deepdive Edge', applicationUri: `urn:deepdive-edge:${connector.id}`, clientCertificateManager: certificateManager,
          securityMode: ua.MessageSecurityMode[s.securityMode || 'None'], securityPolicy: ua.SecurityPolicy[s.securityPolicy || 'None'],
          endpointMustExist: false, keepSessionAlive: true, connectionStrategy: { maxRetry: 0, initialDelay: 1000, maxDelay: 2000 },
        });
        client.on('connection_lost', () => restart('the connection to the server was lost'));
        client.on('close', () => restart('the connection to the server closed'));
        await client.connect(s.endpoint);
        session = await client.createSession(secrets.username ? { type: ua.UserTokenType.UserName, userName: secrets.username, password: secrets.password } : undefined);
        session.on('session_closed', () => restart('the session closed'));
        fails = 0;
        log(`${connector.id}: connected to ${s.endpoint}`);
        await catchUp();
        const sub = await session.createSubscription2({ requestedPublishingInterval: Math.max(250, Math.min(...connector.points.map(p => p.every)) * 1000),
          requestedLifetimeCount: 600, requestedMaxKeepAliveCount: 20, maxNotificationsPerPublish: 10000, publishingEnabled: true, priority: 10 });
        for (const p of connector.points) {
          try {
            const item = await sub.monitor({ nodeId: p.address, attributeId: ua.AttributeIds.Value },
              { samplingInterval: p.every * 1000, discardOldest: true, queueSize: Math.max(10, Math.min(1000, p.every * 10)) }, ua.TimestampsToReturn.Both);
            item.on('changed', dv => keep(p, dv));
            item.on('err', e => itemErrors.set(p.source, `${p.address}: ${e}`));
            const st = item.statusCode;
            if (st && !(st.isGood?.() ?? st === ua.StatusCodes.Good)) { itemErrors.set(p.source, `${p.address}: ${st.name || st.toString()}`); } else { itemErrors.delete(p.source); }
          } catch (e) { itemErrors.set(p.source, `${p.address}: ${e.message}`); }
        }
        reportNow();
      } catch (e) {
        restart(e.message);
      }
    };
    const restart = why => {
      if (stopped || restarting) { return; }               // once, however many of lost, closed and session closed fire
      restarting = true;
      const was = session;
      session = null;
      fails++;
      const wait = Math.min(60, 5 * 2 ** (fails - 1));
      log(`${connector.id}: ${why}; again in ${wait} s`);
      reportNow(why);
      cursors.save();
      const c = client; client = null;
      (async () => { try { await was?.close(); } catch { /* gone */ } try { await c?.disconnect(); } catch { /* gone */ } })();
      timer = setTimeout(() => { timer = null; restarting = false; run(); }, wait * 1000);
    };
    saver = setInterval(() => { cursors.save(); reportNow(); }, 5000);
    run();
    return () => {
      stopped = true; clearTimeout(timer); clearInterval(saver); cursors.save();
      const c = client, se = session; client = null; session = null;
      (async () => { try { await se?.close(); } catch { /* gone */ } try { await c?.disconnect(); } catch { /* gone */ } })();
    };
  },
};
