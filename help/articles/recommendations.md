---
id: recommendations
title: Recommendations
summary: What to do about a defect: the action, how urgent, why, who decides, critical ones and the second signature.
area: assess
industries: all
keywords: recommendation, action, urgency, repair, replace, monitor, make safe, approve, reject, critical, second signature, qualification, work request, one job
order: 20
edition: professional
---
## What a recommendation is
A recommendation says what to do about a defect, or about several defects one job deals with. It is proposed from a case in {{Asset}} › **Assess**, then decided by someone who may approve on that {{asset}}. Once approved it is a work request for maintenance.

Recommendations and recording repairs come with the Professional and Enterprise editions. On Community, recommendations made before stay readable on Assess; nothing new can be proposed, decided or recorded.

## What it holds
| Field | Choices |
|---|---|
| **Action** | **No action (record only)**, **Monitor**, **Repair**, **Replace**, **Inspect further** (with its **Method**, e.g. UT or close-up drone), **Engineering assessment**, **Make safe now** |
| **When** | **Immediately**, **By a date**, **At the next planned maintenance**, **By the next inspection** |
| **Why** | required; the reason for the action |
| **Scope** | for one job covering several defects, where the work is |

The form starts from what the defect class's level says in your profile (its action): the action, the urgency and the reason are filled in for you to check.

## How to recommend
- {needs: edit} **For one defect:** Assess › choose the defect › **What should be done?** › **Action**, **When**, **Why** › **Recommend**.
- {needs: edit} **For several defects as one job:** tick them in the list › **Recommend one job** › fill in the form and a **Scope** › **Recommend**. Each defect then shows the recommendation, which names the others.
- {needs: edit} **Withdraw your own proposal:** **Withdraw**, before it is decided. Only its proposer can.

The app doesn't edit a recommendation: withdraw your proposal and recommend again, or, once it is decided, propose a new one.

## Who decides
- **Approve** or **Reject** (with an optional reason) is for people with the right to approve on that {{asset}}: an Accountable Owner, a named engineer, or anyone given a role that may approve there. Others are told they can't. See [Who decides](help:decisions-and-accountable-owner).
- In an organisation still on the simple roles (owner, admin, engineer), the {{asset}}'s editors decide.

## Critical recommendations: the second signature
A recommendation is **critical** when its action is **Make safe now**, or when a defect it covers is at its class's highest level. It is marked **critical**, and:
- it is decided only by someone with the second-signature permission (approve critical);
- that person is not its proposer.

## Qualifications
When your organisation has switched on **Signing needs a verified qualification** (Admin › People and roles › **Qualifications**), the person deciding needs a verified qualification valid today: for T2 work, or T3 for a critical recommendation. The qualification is kept with the decision and shown next to the decider's name.

## Where it stands
**Proposed** → **Approved** (or **Rejected**, or **Withdrawn** by its proposer) → **Sent to maintenance** → **In progress** → **Done**. An approved, sent or started one can be **Deferred** (you say why) and brought **Back to approved**. Every step is kept with who and when. See [Maintenance](help:maintenance-outcomes).

## Who sees them
- The people working on the {{asset}} see every recommendation, proposals and rejections too.
- A **{{client}}** sees decided ones only (approved and after), never proposals or rejections.

## Where else they appear
- **The findings export:** the Recommendation columns (action, when, status, why, decided by) for each finding's defect.
- **Reports:** the report template section **Recommendations** tables the decided recommendations about the inspection's defects, the most urgent first.
- **Assess:** the **No decision yet** filter lists the defects nothing has been recommended about.

## Related
- [Assess](help:assess)
- [Sending work to maintenance and recording what was done](help:maintenance-outcomes)
- [Who decides: the Accountable Owner and approvals](help:decisions-and-accountable-owner)
