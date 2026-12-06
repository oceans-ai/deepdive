---
id: thickness
title: Thickness (UT readings)
summary: CMLs, UT readings, corrosion rates, remaining life and the next measurement, for an asset and for one inspection.
area: inspections
screens:
  - /dashboard/assets/:assetId/thickness
  - /dashboard/projects/:projectId/thickness
industries: process, offshore
keywords: UT, TML, CML, wall thickness, corrosion rate, remaining life, tmin, ultrasonic, thickness survey, next measurement
order: 40
---
## What this screen is for
Wall thickness measured by ultrasonic testing (UT) at condition monitoring locations (**CMLs**), and from it each CML's corrosion rates, remaining life and when to measure it next.
- An **inspection's Thickness tab** holds that inspection's readings, and shows the assessment as of its date. Readings are imported or typed in here.
- An **{{asset}}'s Thickness tab** shows every CML as of today, with its readings over all inspections.

## What you can do here
- {needs: edit} **Import readings:** on an inspection, **Import readings** › a CSV or Excel file › check the matched columns and where each row goes › **Import … readings**. See [Importing UT readings](help:thickness-import).
- {needs: edit} **Import a UT report:** on the {{asset}}, **Import a UT report** (on an inspection, **From a report**) reads an old survey report (PDF or Word) into readings, checked beside its pages. See [Importing an old report](help:report-import).
- {needs: edit} **Add a reading by hand:** on an inspection, **Add a reading** › **CML**, **Component**, **Points (mm)** (several, separated by commas), **Nominal (mm)**, **tmin (mm)**, **Note** › **Save the reading**.
- {needs: edit} **Remove a reading:** on an inspection, the bin icon on the CML's row (only that inspection's reading).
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
- Not done today: corrosion rates per circuit or group of CMLs, statistical methods, and PEC readings.

## Related
- [Importing UT readings](help:thickness-import)
- [UT readings at photos and findings](help:cml-links)
- [The thickness rules](help:thickness-rules)
- [UT campaigns beside visual inspections](help:ut-campaigns)
