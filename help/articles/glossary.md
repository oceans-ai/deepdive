---
id: glossary
title: Glossary
summary: The words deepdive uses, from organisation and asset to defect class, Accountable Owner and sealed report.
area: reference
industries: all
keywords: glossary, terms, definitions, words, vocabulary, meaning, what is
public: true
order: 10
---
Your organisation can rename some of these (a "turbine" for an asset, "wind farms" for sites); the screens then use its words.

## People and organisations
- **Installation:** one copy of deepdive, on a company's own servers or as a hosted service.
- **Operator:** someone who runs the installation: sets organisations up and invites each one's first administrator. Operators don't see organisations' data.
- **Organisation:** a company on the installation, with its own people, roles, settings, standards and profiles. It either owns {{assets}} or inspects {{assets}} for others.
- **Client:** for an organisation that inspects for others, a company it works for. Its {{sites}} and {{assets}} are kept under it.
- **Member:** someone in an organisation, as an **employee**, a **contractor** or a **guest** (someone shared on some {{sites}}, {{assets}} or inspections only).
- **Role:** what someone may do (see, add and edit data, review, approve and sign, invite people, run the settings), given for the whole organisation or for one {{site}}, {{asset}} or inspection. Each organisation names its own roles.
- **Engagement:** the agreement letting a service provider's people work on a client's {{assets}}: which ones, what they may do, and for how long.
- **Accountable Owner:** the one person who answers for a scope (the organisation, a {{site}} or an {{asset}}), with deputies who help. The nearest one decides on change requests.
- **Qualification:** a certificate someone holds; signing some work can need a verified one.

## Assets and their parts
- **Site:** a place where {{assets}} are (a wind farm, a solar plant, a refinery, a field).
- **Asset:** something that is inspected: a turbine, a solar block, a pressure vessel, a jacket. Each has a **type** (asset class), which decides its profile and tools.
- **Tag:** a part of an {{asset}} or a place on it (a blade, a module, a nozzle, a member), in a tree. Photos, findings, readings and sensors are put at tags.
- **CML:** a condition monitoring location (also called a TML): a tag where wall thickness is measured by UT, with its nominal and minimum thickness.
- **Sensor:** a source of readings on an {{asset}} or a tag, with its limits and alarms.

## Inspections and what they find
- **Inspection:** one visit or campaign on one {{asset}}, with its team, data sets, findings and reports.
- **Data set:** a set of data from one inspection: photos, thermal images, video, X-ray, PAUT / UT scans, of one source and camera.
- **Finding:** something recorded on a photo, video, model or tag: a defect, with its class, severity and measurements. People make findings, and AI proposes them for people to check.
- **Inspection method:** how data was taken and defects found: **Visual**, **Thermal**, **X-ray**, **UT** (ultrasonic thickness), **PAUT** (phased array UT: weld scans and corrosion maps) or **PEC** (pulsed eddy current: wall screening through coating or insulation). An inspection uses one or more; each defect class applies to some; each finding records the one it was marked with.
- **Defect:** the same damage over time: findings linked across visits (and across methods, such as thermal and visual) are one defect.
- **Defect class:** the kind of defect (crack, corrosion, leading-edge erosion, hotspot …), from the {{asset}}'s profile.
- **Severity level:** how bad a finding is, on the profile's scale; each level maps to a condition (none, minor, moderate, severe) and can carry the action it calls for.
- **Measurement:** a value recorded on a finding or a tag (a length, a depth, a temperature, a thickness), judged against limits.
- **Recommendation:** what to do about a defect (monitor, repair, replace …), with urgency and reason, decided by someone allowed to; it can go on to maintenance as a work request.
- **Daily report:** an inspection's report of one day: crew and hours, safety, the day's findings.

## Standards and setup
- **Industry pack:** a set for one industry (Wind, Solar, Offshore, Oil & gas and process, Generic): its types of {{assets}}, profiles, measurements, report sections, role names, equipment and data sources.
- **Profile:** for one type of {{asset}}, how it is inspected: its parts, defect classes, severity scale and inspection types. You start from the library's and make it your own.
- **Module:** a tool switched on per type of {{asset}}: 2D drawings, 3D model, plant layout, PV module scan, thickness.
- **Standards:** the standards and procedures an inspection follows, and the values that judge its findings.
- **Equipment register:** the organisation's drones, cameras and meters, with their calibration.

## Reports
- **Report:** an inspection's report, made from a template and the inspection's data, signed and issued.
- **Sealed report:** once an approver has signed and the report is frozen, the inspection is sealed as a revision: its findings and report can't change. A **change request** asks for a change; if its Accountable Owner accepts, an **amendment** makes the next revision.
- **Verification code:** printed on an issued report (with a QR code), to check online that a copy is genuine and current.
- **Template, standard block, brand kit:** how reports look; sections written once and reused; a client's logo, colours and fonts.

## The platform
- **Edition:** Community, Professional or Enterprise: what the installation offers ([Editions](help:editions)).
- **Service account:** an account for a script or another system to use the API, with what it may do.
- **Webhook:** a message deepdive sends to another system when something happens.

## Related
- [deepdive in ten minutes](help:getting-started)
- [Editions](help:editions)
