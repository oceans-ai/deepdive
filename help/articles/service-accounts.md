---
id: service-accounts
title: Service accounts
summary: Accounts for scripts and other systems that call the API without a person signing in: their role, what they may do, their networks and their API use.
area: integrations
screens:
  - /dashboard/admin/security#service-accounts
industries: all
keywords: service account, client id, client secret, client credentials, script, integration, token, scopes, may do, revoke, new secret, API usage, calls today
order: 20
---
## What this screen is for
Admin › **Sign-in and security** › **Service accounts**. For your scripts and systems that call the platform's API without a person signing in: sending a 3D model built in Pix4D or Metashape with its cameras, sending sensor readings, or reading findings into another system. Each holds a role where you choose, like a person, and what it does is recorded under its name.

## What you can do here
- {needs: settings} **Add one:** type a **Name** (e.g. "Pix4D upload script"), choose its **Role** and where it applies (**Whole organisation**, a site or an asset) › **Add service account**. Below the form you can first choose what it may do and its networks (as for **May do**).
- {needs: settings} **Copy its secret:** shown once, with the **Client id**, the **Token address**, the **API address** and a `curl` example. **Copy the secret**, then **Done**.
- {needs: settings} **May do:** **Everything its role allows**, or **Only these, within its role**: for each area (Assets, Inspections, Findings, Reports, 3D models, Maintenance, Sensors, Weather, Events, AI, Organisation) **No**, **Read** or **Read and write**. **From these networks only (optional)**: one network a line, with a label. **Save**; it applies from the account's next call.
- {needs: settings} **New secret:** the old one stops working at once.
- {needs: settings} **Revoke:** its calls are refused from that moment (also the token it holds) and its role ends. It stays listed, revoked, for the record.
- **See its use:** **Last used**, **Calls today**, the limits that apply (calls a minute each, calls a day together, today's share) and the last 7 days' calls.

## The first time
The list says **None yet**. Add one with a name and role, copy the secret into your script's secret store, and use the token address shown.

## Good to know
- **Roles follow the same rules as people's:** nobody gives a role they couldn't give a person, and an Accountable Owner role can't go to a script.
- **The secret is the account's credential:** your organisation's rules for people's sign-ins (the second step, session limits) don't apply to it. Keep it as safe as an administrator's password, never in the script's code.
- **Scopes never give more than the role.** A refused call says which scopes would allow it.
- **A service account's own networks** apply on every edition. Your organisation's allowed networks, on Enterprise, apply as well: both must allow a call.
- deepdive Edge gateways get a service account of their own, made with them.

## Related
- [The public API](help:public-api)
- [Allowed networks](help:allowed-networks)
- [Webhooks and events](help:webhooks-events)
