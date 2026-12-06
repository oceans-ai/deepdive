/**
 * Disasters near assets, from GDACS (the Global Disaster Alert and Coordination System, EU JRC and the UN; free, no key;
 * its terms ask for credit and say its automatic alerts are not confirmed): tropical cyclones, earthquakes, floods,
 * volcanoes, wildfires and droughts: a cyclone matched to the weather cells its swath covered (winds over 60, 90 or
 * 120 km/h); the others to the cells within a distance of where they were reported (by kind and alert level); kept in env_events (source 'gdacs') as "reported near this asset", never as damage.
 *
 * Fetched once a day by the jobs worker (environment-disasters; GDACS answers slowly), kind by kind in 30-day windows,
 * back to the oldest cell's data, ten minutes a night at most; record installation/environment-gdacs { through } says how far
 * it has got.
 */
import type { Store } from '../api/store';
import { envDb } from './env-db';

export const GDACS_CREDIT = 'Disaster alerts from GDACS, the Global Disaster Alert and Coordination System (European Commission JRC and the United Nations)';
const API = () => (process.env.GDACS_URL || 'https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH').replace(/\/$/, '');
const KINDS: Record<string, { label: string, km: Record<string, number> }> = {
  TC: { label: 'Tropical cyclone', km: { Green: 200, Orange: 350, Red: 500 } },
  EQ: { label: 'Earthquake', km: { Green: 50, Orange: 150, Red: 300 } },
  FL: { label: 'Flood', km: { Green: 75, Orange: 120, Red: 200 } },
  VO: { label: 'Volcano', km: { Green: 30, Orange: 60, Red: 100 } },
  WF: { label: 'Wildfire', km: { Green: 20, Orange: 40, Red: 60 } },
  DR: { label: 'Drought', km: { Green: 200, Orange: 300, Red: 400 } },
};
const SEVERITY: Record<string, string> = { Green: 'minor', Orange: 'high', Red: 'severe' };
const WINDOW_DAYS = 30, WINDOWS_PER_RUN = 12, BUDGET_MS = 10 * 60 * 1000;   // within the jobs worker's 15 minutes; it goes on the next night
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

export function km(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (x: number) => x * Math.PI / 180, R = 6371;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** A GDACS request: it answers the same request in seconds or not for minutes, so short waits and several tries. */
async function gdacsGet(url: string, waitMs: number, tries: number): Promise<Response> {
  let last: any;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(waitMs), headers: { accept: 'application/json' } });
      if (r.ok) { return r; }
      last = new Error(`GDACS answered ${r.status}`);   // a 400 too, when its own database is overloaded
    } catch (e) { last = e; }
  }
  throw last;
}

/** GDACS's events of one kind reported between two days (all pages). */
async function fetchKind(kind: string, from: string, to: string): Promise<any[]> {
  const out: any[] = [], seen = new Set<string>();
  for (let page = 1; page <= 10; page++) {
    const q = `eventlist=${kind}&fromDate=${from}&toDate=${to}&alertlevel=Green;Orange;Red&pagenumber=${page}`;
    const r = await gdacsGet(`${API()}?${q}`, 40000, 5);
    if (r.status === 204) { break; }                 // none
    // anything else that isn't a list of events is a failure, never "none": the window is then read again later
    const body: any = r.ok ? await r.json().catch(() => null) : null;
    if (!Array.isArray(body?.features)) { throw new Error(`GDACS gave no list of ${kind} events (${r.status})`); }
    const fresh = (body.features || []).filter((f: any) => !seen.has(`${f.properties?.eventid}-${f.properties?.episodeid}`));
    fresh.forEach((f: any) => seen.add(`${f.properties?.eventid}-${f.properties?.episodeid}`));
    out.push(...fresh);
    if ((body.features || []).length < 100 || !fresh.length) { break; }
  }
  return out;
}

/** Is a point inside a GeoJSON polygon or multipolygon (its outer rings; lon/lat as given)? */
export function inside(lon: number, lat: number, g: any): boolean {
  const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.some((rings: number[][][]) => {
    const ring = rings[0] || [];
    let inPoly = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) { inPoly = !inPoly; }
    }
    return inPoly;
  });
}

/** A cyclone's swath: the areas its winds reached 60, 90 and 120 km/h over its whole life (GDACS's geometry; slow,
 *  sometimes failing: several tries). GDACS's own point for a cyclone is only where it was last, often far from where it struck. */
const ZONES: Record<string, { severity: string, label: string, kmh: number }> = {
  Poly_Red: { severity: 'severe', label: 'winds over 120 km/h', kmh: 120 },
  Poly_Orange: { severity: 'high', label: 'winds over 90 km/h', kmh: 90 },
  Poly_Green: { severity: 'moderate', label: 'winds over 60 km/h', kmh: 60 },
};
/** Kept once fetched (env_tracks), for the cyclone's episode: a later episode (the cyclone still going) is fetched again. */
async function swath(p: any): Promise<{ zone: string, geometry: any }[]> {
  const db = await envDb();
  const event = String(p.eventid), episode = String(p.episodeid ?? '');
  const held = (await db.query('select zones from env_tracks where event = $1 and episode = $2', [event, episode])).rows[0];
  if (held) { return held.zones; }
  const url = p.url?.geometry || `${API().replace(/events\/geteventlist\/SEARCH$/, 'polygons/getgeometry')}?eventtype=TC&eventid=${event}&episodeid=${episode}`;
  try {
    const r = await gdacsGet(url, 300000, 2);       // a big cyclone's geometry takes minutes to come
    const body: any = r.ok ? await r.json() : null;
    if (body?.features) {
      const zones = body.features.filter((f: any) => ZONES[f.properties?.Class] && !f.properties?.featuretype && /km\/h/.test(f.properties?.polygonlabel || ''))
        .map((f: any) => ({ zone: f.properties.Class, geometry: f.geometry }));
      await db.query(`insert into env_tracks (event, episode, zones) values ($1, $2, $3::jsonb)
                      on conflict (event) do update set episode = excluded.episode, zones = excluded.zones, fetched_at = now()`, [event, episode, JSON.stringify(zones)]);
      return zones;
    }
  } catch { /* below */ }
  throw new Error(`GDACS gave no track for ${p.name || event}`);
}

/** What a cyclone left to match later needs of its GDACS properties. */
const slim = (p: any) => ({ eventid: p.eventid, episodeid: p.episodeid, name: p.name, alertlevel: p.alertlevel, fromdate: p.fromdate, todate: p.todate,
                            severitydata: p.severitydata, url: { geometry: p.url?.geometry, report: p.url?.report } });

/** A cyclone matched to the cells its swath covered. */
async function matchCyclone(p: any, cells: any[]): Promise<number> {
  const zones = await swath(p);
  const day = String(p.fromdate || '').slice(0, 10);
  let n = 0;
  for (const c of cells) {
    const hit = Object.keys(ZONES).find(z => zones.some(x => x.zone === z && inside(c.lon, c.lat, x.geometry)));
    if (!hit) { continue; }
    await keep(c.cell, day, 'TC', p, ZONES[hit].severity, { zone: ZONES[hit].label, windKmh: ZONES[hit].kmh });
    n++;
  }
  return n;
}

async function keep(cell: string, day: string, kind: string, p: any, severity: string, details: any): Promise<void> {
  const db = await envDb();
  await db.query(`insert into env_events (cell, day, kind, source, ref, severity, peak, unit, details) values ($1, $2, $3, 'gdacs', $4, $5, $6, $7, $8::jsonb)
                  on conflict (cell, day, kind, source, ref) do update set severity = excluded.severity, peak = excluded.peak, details = excluded.details`,
                 [cell, day, `disaster-${kind}`, String(p.eventid || ''), severity, p.severitydata?.severity ?? null, p.severitydata?.severityunit || null,
                  JSON.stringify({ label: KINDS[kind].label, name: p.name || '', alertLevel: String(p.alertlevel || 'Green'), severityText: p.severitydata?.severitytext || null,
                                   to: String(p.todate || '').slice(0, 10), report: p.url?.report || null, credit: 'GDACS', ...details })]);
}

/** A window of days: every event matched to the cells near it (cyclones: the cells their swath covered; the others:
 *  the cells within a distance of where they were reported, by kind and alert level). Cyclones whose track GDACS
 *  wouldn't give, or that the run had no time left for, come back in `pending`, to be matched on a later run. */
export async function matchWindow(from: string, to: string, deadline = Infinity): Promise<{ matched: number, pending: any[] }> {
  const db = await envDb();
  const cells = (await db.query('select cell, lat, lon from env_cells')).rows;
  let n = 0;
  const pending: any[] = [];
  const kinds = Object.keys(KINDS);
  const fetched = await Promise.all(kinds.map(k => fetchKind(k, from, to)));    // GDACS is slow: the kinds side by side
  for (const [i, kind] of kinds.entries()) {
    for (const f of fetched[i]) {
      const p = f.properties || {}, [lon, lat] = f.geometry?.coordinates || [];
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) { continue; }
      const level = String(p.alertlevel || 'Green');
      const day = String(p.fromdate || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { continue; }
      if (kind === 'TC') {
        if (!cells.some((c: any) => km(lat, lon, c.lat, c.lon) <= 5000)) { continue; }   // a cyclone's track spans a few thousand km at most
        if (Date.now() > deadline) { pending.push(slim(p)); continue; }
        try { n += await matchCyclone(p, cells); } catch { pending.push(slim(p)); }
        continue;
      }
      const radius = KINDS[kind].km[level] ?? KINDS[kind].km.Green;
      for (const c of cells) {
        const d = km(lat, lon, c.lat, c.lon);
        if (d > radius) { continue; }
        await keep(c.cell, day, kind, p, SEVERITY[level] || 'minor', { distanceKm: Math.round(d) });
        n++;
      }
    }
  }
  return { matched: n, pending };
}

/** The days since GDACS was last read (back to the oldest cell's data the first time), a dozen windows a run. */
export async function pullDisasters(store: Store): Promise<{ windows: number, matched: number, through: string | null, pending?: string[] }> {
  const db = await envDb();
  const row = (await db.query(`select to_char(min(from_day), 'YYYY-MM-DD') as d, count(*)::int as n from env_cells`)).rows[0];
  const oldest = row?.d, cells = row?.n || 0;
  if (!oldest) { return { windows: 0, matched: 0, through: null }; }
  const mark = await store.records.get('installation', 'environment-gdacs').catch(() => null);
  const today = iso(new Date());
  // new cells (newly placed assets) have their past matched too: back to the oldest data, once (matching again changes
  // nothing); a backfill longer than a run goes on where it stopped
  const restart = !mark || ((mark.cells ?? 0) < cells && !mark.backfill);
  const backfill = restart || !!mark?.backfill;
  let from = restart ? oldest : mark.backfill ? addDays(mark.through, 1) : addDays(mark.through, -3);   // the last 3 days again: alerts change
  let windows = 0, matched = 0, through = mark?.through || null;
  const deadline = Date.now() + BUDGET_MS;
  // cyclones left from earlier runs first (tracks GDACS didn't give then); one that failed 5 times is given up
  const pending: any[] = [];
  const cellRows = (await db.query('select cell, lat, lon from env_cells')).rows;
  for (const p of (mark?.pending || []) as any[]) {
    if (Date.now() > deadline) { pending.push(p); continue; }
    try { matched += await matchCyclone(p, cellRows); } catch { if ((p.tries || 0) + 1 < 5) { pending.push({ ...p, tries: (p.tries || 0) + 1 }); } }
  }
  while (from <= today && windows < WINDOWS_PER_RUN && Date.now() < deadline) {
    const to = addDays(from, WINDOW_DAYS - 1) < today ? addDays(from, WINDOW_DAYS - 1) : today;
    const m = await matchWindow(from, to, deadline);
    matched += m.matched;
    for (const p of m.pending) { if (!pending.some(x => x.eventid === p.eventid)) { pending.push(p); } }
    through = to; windows++;
    from = addDays(to, 1);
    const done = from > today;
    await store.records.transaction(async tx => { tx.set('installation', 'environment-gdacs', { through, at: new Date(), backfill: backfill && !done, cells: done ? cells : (mark?.cells ?? 0), pending }); });
  }
  if (!windows) {     // no window read: nothing left (the backfill is over), or no time left after the pending cyclones
    const over = from > today;
    await store.records.transaction(async tx => { tx.set('installation', 'environment-gdacs', { ...(mark || {}), through, at: new Date(), backfill: backfill && !over, cells: over ? cells : (mark?.cells ?? 0), pending }); });
  }
  return { windows, matched, through, pending: pending.map(p => p.name || String(p.eventid)) };
}
