# Many sensors at once, and mapping templates (integrations plan I3)

A historian, SCADA or condition-monitoring system knows its points by its own tags (`WTG01.GBX.VIB_RMS`). Give each deepdive sensor that tag as its **source**, and the system can send readings for hundreds of sensors in one call, without knowing deepdive's ids. A **mapping template** sets up the same sensors, with their source tags, on every turbine of a model or every block of a plant type.

| Code | What it does |
|---|---|
| `functions/src/environment/sensor-feeds.ts` | the intake by source tag, the templates |
| `functions/src/api/sensor-feeds.ts` | the routes |

In the app it is **Admin › Sensors and data feeds** (under Industry setup in Admin's menu); a single sensor's source tag is set in Details › Sensors.

Checked by `dev/smoke/sensor_feeds_smoke.py`, with made-up outside systems (`dev/smoke/stubs.py`):
- a historian bridge pushes three turbines' tags in one call;
- a reporting system reads the values back;
- a webhook endpoint receives the alarms the template's limits raise.

## Sending readings by source tag (Professional and Enterprise)

    POST /v1/orgs/:orgId/readings
      { "readings": [ { "source": "WTG01.GBX.VIB_RMS", "t": "2026-11-28T10:00:00Z", "v": 3.2 }, … ] }
    or
      { "series": [ { "source": "WTG01.GBX.VIB_RMS", "readings": [ ["2026-11-28T10:00:00Z", 3.2], … ] }, … ] }

    → { accepted, sensors, unknown: [{ source, readings }], refused: [{ source, why }], rejected: [{ source, i, why }], alarms: { raised, cleared } }

- **Up to 50,000 readings** a call. Times and values are as for one sensor (docs/ENVIRONMENT.md): ISO or epoch, the sensor's factor applied, a moment sent again with another value is a correction (the value before is kept in `sensor_corrections`); times need their offset and are refused past `SENSOR_MAX_AGE_DAYS`. A gateway's batches carry `seq` (docs/EDGE.md).
- **Each source tag is one sensor in the organisation.** A second sensor with the same tag is refused.
- **Tags matching no sensor are not an error.** They are listed in the answer, and counted for the administrator (`GET /v1/orgs/:orgId/sensor-sources/unknown`, the page's "Source tags arriving that match no sensor"). Once a sensor has the tag, it leaves the list.
- **Who may send:** each sensor's asset must be one the caller may edit. A service account with a role on one turbine has the others' readings refused (`refused`), the rest kept.
- **Checked against limits** as they arrive (docs/SENSOR-ALARMS.md).
- Scope `write:sensors`.
- The Python client's `send_by_source(org, [(source, t, v)])` batches for you; the TypeScript client has `sendBySource`.
- On Community the call is refused (`edition`). Each sensor's readings go to its own `/v1/sensors/:id/readings`.

## Mapping templates

A template is a list of sensors, made from a CSV or a list:

    name,source,measure,label,unit,factor,tag,measurement,high,highWarn,low,lowWarn,deadband
    Gearbox vibration,{asset}.GBX.VIB_RMS,,Vibration (RMS),mm/s,,Gearbox,,10,7
    Main bearing temperature,{asset}.MB.TEMP,,Bearing temperature,°C,,Main bearing,,90,80
    Hub anemometer,{asset}.MET.WS,wind,,,0.27778,,,,

| Column | Means |
|---|---|
| `source` | A pattern: `{asset}` is each asset's code, given when applying (its code or name if not) |
| `tag` | The tag's name or code on each asset |
| `measure` | A weather measurement, used first in the asset's conditions |
| `label` and `unit` | Anything else |
| `measurement` | A condition measurement whose limits apply |
| `high`, `highWarn`, `low`, `lowWarn`, `deadband` | Its own limits |

It may name a kind of asset and a model (`Vestas V90`, `String inverter block`).

**Applying a template:**

    POST /v1/sensor-templates/:id/apply   { assets: [{ assetId, code }], dryRun? }

- **What it does to each asset:** the sensors it lacks are made, and those that differ (made from this template before, or of the same name) are changed to match it. None are removed.
- **All checked first.** A missing tag, a source tag another sensor has, or passing the organisation's sensor allowance stops it all, with each problem listed (400), and nothing is made. `dryRun` shows what it would do.
- **The fleet follows the template.** Change the template (a new limit, a new sensor), apply it again, and every asset follows.
- **Who:** administrators make and change templates; anyone who may edit the assets applies them, to their organisation's assets.

**Routes:**

    GET    /v1/orgs/:orgId/sensor-templates
    POST   /v1/orgs/:orgId/sensor-templates       { name, assetClass?, model?, note?, sensors | csv }
    GET    /v1/sensor-templates/:id                (with the assets it was applied to)
    PUT    /v1/sensor-templates/:id
    DELETE /v1/sensor-templates/:id                its sensors stay
    POST   /v1/sensor-templates/:id/apply
