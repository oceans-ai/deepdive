/**
 * The shared defect catalogue, each organisation's mapping to it, and its consent to shared training (the AI plan,
 * step F1; docs/AI.md).
 *
 * The catalogue is the library profiles' defect classes (the latest version of each library profile: its key, its
 * kinds of asset, its classes with their keys, names and methods). It is what shared models detect, so organisations'
 * findings can be pooled without mixing their standards:
 *   - an organisation's profile class maps to the catalogue class with the same key in the library profile its
 *     profile is based on; a class it added maps to the one an administrator says (or to none: then it stays in the
 *     organisation's own models only);
 *   - its severity levels map to the shared conditions (none, minor, moderate, severe) as its profile already says.
 *
 *   GET /v1/ai/catalogue                       the catalogue: signed in
 *   GET /v1/orgs/:orgId/ai/mapping             its profiles' classes and levels and what they map to: its staff
 *   PUT /v1/orgs/:orgId/ai/mapping             { profileKey, classKey, catalogueKey | null }: its administrators
 *   GET /v1/orgs/:orgId/ai/consent             { sharedTraining, by, at, history }: its staff
 *   PUT /v1/orgs/:orgId/ai/consent             { sharedTraining: boolean }: its administrators. Off unless turned on.
 *       On: its reviewed findings (whose classes map) may train the shared base model; off again: left out of the next
 *       version (one already released keeps what it learnt).
 */
import { Router } from 'express';
import { AccessError, can, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';

const fail = (status: number, message: string) => new AccessError(status, message);

export interface CatalogueProfile { key: string, title: string, version: number, assetClasses: string[], classes: { key: string, name: string, methods: string[] }[] }

/** The latest version of each library profile, as the catalogue. */
export async function catalogue(store: Store): Promise<CatalogueProfile[]> {
  const latest = new Map<string, any>();
  for (const p of await store.records.list('profile_library')) {
    if (!p?.key || p.withdrawn) { continue; }
    const cur = latest.get(p.key);
    if (!cur || Number(p.version) > Number(cur.version)) { latest.set(p.key, p); }
  }
  return [...latest.values()].sort((a, b) => String(a.key).localeCompare(String(b.key))).map(p => ({
    key: p.key, title: p.title || p.key, version: Number(p.version) || 1, assetClasses: p.assetClasses || [],
    classes: (p.defectClasses || []).map((c: any) => ({ key: c.key, name: c.name || c.key, methods: c.methods || [] })),
  }));
}

/** Where an organisation's class goes in the catalogue: the administrator's say, else the same key in its library profile. */
export function catalogueKeyOf(cat: CatalogueProfile[], profile: any, cls: any, overrides: Record<string, Record<string, string | null>> = {}):
  { key: string | null, how: 'set' | 'same key' | 'rolls up' | null } {
  const set = overrides?.[profile.key];
  if (set && Object.prototype.hasOwnProperty.call(set, cls.key)) { return { key: set[cls.key], how: set[cls.key] ? 'set' : null }; }
  const lib = cat.find(c => c.key === (profile.basedOn?.key || profile.key));
  if (lib?.classes.some(c => c.key === cls.key)) { return { key: cls.key, how: 'same key' }; }
  if (cls.rollsUpTo && lib?.classes.some(c => c.key === cls.rollsUpTo)) { return { key: cls.rollsUpTo, how: 'rolls up' }; }
  return { key: null, how: null };
}

export function aiCatalogueRoutes(store: Store): Router {
  const r = Router();
  const staff = async (orgId: string, uid: string) => { if (!(await isStaffIn(orgId, uid))) { throw fail(403, 'The organisation\'s staff see this'); } };
  const admin = async (orgId: string, uid: string) => {
    if (!(await can(uid, 'administer', { orgId }, 'organisation'))) { throw fail(403, 'The organisation\'s administrators decide this'); }
  };
  const org = async (orgId: string) => {
    const o = await store.records.get('organisations', orgId);
    if (!o) { throw fail(404, 'No such organisation'); }
    return o;
  };

  r.get('/v1/ai/catalogue', handler(async (_req: any, res) => { res.json({ catalogue: await catalogue(store) }); }));

  r.get('/v1/orgs/:orgId/ai/mapping', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    const o = await org(req.params.orgId);
    const cat = await catalogue(store);
    const profiles = (await store.records.list('asset_profiles', { domain: req.params.orgId })).filter((p: any) => !p.deleted && !p.archived);
    const latest = new Map<string, any>();
    for (const p of profiles) { const cur = latest.get(p.key); if (!cur || Number(p.version || 0) > Number(cur.version || 0)) { latest.set(p.key, p); } }
    const out = [...latest.values()].map(p => {
      const classes = (p.defectClasses || []).map((c: any) => {
        const m = catalogueKeyOf(cat, p, c, o.ai?.catalogueMap);
        return { key: c.key, name: c.name || c.key, methods: c.methods || [], catalogueKey: m.key, how: m.how };
      });
      return { profileKey: p.key, title: p.title || p.key, basedOn: p.basedOn || null, assetClasses: p.assetClasses || [],
               classes, unmapped: classes.filter((c: any) => !c.catalogueKey).length,
               levels: (p.severityScale?.levels || []).map((l: any) => ({ level: l.level, label: l.label, condition: l.condition })) };
    });
    res.json({ profiles: out });
  }));

  r.put('/v1/orgs/:orgId/ai/mapping', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    const b = req.body || {};
    const profileKey = String(b.profileKey || ''), classKey = String(b.classKey || '');
    const p = (await store.records.list('asset_profiles', { domain: req.params.orgId })).find((x: any) => x.key === profileKey && !x.deleted);
    if (!p || !(p.defectClasses || []).some((c: any) => c.key === classKey)) { throw fail(400, 'Which profile and class'); }
    const to = b.catalogueKey === null || b.catalogueKey === '' ? null : String(b.catalogueKey);
    if (to) {
      const lib = (await catalogue(store)).find(c => c.key === (p.basedOn?.key || p.key));
      if (!lib?.classes.some(c => c.key === to)) { throw fail(400, 'Not a class of the catalogue for this kind of asset'); }
    }
    await store.records.update('organisations', req.params.orgId, cur => ({
      ai: { ...(cur.ai || {}), catalogueMap: { ...(cur.ai?.catalogueMap || {}), [profileKey]: { ...(cur.ai?.catalogueMap?.[profileKey] || {}), [classKey]: to } } },
    }));
    res.json({ ok: true, profileKey, classKey, catalogueKey: to });
  }));

  r.get('/v1/orgs/:orgId/ai/consent', handler(async (req: any, res) => {
    await staff(req.params.orgId, res.locals.uid);
    const c = (await org(req.params.orgId)).ai?.consent || {};
    res.json({ sharedTraining: c.sharedTraining === true, by: c.by || null, at: c.at || null, termsVersion: c.termsVersion || null,
               terms: require('./legal').oceansTerms('shared-training')?.version || null, history: (c.history || []).slice(-20) });
  }));

  r.put('/v1/orgs/:orgId/ai/consent', handler(async (req: any, res) => {
    await admin(req.params.orgId, res.locals.uid);
    if (typeof req.body?.sharedTraining !== 'boolean') { throw fail(400, 'sharedTraining: true or false'); }
    const on = req.body.sharedTraining, at = store.now();
    // switching it on: the shared training terms accepted, as they are now (legal.ts); switching off needs nothing
    const terms = on ? require('./legal').acceptedOceans('shared-training', req.body?.acceptTerms, res.locals.uid) : null;
    const entry = { sharedTraining: on, by: res.locals.uid, at, ...(terms ? { termsVersion: terms.version } : {}) };
    await store.records.update('organisations', req.params.orgId, cur => {
      const c = cur.ai?.consent || {};
      return { ai: { ...(cur.ai || {}), consent: { ...entry, history: [...(c.history || []), entry].slice(-200) } } };
    });
    res.json({ sharedTraining: on });
  }));
  return r;
}
