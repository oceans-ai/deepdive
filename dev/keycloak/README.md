# Local Keycloak (sign-in)

`deepdive-realm.json` is imported when the `keycloak` service starts (Postgres profile): the `deepdive` realm, the
app's client `deepdive-app` (public, Authorization Code with PKCE; direct grants on for the checks only), sign-up
closed (people join by invitation), password reset by email (to the local Mailpit, http://localhost:8026).

The users are the dev stack's made-up accounts; `dev/seed/seed.py` writes their records with the realm's ids, so
records that name people (inspection people, organisation roles) mean these accounts. Password `local-dev-password`
(made up).

## Later additions to the realm

`deepdive-realm.json` is imported only when Keycloak first starts. `update_realm.py` brings a running realm up to date
(safe to run again). It sets up:
- the login theme;
- `deepdive-api`, the platform API's confidential client for Keycloak's admin interface. Its service account may
  manage users, (for company sign-in) organizations and identity providers, and clients (for organisations' service
  accounts, docs/SERVICE-ACCOUNTS.md: the API only touches clients named svc-…). Its secret is made up locally (the
  API's `KEYCLOAK_ADMIN_CLIENT_SECRET`); the terms step; the `deepdive browser` sign-in flow with the invitation step first (an invited newcomer's ticket
signs them in to set up their account; secret `DD_INVITE_SECRET`, made up locally); admins may keep unmanaged
attributes on people (the note on an invited
person of who invited them to what, for the set-up email);
- company sign-in (identity D1): Organizations switched on, the `organization` scope on the app's client, and a
  made-up company's own sign-in to try it with. That is the realm `acme-idp` ("Acme Energy"), whose client
  `deepdive-broker` has the made-up secret `local-dev-broker-secret`, with users alice@acme.example and
  bob@acme.example (password `local-dev-password`).

  To try it, an Org Admin first adds `acme.example` on the Organisation page and has an operator confirm it. They then
  set the discovery address `http://keycloak:8080/realms/acme-idp/.well-known/openid-configuration` with that client.
  Signing in as alice@acme.example then goes through Acme's page.

    docker run --rm --network host -e APP_PASSWORD_GRANTS=1 -v "$PWD/dev/keycloak:/kc:ro" python:3.11-slim python /kc/update_realm.py

## The sign-in pages' look

`themes/deepdive/login` is deepdive's look on Keycloak's pages (scheme C · Control Room, as the app: neutral greys and the logo's violet, the logo on a dark panel,
light and dark following the system, with a switch kept per device; phone width): sign in, wrong password, forgot
password, the email's new-password page, completing a profile at a first sign-in, sign out, errors. It is Keycloak's
plain `base` templates with our own frame (`template.ftl`), class names (`theme.properties`), CSS and wording
(`messages/messages_en.properties`; a single quote is written twice there). Fonts are bundled (SIL Open Font License,
texts beside them), so the pages load nothing from outside, which suits on-premises installs.

The realm uses it (`loginTheme`); the dev stack mounts the folder, so edits show on reload without a rebuild. Checked
by `dev/smoke/keycloak_theme_smoke.py` (screenshots `keycloak_theme_*.png`).

A sign-in page left open (overnight, after the app signed someone out) would go stale: Keycloak forgets a sign-in
attempt after the realm's login timeout (`accessCodeLifespanLogin`, 30 minutes, set by `update_realm.py`), and the next
submit only said "Your login attempt timed out" and asked again. `login/resources/js/fresh.js` starts such a page afresh
a little before (`ddFreshAfterSeconds`, 25 minutes, in `theme.properties`), through the app's `/auth/restart`, which
signs in again going where the unfinished sign-in was going: as soon as the person comes back to the page (the tab shown,
the window focused, a click or a key), or on its own when nothing has been typed.

`themes/deepdive/email` is the same look for Keycloak's emails (set up an account when invited, saying who invited
them to what; reset a password; verify an email), with inline styles for email clients; `login/info.ftl` the step
before an email's actions (what they'll do, a Continue button) and `login/terms.ftl` the terms step (linking to the
app's terms page: the `deepdive-app` client's base URL). Keycloak's account page keeps its own look for now.

## The invitation plugin

`Dockerfile` builds Keycloak with the **invitation** plugin (`invitation/`): the "deepdive invitation link" sign-in
step (`InvitationAuthenticator`), which signs an invited newcomer in with their invitation's ticket to set up their
account (secret `DD_INVITE_SECRET`). Passwords are Keycloak's own (argon2); nobody moves from another platform.

Admin console: http://localhost:8180 (made-up local admin, see docker-compose.yml).
