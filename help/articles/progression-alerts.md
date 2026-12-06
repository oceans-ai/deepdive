---
id: progression-alerts
title: Getting worse: progression alerts
summary: How deepdive measures each defect from visit to visit and raises an alert when one gets worse faster than usual.
area: assess
industries: all
keywords: progression, growth, getting worse, alert, defect track, same defect, rate, trend, acknowledge, dismiss, standard deviation
order: 40
edition: professional
---
## How it works
When people link a finding to the same defect at an earlier visit (in Review, **Seen before?** › **Same defect**), the findings form a **track**. Between each visit and the one before, deepdive measures what changed:
- the severity level;
- the outline's area and length, when both pictures have a scale;
- a thermal finding's ΔT;
- condition measurements that have a worse direction in your industry pack (metal loss, wall thickness, pit depth, damaged area, scour, marine growth, CP potential).

Each change gets its rate a year, from the inspections' dates.

Progression alerts come with the Professional and Enterprise editions. On Community no new ones are raised; those raised before stay as they are. Alerts from your own methods (Admin › AI › Rules) come with every edition.

## When it raises an alert
deepdive compares each change with what is usual on the same {{asset}}: the average yearly rate of that measure across the {{asset}}'s changes, and how much they vary. A change is unusual when it went the worse way faster than the average plus k standard deviations.

Until the {{asset}} has enough changes to judge by, simpler rules apply: the level went up, or it grew by a set share or more since the visit before. The alert then says "few changes yet: a simple rule".

Each alert says why, for example the change, its rate a year and the {{asset}}'s usual rate. The analysis runs again by itself when a defect is linked, or a linked finding's level, outline or measurements change. An alert that is no longer unusual closes itself.

## Where you see them
- **Home:** the attention strip shows how many {{assets}} are **getting worse**; click it for the list of alerts.
- **Review:** a linked finding's panel shows **Progression**: what changed since the visit before, and its alert.
- **Assess:** the **Getting worse** filter, the **▲ worse** flag, and **Growth alerts** in a defect's evidence.

## What you can do
- **Open the finding:** **Open** takes you to it in Review.
- {needs: edit} **Acknowledge it:** **Acknowledge** (seen and in hand). It stays acknowledged when the analysis runs again.
- {needs: edit} **Dismiss it:** **Dismiss** (not a concern). It stays dismissed.
- {needs: settings} **Change when alerts are raised:** Admin › AI › **Rules and alerts** › **Progression alerts**: k (standard deviations, 1 to start), the number of changes from which the spread is trusted (5), and the growth share used until then (50 %) › **Save**.

## Good to know
- Nothing is measured until findings are linked as the same defect; deepdive suggests earlier findings but never links them by itself.
- Growth isn't measured across a recorded repair or replacement: the track starts again from the repair.
- Alerts are for the people working on the {{asset}}; {{clients}} don't see them.

## Related
- [Assess](help:assess)
- [Sending work to maintenance and recording what was done](help:maintenance-outcomes)
