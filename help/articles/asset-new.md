---
id: asset-new
title: Adding an asset
summary: Add one {{asset}}: where it goes, what kind it is, and what you know about it. Only its name is needed.
area: assets
screens:
  - /dashboard/assets/new
industries: all
keywords: new asset, add asset, create asset, asset type, kind of asset, turbine, block, pressure vessel, jacket, where it goes, place, profile it takes
order: 10
---
## What this screen is for
It adds one {{asset}} in three short steps: where it goes, what kind of {{asset}} it is, then its details. Only the name is needed now; everything else can be given later on its **Details** tab.

To add many at once, see [Importing many assets from a spreadsheet](help:import-assets).

## What you can do here
Owners, admins and engineers open it from Home, a {{client}}'s or {{site}}'s page (**New {{asset}}**).

1. **Where does it go?** (shown once you have {{clients}} or {{sites}}; skipped when you start from inside a {{site}} or {{client}}: its page, or Home opened at it): pick a {{site}}, or **Not in a {{site}}** (straight under a {{client}}, or your own organisation). **New {{site}} here…** makes a {{site}} first and comes back. With many places, search them at the top.
2. **What are you adding?** Pick the kind of {{asset}}: your organisation's kinds are shown; **Something else** shows every kind there is.
3. **Fill in what you know.** The heading line says which profile the {{asset}} will take (its defect classes, severity scale and parts), or that **No profile covers** this kind here yet, and which {{client}}'s standards its inspections start with. Then **Create**.

**Change where it goes** (beside the heading) and **Back** step back without losing what you typed.

## The details
- **What it is:** **Name** (needed), **Type**, **Asset code** (your own code, e.g. a turbine number), **Asset number**, **Commissioned** (date), **Industry** (follows its type), and the **deepdive asset tag** (made for you).
- **Specification:** **Subclass** (decides which of its profile's standards its inspections are offered), **Client's class** (as the client's maintenance system names it), and, for some kinds, **Design and service** fields.
- **Where it is:** **For** (the {{site}} or {{client}} from step 1, with **Change**), **Location**, **Country**, **Latitude**, **Longitude**, or **Pick on map**. On an existing {{asset}}'s **Details**, **{{Client}}** and **{{Site}}** are chosen here.
- **Inspections:** **Every (months)**, how often it should be inspected (12 to start).
- **Contact:** who to talk to about it (optional).
- **Picture:** **Add a picture** of it.

**Create** opens the new {{asset}}'s Overview. A message says where it went; tap it to open that {{site}} or {{client}}.

## The first time
On a new platform, step 1 is skipped (there are no {{sites}} yet) and step 2 shows the kinds of {{asset}} of the industries your organisation chose. If the kind you need isn't there, **Something else** shows them all; an administrator can add industries in Admin › Industry packs.

## For your industry
:::industry wind
Pick **Turbine**. Under **Specification**, set its **Foundation** (onshore, monopile, jacket, gravity base, suction bucket or tripod): anything but onshore makes it offshore and adds its subsea or jacket map. Its type and sizes are given on its **Details** once it is created; they make its 3D model and its blade, tower and nacelle maps. Give its latitude and longitude so drone photos can be placed on it. See [Wind turbine maps](help:wind-turbine-maps).
:::
:::industry solar
Pick **Block** for each part of a plant that has its own layout drawing (an {{asset}} per block), or **Inverter station**. Its plant layout is uploaded afterwards under **Models & drawings**. See [Solar plant layouts](help:solar-plant-layout).
:::
:::industry process
Pick **Unit**, **Pressure vessel**, **Tank**, **Piping system**, **Flare** or **Pipeline**. **Design and service** asks for its **Design code**, **Material**, **Service / fluid**, design conditions, **Nominal wall thickness**, **Corrosion allowance**, **Insulation** and **Year built**, as fit its kind (a vessel's **Orientation**, a tank's **Diameter** and **Capacity**, piping's **Line size** and **Schedule / class**). Its CMLs (thickness monitoring locations) come later, as tags, from its first UT readings: see [Thickness](help:thickness).
:::
:::industry offshore
Pick **Platform**, **Jacket**, **Flare**, **Pipeline**, **Riser**, **Subsea structure** or **Cable**. Pipelines and risers have **Design and service** fields. A jacket's structure (legs, levels, bracing) is given on its **Details** once it is created; it draws its jacket map.
:::
:::industry generic
Pick **Asset**, **Vessel**, **Bridge**, **Tower** or **Building**.
:::

## Good to know
- The profile an {{asset}} takes depends on where it goes: its {{site}}'s for its kind, else its {{client}}'s, else the organisation's.
- Choosing a {{site}} that belongs to a {{client}} makes the {{asset}} that {{client}}'s.
- Your installation may limit how many {{assets}} an organisation can have; past the limit, **New {{asset}}** does nothing.

## Related
- [An asset's details](help:asset-details)
- [Importing many assets from a spreadsheet](help:import-assets)
- [Sites](help:sites)
- [Industry packs](help:admin-industry-packs)
- [Profile levels: organisation, client, site](help:admin-profile-levels)
