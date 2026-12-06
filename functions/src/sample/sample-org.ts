/**
 * The sample organisations (help and setup plan, step 5; decided 2026-11-30): optional, clearly labelled made-up
 * organisations to explore deepdive with before using one's own data, one per industry segment. Operators add each on
 * Operator › Installation, or on the first run (the samples of the industries chosen); each is removed with one click.
 *
 *   oil-gas      "Sample: Northwind Refining (made up)", Oil & gas and process: a refinery with a pressure vessel (V-101),
 *                process piping (P-2101) and a storage tank (T-301); visual inspections with openly licensed photos
 *                (profiles/sample/photos/credits.json; each photo's name carries its credit) and reviewed findings;
 *                UT campaigns two years apart at CMLs (corrosion rates, remaining life, the next measurement).
 *   renewables   "Sample: Westwind Renewables (made up)", Solar and Wind: a solar plant's block (aerial thermography and a
 *                visual inspection) and a wind farm's turbine (a drone blade inspection), their findings on generated
 *                illustrations (profiles/sample/illustrations; each captioned and named as an illustration, not a photo).
 *
 * Each is built by its own made-up member (builderOf: a member of that sample only), through the same functions the
 * API's routes use, as queued work (the findings come from the jobs worker); whoever added it joins it as its
 * administrator, to look around and invite others.
 *
 *   record installation/<recId(key)> { key, orgId, state: building | ready | failed, taskId, by, at, error? }
 */
import * as fs from 'fs';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { Store } from '../api/store';
import { AccessError, forget } from '../access';

const K = 'installation' as any;
const bad = (m: string) => new AccessError(400, m);
/** Its record (the first sample's kept its name, "sample") and its builder. */
const recId = (key: string) => key === 'oil-gas' ? 'sample' : `sample-${key}`;
export const builderOf = (key: string) => key === 'oil-gas' ? 'deepdive-sample' : `deepdive-sample-${key}`;

/** The samples' pictures: beside the library (LIBRARY_DIR, /profiles in the image), else the repository's profiles/. */
const sampleDir = (sub: string) => path.join(process.env.LIBRARY_DIR || path.resolve(__dirname, '..', '..', '..', 'profiles'), 'sample', sub);

// ---------------------------------------------------------------- what it holds

interface Photo { file: string; title: string; cls: string; level: number; component: string; note: string; box: [number, number, number, number]; illustration?: boolean }
interface Visit { name: string; date: string; type: string; photos: Photo[] }
interface Campaign { name: string; date: string; rows: { cml: string, component: string, nominal: number, tmin: number, reading: number }[] }
interface SampleAsset { key: string; name: string; assetClass: string; site: string; visits: Visit[]; campaigns: Campaign[] }
interface SampleSite { key: string; name: string; location: string; latitude: number; longitude: number }
interface Sample { key: string; name: string; label: string; packs: string[]; about: string; sites: SampleSite[]; assets: SampleAsset[] }

const OIL_GAS_ASSETS: SampleAsset[] = [
  { key: 'pressure-vessel', name: 'V-101 HP separator', assetClass: 'pressure-vessel', site: 'refinery',
    visits: [{ name: 'V-101 external inspection 2025', date: '2025-05-14', type: 'external-inspection', photos: [
      { file: 'c02.jpg', title: 'Shell coating breakdown', cls: 'External (atmospheric) corrosion', level: 2, component: 'Shell',
        note: 'Coating breakdown with surface rust on the lower shell; no measurable wall loss here. Recoat at the next shutdown.', box: [0.18, 0.2, 0.78, 0.82] },
      { file: 'c06.jpg', title: 'Nozzle N1 flange bolting', cls: 'External (atmospheric) corrosion', level: 3, component: 'Nozzles and manways',
        note: 'Heavy corrosion of the N1 flange bolts; section loss on two studs. Replace the bolting.', box: [0.3, 0.15, 0.72, 0.85] },
    ] }],
    campaigns: [
      { name: 'V-101 thickness survey 2023', date: '2023-06-10', rows: [
        { cml: 'S-01', component: 'Shell', nominal: 25, tmin: 18.5, reading: 23.9 }, { cml: 'S-02', component: 'Shell', nominal: 25, tmin: 18.5, reading: 23.6 },
        { cml: 'S-03', component: 'Shell', nominal: 25, tmin: 18.5, reading: 22.8 }, { cml: 'H-01', component: 'Heads', nominal: 26, tmin: 19, reading: 25.2 },
        { cml: 'N1-01', component: 'Nozzles and manways', nominal: 14, tmin: 9.5, reading: 12.6 }] },
      { name: 'V-101 thickness survey 2025', date: '2025-06-12', rows: [
        { cml: 'S-01', component: 'Shell', nominal: 25, tmin: 18.5, reading: 23.7 }, { cml: 'S-02', component: 'Shell', nominal: 25, tmin: 18.5, reading: 23.3 },
        { cml: 'S-03', component: 'Shell', nominal: 25, tmin: 18.5, reading: 21.6 }, { cml: 'H-01', component: 'Heads', nominal: 26, tmin: 19, reading: 25.1 },
        { cml: 'N1-01', component: 'Nozzles and manways', nominal: 14, tmin: 9.5, reading: 11.4 }] },
    ] },
  { key: 'process-piping', name: 'P-2101 crude overhead piping', assetClass: 'piping-system', site: 'refinery',
    visits: [{ name: 'P-2101 external visual 2026', date: '2026-04-20', type: 'external-visual', photos: [
      { file: 'c10.jpg', title: 'Pipe rack, external corrosion', cls: 'External (atmospheric) corrosion', level: 2, component: 'Pipe lines and spools',
        note: 'Patchy external corrosion along the spool in the rack; monitor at the next visual.', box: [0.1, 0.25, 0.9, 0.75] },
      { file: 'c05.jpg', title: 'Pitting at the 6 o\'clock position', cls: 'Pitting', level: 3, component: 'Pipe lines and spools',
        note: 'Pits up to an estimated 2 mm deep along the bottom of the line; UT scan the area.', box: [0.2, 0.3, 0.8, 0.7] },
      { file: 'c03.jpg', title: 'Reducer, internal wall loss', cls: 'General corrosion / wall loss', level: 3, component: 'Tees and reducers',
        note: 'Wall loss at the reducer seen at a flange break; added CML R-01 for the next survey.', box: [0.25, 0.2, 0.75, 0.8] },
    ] }],
    campaigns: [
      { name: 'P-2101 thickness survey 2024', date: '2024-04-08', rows: [
        { cml: 'P-01', component: 'Pipe lines and spools', nominal: 8.2, tmin: 4.8, reading: 7.6 }, { cml: 'P-02', component: 'Pipe lines and spools', nominal: 8.2, tmin: 4.8, reading: 7.4 },
        { cml: 'E-01', component: 'Bends and elbows', nominal: 8.2, tmin: 4.8, reading: 7.1 }] },
      { name: 'P-2101 thickness survey 2026', date: '2026-04-21', rows: [
        { cml: 'P-01', component: 'Pipe lines and spools', nominal: 8.2, tmin: 4.8, reading: 7.5 }, { cml: 'P-02', component: 'Pipe lines and spools', nominal: 8.2, tmin: 4.8, reading: 6.9 },
        { cml: 'E-01', component: 'Bends and elbows', nominal: 8.2, tmin: 4.8, reading: 6.2 }] },
    ] },
  { key: 'atmospheric-storage-tank', name: 'T-301 crude storage tank', assetClass: 'storage-tank', site: 'refinery',
    visits: [{ name: 'T-301 routine visual 2025', date: '2025-09-03', type: 'routine-visual', photos: [
      { file: 'c07.jpg', title: 'Shell courses, coating and rust', cls: 'Coating breakdown', level: 2, component: 'Shell courses',
        note: 'Coating peeling on the first and second shell courses with light rust; plan a recoat.', box: [0.05, 0.15, 0.95, 0.85] },
    ] }],
    campaigns: [] },
];

const RENEWABLES_ASSETS: SampleAsset[] = [
  { key: 'solar-pv-block', name: 'Block A', assetClass: 'solar-block', site: 'solar',
    visits: [
      { name: 'Block A aerial thermography 2026', date: '2026-06-18', type: 'aerial-thermography', photos: [
        { file: 'solar-hotspot.jpg', title: 'Hot cell, row 2 module 14', cls: 'Hot spot (cell)', level: 3, component: 'PV modules', illustration: true,
          note: 'A single cell far warmer than its neighbours under full sun; check the module and replace it if confirmed.', box: [0.623, 0.416, 0.703, 0.542] },
        { file: 'solar-diode.jpg', title: 'Warm substring, row 3 module 19', cls: 'Bypass diode fault', level: 2, component: 'PV modules', illustration: true,
          note: 'One third of the module uniformly warm: a bypass diode conducting. Check the junction box.', box: [0.274, 0.648, 0.317, 0.92] },
      ] },
      { name: 'Block A visual inspection 2026', date: '2026-06-19', type: 'visual-inspection', photos: [
        { file: 'solar-soiling.jpg', title: 'Soiling along the lower edge, row 2 module 10', cls: 'Soiling', level: 1, component: 'PV modules', illustration: true,
          note: 'Dust settled along the lower frame; include the row in the next cleaning round.', box: [0.161, 0.492, 0.273, 0.626] },
      ] },
    ], campaigns: [] },
  { key: 'wind-turbine', name: 'WTG-07', assetClass: 'wind-turbine', site: 'wind',
    visits: [{ name: 'WTG-07 drone blade inspection 2026', date: '2026-05-07', type: 'drone-blade-inspection', photos: [
      { file: 'wind-erosion.jpg', title: 'Blade A, leading edge at 38 m', cls: 'Leading edge erosion', level: 3, component: 'Blade A', illustration: true,
        note: 'Pitting through the coating along about 4 m of the leading edge; plan a leading edge repair this season.', box: [0.33, 0.258, 0.77, 0.355] },
      { file: 'wind-crack.jpg', title: 'Blade B, pressure side at 22 m', cls: 'Crack', level: 4, component: 'Blade B', illustration: true,
        note: 'A crack across the shell, about 0.4 m long; inspect from a rope access before the next run at full load.', box: [0.484, 0.34, 0.562, 0.689] },
    ] }],
    campaigns: [] },
];

export const SAMPLES: Sample[] = [
  { key: 'oil-gas', name: 'Sample: Northwind Refining (made up)', label: 'Oil & gas and process', packs: ['process'],
    about: 'A made-up organisation to explore deepdive with. Everything in it is made up; its photos are openly licensed (each one names its author and licence).',
    sites: [{ key: 'refinery', name: 'Northwind refinery (made up)', location: 'Teesside, United Kingdom (a made-up refinery at a real place: its weather is real)', latitude: 54.6, longitude: -1.15 }],
    assets: OIL_GAS_ASSETS },
  { key: 'renewables', name: 'Sample: Westwind Renewables (made up)', label: 'Renewables (solar and wind)', packs: ['solar', 'wind'],
    about: 'A made-up organisation to explore deepdive with. Everything in it is made up; its pictures are generated illustrations, not photos.',
    sites: [
      { key: 'solar', name: 'Westwind solar plant (made up)', location: 'Andalusia, Spain (a made-up plant at a real place: its weather is real)', latitude: 37.45, longitude: -5.9 },
      { key: 'wind', name: 'Westwind wind farm (made up)', location: 'Jutland, Denmark (a made-up farm at a real place: its weather is real)', latitude: 55.95, longitude: 8.35 }],
    assets: RENEWABLES_ASSETS },
];
const sampleOf = (key: string) => { const s = SAMPLES.find(x => x.key === key); if (!s) { throw bad('No such sample'); } return s; };

/** The samples for an organisation's industry packs: Solar or Wind, Renewables; the others, Oil & gas. */
export function samplesFor(packs: string[]): string[] {
  const keys = new Set<string>();
  for (const p of packs) { keys.add(['solar', 'wind'].includes(p) ? 'renewables' : 'oil-gas'); }
  return [...keys];
}

// ---------------------------------------------------------------- adding and removing

export async function sampleState(store: Store, key: string) {
  const sm = sampleOf(key);
  const s: any = await store.records.get(K, recId(key)).catch(() => null);
  const base = { key, label: sm.label, name: sm.name, packs: sm.packs };
  if (!s) { return { ...base, state: 'none' as const }; }
  return { ...base, state: s.state, orgId: s.orgId, taskId: s.taskId || null, error: s.error || null, at: s.at || null };
}
export async function samplesState(store: Store) { return { samples: await Promise.all(SAMPLES.map(s => sampleState(store, s.key))) }; }

/** The organisation made and the rest queued: whoever added it (uid) joins it as its administrator. */
export async function addSample(store: Store, uid: string, key: string) {
  const sm = sampleOf(key), ID = recId(key), BUILDER = builderOf(key);
  const cur: any = await store.records.get(K, ID).catch(() => null);
  if (cur && cur.state !== 'failed') { throw new AccessError(409, `This installation has the ${sm.label} sample already`); }
  if (cur) { await removeSample(store, key, true); }          // (a failed one: what it made)
  const dirs = [...new Set(sm.assets.flatMap(a => a.visits.flatMap(v => v.photos.map(p => p.illustration ? 'illustrations' : 'photos'))))];
  if (dirs.some(d => !fs.existsSync(sampleDir(d)))) { throw bad('The sample\'s pictures are not part of this installation (profiles/sample)'); }
  const { newGrantOrg } = require('../api/operator');
  const { roleIdOf, projectOrg } = require('../identity/teams');
  const { setPacks } = require('../api/packs');
  const now = new Date();
  const orgId = await newGrantOrg(store, sm.name, 'enterprise', uid, { sample: true });   // samples don't count
  // kept from the start, so a failure below leaves something Remove takes away
  const first = { key, orgId, state: 'failed', error: 'Not finished', by: uid, at: now };
  if (await store.records.get(K, ID).catch(() => null)) { await store.records.update(K, ID, () => first); } else { await store.records.create(K, ID, first); }
  // a sample is set up already: no guided setup when it is opened (api/setup-guide.ts)
  await store.records.update('organisations', orgId, () => ({ sample: key, about: sm.about, setupGuide: { status: 'done', completed: [] } }));
  // its builder (made up, a member of this organisation only) and whoever added it: its administrators
  if (!(await store.records.get('users', BUILDER))) { await store.records.create('users', BUILDER, { displayName: 'deepdive (sample)', email: null, domain: orgId, createdAt: now }); }
  else { await store.records.update('users', BUILDER, () => ({ domain: orgId })); }
  for (const who of [BUILDER, uid]) {
    const mid = `${orgId}--${who}`.replace(/[^A-Za-z0-9._@-]/g, '_');
    await store.records.create('memberships', mid, { uid: who, orgId, type: 'employee', status: 'active', start: now, end: null, createdAt: now });
    for (const role of ['org-admin', 'inspector']) {
      await store.records.add('role_grants', { uid: who, orgId, membershipId: mid, roleId: roleIdOf(orgId, role), scope: { kind: 'org', id: orgId },
                                               engagementId: null, start: now, end: null, grantedBy: 'sample', createdAt: now });
    }
  }
  // the next checks see the new memberships and grants (a sample made again holds on to none of the last one's)
  for (const who of [BUILDER, uid]) { forget(`grants:${who}`, `memberships:${who}`, `membership:${orgId}--${who}`, `org:${orgId}`); }
  await projectOrg(store, orgId);
  await setPacks(store, BUILDER, orgId, { packs: sm.packs });
  const { enqueue } = require('../work/queue');
  const q = await enqueue(store, { type: 'sample-org', uid, orgId, title: `Making the ${sm.label} sample`, key: `sample-org:${orgId}`, input: { orgId, key } });
  await store.records.update(K, ID, () => ({ key, orgId, state: 'building', taskId: q.taskId, by: uid, at: now, error: null }));
  return sampleState(store, key);
}

/** The queue's run: its profiles, site, assets, inspections, photos and findings, UT campaigns. */
export async function buildSample(store: Store, _uid: string, input: any, ctx: { progress: (m: string) => Promise<void> }) {
  const orgId = String(input?.orgId || ''), key = String(input?.key || 'oil-gas'), ID = recId(key);
  try {
    await build(store, orgId, sampleOf(key), ctx);
    await store.records.update(K, ID, () => ({ state: 'ready', builtAt: new Date() }));
    return { orgId };
  } catch (e: any) {
    await store.records.update(K, ID, () => ({ state: 'failed', error: String(e?.message || e).slice(0, 300) })).catch(() => null);
    throw e;
  }
}

async function build(store: Store, orgId: string, sm: Sample, ctx: { progress: (m: string) => Promise<void> }) {
  const SAMPLE_UID = builderOf(sm.key);
  const { saveVersion } = require('../api/profiles');
  const { createInspection } = require('../api/inspections');
  const { saveReadings } = require('../api/thickness');
  const { addTag } = require('../api/assets');
  const { writeFile } = require('../api/files');
  const { envDb } = require('../environment/env-db');
  const db = await envDb();
  const creditsFile = path.join(sampleDir('photos'), 'credits.json');
  const credits = fs.existsSync(creditsFile) ? JSON.parse(fs.readFileSync(creditsFile, 'utf8')) : {};
  const sites: Record<string, string> = {};
  for (const s of sm.sites) {
    // (ownerOrg as createAsset and saveSite set it for an organisation on roles and grants: Home lists by it)
    sites[s.key] = await store.records.add('sites', { name: s.name, location: s.location, latitude: s.latitude, longitude: s.longitude, domain: orgId, ownerOrg: orgId,
                                                     users: [SAMPLE_UID], createdBy: SAMPLE_UID, createdDate: new Date() });
  }
  for (const a of sm.assets) {
    const site = sites[a.site];
    await ctx.progress(`${a.name}: its profile`);
    const lib = (await db.query(`select data from records where kind = 'profile_library' and data->>'key' = $1 order by (data->>'version')::int desc limit 1`, [a.key])).rows[0]?.data;
    if (!lib) { throw new Error(`The library has no ${a.key} profile`); }
    const { publishedAt, ...prof } = lib;
    void publishedAt;
    if (!(await store.records.list('asset_profiles', { domain: orgId })).some((p: any) => p.key === a.key && p.status === 'active')) {
      await saveVersion(store, SAMPLE_UID, orgId, { profile: { ...prof, version: 1 }, previousVersion: null, basedOn: { key: lib.key, version: lib.version } });
    }
    const profile = (await store.records.list('asset_profiles', { domain: orgId })).find((p: any) => p.key === a.key && p.status === 'active');
    const assetId = await store.records.add('assets', { assetName: a.name, assetClass: a.assetClass, assetType: a.assetClass, siteId: site, domain: orgId, ownerOrg: orgId, users: [SAMPLE_UID],
                                                        createdBy: SAMPLE_UID, createdTime: new Date(), deleted: false, sample: true });
    const scale = profile?.severityScale?.levels || [];
    const classes = (profile?.defectClasses || []).map((d: any) => ({ id: randomBytes(8).toString('hex'), tag: d.name, sensitivity: true, status: 'active', aiTag: false,
      profileClassKey: d.key, levels: scale.map((l: any) => ({ level: l.level, label: l.label, title: l.label, condition: l.condition, color: l.condition === 'severe' ? '#c62828' : l.condition === 'moderate' ? '#ef6c00' : '#2e7d32' })) }));
    const tagOf = async (name: string) => {
      const have = (await store.records.list('asset_tags', { assetId })).find((t: any) => t.name === name && !t.deleted);
      return have ? have.id : (await addTag(store, SAMPLE_UID, assetId, { name, kind: 'component' })).id;
    };
    const inspection = async (name: string, date: string, type: string) => (await createInspection(store, { uid: SAMPLE_UID }, assetId, {
      name, inspectionDate: date, projectType: 'visual', inspectionTypeKey: type, profile: { id: profile?.id, key: a.key, version: profile?.version ?? 1 }, classes })).id;
    for (const c of a.campaigns) {
      await ctx.progress(`${a.name}: ${c.name}`);
      const pid = await inspection(c.name, c.date, 'thickness-survey');
      await saveReadings(store, SAMPLE_UID, pid, { rows: c.rows.map(r => ({ cml: r.cml, component: r.component, readings: [r.reading], nominal: r.nominal, tmin: r.tmin })) });
    }
    for (const v of a.visits) {
      await ctx.progress(`${a.name}: ${v.name}`);
      const pid = await inspection(v.name, v.date, v.type);
      const set = `projects/${pid}/folders/photos`;
      await store.records.create('datasets' as any, set, { name: 'Photos', kind: 'dataset', dataType: 'rgb', projectId: pid, createdAt: new Date(v.date + 'T08:00:00Z') });
      for (const [n, p] of v.photos.entries()) {
        const credit = p.illustration ? { illustration: true, note: 'Generated illustration, not a photo' } : (credits[p.file] || {});
        const data = fs.readFileSync(path.join(sampleDir(p.illustration ? 'illustrations' : 'photos'), p.file));
        const id = `${pid}_sample${n + 1}`, file = `images/projects/${id}.jpg`;
        await writeFile(file, data, 'image/jpeg');
        await store.records.create('images', id, { projectId: pid, assetId, folderPath: set, deleted: false, domain: orgId,
          fileName: p.illustration ? `${p.title} (illustration, generated).jpg` : `${p.title} (photo ${credit.artist || 'unknown'}, ${credit.license || 'openly licensed'}).jpg`, credit,
          metaData: { DateTimeOriginal: `${v.date.replace(/-/g, ':')} 10:${String(10 + n).padStart(2, '0')}:00` },
          uploadStartedAt: new Date(), upload: { state: 'stored', path: file, contentType: 'image/jpeg', size: data.length, by: SAMPLE_UID, at: store.now(), storedAt: store.now() } });
        // its medium copy (the jobs worker prepares it), then the finding drawn on it
        const img = await until(async () => { const r = await store.records.get('images', id); return r?.mediumFileSize?.width ? r : null; }, 120e3, `${p.title}: not prepared`);
        const W = Number(img.mediumFileSize.width), H = Number(img.mediumFileSize.height);
        const [x0, y0, x1, y1] = [p.box[0] * W, p.box[1] * H, p.box[2] * W, p.box[3] * H].map(z => String(Math.round(z * 10) / 10));
        const ann = `${id}-ann`;
        await store.records.create('annotations', ann, { imageId: id, projectId: pid, polygons: [{ id: 'p1', tag: p.cls, sensitive: String(p.level), rev: 1, note: '',
          polygon: { points: [x0, y0, x1, y0, x1, y1, x0, y1], closedType: 'polygon' } }] });
        const fid = `${ann}_p1`;
        await until(() => store.records.get('findings', fid), 120e3, `${p.title}: no finding made`);
        const tag = await tagOf(p.component);
        await store.records.update('findings', fid, (cur: any) => ({ note: p.note, reviewStatus: 'reviewed', origin: 'upload', manualTagIds: [tag],
                                                                    assetTagIds: [...new Set([...(cur.assetTagIds || []), tag])] }));
      }
    }
  }
}

async function until<T>(f: () => Promise<T | null | undefined>, ms: number, what: string): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await f().catch(() => null);
    if (v) { return v; }
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error(what);
}

/** Everything of a sample removed: its records, its files, its people's memberships; its builder. */
export async function removeSample(store: Store, key: string, anyway = false) {
  const sm = sampleOf(key), ID = recId(key);
  const s: any = await store.records.get(K, ID).catch(() => null);
  const org = s?.orgId ? await store.records.get('organisations', s.orgId).catch(() => null) : null;
  if (org && !org.sample) { throw new AccessError(409, 'That organisation is not a sample'); }
  // the one recorded, and any other marked as this sample (one left half made; the first sample marked itself true)
  const mine = (o: any) => o.sample === key || (key === 'oil-gas' && o.sample === true);
  const orgIds = [...new Set([...(s?.orgId ? [s.orgId] : []), ...(await store.records.list('organisations')).filter(mine).map((o: any) => o.id)])];
  // people's own work inside it (made by someone, not by the sample's builder): never removed without being asked
  // (security review I14)
  if (!anyway) {
    const theirs = await workOfPeople(orgIds, builderOf(sm.key));
    if (theirs) { throw Object.assign(new AccessError(409, `People have done their own work in the sample (${theirs} item${theirs === 1 ? '' : 's'}): move what they need, or remove it anyway`), { code: 'sample-has-work' }); }
  }
  for (const orgId of orgIds) { await removeOrg(store, orgId, builderOf(sm.key)); }
  await store.records.remove(K, ID).catch(() => null);
  return sampleState(store, key);
}

/** How many records in these organisations someone made, other than the sample's builder. */
async function workOfPeople(orgIds: string[], builder: string): Promise<number> {
  if (!orgIds.length) { return 0; }
  const { envDb } = require('../environment/env-db');
  const db = await envDb();
  const pids: string[] = (await db.query(`select id from records where kind = 'projects' and data->>'domain' = any($1)`, [orgIds])).rows.map((r: any) => r.id);
  const by = ['createdBy', 'authorId', 'uid', 'updatedBy', 'byUid'];
  const r = await db.query(`select count(*)::int as n from records
    where kind not in ('memberships', 'role_grants', 'functional_roles', 'audit', 'notifications', 'session_activity', 'work', 'organisations', 'users')
      and (data->>'projectId' = any($1) or data->>'domain' = any($2) or data->>'orgId' = any($2) or data->>'ownerOrg' = any($2))
      and (${by.map(k => `(data->>'${k}' is not null and data->>'${k}' <> $3)`).join(' or ')}
           or (data->'upload'->>'by' is not null and data->'upload'->>'by' <> $3))`, [pids, orgIds, builder]);
  return Number(r.rows[0]?.n || 0);
}

async function removeOrg(store: Store, orgId: string, builder: string) {
  const { envDb } = require('../environment/env-db');
  const { removeFile } = require('../api/files');
  const db = await envDb();
  const pids: string[] = (await db.query(`select id from records where kind = 'projects' and data->>'domain' = $1`, [orgId])).rows.map((r: any) => r.id);
  // its files: each image's original and copies
  const files = (await db.query(`select data from records where kind in ('images', 'videos') and data->>'projectId' = any($1)`, [pids])).rows
    .flatMap((r: any) => [r.data.upload?.path, r.data.fileUrl, r.data.rawFileUrl, r.data.mediumFileUrl, r.data.thumbFileUrl]).filter((x: any) => typeof x === 'string' && x);
  // the organisation first: what reacts to the rest being removed (the activity log) sees it gone, and leaves no trace
  await db.query(`delete from records where kind = 'organisations' and id = $1`, [orgId]);
  for (const f of [...new Set(files)]) { await removeFile(f).catch(() => null); }
  await db.query(`delete from records where data->>'projectId' = any($1) or id like any($2)`, [pids, pids.map(p => `projects/${p}/%`)]);
  await db.query(`delete from records where (data->>'domain' = $1 or data->>'orgId' = $1 or data->>'ownerOrg' = $1) and kind not in ('work')`, [orgId]);
  await db.query(`delete from records where kind = 'users' and id = $1`, [builder]);
  // anyone whose home it was goes home elsewhere (their other membership), or nowhere
  for (const u of (await db.query(`select id from records where kind = 'users' and data->>'domain' = $1`, [orgId])).rows) {
    const other = (await store.records.list('memberships', { uid: u.id })).find((m: any) => m.status === 'active' && m.orgId !== orgId);
    await store.records.update('users', u.id, () => ({ domain: other?.orgId || null }));
  }
  forget(`org:${orgId}`);
}
