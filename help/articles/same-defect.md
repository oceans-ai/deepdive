---
id: same-defect
title: The same defect across inspections
summary: Link a finding to the same defect at earlier visits, from Review or Compare, to follow how it develops.
area: review
industries: all
keywords: same defect, link, track, earlier inspection, seen before, defect history, progression, follow a defect, not the same, suggestion
order: 50
---
## Why link them
A defect found again at the next visit is the same defect, not a new one. Linking the two findings lets deepdive show the defect's history, measure how fast it grows, warn when it gets worse faster than usual, and report it as worse, the same or better.

Nothing is linked by itself: deepdive suggests, a person decides.

## In Review: Seen before?
When a finding has likely matches at earlier inspections of the {{asset}}, the finding panel shows **Seen before?**: each earlier finding's date and class, why it matches (the same module, the same place on a blade, a tag in common …) and how alike they are.
- {needs: edit} **Same defect** links them.

Once linked, the panel says "Linked with the same defect at earlier visits", and **Defect history** lists the defect at each inspection, oldest first.

## In Compare: tag by tag
1. Open the **Compare** tab, choose the earlier and later inspections, then **Tag by tag**.
2. Choose a tag: both inspections' images and findings at it show side by side.
3. Under a later finding, a suggestion may say "Same as … earlier?": {needs: edit} **Yes, same defect**.
4. Or choose a finding on each side, then {needs: edit} **Same defect** in the bar that appears.

A linked finding says "Same defect as … earlier" (or later); {needs: edit} **Not the same** undoes the link.

## Good to know
- Suggestions come only from inspections you can see, at most three per finding, and look for the same class (or standard class) at the same place.
- Reports compare findings with the previous sealed inspection by their tags and class, whether or not they are linked.

## Related
- [Comparing two inspections](help:compare-inspections)
- [Progression alerts](help:progression-alerts)
- [Recording findings in Review](help:review-findings)
