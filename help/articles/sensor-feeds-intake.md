---
id: sensor-feeds-intake
title: Sending readings for many sensors
summary: Your historian, SCADA or condition-monitoring system sends readings for hundreds of sensors in one call, each found by its tag in your system, and the tags that match no sensor yet.
area: sensors
screens:
  - /dashboard/admin/sensor-feeds#intake
industries: all
keywords: source tag, historian, SCADA, condition monitoring, bulk readings, unmapped, unknown source tags, readings API, sensors and data feeds
order: 40
---
## What this screen is for
Admin › **Sensors and data feeds** › **Sending readings**. Your systems know their points by their own tags (`WTG01.GBX.VIB_RMS`). Give each deepdive sensor that tag as its **source tag**, and a system can send readings for many sensors in one call without knowing deepdive's ids. This tab shows how, and which tags are arriving that match no sensor yet.

## What you can do here
- **Copy the example call:** a `curl` example sends readings to your organisation's readings address, as a service account (Sign-in and security › **Service accounts**, with `write:sensors`) given a role on the {{assets}}.
- **See the source tags that match no sensor:** **Source tags arriving that match no sensor**, with how they came (**Via**), how many **Readings** and the **Last** one, over the last 30 days. The tab's badge counts them.
- {needs: edit} **Map an unknown tag:** give a sensor that source tag in {{Asset}} › Details › **Sensors** (the tune button › **Source tag**), or through a [mapping template](help:sensor-templates). Its readings are kept from then on, and the tag leaves the list.

## The first time
The list says **None in the last 30 days**. First give your sensors their source tags, make a service account for your system, then point the system at the address in the example.

:::edition professional
On Professional and Enterprise:
- **Up to 50,000 readings** a call, as a list of `source`, `t`, `v`, or a series per source.
- Each source tag is one sensor in your organisation: a second sensor with the same tag is refused.
- Tags matching no sensor aren't an error: they are listed in the answer and here.
- Each sensor's {{asset}} must be one the caller may edit; readings for other {{assets}} are refused and the rest kept.
- Readings are checked against limits as they arrive.
:::

On Community the tab says it comes with Professional and Enterprise: each sensor's readings go to its own address (Details › Sensors).

## Good to know
- Times and values are as for one sensor: ISO or epoch times, the sensor's factor applied, a moment sent again with another value is a correction (the value before is kept); times need their offset, within 400 days.
- The Python and TypeScript client libraries batch readings by source tag for you.
- Readings arriving by MQTT or from a deepdive Edge gateway land the same way, by source tag.

## Related
- [MQTT](help:mqtt-intake)
- [deepdive Edge gateways](help:edge-gateways)
- [Mapping templates](help:sensor-templates)
- [Service accounts](help:service-accounts)
