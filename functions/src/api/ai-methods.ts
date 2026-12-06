/**
 * Methods people define (the AI plan, step F3; ../ai-methods.ts evaluates them; docs/AI.md).
 *
 *   GET    /v1/orgs/:orgId/ai/methods              its methods: its staff
 *   POST   /v1/orgs/:orgId/ai/methods              a draft (name, description, scope, calculation, limit, action): its editors
 *   PATCH  /v1/orgs/:orgId/ai/methods/:id          changed: a draft stays one; an active one becomes a new draft (the
 *                                                  next version: it stops running until approved again)
 *   DELETE /v1/orgs/:orgId/ai/methods/:id          a draft or a retired one removed
 *   POST   /v1/orgs/:orgId/ai/methods/:id/try      tried on the organisation's history (each asset in scope, every visit):
 *                                                  { assets, hits, byYear, examples }; kept as the version's try: its editors
 *   POST   /v1/orgs/:orgId/ai/methods/:id/approve  active (its version tried first): its administrators; every asset in
 *                                                  scope analysed at once
 *   POST   /v1/orgs/:orgId/ai/methods/:id/retire   stopped, its open alerts resolved: its administrators
 *
 * Active methods run in each asset's analysis (api/progression.ts, the work queue): when its findings change, and every
 * night. Their hits at the asset's latest visit are alerts like progression's (with the method, its level, its reason).
 */
import { Router } from 'express';
import { AccessError, can, canEditInOrg, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { classOfAsset, measurementsOf } from '../packs';
import { additionsOfAsset } from './modules';
import { Method, evaluate, methodOf } from '../ai-methods';
import { forgetActiveMethods, queueProgression } from './progression';

const fail = (status: number, message: string) => new AccessError(status, message);
const MAX_ASSETS = 300;

/** An asset's live findings, its inspections' dates, its pack's measurements and its tags' names (for evaluating). */
export async function assetBasis(store: Store, asset: any) {
  const projects = (await store.records.list('projects', { assetId: asset.id })).filter((p: any) => !p.deleted);
  const date = new Map(projects.map((p: any) => [p.id, String(p.inspectionDate || '')] as [string, string]));
  const findings = (await store.records.list('findings', { assetId: asset.id }))
    .filter((f: any) => !f.deleted && f.status !== 'rejected' && date.has(f.projectId));
  const tags = new Map((await store.records.list('asset_tags', { assetId: asset.id })).map((t: any) => [t.id, String(t.name || '')] as [string, string]));
  const pack = measurementsOf(classOfAsset(asset), await additionsOfAsset(store, asset).catch(() => undefined as any));
  return { findings, dateOf: (id: string) => date.get(id) || '', pack, tagName: (id: string) => tags.get(id) || '' };
}

/** The organisation's active methods for a kind of asset. */
export async function activeMethods(store: Store, orgId: string | null, assetClass: string | null): Promise<any[]> {
  if (!orgId || !assetClass) { return []; }
  return (await store.records.list('ai_methods', { orgId })).filter((m: any) => m.status === 'active' && (m.scope?.assetClasses || []).includes(assetClass));
}

/** The assets of the organisation a method covers (by kind), at most MAX_ASSETS. */
async function assetsFor(store: Store, orgId: string, m: Method): Promise<any[]> {
  const all = (await store.records.list('assets', { domain: orgId })).filter((a: any) => !a.deleted && m.scope.assetClasses.includes(String(classOfAsset(a) || '')));
  return all.slice(0, MAX_ASSETS);
}

/** Each night: every asset an active method covers queued for analysis (the work queue spreads them out). */
export async function analyseNightly(store: Store): Promise<{ queued: number }> {
  const methods = (await store.records.list('ai_methods', { status: 'active' }));
  const done = new Set<string>();
  for (const m of methods) {
    for (const a of await assetsFor(store, m.orgId, methodOf(view(m)))) {
      if (done.has(a.id)) { continue; }
      done.add(a.id);
      await queueProgression(store, m.approvedBy || m.createdBy, a.id).catch(() => null);
    }
  }
  return { queued: done.size };
}

const view = (d: any) => ({ id: d.id, name: d.name, description: d.description || '', scope: d.scope, calculation: d.calculation, limit: d.limit, action: d.action,
                            status: d.status, version: d.version, createdBy: d.createdBy || null, approvedBy: d.approvedBy || null, approvedAt: d.approvedAt || null,
                            lastTry: d.lastTry || null });

export function aiMethodRoutes(store: Store): Router {
  const r = Router();
  const staff = async (orgId: string, uid: string) => { if (!(await isStaffIn(orgId, uid))) { throw fail(403, 'The organisation\'s staff see its methods'); } };
  const editor = async (orgId: string, uid: string) => { if (!(await canEditInOrg(orgId, uid))) { throw fail(403, 'The organisation\'s editors write its methods'); } };
  const admin = async (orgId: string, uid: string) => {
    if (!(await can(uid, 'administer', { orgId }, 'organisation'))) { throw fail(403, 'The organisation\'s administrators approve and retire its methods'); }
  };
  const method = async (orgId: string, id: string) => {
    const d = await store.records.get('ai_methods', id);
    if (!d || d.orgId !== orgId) { throw fail(404, 'No such method'); }
    return d;
  };
  const checked = (b: any) => { try { return methodOf(b); } catch (e: any) { throw fail(400, e.message); } };

  r.get('/v1/orgs/:orgId/ai/methods', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    const list = (await store.records.list('ai_methods', { orgId: req.params.orgId })).sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));
    res.json({ methods: list.map(view) });
  }));

  r.post('/v1/orgs/:orgId/ai/methods', handler(async (req: any, res) => {
    await editor(req.params.orgId, res.locals.uid);
    const m = checked(req.body || {});
    const id = await store.records.add('ai_methods', { ...m, orgId: req.params.orgId, status: 'draft', version: 1, createdBy: res.locals.uid, createdAt: store.now(),
                                                      history: [{ event: 'drafted', version: 1, by: res.locals.uid, at: store.now() }] });
    res.status(201).json(view({ ...m, id, status: 'draft', version: 1, createdBy: res.locals.uid }));
  }));

  r.patch('/v1/orgs/:orgId/ai/methods/:id', handler(async (req: any, res) => {
    await editor(req.params.orgId, res.locals.uid);
    const cur = await method(req.params.orgId, req.params.id);
    if (cur.status === 'retired') { throw fail(409, 'A retired method can\'t be changed'); }
    const m = checked({ ...view(cur), ...(req.body || {}), scope: { ...cur.scope, ...(req.body?.scope || {}) } });
    const version = cur.status === 'active' ? Number(cur.version || 1) + 1 : Number(cur.version || 1);
    await store.records.update('ai_methods', cur.id, c => ({ ...m, status: 'draft', version, lastTry: c.status === 'active' || JSON.stringify(m) !== JSON.stringify(methodOf(view(c))) ? null : c.lastTry,
      approvedBy: null, approvedAt: null, history: [...(c.history || []), { event: c.status === 'active' ? 'changed (new version, stopped until approved)' : 'changed', version, by: res.locals.uid, at: store.now() }] }));
    res.json(view({ ...cur, ...m, status: 'draft', version }));
  }));

  r.delete('/v1/orgs/:orgId/ai/methods/:id', handler(async (req: any, res) => {
    await editor(req.params.orgId, res.locals.uid);
    const cur = await method(req.params.orgId, req.params.id);
    if (cur.status === 'active') { throw fail(409, 'Retire an active method before removing it'); }
    await store.records.remove('ai_methods', cur.id);
    res.json({ ok: true });
  }));

  r.post('/v1/orgs/:orgId/ai/methods/:id/try', handler(async (req: any, res) => {
    await editor(req.params.orgId, res.locals.uid);
    const cur = await method(req.params.orgId, req.params.id);
    const m = methodOf(view(cur));
    const assets = await assetsFor(store, req.params.orgId, m);
    let hits = 0;
    const byYear: Record<string, number> = {}, byAsset: { assetId: string, assetName: string, hits: number }[] = [], examples: any[] = [];
    for (const a of assets) {
      const b = await assetBasis(store, a);
      const h = evaluate(m, b.findings, b.dateOf, b.pack, b.tagName, false);
      if (!h.length) { continue; }
      hits += h.length;
      byAsset.push({ assetId: a.id, assetName: a.assetName || '', hits: h.length });
      for (const x of h) {
        byYear[x.date.slice(0, 4)] = (byYear[x.date.slice(0, 4)] || 0) + 1;
        if (examples.length < 20) { examples.push({ ...x, assetId: a.id, assetName: a.assetName || '' }); }
      }
    }
    const result = { assets: assets.length, assetsHit: byAsset.length, hits, byYear, byAsset: byAsset.sort((x, y) => y.hits - x.hits).slice(0, 20), examples,
                     capped: assets.length >= MAX_ASSETS };
    await store.records.update('ai_methods', cur.id, c => ({ lastTry: { version: c.version, at: store.now(), by: res.locals.uid, hits, assetsHit: byAsset.length, assets: assets.length } }));
    res.json(result);
  }));

  r.post('/v1/orgs/:orgId/ai/methods/:id/approve', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    const cur = await method(req.params.orgId, req.params.id);
    if (cur.status !== 'draft') { throw fail(409, 'Only a draft is approved'); }
    if (!cur.lastTry || Number(cur.lastTry.version) !== Number(cur.version)) { throw fail(409, 'Try this version on your history first'); }
    forgetActiveMethods(req.params.orgId);
    await store.records.update('ai_methods', cur.id, c => ({ status: 'active', approvedBy: res.locals.uid, approvedAt: store.now(),
      history: [...(c.history || []), { event: 'approved', version: c.version, by: res.locals.uid, at: store.now() }] }));
    // every asset it covers analysed now (then whenever its findings change, and nightly)
    const assets = await assetsFor(store, req.params.orgId, methodOf(view(cur)));
    for (const a of assets) { await queueProgression(store, res.locals.uid, a.id).catch(() => null); }
    res.json({ ok: true, status: 'active', analysing: assets.length });
  }));

  r.post('/v1/orgs/:orgId/ai/methods/:id/retire', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    const cur = await method(req.params.orgId, req.params.id);
    await store.records.update('ai_methods', cur.id, c => ({ status: 'retired',
      history: [...(c.history || []), { event: 'retired', version: c.version, by: res.locals.uid, at: store.now() }] }));
    let resolved = 0;
    for (const a of await store.records.list('ai_alerts', { methodId: cur.id })) {
      if (a.status === 'open') { await store.records.update('ai_alerts', a.id, () => ({ status: 'resolved', resolvedAt: store.now() })); resolved++; }
    }
    res.json({ ok: true, status: 'retired', resolved });
  }));
  return r;
}
