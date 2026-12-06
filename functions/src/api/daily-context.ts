/**
 * A daily report's data for the report engine (the reports plan, R6: reports/fields.ts the day.* fields and the
 * timeLog, crew, dayFindings and attention collections): the inspection's (without findings' pictures and history),
 * and the daily report's own form.
 *
 * Findings aren't repeated in a daily report (user decision 2026-11-12): the day's are counted by class and severity,
 * with a link (and QR code) to them on the platform; those the author marks as needing immediate attention are listed
 * with a note and a link each.
 */
import { qrDataUri } from '../reports/qr';
import { FieldType } from '../reports/fields';
import { ReportContext } from '../reports/render';
import { ReportTemplate } from '../reports/template';
import { nameOf } from './guards';
import { inspectionContext } from './templates';
import { Doc, Store } from './store';

const appUrl = () => (process.env.APP_URL || 'http://localhost:4200').replace(/\/$/, '');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A day as YYYY-MM-DD: from YYYY-MM-DD, DD-MMM-YYYY (the daily form's), a date or a stored time. */
export function dayOf(v: any): string | null {
  if (!v) { return null; }
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(v)) { return v.slice(0, 10); }
    const m = /^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{4})$/.exec(v.trim());
    if (m) { const mo = MONTHS.indexOf(m[2].toLowerCase()); if (mo >= 0) { return `${m[3]}-${String(mo + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`; } }
  }
  const d = v instanceof Date ? v : typeof v?.toDate === 'function' ? v.toDate() : new Date(v?.$time || v);
  return isNaN(+d) ? null : d.toISOString().slice(0, 10);
}

const esc = (v: any) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' } as any)[c]);
/** Plain text from the form as paragraphs. */
export const paragraphs = (v: any): string => {
  const t = String(v ?? '').trim();
  return t ? t.split(/\n\s*\n/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('') : '';
};

export const reviewUrl = (projectId: string, q: string) => `${appUrl()}/dashboard/projects/${encodeURIComponent(projectId)}/review?${q}`;

/** A daily report's status in words. */
export function dailyStatus(d: Doc | null): string {
  if (!d) { return 'Draft'; }
  if (d.isApproved) { return 'Approved'; }
  if (d.returned && !d.sendForReview) { return 'Sent back'; }
  if (d.isReviewed) { return 'Reviewed'; }
  if (d.sendForReview) { return 'Sent for review'; }
  return 'Draft';
}

/** The extra fields' values and types (a daily template's own fields: day.extra.<key>). */
function extras(t: ReportTemplate | null, given: Record<string, any>, sample: boolean) {
  const values: Record<string, any> = {}, types: Record<string, FieldType> = {};
  for (const x of t?.extraFields || []) {
    const k = `day.extra.${x.key}`;
    let v = given?.[x.key];
    if (sample && (v === undefined || v === '')) {
      v = x.type === 'number' ? 12 : x.type === 'date' ? '2026-06-17' : x.type === 'yesno' ? true : x.type === 'choice' ? x.options?.[0] : `(${x.label})`;
    }
    if (v === undefined || v === null || v === '') { continue; }
    switch (x.type) {
      case 'long': values[k] = paragraphs(v); types[k] = 'rich'; break;
      case 'number': values[k] = Number(v); types[k] = 'number'; break;
      case 'date': values[k] = dayOf(v); types[k] = 'date'; break;
      case 'yesno': values[k] = v === true || v === 'yes' ? 'Yes' : 'No'; break;
      default: values[k] = String(v);
    }
  }
  return { values, types };
}

/** Made-up extra fields for previews with sample data. */
export function sampleExtras(ctx: ReportContext, t: ReportTemplate): void {
  const x = extras(t, {}, true);
  Object.assign(ctx.values, x.values);
  ctx.types = { ...(ctx.types || {}), ...x.types };
}

export async function dailyContext(store: Store, project: Doc, d: Doc | null, t: ReportTemplate | null, logo?: string | null): Promise<ReportContext> {
  const ctx = await inspectionContext(store, project, logo, { pictures: false });
  const day = dayOf(d?.reportDate);
  const users = new Map<string, string>();
  const who = async (uid?: string) => {
    if (!uid || typeof uid !== 'string') { return ''; }
    if (!users.has(uid)) { users.set(uid, nameOf(await store.records.get('users', uid).catch(() => null))); }
    return users.get(uid) || '';
  };

  // the findings recorded that day (by when they were made), counted by class and severity
  const all = await store.listFindings({ projectId: project.id }).catch(() => [] as Doc[]);
  const byId = new Map(all.map(f => [f.id, f]));
  const items = (ctx.collections.findings || []) as Record<string, any>[];
  const ofDay = day ? items.filter(i => dayOf(byId.get(i._key)?.createdAt || byId.get(i._key)?.createdTime || byId.get(i._key)?.updatedAt) === day) : [];
  const groups = new Map<string, any>();
  for (const i of ofDay) {
    const k = `${i.class}|${i.severityLabel}`;
    const g = groups.get(k) || { class: i.class || 'Unclassified', severityLabel: i.severityLabel || '', severity: i.severity ?? 0, count: 0 };
    g.count++; groups.set(k, g);
  }
  const link = day ? reviewUrl(project.id, `day=${day}`) : null;
  const attention = (Array.isArray(d?.attention) ? d!.attention : []).map((a: any) => {
    const i = items.find(x => x._key === a?.findingId);
    if (!i) { return null; }
    const f = byId.get(i._key);
    return { ref: i.ref, class: i.class, severityLabel: i.severityLabel, location: i.location, note: String(a.note || '').slice(0, 500),
             link: reviewUrl(project.id, `${f?.imageId ? `item=${encodeURIComponent(f.imageId)}&` : ''}finding=${encodeURIComponent(i._key)}`) };
  }).filter(Boolean);
  const crew = (Array.isArray(d?.crew) ? d!.crew : []).map((c: any) => ({ name: c?.name || '', company: c?.company || '', role: c?.role || '',
                                                                          hours: c?.hours === '' || c?.hours == null ? null : Number(c.hours) }));
  const hours = crew.reduce((s: number, c: any) => s + (isFinite(c.hours) ? c.hours : 0), 0);
  const x = extras(t, d?.extra || {}, false);
  const logoOf = typeof d?.companyLogo?.link === 'string' && d.companyLogo.link.startsWith('data:image/') ? d.companyLogo.link : null;

  Object.assign(ctx.values, {
    'day.number': d?.reportNumber != null ? String(d.reportNumber) : '', 'day.date': day, 'day.revision': d?.revision || '',
    'day.projectName': d?.projectName || ctx.values['inspection.name'] || '', 'day.projectLocation': d?.projectLocation || ctx.values['site.location'] || '',
    'day.clientName': d?.clientName || ctx.values['client.name'] || '', 'day.description': d?.projectDescription || '',
    'day.workPermit': d?.workPermitNo || '', 'day.workSite': d?.workSite || '', 'day.location': d?.location || '',
    'day.personnelName': d?.personnelName || '', 'day.personnelCompany': d?.personnelCompany || '', 'day.personnelPosition': d?.position || '',
    'day.weather': paragraphs(d?.weatherConditions), 'day.progress': paragraphs(d?.dailyProgressAchieved), 'day.next24h': paragraphs(d?.next24HourPlanning),
    'day.comments': paragraphs(d?.comments), 'day.safetyIncidents': paragraphs(d?.safetyIncidents), 'day.nearMisses': paragraphs(d?.nearMisses),
    'day.safetyNotes': paragraphs(d?.safetyNotes), 'day.totalHours': crew.length ? hours : null, 'day.findings': ofDay.length,
    'day.findingsLink': link, 'day.findingsQr': link ? qrDataUri(link) : null,
    'day.author': await who(d?.createdBy), 'day.reviewer': await who(d?.reviewer), 'day.reviewed': dayOf(d?.reviewDate),
    'day.approver': await who(d?.approver), 'day.approved': dayOf(d?.approveDate), 'day.status': dailyStatus(d), 'day.logo': logoOf,
    ...x.values,
  });
  ctx.types = { ...(ctx.types || {}), ...x.types };
  ctx.collections = {
    ...ctx.collections,
    timeLog: (Array.isArray(d?.timeLogs) ? d!.timeLogs : []).map((r: any) => ({ time: r?.time || '', description: r?.description || '', comment: r?.comment || r?.comments || '' })),
    crew, dayFindings: [...groups.values()].sort((a, b) => (b.severity || 0) - (a.severity || 0) || String(a.class).localeCompare(String(b.class))),
    attention: attention as Record<string, any>[],
  };
  return ctx;
}
