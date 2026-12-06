---
id: inspection-team
title: The inspection team
summary: Who works on an inspection, the roles Editor, Reviewer, Approver and Viewer, read only, inviting people and handing over ownership.
area: inspections
screens:
  - /dashboard/projects/:projectId/team
industries: all
keywords: team, members, invite, role, owner, editor, reviewer, approver, viewer, read only, make owner, transfer ownership
order: 30
---
## What this screen is for
The **Team** tab lists the people on the inspection, their role and whether they have joined. The team decides who can mark findings in Review, write reports and daily reports, and who signs them.

## The roles
| Role | Can |
|---|---|
| **Owner** | Everything, including handing the inspection to someone else. Whoever made the inspection starts as owner. |
| **Editor** | Upload data, draw and change findings in Review, run AI, write reports and daily reports, change the team. |
| **Reviewer** | See the inspection, comment, and sign reports as reviewer. Findings in Review are read only for them. |
| **Approver** | As a reviewer, and approve and sign reports (never one they wrote). |
| **Viewer** | See the inspection and comment. |

**Read only** can be ticked for Reviewers and Approvers; Editors are never read only and Viewers always are.

On a formal report, **Reviewers**, **Approvers** and the **Owner** mark it reviewed, and **Approvers** and the **Owner** approve and sign it, never one they wrote. **Editors** and **Viewers** don't sign. Who writes daily reports, and who may be named their reviewer and approver, is set by your organisation on [Organisation › Daily reports](help:admin-organisation): by default Owners and Editors write them, Reviewers, Approvers and the Owner review them, and Approvers and the Owner approve them. When your organisation uses roles and grants, permissions decide instead (review, approve, and perhaps a qualification).

## What you can do here
- {needs: edit} **Invite someone:** **Add Member** › their **Email**, a **Role**, and optionally **Read only** › **Invite**. Someone who already has an account joins at once; others get an invitation by email. Both are emailed.
- **Send an invitation again:** **Re-send invite** in the **Status** column.
- {needs: edit} **Change a role:** the pencil › **Role** (and **Read only**) › **Save**.
- **Hand the inspection over:** as its owner, the swap icon beside an onboarded member › **Yes**. They become owner; you no longer have the owner's rights.
- {needs: edit} **Take someone off the team:** the bin icon. Anyone may leave a team.
- **Find someone:** the search button, then type the start of their email.

## The first time
A new inspection's team has you as owner, plus anyone added when it was made (**Add its team** copies the last inspection's team). Invite the people who will review and approve the report before you lock it.

## Good to know
- Your organisation's owners and admins can manage every inspection's team.
- The report's **Signatures** tab says why you may not sign, when you may not.

## Related
- [Daily reports](help:daily-reports)
- [A formal report](help:formal-report)
- [An inspection and its tabs](help:inspection-tabs)
