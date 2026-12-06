/**
 * Report a problem (help and setup plan, step 5; decided 2026-11-30): from the help menu (?) and from an error's
 * message, someone says what went wrong; the screen, the time and the last errors the app saw go with it. It is
 * emailed to their support contact (their organisation's own, else the installation's: my-account.ts support) and
 * kept for the installation's operators (Operator › Problems). Nothing leaves the installation beyond that email.
 *
 *   POST  /v1/problems                      { what, page?, errors?: [{ at, method?, path?, status?, message? }], userAgent?, orgId? }
 *                                           (signed in; at most 10 an hour each): { id, sentTo }
 *   GET   /v1/operator/problems             the reports, newest first, and how many are open (operators)
 *   PATCH /v1/operator/problems/:id         { status: open | done }   (operators)
 *   DELETE /v1/operator/problems/:id        removed for good (operators); done ones go by themselves after
 *                                           PROBLEM_KEEP_DAYS (365; retention.ts)
 */
import { randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { handler } from './http';

const K = 'problem_reports' as any;
const bad = (m: string) => new AccessError(400, m);
const text = (v: any, n: number) => (typeof v === 'string' ? v : '').trim().slice(0, n);
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]!));

export async function reportProblem(store: Store, uid: string, b: any) {
  const what = text(b?.what, 4000);
  if (!what) { throw bad('Say what went wrong'); }
  const since = Date.now() - 3600e3;
  const recent = (await store.records.list(K, { uid })).filter((r: any) => new Date(r.at?.$time || r.at || 0).getTime() > since);
  if (recent.length >= 10) { throw new AccessError(429, 'Ten reports in the last hour: please wait a little, or write to your support contact'); }
  const errors = (Array.isArray(b?.errors) ? b.errors : []).slice(-10).map((e: any) => ({
    at: text(e?.at, 40), method: text(e?.method, 10), path: text(e?.path, 300), status: Number(e?.status) || null, message: text(e?.message, 500) }));
  const me: any = await store.records.get('users', uid).catch(() => null);
  const orgId = text(b?.orgId, 200) || me?.domain || null;
  const org: any = orgId ? await store.records.get('organisations', orgId).catch(() => null) : null;
  const { support } = require('./my-account');
  const to = await support(store, uid, orgId);
  const id = `${new Date().toISOString().slice(0, 10)}-${randomBytes(5).toString('hex')}`;
  const rec = { uid, name: me?.displayName || null, email: me?.email || null, orgId, orgName: org?.name || null, what, page: text(b?.page, 500),
                errors, userAgent: text(b?.userAgent, 300), status: 'open', sentTo: to?.email || null, at: store.now() };
  await store.records.create(K, id, rec);
  if (to?.email) {
    const who = `${rec.name || rec.email || 'Someone'}${rec.email && rec.name ? ` (${rec.email})` : ''}${rec.orgName ? `, ${rec.orgName}` : ''}`;
    const lines = errors.map((e: any) => `<li><code>${esc(`${e.at} ${e.method} ${e.path} ${e.status ?? ''}`.trim())}</code>: ${esc(e.message)}</li>`).join('');
    await store.records.create('mail', `problem-${id}`, {
      to: [to.email], createdAt: new Date(), purpose: 'problem-report',
      message: {
        subject: `deepdive: a problem reported by ${rec.name || rec.email || 'someone'}`,
        text: `${who} reported a problem.\n\n${what}\n\nScreen: ${rec.page}\nReport ${id}`,
        html: `<p><b>${esc(who)}</b> reported a problem.</p><blockquote style="white-space:pre-wrap">${esc(what)}</blockquote>`
          + `<p>Screen: ${esc(rec.page || 'not given')}<br>Browser: ${esc(rec.userAgent || 'not given')}<br>Report: ${id}</p>`
          + (lines ? `<p>The last errors the app saw:</p><ul>${lines}</ul>` : '')
          + (rec.email ? `<p>Reply to ${esc(rec.email)}.</p>` : ''),
      },
    });
  }
  return { id, sentTo: to?.email || null };
}

export function problemRoutes(store: Store) {
  const r = Router();
  const op = async (uid: string) => {
    const { isOperator } = require('./operator');
    if (!(await isOperator(store, uid))) { throw new AccessError(403, 'Only this installation\'s operators'); }
  };
  r.post('/v1/problems', handler(async (req, res) => { res.status(201).json(await reportProblem(store, res.locals.uid, req.body || {})); }));
  r.get('/v1/operator/problems', handler(async (_req, res) => {
    await op(res.locals.uid);
    const all = (await store.records.list(K)).sort((a: any, b: any) => String(b.at?.$time || b.at).localeCompare(String(a.at?.$time || a.at))).slice(0, 200);
    res.json({ problems: all, open: all.filter((p: any) => p.status !== 'done').length });
  }));
  r.patch('/v1/operator/problems/:id', handler(async (req: any, res) => {
    await op(res.locals.uid);
    const status = req.body?.status === 'done' ? 'done' : 'open';
    if (!(await store.records.get(K, req.params.id))) { throw new AccessError(404, 'No such report'); }
    await store.records.update(K, req.params.id, () => ({ status, statusBy: res.locals.uid, statusAt: store.now() }));
    res.json({ id: req.params.id, status });
  }));
  r.delete('/v1/operator/problems/:id', handler(async (req: any, res) => {
    await op(res.locals.uid);
    if (!(await store.records.get(K, req.params.id))) { throw new AccessError(404, 'No such report'); }
    await store.records.remove(K, req.params.id);
    res.json({ id: req.params.id, removed: true });
  }));
  return r;
}
