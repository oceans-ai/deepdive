---
id: tag-places
title: Tags with their own place (weather per tag)
summary: Give tags of a spread-out asset their own place, so each gets its own weather, conditions, alerts and forecast.
area: weather
industries: all
keywords: tag place, location, coordinates, lat, lon, solar blocks, wind farm, pipeline sections, weather per tag, grid cell, plant layout
order: 60
---
## What this is for
A solar park's blocks, a wind farm kept as one {{asset}}, or a pipeline's sections can lie kilometres apart, in different weather cells. Giving a tag its own place gives it its own weather.

## What you can do here
In the {{asset}}'s **Tags & data map**:
- {needs: edit} **Place one tag:** choose the tag › **Place** › **Set on the map**. **Move** changes it, **Clear** removes it.
- {needs: edit} **Place many from a file:** **From a file** takes a CSV with the columns `tag` (its name, code or id), `lat` and `lon` (decimal degrees, WGS84). Every row is checked first. **Template** downloads every tag of this {{asset}} with `lat` and `lon` to fill in (those already placed with their place).
- {needs: edit} **Place them from the plant layout:** **From the plant layout** (shown when the {{asset}} has a georeferenced plant layout) places each tag drawn on it at its point, and each tag above them at the middle of theirs. Places set by hand or by file stay.
- **See a tag's conditions:** **Its conditions** next to the tag's place opens the {{asset}}'s **Conditions** at that tag.

## The first time
The line above the tag tree says **0 tags with their own place**. Every tag then uses the {{asset}}'s place, or its {{site}}'s.

## Where a tag is
The first of: its own place; the nearest tag above it with a place; the {{asset}}'s place, else its {{site}}'s.

## What follows from a tag's place
- **Weather:** each placed tag's weather cell is fetched like an {{asset}}'s.
- **Conditions:** the {{asset}}'s Conditions panel gets an **At** choice: the whole {{asset}}, or each tag with its own place (**its own weather** when it is in a different cell).
- **Sensors:** weather sensors on the tag, and on the tags up to the one giving the place, come first there.
- **Alerts:** after-event alerts look at every placed tag's cell too, and name the tag hit ("Storm, gusts 34 m/s at Block B").
- **Forecast:** a tag's forecast is available through the API.

## For your industry
:::industry solar
Solar: placing blocks or inverter stations from the plant layout gives each its own weather in one step.
:::
:::industry wind
Wind: for a wind farm modelled as one {{asset}}, give each turbine tag its own place.
:::

## Good to know
Weather cells are about 11 km across, so tags close together share the same weather.

## Related
- [An asset's conditions](help:asset-conditions)
- [After-event alerts and forecast warnings](help:weather-alerts)
