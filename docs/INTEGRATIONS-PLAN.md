# Integrations plan: an API for enterprises, then SCADA and PLC data

Agreed 2026-11-27. Steps I1–I4, in order. Edition split at the end.

## Where the API stands (scan of `functions/src/api`, 2026-11-27)

| Area | Status |
|---|---|
| Size | About 800 routes under `/v1`, covering almost everything the app does |
| Scripts and systems signing in | Service accounts with a role at organisation, site or asset level; rotation and revocation; actions recorded under the account's name (docs/SERVICE-ACCOUNTS.md) |
| Company sign-in, user sync | SSO and SCIM (docs/IDENTITY.md) |
| Maintenance systems | Generic API: work requests out, what was done in; signed webhooks with retries; references on assets and tags (docs/MAINTENANCE.md) |
| Sensors | Batches of up to 10,000 readings per sensor, CSV, bulk setup from a mapping file; raw readings kept 90 days, hourly summaries for good, in Postgres (docs/ENVIRONMENT.md) |
| Data out | Findings export per inspection, the live WebSocket, report downloads |
| Large files | Signed and multipart uploads; model and camera import |

**Gaps:**
- No published API contract: no OpenAPI, no line between public and app-only routes, no versioning or deprecation policy.
- No rate limits or quotas per account. The work queue limits processing, not API calls.
- Webhooks only for `work-request.approved` and `work-request.updated`.
- No organisation-wide "what changed since" reads.
- External references only on assets and tags.
- No audit-log API or export.
- Sensor ingest is one sensor per call, stored in plain Postgres.

## I1: an API enterprises can rely on

Progress: **rate limits and quotas done** (docs/API-LIMITS.md); **event catalogue done**: webhooks and the pull feed (docs/EVENTS.md); `sensor.alarm` comes with sensor alarms (I3); **scopes on service accounts' tokens done** (docs/API-SCOPES.md); **the public contract done**: OpenAPI 3.1 at /v1/openapi.json, public reads, Python and TypeScript clients, deprecation policy (docs/API.md); **allowed networks done** (docs/IP-ALLOW-LIST.md). **I1 is complete.** Next: I2.

- A **public API**: a chosen subset of `/v1`, described in OpenAPI 3.1, with Python and TypeScript client libraries and a deprecation policy.
- **Scopes on tokens** (`read:findings`, `write:readings`, …) on top of roles.
- **Rate limits and quotas** per service account and edition.
- An **IP allow-list** for Enterprise.
- **An event catalogue**, by webhook and as a pull feed (`GET /v1/orgs/:id/events?cursor=`). The feed is for OT networks, which take no inbound calls. Events:
  - `finding.created`, `finding.checked`
  - `inspection.sealed`, `report.signed`
  - `recommendation.approved`
  - `weather.alert`, `sensor.alarm`

## I2: enterprise data plumbing

Progress: **what changed, done** (docs/CHANGES.md); **references on every record and the asset register in step, done** (docs/ASSET-REGISTER.md); **the security audit log, done** (docs/AUDIT-LOG.md); **the scheduled export, done** (docs/DATA-EXPORT.md; gzip CSV or JSON lines, Parquet later). **I2 is complete.** Next: I3.

- **Incremental reads** across the organisation (`updatedSince` + cursor) for assets, tags, inspections and findings.
- A **scheduled export** (Parquet or CSV to the customer's bucket) for Snowflake, Databricks and Power BI.
- **External references on every record**, and **bulk upsert of assets and tags by external reference**, to sync the asset register from SAP's functional-location tree.
- An **audit-log API** with a feed for security monitoring (Splunk, Sentinel).
- **Named connectors only on request**:
  - SAP PM and Maximo, on the maintenance API;
  - SharePoint and OpenText, for sealed reports;
  - ArcGIS, through OGC API Features.

## I3: first step into OT data

Progress: **sensor alarms done** (docs/SENSOR-ALARMS.md); **many sensors at once by source tag, and mapping templates, done** (docs/SENSOR-FEEDS.md); **MQTT intake done** (docs/MQTT.md; Sparkplug B with the gateway, I4); **time-series storage and the raw archive done** (docs/SENSOR-STORAGE.md: TimescaleDB where the database has it). **I3 is complete.** Next: I4.

- Finish E3b: alarms on sensor readings (from the profiles' limits), MQTT intake, raw readings archived to files.
- **Multi-sensor ingest**: one call carrying many sensors, named by their source tag.
- **Mapping templates** per turbine model or plant type: one mapping for a fleet.
- **Time-series storage** (TimescaleDB or similar, compressed), keeping the hourly summaries.

## I4: SCADA and PLC data, through a gateway

Progress: **the gateway and its platform side done** (docs/EDGE.md: enrolment, its own ingest-only account, settings pulled, store and forward, state reported; a simulated connector); **historian connectors done** (PI Web API, Canary, Ignition; cursors, catch-up from the historian); **OPC UA and Sparkplug B done** (subscriptions with history catch-up; the gateway's own Sparkplug decoder; read-only, so no Rebirth); **operating states and alarm logs done** (docs/OPERATIONS.md: channels, periods, alarms by id, availability, a finding's alarms on its part since the inspection before; PI Event Frames, Ignition Alarm Journal). **mutual TLS done** (the installation's own CA, keys made on the gateway, 90-day certificates renewed by the gateway, Rotate now, revocation); **IEC 62443 zones, conduits and requirements written up** (docs/EDGE-SECURITY.md, with its gaps). **I4 is complete.**

- **deepdive Edge**: a gateway on site or in the plant's DMZ. Outbound connections only, buffering while the link is down. It reads from:
  - the historian first (PI / AVEVA through PI Web API, Ignition, Canary);
  - OPC UA;
  - MQTT / Sparkplug B;
  - later Modbus TCP, IEC 61400-25 (wind), IEC 61850 (substations) and DNP3.
- **Operating states and alarm logs**, not just numbers. Lining them up with findings is the value: pitch faults ↔ blade findings, inverter trips ↔ hot spots.
- **Read-only by design.** deepdive never writes to a PLC or control system. This is stated in the architecture documents and mapped to IEC 62443 zones and conduits.
- Each gateway gets its own ingest-only service account, with mutual TLS and certificate rotation.
- On-premises installation covers air-gapped sites.

## By edition (proposed)

| | Community | Professional | Enterprise |
|---|---|---|---|
| API, service accounts | ✓ (low rate limits) | ✓ | ✓ (higher limits, IP allow-list) |
| Webhooks and event feed | — | ✓ | ✓ |
| Incremental reads, scheduled export | — | — | ✓ |
| Bulk asset register sync, external references | basic | ✓ | ✓ |
| Audit-log API, security monitoring feed | — | — | ✓ |
| Sensors (API and CSV) | 5 | 500 | unlimited |
| MQTT, multi-sensor ingest | — | ✓ | ✓ |
| Edge gateway, SCADA and historian connectors | — | — | ✓ |
| Named CMMS, document or GIS connectors | — | — | ✓ (on request) |
