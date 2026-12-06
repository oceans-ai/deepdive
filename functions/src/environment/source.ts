/**
 * The installation's source of public environmental data, chosen by its operators (the Operator page, Environmental
 * data; docs/ENVIRONMENT.md), and the client that reads it. Open-Meteo's interface, three ways:
 *
 *   public        Open-Meteo's free hosted API: for non-commercial use only (its terms), so choosing it asks the
 *                 operator to say this installation is non-commercial (testing, research)
 *   commercial    Open-Meteo's hosted API with the installation's own subscription key (customer-… addresses, &apikey=)
 *   self-hosted   the installation's own Open-Meteo server (open source, AGPLv3): no limits, nothing leaves
 *   off           none (the default): nothing is fetched
 *
 * The data itself is CC BY 4.0 (Open-Meteo; ERA5 and CAMS from Copernicus, DWD, NOAA…): credited wherever it is shown.
 * Record installation/environment: { mode, baseUrl?, key: { sealed, hint }?, minHours, backfillDays, retentionYears,
 * declaration?, by, at }.
 */
import { open } from '../secret-box';
import { EnvApi, ENV_VARIABLES } from './variables';
import type { Store } from '../api/store';

export type EnvMode = 'off' | 'public' | 'commercial' | 'self-hosted';
export interface EnvSettings {
  mode: EnvMode; baseUrl?: string | null; key?: { sealed: string, hint: string } | null;
  /** The most often any organisation may have its data fetched (hours); the operator's ceiling. */
  minHours: number;
  /** How far back a newly placed asset's data is fetched (days). */
  backfillDays: number;
  /** How long hourly values are kept (years); older days keep their daily summary. */
  retentionYears: number;
  declaration?: any;
  /** An organisation's own server (providers.ts): connected through the checked lookup, never redirected (net-guard.ts). */
  guarded?: boolean;
}
export const ENV_DEFAULTS: EnvSettings = { mode: 'off', minHours: 1, backfillDays: 730, retentionYears: 2 };

export const ATTRIBUTION = 'Weather data by Open-Meteo.com (CC BY 4.0), from ECMWF ERA5 and IFS, Copernicus CAMS and marine models, DWD and NOAA';

export async function envSettings(store: Store): Promise<EnvSettings> {
  return { ...ENV_DEFAULTS, ...((await store.records.get('installation', 'environment').catch(() => null)) || {}) };
}

const HOSTS: Record<EnvApi | 'archive', [string, string]> = {          // [path, public host]
  archive: ['/v1/archive', 'archive-api.open-meteo.com'],
  weather: ['/v1/forecast', 'api.open-meteo.com'],
  air: ['/v1/air-quality', 'air-quality-api.open-meteo.com'],
  marine: ['/v1/marine', 'marine-api.open-meteo.com'],
};

async function urlOf(s: EnvSettings, which: EnvApi | 'archive'): Promise<{ url: string, key: string | null }> {
  const [path, host] = HOSTS[which];
  if (s.mode === 'self-hosted') { return { url: `${String(s.baseUrl || '').replace(/\/$/, '')}${path}`, key: null }; }
  if (s.mode === 'commercial') { return { url: `https://customer-${host}${path}`, key: s.key?.sealed ? await open(s.key.sealed) : null }; }
  return { url: `https://${host}${path}`, key: null };
}

export interface Hourly { time: string[]; values: Record<string, (number | null)[]>; lat: number; lon: number; elevation: number | null; }

/**
 * Hourly values of one service for a place and a range of days (UTC). `which`: 'archive' (weather history), 'weather'
 * (the forecast service: the last days and today), 'air', 'marine'.
 */
export async function fetchHourly(s: EnvSettings, which: EnvApi | 'archive', lat: number, lon: number, start: string, end: string): Promise<Hourly> {
  if (s.mode === 'off') { throw new Error('No environmental data source is chosen'); }
  const api: EnvApi = which === 'archive' ? 'weather' : which;
  const vars = ENV_VARIABLES.filter(v => v.api === api);
  const { url, key } = await urlOf(s, which);
  const q = new URLSearchParams({ latitude: String(lat), longitude: String(lon), start_date: start, end_date: end, timezone: 'UTC',
                                  hourly: vars.map(v => v.om).join(','), ...(api === 'weather' ? { wind_speed_unit: 'ms' } : {}), ...(key ? { apikey: key } : {}) });
  let ok: boolean, status: number, body: any;
  if (s.guarded) {
    // an organisation's own server: the address checked is the one connected to, no redirects (security review A6)
    const axios = require('axios');
    const r = await axios.get(`${url}?${q}`, { ...require('../net-guard').guarded('providers'), timeout: 60000, validateStatus: () => true });
    ok = r.status >= 200 && r.status < 300; status = r.status; body = typeof r.data === 'object' ? r.data : {};
  } else {
    const r = await fetch(`${url}?${q}`, { signal: AbortSignal.timeout(60000) });
    ok = r.ok; status = r.status; body = await r.json().catch(() => ({}));
  }
  if (!ok || body?.error) { throw new Error(`${which}: ${body?.reason || status}`); }
  const h = body.hourly || {};
  const values: Record<string, (number | null)[]> = {};
  vars.forEach(v => { if (Array.isArray(h[v.om])) { values[v.key] = h[v.om]; } });
  return { time: h.time || [], values, lat: body.latitude, lon: body.longitude, elevation: body.elevation ?? null };
}
