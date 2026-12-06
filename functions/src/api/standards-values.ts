/**
 * Admin › Standards values (editions plan, 2026-11-23): every place an organisation's findings are judged by values
 * that come from a standard, and where each one's values come from (../standards-values.ts).
 *
 *   GET /v1/orgs/:orgId/standards-values    the organisation's staff
 *     { thermal: [{ profileKey, profileTitle, version, library, state, text, title, source, declaration, problems }],
 *       templates: [{ key, title, source, licence }],      templates of standards, their values to enter
 *       thickness: { state, text, basis, confirmed } }
 */
import { Router } from 'express';
import { AccessError, isStaffIn } from '../access';
import { Doc, Store } from './store';
import { handler } from './http';
import { ruleSetProblems } from '../rulesets';
import { rulesOf } from '../thickness';
import { thermalValues, thicknessValues } from '../standards-values';
import { additionsOf, measurementsOf } from '../packs';

const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');

/** The latest version of each key. */
function latest(list: Doc[]): Doc[] {
  const by = new Map<string, Doc>();
  for (const d of list) {
    const k = String(d.key || '');
    if (!k || d.status === 'retired') { continue; }
    if (!by.has(k) || (Number(d.version) || 0) > (Number(by.get(k)!.version) || 0)) { by.set(k, d); }
  }
  return [...by.values()];
}

export async function standardsValues(store: Store, orgId: string) {
  const [own, library, ruleSets, org] = await Promise.all([
    store.records.list('asset_profiles', { domain: orgId }), store.records.list('profile_library'),
    store.records.list('thermal_rule_sets'), store.records.get('organisations', orgId)]);
  const mine = latest(own);
  const ownKeys = new Set(mine.map(p => p.key));
  // the organisation's own profiles, and the library's it has no copy of (they use the library's values)
  const profiles = [...mine.map(p => ({ p, library: false })), ...latest(library).filter(p => !ownKeys.has(p.key)).map(p => ({ p, library: true }))];
  // the organisation's copies with PV thermography off where the library's version has it
  const libPv = new Set(latest(library).filter(p => p.thermal?.pv).map(p => p.key));
  const off = mine.filter(p => !p.thermal?.pv && libPv.has(p.key)).map(p => ({
    profileKey: p.key, profileTitle: p.title || p.key, version: p.version ?? null, library: false, state: 'off', title: '—', source: '', declaration: null, problems: [],
    text: 'PV thermography is off in your copy of this profile, so its data sets are judged by temperature limits only. The library\'s version has it.' }));
  const thermal = [...off, ...profiles.filter(({ p }) => p.thermal?.pv).map(({ p, library: lib }) => {
    const pv = p.thermal.pv;
    return { profileKey: p.key, profileTitle: p.title || p.key, version: p.version ?? null, library: lib, ...thermalValues(pv)!,
             problems: ruleSetProblems(pv, (p.severityScale?.levels || []).map((l: any) => Number(l.level))) };
  })].sort((a, b) => Number(a.library) - Number(b.library) || a.profileTitle.localeCompare(b.profileTitle));
  const templates = latest(ruleSets).filter(r => r.template).map(r => ({ key: r.key, title: r.title, source: r.source || '', licence: r.licence || '' }));
  const rules = rulesOf(org);
  // limits the standards assistant drafted from the organisation's documents (S4): drafts on its profiles until its
  // own limits (Measurement limits) are set over them
  const labels = new Map<string, string>();
  for (const { p } of profiles) { measurementsOf(p.assetClasses?.[0], additionsOf(org)).forEach(m => labels.set(m.key, m.unit ? `${m.label} (${m.unit})` : m.label)); }
  const orgLimits: any = org?.limits || {};
  const documentLimits = mine.flatMap(p => (p.limits || []).filter((l: any) => l.fromDocument).map((l: any) => {
    const own = (p.assetClasses || []).map((c: string) => orgLimits[c]?.[l.key]).find(Boolean);
    return { profileKey: p.key, profileTitle: p.title || p.key, key: l.key, label: labels.get(l.key) || l.key, limit: l.limit, warn: l.warn ?? null,
             basis: l.basis || '', state: own ? 'own' : 'draft', own: own ? { limit: own.limit, warn: own.warn ?? null } : null };
  }));
  return { thermal, templates, thickness: { ...thicknessValues(rules), basis: rules.basis, confirmed: rules.confirmed }, documentLimits };
}

export function standardsValuesRoutes(store: Store) {
  const r = Router();
  r.get('/v1/orgs/:orgId/standards-values', handler(async (req, res) => {
    if (!okId(req.params.orgId) || !(await isStaffIn(req.params.orgId, res.locals.uid))) { throw new AccessError(403, 'Only the organisation\'s staff'); }
    res.json(await standardsValues(store, req.params.orgId));
  }));
  return r;
}
