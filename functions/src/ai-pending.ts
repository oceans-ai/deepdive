/**
 * A machine's guess no person has accepted or reviewed yet (the user's decision, 2026-11-24; widened by the security
 * review of 2026-11-30, I2): an AI proposal, a finding the checker filed, one the visual scan filed. Never counted in
 * reports, condition or summaries until someone does, and an inspection isn't sealed while it has any. A thermal
 * scan's findings (measured temperatures, not a guess) are not proposals. frontend/src/app/models/condition.ts has the
 * same rule.
 */
export const GUESSED = ['ai', 'checker', 'visual-scan'];
export const pendingProposal = (f: any): boolean =>
  (GUESSED.includes(f?.origin) || !!f?.ai?.engineId) && f?.aiStatus !== 'accepted' && !['reviewed', 'checked'].includes(f?.reviewStatus);
