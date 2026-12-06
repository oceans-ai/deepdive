---
id: admin-standards-values
title: Standards values
summary: Where the values that judge your findings come from: free defaults, values you entered from licensed copies, limits from your documents, and the thickness assessment rules.
area: admin
screens:
  - /dashboard/admin/standards-values
industries: all
keywords: standards values, thresholds, thermal rule set, IEC 62446-3, IEA-PVPS, licensed copy, declaration, thickness rules, limits, values to enter, draft
order: 66
---
## What this screen is for
Where the values that judge your findings come from. deepdive includes free published values (such as the IEA-PVPS T13 guidance) but not the values of copyrighted standards: your organisation enters those from its own licensed copies and declares the edition. Reports name the source.

## What you can see here
- **Thermal (PV) rule sets:** each profile that scans PV data sets, its rule set and its state, with a link to the profile. **Can't scan yet** says what is missing.
- **Templates of standards:** standards whose values aren't included. To use one, open a profile's thermal settings, start from the template, enter the values from your licensed copy and declare the edition.
- **Limits from your documents:** values the standards assistant took from your procedures and specifications, with where each came from.
- **Thickness assessment rules:** their state, with **Change them**.

## The states
| State | Means |
|---|---|
| **Free default** | Published values anyone may use, included with deepdive |
| **From your licensed copy** | Values your organisation entered from its own licensed copy, with the edition declared |
| **Your own values** | Values your organisation set or adjusted |
| **Values to enter** | A template of a copyrighted standard: enter its values and declare the edition |
| **Off** | PV thermography is switched off in your copy of the profile |
| **Draft** | Common practice, not yet confirmed against your copies of the codes; or, for a limit from a document, not yet set as your own |
| **Confirmed** | Confirmed by your organisation against its copies of the codes |
| **Your own set** | Your organisation set its own limit on Measurement limits, which wins |

## The first time
**No profile scans PV data sets** until you have a solar profile with PV thermography on; the thickness rules show **Draft**. This page only shows: you change values in the profile, on [Measurement limits](help:admin-measurement-limits), or through the [standards assistant](help:admin-standards-documents).

## For your industry
:::industry solar
Solar: a solar PV block profile from the library scans with the IEA-PVPS T13-10:2018 guidance (**Free default**). To work to IEC TS 62446-3, start from its template in the profile and enter the values from your licensed copy.
:::
:::industry process offshore
Oil & gas, process and offshore: the thickness assessment rules decide each CML's next measurement. Confirm them against the codes you work to on Measurement limits.
:::

## Related
- [Published standards and the declaration](help:admin-published-standards)
- [Measurement limits](help:admin-measurement-limits)
- [Editing a profile](help:admin-profile-editor)
