---
id: admin-industry-packs
title: Industry packs
summary: Choose your industries, see what each pack brings, switch tools on or off per kind of asset, and add your own measurements, standards, equipment kinds and data sources.
area: admin
screens:
  - /dashboard/admin/packs
industries: all
keywords: industry packs, packs, industries, wind, solar, offshore, process, oil and gas, generic, modules, measurements, own additions, data sources, equipment kinds
order: 50
---
## What this screen is for
What your industry packs bring, the tools each kind of {{asset}} has, and what you add of your own.

## What you can do here
- {needs: settings} **Choose your packs:** under **Your packs**, tick one or more and **Save packs**. The first you choose is the **Main** one: your role names come from it. **Discard** undoes unsaved ticks.
- {needs: settings} **Switch tools on or off per kind of {{asset}}:** under **Modules for each kind of asset**, tick or untick **2D drawings**, **3D model**, **Plant layout**, **PV module scan** or **Thickness (UT)**. **Pack's choice** goes back to what the pack switches on.
- {needs: settings} **Add your own measurements:** under **Your own additions › Measurements**, **Add a measurement** › a name, the kind of value (**Number** with unit, lowest and highest; **Choice**; **Yes / no**; **Text**), which pack it is for, and **Asked for by** (words of the defect classes that ask for it first, for example "bolt, flange").
- {needs: settings} **Add your own standards:** **Add a standard** › code (for example your procedure's number) and title. They are offered with your packs' standards when a profile's references are chosen.
- {needs: settings} **Add your own kinds of equipment:** **Add a kind of equipment** › name and specifications (separated by commas, a unit in brackets, for example "Range (Nm), Accuracy").
- {needs: settings} **Add your own data sources:** **Add a data source** › name and type (**Images**, **Thermal images**, **Video**, **X-ray**). They are offered as a data set's Source in Review.
- {needs: settings} **Save your additions:** **Save additions**.

## The first time
A new organisation has the **Generic** pack. The guided setup (Home › First steps › **Guided setup**) asks for your industries first; you can change them here at any time.

## What a pack brings
Each pack brings its kinds of {{asset}} and their words, role names, qualification types, library profiles, finding measurements, the standards its work is informed by, report sections and a starting report template, equipment kinds and data sources. Your own additions sit on top and never change the packs.

:::industry wind
**Wind:** wind turbines (on and offshore, floating too), met masts and subsea cables. Measurements such as distance from root, blade side, chord position, damaged area, lightning receptor intact, and the subsea set (wall thickness, CP potential, marine growth, scour depth …). Report sections per blade and a blade damage register.
:::
:::industry solar
**Solar:** solar PV blocks and inverter stations, with the plant layout and the PV module scan switched on for blocks. Measurements such as ΔT, irradiance at capture, module temperature and affected cells. A thermal findings section and a section per string.
:::
:::industry offshore
**Offshore:** platforms and topsides, jackets, substations, flares, pipelines, risers, subsea structures and cables. Measurements such as wall and nominal thickness, metal loss (worked out), pit depth, CP potential, marine growth, elevation and clock position. Anomaly register, wall thickness and cathodic protection sections.
:::
:::industry process
**Oil & gas and process:** process units, pressure vessels, storage tanks, piping systems (flares and pipelines too). Measurements such as CML, wall and nominal thickness, metal loss, pit depth, tmin and insulation; specification fields for design and service; starting report templates for vessels, piping and tanks.
:::
:::industry generic
**Generic:** general assets, vessels, bridges, towers and buildings, with a neutral General asset profile. Width and depth measurements, as every pack has.
:::

## Good to know
- Switching a module off hides the tool and stops new work in it; nothing already recorded is removed. A module that needs another (the PV module scan needs the plant layout) can't be on without it.
- For a {{client}}'s {{asset}}, the {{client}}'s own module choice wins, then yours, then the pack's.
- Your own measurements are checked like a pack's, show in the finding panel, in reports and in the findings export with their unit.
- Packs name the standards their work is **informed by**; deepdive never says your work complies with them, and includes no copies of them.

## Related
- [Standards and profiles](help:admin-profiles)
- [Roles and people](help:admin-people-roles)
- [Equipment](help:admin-equipment)
