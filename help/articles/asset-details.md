---
id: asset-details
title: An asset's details
summary: What an {{asset}} is, its specification, where it is, how often it is inspected, its sensors and operating data, and deleting it.
area: assets
screens:
  - /dashboard/assets/:assetId/details
industries: all
keywords: details, asset form, edit asset, name, type, asset code, commissioned, profile, specification, subclass, foundation, design and service, location, coordinates, interval, contact, picture, delete asset, turbine sizes, substructure, jacket structure
order: 80
---
## What this screen is for
The **Details** tab holds what the {{asset}} is and where it is, the facts its maps and 3D model are drawn from, how often it should be inspected, and its own sensors and operating data. Everyone who can see the {{asset}} can read it; its editors change it.

## What you can do here
- {needs: edit} **Change what it is:** **Name**, **Type**, **Asset code**, **Asset number**, **Commissioned**. **Industry** follows its type.
- **See its profile:** **Profile** names the profile it takes and its version; its defect classes, severity scale and components apply to this {{asset}}. **No profile for this type yet** means its inspections start without defect classes ({needs: settings} **Add one**).
- {needs: edit} **Give its specification:** **Subclass** (pick or type; it decides which of its profile's standards its inspections are offered), **Client's class**, and for some kinds **Design and service** fields.
- {needs: edit} **Move it:** **{{Client}}** and **{{Site}}**, or **None**. **New {{client}}** makes one first.
- {needs: edit} **Place it:** **Location**, **Country**, **Latitude** and **Longitude**, or **Pick on map**. Its place gives it its weather and puts it on Home's map.
- {needs: edit} **Say how often it is inspected** (when its profile has no inspection schedule): **Every (months)**. See [The inspection schedule of an asset](help:inspection-schedule).
- {needs: edit} **Give a contact and a picture:** **Contact** and **Picture** (**Add a picture**, **Change picture**).
- {needs: edit} **Save** keeps the changes (with its turbine, substructure or jacket, when it has one); **Undo changes** puts the form back as it was.
- {needs: edit} **Set up its sensors:** **Sensors**, its own sensors on it or on its tags. See [Sensors on an asset or a tag](help:asset-sensors).
- {needs: edit} **Bring in its operating states and alarms:** **Operating states and alarms**, from your SCADA or an Edge gateway. See [Operating states and alarm logs](help:operations-channels).
- {needs: edit} **Delete it:** **Delete this {{asset}}**, at the bottom: only while nothing has been added to it (its empty inspections go with it), by its creator or an owner or admin. Otherwise the button is greyed and the list says what still holds data, each with **Open it**.

## The first time
A new {{asset}} has only what you gave when you added it. Fill in what you know; nothing else is required.

## For your industry
:::industry wind
- **Foundation** (under **Specification**): **Onshore**, or **Monopile**, **Jacket**, **Gravity base**, **Suction bucket** or **Tripod** (offshore). Anything but onshore adds the offshore parts below.
- **Turbine:** pick its **Type** (the rotor diameter comes from its name) or give its **Rotor** and **Hub height**; **More sizes** for **Blade length**, **Widest chord**, **Blade root**, **Tower foot** and **Tower top** from its data sheet; **Tower flanges at** (heights above the foot) and **Door faces** (a bearing). **Save** makes its 3D model from these (or makes it again when the sizes change), and draws its blade, tower and nacelle maps.
- **Substructure** (offshore, not a jacket): **Datum**, **Interface**, **Transition piece bottom**, **Seabed**, **Pile Ø**, **Boat landing faces**, **J-tubes** (name@bearing, e.g. J1@60) and **Anodes at**. It draws the subsea map.
- **Jacket** (a jacket foundation): see the offshore steps.
- Give its **Latitude** and **Longitude**: drone photos are placed on its model from them.

See [Wind turbine maps](help:wind-turbine-maps).
:::
:::industry offshore
**Jacket** (a jacket {{asset}}, or a turbine on a jacket foundation): **Legs** (3 or 4), **Bracing** (X, K or single diagonal), **Datum**, **Seabed**, **Leg spacing** at the top and at the seabed, and its framing levels (name and elevation, top first; **Add a level**). It names the faces and members the jacket map shows (Row A, Row 1, D2a …). Pipelines and risers have **Design and service** fields (design code, material, service, diameter …).
:::
:::industry process
**Design and service** holds its design code, material, service, design conditions, wall thickness and corrosion allowance, insulation and year built. Its CMLs are its tags (see [Thickness](help:thickness)).
:::
:::industry solar
A block has no extra sections here; its plant layout is under **Models & drawings**. See [Solar plant layouts](help:solar-plant-layout).
:::

## Good to know
- Changing the **Type** changes its profile, its tools and its schedule.
- A turbine's sizes belong to the turbine: changing them makes its model again for every inspection's visit, each keeping its own pose.

## Related
- [Adding an asset](help:asset-new)
- [The inspection schedule of an asset](help:inspection-schedule)
- [Wind turbine maps](help:wind-turbine-maps)
