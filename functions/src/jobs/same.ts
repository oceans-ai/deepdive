/** Equal content, whatever order its keys are in: the database gives maps back with their keys sorted, so a record read
 *  back must compare equal to the same content as the code builds it (else "unchanged, not written" never holds). */
export function canonical(v: any): any {
  if (Array.isArray(v)) { return v.map(canonical); }
  if (v && typeof v === 'object' && typeof v.toDate !== 'function') {
    return Object.keys(v).sort().reduce((o: any, k) => { o[k] = canonical(v[k]); return o; }, {});
  }
  return v;
}

export const same = (a: any, b: any): boolean => JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));
