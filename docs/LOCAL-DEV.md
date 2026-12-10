# Local development

Everything here runs on your machine, with made-up data and made-up local passwords only.

This is the stack for working on deepdive. To install deepdive for people to use, see [INSTALL.md](INSTALL.md)
(`./deepdive install`: built images, one address, its own secrets). To try that install beside this stack, give it
another project name and ports: `DEEPDIVE_PROJECT=deepdive-try ./deepdive install --url http://localhost:8088
--https-port 8448 --admin-port 8181 --outbox-port 8027 --gateway-port 5444 --mail none --yes`, then
`dev/smoke/install_smoke.py` (see its header).

## Requirements

- Docker with Docker Compose
- About 8 GB of free memory for the stack and the frontend dev server

## The stack

| Service | Port | What |
|---|---|---|
| `postgres` | 5434 (host), `postgres:5432` inside | The platform's records: one table (kind, id, JSON data); made-up login `deepdive` / `local-dev-password` |
| (sign-in) | | The dev realm (`dev/keycloak/deepdive-realm.json`) keeps password sign-ins on `deepdive-app`, which the checks use; installations switch them off (`update_realm.py`, unless `APP_PASSWORD_GRANTS=1`). Passwords: 12 characters at least |
| `files` | 8333 | The S3 file store (SeaweedFS); made-up keys in `dev/seaweedfs/s3.json`; the `deepdive` bucket is made by `files-bucket` |
| `keycloak` | 8180 | Sign-in: realm `deepdive` (`dev/keycloak/deepdive-realm.json`, `dev/keycloak/README.md`); admin `admin` / `local-dev-admin` |
| `mail` | 8026 | Mailpit: every email the stack sends (invitations, password resets, notifications, reports) |
| `api-pg` | 5014 | The platform API (`functions/src/api/server.ts`): every route and the live connection (`ws://…/v1/live`) |
| `jobs` | | The job worker (`functions/src/jobs/worker.ts`): what follows changes to records, the upload pipeline, scheduled emails |
| `frontend` | 4200 | The Angular dev server |
| `service-net` | | Holds the network the Python services share (and publishes their ports) |
| Python services | 5001–5012 | Reports, thermal, plant layouts, AI engine, 3D tiling, ... (below) |

```bash
cd dev
docker compose up -d                    # the whole stack
```

First time only, install the frontend dependencies (Angular 22; in a Node 22 container, nothing installed on your system):

```bash
cd frontend
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v "$PWD:/app" -w /app node:22-bookworm npm ci --legacy-peer-deps
```

and the API's, then build it (the api-pg and jobs containers run `functions/lib`):

```bash
cd functions
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v "$PWD:/w" -w /w node:22-bookworm sh -c "npm ci && npm run build:dev"
```

The 3D viewer is a separate web component (`viewer3d/`, current three.js and 3DTilesRendererJS). Build it once, and after
changing it; the build copies it into `frontend/src/assets/viewer3d/` (git-ignored):

```bash
cd viewer3d
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v "$PWD/..:/repo" -w /repo/viewer3d node:22-bookworm sh -c "npm ci && npx vite build"
```

Then open http://localhost:4200 and sign in on Keycloak's page with `tester@example.com` / `local-dev-password`
(owner of the demo organisation). Other made-up users (same password): `reviewer@example.com`, `engineer@example.com`,
`client@client.example` (a client member who may see only the demo client's records).

### Data for a fresh clone

With the stack up (`api-pg` makes the tables when it starts), the made-up base data and demo content go straight into
Postgres and the S3 store:

```bash
docker run --rm --network host -v "$PWD/dev:/dev-root:ro" python:3.11-slim bash -c \
  "pip install -q 'psycopg[binary]==3.2.3' boto3 pillow && python /dev-root/seed/seed.py && python /dev-root/seed/demo_data.py"
```

`seed.py` writes the made-up people's records (with the Keycloak realm's ids), the demo organisation, another one, a
client, plan limits, configuration and a class standard; `demo_data.py` a made-up wind farm
with a turbine and a jacket, their drawings, inspections, images and outlines (the jobs worker makes the findings).
Then the roles as grants (`node lib/identity/migrate-main.js --all`, below) and the profile library
(`dev/seed/publish_profiles.py`, signed in as `platform-admin@example.com`, which must be one of the installation's
operators: the platform-wide routes (library, backfills, standards notices) are the operators', never a fixed account).

## Backend services

Build and start the services that run locally (first build takes several minutes each):

```bash
cd dev
# thermal needs the proprietary DJI SDK copied into services/thermal/plugins first (see services/thermal/PLUGINS.md)
docker compose up -d --build reports thermal-process model-tiler plant-layout
```

| Service | Port | Features | Test |
|---|---|---|---|
| reports | 5001 | Report and daily report PDFs from HTML (WeasyPrint; `functions/src/api/templates.ts` renderPdf) | `dev/smoke/html_reports_smoke.py`, `daily_reports_smoke.py` |
| thermal-process | 5003 | Thermal palettes, temperatures, placing images on plant layouts, the PV, visual and per-image scans | `dev/smoke/thermal_smoke.py <DJI R-JPEG> --cleanup` (never commit sample images) |
| plant-layout | 5006 | PV plant layouts from DXF, KMZ, KML or zipped shapefiles: modules, rows, stations, labels, naming, location | engine: `services/plant-layout/README.md`; app: `dev/smoke/plant_layout_smoke.py` |
| model-tiler | 5012 | 3D model tiling (Obj2Tiles, mago 3D Tiler, already-tiled uploads, external engines) and tile serving with access checks | upload a model on an asset's Models & drawings tab (3D) |

The services share one network (`service-net`), so `localhost` means the same to each of them; the API reaches them
as `service-net:<port>` (`docker-compose.yml`). They keep no records of their own: the API sends each call what it
needs and writes what comes back, so access rules and jobs stay in one place. Long work streams its progress back
(`functions/src/api/streamed.ts`). Because these services trust what a call tells them, they take only calls the API
has signed (`X-DeepDive-Signature`, `functions/src/api/services.ts`, checked by `service_auth.py` in each) with the
shared `SERVICE_SECRET`, which also signs 3D tile passes: a made-up value locally (`dev/api.env.local`
and `docker-compose.yml`). Files go through `files.py` in each service (the S3 store, `S3_*`).

`dev/api.env.local` holds the local services' addresses for the API and the job worker (without it the
code's defaults are the deployed services) and the Keycloak settings. After changing
it, recreate the containers that read it (`docker compose up -d --force-recreate api-pg jobs`).

## The platform

### Platform API

`functions/src/api/` (Express), run as `node lib/api/server.js` by `api-pg`. Every request needs the caller's sign-in
(a Keycloak access token); each route checks what the caller may do (`functions/src/access.ts`, the permission engine
in `functions/src/identity/`). The app reads and changes everything through it: plain routes for changes, and one
WebSocket per tab for what it follows (`/v1/live`: `auth` first, then `sub`/`unsub` topics: an inspection's kinds,
single records, an asset's lists, an organisation's, the caller's own, the dashboard's lists and reference data; each
checked as it is sent, and again every minute).

After changing the API, compile and restart it (it doesn't restart on file changes: a restart drops every live
connection):

```bash
cd functions && npm run build:dev && docker restart deepdive-dev-api-pg-1 deepdive-dev-jobs-1
```

Its data goes through one interface (`functions/src/api/store.ts`), implemented on Postgres (`pg-store.ts`): records by
kind and id, conditions (equal, a list holding, one of, nested fields, null), transactions, and live updates through
`LISTEN`/`NOTIFY`. The store checks:

```bash
docker run --rm --network container:deepdive-dev-service-net-1 -v "$PWD/functions:/f:ro" -w /f \
  -e DATABASE_URL=postgres://deepdive:local-dev-password@postgres:5432/deepdive node:22-bookworm-slim node lib/api/conformance-main.js
```

### Files

`functions/src/api/files.ts` keeps files by path in the S3 store. Records keep files' paths; the API signs a link for
each file as it sends a record (`links.ts`, in 3-hour windows so a file keeps its link and the browser's cache works),
so who may see a file follows who may see its record. Uploads get signed links too: Review's images and videos
(`signed-uploads.ts`: the API claims each file's record, named after its fingerprint, then the job worker prepares it:
thumbnail, medium and JPEG copies, EXIF with decimal GPS, camera and capture, a thermal image's temperatures, a video's
poster frame; `functions/src/media/prepare.ts`), and the other files (`filelinks.ts`: 3D models, plant layouts,
certificates, asset pictures, class images, report templates). Upload links bind the file's size, so the store refuses a
bigger file than the API allowed. Checks: `dev/smoke/files_s3_smoke.js`, `files_api_s3_smoke.js`, `uploads_s3_smoke.js`
(run in the jobs image: it makes a made-up photo and video).

### Sign-in

Keycloak (`dev/keycloak`). The app signs in with OpenID Connect (Authorization Code with PKCE; tokens refreshed a minute
before they expire: `frontend/src/app/services/sign-in.service.ts`) and sends the token to our own servers only
(`auth.interceptor.ts`). The API checks the token's issuer (`OIDC_ISSUER`), keys (`OIDC_JWKS_URL`) and audience
(`OIDC_AUDIENCE`) (`functions/src/sign-in.ts`). Organisations' own sign-in (SSO), MFA and
session limits, SCIM: `docs/IDENTITY.md`. Checks: `dev/smoke/keycloak_signin_smoke.py`, `keycloak_ui_smoke.py`.

### Jobs

Handlers that follow changes to records (`functions/src/jobs/`): a table trigger writes each change to an outbox
(`record_events`) in its own transaction, and the worker hands each to the handlers that follow its kind as pg-boss jobs
(retried when they fail). Handlers work from the record as it is now, so a repeat or an out-of-order run is harmless.
They cover the asset's tags, activity and notifications, findings and annotations, evidence, asset summaries, profile
proposals, findings by PV module, the thermal scan of a new temperature map, usage counters, the upload pipeline and
email; scheduled: the daily summary and the weekly due reminders. The job checks (`GROUPS=evidence` runs one group:
tags, activity, findings, evidence, summaries, thermal, counters, reminders):

```bash
docker run --rm --network container:deepdive-dev-service-net-1 -v "$PWD/functions:/f:ro" -w /f --env-file dev/api.env.local \
  -e S3_ENDPOINT=http://files:8333 -e S3_BUCKET=deepdive -e S3_ACCESS_KEY=deepdive-local -e S3_SECRET_KEY=local-dev-password-s3 \
  -e DATABASE_URL=postgres://deepdive:local-dev-password@postgres:5432/deepdive node:22-bookworm-slim node lib/jobs/jobs-conformance.js
```

## Organisations and access

Records belong to an organisation (`organisations/{id}`; records keep its id in `domain`). Who may do what is the
permission engine's (`functions/src/identity/permissions.ts`): roles granted at a scope of the asset tree, engagements
between organisations, Accountable Owners, qualifications (`docs/IDENTITY.md`). Every organisation is on grants (the
older member roles were retired before 1.0); the seed writes the older shape, so `node lib/identity/migrate-main.js
--all` moves its organisations after seeding. A smoke test that writes its own organisation calls `stack.on_grants`.
Checks: `dev/smoke/access_smoke.py` (as owner, client, outsider, invited engineer and anonymous visitor),
`identity_api_smoke.py`, `roles_api_smoke.py`.

## Tags, findings and dashboards

The API and the job worker keep these derived records in step; the app reads them and changes them through the API:

| Record | Comes from | Function file |
|---|---|---|
| `asset_tags` | labels on drawings (`technical-drawing/{id}/annotations/labels`) and 3D models (`models/{id}/annotations/labels`); people can also add and edit tags | `functions/src/jobs/evidence.ts` |
| `findings` | one per marked defect: made from annotations (classic canvas, AI) or in the review workspace, which edits them directly (shape, class, severity, note, review status, measurements) while `findingToAnnotation` writes the change back into the annotation (revision numbers keep either side from overwriting the other); placed at tags through image-to-label links (`link-images`) or by people; `createdAt` is when first marked (daily reports list each day's findings). AI detections marked wrong go to `ai_feedback` | `functions/src/jobs/findings.ts` |
| `evidence` | one record per image, snapshot, video frame and video (later readings, events, models, documents): its tags (label links + people's choices), what it was taken from, capture time, device, location, narration; findings carry `evidenceId`. The Tags and links panel (canvas and video player) and the Tags page read it | `functions/src/jobs/evidence.ts` |
| thermal (start `thermal-process` for thermal inspections: without it uploads get no temperatures) | temperature maps (`thermal/{imageId}.i16`, °C per pixel, made once per image by the thermal service's `/temperature_map/` with the camera's library: the DJI Thermal SDK, downloaded into the service's image at build time and checked against DJI's own tool by `services/thermal/tests/verify_dji.py`; flyr for FLIR; or a TIFF export; the data set's capture conditions are applied and the parameters used recorded); the hotspot scan against the limits (a tag's own, its profile component's, the inspection's normal range, the profile's) files hotspots as findings to confirm; `rescanThermal` scans again | `functions/src/jobs/thermal.ts`, `services/thermal/utils/temperature_map.py` |
| data sets, saved views | data sets replace folders (stored as `projects/{id}/folders/{dataSetId}`, so existing folders are data sets; one is made for each upload in the review workspace; each has a type of data, `dataType`: RGB images, thermal, videos, X-ray, PAUT / UT scans (`paut`) or other (a new type moves the findings on its images to its method), shown as an icon on the data set (and on its images when not RGB) and guessed from the files (frames and snapshots not counted) and the inspection when not set; add types in `frontend/src/app/review/data-types.ts`); `saved_views` are named filters (an inspection's views for its members and staff, views for all inspections for staff) that the report editor's "+ Sections" builds sections from, with sections per tag, by condition and from the profile's report sections | `frontend/src/app/review/`, `functions/src/api/views.ts` |
| `assets/{id}.summary` | findings and inspections: condition, latest findings, next due, trend | `functions/src/jobs/summaries.ts` |
| due-list emails | asset summaries; weekly (a scheduled job, Mondays 07:00 UTC) and "Email me this list" | `functions/src/jobs/reminders.ts` |
| asset class profiles | Oceans AI's library (`profile_library`, published from `profiles/library/` with `dev/seed/publish_profiles.py`) and each organisation's versions (`asset_profiles`) | `functions/src/api/profiles.ts` |
| standards review | changes inspection teams make to a profile's defect classes become `profile_proposals` for the organisation's standards reviewers (`organisations.standardsReviewers`); accepting one makes a sub-version (v2.1); library updates are merged (`frontend/src/app/models/profile-merge.ts`); each profile's `changePolicy` (open / proposals / locked) says whether teams may also keep classes to an inspection (`inspection_classes`, each counted under a standard class: findings carry `classKey` and `standardClassKey`) | `functions/src/jobs/proposals.ts` |
| comments, notifications, history | `comments` on findings, images, videos, data sets and the inspection (replies, @mentions of the inspection's members and the organisation's staff, resolving), in the review workspace's Comments tab and the inspection's Activity tab; `audit`, written only by the API and the jobs, records who changed what on findings, images and videos, data sets, classes and the inspection (the History tab and Activity); `notifications` (the header bell) for mentions, replies, assignments and changes to findings someone made, was assigned or commented on. Email goes through the `mail` collection, each one or a daily summary as each person chooses (`users.notifyEmail`, default daily): the daily summary is a scheduled job (07:00 London); `POST /v1/admin/digests` sends the summaries now (platform administrator) | `functions/src/jobs/activity.ts`, `frontend/src/app/activity/` |
| PV thermography | solar profiles carry `thermal.pv` (IEA-PVPS T13-10:2018 starting values, edited on the profile page): a data set is scanned as a whole ("Scan data set" in Review; `scanDataSet` sends its maps to the thermal service's `/pv_scan/`, `services/thermal/utils/pv_scan.py`): module surface by smoothness, each image's reference from its normal modules, images off the flight's trend marked, module size from the frame period along rows, abnormalities by pattern (cell, substring, module, string) and ΔT (projected to 1000 W/m² when the data set records the irradiance), filed with their rule and action; the data set keeps the results (`folders/{id}.scan`); other profiles keep the per-image limits scan | `functions/src/api/scans.ts`, `services/thermal/utils/pv_scan.py` |
| Thermal rule sets | the PV thresholds are a named, versioned rule set the organisation chooses: Oceans AI publishes them to `thermal_rule_sets` (`profiles/thermal-rules/`, published by `dev/seed/publish_profiles.py`: the free IEA-PVPS T13-10:2018 values, and an IEC TS 62446-3 template whose values an organisation with a licensed copy enters); the profile page copies one into `thermal.pv` ("Start from a published rule set"), records its source and licence, marks it adjusted when its values differ, and says what keeps an incomplete one from being used (scans refuse it); every finding and data set scan cites the rule set; Scan results can judge a data set again under another rule set from its stored measurements (preview, then apply); Compare warns when two inspections were judged under different ones | `functions/src/rulesets.ts`, `frontend/src/app/models/thermal-rules.ts` |
| PV plant layouts | ground-spread asset classes (solar blocks) open References → 2D on their plant layout: a DXF uploaded there (`plant_layouts/{id}`, the file in `plant-layouts/{id}/`) is read by the plant-layout service: module outlines (inside blocks too; units from the header or the module size), tables and rows (the row gap worked out from the gaps between tables; rows follow the drawing's blocks when they hold whole rows), stations from the module layers, labels in the drawing (block attributes, text beside rows), names by a pattern (`{station}-T{row:03}-M{module:02}` by default; numbering direction, snaking, per station or through the plant, start numbers, strings of N or drawn, and changes by hand on the plan's Select mode or from a CSV, kept as edits found by position), and where it is (coordinate systems that put it under the asset's images' GPS, hints in layer names, or control points for local drawings); the asset's nadir images are drawn on it from GPS and heading. The user checks and changes it (`analysePlantLayout`), then confirms it (`confirmPlantLayout`, `v{n}.json`; an earlier layout becomes replaced). A confirmed layout's names can be changed later: a draft is reviewed while the confirmed version stays in use (`discardPlantLayoutDraft` drops it), and confirming makes the next version. DWG is refused with a request for DXF | `services/plant-layout`, `functions/src/api/plantlayouts.ts`, `frontend/src/app/workspace/plant-layout.component.ts` |
| Images on the plant layout | a data set's nadir images are placed on the asset's confirmed plant layout from Review ("Place on the plant layout" in the data set's menu, followed as background work; `placeDataSet` → the thermal service's `/place_on_layout/`): each image from its GPS and heading, fitted to the modules seen in its temperatures (thermal) or its pixels (visual images: blue or dark, even panels), with the camera calibrated per flight (scale: cameras round their 35 mm equivalent, and panels above the ground look evenly larger; the share of the panels' width seen, for trackers turned or racks tilted; the lens's radial distortion; the gimbal's tilt is recorded, at a stabilised gimbal's 0.1° too small to model), a linear drift term in the flight's correction, overlapping images tied to each other by their ground's pattern (soil, grass, roads; panels left out) so each flight moves as one block and an image that sees a plant edge or road tells the others which row they are on (`ties`, `rowMargin` on the data set's placement), and one GPS correction per flight (images more than 10 minutes apart start another) so that look-alike rows a pitch away don't win; where rows look alike everywhere in view the row rests on GPS, and the image says so. Each image keeps `images/{id}.layout` (pose in layout metres, method snapped / flight / gps / manual / none, confidence, reason, modules in view; images with none are listed by Review's "No panels" filter, from `evidence.panels`, to check and delete) and the data set `folders/{id}.placement`. Review draws the modules over the image (IDs when zoomed in, the module and string under the pointer), and the image can be adjusted by hand (drag, turn, save; `placeImage`, back to automatic); placing again keeps images placed by hand | `services/thermal/utils/layout_place.py`, `functions/src/api/plantlayouts.ts`, `frontend/src/app/review/layout-bar.component.ts` |
| Findings by module, plant map | a finding on a placed image is named by its module (`findings/{id}.module`: id, row, string, station, the module's place in layout metres, the modules it covers, how surely the image was placed; or `outside: true` off the panels), kept up to date when the finding's shape changes or its image is placed again (`moduleOfFinding`, `modulesOnPlacement`); the finding panel shows it. Overlapping images see a defect several times: findings of one class on one module in one inspection are one defect, its main view the one people marked, confirmed or reviewed, else the one nearest an image centre (`views`; the others `duplicateOf`, left out of asset summaries and the plant map, listed on the finding panel). Scans don't file hotspots off the panels (roads, soil, equipment) on placed images, and the PV scan places an unplaced data set first; earlier unconfirmed scan findings off the panels can be removed from the plant map (`removeOffPanelFindings`). The inspection's Plant map tab (assets with a plant layout) shows the whole plant with a data set's placed images under it ("Move these images" drags and turns the whole data set over the plan and places it again from there, `adjustDataSet`, kept as `placement.adjust`, Undo) and the modules with findings coloured by the worst (markers when zoomed out), a module's findings (opening in Review) and those of earlier inspections on the same module; Compare suggests linking findings on the same module as the same defect | `functions/src/jobs/plantmodules.ts`, `frontend/src/app/workspace/plant-map.component.ts` |
| Image scales | measurements are in millimetres without anyone measuring: each image's scale (`evidence.autoScale`: millimetres per pixel of its medium copy) comes from its placement on the plan when placed (`layout.gsd`, the camera calibrated per flight against the modules; about ±3% when fitted to the modules, ±5% otherwise), else from its drone's height above the take-off point and its lens, for images taken within 10° of straight down (about ±10%: heights are from the take-off point, focal lengths are rounded; on a July LASSI flight this read 10% long for the visual camera, 5% for the thermal one). A scale people set by measuring a known length (`evidence.scale`, "Correct the scale" in the measure bar) comes first, and they can go back to the plan's or camera's. Findings keep their sizes with the scale's source (`measurements.scaleSource`, `errorPct`) and are re-measured when the scale changes (placed after upload, placed again); sizes from a scale nobody measured show with "≈", in metres and m² once large. Snapshots and video frames get none | `functions/src/imagescale.ts`, `functions/src/jobs/evidence.ts`, `frontend/src/app/review/geometry.ts` |
| After an upload | an upload in Review starts the data set's preparation on the server (`processDataSet`, followed as background work, each step on `folders/{id}.pipeline`): waiting for the uploaded images' records, then their temperatures (thermal), placing them on the asset's plant layout (when it has one), scanning (thermal). On an asset with a plant layout a temperature map no longer starts the per-image scan: the data set is scanned once placed. A newly confirmed layout places the asset's existing data sets (`placeAllDataSets`). PV scans of placed images go module by module (`services/thermal/utils/module_scan.py`): only the layout's modules are looked at (shrunk for placement error), each against the modules around it, the pattern from the module's outline (cells, a third across its width for a substring, the whole module, several in a row for a string), each module judged once from its best view with the others confirming (`thermal.pv.views`), and images that disagree with the layout flagged; images without a usable placement are scanned as before, images with no modules in view aren't | `functions/src/api/pipeline.ts`, `services/thermal/utils/module_scan.py` |
| Uploads without duplicates | Review fingerprints each file before sending it (SHA-256 of its size and its first, middle and last 64 KB: `frontend/src/app/review/fingerprint.ts`) and asks which are in the inspection already (`checkUploads`: by data set, and in other inspections of the asset); the person uploads the new ones, or all anyway (copies under names of their own). Files are stored as `{projectId}_{fingerprint}`, so their record `images/{projectId}_{fingerprint}` (videos the same) is made once by the upload trigger (`claimUpload`, a transaction): a retry, a second tab or another person sending the same file adds nothing, and an interrupted upload is resumed by choosing the same folder again. Images uploaded twice before fingerprints are found by "Find duplicates" in a data set's menu (`findDuplicates`: by fingerprint, else file name, capture time and size; the copy with findings, reviewed, or the first uploaded is kept) and selected for deleting | `functions/src/api/uploads.ts`, `frontend/src/app/review/fingerprint.ts` |
| Thousands of images | placing and scanning a data set run in second-generation functions (`LONG` in `functions/src/http.ts`: up to an hour, 2 GiB) that call the services with as long a timeout; the thermal service reads each image as it is needed, several ahead in threads (`Prefetch`), never holding a data set's maps at once, keeps each image's state compact (bit-packed module surface, small ground pattern, half-precision scores), ties each image to at most 8 neighbours found on a grid and solves the ties sparsely, and streams how far it has got back to the API, which writes it to the data set (`progress: {text, at}`, `functions/src/api/streamed.ts`; shown in the background tasks and under the data set). A dropped browser connection doesn't fail a task: it keeps following the data set. Measured on made-up flights: the engine alone (`services/thermal/tests/scale_place.py`) places 2,500 images in 189 s and 1.45 GB, every one within 0.15 m; through the functions and the service with every map read from storage (`dev/smoke/scale_smoke.py 400`), 114 ms an image to place and 184 ms to scan module by module, so a 2,000-image flight takes about 10 minutes and the hour holds about 10,000 images in one data set | `services/thermal/main.py`, `services/thermal/utils/layout_place.py` |
| Deleting assets and inspections | by the person who created it or an owner or admin of its organisation, and only while nothing has been added (inspections made before `createdBy` was recorded count their owner as creator): an inspection with images, videos, findings, reports, documents or daily reports can't be deleted (data sets, classes and team don't count); an asset can't while it has 3D models, drawings, a plant layout or an inspection holding data, and takes its empty inspections with it. The Delete section on the details pages appears only for those who may delete; when it is disabled it says under the button what data is in the way and where (data sets, report titles, the inspection holding it, with a link). Records are marked deleted, not removed, and the organisation's allowance is given back; the browser can't delete these records directly | `functions/src/api/deletion.ts`, `frontend/src/app/workspace/delete-record.component.ts` |
| Background work | long work carries on while people move around the platform: the top bar's indicator spins with a count, its panel lists each task with progress or result (Open goes to it), and a pop-up says when each is done or failed. Work done in the tab (inspection uploads, reading temperatures) asks before the tab closes and shows as stopped after a reload; server work (reading a plant layout DXF, tiling a 3D model, scanning a data set) is followed through its record, also after a reload. New long operations go through `TasksService` (`start`, `follow`) | `frontend/src/app/services/tasks.service.ts`, `frontend/src/app/shared/background-tasks.component.ts` |
| inspection methods | each defect class applies to one or more methods (`methods`: visual, thermal, X-ray, UT, PAUT, PEC; set in profiles and on the Defect classes tab, guessed from the name when unset); each type of data belongs to a method (RGB and video: visual); the review workspace offers only the classes of the shown item's method (thermal images: thermal classes, Hotspot first) and flags findings whose class doesn't fit ("Class doesn't fit"); findings record `method`; Compare and the asset overview show condition per method; changing a class's methods is proposed to standards reviewers like other class changes | `frontend/src/app/models/methods.ts`, `functions/src/methods.ts` |
| comparing inspections, same defect | the inspection's Compare tab: the whole inspection (findings by condition and class, the change at each tag: new, worse, better, cleared, not inspected) and tag by tag (both inspections' images at a tag, zoomed together); findings linked as the same defect share `defectId` (the earliest finding's id) and point to the one before (`sameAsId`), written only by `linkSameDefect`, which checks access and keeps chains in inspection order; a finding's defect history shows the chain and how it changed; drawings and 3D models side by side with each inspection's condition at the tags placed on them, and each inspection's own 3D models (photogrammetry, scans: `models.projectId`, set with "From inspection" when adding a model or on the model) moving together (`dd-model-viewer` getView / setView / view-change) | `functions/src/api/defects.ts`, `frontend/src/app/compare/` |
| deleting tags, drawings, models | only through `deleteAssetItem` (the rules refuse direct deletes), refused while findings, linked inspection images, tags inside a tag, or tags placed on a drawing or model depend on it; `assetItemUsage` says what is linked | `functions/src/api/deletion.ts` |

Backfills for data from before these existed (the installation's operators only): `POST /v1/admin/backfill/evidence`
(`{ projectId? }`), `…/findings`, `…/label-tags`, `…/summaries`, `…/views` (report groups become saved views of the
same images) (`functions/src/api/admin.ts`): safe to run again (a second run changes nothing; `admin_api_smoke.py` runs
each twice; run `dev/seed/publish_profiles.py` first, it makes the administrator's account).

2D drawings can be images or DXF files; the data map uses image drawings, and for an asset with a confirmed plant layout
the layout itself, as one of its 2D drawings (in the drawing menu as the plant layout; shown first unless an image
drawing is the baseline): its modules coloured by their findings, a plant tag's modules (station, tracker, table,
junction box, string, module) outlined when it is chosen, a module picked selecting its own tag or its table's
(`frontend/src/app/models/plant-tags.ts`). Tags are placed on it by hand too (Place a tag: point or area), for what the
layout doesn't hold (inverters, combiner boxes, a weather station, a zone): labels in layout metres kept on the layout
(`plant_layouts/{id}/annotations/labels`, written through the API, `POST /v1/layouts/:id/labels`,
`functions/src/api/layouts.ts`), so they stay put when a new version replaces it; the list marks them "On layout"
and the layout's own tags "From layout". An area drawn on it holds the modules inside it: the findings on them are at
the area's tag (`findings/{id}.module.areas`, kept up to date when the area is drawn, moved or removed:
`areasOnLayout` / `jobs/plantmodules.ts` areasChanged). A new version of the layout that no longer has a table moves
the tags made by hand under it up to the nearest part that stays (listed under the naming panel's counts). A tag made
twice (by hand, then by the layout's structure) is merged from its card, "Merge into…" (`POST /v1/tags/:id/merge`,
`functions/src/api/tags.ts`: its placements, findings, images and the tags under it go to the other; never by name
automatically; not a tag from the layout, which the next build would make again). Older 3D models (tiled by the
retired generate-3d service) can no longer be shown; new 3D models are tiled locally (below).

## 3D models

New 3D models go through `services/model-tiler` and are viewed in `<dd-model-viewer>` (the Cesium viewer for older
tiled models was removed 2026-11-27). The contract between them is the output format, not the engine:

- Upload a GLB, a zip of OBJ + MTL + textures, or an already-tiled model (`.3tz`, or a zip with `tileset.json`).
- The tiler picks an engine (or the person does): `passthrough` (small GLB, shown as is), `pretiled`, `obj2tiles`,
  `mago`, or an external engine registered in the record `configuration/tiling` (`engines: [{id, title, url, secret}]`,
  contract in `services/model-tiler/engines.py`).
- The output (OGC 3D Tiles 1.0/1.1, or one GLB) is stored as one `.3tz` archive per version under `tilesets/{modelId}/`
  and served by the tiler at `/tiles/{modelId}/{version}/{path}` after checking the person can see the asset.
- The viewer streams tiles by level of detail with a memory budget, so large models load progressively as you zoom.

- The tiler checks that every file a tileset points to was written; an incomplete result fails the job instead of
  showing a broken model.
- After the engine, the tiler makes the result light to stream (`services/model-tiler/optimise.py`): a coarse first
  view of about 100k triangles replaces a heavy root tile (with its error measured, so detail loads as you zoom in),
  and every tile is compressed with gltfpack (meshopt). On a 2.8M-triangle CAD model this took the stored tileset from
  252 MB to 47 MB and the first view from 135 MB to 1.6 MB.
- The viewer shows coarser tiles while detail loads (`loadAncestors`), so areas coming into view are never empty.
- Tiles are served with one read each; the tiler keeps a local copy of each tileset it serves (`ARCHIVE_CACHE_DIR`)
  and recently served tiles in memory. The tiler container is limited to 5 GB locally (`MODEL_TILER_MEMORY`).

Which engine for what (from the bake-off in `dev/bakeoff/`, on real photogrammetry models):

- **Obj2Tiles is the default.** It splits a mesh into a tile tree, so the fitted view of a 2M-triangle building
  downloads 40 MB of 162 MB and zooming in fetches only the sharper tiles nearby. It needs about 1.3 GB of memory per
  million triangles while tiling, and OBJ input.
- **mago 3D Tiler** suits many separate objects (city or BIM models). On a single mesh it makes one chain of detail
  levels, so the browser still downloads the whole model; its photogrammetry mode did not finish in 45 minutes on 2M
  triangles. Give it at least 7 GB of Java heap: with less it reports success but leaves tiles unwritten.
- A model of 20M triangles needs a tiling machine with about 32 GB of memory (or an external engine).

## Stop

```bash
cd dev && docker compose down
```

Postgres keeps its data in `dev/postgres-data/`, the S3 store in `dev/files-data/` (both git-ignored).

Memory: WSL gets half the machine's memory unless `%USERPROFILE%\.wslconfig` says otherwise. VS Code's extensions
in WSL can use 8-9 GB on their own; with the stack, the Angular dev server (~2.5 GB) and a tiling job (up to 4 GB,
`MODEL_TILER_MEMORY`) that can be more than 16 GB, and WSL then hangs rather than failing cleanly. The S3 store needs
at least 1.5 GB (`mem_limit` on `files`): with less it is stopped during large copies.

## Smoke tests

`dev/smoke/*_smoke.py` check the platform end to end against this stack: the API, the jobs, the services and, with a
headless browser, the app. Run them all, or some by name, with:

```bash
dev/smoke/run.sh                     # every smoke, one at a time; results in /tmp/deepdive-smoke/RESULTS.txt
dev/smoke/run.sh thermal pv_scan     # only these
```

It runs them in one Playwright container with the mounts and packages they use, the few that start containers
themselves on the host (in a virtual environment with their packages), those with their own script through it (the
Edge smokes through `dev/smoke/edge_run.sh` with a real gateway, report import with a stand-in language model,
support requests with the download service's stand-in), and skips, with the reason, those that need something a
plain run can't give (a trial installation, a 3D model file, sample photos not under `~/bakeoff-data`). Each smoke's header has its own
`docker run` line, to run it alone. Each makes made-up data and removes it.

For example, `signin_smoke.py` signs in with a headless browser and checks that no request goes to a Google or
Firebase backend. `standards_smoke.py` runs through standards review and `inspection_smoke.py` through the inspection
page: scope and documents in Details, and the Daily reports tab (crew and hours, safety, the day's findings; an
inspection without a daily report template gets the organisation's default). `evidence_smoke.py` covers tags and links: an image, a finding, a snapshot and a video put
at tags, a tag opened from an image, and the tag's images and videos (needs the evidence backfill run first).
`canvas_smoke.py` covers choosing a finding's severity from its class's levels. The classic image screens are
retired: an inspection opens on Review and old image links (`/projects/:id/images/:imageId`) open there. `review_smoke.py`
covers the review workspace (the inspection's Review tab): drawing, editing, moving, measuring and deleting
findings, AI detections, the classic canvas staying in step, review status, snapshots, a tag's history and videos
(needs the findings and evidence backfills run first). `convergence_smoke.py` covers the filter bar and saved
views, uploads into data sets (named, moved, deleted), actions on several items, running the AI on chosen images
(the engine request is intercepted), report sections from the data and converted report groups, and the classic
screens without Link Label, Locations and report groups. `thermal_review_smoke.py` covers thermal in the review
workspace with a made-up temperature map: the scan and its limits, confirming, palette and scale, the temperature
under the pointer, hotspots drawn by hand, capture conditions and the camera list. `video_frames_smoke.py` covers videos and their captured frames: the player's own controls (one progress bar marking where frames were taken; frame steps, speed, full screen with the overlay), the
frames' tags and findings drawn over the video while it plays past them, and the video's details listing them (it makes
its test video with ffmpeg from the `imageio-ffmpeg` package inside the test container: add `imageio-ffmpeg` to the
`pip install`). `background_tasks_smoke.py` covers background work (an upload carried on elsewhere, a DXF read on the server, both after a reload; mount `services/plant-layout/tests` at `/plant` and add `ezdxf==1.3.4`). `deletion_smoke.py` covers deleting assets and inspections (creator or organisation owner/admin, only while empty, refused otherwise). `plant_layout_smoke.py` covers PV plant layouts (names for reports and tags built on confirming, a customer's spreadsheet read with its columns guessed from French headings and matched by the drawing's table names; the asset's tag tree: the plant's tags folded, a station opening on its tables, a table on its modules from the layout, a module found by name and opened on the plant map; a made-up plant uploaded, read, renamed from its labels, confirmed, renamed with the naming tools as version 2, then replaced by a local-coordinates copy placed by control points; mount `services/plant-layout/tests` at `/plant` and add `ezdxf==1.3.4 pyproj==3.7.1` to the `pip install`). `scale_smoke.py N` places and scans a made-up flight of N images (default 400) through the real path and reports the time per image (no browser). `upload_duplicates_smoke.py` covers uploads without duplicates (real files uploaded in Review, some again with new ones, one again on purpose, the same file sent past the check, old duplicates found; add `numpy opencv-python-headless==4.10.0.84` to the `pip install`). `upload_sorting_smoke.py` covers uploads sorted by camera (a made-up dual-camera flight folder dropped whole: a thermal and a visual data set, paired, each image with its camera and capture, zoom images brought in with the visual ones (marked zoom, listed under their capture's row, outlined on and opened from its wide image's strip, and back), thermal actions only on the thermal data set; thermal-sized images without camera names alone: one thermal data set; each data set's camera from the images' metadata; add `numpy opencv-python-headless==4.10.0.84 pillow` to the `pip install`). `inspection_types_smoke.py` covers the new inspection page by kinds of inspection (repeat the last, the profile's inspection types from the library, custom; a name from the kind and month; a date range; created as a drone blade inspection and shown so on the asset; methods and thermal settings on its Setup page; needs the library published with `dev/seed/publish_profiles.py`). `equipment_smoke.py` covers the equipment register (a camera added from a template with its serial, calibration and certificate, and a drone; a new inspection listing the camera, flagged out of calibration; uploaded images linked to it by their serial, with its calibration shown; an unknown camera offered to the register, prefilled; the drone ticked on a data set by hand; a report's Equipment used section listing them with serial, data sets, sensors and the calibration on the inspection's date; then the drone retired; add `numpy pillow` to the `pip install`). `standards_smoke.py` adds the library version after the latest and removes only that one. `capture_view_smoke.py` covers one entry per capture in Review (a made-up dual-camera flight listed once per capture, marked T+V; the Thermal / Visual / Side by side switch, the list following it; side by side marking on one image and swapping with a click; a capture's findings counted together, split by camera on hover, and all listed in Details (this image's, then its twin's, which open the twin); deleting a capture deletes both its images; add `numpy pillow` to the `pip install`). `twin_placement_smoke.py` covers a dual camera's flight placed on the plant layout (a made-up visual and thermal data set, paired, the thermal camera aimed 30 cm off: both prepared at once, the thermal one waiting for the visual one; each thermal image from its twin and the aim measured; no browser, mounts and `pip install` as for `pipeline_smoke.py`). `side_coverage_smoke.py` covers side by side with a dual camera's flight placed on the plant layout (a made-up thermal flight and its wider visual twins, paired and placed: a visual image lists every thermal image at least half inside it, its twin first, as many as the placements say, in a strip under the thermal image (and the visual images over the thermal one in a strip under the visual image: each camera's strip under its own image), each titled shortly with the whole in a tooltip; one chosen changes the image above the strip: a thermal one beside the same visual image, which stays open, a visual one beside the same thermal image; a neighbour's finding counted in the strip; Align to the plan turns each image and the strip's thumbnails by their heading and is remembered; a thermal image, on its own or side by side, lists every visual image overlapping it even partly (its twin first, then by how much of it each covers, "all" for those covering it whole), each one's part of the thermal image outlined and numbered V1, V2… on it, and one chosen from the strip or the image shows beside it; an unplaced capture shows its twin only; mounts and `pip install` as for `visual_scan_smoke.py`). `visual_scan_smoke.py` covers the visual module scan (each image keeping its alignment to the modules; a made-up visual flight over a made-up layout, plants over one module and a white patch on another: both filed once from Review's Scan data set, as Vegetation and Visual anomaly to classify, with why the scan filed them; mounts and `pip install` as for `pipeline_smoke.py` plus playwright; it clears what an interrupted run left); the engine itself has `services/thermal/tests/test_visual_scan.py`. `thermal_bands_smoke.py` covers solar thermography with the inspection's own severity bands (a profile without a PV rule set over a made-up layout and drawing extract: the PV scan used, a hot cell Safety-relevant, a warm module Monitor, hot ground not judged, an inverter station over 45 °C filed as equipment; mounts and `pip install` as for `pipeline_smoke.py`). `image_scale_smoke.py` covers automatic image scales (made-up drone images: a straight-down one scaled from its height and lens, a tilted one not; its finding measured, then re-measured once placed on the plan; Review's Scale line and measure bar saying where the scale comes from; a known length correcting it and back to the plan's; add `pillow` to the `pip install`). `orphan_findings_smoke.py` covers findings going with their images (a deleted image's findings deleted; findings left on images deleted before don't block deleting an emptied inspection, and `dropOrphanFindings { projectId }` sweeps them (and findings of annotation polygons no longer there); no browser, run with `python3`). `review_delete_smoke.py` covers deleting images in Review (a few chosen in the list, with the selection's bar above the list; the one being looked at, from its Details panel). `pipeline_smoke.py` covers the preparation after an upload (waiting for temperatures, placing, the module scan: a hot cell filed once on its module from its best view; a confirmed layout placing another inspection's data set; no browser, mounts and `pip install` as for `layout_placement_smoke.py` without playwright); the module scan itself has `services/thermal/tests/test_module_scan.py`. `plant_structure_smoke.py` covers a PV plant's structure and naming as tags (a made-up two-station plant and customer spreadsheet: every module named in the customer's columns, PDT, BJ, string, tracker, table from the drive, module from the north end, by the EXOSUN rule; the physical and electrical tag trees; unmatched lines reported; the AMPEX rule; the spreadsheet removed; a finding on a placed image named and tagged, its module given its own tag; linking findings as one defect, refused for one method or different modules or without access; no browser, run with `python3`). `tags_api_smoke.py` covers the layout label and tag merge routes (a tag placed on a plant layout and taken off, refused for someone outside or not signed in; a tag made twice merged with its placement, finding, image and child tag; not a layout's own tag, nor into a tag inside it; no browser). `solar_data_map_smoke.py` covers a solar asset's Tags & data map and overview on its plant layout (a made-up two-station plant and spreadsheet built into tags; the plant layout as the 2D drawing; the module with a finding coloured by its condition; a station, tracker, table and string showing their modules; a module picked selecting its own tag, else its table's; a point and an area placed by hand with the mouse, shown, picked and taken off again; no `pip install` beyond playwright). `plant_map_smoke.py` covers findings by module, the plant map (coloured by all, thermal, visual or both methods' findings; its findings in Excel, the numbering rule on top and the customer's columns A–G first, those not on a module on a sheet of their own; add `openpyxl` to the `pip install`), a hot spot and a visual finding on its module linked as one defect from the module card (counted once on the plant map and in Excel, shown in Review's finding panel, also on the defect's other views) and unlinked and the module card (a made-up flight with a hot cell scanned before it was placed, a scan finding on bare ground, the plant map, the module card (its findings by method, its best thermal view cut out, no visual view for a thermal flight, opened from Review's finding panel), removing findings off the panels; mounts and `pip install` as for `layout_placement_smoke.py`). `layout_placement_smoke.py` covers images on the plant layout (a made-up layout and flight placed from Review, the overlay and module under the pointer, adjusted by hand, placed again, back to automatic; mount `services/thermal` at `/thermal` and add `numpy pyproj==3.7.1 opencv-python-headless==4.10.0.84` to the `pip install`; the engine itself has `services/thermal/tests/test_layout_place.py`). `pv_scan_smoke.py` covers PV thermography (a made-up flight scanned from Review, judged again under other rule sets, and the profile page's rule set; add `numpy` to the `pip install`); the engine itself has `services/thermal/tests/test_pv_scan.py` (run in the thermal service's image). `compare_models_smoke.py` covers comparing on drawings and models (it makes a small cube model and tiles it with the local tiler). `compare_smoke.py` covers comparing inspections: the summary, tag by tag with zoom together, linking the same defect (a suggestion, and one chosen on each side), the defect history and unlinking. `activity_smoke.py` covers comments
(mentions, replies, resolving), assigning a finding, notifications and the history. All clean up after themselves.

Restart the services' network with `dev/restart-services.sh`: the backend services share `service-net` and lose
their network when it is recreated (the thermal service then stops answering, so Read temperatures fails); the script
recreates the ones that were running.

Snapshots and video frames in the review workspace are cut in the browser from the stored image or video, so the
S3 store must allow the app's origin (CORS) in a deployment; the local one allows any.

## How the local configuration works

- `frontend/src/environments/environment.local.ts` holds local-only values (safe to commit): Keycloak's realm and
  client and the API's address (`keycloak`), and the services' addresses. The Angular `local` configuration
  (`npm run start:local` / `build:local`) swaps it in for `environment.ts`.
- `scripts/ensure-env.js` creates the git-ignored `environment.ts` / `environment.prod.ts` from the example on a
  fresh clone so the build works without real keys.
- The API and the job worker read `dev/api.env.local` (above).
