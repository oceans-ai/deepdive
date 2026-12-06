# Wind turbine blades (step D, blades first)

Order agreed 2026-11-16:
- **D1:** blade-specific 3D (a turbine's model from its sizes, drone photos placed on it).
- **D2:** findings on standard blade schematics.
- **D3:** finding positions given along the blade.

## D1: a turbine's model from its sizes, and drone photos placed on it

**Why not photogrammetry.** A blade's surface is plain white and gives a build little to match, so photo-based builds of blades come out broken. A drone hovering for a zoom grid (DJI's high-resolution grid: one wide shot and 9 × 2 zoom shots of one blade) sees it from one spot only. The model is drawn from the turbine's sizes instead. Each photo is placed from what the drone recorded: its GPS, its height above the take-off, its gimbal's angles, its lens and, on drones that have one (DJI H20/H30), the range finder's distance to the photo's centre.

### The model (services/photogrammetry/turbine/geometry.py, model.py)

**What it is made of**
- tower, nacelle, hub, and blades A, B and C;
- metres, x east, y north, z up, from the tower's foot.

**The blades' shape**
- NREL's 5-MW reference blade (Jonkman et al. 2009, NREL/TP-500-38060, a US Government work), scaled: chord, twist and thickness along the span.
- A cylinder at the root becomes airfoils (NACA four-digit thickness, a little camber) by mid-span.
- It is a likeness: good for seeing where a photo looks and where a finding is along a blade, not for measuring the blade.

**What is given**
- the rotor's diameter (or the blade's length) and the hub's height;
- if known, the rest from the data sheet (blade length, widest chord, blade root, tower foot and top);
- the rest is scaled from the reference turbine.

**Its pose**
- `yaw`: the compass heading the rotor faces.
- `azimuth`: blade A's angle from straight up, clockwise seen from in front.
- `pitch`: the blades' pitch, 0 working, 90 feathered.
- The rotor turns clockwise seen from in front, and the pressure side faces the wind.

**Its files**
- `mesh.zip`: the OBJ, its materials, and each blade's texture. The texture has a line every metre, the distance every 5 m, the leading edge, and the blade's letter.
- `turbine.json`: the specification.
- The OBJ has all vertices, then all texture coordinates, then the faces by material, with no object lines. Obj2Tiles reads only that layout: parts interleaved stop its decimation.
- It is tiled like any model.

**`locate(spec, point)`** says which part a point is on:
- a blade: which one, its distance from the root, its side (pressure, suction, leading edge or trailing edge), and its chord position (0 at the leading edge, 100 at the trailing edge);
- the hub, the nacelle, or the tower (with its height).

D3 uses it.

### The photos' cameras (drone.py, fit.py)

**Each photo's camera**
- **Position:** GPS to the turbine's frame on the WGS84 tangent plane. Height is RelativeAltitude plus the take-off's height above the tower's foot; the barometric/GPS absolute heights drift.
- **Rotation:** from GimbalYaw/Pitch/Roll.
- **Focal length:** CalibratedFocalLength, else the 35 mm equivalent by the diagonal. A 16:9 photo is a crop of a 4:3 sensor. Checked against an H20 wide (24 mm equivalent: 71.6° across) and a Zenmuse X5S.

**What is fitted**
- the rotor's heading and blade A's azimuth;
- the photos' GPS offset from the tower's recorded place (±40 m);
- the take-off above the tower's foot (±15 m, preferring small);
- the compass error (preferring a few degrees).

**What it is fitted to**
- **Each photo's centre ray** should meet a part: a blade's axis less half its chord, the tower or the nacelle. A quarter of the way to the axis counts too, which is what holds the compass. Photos taken from one spot count together as one view, as a hover grid does.
- **Each range-finder reading** should land on the model's surface. The surface is sampled once and the points are turned back by the pose. A range longer than half the rotor plus 60 m is left out: it measured past the turbine, to the field or another turbine.
- The search: a grid over heading, azimuth, offset and take-off height, then Nelder–Mead from the best ten. With ranges, a last refinement against the surface from the three best, restarted where it settles.

**What photos can't tell is said in the result's notes**
- **Which blade is A.** The three look alike. It is the blade the first photo looks at unless an azimuth is given. Renaming is "Call the next blade A".
- **Which way the rotor faces,** when photos fit either way. This is always the case for hover grids from one side. Give the heading (SCADA records it), or use "Turn the rotor round".

**What is written** under `models-source/{id}/cameras/`:
- `cameras.json`: the platform's camera format, so C5 places findings with it unchanged;
- `turbine-fit.json`: per photo, the part it looks at and its miss;
- `checks/NN.jpg`: up to six photos (their medium copies) with the model drawn over them, the blades in their own colours.

### The platform (functions/src/api/turbine-models.ts)

**Routes**
- `GET /v1/assets/:id/turbine`, `PUT /v1/assets/:id/turbine {type?, sizes, tower?}`: the turbine itself, as the asset's Details give it (kept on the asset, `asset.turbine`). Saving makes its model when it has none, makes it again (with every visit, each keeping its pose) when the sizes changed, and sets its tower (flanges, door). With 3D models switched off only the facts are kept.
- `POST /v1/assets/:id/turbine-models {title?, spec, lat?, lon?}`: the asset's editors. Made by the service at once (a second), then tiled. Stands at the asset's coordinates.
- `PATCH /v1/models/:id/turbine {spec, lat?, lon?}`: made and tiled again; findings placed again.
- `POST /v1/models/:id/turbine/photos {dataSet, yaw?, azimuth?}`: queued, work kind `place-turbine-photos` (light, the service's camera workers). When placed, the model is made again in the pose found, tiled, and the data set's findings placed on it (C5).
- `GET /v1/models/:id/turbine/checks`: links to the check pictures.

**The model's record:** `kind: 'turbine'`; `turbine {given, spec, site, fit {pose, site, quality, notes, checks}}`; `cameras` as for a camera file.

**Details › Turbine** (a wind turbine's asset; 2026-11-20, the user's split: the turbine's facts in Details, each inspection's own on the model): a type (rotor diameter from its name), the hub height, more sizes from its data sheet, the tower's flanges and the way its door faces. Saving Details (its one Save) makes or remakes the model.

**Models & drawings › 3D model** (a wind turbine's asset):
- without a turbine model: a line sending to Details › Turbine;
- under the model: its sizes and this inspection's pose, "Change the pose" (the way the rotor faced, blade A, pitch), "Sizes in Details";
- the photos placed: how many look at the model, how far off, the range-finder readings, by part;
- the check pictures;
- "Place photos again", "Turn the rotor round", "Call the next blade A".

### Tried on

**Made-up flights** (dev/smoke/turbine_smoke.py, 37 checks): flights round each blade with GPS, compass and take-off errors, a range finder, and the tower's place 25 m out. A zoom-grid flight from three hovers. Heading and azimuth come back within 0.5°, the offsets within the GPS noise, and a finding lands on its blade, side and distance.

**End to end** (dev/smoke/turbine_models_smoke.py, 22 checks): 72 made-up photos drawn from a made-up V110 with DJI-style metadata. The model is made and tiled from the screen. The photos are placed: heading 229.9° of 230, blade A 16.8° of 17, GPS offset and compass found. The finding lands 0.5 m from its place on blade B. Renaming, refusals.

**Public data, local only, not published** (the DTU Nordtank drone images, Shihavuddin & Chen 2018, CC BY-NC): 161 photos of the 2017 flight, Inspire 2 / X5S, GPS without RTK. 111 look at the model, median miss 0.85°. The model drawn over the photos is within about 1 m: the GPS error from photo to photo.

**A customer's DJI H20 hi-res grids** (local only): three hovers behind the nacelle, blades feathered.
- With the heading given, blade A stands upright and the range points are 0.08 m off the model; the hover a capture-wide compass offset can't explain is a few degrees off.
- Without the heading, the photos can't tell front from back (said in the notes).

### Not yet

- Blade pre-bend and the maker's exact geometry.
- Panoblade (ground robotic camera) captures: their own pose records.
- Thermal photos of blades (they place the same way, from their twin's GPS where they have none).

## D2: findings on the blade map

**The drawing** (functions/src/blade-map.ts) is one SVG used both on the screen and in reports. For each blade, root (left) to tip:
- the leading edge (a strip);
- the pressure side and the suction side: the outline drawn with the leading edge straight and the chord hanging from it, to scale when it fits;
- the trailing edge (a strip);
- a metre scale, and the root, middle and tip thirds.

The outline comes from the turbine model's sizes: its chord along the span, ported from geometry.py (keep the two alike). With no turbine model, the reference blade is drawn to the furthest finding, rounded up.

**A finding** is a numbered dot (F-001… as the reports and the findings export number them), coloured by severity:
- placed across a side at its chord position, along at its distance from the root;
- with a band for how far its outline runs along the blade;
- round when its place came from the 3D model, a diamond when it was given.

**Where a finding is** (api/blade-map.ts), the first known of:
1. **The 3D model.** On a turbine model, the placement service also writes each finding's `where`: blade, distance from root, side, chord position and `spanM` (how far its outline runs), via `locate`.
2. **Given on the finding.** The Wind pack gained a **Blade** measurement (A/B/C), asked first with Distance from root and Blade side.
3. **A blade tag.** A tag named like "Blade C", with Distance from root given.

Findings on the tower, nacelle or hub are listed under the map. Those with no place on a blade are counted.

**Where it shows**
- `GET /v1/assets/:id/blade-map?inspection=&blades=`: the asset's and the inspection's people.
- **Tags & data map › Schematic › Blade map** (wind turbines; the Turbine maps tab was removed 2026-11-20): the chosen inspection's findings as dots on the blades, a dot opening the finding in Review, download as SVG.
- **Reports:** the **Blade map** block (all three blades or one, an optional caption saying what it was drawn from and what isn't on it). Wind's "A section per blade" recipe opens with it, and the damage register has a Blade column. On an inspection of anything but a wind turbine, the block draws nothing and says so.

**Tested by**
- dev/smoke/blade_map_smoke.py (23 checks, made-up records): each kind of place, the numbering, refusals, the screen, the report block, the recipe, the preview.
- turbine_models_smoke.py (24): a real placement gives blade B, 23.01 m (made at 23.0), pressure side, and the finding is on the map.

## D3: finding positions given along the blade

### D3a: the model's place written into the finding (functions/src/api/blade-places.ts)

When a turbine model's findings have been placed, each finding on a blade gets the Wind pack's **Blade**, **Distance from root**, **Blade side** and **Chord position** from its place, so the findings export, the report tables (the damage register, a section per blade) and Review show them like values typed in.
- **A person's value is theirs.** A value is written only where none was given or where the model wrote it before. `valuesFrom {key: 'model'}` on the finding says which. Changing a value in Review takes it over (the PATCH drops its mark).
- **Placed again** (another blade called A, the model changed): the model's values follow; a finding no longer on a blade loses them.
- The finding's rev and updatedAt are left alone (its content as marked has not changed), so it is not counted as changed since the placing. A sealed inspection is not touched.
- **Review** marks such a value "3D" (its tooltip says where it came from). The **export** has "…: from" columns.
- Tested in turbine_models_smoke.py (27 checks): blade B, 23 m, pressure side written as the model's; a side a person set kept when placed again; the blade follows "Call the next blade A".

### D3b: zoom grids (functions/src/zoom-grids.ts, api/zoom-grids.ts)

A drone's **wide shot** and the **zoom shots** taken from the same hover just after it (DJI's high-resolution grid: one wide shot, then rows × columns of zoom shots of what was boxed on it). Any wide shot followed by zoom shots taken from where it was taken counts.
- **Which images:** by what each records (exiftool's XMP `ImageSource` WideCamera / ZoomCamera), else by name (`_W` wide; `_Z`, `_SUPR` zoom). In time order, a wide shot starts a grid. Zoom shots join while each is at most 90 s after the one before and within 6 m of the wide shot. A grid needs at least two zoom shots.
- **Where a zoom shot lies on the wide shot:** the two cameras share the gimbal and the drone hovers, so a ray keeps its direction. Each corner of the zoom shot becomes a direction from its gimbal angles and its field of view (35 mm focal length × digital zoom), and the wide camera sees it there. The grid's JSON file DJI writes is not needed.
- **Checked on the customer's H20 grids (local only):** the boxes' outline is within 1–2 % of the frame of DJI's own capture region (`rsr_images_info.capture_region`), 9 × 2 and 4 × 4.
- `GET /v1/inspections/:id/zoom-grids` returns each grid: the wide shot (a signed link), each zoom shot's box, its findings and those of its zoom shots drawn on the wide shot, where on a blade it looks (said by a person, else the part the turbine model's placement found).
- **Review › On the turbine** (on a grid's wide or zoom shot): the wide shot with a numbered box per zoom shot (amber where it has findings) and the findings. A box opens its zoom shot in Review; a finding opens itself.

### D3c: where a photo looks, said by a person

For photos the automatic placement can't do (no GPS or gimbal: phones, ground cameras such as Panoblade, older drones) or got wrong.
- On a photo, or on a grid's wide shot (for the whole grid), a person says **which blade**, **which side** (if one), and clicks **two points on the blade**, giving each its **distance from the root**.
- A finding's distance from the root: its outline's middle (on the wide shot, for a zoom shot's finding) projected on the line through the two points, in proportion between their distances.
- Its findings get **Blade**, **Distance from root** and **Blade side**, marked `valuesFrom: 'photo'`. A person's own value is kept. The model's (D3a) is replaced, and the model doesn't replace a photo's.
- A finding marked or moved later on such a photo gets its place as it is saved. Clearing the photo's place takes its values off.
- `PUT /v1/images/:id/blade-place {blade, bladeSide?, marks: [{x, y, d}, {x, y, d}]} | {clear: true}`: those who may edit the inspection; refused on a sealed inspection. `GET /v1/inspections/:id/blade-photos?offset=`: the photos in no grid, 48 at a time.
- **Review › On the turbine** (on any photo of a wind turbine's inspection; on a grid's shot, for the whole grid): "Say where it looks", then two clicks on the picture, the two distances, and save. The points can be dragged. On the blade map these findings are diamonds, "where its photo looks".

### D3d: a capture nudged on its check picture

When the automatic placement is a few degrees off for one capture (a hover grid's own compass offset, as on the second customer hover).
- Each **check picture** now also has the model alone on a clear layer, over the photo's own medium copy. **Nudge** shows the photo with the model's layer: drag it (or use the arrow keys, Shift for 10 pixels) onto the turbine, then **Save the nudge**.
- The capture's gimbal reading is corrected by the angles the drag moved the model by: yaw −atan(dx/f), pitch +atan(dy/f). A capture is the photos taken in time order within 1.5 m of each other (`capture` in turbine-fit.json). The photos are then placed again **with the turbine kept where it was**: no new fit, just the photos' parts and misses worked out again (`fit.kept`). So what was aligned stays aligned, and the findings are placed again.
- Nudges are kept in `turbine.nudges [{names, dataSet, yaw, pitch}]`, add up per capture, and are used by later placings of that data set. **Undo its nudge** and **Undo the nudges** take them off.
- `POST /v1/models/:id/turbine/nudge {photo, dx, dy} | {photo, clear} | {clearAll}` (dx, dy: fractions of the picture), for the asset's editors.

**Tested by**
- dev/smoke/blade_photos_smoke.py (made-up records and pictures): the grid found and each box against the same sums done in the test; a zoom shot's finding on the wide shot; the grid and a phone photo placed (API and screen); a person's value kept, the model's replaced; moved; cleared; refusals.
- turbine_models_smoke.py: the nudge from the screen (arrow keys), the turbine kept, the check picture first and marked nudged, undone.
- Fixed 2026-11-18: the service's `/turbine-photos` route dropped `nudges`, `keep` and `show` before queueing the job, so a nudge placed the photos again unchanged. They are passed through now.

## Visits: each inspection's photos on the turbine (T1, 2026-11-18)

The rotor stands differently on each visit, and the nacelle may have turned, so each inspection's photos go on a posed copy of the turbine of its own.

- **A visit** is a model record of its own: `kind 'turbine'`, `visitOf` (the turbine model), `visitProject` (its inspection). It has its own mesh, tiles, cameras, fit, findings and the parts seen in its photos. The turbine model itself holds the first inspection's photos.
- **Placing another inspection's photos**, through the turbine model or any visit, makes that inspection's visit or reuses it (`visitFor` in turbine-models.ts). The response carries the `modelId` the photos went on.
- **Sizes and tower:** the turbine's sizes and the tower (flanges, door) belong to the turbine. Changing them changes the turbine model and every visit, each made again in its own pose. Only sizes that differ count, since the form sends them all.
- **Pose:** yaw, azimuth and pitch belong to each visit. "Call the next blade A" changes only the visit shown.
- **Who uses visits:** the blade, tower and nacelle maps, zoom grids, measurements and AI regions each take the record whose photos are that inspection's. With no visit for an inspection, they fall back to the turbine model rather than another inspection's visit.
- **Deleting** the turbine model deletes its visits.
- **Screens:** Models & drawings lists the turbine once. Its panel has an **Inspection** picker when there is more than one visit, and **Place another inspection's photos**. Compare, when it shows one inspection's models, includes that inspection's visit.

## Photos without GPS, through a photogrammetry model (T2, 2026-11-18)

Photos that carry no GPS (DTU's 2018 Nordtank flight) can't be placed from the drone's records. Build a 3D model from them (photogrammetry; the no-GPS matching is in PHOTOGRAMMETRY.md), then place them through it.

- `POST /v1/models/:id/turbine/align {from, yaw?, azimuth?}` queues the usual placing (`place-turbine-photos`) on that inspection's visit, with `cameras.align {modelId, cameras, mesh}`. The panel offers it as "Through the photogrammetry model …" when the inspection has one.
- The service (services/photogrammetry/turbine/align.py) brings the model's frame into the turbine's:
  - **Up:** the ground, the plane most of the mesh's points lie on (RANSAC, then least squares).
  - **Tower foot:** below the point nearest all the photos' centre rays, on the ground.
  - **Scale:** starts from the hub height over the ground. The scale is then fitted with the turbine's pose, the foot held near the ground (`up` weighed at 1 m).
  - **Photos:** each camera becomes a drone record (position, yaw, pitch, roll), and `fit.py` fits the pose as for GPS photos. Lenses stay the photogrammetry's own, distortion included. Nudges work as for GPS photos.
- **North isn't known** without GPS (a georeferenced photogrammetry model keeps its map grid's north: its x axis is laid on the ground as east), so the rotor's heading is given in the photos' own frame (said in the notes). `fit.site.scale` and `fit.from` record the scale and the model used.
- **The turbine drawn over the photogrammetry model** (`GET /v1/models/:id/turbine-overlay`): the fit keeps the photogrammetry
  model's frame to the turbine's (`frame.fromModel` in turbine-fit.json, a 4 x 4 similarity); inverted, it brings the visit's
  posed mesh into that model's frame, then into the viewer's (an obj2tiles model shows as (x, -z, y), as its findings do). The
  viewer draws it see-through with its outline on top (`setGhost`); Models & drawings has *Show/Hide the turbine model*, or
  *Fit the turbine model to this* on a photogrammetry model of the asset nothing was fitted to yet. On DTU's 2018 Nordtank
  model (local only) it sits on the built tower, nacelle and blades. The overlay sits in the tiles' group, which passes
  its turn and centring to its own tiles only when they change (3d-tiles-renderer `TilesGroup`), so the viewer takes the
  overlay's placement from the group before every frame (`placeGhost`): one that arrives after the tiles (cached tiles,
  coming back to the page) would otherwise stay unturned, lying 90° off.
- **Levelled from the fit:** a photogrammetry model without GPS stands any which way in its own frame. When a turbine is
  fitted through its cameras, the fit's up (the turbine's z axis in the model's frame: `frame.fromModel`'s third row) is
  kept on that model as `level {up (in its tiles' frame), from, at}` (`levelFromFit`), and the viewer turns the model so
  that way is up (`level` attribute; the Up control hidden). Test: `dev/smoke/model_level_smoke.py`.
- **Turbine models stand with up −y** (`TURBINE_UP_AXIS` = `MESH_Z_UP_AXIS`, as photogrammetry builds): the mesh is made with z up and Obj2Tiles takes an OBJ's y as
  up, so the tiles hold the turbine's up along −y.
- **DTU 2018** (398 photos, 397 placed by photogrammetry): 309 photos on the turbine, 0.55° median miss (the 2017 GPS flight gets 114 of 161, 0.76°). The fit lifted the foot 4.4 m above the ground found, at a scale 14 % under the hub-height guess, so the ground or the hub guess is a little off. The check pictures sit well on the blades, hub and nacelle; the tower is slightly off.
- turbine_models_smoke.py: a made-up revisit with no GPS, its photogrammetry model made from the first flight's cameras moved into a frame of their own (scaled 0.025, tilted 20°, turned 70°), plus a ground mesh. Placed from the screen: a visit of its own, blade A and the scale found again. Each inspection's map on its own visit, sizes changed on both with poses kept, deleted with the turbine model.
- turbine_smoke.py (37): the fit unchanged by the refactor.

## D4: the tower

**Where a finding is on the tower:** its height above the tower's foot (the bottom flange), and the compass bearing the spot faces from the tower's middle (0 north, 90 east).
- **From the 3D model:** `locate` gives a point on the tower its `heightM` and `bearing`; the placement adds `spanM` (how far its outline runs up the tower). D3a's writer puts them into the Wind pack's new measurements **Height on tower** and **Faces** (`valuesFrom: 'model'`).
- **Given** on the finding (Review: a finding on a tag named like "Tower section 2" is asked for them first).
- **By hand for a photo** (Review › On the turbine): pick **Tower** instead of a blade, give the bearing the side shown faces, and two points with their heights (`{part: 'tower', facing, marks}`; `valuesFrom: 'photo'`).

**The tower map** (functions/src/tower-map.ts; one SVG for the screen and reports):
- the tower unrolled: height up the side, the bearing across (N at both edges); sections shaded between the flanges, numbered S1… from the foot; the door;
- a numbered dot per finding (as the reports number them), round from the model, a diamond when given or from its photo; a band for how far it runs;
- findings with a height but no bearing in a "faces?" column at the right;
- the tower's side view to the same height scale: its taper (base and top diameters), the flanges, the nacelle.

The tower's height is the hub height less half the nacelle (as the model draws it). With no turbine model it is drawn to the highest finding.

**Its flanges and door** are not in the turbine's basic sizes. They are set on the map (**Flanges and door**, editors) and kept on the model: `PATCH /v1/models/:id/turbine/tower {flanges: [m], doorBearing}` → `turbine.tower`.

**Where it shows**
- `GET /v1/assets/:id/tower-map?inspection=`: the map and its findings (the asset's and the inspection's people).
- **Tags & data map › Schematic › Tower map**: the map with the chosen inspection's findings, a dot opening the finding in Review, download as SVG. The flanges and door are set in **Details › Turbine**.
- **Reports:** the **Tower map** block (caption optional), after the blade map in Wind's "A section per blade" recipe. On anything but a wind turbine it draws nothing and says so.
- The blade map lists tower findings as not on the blades, given ones included.

**Tested by** dev/smoke/tower_map_smoke.py (27 checks, made-up records): each kind of place, the flanges and door (set, drawn, refused), a photo of the tower placed by hand, the measurements asked on a tower tag, the report block and recipe, the screen. turbine_smoke.py: a point on the tower's east and south-west sides, a mark's run up the tower.

## D5: the nacelle

**Where a finding is on the nacelle:** the Wind pack's **Where on the nacelle**, which offers:
- the outside: the spinner, the nacelle's front, rear, left and right sides, roof and underside, and on the roof the met station, aviation light, roof hatch and lightning protection;
- the inside: main bearing, main shaft, gearbox, coupling, brake, generator, yaw and pitch systems, hydraulics, cooling, transformer, converter, control cabinet and service crane.

Left and right are as seen from behind the nacelle, looking towards the hub. A finding on a tag naming a nacelle part (nacelle, hub, gearbox, generator, main bearing, yaw…) is asked for it first.

**From the 3D model:** `locate` gives a point on the nacelle the face it is nearest (`nacelle_place`: zone, alongM from the front, acrossM from the middle (left positive), upM from the middle), and a point on the hub the spinner with its nearest blade root. D3a's writer puts the zone into Where on the nacelle. A part a person gives beats the model's.

**The nacelle map** (functions/src/nacelle-map.ts):
- the nacelle unfolded like a box's net, to the model's sizes: the right side above the roof, the front (with the spinner, its blade roots A/B/C) at its left, the rear and underside at its right, the left side below. The roof is seen from above with the front at the left, so its left side is at the bottom. The roof's fittings are marked where they usually are.
- the inside below: the drivetrain from the hub back, what sits on the floor and walls, and the pitch system in the hub.
- a model-placed finding is a round dot at its spot on its face; a given one is a diamond in its part.

**Where it shows:** `GET /v1/assets/:id/nacelle-map?inspection=`; **Tags & data map › Schematic › Nacelle map** (dots opening Review, SVG download); the report block **Nacelle map** (in Wind's "A section per blade" recipe after the tower). The blade map lists nacelle findings as not on the blades.

**Tested by** dev/smoke/nacelle_map_smoke.py (19 checks, made-up records) and turbine_smoke.py (a roof, side, rear point, the spinner by blade B).

## Where the screens are (2026-11-17)

The user's choice after D5 (the maps themselves moved to the Tags & data map on 2026-11-20): The photo views moved into **Review**: on a wind turbine's inspection, Review's bar has **On the turbine**. On a zoom shot or a wide shot it shows that grid (a box opens its zoom shot in Review). On any other photo it shows that photo, with "Say where it looks" for placing it on a blade or the tower by hand. The tab keeps `?view=blades` in its link.

## D6: an offshore jacket

**Its structure** (functions/src/jacket.ts), kept on the asset (`jacket`) and set once in **Details › Jacket** (jacket assets and turbines on a jacket foundation; the asset's editors; `PUT /v1/assets/:id/jacket`):
- 3 or 4 legs; the framing levels (name, elevation to LAT or MSL, top first); the seabed; the leg spacing at the top level and at the seabed (the batter); the bracing (X, K or a single diagonal).
- Refused when it doesn't hold together: fewer than 2 levels, two at one elevation, the seabed above the lowest level, no spacing.

**Its members, named** as the map labels them:
- four legs: legs **A1, A2, B1, B2** and faces **Row A** (A1–A2), **Row B**, **Row 1** (A1–B1) and **Row 2**;
- three legs: legs **A, B, C** and faces **Face A-B**, **Face B-C**, **Face C-A**;
- on each face: horizontals **H1 Row A** (at level 1…), diagonals **D1a / D1b Row A** (bay 1, between levels 1 and 2; **D1** when single), nodes **Node A1 L2** (a leg at a level) and **Node X1 Row A** (an X's crossing; **Node K1** for K bracing).

`GET /v1/assets/:id/jacket` gives the structure and its member names.

**Where a finding is:** the Offshore pack's new **Member or node** (text, the map's names; case and spaces don't matter, "B1 L3" finds Node B1 L3) and **Face**, with the existing Water depth or elevation:
- on its member at its elevation (the member's middle when none is given); a leg is drawn on the face given, else its first;
- else its face at its elevation;
- else its elevation alone (the "face?" column);
- else counted as without a place.

On a jacket asset, structural classes ask for Member or node first. Asks gained `classes`: a rule for some kinds of asset only, so a pipeline is not asked for a member.

**The jacket map** (functions/src/jacket-map.ts): the faces in elevation side by side to one scale. It shows:
- the levels named with their elevations;
- the legs battered, the horizontals, the diagonals and the nodes;
- the datum's sea level and the seabed;
- numbered dots, coloured by severity.

**Tags & data map › Schematic › Jacket map** (the Jacket map tab was removed 2026-11-20): all faces with the chosen inspection's findings, a dot opening the finding in Review, download as SVG; one face alone is a report block option. The report block **Jacket map** (all faces or one) is in the Offshore anomaly register, which also gained a Member column. On an inspection whose jacket isn't described, the block draws nothing and says so.

**Tested by** dev/smoke/jacket_map_smoke.py (29 checks, made-up records): the structure and its refusals, members (4-leg X, 3-leg K), each kind of place against the batter worked out in the test, the asks, the report block and recipe, the screen.

## D7: an offshore turbine's subsea parts

**Offshore only (the user's rule):** a wind turbine's **Foundation** is set on its details: onshore, monopile, jacket, gravity base, suction bucket or tripod. A floating wind turbine is floating by its class. Anything but onshore is offshore (`functions/src/subsea.ts` isOffshoreTurbine). A foundation not given is not offshore.
- Only offshore turbines get the Subsea map (or the Jacket map, for a jacket foundation) on the Tags & data map, the subsea API and the block; their Details get a Substructure (or Jacket) section.
- A foundation not on the list is refused. The asset's own change can no longer set `jacket` or `substructure`; their routes check them.

**The substructure** (monopile, gravity base, suction bucket, tripod), kept on the asset (`substructure`) and described in **Details › Substructure** (`PUT /v1/assets/:id/substructure`, the asset's editors):
- the interface (the transition piece's top) and the TP's bottom, the seabed and the pile's diameter, all to LAT or MSL;
- the boat landing's bearing, the J-tubes (name@bearing) and the anode levels.

A jacket foundation is described as a jacket (D6) and drawn with the jacket map. Floating turbines' moorings are not mapped yet; describing one is refused, saying so.

**Where a finding is:** its existing **Water depth or elevation** and **Clock position**, with 12 o'clock north and 3 east. Findings tagged on the transition piece, monopile, J-tube and so on are asked for them first. Without a clock position, a finding is drawn in a "clock?" column. Without an elevation, it is not on this map (tower and blade findings stay on their maps).

**The subsea map** (functions/src/subsea-map.ts) is the substructure unrolled like the tower map: elevation up the side, bearing across. It shows:
- the transition piece and its joint to the pile;
- the datum's waterline, the seabed and the scour protection;
- the boat landing, the J-tubes and the anodes;
- a side view to the same scale.

It appears on the **Tags & data map › Schematic › Subsea map** and as the report block **Subsea map**. The new Wind recipe **Support structure and subsea** has the map and a table of findings with an elevation, top down.

**Tested by** dev/smoke/subsea_map_smoke.py (32 checks, made-up records): offshore by foundation (monopile, jacket, floating, onshore, not given), the refusals, positions from elevation and clock, the report block, the recipe and table, the Foundation field, the views by foundation, the map, and the substructure changed from the screen.

## Schematics in the Tags & data map (2026-11-17)

The turbine maps belong in Tags & data map too: the schematics are ready-made drawings whose parts are the tags a turbine usually has, so they are now a surface there, beside 2D drawing and 3D model.
- **Which:** a wind turbine gets its blade, tower and nacelle maps. An offshore one also gets its subsea map (monopile-type) or its jacket map (jacket foundation). A jacket asset gets its jacket map (`functions/src/api/schematics.ts`, `GET /v1/assets/:id/schematics?inspection=`).
- **Tags tied by name, no placing:** each drawing's shapes carry `data-region` (blade:A, tower:section:2, tower:door, nacelle:Gearbox, jacket:D2a Row A, subsea:tp…). A tag is tied to the regions its name names: "Blade A"; "Tower section 2"; "Gearbox"; "Hub and pitch system" (spinner and pitch); "Drivetrain (main bearing, gearbox)" (the drivetrain's parts); "Transition piece"; "J-tubes and cable entry" (every J-tube); a jacket member ("D2a Row A", "node b1 l3"). A name that names a whole ("Tower", "Nacelle cover", "Legs", "Braces") is tied to all its parts when it names no single one.
- **On the screen** (Tags & data map › Schematic): each region is filled in its tags' worst condition in the chosen inspection. A region picks its most particular tag; a tag picked in the list has its regions outlined. The inspection's findings are drawn on it, a dot opens Review, and "Download (SVG)" saves the map as shown. A line says how many tags are on the map shown and on any schematic; tags whose names name no part are counted (and named in its tooltip).
- **New tag on a schematic:** click a part and the new tag's form opens named after it ("Blade C", "Tower section 3", "Gearbox", "D2a Row A", "Transition piece"), so it is tied to that part once saved. A part that has a tag already selects that tag. "Type a name instead" opens the empty form.
- 2026-11-20 the user removed the Turbine maps and Jacket map tabs: the data map is the one place for the maps; what they are drawn from (sizes, tower, substructure, jacket) is set in Details (`frontend/src/app/workspace/asset-structure.component.ts`); old links (`?view=blades|jacket`) open the data map.
- **Tested by** dev/smoke/schematic_smoke.py (19 checks, made-up records).
