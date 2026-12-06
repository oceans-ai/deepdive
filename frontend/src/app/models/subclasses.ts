/**
 * Subclasses of the asset classes (hierarchy.ts ASSET_CLASSES): what kind of tank, vessel or piping an asset is, picked
 * in its Details › Specification (asset.eqSubClass, the reports' "asset.subClass"). Free text stays allowed for anything
 * not listed.
 *
 * A profile's standard can be for some subclasses only (profile.references[].subclasses: these names): an inspection
 * of an asset of another subclass isn't offered it (functions/src/standards-applied.ts). An asset whose subclass isn't
 * given is offered all of its profile's standards.
 *
 * Draft lists (2026-11-20), modelled on ISO 14224's equipment types where it has them and on common practice
 * elsewhere: to be reviewed by industry experts with the profiles (docs/P8-LIBRARY-PROFILES.md).
 */
export const SUBCLASSES: Record<string, string[]> = {
  'pressure-vessel': ['Separator', 'Scrubber', 'Drum', 'Column', 'Reactor', 'Heat exchanger (shell and tube)', 'Filter vessel', 'Air receiver', 'Pig trap'],
  'storage-tank': ['Fixed roof (atmospheric)', 'External floating roof (atmospheric)', 'Internal floating roof (atmospheric)',
                   'Sphere (pressurised)', 'Bullet (pressurised)', 'Refrigerated'],
  'piping-system': ['Process piping', 'Utility piping', 'Flare piping', 'Small-bore piping', 'Buried piping'],
  'process-unit': ['Process unit', 'Utility unit', 'Compression', 'Water treatment'],
  'platform': ['Fixed production', 'Wellhead', 'Accommodation', 'Compression'],
  'flare': ['Elevated flare stack', 'Flare boom', 'Ground flare'],
  'pipeline': ['Onshore pipeline', 'Subsea export pipeline', 'Infield flowline'],
  'riser': ['Rigid riser', 'Flexible riser', 'Steel catenary riser'],
  'subsea-cable': ['Array cable', 'Export cable'],
  'solar-block': ['Single-axis tracker', 'Fixed tilt', 'Rooftop'],
  'inverter-station': ['Central inverter', 'String inverters'],
  'vessel': ['Tanker', 'Offshore supply vessel', 'FPSO', 'Barge'],
  'bridge': ['Beam', 'Truss', 'Arch', 'Suspension', 'Cable-stayed'],
  'telecom-tower': ['Lattice tower', 'Monopole', 'Guyed mast'],
};

export function subclassesOf(classId: string | null | undefined): string[] {
  return (classId && SUBCLASSES[classId]) || [];
}

/** Whether a profile's reference is for an asset of this subclass (none given on either side: it is). */
export function referenceFor(ref: any, subClass: string | null | undefined): boolean {
  const only: string[] = Array.isArray(ref?.subclasses) ? ref.subclasses.filter((s: any) => typeof s === 'string' && s.trim()) : [];
  const sub = String(subClass || '').trim().toLowerCase();
  return !only.length || !sub || only.some(s => s.trim().toLowerCase() === sub);
}
