---
id: admin-measurement-limits
title: Measurement limits
summary: The value each condition measurement must not pass and an earlier warning, per kind of asset, and the thickness assessment rules behind each CML's next measurement.
area: admin
screens:
  - /dashboard/admin/limits
industries: all
keywords: limits, warning, threshold, acceptance criteria, alarm, wall thickness, tmin, remaining life, corrosion rate, thickness assessment, trends
order: 71
---
## What this screen is for
The value each condition measurement must not pass, and an earlier warning. Trends show how close each tag is. A limit is a floor for measurements that get worse going down (wall thickness, burial depth), a ceiling otherwise.

## What you can do here
- {needs: standards} **Set your own limit and warning:** in the **Your organisation** column, **limit** and **warn**. For measurements judged against a tag's nominal, tick **% of the tag's nominal**. Leave both boxes empty to use the profile's. Then **Save** that kind of {{asset}}.
- {needs: standards} **Set the thickness assessment rules:** under **Thickness assessment**, the **Share of the remaining life**, the **Longest interval (years)**, which **Rate** (the higher of long- and short-term, long-term, short-term) and the **First value** (the first reading, or the nominal at commissioning). Then **Save the rules**.
- {needs: standards} **Confirm the thickness rules:** tick **We have checked these against our licensed copies of the codes and editions named in the basis** and name them in **Basis (the codes and editions)**.
- **Show one industry:** the **All** / industry tabs.

## The first time
**No condition measurements yet for your kinds of assets** until you have a profile or {{assets}} whose measurements have limits. Values in the **Profile** column marked **draft** come from the library profile or from your documents through the standards assistant; set your own here to replace them.

## How the next thickness measurement is worked out
Remaining life = (latest reading − tmin) ÷ corrosion rate. The next measurement is due at the latest reading's date plus the lesser of a share of the remaining life and the longest interval. The rules start as drafts (common practice, not taken from the codes, which are copyrighted): check them against your own copies, then confirm them. Reports name who confirmed them and when.

## For your industry
:::industry process offshore
Wall thickness, metal loss and pit depth limits judge UT readings and findings; the thickness assessment decides each CML's next measurement on the Thickness tab.
:::
:::industry wind
Limits apply to the condition measurements your profile defines, for example damaged area or, offshore, scour depth and marine growth.
:::

## Good to know
- A tag can have its own limit on its {{asset}}'s Timeline; it comes first.
- Your own limit wins over a draft limit from a document.

## Related
- [Standards values](help:admin-standards-values)
- [Inspection schedule](help:admin-inspection-schedule)
- [Standards documents and the standards assistant](help:admin-standards-documents)
