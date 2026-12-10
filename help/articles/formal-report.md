---
id: formal-report
title: A formal report
summary: Edit a report's wording, sections and distribution, lock it for review, have it reviewed and approved, and issue the final PDF.
area: reports
screens:
  - /dashboard/reports/:reportId
industries: all
keywords: report, formal report, draft, wording, sections, standard block, distribution, lock for review, unlock, mark reviewed, approve and sign, signatures, issue, final PDF, PDF/A, verification, QR code, SHA-256, revision, superseded
order: 20
---
## What this screen is for
One formal report of an inspection, from draft to issued: its wording, sections and details on the left, the PDF on the right, and the steps of review and approval in the bar at the top. The line under the bar says where it stands and what comes next.

## The steps
| Status | What happens |
|---|---|
| **Draft** | The team edits its wording, sections and details. It shows the inspection's data as it is now, marked DRAFT. |
| **In review** | Locked: the data is taken as it is. A reviewer marks it reviewed; an approver approves and signs. |
| **Reviewed** | Waiting for an approver. |
| **Sealed**, then **Issued** | Locked and approved: the inspection is sealed and the final PDF issued (PDF/A, no watermark), with its revision, issue date, verification link and QR code. |
| **Superseded** | A later revision was issued; this one is kept as it was. |

## What you can do here
- {needs: edit} **Change the wording:** the **Wording** tab lists the report's headings and texts. Details that come from the data show as chips: they stay, and change only where they come from. **Save wording**; "the template's wording" puts one back.
- {needs: edit} **Arrange the sections:** the **Sections** tab: drag sections, and the parts of a finding's section, into order, or remove them. **Add a standard block** inserts one of your organisation's published standard blocks; **Add layout** adds **Columns**, **Box**, **Space** or a **Page break**. **Save sections**, or **Undo changes**.
- {needs: edit} **Name it and say who receives it:** the **Details** tab: **Report name**, and the **Distribution** (name, organisation, copies) › **Add a recipient** › **Save details**. It also says which template and version it was made from.
- {needs: edit} **Take the template's latest version:** **Use template vN** (when the template was published again); your wording edits are kept.
- {needs: edit} **Lock for review:** the data is taken as it is now. Save the wording and sections first.
- **Mark reviewed:** once it is locked, for the inspection's Reviewers, Approvers and its Owner ([Team](help:inspection-team)), or, with roles and grants, those with the review permission.
- **Approve and sign:** for the inspection's Approvers and its Owner (or, with roles and grants, the approve permission), never its author. The **Signatures** tab lists who reviewed and approved, and says why you may not sign, when you may not.
- {needs: edit} **Unlock:** to change it again. This clears the signatures.
- **Get the final PDF:** **Final PDF** (or **Superseded copy**) and the **Verification page**. The SHA-256 of the issued PDF shows above the preview.
- {needs: edit} **Issue the final PDF:** when issuing failed at sealing, try again; the seal stands.
- {needs: edit} **Delete this draft** (the ⋮ menu), while it isn't locked.

## The first time
Make the first report from the inspection's **Reports** tab › **New report from template**. It opens here as a draft. Look over the preview: **n details with no value** above it lists placeholders the inspection hasn't filled yet (its scope, a client …). When the inspection has thickness readings (UT, PAUT or PEC) the report has no section for, a note above the preview says so: add the ready-made section **Thickness at each CML** to the template (Admin › Report templates › the template › Sections › Add › Ready-made sections), publish it, then **Use template v…** on the report (your wording edits are kept) or make a new one. The **Standard inspection report** has a **Wall thickness** section of its own, shown when the inspection has readings.

## Good to know
- Numbers and data can't be edited in a report: change them at their source (a finding, the inspection's Setup) and the draft shows the change.
- A report is reviewed and approved only while locked, however it was made (also an earlier Word report). Unlocking clears its signatures.
- If the inspection's data changes after locking, approval is refused: unlock it and lock it again.
- A safety or regulatory inspection (T3, when your organisation uses roles and grants) needs two different approvers with the second-signature permission.
- After issue, changes go through a change request; the next revision supersedes this one. See [Sealing and amending an inspection](help:seal-and-amend).
- Anyone with the verification code can check the report at its verification page, without signing in, and check a PDF against the issued one's fingerprint.

## Related
- [The Reports tab](help:inspection-reports)
- [Making a report](help:making-reports)
- [Sealing and amending an inspection](help:seal-and-amend)
