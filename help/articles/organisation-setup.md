---
id: organisation-setup
title: Your organisation's guided setup
summary: How the first organisation is made, and the four steps its administrator is walked through: organisation, sites, assets, team.
area: getting-started
screens:
  - /dashboard/setup
industries: all
keywords: first organisation, create organisation, guided setup, onboarding, finish setting up, industry packs, sites, assets, spreadsheet import, template, invite team
public: false
order: 20
---
## What this screen is for
**Set up …** walks a new organisation's administrator through its first steps: the organisation itself, its first {{sites}}, its first {{assets}} and its team. Each step can be skipped and finished later.

## How the first organisation is made
On a new installation organisations are made in one of two ways:
- **On the first run**, choosing **For one organisation: mine**: the organisation is made with you as its administrator ([The first run](help:first-run)).
- {needs: operator} **By an operator**, on Operator › Organisations › **New organisation**: its first administrator is invited by email ([Organisations on this installation](help:operator-organisations)).

The first time the administrator opens Home, the guided setup opens by itself.

## What you can do here
The steps are along the top: **Organisation**, **Sites**, **Assets**, **Team**, **Done**. Click one to go to it.

1. {needs: settings} **Organisation:** its **Name**; whether **It works** **on its own assets** or **for clients (it inspects their assets)**; and its **Industry packs** (one or more; the first you choose is the main one, marked **main**). The main pack names the organisation's roles (shown under the packs). **Save and continue**.
2. {needs: settings} **Sites:** a **Name**, a **Type** when your packs offer several, a **Location** (optional), and for an organisation that works for clients, the **Client**. **Add** each, then **Continue**.
3. {needs: settings} **Assets:** **One at a time** (a **Name**, its **Type** and **Where**, then **Add**), or **From a spreadsheet**: **Download the template**, fill in one row per {{asset}} with its site and type (and client, if you work for clients), **Choose a filled-in file**, check what it found, then **Add … assets**. **Continue**.
4. {needs: settings} **Team:** an email and a **Role** for each person, **Another person** for more, the **Industries they work in** to put on their profiles, then **Send … invitations**.
5. **Done** sums up what you did, with **Do it now** beside any step left. **Open Admin** or **Go to Home**.

**Skip** leaves a step for later; **Finish later** (top right) leaves the guide.

## The first time
The organisation's name and how it works are filled in from when it was made, and **Generic** is the only pack chosen. Choose your industries' packs (and untick Generic if you don't need it): they decide the kinds of {{assets}}, profiles, measurements and report sections you start with. At least one pack must be chosen.

## For your industry
:::industry wind
Choose **Wind** for turbines (blades, towers, nacelles) and met masts, on and offshore.
:::
:::industry solar
Choose **Solar** for PV plants: blocks, strings, modules and inverter stations.
:::
:::industry offshore
Choose **Offshore** for platforms, jackets, substations, topsides and subsea structures.
:::
:::industry process
Choose **Oil & gas and process** for pressure vessels, tanks, piping and process units.
:::
:::industry generic
Choose **Generic** for any other kind of asset, including maritime and infrastructure.
:::

## Good to know
- Until every step is done, Home's **First steps** offers **Guided setup** to come back to it.
- From a spreadsheet: {{sites}} (and clients) that don't exist yet are made; an {{asset}} already at a {{site}} with the same name isn't added twice; types not recognised are added as general {{assets}}, and rows with problems are listed before anything is made.
- Roles can be renamed, or your own made, in Admin › People and roles. Packs can be changed later in Admin › Industry packs.
- Only the organisation's owners and administrators see the guide.

## Related
- [Inviting people and joining by invitation](help:joining)
- [deepdive in ten minutes](help:getting-started)
- [Glossary](help:glossary)
