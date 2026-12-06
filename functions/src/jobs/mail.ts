/**
 * Sending the emails the platform queues (records of kind `mail`: { to, cc?, message: { subject, html, text?,
 * attachments?: [{ filename, mimeType?, path | href }] } }: a path is a stored file, an href a link), on
 * Postgres; the result is written back on the record (delivery.state SUCCESS or ERROR, with the time and any error).
 *
 * The mail server: the installation's (mail-settings.ts: set on the Operator page, else the installer's SMTP_* and
 * MAIL_FROM).
 *
 * Every email is in deepdive's look: one written as a fragment goes into the frame (api/email-look.ts).
 *
 * Without a mail server nothing is sent and the record says so. Safe to run again: a record already sent is left alone.
 */
import { Store } from '../api/store';
import { Handler } from './handlers';
import { framed } from '../api/email-look';
import { MailSettings, fromOf, mailSettings, transportOf } from '../mail-settings';

const K = (k: string) => k as any;
let transport: { key: string, t: any } | null = null;

/** A transport for the mail server in use, made again when its settings change. */
function mailer(s: MailSettings) {
  const key = JSON.stringify([s.host, s.port, s.security, s.user, s.password]);
  if (!transport || transport.key !== key) { transport = { key, t: transportOf(s) }; }
  return transport.t;
}

const list = (v: any): string[] => (Array.isArray(v) ? v : v ? [v] : []).map(String).filter(x => /^[^\s@]+@[^\s@]+$/.test(x)).slice(0, 50);

export async function sendMail(store: Store, id: string): Promise<void> {
  const m = await store.records.get(K('mail'), id);
  if (!m || m.delivery?.state === 'SUCCESS') { return; }
  const to = list(m.to), cc = list(m.cc);
  const s = await mailSettings(store);
  if (!s.host) {
    await store.records.update(K('mail'), id, () => ({ delivery: { state: 'ERROR', error: 'No mail server set (Operator › Email)', endTime: new Date() } }));
    return;
  }
  if (!to.length) {
    await store.records.update(K('mail'), id, () => ({ delivery: { state: 'ERROR', error: 'No one to send it to', endTime: new Date() } }));
    return;
  }
  try {
    const { readFile } = require('../api/files');
    const attachments: any[] = [];
    for (const a of (Array.isArray(m.message?.attachments) ? m.message.attachments : []).slice(0, 10)) {
      const filename = String(a?.filename || 'attachment').slice(0, 150), contentType = a?.mimeType || undefined;
      if (typeof a?.path === 'string' && a.path && !/^[a-z]+:/i.test(a.path)) { attachments.push({ filename, contentType, content: await readFile(a.path) }); }
      else if (typeof a?.href === 'string' && /^https?:\/\//.test(a.href)) { attachments.push({ filename, contentType, href: a.href }); }
    }
    const info = await mailer(s).sendMail({
      from: fromOf(s), to, cc: cc.length ? cc : undefined,
      subject: String(m.message?.subject || '').slice(0, 500), html: m.message?.html ? framed(String(m.message.html)) : undefined, text: m.message?.text || undefined,
      ...(attachments.length ? { attachments } : {}),
    });
    await store.records.update(K('mail'), id, () => ({ delivery: { state: 'SUCCESS', messageId: info?.messageId || null, endTime: new Date() } }));
  } catch (e: any) {
    await store.records.update(K('mail'), id, () => ({ delivery: { state: 'ERROR', error: String(e?.message || e).slice(0, 500), endTime: new Date() } }));
    throw e;   // the queue tries again
  }
}

export const MAIL_HANDLERS: Handler[] = [
  { name: 'send-mail', kind: 'mail', on: ['create'], run: (store, c) => sendMail(store, c.id) },
];
