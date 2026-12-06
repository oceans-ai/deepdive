/**
 * Calls the platform makes to addresses its customers give (webhooks, their own AI engines and language model, their
 * weather providers, their storage, their MQTT broker): never into the installation's own network (security review A6).
 *
 * - One list of the addresses that are not the internet: private, loopback, link-local, carrier-grade NAT (100.64/10),
 *   "this network", multicast and reserved, the unspecified ::, IPv6 unique-local and link-local, and IPv4 inside IPv6
 *   (::ffff:a.b.c.d, ::a.b.c.d, NAT64 64:ff9b::/96), judged by the IPv4 address they carry.
 * - Checked when connecting, not only before: the connection's own name lookup refuses a private answer, so a name that
 *   answers a public address to the check and a private one to the call (DNS rebinding) is refused too.
 * - Never a redirect: each caller sets maxRedirects 0 (axios) or redirect 'manual' (fetch).
 *
 * Each kind of call can be let into private networks by its installation setting, for local development or a
 * provider on the customer's own premises: AI_ENGINES_ALLOW_PRIVATE, WEBHOOKS_ALLOW_PRIVATE, PROVIDERS_ALLOW_PRIVATE.
 */
import { BlockList, isIP } from 'net';
import * as dns from 'dns';
import * as http from 'http';
import * as https from 'https';

export type Reach = 'engines' | 'webhooks' | 'providers';
const ALLOW: Record<Reach, string> = { engines: 'AI_ENGINES_ALLOW_PRIVATE', webhooks: 'WEBHOOKS_ALLOW_PRIVATE', providers: 'PROVIDERS_ALLOW_PRIVATE' };
export const privateAllowed = (reach: Reach) => process.env[ALLOW[reach]] === '1';

const v4 = new BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as [string, number][]) { v4.addSubnet(a, n, 'ipv4'); }
const v6 = new BlockList();
for (const [a, n] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['100::', 64], ['2001:db8::', 32],
  ['2001::', 32], ['2002::', 16]] as [string, number][]) { v6.addSubnet(a, n, 'ipv6'); }

/** The IPv4 address an IPv6 one carries (mapped, compatible, NAT64), else null. */
function carried(ip: string): string | null {
  const s = ip.toLowerCase();
  const dotted = /^(?:::ffff:(?:0:)?|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) { return dotted[1]; }
  const hex = /^(?:::ffff:(?:0:)?|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);
  if (hex) { const a = parseInt(hex[1], 16), b = parseInt(hex[2], 16); return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`; }
  return null;
}

/** Whether an address is not on the internet (any of the forms above). Anything not an IP address counts as private. */
export function isPrivate(ip: string): boolean {
  const a = String(ip || '').replace(/^\[|\]$/g, '').split('%')[0];
  const kind = isIP(a);
  if (kind === 4) { return v4.check(a, 'ipv4'); }
  if (kind === 6) {
    const inner = carried(a);
    if (inner) { return v4.check(inner, 'ipv4'); }
    return v6.check(a, 'ipv6');
  }
  return true;
}

/** A name lookup for connections that refuses private answers (unless allowed): the address checked is the one used. */
export function guardedLookup(reach: Reach): typeof dns.lookup {
  return ((hostname: string, options: any, callback: any) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'function' ? {} : typeof options === 'number' ? { family: options } : (options || {});
    dns.lookup(hostname, { ...opts, all: true }, (err: any, list: any) => {
      if (err) { cb(err); return; }
      const addrs = (list as dns.LookupAddress[]) || [];
      if (!privateAllowed(reach) && (!addrs.length || addrs.some(x => isPrivate(x.address)))) {
        cb(Object.assign(new Error(`${hostname} is inside a private or local network: not allowed`), { code: 'EPRIVATE' }));
        return;
      }
      if (opts.all) { cb(null, addrs); } else { cb(null, addrs[0].address, addrs[0].family); }
    });
  }) as any;
}

const agents = new Map<Reach, { httpAgent: http.Agent, httpsAgent: https.Agent }>();
/** axios options for a guarded call: its agents (checked lookups) and no redirects. */
export function guarded(reach: Reach): { httpAgent: http.Agent, httpsAgent: https.Agent, maxRedirects: 0 } {
  if (!agents.has(reach)) {
    const lookup = guardedLookup(reach) as any;
    agents.set(reach, { httpAgent: new http.Agent({ lookup }), httpsAgent: new https.Agent({ lookup }) });
  }
  return { ...agents.get(reach)!, maxRedirects: 0 };
}

/**
 * An address checked before it is saved or called: its protocol, no user name or password in it, and (unless allowed)
 * a host that is a public address or a name that answers only public ones. Throws a message for people.
 */
export async function checkAddress(url: string, reach: Reach, protocols: string[], what: string, wanted: string): Promise<URL> {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error(`${what}: a full address, e.g. https://example.com`); }
  if (!protocols.includes(u.protocol)) { throw new Error(`${what} goes to ${wanted}`); }
  if (u.username || u.password) { throw new Error(`${what}: an address without a user name or password in it`); }
  if (privateAllowed(reach)) { return u; }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.localhost|metadata\.google\.internal|.*\.internal|.*\.local)$/i.test(host)) { throw new Error(`${what} can't go to a private or local address`); }
  const addrs = isIP(host) ? [host] : (await dns.promises.lookup(host, { all: true }).catch(() => [])).map((a: any) => a.address);
  if (!addrs.length) { throw new Error(`${what}: that address can't be reached`); }
  if (addrs.some(isPrivate)) { throw new Error(`${what} can't go to a private or local address`); }
  return u;
}
