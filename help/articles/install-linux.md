---
id: install-linux
title: Installing deepdive on a Linux server
summary: One command downloads deepdive, checks the machine, asks a few questions and starts it, then gives you the address and setup code.
area: install
industries: all
keywords: install, download, get.deepdive, curl, upgrade, trial, linux, ubuntu, docker, docker compose, containers, server, setup code, deepdive install, https, certificate, lets encrypt, domain, gpu, email
public: true
order: 20
---
## What you install
deepdive runs as a set of Docker containers on one machine, all reached at **one address**: the app, sign-in, the API, stored files and 3D tiles. The `deepdive` command in deepdive's folder installs and runs them. It downloads deepdive's released images (or, in a copy of the source code, builds them on the machine), and makes a password or key of its own for each part.

| Part | What it does |
|---|---|
| Web server | The app, and the one address in front of everything; HTTPS by itself for a domain name |
| API and jobs worker | The platform, and its background work: uploads, emails, reports, the work queue |
| Sign-in (Keycloak) | Accounts, passwords, company sign-in and multi-factor |
| Database (Postgres) and file store | Every record, and every photo, video, model and report |
| Services | Reports, thermal, plant layouts, documents and 3D tiling, inside the installation (nothing is sent to an outside service) |
| Optional parts | The AI detector and trainer, the language model, photogrammetry: chosen during the install, or later |

The library that comes with deepdive (industry packs, profiles for Renewables and Oil and gas, the standards their licences allow) is there from the start.

## Before you start
Check [what you need](help:install-requirements): Linux with Docker and Docker Compose, a machine of the size for your edition (to try Community: 4 cores, 8 GB of memory, 200 GB of disk, no GPU), and an address people will open.

## Install
1. **Run the one-line installer** on the server:
   ```bash
   curl -fsSL https://get.oceansai.tech | bash
   ```
   It downloads deepdive, **checks it against the release's published checksums** (SHA-256; a download that doesn't match is not installed; if get.oceansai.tech doesn't answer, it downloads the same release from GitHub instead), unpacks it into `~/deepdive` and starts `./deepdive install` there. No account, licence or token is needed: Community, the free edition, is a public download. (From a copy of deepdive's source instead, open its folder and run `./deepdive install`: it builds the images on the machine.)
   To check the installer itself before running it:
   ```bash
   curl -fsSLO https://github.com/oceans-ai/deepdive/releases/latest/download/get.sh
   curl -fsSLO https://github.com/oceans-ai/deepdive/releases/latest/download/SHA256SUMS
   sha256sum --check --ignore-missing SHA256SUMS && bash get.sh
   ```
   `./deepdive update` checks each new version the same way, and also falls back to GitHub. If `get.oceansai.tech` itself doesn't answer, run the installer from GitHub: `curl -fsSL https://github.com/oceans-ai/deepdive/releases/latest/download/get.sh | bash`.
2. **Answer the installer's questions:**
   It checks the machine first and says what to fix. A ✗ stops the install; a ! is a warning and it goes on:
   - ✗ **Docker** or **Docker Compose v2** missing or not answering; **memory** under 8 GB; **free disk** under 40 GB; a **port** it needs already in use.
   - ! memory under 16 GB or disk under 100 GB (fine to start); **no GPU**, or a GPU Docker can't use (install the **NVIDIA Container Toolkit**, restart Docker, run it again); **openssl** missing (needed for backups); Windows (fine to try, Linux for production).

   `./deepdive doctor` runs the same checks any time. It then asks:
   - **Address:** what people will open.
     - A domain name, `https://deepdive.yourcompany.com`: HTTPS with a certificate by itself (Let's Encrypt). Its DNS must point at the server and ports 80 and 443 must be open to the internet. Give an email for the certificate's notices.
     - The server's own address, `https://10.0.0.5`: HTTPS with the installation's own certificate. Browsers ask to trust it once.
     - `http://localhost`, to try it on this machine.
   - **Email:** your email provider (Microsoft 365, Google, Amazon SES, SendGrid, Mailgun, Brevo or your own server) with its user name, password or key, and the address to send as. No details to hand? Choose **None yet**: emails are kept on the machine until you set the provider on the first run's Email step or the Operator page. See [Email providers](help:email-provider).
   - **Optional parts:** AI, the language model and photogrammetry. These are ticked when a GPU is found.
3. **Wait** while it builds and starts: 15 to 30 minutes the first time.
4. **Open the address it prints**, `…/setup`, and enter the **setup code** it prints. Then follow [The first run](help:first-run).

To install without questions (for scripts), give the answers as options and `--yes`, for example:
```bash
./deepdive install --url https://deepdive.yourcompany.com --email it@yourcompany.com \
  --mail microsoft-365 --smtp-user deepdive@yourcompany.com --smtp-password '…' --mail-from deepdive@yourcompany.com --yes
```

## Professional or Enterprise later
1. In deepdive, **Operator › Installation › Licence**: paste the licence Oceans.ai sent you. To try Professional first, ask Oceans.ai for a trial licence (give your installation's id, shown on the same card) and paste it the same way.
2. The card then shows one command. On the server, in deepdive's folder:
   ```bash
   ./deepdive upgrade
   ```
   It downloads the edition's images with the licence itself (no other password or token) and restarts; your data stays as it is. If the licence terms weren't accepted when the licence was added, it shows where to read them and asks (`--accept-terms` accepts them without asking). Sites without internet get the images as a file from Oceans.ai: `./deepdive upgrade --from <file>`.

## Its settings
`deploy/.env` holds the installation's settings and secrets: its address, the mail server it was installed with, the setup code, and the passwords and keys made for it. Keep it private, and back it up with the data, because the data can't be read without it. To change a setting, edit it, then `./deepdive restart`. The mail server is easier to change on **Operator › Email**, without a restart.

## Good to know
- Running it day to day: [Running your installation](help:install-running) covers status, the doctor, backups, updates and the optional parts.
- Ports already taken on the machine: give others with `--http-port` / `--https-port`, or an address with a port (`http://server:8080`).
- Operators' own tools listen on the machine only, never on the network: Keycloak's admin console (`http://127.0.0.1:8180/sign-in/admin`, user `admin`, its password in `deploy/.env`), and the outbox (`http://127.0.0.1:8026`).
- With an NVIDIA GPU (and the NVIDIA Container Toolkit), the optional parts run on it.

## Related
- [What you need to install deepdive](help:install-requirements)
- [Installing deepdive on Windows](help:install-windows)
- [The first run](help:first-run)
- [Running your installation](help:install-running)
