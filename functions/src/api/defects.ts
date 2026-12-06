/**
 * Findings that are the same defect, and removing the scans' findings off the panels (defects.ts and plantmodules.ts
 * describe them), written against the store; the platform API serves them, and linkSameDefect, linkFindings and
 * removeOffPanelFindings are wrappers over the same code until the app has moved off them.
 *
 *   POST   /v1/defects/same        { findingId, sameAsId }   the same defect across inspections (sameAsId null: take it out)
 *   POST   /v1/defects/together    { findingIds, unlink? }   one defect in an inspection by two methods (a PV module)
 *   DELETE /v1/inspections/:id/off-panel-findings           the scans' unconfirmed findings off the panels
 *
 * A chain or group is read and written in one transaction, so two links at once can't leave it half written.
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { nameOf, projectFor } from './guards';
import { assertNotSealed } from './seals';

const fail = (status: number, message: string) => new AccessError(status, message);
interface F { id: string; data: any; date: string; }
interface By { uid: string; name: string; }

const iso = (v: any): string => {
  if (!v) { return ''; }
  if (typeof v.toDate === 'function') { return v.toDate().toISOString(); }
  const d = new Date(v.$time || (v._seconds != null ? v._seconds * 1000 : v));
  return isNaN(d.getTime()) ? '' : d.toISOString();
};

async function finding(store: Store, id: any): Promise<F> {
  if (typeof id !== 'string' || !id || id.includes('/')) { throw fail(400, 'A valid finding id is required'); }
  const data = await store.records.get('findings', id);
  if (!data) { throw fail(404, 'Finding not found'); }
  return { id, data, date: '' };
}

async function by(store: Store, uid: string): Promise<By> {
  return { uid, name: nameOf(await store.user(uid)) };
}

/** When a finding was found: its inspection's date (then when it was marked), for ordering a chain. */
async function dated(store: Store, list: F[]): Promise<F[]> {
  const dates = new Map<string, string>();
  for (const f of list) {
    const p = f.data.projectId;
    if (p && !dates.has(p)) { dates.set(p, (await store.project(p))?.inspectionDate || ''); }
    f.date = `${dates.get(p) || '9999'}|${iso(f.data.createdAt)}`;
  }
  return list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

async function chainOf(store: Store, f: F): Promise<F[]> {
  const head = f.data.defectId || f.id;
  const members = new Map<string, F>((await store.records.list('findings', { defectId: head })).map(d => [d.id, { id: d.id, data: d, date: '' }] as [string, F]));
  members.set(f.id, f);
  if (!members.has(head)) {
    const h = await store.records.get('findings', head);
    if (h) { members.set(head, { id: head, data: h, date: '' }); }
  }
  return Array.from(members.values());
}

/** Write a chain in order (a lone finding is no chain: its fields are cleared). */
async function writeChain(store: Store, list: F[], who: By): Promise<void> {
  const ordered = await dated(store, list);
  await store.records.transaction(async tx => {
    const now = await Promise.all(ordered.map(f => tx.get('findings', f.id)));
    ordered.forEach((f, i) => {
      if (!now[i]) { return; }                                         // removed meanwhile
      const defectId = ordered.length > 1 ? ordered[0].id : null;
      const sameAsId = ordered.length > 1 && i > 0 ? ordered[i - 1].id : null;
      if ((now[i]!.defectId || null) === defectId && (now[i]!.sameAsId || null) === sameAsId) { return; }
      tx.update('findings', f.id, { defectId, sameAsId, linkedBy: who.uid, linkedByName: who.name, linkedAt: store.now() });
    });
  });
}

/** The same defect across inspections (sameAsId null: the finding taken out of its chain). */
export async function linkSameDefect(store: Store, uid: string, findingId: any, sameAsId: any): Promise<{ defectId?: string }> {
  const who = await by(store, uid);
  const f = await finding(store, findingId);
  if (f.data.deleted) { throw fail(400, 'That finding has been removed'); }
  if (sameAsId == null) {
    await projectFor(store, f.data.projectId, uid, true);
    const rest = (await chainOf(store, f)).filter(x => x.id !== f.id);
    await writeChain(store, [f], who);
    if (rest.length) { await writeChain(store, rest, who); }
    return {};
  }
  const other = await finding(store, sameAsId);
  if (other.id === f.id) { throw fail(400, 'A finding cannot be linked to itself'); }
  if (other.data.assetId !== f.data.assetId) { throw fail(400, 'Both findings must be on the same asset'); }
  if (other.data.projectId === f.data.projectId) { throw fail(400, 'Link findings from different inspections'); }
  const [earlier, later] = await dated(store, [f, other]);
  await projectFor(store, later.data.projectId, uid, true);
  await projectFor(store, earlier.data.projectId, uid, false);
  const members = new Map<string, F>();
  [...await chainOf(store, f), ...await chainOf(store, other)].forEach(x => members.set(x.id, x));
  await writeChain(store, Array.from(members.values()), who);
  return { defectId: (await dated(store, Array.from(members.values())))[0].id };
}

const METHOD = (f: any) => f.method === 'thermal' || f.kind === 'thermal' || f.origin === 'thermal-scan' ? 'thermal' : 'visual';

/** A group's members: those listed by each finding's own group, and the findings themselves. */
async function groupOf(store: Store, list: F[]): Promise<F[]> {
  const ids = new Set<string>(list.map(f => f.id));
  list.forEach(f => (f.data.together?.ids || []).forEach((id: string) => ids.add(id)));
  const out: F[] = [];
  for (const id of Array.from(ids)) {
    const known = list.find(f => f.id === id);
    if (known) { out.push(known); continue; }
    const d = await store.records.get('findings', id);
    if (d && !d.deleted) { out.push({ id, data: d, date: '' }); }
  }
  return out;
}

async function writeGroup(store: Store, list: F[], who: By): Promise<void> {
  const ids = list.map(f => f.id).sort();
  await store.records.transaction(async tx => {
    const now = await Promise.all(list.map(f => tx.get('findings', f.id)));
    list.forEach((f, i) => {
      if (!now[i]) { return; }
      tx.update('findings', f.id, { together: list.length > 1 ? { id: ids[0], ids, by: who.uid, byName: who.name, at: store.now() } : null });
    });
  });
}

/** Findings of one inspection on the same PV module by different methods: one defect (unlink: the first taken out). */
export async function linkFindings(store: Store, uid: string, findingIds: any, unlink: any): Promise<{ ids?: string[] }> {
  const who = await by(store, uid);
  const ids: any[] = Array.isArray(findingIds) ? Array.from(new Set(findingIds)) : [];
  if (!ids.length || ids.length > 20) { throw fail(400, 'Say which findings (up to 20)'); }
  const list = await Promise.all(ids.map(id => finding(store, id)));
  if (list.some(f => f.data.deleted)) { throw fail(400, 'One of the findings has been removed'); }
  const projectId = list[0].data.projectId;
  if (list.some(f => f.data.projectId !== projectId)) { throw fail(400, 'Link findings of the same inspection'); }
  await projectFor(store, projectId, uid, true);
  if (unlink) {
    const f = list[0];
    const rest = (await groupOf(store, [f])).filter(x => x.id !== f.id);
    await writeGroup(store, [f], who);
    if (rest.length) { await writeGroup(store, rest, who); }
    return {};
  }
  if (list.length < 2) { throw fail(400, 'Link two findings or more'); }
  const module = (f: F) => f.data.module && !f.data.module.outside ? f.data.module.id : null;
  if (list.some(f => !module(f)) || new Set(list.map(module)).size > 1) { throw fail(400, 'Link findings on the same module of the plant layout'); }
  if (new Set(list.map(f => METHOD(f.data))).size < 2) { throw fail(400, 'Link findings of different methods (thermal and visual)'); }
  const members = await groupOf(store, list);
  if (members.some(f => f.data.projectId !== projectId)) { throw fail(400, 'Link findings of the same inspection'); }
  await writeGroup(store, members, who);
  return { ids: members.map(f => f.id).sort() };
}

/** The scans' unconfirmed findings off the panels (roads, soil, inverters) removed; those people marked, confirmed or
 *  reviewed stay. findingToAnnotation takes them out of their annotations. */
export async function removeOffPanelFindings(store: Store, uid: string, projectId: string): Promise<{ removed: number }> {
  if (!projectId) { throw fail(400, 'An inspection is required'); }
  assertNotSealed(await projectFor(store, projectId, uid, true), 'clearing findings off the panels');
  const off = (await store.records.list('findings', { projectId })).filter((f: Doc) =>
    f.module?.outside && f.origin === 'thermal-scan' && f.aiStatus !== 'accepted' && (f.reviewStatus || 'unreviewed') === 'unreviewed' && (Number(f.rev) || 0) <= 1);
  for (const f of off) { await store.records.remove('findings', f.id); }
  return { removed: off.length };
}

export function defectsRoutes(store: Store): { defects: Router, inspections: Router } {
  const defects = Router(), inspections = Router();
  defects.post('/same', handler(async (req, res) => {
    const out = await linkSameDefect(store, res.locals.uid, req.body?.findingId, req.body?.sameAsId);
    // the asset's progression measured again (the AI plan F2)
    const f = await store.records.get('findings', String(req.body?.findingId || '')).catch(() => null);
    if (f?.assetId) { await require('./progression').queueProgression(store, res.locals.uid, f.assetId).catch((e: any) => console.warn('progression', e?.message)); }
    res.json({ ok: true, ...out });
  }));
  defects.post('/together', handler(async (req, res) => { res.json({ ok: true, ...(await linkFindings(store, res.locals.uid, req.body?.findingIds, req.body?.unlink)) }); }));
  inspections.delete('/:id/off-panel-findings', handler(async (req, res) => { res.json(await removeOffPanelFindings(store, res.locals.uid, req.params.id)); }));
  return { defects, inspections };
}
