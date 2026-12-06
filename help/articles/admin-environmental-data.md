---
id: admin-environmental-data
title: Environmental data settings
summary: How often weather is fetched for your assets, when severe weather raises an alert or proposes an inspection, and adding a licensed weather provider of your own.
area: admin
screens:
  - /dashboard/admin/organisation#environment
industries: all
keywords: weather, environment, open-meteo, alerts, severe weather, storm, provider, meteomatics, visual crossing, fetch, forecast
order: 15
---
## What this screen is for
How deepdive gathers weather, air and sea conditions for your placed {{assets}} (those with a location), and what it does when severe weather hits them.

## What you can do here
- {needs: settings} **Choose how often new data is fetched:** **Fetch new data every** 1, 3 or 6 hours, or day. Community fetches once a day; the shorter intervals come with Professional and Enterprise.
- {needs: settings} **Choose when you are alerted** (Professional and Enterprise): **Alert after** high and severe events, severe events only, moderate events too, or nothing. An {{asset}} hit by such weather, or a disaster reported near it, since its last inspection then shows on Home; so does such weather in the forecast for an {{asset}} with defects open.
- {needs: settings} **Choose when an inspection is proposed** (Professional and Enterprise): **Propose an inspection after** severe events, high and severe events, or nothing (alerts only). Looking again at the {{asset}}'s open defects is then proposed in Assess, for someone who may approve to decide.
- {needs: settings} **Add your own weather provider** (Professional and Enterprise): under **Your own weather provider**, **Add your provider**, then choose it (**Open-Meteo (your own subscription or server)**, **Meteomatics**, **Visual Crossing**, or **Another provider (any JSON API)**), give its key, how much history to fetch, the credit your licence asks for, and tick that you hold the licence. **Test**, then **Save**.
- {needs: settings} **Look after your provider:** **Change**, **Test**, **Fetch now**, **Switch off** / **Switch on**, or **Remove, with its data**.

## The first time
If the installation's operators haven't chosen a source of environmental data yet, the tab says so and there is nothing to set until they do (or you add a provider of your own). Otherwise the interval is once a day and alerts follow the defaults shown.

:::edition professional enterprise
## Professional and Enterprise
- Fetching every 1, 3 or 6 hours, for near-real-time warnings.
- Alerts after severe weather, and inspections proposed after it.
- A licensed weather provider of your own. Its data is used for your own {{assets}} first; what it doesn't give (air quality, the sea …) still comes from the installation's sources. Only your organisation's {{assets}} show it.
- With Enterprise, defects your own history links with that weather (Weather and wear) come first in the proposals, and the reason says so.
:::

## Good to know
- Only {{assets}} with a location get environmental data.
- History from a provider usually counts against its quota: choose **none: from now on** if in doubt.
- For **Another provider (any JSON API)**, say where each measurement is in its answer and a factor to the unit deepdive uses (for example km/h to m/s: 0.27778).

## Related
- [Organisation settings: how you work](help:admin-organisation)
