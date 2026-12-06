# The public API (integrations plan I1)

This page is for scripts and systems that use the deepdive platform: an asset register, a maintenance system, a data warehouse, a plant historian.

**The contract** is the set of routes they may rely on. It is described in OpenAPI 3.1:
- **served by every installation** at `GET <api>/v1/openapi.json`, without sign-in;
- **kept in the repository** at `docs/openapi.json`.

**Where things live in the code:**

| What | Where |
|---|---|
| The contract | `functions/src/openapi.ts` |
| The shapes it answers in | `functions/src/public-views.ts` |
| The reads | `functions/src/api/public-reads.ts` |
| Client libraries | `sdk/python`, `sdk/typescript` |

**Checks:** `dev/smoke/openapi_smoke.py` (each route exists, answers in its documented shape, and its documented scope is enough).

## Public and internal

- The app has about 800 routes; the contract describes the ones made for other systems.
- Every answer says which kind its route is: `X-DeepDive-API: public` or `X-DeepDive-API: internal`.
- **Internal routes** are the app's own. They may change at any release without notice.
- The client libraries warn, once per route, when a script calls an internal one.
- A call to a route that doesn't exist answers 404 with `X-DeepDive-Route: none`. That tells it apart from a record that doesn't exist (also 404).

## Signing in

1. An administrator makes a **service account** (Admin › Sign-in and security › Service accounts). It holds a role, and may be limited by **scopes**.
2. The script gets a token with client credentials at the installation's sign-in.
3. The script sends it on each call: `Authorization: Bearer <token>`.

More:
- service accounts: docs/SERVICE-ACCOUNTS.md;
- scopes: docs/API-SCOPES.md;
- limits: docs/API-LIMITS.md (429 and `Retry-After`);
- events and webhooks: docs/EVENTS.md.

## What the contract covers (1.9.0)

| Area | Routes |
|---|---|
| Identity | what the caller may do (`/me/permissions`, with a service account's scopes) |
| Assets | sites, assets, an asset, its tags; references in another system on every record, looked up; the asset register in step (docs/ASSET-REGISTER.md) |
| Inspections | an asset's inspections, an inspection |
| Findings | an inspection's findings (as the caller may see them); the findings table (columns, export) |
| Changes | what changed in an organisation since a cursor, removals included (docs/CHANGES.md; Enterprise) |
| Reports | the sealed report: revision, fingerprint, verify code, PDF |
| Maintenance | work requests, acknowledging one, what maintenance did |
| Sensors | an asset's sensors, a new sensor, changing one (its limits, source tag), sending and reading readings; sensor alarms, acknowledging one (docs/SENSOR-ALARMS.md); readings for many sensors by their source tags, the tags arriving unmapped, mapping templates and applying them (docs/SENSOR-FEEDS.md); the MQTT intake (docs/MQTT.md) |
| Operations | an asset's operating-state and alarm channels, sending states and alarms by source tag, an asset's operations, what an asset went through before a finding (docs/OPERATIONS.md) |
| Gateways | deepdive Edge gateways: list, add (with a one-time enrolment code), what each reads, a new code, rotate its certificate, remove (docs/EDGE.md, docs/EDGE-SECURITY.md; Enterprise) |
| Events | the catalogue, the feed, webhooks (list, add, change, test, remove) |
| Audit | the security audit log, for monitoring tools (docs/AUDIT-LOG.md; Enterprise) |
| Limits | the organisation's API use |

**Lists:**
- Paged: `limit` (100 by default, at most 500) and `cursor`, the cursor the last page handed back.
- The answer is `{ items, cursor, more }`. While `more` is true, ask again with the cursor.

**The shapes:**
- Sites, assets, tags, inspections and findings are the same in the reads and in the events.
- They are made for other systems. They are not the records the app keeps, which may change.
- Each carries `externalRefs`, the references in your systems, where it has them.

**Coming next:**
- 3D models and cameras: today they are described in docs/PHOTOGRAMMETRY.md and docs/SERVICE-ACCOUNTS.md and marked internal.

## Versions and deprecation

**The contract's version** (`info.version`, and `X-DeepDive-API-Version` on public answers) follows semantic versioning:

| Change | Version |
|---|---|
| New routes, new optional inputs, new fields in answers | minor (1.**1**.0) |
| Fixes to the description | patch (1.0.**1**) |
| A breaking change | a new path: `/v2/…` |

**Within `/v1`, nothing public is removed or changed incompatibly**, except through the deprecation steps below.

**Clients must ignore fields they don't know.** New fields are added to answers without notice. New event types are too; subscribe to the ones you want.

**Deprecation:**
1. The route is marked `deprecated` in the contract, with its sunset date and, where there is one, its replacement.
2. Its answers carry headers:
   - `Deprecation: true`;
   - `Sunset: <date>`;
   - `Link: <replacement>; rel="successor-version"`.
3. The client libraries warn. The release notes say what to use instead.
4. The route keeps working for **at least 12 months** after it was marked. An Enterprise contract may agree longer.
5. After the sunset it answers `410 Gone`.

## Client libraries

| Library | Where | Install | Runs on |
|---|---|---|---|
| Python | `sdk/python` | `pip install ./sdk/python` | — |
| TypeScript | `sdk/typescript` | `npm run build` | Node 18+ and browsers |

Both:
- get and renew the token;
- wait and try again on 429 and 5xx;
- follow pages and the event feed;
- turn refusals into errors that carry `status`, `code` and the scopes `needed`;
- check webhook signatures.

Their licence is still to be decided, separately from the platform's.

## Changing the contract

When you change the contract:
1. Edit `OPERATIONS` (and `SCHEMAS`) in `functions/src/openapi.ts`.
2. Raise `CONTRACT_VERSION` as above.
3. Write the document again:

       cd functions && npx tsc -p . && node -e "require('./lib/openapi').writeDoc('../docs/openapi.json')"

4. Run `dev/smoke/openapi_smoke.py`.

A route's documented scope must match the scope rules (`functions/src/scopes.ts`). The test checks this.
