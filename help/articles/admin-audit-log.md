---
id: admin-audit-log
title: The audit log
summary: Who changed access and settings, removed data or took it out, and which calls were refused: who, when and from where.
area: admin
screens:
  - /dashboard/admin/security#audit
industries: all
edition: enterprise
keywords: audit, audit log, security log, SIEM, Splunk, Sentinel, Elastic, refused, denied, who changed, compliance
order: 33
---
## What this screen is for
A record of changes to access and settings, removals, data taken out, and refused calls: who, when and from where.

## What you can do here
- **Read the latest 50 entries:** each with when, who, what (and the call made), and the address it came from.
- **Narrow it down:** **Everything**, **Refused only** or **Done only**.

## The first time
**Nothing yet** until something is changed. On Community and Professional, the tab says the audit log comes with the Enterprise edition: what happens is recorded already, so moving to Enterprise shows its history.

## What is recorded
- Changes to access: roles, grants, members, invitations, service accounts.
- Changes to security: sign-in security, company sign-in, SCIM, a second step reset, allowed networks.
- Engagements, handovers, accountability, qualifications and signing settings; webhooks.
- Reports signed, reviewed, issued, locked; change requests.
- Every removal, and data taken out in bulk (the findings export, a sealed report, register syncs).
- Settings that judge the record: thickness rules, profiles, packs, schedules, standards values, and the organisation's own settings.
- Refused calls (not signed in, second step needed, session expired, network not allowed, rate limited …). The same refusal again within a minute is counted on the first entry (**×2**, **×3** …).

Never a request's content: it may hold secrets or personal data. What changed inside an inspection (findings, report text) is in the inspection's own history.

## Good to know
- Entries are kept for good unless the installation sets a limit.
- Nobody can change or remove an entry, not even through the database: each entry is chained to the one before, and the installation's check (**Operator › Installation**) finds one changed behind deepdive's back.
- When the log can't be written, the change it would record is refused instead of going through unrecorded.
- Your administrators and those who manage access read it. Your monitoring (Splunk, Sentinel, Elastic) can read the same from the API, for example with a service account.

## Related
- [Multi-factor and sessions](help:admin-mfa-sessions)
- [Roles and people](help:admin-people-roles)
