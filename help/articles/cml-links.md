---
id: cml-links
title: UT readings at photos and findings
summary: Link a finding or a photo to a CML so the defect seen and the wall loss measured there meet in one place.
area: inspections
industries: process, offshore
keywords: CML link, TML, UT at this place, finding, photo, corrosion, wall loss, tag, trends, review
order: 42
---
## How it works
A CML is a tag of the {{asset}}. A finding or a photo at that tag (or at a tag above it) shows the CML's UT readings next to it, so what was seen on the surface and what was measured through the wall are read together.

## Link a finding to a CML
- {needs: edit} **Pick its CML:** in Review, on the finding, the **CML / TML** measurement › **Pick a CML…** › choose it in the tree of the {{asset}}'s CMLs. It records the CML and puts the finding at that tag.
- {needs: edit} **Or tag it:** any tag picker on the finding (**Add a tag…**), choosing the CML or the component it is on.

## Link a photo to a CML
- {needs: edit} **Tag it:** in Review's image panel, **Add a tag…** › the CML.
- {needs: edit} **Or place it:** link the photo to the CML's label on a drawing or on the 3D model; its findings are then at that tag too.

## What you see
- **UT at this place** on the finding, and **UT at this photo's place** on the photo: each CML at its tags and under them (a finding at a nozzle shows the nozzle's CMLs), with its latest reading, tmin, the higher of its corrosion rates, its remaining life, and a small chart of its readings over the inspections. The reading of the photo's or finding's own inspection is marked. A CML screened with **PEC** has a line of its own under it (**PEC 84 % (8.4 mm avg, date)**, and **UT follow-up** when it asks for one): an average wall through insulation, not used in the rates. **Thickness** opens the {{asset}}'s Thickness tab.
- **Timeline › Trends:** a CML's readings are wall thickness at that tag, with its tmin as the limit and the date it would be reached, beside its findings' measurements.

## The first time
Nothing shows until the {{asset}} has CMLs with readings: import them first ([Importing UT readings](help:thickness-import)). CMLs made by the import are tags under their components; when your drawings or 3D model already have labels for the CMLs, pick those tags for the rows while importing, so photos placed at the labels find the readings.

## Good to know
- A finding's wall-thickness measurement isn't filled in from its CML's reading; enter it if you need it on the finding.
- A finding doesn't take on its photo's own tags (only those from drawing and model links): tag the finding too.
- Up to 12 CMLs are shown at one place.

## Related
- [Thickness (UT, PAUT and PEC readings)](help:thickness)
- [Importing UT readings](help:thickness-import)
