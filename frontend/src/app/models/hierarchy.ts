/**
 * Organisation structure, deployment modes and industry label presets.
 *
 * Fixed internal model:  Organisation → Client (service-provider mode only) → Site (optional) → Asset → Component
 * Aligns with ISA-95 (Enterprise / Site / Area) and ISO 14224 (Installation / Plant-Unit / Equipment / Maintainable item).
 * The words users see for Site, Asset and Component come from an industry preset chosen per organisation.
 */

/** Who the deployment is for. An asset owner starts at Sites (or Assets); a service provider starts at Clients. */
export type DeploymentMode = 'asset-owner' | 'service-provider';

export type HierarchyLevel = 'client' | 'site' | 'asset' | 'component';

export interface LevelLabels {
  singular: string;
  plural: string;
}

export interface IndustryPreset {
  id: string;
  name: string;
  labels: Record<HierarchyLevel, LevelLabels>;
}

const CLIENT: LevelLabels = { singular: 'Client', plural: 'Clients' };
const COMPONENT: LevelLabels = { singular: 'Component', plural: 'Components' };

export const INDUSTRY_PRESETS: IndustryPreset[] = [
  {
    id: 'generic', name: 'General',
    labels: { client: CLIENT, site: { singular: 'Site', plural: 'Sites' }, asset: { singular: 'Asset', plural: 'Assets' }, component: COMPONENT },
  },
  {
    id: 'offshore-wind', name: 'Wind',   // on and offshore (the Wind pack); the id stays as stored
    labels: { client: CLIENT, site: { singular: 'Wind farm', plural: 'Wind farms' }, asset: { singular: 'Turbine', plural: 'Turbines' }, component: COMPONENT },
  },
  {
    id: 'solar', name: 'Solar',
    labels: { client: CLIENT, site: { singular: 'Solar plant', plural: 'Solar plants' }, asset: { singular: 'Block', plural: 'Blocks' }, component: COMPONENT },
  },
  {
    id: 'offshore-oil-gas', name: 'Offshore oil and gas',
    labels: { client: CLIENT, site: { singular: 'Field', plural: 'Fields' }, asset: { singular: 'Platform', plural: 'Platforms' }, component: COMPONENT },
  },
  {
    id: 'process-plant', name: 'Oil & gas and process',   // the Oil & gas and process pack (2026-11-22)
    labels: { client: CLIENT, site: { singular: 'Plant', plural: 'Plants' }, asset: { singular: 'Unit', plural: 'Units' }, component: { singular: 'Equipment', plural: 'Equipment' } },
  },
  {
    id: 'maritime', name: 'Maritime',
    labels: { client: CLIENT, site: { singular: 'Fleet', plural: 'Fleets' }, asset: { singular: 'Vessel', plural: 'Vessels' }, component: COMPONENT },
  },
  {
    id: 'infrastructure', name: 'Infrastructure',
    labels: { client: CLIENT, site: { singular: 'Site', plural: 'Sites' }, asset: { singular: 'Structure', plural: 'Structures' }, component: COMPONENT },
  },
];

export const DEFAULT_PRESET_ID = 'generic';

/**
 * Kinds of asset an organisation can add. Each belongs to a word set (preset): a wind turbine sits in a
 * wind farm, a solar block in a solar plant. `word` is what one is called; `legacyType` is the asset type
 * code the older screens use (assets.assetType).
 */
/**
 * reference: what an asset of the class is drawn as. 'plan' for ground-spread sites (a solar block: a plant layout
 * DXF, its modules named and placed on the ground), 'model' for vertical structures (a 3D model plus 2D drawings).
 */
export interface AssetClass { id: string; presetId: string; word: LevelLabels; icon: string; legacyType: string; reference: 'plan' | 'model'; }

const cls = (id: string, presetId: string, singular: string, plural: string, icon: string, legacyType = 'other', reference: 'plan' | 'model' = 'model'): AssetClass =>
  ({ id, presetId, word: { singular, plural }, icon, legacyType, reference });

export const ASSET_CLASSES: AssetClass[] = [
  cls('wind-turbine', 'offshore-wind', 'Turbine', 'Turbines', 'wind_power', 'wind-turbine'),
  cls('offshore-substation', 'offshore-wind', 'Substation', 'Substations', 'electrical_services'),
  cls('met-mast', 'offshore-wind', 'Met mast', 'Met masts', 'cell_tower', 'tower'),
  cls('solar-block', 'solar', 'Block', 'Blocks', 'solar_power', 'solar', 'plan'),
  cls('inverter-station', 'solar', 'Inverter station', 'Inverter stations', 'bolt'),
  cls('platform', 'offshore-oil-gas', 'Platform', 'Platforms', 'oil_barrel'),
  cls('jacket', 'offshore-oil-gas', 'Jacket', 'Jackets', 'foundation'),
  cls('flare', 'offshore-oil-gas', 'Flare', 'Flares', 'local_fire_department', 'flare'),
  cls('pipeline', 'offshore-oil-gas', 'Pipeline', 'Pipelines', 'timeline'),
  // subsea (the Offshore industry pack, 2026-11-12)
  cls('riser', 'offshore-oil-gas', 'Riser', 'Risers', 'vertical_align_top'),
  cls('subsea-structure', 'offshore-oil-gas', 'Subsea structure', 'Subsea structures', 'water'),
  // array, export and power cables (the Offshore and Wind packs, P8)
  cls('subsea-cable', 'offshore-wind', 'Cable', 'Cables', 'cable'),
  cls('process-unit', 'process-plant', 'Unit', 'Units', 'factory'),
  cls('storage-tank', 'process-plant', 'Tank', 'Tanks', 'propane_tank'),
  cls('pressure-vessel', 'process-plant', 'Pressure vessel', 'Pressure vessels', 'propane'),
  cls('piping-system', 'process-plant', 'Piping system', 'Piping systems', 'plumbing'),
  cls('vessel', 'maritime', 'Vessel', 'Vessels', 'directions_boat'),
  cls('bridge', 'infrastructure', 'Bridge', 'Bridges', 'architecture'),
  cls('telecom-tower', 'infrastructure', 'Tower', 'Towers', 'cell_tower', 'tower'),
  cls('building', 'infrastructure', 'Building', 'Buildings', 'apartment'),
  cls('generic-asset', 'generic', 'Asset', 'Assets', 'category'),
];

export function findAssetClass(id: string): AssetClass | undefined {
  return ASSET_CLASSES.find(c => c.id === id);
}

/** An asset's class: its assetClass, or one matching its older asset type code. */
export function assetClassOf(asset: any, defaultPresetId = DEFAULT_PRESET_ID): AssetClass {
  return findAssetClass(asset?.assetClass)
    || ASSET_CLASSES.find(c => c.legacyType === asset?.assetType && c.legacyType !== 'other')
    || ASSET_CLASSES.find(c => c.presetId === defaultPresetId)
    || findAssetClass('generic-asset');
}
export const DEFAULT_DEPLOYMENT_MODE: DeploymentMode = 'asset-owner';

export function findPreset(id: string): IndustryPreset {
  return INDUSTRY_PRESETS.find(p => p.id === id) || INDUSTRY_PRESETS.find(p => p.id === DEFAULT_PRESET_ID);
}

/** Kinds of time-bound activity on an asset. Inspections exist today; the others plug in later. */
export type ActivityType = 'inspection' | 'maintenance' | 'test';

/** Firestore `projects` documents are inspections; older ones have no activityType. */
export function activityTypeOf(project: { activityType?: ActivityType }): ActivityType {
  return project?.activityType || 'inspection';
}

/** User-facing names for concepts that are the same in every industry. */
export const TERMS = {
  organisation: 'Organisation',
  activity: { singular: 'Activity', plural: 'Activities' },
  inspection: { singular: 'Inspection', plural: 'Inspections' },
  dataStream: { singular: 'Data stream', plural: 'Data streams' },
  finding: { singular: 'Finding', plural: 'Findings' },
  defectClass: { singular: 'Defect class', plural: 'Defect classes' },
  condition: 'Condition',
  timeline: 'Timeline',
};
