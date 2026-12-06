---
id: operator-organisations
title: Organisations on this installation
summary: The organisations an installation holds, a new organisation with its first administrator, and an administrator for one that has none.
area: operator
screens:
  - /operator#organisations
industries: all
keywords: operator, organisations, new organisation, tenant, first administrator, invite administrator, owns assets, inspects for others, hosted service
public: false
order: 20
---
## What this screen is for
The **Organisations** tab lists every organisation this installation holds and lets operators make new ones. Operators see only names, kinds and how many people each has, never their data.

How many organisations an installation runs depends on its edition:

- **Community:** one organisation, with as many {{clients}} as it likes (Admin › Clients and sites), each with their own client sign-ins.
- **Professional:** one organisation, or more when its licence includes extra organisations (ask Oceans.ai).
- **Enterprise:** as many as its licence gives (no number in the licence: no limit).

Sample organisations don't count. Neither do a service provider's {{clients}}: they are not listed here but counted on their provider's row, and are looked after in Admin › Clients and sites. When there is no room for another, **New organisation** is replaced by a short note on how to get more.

## What you can do here
- {needs: operator} **See the organisations:** **Organisations (…)**: each one's **Name**, **Kind** (**Owns assets** or **Inspects for others**), **Members** and **Administrators**; a service provider's row also says how many {{clients}} it looks after. **sample** marks a made-up sample organisation.
- {needs: operator} **Make an organisation:** **New organisation**: **Name**, **Kind**, **Its first administrator's email** › **Create and invite**. The organisation is made with the default roles, and that person is invited as its administrator (and an inspector).
- {needs: operator} **Invite an administrator for an organisation that has none:** **Invite an administrator** on its row, then their email. It shows only while the organisation has no administrator. It is in the audit log, and the installation's other operators get an email about it.

## The first time
After a single-organisation first run, the list holds your own organisation. After a "several organisations" first run it is empty: make the first one with **New organisation**.

## Good to know
- Once an installation has operators, only they make organisations. Everyone else joins one by invitation.
- An organisation's own administrators invite everyone else; operators can't invite to an organisation that has an administrator.
- The tab's badge counts the organisations; it is highlighted when some have no administrator yet.
- The new organisation's administrator is taken through its [guided setup](help:organisation-setup) the first time they open it.

## Related
- [Inviting people and joining by invitation](help:joining)
- [Running the installation](help:operator-installation)
