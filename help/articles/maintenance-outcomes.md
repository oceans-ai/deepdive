---
id: maintenance-outcomes
title: Sending work to maintenance and recording what was done
summary: Approved recommendations as work requests, a maintenance system connected by API or webhook, and what was found on site.
area: assess
industries: all
keywords: maintenance, CMMS, work request, work order, SAP PM, Maximo, webhook, repaired, replaced, no defect found, came back, outcome
order: 30
---
## How it works
An **approved** recommendation is a work request. Your maintenance system (CMMS) can pull it or receive it, take it in under its own work order number, and send back what was done. Without a maintenance system, you move it along and record the outcome yourself in {{Asset}} › **Assess**.

## Without a maintenance system
On an approved recommendation in Assess:
- {needs: edit} **Mark it sent:** **Sent to maintenance**.
- {needs: edit} **Mark the work started:** **Work started**.
- {needs: edit} **Put it off:** **Defer**, saying why. **Back to approved** brings it back.
- {needs: edit} **Record what was done:** **Record what was done** › **What was done** (**Repaired**, **Replaced**, **No defect found on site**, **Worse than reported**, **Something else**), **On** (the date) and **Notes** (what was found and done, the work order) › **Record**. The recommendation is then **Done**, and shows the outcome, the date and who recorded it.

## With a maintenance system
A maintenance system connects through deepdive's API; there are no ready-made connectors for named systems.
1. {needs: settings} **Give it a service account:** Admin › Sign-in and security › **Service accounts**, with a role that may see and add data where it works.
2. {needs: settings} **Push approved work to it (optional):** Admin › Sign-in and security › **Webhooks and events** › **Add a webhook**, with its https address, ticking **A work request (a recommendation approved)** and **A work request changed** › **Add webhook**. Each call is signed with the webhook's secret, shown once. A call that fails is retried.
3. **It takes the work in** under its work order number: the recommendation shows **Work order** and the system, and is **Sent to maintenance**.
4. **It sends back what was done:** in progress, done (repaired, replaced, no defect found, worse than reported, other) or deferred with why. It shows on the recommendation as "from the maintenance system". The same update sent twice counts once.

{{Assets}} and their tags can carry the maintenance system's own references (functional location, equipment number), so a work request names the place in its words. These, and updates that don't match a work request, are handled through the API; your integrator will find them in the API documentation.

## What happens after
- A repair or a replacement becomes an event in the {{asset}}'s history, at the defect's tags, and moves its schedule on. Assess lists it under **Since it was first seen**.
- A defect seen again at a visit after its recorded repair is flagged **came back**, with its own filter in Assess.
- Growth isn't measured across a repair: a repaired defect that looks smaller hasn't shrunk.
- What was found teaches the AI: a defect repaired, replaced or worse than reported was real (as good as a second person's check); where no defect was found, the finding stops being a training example and teaches "not a defect". Admin › AI › **Your models** › **What maintenance found** shows, by class, how often the AI's findings and people's were right on site.

## Related
- [Recommendations](help:recommendations)
- [Assess](help:assess)
