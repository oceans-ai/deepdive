---
id: install-requirements
title: What you need to install deepdive
summary: The server, software, network and email deepdive needs before you install it.
area: install
industries: all
keywords: install, requirements, server, software, docker, docker compose, curl, openssl, nvidia, container toolkit, driver, linux, windows, wsl, domain, tls, smtp, gpu, hardware
public: true
order: 10
---
## The server
- **Linux** (Ubuntu 22.04 or later, or a similar distribution) with **Docker** and Docker Compose. This is the recommended set-up, also as a virtual machine on Windows (Hyper-V).
- **Windows 10/11 or Windows Server 2022/2025:** the same install runs inside **WSL2** with Docker (Docker Desktop, Rancher Desktop or Podman Desktop). Docker Desktop needs a paid subscription in companies of 250 people or more, or with revenue over 10 million dollars; the other two are free.

## Software
Everything deepdive runs (its database, sign-in, file storage, AI engines) comes as containers, so the server needs only:
- **Docker Engine** with **Docker Compose v2** (on Windows, Docker inside WSL2, as above).
- **curl**, for the one-line installer, and **openssl**, to encrypt backups. Both are usually already there (`sudo apt install curl openssl` if not).
- **With an NVIDIA GPU:** the NVIDIA driver and the **NVIDIA Container Toolkit**, so Docker can use the GPU. On Windows, install the NVIDIA driver in Windows and the toolkit inside WSL2. Without the toolkit the GPU isn't used: the AI parts run on the processor, much more slowly.

The installer checks all of these first and says what is missing and how to add it.

## How big a machine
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
  the organisation runs elsewhere (**Admin › AI › engines**).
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

Backups need their own storage: about the data's size plus 30 days of changes. Each update takes a backup first and
keeps the previous version's files, so it needs free disk of about the data's size, a tenth more, and 3 GB; it checks
before changing anything and stops if there isn't enough ([Running your installation](help:install-running)).

## The network
- A **host name** people reach it by (e.g. inspections.example.com) and a **TLS certificate** for it, or a local-only address for a trial.
- **Outgoing internet** (HTTPS) for downloading deepdive and its updates, weather data, AI models and the language model, and for support requests to Oceans.ai (`get.oceansai.tech`; downloads fall back to `github.com` when it doesn't answer), unless you run without them. Without it, install from an offline file, and a support request offers a ready email to send from any computer instead.

## Email
Your **email provider's** details (Microsoft 365, Google, Amazon SES, SendGrid, Mailgun, Brevo or your own server) for invitations, alerts, reports and password resets: see [Email providers](help:email-provider). They can wait: without them, emails are kept on the server until you set it on the Operator page.

## Related
- [deepdive in ten minutes](help:getting-started)
