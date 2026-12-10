/**
 * Asset class profiles (frontend/src/app/models/profile.ts describes them).
 *
 * Oceans AI publishes library profiles (api/library.ts, POST /v1/library/profiles); organisations add them to their
 * own (asset_profiles) and edit them in the app through the API (api/profiles.ts).
 */

const CONDITIONS = ['none', 'minor', 'moderate', 'severe'];
import { METHOD_KEYS as METHODS } from './methods';
const DATA = ['thermal', 'rgb', 'video', 'xray', 'paut', 'other'];

/** Checks a profile's shape; returns the problems found. */
export function profileProblems(p: any): string[] {
  const problems: string[] = [];
  if (!/^[a-z0-9-]{2,60}$/.test(String(p?.key || ''))) { problems.push('key: lower-case letters, digits and dashes'); }
  if (!p?.title) { problems.push('title is missing'); }
  if (!Array.isArray(p?.assetClasses) || !p.assetClasses.length) { problems.push('assetClasses is empty'); }
  const comps: any[] = p?.components || [];
  const keys = new Set(comps.map(c => c.key));
  if (keys.size !== comps.length) { problems.push('component keys repeat'); }
  comps.filter(c => c.parent && !keys.has(c.parent)).forEach(c => problems.push(`component ${c.key}: unknown parent ${c.parent}`));
  const levels: any[] = p?.severityScale?.levels || [];
  if (!levels.length) { problems.push('severityScale has no levels'); }
  levels.forEach(l => {
    if (!Number.isInteger(l.level) || l.level < 1) { problems.push(`level ${l.level}: a whole number from 1`); }
    if (!CONDITIONS.includes(l.condition)) { problems.push(`level ${l.level}: condition must be one of ${CONDITIONS.join(', ')}`); }
  });
  const classes: any[] = p?.defectClasses || [];
  if (new Set(classes.map(c => c.key)).size !== classes.length) { problems.push('defect class keys repeat'); }
  classes.forEach(c => (c.components || []).filter((k: string) => !keys.has(k)).forEach((k: string) => problems.push(`defect class ${c.key}: unknown component ${k}`)));
  const types: any[] = p?.inspectionTypes || [];
  if (new Set(types.map(t => t.key)).size !== types.length) { problems.push('inspection type keys repeat'); }
  types.forEach(t => {
    if (!t.key || !t.title) { problems.push(`inspection type ${t.key || '?'}: key and title are needed`); }
    if (!Array.isArray(t.methods) || !t.methods.length || t.methods.some((m: string) => !METHODS.includes(m))) { problems.push(`inspection type ${t.key}: methods from ${METHODS.join(', ')}`); }
    (t.data || []).filter((d: string) => !DATA.includes(d)).forEach((d: string) => problems.push(`inspection type ${t.key}: unknown data ${d}`));
  });
  const limits: any[] = p?.limits || [];
  if (!Array.isArray(limits)) { problems.push('limits: a list'); return problems; }
  if (new Set(limits.map(x => x.key)).size !== limits.length) { problems.push('limit keys repeat'); }
  limits.forEach(x => {
    if (!x.key || !Number.isFinite(Number(x.limit))) { problems.push(`limit ${x.key || '?'}: key and limit are needed`); }
    if (x.warn !== undefined && x.warn !== null && !Number.isFinite(Number(x.warn))) { problems.push(`limit ${x.key}: warn is a number`); }
    if (x.relativeTo && x.relativeTo !== 'nominal') { problems.push(`limit ${x.key}: relativeTo is nominal`); }
  });
  const sched: any[] = p?.schedule || [];
  if (!Array.isArray(sched)) { problems.push('schedule: a list'); return problems; }
  if (new Set(sched.map(x => x.key)).size !== sched.length) { problems.push('schedule keys repeat'); }
  const typeKeys = new Set(types.map(x => x.key));
  sched.forEach(x => {
    if (!x.key || !x.title) { problems.push(`schedule ${x.key || '?'}: key and title are needed`); }
    if (!['inspection', 'maintenance'].includes(x.source)) { problems.push(`schedule ${x.key}: source is inspection or maintenance`); }
    if (!(Number.isInteger(x.everyMonths) && x.everyMonths >= 1 && x.everyMonths <= 600)) { problems.push(`schedule ${x.key}: everyMonths from 1 to 600`); }
    (x.inspectionTypes || []).filter((k: string) => !typeKeys.has(k)).forEach((k: string) => problems.push(`schedule ${x.key}: unknown inspection type ${k}`));
    (x.methods || []).filter((m: string) => !METHODS.includes(m)).forEach((m: string) => problems.push(`schedule ${x.key}: unknown method ${m}`));
  });
  return problems;
}
