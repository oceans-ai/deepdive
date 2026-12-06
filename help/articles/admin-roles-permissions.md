---
id: admin-roles-permissions
title: Roles and permissions
summary: The seven permissions every role is made of, the roles an organisation starts with, where a role applies, and how clients, contractors and guests get access.
area: admin
industries: all
keywords: roles, permissions, access, grant, scope, rights, who can, admin, approver, viewer, client access, guest, contractor, separation of duties
order: 21
---
## Permissions
Every role is a bundle of fixed permissions. The screens name them by what they let someone do:

| Permission | What it lets someone do |
|---|---|
| **See the data** | {{Assets}}, inspections, findings, reports and their history, where the role applies |
| **Add and edit data** | Upload captures, add observations and measurements, draft reports |
| **Review and correct** | Accept, correct or reject observations and AI proposals; check drafts |
| **Approve and sign** | Sign reports, assessments and engineering changes (with a valid qualification) |
| **Second signature on critical items** | Be one of the two signers on safety and regulatory items |
| **Invite people and give roles** | Within their own scope, and only what they hold themselves |
| **Run the organisation's settings** | Roles, standards and the organisation's setup; no signing from this |

## The roles you start with
| Role (default names) | Permissions |
|---|---|
| **Accountable Owner** | See, review, approve and sign, invite and give roles; accountable for what it covers |
| **Integrity Engineer** | See, add and edit, review, approve and sign, second signature |
| **Inspector** | See, add and edit, review |
| **Quality Checker** | See, review |
| **Technician / Data contributor** | See, add and edit |
| **Viewer / Auditor** | See |
| **Organisation Admin** | Run the settings, invite and give roles |
| **Standards Admin** | Run the settings for standards only (profiles, standards documents, schedules, limits) |

Your industry pack renames them (an Asset Manager in wind and solar, an Asset Integrity Manager offshore and in process plant) and some packs add a **Technical Authority** (review, approve, second signature). Rename them, change them or make your own on [Roles and people](help:admin-people-roles).

## Where a role applies
A role is given **for** a scope: the whole organisation, a {{site}}, an {{asset}} or one inspection. It applies there and to everything below it. Someone can hold several roles in different places, for example Inspector for the whole organisation and Accountable Owner of one {{site}}. People see only what their roles cover.

Roles by organisation, {{site}}, {{asset}} or inspection come with every edition, Community included.

## Rules deepdive always keeps
- **No escalation:** you can only give a role whose permissions you hold yourself, where you hold them. An Organisation Admin may give any role, but never to themselves.
- **An admin is not an approver:** Organisation Admin has no signing rights.
- **Separation of duties:** the author of an item never approves it, and the two signers of a critical item are different people.
- **History is kept:** ending a role sets its end date; it is never deleted.
- **Ending a membership ends every role** that rests on it, on the next request.

## Contractors, guests and clients
- **Contractors** are invited **As** Contractor. They can't be Accountable Owners unless you allow it on [Accountability](help:admin-accountability).
- **Guests** belong to neither organisation: they hold roles below the organisation only (a {{site}}, an {{asset}} or an inspection), for example someone added to one inspection's team.
- **Clients** are organisations of their own. When a service provider adds a {{client}}, deepdive makes an organisation for it, run by the provider until the client's own administrator takes it over. The client's administrator then invites the client's people there. What a client's people see of your findings follows **What clients see** on [Organisation settings](help:admin-organisation).
- **Service providers' staff** reach an organisation's {{assets}} through an [engagement](help:admin-engagements) (Enterprise): only what it allows, only where and while it runs. Their access ends with the engagement.

## Related
- [Roles and people](help:admin-people-roles)
- [Qualifications and signing](help:admin-qualifications)
- [Engagements](help:admin-engagements)
