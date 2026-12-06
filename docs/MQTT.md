# MQTT intake (integrations plan I3)

Many plants already publish their readings to an MQTT broker: HiveMQ, Mosquitto, EMQX or AWS IoT Core, or the MQTT module of Ignition or Kepware. The platform **subscribes to that broker as a client**:
- the plant's side opens no port towards the platform;
- every message becomes readings for the sensor whose source tag is its topic;
- the readings are checked against the sensor's limits (docs/SENSOR-ALARMS.md).

Professional and Enterprise.

| Code | What it does |
|---|---|
| `functions/src/commercial/mqtt-intake.ts` (the commercial module) | the connections, the payloads, the status |
| `functions/src/commercial/mqtt-routes.ts` (commercial module) | setting it up |

In the app it is the **MQTT** card in Admin › Sensors and data feeds.

Checked by `dev/smoke/mqtt_intake_smoke.py`, with made-up outside systems (`dev/smoke/stubs.py`):
- a plant gateway publishes to a stand-in customer broker (`customer-mqtt` in dev/docker-compose.yml, dev/mqtt; made-up login);
- a webhook endpoint receives the alarms.

## Setting it up

**The card asks for:**
- **Broker:** `mqtts://broker.example.com:8883`, or `wss://…` through a web proxy. It must not be on the installation's own network, as with webhooks. Plain `mqtt://` and `ws://` work only for local development (`WEBHOOKS_ALLOW_PRIVATE=1`). An mqtts broker's address is checked when connecting (`functions/src/net-guard.ts`).
- **User name and password.** The password is sealed (functions/src/secret-box.ts) and never shown again. The card shows its last four characters.
- **Client id** (optional).
- **Topics**, one a line: `plant/#`, `site1/+/gbx/#` (`+` is one level, `#` the rest).
- **Drop from the topic** (optional): a prefix taken off before the topic is matched with source tags.

**Test** connects for five seconds and lists the topics it saw, a message of each, and how many readings each gives. A wrong address or password is reported.

**After saving**, the jobs worker picks the change up within half a minute. The card then shows:
- connected or not, since when, and the last error;
- the messages and readings kept;
- the topics arriving, with their message counts.

Topics matching no sensor are counted with the other unknown source tags. Give a sensor that source (Details › Sensors, or a mapping template with `site1/{asset}/gbx/vib`), and its readings are kept from then on.

**Every change is in the audit log** (`integration.mqtt`, docs/AUDIT-LOG.md).

## Payloads

| Message on `plant/wtg01/gbx/vib` | Readings |
|---|---|
| `3.2` | one, now, source `plant/wtg01/gbx/vib` |
| `{"v": 3.2, "t": "2026-11-28T10:00:00Z"}` | one (`v`, `value` or `val`; `t`, `ts`, `timestamp` or `time`: ISO or epoch) |
| `[{"t": …, "v": 3.1}, [t, 3.3]]` | several |
| `{"ts": …, "temp": 61.5, "rpm": 14.2}` on `plant/wtg01/mb` | one per numeric field: sources `plant/wtg01/mb/temp` and `plant/wtg01/mb/rpm` (also `{"t", "values": {…}}`) |

Anything else (text that is not a number, fields that are not numbers) is ignored.

**Sparkplug B** (protobuf payloads, birth and death certificates) comes with the edge gateway (integrations plan I4).

## How it runs

- In the jobs worker, one connection per organisation, reconnecting every 10 seconds when the link drops.
- **Readings are handed over every two seconds** as one batch per organisation, exactly as by `POST /v1/orgs/:id/readings`.
- **One worker reads the brokers at a time** (a Postgres advisory lock), so a second worker doesn't keep every reading twice.
- `MQTT_INTAKE=off` keeps it out of a worker process.
- **Quality of service** 0 by default; 1 when asked, for the broker to resend until it is acknowledged.
- **Read-only:** the platform only subscribes, and publishes nothing to the broker.

## Routes

    GET    /v1/orgs/:orgId/mqtt          { mqtt (passwordSet, passwordLast4; the password never), status, tier }
    PUT    /v1/orgs/:orgId/mqtt          { enabled, url, username, password?, clientId?, topics, qos?, stripPrefix? }   password left out: the one kept
    POST   /v1/orgs/:orgId/mqtt/test     { ok, error?, topics: [{ topic, sample, readings }] }   (the saved settings, or those given)
    DELETE /v1/orgs/:orgId/mqtt          stopped; the broker and its password forgotten

These are for the organisation's administrators.
