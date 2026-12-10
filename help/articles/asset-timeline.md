---
id: asset-timeline
title: An asset's Timeline
summary: How an {{asset}} got where it is: its life in lanes, trends per tag with limits and projections, findings per inspection, and its events, with lifecycle events you add.
area: assets
screens:
  - /dashboard/assets/:assetId/timeline
industries: all
keywords: timeline, history, over its life, lanes, overdue, trends, measurements, limits, rate, projection, at this rate, defect histories, findings per inspection, events, lifecycle event, maintenance, repair, replacement, storm, commissioning, decommissioning
order: 50
---
## What this screen is for
**Timeline** answers "how did this {{asset}} get here?": every inspection, report, maintenance and lifecycle event on one time axis, how each measurement is trending, and when it is next due.

## What you can see here
- **Filters** at the top: a tag (**All tags**, or one tag: the condition and counts are then at that tag), and a type: **Everything**, **Inspections**, **Reports**, **Lifecycle events** or **Weather and disasters**. **Compare two dates** opens the Compare tab.
- **Over its life:** a lane per kind of data:
  - **Condition:** after each inspection, the worst condition of its latest inspections, in condition colours;
  - one lane per schedule item: when it was done (inspections in their condition colour, maintenance in grey), hatched stretches while it was **Overdue**, and a diamond for **Next due**;
  - inspections no schedule item counts, lifecycle events and reports;
  - **Thickness (UT, PAUT, PEC):** named by the methods used. Each day its CMLs were measured or PEC-screened (red when a wall was at or below tmin, amber when a PEC screening still asks for UT; the tooltip names the thinnest), a diamond for when the wall is next due, hatched while overdue. With a tag chosen at the top, only its CMLs.
  - **Whole life**, **5 years** or **2 years**: the time shown. Every mark has a tooltip; an inspection opens on click.
- **Trends:** each tag by its measurements across the inspections (and every CML with UT readings); pick a tag (or the whole {{asset}}) for:
  - **UT thickness:** its CMLs' readings over every visit, tmin, the rate and the remaining life;
  - **Measurements:** each condition measurement's values, its rate per year, whether it is getting worse, its limit and warning, and **At this rate** (when it reaches its warning or limit; two inspections make a rough projection, and it says so);
  - **Defect histories:** the same defect linked across visits, **Visit by visit**, with **At this rate** (when it reaches the next severity).
- **Findings per inspection:** a chart by severity (folded at first).
- **Events:** one row per inspection, report and lifecycle event, newest first, by year (the newest year open). An inspection's row shows its condition and its findings by severity; **Worst 5** opens its five worst, each opening in Review.

Each panel folds from its title; this browser remembers which are open.

## What you can do here
- {needs: edit} **Add a lifecycle event:** **Events** › **Add a lifecycle event** › **What** (**Commissioning**, **Maintenance**, **Repair**, **Replacement**, **Modification**, **Storm or extreme weather**, **Incident**, **Decommissioning**, **Other**), **Date**, **Until (optional)**, **Title**, **Tags (optional)** (or the whole {{asset}}) and **Note (optional)** › **Add**. A maintenance event can name the schedule item it was done **For**, which then counts as done. **Edit** and **Remove** on its row.
- {needs: edit} **Set a tag's own limit:** on a measurement card, **Set this tag's limit** › **Limit**, **Warning**, **Nominal** › **Save**. It beats the organisation's and the profile's.
- **Open an inspection or a finding:** click it in a lane, a row or the worst five.

## The first time
With no inspections, the lanes show only the schedule's next due dates (once a profile gives the {{asset}} a schedule), **Trends** says **No measurements, UT readings or sensors at tags yet**, and **Events** says **Nothing recorded yet**. Adding its **Commissioning** event is a good first step: before an item is first done, it falls due its interval after commissioning.

## For your industry
:::industry solar
On a block, **Trends** shows the plant: each module coloured by how it is changing (its ΔT, else its severity) across the inspections, warm getting worse, cool improving, ringed when abnormal in several inspections in a row, outlined in red past the limit. The parts of the plant (stations, junction boxes, strings) are boxes coloured by their share of modules getting worse; click one to open it. Pick a module for its trend, measurements, defect histories and findings inspection by inspection.
:::
:::industry process offshore
Wall thickness trends down and metal loss up; a tag's nominal and limit (tmin) come from the CML. See [Thickness](help:thickness) for corrosion rates and remaining life.
:::

## Good to know
- An inspection imported from an old report has a report icon and says **From a report** with the report's number. Its findings follow their defect to later visits once someone confirms they are the same (see [Importing an old report](help:report-import)).
- The **Show** chip **Thickness** next to the filters hides or shows the thickness lane and thickness in the trends; your choice is kept.
- Projections are worked out only from inspections you may project from: the inspection team straight away; everyone else, {{clients}} included, from approved reports only ("Based on approved reports up to …").
- Nothing is projected more than ten years ahead, and one inspection makes no projection.
- Limits come from the tag, else the organisation (Admin › Measurement limits), else the profile.

## Related
- [The inspection schedule of an asset](help:inspection-schedule)
- [Compare two dates](help:asset-compare)
- [Getting worse: progression alerts](help:progression-alerts)
- [An asset's conditions](help:asset-conditions)
