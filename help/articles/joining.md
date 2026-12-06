---
id: joining
title: Inviting people and joining by invitation
summary: How people are invited to an organisation with their roles, and how they accept.
area: getting-started
screens:
  - /join/:token
industries: all
keywords: invite, invitation, join, accept, decline, new user, team, employee, contractor, guest, roles, welcome email, expired invitation
public: false
order: 30
---
## What this screen is for
**Join …** opens from the link in an invitation email. It shows the organisation, who invited you and the roles you'll hold, so you can accept or decline.

## What you can do here
- **Join the organisation:** **Accept**. The page says **You joined …**; **Open deepdive** takes you to Home.
- **Turn it down:** **Decline**.
- **Open an invitation meant for another address:** you are told which email it is for; **Sign in as someone else** and sign in with that one.

## How people are invited
On a new installation nobody but the installation's operators creates organisations. Everyone else joins by invitation:

- {needs: operator} **An organisation's first administrator:** invited by an operator when the organisation is made ([Organisations on this installation](help:operator-organisations)).
- {needs: settings} **The team:** Admin › People and roles › Roles and people › **Invite someone**: their **Email**, **As** (**Employee**, **Contractor**, or **Guest** for some {{sites}}, {{assets}} or inspections only), a **Role** and what it is **For** (the whole organisation, a {{site}}, an {{asset}} …), **Add another role** for more, the **Industries they work in** to put on their profile, then **Send invitation**. The guided setup's Team step invites people too ([Your organisation's guided setup](help:organisation-setup)).
- {needs: settings} **Someone for one {{asset}}:** on the {{asset}}'s page, **Invite to this {{asset}}**: a role on that {{asset}} only.

You can only give roles you could give yourself. Invitations not yet answered are listed under **Invitations waiting for an answer**, where **Withdraw** cancels one.

## What the invited person gets
- **No account yet:** an email to set up their account (choose a password, accept the terms of use, give their name), which brings them straight to this page, signed in.
- **An account already:** an email with the invitation's link; they sign in as usual and land here.
- Pending invitations also show in the app for the person they are for, to accept or decline there.
- Once they accept, a welcome email lists their roles, what each lets them do, who invited them and where to start. A short tour of the app starts on Home the first time; [Take the tour again](/dashboard/home?tour=1) from [Getting started](help:getting-started).

## Good to know
- An invitation lasts 14 days and works once. An expired one says so: ask whoever invited you for a new one.
- It opens only for someone signed in with the invited email address, once that address is confirmed.
- A role the inviter can no longer give when you accept is left out; the page lists it under **Not given**.
- People joining through their company sign-in don't need an invitation: they join with no role and wait for an administrator to give them one ([Signing in](help:signing-in#company-sign-in)).

## Related
- [Signing in](help:signing-in)
- [Your profile](help:your-profile)
