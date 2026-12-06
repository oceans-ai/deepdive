/**
 * Activity as job handlers (handlers.ts explains how they run): the history of changes, comment notifications and the
 * daily summary, written against the store; the job queue runs them (jobs/worker.ts).
 *
 * History (audit/{id}), written here only: { domain, assetId, projectId, target: { type, id, label, item? }, action,
 * summary, changes, byUid, byName, at }. Notifications (notifications/{id}): { userId, type: mention | reply | change |
 * assigned, title, body, link, read, emailed, actorName, projectId, createdAt }, never to the person who acted. Email
 * follows users/{uid}.notifyEmail: 'each', 'daily' (the default: daily summary) or 'off'.
 */
import { Store } from '../api/store';
import { Handler, RecordChange } from './handlers';

type Change = { field: string, before: any, after: any };
const K = (k: string) => k as any;
/** The change a history entry comes from (I7): its entry's id is made from it, so a job run again writes it once. */
const changeOf = new (require('async_hooks').AsyncLocalStorage)();

const names = new Map<string, { name: string, at: number }>();
async function nameOf(store: Store, uid: string | null | undefined): Promise<string> {
  if (!uid) { return ''; }
  const hit = names.get(uid);
  if (hit && Date.now() - hit.at < 60000) { return hit.name; }
  const u = await store.user(uid);
  const n = u?.displayName || [u?.firstName || u?.fistName, u?.lastName].filter(Boolean).join(' ') || u?.email || '';
  names.set(uid, { name: n, at: Date.now() });
  return n;
}

/** "Corrosion in 2025 annual inspection", for history entries about same-defect links. */
async function findingName(store: Store, id: string | null | undefined): Promise<string> {
  if (!id) { return '—'; }
  const f = await store.records.get('findings', id);
  if (!f) { return 'a removed finding'; }
  const p = f.projectId ? await store.project(f.projectId) : null;
  return `${f.defectClass || 'Finding'} in ${p?.name || 'another inspection'}`;
}

const projectOf = (store: Store, projectId: string) => projectId ? store.project(projectId) : Promise.resolve(null);

async function record(store: Store, project: any, projectId: string, entry: { target: any, action: string, summary: string, changes?: Change[], byUid?: string | null, byName?: string }) {
  // not for an organisation that is gone (one removed whole: the sample organisation, sample/sample-org.ts)
  if (project?.domain && !(await store.records.get('organisations', project.domain).catch(() => null))) { return; }
  const data = { domain: project?.domain || null, assetId: project?.assetId || null, projectId, target: entry.target, action: entry.action,
                 summary: entry.summary, changes: entry.changes || [], byUid: entry.byUid || null, byName: entry.byName || '', at: store.now() };
  const c = changeOf.getStore();
  if (!c) { await store.records.add(K('audit'), data); return; }
  const { createHash } = require('crypto');
  const id = 'h' + createHash('sha256').update(JSON.stringify([c.kind, c.id, c.before ?? null, c.after ?? null, entry.action, entry.target?.id ?? null, entry.summary])).digest('hex').slice(0, 27);
  if (await store.records.get(K('audit'), id).catch(() => null)) { return; }      // the same change recorded already (a job run again)
  await store.records.create(K('audit'), id, data).catch(() => null);
}

const text = (v: any): string => v === null || v === undefined || v === '' ? '—'
  : Array.isArray(v) ? v.map(text).join(', ')
  : typeof v === 'object' && v.name ? String(v.name)                                                             // equipment used: its name
  : typeof v === 'object' && !v.toDate && !v.$time ? Object.keys(v).map(k => `${k} ${text(v[k])}`).join('; ') || '—'   // settings
  : typeof v === 'object' && v.$time ? String(v.$time).slice(0, 10)
  : typeof v === 'object' && v.toDate ? v.toDate().toISOString().slice(0, 10)
  : String(v);
const same = (a: any, b: any) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** A level's name in the inspection's class, e.g. "Severe" (or "level 3"). */
async function levelName(store: Store, projectId: string, cls: string, level: any): Promise<string> {
  if (!Number(level)) { return 'not set'; }
  const doc = (await store.records.list('tags', { projectId }))[0];
  const c = (doc?.tags || []).find((t: any) => t.tag === cls);
  const l = (c?.levels || []).find((x: any) => Number(x.level) === Number(level));
  return l?.title || l?.label || `level ${level}`;
}

async function tagNames(store: Store, assetId: string, ids: string[]): Promise<string> {
  if (!ids?.length) { return 'none'; }
  const tags = await store.records.list('asset_tags', { assetId });
  return ids.map(id => tags.find(t => t.id === id)?.name || 'a tag').sort().join(', ');
}

// ---------- notifications ----------

function linkPath(link: any): string {
  if (link?.assetId && !link?.projectId) { return `/dashboard/assets/${link.assetId}/${link.tab || 'overview'}`; }   // an asset's (after-event alerts)
  if (!link?.projectId) { return '/dashboard/home'; }
  const q = [link.item ? `item=${encodeURIComponent(link.item)}` : '', link.finding ? `finding=${encodeURIComponent(link.finding)}` : ''].filter(Boolean).join('&');
  return `/dashboard/projects/${link.projectId}/${link.tab || 'review'}${q ? '?' + q : ''}`;
}
function escapeHtml(s: string): string { return String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]); }

export async function notify(store: Store, uids: string[], n: { type: string, title: string, body: string, link: any, projectId: string, actorName: string }, exclude?: string | null) {
  const to = Array.from(new Set(uids.filter(u => u && u !== exclude)));
  const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
  for (const uid of to) {
    const user = (await store.user(uid)) || {};
    const pref = user.notifyEmail || 'daily';
    // emailed: false only while waiting for the daily summary
    await store.records.add(K('notifications'), { userId: uid, ...n, read: false, emailed: pref !== 'daily', createdAt: store.now() });
    if (pref === 'each' && user.email) {
      await store.records.add(K('mail'), { to: [user.email], message: { subject: n.title, html: `${escapeHtml(n.body)}${appUrl ? `<br><br><a href="${appUrl}${linkPath(n.link)}">Open it</a>` : ''}` } });
    }
  }
}

/** Who follows a finding: who marked it, who it is assigned to, who commented on it. */
async function findingWatchers(store: Store, f: any, findingId: string): Promise<string[]> {
  const commenters = (await store.records.list('comments', { projectId: f.projectId, 'target.id': findingId })).map(d => d.authorId);
  return [f.createdBy, f.assignedTo, ...commenters].filter(Boolean);
}

// ---------- findings ----------

export const auditFinding: Handler = {
  name: 'audit-finding', kind: 'findings', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const before: any = c.before, after: any = c.after, findingId = c.id;
    const f = after || before;
    if (!f?.projectId) { return; }
    const project = await projectOf(store, f.projectId);
    const image = f.imageId ? await store.records.get('images', f.imageId) : null;
    const label = `${f.defectClass} on ${image?.fileName || (f.videoId ? 'a video' : 'an image')}`;
    const target = { type: 'finding', id: findingId, label, item: f.evidenceId || (f.imageId ? `images_${f.imageId}` : f.videoId ? `videos_${f.videoId}` : null) };
    const workspace = after?.updatedVia === 'workspace';
    const byName = workspace ? (after.updatedByName || await nameOf(store, after.updatedBy)) : after?.origin === 'thermal-scan' && !before ? 'Thermal scan'
      : after && !before && after.confidence != null ? 'AI' : after?.updatedVia === 'sync' ? 'Classic screen or AI' : '';
    let byUid = workspace ? after.updatedBy || null : null;
    if (!before) {
      await record(store, project, f.projectId, { target, action: 'created', byUid, byName,
        summary: `Marked ${f.defectClass}${f.severity ? ' (' + await levelName(store, f.projectId, f.defectClass, f.severity) + ')' : ''} on ${image?.fileName || 'an image'}` });
      return;
    }
    if (!after) {
      await record(store, project, f.projectId, { target, action: 'deleted', summary: `Removed ${label}`, byName: before.deletedByName || '' });
      await notify(store, await findingWatchers(store, before, findingId), { type: 'change', title: `${label} was removed`, body: `${label} was removed.`,
        link: { projectId: f.projectId, item: target.item }, projectId: f.projectId, actorName: '' });
      return;
    }
    // the annotation echoing a workspace edit changes nothing worth recording
    if (after.updatedVia === 'sync' && before.updatedVia === 'workspace') { return; }
    const changes: Change[] = [];
    if (!same(before.defectClass, after.defectClass)) { changes.push({ field: 'Class', before: before.defectClass, after: after.defectClass }); }
    if (Number(before.severity || 0) !== Number(after.severity || 0)) {
      changes.push({ field: 'Severity', before: await levelName(store, f.projectId, before.defectClass, before.severity), after: await levelName(store, f.projectId, after.defectClass, after.severity) });
    }
    if (!same(before.note || '', after.note || '')) { changes.push({ field: 'Note', before: text(before.note), after: text(after.note) }); }
    if (!same(before.geometry?.points, after.geometry?.points)) { changes.push({ field: 'Shape', before: before.geometry?.shape || '', after: 'moved or reshaped' }); }
    if (!same(before.reviewStatus || 'unreviewed', after.reviewStatus || 'unreviewed')) { changes.push({ field: 'Review', before: before.reviewStatus || 'unreviewed', after: after.reviewStatus || 'unreviewed' }); }
    if (!same(before.aiStatus, after.aiStatus)) { changes.push({ field: 'AI decision', before: text(before.aiStatus), after: text(after.aiStatus) }); }
    // its values (a pack's measurements on it: wall loss, area, depth…) and its measurements (I7)
    for (const k of new Set([...Object.keys(before.values || {}), ...Object.keys(after.values || {})])) {
      if (!same(before.values?.[k], after.values?.[k])) { changes.push({ field: `Value ${k}`, before: text(before.values?.[k]), after: text(after.values?.[k]) }); }
    }
    if (!same(before.measurements, after.measurements)) { changes.push({ field: 'Measurements', before: text(before.measurements), after: text(after.measurements) }); }
    if (!same(before.assignedTo, after.assignedTo)) { changes.push({ field: 'Assigned to', before: before.assignedToName || 'nobody', after: after.assignedToName || 'nobody' }); }
    if (!same([...(before.assetTagIds || [])].sort(), [...(after.assetTagIds || [])].sort())) {
      changes.push({ field: 'Tags', before: await tagNames(store, f.assetId, before.assetTagIds), after: await tagNames(store, f.assetId, after.assetTagIds) });
    }
    let linker = '';
    if (!same(before.sameAsId || null, after.sameAsId || null)) {
      changes.push({ field: 'Same defect as', before: await findingName(store, before.sameAsId), after: await findingName(store, after.sameAsId) });
      linker = after.linkedByName || ''; byUid = after.linkedBy || byUid;   // linkSameDefect (defects.ts) changed the chain
    }
    if (!changes.length) { return; }
    const summary = changes.map(x => `${x.field}: ${x.before} → ${x.after}`).join('; ');
    await record(store, project, f.projectId, { target, action: 'changed', summary, changes, byUid, byName: linker || byName || (await nameOf(store, after.updatedBy)) });
    // people following the finding hear about class, severity, review and assignment changes
    const link = { projectId: f.projectId, item: target.item, finding: findingId };
    if (after.assignedTo && after.assignedTo !== before.assignedTo) {
      await notify(store, [after.assignedTo], { type: 'assigned', title: `${byName || 'Someone'} assigned ${label} to you`, body: `${label} in ${project?.name || 'an inspection'} is assigned to you.`,
        link, projectId: f.projectId, actorName: byName }, byUid);
    }
    const notable = changes.filter(x => ['Class', 'Severity', 'Review'].includes(x.field));
    if (notable.length) {
      await notify(store, await findingWatchers(store, after, findingId), { type: 'change', title: `${byName || 'Someone'} changed ${label}`,
        body: notable.map(x => `${x.field}: ${x.before} → ${x.after}`).join('; '), link, projectId: f.projectId, actorName: byName }, byUid);
    }
  },
};

// ---------- images, videos ----------

export const auditEvidence: Handler = {
  name: 'audit-evidence', kind: 'evidence', on: ['update'],
  async run(store, c) {
    const before: any = c.before, after: any = c.after;
    if (!before || !after) { return; }
    const changes: Change[] = [];
    if (!same(before.reviewStatus || 'unreviewed', after.reviewStatus || 'unreviewed')) { changes.push({ field: 'Review', before: before.reviewStatus || 'unreviewed', after: after.reviewStatus || 'unreviewed' }); }
    if (!same([...(before.tagIds || [])].sort(), [...(after.tagIds || [])].sort())) {
      changes.push({ field: 'Tags', before: await tagNames(store, after.assetId, before.tagIds), after: await tagNames(store, after.assetId, after.tagIds) });
    }
    if (!same(before.narration?.text || '', after.narration?.text || '')) { changes.push({ field: 'Narration', before: text(before.narration?.text), after: text(after.narration?.text) }); }
    if (!same(before.scale?.mmPerPx, after.scale?.mmPerPx)) { changes.push({ field: 'Scale', before: before.scale?.mmPerPx ? `${before.scale.mmPerPx} mm/px` : 'not set', after: after.scale?.mmPerPx ? `${after.scale.mmPerPx} mm/px` : 'not set' }); }
    if (!changes.length) { return; }
    const manual = !same(before.manualTagIds, after.manualTagIds) || !same(before.excludedTagIds, after.excludedTagIds) || changes.some(x => x.field !== 'Tags');
    const byUid = manual ? after.updatedBy || null : null;
    const byName = after.narration?.byName && changes.some(x => x.field === 'Narration') ? after.narration.byName : manual ? await nameOf(store, after.updatedBy) : 'Label link';
    await record(store, await projectOf(store, after.projectId), after.projectId, {
      target: { type: after.kind === 'video' ? 'video' : 'image', id: c.id, label: after.title, item: c.id },
      action: 'changed', summary: changes.map(x => `${x.field}: ${x.before} → ${x.after}`).join('; '), changes, byUid, byName });
  },
};

async function auditFile(store: Store, kind: 'image' | 'video', id: string, before: any, after: any) {
  if (!before || !after || !after.projectId) { return; }
  const target = { type: kind, id: `${kind}s_${id}`, label: after.fileName || '', item: `${kind}s_${id}` };   // the evidence id
  const project = await projectOf(store, after.projectId);
  if (!before.deleted && after.deleted) {
    await record(store, project, after.projectId, { target, action: 'deleted', summary: `Deleted ${after.fileName || 'a file'}`, byUid: after.deletedBy, byName: await nameOf(store, after.deletedBy) });
  } else if (before.folderPath && after.folderPath && before.folderPath !== after.folderPath) {
    const set = await store.dataSet(after.folderPath);
    await record(store, project, after.projectId, { target, action: 'changed', summary: `Moved to ${set?.name || 'another data set'}`,
      changes: [{ field: 'Data set', before: (await store.dataSet(before.folderPath))?.name || '—', after: set?.name || '—' }],
      byUid: after.movedBy, byName: await nameOf(store, after.movedBy) });
  }
}

export const auditImage: Handler = { name: 'audit-image', kind: 'images', on: ['update'], run: (store, c) => auditFile(store, 'image', c.id, c.before, c.after) };
export const auditVideo: Handler = { name: 'audit-video', kind: 'videos', on: ['update'], run: (store, c) => auditFile(store, 'video', c.id, c.before, c.after) };

// ---------- data sets (kind 'datasets', named by their path projects/{id}/folders/{set}) ----------

export const auditDataSet: Handler = {
  name: 'audit-dataset', kind: 'datasets', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const before: any = c.before, after: any = c.after;
    const d = after || before;
    const projectId = String(c.id).split('/')[1];
    const project = await projectOf(store, projectId);
    const target = { type: 'dataset', id: c.id, label: d.name || 'Data set' };
    if (!before) { await record(store, project, projectId, { target, action: 'created', summary: `Made the data set ${d.name}`, byUid: d.createdBy, byName: d.createdByName || await nameOf(store, d.createdBy) }); return; }
    if (!after || (!before.deletedDate && after.deletedDate)) { await record(store, project, projectId, { target, action: 'deleted', summary: `Deleted the data set ${d.name}`, byUid: d.deletedBy, byName: await nameOf(store, d.deletedBy) }); return; }
    const changes: Change[] = [];
    if (!same(before.name, after.name)) { changes.push({ field: 'Name', before: before.name, after: after.name }); }
    if (!same(before.note || '', after.note || '')) { changes.push({ field: 'Note', before: text(before.note), after: text(after.note) }); }
    if (!same(before.conditions || {}, after.conditions || {})) {
      const cond = (o: any) => Object.keys(o || {}).sort().map(k => `${k} ${o[k]}`).join(', ') || 'none';
      changes.push({ field: 'Capture conditions', before: cond(before.conditions), after: cond(after.conditions) });
    }
    if (changes.length) {
      await record(store, project, projectId, { target, action: 'changed', summary: changes.map(x => `${x.field}: ${x.before} → ${x.after}`).join('; '), changes,
        byUid: after.updatedBy, byName: await nameOf(store, after.updatedBy) });
    }
  },
};

// ---------- the inspection: its classes and details ----------

export const auditClasses: Handler = {
  name: 'audit-classes', kind: 'tags', on: ['update'],
  async run(store, c) {
    const before: any[] = c.before?.tags || [], after: any[] = c.after?.tags || [];
    const projectId = c.after?.projectId;
    if (!projectId) { return; }
    const live = (l: any[]) => l.filter(x => x && x.status !== 'deleted');
    const out: string[] = [];
    let by: any = null;
    live(after).forEach(x => {
      const was = before.find(b => b.id === x.id && b.status !== 'deleted');
      if (!was) { out.push(`added ${x.tag}`); by = x.lastModifiedBy || by; return; }
      if (was.tag !== x.tag) { out.push(`renamed ${was.tag} to ${x.tag}`); by = x.lastModifiedBy || by; }
      if (!same((was.levels || []).map((l: any) => [l.level, l.title || l.label]), (x.levels || []).map((l: any) => [l.level, l.title || l.label]))) { out.push(`changed ${x.tag}'s levels`); by = x.lastModifiedBy || by; }
    });
    live(before).forEach(x => { if (!live(after).some(a => a.id === x.id)) { out.push(`removed ${x.tag}`); } });
    if (!out.length) { return; }
    await record(store, await projectOf(store, projectId), projectId, { target: { type: 'classes', id: c.id, label: 'Defect classes' }, action: 'changed',
      summary: out.join('; ').replace(/^./, ch => ch.toUpperCase()), byUid: by?.uid || null, byName: by?.displayName || by?.name || '' });
  },
};

export const auditInspection: Handler = {
  name: 'audit-inspection', kind: 'projects', on: ['update'],
  async run(store, c) {
    const before: any = c.before, after: any = c.after;
    if (!before || !after) { return; }
    const fields: [string, string][] = [['name', 'Name'], ['inspectionDate', 'Date'], ['inspectionEndDate', 'Until'], ['cameraModel', 'Camera'], ['device', 'Device'],
                                        ['methods', 'Methods'], ['settings', 'Settings'], ['equipment', 'Equipment'], ['maxTemperature', 'Normal up to (°C)'], ['inspectionType', 'Kind']];
    const changes: Change[] = fields.filter(([k]) => !same(before[k] ?? null, after[k] ?? null)).map(([k, l]) => ({ field: l, before: text(before[k]), after: text(after[k]) }));
    if (!same(before.projectScope || '', after.projectScope || '')) { changes.push({ field: 'Scope', before: '', after: 'changed' }); }
    const codes = (v: any) => (Array.isArray(v) ? v : []).map((s: any) => s?.code).filter(Boolean).join(', ');
    if (!same(codes(before.standards), codes(after.standards)) && Array.isArray(after.standards)) {
      changes.push({ field: 'Standards applied', before: codes(before.standards) || 'none', after: codes(after.standards) || 'none' });
    }
    if (!changes.length) { return; }
    await record(store, after, c.id, { target: { type: 'inspection', id: c.id, label: after.name || 'Inspection' }, action: 'changed',
      summary: changes.map(x => x.field === 'Scope' ? 'Scope changed' : `${x.field}: ${x.before} → ${x.after}`).join('; '), changes,
      byUid: after.lastUpdatedBy || null, byName: await nameOf(store, after.lastUpdatedBy) });
  },
};

// ---------- comments ----------

export const onComment: Handler = {
  name: 'on-comment', kind: 'comments', on: ['create'],
  async run(store, ch) {
    const c: any = ch.after;
    if (!c) { return; }
    const project = await projectOf(store, c.projectId);
    await record(store, project, c.projectId, { target: c.target, action: 'commented', summary: `Commented: ${String(c.text).slice(0, 140)}`, byUid: c.authorId, byName: c.authorName });
    const link = { projectId: c.projectId, item: c.target?.item || null, finding: c.target?.type === 'finding' ? c.target.id : null, tab: c.target?.item ? 'review' : 'activity' };
    const where = c.target?.label || 'an item';
    const short = String(c.text).length > 200 ? String(c.text).slice(0, 200) + '…' : String(c.text);
    // only people who may read the inspection are told: a mention never carries its text to anyone else (security review T9)
    const { canReadProject } = require('../access');
    const may = async (list: string[]) => (await Promise.all(list.map(async u => (await canReadProject(project, u).catch(() => false)) ? u : null))).filter(Boolean) as string[];
    const mentioned: string[] = await may(Array.from(new Set<string>(c.mentions || [])));
    await notify(store, mentioned, { type: 'mention', title: `${c.authorName} mentioned you on ${where}`, body: short, link, projectId: c.projectId, actorName: c.authorName }, c.authorId);
    // the others in the conversation, and people following a finding
    // (a comment on the inspection as a whole has no target: no thread to tell)
    const thread = c.target?.id ? (await store.records.list('comments', { projectId: c.projectId, 'target.id': c.target.id })).map(d => d.authorId) : [];
    let watchers: string[] = [];
    if (c.target?.type === 'finding') { const f = await store.records.get('findings', c.target.id); if (f) { watchers = [f.createdBy, f.assignedTo]; } }
    const others = await may(Array.from(new Set([...thread, ...watchers].filter(u => u && !mentioned.includes(u) && !(c.mentions || []).includes(u)))));
    await notify(store, others, { type: 'reply', title: `${c.authorName} commented on ${where}`, body: short, link, projectId: c.projectId, actorName: c.authorName }, c.authorId);
  },
};

// ---------- the daily summary ----------

/** Email each person who chose a daily summary what is waiting for them; how many summaries were sent. */
export async function sendDigests(store: Store): Promise<number> {
  const pending = await store.records.list(K('notifications'), { emailed: false });
  const byUser = new Map<string, any[]>();
  pending.forEach(n => byUser.set(n.userId, [...(byUser.get(n.userId) || []), n]));
  const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
  let sent = 0;
  for (const [uid, list] of Array.from(byUser.entries())) {
    const user = (await store.user(uid)) || {};
    if ((user.notifyEmail || 'daily') === 'daily' && user.email) {
      const rows = list.map(n => `<li><b>${escapeHtml(n.title)}</b><br>${escapeHtml(n.body)}${appUrl ? ` <a href="${appUrl}${linkPath(n.link)}">Open</a>` : ''}</li>`).join('');
      await store.records.add(K('mail'), { to: [user.email], message: { subject: `deepdive: ${list.length} ${list.length === 1 ? 'update' : 'updates'} for you`, html: `<ul>${rows}</ul>` } });
      sent++;
    }
    await store.records.updateMany(K('notifications'), list.map(n => n.id), { emailed: true });
  }
  return sent;
}

// ---------- UT readings and CML limits (I7) ----------

const reading = (r: any) => r ? `${r.value ?? '—'}${r.points && r.points.length > 1 ? ` (${r.points.join(', ')})` : ''}` : '—';
export const auditReading: Handler = {
  name: 'audit-reading', kind: 'ut_readings', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const before: any = c.before, after: any = c.after, r = after || before;
    if (!r?.projectId) { return; }
    const project = await projectOf(store, r.projectId);
    const tag = r.tagId ? await store.records.get('asset_tags', r.tagId).catch(() => null) : null;
    const target = { type: 'reading', id: c.id, label: `${tag?.name || 'A CML'} reading`, item: null };
    const by = after?.by || before?.by || null;
    const byName = by ? await nameOf(store, by) : '';
    if (!before) { await record(store, project, r.projectId, { target, action: 'created', byUid: by, byName, summary: `Thickness at ${tag?.name || 'a CML'}: ${reading(after)} mm` }); return; }
    if (!after) { await record(store, project, r.projectId, { target, action: 'deleted', byName: '', summary: `Thickness at ${tag?.name || 'a CML'} removed (was ${reading(before)} mm)` }); return; }
    if (same(before.value, after.value) && same(before.points, after.points) && same(before.note || '', after.note || '')) { return; }
    await record(store, project, r.projectId, { target, action: 'changed', byUid: by, byName, summary: `Thickness at ${tag?.name || 'a CML'}: ${reading(before)} → ${reading(after)} mm`,
      changes: [{ field: 'Reading', before: reading(before), after: reading(after) }, ...(!same(before.note || '', after.note || '') ? [{ field: 'Note', before: text(before.note), after: text(after.note) }] : [])] });
  },
};

/** A CML's nominal thickness or minimum changed: recorded on its asset (every inspection's remaining life follows it). */
export const auditCmlLimits: Handler = {
  name: 'audit-cml-limits', kind: 'asset_tags', on: ['update'],
  async run(store, c) {
    const before: any = c.before, after: any = c.after;
    if (!before || !after) { return; }
    const nb = before.nominals?.wallThickness ?? null, na = after.nominals?.wallThickness ?? null;
    const tb = before.limits?.wallThickness?.limit ?? null, ta = after.limits?.wallThickness?.limit ?? null;
    if (same(nb, na) && same(tb, ta)) { return; }
    const changes: Change[] = [];
    if (!same(nb, na)) { changes.push({ field: 'Nominal (mm)', before: text(nb), after: text(na) }); }
    if (!same(tb, ta)) { changes.push({ field: 'Minimum (tmin, mm)', before: text(tb), after: text(ta) }); }
    await record(store, { domain: after.domain || null, assetId: after.assetId || null }, '', {
      target: { type: 'cml', id: c.id, label: after.name || 'A CML', item: null }, action: 'changed', byUid: after.updatedBy || null,
      byName: after.updatedBy ? await nameOf(store, after.updatedBy) : '', summary: `${after.name || 'A CML'}: ${changes.map(x => `${x.field} ${x.before} → ${x.after}`).join('; ')}`, changes });
  },
};

/** The record-change handlers of this group (the daily summary is a scheduled job: worker.ts); each run with the change
 *  it follows, for its history entries' ids (record). */
export const ACTIVITY_HANDLERS: Handler[] = [auditFinding, auditEvidence, auditImage, auditVideo, auditDataSet, auditClasses, auditInspection, onComment,
  auditReading, auditCmlLimits].map(h => ({ ...h, run: (s: Store, c: RecordChange) => changeOf.run(c, () => h.run(s, c)) }));
