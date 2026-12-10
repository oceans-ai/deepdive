---
id: inspection-new
title: Starting an inspection
summary: Start an inspection of an {{asset}}: its kind, name and dates, the standards it applies, equipment, method settings, and its defect classes and team.
area: assets
screens:
  - /dashboard/assets/:assetId/inspections/new
industries: all
keywords: new inspection, create inspection, start inspection, survey, campaign, visit, kind of inspection, inspection type, repeat last, custom, methods, standards applied, equipment, defect classes, copy team, copy folders, good times to inspect
order: 40
---
## What this screen is for
It starts a new inspection (a visit or campaign) of this {{asset}}. Everything here can be changed later on the inspection's **Setup** tab.

## What you can do here
Owners, admins and engineers open it from the {{asset}}'s **Activities** › **New inspection**.

1. **What kind of inspection?** Pick a card:
   - **Repeat: …** (once the {{asset}} has an inspection): as the last one, with its team, folders and settings; new dates.
   - The inspection types of the {{asset}}'s profile, each with its methods (the line under the cards says which profile they come from).
   - **Custom:** tick the methods yourself (**Visual**, **Thermal**, **X-ray**, **UT**, **PAUT**, **PEC**), for an inspection none of the others describe.
2. **Name** (suggested from the kind and date; another inspection of this {{asset}} can't have the same name), **From** (needed) and **To (optional)**.
3. **Standards applied** (when there are some): what the inspection's work is informed by. Its report lists them, and only their defect classes are offered. They start from the last inspection (when you repeat it), else from the {{client}}'s standards, else the profile's; those marked **always** can't be taken off. **Add the client's specification** adds a code and title of your own.
4. **Equipment (optional)** (when your organisation keeps an equipment register): tick what the team plans to use. Calibration due or past due is shown beside each.
5. **Settings** for methods that have some (for example thermal limits): left empty, the profile's apply.
6. **Defect classes, team and folders:** a line says what the inspection starts with. **Change** to choose where its defect classes come from (**Profile: …**, or **Set up later** / **Copy or set up later**) and, from the last inspection, **Copy its defect classes**, **Copy its folders** and **Add its team** (each person as **Editor**, **Reviewer** or **Approver**, **Read only** if you like; **×** leaves one out).
7. **Create.** The new inspection opens, ready for its data.

:::edition professional enterprise
**Good times to inspect:** for a future date, the form shows the next 7 days' windows that suit the methods' capture limits (wind, rain, sun …), from the forecast at the {{asset}}. Click one to use its date.
:::

## The first time
The first inspection of an {{asset}} has no **Repeat** card. If the {{asset}}'s kind has no profile yet, there are no inspection types either: only **Custom**, and the defect classes are **Set up later**. An administrator can adopt a profile for the kind in Admin › Standards and profiles, so every inspection starts with its classes and severity scale.

## For your industry
:::industry solar
A thermal inspection's **Settings** hold the ΔT bands that set each module's level (compared with the modules around it); left empty, the profile's rule set applies. Make one inspection per site visit, with its thermal and visual flights as two data sets.
:::
:::industry wind
Each inspection's drone photos are placed on the turbine posed for that visit (the rotor stands differently each time), so make one inspection per visit.
:::
:::industry process offshore
A UT thickness survey is an inspection of its own; its readings go in its **Thickness** tab. See [Thickness](help:thickness).
:::

## Good to know
- The inspection records the profile version it started with; later changes to the profile don't change it.
- Who else works on it is set on its **Team** tab once it exists.

## Related
- [Inspection setup](help:inspection-setup)
- [The inspection team](help:inspection-team)
- [An asset's inspections (Activities)](help:asset-activities)
- [Standards and profiles](help:admin-profiles)
