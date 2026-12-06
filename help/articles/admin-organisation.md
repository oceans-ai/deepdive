---
id: admin-organisation
title: Organisation settings: how you work
summary: Where Home starts, your industry packs at a glance, what your clients see of findings, and taking over an organisation a service provider set up for you.
area: admin
screens:
  - /dashboard/admin/organisation#general
industries: all
keywords: organisation, settings, deployment mode, asset owner, service provider, client view, checked findings, managed by, take over
order: 10
---
## What this screen is for
The organisation's general settings: how you work, which decides where Home starts, and which findings your {{clients}} see.

## What you can do here
- {needs: settings} **Say how you work:** under **How you work**, choose **We own or operate assets** (Home starts at your {{sites}}, or your {{assets}} if you don't use {{sites}}) or **We provide services to clients** (Home starts at your {{clients}}, then their {{sites}} and {{assets}}). Then **Save**.
- **See your industry packs:** **Industry packs** lists them, the main one marked **(main)**. Change them on [Industry packs](help:admin-industry-packs).
- {needs: settings} **Choose what clients see:** under **What clients see**, pick one and **Save**:
  - **Checked only** (the default): only findings a second person has checked.
  - **Checked for the serious ones:** AI-made findings and the top severities once checked; the rest once reviewed.
  - **Reviewed:** any finding a person has reviewed.
- {needs: settings} **Say who does daily reports:** under **Daily reports**, tick for each step (**Write**, **Review**, **Approve**) the inspection team roles that may do it, then **Save**. Writers start and send daily reports; the reviewer and approver of a report are chosen from the team members whose role may review or approve. When your organisation uses roles and grants, this section says so: daily reports then follow the permissions given on [People and roles](help:admin-roles-permissions) (contribute to write, review, approve).
- {needs: settings} **Give your people a support contact of your own:** under **Support contact**, an **Email** (your service desk's), and optionally a **Name** and a **Web page** › **Save**. Your people then see it in the help menu (**?** › **Support**), named as your organisation's, instead of the installation's. Empty the email to go back to the installation's.
- **Undo unsaved choices:** **Discard changes**.
- **Take over your organisation from the service provider that set it up:** see below.

## The first time
On a new organisation, **How you work** is set from how the operator created it (a service provider or an asset owner), **What clients see** is **Checked only**, daily reports are written by Owners and Editors, reviewed by Reviewers, Approvers and Owners and approved by Approvers and Owners, and the packs list holds **Generic** until you choose your industries.

## Taking over an organisation a service provider set up
When a service provider adds you as their {{client}}, they run your organisation for you until your own administrator takes it over. Their administrator invites yours; once you have accepted, this tab shows **Managed by** their name with **Take over**. After you take over, they stop acting for your organisation and are told; their staff keep working on your {{assets}} through their engagement, which you can then change or end on [Engagements](help:admin-engagements).

Only someone who is an administrator through their own membership can take over; the provider's administrators acting for you can't.

Taking over makes yours an organisation of its own on the installation, so it needs room for one more: on Community it isn't possible, on Professional only when the licence includes extra organisations, on Enterprise up to the number its licence gives. Until then your provider keeps running it for you, and nothing else changes.

## Good to know
- **Photos that show people:** tick **Ask everyone uploading photos to confirm they show no one, or that they will mark those that do**, and every upload asks for that confirmation. A photo marked **Shows people** in Review is held back from clients and reports until its people are blurred.
- Your own people (viewers too) and the inspection's team always see every finding. A {{client}} never sees a finding no one has reviewed, and a sealed report always shows what was sealed.
- Reports and daily reports are what the team made and sent: the setting doesn't filter them.

## Related
- [Environmental data](help:admin-environmental-data)
- [Roles and permissions](help:admin-roles-permissions)
- [Engagements](help:admin-engagements)
