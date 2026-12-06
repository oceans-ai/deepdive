# The security audit log (integrations plan I2)

The audit log records who changed an organisation's access and settings, from where, and what the API refused. It is for the organisation's security people and their monitoring tools (Splunk, Microsoft Sentinel, Elastic).

| Code | What it does |
|---|---|
| `functions/src/audit.ts` | writing the log |
| `functions/src/api/audit.ts` | reading it |

In the app it is the **Audit log** card in Admin › Sign-in and security. Checked by `dev/smoke/audit_log_smoke.py`.

## What is recorded

The API writes an entry for every call that:

| Kind | Actions |
|---|---|
| **Changes access** | roles, grants, members, invitations, service accounts (`access.*`) |
| **Changes security** | sign-in security, SSO, SCIM, a second step reset, allowed networks, a person's own sessions and second steps (`security.*`) |
| **Changes integrations and governance** | webhooks (`integration.webhook`); engagements, handovers, accountability, qualifications, signing settings (`governance`) |
| **Touches reports** | signed, reviewed, issued, locked, a change request (`report.*`) |
| **Changes the installation** | the operator's settings (`operator.setting`) |
| **Removes anything** | every DELETE and the deletion routes (`data.delete`) |
| **Takes data out in bulk** | the findings export, the sealed report, the asset register sync, what changed (`data.*`) |
| **Is refused** | 401, 403 and 429, with the refusal's code: `unauthenticated` (a bad or expired token), `mfa-required`, `session-expired`, `ip-not-allowed`, `insufficient-scope`, `rate-limited`, `quota-exceeded`, … |

**The same refusal again within a minute** counts on the first entry (`repeats`), so a script retrying, or someone trying tokens, doesn't flood the log. Reading what changed again within ten minutes counts the same way: a feed is polled.

**Each entry holds:**
- when, and the action;
- the outcome (`done` or `denied`), with the HTTP status and code;
- the method and path;
- who: id, name, and whether a person, a service account or an operator;
- the address, as seen through trusted proxies (docs/IP-ALLOW-LIST.md), and the user agent;
- the organisations it concerns.

**Never a request's body:** it may hold secrets or personal data.

**What an entry doesn't cover:** what changed inside an inspection (findings, reports' text) is in the inspection's own history in the app.

**Recorded on every edition**, so an organisation moving to Enterprise sees its history.

**Settings that judge the record** are recorded too: thickness rules, profiles, adopted classes, packs, schedules and standards values (`standards.setting`), and an organisation's own settings (`organisation.setting`). Removing data sets, moving or removing items, and removing an image's markings are `data.delete`.

## Kept whole (security review 2026-11, phase 2)

- **Kept forever by default.** `AUDIT_KEEP_DAYS` (0 by default: keep everything) sets a limit. Before pruning, an *anchor* entry is written that names the last entry kept, so the chain can still be checked from there.
- **Append-only.** A database trigger (`audit_log_guard`) refuses changing an entry (only its repeats counter may grow) and removing one. Pruning is the only exception, inside its own transaction.
- **Chained.** Each entry holds the hash of the one before (`prev_hash`) and its own (`hash`), written in order under a lock. The operator page's installation check **Audit log** follows the chain and names the first entry that breaks it: one changed or removed behind deepdive's back, with the guard switched off.
- **Fails closed.** A change the log must record is refused (503) while the log cannot be written, instead of going through unrecorded.
- `AUDIT_LOG=off` turns it off for tests only; it is ignored when `NODE_ENV=production`.

## Reading it (Enterprise)

    GET /v1/orgs/:orgId/audit?cursor=<cursor>&outcome=denied&action=access.&actor=<uid>&since=2026-11-01&limit=200
        → { entries: [{ id, seq, at, action, outcome, status, code, method, path, actor { id, name, kind }, ip, userAgent, repeats, orgIds }], cursor, more }
    GET /v1/orgs/:orgId/audit?latest=50                      the newest 50, newest first
    GET /v1/orgs/:orgId/audit?cursor=<cursor>&format=ndjson  one entry a line; the next cursor in X-Next-Cursor, X-More: true while there are more
    GET /v1/operator/audit                                   the whole installation (operators), with the same filters

**Who:** its administrators and those who manage its access. A service account given that role can feed a monitoring tool.

**Refusals before sign-in** (a bad token) concern no organisation until the caller is known. They are in the installation's log, at `GET /v1/operator/audit`.

**Feeding a monitoring tool:**
1. Start with `cursor=now`.
2. Every minute or so, ask for the entries after the last cursor, with `format=ndjson`.
3. Keep `X-Next-Cursor`. While `X-More` is true, ask again at once.

Most tools can poll a JSON or ndjson address with a bearer token: Splunk's HTTP input apps, Sentinel's codeless connector, Elastic's httpjson input. The Python client has `dd.audit(org, cursor)`.
