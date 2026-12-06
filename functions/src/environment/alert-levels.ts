/**
 * The levels an organisation chooses for its weather alerts (Admin › Organisation; the engines that raise alerts and
 * propose inspections are in the commercial module since the protection plan, phase B).
 */
export const ALERT_LEVELS = ['off', 'severe', 'high', 'moderate'];
/** An organisation's alert level ("high" unless it chose). */
export const alertLevelOf = (org: any): string => ALERT_LEVELS.includes(org?.environment?.alertLevel) ? org.environment.alertLevel : 'high';

export const RECOMMEND_LEVELS = ['off', 'severe', 'high'];
/** At what severity an after-event alert proposes an inspection ("severe" unless the organisation chose). */
export const recommendLevelOf = (org: any): string => RECOMMEND_LEVELS.includes(org?.environment?.recommendAfter) ? org.environment.recommendAfter : 'severe';
