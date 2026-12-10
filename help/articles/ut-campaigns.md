---
id: ut-campaigns
title: UT campaigns beside visual inspections
summary: Record a thickness survey as an inspection of its own, so it adds to the asset's condition without hiding the last visual inspection.
area: inspections
industries: process, offshore
keywords: UT campaign, thickness survey, inspection type, external inspection, internal inspection, condition, latest inspection, new inspection
order: 44
---
## How deepdive reads an {{asset}}'s condition
An {{asset}}'s condition (on its overview, on Home and in the roll-ups) comes from the **latest inspection of each inspection type** together: the last external inspection, the last internal inspection, the last thickness survey, and so on. A newer inspection of one type doesn't hide the findings of another.

So a UT campaign is best recorded as **its own inspection**, with its own inspection type, rather than added to a visual one.

## Record a UT campaign
1. {needs: edit} Open the {{asset}} › start a new inspection. Under **What kind of inspection?** choose the inspection type for thickness work, for example **Thickness survey** (the library's profiles for process piping, pressure vessels and atmospheric storage tanks have one).
2. Give it its date: every reading in it takes the inspection's date, which is what the corrosion rates are worked out from.
3. Open its **Thickness** tab and import or type in the readings ([Importing UT readings](help:thickness-import)).

If your profile for that kind of {{asset}} has no such type (one adopted from an older library version, say: take the library's newer version, or add one):

- {needs: standards} **Add a thickness inspection type:** Admin › Standards and profiles › the profile › **Inspection types**.

## Why the type matters
- **Condition:** the campaign's findings (if any) count beside the last visual inspection's, not instead of them.
- **Assess:** "new" and "not seen at the last visit" compare visits of the same inspection type, so a UT campaign doesn't make the defects seen at the external inspection look gone.
- **Schedule:** each inspection type can have its own interval in the inspection schedule.

## Good to know
- An inspection made with **Custom** has no inspection type. One that holds UT readings and no findings counts as a thickness inspection of its own, so it doesn't hide the last visual inspection's findings either; a type still gives it a schedule interval.
- The readings themselves belong to the {{asset}}'s CMLs, whatever the inspection type: the {{asset}}'s **Thickness** tab shows them all.

## Related
- [Thickness (UT, PAUT and PEC readings)](help:thickness)
- [Assess](help:assess)
