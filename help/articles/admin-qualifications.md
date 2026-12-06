---
id: admin-qualifications
title: Qualifications and signing
summary: Record certificates, verify them, decide whether signing needs one, and how T2 and T3 (safety or regulatory) reports are signed.
area: admin
screens:
  - /dashboard/admin/people#qualifications
industries: all
keywords: qualifications, certificates, certification, signing, sign, approve, T2, T3, safety, regulatory, second signature, verify, expiry, competence
order: 24
---
## What this screen is for
Certificates that let people sign reports. Only verified, unexpired ones count, for the tiers their type covers: **T2 engineering** and **T3 safety / regulatory**.

Recording and verifying qualifications comes with every edition. Making signing need one (the switch on this tab) comes with the Enterprise edition; below it the switch isn't applied.

## What you can do here
- **Add your own qualification:** **Add a qualification** › **Type**, **Issued by**, **Number**, **Valid from**, **Expires**, and the **Certificate (PDF or image)** › **Add**. It counts once someone who manages access has verified it.
- {needs: settings} **Verify or turn one down:** under **Waiting for verification**, **Certificate** to look at it, then **Verify**, or **Turn down** with a reason. Nobody verifies their own.
- {needs: settings} **Record a qualification for someone:** **Add a qualification** › **For** › the person. One recorded this way counts as verified at once.
- **Withdraw one:** the bin button on its row.
- {needs: settings} **Decide whether signing needs a qualification:** **Signing needs a verified qualification**.
- {needs: settings} **Add a type of your own:** **+ A type of our own** › **Name**, what it **Covers** (T2, T3) › **Add type**.

## The first time
**No qualifications recorded yet.** On a new organisation, **Signing needs a verified qualification** is on, so nobody can sign until their qualification is verified. Ask your signers to add theirs, then verify them.

The **Type** list holds the types your industry packs suggest, plus your own.

## How signing works
- **Who may sign** an inspection's report: someone with **Approve and sign** there (through their role or an engagement), with a verified qualification valid today for the tier and kind of {{asset}} when the switch is on, who isn't the report's author.
- **T2 or T3:** an inspection is T2 unless someone who may approve marks it safety / regulatory on the report's signing panel, or it has a finding at its class's highest severity. A T3 report is sealed only with two different T3 signatures, from people with **Second signature on critical items**.
- **With the switch off,** anyone with approve rights signs, and the signature notes it was made without a qualification.
- Each signature keeps the name, tier, role and qualification as they were at signing.

## For your industry
:::industry solar
Solar suggests thermography Level 2 and 3, IEC TS 62446-3 thermography training and electrical authorisation (LV/HV).
:::
:::industry wind
Wind suggests GWO Basic Safety Training, GWO Blade Repair, IRATA Level 3 rope access and a blade inspection certificate.
:::
:::industry process
Oil & gas and process suggests API 510, 570, 653, 580 and 571, ISO 9712 UT Level 2 and CSWIP 3.1.
:::
:::industry offshore
Offshore suggests API 510, 570 and 653, CSWIP 3.4U and CSWIP 3.1.
:::
:::industry generic
Generic suggests an inspection engineer certificate and Chartered Engineer.
:::
These are names only: what a certificate is called, not a claim that holding it meets any standard.

## Good to know
- The readiness check on [Roles and people](help:admin-people-roles) lists who could not sign once the switch is on.
- Certificates can be opened by the person, whoever uploaded them, and those who manage access.

## Related
- [Roles and permissions](help:admin-roles-permissions)
- [Handovers](help:admin-handovers)
