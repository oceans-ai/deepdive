---
id: thermal-findings
title: Thermal findings
summary: Read temperatures, scan thermal data sets for hot spots, see a thermal image beside its visual twin, and why the PV scan filed a module.
area: review
industries: all
keywords: thermal, infrared, IR, thermography, hot spot, hotspot, temperature, delta T, ΔT, radiometric, palette, iron, scan, PV scan, rule set, irradiance, IEC 62446, twin, side by side, plant layout
order: 70
---
## Temperatures on a thermal image
Above a thermal image, a bar shows its temperatures:
- **Iron**, **Grey** or **Camera's image**: the palette, with its scale in °C.
- **Same scale for every image:** fix the scale (from – to °C), so images can be compared by colour.
- Point anywhere on the image to read its temperature.

When it says "No temperatures for this image yet.": {needs: edit} **Read temperatures** for this image, or **All images without them**. Temperatures are read from DJI and FLIR radiometric images, with the data set's capture conditions (emissivity, reflected temperature, distance, humidity, air temperature) where you set them; a data set's menu › **Read temperatures again** reads them all again after you change those.

A finding on a thermal image shows its **Temperatures**: lowest to highest and mean, and its difference (K) against the image's median.

## Scanning for hot spots
- {needs: edit} **Scan data set** (the data set's menu) looks for hot spots in every image; **Scan again** above an image scans that one. The bar says "Scan found n hotspots", or why an image wasn't scanned.
- A scan's findings say what filed them: more than so many K above the median, or hotter than a temperature, and where that limit comes from.
- **Scan results** (the data set's menu) sums up the scan: the rule set it was judged under, the findings by action, the reference temperature through the flight, the differences found, images not scanned, and images worth a second look (passing clouds or wind).
- {needs: edit} **Judge under another rule set** (in Scan results): **Preview**, then **Apply**. The measured differences stay; only the thresholds change. Findings someone confirmed or edited are kept.

## Thermal and visual together
With a dual camera's data sets (sorted and paired at upload):
- **Thermal**, **Visual** or **Side by side** above the image. Side by side, you mark findings on the image labelled "marking here"; click the other's label to mark on it instead. A finding's outline is drawn dashed (≈) on the other image, as an approximation.
- Under the images, strips list the other thermal images inside the visual one and the visual images overlapping the thermal one; choose one to show it.
- The list's **List Thermal / Visual** switch chooses which of a capture's images the list shows.

## For your industry
:::industry solar
Solar, with a plant layout on the {{asset}}:
- {needs: edit} **Place on the plant layout** (the data set's menu) places each image over the modules; the **Layout** bar above an image shows its placing, with **Adjust** to nudge or turn it and **Back to automatic**.
- **Align to the plan** turns placed images so the rows point the same way whichever way the drone flew (display only).
- The PV scan compares each module with the modules around it. A finding it filed shows **Why the scan filed it**: its ΔT above the normal modules, projected to nominal irradiance when irradiance was recorded, the pattern it shows, what to do, and the rule and its source.
- Each finding on a module names it (station, row, string) with a link to its **Module card** on the Plant map.
- **No panels (n)** in the quick filters finds placed images with no modules in them, to check and delete.
- Visual data sets can be scanned too (**Scan data set**) when the module scan is on: a module that looks unlike its neighbours is filed for you to name (soiling, droppings, broken glass …) or mark wrong.

The thresholds come from your profile's rule set; enter the values of the standard you work to (for example IEC TS 62446-3) in the profile or in the inspection's Setup.
:::

## Good to know
- Severity levels for thermal findings come from the thresholds; the levels themselves are the class's ([Defect classes of an inspection](help:defect-classes)).
- Weather at capture (irradiance, wind, cloud) is checked per data set: see [Capture conditions](help:capture-conditions).

## Related
- [Uploading data](help:upload-data)
- [Plant map](help:plant-map)
- [Recording findings in Review](help:review-findings)
