---
id: operator-api-limits
title: API limits
summary: How many API calls scripts, systems and people may make, by edition, and limits agreed with one organisation.
area: operator
screens:
  - /operator#api-limits
industries: all
keywords: operator, API, rate limit, quota, 429, service accounts, calls a minute, calls a day, contract
public: false
order: 60
---
## What this screen is for
The **API limits** tab sets how often scripts and other systems may call deepdive's API. A call over a limit is refused (429) and told when to try again. People using the app have a generous limit of their own, so the app is never slowed.

## What you can do here
- {needs: operator} **Set the limits by edition:** for **Community**, **Professional** and **Enterprise**: **Calls a minute, per service account** and **Calls a day, all of an organisation's service accounts** (empty: no daily quota). The edition this installation runs is marked **this installation**.
- {needs: operator} **Set the people's limit:** **People (the app)**: calls a minute (at least 60), no daily quota. **Save**, or **Back to the defaults**.
- {needs: operator} **Agree limits with one organisation:** **Agreed with an organisation**: choose the **Organisation…**, its **Calls a minute** and **Calls a day (empty: none)** › **Set**. These replace its edition's limits (for example for an Enterprise contract). **Back to the edition** removes them.

## The first time
The defaults:

| | Calls a minute, per service account | Calls a day, all service accounts |
|---|---|---|
| Community | 60 | 5,000 |
| Professional | 600 | 200,000 |
| Enterprise | 3,000 | no quota |
| People (the app) | 3,000 | no quota |

## Good to know
- Some calls count as more than one: big batches, files and exports.
- Changing the installation's edition changes which row applies.

## Related
- [Running the installation](help:operator-installation)
- [Editions](help:editions)
