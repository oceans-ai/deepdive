---
id: home
title: Home
summary: Your organisation's {{assets}} and their condition at a glance, what needs your attention today, your work and recent activity.
area: home
screens:
  - /dashboard/home
industries: all
keywords: home, dashboard, start page, overview, attention, needs attention, overdue, your work, recent activity, finish setting up, portfolio
order: 10
---
## What this screen is for
Home is where you land after signing in. It shows every {{asset}} you can see, grouped by {{client}} and {{site}}, with its condition, what is overdue and what is getting worse, and the work waiting for you.

## What you can see here
- **The heading:** your organisation's name, and how many {{clients}}, {{sites}} and {{assets}} it has.
- **Needs your attention:** a row of cards at the top, only for what has something in it (see below).
- **The overview:** your {{assets}} as **Cards**, on a **Map** or as a **List**, with their roll-ups. See [Home's views: Cards, Map and List](help:home-views).
- **Your work:** the inspections you are on, reports waiting for your signature, and people waiting for a role.
- **Recent activity:** inspections started, approved and sealed lately; each opens its inspection.

Owners and admins see the overview first and their work under it; people doing the work (engineers, inspectors) see **Your work** first; {{clients}}' users have no work list.

## First steps
On a new organisation, Home shows **First steps** to the people who set it up: from choosing your industries to the first report, each step ticked by itself once it is done, the next one with its button. See [First steps](help:first-steps).

## Needs your attention
Each card shows a number and what it counts. Click it to act:

| Card | What it counts | A click |
|---|---|---|
| **open inspections you are on** | inspections where you have a role | scrolls to Your work |
| **AI findings waiting for your review** | AI proposals not yet checked | opens the inspection with the most, in Review |
| **reports waiting for your signature** | reports you are asked to sign | scrolls to Your work |
| **… overdue for inspection** | {{assets}} past their next due date | shows only those overdue in the overview |
| **… getting worse** | {{assets}} with an open progression alert | shows the alerts, to open, acknowledge or dismiss |
| **… hit by severe weather** | {{assets}} hit since their last inspection | shows the weather alerts |
| **… with severe weather coming** | forecast severe weather where defects are open | shows the weather alerts |
| **sensor alarms to acknowledge** | sensors past their limits, or back within them but not acknowledged | shows the alarms |
| **people waiting for a role** | people who joined without a role | scrolls to Your work |

Red cards are the urgent ones (overdue, getting worse, hit by weather, a sensor still in alarm).

:::edition professional enterprise
The weather cards come with after-event alerts and forecast warnings: see [After-event alerts and forecast warnings](help:weather-alerts).
:::

## What you can do here
- {needs: edit} **Add a {{client}}, {{site}} or {{asset}}:** the buttons at the top right. **New {{client}}** shows when your organisation inspects for others; **New {{site}}** once you work with {{sites}}. Opened at a {{client}} or {{site}}, they add to it: **New {{site}}** is for that {{client}}, **New {{asset}}** goes in that {{site}} (or under that {{client}}), and the form doesn't ask again.
- **First steps:** on a new organisation, the checklist from your industries to the first report, ticked by itself; **Guided setup** in it reopens the guided setup while that isn't done. See [First steps](help:first-steps).
- **Accept a handover:** when someone leaving hands a {{site}} or {{asset}} over to you, a banner asks you to **Accept** (you become its Accountable Owner) or **Decline** (you can say why).
- **Open anything:** click a card, a pin or a row to go down to a {{client}}, a {{site}} or an {{asset}}.

## The first time
On a new platform Home says **Nothing here yet** with one button: **Add {{client}}** if your organisation inspects for others, otherwise **Add {{site}}** or **Add {{asset}}**. The first time an owner opens Home, the guided setup opens instead (once per visit); see [Your organisation's guided setup](help:organisation-setup).

Other first-time messages:
- **Nothing shared with you yet:** you are a viewer or a {{client}} user, and nothing has been shared with you so far.
- **You've joined … through your company sign-in:** you joined without a role; the administrators have been told and will give you one.
- **Your inspections:** you have a role on some inspections but not on their {{assets}}; you see those inspections only.
- {{Sites}} you made but haven't put {{assets}} in yet are listed under the empty overview, each a link.

## For your industry
:::industry wind
Your organisation's words show here: **Wind farms** and **Turbines** instead of {{sites}} and {{assets}}.
:::
:::industry solar
Your organisation's words show here: **Solar plants** and **Blocks** (each block an {{asset}} with its own plant layout).
:::
:::industry process
Your organisation's words show here: **Plants** and **Units**; the parts of a unit are called **Equipment**.
:::
:::industry offshore
Your organisation's words show here: **Fields** and **Platforms** (and jackets, pipelines, risers … as kinds of {{asset}}).
:::

## Good to know
- The condition of an {{asset}} is the worst finding of its latest inspections. AI proposals nobody has accepted don't count.
- Due dates come from each {{asset}}'s inspection schedule: see [The inspection schedule of an asset](help:inspection-schedule).
- Home updates by itself as people work; you don't need to reload it.

## Related
- [Home's views: Cards, Map and List](help:home-views)
- [Clients](help:clients)
- [Sites](help:sites)
- [Adding an asset](help:asset-new)
- [Getting worse: progression alerts](help:progression-alerts)
- [Sensor alarms and limits](help:sensor-alarms)
