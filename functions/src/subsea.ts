/**
 * An offshore wind turbine's support structure below the tower (step D7): which turbines are offshore, and a
 * monopile-type substructure described by a few numbers (kept on the asset, `substructure`).
 *
 * Offshore: a floating wind turbine, or a wind turbine whose foundation (the asset's `foundation`, set on its details)
 * is anything but onshore. Not said: not offshore, so no subsea map.
 *
 * The substructure (monopile, gravity base, suction bucket or tripod; a jacket foundation is described as a jacket,
 * ../jacket.ts):
 *   interface      the transition piece's top: the tower's flange (m to the datum)
 *   tpBottom       the transition piece's bottom, where it meets the pile (m); none: no transition piece drawn
 *   seabed         the seabed (m, negative)
 *   diameter       the pile's diameter (m)
 *   datum          LAT or MSL
 *   boatLanding    the bearing the boat landing faces (°), or none
 *   jTubes         [{name, bearing}]: the J-tubes (cables up the structure)
 *   anodes         [elevation]: anode levels
 */
import { classOfAsset } from './packs';

export interface Substructure {
  interface: number, tpBottom: number | null, seabed: number, diameter: number, datum: 'LAT' | 'MSL',
  boatLanding: number | null, jTubes: { name: string, bearing: number }[], anodes: number[],
}

export const OFFSHORE_FOUNDATIONS = ['monopile', 'jacket', 'gravity-base', 'suction-bucket', 'tripod', 'floating'];
export const FOUNDATION_TEXT: Record<string, string> = {
  onshore: 'Onshore', monopile: 'Monopile', jacket: 'Jacket', 'gravity-base': 'Gravity base', 'suction-bucket': 'Suction bucket',
  tripod: 'Tripod', floating: 'Floating',
};

const WIND = ['wind-turbine', 'floating-wind-turbine'];

/** An asset's class as the packs know it (assetClass, else the older screens' type: assetType). */
const classOf = (asset: any) => String(classOfAsset(asset) || '');

/** A wind turbine's foundation: floating for a floating turbine; as set; '' when not said. */
export function foundationOf(asset: any): string {
  if (classOf(asset) === 'floating-wind-turbine') { return 'floating'; }
  return WIND.includes(classOf(asset)) && typeof asset?.foundation === 'string' ? asset.foundation : '';
}

/** Whether a wind turbine stands offshore (its subsea parts are mapped). */
export function isOffshoreTurbine(asset: any): boolean { return OFFSHORE_FOUNDATIONS.includes(foundationOf(asset)); }

const n = (v: any) => Number(v);
const fail = (m: string) => { const e: any = new Error(m); e.status = 400; throw e; };
const bearing = (v: any, what: string) => {
  if (v === null || v === undefined || v === '') { return null; }
  const b = n(v);
  if (!Number.isFinite(b) || b < 0 || b > 360) { fail(`${what}: a bearing from 0 to 360°`); }
  return Math.round((b % 360) * 10) / 10;
};

/** A substructure as given, checked. */
export function substructureOf(b: any): Substructure {
  const top = n(b?.interface), seabed = n(b?.seabed), dia = n(b?.diameter);
  if (!Number.isFinite(top) || top < -50 || top > 60) { fail('The interface (the transition piece\'s top): -50 to 60 m'); }
  if (!Number.isFinite(seabed) || seabed >= top || seabed < -300) { fail('The seabed: below the interface, above -300 m'); }
  if (!(dia > 0 && dia <= 30)) { fail('The pile\'s diameter: 0 to 30 m'); }
  let tp: number | null = null;
  if (b?.tpBottom !== undefined && b?.tpBottom !== null && b?.tpBottom !== '') {
    tp = n(b.tpBottom);
    if (!Number.isFinite(tp) || tp >= top || tp <= seabed) { fail('The transition piece\'s bottom: between the interface and the seabed'); }
  }
  const jt = Array.isArray(b?.jTubes) ? b.jTubes : [];
  if (jt.length > 12) { fail('Up to 12 J-tubes'); }
  const an = Array.isArray(b?.anodes) ? b.anodes.map(n) : [];
  if (an.length > 40 || an.some((e: number) => !Number.isFinite(e) || e > top || e < seabed)) { fail('Anodes: elevations between the seabed and the interface'); }
  return {
    interface: top, tpBottom: tp, seabed, diameter: dia, datum: b?.datum === 'MSL' ? 'MSL' : 'LAT',
    boatLanding: bearing(b?.boatLanding, 'The boat landing'),
    jTubes: jt.map((j: any, i: number) => ({ name: String(j?.name || `J${i + 1}`).slice(0, 20), bearing: bearing(j?.bearing, `J-tube ${i + 1}`) ?? fail(`J-tube ${i + 1}: its bearing`) })),
    anodes: an.map((e: number) => Math.round(e * 10) / 10).sort((x: number, y: number) => y - x),
  };
}

/** A clock position (12 o'clock north, 3 east) as a bearing; null when not a clock position. */
export function bearingOfClock(h: any): number | null {
  const v = n(h);
  return h === null || h === undefined || h === '' || !Number.isFinite(v) || v < 0 || v > 12 ? null : (v % 12) * 30;
}
