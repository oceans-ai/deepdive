# deepdive

**Your context, your experts, supported by your AI.**

deepdive is an open-core platform for asset integrity. It brings inspection
data — drone and visual imagery, thermal, ultrasonic thickness, 3D models,
sensor feeds and environment feeds — into one place for each asset, so your team can review
findings, follow condition across inspections and decide what to do next.

- **Inspect and review:** upload data sets, find and check defects, with AI
  that learns from your own reviewed findings.
- **Track condition over time:** timelines, side-by-side comparison,
  thickness trends, remaining life and weather exposure.
- **Report with confidence:** templated reports built from the data, sealed
  once approved, with controlled change requests.
- **Industry packs:** solar, wind, offshore and oil & gas, with standards,
  measurements and report sections ready to use.
- **Yours to run:** self-hosted on your own servers or cloud, with open maps
  and self-hosted AI models, so your data stays with you.

Community edition is free under AGPL-3.0 ([LICENSE](LICENSE)). Professional and Enterprise add
learning AI, SSO, governance and integrations and many more features ([docs/EDITIONS.md](docs/EDITIONS.md)).

## Installing

To install and run deepdive on a server: `./deepdive install` (Linux, or Windows through WSL2). See
[docs/INSTALL.md](docs/INSTALL.md). To work on deepdive itself, the development stack is in
[docs/LOCAL-DEV.md](docs/LOCAL-DEV.md); its smoke tests run with `dev/smoke/run.sh`. Which versions get fixes, and how
releases are made: [docs/RELEASES.md](docs/RELEASES.md).

## Layout

| Folder | What it is |
|---|---|
| `frontend/` | The web app (Angular) |
| `functions/` | The platform API (`src/api`, on Postgres, S3 and Keycloak), the job worker (`src/jobs`) and the data migrations (`src/migrations`) |
| `viewer3d/` | The 3D viewer the app embeds |
| `services/` | The platform's own services: `reports` (PDFs), `thermal` (temperatures, PV and visual scans), `plant-layout` (PV plant layouts), `photogrammetry` (3D models from photos), `model-tiler` (3D tiles), `documents` (reading standards and old reports), `ai-detector` and `ai-trainer` (AI), `llm` (the self-hosted language model) |
| `edge/` | The edge gateway: reads OT systems (OPC UA, Sparkplug, historians) on site and sends the readings |
| `profiles/` | Industry packs, asset class profiles, report templates and published rule sets |
| `help/` | The in-app help articles |
| `deploy/` | The installation: compose files, the `deepdive` installer, images |
| `registry/` | The download gatekeeper for licensed images (a Cloudflare Worker) |
| `sdk/` | API clients made from the OpenAPI contract (`docs/openapi.json`) |
| `brand/` | Logos and colours |
| `dev/` | The development stack, seeds, smoke tests and release tools |
| `docs/` | How each part works |

## Security

- Never commit keys, tokens or passwords: an installation's come from its `.env` (made by `deploy/make-env.sh`), a
  developer's from git-ignored local files.
- Security problems: [SECURITY.md](SECURITY.md).

## Contributing

We welcome bug reports, suggestions, industry content and help article fixes; we do not take code pull requests for
now. See [CONTRIBUTING.md](CONTRIBUTING.md). Where the code came from: [PROVENANCE.md](PROVENANCE.md).
