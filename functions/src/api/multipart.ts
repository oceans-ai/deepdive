/**
 * Big files sent in parts (the work queue plan, step A slice 4): a file of MULTIPART_FROM or more is sent in parts of
 * partSize, each to its own signed link, so a dropped connection sends again only the parts that didn't arrive, and the
 * same person picking the same file again carries on where it stopped.
 *
 * The endpoint that hands out the upload (signed-uploads.ts for data set files, filelinks.ts for 3D models and plant
 * layouts) starts it (multipartFor) and gives the browser a token for it, signed with SERVICE_SECRET: the file's path,
 * the store's upload id, its size, who may send it, until when. With the token alone, the caller (signed in as that
 * person) can:
 *
 *   POST /v1/uploads/multipart/status     { token }            the parts the store has (gone: true when it can't carry on)
 *   POST /v1/uploads/multipart/links      { token, parts }     links to send these parts (up to 50 at a time)
 *   POST /v1/uploads/multipart/complete   { token }            the parts put together (all of them there, the size right)
 *
 * after which the browser tells the endpoint the file is stored, as for a file sent whole.
 */
import { createHmac, timingSafeEqual } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { handler } from './http';
import { serviceSecret } from './services';
import { completeMultipart, partLink, partsOf, startMultipart } from './files';

export const MULTIPART_FROM = 64 * 1024 ** 2;
const PART = 16 * 1024 ** 2;
const DAYS = 7;
const bad = (m: string) => new AccessError(400, m);
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export interface Multipart { token: string; partSize: number; parts: number; uploadId: string; }
interface Claim { p: string; u: string; s: number; ps: number; by: string; e: number; }

const partSizeFor = (size: number) => Math.max(PART, Math.ceil(size / 9000 / (1024 ** 2)) * 1024 ** 2);      // the store allows 10,000 parts

async function sign(c: Claim): Promise<string> {
  const body = b64url(Buffer.from(JSON.stringify(c)));
  return `mpu1.${body}.${b64url(createHmac('sha256', await serviceSecret()).update(`multipart:${body}`).digest())}`;
}

async function claimOf(token: any, uid: string): Promise<Claim> {
  const [v, body, sig] = String(token || '').split('.');
  if (v !== 'mpu1' || !body || !sig) { throw bad('Say which upload (token)'); }
  const want = createHmac('sha256', await serviceSecret()).update(`multipart:${body}`).digest();
  const got = Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (got.length !== want.length || !timingSafeEqual(got, want)) { throw new AccessError(403, 'Not this upload'); }
  const c: Claim = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  if (c.by !== uid) { throw new AccessError(403, 'Not your upload'); }
  if (Date.now() > c.e) { throw new AccessError(410, 'This upload has expired: start it again'); }
  return c;
}

/**
 * A file to be sent in parts at `path`: a new upload, or the one already started there (`uploadId`) when the store
 * still has it (the same file picked again: carried on). Returns what the browser needs.
 */
export async function multipartFor(path: string, contentType: string, size: number, uid: string, uploadId?: string | null): Promise<Multipart> {
  let id = uploadId || null;
  if (id && (await partsOf(path, id)) === null) { id = null; }
  if (!id) { id = await startMultipart(path, contentType); }
  const ps = partSizeFor(size);
  const token = await sign({ p: path, u: id, s: size, ps, by: uid, e: Date.now() + DAYS * 86400e3 });
  return { token, partSize: ps, parts: Math.ceil(size / ps), uploadId: id };
}

export function multipartRoutes(): Router {
  const r = Router();
  r.post('/status', handler(async (req, res) => {
    const c = await claimOf(req.body?.token, res.locals.uid);
    const parts = await partsOf(c.p, c.u);
    res.json(parts === null ? { gone: true, parts: [] } : { gone: false, parts: parts.map(p => ({ n: p.n, size: p.size })) });
  }));
  r.post('/links', handler(async (req, res) => {
    const c = await claimOf(req.body?.token, res.locals.uid);
    const count = Math.ceil(c.s / c.ps);
    const ns: number[] = (Array.isArray(req.body?.parts) ? req.body.parts : []).map(Number);
    if (!ns.length || ns.length > 50 || ns.some(n => !Number.isInteger(n) || n < 1 || n > count)) { throw bad(`Ask for 1 to 50 parts, numbered 1 to ${count}`); }
    const links: Record<number, string> = {};
    for (const n of ns) { links[n] = await partLink(c.p, c.u, n); }
    res.json({ links });
  }));
  r.post('/complete', handler(async (req, res) => {
    const c = await claimOf(req.body?.token, res.locals.uid);
    const parts = await partsOf(c.p, c.u);
    if (parts === null) { throw new AccessError(410, 'This upload is no longer there: start it again'); }
    const count = Math.ceil(c.s / c.ps);
    const have = new Set(parts.map(p => p.n));
    const missing = Array.from({ length: count }, (_, i) => i + 1).filter(n => !have.has(n));
    if (missing.length) { throw new AccessError(409, `${missing.length} parts haven't arrived yet`); }
    const total = parts.filter(p => p.n <= count).reduce((a, p) => a + p.size, 0);
    if (total !== c.s) { throw new AccessError(409, 'The parts are not the size of the file'); }
    await completeMultipart(c.p, c.u, parts.filter(p => p.n <= count));
    res.json({ ok: true, path: c.p });
  }));
  return r;
}
