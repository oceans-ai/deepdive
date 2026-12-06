---
id: plant-map
title: Plant map
summary: A solar inspection's findings on the plant layout, by module, with each module's card, its earlier findings and an Excel export.
area: review
screens:
  - /dashboard/projects/:projectId/plant-map
industries: solar
keywords: plant map, plant layout, modules, PV, solar, module card, colour by, thermal, visual, Excel, PDT, string, tracker, table, row, off the panels, move images
order: 80
---
## What this screen is for
The **Plant map** tab shows the whole plant for one inspection: the {{asset}}'s plant layout with each module coloured by its worst finding, and a data set's placed images underneath. It appears only when the {{asset}} has a confirmed plant layout and its plant layout module is on.

## What you can do here
- **Show images under the plan:** **Images** › a data set (or **None**).
- **Colour the modules:** **Colour by** **All** (each module by its worst finding, thermal or visual), **Thermal**, **Visual**, or **Both** (only modules with thermal and visual findings). The counts show how many modules each choice shows; the legend gives the conditions.
- **Open a module:** click it on the plan, or in the list on the right (the first 300 by severity). Its **Module card** shows its thermal and visual views, its findings by method, and its findings at **Earlier inspections**; **All modules** goes back.
- {needs: edit} **Count a hot spot and what the photo shows as one defect:** on a module card, **Link … and … as one defect**; **Unlink** undoes it.
- {needs: edit} **Move a whole data set's images:** **Move these images**, drag them onto their modules, turn them with the arrows, then **Place again from here** (or **Cancel**). **Undo** puts back an adjustment.
- {needs: edit} **Remove scan findings off the panels:** when unconfirmed scan findings lie on roads, soil or equipment, **Remove them**.
- **Export:** **Excel** gives the findings by module, with your naming columns A–G (PDT/PT, BJ, string, tracker, table, module, row) and the numbering rule at the top.

## The first time
It says "None yet." until data sets are placed: in Review, a data set's menu › **Place on the plant layout**. Scanned and marked findings then show here. Without a confirmed plant layout the tab isn't shown; add the layout under the {{asset}}'s References › 2D drawings.

## Good to know
- Findings off the panels and findings on images not placed on the layout are counted above the list, not shown on the plan.
- From a finding in Review, **Module card ›** opens its module here.

## Related
- [Thermal findings](help:thermal-findings)
- [Review](help:review)
