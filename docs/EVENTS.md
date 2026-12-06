# Events: webhooks and the pull feed (integrations plan I1)

This doc covers what happened on the platform that another system may want to act on. Each event is:
- **pushed** to a webhook, signed;
- **kept in a feed**, which systems that take no inbound calls (plant networks, systems behind a firewall) pull.

Available on Professional and Enterprise. On Community, events are not kept; webhooks there carry only the work requests (docs/MAINTENANCE.md).

Checked by `dev/smoke/events_smoke.py`.

| Code | What it does |
|---|---|
| `functions/src/events.ts` | the catalogue, the table, publishing, the feed |
| `functions/src/jobs/events.ts` | raises the events |
| `functions/src/api/events.ts` | the feed's routes |
| `functions/src/api/maintenance.ts` | the webhooks |

## The catalogue

| Event | When | Told to |
|---|---|---|
| `finding.created` | A finding is made: by a person, an AI scan, an import or a script | The organisation doing the inspection |
| `finding.checked` | A second person checked a finding | The organisation doing the inspection and the asset's owner |
| `report.signed` | An approver signed a report (one event per signature) | The organisation doing the inspection |
| `inspection.sealed` | An inspection is sealed: its final report is approved, or an amendment is closed (a new revision) | The organisation doing the inspection and the asset's owner |
| `recommendation.approved` | A recommendation is approved; the body is the work request (as `work-request.approved`) | The asset's owner and the workspace |
| `weather.alert` | Severe weather or a disaster near an asset, to look at | The asset's owner |
| `sensor.alarm` | A sensor past its limit: raised, escalated (a warning became an alarm), cleared (docs/SENSOR-ALARMS.md) | The asset's owner |

The asset's owner is told only of findings once they are checked: a client sees checked findings (client-view.ts).

### How events are raised

- The jobs worker raises events from the records' changes. So an event comes whatever made the change.
- An event is raised once, even when a change is handled twice. It is kept once for each organisation it is told to.

## Every event

The same body is used in the feed and in a webhook call:

```json
{ "id": "evt_1234", "event": "finding.checked", "at": "2026-11-28T10:00:02.120Z", "orgId": "example.com", "assetId": "…",
  "data": { "finding": { "id", "defectClass", "severity", "kind", "origin", "reviewStatus", "confidence", "imageId",
                         "tags": [{ "id", "name", "externalRefs" }], "link" },
            "asset": { "id", "name", "assetClass", "siteId", "externalRefs" }, "inspection": { "id", "name", "date" },
            "checkedBy": "…", "checkedAt": "…" } }
```

The `data` field differs by event:

| Event | Fields in `data` |
|---|---|
| `inspection.sealed` | `inspection`, `asset`, `revision`, `reportId`, `sealedAt`, `fingerprint`, `counts`, `amends`, `link` |
| `report.signed` | `report { id, title }`, `inspection`, `asset`, `signer { name, orgName, tier, role, qualification }`, `signedAt`, `approvers` |
| `recommendation.approved` | `workRequest` (docs/MAINTENANCE.md) |
| `weather.alert` | `alert { id, severity, headline, firstDay, lastDay, status, events }`, `asset`, `lastInspection`, `link` |
| `sensor.alarm` | `state` (raised, escalated, cleared), `alarm` (the SensorAlarm shape: level, direction, limit, peak, first/last/cleared times, status), `sensor { id, name, source, label, unit, tagId }`, `asset`, `link` |

`externalRefs` are the maintenance system's references (functional location, equipment number), so a receiving system can find the asset in its own records.

## The pull feed

    GET /v1/orgs/:orgId/events?cursor=<cursor>&types=finding.checked,inspection.sealed&limit=100
        → { events: [...], cursor: "1240", more: false }

**The cursor:**
- Start with `cursor=now`. It returns no events, and the cursor to use from now on.
- With no cursor at all, the feed starts at the oldest event kept.
- Each page hands back a cursor. Pass it to get the next page.
- While `more` is true, ask again at once. Otherwise, poll, for example every minute.

**Paging and filters:**
- Events come oldest first, up to `limit` (100 by default, at most 500).
- `types` limits the feed to some events.
- `latest=N` gives the newest N events (at most 50), newest first. It is for people to look at, not for paging.

**Timing and retention:**
- An event appears in the feed about 2 seconds after it was raised. This way an event written a moment late is not skipped.
- Events are kept 30 days.

**Who can read it:**
- the organisation's members, including its service accounts, and those who can see it;
- each of them gets only the events on assets they may see. A service account given a role at one site gets that site's events.

**Rate limits:** a feed call counts as 2 calls (docs/API-LIMITS.md).

## Webhooks

Administrators set webhooks up in Admin › Sign-in and security › **Webhooks and events**. That card also shows each webhook's last call and the latest events.

    GET    /v1/orgs/:orgId/webhooks           { webhooks (no secrets; last call; failures), events, catalogue }
    POST   /v1/orgs/:orgId/webhooks           { url, events? } → { id, url, events, secret }   the secret shown once
    PUT    /v1/webhooks/:id                   { events }
    POST   /v1/webhooks/:id/test              a signed "ping" (202)
    DELETE /v1/webhooks/:id
    GET    /v1/events/catalogue               the event types

**Each call:**
- It is a `POST` of the event's JSON.
- It carries these headers:
  - `X-DeepDive-Event`
  - `X-DeepDive-Delivery`
  - `X-DeepDive-Timestamp`
  - `X-DeepDive-Signature: sha256=<hex>`: the HMAC-SHA256 of `<timestamp>.<body>`, made with the webhook's secret.
- Check the signature and refuse old timestamps.
- Use the event's `id` to ignore an event you have already handled.

**Delivery:**
- A call answered with anything but 2xx is retried by the work queue, 5 times.
- Each attempt is kept.
- Webhooks go only to https addresses, never to a private or local address (see docs/MAINTENANCE.md).
