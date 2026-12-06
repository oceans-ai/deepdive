---
id: editions
title: Editions: Community, Professional and Enterprise
summary: What each edition of deepdive adds, and how to tell which one you have.
area: reference
industries: all
keywords: edition, editions, community, professional, enterprise, free, licence, features, tier, plan, upgrade
public: true
order: 20
---
## Three editions
An installation of deepdive runs one edition, for every organisation on it:

- **Community:** the free platform, for one organisation and its clients. Assets, inspections, data sets, roles and permissions by {{site}}, {{asset}} or inspection, Review, findings, the built-in first look and your own AI engines, profiles and packs, reports with sign, seal and verify, Assess, thickness, 3D models, daily weather, sensors and the API are all here.
- **Professional:** adds AI that learns from your reviews, recommendations and repairs, amending sealed reports, the standards assistant, brand kits, company sign-in, more weather and sensor work, and connections to other systems.
- **Enterprise:** adds what large organisations need: several vendors and organisations, control of who signs and who takes over, and their own records, networks and plants.

Each edition has everything the one before it has. In this help, features that need Professional or Enterprise are marked so; ask your installation's operator which edition you have. Professional and Enterprise come with a licence from Oceans.ai, which an operator adds on **Operator › Installation** ([Running the installation](help:operator-installation)); without one, an installation runs Community. To upgrade or to try Professional for 30 days, contact Oceans.ai (or ask your operator to).

## What Professional adds
- **Training on your own findings:** a detector of your own, trained on what your reviewers confirmed, on a graphics card ([Training your own models](help:ai-training)).
- **Checkers for every kind of data**, **test sets** and **learning by itself** ([The checker](help:ai-checker)). Every edition has calibration from your reviews and the checker for one kind of data.
- **Progression alerts:** told when a defect grows faster than usual ([Progression alerts](help:progression-alerts)).
- **Recommendations and repairs:** what to do about defects, approvals, work requests and what was done ([Recommendations](help:recommendations)).
- **Amending sealed reports:** change requests and new revisions ([Seal and amend](help:seal-and-amend)).
- **The standards assistant:** your own standards and procedures read into proposals for your profiles.
- **Brand kits:** reports in your clients' brands, co-branded with yours.
- **Company sign-in (SSO)** with your identity provider.
- **Extra organisations** when the licence includes them (one by default, as on Community).
- **Weather more often:** environmental data every 1, 3 or 6 hours instead of once a day.
- **A licensed weather provider:** the organisation's own (or the installation's), used before Open-Meteo.
- **After-event alerts:** {{assets}} hit by severe weather, or by a disaster reported near them, since their last inspection, with notifications.
- **Inspections proposed after severe weather:** a recommendation to inspect open defects after an alert.
- **Forecast warnings and windows:** storms, rain, waves, heat or frost forecast at {{assets}} with open defects, and good times to inspect from an inspection's capture limits.
- **Exposure ranking:** which {{assets}} have lived hardest over the last 12 months.
- **The event feed:** every kind of event by webhook and feed (Community has work-request events only).
- **Sensors at scale:** up to 500 sensors per organisation (Community: 5), readings for many sensors in one call, and MQTT intake from the organisation's own broker.
- **Operating states and alarm logs** from an {{asset}}'s control systems.
- **Higher API limits** for service accounts ([API limits](help:operator-api-limits)).

## What Enterprise adds
- **Several organisations** on one installation, up to the number the licence gives (no number: no limit).
- **Engagements:** several vendors on your {{assets}}, each seeing only what you allow; their access ends with the engagement. With staff list approval, history limits and a blind first pass.
- **Qualifications enforcement:** only qualified people sign, by the tier of the work (recording qualifications is in every edition).
- **Handovers** of an Accountable Owner's responsibilities.
- **SCIM:** your identity system adds people, gives roles and removes leavers.
- **Weather and wear:** what the organisation's defects go with in its own history of weather; forecast warnings and post-storm proposals that name the weather its history links to its open defects.
- **The audit log:** who changed access and settings, from where, and what was refused.
- **Data export:** the organisation's data written to its own storage every day or hour.
- **What changed:** an API listing every change to sites, {{assets}}, tags, inspections and findings.
- **Allowed networks** for the whole organisation (each service account's own networks are in every edition).
- **deepdive Edge gateways:** reading a plant's historians and control systems, outbound only.
- **No sensor limit**, and the highest API limits.

## Good to know
- Where a feature of a higher edition would sit, a short note says which edition has it and what it does, whom to ask about upgrading (your organisation's support contact, else your installation's) and a link to its help. Close it with the cross and only a plain one-line mention stays; people from a client organisation don't see these notes.
- Every edition shows how ready your reviewed data is for training a model of your own (Admin › AI › Your models): training itself is Professional, or a pilot run with you by Oceans.ai.
- One organisation can serve any number of {{clients}}, each with their own sign-ins, on every edition. What needs more than one organisation is several independent organisations, each with its own administrators, and a {{client}} taking over its own organisation.
- **Support from Oceans.ai:** operators ask on Operator › Installation. On Community they buy it (a support plan, setting up, moving data, the AI training pilot, importing old reports); on Professional they ask for more than the licence includes (out of hours, on site, extra hours, custom imports). Enterprise support comes with its agreement and a named contact ([Running the installation](help:operator-installation)).
- Multi-factor, sessions, service accounts and webhooks for work requests are in every edition, and so are signing, sealing and verifying reports.
- What was made or set up on a higher edition stays readable on a lower one, and some keeps working (company sign-in, engagements, brand kits in reports), but nothing new can be made with it.
- Adding or removing the licence takes effect at once for everyone on the installation; nothing is deleted when a higher edition stops.

## Related
- [Glossary](help:glossary)
- [Running the installation](help:operator-installation)
