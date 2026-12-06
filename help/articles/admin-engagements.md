---
id: admin-engagements
title: Engagements: working with service providers and clients
summary: Bring a service provider in to work on your assets within limits you set, name your people on a client's engagement, history they see, blind first pass, and handing a client its own organisation.
area: admin
screens:
  - /dashboard/admin/people#engagements
industries: all
keywords: engagement, last day, end date, expiry, ends, vendor, service provider, contractor company, client, history, blind, blind first pass, staff list, roster, approve staff, take over, managed
order: 25
edition: enterprise
---
## What this screen is for
**Vendors and clients:** service providers you bring in work on your {{assets}} within what you allow; {{clients}} who bring you in appear here too.

Engagements come with the Enterprise edition. Below it, engagements made before keep working and can be ended; no new ones can be made, and no more staff named.

## What you can do here
### When you own the {{assets}}
- {needs: settings} **Engage a vendor:** **Engage a vendor** › the **Vendor**, what it is **For** (**All our assets**, {{sites}} or {{assets}}), **History they see**, an optional **Last day**, and **What their staff may do, at most** › **Engage**. With a last day, their access ends by itself at the end of that day; without one, it runs until you end it. Two choices:
  - **We approve who they name:** a person they name gets nothing until you approve them.
  - **Blind first pass (earlier findings hidden until they compare):** see below.
- {needs: settings} **Approve or reject their people:** in the engagement's staff table, **Approve** or **Reject** those **Waiting for approval**. **Take off** removes someone.
- {needs: settings} **Change the history they see:** **History: none**, **History: last N approved**, or **History: all approved**.
- {needs: settings} **Change the last day:** the engagement's **Last day**: a new date moves it; clearing it means it runs until you end it.
- {needs: settings} **End the engagement:** **End engagement**. All access through it stops at once, for everyone the vendor named. Someone who leaves the vendor loses their access with their membership.
- **See who looked at your {{assets}}' history:** **Who looked at your assets' history** lists who opened an earlier inspection through an engagement, and when.

### When you work for a {{client}}
- {needs: settings} **Name your people on a client's engagement:** under **Clients who engage you**, **Who**, **As** (one of the client's roles) and **For** › **Name**. If the client approves who you name, they show **Waiting for their approval** until it does.
- {needs: settings} **Hand a client its own organisation:** for a {{client}} you manage, **Their administrator's email** › **Invite their administrator**. Once they have accepted, they can take it over on their Organisation page.

## The first time
**No engagements yet.** A vendor can be engaged only if it has its own organisation on this installation. When a service provider adds a new {{client}}, deepdive makes an organisation for that {{client}} run by the provider, with an engagement of all the provider's staff (**All your staff work for them.**): joiners and leavers follow by themselves.

## History they see
| Choice | A vendor's staff see, of earlier inspections |
|---|---|
| **None: only their own work** | Nothing but the inspections they did |
| **The last N approved inspections** (3 by default) | The {{asset}}'s last N inspections with an approved report |
| **All approved inspections** | Every inspection with an approved report |

Their own work is always theirs to see, and being on an inspection's team always counts.

## Blind first pass
While a vendor's inspector is on the team of an inspection not yet approved, the {{asset}}'s earlier findings stay hidden until they choose **Compare with earlier inspections** on the inspection. Findings they make before that are marked as made blind. Use it when you want an independent first look.

## Good to know
- An engagement never gives **Run the organisation's settings**.
- Someone leaving the vendor loses access with their membership.
- These cards show to people who may invite people and give roles.

## Related
- [Roles and permissions](help:admin-roles-permissions)
- [Organisation settings: how you work](help:admin-organisation)
- [Clients and sites](help:admin-clients-sites)
