---
id: webhooks-events
title: Webhooks and events
summary: Tell your other systems when something happens, by signed webhook calls or the event feed they pull.
area: integrations
screens:
  - /dashboard/admin/security#webhooks
industries: all
keywords: webhook, event, event feed, cursor, signature, HMAC, finding.created, finding.checked, inspection.sealed, report.signed, recommendation.approved, weather.alert, sensor.alarm, work request, notify, push, pull
order: 50
---
## What this screen is for
Admin › **Sign-in and security** › **Webhooks and events**. Tell your other systems when something happens: a finding made or checked, a report signed, an inspection sealed, a recommendation approved, severe weather near an {{asset}}, a sensor past its limit. Each call is signed and retried if it fails. Systems that can't take calls from outside (plant networks) pull the same events from the feed instead.

## What you can do here
- {needs: settings} **Add a webhook:** tick the events it should receive, type its https address › **Add webhook**. Its **secret** is shown once: copy it.
- {needs: settings} **Test:** sends a signed test call.
- {needs: settings} **Events:** change which events an address receives.
- {needs: settings} **Remove** a webhook.
- **See how they went:** each webhook's **Last call** (the answer, when, which event) and how many of the last 20 failed.
- **See the latest events:** **Latest events**, with the address a script pulls them from.

## The first time
The card says **No webhooks yet**. Tick the events, type the address of your receiving system, and add it; then **Test**.

## The events
| Event | When |
|---|---|
| **A work request (a recommendation approved)**, **A work request changed** | for maintenance systems |
| **A finding is made** | by a person, an AI scan, an import or a script |
| **A finding is checked** | a second person checked it |
| **An inspection is sealed** | its final report approved, or an amendment closed |
| **A report is signed** | one event per signature |
| **A recommendation is approved** | it is now a work request |
| **Severe weather or a disaster near an asset** | an after-event alert or forecast warning |
| **A sensor past its limit** | raised, escalated or cleared |

The {{asset}}'s owner hears of findings only once they are checked.

:::edition professional
On Professional and Enterprise every event above can be sent, and they are kept in the **event feed** for 30 days. A script starts with `cursor=now`, then passes the cursor each page hands back; `types` limits it to some events. Each reader gets only the events on {{assets}} it may see.
:::

On Community, webhooks carry only the work requests, and the event feed isn't kept.

## Checking a call
Each call is a `POST` of the event's JSON with `X-DeepDive-Event`, `X-DeepDive-Delivery`, `X-DeepDive-Timestamp` and `X-DeepDive-Signature`: `sha256=` the HMAC-SHA256 of the timestamp, a dot and the body, with the webhook's secret. Check it, refuse old timestamps, and use the event's `id` to ignore one you have already handled.

## Good to know
- A call answered with anything but 2xx is retried 5 times.
- Webhooks go only to https addresses on the internet, never to a private or local address.
- Events carry each {{asset}}'s and tag's references in your systems (`externalRefs`), so the receiver can find them in its own records.

## Related
- [The public API](help:public-api)
- [After-event alerts and forecast warnings](help:weather-alerts)
- [Sensor alarms and limits](help:sensor-alarms)
