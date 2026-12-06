---
id: tags
title: Tags: an asset's parts
summary: What tags are (an {{asset}}'s components and points, in a tree), and where they come from: by hand, from the profile, drawings and models, plant layouts, schematics, readings and registers.
area: assets
industries: all
keywords: tag, tags, component, part, point, location, tag tree, hierarchy, functional location, equipment, label, from profile, from drawing, from model, from layout, CML, TML, merge, asset tag
order: 85
---
## What tags are
A tag is a named part of an {{asset}}, or a named place on it: a blade, a gearbox, a tower section, a nozzle, a CML, a string of solar modules. Tags form a tree: a **component** can hold other tags (a nacelle holds its gearbox and generator), a **point** is a single spot.

Findings, images, videos, measurements, sensors and lifecycle events are recorded **at** tags. That is how deepdive knows where a defect is, colours the data map, keeps a part's history across inspections, and trends its measurements on the Timeline.

## Where tags come from
- **By hand:** **Tags & data map** › **New tag**, with its name, kind, what it is part of, a code and a description.
- **From the profile:** the {{asset}}'s profile lists its usual components; **Add them as tags** makes those the {{asset}} doesn't have yet.
- **From a drawing or a 3D model:** a label placed on a drawing or a model is a tag. The same name on the drawing and on the model is the same tag, so an {{asset}} can have both.
- **From a schematic:** a turbine's or jacket's schematic needs no placing: a tag whose name names a part ("Blade C", "Tower section 3", "Gearbox", "D2a Row A") is tied to that part.
- **From a plant layout:** a solar block's stations, trackers, tables, junction boxes and strings come from its layout and the customer's naming; a module's own tag is made when a finding lands on it.
- **From readings:** CMLs and components named in imported UT readings are added as tags.
- **From your asset register:** an integration can keep tags in step with your maintenance system's functional locations and equipment, with their references (through the API, using a service account).

## Keeping them tidy
- **Merge** two tags that are the same thing made twice: everything at one moves to the other.
- **Rename** a tag from its card: its findings, images and history stay with it.
- A tag can't be deleted while findings are linked to it; unlink or move them first.

## Tags with their own place
A tag can have its own place on the earth, so a far-apart part (a block of a solar park, a section of a pipeline, a turbine of a farm kept as one {{asset}}) gets its own weather and alerts. See [Tags with their own place](help:tag-places).

## For your industry
:::industry wind
Name tags the way the schematics read them ("Blade A", "Blade B", "Blade C", "Tower section 1", "Gearbox", "Main bearing", "Transition piece", "J-tubes and cable entry"), so they land on the right part of the blade, tower, nacelle and subsea maps. A name that names a whole ("Tower", "Nacelle cover") covers all its parts. A finding at a tag named like a blade or tower section is asked where along it.
:::
:::industry solar
Most of a block's tags come from its plant layout: you rarely make them by hand. Add your own for things the layout doesn't hold (an inverter, a fence line), placed on the layout by hand.
:::
:::industry process
Tags are a unit's equipment, an item's parts (a nozzle, a shell course) and its CMLs. Give each its code as your inspection plan or maintenance system writes it; a CML's nominal thickness and tmin are kept on it.
:::
:::industry offshore
A jacket's tags are its legs, members and nodes, named as the jacket map names them ("Leg A1", "D2a Row A", "Node B1 L3"), so they are tied to the map.
:::

## Good to know
- The **deepdive asset tag** on an {{asset}}'s Details is something else: the {{asset}}'s own identifier.
- Choosing a tag is done with the same tree picker everywhere (Review, the Timeline's filter, events, sensors).

## Related
- [Tags & data map](help:asset-tags)
- [Models & drawings](help:asset-models)
- [Tags with their own place](help:tag-places)
- [Wind turbine maps](help:wind-turbine-maps)
- [Solar plant layouts](help:solar-plant-layout)
