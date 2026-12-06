---
id: clients
title: Clients
summary: A {{client}}'s page (its {{sites}}, {{assets}}, profiles and standards), adding a {{client}}, changing its details, and inviting its people.
area: home
screens:
  - /dashboard/clients/:clientId
  - /dashboard/clients/new
  - /dashboard/clients/:clientId/edit
industries: all
keywords: client, customer, company, client page, new client, edit client, invite client user, client contact, client standards, client specification, client profile
order: 30
---
## What these screens are for
A {{client}} is an organisation you inspect {{assets}} for. Its page shows everything you hold for it: its {{sites}} and {{assets}} with their condition, the profiles its {{assets}} take, and the standards its inspections start with. **New {{client}}** and **Edit** hold its name, address and main contact.

{{Clients}} are for organisations that inspect for others. If you only inspect your own {{assets}}, you don't need them.

## What you can do on a {{client}}'s page
- **See its {{assets}}:** the same overview as Home, fixed to this {{client}}: **Cards**, **Map** or **List**, with roll-ups. See [Home's views](help:home-views).
- {needs: edit} **Add a {{site}} for it:** **New {{site}}**. The {{site}} is this {{client}}'s.
- {needs: edit} **Add an {{asset}} for it:** **New {{asset}}**, then choose which of its {{sites}} (or none).
- {needs: edit} **Change its details:** **Edit**.
- {needs: edit} **Delete it:** **Edit** › **Delete** › **OK**, once it is empty: no {{sites}}, no {{assets}}, no profiles of its own and no one in its organisation (take back or end their access first). Otherwise a message says what it still has.
- {needs: settings} **Give its people access:** **Invite {{client}} user** › their **Email** › **Send invitation**. They get an email and accept by signing in with that address; they then see this {{client}}'s {{sites}} and {{assets}}, not the rest of your organisation's.
- {needs: edit} **Set the standards its inspections start with:** under **Standards for this {{client}}'s inspections**, **Add a standard…** from your list, or type the {{client}}'s own specification (code and **Title**) and **Add**, then **Save**. New inspections of its {{assets}} start with these; the inspection team can still change them. With none set, each inspection starts with its profile's.
- **See which profile each kind of {{asset}} takes:** **Profiles for this {{client}}'s {{assets}}** lists each kind, the profile it takes and where that comes from.
- {needs: standards} **Give it a profile of its own:** **Give it its own…** beside a kind copies the profile it takes now for this {{client}}; its {{assets}} of that kind then take the copy, which you can change. Or open a profile in Admin › Standards and profiles and choose **Applies to**.

## Adding or changing a {{client}}
Home › **New {{client}}**, or **Edit** on its page (owners, admins and engineers):
- **Name** (needed).
- **Address:** **Street address**, **City**, **State or region**, **Postcode**, **Country**, **Phone**.
- **Main contact:** **Name**, **Email**, **Phone** of the person you talk to about their {{assets}}. This doesn't give them access: invite them from the {{client}}'s page.

**Create** (or **Save**) opens the {{client}}'s page.

## The first time
A new {{client}}'s page says **No {{sites}} or {{assets}} yet**. Start with **New {{site}}**, or add an {{asset}} directly with **New {{asset}}**.

## Good to know
- An {{asset}} belongs to its {{site}}'s {{client}}. An {{asset}} not in a {{site}} can still be for a {{client}} (its **{{Client}}** on its Details).
- An {{asset}} takes its {{site}}'s profile for its kind, else its {{client}}'s, else the organisation's.
- Deleting a {{client}} also removes the organisation made for its people and its pending invitations. It can't be undone.

## Related
- [Sites](help:sites)
- [Home's views: Cards, Map and List](help:home-views)
- [Adding an asset](help:asset-new)
- [Clients and sites (Admin)](help:admin-clients-sites)
- [Profile levels: organisation, client, site](help:admin-profile-levels)
