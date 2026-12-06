---
id: decisions-and-accountable-owner
title: "Who decides: the Accountable Owner and approvals"
summary: Who may approve recommendations about defects, the Accountable Owner and deputies, critical decisions and qualifications.
area: assess
industries: all
keywords: accountable owner, deputy, approve, approver, decide, decision, second signature, approve critical, T2, T3, qualification, separation of duties
order: 50
---
## Who proposes, who decides
- **Proposing** a recommendation in Assess is open to anyone who may add data on the {{asset}} (engineers, inspectors and the like).
- **Deciding** (approving or rejecting) needs the right to approve on that {{asset}}, through a role given at the organisation, the {{site}} or the {{asset}}. That can be the Accountable Owner, a named engineer, or anyone your organisation gives such a role. deepdive doesn't force one person to decide everything.
- In an organisation still on the simple roles (owner, admin, engineer), the {{asset}}'s editors decide.

Someone without the right sees **Approve** and **Reject** but is told they can't decide it.

## The Accountable Owner
The Accountable Owner is the person who answers for a scope: the organisation, a {{site}} or an {{asset}}. There is one per scope. For an {{asset}}, the nearest one counts: its own, else its {{site}}'s, else the organisation's.
- {needs: settings} **Name one:** Admin › People and roles › **Accountability** › the **Accountable Owners** card › **Name** (or **Change**) on the scope › **Who** › **Save**. Only the organisation's employees can be one (contractors only if an administrator allows it).
- **Add a deputy:** **+ Deputy** on the scope › **Add**. Deputies are told about things and prepare them, but don't decide. The Accountable Owner or someone who manages access there adds them.
- **When one leaves:** without a successor the scope is vacant and falls to the next Accountable Owner up, who is asked to name someone within 14 days.

The Accountable Owner also decides change requests on sealed reports.

## Critical decisions
A recommendation to **Make safe now**, or about a defect at its class's highest level, is critical. It needs:
- the second-signature permission (approve critical), and
- a decider who isn't the person who proposed it.

Admin › People and roles › **Roles and people** shows, for each {{site}}, how many people can sign and how many can give the **Second signature**.

## Qualifications
When **Signing needs a verified qualification** is switched on (Admin › People and roles › **Qualifications**), the decider needs a verified qualification valid today: for T2 work, or T3 for a critical decision. People add their own qualifications there and someone else verifies them; nobody verifies their own. The qualification used is kept with the decision.

- {needs: settings} **Ask for qualifications:** Admin › People and roles › **Qualifications** › **Signing needs a verified qualification**.

## The record
Every step of a recommendation is kept: who proposed, approved, rejected, deferred or recorded it, when, and their note. Assess shows "Proposed by … · approved by …" with the qualification used.

## Related
- [Recommendations](help:recommendations)
- [Assess](help:assess)
