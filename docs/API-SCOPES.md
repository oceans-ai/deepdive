# Scopes on service accounts (integrations plan I1)

Scopes limit what a service account's token may do, on top of what its role allows. For example, a reporting script can be allowed to read findings and nothing else, even with an Inspector role. Checked by `dev/smoke/api_scopes_smoke.py`.

| Code | What it does |
|---|---|
| `functions/src/scopes.ts` | the areas and the rules |
| `api/service-accounts.ts` | setting scopes on an account |
| `api/app.ts` | the check on every call |

## Basics

- **No scopes** (the default, and every account made before scopes existed): the account may do everything its role allows.
- **With scopes:** any call outside them is refused, whatever the role. Scopes never give more than the role does.
- **People** are not limited by scopes.
- Scopes are set when the account is made, or changed later, in Admin › Sign-in and security › Service accounts › **May do**. A change applies from the account's next call.

## Areas

Each area has two scopes: `read:<area>` and `write:<area>`. Write includes read.

| Area | Covers |
|---|---|
| `assets` | sites, clients, assets, tags, drawings, plant layouts, equipment, external references, lifecycle events |
| `inspections` | inspections, data sets, images and videos, uploads, files |
| `findings` | findings, defects, evidence, comments, UT thickness, the findings export |
| `reports` | reports, daily reports, templates, change requests |
| `models` | 3D models, cameras, ground control, reconstructions |
| `maintenance` | recommendations, assessment, work requests, what maintenance did |
| `sensors` | sensors and their readings |
| `weather` | conditions, exposure, forecasts, weather alerts |
| `events` | the event feed and webhooks (docs/EVENTS.md) |
| `ai` | AI scans, models and their results |
| `organisation` | its settings, people, roles, profiles, packs, and **every call no other area covers** |

**How a call is placed in an area:**
- The area comes from the call's path; the first rule that matches wins.
- `GET` calls need `read`. Anything else needs `write`, except a few POSTs that only read (the findings export), which need `read`.
- Two kinds of call are shared, so a scope in any of their areas will do:
  - big uploads in parts: `inspections` or `models`;
  - file links: `inspections`, `models` or `reports`.
- A new route that no rule names falls to `organisation`. That way it is never open to a narrowly scoped account by accident.

**Always answered, whatever the scopes:**
- `GET /v1/me/permissions?org=…`, which for a service account also returns its `scopes` (null when it has none);
- `GET /v1/me/account`.

## Refused

```
403  WWW-Authenticate: Bearer error="insufficient_scope", scope="read:sensors write:sensors"
{ "code": "insufficient-scope", "message": "…", "needed": ["read:sensors", "write:sensors"] }
```

`needed` lists the scopes that would allow the call; any one of them is enough.

**Live updates:** an account with scopes can't open live updates (the WebSocket). A live connection follows many kinds of record at once, so it reads the event feed instead.

## Routes

    POST /v1/orgs/:orgId/service-accounts   { name, roleId, scope?, scopes?: [..] | null }
    PUT  /v1/service-accounts/:id/scopes    { scopes: ['read:findings', 'write:sensors'] | null }   null: everything its role allows
    GET  /v1/orgs/:orgId/service-accounts   { accounts: [{ …, scopes }], areas }

An unknown scope, or an empty list, is refused with a 400.
