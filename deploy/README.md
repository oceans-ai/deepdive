# deploy/: deepdive on one machine

The installation bundle: the image recipes and one compose file that runs them behind a single address. The images are
downloaded as released (`./deepdive install --pull`, which the one-line installer `get.oceansai.tech` uses), or built
on the machine from this repository. The guide for people installing deepdive is `docs/INSTALL.md`.

## What runs

| Service | What it is | Reached at |
|---|---|---|
| `web` | Caddy, serving the app (`frontend/`, built with the `install` configuration) in front of everything else | the installation's address, ports 80/443 |
| `api`, `jobs` | the platform API and the job worker (`functions/`, compiled; the library in `profiles/` comes with it) | `/v1`, `/scim` |
| `keycloak` | sign-in (`dev/keycloak`: the invitation plugin and the look), production mode | `/sign-in` (its admin console only on the machine: 127.0.0.1:8180) |
| `keycloak-setup` | makes the realm and brings it up to date (`dev/keycloak/update_realm.py`), then exits | |
| `postgres` | the platform's database and Keycloak's | inside only |
| `files` | the S3 file store (SeaweedFS): only its S3 port on the network, a key per service limited to its folders | `/deepdive/…`, by signed links only |
| `thermal`, `plant-layout`, `documents`, `reports`, `model-tiler` | the bundled processing services (no hosted fallback) | inside only (tiles at `/tiler`) |
| `outbox` (profile) | keeps emails on the machine when no mail server is set | 127.0.0.1:8026 |
| `ai-detector`, `ai-trainer` (profile `ai`), `llm` (profile `llm`), `photogrammetry` (profile `photogrammetry`) | optional parts; `compose.gpu.yaml` puts them on an NVIDIA GPU | inside only |

The app reads its addresses from `/config.json` when it starts (`frontend/src/main.ts`), so one build serves any
address.

## Installing

    ./deepdive install          # checks the machine, asks the address, email provider and optional parts, builds, starts
    ./deepdive status | doctor | backup | restore <dir> | update | parts | logs | start | stop | setup-code

`deploy/deepdive` is the installer and the day-to-day command (`./deepdive` at the root calls it). Its options for an
install without questions are listed at its top. Help: `install-linux`, `install-running` and `email-provider`.

`make-env.sh` (which the installer runs) writes `deploy/.env`: the address, the mail server it was installed with, the
setup code and a secret of the installation's own for each part. That file is git-ignored. Keep it private and back it up
with the data (`./deepdive backup` does), because the data can't be read without its secrets. It won't overwrite an
existing `.env`. The mail server is changed later on the Operator page › Email (functions/src/mail-settings.ts), and
that setting wins over `.env`'s.

`DEEPDIVE_PROJECT=<name>` runs a second installation beside the first (a trial: give it other ports with
`--http-port`, `--https-port`, `--admin-port`, `--outbox-port`, `--gateway-port`).

Checked by `dev/smoke/install_smoke.py`: a fresh installation from its first page to signed in, through its one address.
