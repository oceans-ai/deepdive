---
id: review
title: Review
summary: The Review screen of an inspection: its data on the left, the image or video in the middle, details on the right, and the tag history below.
area: review
screens:
  - /dashboard/projects/:projectId/review
industries: all
keywords: review, images, photos, video, findings, annotate, annotation, viewer, filters, views, data sets, tags, time, to review, keyboard shortcuts, tag history
order: 10
---
## What this screen is for
Review is where an inspection's data is looked at and its findings recorded: every image and video of the inspection, the tools to outline and measure defects, and each finding's class, severity and review.

## How it is laid out
- **Left, the data:** **Upload**, the view chooser (**All data**, or a saved view), quick filters, and the list. The list can be grouped by **Data sets**, **Tags**, **Time**, or **To review** (the order that teaches the AI most: the images whose candidates your checker is least sure of first).
- **Middle, the image or video:** the drawing tools above it, **Run AI**, and the previous / next buttons with "n of m".
- **Right, the details:** **Details** (the image's review and findings, or the chosen finding), **Comments** and **History**.
- **Bottom, Tag history:** follow a tag across the {{asset}}'s inspections: each inspection's condition at the tag and its images there. Fold it with the arrow.

## What you can do here
- **Find what to look at:** the quick filters **Not reviewed**, **With findings**, **Severe**, **AI to confirm**; **More filters** for the kind of item, review, findings, condition, class, tag and capture dates. Filters show as chips; **Clear** removes them.
- {needs: edit} **Save a filter as a view:** **Save as a view**, a name › **Save**. Tick **For all inspections** to offer it on every inspection of your organisation. Views can be used in reports.
- {needs: edit} **Record a finding:** choose a tool and draw on the image. See [Recording findings in Review](help:review-findings).
- {needs: edit} **Mark an image reviewed:** under **Review**, **Not reviewed**, **Reviewed** or **Checked**; or **Mark reviewed, next** (Shift+Enter) when every defect on it is marked.
- {needs: edit} **Measure:** the ruler tool; set the image's scale from something of known length. See [Recording findings in Review](help:review-findings#measuring).
- {needs: edit} **Take a snapshot of an area:** the crop tool makes a new image of the part you outline, kept with the original.
- {needs: edit} **Run AI** on this image, this data set or the whole inspection. See [AI proposals in Review](help:review-ai-proposals).
- **Comment on an image or finding:** the **Comments** tab on the right. Type @ to mention someone.
- **See a thermal image and its visual twin:** **Thermal**, **Visual** or **Side by side** above the image, for paired data sets.

## Keyboard shortcuts
| Key | Does |
|---|---|
| V, R, P, C, L, O | Select and move, Rectangle, Polygon, Circle, Line, Point |
| M, S | Measure, Snapshot of an area |
| ← → | Previous, next item |
| 1–9 | Severity level of the chosen finding |
| Delete | Delete the chosen finding |
| Esc | Cancel drawing, then back to Select |
| Shift+Enter | Mark reviewed, next |

## The first time
A new inspection shows "No data yet. Upload images or videos, or drop them here." Upload a data set ([Uploading data](help:upload-data)), and make sure the inspection has defect classes (its Defect classes tab) before you draw: without them a finding can't be saved.

## For your industry
:::industry solar
Solar: placed images can be turned so the plant's rows point the same way on screen (**Align to the plan**), and a finding on a module links to its **Module card** on the Plant map. See [Thermal findings](help:thermal-findings).
:::
:::industry wind
Wind: **On the turbine** shows where a photo looks on a blade or the tower, or a zoom photo's grid, and lets you say it for photos placed by hand.
:::

## Good to know
- **Photos that show people:** in Details, tick **Shows people**: the photo is held back from clients and reports. **Blur people…** opens it: drag a box over each person, then **Blur**; every copy of the photo is blurred there (its time, place and camera kept) and the hold lifts. It can't be undone, and a sealed inspection's photos can only be held back.
- The inspection's Owners and Editors who aren't read only can draw, change findings, upload or run AI, and so can people whose roles in your organisation let them add data there (an Inspector, say), though not on its team; everyone else sees Review read only, and so does a team member made read only.
- The address keeps the item and the finding, so a link opens the same image and finding for someone else.
- A sealed inspection can't be changed; see [Sealing and amending an inspection](help:seal-and-amend).

## Related
- [Uploading data](help:upload-data)
- [Recording findings in Review](help:review-findings)
- [The same defect across inspections](help:same-defect)
- [Comparing two inspections](help:compare-inspections)
