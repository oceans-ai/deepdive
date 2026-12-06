/**
 * Mutual TLS for deepdive Edge gateways (gateway-pki.ts; docs/EDGE.md): after sign-in, a call made with a gateway's
 * token must come through the gateway listener (GATEWAY_MTLS_PORT) with that gateway's own certificate, one the
 * platform still holds good; and nothing but gateways may use that listener. GATEWAY_MTLS=optional lets a gateway's
 * token through without a certificate (moving an installation over); off: no check.
 *
 *   403 mtls-required            a gateway's token without its certificate
 *   403 certificate-not-this-gateway   another gateway's certificate, or one the platform never issued it
 *   403 certificate-revoked      revoked (the gateway removed or enrolled again) or retired (a newer one was used)
 *   403 gateways-only            a person or another account on the gateway listener
 *
 * A gateway's newest certificate, used for the first time, retires the ones before it (renewal: gateways.ts).
 */
import { Store } from './store';
import { mtlsMode } from '../gateway-pki';

let byUid = new Map<string, any>(), loadedAt = 0;
export function forgetGateways() { loadedAt = 0; }

const refuse = (res: any, code: string, message: string) => res.status(403).json({ code, message });

export function gatewayTls(store: Store) {
  const gatewayOf = async (uid: string) => {
    if (Date.now() - loadedAt > 15000) {
      const m = new Map<string, any>();
      for (const g of await store.records.list('gateways')) { if (!g.deleted && g.uid) { m.set(g.uid, g); } }
      byUid = m; loadedAt = Date.now();
    }
    const known = byUid.get(uid);
    // which accounts are gateways may be a little old; a gateway's own record never is (a revocation holds at once,
    // on every instance of the API)
    return known ? (await store.records.get('gateways', known.id).catch(() => null)) || { ...known, deleted: true } : null;
  };
  return (req: any, res: any, next: any) => {
    (async () => {
      const uid = res.locals.uid;
      const sock: any = req.socket;
      const port = Number(process.env.GATEWAY_MTLS_PORT || 0);
      const onListener = !!sock?.encrypted && typeof sock.getPeerCertificate === 'function' && (!!sock.server?.deepdiveGatewayListener || (!!port && sock.localPort === port));
      const peer = onListener && sock.authorized ? sock.getPeerCertificate() : null;
      if (!uid) { return next(); }
      const g = await gatewayOf(uid);
      if (!g) { return onListener ? refuse(res, 'gateways-only', 'This address is for deepdive Edge gateways') : next(); }
      if (g.deleted) { return refuse(res, 'certificate-revoked', 'This gateway was removed'); }
      const mode = mtlsMode();
      if (mode === 'off') { return next(); }
      if (!peer) { return mode === 'required' ? refuse(res, 'mtls-required', 'A gateway calls through its mutual-TLS address, with its certificate') : next(); }
      const c = (g.certs || []).find((x: any) => x.fingerprint === peer.fingerprint256);
      if (peer.subject?.CN !== g.id || !c) { return refuse(res, 'certificate-not-this-gateway', 'That certificate is not this gateway\'s'); }
      if (c.status === 'revoked' || c.status === 'retired') { return refuse(res, 'certificate-revoked', 'That certificate is no longer good: the gateway enrols again or uses its newer one'); }
      if (c.status === 'active' && !c.firstUsedAt) {
        // its newest, first used: the ones it replaces retired
        await store.records.update('gateways', g.id, cur => ({ certs: (cur.certs || []).map((x: any) => x.fingerprint === c.fingerprint ? { ...x, firstUsedAt: new Date().toISOString() }
          : x.status === 'superseded' ? { ...x, status: 'retired', retiredAt: new Date().toISOString() } : x) }));
        forgetGateways();
      }
      res.locals.gatewayCert = c;
      next();
    })().catch(next);
  };
}
