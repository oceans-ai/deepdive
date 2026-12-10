---
id: assess
title: Assess (deciding about each defect)
summary: Every defect of an asset over its visits, with all the evidence, in one place to decide what to do about it.
area: assess
screens:
  - /dashboard/assets/:assetId/assess
industries: all
keywords: assess, defect, case, evidence, decide, triage, getting worse, came back, turbine map, plant map, by place, one job
order: 10
---
## What this screen is for
{{Asset}} › **Assess** shows each defect of the {{asset}} as one **case** over time: the same defect at every visit, from every method, with everything known about it. It is where whoever decides what to do about a defect looks, recommends and follows the work through.

A CML whose wall is thinning toward its tmin is a case too: **Wall thinning (UT)**, when it is at or below tmin or has under two years of life left at its rate. Its readings are its history, visit by visit (UT and PAUT, each labelled), and it takes a recommendation like any defect.

A CML whose latest **PEC** screening asks for UT follow-up (a wall under 90 % of the nominal, or at tmin), and whose wall hasn't been measured with UT or PAUT since, is a case too: **Wall loss indicated (PEC)**, saying "measure the wall here with UT". Its PEC readings are its history. Once a UT or PAUT reading at the same or a later visit measures the wall, the case goes, and the measured wall speaks for itself.

## What you can do here
- **See the most urgent first:** the list on the left starts with the worst condition now, then those getting worse, then new ones, those seen by two methods, and those with no decision yet. Defects not seen at the last visit come last.
- **Show defects, thickness or both:** the **Show** chips **Defects** and **Thickness (UT, PEC)** at the top; your choice is kept.
- **Filter the list:** **All**, **Getting worse**, **New**, **Severe**, **Needs review** (not reviewed yet, or only an AI's proposal), **No decision yet**, **Came back** (seen again after its recorded repair), **Not seen last visit** and **Not placed**. Each shows how many it has. The buttons under them narrow it to one part of the {{asset}}.
- **Read a case's flags:** **▲ worse** or **▼ better** than at the visit before, **new**, the methods that saw it (e.g. visual + thermal), **AI only**, **not reviewed**, **not seen last visit**, **came back**, how many visits saw it, and its decision.
- **See where the defects are:** the middle panel (see [For your industry](help:assess#for-your-industry)). When the {{asset}} has a 3D model, **3D model** shows its tags on it, each in the colour of its worst case shown (grey with none; a click opens that case), and findings placed on the model.
- **Go back in time:** with more than one visit, the **As at** slider shows each defect as it was at that visit; a hollow pin means it wasn't recorded then.
- **Look at the evidence:** choose a defect. The right panel shows **Over the visits** (its level at each visit, and whether it was checked), **Pictures** (each finding's picture with its outline; a click opens it in Review), **Other pictures of this place** (from every visit, cropped to the place and outlined in blue), **What the class says** (the class's description, the level's description and action, and the standard it is from), **Since it was first seen** (repairs, replacements, maintenance, storms) and **Growth alerts**. When the defect's tag is a CML, or has CMLs inside it, **UT at this place** gives their readings over every visit, tmin, the rate and the remaining life.
- {needs: edit} **Recommend what to do:** under **What should be done?** choose the **Action**, **When** and **Why**, then **Recommend**. The form starts from what the class's level says. See [Recommendations](help:recommendations).
- {needs: edit} **Recommend one job for several defects:** tick them in the list, then **Recommend one job** (at least two). Add a **Scope** (e.g. "Blade A leading edge, 10–20 m") and **Recommend**. **Clear** unticks them.
- **Decide a recommendation:** **Approve** or **Reject** a proposed one, if you may approve on this {{asset}}. See [Who decides](help:decisions-and-accountable-owner).
- {needs: edit} **Follow the work:** **Sent to maintenance**, **Work started**, **Defer** (with why) and **Record what was done**. See [Maintenance](help:maintenance-outcomes).

## The first time
Assess is empty until the {{asset}}'s inspections have findings: it says so. Record findings in an inspection's Review first. A defect seen at several visits becomes one case only when people link it: in Review, under **Seen before?**, **Same defect**. Until then each finding is its own case.

## For your industry
:::industry wind
Wind: the middle panel is the **Turbine map**: the turbine drawn flat, with the three blades by distance from the root (leading edge on top, trailing edge below), the tower by height and the nacelle. Each defect is a pin in its condition's colour. The sizes come from the turbine's 3D model, else they are estimated from the farthest finding. The part buttons are **Whole turbine**, **Blade A**, **Blade B**, **Blade C**, **Tower**, **Nacelle** and **Not placed**. A defect is placed by its finding's blade, distance from root and side, or tower height, or nacelle location: set them in Review (a photo's place on the blade, or the 3D model). **Other pictures of this place** finds the photos placed at the defect's distance from the root (give or take 3 m), and those that see it from the turbine's 3D model.
:::
:::industry solar
Solar: when the plant has a plant layout, the middle panel is the **Plant map**: each module with a defect, in the colour of its worst as at the visit chosen. Click a module for its most urgent defect, and again for the next. Defects not on a module are under **By place**, where the modules are grouped by station. **Other pictures of this place** shows every picture placed on the layout that sees the defect's module, cropped around it, and the visual twin of each thermal picture.
:::
:::industry offshore process generic
Other {{assets}}: the middle panel is **By place**: each tag (and each jacket member or module) with its worst condition and a pin per defect. A defect is placed by its finding's tags, or on a jacket by its member, face and elevation, on a substructure by its elevation and clock position. The part buttons start with **Everywhere**.
:::

## Good to know
- "New" and "not seen at the last visit" compare visits of the same inspection type, so a thickness campaign or a tower-only visit doesn't make other defects look gone. See [UT campaigns](help:ut-campaigns).
- Another view of the same defect (marked as a duplicate in Review) is counted once.
- A client sees only the findings people stood behind, and only decided recommendations. Growth alerts are for the people working on the {{asset}}.
- Crops of other pictures are cut from the full-resolution originals in the background; the panel fills in as they are made.

## Related
- [Recommendations](help:recommendations)
- [Sending work to maintenance and recording what was done](help:maintenance-outcomes)
- [Getting worse: progression alerts](help:progression-alerts)
- [Who decides: the Accountable Owner and approvals](help:decisions-and-accountable-owner)
