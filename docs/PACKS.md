# Industry packs

One platform, a pack per industry: the pack's content is data (`functions/src/packs.ts`), not code paths per industry.
Packs ship with the platform. Each organisation adds its own content on top (step P7) without changing a pack.
Decisions: 2026-11-12.

## The packs

| Pack | Asset classes | Word sets | Role names | Library profiles |
|---|---|---|---|---|
| Generic | general assets, vessels, bridges, towers, buildings | generic, maritime, infrastructure | Default | general asset |
| Solar | blocks, inverter stations | solar | Solar | solar PV block |
| Offshore | platforms, jackets, substations, flares, pipelines, risers, subsea structures | offshore oil and gas | Offshore | offshore jacket, offshore substation |
| Oil & gas and process | process units, pressure vessels, tanks, piping; flares and pipelines (Offshore's kinds, listed too) | process plant (plant, unit, equipment) | Oil & gas and process | pressure vessel, process piping, storage tank |
| Wind | turbines, met masts | offshore wind (wind farm, turbine) | Wind | wind turbine |

Each pack also lists:
- qualification types (`identity/packs.ts`);
- the standards its work is informed by (never a claim of compliance);
- equipment kinds, for example IV curve tracer, ROV, UT gauge, CP probe, rope access kit;
- data sources (data streams come later).

The Wind roles (2026-11-12) are Asset Manager (accountable), Blade / Structural Engineer, Inspector, Quality Checker, Wind Technician, Viewer / Auditor, and the admin roles.

Offshore covers oil and gas and offshore structures, subsea components included. Wind covers turbines on and offshore.

## An organisation's packs

`org.packs` is a list with the main pack first. An organisation can work in several industries.

- **Asset classes:** "New asset" offers the classes of the organisation's packs (`OrgContextService.assetClasses`).
- **Word sets:** the organisation's word sets are its packs' word sets.
- **Role names:** its roles take the main pack's names (`addPack`): the same keys and the same permissions, only renamed.
- **Qualification types:** come from every pack (`qualifications.ts typesOf`).

Organisations are chosen and changed in two places: the setup guide's first step, and Admin › Organisation › Industry packs. The API is `PUT /v1/orgs/:orgId/packs { packs }` (administrators). `GET /v1/packs` lists the packs.

Organisations made before packs got theirs once, at API start (`backfillPacks`): from their role pack, then their word sets.

## Finding measurements (P2)

Each pack defines measurements in `packs.ts`. A measurement is a number with its unit, a choice, yes/no, or text. Some are worked out by the platform rather than entered. The pack also lists which defect classes ask for which measurements: the first rule whose words the class name contains.

| Pack | Measurements | Asked for by |
|---|---|---|
| Solar | ΔT (K, from the thermal data), irradiance at capture (W/m²), module temperature (°C), affected cells | hot spots, cells, diodes; strings and modules |
| Wind | distance from root (m), blade side (pressure, suction, leading edge, trailing edge), chord position (%), damaged area (cm²), lightning receptor intact (yes/no) | erosion; lightning; cracks, delamination, damage; any other: distance and side |
| Offshore | wall thickness, nominal thickness (mm), metal loss (%, worked out), pit depth (mm), CP potential (mV vs Ag/AgCl), marine growth (mm), water depth or elevation (m), clock position (h) | corrosion and wall loss; CP and anodes; marine growth; dents, cracks, welds; any other: elevation |
| Every pack | width (mm), depth (mm); the weld indications of ultrasonic weld inspection (1.0.3, issue #5): indication length (mm), through-wall height (mm), depth below surface (mm), amplitude (% FSH) | width, depth: (more measurements); weld indications: indication, lack of fusion, porosity, slag, incomplete penetration, weld (after the pack's own rules) |

Length and area still come from the drawn outline and the image's scale.

- **Storage and checking:** a finding's measurements are kept as `finding.values` (`PATCH /v1/findings/:id { values: { key: value | null } }`). Each key is listed once: an organisation's own measurement with a built-in key is shadowed by the built-in one. They're checked against the pack of the finding's asset (`checkedValues`): a number must be in range and is rounded, a choice must be one of its options, yes/no is stored as Yes or No, another pack's measurements and worked-out ones are refused, and `null` removes one. Metal loss is worked out from the wall and nominal thickness.
- **In Review:** the finding panel lists what the class asks for, then *More measurements* for the rest. Worked-out values are shown but can't be edited.
- **In the findings export:** under *Measurements*, labelled with units (`values.<key>`).
- **In reports:** each is a finding field (`{{finding.wallThickness}}`, labelled "Wall thickness (mm)").

**Measurements saved on an image.** In Review, the measuring tool's line can be named and saved on the image (*Save on the image*: `POST /v1/evidence/:id/measurements { points, label }`, `DELETE …/:mid`).
- In Review, saved lines are drawn in amber with their name and length, and listed above the image, where they can be removed.
- Their length uses the image's scale as it is now.
- Report pictures of the image draw them with name and length. The finding field `imageMeasurements` lists them in words.

The check is `dev/smoke/measurements_smoke.py`.

## Reports per pack (P3)

`reports/recipes.ts`: each pack has its own ready-made sections (`pack` on the section) and a starter template (`addStarter`) built from the usual sections plus its own.

| Pack | Ready-made sections | Starter |
|---|---|---|
| Solar | *Thermal findings* (thermal method: ΔT, irradiance, affected cells; worst ΔT first), *A section per string* | Solar PV inspection report |
| Wind | *A section per blade* (asset tags whose name contains "blade"; damage from root to tip, pictures), *Blade damage register* | Wind turbine inspection report |
| Offshore | *Anomaly register* (elevation, clock position), *Wall thickness* (corrosion and wall loss; worst metal loss first), *Cathodic protection* | Offshore structure inspection report |

- **What each screen offers:** the editor's Ready-made sections, the template wizard and Admin › Report templates' starters offer the general content and that of the organisation's packs.
- **No template of its own:** an inspection without one uses its asset's pack starter, else the general one (`resolveFor`).
- **New filter:** filters can say *contains*, matching any of the comma-separated words in any case. For example, the tags whose name contains "blade", or the classes containing "corrosion, metal loss".

The check is `dev/smoke/report_packs_smoke.py`.

## Profiles and standards per pack (P4)

- **Which pack a profile belongs to:** library profiles (`profiles/library/*.json`) belong to a pack through their asset classes (`packOfClass`), so nothing is stored for it. The Generic pack has a new neutral *General asset* profile (general assets, bridges, buildings, towers, vessels), which replaces the old seed "class standard".
- **The library on Standards and profiles:** *For your industry packs* first, then *Other industries*, each profile named by its pack.
- **Standards your industry packs refer to:** each pack's standards library. In the profile editor, *Add from your packs' standards…* puts one into a profile's references. Profiles, reports and exports say "informed by", never that they comply.
- **The Library page is retired.** It's gone from Admin, and its address opens Standards and profiles. The new-inspection form no longer offers "Standard: …" class sets: an inspection starts from its asset's profile, or copies the classes of the last inspection. The API still accepts `classDefinition` for older callers.
- **Publishing:** `dev/seed/publish_profiles.py` now publishes to the platform API on the new stack (signed in through Keycloak as the platform administrator).
- **P8 (2026-11-12):** Offshore gains library profiles for platform topsides, subsea pipelines, risers, subsea structures and subsea cables; Wind gains a floating offshore wind turbine (its floater, mooring and cable classes on the 4-level integrity scale) and subsea cables. A **Cable** kind of asset (`subsea-cable`) is in both packs: it takes the Offshore pack's measurements, the new route ones among them (KP, free span length and gap, burial depth), and has 2D drawings only. These are first versions for industry experts to review (`docs/P8-LIBRARY-PROFILES.md`).

The check is `dev/smoke/profiles_packs_smoke.py`.

### Which profile an asset takes: organisation, client, site (2026-11-27)

- **One active profile per kind of asset at each level.** A profile *applies to* all the organisation's assets (the default), one client's assets (a service provider's client with its own contract), or one site's assets (a country's rules, an offshore regime). Set on the profile's page, *Applies to*; Admin › Standards and profiles shows each profile's level.
- **The nearest level wins:** an asset takes its site's profile for its kind, else its client's, else the organisation's. A site spanning countries is split into sites, each with its own.
- **No two at one level:** saving or activating a profile that covers a kind of asset another active one at the same level covers asks to replace it (`409 profile-clash`; `replace: true` switches the other off, `status: inactive`, `replacedBy`). A switched-off profile can be switched on again (`POST /v1/profiles/:id/active`), again replacing any clash.
- **Inspections record where their profile came from** (`project.profile.from` = `org` / `client` / `site`, `scopeName`); the inspection form says so.
- **API:** `POST /v1/profiles/:id/scope { scope: { kind, id }, replace }`, `POST /v1/profiles/:id/active { active, replace }`, `replace` on saving a version. The rule is `functions/src/profile-scope.ts` (and `profile.service.ts` in the app).
- **On a client's and a site's pages:** *Profiles for this client's assets* lists the profiles made its own and, for each kind of its assets, which profile they take and from which level. *Give it its own…* copies the profile a kind takes now, makes the copy that client's or site's, and opens it to change.
- **Adding a site or an asset puts it somewhere on purpose** (it decides its profile):
  - Home › *New asset* asks *Where does it go?* first: Clients › Sites with a search, *our own organisation*, *Not in a site*, and *New site here…*, which comes back to the new asset in the new site (`shared/place-picker.component.ts`). It is not asked when started from a client's or a site's page, or when the organisation has no clients or sites.
  - The title says where (*New turbine for North Sea Wind Ltd › Hornsea 2*, *Change where it goes*). Once the kind is chosen, a line says which profile it will take and from which level, and the client's standards.
  - After saving, the message names the place; tapping it opens the place.
  - Home › *New site* asks *Whose site is it?* first: a client, or *Our own organisation* by name. *Create* waits for the answer.
  - Check: `dev/smoke/place_choice_smoke.py`.
- **Demo:** the Northwind wind and solar profiles are North Sea Wind Ltd (demo)'s, so its turbine B07 takes them too.
- Check: `dev/smoke/profile_scope_smoke.py`.

## Modules per asset class (P5)

A module is a tool an asset class can have switched on (`MODULES` in `functions/src/packs.ts`):

| Module | What it is | Packs switch it on for |
|---|---|---|
| 2D drawings | Reference drawings (DXF, shape files, images); labels on them become tags | every class |
| 3D model | A 3D model of the asset; labels on it become tags | every class except solar blocks |
| Plant layout | The plant layout DXF: modules named, the plant map, images placed on the layout | solar blocks |
| PV module scan | Thermal and visual images scanned module by module on the plant layout (needs Plant layout) | solar blocks |

- **Where it comes from:** a pack sets `modules` for its classes, with `classModules` for exceptions (a solar block: plant layout, PV module scan, drawings). An organisation's administrators change them per kind of asset in Admin › Organisation › Industry packs, under "Modules for each kind of asset" (`PUT /v1/orgs/:orgId/modules { assetClass, modules | null }`; null goes back to the pack's choice). A module that needs another can't be switched on without it.
- **Whose choice applies:** the asset's owner's own choice for its class (a client's asset: the client's), else that of the workspace it is worked on in, else its pack's (`GET /v1/assets/:id/modules`, `api/modules.ts`).
- **Off means:** the tool is hidden (Models & drawings' 2D, 3D and plant layout views; the inspection's Plant map tab; the plant layout on the Overview and Tags tabs; Review's plant layout, placing and visual module scan). The API refuses new work in it (a layout, a model, a drawing, placing a data set, the visual module scan), and the upload pipeline skips it. With the PV module scan off, thermal images are scanned image by image, as for any asset. Nothing already recorded is removed.
- **Not modules:** inspection methods (thermal, visual) come from the profiles' inspection types, not from modules.

The check is `dev/smoke/packs_modules_smoke.py`. Tests that put made-up plant layouts on an asset now give themselves a made-up PV block (`thermal_bands`, `pipeline`, `scale`).

## Equipment kinds and data sources (P6)

- **Equipment kinds** are one catalogue in `functions/src/packs.ts` (`EQUIPMENT_KINDS`: label, icon, specifications): camera, drone, irradiance meter, IV curve tracer, ROV, UT thickness gauge, CP probe, rope access kit, other. Each pack lists the kinds its work uses. The equipment register offers the organisation's packs' kinds (Other last), and still lists items of any kind. The API refuses a kind outside the catalogue. Report equipment sections take their labels and specifications from the catalogue.
- **Data sources:** each has a data type (images, video, X-ray, PAUT / UT scans). Readings (UT, CP, IV curves, SCADA) are marked `later` and come with data streams. The plant layout is a module (P5), not a data set. A data set's **Source** (Review › data set menu › Name, source, type and note) is one of its asset's pack's sources, and its type follows it. Another type clears it. The source shows in the data set's summary line (`dataSource` on `POST`/`PATCH /v1/datasets`).
- **Reports:** a `dataSets` collection (name, source, type, images and videos, equipment, note, date) and a ready-made "Data collected" section.

### Wind: support structures and subsea parts

- **Standards:** IEC 61400-3-1 (fixed offshore), IEC 61400-3-2 (floating, the 2025 edition that replaced the 2019 TS), DNV-ST-0126, DNV-ST-0119, DNV-RP-0416, and DNV-RP-0360 (subsea power cables in shallow water). Offshore adds DNV-ST-0145 (offshore substations).
- **Measurements:** the subsea set shared with Offshore (wall and nominal thickness, metal loss worked out, pit depth, CP potential, marine growth, water depth or elevation, clock position), plus **scour depth** for both packs.
- **Asks by part:** a rule can name `parts`. It then applies only to findings tagged on a part whose name holds one of the words (transition piece, foundation, monopile, jacket, splash zone, J-tube, cable, scour, mooring, anchor…). Corrosion on a transition piece asks for wall thickness first; a crack on a blade still asks for distance from root.
- **Equipment and sources:** ROV, UT gauge and CP probe; ROV video; UT and CP readings (later).
- **Later (P8):** profile content for floating turbines, moorings and anchors, and array and export cables.

The check is `dev/smoke/packs_equipment_smoke.py`.

## Standards applied per inspection (2026-11-12)

Organisations don't apply every standard at once: the contract, the client's specification or the regulator sets them per job. So **each inspection chooses the standards it applies** (`functions/src/standards-applied.ts`), starting from **its client's defaults** when the client has some.

- **The profile lists the standards its work can be informed by** (its references). Each is marked *always applied* (every inspection with the profile, e.g. the organisation's own procedure), *ticked for new inspections* (the default), or *optional* (`byDefault: false`).
- **A defect class can name the standards it belongs to** (`class.standards`). It is offered in Review only when one of them applies. A class that names none is always offered. The library's wind turbine profile (v4) does this: edge and lightning damage → DNV-ST-0376; corrosion and coating → DNV-RP-0416, ISO 12944, ISO 4628; marine growth and scour → DNV-ST-0126. RDS-PP and EN 13306 are optional.
- **The inspection form's "Standards applied"** lists the profile's standards, plus "Add the client's specification" (a code and a title, marked as the client's). A new inspection starts with the always and default ones; "Repeat" starts with the last inspection's. Changes go into the inspection's history. Once sealed, a change request is needed.
- **A client's default standards** (its contract): set on the client's page ("Standards for this client's inspections": from the organisation's packs' and its own standards, or the client's specification; `defaultStandards` on `PATCH /v1/clients/:id`). A new inspection of its asset starts from them: the profile's among them as such, the others as the client's specifications, the always ones added. The form says where they came from. The order: "Repeat" (the last inspection's), then the client's defaults, then the profile's.
- **Severity scales stay with the profile.** Changing them between inspections would break trends. A standard with its own scale gets its own profile.
- **Reports:** `inspection.standard` ("informed by …") and the `standards` collection list only those applied (a client's specification marked). The `classes` collection leaves out classes of standards not applied, unless a finding uses them.
- **Older inspections** without a choice apply all their profile's standards, as before.
- **API:** `standards` on `POST /v1/assets/:id/inspections` and `PATCH /v1/inspections/:id` (`[code | { code, title, custom }]`). Standards that aren't the profile's are refused unless marked custom. Always ones are put in. `copy-from { standards: true }`.

The check is `dev/smoke/standards_applied_smoke.py`.

## An organisation's own additions (P7)

**Admin › Industry packs** (`/dashboard/admin/packs`) holds the organisation's packs (moved from the Organisation page, which now points there), the modules each kind of asset has (P5), and **its own additions**. These sit on top of its packs and never change them (`org.packAdditions`, `functions/src/packs.ts` `Additions` / `checkedAdditions`; `GET`/`PUT /v1/orgs/:orgId/pack-additions`, administrators only):

| Addition | What it is | Where it shows |
|---|---|---|
| Measurements | Number (unit, range), choice, yes / no or text. For one of its packs or all. "Asked for by" lists words of the defect classes that ask for it first | The finding panel; checked like a pack's (`checkedValues`); report finding fields (`finding.own…`); the findings export, labelled with its unit |
| Standards | Its own procedures and specifications, for one pack or all | The standards library on Standards and profiles; the profile editor's picker |
| Kinds of equipment | With specifications (a unit in brackets) | The equipment register; report equipment sections |
| Data sources | Images, thermal, video, X-ray or PAUT / UT scans, for one pack or all | A data set's Source; the report's data sets |

- Keys of its own start with `own` (e.g. "Bolt torque" → `ownBoltTorque`), so they never meet a pack's. A key is kept when its label changes.
- For an asset, the additions of its owner and of the workspace it is worked on in both apply (`additionsOfAsset`).
- Checks: a pack must be one of the organisation's, a choice needs at least two options, the lowest must be below the highest, no duplicate names or codes.

The check is `dev/smoke/packs_additions_smoke.py`.

## Steps

| Step | Scope | Status |
|---|---|---|
| P1 | Pack registry; organisations' packs; Wind roles and qualifications; subsea classes | **done** |
| P2 | Finding measurements with units, per asset class or defect class: Review, export, reports; measurements saved on images | **done** |
| P3 | Reports per pack: its fields, ready-made sections, a starter template | **done** |
| P4 | Profiles per pack, a standards library per pack, a Generic profile; the Library page retired | **done** |
| P5 | Modules switched on per asset class (plant map, PV scan, 3D model…) | **done** |
| P6 | Equipment kinds and data sources in the equipment register and data sets; Wind's support structures and subsea parts | **done** |
| P7 | Organisations' own additions (Admin › Industry packs) | **done** |
| P8 | Offshore library profiles: platforms and topsides, pipelines, risers, subsea structures; Wind: floating turbines, moorings, cables (components, defect classes, levels, standards; drafted with the user) | **done**: first versions, for industry experts to review (`docs/P8-LIBRARY-PROFILES.md`) |

The check is `dev/smoke/packs_smoke.py`. `setup_guide_smoke.py` now chooses packs.

## Subclasses and the standards they are offered (2026-11-20)

An asset's **Details › Specification** gives its **subclass** (`asset.eqSubClass`, picked from its class's list in
`frontend/src/app/models/subclasses.ts`, or typed) and the **client's class** (`asset.eqClass`, as the client's
maintenance system names it). Both are report fields (`asset.subClass`, `asset.class`). A wind turbine's type, sizes
and tower, an offshore turbine's substructure and a jacket's structure are in the same section, saved by the page's
one Save (`asset-structure.component.ts`).

A profile's standard can be **for some subclasses only** (`references[].subclasses`, set in the profile editor's
"Informed by"). A new inspection starts with those for the asset's subclass, and the inspection form offers only
those (an asset without a subclass gets them all); one for another subclass can still be chosen through the API.
The library's tank profile (v6) is the first to use it: EEMUA 159, EN 14015 and API 653 for atmospheric tanks, API
510 for pressurised spheres and bullets (`functions/src/standards-applied.ts` `referenceFor`).

The subclass lists are drafts modelled on ISO 14224's equipment types where it has them, for industry experts to
review with the profiles.

Checked by `dev/smoke/spec_location_smoke.py` (also the map picker: Details, sites, a plant layout's control points;
`environment.maps` points it at your own tile server and Nominatim).

## Oil & gas and process (2026-11-22)

Process plant was split out of Generic into its own pack, `process` ("Oil & gas and process"): onshore oil and gas,
refining, chemical and process plants. Offshore stays for platforms, jackets, subsea and the like.

- **Kinds of asset:** process units, pressure vessels, storage tanks, piping systems; flares and pipelines too (they
  stay Offshore's kinds for their measurements, an organisation with only this pack can still add them).
- **Roles** (draft names, organisations rename them): Asset Integrity Manager (accountable), Integrity / Corrosion
  Engineer, Technical Authority, Inspector, Verifier, NDT Technician, Viewer / Auditor.
- **Qualification types:** API 510, 570, 653, API 580 (RBI), API 571, ISO 9712 UT Level 2, CSWIP 3.1.
- **Standards:** API 510, 570, 653, 571, 572, 574, 575, 576, 580, API 579-1/ASME FFS-1, EEMUA 159, EN 14015, EN 13445,
  ASME B31.3. Generic keeps ISO 55001.
- **Equipment and data:** a new PEC (pulsed eddy current) gauge; UT, PAUT and PEC readings on the Thickness tab, each with its method (1.0.3; PEC kept apart from the rates: docs/THICKNESS.md).
- **Measurements:** CML / TML, wall and nominal thickness, metal loss (worked out), pit depth, tmin, clock position,
  insulation and cladding. Corrosion under insulation asks for the insulation first, corrosion for the CML and
  thicknesses, cracks and welds for the CML and clock position.
- **Reports:** sections *Equipment specification*, *Thickness readings*, *Corrosion under insulation*, and the starter
  *Process equipment inspection report*.

**Specification fields** (`Pack.specFields`, `specFieldsOf`, `checkedSpec`): what an asset of a class records about
its design, shown in Details › Specification under "Design and service" and kept as `asset.spec`. Pressure vessels,
tanks and piping have design code, material, service / fluid, design and operating pressure and temperature, nominal
wall, corrosion allowance and insulation. Each also has fields of its own: a vessel's orientation, a tank's diameter,
height and capacity, piping's line size and schedule. Units and flares have a few. The Offshore pack gives pipelines and
risers theirs (diameter, coating…). The server checks numbers against their ranges and choices against their options.
Fields a class doesn't list are kept as text, so changing an asset's class loses nothing. Reports use
`asset.spec.<key>` for one field, and `asset.specification` for every field given, as lines in the class's order.
These lists are drafts for expert review.

**The split for existing organisations** (`api/packs.ts` `splitProcessPack`, run once by data migration
`0004-process-pack`): an organisation with the Generic pack that had the process plant word set, or has
assets of the kinds that moved, gets the new pack after Generic. It runs once per organisation (`processSplit`), so an
administrator who takes the pack off keeps it off. The main pack and the role names are not changed.

Checked by `dev/smoke/process_pack_smoke.py`.

### Profiles per kind of asset (step 1, 2026-11-22)

Each kind of asset in the pack has its own library profile: pressure vessel, process piping, atmospheric storage
tank, and new ones for process units, flares and onshore pipelines (the subsea pipeline profile stays Offshore's). Each
defect class names the damage mechanism and the standard it is drawn from (`reference`; the profile editor's "From",
the reports' class "Standard reference"). The library groups a profile under the pack that lists it. They are drafts
without licensed copies of the standards: see `docs/PROCESS-PROFILES.md` for the review list.

### Report templates per kind of equipment (step 3, 2026-11-23)

A starter template each for pressure vessels, piping and storage tanks (`reports/recipes.ts` `CLASS_STARTERS`; a
starter's `classes` are the kinds it is for). Their sections, in order:

| | Sections |
|---|---|
| All three | Contents, Introduction, The asset, **Equipment specification** (the kind's own fields: a vessel's orientation, a tank's diameter, height and capacity, piping's line size and schedule), Client, Summary of findings, **Damage mechanisms**, Findings by location, … |
| Pressure vessel | **Cracking and environmental damage**, **Linings, refractory and internals**, **Pressure relief devices** |
| Piping | **Injection points, mixing points and dead legs**, **Supports and soil-to-air interfaces**, **Flanges, bolting and vibration** |
| Storage tank | **Shell and nozzles**, **Bottom and foundation**, **Roof and seals**, **Lining, coating and bund** |
| All three | … Thickness at each CML, Thickness readings, Corrosion under insulation, Changes since the previous inspection, Findings in detail, **Inspection intervals and next due**, **Conclusions and recommendations**, Equipment used, Inspection team, Document control |

- **Damage mechanisms:** the inspection's defect classes with where each comes from (the profile class's
  `reference`), how many findings and the worst, and the standards applied. An inspection made from the library's
  profile reads that version's classes; the new inspection form now copies each class's reference too.
- **The equipment's own sections** are findings tables filtered by words in the class name (`contains`), written to
  the classes of the library profiles. An empty one says nothing of that kind was recorded.
- **Inspection intervals and next due:** a new `schedule` collection, the asset's schedule as of the inspection's
  date (inspections after it don't count), with who set each interval (the profile, marked draft, the organisation
  or the asset). A new field `inspection.nextDue` gives the soonest.
- **Conclusions and recommendations:** the counts, then a paragraph the inspector replaces in the report with their
  conclusions (fitness for continued service, repairs, further assessment, changes to the plan).
- **Which template an inspection starts from** (`resolveFor`): one of the organisation's that applies first, as
  before. Without one: the starter for its kind, else the starter of the first of the organisation's packs that
  lists its kind (a flare: Oil & gas and process for a process organisation, Offshore for an Offshore one), else the
  general one. "Applies to asset types" also matches an asset's class.
- **A template made from one of these starters** applies to that kind of asset once published. Admin › Report
  templates' asset type list now offers the packs' kinds as well as the types assets have.

The sections and their order follow common practice for these reports, not the codes' text: there are no licensed
copies yet. Organisations change them like any template. Flares, pipelines and process units use the pack's
general starter.

Checked by `dev/smoke/process_reports_smoke.py`.
