---
id: defect-classes
title: Defect classes of an inspection
summary: The classes and severity levels findings can have in one inspection, where they come from, and adding or changing one.
area: inspections
screens:
  - /dashboard/projects/:projectId/classes
industries: all
keywords: defect class, classes, feature, category, severity, severity levels, levels, interpretation key, applies to, method, profile, standard, propose, local class, falls under
order: 50
---
## What this screen is for
This tab (named as your organisation calls defect classes) lists the classes findings in this inspection can have: for each, the methods it applies to, how many findings use it, and its severity levels. Review offers only these classes.

It lists the classes for this inspection's methods (for a PAUT weld inspection, those that apply to PAUT); a class for other methods only (say a visual-only **Coating damage**) is listed under **Show the other …** above the table. Classes with findings here are always listed.

## Where they come from
An inspection made from its {{asset}}'s profile takes the profile's classes and severity scale; the banner says which profile. Each class is marked:
- **Standard:** from the profile.
- **Only in this inspection:** added here and kept here (counted under the standard class it falls under, if any).
- **Proposed addition** or **Proposed change:** waiting for your standards reviewers.
- **In the standard**, **Same as a standard class** or **Not in the standard:** what your standards reviewers decided.

## What you can do here
- {needs: edit} **Add a class:** **Add defect class** › its name, a **Description**, **Applies to** (this inspection's methods are ticked; **Other methods** shows the rest: **Visual**, **Thermal**, **X-ray**, **UT**, **PAUT**, **PEC**. It is offered only on data of those kinds) › **Add severity** and click how many levels › a **Title** and **Action** for each level › **Add**.
  - From a profile, choose **Propose it for …** (it applies here now; your standards reviewers decide whether it joins the standard) or, when allowed, **Keep it to this inspection** with why and the standard class it **Falls under**.
  - **Upload interpretation key:** a chart or table image explaining the levels.
- {needs: edit} **Change a class:** the pencil in **Severity** › change the titles and actions, add an image per level, **Add a more severe level**. Levels can be reordered or removed only while no finding uses the class: findings keep their level number.
- {needs: edit} **Delete a class:** the bin in **Actions**. If findings use it, you are asked first, and its findings go with it.
- **Find a class:** the search button, then type the start of its name.

## The first time
An inspection made from a profile has its classes already. One made with **Set up later** has none: add at least one before drawing findings in Review (Review says so when you try).

## Good to know
- When your standards reviewers have locked the profile, classes can't be added or changed in its inspections.
- **Counts as** next to each level (when shown) is the condition it counts as on dashboards; it is set by your standards reviewers in the profile.
## Related
- [Recording findings in Review](help:review-findings)
- [Inspection setup](help:inspection-setup)
