/**
 * Thermal rule sets for the PV thermography scan (profiles/thermal-rules). The same checks as the server's
 * (functions/src/rulesets.ts ruleSetProblems), so the profile page can say what keeps a rule set from being used.
 */
export interface ThermalRuleSet {
  id?: string;
  key: string;
  version: number;
  title: string;
  method?: string;
  template?: boolean;
  source: string;
  licence?: string;
  summary?: string;
  settings: any;
}

export const PV_PATTERNS: Record<string, string> = { cell: 'hot cell(s)', substring: 'substring (bypass diode)', module: 'whole module',
                                                     string: 'modules in series', abnormality: 'thermal abnormality' };
const PATTERN_KEYS = ['cell', 'substring', 'module', 'string', 'abnormality'];
const NUMBERS = ['minIrradiance', 'nominalIrradiance', 'minDeltaT', 'naturalGradient', 'maxAbnormalShare', 'referenceJump'];
const num = (v: any) => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : Number(v);

/** What keeps a rule set from being used (empty: usable). levels: the profile scale's level numbers. */
export function ruleSetProblems(s: any, levels: number[]): string[] {
  const out: string[] = [];
  if (!s) { return ['no rule set']; }
  if (!String(s.ruleSet?.source || s.source || '').trim()) { out.push('its source is not named'); }
  // a template of a standard (its values not supplied): usable once the organisation declares it holds a licensed copy
  if ((s.ruleSet?.template || /-template$/.test(String(s.ruleSet?.key || ''))) && !(s.ruleSet.declaration?.holdsLicence && String(s.ruleSet.declaration?.edition || '').trim())) {
    out.push('the licence declaration is not made (the edition you hold, and that your organisation holds a licensed copy)');
  }
  NUMBERS.forEach(k => { if (num(s[k]) == null) { out.push(`${k} is not set`); } });
  for (const k of PATTERN_KEYS) {
    const r = s.rules?.[k];
    if (!r) { out.push(`no rule for ${PV_PATTERNS[k]}`); continue; }
    const mins = (r.bands || []).map((b: any) => num(b.min));
    if (!mins.length || mins.some((m: any) => m == null)) { out.push(`${PV_PATTERNS[k]}: a threshold is not set`); continue; }
    if (mins.some((m: number, i: number) => i && m <= mins[i - 1])) { out.push(`${PV_PATTERNS[k]}: thresholds must rise`); }
    if (levels.length && (r.bands || []).some((b: any) => !levels.includes(Number(b.level)))) { out.push(`${PV_PATTERNS[k]}: a level is not in the profile's scale`); }
    if (!r.class) { out.push(`${PV_PATTERNS[k]}: no class to file under`); }
  }
  return out;
}

/** The settings that decide findings, for telling whether a profile's copy differs from its library version. */
export function ruleSetValues(s: any): string {
  if (!s) { return ''; }
  const rules = PATTERN_KEYS.map(k => s.rules?.[k] ? [k, s.rules[k].class, (s.rules[k].bands || []).map((b: any) => [num(b.min), b.action, Number(b.level)])] : null);
  return JSON.stringify([...NUMBERS, 'assumedIrradiance', 'maxWind'].map(k => num(s[k])).concat([!!s.projectToNominal as any]).concat([rules as any]));
}

/** The latest version of each published rule set. */
export function latestRuleSets(all: ThermalRuleSet[]): ThermalRuleSet[] {
  const m = new Map<string, ThermalRuleSet>();
  (all || []).forEach(r => { if (!m.has(r.key) || m.get(r.key).version < r.version) { m.set(r.key, r); } });
  return Array.from(m.values()).sort((a, b) => (a.template ? 1 : 0) - (b.template ? 1 : 0) || a.title.localeCompare(b.title));
}
