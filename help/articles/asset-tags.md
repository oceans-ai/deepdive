---
id: asset-tags
title: Tags & data map
summary: An {{asset}}'s tags as a tree, placed on its drawing, model, plant layout or schematic, each coloured by its condition (CMLs by their UT), with its findings, UT thickness, images, sensors and place.
area: assets
screens:
  - /dashboard/assets/:assetId/tags
industries: all
keywords: tags, data map, tag tree, components, points, place a tag, point, area, label, drawing, 3D model, schematic, condition by tag, findings at a tag, images at a tag, merge tags, delete tag, baseline drawing, findings not at a tag
order: 90
---
## What this screen is for
**Tags & data map** is where an {{asset}}'s parts are kept and shown: the tags in a tree on the left, and the data map on the right, where each tag is drawn on the {{asset}}'s drawing, model, plant layout or schematic in the worst condition of its findings. Pick a tag to see everything recorded at it. What tags are, and where they come from, is in [Tags: an asset's parts](help:tags).

## What you can see here
- **The tag tree:** each tag with a dot in its condition, an icon (a component, which can hold other tags, or a point), its code, a link icon with how many findings are linked to it, and chips for where it is placed: **2D**, **3D**, **On layout**, **From layout**. Fold and open a branch with its arrow; a folded branch shows how many tags are inside. With more than 30 tags, find one by name. **All**, **Not on 2D** and **Not on 3D** show the tags not placed yet on each.
- **The data map:** choose **2D drawing**, **3D model** or **Schematic** (where the {{asset}} has one), and the drawing when there are several. **Condition in** picks the inspection whose findings colour the map; the legend says what each colour means. A CML with UT readings is coloured by its UT instead: green fine, amber when a measurement is due or it has under two years of life left, red at or below tmin (a second legend row says so).
- **A tag's card** (pick a tag): its kind, what it is part of, its code and description; **Placed on**; **Data**; **Place**; its sensors; **UT thickness at this tag**: each CML at it or under it, with its readings over every visit, tmin, the rate, the remaining life and a small chart (**Thickness** opens them all); **Findings at this tag**, inspection by inspection (each opens in Review; findings at tags inside it say where); and **Images and videos at this tag**, grouped by inspection and data set, so two data sets at the same tag each show under their own name.
- **Findings not at a tag:** findings linked to no tag yet, each with its inspection.

## What you can do here
- {needs: edit} **Add a tag:** **New tag**, then click where it is on the drawing or model (or, with nothing to place it on, fill in the form). **Name**, **Kind** (a component, which can contain other tags, or **Point**), **Part of** (or **Nothing (top level)**), **Code (optional)**, **Description (optional)** and a **Thermal limit (optional, overrides the profile's)** (**Hotter than °C** or **Above median K**) › **Save**.
- {needs: edit} **Place a tag on the drawing or model:** **Place a tag:** **Point** (click where it is) or **Area** (drag a rectangle on a drawing; on a model, click its corners, then double-click). For a spot, choose **New tag** or **Existing tag**.
- {needs: edit} **Move or take a tag off:** on its card, **Move on this drawing** (or model), **Remove from this drawing**; on a model, **Show on the model**.
- {needs: edit} **Add the profile's components:** when the profile lists components the {{asset}} doesn't have as tags yet, a line says how many; **Add them as tags**.
- {needs: edit} **Link a finding to a tag:** under **Findings not at a tag**, **Choose tag** beside it. On a tag's card, the unlink icon takes a finding off it.
- {needs: edit} **Edit, merge or delete a tag:** the icons on its card. **Merge** moves a tag's placements, findings, images and the tags under it into another tag (the same thing made twice, e.g. by hand and from the plant layout). A tag can't be deleted while findings are linked to it.
- {needs: edit} **Give a tag its own place:** **Place** › **Set on the map**, **Move**, **Clear**; or many at once with **From a file** or **From the plant layout**. **Its conditions** opens its weather on the Overview. See [Tags with their own place](help:tag-places).
- {needs: edit} **Choose the baseline drawing:** **Make baseline** beside the drawing shown, when there are several.

## The first time
The tree says **No tags yet. Use New tag, then click the drawing where it is.** If the {{asset}}'s profile lists components, **Add them as tags** makes them in one go: a good start. To place tags, the {{asset}} needs a drawing or a 3D model first (**Models & drawings**); a turbine or jacket gets its schematic as soon as its sizes or structure are given under **Details**.

## For your industry
:::industry wind
**Schematic** shows the turbine's **Blade map**, **Tower map** and **Nacelle map** (and, offshore, its **Subsea map** or **Jacket map**). Tags are tied to the parts their names name ("Blade A", "Tower section 2", "Gearbox", "Transition piece"): no placing needed. With **Schematic** shown, **New tag** asks you to click a part, and names the tag after it (**Type a name instead** opens the empty form). Each part is filled in its tags' worst condition; the inspection's findings are dots that open Review; **Download (SVG)** saves the map. See [Wind turbine maps](help:wind-turbine-maps).
:::
:::industry offshore
A jacket's **Schematic** is its **Jacket map**; tags named after its members ("D2a Row A", "Node B1 L3", "Leg A1") are tied to them. Describe the jacket under **Details › Jacket** first.
:::
:::industry solar
On a block the 2D drawing is its plant layout. Its stations, trackers, tables, junction boxes and strings are tags made from the layout (**From layout**; their names come from the layout and the customer's naming). A module gets a tag of its own when something is recorded on it; until then it shows greyed in the tree and opens on the plant map. Tags you place by hand on the layout show **On layout**. See [Solar plant layouts](help:solar-plant-layout).
:::
:::industry process
A unit's equipment and an item's CMLs are its tags: CMLs come from UT readings (see [Thickness](help:thickness)). Give a CML its code as written on the inspection plan.
:::

## Good to know
- A tag's condition is the worst of its own findings and those at tags inside it, in the inspection chosen under **Condition in**.
- A label with the same name on the drawing and on the model is one tag.
- Images and videos are linked to tags from their own **Tags and links** panel in Review.
- A link to a tag (`…/tags?tag=…`, as the Overview's UT line uses) opens its card directly.

## Related
- [Tags: an asset's parts](help:tags)
- [Models & drawings](help:asset-models)
- [Tags with their own place](help:tag-places)
- [Sensors on an asset or a tag](help:asset-sensors)
