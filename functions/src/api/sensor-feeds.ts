/**
 * Many sensors at once and mapping templates (integrations plan I3; environment/sensor-feeds.ts; docs/SENSOR-FEEDS.md).
 *
 *   POST   /v1/orgs/:orgId/readings                 { readings: [{ source, t, v }] } | { series: [{ source, readings }] }
 *                                                   up to 50,000; each source tag finds its sensor [Professional+]
 *   GET    /v1/orgs/:orgId/sensor-sources/unknown   source tags that arrived matching no sensor (the last 30 days)
 *   GET    /v1/orgs/:orgId/sensor-templates         its templates
 *   POST   /v1/orgs/:orgId/sensor-templates         { name, assetClass?, model?, note?, sensors | csv }      administrators
 *   GET    /v1/sensor-templates/:id                 a template, with the assets it was applied to
 *   PUT    /v1/sensor-templates/:id                 the same fields                                          administrators
 *   DELETE /v1/sensor-templates/:id                 removed (its sensors stay)                               administrators
 *   POST   /v1/sensor-templates/:id/apply           { assets: [{ assetId, code? }], dryRun? }   what it makes and changes, per
 *                                                   asset; nothing while one row is wrong or the allowance would be passed
 */
import { Router } from 'express';
import { AccessError, can, canEditAsset, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { allowanceLeft, applyPlan, planTemplate, templateRows, unknownSources } from '../environment/sensor-feeds';

export const fail = (status: number, m: string, code?: string) => Object.assign(new AccessError(status, m), code ? { code } : {});
export const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/');
const text = (v: any, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const view = (t: any) => ({ id: t.id, orgId: t.orgId, name: t.name, assetClass: t.assetClass || null, model: t.model || '', note: t.note || '', sensors: t.sensors || [],
                            appliedTo: t.appliedTo || [], updatedAt: t.updatedAt || t.createdAt || null });


export function sensorFeedRoutes(store: Store): Router {
  const r = Router();
  const staff = async (orgId: string, uid: string) => {
    if (!okId(orgId) || !(await isStaffIn(orgId, uid))) { throw fail(403, 'Its people do this'); }
  };
  const admin = async (orgId: string, uid: string) => {
    if (!okId(orgId) || !(await can(uid, 'administer', { orgId }, 'organisation'))) { throw fail(403, 'Its administrators set up sensor templates'); }
  };
  const templateFor = async (id: string) => {
    const t = okId(id) ? await store.records.get('sensor_templates', id) : null;
    if (!t || t.deleted) { throw fail(404, 'No such template'); }
    return t;
  };

  // moved to the commercial module

  r.get('/v1/orgs/:orgId/sensor-sources/unknown', handler(async (req: any, res) => {
    await staff(String(req.params.orgId), res.locals.uid);
    res.json({ sources: await unknownSources(String(req.params.orgId)) });
  }));

  r.get('/v1/orgs/:orgId/sensor-templates', handler(async (req: any, res) => {
    const orgId = String(req.params.orgId);
    await staff(orgId, res.locals.uid);
    const list = (await store.records.list('sensor_templates', { orgId })).filter(t => !t.deleted).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    res.json({ templates: list.map(view), canEdit: await can(res.locals.uid, 'administer', { orgId }, 'organisation'), allowance: require('../environment/sensors').allowanceWire(await allowanceLeft(store, orgId)) });
  }));

  const fieldsOf = (b: any, cur: any = {}) => {
    const name = text(b?.name ?? cur.name, 120);
    if (!name) { throw fail(400, 'A name, e.g. Vestas V90 or String inverter block'); }
    let sensors = cur.sensors;
    if (b?.sensors !== undefined || b?.csv !== undefined || !cur.sensors) {
      try { sensors = templateRows(b); } catch (e: any) { throw fail(400, e.message); }
    }
    return { name, assetClass: b?.assetClass !== undefined ? (text(b.assetClass, 80) || null) : (cur.assetClass ?? null),
             model: b?.model !== undefined ? text(b.model, 120) : (cur.model || ''), note: b?.note !== undefined ? text(b.note, 2000) : (cur.note || ''), sensors };
  };
  r.post('/v1/orgs/:orgId/sensor-templates', handler(async (req: any, res) => {
    const orgId = String(req.params.orgId);
    await admin(orgId, res.locals.uid);
    const f = fieldsOf(req.body);
    const id = await store.records.add('sensor_templates', { ...f, orgId, appliedTo: [], createdBy: res.locals.uid, createdAt: store.now(), deleted: false });
    res.status(201).json({ template: view({ ...f, id, orgId }) });
  }));
  r.get('/v1/sensor-templates/:id', handler(async (req: any, res) => {
    const t = await templateFor(req.params.id);
    await staff(t.orgId, res.locals.uid);
    res.json({ template: view(t) });
  }));
  r.put('/v1/sensor-templates/:id', handler(async (req: any, res) => {
    const t = await templateFor(req.params.id);
    await admin(t.orgId, res.locals.uid);
    const f = fieldsOf(req.body, t);
    await store.records.update('sensor_templates', t.id, () => ({ ...f, updatedBy: res.locals.uid, updatedAt: store.now() }));
    res.json({ template: view({ ...t, ...f }) });
  }));
  r.delete('/v1/sensor-templates/:id', handler(async (req: any, res) => {
    const t = await templateFor(req.params.id);
    await admin(t.orgId, res.locals.uid);
    await store.records.update('sensor_templates', t.id, () => ({ deleted: true, deletedBy: res.locals.uid, deletedAt: store.now() }));
    res.json({ removed: true });
  }));

  r.post('/v1/sensor-templates/:id/apply', handler(async (req: any, res) => {
    const t = await templateFor(req.params.id);
    await staff(t.orgId, res.locals.uid);
    const list = Array.isArray(req.body?.assets) ? req.body.assets : Array.isArray(req.body?.assetIds) ? req.body.assetIds.map((assetId: any) => ({ assetId })) : null;
    if (!list?.length) { throw fail(400, 'assets: [{ assetId, code? }] (code: what {asset} stands for in its source tags; its code or name if left out)'); }
    if (list.length > 500) { throw fail(400, 'At most 500 assets at a time'); }
    const targets: any[] = [], problems: string[] = [];
    for (const x of list) {
      const asset = okId(x?.assetId) ? await store.records.get('assets', x.assetId) : null;
      if (!asset || asset.deleted) { problems.push(`${x?.assetId}: no such asset`); continue; }
      if (!(await canEditAsset(asset, res.locals.uid))) { problems.push(`${asset.assetName || asset.id}: not one you may edit`); continue; }
      if ((asset.domain || null) !== t.orgId) { problems.push(`${asset.assetName || asset.id}: not your organisation's (its sensors count against its own)`); continue; }
      const code = text(x.code, 120) || asset.code || asset.assetName || asset.id;
      targets.push({ asset, code });
    }
    const { plan, errors } = await planTemplate(store, t, targets);
    const all = [...problems, ...errors];
    const newOnes = plan.reduce((a: number, p: any) => a + p.make.length, 0);
    const al = await allowanceLeft(store, t.orgId);
    const tooMany = newOnes > al.allowed - al.used;
    const summary = plan.map((p: any) => ({ assetId: p.assetId, assetName: p.assetName, code: p.code, same: p.same,
      make: p.make.map((m: any) => ({ name: m.name, source: m.source, tag: m.tag })), change: p.change.map((c: any) => ({ id: c.id, name: c.name, source: c.source, fields: c.fields })) }));
    if (req.body?.dryRun || all.length || tooMany) {
      res.status(req.body?.dryRun ? 200 : 400).json({ made: 0, changed: 0, would: { make: newOnes, change: plan.reduce((a: number, p: any) => a + p.change.length, 0) },
        errors: all.slice(0, 200), allowance: al, plan: summary,
        ...(tooMany ? { message: `${newOnes} new sensors would pass your organisation's allowance (${al.used} of ${al.allowed} used)` }
          : all.length && !req.body?.dryRun ? { message: `${all.length} problem${all.length === 1 ? '' : 's'} to put right first: nothing was changed` } : {}) });
      return;
    }
    const done = await applyPlan(store, t, plan, res.locals.uid);
    await store.records.update('sensor_templates', t.id, cur => {
      const had = new Map((cur.appliedTo || []).map((a: any) => [a.assetId, a]));
      targets.forEach(x => had.set(x.asset.id, { assetId: x.asset.id, assetName: x.asset.assetName || x.asset.id, code: x.code, at: new Date().toISOString() }));
      return { appliedTo: [...had.values()] };
    });
    res.json({ ...done, plan: summary });
  }));
  return r;
}
