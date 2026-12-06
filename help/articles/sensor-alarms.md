---
id: sensor-alarms
title: Sensor alarms and limits
summary: Warning and alarm limits on a sensor, or its measurement's limits, the alarms they raise on Home, and acknowledging them.
area: sensors
industries: all
keywords: alarm, warning, limit, threshold, high, low, deadband, acknowledge, sensor alarm, escalated, cleared
order: 20
---
## What this is for
Readings are checked against the sensor's limits as they arrive, however they come (the API, a CSV file, many sensors at once, MQTT or a gateway). While readings are past a limit there is an alarm, so someone sees to it.

## Setting the limits
{{Asset}} › **Details** › **Sensors** › the tune button on a sensor:
- {needs: edit} **Its own limits**, in its unit: **Alarm above**, **Warn above**, **Warn below**, **Alarm below**, and a **Deadband**: how far back inside the limit readings must come before the alarm clears, so a reading hovering at the limit doesn't raise and clear it again and again. Empty: none.
- {needs: edit} **Or the limits of** a condition measurement of the {{asset}}'s profile (wall thickness, pit depth…). Its limit then comes from the tag's own limit, else your organisation's, else the profile's. A limit relative to the nominal uses the tag's nominal.
- {needs: edit} **Source tag**: the sensor's tag in your historian, SCADA or MQTT topic, for readings sent for many sensors at once.

Each sensor in Details shows its limits, and where they come from on hover.

## Alarms
- **Warning or alarm:** warn limits raise a warning; alarm limits an alarm. A warning that becomes an alarm is **escalated** and stays one alarm.
- **One per episode,** with its first, last and peak readings.
- **Only readings from the last 24 hours** raise alarms: sending a year of old readings raises nothing.
- **Who is told:** the {{asset}}'s editors get a notification when it reaches an alarm (not for warnings).

## What you can do here
- **See them:** Home's attention strip counts **sensor alarms to acknowledge** and opens **Sensors past their limits**: each with the {{asset}}, the sensor, its highest (or lowest) reading against the limit, and since when. The sensor in Details shows **Past its limit** or **Past its warning**.
- {needs: edit} **Acknowledge:** on Home. A service account with a role on the {{asset}} can acknowledge too; clients can't.

| Status | Means |
|---|---|
| **Active** | readings past a limit, not acknowledged |
| **Active, acknowledged** | still past it; someone has seen it |
| **Came back** | the readings came back; not acknowledged yet |

Once back and acknowledged, the alarm is closed.

## The first time
Home shows nothing until a sensor has limits and a reading passes one.

:::edition professional
On Professional and Enterprise, other systems receive the `sensor.alarm` event (raised, escalated, cleared) by webhook and in the event feed. See [Webhooks and events](help:webhooks-events).
:::

## Related
- [Sensors on an asset or a tag](help:asset-sensors)
- [Mapping templates](help:sensor-templates)
