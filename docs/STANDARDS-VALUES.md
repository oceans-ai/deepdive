# Standards values: where the values that judge findings come from

**Edition:** Community and Professional (2026-11-23).

Some findings are judged by values taken from standards: the PV thermography thresholds, and the thickness assessment
rules. Many of those standards are copyrighted: IEC TS 62446-3, API 510/570/653, and the class rules. deepdive includes
values only when they are free to use, such as the IEA-PVPS T13-10:2018 guidance. Organisations enter the values of
licensed standards themselves, from their own licensed copies, and say which edition they hold.

## The Community edition: organisations enter the values

- **Templates of standards** (`profiles/thermal-rules/*-template.json`, e.g. IEC TS 62446-3) name the standard and
  where in it each value comes from, but leave the values empty. In a profile's thermal settings, a standards keeper
  starts from the template, enters the values from the organisation's copy, and makes the **licence declaration**:
  - the edition held;
  - a tick for "Our organisation holds a licensed copy of this edition, and the values entered here are taken from it".

  The profile page explains why the values are empty.
- **Until the declaration is made**, a rule set from a template can't scan (`rulesets.ts` `ruleSetProblems`, the same
  check on the screen).
- **The server records the declaration** when the profile is saved (`api/profiles.ts` `stampDeclaration`): who made
  it and when, and the organisation. Who and when are kept while the edition stays the same, and the declaration is
  cleared when withdrawn. What the browser sends for who and when is ignored.
- **Thickness assessment rules** (Admin › Measurement limits) are drafts until the organisation confirms them against
  its licensed copies of the codes. Confirming needs the codes and editions named (the basis). The server records who
  confirmed them and when.
- **Reports** name the source: `inspection.thermalValues` and `inspection.thicknessValues`, in the sections *Defect
  classes and standards* and *Damage mechanisms*. For example: *"Thermal (PV): IEC TS 62446-3:2017 (template) v3. Values
  entered by Org X from its licensed copy (IEC TS 62446-3:2017), declared by A. Person on 2026-11-23."*
- **Admin › Standards values** (`api/standards-values.ts`, `GET /v1/orgs/:orgId/standards-values`) lists each
  profile's thermal rule set and the thickness rules with their state:
  - Free default;
  - From your licensed copy;
  - Your own values;
  - Values to enter (and what's missing);
  - Off (PV thermography switched off in the organisation's copy);
  - Draft / Confirmed (thickness rules).

  It also lists the templates of standards available.

## The Professional edition

Pre-filled values of licensed standards, only under a licence from the publisher to use them in software (IEC, API
or a standards reseller). Neither of these is such a licence:

- a customer giving us their copy (their licence covers them);
- our buying one copy (it lets our staff read it).

Until then, Professional can offer:

- setting up a customer's values from the customer's own copy, as a service;
- profiles reviewed by experts.

## What is never in the code

No values, tables or text of licensed standards: only their names, editions and clause or table numbers as references.

Checked by `dev/smoke/standards_values_smoke.py`.
