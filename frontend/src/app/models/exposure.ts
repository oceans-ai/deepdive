/**
 * What an asset went through over a span (functions/src/environment/exposure.ts's profile), said the same way wherever
 * it shows: the asset's Conditions (its periods), the Timeline (before each inspection), Compare (between the two
 * dates), a defect's history (since first seen).
 */

/** Weather events and disasters by kind: their name, one and many. */
export const EVENT_NAMES: Record<string, [string, string]> = {
  gale: ['gale', 'gales'], storm: ['storm', 'storms'], 'heavy-rain': ['heavy rain', 'heavy rains'], 'heavy-snow': ['heavy snowfall', 'heavy snowfalls'],
  heat: ['heatwave day', 'heatwave days'], 'hard-frost': ['hard frost', 'hard frosts'], 'freeze-thaw': ['freeze-thaw cycle', 'freeze-thaw cycles'],
  dust: ['dust episode', 'dust episodes'], 'high-waves': ['high-wave day', 'high-wave days'],
  'disaster-TC': ['tropical cyclone', 'tropical cyclones'], 'disaster-EQ': ['earthquake', 'earthquakes'], 'disaster-FL': ['flood', 'floods'],
  'disaster-VO': ['volcano', 'volcanoes'], 'disaster-WF': ['wildfire', 'wildfires'], 'disaster-DR': ['drought', 'droughts'],
};
const ORDER = ['disaster-TC', 'disaster-EQ', 'disaster-FL', 'disaster-WF', 'disaster-VO', 'disaster-DR', 'storm', 'heavy-rain', 'heavy-snow', 'high-waves', 'dust', 'heat', 'hard-frost', 'gale'];
const n0 = (x: number) => Math.round(x).toLocaleString();

/** Its figures as tiles: value, label and what it means. */
export function exposureFacts(p: any): { key: string, value: string, label: string, tip: string }[] {
  const v = (x: any, unit = '', d = 0) => x === null || x === undefined ? '—' : `${Number(x).toFixed(d)}${unit ? ' ' + unit : ''}`;
  return [
    { key: 'rain', value: v(p.rain.totalMm, 'mm'), label: `Rain · ${p.rain.intenseHours} intense hours`, tip: 'Rain in all; intense hours had 10 mm or more' },
    { key: 'wind', value: v(p.wind.maxGust, 'm/s', 1), label: `Highest gust · ${p.wind.stormHours} storm hours`, tip: `Gale hours (gusts ≥ 17.2 m/s): ${p.wind.galeHours}; storm hours (≥ 24.5 m/s): ${p.wind.stormHours}` },
    { key: 'temp', value: `${v(p.temperature.min)} to ${v(p.temperature.max)} °C`, label: `${p.temperature.freezeThaw} freeze-thaw cycles`, tip: `Frost days: ${p.temperature.frostDays}; hot days (≥ 35 °C): ${p.temperature.hotDays}` },
    { key: 'wet', value: v(p.wetness.hours, 'h'), label: 'Time of wetness', tip: 'Hours with humidity 80 % or more above 0 °C, as ISO 9223 counts them for corrosion' },
    { key: 'sun', value: v(p.sun.kWhPerM2, 'kWh/m²'), label: `Sun · UV dose ${v(p.sun.uvDose)}`, tip: 'Solar energy received; UV dose is the sum of the hourly UV index' },
    ...(p.dust.max !== null ? [{ key: 'dust', value: `${p.dust.days} days`, label: `Dust · most ${v(p.dust.max, 'µg/m³')}`, tip: `Days with dust ≥ 300 µg/m³ in an hour or PM10 ≥ 150 on average${p.dust.so2Mean !== null ? `; mean sulphur dioxide ${p.dust.so2Mean} µg/m³` : ''}` }] : []),
    ...(p.sea.maxWave !== null ? [{ key: 'sea', value: v(p.sea.maxWave, 'm', 1), label: `Highest waves · ${p.sea.hoursOver4m} h over 4 m`, tip: 'Significant wave height' }] : []),
  ];
}

/** Its events by kind, most first: "Storm × 3". */
export function exposureCounts(p: any): { kind: string, label: string, n: number }[] {
  return Object.entries(p.events?.counts || {}).map(([kind, n]) => ({ kind, n: n as number, label: (EVENT_NAMES[kind]?.[0] || kind).replace(/^./, c => c.toUpperCase()) }))
    .sort((a, b) => b.n - a.n);
}

/** In one line: "2 storms · 1 flood · 41 freeze-thaw cycles · 2,100 h wet · 1,840 mm rain · gusts to 31 m/s". */
export function exposureLine(p: any): string {
  if (!p) { return ''; }
  const c = p.events?.counts || {};
  const parts = ORDER.filter(k => c[k] && k !== 'gale').map(k => `${c[k]} ${EVENT_NAMES[k][c[k] === 1 ? 0 : 1]}`);
  if (p.temperature.freezeThaw) { parts.push(`${p.temperature.freezeThaw} freeze-thaw cycle${p.temperature.freezeThaw === 1 ? '' : 's'}`); }
  if (p.wetness.hours) { parts.push(`${n0(p.wetness.hours)} h wet`); }
  if (p.rain.totalMm) { parts.push(`${n0(p.rain.totalMm)} mm rain`); }
  if (p.wind.maxGust !== null) { parts.push(`gusts to ${Math.round(p.wind.maxGust)} m/s`); }
  if (p.dust.days) { parts.push(`${p.dust.days} dusty day${p.dust.days === 1 ? '' : 's'}`); }
  if (p.sea.hoursOver4m) { parts.push(`${n0(p.sea.hoursOver4m)} h of waves over 4 m`); }
  const cov = p.coverage;
  return parts.length ? parts.join(' · ') + (cov && cov.withData < cov.days ? ` (data for ${cov.withData} of ${cov.days} days)` : '') : (cov?.withData ? 'Nothing notable' : '');
}
