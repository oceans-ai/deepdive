/** Small pieces the API's routes share. */
import { Request, Response, NextFunction, RequestHandler } from 'express';
import { AccessError, sendAccessError } from '../access';

/** An async route: anything it throws is answered (an AccessError with its status, anything else as a 500). */
export const handler = (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req: Request, res: Response, _next: NextFunction) => { fn(req, res).catch(e => sendAccessError(res, e)); };

/** A record as JSON: database timestamps as ISO text (the same whichever database holds it). */
export function plainJson(v: any): any {
  if (v === null || v === undefined || typeof v !== 'object') { return v; }
  if (typeof v.toDate === 'function') { return v.toDate().toISOString(); }
  if (v instanceof Date) { return v.toISOString(); }
  if (Object.keys(v).length === 1 && typeof v.$time === 'string') { return v.$time; }   // a time as the Postgres store keeps it
  if (Array.isArray(v)) { return v.map(plainJson); }
  const out: any = {};
  Object.keys(v).forEach(k => out[k] = plainJson(v[k]));
  return out;
}

/** A request body back from the wire: {"$time": ISO text} as a Date (the store keeps it as its own time). */
export function fromWire(v: any): any {
  if (v === null || v === undefined || typeof v !== 'object') { return v; }
  if (Array.isArray(v)) { return v.map(fromWire); }
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === '$time' && typeof v.$time === 'string') {
    const d = new Date(v.$time);
    if (isNaN(d.getTime())) { throw new AccessError(400, 'A time that isn\'t one'); }
    return d;
  }
  const out: any = {};
  keys.forEach(k => out[k] = fromWire(v[k]));
  return out;
}

/**
 * A record as JSON for live updates (watch.ts), keeping what JSON can't say: a time as {"$time": ISO text}, a place as
 * {"$geo": {lat, lng}}, a reference to another record as {"$ref": its path}. The browser turns them back
 * (frontend/src/app/services/live-api.ts).
 */
export function wireJson(v: any): any {
  if (v === null || v === undefined || typeof v !== 'object') { return v; }
  if (typeof v.toDate === 'function') { return { $time: v.toDate().toISOString() }; }
  if (v instanceof Date) { return { $time: v.toISOString() }; }
  if (typeof v.latitude === 'number' && typeof v.longitude === 'number' && Object.keys(v).length <= 2) { return { $geo: { lat: v.latitude, lng: v.longitude } }; }
  if (Array.isArray(v)) { return v.map(wireJson); }
  const out: any = {};
  Object.keys(v).forEach(k => out[k] = wireJson(v[k]));
  return out;
}

/** Where a service reports back to this API (a tiling, a build, a placing): PLATFORM_API_URL, or this API's own
 *  address as the request reached it. */
export function apiBase(req: any): string {
  if (process.env.PLATFORM_API_URL) { return process.env.PLATFORM_API_URL.replace(/\/$/, ''); }
  const host = String(req.get('x-forwarded-host') || req.get('host') || '');
  return `${req.protocol === 'http' && /^localhost|^127\./.test(host) ? 'http' : 'https'}://${host}`;
}
