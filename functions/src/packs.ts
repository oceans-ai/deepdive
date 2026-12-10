/**
 * Industry packs (decisions 2026-11-12): one platform, a pack per industry, its content data rather than code paths.
 * Shipped with the platform; organisations add their own on top (later steps) without changing a pack. An organisation
 * works with one or more packs (org.packs, the main one first: its role names); each asset class belongs to a pack.
 *
 *   wordSets        the words for sites, assets and components (frontend models/hierarchy.ts INDUSTRY_PRESETS)
 *   assetClasses    the kinds of asset (hierarchy.ts ASSET_CLASSES)
 *   roles           identity/packs.ts PACKS (the same keys, the industry's names)
 *   qualifications  identity/packs.ts QUALIFICATION_TYPES
 *   profiles        the Oceans AI library's asset class profiles (profiles/library/*.json keys)
 *   standards       the standards the pack's work is informed by (never a claim of compliance)
 *   equipmentKinds  the kinds of equipment its inspections use (equipment register)
 *   dataSources     where its data comes from (methods and data streams: streams come later)
 *
 *   modules         the tools each of its asset classes has switched on (P5), unless the organisation changes them
 *   specFields      what an asset of each of its classes is, beyond its subclass: design code, material, service,
 *                   design pressure… (Details › Specification; asset.spec; the reports' asset.spec.<key>)
 */
export interface Standard { code: string, title: string }
export interface Kind { key: string, label: string }
/** A specification an equipment kind records (its register form, its line in reports). */
export interface SpecField { key: string, label: string, unit?: string }
/** A kind of equipment (the industry packs plan, P6): its register form's specifications. A camera's are per sensor. */
export interface EquipmentKind extends Kind { icon: string, specs: SpecField[] }
/**
 * Where a pack's data comes from (P6). `dataType`: the data set type it makes (images, video, X-ray). `later`: data
 * that isn't images or video (readings, curves, SCADA), kept with data streams later; `layout`: the plant layout.
 */
export interface DataSource extends Kind { dataType?: 'rgb' | 'thermal' | 'video' | 'xray' | 'paut', later?: boolean, layout?: boolean, readings?: string }
/**
 * A measurement findings can carry (the industry packs plan, P2): a number with its unit, a choice, yes / no, or
 * text; `computed`: worked out by the platform (from other measurements or the finding's data), not entered.
 */
export interface Measurement {
  key: string; label: string; unit?: string; type: 'number' | 'choice' | 'yesno' | 'text';
  options?: string[]; min?: number; max?: number; decimals?: number;
  computed?: 'metal-loss' | 'thermal.deltaT';
  hint?: string;
  /** Which way is worse (the timeline plan, B3: trends and limits): a condition measurement; none for where something
   *  is (KP, elevation, clock position) or what it was measured with. */
  worse?: 'up' | 'down';
}
/**
 * Which measurements a defect class asks for: classes whose name matches (any of the words), in order. `parts`: only
 * for findings tagged on a part whose name holds one of these words (a turbine's foundation, not its blades).
 * `classes`: only on assets of these kinds (a jacket's members, not a pipeline's).
 */
export interface Ask { match: string[]; keys: string[]; parts?: string[]; classes?: string[] }
/**
 * A specification an asset of a class records (Details › Specification; asset.spec[key]): text, a number with its
 * unit, or a choice. Draft lists (2026-11-22) to be reviewed by industry experts with the profiles.
 */
export interface AssetSpec { key: string; label: string; type: 'text' | 'number' | 'choice'; unit?: string; options?: string[]; hint?: string;
                             min?: number; max?: number; decimals?: number }

export interface Pack {
  key: string;
  name: string;
  summary: string;
  wordSets: string[];
  assetClasses: string[];
  roles: string;
  qualifications: string;
  profiles: string[];
  standards: Standard[];
  equipmentKinds: EquipmentKind[];
  dataSources: DataSource[];
  measurements: Measurement[];
  asks: Ask[];
  /** The modules its asset classes have switched on: `classModules` for a class, else `modules`. */
  modules: string[];
  classModules: Record<string, string[]>;
  /** What an asset of each class records about itself (none for a class it doesn't list). */
  specFields: Record<string, AssetSpec[]>;
}

/**
 * A module: a tool an asset class can have switched on (the industry packs plan, P5). `needs`: another module it
 * works on. Switching one off hides it and refuses new work in it; nothing already recorded is removed.
 */
export interface Module { key: string, name: string, summary: string, needs?: string }
export const MODULES: Module[] = [
  { key: 'drawings', name: '2D drawings', summary: 'Reference drawings (DXF, shape files or images); labels on them become tags' },
  { key: 'model-3d', name: '3D model', summary: 'A 3D model of the asset; labels on it become tags' },
  { key: 'plant-layout', name: 'Plant layout', summary: 'The plant layout (DXF): its modules named, the plant map, images placed on the layout' },
  { key: 'pv-scan', name: 'PV module scan', summary: 'Thermal and visual images scanned module by module on the plant layout', needs: 'plant-layout' },
  { key: 'thickness', name: 'Thickness (UT)', summary: 'Thickness monitoring locations (CMLs), UT readings, corrosion rates, remaining life and the next measurement' },
];
export const MODULE_KEYS = MODULES.map(m => m.key);
const STRUCTURE = ['drawings', 'model-3d'];

/** Every kind of equipment (packs list theirs; the register keeps any of them, older records included). */
export const EQUIPMENT_KINDS: EquipmentKind[] = [
  { key: 'camera', label: 'Camera', icon: 'photo_camera', specs: [] },
  { key: 'drone', label: 'Drone', icon: 'flight', specs: [{ key: 'registration', label: 'Registration' }, { key: 'operator', label: 'Operator' }, { key: 'maxWind', label: 'Max wind', unit: 'm/s' }] },
  { key: 'irradiance-meter', label: 'Irradiance meter', icon: 'wb_sunny', specs: [{ key: 'range', label: 'Range', unit: 'W/m²' }, { key: 'accuracy', label: 'Accuracy' }, { key: 'class', label: 'Class' }] },
  { key: 'iv-curve-tracer', label: 'IV curve tracer', icon: 'show_chart', specs: [{ key: 'maxVoltage', label: 'Max voltage', unit: 'V' }, { key: 'maxCurrent', label: 'Max current', unit: 'A' }, { key: 'accuracy', label: 'Accuracy' }] },
  { key: 'rov', label: 'ROV', icon: 'scuba_diving', specs: [{ key: 'depthRating', label: 'Depth rating', unit: 'm' }, { key: 'class', label: 'Class' }, { key: 'cameras', label: 'Cameras' }] },
  { key: 'ut-gauge', label: 'UT thickness gauge', icon: 'straighten', specs: [{ key: 'range', label: 'Range', unit: 'mm' }, { key: 'resolution', label: 'Resolution', unit: 'mm' }, { key: 'probe', label: 'Probe' }, { key: 'mode', label: 'Mode (e.g. echo-echo through coating)' }] },
  { key: 'cp-probe', label: 'CP probe', icon: 'bolt', specs: [{ key: 'reference', label: 'Reference electrode' }, { key: 'accuracy', label: 'Accuracy', unit: 'mV' }, { key: 'deployment', label: 'Deployment (contact, proximity, ROV)' }] },
  { key: 'pec-gauge', label: 'Pulsed eddy current (PEC) gauge', icon: 'sensors', specs: [{ key: 'maxInsulation', label: 'Through insulation up to', unit: 'mm' }, { key: 'wallRange', label: 'Wall range', unit: 'mm' }, { key: 'probe', label: 'Probe' }] },
  { key: 'rope-access-kit', label: 'Rope access kit', icon: 'hiking', specs: [{ key: 'certification', label: 'Certification' }, { key: 'technicians', label: 'Technicians' }] },
  { key: 'other', label: 'Other', icon: 'handyman', specs: [{ key: 'description', label: 'Description' }] },
];
const EQ = (k: string) => EQUIPMENT_KINDS.find(e => e.key === k)!;
const CAMERA = EQ('camera'), DRONE = EQ('drone'), OTHER = EQ('other');
const VISUAL: DataSource = { key: 'visual', label: 'Visual images', dataType: 'rgb' }, THERMAL: DataSource = { key: 'thermal', label: 'Thermal images', dataType: 'thermal' };
const ROV_VIDEO: DataSource = { key: 'rov-video', label: 'ROV video', dataType: 'video' };
// readings per CML, entered or imported on an inspection's Thickness tab (the Thickness module: api/thickness.ts)
const UT_READINGS: DataSource = { key: 'ut-readings', label: 'UT thickness readings', readings: 'thickness' };
const CP_READINGS: DataSource = { key: 'cp-readings', label: 'CP readings', later: true };

/** Steel below and around the waterline: offshore structures, and offshore wind foundations (shared, one meaning each). */
const SUBSEA: Measurement[] = [
  { key: 'wallThickness', label: 'Wall thickness', unit: 'mm', type: 'number', min: 0, max: 500, decimals: 2, worse: 'down' },
  { key: 'nominalThickness', label: 'Nominal thickness', unit: 'mm', type: 'number', min: 0, max: 500, decimals: 2 },
  { key: 'metalLoss', label: 'Metal loss', unit: '%', type: 'number', computed: 'metal-loss', hint: 'From the wall and nominal thickness', worse: 'up' },
  { key: 'pitDepth', label: 'Pit depth', unit: 'mm', type: 'number', min: 0, max: 200, decimals: 2, worse: 'up' },
  { key: 'cpPotential', label: 'CP potential', unit: 'mV vs Ag/AgCl', type: 'number', min: -1500, max: 500, decimals: 0, worse: 'up' },
  { key: 'marineGrowth', label: 'Marine growth thickness', unit: 'mm', type: 'number', min: 0, max: 1000, decimals: 0, worse: 'up' },
  { key: 'scourDepth', label: 'Scour depth', unit: 'm', type: 'number', min: 0, max: 50, decimals: 2, hint: 'Below the original seabed', worse: 'up' },
  { key: 'elevation', label: 'Water depth or elevation', unit: 'm', type: 'number', min: -4000, max: 400, decimals: 1, hint: 'Negative below sea level' },
  { key: 'clockPosition', label: 'Clock position', unit: 'h', type: 'number', min: 0, max: 12, decimals: 1 },
];
/** Where on a jacket (step D6; ../jacket.ts names its members): a member or node as the jacket map labels it, or a
 *  project's own numbering (text), and its face. */
const JACKET_MEASUREMENTS: Measurement[] = [
  { key: 'jacketMember', label: 'Member or node', type: 'text', hint: 'As the jacket map names it, e.g. D2a Row A, H3 Row 1, Leg B2, Node A1 L3' },
  { key: 'jacketFace', label: 'Face', type: 'choice', options: ['Row A', 'Row B', 'Row 1', 'Row 2', 'Face A-B', 'Face B-C', 'Face C-A'] },
];
/** Along a pipeline or cable route (P8, 2026-11-12). */
const ROUTE: Measurement[] = [
  { key: 'kp', label: 'KP (route position)', unit: 'km', type: 'number', min: 0, max: 5000, decimals: 3 },
  { key: 'spanLength', label: 'Free span length', unit: 'm', type: 'number', min: 0, max: 2000, decimals: 1, worse: 'up' },
  { key: 'spanGap', label: 'Free span gap', unit: 'm', type: 'number', min: 0, max: 50, decimals: 2, hint: 'Between the pipe or cable and the seabed', worse: 'up' },
  { key: 'burialDepth', label: 'Burial depth', unit: 'm', type: 'number', min: -10, max: 20, decimals: 2, hint: 'Cover over the top; negative when exposed above the seabed', worse: 'down' },
];
const routeAsks: Ask[] = [
  { match: ['free span', 'span'], keys: ['spanLength', 'spanGap', 'kp'] },
  { match: ['exposure', 'burial', 'exposed'], keys: ['burialDepth', 'kp'] },
];
/** What subsea findings ask for (offshore structures; `parts`: on a wind turbine's foundation only). */
const subseaAsks = (parts?: string[]): Ask[] => [
  { parts, match: ['corrosion', 'metal loss', 'wall', 'thinning', 'pitting'], keys: ['wallThickness', 'nominalThickness', 'metalLoss', 'pitDepth', 'elevation', 'clockPosition'] },
  { parts, match: ['cathodic', 'cp', 'anode'], keys: ['cpPotential', 'elevation'] },
  { parts, match: ['marine growth', 'fouling'], keys: ['marineGrowth', 'elevation'] },
  { parts, match: ['scour'], keys: ['scourDepth', 'elevation'] },
];
/** A wind turbine's support structure and subsea parts, by the words their tags' names hold. */
/** Where on a wind turbine's nacelle (step D5): its outside (faces, the spinner, what is on the roof), then inside. */
export const NACELLE_OUTSIDE = ['Spinner', 'Nacelle front', 'Nacelle rear', 'Nacelle left side', 'Nacelle right side', 'Nacelle roof', 'Nacelle underside',
                                'Met station', 'Aviation light', 'Roof hatch', 'Lightning protection'];
export const NACELLE_INSIDE = ['Main bearing', 'Main shaft', 'Gearbox', 'Coupling', 'Brake', 'Generator', 'Yaw system', 'Pitch system', 'Hydraulics',
                               'Cooling system', 'Transformer', 'Converter', 'Control cabinet', 'Service crane'];
const WIND_FOUNDATION = ['transition piece', 'foundation', 'monopile', 'jacket', 'gravity base', 'suction bucket', 'substructure', 'splash zone',
                         'boat landing', 'j-tube', 'cable', 'scour', 'mooring', 'anchor', 'floater', 'pontoon', 'subsea'];

/** Wall thickness and metal loss (one meaning everywhere: offshore steel, process vessels and piping). */
const THICKNESS = SUBSEA.filter(m => ['wallThickness', 'nominalThickness', 'metalLoss', 'pitDepth'].includes(m.key));
const CLOCK = SUBSEA.find(m => m.key === 'clockPosition')!;
/** Process equipment's (the Oil & gas and process pack, 2026-11-22): where a reading was taken and what the
 *  insulation was like. */
const PROCESS_MEASUREMENTS: Measurement[] = [
  { key: 'cml', label: 'CML / TML', type: 'text', hint: 'The condition (thickness) monitoring location\'s number, as the inspection plan names it' },
  ...THICKNESS,
  { key: 'minThickness', label: 'Minimum required thickness (tmin)', unit: 'mm', type: 'number', min: 0, max: 500, decimals: 2, hint: 'From the design calculation or the code' },
  CLOCK,
  { key: 'insulationCondition', label: 'Insulation and cladding', type: 'choice', options: ['Intact', 'Damaged cladding', 'Wet insulation', 'Missing', 'Not insulated'] },
];

/** Pressure equipment's specifications (vessels, tanks, piping): its design and what it holds. */
const DESIGN: AssetSpec[] = [
  { key: 'designCode', label: 'Design code', type: 'text', hint: 'e.g. ASME VIII Div 1, EN 13445, API 650, ASME B31.3' },
  { key: 'material', label: 'Material', type: 'text', hint: 'e.g. SA-516 Gr 70, 316L, duplex' },
  { key: 'service', label: 'Service / fluid', type: 'text', hint: 'What it holds or carries, e.g. sour gas, crude, cooling water' },
  { key: 'designPressure', label: 'Design pressure', unit: 'barg', type: 'number', min: -1, max: 2000, decimals: 2 },
  { key: 'designTemperature', label: 'Design temperature', unit: '°C', type: 'number', min: -273, max: 1200, decimals: 0, hint: 'The highest it is designed for' },
  { key: 'operatingPressure', label: 'Operating pressure', unit: 'barg', type: 'number', min: -1, max: 2000, decimals: 2 },
  { key: 'operatingTemperature', label: 'Operating temperature', unit: '°C', type: 'number', min: -273, max: 1200, decimals: 0 },
];
const WALL: AssetSpec[] = [
  { key: 'nominalThickness', label: 'Nominal wall thickness', unit: 'mm', type: 'number', min: 0, max: 500, decimals: 2 },
  { key: 'corrosionAllowance', label: 'Corrosion allowance', unit: 'mm', type: 'number', min: 0, max: 50, decimals: 2 },
];
const INSULATION: AssetSpec = { key: 'insulation', label: 'Insulation', type: 'choice', options: ['None', 'Hot', 'Cold', 'Personnel protection', 'Fireproofing'],
                                hint: 'Insulated equipment is looked at for corrosion under insulation (CUI)' };
const BUILT: AssetSpec = { key: 'yearBuilt', label: 'Year built', type: 'number', min: 1900, max: 2100, decimals: 0 };
/** A pipeline's or riser's (the Offshore pack). */
const LINE: AssetSpec[] = [
  { key: 'designCode', label: 'Design code', type: 'text', hint: 'e.g. DNV-ST-F101, ASME B31.8, API RP 2RD, API 17J' },
  { key: 'material', label: 'Material', type: 'text', hint: 'e.g. API 5L X65, flexible (unbonded)' },
  { key: 'service', label: 'Service / fluid', type: 'text', hint: 'e.g. export gas, produced water, multiphase' },
  { key: 'outerDiameter', label: 'Outer diameter', unit: 'mm', type: 'number', min: 0, max: 3000, decimals: 1 },
  { key: 'nominalThickness', label: 'Nominal wall thickness', unit: 'mm', type: 'number', min: 0, max: 200, decimals: 2 },
  { key: 'designPressure', label: 'Design pressure', unit: 'barg', type: 'number', min: -1, max: 2000, decimals: 1 },
  { key: 'designTemperature', label: 'Design temperature', unit: '°C', type: 'number', min: -100, max: 400, decimals: 0 },
  { key: 'coating', label: 'Coating', type: 'text', hint: 'e.g. 3LPE, FBE, concrete weight coat' },
];

/** An indication found by ultrasonic weld inspection (PAUT, TOFD, manual UT): sized and its echo (issue #5). */
const WELD_UT_MEASUREMENTS: Measurement[] = [
  { key: 'indicationLength', label: 'Indication length', unit: 'mm', type: 'number', min: 0, max: 10000, decimals: 0, worse: 'up' },
  { key: 'throughWallHeight', label: 'Through-wall height', unit: 'mm', type: 'number', min: 0, max: 500, decimals: 1, worse: 'up' },
  { key: 'depthBelowSurface', label: 'Depth below surface', unit: 'mm', type: 'number', min: 0, max: 500, decimals: 1 },
  { key: 'amplitudeFsh', label: 'Amplitude (% FSH)', unit: '%', type: 'number', min: 0, max: 200, decimals: 0 },
];
/** The weld indications' measurements, asked for in every pack (after its own rules). */
const WELD_UT_ASK: Ask = { match: ['indication', 'lack of fusion', 'porosity', 'slag', 'incomplete penetration', 'weld'],
                           keys: WELD_UT_MEASUREMENTS.map(m => m.key) };

/** Measurements every pack has (length and area come from the drawn outline and the image's scale). */
export const COMMON_MEASUREMENTS: Measurement[] = [
  { key: 'width', label: 'Width', unit: 'mm', type: 'number', min: 0, max: 100000, decimals: 1, worse: 'up' },
  { key: 'depth', label: 'Depth', unit: 'mm', type: 'number', min: 0, max: 100000, decimals: 1, worse: 'up' },
  ...WELD_UT_MEASUREMENTS,
];

export const PACK_LIST: Pack[] = [
  {
    // process plant split out as its own pack (2026-11-22)
    key: 'generic', name: 'Generic', summary: 'Any industry: general assets, maritime and infrastructure',
    wordSets: ['generic', 'maritime', 'infrastructure'],
    assetClasses: ['generic-asset', 'vessel', 'bridge', 'telecom-tower', 'building'],
    roles: 'generic', qualifications: 'generic',
    profiles: ['general-asset'],
    standards: [{ code: 'ISO 55001', title: 'Asset management systems' }],
    equipmentKinds: [CAMERA, DRONE, EQ('ut-gauge'), OTHER],
    dataSources: [VISUAL, THERMAL, { key: 'xray', label: 'X-ray / radiography', dataType: 'xray' }, { key: 'video', label: 'Video', dataType: 'video' }],
    measurements: [], asks: [],
    modules: STRUCTURE, classModules: {}, specFields: {},
  },
  {
    key: 'solar', name: 'Solar', summary: 'Solar PV plants: blocks, strings, modules and inverter stations',
    wordSets: ['solar'], assetClasses: ['solar-block', 'inverter-station'],
    roles: 'solar', qualifications: 'solar', profiles: ['solar-pv-block'],
    standards: [{ code: 'IEC TS 62446-3', title: 'PV systems: outdoor infrared thermography of modules and plants' },
                { code: 'IEC 62446-1', title: 'PV systems: testing, documentation and maintenance (grid-connected)' },
                { code: 'IEA PVPS T13', title: 'Review of failures of photovoltaic modules' }],
    equipmentKinds: [CAMERA, DRONE, EQ('irradiance-meter'), EQ('iv-curve-tracer'), OTHER],
    dataSources: [THERMAL, VISUAL, { key: 'plant-layout', label: 'Plant layout (DXF)', layout: true }, { key: 'iv-curves', label: 'IV curves', later: true }],
    measurements: [
      { key: 'deltaT', label: 'ΔT', unit: 'K', type: 'number', computed: 'thermal.deltaT', hint: 'From the thermal image (the scan or the temperatures marked)', worse: 'up' },
      { key: 'irradiance', label: 'Irradiance at capture', unit: 'W/m²', type: 'number', min: 0, max: 1500, decimals: 0 },
      { key: 'moduleTemp', label: 'Module temperature', unit: '°C', type: 'number', min: -40, max: 120, decimals: 1 },
      { key: 'cellsAffected', label: 'Affected cells', unit: 'cells', type: 'number', min: 0, max: 200, decimals: 0, worse: 'up' },
    ],
    asks: [
      { match: ['hot', 'cell', 'diode', 'bypass', 'hotspot'], keys: ['deltaT', 'cellsAffected', 'irradiance', 'moduleTemp'] },
      { match: ['string', 'substring', 'offline', 'module'], keys: ['deltaT', 'irradiance'] },
    ],
    modules: STRUCTURE, classModules: { 'solar-block': ['plant-layout', 'pv-scan', 'drawings'] }, specFields: {},
  },
  {
    key: 'offshore', name: 'Offshore', summary: 'Oil and gas and offshore structures: platforms, jackets, substations, topsides and subsea',
    wordSets: ['offshore-oil-gas'],
    assetClasses: ['platform', 'jacket', 'offshore-substation', 'flare', 'pipeline', 'riser', 'subsea-structure', 'subsea-cable'],
    roles: 'offshore', qualifications: 'offshore',
    profiles: ['offshore-jacket', 'offshore-substation', 'offshore-platform-topsides', 'subsea-pipeline', 'offshore-riser', 'subsea-structure', 'subsea-cable'],
    standards: [{ code: 'ISO 19902', title: 'Fixed steel offshore structures' }, { code: 'API RP 2SIM', title: 'Structural integrity management of fixed offshore structures' },
                { code: 'DNV-RP-F116', title: 'Integrity management of submarine pipeline systems' }, { code: 'API RP 2A', title: 'Planning, designing and constructing fixed offshore platforms' },
                { code: 'DNV-ST-0145', title: 'Offshore substations' }],
    equipmentKinds: [CAMERA, DRONE, EQ('rov'), EQ('ut-gauge'), EQ('cp-probe'), OTHER],
    dataSources: [VISUAL, ROV_VIDEO, { key: 'video', label: 'Video', dataType: 'video' }, UT_READINGS, CP_READINGS],
    measurements: [...SUBSEA, ...ROUTE, ...JACKET_MEASUREMENTS],
    asks: [
      // a jacket (step D6): which member or node first, as the jacket map names them
      { classes: ['jacket'], match: ['corrosion', 'metal loss', 'wall', 'thinning', 'pitting'], keys: ['jacketMember', 'elevation', 'clockPosition', 'wallThickness', 'nominalThickness', 'metalLoss', 'pitDepth'] },
      { classes: ['jacket'], match: ['cathodic', 'cp', 'anode'], keys: ['jacketMember', 'elevation', 'cpPotential'] },
      { classes: ['jacket'], match: ['marine growth', 'fouling'], keys: ['jacketMember', 'elevation', 'marineGrowth'] },
      { classes: ['jacket'], match: ['scour'], keys: ['jacketFace', 'scourDepth', 'elevation'] },
      { classes: ['jacket'], match: [''], keys: ['jacketMember', 'jacketFace', 'elevation', 'clockPosition'] },
      ...routeAsks,
      ...subseaAsks(),
      { match: ['dent', 'crack', 'weld', 'damage', 'gouge'], keys: ['elevation', 'clockPosition'] },
      { match: [''], keys: ['elevation'] },
    ],
    // a cable is a route: drawings (route and as-laid charts), no 3D model
    modules: STRUCTURE, classModules: { 'subsea-cable': ['drawings'], pipeline: [...STRUCTURE, 'thickness'], riser: [...STRUCTURE, 'thickness'],
                                                                 // a flare is listed by Oil & gas and process too: the same modules
                                                                 flare: [...STRUCTURE, 'thickness'] },
    specFields: { pipeline: LINE, riser: LINE },
  },
  {
    // split out of Generic (2026-11-22): onshore oil and gas and process plants; flares and onshore pipelines too (the
    // Offshore pack's kinds of asset, its measurements)
    key: 'process', name: 'Oil & gas and process', summary: 'Oil and gas, refining, chemical and process plants: pressure vessels, tanks, piping and process units',
    wordSets: ['process-plant'],
    assetClasses: ['process-unit', 'pressure-vessel', 'storage-tank', 'piping-system', 'flare', 'pipeline'],
    roles: 'process', qualifications: 'process',
    profiles: ['pressure-vessel', 'process-piping', 'atmospheric-storage-tank', 'process-unit', 'flare', 'onshore-pipeline'],
    standards: [{ code: 'API 510', title: 'Pressure vessel inspection code' }, { code: 'API 570', title: 'Piping inspection code' },
                { code: 'API 653', title: 'Tank inspection, repair, alteration and reconstruction' },
                { code: 'API 571', title: 'Damage mechanisms affecting fixed equipment in the refining industry' },
                { code: 'API 572', title: 'Inspection practices for pressure vessels' }, { code: 'API 574', title: 'Inspection practices for piping system components' },
                { code: 'API 575', title: 'Inspection practices for atmospheric and low-pressure storage tanks' },
                { code: 'API 576', title: 'Inspection of pressure-relieving devices' },
                { code: 'API 580', title: 'Risk-based inspection' }, { code: 'API 579-1/ASME FFS-1', title: 'Fitness-for-service' },
                { code: 'EEMUA 159', title: 'Above ground flat bottomed storage tanks: inspection, maintenance and repair' },
                { code: 'EN 14015', title: 'Site built, vertical, cylindrical, flat-bottomed, above ground, welded steel tanks' },
                { code: 'EN 13445', title: 'Unfired pressure vessels' }, { code: 'ASME B31.3', title: 'Process piping' },
                { code: 'API 583', title: 'Corrosion under insulation and fireproofing' }, { code: 'API 652', title: 'Linings of aboveground petroleum storage tank bottoms' },
                { code: 'API 537', title: 'Flare details for petroleum, petrochemical and natural gas industries' },
                { code: 'ASME B31.8S', title: 'Managing system integrity of gas pipelines' }, { code: 'API 1160', title: 'Managing system integrity for hazardous liquid pipelines' }],
    equipmentKinds: [CAMERA, DRONE, EQ('ut-gauge'), EQ('pec-gauge'), EQ('rope-access-kit'), OTHER],
    dataSources: [VISUAL, THERMAL, { key: 'xray', label: 'X-ray / radiography', dataType: 'xray' }, { key: 'video', label: 'Video', dataType: 'video' },
                  UT_READINGS, { key: 'pec-readings', label: 'PEC readings', later: true }],
    measurements: PROCESS_MEASUREMENTS,
    asks: [
      { match: ['under insulation', 'insulation', 'cladding'], keys: ['insulationCondition', 'cml', 'wallThickness', 'nominalThickness', 'metalLoss', 'minThickness'] },
      { match: ['corrosion', 'metal loss', 'wall', 'thinning', 'pitting', 'erosion'], keys: ['cml', 'wallThickness', 'nominalThickness', 'metalLoss', 'minThickness', 'pitDepth', 'clockPosition'] },
      { match: ['crack', 'weld', 'dent', 'bulge', 'damage', 'leak'], keys: ['cml', 'clockPosition'] },
      { match: [''], keys: ['cml'] },
    ],
    // UT thickness for its pressure equipment (a unit's are its vessels' and piping's)
    modules: [...STRUCTURE, 'thickness'], classModules: { 'process-unit': STRUCTURE },
    specFields: {
      'pressure-vessel': [...DESIGN, ...WALL, INSULATION, { key: 'orientation', label: 'Orientation', type: 'choice', options: ['Vertical', 'Horizontal'] }, BUILT],
      'storage-tank': [...DESIGN.filter(f => !f.key.startsWith('operating')), ...WALL, INSULATION,
        { key: 'diameter', label: 'Diameter', unit: 'm', type: 'number', min: 0, max: 200, decimals: 2 },
        { key: 'height', label: 'Shell height', unit: 'm', type: 'number', min: 0, max: 50, decimals: 2 },
        { key: 'capacity', label: 'Capacity', unit: 'm³', type: 'number', min: 0, max: 500000, decimals: 0 }, BUILT],
      'piping-system': [...DESIGN, ...WALL, INSULATION,
        { key: 'lineSize', label: 'Line size', type: 'text', hint: 'e.g. 6" / DN150, or the range in the system' },
        { key: 'schedule', label: 'Schedule / class', type: 'text', hint: 'e.g. Sch 40, 300#' }],
      'process-unit': [{ key: 'service', label: 'Service', type: 'text', hint: 'What the unit does, e.g. crude distillation, gas sweetening' },
        { key: 'capacity', label: 'Capacity', type: 'text', hint: 'e.g. 100 000 bbl/d' }, BUILT],
      flare: [{ key: 'designCode', label: 'Design code', type: 'text', hint: 'e.g. API 537' }, { key: 'material', label: 'Material', type: 'text' },
        { key: 'height', label: 'Height', unit: 'm', type: 'number', min: 0, max: 300, decimals: 1 }, BUILT],
    },
  },
  {
    key: 'wind', name: 'Wind', summary: 'Wind turbines on and offshore: blades, towers, nacelles; met masts',
    // array and export cables: the Offshore pack's kind of asset (its measurements, its route ones among them)
    wordSets: ['offshore-wind'], assetClasses: ['wind-turbine', 'met-mast', 'subsea-cable'],
    roles: 'wind', qualifications: 'wind', profiles: ['wind-turbine', 'floating-wind-turbine', 'subsea-cable'],
    standards: [{ code: 'IEC 61400-1', title: 'Wind energy generation systems: design requirements' },
                { code: 'DNV-ST-0376', title: 'Rotor blades for wind turbines' }, { code: 'IEC 61400-24', title: 'Lightning protection' },
                // offshore wind support structures and subsea parts (2026-11-12)
                { code: 'IEC 61400-3-1', title: 'Design requirements for fixed offshore wind turbines' },
                { code: 'IEC 61400-3-2', title: 'Design requirements for floating offshore wind turbines' },
                { code: 'DNV-ST-0126', title: 'Support structures for wind turbines' },
                { code: 'DNV-ST-0119', title: 'Floating wind turbine structures' },
                { code: 'DNV-RP-0416', title: 'Corrosion protection for wind turbines' },
                { code: 'DNV-RP-0360', title: 'Subsea power cables in shallow water' },
                { code: 'DNV-ST-0359', title: 'Subsea power cables for wind power plants' }, { code: 'DNV-OS-E301', title: 'Position mooring' }],
    equipmentKinds: [CAMERA, DRONE, EQ('rope-access-kit'), EQ('rov'), EQ('ut-gauge'), EQ('cp-probe'), OTHER],
    dataSources: [VISUAL, THERMAL, { key: 'drone-video', label: 'Drone video', dataType: 'video' }, ROV_VIDEO, UT_READINGS, CP_READINGS,
                  { key: 'scada', label: 'SCADA', later: true }],
    measurements: [
      { key: 'blade', label: 'Blade', type: 'choice', options: ['A', 'B', 'C'], hint: 'The turbine\'s own marking (A, B, C)' },
      { key: 'distanceFromRoot', label: 'Distance from root', unit: 'm', type: 'number', min: 0, max: 150, decimals: 1 },
      { key: 'bladeSide', label: 'Blade side', type: 'choice', options: ['Pressure side', 'Suction side', 'Leading edge', 'Trailing edge'] },
      { key: 'chordPosition', label: 'Chord position', unit: '%', type: 'number', min: 0, max: 100, decimals: 0, hint: '0 at the leading edge, 100 at the trailing edge' },
      { key: 'areaCm2', label: 'Damaged area', unit: 'cm²', type: 'number', min: 0, max: 1000000, decimals: 0, worse: 'up' },
      { key: 'receptorOk', label: 'Lightning receptor intact', type: 'yesno' },
      // the tower (step D4): where on it, as the tower map draws it
      { key: 'towerHeight', label: 'Height on tower', unit: 'm', type: 'number', min: 0, max: 250, decimals: 1, hint: 'Above the tower\'s foot (its bottom flange)' },
      { key: 'nacelleLocation', label: 'Where on the nacelle', type: 'choice', options: [...NACELLE_OUTSIDE, ...NACELLE_INSIDE],
        hint: 'Left and right as seen from behind the nacelle, looking towards the hub' },
      { key: 'towerFacing', label: 'Faces', unit: '°', type: 'number', min: 0, max: 360, decimals: 0, hint: 'The compass bearing the spot faces, from the tower\'s middle (0 north, 90 east)' },
      ...SUBSEA,
    ],
    asks: [
      // the support structure and subsea parts first (by the part's tag), then scour and marine growth anywhere
      ...subseaAsks(WIND_FOUNDATION),
      { parts: WIND_FOUNDATION, match: [''], keys: ['elevation', 'clockPosition'] },
      // on the tower (by its tag): where on it first
      { parts: ['tower'], match: [''], keys: ['towerHeight', 'towerFacing', 'areaCm2'] },
      // on the nacelle or the hub, or one of its parts (by its tag): where on the nacelle first
      { parts: ['nacelle', 'hub', 'spinner', 'gearbox', 'generator', 'main bearing', 'main shaft', 'yaw', 'transformer', 'converter', 'met station'],
        match: [''], keys: ['nacelleLocation', 'areaCm2'] },
      ...subseaAsks().filter(a => a.keys[0] === 'scourDepth' || a.keys[0] === 'marineGrowth'),
      { match: ['erosion', 'leading edge'], keys: ['blade', 'distanceFromRoot', 'bladeSide', 'areaCm2'] },
      { match: ['lightning', 'receptor'], keys: ['blade', 'distanceFromRoot', 'receptorOk'] },
      { match: ['crack', 'delamination', 'damage', 'split'], keys: ['blade', 'distanceFromRoot', 'bladeSide', 'chordPosition'] },
      { match: [''], keys: ['blade', 'distanceFromRoot', 'bladeSide'] },
    ],
    modules: STRUCTURE, classModules: {}, specFields: {},
  },
];
// every pack asks for the weld indications' measurements, after its own rules (issue #5)
PACK_LIST.forEach(p => { p.asks = [...p.asks, WELD_UT_ASK]; });
export const PACK_OF = new Map(PACK_LIST.map(p => [p.key, p]));

/** The pack an asset class belongs to: the first that lists it (a subsea cable: Offshore's, Wind lists it too); generic when none says. */
export function packOfClass(assetClass?: string | null): Pack {
  return PACK_LIST.find(p => assetClass && p.assetClasses.includes(assetClass)) || PACK_OF.get('generic')!;
}

/**
 * The industry an asset is in (its Details' Industry, the reports' asset.industry, people's profiles and the report
 * templates' "applies to industries": configuration/company industries), from its kind of asset: the pack it is
 * in for its organisation (the first of the organisation's packs that lists it, else its own), Generic's by word set.
 */
export const PACK_INDUSTRY: Record<string, string> = { solar: 'Renewable energy', wind: 'Renewable energy', offshore: 'Offshore oil and gas',
                                                      process: 'Oil and gas and process' };
const GENERIC_INDUSTRY: Record<string, string> = { vessel: 'Maritime', bridge: 'Infrastructure', 'telecom-tower': 'Infrastructure', building: 'Infrastructure' };
export const INDUSTRIES = ['Offshore oil and gas', 'Oil and gas and process', 'Renewable energy', 'Infrastructure', 'Maritime', 'General'];
export function industryOfClass(assetClass: string | null | undefined, orgPacks: string[] = []): string | null {
  if (!assetClass) { return null; }
  // the organisation's packs in its own order (its main one first: the first ticked at setup), then the class's own
  const p = orgPacks.map(k => PACK_LIST.find(x => x.key === k)).find(x => !!x && x.assetClasses.includes(assetClass)) || packOfClass(assetClass);
  return p.key === 'generic' ? GENERIC_INDUSTRY[assetClass] || 'General' : PACK_INDUSTRY[p.key] || 'General';
}

/**
 * The specifications an asset of a class records: its pack's for it, else the first pack's that has some for it
 * (a pipeline: Offshore's, Oil & gas and process lists it too).
 */
export function specFieldsOf(assetClass?: string | null): AssetSpec[] {
  if (!assetClass) { return []; }
  return packOfClass(assetClass).specFields[assetClass] || PACK_LIST.find(p => p.specFields[assetClass])?.specFields[assetClass] || [];
}
/** Every pack's specifications, each key once (the reports' asset.spec.<key> fields). */
export function allSpecFields(): AssetSpec[] {
  const seen = new Set<string>();
  return PACK_LIST.flatMap(p => Object.values(p.specFields).flat()).filter(f => !seen.has(f.key) && !!seen.add(f.key));
}
/**
 * An asset's specification checked (asset.spec: { key: value }): numbers within their range, a choice one of its
 * options, text up to 200 characters; empty values dropped. Keys its class doesn't list are kept as given (text):
 * a class changed keeps what was recorded. Throws a message on what doesn't fit.
 */
export function checkedSpec(assetClass: string | null | undefined, given: any): Record<string, string | number> {
  if (given === null || given === undefined) { return {}; }
  if (typeof given !== 'object' || Array.isArray(given)) { throw new Error('The specification: { field: value }'); }
  const defs = new Map(specFieldsOf(assetClass).map(f => [f.key, f]));
  const out: Record<string, string | number> = {};
  const entries = Object.entries(given);
  if (entries.length > 60) { throw new Error('The specification: up to 60 fields'); }
  for (const [k, v] of entries) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,40}$/.test(k)) { throw new Error('The specification: unknown field'); }
    if (v === null || v === undefined || v === '') { continue; }
    const f = defs.get(k);
    if (f?.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) { throw new Error(`${f.label}: a number`); }
      if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) { throw new Error(`${f.label}: between ${f.min} and ${f.max}${f.unit ? ' ' + f.unit : ''}`); }
      out[k] = f.decimals !== undefined ? Math.round(n * 10 ** f.decimals) / 10 ** f.decimals : n;
    } else if (f?.type === 'choice') {
      if (!f.options?.includes(String(v))) { throw new Error(`${f.label}: one of ${f.options?.join(', ')}`); }
      out[k] = String(v);
    } else {
      if (typeof v === 'object') { throw new Error(`${f?.label || k}: text`); }
      out[k] = String(v).trim().slice(0, 200);
      if (!out[k]) { delete out[k]; }
    }
  }
  return out;
}
/** An asset's specification as lines ("Design pressure: 16 barg"), in its class's order (the reports' asset.specification). */
export function specLines(asset: any): string[] {
  const spec = asset?.spec && typeof asset.spec === 'object' ? asset.spec : {};
  const defs = specFieldsOf(classOfAsset(asset));
  const known = defs.filter(f => spec[f.key] !== undefined && spec[f.key] !== '').map(f => `${f.label}: ${spec[f.key]}${f.unit ? ' ' + f.unit : ''}`);
  return known;
}

/** An organisation's packs: its own list, else (older records) its role pack first, then its word sets' packs. */
export function packsOf(org: any): string[] {
  if (Array.isArray(org?.packs) && org.packs.length) { return org.packs.filter((k: string) => PACK_OF.has(k)); }
  const out: string[] = [];
  const add = (k?: string | null) => { if (k && PACK_OF.has(k) && !out.includes(k)) { out.push(k); } };
  add(org?.rolePack);
  const sets: string[] = Array.isArray(org?.industryPresets) && org.industryPresets.length ? org.industryPresets : [org?.industryPreset || 'generic'];
  sets.forEach(s => add(PACK_LIST.find(p => p.wordSets.includes(s))?.key));
  return out.length ? out : ['generic'];
}

/** The word sets of an organisation's packs, the main pack's first (the general one when none brings any). */
export function wordSetsOf(packs: string[]): string[] {
  const sets = [...new Set(packs.flatMap(k => PACK_OF.get(k)?.wordSets || []))];
  return sets.length ? sets : ['generic'];
}

/** The asset classes the older asset type codes stand for (frontend hierarchy.ts legacyType). */
const LEGACY_CLASS: Record<string, string> = { solar: 'solar-block', 'wind-turbine': 'wind-turbine', flare: 'flare', tower: 'telecom-tower' };
/** An asset's class: its own, else its older type's. */
export function classOfAsset(asset: any): string | null {
  return asset?.assetClass || LEGACY_CLASS[asset?.assetType] || null;
}

/** The modules an asset class has switched on by its pack. */
export function packModulesOf(assetClass?: string | null): string[] {
  const p = packOfClass(assetClass);
  return (assetClass && p.classModules[assetClass]) || p.modules;
}

/** The modules an asset class has switched on in an organisation: its own choice (org.classModules), else its pack's. */
export function modulesOf(assetClass: string | null | undefined, org: any): string[] {
  const own = assetClass ? org?.classModules?.[assetClass] : null;
  const list = Array.isArray(own) ? own.filter((k: string) => MODULE_KEYS.includes(k)) : packModulesOf(assetClass);
  // a module needs the one it works on
  return list.filter((k: string) => { const n = MODULES.find(m => m.key === k)?.needs; return !n || list.includes(n); });
}

// ---------- an organisation's own additions (the industry packs plan, P7) ----------

/**
 * What an organisation adds on top of its packs (org.packAdditions), never changing them: its own measurements (for
 * one of its packs or all; `askedFor`: words of the defect classes that ask for them), standards, equipment kinds and
 * data sources. Keys of its own start with "own" so they never meet a pack's.
 */
export interface OwnMeasurement extends Measurement { pack?: string | null; askedFor?: string[] }
export interface Additions {
  measurements: OwnMeasurement[];
  standards: (Standard & { pack?: string | null })[];
  equipmentKinds: EquipmentKind[];
  dataSources: (DataSource & { pack?: string | null })[];
}
export const NO_ADDITIONS: Additions = { measurements: [], standards: [], equipmentKinds: [], dataSources: [] };

/** The additions of one or more organisations together (an asset's owner's and its workspace's), each key once. */
export function additionsOf(...orgs: any[]): Additions {
  const out: Additions = { measurements: [], standards: [], equipmentKinds: [], dataSources: [] };
  for (const o of orgs) {
    const a = o?.packAdditions;
    if (!a) { continue; }
    (['measurements', 'equipmentKinds', 'dataSources'] as const).forEach(k => (Array.isArray(a[k]) ? a[k] : [])
      .forEach((x: any) => { if (x?.key && !(out[k] as any[]).some(y => y.key === x.key)) { (out[k] as any[]).push(x); } }));
    (Array.isArray(a.standards) ? a.standards : []).forEach((x: any) => { if (x?.code && !out.standards.some(y => y.code === x.code)) { out.standards.push(x); } });
  }
  return out;
}

/** The measurements findings of an asset class can carry: its pack's, every pack's common ones, and the organisation's own
 *  (each key once: a built-in one first). */
export function measurementsOf(assetClass?: string | null, add: Additions = NO_ADDITIONS): Measurement[] {
  const pack = packOfClass(assetClass).key, seen = new Set<string>();
  return [...packOfClass(assetClass).measurements, ...COMMON_MEASUREMENTS, ...add.measurements.filter(m => !m.pack || m.pack === pack)]
    .filter(m => !seen.has(m.key) && !!seen.add(m.key));
}

/** Every pack's measurements (and the organisation's own), each key once (the reports' and the export's labels). */
export function allMeasurements(add: Additions = NO_ADDITIONS): Measurement[] {
  const seen = new Set<string>();
  return [...PACK_LIST.flatMap(p => p.measurements), ...COMMON_MEASUREMENTS, ...add.measurements].filter(m => !seen.has(m.key) && !!seen.add(m.key));
}

/** The data sources a data set can come from for an asset class: its pack's images and video (readings come later). */
export function dataSetSourcesOf(assetClass?: string | null, add: Additions = NO_ADDITIONS): DataSource[] {
  const pack = packOfClass(assetClass).key;
  return [...packOfClass(assetClass).dataSources, ...add.dataSources.filter(d => !d.pack || d.pack === pack)].filter(d => d.dataType);
}

/** A kind of equipment (any pack's, or the organisation's own; an unknown one is Other). */
export function equipmentKindOf(key?: string | null, add: Additions = NO_ADDITIONS): EquipmentKind {
  return EQUIPMENT_KINDS.find(k => k.key === key) || add.equipmentKinds.find(k => k.key === key) || EQ('other');
}

const TYPES = ['number', 'choice', 'yesno', 'text'];
const DATA_TYPES = ['rgb', 'thermal', 'video', 'xray', 'paut'];
const words = (v: any, max = 30) => (Array.isArray(v) ? v : String(v || '').split(',')).map((w: any) => String(w).trim().slice(0, 60)).filter(Boolean).slice(0, max);
/** A key of its own from a label ("Bolt torque" → ownBoltTorque), kept if it has one already. */
export function ownKey(label: string, had?: string): string {
  if (had && /^own[A-Z][A-Za-z0-9]{0,40}$/.test(had)) { return had; }
  const camel = String(label || '').replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).slice(0, 6)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join('');
  return `own${camel || 'Item'}`.slice(0, 44);
}

/**
 * An organisation's additions checked (PUT /v1/orgs/:orgId/pack-additions): labels, units, types, ranges, the pack
 * each is for (one of `packs`, or all), keys of its own. Throws a message on what doesn't fit.
 */
export function checkedAdditions(b: any, packs: string[]): Additions {
  const packOf = (v: any) => { if (v === null || v === undefined || v === '') { return null; } if (!packs.includes(String(v))) { throw new Error(`Not one of your packs: ${String(v).slice(0, 30)}`); } return String(v); };
  const label = (v: any, what: string) => { const t = String(v || '').trim().slice(0, 80); if (!t) { throw new Error(`${what} needs a name`); } return t; };
  const list = (v: any, max: number, what: string) => { if (v === undefined || v === null) { return []; } if (!Array.isArray(v) || v.length > max) { throw new Error(`${what}: a list (up to ${max})`); } return v; };
  const uniq = <T extends { key: string }>(xs: T[], what: string) => { const seen = new Set<string>(); xs.forEach(x => { if (seen.has(x.key)) { throw new Error(`Two ${what} called the same`); } seen.add(x.key); }); return xs; };
  const measurements = uniq(list(b?.measurements, 60, 'Measurements').map((m: any) => {
    const l = label(m?.label, 'A measurement');
    const type = TYPES.includes(m?.type) ? m.type : 'number';
    const num = (v: any) => v === undefined || v === null || v === '' ? undefined : Number.isFinite(Number(v)) ? Number(v) : (() => { throw new Error(`${l}: limits are numbers`); })();
    const out: OwnMeasurement = { key: ownKey(l, m?.key), label: l, type, pack: packOf(m?.pack), askedFor: words(m?.askedFor) };
    if (m?.unit) { out.unit = String(m.unit).trim().slice(0, 30); }
    if (type === 'number') {
      const min = num(m?.min), max = num(m?.max), d = num(m?.decimals);
      if (min !== undefined) { out.min = min; } if (max !== undefined) { out.max = max; }
      if (min !== undefined && max !== undefined && min > max) { throw new Error(`${l}: the lowest is above the highest`); }
      out.decimals = d === undefined ? 2 : Math.max(0, Math.min(6, Math.round(d)));
    }
    if (type === 'choice') { out.options = words(m?.options, 20); if (out.options.length < 2) { throw new Error(`${l}: at least two choices`); } }
    if (m?.hint) { out.hint = String(m.hint).trim().slice(0, 200); }
    return out;
  }), 'measurements');
  const standards = list(b?.standards, 60, 'Standards').map((x: any) => ({ code: label(x?.code, 'A standard').slice(0, 60), title: String(x?.title || '').trim().slice(0, 300), pack: packOf(x?.pack) }));
  if (new Set(standards.map((x: any) => x.code)).size !== standards.length) { throw new Error('Two standards with the same code'); }
  const equipmentKinds = uniq(list(b?.equipmentKinds, 40, 'Equipment kinds').map((k: any) => {
    const l = label(k?.label, 'A kind of equipment');
    return { key: ownKey(l, k?.key), label: l, icon: /^[a-z_]{2,40}$/.test(String(k?.icon || '')) ? String(k.icon) : 'build',
             specs: list(k?.specs, 12, `${l}'s specifications`).map((f: any) => ({ key: ownKey(label(f?.label, 'A specification'), f?.key), label: label(f?.label, 'A specification'),
                                                                                    ...(f?.unit ? { unit: String(f.unit).trim().slice(0, 20) } : {}) })) };
  }), 'kinds of equipment');
  const dataSources = uniq(list(b?.dataSources, 40, 'Data sources').map((d: any) => {
    const l = label(d?.label, 'A data source');
    if (!DATA_TYPES.includes(d?.dataType)) { throw new Error(`${l}: images, thermal images, video, X-ray or PAUT / UT scans`); }
    return { key: ownKey(l, d?.key), label: l, dataType: d.dataType, pack: packOf(d?.pack) };
  }), 'data sources');
  return { measurements, standards, equipmentKinds, dataSources } as Additions;
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
/**
 * A finding's measurements checked (values given: { key: value | null }; null removes one), merged with those it
 * has, and the computed ones worked out. Throws a message on a value that doesn't fit.
 */
export function checkedValues(assetClass: string | null | undefined, had: Record<string, any>, given: Record<string, any>,
                              add: Additions = NO_ADDITIONS): Record<string, any> {
  const defs = new Map(measurementsOf(assetClass, add).map(m => [m.key, m]));
  const out: Record<string, any> = { ...(had || {}) };
  for (const [k, v] of Object.entries(given || {})) {
    const m = defs.get(k);
    if (!m) { throw new Error(`No measurement "${k.slice(0, 40)}" for this kind of asset`); }
    if (m.computed) { throw new Error(`${m.label} is worked out, not entered`); }
    if (v === null || v === '') { delete out[k]; continue; }
    if (m.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) { throw new Error(`${m.label}: a number`); }
      if ((m.min !== undefined && n < m.min) || (m.max !== undefined && n > m.max)) { throw new Error(`${m.label}: between ${m.min} and ${m.max}${m.unit ? ' ' + m.unit : ''}`); }
      out[k] = m.decimals !== undefined ? round(n, m.decimals) : n;
    } else if (m.type === 'choice') {
      if (!m.options?.includes(String(v))) { throw new Error(`${m.label}: one of ${m.options?.join(', ')}`); }
      out[k] = String(v);
    } else if (m.type === 'yesno') {
      const t = v === true || v === 'Yes' ? 'Yes' : v === false || v === 'No' ? 'No' : null;
      if (!t) { throw new Error(`${m.label}: yes or no`); }
      out[k] = t;
    } else {
      if (String(v).length > 300) { throw new Error(`${m.label}: up to 300 characters`); }
      out[k] = String(v);
    }
  }
  // computed: metal loss from the wall and nominal thickness
  if (defs.has('metalLoss')) {
    const w = Number(out.wallThickness), nom = Number(out.nominalThickness);
    if (out.wallThickness !== undefined && out.nominalThickness !== undefined && nom > 0) { out.metalLoss = round(Math.max(0, (nom - w) / nom * 100), 1); }
    else { delete out.metalLoss; }
  }
  return out;
}
