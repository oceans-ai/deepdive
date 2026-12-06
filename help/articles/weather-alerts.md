---
id: weather-alerts
title: After-event alerts, forecast warnings and inspections proposed after severe weather
summary: Assets hit by severe weather or a nearby disaster since their last inspection, severe weather coming where defects are open, and the inspection deepdive proposes afterwards.
area: weather
industries: all
edition: professional
keywords: alert, storm, severe weather, disaster, cyclone, forecast, warning, coming, acknowledge, dismiss, plan an inspection, recommendation, after the storm
order: 20
---
## What this is for
When severe weather hits an {{asset}}, or a disaster is reported near it, after its last inspection, deepdive raises an alert so someone looks at it. When severe weather is forecast for an {{asset}} with defects still open, it warns you before it comes. After a severe event it can also propose an inspection of the open defects.

## Where to find them
- **Home:** an attention card ("N {{assets}} hit by severe weather", and "N {{assets}} with severe weather coming") opens the list **Severe weather: since their last inspection, or coming**.
- **Home's cards and map:** the {{asset}}'s card shows **Severe weather**, its {{client}}'s or {{site}}'s card a count, and its map pin an amber ring.
- **The {{asset}}:** its open alerts are at the top of Overview › **Conditions**.

## What you can do here
- {needs: edit} **Plan an inspection:** opens the {{asset}}'s new inspection. The alert then shows **Inspection planned**, and closes by itself once an inspection dated on or after the event exists.
- {needs: edit} **Acknowledge:** you have seen it and will deal with it.
- {needs: edit} **Dismiss:** no need to look.
- **Open a proposed inspection:** an alert that shows **Inspection of N open defects proposed** opens it in Assess, where someone who may approve recommendations decides.

## The first time
The list says **None open** until something happens. Alerts need a weather source on the installation (the operators choose it) and {{assets}} with a place. Reading the past (a new {{asset}}'s backfill, old disasters) raises nothing: only the last 10 days count.

## How alerts are raised
- **Which events:** those at or above your organisation's level, set by an administrator in Admin › Organisation › **Environmental data** › **Alert after**: high and severe events (the default), severe events only, moderate events too, or nothing. Freeze-thaw cycles and gales never raise one on their own.
- **One per episode:** events within 3 days of each other make one alert, extended as more come. Its headline is the worst ("Storm, gusts 34 m/s"). When a tag has its own place, the headline names the tag that was hit.
- **Who is told:** the {{asset}}'s people who may edit it, in the bell and by email as each chose (the daily summary by default). Clients are not told and don't see alerts. An alert extended later isn't told again.

## Forecast warnings
Severe weather coming to an {{asset}} with defects open at its latest inspection is shown before it comes, marked **Coming**: storms (gusts of 24.5 m/s or more), heavy rain (50 mm in a day or 20 mm in an hour), high waves (6 m), heat (40 °C) and hard frost (−15 °C). It shows how many defects are open. It is **passed** when its days are gone, and **cleared** when no longer forecast.

:::edition enterprise
On Enterprise, warnings also come for weather your own history links with the {{asset}}'s open defects (see [Weather and wear](help:weather-and-wear)), such as gales, intense rain, freeze-thaw or a long wet spell, and the warning names the defects and the link.
:::

## Inspections proposed after severe weather
After an event at or above the level in Admin › Organisation › **Environmental data** › **Propose an inspection after** (severe events by default, high and severe events, or nothing), deepdive proposes looking again at the {{asset}}'s open defects: those seen at its latest visit that nobody has decided to repair or replace. It is a recommendation like any other, action **inspect**, due 30 days after the event, decided in Assess. There is one per alert, and none when the {{asset}} has no such defects (use **Plan an inspection** then).

:::edition enterprise
On Enterprise, the defects your history links with that weather come first, and the proposal's reason says so.
:::

## Good to know
- The levels are set by your organisation's administrators in Admin › Organisation › **Environmental data**.
- Other systems can receive alerts as the `weather.alert` event (see [Webhooks and events](help:webhooks-events)).
- On Community, no alerts or warnings are raised.

## Related
- [An asset's conditions](help:asset-conditions)
- [Weather and wear](help:weather-and-wear)
