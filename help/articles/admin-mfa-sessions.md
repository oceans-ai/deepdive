---
id: admin-mfa-sessions
title: Multi-factor and sessions
summary: Who must give a second step when signing in, how long a sign-in lasts, and resetting someone's second step.
area: admin
screens:
  - /dashboard/admin/security#security
industries: all
keywords: MFA, 2FA, two-factor, multi-factor, second step, authenticator, passkey, session, idle, timeout, sign out, reset, lost phone
order: 31
---
## What this screen is for
**Sign-in security:** a second step when signing in (an authenticator app or a passkey), and how long a sign-in lasts.

## What you can do here
- {needs: settings} **Choose who gives a second step:** under **Second step (MFA)**:
  - **Off:** nobody is asked; people may still set one up for themselves.
  - **Signers and administrators:** anyone who approves, signs, gives roles or runs the settings here.
  - **Everyone:** all of the organisation's people.
- {needs: settings} **Set session limits:** **Signed out after being idle for** (15 minutes to 12 hours) and **A sign-in lasts at most** (8 hours to 7 days). Then **Save**.
- **See where everyone stands:** **People** lists who needs a second step and whether they have one (**Set up**, **Not yet: asked at their next sign-in**, **Not set up**, or **Company sign-in**).
- {needs: settings} **Reset someone's second step** (a lost phone or key): **Reset** on their row. They are emailed and set up a new one at their next sign-in that needs it.

## The first time
MFA is **Off**, sessions end after 12 hours idle, and a sign-in lasts 7 days at most.

## Good to know
- Someone who must give a second step and has none is asked to set up an authenticator app at their next sign-in. Requests without it are refused until they do.
- A sign-in through your [company sign-in](help:admin-company-sign-in) counts as the second step.
- Someone in several organisations gets the strictest limits that apply to them.
- The app also signs itself out after the idle time without a key, click, touch or scroll in any of its tabs, and says why after the next sign-in.
- Anyone can set up a second step for themselves on their account page; they are then asked for it once per sign-in.

## Related
- [Company sign-in and SCIM](help:admin-company-sign-in)
- [The audit log](help:admin-audit-log)
