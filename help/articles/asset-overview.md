---
id: asset-overview
title: An asset's Overview
summary: How an {{asset}} is now: its condition, latest findings, last and next inspection, schedule, conditions, sensors, worst findings, data map and latest inspections.
area: assets
screens:
  - /dashboard/assets/:assetId/overview
industries: all
keywords: asset overview, asset dashboard, condition, next due, last inspection, worst findings, data map, schedule, latest inspections, tabs, invite to this asset
order: 20
---
## What this screen is for
**Overview** answers "how is this {{asset}} now?". It opens when you open an {{asset}}. How it got there is on its **Timeline**.

The {{asset}}'s tabs: **Overview**, **Assess**, **Activities**, **Timeline**, **Thickness** (where UT readings are switched on), **Models & drawings**, **Tags & data map**, **Compare** and **Details**.

## What you can see here
- **The tiles:**
  - **Condition:** the worst finding in its latest inspections (one per method when there are several, e.g. visual and thermal).
  - **Findings in latest:** counted by severity.
  - **Last inspection:** its date, and how many there have been.
  - **Next due:** the soonest schedule item due, what it is, and how late or how soon.
- **Schedule:** each inspection and maintenance item, how often, last time and next due. See [The inspection schedule of an asset](help:inspection-schedule).
- **Conditions:** the weather, air and sea at the {{asset}}. See [An asset's conditions](help:asset-conditions).
- **Operations:** what it was doing and the alarms its control system raised. See [Operating states and alarm logs](help:operations-channels).
- **On-site sensors:** its own sensors' readings. See [Sensors on an asset or a tag](help:asset-sensors).
- **Worst findings in latest:** each opens in Review, with the tag it is at.
- **Data map** (when it has a drawing, a 3D model or a plant layout): its tags coloured by the worst finding inside each, on the **2D drawing** or **3D model**. A CML with UT readings is coloured by its UT (green fine, amber due or under two years left, red at or below tmin). Pick a tag, in the list or on the map, to see its findings and, for a CML or a tag with CMLs under it, its UT at a glance (the latest reading, the rate and its state; it opens the tag on Tags & data); **Show on the model** flies to it. **Tags & data map** opens the full map.
- **Latest inspections:** cards that open each inspection; **All activities** opens the list.

Each panel folds from its title; this browser remembers which are open, and a folded panel shows a one-line summary.

## What you can do here
- {needs: settings} **Invite someone to this {{asset}} only:** **Invite to this {{asset}}** (top right) › their email, a **Role**, and **Guest**, **Contractor** or **Employee** › **Send invitation**. Their role covers this {{asset}} only. Shown to those who manage access to it.
- {needs: edit} **Change an item's interval** in **Schedule**: **Change**.
- **Open a finding:** click it in **Worst findings** or in the data map's tag panel.

## The first time
A new {{asset}} shows **Not inspected** and **No inspections yet**, with **Go to activities**: start its first inspection there. **Schedule** says **No schedule yet** when its kind has no profile with one. The data map appears once it has a drawing, a 3D model or a plant layout, and tags placed on it.

## For your industry
:::industry solar
On a block the data map shows its plant layout (and other drawings, picked above the map); pick a module or a part for its findings.
:::
:::industry wind
The 3D model on the data map is the turbine drawn from its sizes, once they are given under **Details**.
:::

## Good to know
- AI proposals nobody has accepted don't count towards the condition.
- The tiles, schedule and data map update by themselves as inspections are reviewed.

## Related
- [The inspection schedule of an asset](help:inspection-schedule)
- [Tags & data map](help:asset-tags)
- [An asset's Timeline](help:asset-timeline)
- [An asset's inspections (Activities)](help:asset-activities)
- [Assess](help:assess)
