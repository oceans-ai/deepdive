---
id: compare-inspections
title: Comparing two inspections
summary: Two inspections of the same asset side by side: what changed overall and at each tag, images zoomed together, drawings and 3D models.
area: review
screens:
  - /dashboard/projects/:projectId/compare
industries: all
keywords: compare, change, earlier, later, before and after, tag by tag, worse, better, new, resolved, side by side, drawings, 3D models, photogrammetry, rule set
order: 60
---
## What this screen is for
**Compare** puts this inspection beside another inspection of the same {{asset}}, to see what changed and to link the same defect at both visits.

## What you can do here
- **Choose what to compare:** **Compare** (the earlier inspection) **with** (the later one); the arrows swap them. **Method** narrows to one method when both have several.
- **See the whole inspection:** **Whole inspection** shows each inspection's images, findings and counts by condition, a table **By class** (earlier, later, the change), how many defects are followed from earlier to later, and a table **By tag** with each tag's condition then and now and the change, and for a CML (or a tag with CMLs inside it) its UT then and now. A CML whose wall got thinner by more than the measurement's scatter (0.15 mm), or reached tmin, counts as **Worse**, like a worse finding. **Only changes** hides the tags that didn't change. Click a tag to compare it tag by tag.
- **Look tag by tag:** **Tag by tag**, then choose a tag (or step with the arrows). Each side shows the UT at the tag (that inspection's own reading first, the latest beside it), its images at the tag and its findings; **Zoom together** keeps both images at the same zoom.
- **Show or hide kinds of data:** the **Show** chips (**Images**, **UT**) at the top turn each kind on or off; your choice is kept for next time. In **Drawings & models**, a chosen tag's bar also gives its UT then and now.
- {needs: edit} **Link the same defect:** accept a suggestion (**Yes, same defect**), or choose a finding on each side › **Same defect**. **Not the same** undoes a link. See [The same defect across inspections](help:same-defect).
- **See it on drawings and models:** **Drawings & models**, then **2D drawings** or **3D models**: each tag coloured by each inspection's worst finding at it. Choose a tag on either side to see both, then **Compare tag by tag**.
- **Compare the inspections' own 3D models:** **Photogrammetry** shows on each side the models made from that inspection. **Move together** works when both models share coordinates.

## The first time
With only one inspection of the {{asset}}, it says "there is nothing to compare it with yet". Tags show in **Tag by tag** once either inspection has images, findings or UT readings at them, so link images and findings to tags in Review first.

## For your industry
:::industry solar
Solar: when the thermal data sets were judged under different rule sets, a note says so: a change of severity may come from the rules rather than the plant. Judge one again under the other's rule set (Review › the data set's **Scan results**) to compare like with like.
:::

## Good to know
- While you work on a blind first pass, earlier inspections are hidden until you choose **Compare with earlier inspections**.
- The {{asset}}'s own Compare tab compares any two dates across all its inspections.

## Related
- [The same defect across inspections](help:same-defect)
- [Review](help:review)
