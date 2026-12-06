/**
 * Role template packs (blueprint 14.3): an organisation starts from one and renames, combines or adds roles, or makes
 * its own. Only the permissions are fixed (permissions.ts). Roles keep the default pack's keys where they stand for the
 * same role (accountable-owner, inspector, ...), so choosing an industry pack renames an organisation's roles and adds
 * what it lacks. Solar and offshore: the first two markets (blueprint 22); names agreed with the user 2026-11-09. Wind: names agreed
 * 2026-11-12 (industry packs).
 */
import { FunctionalRole } from './permissions';

const ADMINS: FunctionalRole[] = [
  { key: 'org-admin', name: 'Organisation Admin', permissions: ['administer', 'manage-access'] },
  { key: 'standards-admin', name: 'Standards Admin', permissions: ['administer'], administerOnly: ['standards'] },
];

export const PACKS: Record<string, { name: string; roles: FunctionalRole[] }> = {
  generic: {
    name: 'Default',
    roles: [
      { key: 'accountable-owner', name: 'Accountable Owner', permissions: ['view', 'review', 'approve', 'manage-access'], accountable: true,
        qualificationsFor: ['approve'] },
      { key: 'integrity-engineer', name: 'Integrity Engineer', permissions: ['view', 'contribute', 'review', 'approve', 'approve-critical'],
        qualificationsFor: ['approve', 'approve-critical'] },
      { key: 'inspector', name: 'Inspector', permissions: ['view', 'contribute', 'review'] },
      { key: 'quality-checker', name: 'Quality Checker', permissions: ['view', 'review'] },
      { key: 'technician', name: 'Technician / Data contributor', permissions: ['view', 'contribute'] },
      { key: 'viewer', name: 'Viewer / Auditor', permissions: ['view'] },
      { key: 'org-admin', name: 'Organisation Admin', permissions: ['administer', 'manage-access'] },
      { key: 'standards-admin', name: 'Standards Admin', permissions: ['administer'], administerOnly: ['standards'] },
    ],
  },
  solar: {
    name: 'Solar',
    roles: [
      { key: 'accountable-owner', name: 'Asset Manager', permissions: ['view', 'review', 'approve', 'manage-access'], accountable: true, qualificationsFor: ['approve'] },
      { key: 'integrity-engineer', name: 'Performance Engineer', permissions: ['view', 'contribute', 'review', 'approve', 'approve-critical'],
        qualificationsFor: ['approve', 'approve-critical'] },
      { key: 'inspector', name: 'Inspector', permissions: ['view', 'contribute', 'review'] },
      { key: 'quality-checker', name: 'Quality Checker', permissions: ['view', 'review'] },
      { key: 'technician', name: 'O&M Technician', permissions: ['view', 'contribute'] },
      { key: 'viewer', name: 'Viewer / Auditor', permissions: ['view'] },
      ...ADMINS,
    ],
  },
  wind: {
    name: 'Wind',
    roles: [
      { key: 'accountable-owner', name: 'Asset Manager', permissions: ['view', 'review', 'approve', 'manage-access'], accountable: true, qualificationsFor: ['approve'] },
      { key: 'integrity-engineer', name: 'Blade / Structural Engineer', permissions: ['view', 'contribute', 'review', 'approve', 'approve-critical'],
        qualificationsFor: ['approve', 'approve-critical'] },
      { key: 'inspector', name: 'Inspector', permissions: ['view', 'contribute', 'review'] },
      { key: 'quality-checker', name: 'Quality Checker', permissions: ['view', 'review'] },
      { key: 'technician', name: 'Wind Technician', permissions: ['view', 'contribute'] },
      { key: 'viewer', name: 'Viewer / Auditor', permissions: ['view'] },
      ...ADMINS,
    ],
  },
  // Oil & gas and process (2026-11-22; draft names, organisations rename them)
  process: {
    name: 'Oil & gas and process',
    roles: [
      { key: 'accountable-owner', name: 'Asset Integrity Manager', permissions: ['view', 'review', 'approve', 'manage-access'], accountable: true, qualificationsFor: ['approve'] },
      { key: 'integrity-engineer', name: 'Integrity / Corrosion Engineer', permissions: ['view', 'contribute', 'review', 'approve', 'approve-critical'],
        qualificationsFor: ['approve', 'approve-critical'] },
      { key: 'technical-authority', name: 'Technical Authority', permissions: ['view', 'review', 'approve', 'approve-critical'],
        qualificationsFor: ['approve', 'approve-critical'] },
      { key: 'inspector', name: 'Inspector', permissions: ['view', 'contribute', 'review'] },
      { key: 'quality-checker', name: 'Verifier', permissions: ['view', 'review'] },
      { key: 'technician', name: 'NDT Technician', permissions: ['view', 'contribute'] },
      { key: 'viewer', name: 'Viewer / Auditor', permissions: ['view'] },
      ...ADMINS,
    ],
  },
  offshore: {
    name: 'Offshore',
    roles: [
      { key: 'accountable-owner', name: 'Asset Integrity Manager', permissions: ['view', 'review', 'approve', 'manage-access'], accountable: true, qualificationsFor: ['approve'] },
      { key: 'integrity-engineer', name: 'Integrity Engineer', permissions: ['view', 'contribute', 'review', 'approve', 'approve-critical'],
        qualificationsFor: ['approve', 'approve-critical'] },
      { key: 'technical-authority', name: 'Technical Authority', permissions: ['view', 'review', 'approve', 'approve-critical'],
        qualificationsFor: ['approve', 'approve-critical'] },
      { key: 'inspector', name: 'Inspection Engineer', permissions: ['view', 'contribute', 'review'] },
      { key: 'quality-checker', name: 'Verifier', permissions: ['view', 'review'] },
      { key: 'technician', name: 'Data Technician', permissions: ['view', 'contribute'] },
      { key: 'viewer', name: 'Viewer / Auditor', permissions: ['view'] },
      ...ADMINS,
    ],
  },
};

/**
 * Qualification types each pack suggests (identity C4; blueprint 14.3): which approval tiers each covers (T2: one
 * qualified approver; T3: safety or regulatory, two signers) and, where it is specific to them, which asset classes
 * (empty: any). Organisations add their own beside these. Names only: what a certificate is called, not a claim that
 * holding it meets any standard.
 */
export interface QualificationType { key: string; name: string; tiers: ('T2' | 'T3')[]; assetClasses?: string[]; description?: string; }

const ENGINEER: QualificationType = { key: 'chartered-engineer', name: 'Chartered Engineer', tiers: ['T2', 'T3'] };
export const QUALIFICATION_TYPES: Record<string, QualificationType[]> = {
  generic: [
    ENGINEER,
    { key: 'inspection-engineer', name: 'Inspection engineer certificate', tiers: ['T2'] },
  ],
  solar: [
    { key: 'thermography-l2', name: 'Thermography Level 2', tiers: ['T2'] },
    { key: 'thermography-l3', name: 'Thermography Level 3', tiers: ['T2', 'T3'] },
    { key: 'iec-62446-3-training', name: 'IEC TS 62446-3 thermography training', tiers: ['T2'], assetClasses: ['solar-block', 'inverter-station'] },
    { key: 'electrical-authorisation', name: 'Electrical authorisation (LV/HV)', tiers: ['T2', 'T3'] },
    ENGINEER,
  ],
  wind: [
    { key: 'gwo-bst', name: 'GWO Basic Safety Training', tiers: ['T2'] },
    { key: 'gwo-blade-repair', name: 'GWO Blade Repair', tiers: ['T2'], assetClasses: ['wind-turbine'] },
    { key: 'irata-l3', name: 'IRATA Level 3 rope access', tiers: ['T2'] },
    { key: 'blade-inspection', name: 'Blade inspection certificate', tiers: ['T2', 'T3'], assetClasses: ['wind-turbine'] },
    ENGINEER,
  ],
  process: [
    { key: 'api-510', name: 'API 510 Pressure Vessel Inspector', tiers: ['T2', 'T3'], assetClasses: ['pressure-vessel', 'process-unit'] },
    { key: 'api-570', name: 'API 570 Piping Inspector', tiers: ['T2', 'T3'], assetClasses: ['piping-system', 'pipeline', 'process-unit'] },
    { key: 'api-653', name: 'API 653 Tank Inspector', tiers: ['T2', 'T3'], assetClasses: ['storage-tank'] },
    { key: 'api-580', name: 'API 580 Risk Based Inspection', tiers: ['T2'] },
    { key: 'api-571', name: 'API 571 Corrosion and Materials', tiers: ['T2'] },
    { key: 'iso-9712-ut-2', name: 'ISO 9712 UT Level 2', tiers: ['T2'] },
    { key: 'cswip-3-1', name: 'CSWIP 3.1 Welding Inspector', tiers: ['T2'] },
    ENGINEER,
  ],
  offshore: [
    { key: 'api-510', name: 'API 510 Pressure Vessel Inspector', tiers: ['T2', 'T3'], assetClasses: ['pressure-vessel', 'platform', 'process-unit'] },
    { key: 'api-570', name: 'API 570 Piping Inspector', tiers: ['T2', 'T3'], assetClasses: ['pipeline', 'platform', 'process-unit'] },
    { key: 'api-653', name: 'API 653 Tank Inspector', tiers: ['T2', 'T3'], assetClasses: ['storage-tank'] },
    { key: 'cswip-3-4u', name: 'CSWIP 3.4U Underwater Inspection Controller', tiers: ['T2'] },
    { key: 'cswip-3-1', name: 'CSWIP 3.1 Welding Inspector', tiers: ['T2'] },
    ENGINEER,
  ],
};
