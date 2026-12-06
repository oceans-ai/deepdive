---
id: exposure-ranking
title: Which assets live hardest (exposure)
summary: Each placed asset's weather over the last 12 months ranked against your other assets: Harsh, Above average, Average or Mild, and why.
area: weather
industries: all
edition: professional
keywords: exposure, harsh, above average, average, mild, ranking, corrosivity, ISO 9223, harshest, map colour, drivers
order: 30
---
## What this is for
It shows which of your {{assets}} went through the most weather in the last 12 months, compared with your other placed {{assets}}, so you know where to look first.

## Where to find it
- **Home › List:** an **Exposure** column. Hover for the drivers and values; click its heading to put the harshest first.
- **Home › Map:** **Colour by** **Condition** or **Exposure**. With Exposure, each pin takes the colour of its harshest {{asset}}.
- **The {{asset}}:** Overview › **Conditions** shows its band among your {{assets}} and what makes it so.

## The bands
| Band | Score |
|---|---|
| **Harsh** | 75 or more |
| **Above average** | 50 to 75 |
| **Average** | 25 to 50 |
| **Mild** | under 25 |

Each driver is ranked as a percentile among your {{assets}} that have it: gale hours, rain, intense-rain hours, freeze-thaw cycles, time of wetness, UV dose, hot days, dust days, hours of waves over 4 m (where there is sea) and mean sulphur dioxide. The score is the mean of an {{asset}}'s three highest percentiles.

## The first time
Nothing shows until you have at least 3 placed {{assets}} with weather data: with fewer there is nothing to compare. An {{asset}} needs a place (its own or its {{site}}'s), and the installation needs a weather source.

## Good to know
- **Relative, not absolute:** "harsher than most of your {{assets}}". No standard's categories (such as ISO 9223's corrosivity classes) are built in.
- It is worked out again every 6 hours, or sooner when {{assets}} or their places change or new data is fetched. When an {{asset}} has weather data for only part of the year (a recent backfill), the details say so.
- On Community the ranking isn't shown.

## Related
- [An asset's conditions](help:asset-conditions)
- [Weather and wear](help:weather-and-wear)
