---
id: thickness-import
title: Importing UT readings
summary: Read a gauge export or a contractor's report workbook, match its columns, and send each row to the right CML.
area: inspections
industries: process, offshore
keywords: UT import, CSV, Excel, workbook, contractor report, gauge export, column matching, CML register, code, TML, point number
order: 41
---
## What you need
An inspection of the {{asset}} (the thickness survey), and a **CSV or Excel file** with one row per CML: a gauge's export, a spreadsheet, or a contractor's report workbook. Readings are imported on the inspection's **Thickness** tab.

## Import the file
To measure into a sheet: **Template** (beside **Import readings**) downloads a CSV with this {{asset}}'s CMLs already in it (CML, component, nominal, tmin) and two reading columns to fill in; add a row for a new CML. Fill it in, then import it as below.
1. {needs: edit} Open the inspection › **Thickness** › **Import readings** › choose the file. It is read in your browser; nothing is saved yet.
2. **Check the sheet:** the first sheet with a table on it is used, so a cover sheet is passed over. If the workbook has several, pick another under **Sheet**.
3. **Check what measured them:** **Method**: **UT**, **PAUT** (a corrosion map's least wall per CML) or **PEC**. deepdive detects it and says why beside it (**Detected: PAUT · from the sheet Cover: "PAUT corrosion mapping"**), looking in this order:
   - a **Method** or **Technique** column: each row gets its own method (the preview shows it), so one file can hold UT and PAUT rows; the choice then applies to rows that say none;
   - the words anywhere in the workbook: its file name, its sheet names and every sheet, a cover sheet included (PEC, pulsed eddy current; PAUT, phased array, C-scan, corrosion mapping; UT, ultrasonic, thickness gauge), the most particular one named;
   - PEC's own columns: a wall as a % of the nominal, footprint, insulation or lift-off (not "% loss" or "% reduction");
   - else UT.

   Change it if it's wrong; it then says **Chosen by you**. PEC readings are kept apart from the wall history: see [Thickness](help:thickness).
4. **Match the columns** (under **Match the columns of …**): **CML** (required), **Component**, **Nominal (mm)**, **tmin (mm)**, **Note**, and **Readings (the points at a CML)**: one or more columns. deepdive guesses them from the headers (CML, TML, point or test point; component, equipment or item; nominal, original or design; tmin or retirement; reading, thickness, or sides such as top, bottom, N, E, port, stbd, 3 o'clock). Change any guess. For PEC, also **Wall (% of nominal)**, **Footprint (mm)** and **Insulation (mm)**; the wall in mm is optional when a % is given.
5. **Check where each row goes** in the preview, under **Goes to** (see below). The line above it counts them: by name, by code, picked, new.
6. **Import … readings.** A message tells you how many readings were saved, and how many CMLs and components were added.

## Where each row goes
- **By name:** the {{asset}}'s CML of that name; else another tag of that name (a weld, a label made by hand), which becomes the CML. Never a second tag of the same name.
- **By its code:** else the CML whose code is that (ignoring case and spaces). A client's CML register numbers its CMLs: set that number as the tag's **Code (optional)** in {{Asset}} › **Tags & data map**, and the file's numbers find the right CMLs.
- **New CML:** else a new CML is added, under its component (found by name or code the same way, or added).
- **Picked:** for any row, **Pick a tag…** from the {{asset}}'s tag tree, for example a label made on a drawing or by hand. The reading goes there and that tag becomes a CML. **As the file names it** undoes the pick. A tag with parts under it can't be picked.

## Contractors' report workbooks
Reports laid out for printing are read too:
- the header row is found below the report's details;
- a table printed in halves side by side (Point No. … | Point No. …) gives the rows of both halves;
- "Original thickness" is taken as the nominal, and sides (top, bottom, fwd, aft, port, stbd) as reading columns;
- only numbers are readings: "8.5mm" is 8.5, while "NB1" or "N/a" (no reading possible) is left out;
- repeated header rows and the footer are left out.

A report drawn as a sketch (one value per side of a vessel, no table) can't be read: type it in with **Add a reading**.

## Checked before anything is saved
Rows without a CML or without a reading (for PEC: a wall in mm or a %) are left out of the import. The others are all checked first, and nothing is written if one fails: thicknesses between 0 and 500 mm; tmin not above the nominal; each CML once per method (put all its points in one row). Up to 2000 rows at a time. A CML already read in this inspection is replaced.

## Related
- [Thickness (UT, PAUT and PEC readings)](help:thickness)
- [UT readings at photos and findings](help:cml-links)
