/**
 * Checks of the permission engine (permissions.ts) through access.ts, on made-up records in memory:
 *
 *  Stored grants: inheritance down the scope tree, dates, ended memberships,
 *     engagements (ceiling, scopes, dates), administer for one area, no escalation, separation of duties.
 *
 *   docker run --rm -v "$PWD/functions:/f:ro" -w /f node:22-bookworm-slim node lib/identity/selftest.js
 */
import * as access from '../access';
import { FunctionalRole, Grant, whyNotGrant, whyNotSign, chainOf } from './permissions';
import { PACKS } from './packs';

let failed = 0, total = 0;
const check = (what: string, ok: any) => { total++; if (!ok) { failed++; } console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`); };

function memorySource(records: Record<string, Record<string, any>>): access.IdentitySource {
  const all = (k: string) => Object.entries(records[k] || {}).map(([id, d]) => ({ id, ...d }));
  return {
    org: async id => records.organisations?.[id] ? { id, ...records.organisations[id] } : null,
    grantsOf: async uid => all('role_grants').filter(g => g.uid === uid),
    membershipsOf: async uid => all('memberships').filter(m => m.uid === uid),
    record: async (kind, id) => records[kind]?.[id] ? { id, ...records[kind][id] } : null,
    engagementsOf: async id => all('engagements').filter(e => e.enterprise === id),
    projectsOfAsset: async id => all('projects').filter(p => p.assetId === id),
    revealsOf: async uid => all('history_reveals').filter(r => r.uid === uid),
  };
}


// ---------- stored grants
async function storedGrants() {
  console.log('Stored grants');
  const day = 86400000, now = Date.now(), past = new Date(now - 10 * day), soon = new Date(now + 10 * day), gone = new Date(now - day);
  const pack = PACKS.generic.roles;
  const role = (key: string) => pack.find(r => r.key === key)!;
  const roles: any = {};
  pack.forEach(r => roles[`r-${r.key}`] = { ...r, orgId: 'ent' });
  const recs: Record<string, Record<string, any>> = {
    organisations: { ent: { accessModel: 'grants', roles: { stale: 'owner' } }, ven: { accessModel: 'grants' },
                     managed: { accessModel: 'grants', managedBy: 'ent' }, client2: { accessModel: 'grants', managedBy: 'ven' } },
    functional_roles: { ...roles, 'r-ven-inspector': { ...role('inspector'), orgId: 'ven' } },
    memberships: {
      'm-admin': { uid: 'admin', orgId: 'ent', start: past }, 'm-ao': { uid: 'ao', orgId: 'ent', start: past },
      'm-insp': { uid: 'insp', orgId: 'ent', start: past }, 'm-left': { uid: 'left', orgId: 'ent', start: past, end: gone },
      'm-std': { uid: 'std', orgId: 'ent', start: past }, 'm-vstaff': { uid: 'vstaff', orgId: 'ven', start: past },
      'm-vlate': { uid: 'vlate', orgId: 'ven', start: past }, 'm-siteq': { uid: 'siteq', orgId: 'ent', start: past },
      'm-guest': { uid: 'guest', orgId: 'ent', type: 'guest', start: past },
    },
    sites: { st1: { domain: 'ent' } },
    assets: { s1: { domain: 'ent', siteId: 'st1' }, s2: { domain: 'ent' } },
    engagements: {
      'e-on': { enterprise: 'ent', vendor: 'ven', scopes: [{ kind: 'asset', id: 's1' }], ceiling: ['view', 'contribute'], start: past, end: soon },
      'e-all': { enterprise: 'client2', vendor: 'ven', scopes: [{ kind: 'org', id: 'client2' }], ceiling: ['view', 'contribute', 'review', 'manage-access'], allStaff: true, start: past },
      'e-over': { enterprise: 'ent', vendor: 'ven', scopes: [{ kind: 'asset', id: 's1' }], ceiling: ['view', 'contribute'], start: past, end: gone },
    },
    role_grants: {
      g1: { uid: 'admin', membershipId: 'm-admin', roleId: 'r-org-admin', scope: { kind: 'org', id: 'ent' } },
      g2: { uid: 'ao', membershipId: 'm-ao', roleId: 'r-accountable-owner', scope: { kind: 'asset', id: 's1' } },
      g3: { uid: 'insp', membershipId: 'm-insp', roleId: 'r-inspector', scope: { kind: 'inspection', id: 'p1' } },
      g4: { uid: 'insp', membershipId: 'm-insp', roleId: 'r-viewer', scope: { kind: 'asset', id: 's2' }, end: gone },
      g5: { uid: 'left', membershipId: 'm-left', roleId: 'r-integrity-engineer', scope: { kind: 'org', id: 'ent' } },
      g6: { uid: 'std', membershipId: 'm-std', roleId: 'r-standards-admin', scope: { kind: 'org', id: 'ent' } },
      g7: { uid: 'vstaff', membershipId: 'm-vstaff', roleId: 'r-integrity-engineer', scope: { kind: 'asset', id: 's1' }, engagementId: 'e-on' },
      g8: { uid: 'vstaff', membershipId: 'm-vstaff', roleId: 'r-viewer', scope: { kind: 'asset', id: 's2' }, engagementId: 'e-on' },
      g10: { uid: 'siteq', membershipId: 'm-siteq', roleId: 'r-quality-checker', scope: { kind: 'site', id: 'st1' } },
      g12: { uid: 'vstaff', membershipId: 'm-vstaff', roleId: 'r-ven-inspector', scope: { kind: 'org', id: 'ven' } },
      g11: { uid: 'guest', membershipId: 'm-guest', roleId: 'r-technician', scope: { kind: 'inspection', id: 'p1' } },
      g9: { uid: 'vlate', membershipId: 'm-vlate', roleId: 'r-inspector', scope: { kind: 'asset', id: 's1' }, engagementId: 'e-over' },
    },
  };
  access.useIdentityFrom(memorySource(recs));
  const s1 = { id: 's1', domain: 'ent', siteId: 'st1', users: ['stale'] }, s2 = { id: 's2', domain: 'ent' };
  const p1 = { id: 'p1', domain: 'ent', assetId: 's1', people: { stale: { role: 'owner' } } }, p2 = { id: 'p2', domain: 'ent', assetId: 's1' };
  const perms = async (u: string, t: access.Target) => (await access.permissionsFor(u, t)).sort().join(',');

  check('the Organisation Admin administers and manages access, and nothing else (admin is not approver)',
        await perms('admin', { orgId: 'ent' }) === 'administer,manage-access' && !(await access.canReadAsset(s1, 'admin')));
  check('the Accountable Owner\'s grant on asset 1 covers the asset and its inspections',
        await perms('ao', { asset: s1 }) === 'approve,manage-access,review,view' && await perms('ao', { project: p2 }) === 'approve,manage-access,review,view');
  check('but not asset 2 or the organisation', !(await access.canReadAsset(s2, 'ao')) && !(await access.can('ao', 'view', { orgId: 'ent' })));
  check('an Inspector on inspection 1 works on it, and not on the asset above it or another inspection',
        await access.canEditProject(p1, 'insp') && !(await access.canReadAsset(s1, 'insp')) && !(await access.canReadProject(p2, 'insp')));
  check('a grant on a site covers its assets and their inspections (the asset read for its site), not other assets',
        await perms('siteq', { asset: s1 }) === 'review,view' && await perms('siteq', { project: p2 }) === 'review,view'
        && await perms('siteq', { site: { id: 'st1', domain: 'ent' } }) === 'review,view' && !(await access.canReadAsset(s2, 'siteq')));
  check('an ended grant gives nothing (Viewer on asset 2, ended yesterday)', !(await access.canReadAsset(s2, 'insp')));
  check('an ended membership gives nothing (an Integrity Engineer who left)', !(await access.canReadAsset(s1, 'left')) && !(await access.isStaffIn('ent', 'left')));
  check('today\'s fields no longer count once moved to grants (an old owner, asset user and team owner)',
        !(await access.canReadAsset(s1, 'stale')) && !(await access.canEditProject(p1, 'stale')) && !(await access.isManagerOf({ domain: 'ent' }, 'stale')));
  check('a Standards Admin administers the standards, not the rest',
        await access.can('std', 'administer', { orgId: 'ent' }, 'standards') && !(await access.can('std', 'administer', { orgId: 'ent' }, 'roles'))
        && !(await access.isManagerOf({ domain: 'ent' }, 'std')));
  check('vendor staff get only what the engagement allows (Integrity Engineer capped to view and contribute)',
        await perms('vstaff', { asset: s1 }) === 'contribute,view');
  check('and only inside its scopes (a grant on asset 2 gives nothing)', !(await access.canReadAsset(s2, 'vstaff')));
  check('an ended engagement gives nothing', !(await access.canReadAsset(s1, 'vlate')));
  check('members are staff; vendor staff aren\'t the enterprise\'s', await access.isStaffIn('ent', 'insp') && !(await access.isStaffIn('ent', 'vstaff')));
  check('roleIn reads the permissions at the organisation (admin; a member with no organisation-wide role: viewer)',
        await access.roleIn('ent', 'admin') === 'admin' && await access.roleIn('ent', 'insp') === 'viewer' && await access.roleIn('ent', 'vstaff') === null);

  console.log('Owners, managed organisations, guests');
  const worked = { id: 'w1', domain: 'ven', ownerOrg: 'ent' };   // an enterprise's asset in its vendor's workspace
  check('a record is checked in the organisation that owns it (ownerOrg), not its workspace',
        await perms('ao', { asset: { ...worked, id: 's1' } }) === 'approve,manage-access,review,view' && !(await access.canReadAsset(worked, 'vstaff2')));
  check('and its owner\'s administrators manage it', await access.isManagerOf(worked, 'admin') && !(await access.isManagerOf(worked, 'insp')));
  check('a managed organisation\'s vendor administrators act for it (administer, manage access), others don\'t',
        await perms('admin', { orgId: 'managed' }) === 'administer,manage-access' && await perms('insp', { orgId: 'managed' }) === '');
  check('a Standards Admin of the vendor doesn\'t', await perms('std', { orgId: 'managed' }) === '');
  const c2asset = { id: 'c2a', domain: 'ven', ownerOrg: 'client2' };
  check('an engagement of all a vendor\'s staff: each reaches the enterprise with their own organisation-wide roles, within its ceiling',
        await perms('vstaff', { asset: c2asset }) === 'contribute,review,view' && !(await access.canReadAsset(c2asset, 'vlate'))
        && !(await access.canReadAsset(c2asset, 'insp')));
  check('a guest has their grant, and is no staff', await access.canEditProject(p1, 'guest') && !(await access.isStaffIn('ent', 'guest'))
        && await access.roleIn('ent', 'guest') === null && !(await access.canReadProject(p2, 'guest')));

  console.log('No escalation');
  const { chain: siteChain, grants: aoGrants } = await access.resolve('ao', { asset: s1 });
  const adminGrants = (await access.resolve('admin', { orgId: 'ent' })).grants;
  check('the Organisation Admin may grant any role, to someone else', whyNotGrant(adminGrants, 'admin', 'ao', role('integrity-engineer'), siteChain) === null);
  check('but not to themselves', !!whyNotGrant(adminGrants, 'admin', 'admin', role('integrity-engineer'), siteChain));
  check('the Accountable Owner may grant what they hold (Quality Checker) on their asset',
        whyNotGrant(aoGrants, 'ao', 'insp', role('quality-checker'), siteChain) === null);
  check('not what they don\'t (Inspector needs contribute)', /not contribute/.test(whyNotGrant(aoGrants, 'ao', 'insp', role('inspector'), siteChain) || ''));
  const site2 = chainOf({ orgId: 'ent', assetId: 's2' });
  check('and not outside their scope', !!whyNotGrant(aoGrants, 'ao', 'insp', role('viewer'), site2));
  const inspGrants = (await access.resolve('insp', { project: p1 })).grants;
  check('an Inspector manages no access', /manage access/.test(whyNotGrant(inspGrants, 'insp', 'ao', role('viewer'), chainOf({ orgId: 'ent', assetId: 's1', inspectionId: 'p1' })) || ''));
  const stdGrants = (await access.resolve('std', { orgId: 'ent' })).grants;
  check('a Standards Admin is no Organisation Admin: grants nothing', !!whyNotGrant(stdGrants, 'std', 'insp', role('viewer'), chainOf({ orgId: 'ent' })));

  const partAdmin: Grant[] = [{ scope: { kind: 'org', id: 'ent' }, permissions: ['administer', 'manage-access', 'view'], administerOnly: ['standards'], source: 'stored' }];
  check('administering standards with manage-access doesn\'t let anyone grant the Organisation Admin role (administer in full)',
        !!whyNotGrant(partAdmin, 'x', 'y', role('org-admin'), chainOf({ orgId: 'ent' }))
        && whyNotGrant(partAdmin, 'x', 'y', role('standards-admin'), chainOf({ orgId: 'ent' })) === null);
  check('and "my permissions" lists administer only when it is in full',
        !(await access.permissionsFor('std', { orgId: 'ent' })).includes('administer') && (await access.adminAreasFor('std', { orgId: 'ent' })).join() === 'standards');

    console.log('Separation of duties');
  check('the author can\'t approve their own item', !!whyNotSign('u1', { authors: ['u1'] }));
  check('someone else can', whyNotSign('u2', { authors: ['u1'] }) === null);
  check('a T3 item\'s second signer is someone else', !!whyNotSign('u2', { authors: ['u1'], signers: ['u2'] }, true));
}

function packShape() {
  console.log('The default pack');
  const r = (k: string) => PACKS.generic.roles.find(x => x.key === k) as FunctionalRole;
  check('Organisation Admin has no approval rights', !r('org-admin').permissions.some(p => p.startsWith('approve')));
  check('Accountable Owner is marked accountable; approving needs a qualification',
        r('accountable-owner').accountable && (r('accountable-owner').qualificationsFor || []).includes('approve'));
  check('every role key is unique', new Set(PACKS.generic.roles.map(x => x.key)).size === PACKS.generic.roles.length);
  const none: Grant[] = [];
  check('without grants nobody grants anything', !!whyNotGrant(none, 'x', 'y', r('viewer'), [{ kind: 'org', id: 'o' }]));
}

(async () => {
  await storedGrants();
  packShape();
  console.log(`\n${total - failed}/${total} checks passed\nRESULT: ${failed ? 'FAIL' : 'PASS'}`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
