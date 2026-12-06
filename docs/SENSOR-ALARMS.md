# Sensor alarms (integrations plan I3)

A sensor's readings are checked against its limits as they arrive, by whichever route: the API, a CSV file, many sensors in one call, or MQTT. While readings are past a limit there is an alarm. It shows on Home, tells the asset's editors, and is sent as the `sensor.alarm` event by webhook and in the feed.

| Code | What it does |
|---|---|
| `functions/src/environment/sensor-alarms.ts` | the limits, the check, the alarms |
| `functions/src/api/sensors.ts` | the routes |
| `functions/src/jobs/events.ts` | the `sensor.alarm` event |

Checked by `dev/smoke/sensor_alarms_smoke.py`. In that check, made-up outside systems consume what the platform hands out (`dev/smoke/stubs.py`):
- a condition-monitoring system sends readings as a service account;
- a webhook endpoint checks each signature;
- a poller follows the event feed.

## Limits

**A sensor's own limits**, in its unit:

    PATCH /v1/sensors/:id   { limits: { high?, highWarn?, low?, lowWarn?, deadband? } }     null: none of its own

- `highWarn` and `lowWarn` raise a **warning**.
- `high` and `low` raise an **alarm**.
- `deadband`: how far back inside the readings must come before the alarm clears, so a reading hovering at the limit doesn't raise and clear it again and again.

**Or its measurement's limits.** A sensor measuring one of the asset class's condition measurements (`measurement`: wall thickness, pit depth, …) is checked against that measurement's limit. That limit comes from, in order:
1. its tag's own limit;
2. the organisation's limit;
3. the profile's limit.

Which way is worse decides whether the limit is a ceiling or a floor. A limit relative to the nominal value uses the tag's nominal. Details › Sensors shows each sensor's limits and where they come from; the tune button edits them.

## Alarms

| Status | Means |
|---|---|
| `active` | readings past a limit, not acknowledged |
| `acknowledged` | still past it; someone has seen it |
| `cleared` | the readings came back; not acknowledged yet |
| `closed` | back, and acknowledged |

**One alarm per episode.**
- A warning that becomes an alarm is **escalated**; it stays one alarm, keeping the highest level reached.
- The alarm keeps its first, last and peak readings.

**Only readings from the last 24 hours** raise alarms. Sending a year of old readings raises nothing.

**Who is told.** The asset's editors get a notification when it reaches **alarm** (not for warnings). Home's attention strip counts the alarms to acknowledge, and Acknowledge is there.

**Acknowledging.** The asset's editors, or a service account with a role on it, can acknowledge. Clients can't.

    GET  /v1/orgs/:orgId/sensor-alarms?status=open      open = active, acknowledged, cleared; all; or a list
    GET  /v1/assets/:id/sensor-alarms?status=all
    POST /v1/sensor-alarms/:id/acknowledge  { note? }

Scope `read:sensors` / `write:sensors`. The Python client has `set_limits`, `sensor_alarms` and `acknowledge_alarm`; the TypeScript client has the same.

## The event

`sensor.alarm` is sent when an alarm is **raised**, **escalated** or **cleared** (`data.state`). Professional and Enterprise, as with every event (docs/EVENTS.md).

    { "event": "sensor.alarm", "assetId": "…", "data": {
        "state": "raised",
        "alarm": { "id", "level": "warning", "direction": "above", "limit": 7, "peak": 7.9, "firstAt", "lastAt", "status": "active", … },
        "sensor": { "id", "name", "source": "WTG01.GBX.VIB", "label", "unit", "tagId" },
        "asset": { "id", "name", … }, "link": "…" } }

`sensor.source` is the sensor's tag in the customer's own systems (historian, SCADA, MQTT topic), so a receiving system can match the alarm to its own point.
