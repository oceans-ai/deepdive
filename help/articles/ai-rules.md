---
id: ai-rules
title: Your methods and progression alerts (Admin › AI › Rules and alerts)
summary: Write your own rules for what matters across visits, try them on your history, approve them, and tune when a defect counts as getting worse too fast.
area: ai
screens:
  - /dashboard/admin/ai#rules
industries: all
keywords: methods, rules, alerts, progression, getting worse, growth, rate, change a year, standard deviation, spread, try on history, approve, retire, same defect, trend
order: 70
---
## What this screen is for
Admin › AI › **Rules and alerts** holds two kinds of alert about defects over time:
- **Methods:** your own rules (what to look at, how to measure it, the limit, and the alert it raises).
- **Progression alerts:** a defect linked across visits that got worse faster than is usual on its {{asset}}.

Their alerts show on Home under **Alerts: getting worse, and your methods**, and in Review's finding panel under **Progression**.

## What you can do here
**Methods**
- {needs: edit} **Write a method:** **New method** › **Name**, **Alert** (**Information**, **Warning** or **Critical**), **Kind of asset**, **Defect classes** (empty: any; or class names such as soiling, hot-spot), **At tags named** (empty: any; or words in tag names, such as blade, string 4), **Measure** (how), **of** (which measure), **alert when** (`>`, `>=`, `<`, `<=` a number), and optionally **Why it matters** › **Save draft**.
- {needs: edit} **See what it would have raised:** **Try on history**. It runs over every {{asset}} of that kind and every visit, and says how many alerts on how many {{assets}}, by year, with examples.
- {needs: settings} **Run it from now on:** **Approve**. It can be approved only once that version has been tried; every {{asset}} it covers is then analysed.
- {needs: edit} **Change it:** **Change**. A change to an active method makes a new draft version, which stops until it is tried and approved again.
- {needs: settings} **Stop it:** **Retire** (its open alerts are resolved).
- {needs: edit} **Delete one not active:** **Remove**.

**The measures**
- **its value at the latest visit**
- **its change since the visit before (the worse way)**
- **its change a year (the worse way)**
- **its change a year against the asset's usual (standard deviations)**
- **how many more findings than at the visit before** (needs no measure)

…of the **Severity level**, **Area** (mm²), **Length** (mm), **ΔT** (K), or a number measurement your industry pack gives that kind of {{asset}} (wall thickness, pit depth …).

**Progression alerts**
- {needs: settings} **Tune when a defect is getting worse too fast:** **k** standard deviations, **judged by the spread from** n **changes**, **until then, growth of** % › **Save**. The defaults are 1, 5 and 50 %.

## The first time
On a new platform the list says **No methods yet**, and no alerts show: alerts need the same defect at two or more visits. To start progression, link defects across visits in Review: a finding's panel shows **Seen before?** with matches from earlier inspections; **Same defect** links them. Nothing is linked by itself. Then write a first method and **Try on history** once you have a few inspections.

## For your industry
:::industry solar
Solar: a method on **ΔT** (for example its value at the latest visit > 20 K for hot spots) or on **how many more findings than at the visit before** at tags named after a string or block.
:::
:::industry wind
Wind: a method on the **Severity level** or **Area** of leading-edge erosion at tags named blade, measured as its change a year.
:::
:::industry offshore process
Offshore, oil & gas and process: a method on a pack measurement such as wall thickness, metal loss or pit depth, measured as its change a year (the corrosion rate) against a limit.
:::

## Good to know
- **When methods run:** whenever a finding in scope changes, when a method is approved, and every night.
- **Only the latest visit** raises method alerts; an alert no longer true is resolved by itself.
- **How "usual" is judged:** an {{asset}}'s own yearly rates the worse way, by class. With fewer changes than the spread needs, a simpler rule applies: its level went up, or it grew by the growth share.
- **Acknowledge** or **Dismiss** an alert on Home or in Review; the choice is kept when the analysis runs again.
- Alerts are for the people working on the {{asset}}; {{clients}} don't see them.

## Related
- [What AI does in deepdive](help:ai-overview)
- [Running AI on an inspection](help:ai-run)
