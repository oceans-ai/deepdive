# P8 library profiles (first versions)

The industry packs plan, step P8: library profiles in `profiles/library/`, published with `dev/seed/publish_profiles.py`. **First versions, to be reviewed by industry experts**; a change publishes a new library version, and organisations that took one are offered the update. Every profile says it is informed by the standards it lists, never that it complies with them. Generated from one script (the P8 drafts); edit the JSON directly from here on.

**What experts should check:** the components (missing, or named differently?), the defect classes and the standards each comes from, the severity levels, and the standards themselves (codes, titles, which are ticked by default).

## Offshore platform topsides (`offshore-platform-topsides`)

Topsides of a fixed or floating platform above the splash zone: decks, primary and secondary steel, process piping and vessels, lifting, helideck and walkways.

- **Asset kind:** platform
- **Severity scale:** Integrity condition (4 levels): 1 Acceptable; 2 Monitor; 3 Assess or repair; 4 Unacceptable

**Components**

- Primary structure
- Decks and grating
- Secondary steelwork
- Handrails, stairs and walkways
- Process systems: Process piping, Pressure vessels, Valves and flanges
- Cranes and lifting equipment
- Helideck
- Passive fire protection
- Lighting and fittings at height

**Defect classes**

| Class | What it is | From standards | Components | Method | Levels |
|---|---|---|---|---|---|
| Corrosion | Metal loss on structure, piping or equipment. | ISO 19902, API 570, API 510 | any | visual | the profile scale |
| Corrosion under insulation | Corrosion found or suspected under insulation or cladding. | API 570 | Process systems | visual | the profile scale |
| Coating breakdown | Coating degradation, by its rust and blistering grades. | ISO 12944, ISO 4628 | any | visual | the profile scale |
| Coating discolouration | Coating faded, chalked or stained, or flash rust on an intact coat: the early stage before breakdown. **Add-on**: no standard names it (`addOn`); added 2026-11-23 (also in the flare profile) from a labelled drone set. | none (add-on) | any | visual | the profile scale |
| Crack | A crack in steel, welds or supports. | any | any | visual | the profile scale |
| Deformation or impact damage | Dents, bends or impact damage to structure or equipment. | any | any | visual | the profile scale |
| Loose or missing fixing | Bolts, clamps, grating clips or fixings loose or missing. | any | any | visual | the profile scale |
| Dropped object hazard | An item at height that could fall: unsecured, corroded or damaged fixing. | any | any | visual | the profile scale |
| Leakage | Evidence of a leak: staining, weeping, drips or residue. | any | Process systems | visual | the profile scale |
| Grating or walkway defect | Damaged, corroded or missing grating, handrail or stair tread. | any | any | visual | the profile scale |
| Passive fire protection damage | Cracked, missing or detached fire protection. | any | any | visual | the profile scale |
| Hot spot | Unexpected temperature on electrical or process equipment. | any | any | thermal | the profile scale |

**Standards (informed by)**

- ISO 19902: Fixed steel offshore structures
- API 570: Piping inspection code
- API 510: Pressure vessel inspection code
- ISO 12944: Corrosion protection of steel structures by protective paint systems
- ISO 4628: Evaluation of degradation of coatings
- CAP 437: Standards for offshore helicopter landing areas (optional)

**Inspection types**

- General visual inspection (topsides): A walk-round of the topsides: images of anything found, by area.
- Drone topsides survey: A drone survey of areas hard to reach: structure at height, flare boom, underdeck.
- Thermal survey: Thermal images of electrical and process equipment.

## Subsea pipeline (`subsea-pipeline`)

A rigid subsea pipeline from riser base to landfall or tie-in: its route, coatings, spans, crossings and cathodic protection.

- **Asset kind:** pipeline
- **Severity scale:** Integrity condition (4 levels): 1 Acceptable; 2 Monitor; 3 Assess or repair; 4 Unacceptable

**Components**

- Pipeline route
- Field joints
- Concrete weight coating
- Free spans
- Crossings
- Anodes
- Tie-ins, flanges and valves
- Landfall
- Protection and mattresses

**Defect classes**

| Class | What it is | From standards | Components | Method | Levels |
|---|---|---|---|---|---|
| Free span | The pipeline unsupported over a length of seabed. | DNV-RP-F105 | any | visual | the profile scale |
| Exposure or loss of burial | A buried or trenched length found exposed. | any | any | visual | the profile scale |
| Coating damage | Damage to the anti-corrosion or concrete weight coating. | DNV-ST-F101 | any | visual | the profile scale |
| Anode depletion | Anodes consumed, missing or detached. | DNV-RP-B401 | any | visual | the profile scale |
| External corrosion | Metal loss on the pipe wall. | DNV-RP-F116 | any | visual | the profile scale |
| Dent or buckle | Local deformation of the pipe: dents, ovality or buckling. | DNV-ST-F101 | any | visual | the profile scale |
| Lateral or upheaval movement | The pipeline displaced sideways or lifted from its route. | any | any | visual | the profile scale |
| Debris | Debris on or near the pipeline (fishing gear, dropped objects). | any | any | visual | the profile scale |
| Leak | Bubbles, sheen or other signs of a leak. | any | any | visual | the profile scale |
| Marine growth | Marine growth on the pipeline or its protection. | any | any | visual | the profile scale |
| Mattress or protection damage | Displaced, damaged or missing mattresses or protection. | any | any | visual | the profile scale |

**Standards (informed by)**

- DNV-ST-F101: Submarine pipeline systems
- DNV-RP-F116: Integrity management of submarine pipeline systems
- DNV-RP-F105: Free spanning pipelines
- DNV-RP-B401: Cathodic protection design

**Inspection types**

- ROV pipeline survey: An ROV survey along the route: video with its KP and dive log, stills of anything found.
- CP survey: Cathodic protection readings along the route, with the anodes' condition.

## Riser (`offshore-riser`)

A rigid or flexible riser from the topsides to the seabed: above water, the splash zone, below water and its touchdown.

- **Asset kind:** riser
- **Severity scale:** Integrity condition (4 levels): 1 Acceptable; 2 Monitor; 3 Assess or repair; 4 Unacceptable

**Components**

- Riser above water
- Splash zone
- Riser below water
- Riser clamps
- Riser guards
- Bend stiffener or restrictor
- End fittings
- Buoyancy modules
- Touchdown point

**Defect classes**

| Class | What it is | From standards | Components | Method | Levels |
|---|---|---|---|---|---|
| Corrosion | Metal loss on the riser, clamps or guards. | DNV-ST-F201, DNV-RP-F206 | any | visual | the profile scale |
| Coating or sheath damage | Damage to the coating, or to a flexible riser's outer sheath. | DNV-ST-F201, API RP 17B | any | visual | the profile scale |
| Clamp defect | A riser clamp loose, missing, cracked or with lost liner. | any | any | visual | the profile scale |
| Bend stiffener damage | Cracks, deformation or displacement of a bend stiffener or restrictor. | API RP 17B | any | visual | the profile scale |
| Buoyancy module damage | Buoyancy modules damaged, shifted or missing. | API RP 17B | any | visual | the profile scale |
| Dent or mechanical damage | Impact damage, dents or gouges. | any | any | visual | the profile scale |
| Anode depletion | Anodes consumed, missing or detached. | DNV-RP-B401 | any | visual | the profile scale |
| Marine growth | Marine growth on the riser or its appurtenances. | any | any | visual | the profile scale |
| Leak | Bubbles, sheen or other signs of a leak. | any | any | visual | the profile scale |

**Standards (informed by)**

- DNV-ST-F201: Riser systems
- DNV-RP-F206: Riser integrity management
- API RP 17B: Recommended practice for flexible pipe
- DNV-RP-B401: Cathodic protection design

**Inspection types**

- Riser inspection above water: The riser above water and in the splash zone, by rope access or drone.
- ROV riser survey: An ROV survey of the riser below water to its touchdown: video and stills.

## Subsea structure (`subsea-structure`)

A subsea manifold, template, PLEM or protection structure: frame, protection, valves, connectors, jumpers, foundations and CP.

- **Asset kind:** subsea-structure
- **Severity scale:** Integrity condition (4 levels): 1 Acceptable; 2 Monitor; 3 Assess or repair; 4 Unacceptable

**Components**

- Structure frame
- Protection cover
- Valves and actuators
- Connectors and hubs
- Jumpers and spools
- ROV panels
- Anodes
- Mudmats and foundations
- Seabed around the structure

**Defect classes**

| Class | What it is | From standards | Components | Method | Levels |
|---|---|---|---|---|---|
| Corrosion | Metal loss on the frame or equipment. | any | any | visual | the profile scale |
| Coating damage | Damage to the protective coating. | ISO 12944 | any | visual | the profile scale |
| Anode depletion | Anodes consumed, missing or detached. | DNV-RP-B401 | any | visual | the profile scale |
| Leak | Bubbles, sheen or other signs of a leak. | any | any | visual | the profile scale |
| Mechanical damage | Impact damage to the frame, cover or equipment. | any | any | visual | the profile scale |
| Protection damaged or missing | A protection cover or hatch damaged, open or missing. | any | any | visual | the profile scale |
| Scour | Seabed scoured from around the foundations. | any | any | visual | the profile scale |
| Debris | Debris on or near the structure. | any | any | visual | the profile scale |
| Marine growth | Marine growth on the structure or its equipment. | any | any | visual | the profile scale |
| Valve position not as expected | A valve indicator not in the position expected. | any | any | visual | the profile scale |

**Standards (informed by)**

- ISO 13628-1: Design and operation of subsea production systems
- DNV-RP-B401: Cathodic protection design
- ISO 12944: Corrosion protection of steel structures by protective paint systems

**Inspection types**

- ROV structure survey: An ROV general visual inspection of the structure: video and stills.
- CP survey: Cathodic protection readings on the structure, with the anodes' condition.

## Floating offshore wind turbine (`floating-wind-turbine`)

Rotor, nacelle and tower of a floating offshore wind turbine, with its floater, mooring system and dynamic cable.

- **Asset kind:** wind-turbine
- **Severity scale:** Damage category (1-5): 1 Cat 1: Cosmetic; 2 Cat 2: Minor; 3 Cat 3: Moderate; 4 Cat 4: Serious; 5 Cat 5: Critical

**Components**

- Rotor: Blade A, Blade B, Blade C, Hub and pitch system, Spinner
- Nacelle: Nacelle cover, Drivetrain (main bearing, gearbox), Generator, Yaw system
- Tower: Tower sections, Flanges and bolts, Door, ladders and platforms
- Floater: Columns, Pontoons, Heave plates, Tower-floater connection, Ballast compartments
- Mooring system: Mooring lines (chain), Mooring lines (wire or synthetic), Fairleads, Anchors
- Dynamic cable: Cable hang-off, Bend stiffener, Buoyancy modules, Touchdown
- Boat landing and access
- Splash zone

**Defect classes**

| Class | What it is | From standards | Components | Method | Levels |
|---|---|---|---|---|---|
| Leading edge erosion | Loss of coating or laminate at the leading edge. | DNV-ST-0376 | Blade A, Blade B, Blade C | visual | the profile scale |
| Crack | Cracks in laminate, adhesive joints, welds or concrete. | any | any | visual | the profile scale |
| Delamination | Separation of laminate layers or debonding. | any | Blade A, Blade B, Blade C, Spinner, Nacelle cover | visual, thermal | the profile scale |
| Lightning damage | Burns, receptor damage or split tip from a lightning strike. | DNV-ST-0376 | Blade A, Blade B, Blade C | visual | the profile scale |
| Lightning receptor defect | Receptor covered by top coat or paint, worn, loose or missing: it may not take a strike as designed. Added 2026-11-23 (v4) from a blade survey that recorded six. | any | Blade A, Blade B, Blade C | visual | the profile scale |
| Trailing edge damage | Splits or open bond lines at the trailing edge. | DNV-ST-0376 | Blade A, Blade B, Blade C | visual | the profile scale |
| Surface damage | Gelcoat chips, pinholes, scratches. | any | any | visual | the profile scale |
| Coating breakdown | Coating degradation; rate rusting, blistering, cracking and flaking with ISO 4628 grades in the notes. | DNV-RP-0416, ISO 12944, ISO 4628 | any | visual | the profile scale |
| Corrosion | Metal loss or rust on steel parts. | DNV-RP-0416, ISO 12944 | any | visual | the profile scale |
| Bolt or connection defect | Missing, loose, corroded or cracked bolts and connections. | any | Flanges and bolts, Hub and pitch system | visual | the profile scale |
| Oil or grease leak | Leaks from gearbox, hydraulics, bearings. | any | Drivetrain (main bearing, gearbox), Hub and pitch system, Yaw system, Nacelle cover | visual | the profile scale |
| Marine growth | Fouling on submerged or splash-zone steel. | DNV-ST-0119 | Floater, Mooring system, Dynamic cable | visual | 4-level integrity |
| Deformation | Dents, buckling or impact damage. | any | any | visual | the profile scale |
| Mooring wear or corrosion | Wear, corrosion or damage to chain, wire or synthetic rope. | DNV-OS-E301 | Mooring system | visual | 4-level integrity |
| Fairlead wear | Wear or damage at a fairlead. | DNV-OS-E301 | Mooring system | visual | 4-level integrity |
| Anchor displacement | An anchor moved, exposed or dragged. | DNV-OS-E301 | Mooring system | visual | 4-level integrity |
| Cable sheath damage | Damage to a dynamic cable's outer sheath. | DNV-RP-0360 | Dynamic cable | visual | 4-level integrity |
| Cable bend stiffener or buoyancy damage | A bend stiffener or buoyancy module damaged, shifted or lost. | DNV-RP-0360 | Dynamic cable | visual | 4-level integrity |
| Hull corrosion | Metal loss on the floater's hull. | DNV-ST-0119, DNV-RP-0416 | Floater | visual | 4-level integrity |
| Ballast or hull leak | Water where it shouldn't be in a compartment, or signs of a leak. | DNV-ST-0119 | Floater | visual | 4-level integrity |

**Standards (informed by)**

- IEC 61400-1: Wind energy generation systems: design requirements
- DNV-ST-0376: Rotor blades for wind turbines
- DNV-RP-0416: Corrosion protection for wind turbines
- ISO 12944: Corrosion protection of steel structures by protective paint systems
- ISO 4628: Evaluation of degradation of coatings
- RDS-PP: Reference designation system for power plants (component codes can be added to tags) (optional)
- EN 13306: Maintenance terminology (optional)
- IEC 61400-3-2: Design requirements for floating offshore wind turbines
- DNV-ST-0119: Floating wind turbine structures
- DNV-OS-E301: Position mooring
- DNV-RP-0360: Subsea power cables in shallow water

**Inspection types**

- Drone blade inspection: Close-up drone photos of each blade's four sides, root to tip, for erosion, cracks, lightning and surface damage.
- ROV mooring and cable survey: An ROV survey of the mooring lines, anchors and dynamic cable: video and stills.
- Floater inspection above water: The floater above water and in the splash zone, by boat, rope access or drone.

## Subsea cable (`subsea-cable`)

An array, export or power cable from its hang-off or J-tube to its far end or landfall: its route, burial, crossings, protection and joints.

- **Asset kind:** subsea-cable
- **Severity scale:** Integrity condition (4 levels): 1 Acceptable; 2 Monitor; 3 Assess or repair; 4 Unacceptable

**Components**

- Cable route
- Burial and cover
- Crossings
- Cable protection system
- J-tube and entry
- Hang-off
- Bend stiffener or restrictor
- Joints
- Rock or mattress protection
- Landfall

**Defect classes**

| Class | What it is | From standards | Components | Method | Levels |
|---|---|---|---|---|---|
| Exposure or loss of burial | A buried length found exposed, or with less cover than designed. | DNV-ST-0359, DNV-RP-0360 | any | visual | the profile scale |
| Free span | The cable unsupported over a length of seabed. | DNV-RP-0360 | any | visual | the profile scale |
| Cable protection system damage | A cable protection system damaged, displaced or out of its entry. | DNV-RP-0360 | any | visual | the profile scale |
| Sheath or armour damage | Damage to the outer sheath or armour wires. | DNV-ST-0359 | any | visual | the profile scale |
| Bend stiffener or restrictor damage | Cracks, deformation or displacement at the cable's entry. | DNV-RP-0360 | any | visual | the profile scale |
| Crossing damage | Damage to or displacement of a crossing's protection. | any | any | visual | the profile scale |
| Rock or mattress protection displaced | Protection displaced, damaged or missing. | any | any | visual | the profile scale |
| Scour | Seabed scoured near the cable or its entry. | any | any | visual | the profile scale |
| Debris | Debris on or near the cable (fishing gear, anchors, dropped objects). | any | any | visual | the profile scale |
| Marine growth | Marine growth on the cable, its protection or entry. | any | any | visual | the profile scale |

**Standards (informed by)**

- DNV-ST-0359: Subsea power cables for wind power plants
- DNV-RP-0360: Subsea power cables in shallow water

**Inspection types**

- ROV cable survey: An ROV survey along the route: video with its KP and dive log, stills of anything found.
- Cable entry inspection: The hang-off, J-tube and cable protection system at the structure.

## Decisions (2026-11-12)

1. **Cables are assets:** a "Cable" kind of asset (`subsea-cable`) in the Offshore and Wind packs, with the Subsea cable profile; it takes the Offshore pack's measurements (the route ones among them) and has 2D drawings only.
2. **Route measurements** in the Offshore pack: KP, free span length and gap, burial depth; free spans and exposure ask for them.
3. **Floating wind:** the floater, mooring and cable classes use the 4-level integrity scale; the rotor, nacelle and tower keep the turbine's 1–5 damage categories.
