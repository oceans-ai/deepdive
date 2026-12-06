---
id: inspection-schedule
title: The inspection schedule of an asset
summary: What an {{asset}} is due for and when: each inspection and maintenance item, how often, where that interval comes from, and changing it for one {{asset}}.
area: assets
industries: all
keywords: schedule, inspection schedule, interval, frequency, every, months, next due, due date, overdue, due soon, not needed, maintenance, commissioning, regulatory frequency, draft intervals
order: 45
---
## What it is
Each {{asset}} has a schedule: the inspection types and maintenance tasks its kind needs, each with how often. Every item falls due its interval after its last time; the {{asset}}'s **Next due** is the soonest of them.

## Where you see it
- **Overview › Schedule:** a table with **What** (an inspection or a maintenance item), **Every** (with where the interval comes from: **profile**, **organisation** or **this asset**), **Last** (and which inspection it was) and **Next due** (with **… days overdue**, **today** or **in … days**).
- **Overview › Next due:** the item due soonest and how late or how soon.
- **Timeline › Over its life:** a lane per item, with when it was done, hatched overdue stretches and the next due date.
- **Home:** the **overdue** and **due within 90 days** counts, the **Overdue only** filter, the **Next due** column, and the **… overdue for inspection** card.

## Where the intervals come from
1. **The profile** of the {{asset}}'s kind gives each item a default interval. **Draft intervals** marks defaults drafted from the standards the profile refers to, for your experts to review.
2. **Your organisation** can set its own per kind of {{asset}} (Admin › Inspection schedule): see [Inspection schedule](help:admin-inspection-schedule).
3. **The {{asset}} itself:** its own interval for an item (below). **Every (months)** on its Details only counts when its profile has no inspection schedule.

The {{asset}}'s own interval comes first, then the organisation's, then the profile's.

## What you can do here
- {needs: edit} **Change one item for this {{asset}}:** Overview › **Schedule** › **Change** beside the item › the months apart (or tick **not needed**) › **Save**. **Use the organisation's** goes back to the organisation's interval.
- {needs: edit} **An {{asset}} without a schedule in its profile:** Details › **Inspections** › **Every (months)** › **Save** sets how often it is inspected.
- {needs: edit} **Record maintenance:** Timeline › **Add a lifecycle event** › **Maintenance**, and choose the schedule item it was **For**. The item then counts as done that day.
- {needs: edit} **Record its commissioning:** a **Commissioning** event, or **Commissioned** on its Details. Before an item is first done, it falls due its interval after commissioning.

## How "done" is counted
- **An inspection item** is done by the latest inspection of one of its inspection types. An inspection without a type counts for the item by its main method (a thermal flight for thermography, a visual one for the visual inspection).
- **A maintenance item** is done by the latest maintenance event recorded for it.
- Until it has been done once, or the commissioning is known, its next due date is **Not known yet**.

## The first time
A new {{asset}}'s schedule lists its profile's items with **Not known yet** under **Next due**. Give its commissioning date, or record its first inspection, and the dates appear. **No schedule yet** means no profile with a schedule covers its kind: adopt one in Admin › Standards and profiles.

## For your industry
:::industry process offshore
Inspection intervals for pressure equipment and structures are often set by regulation or your written scheme of examination: check the profile's defaults against them and set your organisation's own.
:::

## Good to know
- **Every (months)** on Details is 12 for a new {{asset}}; with a schedule in its profile it is not used: set an item's own interval in the Schedule panel when an item needs a different one.
- Marking an item **not needed** takes it out of the due dates.

## Related
- [Inspection schedule](help:admin-inspection-schedule)
- [An asset's Overview](help:asset-overview)
- [An asset's Timeline](help:asset-timeline)
