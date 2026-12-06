---
id: wind-turbine-maps
title: Wind turbine maps (blades, tower, nacelle, subsea, jacket)
summary: A turbine's model from its sizes, each inspection's photos placed on it, and its findings on the blade, tower, nacelle, subsea and jacket maps.
area: assets
industries: wind, offshore
keywords: wind turbine, blade map, tower map, nacelle map, subsea map, jacket map, schematic, blade A, distance from root, leading edge, trailing edge, pressure side, suction side, flanges, door, foundation, monopile, transition piece, J-tube, jacket member, node, turbine model, pose, zoom grid, drone photos
order: 110
---
## What it is for
A wind turbine's findings are best read on drawings of the turbine itself: each blade unrolled from root to tip, the tower unrolled by height and bearing, the nacelle unfolded like a box, and offshore the substructure or jacket. deepdive draws these maps from the turbine's sizes and puts each finding where it is, numbered as in the reports.

## Step 1: describe the turbine
{{Asset}} › **Details**:
- **Foundation** (under **Specification**): **Onshore**, or offshore: **Monopile**, **Jacket**, **Gravity base**, **Suction bucket**, **Tripod**. Not given means not offshore.
- **Turbine:** its **Type**, or its **Rotor** and **Hub height**; **More sizes** from its data sheet; **Tower flanges at** and **Door faces**.
- **Substructure** (offshore, not a jacket): its datum, interface, transition piece bottom, seabed, pile diameter, boat landing, J-tubes and anodes.
- **Jacket** (a jacket foundation): legs, bracing, datum, seabed, leg spacing and framing levels.
- **Latitude** and **Longitude**, so drone photos can be placed.

**Save** draws the maps and makes the turbine's 3D model (where 3D models are on for turbines). See [An asset's details](help:asset-details).

## Step 2: place each inspection's photos
In **Models & drawings** › **3D model**, the turbine panel places an inspection's drone photos on the turbine from what the drone recorded (GPS, height, gimbal, lens, the range finder where there is one). The rotor stands differently on each visit, so each inspection gets the turbine in its own pose.
- {needs: edit} **Place another inspection's photos** › the inspection › **From the drone's records (GPS, gimbal)**, optionally the way the **Rotor faces** and **Blade A**'s angle › **Place them**.
- {needs: edit} Photos can't tell which blade is A, nor always which way the rotor faces: **Call the next blade A** and **Turn the rotor round** fix that; **Change the pose** sets it yourself.
- Photos without GPS can be placed through a photogrammetry model of the turbine: see [Building a 3D model from photos](help:photogrammetry).

Findings marked on those photos are then placed on the turbine, and their place (blade, distance from root, side, chord position; or height and bearing on the tower; or the face of the nacelle) is written into the finding.

## Step 3: read the maps
{{Asset}} › **Tags & data map** › **Schematic**:
- **Blade map:** blades A, B and C, root to tip: leading edge, pressure side, suction side and trailing edge, a metre scale and the root, middle and tip thirds.
- **Tower map:** the tower unrolled (height up, bearing across, N at both edges), its sections between flanges, the door, and a side view.
- **Nacelle map:** the outside unfolded (spinner, front, sides, roof with its fittings, rear, underside) and the inside (drivetrain, generator, yaw and pitch systems, cabinets …).
- **Subsea map** (offshore, not a jacket): the substructure unrolled by elevation and clock position, with the waterline, seabed, boat landing, J-tubes and anodes.
- **Jacket map** (a jacket foundation, or a jacket {{asset}}): the faces side by side with their levels, legs, braces and nodes named.

Pick the inspection with **Condition in**. Each finding is a numbered dot in its severity colour: **round** when its place came from the 3D model, a **diamond** when it was given; a band shows how far it runs. A dot opens the finding in Review. Parts are filled in the condition of the tags tied to them. **Download (SVG)** saves the map as shown. The same maps are report blocks (**Blade map**, **Tower map**, **Nacelle map**, **Subsea map**, **Jacket map**).

## When a finding has no model place
A finding can be given its place by hand, in Review, with the Wind pack's measurements: **Blade** (A/B/C), **Distance from root** and **Blade side**; **Height on tower** and **Faces**; **Where on the nacelle**; offshore **Water depth or elevation** and **Clock position**; on a jacket **Member or node** and **Face**. A finding at a tag named like "Blade C" or "Tower section 2" is asked these first. Findings with only part of a place sit in a side column ("faces?", "clock?"); those with none are counted under the map.

In Review, **On the turbine** shows where a photo looks: a zoom grid on the blade, or **Say where it looks** to place a photo on a blade or the tower by hand.

## The first time
**Schematic** says the turbine has no schematic yet until its sizes are saved under **Details › Turbine** (a jacket: until its structure is described under **Details › Jacket**). **Models & drawings** › **3D model** points there too.

## For your industry
:::industry offshore
A jacket {{asset}} (a platform's or a substation's) gets the **Jacket map** too. Its member names follow the map: four legs **A1, A2, B1, B2** with faces **Row A**, **Row B**, **Row 1**, **Row 2**; three legs **A, B, C** with faces **Face A-B**, **Face B-C**, **Face C-A**; horizontals **H1 Row A**, diagonals **D1a / D1b Row A**, nodes **Node A1 L2**. Name tags and findings that way to have them drawn.
:::

## Good to know
- The blades are drawn from a reference blade scaled to the turbine's sizes: good for where a finding is along a blade, not for measuring the blade.
- Changing the turbine's sizes makes its model again for every visit, each keeping its pose.
- Floating turbines' moorings aren't mapped yet.

## Related
- [Tags & data map](help:asset-tags)
- [Models & drawings](help:asset-models)
- [An asset's details](help:asset-details)
- [Tags: an asset's parts](help:tags)
- [Review](help:review)
