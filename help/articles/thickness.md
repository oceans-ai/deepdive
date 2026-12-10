---
id: thickness
title: Thickness (UT, PAUT and PEC readings)
summary: CMLs, UT, PAUT and PEC readings, corrosion rates, remaining life and the next measurement, for an asset and for one inspection.
area: inspections
screens:
  - /dashboard/assets/:assetId/thickness
  - /dashboard/projects/:projectId/thickness
industries: process, offshore
keywords: UT, PAUT, phased array, corrosion mapping, PEC, pulsed eddy current, CUI, TML, CML, wall thickness, corrosion rate, remaining life, tmin, ultrasonic, thickness survey, next measurement
order: 40
---
## What this screen is for
Wall thickness at condition monitoring locations (**CMLs**), and from it each CML's corrosion rates, remaining life and when to measure it next. Each reading says what measured it:
- **UT** (spot thickness gauge) and **PAUT** (phased array; a corrosion map's least wall) measure the wall itself. Together they make the CML's wall history, its rates and remaining life. A PAUT reading shows **PAUT** beside its value.
- **PEC** (pulsed eddy current) measures through insulation and gives an average wall over its footprint. PEC readings are kept apart, under **PEC screening**, and are never used in a rate.
- An **inspection's Thickness tab** holds that inspection's readings, and shows the assessment as of its date. Readings are imported or typed in here.
- An **{{asset}}'s Thickness tab** shows every CML as of today, with its readings over all inspections.

## What you can do here
- **Readings and inspection methods:** each reading says its method (UT, PAUT, PEC). The inspection's own **Methods** (under **Setup**) are what it was done with; a UT, PAUT or PEC inspection lists the defect classes for those methods, and indications marked on PAUT / UT scans in Review are PAUT findings.
- {needs: edit} **Import readings:** on an inspection, **Import readings** › a CSV or Excel file › check the **Method** (UT, PAUT or PEC; guessed from the file's name and columns), the matched columns and where each row goes › **Import … readings**. For PEC, map **Wall (% of nominal)** or the wall in mm, and **Footprint** and **Insulation** if the file has them. See [Importing UT readings](help:thickness-import).
- {needs: edit} **Import a UT report:** on the {{asset}}, **Import a UT report** (on an inspection, **From a report**) reads an old survey report (PDF or Word) into readings, checked beside its pages, and lets you keep its recommendations and notes. See [Importing an old report](help:report-import).
- {needs: edit} **Add a reading by hand:** on an inspection, **Add a reading** › **CML**: pick it from the {{asset}}'s tag tree (a CML, or another tag such as a weld, which then becomes a CML), or type a new one under **or a new CML**; a typed name that is already a tag of the {{asset}} goes to that tag, never a second one of the same name. Tags with parts under them are greyed: pick the CML itself. Then **Component**, **Method**, **Points (mm)** (several, separated by commas), **Nominal (mm)**, **tmin (mm)**, **Note** › **Save the reading**. For **PEC**: **Wall (% of nominal)** or the wall in mm, **Footprint (mm)**, **Insulation (mm)**.
- {needs: edit} **Remove a reading:** on an inspection, the bin icon on the CML's row, or on its PEC row (only that inspection's reading).
- **PEC screening:** the table under the CMLs: each PEC reading's **Wall %**, **Wall**, **Footprint** and **Insulation**. **UT follow-up** marks a wall under 90 % of the nominal, or at or below tmin: measure the wall there with UT (or PAUT). Once a UT or PAUT reading at the same or a later visit has measured it, the chip shows that reading instead (for example **✓ UT 8.5 mm**). A CML only PEC has screened so far is listed in this table alone, not in the CML table above as not measured.
- **Read the table:** **CML**, **Component**, **Nominal**, **tmin**, **Previous**, **This inspection** (or **Latest** on the {{asset}}), **LT rate** (long-term, from the first value), **ST rate** (short-term, from the previous reading), **Remaining life**, **Next**, and an icon for its state. Point at a reading to see its points: the least of them counts.
- **See the whole picture:** the line above the table gives the number of CMLs, how many are **at or below tmin**, the **Shortest remaining life** (the CML that governs) and the earliest **Next measurement**.
- **See the rules used:** the line under the title says how the next measurement is worked out, and whether they are your organisation's confirmed rules or **Draft rules**. See [The thickness rules](help:thickness-rules).

## The first time
The tab says **No CMLs yet**. Open the inspection the readings belong to (a thickness survey has its own inspection: see [UT campaigns](help:ut-campaigns)), go to its **Thickness** tab and import your gauge's or contractor's file, or add the readings one by one. CMLs and components the {{asset}} doesn't have yet are added as its tags.

If there is no Thickness tab, the Thickness module is off for that kind of {{asset}}: an administrator switches it on under Admin › Industry packs › **Modules for each kind of asset** (**Thickness (UT)**).

## For your industry
:::industry process
Oil & gas and process: the Thickness module is on for pressure vessels, tanks, piping, flares and pipelines. Process units are off: their vessels and piping carry the readings.
:::
:::industry offshore
Offshore: the Thickness module is on for pipelines and risers.
:::

## On the asset's Thickness tab
- **Worst first:** CMLs at or below tmin, then those due, then those with under two years left, then the rest by remaining life. **Sort** also orders by remaining life or name.
- **Filter:** **All**, **At or below tmin**, **Measurement due**, **Under 2 years left**, **Not measured**, each with its count. Your sort and filter are kept.
- **Over the visits:** a small chart of every reading of the CML, spaced by date, with tmin dashed. Click it for a larger chart: each reading with its date and value, the nominal and tmin lines, and, at the present rate, a dashed line to when it reaches tmin.
- **A CML's name** opens it on **Tags & data map**, with its images, findings and place.

## Where else UT shows
- **Tags & data map:** pick a CML (or the part it is on) for its readings over every visit, beside the images and findings at the same tag; CMLs are coloured by their UT on the drawing and the 3D model.
- **Overview:** a chosen CML's UT at a glance.
- **Review:** "UT at this place" under a finding or a photo that is linked to a CML, or to a part with CMLs under it.
- **In reports:** the **Standard inspection report** has a **Wall thickness** section (and **PEC screening**) when the inspection has readings; for other templates add the ready-made section **Thickness at each CML** in the template editor. A report without one says so above its preview.
- **PEC** shows wherever UT does, always apart from the measured wall: a line of its own in "UT at this place"; its own series **PEC wall (% of nominal)** in Timeline › Trends; the **PEC screening** table in the report's **Thickness at each CML** section; a case **Wall loss indicated (PEC)** in Assess while UT follow-up is due; and in a CML marker's words on the drawing and the 3D model (amber when it asks for UT follow-up and has no UT verdict of its own).

## Good to know
| State | Meaning |
|---|---|
| **At or below tmin** | the latest reading is at or below the minimum required thickness (the row is shaded) |
| **Measurement due** | its next measurement date has passed (as of the inspection's date on an inspection) |
| **Not measured yet** | a CML without a reading |
| **No tmin given** | no remaining life can be worked out |
| **One reading: no rate yet** | a second inspection's reading is needed for a rate |
| **Within tmin** | above tmin, not yet due |

- **Long-term rate** = (first − latest) ÷ years between them; **short-term rate** = (previous − latest) ÷ years between them. **Remaining life** = (latest − tmin) ÷ the governing rate; 0 at or below tmin; none when no loss is measured.
- **Next measurement** = the latest reading's date + the lesser of a share of the remaining life and the longest interval. With no rate yet (one reading, or a thicker wall), it is set to find one: 2 years on unless your organisation's rules say otherwise, never silently the longest interval.
- **A rate needs readings at least 90 days apart:** closer ones give noise, not a rate.
- **Flags** beside a CML's state (point at one): **a reading above the nominal** (check the nominal, or the reading), **the wall reads thicker than before** (a measurement to check; not used as a rate), **readings less than 90 days apart**, **no rate yet**.
- A reading's date is its inspection's date. A CML read again in the same inspection is replaced.
- A CML's nominal and tmin are kept on the CML (a tag of the {{asset}}), so Timeline › Trends shows tmin as the limit beside its readings.
- A sealed inspection's readings change only in an amendment; an inspection with readings can't be deleted until they are removed.
- A CML can have a UT or PAUT reading and a PEC reading in the same inspection; a second reading of the same method replaces the first.
- A PEC wall given only as a % needs the CML's nominal (the reference it was calibrated on): give it on the row, or once on the CML.
- Not done today: corrosion rates per circuit or group of CMLs, statistical methods, and loading a PAUT corrosion map's full grid (give its least wall per CML; add the map itself as an image).

## Related
- [Importing UT readings](help:thickness-import)
- [UT readings at photos and findings](help:cml-links)
- [The thickness rules](help:thickness-rules)
- [UT campaigns beside visual inspections](help:ut-campaigns)
