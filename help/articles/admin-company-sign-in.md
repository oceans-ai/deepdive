---
id: admin-company-sign-in
title: Company sign-in (SSO) and SCIM
summary: Let your people sign in with your company's identity provider, prove your email domains, and let your identity system add people, give roles and remove leavers (SCIM).
area: admin
screens:
  - /dashboard/admin/security#sso
industries: all
keywords: SSO, single sign-on, company sign-in, Entra ID, Azure AD, Okta, Google Workspace, OpenID Connect, OIDC, SCIM, provisioning, domain, TXT record, identity provider
order: 30
---
## What this screen is for
**Company sign-in** lets your people sign in with your company's own login (Microsoft Entra ID, Okta, Google Workspace or any OpenID Connect provider). People with an email in your domains are sent there from the sign-in page; newcomers join with no role until you give them one.

Company sign-in comes with the Professional and Enterprise editions, SCIM with Enterprise. Set up before, they keep working on a lower edition: people still sign in and leavers are still removed, but nothing can be added or changed.

## What you can do here
- {needs: settings} **1. Add and prove your email domains:** type a domain (for example `example.com`) › **Add domain**. Add the TXT record it shows to your domain's DNS, then **Check**. An operator of the installation can **Confirm as operator** instead (where DNS can't be reached). Remove a domain with the bin button.
- {needs: settings} **2. Connect your identity provider:** register deepdive in your provider as a web application with the redirect address shown. Then fill in **Name on the sign-in page**, **Discovery address** (ending `/.well-known/openid-configuration`), **Client ID** and **Client secret**, switch **On** and **Save**. **Remove** takes it off.
- {needs: settings} **3. Turn on provisioning (SCIM):** **Turn on: make a token**. Give your identity system the **Tenant URL** and the token. Copy the token at once: it isn't shown again. **Make a new token** stops the old one; **Turn off** ends provisioning.

## The first time
The card says **Not set up**. Company sign-in starts once at least one domain is proved and the provider is saved and on; the card then says **On**.

## What people see
- On the sign-in page, people are asked for their email first. Someone in a proved domain goes to your company's sign-in; everyone else sees the password page.
- Someone who signs in through your company for the first time joins as an employee with **no role**. Your administrators are emailed, and the person's Home says they are waiting for a role: give them one on [Roles and people](help:admin-people-roles).
- A sign-in through your company counts as the second step for [multi-factor](help:admin-mfa-sessions): your company's own policy applies.

## SCIM provisioning
- Your identity system adds people, gives roles through groups, and removes leavers the same day.
- **Groups are your roles:** each of your roles is a group, except the accountable role (one person per scope, named in deepdive) and roles that administer the organisation or manage its access, which are given in deepdive by someone who holds them. Being in a group means holding that role across the organisation. Roles are made in deepdive; SCIM can't create or delete them.
- A person it adds who already has a deepdive account becomes a member at once, with no role, when their email is in one of your verified domains. Someone else's account (another domain) isn't joined: invite them, and they accept. A new person joins at their first company sign-in (or gets a set-up email if you have no company sign-in).
- A person it deactivates or deletes leaves at once (an unplanned exit, see [Handovers](help:admin-handovers)); nobody is deleted.
- **With provisioning on, only people it provisions join through company sign-in.**
- The token can give any role here: keep it as safe as an administrator's password.

## Good to know
- Public email domains are refused, and a domain belongs to one organisation only.
- The client secret goes to the sign-in service only; leave it empty when saving again to keep it.
- OpenID Connect providers only; SAML isn't offered.

## Related
- [Multi-factor and sessions](help:admin-mfa-sessions)
- [Roles and people](help:admin-people-roles)
