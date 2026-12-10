---
id: thickness-rules
title: The thickness rules
summary: How the next UT measurement is worked out, why the rules start as drafts, and how your organisation confirms them.
area: inspections
industries: process, offshore
keywords: thickness rules, draft rules, inspection interval, half life, remaining life, API 510, API 570, API 653, corrosion rate, confirm, basis
order: 43
---
## What the rules decide
For each CML, the Thickness tab works out its remaining life and its next measurement:
- **Remaining life** = (latest reading − tmin) ÷ the corrosion rate;
- **Next measurement** = the latest reading's date + the lesser of a **share of the remaining life** and the **longest interval** (the longest interval alone when there is no remaining life to go by).

The rules are your organisation's, and set four things:

| Setting | Draft value | Choices |
|---|---|---|
| **Share of the remaining life** | 0.5 (half) | 0.05 to 1 |
| **Longest interval (years)** | 10 | 0.25 to 50 |
| **Rate** | the higher of long- and short-term | **The higher of long- and short-term**, **Long-term**, **Short-term** |
| **First value** | the first reading | **The first reading**, **The nominal, at commissioning** (uses the {{asset}}'s commissioning date) |

## Why they start as drafts
The draft values are common practice. They are not taken from the codes (API 510, 570, 653 and others): the codes are copyrighted and deepdive doesn't include their values. Until your organisation confirms its rules, the Thickness tab, and reports that use the readings, say **Draft rules**.

## Confirm your rules
1. {needs: standards} Go to Admin › **Measurement limits** › **Thickness assessment**.
2. Check each setting against your licensed copies of the codes and editions you work to, and change them where they differ.
3. Write the codes and editions in **Basis (the codes and editions)**.
4. Tick **We have checked these against our licensed copies of the codes and editions named in the basis**.
5. **Save the rules.** The page then says who confirmed them and when, and the Thickness tab says **Confirmed by your organisation**.

Admin › **Standards values** also shows whether the thickness rules are drafts or confirmed, with **Change them** linking here.

## Good to know
- Per-code differences (how tank shells or piping classes set their intervals, for example) are not built in: set your own values.
- Saving confirmed rules with a different basis records you as the one who confirmed them, with today's date. Unticking the box makes them drafts again.
- One set of rules applies to all the organisation's {{assets}}.

## Related
- [Thickness (UT, PAUT and PEC readings)](help:thickness)
