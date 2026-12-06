---
id: public-api
title: The public API
summary: The routes other systems may rely on (OpenAPI 3.1), the Python and TypeScript client libraries, token scopes, rate limits and versioning.
area: integrations
industries: all
keywords: API, REST, OpenAPI, openapi.json, SDK, Python, TypeScript, client library, token, bearer, scopes, rate limit, 429, Retry-After, quota, deprecation, pagination, cursor
order: 10
---
## What this is for
Scripts and systems use deepdive through its public API: an asset register, a maintenance system, a data warehouse, a plant historian. The **contract** is the set of routes they may rely on.

## The contract
- Described in **OpenAPI 3.1**, served by every installation at `/v1/openapi.json` on its API address, without sign-in.
- It covers: what the caller may do; {{sites}}, {{assets}} and their tags, with references in your other systems; inspections; findings; sealed reports (revision, fingerprint, verify code, PDF); maintenance work requests; sensors, readings, alarms, mapping templates and the MQTT intake; operating states and alarm logs; gateways; events and webhooks; the audit log; and your organisation's API use.
- Every answer says whether its route is `public` or `internal` (the `X-DeepDive-API` header). Internal routes are the app's own and may change at any release.
- **Lists** are paged: `limit` (100 by default, at most 500) and `cursor`. While `more` is true, ask again with the cursor handed back.
- **Shapes:** {{sites}}, {{assets}}, tags, inspections and findings have the same shape in the reads, the events and the data export, each with `externalRefs`, its references in your systems.

## Signing in
1. {needs: settings} An administrator makes a **service account** (Admin › Sign-in and security › **Service accounts**). It holds a role, and may be limited to some areas (scopes).
2. The script gets a token from the installation's sign-in with its client id and secret (client credentials). The token lasts a few minutes; ask again when it runs out.
3. Each call carries it: `Authorization: Bearer` and the token.

See [Service accounts](help:service-accounts).

## Scopes
A service account limited to some areas may only make calls in them, whatever its role. Scopes never give more than the role does, and people are not limited by them. Each area (assets, inspections, findings, reports, 3D models, maintenance, sensors, weather, events, AI, organisation) has a read and a write scope (`read:sensors`, `write:sensors` …); write includes read. A call outside them is refused with 403 `insufficient-scope`, and the answer lists the scopes that would allow it. A scoped account can't open live updates: it reads the event feed instead.

## Rate limits
| | Community | Professional | Enterprise |
|---|---|---|---|
| Calls a minute, per service account | 60 | 600 | 3,000 |
| Calls a day, all your service accounts together | 5,000 | 200,000 | no quota |

- People using the app are never slowed (3,000 calls a minute each).
- Every answer carries `RateLimit-*` headers (and `X-Quota-*` for a daily quota). Over a limit the answer is 429 with `Retry-After` in seconds: wait, then try again.
- Some calls cost more: a sensors CSV or bulk file and a findings export cost 5; an event feed call costs 2.
- The installation's operators set the limits, and may agree others with your organisation. Your usage today is on the **Service accounts** tab.

## Client libraries
Python and TypeScript (Node 18+ and browsers). Both get and renew the token, wait and try again on 429 and server errors, follow pages and the event feed, turn refusals into errors with the scopes needed, check webhook signatures, and warn when a script calls an internal route.

## Versions
- New routes, inputs and fields are added within `/v1`: clients must ignore fields they don't know. A breaking change gets a new path (`/v2/…`).
- A deprecated route is marked in the contract and answers with `Deprecation`, `Sunset` and `Link` headers. It keeps working for at least 12 months, then answers 410 Gone.

## Good to know
- Reading what changed in your organisation since a cursor (removals included) comes with Enterprise.
- Allowed networks can limit where calls come from: see [Allowed networks](help:allowed-networks).

## Related
- [Service accounts](help:service-accounts)
- [Webhooks and events](help:webhooks-events)
- [Data export](help:data-export)
