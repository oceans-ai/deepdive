/**
 * Which assets live hardest (functions/src/environment/fleet.ts): an asset's exposure over the last 12 months ranked
 * against its organisation's other placed assets. Relative ("harsher than most of your assets"), never a standard's
 * absolute category.
 */
export const EXPOSURE_BANDS: Record<string, { label: string, colour: string, rank: number }> = {
  harsh: { label: 'Harsh', colour: '#b23c17', rank: 4 }, above: { label: 'Above average', colour: '#d97a00', rank: 3 },
  average: { label: 'Average', colour: '#8a8f98', rank: 2 }, mild: { label: 'Mild', colour: '#2e7d8a', rank: 1 },
};

/** "time of wetness, freeze-thaw cycles": what makes it harsh (its drivers in the top half, highest first). */
export function driversText(rank: any, drivers: { key: string, label: string }[]): string {
  const lower = (t: string) => /^[A-Z]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);     // "UV dose" stays
  return (rank?.top || []).map((k: string) => lower(drivers.find(d => d.key === k)?.label || k)).join(', ');
}

/** Each driver with its value and percentile, a line each (tooltips). */
export function rankTip(rank: any, drivers: { key: string, label: string, unit: string }[], compared: number): string {
  if (!rank) { return ''; }
  const lines = drivers.filter(d => rank.drivers?.[d.key]?.value !== null && rank.drivers?.[d.key]?.value !== undefined)
    .map(d => { const x = rank.drivers[d.key]; return `${d.label}: ${Math.round(x.value * 10) / 10}${d.unit ? ' ' + d.unit : ''}${x.pct !== null ? ` (harsher than ${x.pct}% of the others)` : ''}`; });
  const cov = rank.coverage && rank.coverage.withData < rank.coverage.days ? `\nWeather data for ${rank.coverage.withData} of ${rank.coverage.days} days.` : '';
  return `The last 12 months, against ${compared - 1} other placed asset${compared === 2 ? '' : 's'} of the organisation:\n${lines.join('\n')}${cov}`;
}
