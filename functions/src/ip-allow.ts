/**
 * IP allow-lists (integrations plan I1; docs/IP-ALLOW-LIST.md): the networks an organisation's API calls may come from.
 * Enterprise only (on other editions a list is kept but not applied).
 *
 *   organisations.ipAllow = { mode: 'service-accounts' | 'everyone', ranges: [{ cidr, label }], setBy, setAt }
 *       service-accounts   its service accounts' calls only
 *       everyone           its people's too: someone in several organisations is held by each list that applies to
 *                          them (the strictest wins, as with MFA and session limits)
 *   service_accounts.allowedIps = [{ cidr, label }]   one account's own networks (a gateway's DMZ): also needed
 *
 * The caller's address: the connection's, or the X-Forwarded-For hops a proxy the installation trusts added
 * (TRUST_PROXY: express's "trust proxy" values, e.g. 1, "loopback", "10.0.0.0/8"; the default: loopback only).
 * Refused: 403 { code: 'ip-not-allowed' }, the address seen in the message. Not applied: the installation's operator
 * pages (/v1/operator/…), so an operator can clear a list that locked an organisation out; IP_ALLOW=off (the last resort).
 */
import { BlockList, isIP } from 'net';
import { Store } from './api/store';

const proxyaddr = require('proxy-addr');

export type Range = { cidr: string, label: string };
export const MAX_RANGES = 100;

/** "203.0.113.0/24", "2001:db8::/32" or a single address, checked; the list as given, or an Error. */
export function rangesOf(v: any): Range[] {
  if (!Array.isArray(v)) { throw new Error('ranges: a list of { cidr, label? }'); }
  if (v.length > MAX_RANGES) { throw new Error(`At most ${MAX_RANGES} ranges`); }
  return v.map((r: any) => {
    const raw = String(typeof r === 'string' ? r : r?.cidr || '').trim();
    const [addr, bits] = raw.split('/');
    const family = isIP(addr);
    const max = family === 4 ? 32 : 128;
    const n = bits === undefined ? max : Number(bits);
    if (!family || !Number.isInteger(n) || n < (family === 4 ? 8 : 16) || n > max || (bits !== undefined && !/^\d+$/.test(bits))) {
      throw new Error(`Not a network: ${raw || '(empty)'} (an address, or one with /bits: IPv4 /8 to /32, IPv6 /16 to /128)`);
    }
    return { cidr: `${addr}/${n}`, label: String(typeof r === 'string' ? '' : r?.label || '').trim().slice(0, 80) };
  });
}

const lists = new Map<string, BlockList>();
function listOf(ranges: Range[]): BlockList {
  const key = ranges.map(r => r.cidr).join(',');
  let b = lists.get(key);
  if (!b) {
    b = new BlockList();
    for (const r of ranges) { const [a, n] = r.cidr.split('/'); b.addSubnet(a, Number(n), isIP(a) === 4 ? 'ipv4' : 'ipv6'); }
    if (lists.size > 500) { lists.clear(); }
    lists.set(key, b);
  }
  return b;
}
/** An IPv4 address written as IPv6 (::ffff:1.2.3.4) is the IPv4 one. */
export const plainIp = (ip: string) => ip.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, '$1');
export function inRanges(ip: string, ranges: Range[]): boolean {
  const a = plainIp(ip), family = isIP(a);
  return !!family && listOf(ranges).check(a, family === 4 ? 'ipv4' : 'ipv6');
}

// ---------- the caller's address
const trust = (() => {
  const v = process.env.TRUST_PROXY;
  if (!v) { return proxyaddr.compile('loopback'); }
  if (/^\d+$/.test(v)) { const hops = Number(v); return (_a: string, i: number) => i < hops; }
  if (v === 'true') { return () => true; }
  return proxyaddr.compile(v.split(',').map(s => s.trim()).filter(Boolean));
})();
/** The caller's address, through the proxies the installation trusts. */
export function clientIp(req: any): string { return plainIp(String(proxyaddr(req, trust) || '')); }

// ---------- what applies to a caller
const ttl = 30e3;
const orgCache = new Map<string, { at: number, v: any }>();
const personCache = new Map<string, { at: number, v: { orgId: string, name: string, ranges: Range[] }[] }>();
let tierAt = 0, tier = 'community';
async function enterprise(store: Store): Promise<boolean> {
  if (Date.now() - tierAt > ttl) { tier = await require('./api/install-checks').editionTier(store).catch(() => tier); tierAt = Date.now(); }
  return tier === 'enterprise';
}
async function orgAllow(store: Store, orgId: string) {
  const hit = orgCache.get(orgId);
  if (hit && Date.now() - hit.at < ttl) { return hit.v; }
  const org = await store.records.get('organisations', orgId).catch(() => null);
  const v = org?.ipAllow?.ranges?.length ? { ...org.ipAllow, name: org.name || orgId } : null;
  orgCache.set(orgId, { at: Date.now(), v });
  return v;
}
/** Forget what was read (a list changed). */
export function forgetIpAllow(orgId?: string) { if (orgId) { orgCache.delete(orgId); } else { orgCache.clear(); } personCache.clear(); tierAt = 0; }

/** The lists for everyone that hold a person: their organisations' (memberships and roles held). */
async function personLists(store: Store, uid: string) {
  const hit = personCache.get(uid);
  if (hit && Date.now() - hit.at < ttl) { return hit.v; }
  const [ms, grants] = await Promise.all([store.records.list('memberships', { uid }), store.records.list('role_grants', { uid })]);
  const orgIds = new Set<string>([...ms.filter((m: any) => m.status !== 'ended' && !m.end).map((m: any) => m.orgId),
                                  ...grants.filter((g: any) => !g.end && !g.pending).map((g: any) => g.orgId)].filter(Boolean));
  const out: { orgId: string, name: string, ranges: Range[] }[] = [];
  for (const orgId of orgIds) {
    const a = await orgAllow(store, orgId);
    if (a?.mode === 'everyone') { out.push({ orgId, name: a.name, ranges: a.ranges }); }
  }
  personCache.set(uid, { at: Date.now(), v: out });
  return out;
}

/** Why a call from this address is refused, or null. account: the caller's service account (none for a person). */
export async function ipRefusal(store: Store, uid: string, account: any | null, ip: string, path = ''): Promise<{ status: number, code: string, message: string } | null> {
  if (process.env.IP_ALLOW === 'off' || !uid) { return null; }
  // the installation's own pages are not an organisation's data: its operators reach them from anywhere (and can clear
  // a list that locked an organisation out: PUT /v1/operator/orgs/:orgId/ip-allow)
  if (!account && path.startsWith('/v1/operator/')) { return null; }
  const no = (where: string) => ({ status: 403, code: 'ip-not-allowed', message: `Calls from ${ip || 'this address'} aren't allowed by ${where}` });
  if (account) {
    if (Array.isArray(account.allowedIps) && account.allowedIps.length && !inRanges(ip, account.allowedIps)) { return no(`the service account ${account.name || ''}'s networks`); }
    if (!(await enterprise(store))) { return null; }
    const a = await orgAllow(store, account.orgId);
    return a && !inRanges(ip, a.ranges) ? no(`${a.name}'s allowed networks`) : null;
  }
  if (!(await enterprise(store))) { return null; }
  const held = (await personLists(store, uid)).find(l => !inRanges(ip, l.ranges));
  return held ? no(`${held.name}'s allowed networks`) : null;
}
