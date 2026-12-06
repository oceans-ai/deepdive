---
id: admin-people-roles
title: Roles and people
summary: Invite people, give and end roles for the whole organisation, a site or an asset, make your own roles, and check you are ready to go live.
area: admin
screens:
  - /dashboard/admin/people#access
industries: all
keywords: people, members, invite, invitation, roles, grants, permissions, team, user, remove, guest, contractor, readiness, go live
order: 20
---
## What this screen is for
Who is in your organisation and what each person may do. What someone can do comes from their roles, each given for the whole organisation, a {{site}}, an {{asset}} or an inspection.

## What you can do here
- {needs: settings} **Invite someone:** **Invite someone** › their **Email**, **As** (**Employee**, **Contractor**, or **Guest** for some {{sites}}, {{assets}} or inspections only), a **Role** and what it is **For** (**Whole organisation**, a {{site}} or an {{asset}}). **Add another role** to give more than one. Optionally tick the **Industries they work in**. Then **Send invitation**.
- {needs: settings} **Withdraw an invitation:** under **Invitations waiting for an answer**, the cancel button.
- {needs: settings} **Give someone a role:** the **Give a role** button on their row › **Role** and **For** › **Give**.
- {needs: settings} **End a role:** the **×** beside it. The role ends; its history is kept.
- {needs: settings} **Remove someone:** the remove button on their row. Their roles end with it. You can leave the organisation yourself the same way.
- {needs: settings} **Use your industry's role names:** under **Roles**, **Names from** (**General**, **Wind**, **Solar**, **Offshore**, **Oil & gas and process**) › **Use these names**.
- {needs: settings} **Make a role of your own:** **New role** › its **Name**, **Description** and **What it can do** › **Save**.
- {needs: settings} **Change a role:** the edit button on its row. Each change is saved as a new version.
- {needs: settings} **Retire a role:** the archive button, shown once nobody holds it. It is kept for the record but can't be given any more.

## The first time
The organisation starts with its pack's roles (for example **Accountable Owner**, **Integrity Engineer**, **Inspector**, **Quality Checker**, **Technician / Data contributor**, **Viewer / Auditor**, **Organisation Admin** and **Standards Admin** in the default pack) and you as its first administrator. Invite your team first; each invitation is emailed with a link that lasts 14 days. An Organisation Admin can't give roles to themselves, so another administrator gives you any further role you need (an Accountable Owner, a signer).

At the top, the readiness check (**Before going live: … things to look at**, or **Ready to go live**) lists, for each {{site}}, its Accountable Owner, how many people can sign, and how many can give the second signature on critical items (two are needed). It is a list of warnings, not a gate.

## For your industry
Choosing your main industry pack on [Industry packs](help:admin-industry-packs) renames the roles to that industry's words (same permissions):
:::industry wind
Wind: Asset Manager (accountable), Blade / Structural Engineer, Inspector, Quality Checker, Wind Technician, Viewer / Auditor.
:::
:::industry solar
Solar: Asset Manager (accountable), Performance Engineer, Inspector, Quality Checker, O&M Technician, Viewer / Auditor.
:::
:::industry offshore
Offshore: Asset Integrity Manager (accountable), Integrity Engineer, Technical Authority, Inspection Engineer, Verifier, Data Technician, Viewer / Auditor.
:::
:::industry process
Oil & gas and process: Asset Integrity Manager (accountable), Integrity / Corrosion Engineer, Technical Authority, Inspector, Verifier, NDT Technician, Viewer / Auditor.
:::
:::industry generic
Generic: Accountable Owner, Integrity Engineer, Inspector, Quality Checker, Technician / Data contributor, Viewer / Auditor.
:::
Every pack also has **Organisation Admin** and **Standards Admin**.

## Good to know
- You can only give roles whose permissions you hold yourself, where you hold them. An Organisation Admin can give any role, but never to themselves.
- The last Organisation Admin can't be removed.
- People added to one inspection from its Team tab hold a role on that inspection only.
- People who join through your company sign-in arrive with no role: give them one here.

## Related
- [Roles and permissions](help:admin-roles-permissions)
- [The Accountable Owner](help:admin-accountability)
- [Company sign-in and SCIM](help:admin-company-sign-in)
