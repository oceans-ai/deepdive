# Thickness: UT readings and their assessment

The Oil & gas and process pack, step 2 (2026-11-22). Wall thickness measured by UT at condition monitoring locations
(CMLs), and from it each CML's corrosion rates, remaining life and when it should next be measured.

## Where it is

- **The Thickness module** (`packs.ts` MODULES `thickness`) is switched on for pressure vessels, tanks, piping, flares
  and pipelines (Oil & gas and process), and for pipelines and risers (Offshore). Process units are off: their vessels
  and piping carry the readings. Organisations switch it per kind of asset like any module.
- **An inspection's Thickness tab:** its readings, and the assessment as of its date. Readings are imported or typed in
  here.
- **An asset's Thickness tab:** every CML as of today.
- **Admin › Measurement limits › Thickness assessment:** the organisation's rules.

## CMLs and readings

- **A CML** is an asset tag of kind `cml`, under its component's tag (Shell, Head…). Its nominal wall thickness is the
  tag's `nominals.wallThickness`. Its minimum required thickness (tmin) is the tag's `limits.wallThickness.limit`, so
  the asset's Trends show tmin as the limit too.
- **A reading** is one record per CML, inspection and method (`ut_readings/{projectId}__{tagId}` for UT,
  `…__paut` and `…__pec` for the others). It keeps the points measured at the CML, and its value is the least of them.
  Its date is the inspection's. `method` is `UT`, `PAUT` or `PEC` (UT when not given; before 1.0.3 every reading was
  saved as UT).
- **Methods** (1.0.3, issues #4 and #5): UT and PAUT (a corrosion map's least wall) measure the wall itself and make
  one history per CML, its rates and remaining life; the tab shows PAUT beside the value. PEC gives an average wall
  over its footprint, through insulation: its readings keep `pec: { wallPercent, footprint, insulation }`, are
  returned apart (`pec` in `GET …/thickness`, with `screen`), and are never in a rate. A PEC wall may be given as a %
  of the nominal (the reference it was calibrated on) without a value in mm. `screen` is true under `PEC_SCREEN`
  (90 %) of the nominal or at or below tmin: UT follow-up. The seal keeps `pec` only on readings that have it, so
  earlier seals verify unchanged. `DELETE …/readings/:tagId?method=PEC` removes one method's reading.
- **PEC in the other views**, always apart from the wall readings: UT at this place (`tag-thickness.component.ts`: a
  PEC line; markers' words and, for a CML without a UT verdict, amber on follow-up); Trends (`GET /v1/assets/:id/limits`
  adds `pecWallPercent` when the asset has PEC readings; `asset-tag-trends` feeds them); reports (collection `pec`,
  `cmls.method`, `inspection.pecFollowUp`; the process-cml recipe's PEC screening table); Assess (`assess.ts`: a case
  `pec-{tagId}`, kind `ut`, methods `['pec']`, while the latest PEC asks for follow-up and no UT or PAUT reading is at or
  after its date).
- **Import:** a CSV or Excel export from a gauge or a spreadsheet, one row per CML. The tab reads the file in the
  browser and guesses the columns from their headers: CML, component, nominal, tmin, note, and one or more reading
  columns. The person checks or changes the match, then imports. CMLs and components the asset doesn't have yet become
  its tags. A CML read again in the same inspection is replaced.
- **Contractors' report workbooks** are read too (`frontend/src/app/models/ut-table.ts`; Community edition):
  - the sheet is the first one with a table on it (another can be picked), so a cover sheet is passed over;
  - the header row is found below the report's details;
  - a table printed in two halves side by side (Point No. … | Point No. …) gives the rows of both halves;
  - "Original thickness" is taken as the nominal, and sides (top, bottom, fwd, aft, port, stbd) as reading columns;
  - only numbers are readings ("8.5mm" is 8.5; "NB1" or "N/a", where no reading was possible, is not);
  - repeated header rows and the footer are left out.

  A report drawn as a sketch (one value per side of a vessel, no table) is typed in instead.
- **Which CML a row goes to:** the asset's CML of that name, else the one with that code (a client's CML register
  numbers them: set the code on the tag), ignoring case and spacing; else another tag of that name or code (a weld, a
  label), which becomes the CML, as if picked (1.0.3, issue #1: before, a second tag of the same name was made); a tag
  with parts under it is refused; else a new CML. **Add a reading** picks the CML from the same tag tree. The preview shows every row with
  where it goes ("by name", "by its code", "New CML"), and a tag can be picked for any row from the asset's tag tree
  (a label made on a drawing or by hand, say): the reading goes there, and that tag becomes a CML. A tag with parts
  under it can't be picked. Components are found by name or code the same way. The API's `dryRun` answers the same
  question without saving (`POST /v1/inspections/:id/thickness/readings { rows, dryRun: true }`; a row may carry
  `tagId` in place of, or with, `cml`).
- **All rows are checked before anything is written:** a CML, thicknesses between 0 and 500 mm, tmin not above the
  nominal, a known method, each CML once per method; a PEC row needs a wall in mm, or a % with a nominal.
- A sealed inspection's readings change only in an amendment. An inspection with readings can't be deleted until
  they are removed.

## The assessment (`functions/src/thickness.ts`)

| Value | How |
|---|---|
| Long-term rate | (first − latest) ÷ years between them. The first is the earliest reading, or the nominal at the asset's commissioning date when the rules say so |
| Short-term rate | (previous − latest) ÷ years between them |
| Governing rate | the higher of the two, or the one the rules name |
| Remaining life | (latest − tmin) ÷ governing rate; 0 at or below tmin; none when no loss is measured |
| Next measurement | the latest reading's date + the lesser of (share × remaining life) and the longest interval; the longest interval when there is no remaining life to go by |

States: at or below tmin, measurement due, no tmin given, one reading (no rate yet), within tmin. For the asset as a
whole, the CML with the shortest remaining life governs, and its next measurement is the earliest of its CMLs'.

## The rules are the organisation's

The defaults are **drafts**: the next measurement at half the remaining life, at most 10 years, by the higher rate,
from the first reading. They are written as common practice. They are not taken from the codes, because there are no
licensed copies of API 510, 570 or 653 yet. The screens say "Draft rules" until an organisation's standards keepers
confirm them under Admin › Measurement limits, against the codes and editions they work to. The same applies to the
per-code differences a code may have, such as how tank shells or piping classes set their intervals: an organisation
sets its own values.

## In reports

Report templates can use the `cmls` collection (one row per CML, as of the inspection: nominal, tmin, previous and this
reading, points, both rates, remaining life, next measurement, state) and the fields `inspection.thicknessRules`,
`inspection.thicknessNext` and `inspection.thicknessBelowTmin`. The Oil & gas and process pack's section *Thickness at
each CML* uses them, and is in the pack's starter. The rules sentence says "Draft rules" until the organisation
confirms them.

## Photos and findings at a CML

A CML is a tag, so the defect seen on a photo and the wall loss measured there meet at that tag:

- **A finding:** its **CML / TML** measurement is picked from the asset's CMLs (the tag tree); choosing one records it
  and puts the finding at that tag. Or any tag picker on the finding ("Add a tag…").
- **A photo:** tagged at a CML in Review's image panel ("Add a tag…"), or linked to the CML's label on a drawing or the
  3D model (its findings then are at that tag too).
- **UT at this place** (`frontend/src/app/workspace/tag-thickness.component.ts`): on the finding and on the photo,
  the CMLs at its tags and under them, each with its readings over the inspections (that inspection's marked), tmin,
  the higher of its rates and its remaining life, and a link to Thickness. Timeline › Trends shows the CML's readings
  and its findings' measurements together.

Checked by `dev/smoke/cml_links_smoke.py`.

## Not yet

- Corrosion rates per circuit or per group of CMLs, and statistical methods.
- A PAUT corrosion map's full grid (its least wall per CML is a reading; the map an image), and gauges' and
  instruments' own files directly (only CSV and Excel today).
- The PEC screening share (90 %) as an organisation's rule.
- A finding's wall-thickness measurement filled from its CML's reading in the same inspection.
- A finding doesn't take on its photo's own tags (only those from drawing and model links).

Checked by `dev/smoke/thickness_smoke.py`, methods and tag matching by `dev/smoke/ut_methods_smoke.py`, and the
reading of report workbooks by `dev/smoke/ut_table_smoke.js`.
