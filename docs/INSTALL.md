# Installing deepdive

This guide is for the IT team installing and running deepdive on its own server. It covers one machine running
everything, which is what every edition starts with. It does not yet cover high availability, Kubernetes, or an
external database or file store (see [Not covered yet](#not-covered-yet)).

The same steps are in the app's help, which can be read before signing in at `<address>/help`: *Installing deepdive on
a Linux server*, *Running your installation* and *Email providers*.

## What gets installed

deepdive runs as Docker containers on one machine, behind a single web address. The `deepdive` command builds the
containers on the machine from these files, writes the settings with a fresh secret for each part, and starts them.

| At the address | What answers | Container |
|---|---|---|
| `/` | the web app | `web` (Caddy, which also holds the TLS certificate and forwards the rest) |
| `/sign-in` | sign-in: accounts, passwords, multi-factor, company single sign-on | `keycloak` |
| `/v1`, `/scim` | the platform API (and company directory sync) | `api` |
| `/deepdive/…` | stored files, by signed, expiring links only | `files` (SeaweedFS, S3-compatible) |
| `/tiler` | 3D model tiles | `model-tiler` |

These have no address of their own and are reached only inside the installation:

| Container | What it does |
|---|---|
| `postgres` | The database (and sign-in's database) |
| `jobs` | Background work: uploads, emails, reports, the work queue |
| `thermal`, `plant-layout`, `documents`, `reports` | Thermal processing, solar plant layouts, reading standards, report PDFs. They run inside the installation; nothing is sent to an outside service |
| `ai-detector`, `ai-trainer`, `llm`, `llm-apertus15`, `photogrammetry` | Optional parts, chosen at install or later: AI, the language model (`llm-apertus15`: Apertus 1.5, with `llm`), 3D models from photos (on a GPU: its own image, `photogrammetry-gpu`) |
| `outbox` | Only when no mail server is set yet: keeps emails on the machine |

The library that comes with deepdive (industry packs, profiles for Renewables and Oil and gas, and the standards their
licences allow) is published when the API starts.

## Requirements

**Server**
- Linux (Ubuntu 22.04 or later, or similar) with Docker Engine and Docker Compose v2. A virtual machine is fine.
- Windows 10/11 or Windows Server 2022/2025 through WSL2 with Docker. This works for a trial or a small team; for production, use a Linux server or VM.
- With an NVIDIA GPU: its driver and the NVIDIA Container Toolkit (on WSL2: the Windows driver, the toolkit inside WSL).
- curl (the one-line installer) and openssl (encrypted backups). Everything else runs as containers.
- `./deepdive install` checks these first: see [What the installer checks](#what-the-installer-checks).

**Size, by edition**

Minimums are the smallest machine to start on, with the trade-offs below; recommendations run everything at once
with room for 12–24 months' growth. Compare minimums with minimums and recommendations with recommendations.

| | Community minimum (to try it) | Professional minimum | Community recommended | Professional recommended | Enterprise recommended |
|---|---|---|---|---|---|
| Processor | 4 cores | 8 cores | 16 cores | 32 cores | Application 2 × 16 cores; database 16; GPU machine 32 |
| Memory | 8 GB (16 GB more comfortable) | 32 GB | 64 GB | 128 GB | Application 2 × 64 GB; database 128 GB; GPU machine 256 GB |
| GPU memory (NVIDIA) | None | 24 GB, with a small language model | 24 GB | 48 GB, or 2 × 24 GB | 2 × 48 GB (or 4 × 24 GB) |
| Fast disk (system, database) | 200 GB | 500 GB SSD | 1 TB NVMe | 2 TB NVMe | 2 TB NVMe database, plus 500 GB per server |
| Image storage | in the same disk | 2 TB | 2–4 TB, expandable | 8–10 TB, expandable | 50–100 TB object storage (S3) |
| Cloud example (AWS, approximate) | t3.xlarge or m7i.xlarge (4 vCPU, 16 GB) | g6.2xlarge (8 vCPU, 32 GB, L4 24 GB) | g6.4xlarge (16 vCPU, 64 GB, L4 24 GB) | g6e.4xlarge (16 vCPU, 128 GB, L40S 48 GB) | 2 × m7i.4xlarge + managed Postgres + S3 + g6e.12xlarge (4 × L40S) |

**The recommended sizes** let every feature run in parallel at full speed for the assumed workload (Community: one
organisation, about 20 users, 20–50 visits a year; Professional: about 50 users, 100–300 visits a year, training
monthly; Enterprise: several organisations, hundreds of users, 500+ visits a year), with the AI engines (the first-look
detector, the language model, photogrammetry and, from Professional, training) loaded together; and about 50 % headroom
on top for 12–24 months' growth. Long jobs such as a large photogrammetry build still take their own time, and work
beyond the assumed workload queues rather than fails. GPU memory is a hard threshold, not a range: a model fits or it
doesn't. Enterprise is sized with each customer; its several-machine layout needs the multi-machine install, still to
come (until then, one large machine). Estimates, to confirm with the first pilots.

**On the Community minimum** everything works; these are slower or limited:
- The first-look AI runs on the processor: minutes rather than seconds per batch of photos.
- The built-in language model can't run without a GPU. Reading old reports still finds UT tables, photo logs and
  condition headings by rules; the rest of their findings, and the language features, need a GPU or a language model
  the organisation runs elsewhere (Admin › AI › engines).
- Photogrammetry runs on the processor, much more slowly, and only small builds fit in 8–16 GB of memory.
- Big uploads and many people at once take longer.

**On the Professional minimum** every Professional feature works; these are slower or limited:
- A small language model (Ministral 3 3B, Apertus 1.5B) fits beside training and the detector; a larger one (8B) fits
  only on its own, so training and the detector use the processor while it is loaded (training then takes hours).
- Photogrammetry: only small and medium builds fit in 32 GB of memory.
- Many people and big uploads at once take longer than on the recommended machine.

**The language model's GPU sizes** (Operator › Language model shows them against the machine's GPU; Community and
Professional can choose only models that fit, one that fits only on its own with a warning; Enterprise any model):

| Model | On its own | Recommended, Community | Recommended, Professional and Enterprise |
|---|---|---|---|
| Apertus 1.5B Instruct | 6 GB | 14 GB | 22 GB |
| Ministral 3 3B Instruct | 8 GB | 16 GB | 24 GB |
| Apertus 8B Instruct (default) | 16 GB | 24 GB | 32 GB |
| Ministral 3 8B Instruct | 16 GB | 24 GB | 32 GB |
| Ministral 3 14B Instruct | 24 GB | 32 GB | 40 GB |
| Apertus 1.5 8B | 24 GB | 32 GB | 40 GB |
| Mistral Small 3.2 24B | 64 GB | 72 GB | 80 GB |
| Apertus 70B Instruct | 80 GB | 88 GB | 96 GB |
| Apertus 1.5 70B, Mistral Small 4 | 160 GB | 168 GB | 176 GB |

Backups need their own storage: about the data's size plus 30 days of changes.

**Network**

| Direction | Port | What for |
|---|---|---|
| In | 443 (and 80) | People's browsers. With a domain name, port 80 must also be reachable for the certificate (Let's Encrypt) |
| In, optional | 5443 | deepdive Edge gateways (mutual TLS), only if you connect plant gateways |
| Out | 443 | Downloading deepdive, its updates and (with a licence) the official images (`get.oceansai.tech`, `registry.oceansai.tech`, GitHub's registry and, as the fallback, `github.com` releases), or building the containers from source (packages and base images); Let's Encrypt; weather data (Open-Meteo, GDACS); AI models and the language model's download from its maker when chosen; support requests to Oceans.ai (`get.oceansai.tech/support`) |
| Out | 587 or 465 | Your email provider |

Without outgoing internet: install and upgrade from offline files, leave the optional parts that download models off,
and a support request offers a ready email to send from any computer instead ([Support from Oceans.ai](#support-from-oceansai)).

Two operator tools listen on the machine itself only, never on the network: sign-in's admin console
(`http://127.0.0.1:8180/sign-in/admin`) and the outbox (`http://127.0.0.1:8026`). Reach them with an SSH tunnel, for
example `ssh -L 8180:127.0.0.1:8180 server`.

**Address**

Choose what people will type:
- **A domain name**, e.g. `https://deepdive.yourcompany.com`. A DNS record points it at the server, and the web server gets and renews a Let's Encrypt certificate by itself. This is recommended.
- **The server's own address**, e.g. `https://10.0.0.5`: HTTPS with the installation's own certificate. Browsers ask people to trust it once. This suits a closed network.
- **`http://localhost`** to try deepdive on the machine itself. Plain HTTP across a network sends passwords unencrypted; the installer warns about it.

To use your organisation's own certificate instead, see [Your own certificate](#your-own-certificate).

**Email**

Your email provider's details: Microsoft 365, Google Workspace, Amazon SES, SendGrid, Mailgun, Brevo or your own SMTP
server. You need a user name, a password or key, and an address deepdive may send as. They can wait until after the
install; emails are kept in the outbox until then. Each provider's details are in the help article *Email providers*.

## Install

The one-line installer (registry/README.md): `curl -fsSL https://get.oceansai.tech | bash` downloads the newest
release's install bundle (deploy/ without the image recipes, its compose files without build sections) into
`~/deepdive` and runs `./deepdive install --pull` there: the released Community images are downloaded from the public
registry (`DEEPDIVE_SOURCE=pull`, `DEEPDIVE_REGISTRY`). From a copy of the source, as below, they are built
(`DEEPDIVE_SOURCE=build`).

**Checking the download.** Each release publishes `SHA256SUMS` beside its files (the install bundle and `get.sh`;
`get.oceansai.tech/sums/<version|latest>` redirects to it). The one-line installer and `./deepdive update` check the
bundle against it and stop, unpacking nothing, when it doesn't match or the checksums can't be downloaded. When
get.oceansai.tech doesn't answer, both download the same release files straight from GitHub's release instead (always the
bundle and its checksums from the same place; a mismatch never falls back), and the installer itself can be run from
there: `curl -fsSL https://github.com/oceans-ai/deepdive/releases/latest/download/get.sh | bash`. To check
the installer itself before running it:

```bash
curl -fsSLO https://github.com/oceans-ai/deepdive/releases/latest/download/get.sh
curl -fsSLO https://github.com/oceans-ai/deepdive/releases/latest/download/SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS && bash get.sh
```

The licensed offline file comes with `deepdive-official-<version>.tar.gz.sha256`; keep it beside the file and
`./deepdive upgrade --from` checks it. Images are checked by Docker itself (each layer against its digest) as they
download.

1. Copy deepdive's files onto the server (on Windows, inside the WSL file system, not on a Windows drive) and open the folder.
2. Run:
   ```bash
   ./deepdive install
   ```
   It checks Docker, memory, disk, the ports and the GPU, and stops with what to fix if something is missing. It then
   asks for:
   - the address;
   - for a domain name, an email for the certificate's notices;
   - the email provider (or none yet);
   - the optional parts.

   It builds and starts everything (15 to 30 minutes the first time) and waits until the installation answers.
3. Open the address it prints, `<address>/setup`, and enter the setup code it prints. The first run:
   1. checks the installation;
   2. sets the email provider, sending a test;
   3. sets the support contact and the edition;
   4. makes your account, and for a company's own installation, its organisation with its industry packs.

   You become the installation's first operator.

### What the installer checks

Before installing anything, the installer checks the machine; `./deepdive doctor` runs the same checks any time
(and then checks the running installation). ✗ stops the install with what to fix; ! is a warning and the install goes on.

| Check | ✓ | ! warning | ✗ stops |
|---|---|---|---|
| curl, Docker, Docker Compose v2 (the one-line installer, `deploy/get.sh`) | present | | missing, with the install link |
| Docker | installed and answering | | not installed (the link); not answering (start it, or join the docker group) |
| Docker Compose v2 | present | | missing (the docker-compose-plugin package) |
| Memory | 16 GB or more | 8–16 GB: the optional AI parts want 16 GB+ | under 8 GB (on Windows: raise WSL2's memory in `%UserProfile%\.wslconfig`) |
| Free disk | 100 GB or more | 40–100 GB: enough to start, photos and videos need more over time | under 40 GB |
| GPU | an NVIDIA GPU Docker can use (named) | a GPU Docker can't use: install the NVIDIA Container Toolkit (the link), restart Docker; no GPU: the AI parts run on the CPU | |
| openssl | present | missing: needed to encrypt backups | |
| Windows (WSL2) | | fine to try deepdive and for small teams; Linux for production | |
| The address | `https://…`, `http://localhost` | plain `http://` on another address: passwords unencrypted | not starting with `http://` or `https://` |
| Ports | the web port free (443, or 80 for `http://`; 80 too for a domain's certificate) | | in use: free it, or give another |

After the install, the first run's **Check** step (and Operator › Installation) checks the running installation: the
database, sign-in and its emails, each service and AI part, the mail server, file storage, sealed records, the audit
log, terms and privacy.

**Without questions** (for automation), give the answers as options and `--yes`:

```bash
./deepdive install --url https://deepdive.yourcompany.com --email it@yourcompany.com \
  --mail microsoft-365 --smtp-user deepdive@yourcompany.com --smtp-password "$SMTP_PASSWORD" \
  --mail-from deepdive@yourcompany.com --parts ai --yes
```

| Option | Meaning |
|---|---|
| `--url` | The address people will open |
| `--email` | Contact for the Let's Encrypt certificate |
| `--mail` | `microsoft-365`, `google`, `amazon-ses`, `sendgrid`, `mailgun`, `brevo`, `own` or `none` |
| `--smtp-host`, `--smtp-port`, `--smtp-secure` | For `own` (and Amazon SES's regional server): server, port, `starttls`, `tls` or `none` |
| `--smtp-user`, `--smtp-password`, `--mail-from` | The account and the sender address |
| `--parts` | `ai`, `llm`, `llm-apertus15` (with `llm`), `photogrammetry`, comma-separated |
| `--gpu`, `--no-gpu` | Use the GPU or not (found by itself otherwise) |
| `--http-port`, `--https-port` | Other ports for the web server |
| `--admin-port`, `--outbox-port`, `--gateway-port` | Other ports for sign-in's admin console, the outbox, Edge gateways |

## Settings and secrets

`deploy/.env` holds:
- the address and ports;
- the mail server given at install;
- the setup code;
- a password or key made for this installation for each part: the database, sign-in's admin, the API's sign-in client, invitations, the services' signatures, the key that seals stored secrets, and the file store's keys.

It is readable by its owner only. **Keep it private and back it up with the data.** The data can't be read without
it: stored secrets such as the mail server's password and AI engines' keys are sealed with its key.

To change a setting, edit `deploy/.env`, then run `./deepdive restart`. Changing the address also needs sign-in's
addresses brought up to date, which `restart` does. The mail server is easier to change on **Operator › Email** in the
app. That setting takes over from `.env`'s at once, without a restart, and sign-in's emails follow it.

## Running it

| Command | What it does |
|---|---|
| `./deepdive status` | The version, each part and its state |
| `./deepdive doctor` | Checks the machine and the installation: parts running, app, sign-in, API, sign-in's setup, the mail server in use, disk. Says what to fix |
| `./deepdive backup [--live] [folder]` | Both databases, the stored files, the certificates and `deploy/.env`, with a checksum of each, encrypted with `deploy/backup.key`, into `backups/deepdive-<date>/` (older ones there removed after `BACKUP_KEEP_DAYS`, 30). The API, the jobs worker and the file store pause for the minute it takes; `--live` doesn't pause them. A failed step stops it and says which |
| `./deepdive restore <folder> [key]` | Checks the backup whole first (its key, every part's checksum, both databases readable), saves the installation as it is now in `backups/before-restore-<date>`, then replaces its data, accounts, files and settings with the backup's |
| `./deepdive update` | A backup, then the newest files (when this is a git copy without local changes), rebuilt and restarted |
| `./deepdive parts [ai,llm,llm-apertus15,photogrammetry \| none]` | Lists or changes the optional parts |
| `./deepdive logs [part]` | A part's log, following it |
| `./deepdive start`, `stop`, `restart` | As they say; `restart` makes the containers again from `deploy/.env`, so changed settings apply. Data stays |
| `./deepdive setup-code` | The first run's address and code |

Inside the app, operators have the **Operator** page:
- the installation check: services, email, background work;
- the edition;
- organisations;
- the processing limits;
- the language model;
- environmental data;
- API limits;
- the email provider.

### Backups

Backups are encrypted (AES-256, with an HMAC) with the backups' own key, `deploy/backup.key`, made at the first backup and never put inside one. **Keep a copy of the key away from the server**: no backup can be restored without it. Back up on a schedule and copy the backups off the server, for example nightly with cron:

```
0 2 * * * cd /opt/deepdive && ./deepdive backup >> backups/backup.log 2>&1
```

The API, the jobs worker and the file store pause while a backup is taken (a minute or so), so it is consistent. With
`--live` they keep running: a file uploaded meanwhile may be missing from it. Backups hold every secret of the installation: store them as you would its passwords.

### Moving to another server

Copy deepdive's files to the new server, copy the latest backup and the backups' key over, and run `./deepdive restore <backup> <key file>` there. The
backup brings `deploy/.env` with it, and the restore starts the installation. If the address changes, edit `PUBLIC_URL`,
`PUBLIC_HOST` and `DEEPDIVE_SITE` in `deploy/.env` (as `make-env.sh` would write them) and run `./deepdive restart`.

### Versions

deepdive has one version for every edition, `MAJOR.MINOR.PATCH` (in `VERSION`; changes in `CHANGELOG.md`). The edition is a setting
of the installation, not a different download. The About page (**by oceans.ai** beside the logo), `/v1/version` and
`./deepdive status` show it; the images are tagged with it.

### Upgrading to Professional or Enterprise

Add the licence on Operator › Installation (for a trial of Professional, ask Oceans.ai for a trial licence), then `./deepdive upgrade`: it reads the
licence from the installation, signs Docker in to `registry.oceansai.tech` with the installation id and the licence
(the gatekeeper checks it and passes the pull to the private registry: registry/README.md), sets
`DEEPDIVE_PLATFORM_IMAGE` (and `DEEPDIVE_OFFICIAL`) in `deploy/.env` to the official platform image, downloads it and
restarts the API and the jobs worker. `--from FILE` loads the offline file instead. In a source copy, later updates
build the rest and download the official platform image.

### Updating

`./deepdive update`, in this order, changing nothing until the backup is made:

1. **Gets the new version and checks it.** An installation from the released images downloads the newest bundle (from
   get.oceansai.tech, else straight from GitHub's release) and checks it against the release's SHA256SUMS; already
   the newest: it says so and stops. A git copy fetches the newest commit of its branch.
2. **Says what it converts in the data**: the new version's migrations this installation hasn't had (the bundle's
   `deploy/migrations.json`), or that there is nothing to convert.
3. **Checks the disk**: the database and the stored files' size, a tenth more, and 3 GB for the new images and the
   previous files. Not enough: it says how much is needed and free, and stops.
4. **Backs up** into `backups/deepdive-<time>-before-update` (an `UPDATE` file in it says from which version to which).
5. **Keeps the current version's files** in `previous/<version>` (the two latest) for `./deepdive rollback`.
6. **Puts the new files in place**, adds secrets a newer version needs (such as the services' own file-store keys) to
   `deploy/.env`, downloads the images (or a source copy rebuilds; a git copy pulls only without local changes) and
   restarts. People see the new version when they reload the app.

**Going back:** `./deepdive rollback` puts back the version before the last update: its files (from `previous/`) and the
data as the backup taken before that update had it (the previous version's own restore). Anything saved since that
backup is lost; it says so and asks you to type `rollback` (`--yes` for scripts). From a copy of the source it says
which commit to check out first.

**Which version to update from:** any. Updating always goes to the newest release, and an installation several versions
behind gets there in one update: the data conversions of every version in between run in order. Only the newest release
gets fixes, so keep up with updates.

**When to update:** while the data is being converted (below) nobody can use the app, so pick a quiet time. Most updates
convert nothing or take seconds; step 2 lists what will be converted.

#### Data conversions

When a new version changes how data is stored, it converts the existing data the first time it starts:

- The conversions are numbered and run once each, in order. The `schema_migrations` table records each one: which
  version ran it, when, and how long it took.
- Meanwhile the app shows **deepdive is updating** with the step it is on (step n of m) and carries on by itself when it's done; the API answers
  503 `updating-data`. `./deepdive update` waits for it, and the time spent converting doesn't count towards its time
  limit. `./deepdive status` and `./deepdive doctor` show it too.
- A long conversion works in batches and records how far it got. If it is stopped (a restart, a power cut, a full
  disk), it carries on where it stopped at the next start, without converting anything twice.
- One that fails stops there and records why. The app, the API (503 `data-update-failed`), `status` and `doctor` say
  so, and nothing else runs on half-converted data. Then either fix the cause (often disk space) and
  `./deepdive restart`, which tries it again, or go back with `./deepdive rollback`.
- An older version started on data a newer one converted refuses to start and touches nothing. The API answers 503
  `data-newer` naming the newer version, and the app, `status` and `doctor` say so. Run that version again
  (`./deepdive update`), or restore the backup taken before its update.

Keycloak converts its own database when its version rises, as part of the same update. The database stays on
PostgreSQL 16; a deepdive release may move it to a newer 16.x, which needs nothing from you.

### Support from Oceans.ai

Operators ask Oceans.ai for support from **Operator › Installation** (functions/src/api/support-requests.ts):

| Edition | On the page | What they can ask for |
|---|---|---|
| Community | **Buy support from Oceans.ai** | A support plan, help setting up, moving data from another system, the AI training pilot, importing old reports, upgrading the edition, something else |
| Professional | **Request additional support from Oceans.ai** | Support beyond business hours, on-site help, extra support hours, a custom import, the AI training pilot, moving data, upgrading, something else |
| Enterprise | No form | Support comes with the Enterprise agreement: the named Oceans.ai contact |

The operator ticks what they need, writes a note and checks their contact details; **What is sent to Oceans.ai**
shows exactly what goes: their request, name, email (and phone and organisation if given), and the installation's id,
version, edition and licence id. Nothing from the organisations' data. **Send** passes it to Oceans.ai's download
service (`POST https://get.oceansai.tech/support`, so the server needs outbound HTTPS to it), which emails it to
support@oceansai.tech with the operator as Reply-To. The request is kept on the installation (**Your requests**) and a
copy goes to the operator through the installation's own mail server. If the server can't reach Oceans.ai (no
internet, a proxy), the request is kept as **Not sent** with **Email it to support@oceansai.tech** (a ready email) and
**Copy the request**: send it from any computer. `DEEPDIVE_SUPPORT_EMAIL` changes the address shown there (not the one
Oceans.ai receives at).

In the app's help: *Running the installation* (the form, step by step), *Editions* (support by edition), *Help and
support* (people ask their organisation's support contact or the operator; operators ask Oceans.ai), *What you need to
install* (the outgoing connection), *Problems* and *Importing old reports* (where to ask).

## Your own certificate

To use the organisation's certificate instead of Let's Encrypt or the installation's own, put the certificate and its
key where the web container can read them. Then set `DEEPDIVE_TLS` in `deploy/.env` to
`tls /certs/fullchain.pem /certs/privkey.pem`, add the folder as a read-only volume of the `web` service, and run
`./deepdive restart`. A future version will take these as installer options.

## Security notes

- **Exposed to the network:** only the web server's ports (80/443) and, if used, the Edge gateways' port (5443, mutual TLS). The database, file store, services and sign-in's admin console aren't reachable from outside.
- **Secrets:** made fresh for each installation. None of the development stack's made-up values are used.
- **Sign-up is closed.** People join by invitation; the first operator is whoever holds the setup code. That code works only until the first run is done.
- **Stored files** are served only by signed links that expire (within one to two hours). A link without a signature is refused.
- **The file store** shows only its S3 door to the other containers; its own parts listen inside its container. The API and the worker hold its full key; each processing service has its own key, limited to the folders it uses (thermal maps, plant layouts, standards documents, 3D models); the AI services and the report service have none and use links the API signs.
- **The processing services** run without Linux capabilities and can't gain any; the light ones (thermal, plant layout, documents) run as an ordinary user, not root.
- **Stored secrets** (mail server password, AI engines' keys) are sealed with a key from `deploy/.env` and never shown again in the app.
- **Backups** are encrypted with their own key (`deploy/backup.key`), kept apart from them.
- **Personal data:** who is responsible, the terms and privacy notice, retention, people's rights: docs/PRIVACY.md.
- Passwords are at least 12 characters and not the email or user name. The app's sign-in client takes passwords only through the sign-in page; the API checks a current password through its own confidential client.
- Sign-in sessions last 12 hours idle and 7 days at most. Each organisation can set multi-factor and shorter sessions.
- Keep the server patched (`apt upgrade`), Docker up to date, and the disk monitored. `./deepdive doctor` warns from 90 % full.

## Troubleshooting

| What you see | What to do |
|---|---|
| The installer stops at a ✗ | Fix what it says (install Docker, free a port, add memory) and run `./deepdive install` again |
| `./deepdive doctor`: **Not running: …** | `./deepdive logs <part>` says why; `./deepdive start` |
| The address doesn't open | DNS points at the server? Ports open in the firewall? For a domain, port 80 must be open for the certificate |
| Browsers warn about the certificate | Expected with the server's own address (`https://10.0.0.5`); use a domain name, or your own certificate |
| The test email fails | The app shows the server's own reply and what it usually means. See the help article *Email providers* |
| Sign-in loops back to the sign-in page | The address in `deploy/.env` must be exactly what people type (scheme, name, port); fix it, then `./deepdive restart` |
| The installer or update says get.oceansai.tech didn't answer | It downloads from GitHub's release instead, by itself. If the one-line command itself fails, run `curl -fsSL https://github.com/oceans-ai/deepdive/releases/latest/download/get.sh \| bash` |
| The update stops: not enough disk | It says how much is needed and free. Free space (or add disk) and run `./deepdive update` again; nothing was changed |
| The app shows **deepdive is updating** for a long time | A large conversion is under way; `./deepdive logs api` shows each step. Leave it running: if it is stopped, it carries on where it stopped |
| The app says **deepdive couldn't finish updating** (or `./deepdive status` says the update failed) | `./deepdive logs api` says why. Fix the cause (often disk space) and `./deepdive restart`, or `./deepdive rollback` |
| A new version misbehaves after an update | `./deepdive rollback`: the version before, and the data as the backup taken before the update had it (anything saved since is lost) |
| The app or `./deepdive status` says this version is older than its data | A newer version converted the data. Run that version again (`./deepdive update`), or restore the backup taken before that update (`./deepdive restore`) |
| Building fails | Usually the network (base images, packages) or the disk. Run `./deepdive doctor`, then `./deepdive start` |
| A part keeps restarting | Often memory: `./deepdive logs <part>`. On WSL2, give it more memory in `%UserProfile%\.wslconfig` |

## Not covered yet

- **High availability and several servers**, a Kubernetes/Helm chart, and an external Postgres or S3 store. These are planned with the production install, after this single-machine one.
- **Signing in to Microsoft 365 and Google mail with OAuth** instead of a password (planned).

## Files

| File | What it is |
|---|---|
| `deepdive`, `deploy/deepdive` | The installer and its day-to-day commands |
| `deploy/make-env.sh` | Writes `deploy/.env` (the installer runs it) |
| `deploy/compose.yaml`, `deploy/compose.gpu.yaml` | The containers, and their GPU settings |
| `deploy/web/Caddyfile` | The one address: what goes where |
| `deploy/README.md` | The bundle, for developers |
| `deploy/migrations.json` | The data conversions this version brings (`./deepdive update` lists the ones not run yet) |
| `backups/` | The backups, including the one each update takes first (`…-before-update`) |
| `previous/<version>` | The files of the two versions before, for `./deepdive rollback` |
| `dev/smoke/install_smoke.py` | The check that a fresh installation works from its first page to signed in |
