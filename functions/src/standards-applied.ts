/**
 * The standards an inspection applies (decision 2026-11-12: chosen per inspection, starting from its client's defaults).
 *
 * A profile lists the standards its work can be informed by (profile.references: { code, title, always?, byDefault? }):
 * `always` ones apply to every inspection with it (the organisation's own procedure, say); the others are ticked for a
 * new inspection unless `byDefault` is false. An inspection keeps what it applies (project.standards: { code, title,
 * custom? }), a client's specification among them (custom). A defect class can name the standards it belongs to
 * (class.standards: codes): it is offered only when one of them applies; a class naming none always is.
 *
 * A client can set the standards its inspections apply (client.defaultStandards, decision 2026-11-12): a new inspection
 * of its asset starts from them (the last inspection's, when repeated, come first; the profile's when it has none).
 *
 * A reference can be for some subclasses of the class only (r.subclasses: names, as frontend/src/app/models/
 * subclasses.ts lists them; 2026-11-20): an inspection of an asset of another subclass doesn't start with it, nor is
 * it always applied there (it can still be chosen). An asset whose subclass isn't given gets them all.
 *
 * Older inspections without project.standards apply all their profile's references, as before. The platform's work is
 * informed by standards: it never claims compliance.
 */
export interface Applied { code: string, title: string, custom?: boolean }

const text = (v: any, max: number) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, max);

/** Whether a reference is for an asset of this subclass (none given on either side: it is). */
export function referenceFor(r: any, subClass?: string | null): boolean {
  const only: string[] = Array.isArray(r?.subclasses) ? r.subclasses.filter((x: any) => typeof x === 'string' && x.trim()) : [];
  const sub = String(subClass || '').trim().toLowerCase();
  return !only.length || !sub || only.some(x => x.trim().toLowerCase() === sub);
}

/** A profile's standards (its references with a code); with a subclass, those for it only. */
export function referencesOf(profile: any, subClass?: string | null): { code: string, title: string, always: boolean, byDefault: boolean }[] {
  return (Array.isArray(profile?.references) ? profile.references : []).filter((r: any) => r?.code && (subClass === undefined || referenceFor(r, subClass)))
    .map((r: any) => ({ code: String(r.code), title: String(r.title || ''), always: !!r.always, byDefault: r.byDefault !== false }));
}

/** What a new inspection with the profile applies when nobody chose: the always ones and those ticked by default. */
export function defaultStandards(profile: any, subClass?: string | null): Applied[] {
  return referencesOf(profile, subClass ?? null).filter(r => r.always || r.byDefault).map(r => ({ code: r.code, title: r.title }));
}

/**
 * The standards given for an inspection, checked against its profile: its own (named by code) and custom ones (a
 * client's specification: a code or name and a title); the always ones put in. Throws a message for anything else.
 */
export function checkedStandards(profile: any, given: any, subClass?: string | null): Applied[] {
  if (!Array.isArray(given) || given.length > 30) { throw new Error('standards: a list (up to 30)'); }
  const refs = referencesOf(profile);
  const out: Applied[] = [];
  for (const g of given) {
    const code = text(typeof g === 'string' ? g : g?.code, 80);
    if (!code) { throw new Error('A standard is named by its code'); }
    if (out.some(x => x.code.toLowerCase() === code.toLowerCase())) { continue; }
    const r = refs.find(x => x.code === code);
    if (r) { out.push({ code: r.code, title: r.title }); continue; }
    if (!g?.custom) { throw new Error(`${code} isn't one of the profile's standards: add it as the client's specification`); }
    out.push({ code, title: text(g.title, 300), custom: true });
  }
  referencesOf(profile, subClass ?? null).filter(r => r.always && !out.some(x => x.code === r.code)).forEach(r => out.unshift({ code: r.code, title: r.title }));
  return out;
}

/** A client's default standards checked: codes and titles, a client's own specification marked (custom). */
export function checkedDefaults(given: any): Applied[] {
  if (!Array.isArray(given) || given.length > 30) { throw new Error('defaultStandards: a list (up to 30)'); }
  const out: Applied[] = [];
  for (const g of given) {
    const code = text(typeof g === 'string' ? g : g?.code, 80);
    if (!code) { throw new Error('A standard is named by its code'); }
    if (!out.some(x => x.code.toLowerCase() === code.toLowerCase())) { out.push({ code, title: text(g?.title, 300), ...(g?.custom ? { custom: true } : {}) }); }
  }
  return out;
}

/** What a new inspection applies from its client's defaults: the profile's standards among them, the others as the
 *  client's specifications, and the profile's always ones. */
export function fromDefaults(profile: any, defaults: Applied[], subClass?: string | null): Applied[] {
  const refs = referencesOf(profile);
  return checkedStandards(profile, defaults.map(d => refs.some(r => r.code === d.code) ? d.code : { code: d.code, title: d.title, custom: true }), subClass);
}

/** What an inspection applies: its own choice, else (older ones) all its profile's references. */
export function appliedOf(project: any, profile: any): Applied[] {
  if (Array.isArray(project?.standards)) { return project.standards; }
  return referencesOf(profile).map(r => ({ code: r.code, title: r.title }));
}

/** Whether a defect class is offered under the standards applied (one that names none always is). */
export function classApplies(cls: any, applied: Applied[] | null | undefined): boolean {
  const own: string[] = Array.isArray(cls?.standards) ? cls.standards : [];
  if (!own.length || !applied) { return true; }
  return own.some(code => applied.some(a => a.code === code));
}
