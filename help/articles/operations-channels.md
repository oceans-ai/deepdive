---
id: operations-channels
title: Operating states and alarm logs
summary: What an asset was doing (running, stopped, faulted, curtailed) and its control system's alarms, from SCADA or a gateway, beside your findings.
area: sensors
industries: all
keywords: SCADA, operating state, availability, alarm log, fault, curtailed, pitch fault, inverter trip, channels, codes, PI Event Frames, Ignition alarm journal, operations
order: 30
---
## What this is for
It lines up what an {{asset}} was doing, and which alarms its control system raised, with what inspections find: the pitch faults on a blade's pitch system beside the erosion found on that blade, or the inverter trips beside a hot spot.

## Where to find it
- **Set up:** {{Asset}} › **Details** › **Operating states and alarms**.
- **Read:** Overview › **Operations** (the state band, hours in each state, availability, the top alarms), and in Review, on a finding: **Operations before it was found**.

## What you can do here
- {needs: edit} **Add a channel:** **Add a state or alarm channel** › **Name**, **What it is** (**Operating states** or **An alarm log**), its **Source tag** in your systems (e.g. `WTG01.STATE`, unique in your organisation), optionally the tag it is at, and **Its codes**: a CSV of `code,label,category,severity,tag`. **Add**.
- {needs: edit} **Change** a channel, or remove it with its events.
- **Choose the window:** on the Overview, **7 days**, **30 days**, **90 days** or **365 days**. In Review it runs from the inspection before (or the 90 days before) to the finding.

| Column | Means |
|---|---|
| `category` (states) | running, stopped, fault, curtailed, maintenance or other. Without one it is guessed from the name (Production, Run: running; Fault, Trip: fault; Standby, Stop: stopped; Curtail, Derate: curtailed; Service, Maintenance: maintenance) |
| `severity` (alarms) | info, warning, fault or critical |
| `tag` (alarms) | the part the alarm concerns, by the tag's name or code. This is how an alarm is put beside the findings on that part |

## The first time
The Overview says **No operating states or alarm logs yet**. Add a channel in Details, then send its events from your SCADA through the API, or read them with a deepdive Edge gateway.

## How events arrive
- **States are periods:** each lasts until the next. They may arrive in any order, a backfill included.
- **Alarms are kept once:** with the source system's id, an alarm sent again is kept once, and a later end or clear closes it.
- **Sources matching no channel** are listed as source tags arriving unmapped in Admin › **Sensors and data feeds**.
- **Availability** is the time not in fault, stopped or maintenance, out of the time with a known state.
- **A finding's operations** run from the inspection before the one that found it (or 90 days back) to the day it was found, with the alarms on its part: its tags, those above and those below.

:::edition professional
Sending states and alarms (through the API or a gateway) comes with Professional and Enterprise.
:::

## For your industry
:::industry wind
Wind: give pitch, converter or gearbox alarms the tag of their part (e.g. Pitch system A), so they show beside the findings on that blade or component.
:::
:::industry solar
Solar: an inverter's alarm log with each code tagged to its inverter puts trips beside the hot spots found there.
:::

## Related
- [deepdive Edge gateways](help:edge-gateways)
- [The public API](help:public-api)
- [Sensors on an asset or a tag](help:asset-sensors)
