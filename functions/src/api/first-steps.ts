/**
 * First steps (Home's checklist for a new organisation; help/articles/first-steps.md): from an empty platform to a first
 * report, each step ticked by what the organisation has, not by clicks:
 *
 *   packs        its industry packs (set when it is made, from its industry; changed on Admin › Industry packs)
 *   profile      a profile of its own (adopted from the library) active
 *   site         a site
 *   asset        an asset
 *   team         someone besides its first person (a second active member, or an invitation pending)
 *   inspection   an inspection
 *   data         data in an inspection (photos, video, a data set's files, or UT readings)
 *   finding      a finding
 *   report       a report made
 *
 *   GET /v1/orgs/:orgId/first-steps    its staff: { steps: [{ key, done }], done, total, hidden, assetId, projectId }
 *   PUT /v1/orgs/:orgId/first-steps    { hidden }: the person's own choice (users.firstStepsHidden[orgId])
 */
import { Router } from 'express';
import { AccessError, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';

const LIVE = `coalesce((data->>'deleted')::boolean, false) = false`;

export async function firstSteps(store: Store, orgId: string) {
  const { envDb } = require('../environment/env-db');
  const db = await envDb();
  const one = async (sql: string, params: any[]) => (await db.query(sql, params)).rows[0] || null;
  const has = async (kind: string) => !!(await one(`select 1 from records where kind = $1 and data->>'domain' = $2 and ${LIVE} limit 1`, [kind, orgId]));
  const inProjects = (kind: string) => one(`select 1 from records r where r.kind = $1 and coalesce((r.data->>'deleted')::boolean, false) = false and r.data->>'projectId' in
                                            (select id from records where kind = 'projects' and data->>'domain' = $2 and ${LIVE}) limit 1`, [kind, orgId]);
  const org: any = (await store.records.get('organisations', orgId)) || {};
  // someone besides its first person: two active members (or, before roles and grants, two people), or an invitation pending
  const members = Number((await one(`select count(distinct data->>'uid') as n from records where kind = 'memberships' and data->>'orgId' = $1 and data->>'status' = 'active'`, [orgId]))?.n || 0);
  const people = new Set<string>([...(org.memberIds || []), ...Object.keys(org.roles || {})]);
  const pending = !!(await one(`select 1 from records where kind = 'invitations' and data->>'orgId' = $1 and data->>'status' = 'pending' limit 1`, [orgId]));
  const firstAsset = await one(`select id from records where kind = 'assets' and data->>'domain' = $1 and ${LIVE} order by data->>'createdTime' limit 1`, [orgId]);
  const firstProject = await one(`select id from records where kind = 'projects' and data->>'domain' = $1 and ${LIVE} order by data->>'createdDate' limit 1`, [orgId]);
  const data = !!(await inProjects('images')) || !!(await inProjects('videos')) || !!(await inProjects('ut_readings')) || !!(await inProjects('evidence'));
  const steps = [
    // set when the organisation is made (its industry), changed on Admin › Industry packs
    { key: 'packs', done: Array.isArray(org.packs) && org.packs.length > 0 },
    { key: 'profile', done: !!(await one(`select 1 from records where kind = 'asset_profiles' and data->>'domain' = $1 and data->>'status' = 'active' limit 1`, [orgId])) },
    { key: 'site', done: await has('sites') },
    { key: 'asset', done: await has('assets') },
    { key: 'team', done: members > 1 || people.size > 1 || pending },
    { key: 'inspection', done: !!firstProject },
    { key: 'data', done: data },
    { key: 'finding', done: !!(await inProjects('findings')) },
    // a report made: not the report templates an inspection is given when it is made (isTemplate)
    { key: 'report', done: !!(await one(`select 1 from records r where r.kind = 'reports' and coalesce((r.data->>'isTemplate')::boolean, false) = false
                                          and coalesce((r.data->>'deleted')::boolean, false) = false and r.data->>'projectId' in
                                          (select id from records where kind = 'projects' and data->>'domain' = $1 and ${LIVE}) limit 1`, [orgId])) },
  ];
  return { packs: org.packs || [], steps, done: steps.filter(s => s.done).length, total: steps.length, assetId: firstAsset?.id || null, projectId: firstProject?.id || null };
}

export function firstStepsRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/orgs/:orgId/first-steps', handler(async (req: any, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw new AccessError(403, 'The organisation\'s staff see this'); }
    const me = await store.records.get('users', res.locals.uid).catch(() => null);
    res.json({ ...(await firstSteps(store, req.params.orgId)), hidden: !!me?.firstStepsHidden?.[req.params.orgId] });
  }));
  r.put('/v1/orgs/:orgId/first-steps', handler(async (req: any, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw new AccessError(403, 'The organisation\'s staff see this'); }
    const hidden = !!req.body?.hidden;
    await store.records.update('users', res.locals.uid, cur => ({ firstStepsHidden: { ...(cur.firstStepsHidden || {}), [req.params.orgId]: hidden } }));
    res.json({ hidden });
  }));
  return r;
}
