---
id: signing-in
title: Signing in
summary: Your email and password, company sign-in, the second step, the terms of use, and how long you stay signed in.
area: account
screens:
  - /terms
industries: all
keywords: sign in, log in, login, password, forgot password, reset password, SSO, single sign-on, company sign-in, MFA, two-factor, 2FA, authenticator, passkey, session, signed out, terms of use, terms and conditions, privacy notice, privacy policy, GDPR
public: true
order: 10
---
## Signing in
Open deepdive's address. If you aren't signed in, the sign-in page opens: **Email** and password, then **Sign in**. You land on Home, or on the page you were opening.

- **Passwords** are at least 12 characters, and not your email or user name.
- **Forgot password?** on the sign-in page: give your email and you get a link to set a new one. (This needs the installation to have a mail server for sign-in emails: ask its operator if nothing arrives.)
- **Dark mode** / **Light mode** at the top of the sign-in page changes its look.
- **Sign out:** the menu at the top left › **Sign out**.

## Company sign-in
If your organisation has connected its own identity provider (Microsoft Entra ID, Okta, Google Workspace or another OpenID Connect provider), the sign-in page first asks for your **Email**. An address in your company's domain goes on to your company's own sign-in page, with its own password and checks; everyone else gets the password page.

The first time you sign in through your company, you join its organisation with no role yet: Home says you are waiting, and its administrators are told so they can give you one. Administrators set company sign-in up on Admin › Sign-in and security › Company sign-in.

## The second step
An organisation can ask for a second step when you sign in (multi-factor): for signers and administrators, or for everyone. It is off until an administrator switches it on (Admin › Sign-in and security › Multi-factor and sessions).

- The second step is a code from an **authenticator app** on your phone, or a **passkey**.
- If you need one and have none, the sign-in page asks you to set up an authenticator app.
- Signing in through your company counts as the second step: your company's own checks apply.
- Lost your phone or key? Ask someone who manages your organisation's people to reset it; you set up a new one at your next sign-in.

You can add a second step for yourself even when nobody asks for it: [Your profile › Sign-in and security](help:your-profile#sign-in-and-security).

## How long you stay signed in
You stay signed in for 12 hours without using deepdive, and 7 days at most, unless your organisation sets shorter limits (if you are in several, the strictest applies). After that idle time with no key, click, touch or scroll in any of deepdive's tabs, the app signs you out and says why when you sign in again.

## The terms of use
The **Terms of use** page (`/terms`) holds this installation's terms of use, and the **Privacy notice** page (`/privacy`) says who is responsible for your personal data and how it is used. You accept the terms when you set up your account (the sign-in page shows **Accept the terms of use**, with **Read the terms of use** and **Read the privacy notice**), and again when the installation publishes a new version. Both are linked from the About page and readable without signing in.

## Your first sign-in after an invitation
An invitation email to someone without an account leads to setting the account up on the sign-in page: accept the terms of use, choose a password and give your name (and, when it asks, confirm your email), then on to deepdive. See [Joining by invitation](help:joining).

## Good to know
- Your sign-in email can't be changed by you: ask your organisation's administrator.
- "This account is disabled" means an administrator switched it off: ask them.
- A sign-in page left open too long starts again by itself: sign in once more.

## Related
- [Your profile](help:your-profile)
- [Joining by invitation](help:joining)
