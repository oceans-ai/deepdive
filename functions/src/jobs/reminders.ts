/**
 * Due and overdue inspections by email, from asset summaries (jobs/summaries.ts), written against the store: weekly to
 * each organisation's owners and admins (a scheduled job of the job queue), or on request by an owner or admin
 * (POST /v1/orgs/:orgId/due-list/email).
 */
import { Store } from '../api/store';

const DUE_WITHIN_DAYS = 30;
const K = (k: string) => k as any;

function daysUntil(date: string): number {
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  return Math.round((new Date(`${date}T00:00:00Z`).getTime() - today.getTime()) / 86400000);
}

const escape = (s: any) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);

/** Overdue and soon-due work of an organisation's assets, overdue first: each schedule item due (the timeline plan, B1:
 *  "Blade inspection"), or the asset's next due for an asset without a schedule. */
export async function dueList(store: Store, orgId: string): Promise<{ name: string, what: string, nextDue: string, days: number }[]> {
  const out: { name: string, what: string, nextDue: string, days: number }[] = [];
  for (const a of await store.records.list('assets', { domain: orgId })) {
    if (a.deleted || !a.summary) { continue; }
    const items: any[] = (a.summary.schedule || []).filter((x: any) => x.nextDue);
    if (items.length) { items.forEach(x => out.push({ name: a.assetName || 'Asset', what: x.title, nextDue: x.nextDue, days: daysUntil(x.nextDue) })); }
    else if (a.summary.nextDue) { out.push({ name: a.assetName || 'Asset', what: 'Inspection', nextDue: a.summary.nextDue, days: daysUntil(a.summary.nextDue) }); }
  }
  return out.filter(x => x.days <= DUE_WITHIN_DAYS).sort((x, y) => x.days - y.days);
}

/** Email the list to the given addresses; how many items it listed (nothing sent when empty). */
export async function sendDueEmail(store: Store, orgId: string, to: string[]): Promise<number> {
  const org = await store.records.get('organisations', orgId);
  const items = await dueList(store, orgId);
  if (!items.length || !to.length) { return items.length; }
  const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
  const rows = items.map(i => `<tr><td>${escape(i.name)}</td><td>${escape(i.what)}</td><td>${escape(i.nextDue)}</td><td>${i.days < 0 ? `<b>${-i.days} days overdue</b>` : `in ${i.days} days`}</td></tr>`).join('');
  const overdue = items.filter(i => i.days < 0).length;
  await store.records.add(K('mail'), {
    to,
    message: {
      subject: `${org?.name || 'deepdive'}: ${overdue} overdue, ${items.length - overdue} due within ${DUE_WITHIN_DAYS} days`,
      html: `Inspections and maintenance that are overdue or due within ${DUE_WITHIN_DAYS} days:<br><br>`
        + `<table cellpadding="6" style="border-collapse:collapse"><tr><th align="left">Asset</th><th align="left">What</th><th align="left">Due</th><th align="left"></th></tr>${rows}</table>`
        + (appUrl ? `<br><a href="${appUrl}/dashboard/home">Open deepdive</a>` : ''),
    },
  });
  return items.length;
}

/** The organisation's owners and administrators' email addresses: their own records' (an organisation on grants keeps
 *  no emails in people; the older ones' are a fallback). */
export async function managerEmails(store: Store, org: any): Promise<string[]> {
  const uids = Object.keys(org?.roles || {}).filter(uid => ['owner', 'admin'].includes(org.roles[uid]));
  const emails = await Promise.all(uids.map(async uid => (await store.records.get('users', uid).catch(() => null))?.email || org.people?.[uid]?.email || null));
  return Array.from(new Set(emails.filter(Boolean) as string[]));
}

/** Every Monday morning: each organisation's owners and admins get the list (when there is something on it). */
export async function sendWeeklyDue(store: Store): Promise<number> {
  let sent = 0;
  for (const o of await store.records.list('organisations')) {
    const n = await sendDueEmail(store, o.id, await managerEmails(store, o)).catch(e => { console.error(`due reminder for ${o.id}`, e?.message || e); return 0; });
    if (n) { sent++; }
  }
  return sent;
}
