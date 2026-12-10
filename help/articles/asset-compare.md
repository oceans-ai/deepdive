---
id: asset-compare
title: Compare two dates
summary: The {{asset}} at two dates and what changed between them, kind of data by kind of data: new, worse, better, cleared, not re-inspected.
area: assets
screens:
  - /dashboard/assets/:assetId/compare
industries: all
keywords: compare, two dates, what changed, change, new, worse, better, cleared, not re-inspected, no change, before and after, progression, between inspections
order: 60
---
## What this screen is for
**Compare** shows the {{asset}} at two dates and what changed between them: by tag, by measurement, and (on a solar block) on the plant. It answers "what is different since last time?".

## How each side is chosen
For each kind of data (visual, thermal, X-ray, PAUT …), each side uses the **latest inspection of that kind on or before its date**. **Data compared** lists them; pick another inspection for any side and it is marked **chosen**.

A kind whose latest inspection is the same on both dates was **Not re-inspected in between**: what it showed is reported as not re-inspected, never as "no change".

## What you can do here
- **Choose the dates:** **From** and **To**, or a quick choice: **Latest two**, **A year back**, **Whole life**. The dates stay in the address, so you can share the link.
- **Read what changed:** a tile per change, each with its count; click one to show only those.

| Change | Meaning |
|---|---|
| New | nothing there before (looked at, clean), something now |
| Worse | its worst condition went up |
| Not inspected before | no data of that kind there on the earlier date |
| Better | its worst condition went down, still something there |
| Cleared | something before, looked at again and nothing found |
| Not re-inspected | something before, not looked at again |
| No change | the same worst condition |

- **By tag:** each tag's state on each side, kind by kind, and its change (**Only changes** at first; untick to see all). A CML's UT on each date (its reading on or before it) is under its change; a wall thinner by more than 0.15 mm, or at tmin, counts as worse. A tag opens the two inspections side by side, tag by tag.
- **Measurements:** each tag's value on each side (including each CML's **Wall thickness (UT)**), the change (worse or better, by which way is worse for that measurement) and its limit state; **Not re-measured** when both sides are the same inspection.
- **What it went through between them:** the weather and disasters between the dates. See [An asset's conditions](help:asset-conditions).
- **Between the dates:** the lifecycle events and inspections in between (those not compared say so).

## The first time
With no inspections the tab says **Not inspected yet: there is nothing to compare.** With one, both sides are the same inspection, so everything reads as not re-inspected. Compare becomes useful from the second inspection of a kind.

## For your industry
:::industry solar
**On the plant:** the modules with a finding on either side, coloured by what changed (warm worse, cool better; a ring for not re-inspected). The parts of the plant are listed by level (**Parts by** station, junction box, string, or station and row), each with its counts; a part outlines its modules, and a module lists its findings on both sides. A module counts as looked at when the inspection has findings of that kind on its row. **By tag** then lists only the tags people made, since the plant's own tags are its parts.
:::

## Good to know
- The **Show** chips at the top hide or show **UT** and findings **From reports** (imported from old reports) everywhere on this tab; your choice is kept.
- An inspection imported from an old report is marked **From a report** in the list of what happened between the two dates. See [Importing an old report](help:report-import).
- By default the dates run from the latest date some kind was re-inspected to the latest inspection, so at least one kind shows a real change.
- Findings are compared by their worst condition at each tag; to follow one defect across visits, link it in Review (**Same defect**) and see its history on the Timeline.

## Related
- [An asset's Timeline](help:asset-timeline)
- [Getting worse: progression alerts](help:progression-alerts)
- [Same defect across visits](help:same-defect)
