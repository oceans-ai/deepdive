# Maintenance systems: work requests out, what was done in

Steps 3 and 4 of the assess-and-decide plan (docs/ASSESS.md). A **generic API** any maintenance system (CMMS) can use. Connectors for named systems (SAP PM, Maximo, …) come later, when a customer needs one (the user's decision, 2026-11-24). Code: `functions/src/api/maintenance.ts`.

## How a maintenance system connects

It uses a **service account** of the organisation (Admin › People and roles › Service accounts; docs/IDENTITY.md): a client id and secret for Keycloak's client credentials, and a role at a scope like a person. Give it a role that may see and add data where it works (to acknowledge work and send back what was done).

## Where the work is: references

Assets and asset tags carry the maintenance system's own references, so a work request says where in its words:

    PUT /v1/assets/:id/external-refs   { refs: [{ system: "SAP-PM", kind: "floc" | "equipment" | "other", id: "WTG-07" }] }
    PUT /v1/tags/:id/external-refs     the same, for a tag (e.g. a blade's equipment number)

## Out: work requests

An **approved** recommendation is a work request. The maintenance system pulls them, or receives them by webhook.

    GET  /v1/orgs/:orgId/work-requests?status=approved,sent,in-progress,deferred&since=2026-11-01T00:00:00Z
    GET  /v1/work-requests/:id
    POST /v1/work-requests/:id/ack   { system, workOrder }     taken in: approved → sent; another number for it refused

A work request:

```json
{ "id": "…", "status": "approved", "action": "repair", "actionLabel": "Repair", "method": null,
  "urgency": { "kind": "by", "date": "2026-09-30" }, "dueDate": "2026-09-30", "critical": false,
  "reason": "…", "scope": "",
  "asset": { "id": "…", "name": "…", "assetClass": "wind-turbine", "externalRefs": [ … ], "site": { "id": "…", "name": "…" } },
  "location": { "text": "Blade A · 12 m from root · Leading edge", "tags": [{ "id": "…", "name": "…", "externalRefs": [ … ] }] },
  "defects": [{ "caseId": "…", "defectClass": "Crack", "condition": "moderate", "severityLabel": "Moderate", "placeText": "…" }],
  "proposedBy": "…", "proposedAt": "…", "decidedBy": "…", "decidedAt": "…", "qualification": null,
  "external": { "system": "…", "workOrder": "…" }, "outcome": null, "link": "https://…/dashboard/assets/…/assess" }
```

`dueDate`: the date given, the day it was decided for "immediately", none for "at the next planned maintenance" or "by the next inspection" (the urgency says which).

### Webhooks

    GET    /v1/orgs/:orgId/webhooks            administrators; never the secrets, and each one's last delivery
    POST   /v1/orgs/:orgId/webhooks            { url, events? } → { id, url, events, secret } (the secret shown once)
    DELETE /v1/webhooks/:id

Events: `work-request.approved` (a recommendation approved) and `work-request.updated` (sent, in progress, deferred, done, what was done). On Professional and Enterprise a webhook may also ask for the event catalogue's events (docs/EVENTS.md). The asset owner's and the workspace's webhooks both get them (a vendor working on an enterprise's assets may have its own).

Each call is `POST url` with JSON `{ event, at, workRequest }` and the headers `X-DeepDive-Event`, `X-DeepDive-Delivery`, `X-DeepDive-Timestamp` and `X-DeepDive-Signature: sha256=<hex>`: the HMAC-SHA256 of `<timestamp>.<body>` with the webhook's secret. Check it, and refuse an old timestamp. A call answered with anything but 2xx is retried by the work queue (5 times); each attempt is kept (`webhook_deliveries`).

Webhooks go only to https addresses, and never to a private or local address (checked again at each call), unless the installation allows it: `WEBHOOKS_ALLOW_PRIVATE=1`, set in `dev/api.env.local` for local development only. Checked when connecting too, not only when saved: a name that answers differently to the call (DNS rebinding) is refused, IPv4 hidden inside IPv6 (`::ffff:…`, NAT64) and carrier-grade NAT (100.64/10) count as private, and redirects are never followed (`functions/src/net-guard.ts`).

## In: what maintenance did

    POST /v1/maintenance/updates
    { "workRequestId": "…" }  or  { "system": "…", "workOrder": "…" }  (or "orgId": kept for a person when neither matches)
    + "status": "in-progress" | "done" | "deferred",
      "outcome": "repaired" | "replaced" | "no-defect-found" | "worse-than-reported" | "deferred" | "other",
      "completedAt": "2026-06-15", "notes": "…", "severityFound": 2, "hours": 3, "parts": ["…"], "idempotencyKey": "…"

- **Matched** by the work request's id, else by the work order number given when it was acknowledged: applied (201).
- **Not matched**, with `orgId`: kept for a person (202). `GET /v1/orgs/:orgId/maintenance/updates?status=unmatched` lists them; `POST /v1/maintenance/updates/:id/link { workRequestId }` applies one.
- **The same update twice** (its `idempotencyKey`, else its contents) is applied once; the second answer says `duplicate`.
- **Status:** repaired, replaced and no-defect-found mean done. Deferred needs `notes` saying why. An update that makes no sense for the recommendation as it stands is refused (409).

Applied:
- the recommendation's status, and its outcome (what was done, when, by whom, from the API or the app);
- a repair or replacement becomes an event in the asset's lifecycle (at the defects' tags), which moves its schedule on;
- in Assess, a defect seen again at a visit after its recorded repair is flagged **came back** (a filter too).

**In the app**: "Record what was done" on a recommendation in Assess does the same, for operators without a maintenance system.

## What it teaches (step 5)

What maintenance found where a finding was is the strongest label there is (`maintenance.ts noteOnFindings`). Each finding a done recommendation covered keeps it: `field: { outcome, at, severityFound, recommendationId }`.

| Found | For the AI | For growth |
|---|---|---|
| repaired, replaced, worse than reported | the defect was real: a training label as good as a second person's check (weight 1: `ai-training-set.ts weightOf`) | a repair or replacement ends the defect's growth: steps between two visits with a repair between them are not measured (`api/progression.ts`; the track lists its `repairs`) |
| no defect found | not a training label any more; its patch teaches "not a defect" (an `ai_feedback` rejection, reason `field-not-found`, a hard negative like any other) | |

Admin › AI › Models › **What maintenance found**: by class, for the AI's findings and people's, what was found on site and the share right on site (confirmed ÷ confirmed + nothing found). `GET /v1/orgs/:orgId/ai/field-outcomes`.

## Checks

`dev/smoke/maintenance_smoke.py`: references, a webhook (pushed, signature checked), pulling, acknowledging, updates (refused, applied once, the lifecycle event, came back), an unmatched one linked, what it teaches (findings, the AI's hard negative, growth not measured across a repair, the summary by class), recording in Assess. The webhook receiver runs in the test; see its header for `RECEIVER_HOST`.
