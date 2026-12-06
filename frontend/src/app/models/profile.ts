/**
 * Asset class profiles: how an asset class is inspected and reported. A profile bundles
 *   components     the asset's breakdown (they become its starting tags), each with the data it captures
 *   severityScale  levels for findings, each saying which condition it means (so dashboards read any scale)
 *   defectClasses  what can be found, with the scale's levels (they become an inspection's defect classes)
 *   references     the standards the profile is informed by; report: the report's sections; retentionYears
 *   inspectionTypes the kinds of inspection done on such assets (aerial thermography, drone blade inspection...): a new
 *                  inspection is one of them, which sets its methods and the data it expects
 *
 * profile_library/{key}__v{version}   published by Oceans AI (functions: publishLibraryProfile); read-only to all
 * asset_profiles/{orgId}__{key}__v{n} an organisation's profiles, managed by its owners, admins and standards
 *                                     reviewers (organisations/{id}.standardsReviewers); every change is a new version
 *                                     (status active, older ones superseded). An inspection records the version it
 *                                     used (project.profile). Shown as v{library version}.{subVersion}: v2.0 is library
 *                                     v2 as added, v2.1 the organisation's first change to it.
 * profile_proposals/{projectId}__{tagId}  changes inspection teams made to a profile's defect classes (added or
 *                                     changed in an inspection), raised by the functions (proposals.ts) for reviewers
 *                                     to accept into a new version, merge into an existing class, or reject.
 *
 * Defect classes keep their key for life (renames keep it), so findings, proposals and library updates match them.
 * A class no longer used is retired, not removed: older inspections still refer to it, and a library update doesn't
 * bring it back.
 */
export type ConditionKey = 'none' | 'minor' | 'moderate' | 'severe';

export interface SeverityLevel { level: number; label: string; description?: string; action?: string; condition: ConditionKey; }
export interface DataStream { type: 'findings' | 'timeseries' | 'events'; name?: string; unit?: string; }
/**
 * Thermal limits (functions/src/thermal.ts): a spot hotter than maxTemp (°C), or more than maxDeltaT (K) above the
 * image's median, is a hotspot. Components (and tags) can have their own maxTemp / maxDeltaT; the profile's also
 * says which class hotspots are filed under, the smallest spot that counts and severity by temperature difference.
 */
export interface ThermalLimits {
  maxTemp?: number | null; maxDeltaT?: number | null;
  minAreaPx?: number | null; hotspotClass?: string | null; bands?: { level: number, minDeltaT: number }[];
  pv?: any;                              // PV thermography settings (services/thermal/utils/pv_scan.py), solar profiles
}
export interface ProfileComponent { key: string; name: string; parent?: string | null; code?: string; description?: string; streams?: DataStream[]; thermal?: ThermalLimits; }
export interface DefectClass {
  key: string; name: string; description?: string; components?: string[];
  reference?: string;                    // the standard and damage mechanism it is drawn from (reports: the class's "Standard reference")
  methods?: string[];                    // inspection methods it applies to (models/methods.ts); unset: guessed from the name
  standards?: string[];                  // the standards (reference codes) it belongs to: offered only when one applies; none: always
  levels?: SeverityLevel[];              // its own levels, instead of the profile's scale
  retired?: boolean;                     // not offered to new inspections
  addOn?: boolean;                       // an add-on: a class of the pack's (or the organisation's) own, not from any standard
  addedFrom?: ProposalSource | null;     // added by the organisation from an inspection
  changedFrom?: ProposalSource | null;   // last changed from an inspection
}
/**
 * A kind of inspection (picked when an inspection is made): the methods that go together in it, the data it expects
 * (review/data-types.ts keys), and settings by method (models/methods.ts METHOD_SETTINGS) that its inspections start with.
 */
export interface InspectionType {
  key: string; title: string; summary?: string;
  methods: string[];
  data?: string[];
  settings?: Record<string, Record<string, any>>;
}
export interface ProposalSource { proposalId: string; projectId: string; projectName?: string; by?: string; byName?: string; acceptedBy?: string; at?: any; }
/**
 * A standard the profile's work can be informed by. `always`: every inspection with the profile applies it; otherwise
 * it is ticked for a new inspection unless `byDefault` is false (functions/src/standards-applied.ts).
 */
export interface ProfileReference { code: string; title: string; always?: boolean; byDefault?: boolean; }

export interface AssetProfile {
  id?: string;
  /** Which assets it is for: the organisation's (missing), a client's or a site's (functions/src/profile-scope.ts). */
  scope?: { kind: 'org' | 'client' | 'site', id?: string | null, name?: string | null } | null;
  key: string;
  title: string;
  industry: string;
  assetClasses: string[];
  version: number;
  summary?: string;
  components: ProfileComponent[];
  severityScale: { name: string, levels: SeverityLevel[] };
  defectClasses: DefectClass[];
  references: ProfileReference[];
  report?: { sections: string[] };
  thermal?: ThermalLimits;
  inspectionTypes?: InspectionType[];
  retentionYears?: number;
  note?: string;
  // organisation profiles only
  domain?: string;
  /** active: in use; superseded: an older version; inactive: switched off, or replaced by another at its level. */
  status?: 'active' | 'superseded' | 'inactive';
  basedOn?: { key: string, version: number } | null;
  subVersion?: number;
  levelMap?: { from: number, levels: Record<string, number> } | null;   // where the previous version's levels went (scale reordered or levels removed)
  changePolicy?: ChangePolicy;           // what inspection teams may do with its defect classes (default open)
  locked?: boolean;                      // older versions: true = locked
  changeNote?: string;
  createdBy?: string;
  createdAt?: any;
}

/**
 * What inspection teams may do with a profile's defect classes in its inspections:
 *   open       propose classes and changes, or keep a class to the inspection (saying which standard class it falls under)
 *   proposals  every new class or change is proposed
 *   locked     no changes
 */
export type ChangePolicy = 'open' | 'proposals' | 'locked';
export const POLICY_TEXT: Record<ChangePolicy, string> = {
  open: 'Open: teams propose changes or keep classes to an inspection',
  proposals: 'Proposals only: every new class or change is proposed',
  locked: 'Locked: no changes from inspections',
};
export function policyOf(p: AssetProfile): ChangePolicy {
  return p?.changePolicy || (p?.locked ? 'locked' : 'open');
}

/** A class an inspection team kept to their inspection (listed by the functions, proposals.ts). */
export interface InspectionClass {
  id?: string; domain: string; profileKey: string; projectId: string; projectName?: string; assetId?: string; tagId: string;
  name: string; nameKey: string; description?: string; reason?: string; rollsUpTo?: string | null; updatedAt?: any;
}

export const STREAM_LABELS: Record<DataStream['type'], string> = { findings: 'Inspection findings', timeseries: 'Readings', events: 'Events' };

/** The condition a finding stands for: from its inspection's scale when recorded, otherwise from its level number. */
export function conditionKeyOfLevel(level: number, scale?: { levels: SeverityLevel[] }): ConditionKey {
  const found = scale?.levels?.find(l => l.level === level);
  if (found) { return found.condition; }
  return level >= 3 ? 'severe' : level === 2 ? 'moderate' : level >= 1 ? 'minor' : 'none';
}

/** A version's name: v{library version}.{organisation change} (v2.1), or v{n} for a profile not from the library. */
export function versionLabel(p: AssetProfile): string {
  if (!p) { return ''; }
  if (!p.basedOn) { return `v${p.version}`; }
  return `v${p.basedOn.version}.${p.subVersion ?? Math.max(0, p.version - 1)}`;
}

/** The levels a defect class uses: its own, or the profile's scale. */
export function classLevels(p: AssetProfile, d: DefectClass): SeverityLevel[] {
  return d.levels?.length ? d.levels : (p.severityScale?.levels || []);
}

export interface ProfileProposal {
  id?: string;
  domain: string;
  profileKey: string;
  profileVersion: number;              // the version the inspection used
  kind: 'add' | 'change';
  classKey?: string | null;            // the class changed
  proposed: { name: string, description?: string, levels?: SeverityLevel[] };
  original?: { name: string, description?: string, levels?: SeverityLevel[] } | null;
  changes?: string[];                  // name, description, levels
  projectId: string; projectName?: string; assetId?: string; tagId: string;
  proposedBy?: string; proposedByName?: string; proposedAt?: any;
  status: 'open' | 'accepted' | 'merged' | 'rejected' | 'withdrawn';
  decidedBy?: string; decidedAt?: any; decisionNote?: string;
  resultVersion?: number; resultClassKey?: string; mergedInto?: string; rollsUpTo?: string | null;
}

/** Where a class stands against the library version the profile is based on. */
export type ClassOrigin = 'original' | 'modified' | 'added';
const levelText = (ls: SeverityLevel[]) => JSON.stringify((ls || []).map(l => [l.level, l.label || '', l.action || '', l.condition || '']));
export function classFields(p: AssetProfile, d: DefectClass): Record<string, string> {
  return { name: d.name || '', description: d.description || '', components: JSON.stringify([...(d.components || [])].sort()),
           levels: levelText(classLevels(p, d)) };
}
export function classOrigin(p: AssetProfile, d: DefectClass, library: AssetProfile | null): { origin: ClassOrigin, changed: string[], original?: DefectClass } {
  const original = library?.defectClasses?.find(x => x.key === d.key);
  if (!original) { return { origin: library || d.addedFrom ? 'added' : 'original', changed: [] }; }
  const a = classFields(library, original), b = classFields(p, d);
  const changed = Object.keys(a).filter(k => a[k] !== b[k]);
  return { origin: changed.length ? 'modified' : 'original', changed, original };
}
