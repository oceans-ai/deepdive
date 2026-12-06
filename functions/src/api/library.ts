/**
 * Oceans AI's library: asset class profiles and thermal rule sets, published by the platform administrator (profiles.ts
 * and rulesets.ts describe them), written against the store. The platform API serves it; publishLibraryProfile and
 * publishThermalRuleSet are wrappers over the same code until the app has moved off them.
 *
 *   POST /v1/library/profiles   { profile }    saved as profile_library/{key}__v{n}
 *   POST /v1/library/rule-sets  { ruleSet }    saved as thermal_rule_sets/{key}__v{n}
 *
 * A new version only when the content changed (else the latest is answered, changed: false). Versions never change
 * once written.
 */
import { Router } from 'express';
import { AccessError, requirePlatformAdmin } from '../access';
import { Store } from './store';
import { handler } from './http';
import { profileProblems } from '../profiles';

/** JSON with every object's keys in order: the database gives maps back with their keys sorted, so content read back
 *  must compare equal to the same content as written. */
const canonical = (v: any): any => Array.isArray(v) ? v.map(canonical)
  : v && typeof v === 'object' && !(typeof v.toDate === 'function') ? Object.keys(v).sort().reduce((o: any, k) => { o[k] = canonical(v[k]); return o; }, {}) : v;
const same = (a: any, b: any) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

const PROFILE = ['key', 'title', 'industry', 'assetClasses', 'summary', 'components', 'severityScale', 'defectClasses', 'references',
                 'report', 'thermal', 'retentionYears', 'note', 'inspectionTypes', 'schedule', 'limits'];
// inspectionTypes and schedule only when set: a profile without them is unchanged by their being added to the content
const LATER = ['inspectionTypes', 'schedule', 'limits'];
const profileContent = (p: any) => PROFILE.filter(k => !LATER.includes(k) || p[k]?.length).map(k => p[k] ?? null);
const RULE_SET = ['key', 'title', 'method', 'template', 'source', 'licence', 'summary', 'settings'];
const ruleSetContent = (r: any) => RULE_SET.map(k => r[k] ?? null);

/** Publish a new version of something in the library, unless the latest has the same content. */
async function publish(store: Store, kind: 'profile_library' | 'thermal_rule_sets', item: any, fields: string[], content: (x: any) => any[]) {
  const latest = (await store.records.list(kind, { key: item.key })).sort((a, b) => b.version - a.version)[0];
  if (latest && same(content(latest), content(item))) { return { key: item.key, version: latest.version, changed: false }; }
  const version = (latest?.version || 0) + 1;
  const data: any = { version, publishedAt: store.now() };
  fields.forEach(k => data[k] = item[k] ?? null);
  // create, not set: two publishing at once can't both write version n (the second is told to try again)
  await store.records.create(kind, `${item.key}__v${version}`, data).catch(() => { throw new AccessError(409, 'Another version was published just now: publish again'); });
  return { key: item.key, version, changed: true };
}

export async function publishLibraryProfile(store: Store, uid: string, profile: any) {
  await requirePlatformAdmin(uid);
  const problems = profileProblems(profile);
  if (problems.length) { throw new AccessError(400, `The profile has problems: ${problems.join('; ')}`); }
  return publish(store, 'profile_library', profile, PROFILE, profileContent);
}

export async function publishThermalRuleSet(store: Store, uid: string, r: any) {
  await requirePlatformAdmin(uid);
  if (!r?.key || !/^[a-z0-9-]+$/.test(r.key) || !r.title || !r.source || !r.settings) { throw new AccessError(400, 'A rule set needs a key, title, source and settings'); }
  return publish(store, 'thermal_rule_sets', r, RULE_SET, ruleSetContent);
}

/**
 * The library that comes with deepdive (profiles/library/*.json, profiles/thermal-rules/*.json: the industry packs'
 * starting profiles, drafts informed by standards, and the thermal rule sets whose sources' licences allow it),
 * published at every start of the API: a fresh installation has it, and an update brings the new and changed ones
 * (an unchanged one keeps its version). LIBRARY_DIR, else the repository's profiles/ beside functions/.
 */
export async function ensureLibrary(store: Store): Promise<{ profiles: number, ruleSets: number, changed: string[] }> {
  const fs = require('fs'), path = require('path');
  const root = process.env.LIBRARY_DIR || path.resolve(__dirname, '..', '..', '..', 'profiles');
  const read = (dir: string) => {
    const d = path.join(root, dir);
    return fs.existsSync(d) ? fs.readdirSync(d).filter((f: string) => f.endsWith('.json')).sort().map((f: string) => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'))) : [];
  };
  const changed: string[] = [];
  const profiles = read('library'), ruleSets = read('thermal-rules');
  for (const p of profiles) {
    const problems = profileProblems(p);
    if (problems.length) { console.warn(`library profile ${p?.key}: not published (${problems.join('; ')})`); continue; }
    const r = await publish(store, 'profile_library', p, PROFILE, profileContent).catch(e => ({ changed: false, key: p.key, error: e?.message }));
    if ((r as any).changed) { changed.push(`${p.key} v${(r as any).version}`); }
  }
  for (const r of ruleSets) {
    if (!r?.key || !r.title || !r.source || !r.settings) { continue; }
    const x = await publish(store, 'thermal_rule_sets', r, RULE_SET, ruleSetContent).catch(e => ({ changed: false, key: r.key, error: e?.message }));
    if ((x as any).changed) { changed.push(`rule set ${r.key} v${(x as any).version}`); }
  }
  if (!profiles.length) { console.warn(`no library found at ${root}: set LIBRARY_DIR`); }
  return { profiles: profiles.length, ruleSets: ruleSets.length, changed };
}

export function libraryRoutes(store: Store): Router {
  const r = Router();
  r.post('/profiles', handler(async (req, res) => { res.json(await publishLibraryProfile(store, res.locals.uid, req.body?.profile)); }));
  r.post('/rule-sets', handler(async (req, res) => { res.json(await publishThermalRuleSet(store, res.locals.uid, req.body?.ruleSet)); }));
  return r;
}
