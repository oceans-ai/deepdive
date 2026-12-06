---
id: import-assets
title: Importing many assets from a spreadsheet
summary: Add many {{assets}} at once, with their {{sites}} (and {{clients}}), from a filled-in template; checked before anything is made.
area: assets
industries: all
keywords: import, bulk, spreadsheet, excel, xlsx, csv, template, many assets, asset list, asset register, upload assets, sites from a file
order: 15
---
## What this is for
When you have more than a handful of {{assets}}, fill in one spreadsheet: one row per {{asset}}, with its {{site}} (and {{client}}) and type. deepdive checks the file, shows what it will make, and adds them all in one go. {{Sites}} and {{clients}} that don't exist yet are made too.

## Where to find it
In the guided setup's **Assets** step: Home › **First steps** › **From a spreadsheet** (beside **Add your {{assets}}**), or **Guided setup**, then **Assets** › **From a spreadsheet**. Once every first step is done, open it by going to `/dashboard/setup` on your installation's address.

## How to do it
1. {needs: settings} **Download the template** (deepdive-assets.xlsx). Its **Assets** sheet has the columns **Site**, **Asset** and **Type** (and **Client** first, when your organisation inspects for others), with three example rows to replace. Its **Types** sheet lists the types you can use.
2. **Fill it in:** one row per {{asset}}. **Asset** is needed; **Site** and **Client** are optional. **Type** is a type's name (singular or plural) or its id, e.g. Turbine, Block, Pressure vessel.
3. **Choose a filled-in file** (.xlsx, .xls or .csv). The first sheet is read; it needs an **Asset** column.
4. **Check the preview:** how many rows, how many new {{assets}}, {{sites}} (and {{clients}}) will be made, and how many are **already there**. Types not recognised are named (they become general {{assets}}); rows with a problem are listed with their row number. The first 8 rows are shown.
5. **Add N assets.** A message says how many {{assets}} and {{sites}} were added; rows that failed stay listed.

## The first time
On a new platform everything in the file is new: every {{site}} (and {{client}}) named is made, and each row becomes an {{asset}} in it.

## For your industry
:::industry wind
One row per turbine, its wind farm as **Site**, **Type** Turbine. Give each turbine's foundation, sizes and coordinates afterwards on its Details: they draw its maps and 3D model.
:::
:::industry solar
One row per block, the solar plant as **Site**, **Type** Block. Each block's plant layout is uploaded afterwards under **Models & drawings**.
:::
:::industry process
One row per unit, vessel, tank or piping system, the plant as **Site**. Their design and service fields are filled in on each {{asset}}'s Details.
:::

## Good to know
- An {{asset}} with the same name at the same {{site}} is **already there** and isn't added twice, so you can import the same file again after fixing a few rows.
- Names are matched ignoring case. A {{client}} is matched by name, and a {{site}} by name within its {{client}}.
- Up to 1,000 rows at a time.
- Each {{asset}} starts with **Every (months)** at 12 and takes the profile its place gives it; change the rest on its Details.
- To keep {{sites}}, {{assets}} and their tags in step with a maintenance system (SAP, Maximo …) automatically, use the asset register sync of the API instead: see [The public API](help:public-api).

## Related
- [Your organisation's guided setup](help:organisation-setup)
- [Adding an asset](help:asset-new)
- [Sites](help:sites)
