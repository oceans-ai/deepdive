# Identity, roles and tenancy

The platform blueprint's section 14, as built. Keycloak says **who someone is** (sign-in, MFA, company SSO; tokens
carry only the person's id). The platform API decides **what they may do**, on every request, from records in its own
store; nothing about permissions travels in tokens, so a grant that ends stops working on the next request.

## Three layers

| Layer | Record | Notes |
|---|---|---|
| Membership | `memberships`: uid, orgId, type (employee / contractor), start, end, status | Ending it ends every grant that rests on it |
| Permissions | fixed list in `functions/src/identity/permissions.ts` | view, contribute, review, approve, approve-critical, manage-access, administer |
| Functional roles | `functional_roles`: orgId, key, name, permissions, administerOnly, qualificationsFor, accountable, version | Each organisation's own, started from a pack (`identity/packs.ts`) |

A **grant** (`role_grants`: uid, orgId, membershipId, roleId, scope, start, end, grantedBy, endedBy) gives a member a
role at a **scope**: the organisation, a site (a Sites record), an asset, an area, unit or FLOC (the plant's tag
tree, to come), or an inspection. It applies to its scope and everything below it. Vendor staff hold grants through an **engagement**
(`engagements`: scopes, permission ceiling, dates): only what the engagement allows, only inside its scopes, only while
it runs. The code asks for permissions (`can(uid, permission, target)` in `functions/src/access.ts`), never role
names.

## Owner and workspace

A record has a **workspace** (`domain`: the organisation doing the work, whose standards, templates, equipment,
licence and counters apply) and may have an **owner** (`ownerOrg`: the enterprise that owns the asset; blueprint
14.4). Access follows the owner (`ownerOf(record) = ownerOrg || domain`); everything else stays with the workspace.
After the move, a client's sites, assets, campaigns and inspections are owned by the client's enterprise and worked
on in the vendor's workspace, the vendor reaching them through an engagement.

A **managed** organisation (`managedBy`: an enterprise its vendor set up, until the client claims it, C2): the
vendor's Organisation Admins act for it (administer and manage access there; nothing else).

An **engagement of all the vendor's staff** (`allStaff`): everyone on the vendor's staff reaches the enterprise
with their own organisation-wide permissions at the vendor, within the engagement's ceiling and scopes, so joiners and
leavers follow by themselves (what the move and new clients make). An engagement naming its people, with the
enterprise approving the list, comes with C1.

A **guest** membership (`type: 'guest'`) is someone shared on one asset or inspection who belongs to neither
organisation: a member for those grants only, not the organisation's staff.

## Rules the engine enforces

- **No escalation.** An Organisation Admin (administer at the organisation, not limited to an area) may grant any of
  its roles, but never to themselves. Anyone else needs manage-access at the scope and every permission the role
  gives. Ending someone's grant needs the same right as giving it.
- **Admin is not approver.** The Organisation Admin role holds administer and manage-access only, and can't grant
  itself more.
- **Separation of duties.** `whyNotSign`: an item's author never approves it; a T3 item's two signers differ (used
  when signing moves onto grants, C4).
- **Administer for one area.** A Standards Admin administers the standards only (`administerOnly: ['standards']`).
  Limited administer never counts as administer in full (it can't be used to grant the Organisation Admin role);
  `GET /v1/me/permissions` lists it apart, as `administerOnly`.
- **History kept.** Ending a grant sets its end; it is never deleted. The last Organisation Admin can't be removed.

## Every organisation on grants

Every organisation is checked on its stored grants alone. The older member roles (owner, admin, engineer, viewer,
client on the organisation; an inspection team's roles as the access itself; an asset's `users`) were retired before
1.0 (decided 2026-12-03): migration 0006 (`functions/src/migrations/m0006-grants.ts`) moved every organisation still on
them with `moveToGrants` (below), expired their pending invitations, and gave work of no organisation one (its maker's,
else one made for them: work is always in an organisation, and creating a site, client or asset needs one). A record
of no organisation is nobody's. `org.roles`, `memberIds`, `people` and an inspection's `people` are still written from
the grants (identity/teams.ts projectOrg, projectTeam), for the screens that show them; nothing checks access on them.

## After the move (organisations on grants)

- **Grants are the record.** The fields today's screens show are written from them after every change: an
  inspection's `people` (each person's team role), an organisation's `memberIds` and `roles` (admin, engineer or
  viewer from their organisation-wide grants; owner kept as named). Code that still reads those fields carries on.
- **Live lists** (the dashboard's inspections, assets, sites, campaigns): for each organisation on grants the
  person is in (memberships, grants, all-staff engagements), everything it owns, each record shown only if the
  person may view it; sources start again whenever their grants or memberships change.
- **Teams:** setting a role, taking someone off, handing over the lead and adding people (an invitation being
  accepted too) end and make grants on the inspection; no escalation (an editor can't make an approver).
- **Members:** an organisation-wide role (owner, admin, engineer, viewer) replaces their organisation-wide grants
  (Standards Admin stays); "client" is refused (clients are organisations); removing a member ends the membership
  and every grant on it. The last administrator stays.
- **New records name their owner:** a new client of a vendor on grants becomes an enterprise managed by it, with an
  all-staff engagement; a new site or asset takes its client's enterprise (else the workspace) as owner; a new
  inspection its asset's owner, its creator leading it and the people named with it on its team.

## Running an installation (B1)

Whoever installs a copy (Oceans AI for the hosted service; a customer on their own servers or cloud) runs it as its
**operator** (`operators` records; `functions/src/api/operator.ts`). Operators set organisations up and bring in each
one's first administrator; they are nobody's members and hold no grants, so they see no organisation's data
(emergency access, time-limited and recorded, comes with the ledger).

- **First run:** `/setup` in the app, with the setup code (`SETUP_CODE` in the deployment's settings, or printed in
  the API's log at start when it isn't set). The installer gives their email and either "one organisation: mine" (they
  are also its first Organisation Admin and Inspector, a separate membership) or "several organisations" (operator
  only), then goes straight on through Keycloak (terms, password, name: the invitation step's ticket) into the app.
  It works once: when the installation has an operator, `/setup` says so. Three steps: the setup code (and the
  installer's email), the **installation check**, then the installer and their organisation.
- **Installation check** (`functions/src/api/install-checks.ts`, `setup/install-checks.component.ts`): the database,
  sign-in (Keycloak's admin client, and Keycloak's own mail server for password resets), file storage (a file written,
  read and removed), the app's address (`APP_URL`; a warning for none or localhost), each optional service (reports,
  thermal, plant layout, 3D tiler, AI: a warning when it doesn't answer, or when its address isn't set and it would
  fall back to Oceans AI's hosted service) and a test email (a `mail` record the jobs worker sends). Failures stop the
  first run; warnings don't. Operators run it again on `/operator`.
- **Edition**: the `installation` record `edition`: Community for every new installation, Professional or Enterprise
  chosen by an operator (Operator page › Installation); features check it (install-checks.ts editionTier).
- **Guided setup** (onboarding O2; `/dashboard/setup`, `workspace/setup-guide.component.ts`, `functions/src/api/setup-guide.ts`):
  organisations made from now on carry `setupGuide: { status: open | skipped | done, completed }`; older ones have none
  and never see it. Its owners and admins land on it from Home the first time, then see "Finish setting up" on Home
  until it is done or dismissed. Steps, each skippable: the organisation (name, on its own assets or for clients, word
  sets, role names pack; the word sets' industries go on the owner's profile), its sites (with their clients for a
  service provider), its assets (one at a time, or a spreadsheet: a template, a dry run showing what's new, already
  there and unknown types, then the import; clients and sites found by name or made, no asset twice at a site), its
  team (invitations with a role, organisation-wide). `PATCH /v1/orgs/:orgId/setup-guide { status?, completed? }`,
  `POST /v1/orgs/:orgId/import-assets { rows, dryRun? }`.
- **Joining** (onboarding O3): once an invitation is accepted, a **welcome email** (`welcome()` in
  `functions/src/api/invitations.ts`): the roles held and what each lets one do, who invited them (with their email),
  and where to start, from what the roles allow. **What goes on their profile** comes with the invitation, never the
  whole organisation's industries: from the organisation's page (People and roles, or the guided setup's team step) the
  industries the inviter ticks; from an asset's page ("Invite to this asset", `workspace/asset-invite.component.ts`: a
  role on that asset only) the asset itself (`users.assets`, shown on the profile as "Assets you work on") and its
  industry (the asset's own, else its class's). Their profile gets `tour: 'pending'`: the **first tour** (`shared/tour.component.ts`, steps anchored to
  `data-tour` marks in the top bar and Home; a step whose mark isn't shown is left out) starts by itself on Home once,
  then `POST /v1/me/tour` marks it seen; the help menu's "Take the tour" replays it for anyone.
- **Your work**, a small panel below the portfolio on Home (`GET /v1/me/work?org=`, `functions/src/api/work.ts`,
  `workspace/work-panel.component.ts`): the open inspections one is on, frozen reports one may sign now, and for those
  who give roles, members waiting for a role. Nothing to do: nothing shown.
- **Emails** are all in deepdive's look (`functions/src/api/email-look.ts`): whole emails from `emailPage()`, and any
  email written as a fragment framed by the mail sender (`jobs/mail.ts`).
- **One's account, in the app** (onboarding O4; `functions/src/api/my-account.ts`, `user-profile/account-security.component.ts`,
  the profile's "Sign-in and security"): the sign-in email (changed only by an administrator), the password (changed
  with the current one, and the authenticator code when there is one: 409 `otp-needed`; the realm's password policy
  applies), second steps (authenticator apps and passkeys: removed here; added through Keycloak's own set-up step,
  started with `kc_action=CONFIGURE_TOTP` or `webauthn-register` and straight back), sessions (where one is signed in:
  one ended, or all but this one), company sign-in. Names saved on the profile go to Keycloak too. **Keycloak's account
  console is off** (`account` and `account-console` clients disabled: `dev/keycloak/update_realm.py`; do the same when
  deploying). `GET|PATCH /v1/me/account`, `POST /v1/me/password`, `DELETE /v1/me/second-steps/:id`,
  `DELETE /v1/me/sessions/:id`, `POST /v1/me/sessions/others`.
- **Support contact** (the help menu): `installation/support` { email, name, url }, set by operators on `/operator`
  (`PUT /v1/operator/support`); until then, the first operator's email. `GET /v1/support` for anyone signed in.
- **Operators** (`/operator`, the top bar's Operator link, shown only to operators): the organisations (names, kinds, how many members and administrators); a new one on
  grants with the default roles, its first administrator invited (Organisation Admin and Inspector); an administrator
  invited for one that has none, only then.
- Once an installation has operators, nobody else creates organisations (`POST /v1/orgs` refused); people join by
  invitation.

| | |
|---|---|
| `GET /v1/setup` / `POST /v1/setup { code, email, name?, organisation? }` | the first run (no sign-in) |
| `POST /v1/setup/check { code }` | the installation check, before setup (with the code) |
| `POST /v1/setup/test-mail { code, to }` / `POST /v1/setup/test-mail/:id { code }` | a test email; its state |
| `GET /v1/operator/checks` | the installation check and the edition, for operators |
| `POST /v1/operator/test-mail { to }` / `GET /v1/operator/test-mail/:id` | a test email; its state |
| `GET /v1/operator/me` | whether the caller operates the installation |
| `GET /v1/operator/orgs` / `POST /v1/operator/orgs { name, kind, adminEmail }` | its organisations; a new one |
| `POST /v1/operator/orgs/:orgId/admin { email }` | an administrator, only while it has none |

## An organisation's roles and people (B3)

- **Packs** (`identity/packs.ts`): default, solar (Asset Manager, Performance Engineer, Inspector, Quality Checker,
  O&M Technician, Viewer / Auditor) and offshore (Asset Integrity Manager, Integrity Engineer, Technical Authority,
  Inspection Engineer, Verifier, Data Technician, Viewer / Auditor), plus Organisation Admin and Standards Admin.
  Choosing one renames the organisation's roles that stand for the same role and adds those it lacks.
- **Its own roles** from the fixed permissions, shown as what people can do (`PERMISSION_INFO`: see the data; add
  and edit data; review and correct; approve and sign; second signature on critical items; invite people and give
  roles; run the organisation's settings). Every change is a new version (`role_versions`, with why); nobody adds to
  a role they hold; administer in full only from those who have it; the Organisation Admin role keeps administer and
  manage access; a role is retired once nobody holds it, and kept.
- **In the app** (the Organisation page, `workspace/org-access.component.ts`, for organisations on grants): the
  industry's names, the roles and what each can do (make, edit, retire), the people with their roles and where each
  applies (give a role for the whole organisation, a site or an asset; end one; remove someone), inviting someone with
  roles at scopes, and the invitations waiting. What can be changed follows the signed-in person's own permissions.

| | |
|---|---|
| `POST /v1/orgs/:orgId/roles` / `PATCH /v1/roles/:id` / `POST /v1/roles/:id/retire` / `GET /v1/roles/:id/versions` | its own roles |

## Engagements and history (C1)

**Engagements** (`functions/src/api/engagements.ts`; blueprint 14.4): the enterprise makes one (the vendor, the
assets in scope, a ceiling of permissions without administer, dates, whether it approves the vendor's staff list: on
by default when the vendor may sign, and the history setting). The vendor's own administrators name their people with
the enterprise's roles at scopes inside it; with staff-list approval a name gives nothing until the enterprise
approves it (the grant waits, `pending`). Either side takes someone off; the enterprise ends the engagement and all
access through it stops; someone leaving the vendor loses it with their membership. (The move and a vendor's new
clients use an engagement of all the vendor's staff instead.)

**History** (blueprint 14.12; `access.ts`, `withHistory`): an inspection someone reaches through an engagement, above
the inspection itself, gives: everything when it is the vendor's own work (its workspace's, or one it performed:
`performedBy`, set when the vendor's staff create an inspection); otherwise, by the engagement's setting, view only:
`none`, `approved_last_n` (the asset's last N approved: the default, N = 3) or `approved_full`. Being on an
inspection's team always counts. "Approved": its report frozen (`approvedAt`; unfreezing clears it). The moved and
managed enterprises' engagements are `approved_full`. A history view (an inspection opened only through this) is
recorded once an hour per person and inspection, for the enterprise (`history_views`).

**Blind first pass** (`blindFirstPass` on the engagement): while a vendor's inspector is on the team of an
unapproved inspection of an asset and hasn't revealed history on it, the asset's earlier inspections they'd see
through history stay hidden; findings they make meanwhile are `madeBlind`. `POST /v1/inspections/:id/reveal-history`
(the comparison step) shows them; `GET /v1/inspections/:id/blind` says where they stand.

**In the app:** the Organisation page's "Vendors and clients" (for people who manage access): engage a vendor
(which assets, what their staff may do at most, history, blind first pass, approving who they name), each
engagement's staff with approve / reject / take off, the history setting, ending it, and who looked at which
inspection's history; as a vendor, the clients who engage you and naming your people on each. Inspection pages show
the blind first pass, with "Compare with earlier inspections".

Not yet: draft and rejected findings inside an approved inspection, and asset-level summaries across inspections,
are not filtered by the history setting (they follow access to the asset).

| | |
|---|---|
| `POST /v1/orgs/:orgId/engagements` / `GET` | make one (the enterprise); both sides' list |
| `PATCH /v1/engagements/:id` | history, N, blind first pass, name, end date |
| `POST /v1/engagements/:id/staff { uid, roleId, scope }` | the vendor names someone |
| `POST /v1/engagements/:id/staff/:grantId/approve` / `reject`, `DELETE …/staff/:grantId` | |
| `POST /v1/engagements/:id/end` | |
| `GET /v1/orgs/:orgId/history-views` | who looked at which inspection's history, when |

## Company sign-in (D1)

An enterprise connects its own identity provider (Microsoft Entra ID, Okta, Google Workspace or any OpenID Connect
provider) for the email domains it has proved it owns. This uses Keycloak Organizations; the code is in
`functions/src/api/sso.ts` and `identity/keycloak-admin.ts`.

**Domains.** `POST /v1/orgs/:id/sso/domains {domain}` returns a DNS TXT record, `_deepdive.<domain>` =
`deepdive-verify=<token>`. `POST …/verify` checks that record, or an operator confirms it by hand with `{operator: true}`
(on-premises installs, or where DNS can't be reached). Public email domains are refused, and a domain belongs to one
organisation only (Keycloak also enforces this).

**Provider.** `PUT /v1/orgs/:id/sso/provider {displayName, discoveryUrl, clientId, clientSecret}` creates or updates
the Keycloak identity provider `company-<org>` from its discovery document. It is linked to the Keycloak organization
`dd-<org>` with the proved domains, and redirects people whose email matches. The client secret goes to Keycloak
only. `GET /v1/orgs/:id/sso` gives the redirect address to register at the company's provider.

**Sign-in page.** Once any organisation has company sign-in, Keycloak's page asks for the email first. Someone in a
proved domain goes to their company's sign-in; everyone else sees the password page next. (The browser tests handle
both layouts.)

**Joining** (decided 2026-11-09). After signing in, the app calls `POST /v1/me/sso-join`. Someone who came in through
their company's provider (a Keycloak organization member, linked to its provider), with an email in a proved domain
and no membership yet, joins as an employee with no roles (`source: company-sign-in`). The organisation's
administrators are emailed, and the person's Home shows that they are waiting for a role (`GET /v1/me/waiting`).

**In the app:** a "Company sign-in" card on the Organisation page for administrators (`org-sso.component.ts`).

**Locally:** `update_realm.py` switches Organizations on, adds the made-up company realm `acme-idp` (client
`deepdive-broker`; alice@acme.example and bob@acme.example), and gives the API's service account the right to manage
organizations and identity providers. SAML providers are not wired yet: OpenID Connect only.

## Provisioning with SCIM (D2)

An organisation's own identity system (Microsoft Entra ID, Okta or any SCIM 2.0 client) adds its people, gives them
roles and removes leavers the same day. The code is in `functions/src/api/scim.ts`.

**The endpoint.** `/scim/v2/<orgId>/` serves ServiceProviderConfig, ResourceTypes, Schemas, Users and Groups. It is
reached with the organisation's own bearer token, not a sign-in. An administrator makes the token on the Company
sign-in card (`POST /v1/orgs/:id/scim/token`). It is shown once, and only its hash is kept; making a new one stops the
old one. `DELETE /v1/orgs/:id/scim` turns provisioning off. The tenant URL comes from `API_PUBLIC_URL`, else from the
request's own address.

**Users.** Ids are the provisioning records' own (`scim_users`). A provisioned user:
- **with a deepdive account** (found by email) becomes a member at once: an employee with no role, `source: scim`;
- **who is new, where the organisation has company sign-in,** becomes a member at their first company sign-in
  (`sso.ts` join);
- **who is new, without company sign-in,** gets an account and Keycloak's set-up email.

Filters cover `attr eq "value"`, joined with `and`. `active: false` (as Entra ID and Okta send it), or DELETE, is an
unplanned exit (D3 `afterExit`); the person is never deleted. Coming back gives them only their groups' roles.

**Groups** are the organisation's roles, except the Accountable Owner role, which stays one person per scope and is
named in deepdive. Being in a group means holding that role across the organisation (grants `via: scim`). Roles are
made in deepdive, so SCIM can't create or delete groups.

**With provisioning on,** only provisioned people join through company sign-in.

**Not auto-linking in Keycloak.** Provisioning doesn't make Keycloak link a company sign-in to an existing account by
email: a company's identity provider could then claim an account at another address. Linking stays Keycloak's
first-sign-in flow, as in D1.

## Leavers and handover (D3)

Blueprint 14.7; the code is in `functions/src/api/handover.ts`. A person's identity is global and their memberships
end. Leaving ends a membership, and access with it, but never deletes the person. Past signatures keep the name,
organisation, role and qualification they were made with (C4).

**Planned.** Someone who manages access, or the person themself, starts a handover:
`POST /v1/orgs/:id/handovers {uid, kind: leaving | moving, leaveOn}`. Moving inside the company has no exit.
- **The pack** (`GET /v1/handovers/:id`) is built from the records:
  - the scopes they are Accountable Owner of;
  - open items: inspections not yet approved that they work on, their signatures on reports not yet sealed, open
    change requests on their scopes, and deputy slots they hold;
  - their last ten decisions, with the notes they gave.
- **Successors.** A successor is named per scope (`PUT …/successor {scope, uid}`, by the person or by someone who
  manages access). The successor must be one of the organisation's own people (a contractor only where it allows
  them) and not the leaver, with a valid qualification where signing needs one and the accountable role signs.
- **Accepting.** The successor accepts or declines on their Home page (`POST …/accept`, `…/decline`;
  `GET /v1/me/handovers`). Accountability moves only when they accept, recorded as `endedBy: handover`. The scope's
  deputies move with it, and so does the leaver's place on its open inspections.
- **The leaving day.** If every scope has been taken over, the membership ends. If a scope still waits, the exit is
  **held**: they keep access, and they and the administrators are told. The API server settles handovers every 10
  minutes, and whenever they are read.

**Unplanned.** An administrator removes someone (`DELETE /v1/orgs/:id/members/:uid`), or their company's identity
system does (D2). The membership ends at once. What they were accountable for is vacant and falls to the next
Accountable Owner up (C3), and a handover under way ends (`ended-early`).

**Safeguards, either way** (`afterExit`):
- A T3 signature they gave on a report not yet sealed is removed (kept in `reopened`), and someone else signs that
  slot afresh.
- Deputy slots they no longer reach are emptied and flagged (`deputyGaps`), and the Accountable Owner is told.
- Scopes handed to them and not yet accepted go back to waiting.
- With no organisation left, their Keycloak sessions end.

**In the app:** the "Leavers and handovers" card on the Organisation page (`org-handovers.component.ts`), and the
Home page's "… is handing … over to you" with Accept and Decline.

## MFA and session limits (D4)

Each organisation sets who must give a second step when signing in, and how long a sign-in lasts (decided
2026-11-09). The API enforces both from the sign-in token on every request; the code is in
`functions/src/api/security.ts`.

**MFA.** Off by default. An administrator sets it to signers and administrators (anyone the organisation gives
approve, approve-critical, manage-access or administer) or to everyone (`PATCH /v1/orgs/:id/security {mfa}`).
- **Methods.** An authenticator app or a passkey, in Keycloak. The second step sits at level 2 of the sign-in
  (`acr` "mfa"), the password at level 1 ("pwd"). The app asks for level 2 with `acr_values=mfa`, and Keycloak asks a
  signed-in person only for the second step. Someone with none set up is asked to set up an authenticator app.
- **Company sign-in counts.** A sign-in through the company's identity provider carries `idp: company-…` and counts
  as MFA: the company's own policy applies.
- **Refusals.** A request without the second step gets 401 `{code: "mfa-required"}`. The app's interceptor sends the
  person back to Keycloak and returns them to where they were. `GET /v1/me/session` (never refused) tells the app the
  policy. Someone who set up a second step for themselves is asked for it once per sign-in, even where no organisation
  needs it.
- **Resetting.** Those who manage access reset someone's second step (a lost phone or key):
  `DELETE /v1/orgs/:id/members/:uid/mfa`. The person is emailed and sets up a new one at their next sign-in that needs it.

**Sessions.** 12 hours idle and 7 days at most by default (Keycloak's realm has the same; this replaces the old
weekly forced logout). An organisation may set stricter limits, `{idleMinutes, maxHours}`, and someone in several
organisations gets the strictest that applies to them.
- **The API** refuses with 401 `{code: "session-expired"}`. Idle time is measured since the session's (`sid`) last
  request, kept in `session_activity`. The maximum counts from `auth_time`, or from when the API first saw the session.
- **The app** also signs itself out after the idle time without a key, click, touch or scroll in any of its tabs, and
  says why after the next sign-in.

**In the app:** the "Sign-in security" card on the Organisation page (`org-security.component.ts`), a "Set one up" link
on the account page, `session-policy.service.ts` (idle timer, second step), and `auth.interceptor.ts` (refusals).

**Locally:** `update_realm.py` sets up the levels of authentication in the "deepdive browser" flow, the second step
(app or passkey), the session lengths, and the `acr`, `basic` and `idp` claims in the app's tokens. Password-grant
tokens (the API tests) carry `acr` "pwd" and no `auth_time`.

## Qualifications and signing (C4)

This is the blueprint's approval check (14.3, 12.4), applied to organisations on grants
(code in `functions/src/api/qualifications.ts`):

```
can_approve(person, inspection) =
     Approve (T2) / Approve-critical (T3) at the inspection, through a membership or engagement
  ∧  a verified qualification valid today for the tier and asset class, where the organisation's
     "signing needs a qualification" is on and every role giving that permission asks for one
  ∧  person ≠ the report's author   ∧ (T3) the two signers differ
```

**Qualifications.** Each record holds a type, issuer, number, valid-from date, expiry and certificate file.
- **Types.** These come from the organisation's pack (`QUALIFICATION_TYPES` in `identity/packs.ts`: the default
  pack's plus the solar or offshore pack's) and from its own, which administrators add. Each type says which tiers
  and asset classes it covers.
- **Verification.** People add their own (`pending`), and someone who manages access verifies them (`verified`) or
  turns them down with a reason (`rejected`). Nobody verifies their own. A qualification an administrator records
  for someone counts as verified at once. Only verified, unexpired ones count.

**The switch** (`PATCH /v1/orgs/:id/signing-settings {qualifications}`). This is decided per organisation: off for
existing organisations and on for new ones (decided 2026-11-09). While it is off, anyone with approve rights signs,
and the signature notes that it was made without a qualification (`unqualified`). The readiness check lists who
could not sign once it is switched on.

**Tiers.** An inspection is T2 unless someone who may approve marks it safety / regulatory
(`POST /v1/inspections/:id/tier {tier, reason}`), or it has a finding at its class's highest severity (for a class
with two or more levels). Then it is T3: signers need approve-critical and a T3 qualification. Its report is sealed
only with two different T3 signatures.

**Signatures** (`reports.approver[]`) record the tier, the role, and the qualification relied on (type, number,
issuer, expiry). The seal keeps them. `GET /v1/inspections/:id/signing?report=` gives the tier, the reason for it,
and whether the caller may sign.

**Sealing in either order.** A report is sealed when it is frozen and its approvers have signed, whichever happens
first. Freezing then signing is how the report screen works. A data amendment also needs a reviewer, and T3 needs two
T3 signatures.

**Certificates** are uploaded through `files/upload` with purpose `qualification-certificate`, to
`qualifications/{orgId}/{uid}/…`. They can be read by the uploader, by the person the qualification is for, and by
whoever manages access.

**In the app:**
- **Organisation page, Qualifications card** (`org-qualifications.component.ts`): your qualifications and adding
  one with its certificate. People who manage access also see the qualifications waiting for verification
  (Verify / Turn down with a reason), everyone's qualifications, and can record one for someone. Administrators get
  the "Signing needs a verified qualification" switch and can add the organisation's own types.
- **Report dialog, signing panel:** the tier and the reason for it; marking the inspection safety / regulatory (or
  back to T2); whether you may sign, as which role, and relying on what, with an Approve button for people the old
  team list doesn't show. Each signature shows the name, tier, role and qualification as they were at signing.

## The Accountable Owner (C3)

This is the person accountable for a scope (the organisation, a site, an asset), not its legal owner, which is
always the organisation (blueprint 14.6; code in `functions/src/api/accountability.ts`).

**Where the permissions and rules live.** The permissions come from the organisation's accountable role, granted at
the scope. Next to each such grant sits an `accountability` record (id `acc--<grantId>`): the person, the scope, its
start and end, how it ended (`reassigned`, `ended`, `deprovisioned`), the successor, the deputies and any vacancy.
`sync()` keeps these records in step with the grants after grants or memberships change, and before they are read.

**Rules:**
- **One per scope.** `PUT /v1/orgs/:id/accountability {scope, uid}` names someone and replaces whoever held it; the
  deputies stay with the scope. A second holder through a plain grant is refused (409). Naming someone follows the
  same no-escalation rule as granting, so an Org Admin can't name themselves.
- **The nearest one decides.** For an asset, that is the asset's own Accountable Owner, else its site's, else the
  organisation's (`accountableAt`). Change requests use this, and the deputies are emailed too.
- **Who can be one.** Only the organisation's employees. Contractors can only if an administrator allows it
  (`PATCH /v1/orgs/:id/accountability-settings {contractors}`). Guests and vendor staff never can.
- **Deputies.** These are the organisation's own people, or vendor staff who work on the scope:
  `POST /v1/accountability/:id/deputies {uid}`, and `DELETE /v1/accountability/:id/deputies/:uid` to remove one. The
  Accountable Owner, or someone who manages access there, adds them. Deputies are told about things and prepare
  them, but don't decide.
- **Vacancy.** If the grant ends, or the person leaves, without a successor, the scope is vacant. It falls to the
  next Accountable Owner up, and they and the Org Admins are emailed a 14-day deadline. The scope is listed as
  vacant until someone is named.
- **History.** `GET /v1/orgs/:id/accountability?at=ISO` returns the current owners (or those at that time), the
  vacant scopes, sites without one, and the history.

In the app, the "Accountable Owners" card on the Organisation page (`org-accountability.component.ts`) covers the organisation, each site and the assets given their own owner. It shows vacancies with their deadline and what each scope falls to for now, and lets you add deputies, allow contractors, and see who was accountable on a past date.

Handover (a successor accepting, and planned exits held until then) comes in D3.

## Claiming a managed enterprise (C2)

A managed enterprise (`managedBy`) runs under its vendor until its own administrator takes it over
(`functions/src/api/claim.ts`):

1. The vendor's administrator, acting for it, or an operator invites the client's administrator
   (`POST /v1/orgs/:id/claim-invite {email}`; Organisation Admin plus Inspector at the enterprise). In the app, this is
   "Invite their administrator" under "Clients who engage you". This is allowed only while the enterprise is managed;
   afterwards it returns 409.
2. Once that person has accepted, the Organisation page shows them "Managed by X" with **Take over**
   (`POST /v1/orgs/:id/claim`). Only someone holding administer through their own membership can take over
   (`allowsOwn`); the vendor's acting administrators are refused with 403.
3. After the take-over:
   - `managedBy` is cleared, and `previouslyManagedBy`, `claimedBy` and `claimedAt` are recorded;
   - the vendor's administrators stop acting for the enterprise and are emailed;
   - the vendor's staff keep working through the engagement, which the enterprise can now change or end.

## Sealed inspections and change requests (blueprint 14.8)

Reports are drafts until the final review and approval. Freezing a report an approver has signed **seals** the
inspection as a revision (`functions/src/api/seals.ts`): a fingerprint of its findings, classes, measurements and
report content, and who signed. Sealed, the API refuses changes to them, new reports and unfreezing its report.

Afterwards (`change-requests.ts`; decisions of 2026-11-09): anyone who can see it raises a **change request**
(what it concerns, why); its **Accountable Owner** (the asset's, else its site's, else the organisation's; on today's
roles its owners and admins) accepts it, as a data change or wording only, or declines with a note. Accepting opens an
**amendment**, the next revision, reopening only the items named (the sealed version of each finding changed is kept).
A data amendment is reviewed and approved again; a wording one is signed by an approver. Its seal supersedes the
report before (still visible); the requests are done; the team and whoever asked are told. On the inspection's pages:
the sealed revision or the amendment open, asking for a change, deciding (for its Accountable Owner), the revisions.


| | |
|---|---|
| `POST /v1/inspections/:id/change-requests { reason, items, wordingOnly? }` / `GET` | raise; requests, revisions, amendment |
| `POST /v1/change-requests/:id/decide { accept, note?, kind? }` | its Accountable Owner |

## What clients see of findings (2026-11-24)

A client sees only the findings people stood behind (`functions/src/api/client-view.ts`). The organisation doing the work (the inspection's workspace) sets `organisations.clientView` on Admin › Organisation › What clients see:

| Setting | A client sees |
|---|---|
| `checked` (the default) | only findings a second person checked |
| `serious` | AI-made findings (an engine's or a scan's, accepted or not) and the top severities (each class's highest level, and the one below it on a scale of four or more) once checked; the rest once reviewed |
| `reviewed` | any finding a person reviewed |

Never a finding no person reviewed. A client is someone who sees the inspection without contributing to it and isn't one of the workspace organisation's own people (or of the organisation that performed it): an enterprise's people seeing its vendor's work, a client of the organisation, an engaged vendor's history view. Its team and the workspace's own people (viewers included) see everything. A sealed inspection shows what was sealed.

It is applied where findings are read: the findings list and one finding (one not shown is not found), the live findings feeds (inspection, asset, image, defect), the outlines on images (annotations) and the inspection's history (audit), the findings export, the blade, tower, nacelle, jacket and subsea maps and the schematics, earlier defects and track suggestions, defect progression. The AI's alerts are for the people working on the asset, not its clients. Reports and daily reports are what the team made and sent; they are not filtered.

## The readiness check (B4)

Before going live (blueprint 14.10), a page of warnings, not a gate (`functions/src/api/readiness.ts`; the top of the
Organisation page's roles and people, for those who manage access): each site's Accountable Owner (the role marked
accountable, at the site, or inherited from the organisation; flagged when there is none, more than one, or one who
isn't an employee), how many can approve and sign there and how many can give the second signature on critical items
(two needed), counting the staff of vendors it engages (never as Accountable Owners); more than one administrator;
members without a role. Signers' qualifications aren't checked until they are recorded (C4), and it says so. The
rules that make accountability one person per scope, with deputies and handover, come with C3.

| | |
|---|---|
| `GET /v1/orgs/:orgId/readiness` | `{ ready, checks: [{ id, status: ok / warning / info, label, detail?, items? }], sites }` |

## Invitations (B2)

People join an organisation on grants by invitation (`functions/src/api/invitations.ts`): someone who manages access
invites an email address with a membership type (employee, contractor, or guest: roles below the organisation only)
and the roles they'll hold, each at a scope, only what the inviter could grant (checked again on accepting; a role
they can't give any more is left out).

- **No account yet:** the API sets one up in Keycloak (`identity/keycloak-admin.ts`, the realm's `deepdive-api`
  client): no password, email not verified, a password and the terms to set, a note of who invited them to what.
  The platform's email carries the invitation's link with a **ticket** (HMAC, shared secret
  `INVITE_TICKET_SECRET` / Keycloak's `DD_INVITE_SECRET`). The app hands the ticket to Keycloak's sign-in, where
  the "deepdive invitation link" step (`dev/keycloak/invitation`, `InvitationAuthenticator`, first in the realm's
  `deepdive browser` flow) signs them in while the account has no password: they accept the terms, set a password and
  give a name in that one sign-in and land on the invitation signed in. Once a password is set the ticket signs
  nobody in. Without the shared secret, Keycloak's own set-up email instead (they then sign in once more).
- **An account already:** the platform's email (the `mail` records, sent on Postgres by the job worker,
  `jobs/mail.ts`), with the invitation's link.
- The link carries a one-off token (only its hash is kept), lasts 14 days, and opens only for the signed-in person
  with that verified email. Accepting makes (or takes up again) their membership and their grants; declining,
  withdrawing, a second use and expiry are refused.
- **In the app:** the link opens `/join/<token>` (signed in first, through Keycloak: a join link picks Keycloak in a
  build that offers both sign-ins): the organisation, who invited them, as what; accept or decline. Pending
  invitations also appear with today's organisation invites (the welcome page; the live `myInvites` list, without
  the token's hash) and are answered by id (`POST /v1/invitations/:id/accept`).
- **Keycloak's side** (the `deepdive` email and login themes): the set-up email says who invited them to what; then
  set a password, accept the terms of use (Keycloak's terms step, linking to the app's terms page; Keycloak keeps
  when they accepted), give a name. Accepting takes the invitation's note off their account.
- **People on one inspection only** (blueprint 14.12: the inspection, not the asset's past) see their inspections on
  the home page.
- Today's invites on organisations on grants become invitations: the organisation's (`POST /v1/orgs/:id/invites`,
  the role name read as its organisation-wide roles) and an inspection's (a guest, the team role on the inspection).

| | |
|---|---|
| `POST /v1/orgs/:orgId/invitations { email, type?, grants: [{ roleId, scope }] }` | invite (manage access) |
| `GET /v1/orgs/:orgId/invitations` | its invitations |
| `DELETE /v1/invitations/:id` | withdraw (its inviter, or manage access) |
| `GET /v1/me/invitations` | the caller's pending invitations |
| `GET /v1/invitations/by-token/:token` | one, before accepting |
| `POST /v1/invitations/by-token/:token/accept` / `decline` | |

## Moving an organisation to grants

`functions/src/identity/migrate.ts`. Migration 0006 runs it for every organisation on update; by hand (an organisation it
couldn't move, or the dev seed's after seeding), dry run first:

    docker run --rm --network host -v "$PWD/functions:/f:ro" -w /f \
      -e DATABASE_URL=postgres://deepdive:local-dev-password@localhost:5434/deepdive node:22-bookworm-slim \
      node lib/identity/migrate-main.js --org <orgId> [--apply]

| Today | After |
|---|---|
| owner, admin | member; Organisation Admin and Inspector |
| engineer | member; Inspector (standards reviewers also Standards Admin) |
| viewer | member; Viewer |
| each client record | an enterprise organisation, managed by the vendor, owner of the client's sites, assets, campaigns, inspections; an engagement of all the vendor's staff (ceiling: view, contribute, review, approve, manage access) |
| the vendor's own records | owned by the vendor (written out, so every record on grants names its owner) |
| client users | members of their client's enterprise; Viewer |
| an asset's listed users | Technician on the asset |
| inspection team roles | grants on the inspection: owner Inspection Lead, editor and project manager Inspection Editor, approver Inspection Approver, reviewer Inspector, viewer Viewer, member Technician (the three carried-over roles are added to each organisation's roles) |
| anyone else on an asset or team | a guest membership of the owner |

Intended differences (checked by `dev/smoke/identity_move_smoke.sh`, which compares what everyone may do before and
after): approving comes with a team role that approves, not with being an administrator; a viewer on a team only
views; a grant on an asset now covers its inspections. Today's fields stay for the screens that still show them;
pending invitations wait for B2.

## API

| | |
|---|---|
| `GET /v1/me/permissions?org=|site=|asset=|inspection=` | what the caller may do there (and `administerOnly` areas) |
| `GET /v1/orgs/:orgId/roles` | its roles (members) |
| `POST /v1/orgs/:orgId/roles/pack { pack }` | adds a pack's missing roles (administer: roles) |
| `GET /v1/orgs/:orgId/grants` | its grants, current and ended (manage-access) |
| `POST /v1/orgs/:orgId/grants { uid, roleId, scope, start?, end? }` | grant a role (members only) |
| `DELETE /v1/grants/:id` | end it now |

## Checks

- `node lib/identity/selftest.js` (in `functions`, after a build): the engine on made-up records in memory.
- `dev/smoke/identity_api_smoke.py`: roles and grants through the API on Postgres, signed in through Keycloak.
- `dev/smoke/invitations_api_smoke.py`: invitations end to end through the API, Keycloak and Mailpit.
- `dev/smoke/engagements_api_smoke.py`: engagements, named staff, approval, ceiling, ending.
- `dev/smoke/history_api_smoke.py`: what vendors see of history by each setting; history views recorded.
- `dev/smoke/blind_api_smoke.py`: the blind first pass, findings made blind, revealing.
- `dev/smoke/engagements_ui_smoke.py`: both sides of an engagement in the browser, the blind first pass banner.
- `dev/smoke/seal_api_smoke.py`, `seal_ui_smoke.py`: sealing, change requests, amendments, revisions.
- `dev/smoke/client_view_smoke.py`: what a client sees by each setting, live and in the export, the setting on Admin › Organisation.
- `dev/smoke/sso_smoke.py`: company sign-in end to end (domains, provider, a newcomer through the made-up Acme sign-in joins with no role; her company sign-in counts as MFA; with provisioning on, Bob joins only once provisioned).
- `dev/smoke/signout_ui_smoke.py`: signing out ends Keycloak's session.
- `dev/smoke/scim_api_smoke.py`: the token, users (existing account, newcomer, filter, deactivating, coming back, deleting), groups as roles.
- `dev/smoke/handover_api_smoke.py`, `handover_ui_smoke.py`: the pack, successors checked, accepting and declining, the held exit, leaving (scopes, open inspection, T3 signature, deputy slot, sessions), an unplanned exit; the card and the Home page.
- `dev/smoke/security_api_smoke.py`, `security_ui_smoke.py`: MFA policies and refusals, idle and longest sign-in, resetting a second step; setting up an authenticator app when asked, idle sign-out and why.
- `dev/smoke/qualifications_api_smoke.py`, `qualifications_ui_smoke.py`: qualification types, adding and verifying, the switch, T2/T3 signing, author separation, the two-signer seal, sealing when signed after freezing; the card and the report's signing panel.
- `dev/smoke/accountability_api_smoke.py`, `accountability_ui_smoke.py`: Accountable Owners: one per scope, who may be one, deputies, vacancies, history; the card on the Organisation page.
- `dev/smoke/claim_api_smoke.py`, `claim_ui_smoke.py`: a managed client's administrator invited, taking it over.
- `dev/smoke/readiness_api_smoke.py`: the readiness check as grants change.
- `dev/smoke/roles_api_smoke.py`: packs, own roles, versions and the rules on changing them.
- `dev/smoke/org_setup_ui_smoke.py`: the roles-and-people section in the browser.
- `dev/smoke/setup_operator_smoke.py`: the first run in the browser, then operators through the API.
- `dev/smoke/invitations_ui_smoke.py`: a newcomer from Keycloak's email to their home page, in the browser.
- `dev/smoke/identity_move_smoke.sh`: the move on made-up data, before and after, then lists, teams, members and new
  records on grants.

## Still to come (platform plan, identity)

B3 the asset tree from a spreadsheet (sites, assets; FLOCs with the plant's tag tree); SAML company sign-in (OpenID Connect only so far).
