# deepdive Edge: the gateway (integrations plan I4)

deepdive Edge is a small program that runs on a site or in a plant's DMZ. It reads the plant's own systems (historians, OPC UA servers, MQTT brokers) and sends the readings out to deepdive, where each lands on the sensor with its source tag (docs/SENSOR-FEEDS.md). It is checked against limits (docs/SENSOR-ALARMS.md) and kept over the years (docs/SENSOR-STORAGE.md). Enterprise.

| Where | What |
|---|---|
| `edge/` | the gateway: `src/main.js` (enrolment, settings, sending, state), `src/buffer.js` (store and forward), `src/connectors/` (one file per kind) |
| `functions/src/commercial/gateways-routes.ts` (commercial module) | the platform's side |
| Admin › Sensors and data feeds › **Gateways** | adding one, its enrolment code, what it reads, its state |

Checked by `dev/smoke/edge_run.sh`, which runs a real gateway container and `dev/smoke/edge_gateway_smoke.py`. A made-up link between the site and the platform (`FlakyLink` in `dev/smoke/stubs.py`) is cut for 25 seconds to show store and forward.

## By design

| | |
|---|---|
| **Outbound only** | The gateway calls the platform over HTTPS; nothing calls the gateway. No port is opened on the site or in the DMZ. |
| **Read-only** | Its connectors only read. None has a way to write to a historian, PLC or control system: the code has no write calls. |
| **Store and forward** | Readings go to the gateway's disk first, in segment files, and are removed only once the platform has kept them. A cut link, a restart or a power cut loses nothing; the only exception is the cap: past it (2 GB by default) the oldest go first, counted as dropped. |
| **Its own identity** | Each gateway has its own service account, made with it. Its scopes are `read:sensors` and `write:sensors`, so it can send readings and read its own settings, nothing else. |
| **Plant credentials stay on site** | Passwords for the plant's systems live in the gateway's secrets file; the platform refuses a password in a gateway's settings. |

## Adding a gateway

1. Admin › Sensors and data feeds › Gateways: name it and **Add a gateway**. It gets its own service account and a **one-time enrolment code**, valid 24 hours and shown once.
2. Run it on the site with the code:

       docker run -d --name deepdive-edge --restart unless-stopped -v deepdive-edge:/data \
         -e DEEPDIVE_URL=https://deepdive.example.com -e ENROL_CODE=ABCD-EFGH-JKLM-NPQR deepdive-edge

   The code can also be put in a file, `/data/enrol-code`.

**Enrolment.** The gateway trades the code for its client id and a fresh secret, kept in `/data/state.json` (readable only by it). The code can't be used again. For a reinstall, **New enrolment code** gives another; the old secret stops working when the new code is used.

**Removing it** revokes its service account at once: it can no longer get a token.

## What it reads

Set on the platform under **What it reads** (`PUT /v1/gateways/:id`), and pulled by the gateway every minute or after its next heartbeat:

    [ { "id": "historian", "kind": "pi-web-api", "settings": { "url": "https://pi.plant.local/piwebapi" },
        "points": [ { "source": "WTG01.GBX.VIB_RMS", "address": "\\\\PISRV\\WTG01.GBX.VIB_RMS", "every": 10 } ] } ]

| Field | Means |
|---|---|
| `source` | the sensor's source tag in deepdive |
| `address` | the point in the plant's system |
| `every` | seconds between reads |

**Kinds:**
- `simulated`, for trying a gateway out (`sine:amplitude:period:offset`, `random:min:max`, `counter`, `constant:v`);
- the historians, OPC UA and MQTT (Sparkplug B or JSON), below.

A kind the gateway doesn't have yet is reported as such in its state.

**Secrets**, on the gateway only: `/data/secrets.json` (`{ "historian": { "username": "…", "password": "…" } }`), or environment variables `SECRET_<CONNECTOR ID>_<NAME>`.

## Historians

All three read the same way (`edge/src/connectors/historian.js`):

**Points.**
- Points are grouped by `every`, and each group is read in as few calls as the historian allows.
- Each point keeps its own cursor on the gateway's disk (`/data/cursors/<connector>.json`), the time it has read up to.

**Catching up.**
- After a restart, an outage, or the connector being switched off and on, the gateway reads on from each point's cursor: the historian keeps the history, so nothing is missed.
- The first time, it reads `backfillHours` back (1 by default).
- After a long outage it catches up at most `maxCatchUpHours` (168).
- **Late data:** each read also goes back `overlapSeconds` (30) before the cursor, for values a historian stores a little after their time (buffered at the source). Those not sent yet are sent; those already sent are not sent again.

**Values.**
- Numbers are kept; digital states become their number, booleans 1 or 0.
- Readings the historian marks bad quality are left out, unless `keepBadQuality`.

**Errors** are reported in the gateway's state:
- a wrong password;
- a point that doesn't exist, while the others carry on;
- a database connection that dropped, opened again on the next read.

| Kind | Settings | Secrets | Address |
|---|---|---|---|
| `pi-web-api` (AVEVA PI) | `url` (…/piwebapi), `caFile`?, `insecure`? | `username`, `password` (Basic) | a PI point `\\\\PISRV\\TAG`, an AF attribute `\\\\AF\\DB\\Element\|Attribute`, or `webid:…` |
| `canary` (Canary Views Web API v2) | `url` (…:55236) | `apiToken`, or `username` and `password` | the tag's path |
| `ignition` (its Tag Historian's database) | `database` (postgres, mssql, mysql), `host`, `port`, `name`, `user`, `ssl`? | `password` | the tag path as Ignition keeps it |

**PI Web API.** Each address is looked up once for its WebId. A group's points are read in one `streamsets/recorded` call.

**Canary.** Raw data comes from `getTagData`, following its continuation pages. Quality 192 is Good.

**Ignition.** Reads `sqlth_te` and `sqlth_partitions`, then the monthly `sqlt_data_*` tables in the window. `dataintegrity` 192 is Good. Give it a database account that may only read.

**How far each is checked** (`dev/smoke/edge_historians_smoke.py`, by `dev/smoke/edge_run.sh edge_historians_smoke`). Each runs in a real gateway against a made-up historian in that product's shape (`dev/smoke/stubs.py`):
- a PI Web API with points, an AF attribute, a digital state and bad-quality readings;
- a Canary API with a sign-in and continuation pages;
- an Ignition historian database on Postgres with monthly tables.

The checks: the last hour exactly as the historian has it; new readings as they are written; a 40-second pause filled in from each historian.

**Not yet tried against live servers:**
- real PI, Canary and Ignition servers;
- Ignition on SQL Server or MySQL (same queries, different drivers);
- Kerberos-only PI Web API servers, which need a Basic-enabled endpoint for the gateway.

## OPC UA

`opcua` reads an OPC UA server: a PLC's, a SCADA's or a historian's (`edge/src/connectors/opcua.js`, node-opcua, MIT).

| Settings | Secrets | Address |
|---|---|---|
| `endpoint` (`opc.tcp://plc.plant.local:4840`), `securityMode` (None, Sign, SignAndEncrypt), `securityPolicy` (None, Basic256Sha256, Aes128_Sha256_RsaOaep, Aes256_Sha256_RsaPss), `trustServer`?, `historyCatchUp`? (on), `maxCatchUpHours`?, `keepBadQuality`? | `username`, `password` (anonymous without) | a NodeId: `ns=2;s=WTG01.Gearbox.Vibration`, `ns=3;i=1001` |

**How it reads.**
- Each point is a monitored item in one subscription, sampled every `every` seconds, giving a reading on each change, stamped with the server's source time.
- Bad status is left out.
- An unknown node is reported; the other points carry on.

**Read-only.** It creates a session, a subscription and monitored items, and reads history. It never writes a value or calls a method.

**A lost connection** (a cable, a firewall, a server restart): it starts again, 5, 10, 20, then up to 60 seconds apart. With `historyCatchUp`, each point's gap since its last reading (its cursor) is read from the server's history (HistoryRead, raw values), where the server keeps history.

**Certificates.**
- The gateway makes its own certificate on first start, in `/data/pki/<connector>/own`. With security on, the server's administrator trusts it.
- The server's certificate goes in `/data/pki/<connector>/trusted/certs`, or `trustServer: true` accepts it the first time.

## MQTT and Sparkplug B

`mqtt` reads a broker **inside the plant**, one the platform can't reach (`edge/src/connectors/mqtt.js`). For brokers the platform can reach, the platform's own MQTT intake (docs/MQTT.md) needs no gateway.

| Settings | Secrets | Address |
|---|---|---|
| `url` (`mqtt://`, `mqtts://`, `ws://`, `wss://`), `format` (`sparkplugb` or `json`), `groups` (Sparkplug), `topics` (JSON), `everyMetric`?, `clientId`?, `caFile`?, `insecure`? | `username`, `password` | Sparkplug: `<group>/<edge node>:<metric>` or `<group>/<edge node>/<device>:<metric>`; JSON: the topic, or `<topic>/<field>` |

**Sparkplug B.**
- Births (NBIRTH, DBIRTH) give the metrics' names, aliases and datatypes, and their values.
- Data (NDATA, DDATA) usually comes by alias and without datatypes; both are taken from the birth. A negative Int16 travels as 4294967291 and only its datatype says it is -5.
- Deaths (NDEATH, DDEATH) show as "offline: <node>" in the gateway's state.
- Int8 to Int64, unsigned, Float, Double, Boolean and DateTime are kept. Strings, data sets and templates are skipped.

**The decoder** is the gateway's own (`edge/src/sparkplug.js`, from the Sparkplug B specification's field numbers), so the gateway needs no protobuf or Eclipse library. It is checked against payloads made by pysparkplug (Apache-2.0).

**Read-only, so no Rebirth.** The gateway never publishes, so it never sends Sparkplug commands. A gateway that starts after an edge node was born can't name that node's alias-only data until its next birth. Until then those readings are counted in its state as "waiting for a birth". Most edge nodes are born again when they reconnect, or on a schedule.

**`everyMetric`** sends every metric, even those with no point, named by its address. The platform lists them as source tags arriving unmapped (Admin › Sensors and data feeds), so they can be given to sensors.

**JSON** works as in the platform's intake: a number, `{v, t}`, a list, or an object of several values.

**How far they are checked** (`EDGE_PIP="paho-mqtt asyncua pysparkplug" dev/smoke/edge_run.sh edge_opcua_sparkplug_smoke`). In a real gateway:
- against a made-up OPC UA server (asyncua, keeping history) behind a cable cut for 30 seconds: values exactly as written, the gap read back from history;
- against a made-up Sparkplug edge node and device on the stand-in broker: Double, Int32, negative Int16, large Int64 and a device's Float; unmapped metrics, waiting and death reported.

**Not yet tried:** OPC UA with security on (Sign, SignAndEncrypt) and user names, and live PLCs and brokers.

## Operating states and alarm logs

Besides readings, connectors send **events**: operating states and alarms, for an asset's channels (docs/OPERATIONS.md). A point's `options.as` decides:
- `"state"`: its values are states (PI digital tags, OPC UA text or enumerations, Sparkplug metrics);
- `"alarms"`: an alarm log (PI Event Frames, Ignition's Alarm Journal).

Events go through the same disk buffer as readings and are sent to `/v1/orgs/:orgId/ot-events`. A segment leaves the disk only once both its readings and its events are kept.

## Its state

**What it reports.** Every 30 seconds the gateway sends:
- its version and host;
- the settings it runs;
- each connector's points, readings, last read and error;
- what waits in its buffer (readings, oldest, dropped);
- what it has sent.

**Where it shows.** The Gateways card shows it online (heard from in the last two minutes) or offline, with that state.

**On site.** The same state is in `/data/status.json`, updated every few seconds whether or not the platform can be reached, plus the container's log.

**Sending.** Readings go every 5 seconds, up to 50,000 a call. After a failure it waits 5, 10, 20, then up to 60 seconds between tries. A batch the platform refuses as malformed, or as replayed, is set aside in `/data/rejected` rather than retried for ever.

**In order (security review 2026-11, I9).** Each batch carries `seq`: the name of its first buffer segment (the time it was opened, then a counter), so it only grows. The platform keeps the gateway's last `seq`: the same batch sent again (after a cut link) is kept once, an older one is refused `409 replayed`, and once a gateway has sent a `seq`, a batch without one is refused too. A gateway whose clock goes back sends batches the platform refuses; they wait in `/data/rejected`.

**What the platform keeps.** A reading for a moment already held, with another value, is a correction: the value before is kept in `sensor_corrections` (sensor, time, was, now, who, how). Times must give their offset; readings older than `SENSOR_MAX_AGE_DAYS` (400) are refused, so backfill further back by CSV. A removed or re-enrolled gateway is refused from its next call, on every instance of the API.

## Mutual TLS

Every call a gateway makes after enrolment goes to the platform's **gateway address** (`GATEWAY_MTLS_URL`, port `GATEWAY_MTLS_PORT`, 5443) over mutual TLS (`functions/src/gateway-pki.ts`, `functions/src/api/gateway-tls.ts`, `edge/src/tls.js`).

**The installation's own CA** signs the gateway address's certificate (for `GATEWAY_TLS_HOSTS`) and each gateway's. Gateways trust nothing else, so no public CA is involved.

**The gateway's key.** The gateway makes its own key, kept in `/data/tls/key.pem` (it never leaves the gateway). It sends a certificate request with its enrolment code and gets a 90-day certificate (CN = its id, O = its organisation).

**Both are needed.** Each call carries the gateway's token and its certificate, and the certificate must be that gateway's and still good:
- A gateway's token without its certificate is refused (`mtls-required`).
- Another gateway's certificate is refused (`certificate-not-this-gateway`).
- People and other accounts are refused on the gateway address (`gateways-only`).

**Renewal.**
- **When:** 30 days before expiry, or when an administrator presses **Rotate now** on the Gateways card.
- **How:** the gateway makes a **new key** and asks for a new certificate over its current one, at its next heartbeat. The old certificate is retired the moment the new one is used.

**Revocation.** Enrolling again or removing the gateway revokes all its certificates.

**Settings.**
- `GATEWAY_MTLS=required` (the default where the gateway address runs), `optional` (while moving an installation over) or `off`.
- A gateway reaching the platform through a different address (a firewall's NAT) sets `DEEPDIVE_MTLS_URL`.
- Behind a load balancer, pass TLS through to the gateway address (TCP), so the API sees the client certificate.

**Checked** by `EDGE_PIP="cryptography" dev/smoke/edge_run.sh edge_mtls_smoke`:
- handshakes without a certificate, or with one made outside the CA, fail;
- the refusals above;
- Rotate now: a new key and certificate within one heartbeat, the old one refused after;
- enrolling again and removing.

How this fits a plant's zones and conduits, and IEC 62443: docs/EDGE-SECURITY.md.

## The platform's routes

    GET    /v1/orgs/:orgId/gateways             administrators
    POST   /v1/orgs/:orgId/gateways             { name, note?, roleId? } → { gateway, enrolment: { code, expiresAt } }
    PUT    /v1/gateways/:id                     { name?, note?, connectors? }
    POST   /v1/gateways/:id/enrolment           a new one-time code
    POST   /v1/gateways/:id/certificate/rotate  the gateway renews at its next heartbeat
    DELETE /v1/gateways/:id
    the gateway's own:
    POST   /v1/gateways/enrol                   { code, csr } (no sign-in) → its secret, certificate, the CA, the gateway address
    POST   /v1/gateways/:id/certificate         { csr } → a new certificate (through mutual TLS, with the current one)
    GET    /v1/gateways/:id/config
    POST   /v1/gateways/:id/heartbeat

Adding, enrolling, changing and removing are in the audit log (`integration.gateway`).

Operating states and alarm logs, lined up with findings, are in docs/OPERATIONS.md.

