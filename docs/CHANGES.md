# What changed (integrations plan I2)

This feed lets another system keep its copy of an organisation's data up to date without reading everything again. Examples are a data warehouse (Snowflake, Databricks, Power BI) or an asset register.

It covers sites, assets, tags, inspections and findings, in the order they changed, **removals included**. It is available on Enterprise.

| Code | What it does |
|---|---|
| `functions/src/changes.ts` | the log and its trigger |
| `functions/src/commercial/changes-routes.ts` (commercial module) | the route |

Checked by `dev/smoke/changes_smoke.py`.

    GET /v1/orgs/:orgId/changes?cursor=<cursor>&kinds=asset,finding&limit=200
        → { changes: [{ seq, kind, id, op, at, data }], cursor, more }

## Keeping a copy

1. **Take the cursor first:** `GET …/changes?cursor=now`.
2. **Load everything once** through the lists: `/v1/orgs/:orgId/sites`, `/assets`, then each asset's tags, inspections and findings (docs/API.md).
3. **Then ask for the changes after the cursor**, page after page while `more` is true. After that, poll, for example every few minutes. Keep the last cursor, and carry on from it after a restart.

Each change gives:

| Field | Meaning |
|---|---|
| `kind` | `site`, `asset`, `tag`, `inspection` or `finding` |
| `op` | `upsert`: `data` is the record **as it is now**, in the public shape (docs/API.md). `delete`: it was removed, and `data` is null. |
| `seq` | its number: the cursor after it |

A record changed several times within a page is told once, as it is now. Across pages it may come again. Write upserts as "insert or replace" by `id`.

## What is kept, and who sees what

**How changes are recorded:**
- A database trigger writes every change in the same transaction as the change itself. Whatever made a change (the app, a script, an AI scan, the jobs), it is in the log.
- The log is kept **90 days**. A copy older than that is loaded again from the lists.
- A change appears about 2 seconds after it was made, so one written a moment late is not skipped.

**Who sees what:**
- Each change concerns the record's workspace and owner organisations, and its asset's. A client of the organisation doing the work therefore sees the changes on its assets.
- The caller only gets what they may see: assets they can read. A client sees findings once they are checked, as in the app.
- A service account with scopes gets the kinds its scopes read:
  - `read:assets` covers sites, assets and tags;
  - `read:inspections` covers inspections;
  - `read:findings` covers findings.

**Counting against the limits:** a page counts as one call (docs/API-LIMITS.md). Take up to 1,000 changes a page.

## Client libraries

| Library | Calls |
|---|---|
| Python | `dd.changes(org, cursor)`, `dd.follow_changes(org, cursor)` |
| TypeScript | `dd.changes(org, cursor)`, `dd.followChanges(org, { cursor })` |
