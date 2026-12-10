---
id: inspection-setup
title: Inspection setup
summary: An inspection's name, dates, standards, equipment, methods and their settings, scope and documents, and deleting it.
area: inspections
screens:
  - /dashboard/projects/:projectId/details
industries: all
keywords: setup, details, inspection name, date, methods, settings, capture limits, standards applied, client specification, equipment, scope, certificate, documents, profile used, delete inspection
order: 20
---
## What this screen is for
The **Setup** tab holds what the inspection is: its name and dates, the standards it applies, the equipment planned, its methods and their settings, its scope and documents.

## What you can do here
- {needs: edit} **Rename it or change its dates:** **Name**, **From** and **To (optional)**, then **Save**. A name another inspection of the {{asset}} already has is refused.
- {needs: edit} **Pick a good day:** for an inspection not yet done, the forecast shows the next 7 days' windows within the capture limits; choose one to set **From**.
- {needs: edit} **Say which standards it applies:** tick them under **Standards applied** (those marked "always" come with the profile). **Add the client's specification** adds a code and title of your own. They can't change once the inspection is sealed.
- {needs: edit} **Plan the equipment:** tick items of your organisation's equipment register under **Equipment (optional)**. A calibration that is due or overdue is marked. Each data set also records the equipment that took it.
- {needs: edit} **Add or remove a method:** tick it under **Methods** (at least one): **Visual**, **Thermal**, **X-ray**, **UT**, **PAUT**, **PEC**. Its settings appear under **Settings** (UT, PAUT and PEC have none). The methods decide which defect classes the **Defect classes** tab lists first. An inspection made before 1.0.3 for UT or PAUT work was saved as visual: tick its real methods here, and set its scan data sets' type to **PAUT / UT scans** in Review.
- {needs: edit} **Set the capture limits and method settings:** under **Settings**, one group per method. Values left empty use the profile's. See [Capture conditions](help:capture-conditions).
- {needs: edit} **Write the scope and add documents:** under **Scope and documents**: **Project Scope**, **Certificate** (images only) and **Other Documents**, each with **Include in report**.
- **Open the profile it was made from:** **Profile used** links to the profile and the version the inspection recorded.
- **Undo changes** puts the form back as it was saved.

## The first time
A new inspection's Setup shows what was chosen when it was made: its kind, methods, the profile and its version. Nothing else needs to be filled in before you upload data; add the scope and standards before you make the report.

## For your industry
:::industry solar
Solar: the thermal settings compare each module with the modules around it; its difference sets the severity level. Left empty, the rule set of the profile applies.
:::

## Good to know
- **Delete this inspection** at the foot of the page works only while nothing has been added to it, and only for its creator or an organisation owner or admin.
- The **Kind** is fixed once the inspection is made.

## Related
- [An inspection and its tabs](help:inspection-tabs)
- [Capture conditions and good times to inspect](help:capture-conditions)
- [The inspection team](help:inspection-team)
