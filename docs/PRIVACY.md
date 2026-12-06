# Personal data in deepdive

For the people who run a deepdive installation (its operators) and their data protection advisers. Whoever runs an
installation is the **controller** of the personal data it holds about its users. Where an organisation on it decides
why its inspection data is kept, the operator processes that data on the organisation's behalf (a **processor**),
under their agreement. This page lists what deepdive holds, why, for how long, and the tools for people's rights. It
is not legal advice: have your own advisers review it, and the texts below, before you rely on them.

Built in the security review of 2026-11-30 (fix plan, phase 4): `functions/src/api/legal.ts`, `api/erasure.ts`,
`retention.ts`, `maps-settings.ts`, `api/photos.ts`, `audit.ts`. Checked by `dev/smoke/gdpr_smoke.py`.

## Terms of use and the privacy notice

**Operator › Terms and privacy** holds who the controller is (name, privacy contact, address, DPO, supervisory
authority, service providers, transfers) and the installation's **terms of use** and **privacy notice**: the
operator's own, written or pasted there. deepdive offers no templates and no terms of its own for an installation's
users (the user's decision, 2026-12-02); until the operator publishes theirs, the Operator page shows a red warning
(people use it without accepting terms, at the operator's risk) and the installation check is amber.

- **Publishing a new version** asks everyone to accept it at their next visit.
- **Accepting is enforced by the API** (legal review, 2026-12-02): a person who hasn't accepted the versions published
  is refused everything but the legal pages, accepting (`POST /v1/legal/accept`) and their own `/v1/me` (451,
  `terms-required`); live updates the same, but for their own sets. The record is the server's: the versions, when and
  from which address (`users/<uid>.termsAcceptance`), and the audit log's (`legal.accept`); people can't set it
  themselves. Accepted once, in the app (the sign-in service's own terms step is no longer added to new accounts).
- **The operator accepts Oceans.ai's Community terms** at setup (`oceans-community-terms.md`; installations set up
  before them: on the Operator page), and reads Oceans.ai's privacy notice for deepdive (`oceans-privacy-notice.md`).
  The Community terms cover Oceans.ai's services and the operator's responsibilities only: the AGPL alone governs the
  software.
- **Anyone can read them** at `/terms` and `/privacy` without signing in; the sign-in page links both.
- **The installation check** stays amber until the controller is named and both texts are published.
- **AI models are trained on an organisation's data only for that organisation**, unless it chooses to share (shared
  training, under its own terms).
- **No installation is run by Oceans.ai** (the hosted mode and its old terms were removed, 2026-12-02).

## Oceans.ai's own terms

What Oceans.ai provides directly comes with its own terms (`profiles/legal/oceans-*-terms.md`, each with its version
on its first line), readable at `/oceans-terms/<which>` and accepted before use; each acceptance is recorded:

| Terms | Accepted | Recorded |
|---|---|---|
| `licence` (with the access terms for the official images) | adding a licence (Operator page, setup wizard); `./deepdive upgrade` asks when not accepted there (`--accept-terms`); a trial licence (issued by hand, on request) is a licence and is accepted the same way | `installation/oceans-terms`; the audit log |
| `shared-training` | switching shared training on (Admin › AI) | the organisation's consent history (`termsVersion`) |
| `community` (operators) | the setup wizard; Operator page for earlier installations or a new version | `installation/oceans-terms`; the audit log |
| `privacy` (Oceans.ai's privacy notice) | read, linked from setup | |

A new version of one of them (its first line) is asked for at the next of those actions. Drafts for review, and the
privacy notice section and hosted terms Oceans.ai publishes itself: the "deepdive: Oceans.ai terms and privacy drafts"
document.

## Records of processing (a starting point)

| Activity | Data | People | Purpose | Basis | Kept |
|---|---|---|---|---|---|
| Accounts | name, email, phone (optional), photo (optional), organisations, roles | users | providing the service | contract | while the account exists; then erased |
| Sign-in and sessions | sign-in time, session's last use; Keycloak: credentials, second steps | users | security | legitimate interests | sessions: 12 h idle / 7 days at most |
| Work records | findings, comments, measurements, reports, signatures, daily reports, each with who and when | users | the inspection record | contract; for sealed reports, legal obligation | with the inspection; sealed reports as the law requires |
| History of changes | who changed what, when | users | a trustworthy record | legitimate interests | with the inspection |
| Security audit log | who, what, when, address, browser | users, callers | security, accountability | legitimate interests | kept as the security record (`AUDIT_KEEP_DAYS`); addresses and browsers cleared after `AUDIT_ADDRESS_DAYS` (90) |
| Emails | recipients, content | users, invitees | notifying people | contract | content and recipients cleared after `MAIL_KEEP_DAYS` (30) |
| Photos and files | images (may show people; EXIF: time, place, camera) | people in photos | the inspection record | the organisation's (its legitimate interests or contract) | with the inspection |
| Daily reports | crew names, roles; safety incidents (text) | crews | site reporting | the organisation's | with the inspection |
| Problem reports | name, email, what went wrong, browser, last errors | users | support | legitimate interests | removed `PROBLEM_KEEP_DAYS` (365) after being marked done; operators can remove one at once |
| Backups | everything above | all | recovery | legitimate interests | `BACKUP_KEEP_DAYS` (30) in the default folder |

## Who receives personal data (sub-processors)

Fill in your own. By default, a self-hosted installation sends nothing outside its own servers, except:

- **Your email provider** (Operator › Email): every email deepdive sends.
- **Maps** (Operator › Installation › Maps): with **OpenStreetMap** chosen, people's browsers fetch map pictures from
  tile.openstreetmap.org and send address searches to nominatim.openstreetmap.org. Choose **Our own** (your tile
  server and Nominatim) or **Off** to keep this inside. The privacy notice says which.
- **What an organisation connects itself**: its own AI engines or language model, weather providers, webhooks,
  scheduled exports, MQTT brokers. Each is opt-in, set by its administrators, and sent only what the connection needs.
- **The weather data source** (Operator › Environmental data), when switched on: only grid cells (places), no people.
- **Oceans.ai, only when an operator sends something:** "Keep me informed" at setup (the installation id and an
  email), and a support request from Operator › Installation (what they write, their name, email and optional phone
  and organisation, with the installation id, version, edition and licence id; never organisations' data). The
  operator sees exactly what is sent first (functions/src/api/support-requests.ts). With a licence, downloads of the
  official images pass through Oceans.ai's download service, which records the licence, the installation, the image
  and version by day (12 months; the network address only as a daily one-way code, never stored: registry/README.md).
  How Oceans.ai handles these: its privacy notice for deepdive (`profiles/legal/oceans-privacy-notice.md`).

## People's rights

| Right | How |
|---|---|
| **Access, portability** (Art. 15, 20) | **Your profile › Download my data** gives a person a file of everything the installation holds about them. **Operator › Personal data › Download what we hold** does the same for a subject access request. Both are in the audit log (`privacy.export`). |
| **Rectification** (Art. 16) | People correct their own profile. Operators and organisation administrators correct the rest; the history keeps who changed what. |
| **Erasure** (Art. 17) | **Operator › Personal data › Erase…**, confirmed with the person's email: see below. |
| **Restriction, objection** | Organisation administrators can end someone's roles at once; operators can erase them. |

### What erasure does

1. **Their account goes:** the Keycloak account (credentials, sessions, links to company sign-in), the profile and its
   photo, sessions, notifications, memberships and roles, qualifications and their certificates, invitations to their
   email, problem reports, provisioning records.
2. **Their work kept for others** (comments, history, findings, recommendations, data sets, organisations' member
   lists, unsealed reports): their name and email beside their id become **"Former user #n"**, and their full name in
   texts (history lines, notification titles, email subjects) too. The audit log's entries name them "Former user #n"
   and lose their addresses and browsers. The audit chain stays intact: it holds a digest of those details, not the
   details.
3. **Kept as they are, under the legal obligation to keep signed records:** a sealed inspection's report, its seal and
   its sealed history. Their signature keeps their name, and the issued PDF is unchanged (its hash is attested in the
   seal).
4. **The erasure register** (Operator › Personal data › The erasure register): their number, when, which operator, and
   which sealed reports they signed. It holds no name or email. Only operators read it, and every reading is in the
   audit log (`privacy.erasure-register`). Anyone who must trace a sealed report's signer reads the name on the report
   itself.

**Not reached by erasure:** copies already outside the installation (emails delivered, webhooks sent, exports,
downloaded PDFs) and backups made before the erasure, which expire on their own schedule. Audit log entries written
before 0.9.0's chain change (no `pii_digest`) keep their name; erasure leaves them as they are.

## Photos of people

- **Kept:** a photo's EXIF (time, place, camera). The platform needs it to place and judge images.
- **Organisation setting** (Admin › Organisation › Photos that show people): uploaders confirm that their photos show
  no one, or that they will mark those that do. The API refuses an upload without it.
- **"Shows people"** (Review › Details): the photo is held back from clients (Review, live views) and from reports until
  it is blurred.
- **Blur people…** (Review): an editor draws boxes; the jobs worker blurs them in every copy of the file (EXIF kept),
  and the hold lifts. Not on a sealed inspection, whose photos can only be held back.
- **Later:** automatic flagging and face blurring with a bundled open model (YuNet, MIT); number plates when a model
  that may be bundled exists; optionally refusing flagged photos.

## Daily reports' safety fields

The Safety tab asks people not to name anyone hurt or describe their health: the report goes to the client and the
team. Notification emails carry no safety text; the report's PDF does, as the team chose to send it.

## Retention settings

| Setting | Default | What |
|---|---|---|
| `MAIL_KEEP_DAYS` | 30 | an email's content and recipients cleared |
| `PURGE_AFTER_DAYS` | 30 | a deleted inspection or asset removed for good, with its records and files (never a sealed one) |
| `PROBLEM_KEEP_DAYS` | 365 | a problem report marked done removed |
| `AUDIT_ADDRESS_DAYS` | 90 | the audit log's addresses and browsers cleared |
| `AUDIT_KEEP_DAYS` | 0 (keep) | the audit log pruned, with an anchor entry (`docs/AUDIT-LOG.md`) |
| `BACKUP_KEEP_DAYS` | 30 | backups in the default folder removed |

The jobs worker runs them nightly (`retention`, 03:20 UTC). `POST /v1/operator/retention/run` runs them at once
(`{ only: [ids] }` limits the purge to those deleted inspections or assets). The privacy notice states the same values.

## Backups

`./deepdive backup` writes one archive encrypted with AES-256, with an HMAC, using the backups' own key
(`deploy/backup.key`). The key is made at the first backup and is never inside a backup. **Keep a copy of the key away
from the machine**: without it no backup can be restored. `./deepdive restore <folder> [key file]` checks the HMAC
first. Old backups in the default folder go after `BACKUP_KEEP_DAYS`.

## A data processing agreement (outline)

Between the operator (processor) and an organisation (controller) for its inspection data:

- the subject, duration, nature and purpose of processing, and the types of data and people (the table above);
- processing only on the organisation's documented instructions;
- confidentiality of the people with access (operators and their staff);
- security measures: this page, `docs/INSTALL.md` (security notes), `docs/AUDIT-LOG.md`, `docs/EDGE-SECURITY.md`;
- sub-processors (the list above), and notice before adding one;
- assistance with people's rights (the tools above) and with breaches (below);
- deletion or return at the end: the organisation exports its data (Enterprise data export, findings export, reports)
  and the operator deletes the organisation;
- audits: the audit log, and the installation check's **Sealed records** and **Audit log** lines.

## When something goes wrong (a breach)

1. **Contain:** revoke the affected accounts, service accounts or gateways (each takes effect at once); rotate secrets
   in `deploy/.env` and restart; if a backup or `backup.key` leaked, make a new key and new backups.
2. **Find out:** the audit log (who, what, when, from where; refusals too), the installation check (**Sealed
   records**, **Audit log** for tampering), Keycloak's events, the web server's logs.
3. **Assess** what personal data and which people, and the risk to them.
4. **Notify:** the supervisory authority within 72 hours where the risk requires it (Art. 33), the organisations whose
   data it was (as their processor, without undue delay), and the people affected where the risk is high (Art. 34).
5. **Record** the breach, its effects and what was done, whether or not it was notified.
