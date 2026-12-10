---
id: review-findings
title: Recording findings in Review
summary: Outline a defect, give it a class and severity, measurements and tags, review and check it, and read what is known about its place.
area: review
industries: all
keywords: finding, anomaly, defect, annotation, outline, polygon, rectangle, severity, class, note, measurement, CML, TML, tag, reviewed, checked, second person, UT at this place, sensors here, defect history, other views, main view, assigned to, scale, measure
order: 30
---
## Draw the finding
1. {needs: edit} Choose a tool above the image: **Rectangle** (R), **Polygon (irregular shape)** (P), **Circle** (C), **Line** (L) or **Point** (O).
2. Draw around the defect. The finding is saved at once and opens on the right.
3. Move it later with **Select and move** (V); delete it with the bin or the Delete key.

A new finding gets the class you used last (on a thermal image, the hot-spot class when there is one), with no severity yet. Only the classes that apply to the kind of data are offered: thermal classes on thermal images, visual ones on photos, PAUT ones on PAUT / UT scans. A finding records the method of the data it is on (PAUT for a weld indication marked on a scan).

## Describe it
In the finding panel on the right, changes save as you make them:
- {needs: edit} **Defect class:** the inspection's classes. A finding whose class doesn't fit the kind of data it is on is flagged, and **Class doesn't fit** in the list's quick filters finds them all.
- {needs: edit} **Severity:** the class's levels, each with its title and action; press 1–9 as a shortcut. "Not set yet" until you choose.
- {needs: edit} **Note:** what you see, its extent, anything for the reviewer.
- {needs: edit} **Assigned to:** someone on the team to follow it up.
- **Measured:** the outline's length or area, in millimetres once the image's scale is known, else in pixels.

## Measurements
When the {{asset}}'s industry pack (or your organisation) defines measurements for the class, they appear under **Measurements**: numbers with units, choices, yes / no. Those the class asks for come first; **More measurements (n)** shows the rest. Every pack has the weld indications' measurements of ultrasonic weld inspection (PAUT, TOFD, manual UT): **Indication length**, **Through-wall height**, **Depth below surface** and **Amplitude (% FSH)**, asked for by classes such as lack of fusion, porosity, slag or a weld indication. A value marked "photo" or "3D" was worked out from where the photo looks on the {{asset}} or from its 3D model; type your own to replace it.

{needs: edit} **CML / TML:** when the {{asset}} has CMLs (thickness locations) as tags, the CML field is a picker of the tag tree: choosing a CML records it and puts the finding at it, so its UT readings show under the finding.

## Tags
- {needs: edit} **Add a tag…** links the finding to a part of the {{asset}} (it also takes its image's tags). The × on a chip removes one.
- **Sensors here, at capture:** the sensors at the finding's tags and the parts they are in, with their reading at the moment the image was taken.
- **UT at this place:** the CMLs at the finding's tags and under them, with their readings over the inspections, tmin, the corrosion rate and remaining life; this inspection's reading is marked. A CML's PEC screening shows on a line of its own, apart from the rates.
- **Operations before it was found:** what the {{asset}} was doing and the alarms on its part since the inspection before (when its operating data is sent to deepdive).

## Review and check
Each finding has a **Review** status:
- **Not reviewed:** no one has stood behind it yet (AI proposals start here).
- **Reviewed:** a person has looked at it. A finding you draw yourself starts as Reviewed.
- {needs: edit} **Checked:** reviewed, and checked by a second person. Ask a colleague to go through the reviewed findings and set Checked.

Images have the same statuses (under **Review** in the image's details): **Reviewed** means every defect on the image is marked, so the AI may also learn what isn't there.

## The same defect in other images and visits
- **One defect seen in n images:** when a scan files one defect seen in several overlapping images, it is counted once, under its **main view**; the panel links its other views. A finding seen on an image but filed on another shows under **Seen here, filed on another image**, dashed on the image.
- **One defect with a finding by another method:** a hot spot and the visible damage behind it, for example, are linked and listed together.
- **Seen before?** suggests findings of the same class at the same place in earlier inspections; **Same defect** links them. See [The same defect across inspections](help:same-defect).
- **Defect history:** the same defect in every inspection it is linked in, oldest first, with how it changed, and the weather since it was first seen. **Compare this tag with another inspection** opens Compare.
- **Progression:** what changed since the visit before, and any alert that it is getting worse faster than usual ([Progression alerts](help:progression-alerts)).

## Measuring
1. Choose **Measure** (M) and draw a line across something. The length shows above the image.
2. {needs: edit} If you know its real length, type it in mm and **Set scale** (or **Correct the scale**): measurements on the image then use it.
3. {needs: edit} Give it a name and **Save on the image** to keep it; saved measurements show as chips above the image.

Scales worked out from the drone's height and camera are broad figures, not a survey: measure something of known length to correct them.

## Good to know
- What a client sees: by default only findings a second person **Checked**; your organisation can choose to show reviewed ones too. Never a finding no one reviewed.
- An AI proposal no one confirmed isn't counted in reports, exports or the {{asset}}'s condition.

## Related
- [Review](help:review)
- [AI proposals in Review](help:review-ai-proposals)
- [Defect classes of an inspection](help:defect-classes)
- [Thermal findings](help:thermal-findings)
