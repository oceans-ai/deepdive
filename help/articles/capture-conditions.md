---
id: capture-conditions
title: Capture conditions and good times to inspect
summary: The weather each data set was captured in, checked against your capture limits, and the forecast windows within those limits for the next 7 days.
area: weather
industries: all
keywords: capture limits, conditions during the inspection, wind, gusts, irradiance, cloud, waves, forecast, window, good time, weather window, thermography
order: 50
---
## What this is for
Inspections are only valid in the right weather: not too windy for the drone, enough sun for thermography, waves low enough for the vessel. You set the limits once per method, and deepdive checks each data set against them and, before the visit, finds the hours in the forecast that fit.

## Setting the capture limits
In the inspection's **Setup** (or when you create it, under **Settings**), for each method:
- **Visual:** **Wind at most**, **Gusts at most** (m/s), **Rain at most** (mm/h), **Cloud cover at most** (%), **Waves at most** (m).
- **Thermal:** the same, plus **Irradiance at least** (W/m²).

None are built in: take them from your procedure, your equipment's limits or the standard you work to. Limits left empty aren't checked.

## Conditions during the inspection
- **In Review:** under each data set, a strip shows the temperature, wind, cloud, irradiance (thermal), rain and waves at the time its images were taken. Values outside a limit are marked with a warning; a tick shows when all are within. Hover for the details. It says **No capture times** when the images have none, or **No weather data**.
- **Values measured on site:** for a thermal data set, **Capture conditions** (Review › edit the data set) take irradiance and wind measured on site; they are used before the weather data in the checks.
- **In the report:** the ready-made section **Conditions during the inspection** lists each data set's capture time (local), its weather and whether it was within the limits, with the data's credit.

## Good times to inspect

:::edition professional
Beside a new inspection's dates (and on one still to come), **Good times to inspect, next 7 days** shows, for each method:
- the **windows**: runs of 2 or more daylight hours within every capture limit. Choose one to set the inspection's date;
- day by day, how many daylight hours are within the limits, with the wind, rain and waves.

Without limits it shows the forecast day by day and says to set them in **Settings**. Times are in the {{asset}}'s local time.
:::

On Community the forecast panel says it comes with Professional and Enterprise.

## The first time
With no limits set, nothing is marked outside: set them in **Settings** first. The {{asset}} (or its {{site}}) needs a place, and the installation a weather source.

## For your industry
:::industry solar
Solar: **Irradiance at least**, left empty for thermal, falls back on the {{asset}}'s PV rule set (IEA-PVPS T13 by default: 600 W/m²).
:::
:::industry offshore wind
Offshore and wind: **Waves at most** checks the significant wave height, where there is sea.
:::

## Good to know
- **Capture time:** cameras record local time without a time zone; deepdive uses the place's zone (summer time included; at sea, the nearest coast's). An image that records its offset is taken as it says.
- **Irradiance** from weather data is the hour's mean on a horizontal surface: indicative only.
- The forecast comes from the installation's weather source, not your organisation's own provider, and is fetched again every 3 hours.
- Capture conditions use the weather where the photos were taken (their GPS), else the {{asset}}'s place.

## Related
- [An asset's conditions](help:asset-conditions)
- [Tags with their own place](help:tag-places)
