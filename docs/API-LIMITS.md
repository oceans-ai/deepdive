# API rate limits and quotas (integrations plan I1)

How often callers may use the platform API. Code: `functions/src/rate-limits.ts` (the limits) and `functions/src/api/api-limits.ts` (their routes). Checked by `dev/smoke/api_limits_smoke.py`.

## The limits

| | Community | Professional | Enterprise |
|---|---|---|---|
| Calls a minute, per service account | 60 | 600 | 3,000 |
| Calls a day, all of an organisation's service accounts | 5,000 | 200,000 | no quota |
| Calls a minute, per person (the app) | 3,000 | 3,000 | 3,000 |

- **Per minute:** each caller has a bucket that refills evenly over a minute and allows bursts up to the limit. Each API instance keeps its own buckets.
- **Per day:** the count for an organisation's service accounts is shared by all instances and survives restarts.
  - Each instance adds what it counted to `api_usage` (one record per organisation and UTC day) every 5 seconds.
  - Over several instances, the quota can therefore run a few seconds' worth of calls over.
- **Weights:** some calls cost more than one: a sensors CSV or bulk file and a findings export cost 5.
- **People:** the app is never slowed, because their limit is generous. People have no daily quota.
- **Calls before sign-in are not counted:** service callbacks with a job's own token, SCIM, report verification and the health check.
- **Turning them off:** `RATE_LIMITS=off` on the API server, for tests that measure something else.

## What a caller sees

Every signed-in answer carries:

```
RateLimit-Policy: 600;w=60
RateLimit-Limit: 600
RateLimit-Remaining: 597
RateLimit-Reset: 1            (seconds until the bucket is full again)
X-Quota-Limit: 200000         (service accounts with a daily quota)
X-Quota-Remaining: 181234
X-Quota-Reset: 43020          (seconds to midnight UTC)
```

Over a limit, the answer is `429` with a `Retry-After` header (in seconds) and this body:

```json
{ "code": "rate-limited" | "quota-exceeded", "message": "…", "retryAfter": 12 }
```

A script should wait `Retry-After` seconds, then try again.

## Who sets them

- **The operator** (Operator page › **API limits**):
  - the limits for each edition;
  - **limits agreed with an organisation**, which replace its edition's (for example an Enterprise contract), and "Back to the edition".
  - A change reaches every API instance within a minute; an edition change takes effect at once.
- **An organisation's administrators** (those who manage its access; Admin › Sign-in and security › **Service accounts**) see:
  - each account's calls today;
  - the limits that apply, and where they come from;
  - today's share of the daily quota.

## Routes

    GET  /v1/operator/rate-limits                     { limits, defaults, tier, orgs }      operators
    PUT  /v1/operator/rate-limits     { limits }      people.perMinute; service.<edition>.{ perMinute, perDay | null }
    PUT  /v1/operator/orgs/:orgId/api-limits   { perMinute, perDay | null } | { clear: true }
    GET  /v1/orgs/:orgId/api-usage                    { limits, people, days: [{ day, calls, accounts: [{ id, name, calls }] }] }   the last 7 days

## Fixed along the way

A service account's token was looked up again only once a minute. On the calls in between it wasn't known as a service account's, so the organisation's sign-in rules for people (MFA, session limits) could refuse it. It is now known on every call.
