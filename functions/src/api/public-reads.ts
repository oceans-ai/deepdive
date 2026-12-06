/**
 * The public API's reads (integrations plan I1; docs/API.md, /v1/openapi.json): sites, assets, tags, inspections,
 * findings and the sealed report, in stable shapes (public-views.ts), for scripts and systems. The app itself reads
 * over the live connection. Lists are paged: limit (100; up to 500) and cursor (the last id handed back); each answer
 * { items, cursor, more }. Only what the caller may see.
 *
 *   GET /v1/orgs/:orgId/sites                       the organisation's sites (owned or worked at)
 *   GET /v1/orgs/:orgId/assets?siteId=&assetClass=  its assets
 *   GET /v1/assets/:id                              one asset
 *   GET /v1/assets/:id/tags                         its tags (components, areas, modules…)
 *   GET /v1/assets/:id/inspections                  its inspections, the latest first by date
 *   GET /v1/inspections/:id                         one inspection
 *   GET /v1/inspections/:id/findings                its findings, as the caller may see them (a client: those checked;
 *                                                   an amendment open: as sealed)
 *   GET /v1/inspections/:id/reports/final           the sealed report: its revision, fingerprint, verify code and PDF
 *                                                   (base64; ?format=pdf: the file itself)
 */
import { Router } from 'express';
import { AccessError, can, canReadAsset, canReadProject } from '../access';
import { assetView, findingView, inspectionView, isoOf, pageOf, siteView, tagView } from '../public-views';
import { handler } from './http';
import { sealedReader } from './seals';
import { Doc, Store } from './store';

const fail = (status: number, m: string) => new AccessError(status, m);
const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9_.:@~-]{1,300}$/.test(v);
const live = (d: Doc | null) => !!d && !d.deleted;

export function publicReadRoutes(store: Store): Router {
  const r = Router();

  async function asset(uid: string, id: string) {
    const a = okId(id) ? await store.records.get('assets', id) : null;
    if (!live(a) || !(await canReadAsset(a, uid))) { throw fail(404, 'Not found'); }
    return a!;
  }
  async function inspection(uid: string, id: string) {
    const p = okId(id) ? await store.records.get('projects', id) : null;
    if (!live(p) || !(await canReadProject(p, uid))) { throw fail(404, 'Not found'); }
    return p!;
  }
  const ofOrg = async (kind: 'sites' | 'assets', orgId: string) => {
    const lists = await Promise.all([store.records.list(kind, { domain: orgId }), store.records.list(kind, { ownerOrg: orgId })]);
    const seen = new Map<string, Doc>();
    lists.flat().forEach(d => { if (live(d)) { seen.set(d.id, d); } });
    return [...seen.values()];
  };
  async function filterAsync<T>(items: T[], ok: (x: T) => Promise<boolean>): Promise<T[]> {
    const keep = await Promise.all(items.map(ok));
    return items.filter((_, i) => keep[i]);
  }

  r.get('/v1/orgs/:orgId/sites', handler(async (req: any, res) => {
    const uid = res.locals.uid;
    const sites = await filterAsync(await ofOrg('sites', String(req.params.orgId)), s => can(uid, 'view', { site: s }));
    const page = pageOf(sites, req.query);
    res.json({ ...page, items: page.items.map(siteView) });
  }));

  r.get('/v1/orgs/:orgId/assets', handler(async (req: any, res) => {
    const uid = res.locals.uid;
    const siteId = req.query.siteId ? String(req.query.siteId) : null, cls = req.query.assetClass ? String(req.query.assetClass) : null;
    const wanted = (await ofOrg('assets', String(req.params.orgId)))
      .filter(a => (!siteId || a.siteId === siteId) && (!cls || (a.assetClass || a.assetType) === cls));
    const page = pageOf(await filterAsync(wanted, a => canReadAsset(a, uid)), req.query);
    res.json({ ...page, items: page.items.map(assetView) });
  }));

  r.get('/v1/assets/:id', handler(async (req: any, res) => { res.json(assetView(await asset(res.locals.uid, req.params.id))); }));

  r.get('/v1/assets/:id/tags', handler(async (req: any, res) => {
    const a = await asset(res.locals.uid, req.params.id);
    const page = pageOf((await store.records.list('asset_tags', { assetId: a.id })).filter(live), req.query);
    res.json({ ...page, items: page.items.map(tagView) });
  }));

  r.get('/v1/assets/:id/inspections', handler(async (req: any, res) => {
    const uid = res.locals.uid;
    const a = await asset(uid, req.params.id);
    const all = await filterAsync((await store.records.list('projects', { assetId: a.id })).filter(live), p => canReadProject(p, uid));
    const page = pageOf(all, req.query);
    res.json({ ...page, items: page.items.map(inspectionView).sort((x, y) => String(y.date || '').localeCompare(String(x.date || ''))) });
  }));

  r.get('/v1/inspections/:id', handler(async (req: any, res) => { res.json(inspectionView(await inspection(res.locals.uid, req.params.id))); }));

  r.get('/v1/inspections/:id/findings', handler(async (req: any, res) => {
    const uid = res.locals.uid;
    const p = await inspection(uid, req.params.id);
    const seen = sealedReader(store, uid);
    const raw = await store.listFindings({ projectId: p.id });
    const shown = (await Promise.all(raw.map(seen.one))).filter(Boolean) as Doc[];
    shown.push(...await seen.removed(p.id, new Set(raw.map((f: any) => f.id))));
    const page = pageOf(shown.filter(f => !f.deleted), req.query);
    const tags = new Map<string, Doc | null>();
    res.json({ ...page, items: await Promise.all(page.items.map(f => findingView(store, f, tags))) });
  }));

  r.get('/v1/inspections/:id/reports/final', handler(async (req: any, res) => {
    const uid = res.locals.uid;
    const p = await inspection(uid, req.params.id);
    if (!p.sealed?.reportId) { throw fail(404, 'Not sealed yet: no final report'); }
    const rep = await store.records.get('reports', p.sealed.reportId);
    const { pdf } = require('./html-reports');
    let file: any;
    try { file = await pdf(store, uid, p.sealed.reportId, 'final'); } catch (e: any) {
      if (e?.status === 409 || /not issued/i.test(e?.message || '')) { throw fail(404, 'The sealed report has no issued PDF (a report made outside deepdive?)'); }
      throw e;
    }
    if (req.query.format === 'pdf') {
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', `attachment; filename="${String(file.name || 'report').replace(/[^\w .-]+/g, '_')}.pdf"`);
      res.set('X-Content-SHA256', file.hash || '');
      res.send(Buffer.from(file.pdf, 'base64'));
      return;
    }
    res.json({ inspectionId: p.id, reportId: p.sealed.reportId, revision: rep?.final?.revision ?? p.sealed.revision, issuedAt: isoOf(rep?.final?.issuedAt),
               sha256: file.hash || null, verifyCode: rep?.verifyCode || null, superseded: !!file.superseded, name: file.name || null, pdf: file.pdf });
  }));

  return r;
}
