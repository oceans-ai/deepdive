---
id: mqtt-intake
title: MQTT
summary: The platform subscribes to your MQTT broker as a client, and each topic's messages become readings for the sensor with that source tag.
area: sensors
screens:
  - /dashboard/admin/sensor-feeds#mqtt
industries: all
edition: professional
keywords: MQTT, broker, HiveMQ, Mosquitto, EMQX, AWS IoT, Ignition, Kepware, topic, subscribe, mqtts, wss
order: 60
---
## What this screen is for
Admin › **Sensors and data feeds** › **MQTT**. If your plant already publishes readings to an MQTT broker (HiveMQ, Mosquitto, EMQX, AWS IoT, an Ignition or Kepware MQTT module), deepdive subscribes to it as a client. Your side opens no port towards the platform, and the platform publishes nothing.

## What you can do here
- {needs: settings} **Connect your broker:** **Broker** (e.g. `mqtts://broker.example.com:8883`, or `wss://…` through a web proxy), **User name**, **Password**, **Client id (optional)**, **Topics** one a line (`+` is one level, `#` the rest), and **Drop from the topic (optional)**: a prefix taken off before the topic is matched with source tags. Tick **On**, then **Save**.
- {needs: settings} **Test:** connects for five seconds and lists the topics it saw, a message of each and how many readings each gives, or what went wrong.
- {needs: settings} **Remove:** stops it, and forgets the broker and its password.
- **Watch it:** the card shows whether it is **Connected**, since when, the messages and readings kept, the last error, and **Topics arriving** with their message counts.

## The first time
The form is empty. Fill in the broker and topics, **Test**, then **Save** with **On** ticked. The change is picked up within half a minute.

## What a message gives
| Message on `plant/wtg01/gbx/vib` | Readings |
|---|---|
| `3.2` | one, now |
| `{"v": 3.2, "t": "2026-11-28T10:00:00Z"}` | one at that time (`v`, `value` or `val`; `t`, `ts`, `timestamp` or `time`) |
| a list of those | several |
| `{"ts": …, "temp": 61.5, "rpm": 14.2}` on `plant/wtg01/mb` | one per numeric field: sources `plant/wtg01/mb/temp` and `plant/wtg01/mb/rpm` |

Anything else is ignored.

## Good to know
- **Each topic is a source tag.** Topics matching no sensor are counted with the other unknown source tags on **Sending readings**. Give a sensor that source (Details › Sensors, or a mapping template with `site1/{asset}/gbx/vib`) and its readings are kept from then on.
- **The password** is sealed and never shown again: only its last four characters.
- **The broker must be reachable from the internet**, not on the installation's own network. For a broker only reachable inside the plant, use a [deepdive Edge gateway](help:edge-gateways).
- **Readings are checked against limits** as they arrive.
- **Sparkplug B** payloads are read by the gateway, not by this intake.
- Every change is in the audit log.
- On Community the tab says it comes with Professional and Enterprise.

## Related
- [Sending readings for many sensors](help:sensor-feeds-intake)
- [deepdive Edge gateways](help:edge-gateways)
