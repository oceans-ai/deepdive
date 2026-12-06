# deepdive downloads: the gatekeeper, the registries and releases

How customers get deepdive (Phase A item 3 of the protection plan, decided 2026-12-02; docs/EDITIONS.md).

| Who | What they do | What they need |
|---|---|---|
| Anyone (Community) | `curl -fsSL https://get.oceansai.tech \| bash` | nothing: Community's images are public |
| A trial (on request) | asks Oceans.ai; pastes the trial licence on Operator › Installation, then `./deepdive upgrade` | the trial licence Oceans.ai sends |
| A customer | pastes the licence on Operator › Installation, then `./deepdive upgrade` | the licence Oceans.ai sends |
| No internet | `./deepdive upgrade --from deepdive-official-X.tar.gz` | the licence, and the file Oceans.ai sends |

The licence is the download credential: nothing else to issue, keep or rotate per customer. It works while the licence
is valid (14 days' grace after expiry), only for the installation it names, and stops at once when blocked.

## How it works

- **Community images** (the open source, no commercial module): `ghcr.io/oceans-ai/deepdive/<part>:<version>`, public.
- **The official platform image** (with the commercial module, minified): `ghcr.io/oceans-ai/deepdive-official/platform:<version>`,
  private. Customers never reach GitHub for it: they pull `registry.oceansai.tech/deepdive/platform:<version>`.
- **The gatekeeper** (`src/index.js`, a Cloudflare Worker on `get.oceansai.tech` and `registry.oceansai.tech`):
  - `/token`: Docker's sign-in (installation id : licence). It checks the licence's signature (Oceans.ai's public
    keys), the expiry and grace, the installation and the block list; then
    gives Docker a one-hour token for the official images only, pull only.
  - `/v2/…`: each pull, passed to the private registry with Oceans.ai's own credential (UPSTREAM_USER/TOKEN).
  - `/register`: "Keep me informed" from the setup wizard (opt-in: the installation id and an email).
  - `/support`: a support request from an Operator page (Community buys support, Professional asks for more),
    emailed to `SUPPORT_TO` (support@oceansai.tech) through Cloudflare Email Routing (`send_email` binding
    `SUPPORT_MAIL`), Reply-To the operator; kept 180 days; 5 a day per installation, 20 per address.
  - `/`, `/bundle/<version|latest>` and `/sums/<version|latest>`: the installer, the install bundle and the release's
    `SHA256SUMS` (the bundle's and `get.sh`'s checksums), redirected to the GitHub release's files. When this service
    doesn't answer, `get.sh` and `./deepdive update` download the same files straight from the GitHub release
    (`DEEPDIVE_GITHUB_RELEASES`, set by the release workflow to this repository), so Community never depends on it.

## Setting it up (once)

1. **Cloudflare:** a zone for `oceansai.tech` (its DNS moved to Cloudflare, free plan; mail records are kept); `npm i -g wrangler`, `wrangler login`.
2. **KV:** `wrangler kv namespace create DEEPDIVE`; put its id in `wrangler.toml`.
3. **Secrets** (`wrangler secret put NAME`):
   - `UPSTREAM_USER`: a GitHub account (a machine user) that can read the private package; `UPSTREAM_TOKEN`: its token
     with `read:packages` only.
   - `TOKEN_SECRET`: 32 random bytes (`openssl rand -base64 32`).
4. **Email Routing** (support requests): on `deepdive-oceansai.tech`, a domain of its own (never on `oceansai.tech`,
   whose mail is Microsoft 365's: Email Routing there takes over its MX, and it can't be turned on for a subdomain
   alone). `support@oceansai.tech` added and verified as a destination address; `SUPPORT_FROM` is an address on that
   domain (`deepdive-support@deepdive-oceansai.tech`).
5. `wrangler deploy` (the custom domains in `wrangler.toml` are made with it).
6. **GitHub:** the release workflow's secret `MODULE_DEPLOY_KEY` (a read-only deploy key of `deepdive-commercial`);
   after the first release, make the `deepdive/*` packages **public** and keep `deepdive-official/*` **private**
   (Packages › each package › settings). Set `GITHUB_REPO` in `wrangler.toml` to the public repository's name.

Keys live outside every repository (`~/bakeoff-data/licensing/`): `oceans-licence-signing-key.pem` (the main key, offline).
The Worker holds no signing key: there are no self-serve trials (decided 2026-12-02).

## Day to day

- **A customer's licence:** sign it with the main key (offline), naming the customer's installation id (Operator ›
  Installation shows it), and send it. Nothing else to set up for downloads.
- **Revoke** (misuse, a leaked licence): `wrangler kv key put --binding DEEPDIVE "blocked:<licence id>" 1`. Downloads
  stop at once (sign-in and each pull check it); the running installation follows its licence (the module checks it).
- **A trial** (on request, Oceans.ai decides): an evaluation licence signed with the main key, `--kind evaluation`,
  naming the installation and expiring in 30 days (`dev/licensing/issue-licence.js`). It downloads like any licence.
- **Support requests:** they arrive at support@oceansai.tech; reply to answer the operator. Also in KV: `wrangler kv key list --binding DEEPDIVE --prefix support:`.
- **Downloads of the official images** (Oceans.ai's privacy notice, version 2): `download:<day>:<licence id>:<installation>:<image>:<version>` → `{times, places}`, kept 12 months. `places` are one-way codes of the network addresses under a salt made for that day and dropped two days later: they count different places within a day and can't be traced back or matched across days. No address is stored. A licence downloading from many installations or places is the sign of a shared licence. List them: `wrangler kv key list --binding DEEPDIVE --prefix download:`.
- **Who asked to be kept informed:** `wrangler kv key list --binding DEEPDIVE --prefix register:`.
- **A release:** lock new migrations (`node dev/release/lock-migrations.js`), run the upgrade test from the previous release (`FROM=vA.B.C registry/test/version_upgrade.sh`), set `VERSION`, tag `vX.Y.Z`, push the tag. `.github/workflows/release.yml` builds and publishes the
  Community images, the official platform image (checks the module is in, minified, marked official), the install
  bundle, `get.sh` and their `SHA256SUMS` (the GitHub release), and keeps the official offline file with its `.sha256`
  as a private workflow file for 90 days (send both to sites without internet by a time-limited link; never attach them
  to the public release).

## Checks

- `registry/test/e2e.sh`: the gatekeeper with real Docker in front of a private registry: licences refused (made up,
  another installation's, expired past grace, an unknown key, revoked) and accepted (in grace, own, a hand-issued
  trial); pull only, official images only; no self-serve trial endpoint; Keep me informed. 16 checks.
- `registry/test/upgrade_e2e.sh`: `./deepdive upgrade` on an installation from the bundle: no licence, an expired
  one, then the official image downloaded through the gatekeeper and run. 9 checks.
- `registry/test/version_upgrade.sh`: the upgrade test (before every release, `FROM=<previous tag>`): real install of
  the previous version with data, `./deepdive update`, rollback, update again; data and files compared. 19 checks.
- `registry/test/update_rollback_check.sh`: update and rollback with stand-ins for Docker (quick). 8 checks.
- `registry/test/support_run.sh`: support requests on the dev stack (the stand-in as `deepdive-gatekeeper`): by edition,
  what is sent, emailed with Reply-To, kept, the operator's copy, not sent when the service is down, the form. 19 checks.
