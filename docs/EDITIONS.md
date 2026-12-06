# Editions and licences

deepdive comes in three editions. **Community** is free and does the whole inspection job; **Professional** adds AI
that learns an organisation's own defects, repair tracking, company sign-in and connections; **Enterprise** adds
control, compliance and plant integration. Prices: ask Oceans.ai.

## What each edition has

Each edition has everything the one before it has. This table is the source for the edition checks being built
(one registry: a feature is gated and teased from the same entry).

| Area | Community (free) | Professional adds | Enterprise adds |
|---|---|---|---|
| Core work | Assets, sites, clients, tags and CMLs, inspections, uploads, data sets, Review, findings, comments, history | | |
| Industry content | All industry packs, profiles, classes, the library, standards values from the customer's own licensed copies | Standards assistant | |
| Methods | Thermal and PV scans, thickness / UT, 3D models and viewer, photogrammetry on their own hardware, equipment register | | |
| AI | Built-in first look, calibrated from your reviews; the checker for one kind of data (learns on the processor); training readiness; AI maturity levels; their own AI engines and language model | Training your own detector (GPU), checkers for every kind of data, test sets and learning by itself, progression alerts | |
| Reports | HTML reports, templates, Word import, daily reports, sign, seal and verify | Change requests and amendments; brand kits and co-branded reports | White label |
| Decisions and repairs | Assess: condition, timeline, compare | Recommendations, approvals, maintenance, what was done, outcome learning | |
| People, access and sign-in | Roles by organisation, site, asset or inspection (people see only what they work on); guests below the organisation; client sign-in; multi-factor, sessions, service accounts | Company sign-in (SSO) | SCIM, engagements (several vendors within the owner's scope and limits, access ending with the engagement on its last day or when ended; staff approval, history limits, blind first pass), qualifications enforcement, handovers |
| Weather | Daily | Hourly, licensed providers, after-event alerts, forecasts, exposure ranking | Weather and wear |
| Sensors and plant data | Up to 5 sensors | 500 sensors, many at once, MQTT, operating states and alarm logs | Edge gateways, no sensor limit |
| API and integration | Public API and SDKs at base limits, work-request webhooks | The full event feed, higher limits | Audit log, allowed networks, data export, the "what changed" API, the highest limits |
| Installation | One organisation, with any number of clients | Extra organisations when the licence includes them (a quoted add-on) | Several organisations, as the licence gives |
| Support | Community; buy support from Oceans.ai on the Operator page | Business hours; request more on the Operator page | SLA, named contact (no request form) |

Free in every edition: **training readiness** (Admin › AI › Your models; functions/src/api/ai-training.ts readinessOf): per family, the reviewed data against training's own minimums and a good pilot's; counts only.

**What runs where.** Every edition runs on the customer's own machines. Community's AI improves from the
organisation's own reviews (calibration, the checker and the AI maturity levels) and needs no GPU; Professional adds
a detector of the organisation's own defects, trained on a GPU, and test sets to measure it. Organisations that opt in
to shared training are first in line, free or at a discount, for the trained models Oceans.ai builds with shared data.
Each edition's minimum infrastructure is in docs/INSTALL.md.

Sold beside the editions: Oceans.ai cloud hosting, the training pilot (a person in the loop: readiness, training, a
measured result before the model proposes anything), licensed standards values, set-up and migration, custom legal
text, expert-reviewed profiles. There is no self-serve trial: an evaluation is a time-limited licence Oceans.ai issues
after a conversation.

**Not charged in any edition:** a person's own security (multi-factor, sessions), and the integrity of the record
(sign, seal, verify).

## The licence (functions/src/licence.ts)

An installation without a valid licence runs Community. A licence is one line of text, signed by Oceans.ai:

    deepdive-licence-1.<payload, base64url JSON>.<Ed25519 signature, base64url>

The payload: `id`, `kid` (the signing key), `edition` (professional | enterprise), `kind` (subscription | evaluation),
`customer` (`name`, `email`?), `issued`, `expires` (dates), and optionally `installation` (the one installation it
is for) and `limits` (`organisations`).

- **Checked with Oceans.ai's public key**, built into deepdive (`KEYS` in licence.ts, by key id). The private key is
  Oceans.ai's alone, never in this repository: keep it in a vault or password manager, with a backup. A new key is
  added to `KEYS` in a release before licences signed with it are sent out; an old one stays as long as its licences
  run.
- **Expired:** honoured for 14 more days (the Operator page warns, with the days left), then Community. No data is
  deleted, ever: features of the higher edition stop, what they made stays.
- **For one installation:** when the licence names one, it holds only there. Operator › Installation shows the
  installation's id (`inst-…`), to give when asking for a licence.
- **Operators** add, replace or remove the licence on Operator › Installation › Licence, or paste it in the first
  run's "This installation" step. `GET/PUT/DELETE /v1/operator/licence`.

### Issuing one (Oceans.ai)

    node dev/licensing/issue-licence.js --key <private key .pem> --kid oceans-2026-12 \
      --edition professional --kind subscription --customer "Northwind Inspection Ltd" \
      --expires 2027-12-31 [--installation inst-…] [--organisations 5]

It prints the licence; send it to the customer's operator. An evaluation: `--kind evaluation` and an expiry a few
weeks out.

### Development

The dev stack sets `DEEPDIVE_DEV_EDITIONS=1` (dev/docker-compose.yml; the installer never does). There, the old
edition switch still works (`PUT /v1/operator/edition`, the select on the licence card), the licence is read afresh
on every call, and licences signed with the development key are accepted: `devLicence()` in licence.ts makes them,
from a fixed phrase, for the checks. On an installation the switch is refused and a development licence is not a
licence. An official image never allows either, whatever its environment says: its build writes `lib/build.json`
(`deploy/platform/Dockerfile`, when the commercial module is built in) and `licence.ts` `officialBuild()` then refuses
the switch and development licences (otherwise two environment settings would unlock every paid feature). The dev stack runs Enterprise as its baseline (it holds many organisations); checks that need a lower edition
switch to it and put Enterprise back. Checked by `dev/smoke/licence_smoke.py` (dev stack) and `dev/smoke/install_smoke.py` (an installation: a
licence issued with the real key, given as `LICENCE`).

## How a feature is gated

- **One registry** of what each feature needs, and the teaser. `functions/src/features.ts` lists every paid
  feature: the edition it needs, its label, its teaser and its help article. The API's checks call
  `requireFeature(store, key)` (403, code `edition`, with `feature` and `needs`) or `featureAllowed(store, key)` for
  silent ones (jobs, read views); the app reads `GET /v1/features?org=` and `<dd-upsell feature="…">`
  (frontend shared/upsell.component.ts) shows the teaser where the feature sits: the edition, what it does, "Ask <support
  contact> about upgrading" (the organisation's support contact, else the installation's, as a mailto or web link:
  people ask whoever runs their deepdive, never Oceans.ai; operators, who hold the licence, read "Contact Oceans.ai
  to upgrade", linking to the licence card) and a help link.
  Dismissed per person and feature, after which a plain one-line status stays; never shown to a client of the
  organisation.
  Edition-dependent limits (sensor counts, API limits, the export interval) still read the edition directly.
  Checked by `dev/smoke/editions_smoke.py`.
- **Each feature in its edition**, as in the table, with its help. The rule for a lower edition: creating or changing is refused, and what
  was made before stays readable; nothing is deleted. Some of it keeps working, where stopping would hurt people or
  security: company sign-in and SCIM (people still sign in, leavers are still removed), engagements (can be ended),
  brand kits (still used in reports), an amendment or a handover already under way (can finish). Own trained
  models, checkers and calibration are kept but not used; progression alerts raised before are left as they are.
  Qualification enforcement is read through `qualificationEnforced()` (api/qualifications.ts), so the organisation's
  switch (on by default for new organisations) applies only on Enterprise. A screen never shows a control the
  edition can't use: the control is hidden and the teaser shown; a value kept from a higher edition is shown as plain
  text. Organisations: `requireRoomForOrganisation()` in features.ts: Community one; Professional one, or the licence's
  `limits.organisations` (an add-on sold after a conversation); Enterprise the licence's number (none: no limit). The
  made-up samples and the client organisations a provider manages (each client on grants has one behind it) don't
  count; a client taking over its organisation (api/claim.ts) needs room, as it becomes one that counts. Operator ›
  Organisations lists the counted ones and the samples; a provider's clients are a count on its row.

## The commercial module

The paid editions' server code is a separate, proprietary module, not part of this repository: development checkouts
have it at `functions/src/commercial` (ignored here). Its `index.ts` exports `extensions`; this code picks them up
through `functions/src/extensions.ts`: routes (mounted in `api/app.ts`), scheduled jobs (`jobs/worker.ts`), background
work handlers (`work/runs.ts`), and the feature keys it holds.

- **Official images** from Oceans.ai are built with the module. They switch each paid feature on only where the
  licence allows: `features.ts` checks every call, as for any feature, and the module checks the licence itself.
- **A build of this public source** has no module: it runs Community. A feature marked `inModule` in `features.ts`
  is refused even with a licence (403, code `edition`, `notInBuild`); its routes answer through a stand-in
  (`STAND_INS` in `extensions.ts`), so the app shows its teaser ("the official images from Oceans.ai include it");
  Operator › Installation's licence card says the build lacks the paid features.
- **The boundary:** the module may import this code's modules (store, access, features…); this code never imports
  the module's files, only the loader. `dev/smoke/commercial_check.sh` builds and checks without the module, then
  with it.
- **Downloads:** Community's images are public. The official platform image is private, behind the gatekeeper
  (`registry/`, a Cloudflare Worker): Docker signs in with the installation id and its licence, the Worker checks
  the signature, expiry (with grace), installation and block list, and records the download by day (licence, installation, image, version; no network address stored). An evaluation is a licence Oceans.ai issues on
  request. `./deepdive upgrade` (or `--from` an offline file) moves an installation to the official images.
- **Licences:** the module only uses third-party packages under permissive licences;
  `dev/smoke/commercial_licences.js` fails on copyleft or an unclear licence. Third-party AGPL tools (OpenDroneMap,
  Obj2Tiles) stay separate services.
