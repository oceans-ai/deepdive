---
id: sites
title: Sites
summary: A {{site}}'s page (its {{assets}} and their condition, the profiles they take), adding a {{site}} and changing where it is.
area: home
screens:
  - /dashboard/sites/:siteId
  - /dashboard/sites/new
  - /dashboard/sites/:siteId/edit
industries: all
keywords: site, wind farm, solar plant, plant, field, location, new site, edit site, coordinates, latitude, longitude, pick on map, site type
order: 40
---
## What these screens are for
A {{site}} is a place where {{assets}} are: a wind farm, a solar plant, a process plant, an offshore field. Its page shows its {{assets}} with their condition and the profiles they take. **New {{site}}** and **Edit** hold its name, its type, whose it is, and where it is.

## What you can do on a {{site}}'s page
- **See its {{assets}}:** the same overview as Home, fixed to this {{site}}: **Cards** (by kind of {{asset}}), **Map** or **List**. See [Home's views](help:home-views).
- {needs: edit} **Add an {{asset}} here:** **New {{asset}}**. It goes in this {{site}} (and to its {{client}}).
- {needs: edit} **Change its details:** **Edit**.
- {needs: edit} **Delete it:** **Edit** › **Delete** › **OK**, once it has no {{assets}} and no profiles of its own (move its {{assets}} to another {{site}} on their Details first). Otherwise a message says what it still has.
- **See which profile each kind of {{asset}} takes:** **Profiles for this {{site}}'s {{assets}}**.
- {needs: standards} **Give it a profile of its own:** **Give it its own…** beside a kind copies the profile it takes now for this {{site}}; its {{assets}} of that kind take the copy, which you can then change.

## Adding or changing a {{site}}
Home › **New {{site}}**, a {{client}}'s page › **New {{site}}**, or, while adding an {{asset}}, **New {{site}} here…** (owners, admins and engineers).

**About the {{site}}**
- **Whose {{site}} is it?** (when you have {{clients}}): a {{client}}, or **Our own organisation**. Started from inside a {{client}} (its page, or Home opened at that {{client}}), it is that {{client}}'s: the form shows it with **Change**, and only asks if you click **Change**.
- **Name** (needed).
- **Type** (when your organisation works in more than one industry): a wind farm, a solar plant, a plant … It sets the words used for the {{site}} and the kind of {{assets}} it holds.
- **Description (optional)**.

**Where it is**
- **Location:** a place name for people, e.g. a town or "40 km off the coast".
- **Latitude** and **Longitude** in decimal degrees, or **Pick on map**: search an address or click the map, and the pin's place is used (its address too, when **Location** is empty).

**Create** opens the new {{site}}; made on the way to a new {{asset}}, it takes you back to that {{asset}}'s form in the new {{site}}.

## The first time
A new {{site}}'s page says **No {{assets}} in this {{site}} yet**, with **New {{asset}}**. You can also move existing {{assets}} here from their **Details** tab (**{{Site}}**).

## For your industry
:::industry wind
A wind farm is a {{site}}, each turbine an {{asset}}. Give the farm its coordinates; each turbine can have its own on its Details.
:::
:::industry solar
A solar plant is a {{site}}; each block of it is an {{asset}} with its own plant layout. A large block can also give its parts their own places: see [Tags with their own place](help:tag-places).
:::
:::industry process
A plant is a {{site}}; its units, pressure vessels, tanks and piping systems are its {{assets}}.
:::
:::industry offshore
A field is a {{site}}; its platforms, jackets, pipelines and risers are its {{assets}}.
:::

## Good to know
- The coordinates put the {{site}} on Home's map and give its {{assets}} weather when they have no place of their own.
- A {{site}} belongs to one {{client}}, or to your own organisation; its {{assets}} follow it.
- Deleting a {{site}} can't be undone.

## Related
- [Clients](help:clients)
- [Adding an asset](help:asset-new)
- [Importing many assets from a spreadsheet](help:import-assets)
- [An asset's conditions](help:asset-conditions)
- [Clients and sites (Admin)](help:admin-clients-sites)
- [Profile levels: organisation, client, site](help:admin-profile-levels)
