# Releases and support

How deepdive is released, which versions get fixes, how bugs are handled, and what every change must respect. It
applies to every change: before starting work, decide whether it is a fix or a feature (below), because that decides
where it may go.

## Versions

One version for every edition (Community, Professional, Enterprise): `MAJOR.MINOR.PATCH` (`VERSION`, `CHANGELOG.md`).

- **PATCH** (1.0.1): fixes only. Safe to take at once.
- **MINOR** (1.1.0): new features, in any edition.
- **MAJOR** (2.0.0): something an installation must prepare for (data moved, a setting renamed, something removed).

## Which versions get fixes

**Now (from 1.0): the newest release only, in every edition.** Fixes and security fixes go into the next patch of the
newest version; installations update to it. Any installation can update from any older version straight to the
newest: `./deepdive update` runs every data conversion in between, in order.

**Later (the tightened policy):** once 1.x is stable and paying customers depend on it (decide when the first
Professional or Enterprise customers arrive, or when planning the releases after 1.0):

- any 1.x updates straight to the newest; across majors through the last minor of the old one (2.0 only from the
  last 1.x), enforced by `./deepdive update`;
- Community: fixes on the newest minor only;
- Professional and Enterprise: fixes on the newest minor, and on the minor before it for 12 months.

Until then, no promise of fixes on older versions is made, in any contract or page.

## The stabilisation period after 1.0

A first release will have bugs that testing missed. Fixing them fast only works if updating is safe and boring, so
after 1.0.0:

1. **Feature freeze** for 6–8 weeks, or until two patch cycles in a row bring no critical bug, whichever is later.
   Only 1.0.x patches are released. New features are built on a separate branch and wait for 1.1.0.
2. **Patches are fixes only** (the rules below), so nobody has a reason not to take them.
3. **Every bug fixed gets a check** (a smoke check or a service test) that fails without the fix, so it can't come
   back.

The same applies, shorter (2–3 weeks), after every later minor release.

## What a patch may contain

| Allowed in a patch | Not in a patch (wait for the next minor or major) |
|---|---|
| Fixing what doesn't work as documented | New features, new screens, new settings |
| Security fixes | Changes to screens beyond what the fix needs |
| Help article corrections | Renamed or removed settings, routes or API fields |
| Performance fixes that change no behaviour | A new required setting or service |
| A data conversion that repairs data the bug damaged: additive, safe to run twice, and one the previous version still starts on (docs/DATA-CHANGES.md) | A data conversion that changes the data model, or that rollback can't undo |
| Third-party updates for a security problem | Third-party updates for their own sake |

When a fix can't be made within these rules, it goes into a minor release, and the known-issues list says so with a
way around it in the meantime.

## How bugs are handled

| Severity | What it is | Released |
|---|---|---|
| **S1 critical** | Data lost or damaged; a security hole; nobody can sign in; a sealed report or a signature wrong or forgeable; install, update or rollback failing | A hotfix patch within 2 working days; installations told directly where known |
| **S2 major** | A feature broken with no way around it | The next patch (at most 2 weeks) |
| **S3 minor** | A way around it exists; wording; looks | A patch when convenient, or the next minor |

Where reports come in:

- **Community:** GitHub issues (CONTRIBUTING.md, the "Bug report" form).
- **Professional and Enterprise:** the organisation's support contact, through Help › Report a problem; Oceans.ai as
  the installation's support.
- **Security problems:** privately, as SECURITY.md says; never in a public issue.

deepdive sends nothing home (no telemetry), so these reports are the only signal: answer them, and ask for the
version (Help › About) and `./deepdive doctor`'s output.

Each release lists its **known issues** (in CHANGELOG.md, under the release): what is wrong, who it affects, the way
around it, and when the fix is expected.

## Updating safely (the customer's side)

`./deepdive update` checks the download against the release's checksums, says what it will convert in the data,
checks the disk, takes a backup, keeps the current version's files, then updates and restarts. `./deepdive rollback`
puts back the version before the last update and the data as the backup had it (anything saved since is lost; it
asks first). This must stay true for every release: a release whose update or rollback fails is an S1.

Every release's notes say: what it fixes or adds, per edition; whether it converts data and roughly how long that
takes; and whether going back loses anything.

## The release gate

Before any release (patch, minor or major), in order:

1. **Smoke suite:** `dev/smoke/run.sh` on the dev stack. Every smoke passes, or each failure is understood, written
   down and not caused by this release.
2. **Service tests:** each changed service's own tests (e.g. `services/thermal/tests/`).
3. **New checks:** each bug fixed has its check, and it passes.
4. **Updates:** `registry/test/update_rollback_check.sh`, and `registry/test/version_upgrade.sh` from the previous
   release to this one (install, data, update, rollback, update again, data compared).
5. **Data conversions:** new ones locked (`node dev/release/lock-migrations.js`) and checked
   (`dev/smoke/migrations_check.js`); a patch only has conversions the table above allows.
6. **Commercial module:** `dev/smoke/commercial_check.sh` (without the module, then with it).
7. **Help and docs:** every change people see is in `help/articles` and its index in the same release.
8. **Third-party notices:** `dev/licences/regenerate.sh`, with no unknown licence left.
9. **CHANGELOG.md:** the release's entry, per edition, with its known issues; `VERSION` set.
10. **Secrets:** gitleaks on the release commit (git mode, exit code checked) before pushing.
11. **Tag and publish:** tag `vX.Y.Z`; the release workflow (`.github/workflows/release.yml`) builds and publishes
    the images and the bundle; then check that `./deepdive update` from the previous release finds and installs it.

## Professional and Enterprise in the early period

The first paying customers are early adopters, and their terms say so: early-access terms, hands-on help with
updates, and response times set for a first release (S1 within 2 working days). The previous-minor support of the
tightened policy is not offered yet. A customer who can't take updates quickly (a regulated site, an approval
process) is handled in their own contract, not by changing this policy for everyone.
