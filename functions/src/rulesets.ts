/**
 * Thermal rule sets: named, versioned parameter sets for the PV thermography scan (profiles/thermal-rules describes
 * them). Oceans AI publishes them to thermal_rule_sets; an organisation copies one into an asset class profile
 * (thermal.pv, with ruleSet = { key, version, title, source, custom }) and may adjust it there.
 *
 *   POST publishThermalRuleSet { ruleSet }                          platform administrator
 *   POST rejudgeDataSet { projectId, dataSetPath, use, apply }      judge a scanned data set again under a rule set
 *        use: 'profile' (the inspection's profile's rule set) or 'library:<key>' (the latest published version);
 *        apply: false returns what it would file; true files it (replacing the scan's unconfirmed findings)
 *
 * Judging (the same as services/thermal/utils/pv_scan.py's): each measured abnormality (images/{id}.thermal.scan.
 * candidates: pattern, ΔT) against its pattern's rule, ΔT projected to nominal irradiance as the rule set says.
 */
import { num } from './jobs/thermal';


export const ACTIONS: Record<string, string> = {
  monitor: 'Heated cells: watch in the next thermographic inspection', replace: 'Hot spot: replace the module',
  'replace-diode': 'Activated bypass diode: replace the module', 'check-wiring': 'Module(s) warmer than the rest: may be disconnected, check the wiring',
};
export const PATTERNS: Record<string, string> = { cell: 'hot cell(s)', substring: 'substring (bypass diode)', module: 'whole module', string: 'modules in series',
                                                  abnormality: 'thermal abnormality' };
const PATTERN_KEYS = ['cell', 'substring', 'module', 'string', 'abnormality'];

/** What keeps a rule set from being used (empty: usable). levels: the profile scale's level numbers. */
export function ruleSetProblems(s: any, levels: number[]): string[] {
  const out: string[] = [];
  if (!s) { return ['no rule set']; }
  if (!String(s.ruleSet?.source || s.source || '').trim()) { out.push('its source is not named'); }
  // a template of a standard (its values not supplied): usable once the organisation declares it holds a licensed copy
  if ((s.ruleSet?.template || /-template$/.test(String(s.ruleSet?.key || ''))) && !(s.ruleSet.declaration?.holdsLicence && String(s.ruleSet.declaration?.edition || '').trim())) {
    out.push('the licence declaration is not made (the edition you hold, and that your organisation holds a licensed copy)');
  }
  for (const k of ['minIrradiance', 'nominalIrradiance', 'minDeltaT', 'naturalGradient', 'maxAbnormalShare', 'referenceJump']) {
    if (num(s[k]) == null) { out.push(`${k} is not set`); }
  }
  for (const k of PATTERN_KEYS) {
    const r = s.rules?.[k];
    if (!r) { out.push(`no rule for ${PATTERNS[k]}`); continue; }
    const mins = (r.bands || []).map((b: any) => num(b.min));
    if (!mins.length || mins.some((m: any) => m == null)) { out.push(`${PATTERNS[k]}: a threshold is not set`); continue; }
    if (mins.some((m: number, i: number) => i && m <= mins[i - 1])) { out.push(`${PATTERNS[k]}: thresholds must rise`); }
    if (levels.length && (r.bands || []).some((b: any) => !levels.includes(Number(b.level)))) { out.push(`${PATTERNS[k]}: a level is not in the profile's scale`); }
    if (!r.class) { out.push(`${PATTERNS[k]}: no class to file under`); }
  }
  return out;
}

/** The irradiance differences are projected from, its source, and the factor. */
export function projection(s: any, irradiance: number | null): { irradiance: number | null, source: string, factor: number } {
  const irr = irradiance ? Number(irradiance) : (num(s.assumedIrradiance) ?? null);
  const source = irradiance ? 'recorded' : irr ? 'assumed' : 'not recorded';
  return { irradiance: irr, source, factor: irr && s.projectToNominal ? Number(s.nominalIrradiance) / irr : 1 };
}

/** The findings a rule set makes of measured abnormalities (pv_scan.py's judging). */
export function judge(candidates: any[], s: any, factor: number, ruleSet: any): any[] {
  const out: any[] = [];
  for (const c of candidates || []) {
    const rule = s.rules?.[c.pattern] || s.rules?.abnormality;
    const projected = factor !== 1 ? Math.round(c.deltaT * factor * 100) / 100 : null;
    const dt = projected ?? c.deltaT;
    const met = (rule?.bands || []).filter((b: any) => dt >= Number(b.min));
    if (!met.length) { continue; }
    const band = met.reduce((a: any, b: any) => (Number(b.min) > Number(a.min) ? b : a));
    out.push({ ...c, deltaTProjected: projected, action: band.action, actionText: ACTIONS[band.action] || band.action, level: Number(band.level),
               classKey: rule.class, patternText: PATTERNS[c.pattern] || c.pattern,
               rule: `${PATTERNS[c.pattern] || c.pattern} ≥ ${band.min} K → ${band.action}`,
               note: c.atEdge ? 'at the image edge: check it in the neighbouring image' : null, ruleSet });
  }
  return out;
}

/** How a scan cites its rule set: the profile copy's record of where it came from. */
export function ruleSetOf(s: any, profile: any): any {
  const r = s?.ruleSet || {};
  return { key: r.key || s?.method || 'pv-iea-t13', version: r.version ?? null, title: r.title || 'IEA-PVPS T13-10:2018 guidance',
           source: r.source || s?.source || '', custom: !!r.custom, profile: profile ? `${profile.title || profile.key} v${profile.version}` : null };
}

// ---------- the rule set a scan uses ----------

/**
 * The inspection's own thermal settings over the rule set (Setup, models/methods.ts METHOD_SETTINGS): the severity
 * bands by temperature difference from the nearby modules (Monitor, Thermal abnormality, Safety-relevant
 * abnormality from), for every pattern with its own action; and the limit for equipment (componentMaxTemp).
 */
const BAND_ACTIONS: Record<string, string[]> = {
  cell: ['monitor', 'inspect', 'replace'], abnormality: ['monitor', 'inspect', 'replace'],
  substring: ['replace-diode', 'replace-diode', 'replace-diode'], module: ['check-wiring', 'check-wiring', 'check-wiring'],
  string: ['check-wiring', 'check-wiring', 'check-wiring'],
};
export function withInspectionSettings(pv: any, project: any): any {
  const t = project?.settings?.thermal || {};
  const n = (v: any) => v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v);
  const mins = [n(t.monitorFrom), n(t.abnormalFrom), n(t.severeFrom)];
  const limit = n(t.maxTemp) ?? n(project?.maxTemperature);
  let out = { ...pv, componentMaxTemp: limit };
  if (mins.some(m => m != null)) {
    const rules: any = { ...(pv.rules || {}) };
    Object.keys(BAND_ACTIONS).forEach(k => {
      const bands = mins.map((m, i) => m == null ? null : { min: m, level: i + 1, action: BAND_ACTIONS[k][i] }).filter(Boolean);
      rules[k] = { ...(rules[k] || {}), bands };
    });
    out = { ...out, rules, ruleSet: { ...(pv.ruleSet || {}), custom: true, bandsFrom: 'inspection' } };
  }
  return out;
}
