---
id: admin-profiles
title: Standards and profiles
summary: Add a starting profile from the library for each kind of asset, see your profiles and their levels, and the standards your packs refer to.
area: admin
screens:
  - /dashboard/admin/profiles
industries: all
keywords: profiles, asset class profiles, library, standards, defect classes, severity scale, components, adopt, add profile, informed by, update
order: 60
---
## What this screen is for
How each kind of {{asset}} is inspected and reported. A profile sets a kind of {{asset}}'s components (its starting tags), defect classes, severity scale, inspection types and what data to capture. New inspections use the profile of their {{asset}}'s kind and record its version.

## What you can do here
- {needs: standards} **Add a profile from the library:** under **Library from Oceans AI**, **Add** on a profile. You get your own copy to adjust. If you already have an active profile for the same kind of {{asset}} for all your {{assets}}, you are asked whether to replace it (the one replaced is switched off, kept, and can be switched on again).
- **Open one of your profiles:** under **Your profiles**, click it to see it, edit it, decide where it applies, and review changes proposed from inspections.
- **Show one industry:** the **All** / industry tabs at the top.
- **See the standards your packs refer to:** **Standards your industry packs refer to**, by pack, and **Your own** (added on [Industry packs](help:admin-industry-packs)).

## The first time
**Your profiles** says **None yet. Add profiles from the library below.** The library lists **For your industry packs** first, then **Other industries**. Add one profile for each kind of {{asset}} you inspect, then open it and make it match your own procedures.

The library comes with deepdive: starting profiles for every industry pack (Wind, Solar, Offshore, Oil & gas and process, Generic), drafts informed by the standards they name (not copies of them), and thermal rule sets. It is there from the first start of a new installation, and an update brings new and changed ones. The profiles of your organisation's industry packs (Admin › Industry packs) are listed first.

## Reading the list
Each of your profiles shows its kinds of {{asset}}, how many {{assets}} use it, and its level (**all assets**, a {{client}}'s, or a {{site}}'s), plus:
- **switched off** when another profile replaced it;
- **N proposed**: changes proposed from inspections, waiting for review;
- a lock: inspection teams can't add or change classes;
- **Update: library vN**: a newer library version is available; you choose whether to take it.

## For your industry
:::industry wind
Wind: wind turbine, floating offshore wind turbine and subsea cable profiles.
:::
:::industry solar
Solar: a solar PV block profile, with PV thermography settings.
:::
:::industry offshore
Offshore: offshore jacket, substation, platform topsides, subsea pipeline, riser, subsea structure and subsea cable profiles.
:::
:::industry process
Oil & gas and process: a profile per kind of equipment (pressure vessel, process piping, atmospheric storage tank, process unit, flare, onshore pipeline). Each defect class names the damage mechanism and the standard it is drawn from.
:::
:::industry generic
Generic: a neutral General asset profile for general assets, bridges, buildings, towers and vessels.
:::

## Good to know
- **Library profiles are starting points, not standards.** They are drafts informed by industry practice and name the standards they draw on; they hold no text, clauses or values from copyrighted standards, and are to be reviewed by your own engineers. See [Bringing in your own standards](help:admin-own-standards).
- Your profiles, reports and exports say "informed by" a standard, never that they comply with it.
- Owners, admins and standards keepers add and change profiles; others can read them.

## Related
- [Editing a profile](help:admin-profile-editor)
- [Profile levels: organisation, client, site](help:admin-profile-levels)
- [Bringing in your own standards](help:admin-own-standards)
