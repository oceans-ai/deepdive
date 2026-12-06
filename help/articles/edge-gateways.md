---
id: edge-gateways
title: deepdive Edge gateways
summary: A small read-only program on site or in the plant's DMZ that reads your historians, OPC UA servers and MQTT brokers and sends the readings out over mutual TLS.
area: integrations
screens:
  - /dashboard/admin/sensor-feeds#gateways
industries: all
edition: enterprise
keywords: gateway, edge, deepdive Edge, PI, AVEVA PI Web API, Canary, Ignition, OPC UA, Sparkplug B, MQTT, DMZ, enrolment code, mutual TLS, certificate, IEC 62443, store and forward, historian
order: 40
---
## What this screen is for
Admin › **Sensors and data feeds** › **Gateways**. deepdive Edge runs on a site or in the plant's DMZ. It reads your historians, OPC UA servers and MQTT brokers and sends the readings (and operating states and alarm logs) to deepdive, where each lands on the sensor with its source tag.

- **Outbound only:** it calls the platform over HTTPS; nothing calls it, and no port is opened on the site.
- **Read-only:** its connectors have no way to write to a historian, PLC or control system.
- **Store and forward:** readings go to its own disk first and are removed only once the platform has kept them (up to 2 GB by default; past that the oldest go first, counted as dropped).
- **Credentials stay on site:** passwords for your systems live in the gateway's secrets file; the platform refuses a password in a gateway's settings.

## What you can do here
- {needs: settings} **Add a gateway:** type its name › **Add a gateway**. It gets its own service account and a **one-time enrolment code**, valid 24 hours and shown once, with the `docker run` line to start it on the site.
- {needs: settings} **Say what it reads:** **What it reads** › its connectors as JSON: each with an `id`, a `kind`, its `settings` (addresses, no passwords) and its `points`: `source` (the sensor's source tag), `address` (the point in your system) and `every` (seconds between reads) › **Save**. The gateway picks it up within a minute.
- {needs: settings} **New enrolment code:** for a reinstall. The old secret stops working when the new code is used.
- {needs: settings} **Rotate now:** the gateway makes a new key and gets a new certificate at its next report; the old one stops then.
- {needs: settings} **Remove:** its service account is revoked at once and it can't send any more.
- **Watch it:** each gateway shows **Online**, **Offline** or **Waiting to be enrolled**, when it was last seen, its version, readings sent and waiting on it (and any dropped), its certificate's expiry, and each connector's points, readings, last read and error. The tab's badge counts gateways offline.

## The first time
The tab says **None yet**. Name the gateway and **Add a gateway**, then run it on the site within 24 hours with the code shown. To try it out before connecting real systems, use the `simulated` kind, which the form suggests.

## What it reads
| Kind | Reads | Address |
|---|---|---|
| `pi-web-api` | AVEVA PI points, AF attributes, digital states, Event Frames | a PI point, an AF attribute or a WebId |
| `canary` | Canary Views (Web API v2) | the tag's path |
| `ignition` | Ignition's Tag Historian database (and its Alarm Journal) | the tag path as Ignition keeps it |
| `opcua` | an OPC UA server (a PLC's, a SCADA's or a historian's) | a NodeId, e.g. `ns=2;s=WTG01.Gearbox.Vibration` |
| `mqtt` | a broker inside the plant, Sparkplug B or JSON | Sparkplug: group/edge node:metric (e.g. `plant1/wtg01:gbx_vib`); JSON: the topic |
| `simulated` | made-up values for trying it out | e.g. `sine:2:600:4` |

Historians are read from each point's last reading on: after an outage the gateway catches up from the historian's own history. OPC UA can read back the gap from the server's history too.

## Mutual TLS
After enrolment every call goes to the platform's gateway address over mutual TLS. The gateway makes its own key, which never leaves it, and gets a 90-day certificate from the installation's own certificate authority. It renews it by itself 30 days before expiry. A gateway's token without its certificate, or with another gateway's, is refused. Enrolling again or removing the gateway revokes its certificates.

## Good to know
- **Its own identity:** the gateway's service account may only send readings and read its own settings (`read:sensors`, `write:sensors`).
- **Where to put it:** in the industrial DMZ, reading the systems that already collect the data (historians, SCADA, the site broker). Firewall it to those hosts and ports, and outbound to the platform only. The installation's operators have the zones, conduits and IEC 62443 notes (docs/EDGE-SECURITY.md); it is not a certification.
- **Sparkplug B:** the gateway never publishes, so it never asks a node to be born again; data from a node born before the gateway started waits for its next birth.
- **For a broker the platform can reach,** the platform's own [MQTT](help:mqtt-intake) intake needs no gateway.
- **Batches in order:** each batch it sends is numbered. A batch sent again is kept once; an older one, or one without its number, is refused as replayed and set aside on the gateway.
- **Removed means removed at once:** removing a gateway, or enrolling it again, refuses its calls from that moment.
- Adding, enrolling, changing and removing gateways are in the audit log.
- On other editions the tab says it comes with Enterprise.

## Related
- [Sending readings for many sensors](help:sensor-feeds-intake)
- [Operating states and alarm logs](help:operations-channels)
- [Service accounts](help:service-accounts)
