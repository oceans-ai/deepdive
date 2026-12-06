---
id: admin-profile-levels
title: Profile levels: organisation, client, site
summary: Which profile an asset takes: the organisation's, its client's or its site's, the nearest winning, and how to give a client or a site its own.
area: admin
industries: all
keywords: profile level, profile scope, applies to, client profile, site profile, contract, country rules, regime, nearest wins, which profile
order: 62
---
## One profile per kind of {{asset}} at each level
A profile applies to:
- **all the organisation's {{assets}}** (the default);
- **one {{client}}'s {{assets}}**, for a {{client}} with its own contract or specification; or
- **one {{site}}'s {{assets}}**, for a country's rules or an offshore regime.

**The nearest level wins:** an {{asset}} takes its {{site}}'s profile for its kind, else its {{client}}'s, else the organisation's. At each level only one profile is active for a kind of {{asset}}.

## Giving a {{client}} or a {{site}} its own profile
Either:
- open the {{client}}'s or {{site}}'s page: **Profiles for this {{client}}'s {{assets}}** lists, for each kind of its {{assets}}, which profile they take and from which level. {needs: standards} **Give it its own…** copies the profile they take now, makes the copy that {{client}}'s or {{site}}'s, and opens it for you to change; or
- {needs: standards} open a profile on Admin › Standards and profiles, then **Applies to** › **A client's assets only** or **A site's assets only (its country's rules…)**, and pick the {{client}} or {{site}}.

If another active profile already covers the same kind of {{asset}} at that level, you are asked whether to replace it. The one replaced is switched off, kept, and can be switched on again (**Applies to** › **Switch it on again**).

## What it changes
- New inspections of the {{asset}} use the profile it takes, and record where it came from (the organisation, the {{client}} or the {{site}}); the inspection form says so.
- Inspections already made keep the profile version they used.
- When you add an {{asset}}, deepdive asks **Where does it go?** first and then says which profile it will take, and from which level.

## Good to know
- A {{site}} spanning countries with different rules is best split into {{sites}}, each with its own profile.
- Standards Admin, Organisation Admin and standards keepers set levels; everyone can see which profile an {{asset}} takes.

## Related
- [Standards and profiles](help:admin-profiles)
- [Editing a profile](help:admin-profile-editor)
- [Clients and sites](help:admin-clients-sites)
