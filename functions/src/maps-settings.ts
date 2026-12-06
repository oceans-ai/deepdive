/**
 * Where the app's maps come from (security review G4): every browser fetches map pictures (tiles) and sends address
 * searches to these servers. Chosen by the installation's operators (Operator › Installation › Maps):
 *
 *   public  OpenStreetMap's servers (tile.openstreetmap.org, nominatim.openstreetmap.org): the default
 *   own     the installation's own tile server and geocoder (sovereignty, on premises)
 *   off     no map pictures and no address search; places are typed as coordinates
 *
 *   GET /v1/maps            anyone (the app reads it when it starts)
 *   PUT /v1/operator/maps   { mode, tiles?, geocoder?, attribution? }   operators
 *
 * The privacy notice says which (api/legal.ts).
 */
import { Router } from 'express';
import { AccessError } from './access';
import { Store } from './api/store';
import { handler } from './api/http';

export type MapsMode = 'public' | 'own' | 'off';
const OSM = { tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', geocoder: 'https://nominatim.openstreetmap.org',
              attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' };

export async function mapsSettings(store: Store): Promise<{ mode: MapsMode, tiles: string | null, geocoder: string | null, attribution: string }> {
  const m: any = (await store.records.get('installation', 'maps').catch(() => null)) || {};
  const mode: MapsMode = ['own', 'off'].includes(m.mode) ? m.mode : 'public';
  if (mode === 'off') { return { mode, tiles: null, geocoder: null, attribution: '' }; }
  if (mode === 'own') { return { mode, tiles: m.tiles || null, geocoder: m.geocoder || null, attribution: m.attribution || '' }; }
  return { mode, ...OSM };
}

/** For the privacy notice: who receives what from people's browsers for maps. */
export async function mapsLine(store: Store): Promise<string> {
  const m = await mapsSettings(store);
  return m.mode === 'public' ? '- **Maps:** map pictures and address searches come from OpenStreetMap\'s servers (openstreetmap.org), which see your browser\'s address and what you search for.'
    : m.mode === 'own' ? '- **Maps:** map pictures and address searches come from this installation\'s own map servers.' : '';
}

const url = (v: any, what: string, needsXYZ = false) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) { return null; }
  if (!/^https:\/\//.test(s) || s.length > 500) { throw new AccessError(400, `${what}: an https address`); }
  if (needsXYZ && !(s.includes('{z}') && s.includes('{x}') && s.includes('{y}'))) { throw new AccessError(400, `${what}: with {z}, {x} and {y} in it, e.g. https://tiles.example.com/{z}/{x}/{y}.png`); }
  return s;
};

export function mapsRoutes(store: Store): { open: Router, operator: Router } {
  const open = Router(), operator = Router();
  open.get('/', handler(async (_req, res) => { res.json(await mapsSettings(store)); }));
  operator.put('/maps', handler(async (req, res) => {
    const { requireOperator } = require('./api/operator');
    await requireOperator(store, res.locals.uid);
    const b = req.body || {};
    if (!['public', 'own', 'off'].includes(b.mode)) { throw new AccessError(400, 'mode: public (OpenStreetMap), own (your servers) or off'); }
    const rec: any = { mode: b.mode, by: res.locals.uid, at: new Date().toISOString() };
    if (b.mode === 'own') {
      rec.tiles = url(b.tiles, 'The tile server', true);
      rec.geocoder = url(b.geocoder, 'The address search (a Nominatim server)');
      rec.attribution = typeof b.attribution === 'string' ? b.attribution.trim().replace(/<[^>]*>/g, '').slice(0, 300) : '';
      if (!rec.tiles) { throw new AccessError(400, 'Your tile server\'s address'); }
    }
    await store.records.create('installation', 'maps', rec).catch(() => store.records.update('installation', 'maps', () => rec));
    res.json(await mapsSettings(store));
  }));
  return { open, operator };
}
