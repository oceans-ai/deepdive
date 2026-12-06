---
id: solar-plant-layout
title: Solar plant layouts
summary: A solar block's plant layout: upload the drawing, check the modules, rows, stations and names found, place it on the earth, confirm it, and give it the customer's naming.
area: assets
industries: solar
keywords: plant layout, DXF, KMZ, KML, shapefile, modules, rows, trackers, tables, stations, PDT, junction box, BJ, string, module ID, naming, EXOSUN, AMPEX, georeference, control points, coordinate system, image footprints, PV
order: 100
---
## What it is for
A block's plant layout is its drawing read into **modules**: every module outline found, grouped into rows (trackers or rows of tables) and stations, and given an ID such as `PDT2-T146-M01` (station, row, module). Once confirmed:
- the inspection's thermal and visual images are placed on it, and the scans look at it module by module;
- every finding is filed against the module it is on, and the **Plant map** shows them;
- the plant's stations, trackers, tables, junction boxes and strings become the block's tags.

## Where to find it
The block's **Models & drawings** › **2D drawings** › **Plant layout**. (**Other drawings** holds image drawings.)

## How to set it up
1. {needs: edit} **Upload it:** **Choose a DXF, KMZ, KML or zipped shapefile**. A DXF is exported from your CAD tool (DWG files aren't read yet: save as DXF first); a map file (KMZ or KML from Google Earth or a GIS, or a zipped shapefile with its .shp, .dbf, .shx and .prj) is placed on the earth exactly. A large drawing can take a minute to read.
2. **Check the layout:** what was found:
   - **Modules:** their size (from the drawing, or worked out from the module size) and how many; sizes that aren't a usual module are flagged.
   - **Rows and stations:** the gaps that separate rows, and the stations (from a layer, or **No stations**).
   - **Labels in the drawing:** whether rows or modules are labelled in it, and whether those names can be used; otherwise they are named by position.
3. **Names:** the **Pattern**, which way rows and modules are numbered (**west → east**, **east → west**, **north → south**, **south → north**, **snake**), whether numbering **starts again in each station** or **carries on through the plant**, where the **First row** is, and **Strings of** N modules along each row.
4. **Changes by hand:** **Select**, then drag a box over modules or click one, to **Renumber** them, **Name this row**, **Make a string**, or **Name this module** (and carry on along its row). **Move** pans the drawing. Or **Import IDs from a CSV file** with the columns `x, y, id` (drawing coordinates) or `current_id, new_id`.
5. **Where it is:** the coordinate system that fits, with how far it lies from your images. A drawing in local coordinates is placed with control points: **Local coordinates: place it with control points**, **Pick point 1**, **Pick point 2** (**Add a point** for more), each picked on the drawing and on the map.
6. **Apply changes** to see them; **Discard changes** to start over. Then **Confirm layout** (or **Confirm as version N** for a new version). Findings are filed against these module IDs from now on.

After confirming, the layout's card shows its modules, rows and stations, where it is and who confirmed it, with **Image footprints** (where each image lands), **Change names** (a new draft; the confirmed version stays in use until the new one is confirmed) and **Replace**.

## The customer's own naming
Reports and tags can name each module in the customer's columns: **A** PDT/PT · **B** BJ · **C** string · **D** tracker · **E** table from the drive · **F** module on its table · **G** row of modules. A and F–G come from the drawing; B–E from the customer's spreadsheet.
- {needs: edit} **Naming rule:** **EXOSUN (tables E/O of the drive)**, **AMPEX (tables N/S of the drive)** or **Other**, and which end the **Sides of the drive** are › **Apply**.
- {needs: edit} **Customer's spreadsheet:** **Upload a spreadsheet**, say on which row the headings are, check which column holds each field (guessed from the headings), and which column names the drawing's table or module (that is how lines are matched). It then says how many lines matched the drawing. **Upload another spreadsheet** replaces it; **Remove it** takes its names away again.

The stations, trackers, tables, junction boxes and strings become the block's tags (**From layout** in Tags & data map).

## The first time
A new block's **Plant layout** says what the layout is for and offers the upload. Images already uploaded to the block's inspections are placed on the layout once it is confirmed.

## Good to know
- Images are placed on the layout by themselves after each upload (nadir images only); in Review, a data set's menu has **Place on the plant layout** to do it again, and you can move a flight or one image by hand.
- One inspection per site visit: its thermal and visual flights are two data sets, paired image by image.
- A tag drawn on a georeferenced layout can take its place from it (**From the plant layout** in Tags & data map), for weather per part of the plant: see [Tags with their own place](help:tag-places).
- The scans' thermal levels come from the rule set in the block's profile, or from the inspection's settings.

## Related
- [Plant map](help:plant-map)
- [Models & drawings](help:asset-models)
- [Tags & data map](help:asset-tags)
- [Uploading data](help:upload-data)
- [Review](help:review)
