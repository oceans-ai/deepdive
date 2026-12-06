/**
 * Condition from findings: the worst among the findings that count (e.g. one inspection's findings at a tag).
 * A finding counts as what its inspection's profile scale says its level means (finding.condition); without a
 * profile, 1 Minor, 2 Moderate, 3 or more Severe.
 * Colours are a fixed status palette and are always shown with their label, never alone.
 */

/** Text on a condition-coloured fill: near-black on the light warning colour, white otherwise. */
export function inkOn(colour: string): string {
  return colour === '#fab219' ? '#0b0b0b' : '#ffffff';
}
export interface Condition { key: 'none' | 'minor' | 'moderate' | 'severe' | 'unknown'; label: string; colour: string; rank: number; }

export const CONDITIONS: Record<Condition['key'], Condition> = {
  unknown: { key: 'unknown', label: 'Not inspected', colour: '#9aa3a6', rank: -1 },
  none: { key: 'none', label: 'No findings', colour: '#0ca30c', rank: 0 },      // status: good
  minor: { key: 'minor', label: 'Minor', colour: '#fab219', rank: 1 },          // status: warning
  moderate: { key: 'moderate', label: 'Moderate', colour: '#ec835a', rank: 2 }, // status: serious
  severe: { key: 'severe', label: 'Severe', colour: '#d03b3b', rank: 3 },       // status: critical
};

export function conditionOfSeverity(severity: number): Condition {
  if (!severity || severity <= 0) { return CONDITIONS.minor; }   // a finding without a severity still counts
  if (severity === 1) { return CONDITIONS.minor; }
  if (severity === 2) { return CONDITIONS.moderate; }
  return CONDITIONS.severe;
}

/** What a finding counts as: its inspection's profile scale says (finding.condition), otherwise its level number. */
export function conditionOfFinding(f: { severity?: number, condition?: string }): Condition {
  return CONDITIONS[f?.condition as Condition['key']] && f.condition !== 'unknown' ? CONDITIONS[f.condition as Condition['key']] : conditionOfSeverity(f?.severity || 0);
}

/** Worst condition among findings, AI proposals no one accepted left out; 'none' when there are none (pass inspected = false for 'No data'). */
export function conditionOf(findings: { severity?: number, condition?: string }[], inspected = true): Condition {
  const counted = findings.filter(f => !pendingProposal(f));
  if (!counted.length) { return inspected ? CONDITIONS.none : CONDITIONS.unknown; }
  return counted.map(f => conditionOfFinding(f)).reduce((a, b) => (b.rank > a.rank ? b : a));
}

/** A machine's guess (AI, the checker, the visual scan) no person has accepted or reviewed yet: not counted in
 *  condition (functions/src/ai-pending.ts). */
export function pendingProposal(f: any): boolean {
  return (['ai', 'checker', 'visual-scan'].includes(f?.origin) || !!f?.ai?.engineId) && f?.aiStatus !== 'accepted' && !['reviewed', 'checked'].includes(f?.reviewStatus);
}

/**
 * A class's severity levels as screens show them: classes store a level's name as title (made in the app or from a
 * profile) or label (older and imported classes), and may have no colour (then the level's condition gives one).
 */
export function displayLevels(levels: any[]): any[] {
  return (levels || []).map(l => ({
    ...l, title: l.title || l.label || `Level ${l.level}`,
    color: l.color || (CONDITIONS[l.condition as Condition['key']] || conditionOfSeverity(Number(l.level))).colour,
  })).sort((a, b) => Number(a.level) - Number(b.level));
}
