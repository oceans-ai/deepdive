---
id: asset-conditions
title: An asset's conditions (weather, air and sea)
summary: The weather, air quality and sea at an asset, its weather events, and what it went through between inspections.
area: weather
industries: all
keywords: weather, conditions, environment, wind, gust, rain, temperature, dust, UV, waves, storm, exposure, what it went through, GDACS, disaster, freeze-thaw, time of wetness, Open-Meteo
order: 10
---
## What this is for
Every {{asset}} with a place gets the weather, air and sea conditions where it stands, hour by hour. The **Conditions** panel on its Overview shows them, with the storms, heavy rain, frosts and disasters it went through, and what it went through between two inspections.

## Where to find it
{{Asset}} › **Overview** › **Conditions**. The same figures appear on the **Timeline** (each inspection says what the {{asset}} went through since the one before), in **Compare** (**What it went through between them**) and in Review, on a finding's **Defect history**.

## What you can do here
- **See a period:** choose **Last 7 days**, **Last 30 days** or **Last year**. You get the highest gust, rain in all (with wet hours), coldest to warmest, and where there is data the most dust, highest UV index and highest waves, with a small chart for each measurement (hourly up to a month, daily for a year).
- **See the period's events:** the **Events** list under the charts, newest first, with severity, peak and hours; **Show all** when there are many. Disasters reported near the {{asset}} say how far away they were reported and link to the report.
- **See what it went through between inspections:** **What it went through** shows the period since the last inspection; choose an earlier period between two inspections from its list. It counts rain, wet hours, gusts and gale or storm hours, frost and freeze-thaw cycles, time of wetness, sun and UV, dust, waves, and each kind of event.
- **See the conditions at one tag:** when tags of the {{asset}} have their own place, an **At** choice appears above the periods: the whole {{asset}}, or each tag with its own place. See [Tags with their own place](help:tag-places).

## The first time
On a new installation the panel says **No source of environmental data is set up for this installation yet**: the installation's operators choose a weather source on the Operator page first. Once there is one:
- An {{asset}} with no place says it **has no place yet**. Give the {{asset}}, or its {{site}}, a location in **Details**.
- A newly placed {{asset}} says **Its data is being fetched: it appears within the hour.** Its history then goes back as far as the operator set (two years by default).

## For your industry
:::industry offshore wind
Offshore and wind: where there is sea, wave height and the hours with waves over 4 m are part of the figures and of what an {{asset}} went through.
:::
:::industry solar
Solar: solar radiation and UV dose are shown with the sun's figures; dust and dust days matter for soiling.
:::

## Good to know
- **Where the data comes from:** the {{asset}}'s own weather sensors first, where it has them, then your organisation's licensed provider, then the installation's provider, then Open-Meteo. The credit line under the panel says which were used.
- **Weather cells:** values are for a grid cell of about 11 km (0.1°), shared by nearby {{assets}}. The cell is named in the credit line.
- **The last 7 days are preliminary** and are fetched again; older days are final.
- **Events** are worked out from the weather: gales and storms (by gust), heavy rain, heavy snow, heat, hard frost, freeze-thaw, dust episodes and high waves. Disasters (tropical cyclones, earthquakes, floods, volcanoes, wildfires, droughts) come from GDACS, the Global Disaster Alert and Coordination System. Its alerts are automatic and unconfirmed, so they are shown as "reported near", never as damage.
- **How often new data comes:** once a day on Community. On Professional and Enterprise, your administrators can choose every 1, 3, 6 or 24 hours in Admin › Organisation › **Environmental data**.

:::edition professional
On Professional and Enterprise the panel also shows the {{asset}}'s open after-event alerts at the top, and its exposure band among your {{assets}}.
:::
:::edition enterprise
On Enterprise, **What its defects go with** shows which defect classes your own history links with the weather, with this {{asset}}'s own periods marked, and a link to **Weather and wear**.
:::

## Related
- [After-event alerts and forecast warnings](help:weather-alerts)
- [Which assets live hardest (exposure)](help:exposure-ranking)
- [Weather and wear](help:weather-and-wear)
- [Your own weather provider](help:weather-provider)
- [Sensors on an asset](help:asset-sensors)
