/**
 * Home's roll-ups (workspace/home-overview.component.ts): a set of assets (a client's, a site's, a kind's, or all)
 * summed up the same way in the Cards, Map and List views, from each asset's summary (functions/src/summaries.ts).
 */
import { Condition, CONDITIONS } from '../models/condition';

/** Days from today to a YYYY-MM-DD date (negative when past). */
export function daysUntil(date: string): number {
  if (!date) { return null; }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(`${date}T00:00:00`).getTime() - today.getTime()) / 86400000);
}

export type ConditionKey = Condition['key'];
/** Condition keys worst first, as the condition bar shows them. */
export const BAR_ORDER: ConditionKey[] = ['severe', 'moderate', 'minor', 'none', 'unknown'];

export interface Rollup {
  assets: number;
  byCondition: Record<ConditionKey, number>;
  worst: Condition;
  /** The asset in the worst condition (most findings among equals). */
  worstAsset: any | null;
  overdue: number;
  /** Due within 90 days, not overdue. */
  dueSoon: number;
  /** The earliest next inspection that isn't overdue yet (YYYY-MM-DD). */
  nextDue: string | null;
  /** Assets with an open alert that they are getting worse (the AI plan F2). */
  worsening: number;
  findings: number;
}

export const conditionOf = (a: any): Condition => CONDITIONS[a?.summary?.condition as ConditionKey] || CONDITIONS.unknown;
export const dueDaysOf = (a: any): number | null => a?.summary?.nextDue ? daysUntil(a.summary.nextDue) : null;
export const findingsOf = (a: any): number => a?.summary?.latest?.total || 0;
export const isOverdue = (a: any): boolean => { const d = dueDaysOf(a); return d !== null && d < 0; };

/** Assets needing attention first: worst condition, then overdue, then most findings, then by name. */
export function attentionOrder(a: any, b: any): number {
  return conditionOf(b).rank - conditionOf(a).rank || Number(isOverdue(b)) - Number(isOverdue(a))
    || findingsOf(b) - findingsOf(a) || String(a.assetName || '').localeCompare(String(b.assetName || ''));
}

export function rollup(assets: any[], worseningIds: Set<string> = new Set()): Rollup {
  const byCondition = { severe: 0, moderate: 0, minor: 0, none: 0, unknown: 0 } as Record<ConditionKey, number>;
  let worstAsset: any = null, overdue = 0, dueSoon = 0, nextDue: string | null = null, worsening = 0, findings = 0;
  for (const a of assets) {
    const c = conditionOf(a);
    byCondition[c.key]++;
    if (!worstAsset || attentionOrder(a, worstAsset) < 0) { worstAsset = a; }
    const d = dueDaysOf(a);
    if (d !== null && d < 0) { overdue++; } else if (d !== null) {
      if (d <= 90) { dueSoon++; }
      if (!nextDue || a.summary.nextDue < nextDue) { nextDue = a.summary.nextDue; }
    }
    if (worseningIds.has(a.id)) { worsening++; }
    findings += findingsOf(a);
  }
  const worst = worstAsset ? conditionOf(worstAsset) : CONDITIONS.unknown;
  return { assets: assets.length, byCondition, worst, worstAsset: worst.rank > 0 ? worstAsset : null, overdue, dueSoon, nextDue, worsening, findings };
}

/** How late an inspection is, as people say it: "12 days overdue", "5 months overdue", "Overdue since 2014". */
export function overdueText(days: number | null, nextDue?: string): string {
  if (days === null || days >= 0) { return ''; }
  const late = -days;
  if (late < 60) { return `${late} day${late === 1 ? '' : 's'} overdue`; }
  if (late < 365) { return `${Math.round(late / 30)} months overdue`; }
  return nextDue ? `Overdue since ${nextDue.slice(0, 4)}` : `${Math.floor(late / 365)} years overdue`;
}

/** When the next inspection is due, as people say it: "in 12 days", "in 3 months", "Jun 2027". */
export function dueText(days: number | null, nextDue?: string): string {
  if (days === null) { return ''; }
  if (days < 0) { return overdueText(days, nextDue); }
  if (days === 0) { return 'Due today'; }
  if (days < 60) { return `Due in ${days} day${days === 1 ? '' : 's'}`; }
  if (days < 365) { return `Due in ${Math.round(days / 30)} months`; }
  const d = new Date(`${nextDue}T00:00:00`);
  return isNaN(+d) ? `Due ${nextDue}` : `Due ${d.toLocaleString('en-GB', { month: 'short', year: 'numeric' })}`;
}
