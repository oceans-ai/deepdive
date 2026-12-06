# Operating states and alarm logs (integrations plan I4)

What an asset was doing (running, stopped, faulted, curtailed, in maintenance) and which alarms its control system raised, lined up with what inspections find. For example: the pitch faults on a blade's pitch system since the last inspection, beside the erosion found on that blade; or the inverter trips beside a hot spot.

| Code | What it does |
|---|---|
| `functions/src/commercial/operations.ts` (the commercial module) | channels, events, the views |
| `functions/src/commercial/operations-routes.ts` | the routes |

**In the app:**
- Details › **Operating states and alarms**: setting up the channels;
- Overview › **Operations**: the state band, hours, availability, top alarms;
- Review, on a finding: **Operations before it was found**.

**Where events come from:** your SCADA or historian through the API, or a deepdive Edge gateway (docs/EDGE.md).

Checked by `dev/smoke/edge_operations_smoke.py` (`dev/smoke/edge_run.sh edge_operations_smoke`), with made-up outside systems:
- a SCADA system sends two months of states and an alarm log as a service account;
- a real gateway reads PI digital states, PI Event Frames and an Ignition Alarm Journal.

## Channels

A channel is one source of states or alarms on an asset, or on one of its tags. It is named by its **source tag** in your systems (`WTG01.STATE`, `WTG01.ALARMS`), unique in the organisation.

    POST /v1/assets/:id/channels   { name, kind: "state" | "alarms", source, tagId?, codes? | codesCsv? }

**Codes** say what each code means (optional; a CSV in the app):

    code,label,category,severity,tag
    1,Production,running
    5,Fault,fault
    PITCH_A_03,Pitch A converter fault,,fault,Pitch system A

| Column | Means |
|---|---|
| `category` (states) | running, stopped, fault, curtailed, maintenance or other. Without one it is guessed from the name: Production, Run → running; Fault, Trip → fault; Standby, Stop → stopped; Curtail, Derate → curtailed; Service, Maintenance → maintenance. |
| `severity` (alarms) | info, warning, fault or critical |
| `tag` (alarms) | the part the alarm concerns: the tag's name or code on the asset. This is how an alarm is put beside the findings on that part. |

## Sending events (Professional and Enterprise)

    POST /v1/orgs/:orgId/ot-events   { events: [ … up to 20,000 ] }

    a state           { "source": "WTG01.STATE", "t": "2026-11-28T10:00:00Z", "code": "5" }
    an alarm raised   { "source": "WTG01.ALARMS", "t": …, "code": "PITCH_A_03", "id": "evt-8812", "severity"?: "fault", "end"?: … }
    an alarm cleared  { "source": "WTG01.ALARMS", "t": …, "id": "evt-8812", "cleared": true }   (or by its code: the latest open one)

**States are periods.** Each state lasts until the next. States may arrive in any order, a backfill included: the periods are closed again in time order.

**Alarms are kept once.**
- With the source system's `id`, an alarm sent again is kept once, and a later `end` or `cleared` closes it.
- Without an id, an alarm is known by its code and start.

**Sources matching no channel** are listed as unmapped source tags (Admin › Sensors and data feeds).

The Python client has `send_events`, the TypeScript client `sendEvents`.

## Reading operations

    GET /v1/assets/:id/operations?from=&to=&tags=   (30 days by default, up to three years)
    GET /v1/findings/:id/operations

**What an asset's operations give:**
- each state period (clipped to the window), with its category;
- hours per category;
- **availability**: the time not in fault, stopped or maintenance, out of the time with a known state;
- the alarms, and the top alarm codes (how often, for how long, the first and last).

**What a finding's operations give:** the same, for the asset that finding is on:
- **from** the inspection before the one that found it (or 90 days back) **to** the day it was found;
- the **alarms on its part**: its tags, the tags above them and those below them. A finding on blade A gets the alarms on blade A's pitch system, not the generator's.

Who: whoever may see the asset, and the finding as they may see it.

## From a gateway

Each gateway connector maps to channels in its own way:

| Connector | States | Alarm logs |
|---|---|---|
| `pi-web-api` | a digital tag with `options.as: "state"`: its state names | **Event Frames**: the address an AF database, `options.as: "alarms"`, `options.element` a name filter (`WTG01*`). Each frame is an alarm (its template, else its name, as the code), raised at its start and cleared at its end. Open frames are read again until they close. |
| `ignition` | — | **Alarm Journal** (`alarm_events`, or `settings.alarmTable`): the address a source prefix (`prov:default:/tag:wtg01/`). Active events raise, clear events clear (by event id), acknowledgements are left out, priority becomes severity. |
| `opcua` | a node with `options.as: "state"`: its text or enumeration values | (OPC UA Alarms & Conditions: not yet) |
| `mqtt` (Sparkplug B, JSON) | a metric with `options.as: "state"` | — |
| `simulated` | `state:Running,Stopped,Fault:<seconds>` | `alarms:CODE1,CODE2:<seconds>` |

Each point's `source` is the channel's source tag.

**Checked** against made-up PI and Ignition stand-ins. Not yet checked:
- OPC UA and Sparkplug state points (built on the same paths as their readings);
- live servers.
