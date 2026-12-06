---
id: admin-overview
title: The Admin area
summary: What each Admin page holds, who sees it, and the order to set things up on a new platform.
area: admin
industries: all
keywords: admin, administration, settings, organisation settings, setup, configuration
order: 1
---
## What the Admin area is for
Admin holds what your organisation sets up once and changes rarely: who is in it and what they may do, how people sign in, your industries, your standards and profiles, and how reports look. The day-to-day work (assets, inspections, review, reports) stays outside it.

Organisation admins and the people who keep your standards see **Admin** in the top bar. Each page checks again who may change what, so others who open a link to it can read but not change it.

## The pages
| Group | Page | What it holds |
|---|---|---|
| Organisation | **Organisation** | How you work (where Home starts), what clients see, environmental data |
| | **People and roles** | Roles and people, Accountability, Handovers, Qualifications, Engagements |
| | **Sign-in and security** | Company sign-in (SSO, SCIM), multi-factor and sessions, the audit log, and the integration tabs |
| | **Clients and sites** | The organisations and places you work for |
| Industry setup | **Industry packs** | Your industries, the tools each kind of {{asset}} has, your own measurements, standards, equipment kinds and data sources |
| | **Standards and profiles** | How each kind of {{asset}} is inspected and reported |
| | **Standards documents** | Your procedures and clients' specifications, read for the standards assistant |
| | **Standards values** | Where the values that judge findings come from |
| | **Inspection schedule** | How often each kind of {{asset}} is inspected and maintained |
| | **Measurement limits** | Limits and warnings for condition measurements; thickness assessment rules |
| | **Sensors and data feeds** | Readings from your historian, SCADA and condition monitoring |
| | **Equipment** | Drones, cameras and meters, with their calibration |
| Reports | **Report templates**, **Standard blocks**, **Brand kits** | How reports look and what they always say |
| AI | **AI** | Engines, models, rules and sharing |

A number beside **Standards and profiles** counts changes proposed from inspections waiting for review; beside **Equipment**, items whose calibration is due within 30 days or out of date.

Long pages show one section at a time as tabs; the tab is part of the address (for example `#qualifications`), so you can link to it.

## Setting up a new organisation, in order
1. **Industry packs:** choose your industries; the first is the main one.
2. **People and roles:** invite your team and give them roles.
3. **Standards and profiles:** add a library profile for each kind of {{asset}} you inspect and make it yours. deepdive comes with no copies of standards: you bring your own procedures and values (see [Bringing in your own standards](help:admin-own-standards)).
4. **Clients and sites**, then your {{assets}}.
5. **Report templates:** start one from a starting template.

## Related
- [Roles and permissions](help:admin-roles-permissions)
- [Industry packs](help:admin-industry-packs)
- [Standards and profiles](help:admin-profiles)
