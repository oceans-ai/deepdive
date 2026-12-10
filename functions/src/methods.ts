/**
 * Inspection methods (frontend/src/app/models/methods.ts describes them): which methods a defect class applies to,
 * and the method a finding was marked with.
 */
export const METHOD_KEYS = ['visual', 'thermal', 'xray', 'ut', 'paut', 'pec'];   // ultrasonic and eddy current since 1.0.3

/** A class without methods set: temperature words mean thermal, otherwise visual. */
export function guessMethods(name: string): string[] {
  return /hot ?spot|overheat|temperature|thermal|bypass diode|module offline/i.test(name || '') ? ['thermal'] : ['visual'];
}

/** The methods of an inspection class (tag) or profile class (name), sorted. */
export function classMethods(c: any): string[] {
  const own = (c?.methods || []).filter((m: string) => METHOD_KEYS.includes(m));
  return [...(own.length ? own : guessMethods(c?.tag || c?.name))].sort();
}
