# Provenance

deepdive is developed by Oceans.ai Pte Ltd. It grew out of Oceans.ai's earlier inspection platform (2019–2025),
which ran on Google Firebase; that platform's code was brought into this repository in October 2026 and rewritten to
run anywhere: Postgres, Keycloak, an S3-compatible store and the platform's own services. Public history starts here.
The earlier platform's history stays in Oceans.ai's private archive.

## What was left out

- Credentials, cloud project settings and keys: none were carried over; every setting comes from the installation
  (`deploy/make-env.sh`, `docs/INSTALL.md`).
- The 2021 AI models (YOLOv3 and RetinaNet weights) and the engine that ran them: retired. AI runs through the
  built-in detectors, the self-hosted language model and models an organisation trains on its own data (`docs/AI.md`).
- Proprietary binaries: the DJI Thermal SDK is downloaded from DJI when the thermal service's image is built, never
  stored here (`services/thermal/PLUGINS.md`).
- Customer data: none. Sample and demo data are made up, or public data sets fetched for local tests and never
  committed.

## Code from others

Third-party packages, images, programs and models, with their licences, are listed in `THIRD_PARTY_NOTICES.md`
(regenerated before each release: `dev/licences/regenerate.sh`). Code kept in this repository rather than installed
as a package:

- `services/thermal/thermal.py`: the DJI R-JPEG reader by SanNianYiSi (MIT; its licence is at the top of the file),
  adapted.
- `frontend/src/assets/script/leaflet-kmz.js`: leaflet-kmz by Raruto (GPL-3.0).

## Commercial modules

The Professional and Enterprise features are in a separate, proprietary module that is not part of this repository
(`functions/src/commercial/`, ignored here). See `docs/EDITIONS.md`.
