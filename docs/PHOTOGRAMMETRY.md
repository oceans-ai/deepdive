# Photogrammetry (step C)

People build a 3D model from an inspection's photos. Agreed 2026-11-13: OpenDroneMap (ODM) first, behind our own
engine interface, with a bake-off on public open-licence data sets before step D.

| Slice | What | State |
|---|---|---|
| C1 | The photogrammetry service (ODM unmodified, our engine contract), the `reconstruct` work kind, the API, the bake-off script | Done |
| C2 | Build a 3D model from a data set in Review; progress and quality report on the model | Done |
| C3 | The bake-off: ODM's GPU build, COLMAP and GLOMAP camera solving on an orbit, settings per capture; structure models open facing the structure | Done |
| C4a | Cameras from Pix4D (OPF), Agisoft Metashape (XML) and RealityCapture/RealityScan (COLMAP) read into one camera format, ODM's too; matched to a data set's photos | Done |
| C4b | A model built elsewhere gets its camera file: read, matched to a data set's photos, put in the model's frame | Done |
| C4c | Ground control for our builds: a gcp_list.txt or a table, checked before queuing | Done |
| C4d | Service accounts: scripts calling the API with client credentials (docs/SERVICE-ACCOUNTS.md) | Done |
| C5 | Findings marked on photos put on the model through the cameras (the base for step D) | Done |

## How it works

```
Review › data set menu › Build a 3D model (capture, detail)
   │ POST /v1/inspections/:id/reconstructions
   ▼
platform API (functions/src/api/reconstructions.ts)
   │ a model record (projectId: the inspection; reconstruction: queued) and a `reconstruct` task (heavy, pool photogrammetry)
   ▼
work runner (functions/src/work) ── signed job ──▶ photogrammetry service (services/photogrammetry)
   │                                                 photos fetched from the store, the engine run, outputs written
   │                                                 under models-source/{model}/reconstruction/
   │ ◀── reports (processing: step and percent; ready; failed), with the job's own token
   ▼
ready: the model's source is the textured mesh (mesh.zip) ──▶ the tiler (tile-model) ──▶ the viewer
```

- **Who may:** people who may change the inspection, on an asset whose kind has 3D models switched on. Clients and
  others who can see the asset see the model and its files.
- **What it takes:** a data set's JPEG and TIFF photos (visual data sets), 5 to 3,000 at a time, and optionally
  ground control (C4c, below).
- **Several data sets (2026-11-17):** each upload makes its own data set, so one flight uploaded in parts, or a whole
  inspection, can be built as one model.
  - Review's Build form lists the inspection's other data sets of the same kind, with "All of them" to tick every one.
  - API: `dataSets: [paths]`, or `all: true` for every data set of the first one's kind. Visual and thermal photos
    don't mix in one model (refused); at most 50 data sets.
  - Their photos go to the engine together, named uniquely across the sets (a second upload's DJI_0001.JPG becomes
    DJI_0001_2.JPG) in the same order every time. Findings marked on any of them are placed on the model through those
    names (model-findings.ts `photosOfSets`).
  - The model keeps `reconstruction.dataSets`, and `dataSet` (the first) as before.
  - A thermal data set paired with a visual one still gets its photos placed from their twins, set by set.
  - Tested by dev/smoke/multiset_build_smoke.py (11 checks: the public Brighton sample split into two uploads named
    alike; built from the screen, 18 of 18 photos placed; a finding on the second upload placed on the model).
- **Settings:**
  - capture: *a mapping flight looking down* (an orthophoto too) or *around or along a structure* (no orthophoto,
    and no 2.5D height-map mesh: round a tall structure it is useless and can take hours);
  - detail: Fast (photos at 2,000 px on their long side, a first look), Standard (3,000 px), High detail (as taken).
    The photos keep their EXIF and ICC profile; ground control's pixel positions are scaled with them
    (`services/photogrammetry/prepare.py`).
- **Limits:** one build at a time per service instance (photogrammetry takes most of a machine). The container's
  memory limit (`PHOTOGRAMMETRY_MEMORY`, 6 GB on the dev stack) stops a job that needs more instead of the machine.
  The work queue's heavy class decides who goes next (step A).
- **Memory:** texturing holds every photo at once, so memory grows with photos × their size: 172 photos at 12 MP ran
  out at 6 GB even with one thread; at 2,000 px they need under 5 GB. So the presets shrink the photos, the engine's
  threads follow the memory it may use (about one per 2 GB), and a job that still runs out carries on once from the
  stage that failed with one thread, before saying it ran out of memory.
- **Thermal models:** a thermal data set builds a model of its own, textured with the thermal photos' colours. Dual
  cameras often write the position only on the visual image (senseFly's Duet T: `name.JPG` visual with GPS,
  `name_THM.JPG` thermal without), so for a thermal data set paired with a visual one the API sends each photo's visual
  twin and the service places photos without GPS where their twin was (`services/photogrammetry/positions.py`, ODM's
  `--geo`; only the twin's first 256 KB are read). Small photos (640 × 512) have their features found at full size.
  The model says how many photos were placed from their twins.
- **Photos checked before a build** (`POST /v1/inspections/:id/reconstructions/assess`, services/photogrammetry/assess.py):
  the Build form looks at 24 photos and the one taken after each (their originals, looked at 1,024 px across; a few seconds plus their download) for detail
  (SIFT features: under 500 is a plain photo, such as white paint or overcast sky) and overlap (features neighbours share,
  geometry-checked). Mostly plain or little shared: *a decent model is unlikely: it needs better pictures*, with how to
  take them, and the button says *Build anyway*. Calibrated on known builds: DTU's Nordtank 2017 blade close-ups (94 %
  plain: built, but a blob of far fields) against its 2018 flight, a flare, a rooftop, Sheffield cross, Brighton beach
  and Flatås facades (0-17 % plain). Thermal photos are always plain by this measure (placed from their visual twins): only a warning.
- **Photos without GPS** (fewer than half carry a position, and no ground control or twins): OpenSfM would match every
  photo with every other, hours for a few hundred. Instead each is matched with the 30 either side in flight order
  (file-name order, ODM's `--matcher-order`) and its 20 most alike photos (OpenSfM's `matching_vlad_neighbors`,
  written into ODM's OpenSfM config before matching, as ODM has no switch for it). Order alone left a 398-photo
  turbine flight in 6 pieces (the passes over one blade at different times never met); with the look-alikes, one
  piece of 397, in 34 minutes. The model has no scale or north: its frame is the reconstruction's own.
- **Running out of memory** is told by the container's own count of processes killed for memory (cgroup
  `oom_kill`), not only by ODM's words: OpenMVS killed while making the dense point cloud leaves ODM saying "strange
  values in the reconstruction". The dense point cloud's memory follows the photos' size and the density asked
  for, not the threads, so there the retry builds it one step less dense (the photos, texture and orthophoto keep
  their detail; the model says "point cloud less dense to fit the memory"); at other stages it retries with one
  thread.
- **Big builds on a dev machine:** `dev/big-build.sh on [GB] [--no-app]` stops the services a build doesn't need and
  gives the photogrammetry service the memory then free (less 3 GB); `dev/big-build.sh off` puts everything back.
  On the dev machine (WSL at 26 GB) that is 13 GB. A rooftop survey (275 photos of 20 MP, 15 ha, customer data kept
  on the machine): Fast at 6 GB 5.9 cm per pixel in 11 min; Standard at 13 GB 4.4 cm per pixel in 37 min (photos at
  about 2,600 px, the dense point cloud still lowered to low density: medium needs more than 13 GB for this set).
  Close up the two look much alike: on flat roofs from a mapping flight the orthophoto, not the mesh, is the result
  to work from.
- **Cancel:** cancelling the task stops the engine (the service kills its process group) and the model says
  "Cancelled".

## What a built model carries

`models/{id}.reconstruction`:

| Field | What |
|---|---|
| status, step, percent | queued, processing (ODM's stage in words: finding the cameras, the dense point cloud, the mesh, texturing…), ready, failed |
| quality | photos given and placed, matched points, reprojection error (px), ground sample distance (cm per pixel), area (m²), ground control error (m), time, engine, settings |
| cameras | `cameras.json` (the platform's camera format, below) |
| files | quality report (ODM's PDF), orthophoto (GeoTIFF, mapping flights), point cloud (LAZ), the raw reconstruction |

The cameras are what C5 and step D build on: with them a finding marked on a photo can be placed on the model.

**Upright.** OpenDroneMap's mesh stands with z up: exactly so when the photos carry GPS or the build has ground control
(its frame is a map grid), roughly so without (the photos' own average up). Obj2Tiles takes an OBJ's y as up, so a
built model opens with up −y (`MESH_Z_UP_AXIS`, `functions/src/mesh-axes.ts`); its first view (`view`, in the mesh's
frame) is turned into the tiles' frame (x, −z, y) by the 3D view. A turbine fitted to a model without GPS levels it
exactly (`docs/BLADES.md`). The Up control stays for anyone who wants another way up.

## The camera format (C4a)

One format for every model's cameras, whoever built it (`services/photogrammetry/cameras/model.py` has the full
definition):

```json
{"version": 1, "source": {"software": "Agisoft Metashape", "format": "agisoft-xml"},
 "frame": {"crs": "EPSG:32648", "offset": [366498, 149250, 0]},
 "lenses": {"0": {"model": "brown", "width": 4000, "height": 3000, "fx": 3101.75, "fy": 3100, "cx": 2012.5, "cy": 1491.75,
                  "skew": 0.4, "k1": -0.08, "k2": 0.11, "k3": -0.03, "k4": 0.004, "p1": -0.0011, "p2": 0.0007}},
 "cameras": [{"image": "IMG_0001.JPG", "lens": "0", "position": [-20.1, -10.3, 60.2],
              "rotation": [[1, 0, 0], [0, -1, 0], [0, 0, -1]], "geo": [103.7998, 1.3499, 80.0]}],
 "notes": ["1 photos were not aligned in Metashape"]}
```

- **frame:** crs coordinates = position + offset (an OPF frame that isn't isometric or is left-handed also carries
  `scale` and `swapXY`). `crs: null` is a local frame (COLMAP, an unreferenced project); `georef.fit_to_earth` places
  one from the photos' GPS as `frame.toEarth` (a similarity to UTM, with how far the GPS sits from it).
- **rotation:** world to camera, rows first; camera axes x right, y down, z forward (OpenCV, COLMAP, OpenSfM).
- **pixels:** (0, 0) is the top-left pixel's corner (COLMAP, OPF and Metashape agree).
- **lenses:** `brown` (k1–k4 radial, p1/p2 tangential in OpenCV's order, skew) or `fisheye` (equidistant, then the
  same terms: OpenCV's fisheye model, Metashape's equidistant fisheye).

| Software | Export | Reader | Notes |
|---|---|---|---|
| Pix4D (PIX4Dmatic; PIX4Dmapper 4.8+) | Project as OPF | `opf.py` | the OPF specification (CC BY 4.0), checked against Pix4D's pyopf; omega-phi-kappa from the image's right-up-back axes; perspective lenses (Pix4D fisheye and spherical not yet) |
| Agisoft Metashape | Export Cameras › Agisoft XML | `agisoft.py` | the manual's appendix D: fx = f + B1, skew B2, cx/cy from the centre, P1/P2 swapped to OpenCV's order; frame and equidistant fisheye sensors; chunk transform to ECEF, then the model's UTM zone; components (Metashape 2) tried both ways and the one that agrees with the photos' GPS kept |
| RealityCapture / RealityScan | Export Registration › COLMAP | `colmap.py` | text or binary; also COLMAP itself and Metashape's COLMAP export (before 2.3.0 build 21778 that export had p1/p2 swapped: `swap_p`); local frame |
| OpenDroneMap (our builds) | — | `opensfm.py` | OpenSfM's reconstruction in ODM's UTM frame less the offset in coords.txt |

Refused with a way forward: Pix4Dmapper's camera text files (export OPF), RealityCapture's XMP files (export
COLMAP), BlocksExchange XML (export Agisoft XML or COLMAP), COLMAP's rational lens model. XML is read with
defusedxml (no entities).

**Matching to photos** (`cameras.match`): by file name in any folder and any case, else by the name without its
extension (Metashape labels cameras without one); a name two photos share, or two cameras on one photo, is not
guessed. `keep_matched` renames the cameras to their photos and says in notes what was left out.

**In a UTM frame cameras are within a pixel, not exact:** UTM's east and north carry the grid scale factor (0.9996
at the central meridian, more away from it) and heights don't, so no rigid camera fits the frame exactly; a mesh
exported in UTM has the same stretch. In a local or projected-isometric frame the readers are exact.

**Checked:**

- `dev/smoke/camera_formats_smoke.py` (36 checks): made-up scenes written as each software writes them, projected
  with its own published formula: Metashape (manual), OPF (Pix4D's), COLMAP (text, binary; three lens models).
  Same pixels within 0.0001 px, or within 1 px in UTM (0.36 px in the test). Also matching, placing from GPS, and
  refusals.
- Real outputs of the public Brighton beach set (`dev/bakeoff/cameras_check.py`): ODM's cameras against OpenSfM's own
  projection, within 0.006 px; a COLMAP reconstruction's own points reprojected at a median of 0.81 px, as COLMAP's
  own error (0.93 px mean); its text and binary files read the same.
- A real Pix4D OPF export (Pix4D's Rivaz demo, 101 photos, Swiss LV95; kept on the dev machine): all 101 cameras
  matched to their photos; Pix4D's own matched points (its calibrated tracks) land a median of 0.51 px from where
  Pix4D saw them, the 47 hand-clicked tie points 0.50 px (Pix4D's own fit). The tracks' glTF node matrix is only the
  z-up to y-up turn for viewers: the points are in the processing CRS as stored.
- Not yet against real Metashape or RealityScan exports (none to hand): to do when one comes.

`python -m cameras <file or folder> [--photos folder]` (in the photogrammetry image) prints the cameras.json.

## Findings on the model (C5)

A finding marked on a photo is put on the model through the photo's camera: from the camera, a ray through each point
of the finding's shape, and where it first meets the mesh (`services/photogrammetry/findings_place.py`; trimesh with
rtree). Shapes are drawn on the photo's medium copy (about 1,280 px): their pixels are scaled to the camera's photo
size (a build's cameras are of its shrunken photos), undistorted (the lens model inverted by iteration) and cast.

- **When:** by itself once a build is ready or a camera file is read; again on request ("Place again (N marked or
  changed since)" on the model). Work kind `place-findings` (light, the service's camera workers).
- **What it needs:** cameras matched to a data set (built here, or imported, C4b) and an OBJ mesh (the model's
  source: a build's mesh.zip, an uploaded OBJ or zip). glTF and already-tiled uploads are not supported yet.
- **Kept:** `models-source/{id}/findings3d.json` in the mesh's frame; `models/{id}.findings3d` {status, placed,
  notPlaced}. Read through `GET /v1/models/:id/findings` (the model's inspection's people), in the viewer's frame:
  a model tiled from its OBJ by Obj2Tiles is seen in (x, -z, y), measured in the viewer (3D Tiles' y-up turn of the
  OBJ's coordinates); other tilings say they can't show them yet.
- **Shown:** Models & drawings: "41 findings on the model", the findings as dots coloured by severity (severe red,
  moderate amber, minor green; their outline when 3 or more of its corners land), the class and severity on hover; a
  click shows the finding with Open in Review (to that finding).
- **From Review:** a placed finding's panel says "On the 3D model: <model> ›" (`GET /v1/inspections/:id/findings-on-models`);
  the link opens Models & drawings on that model, flies to the finding and shows it.
- **Accuracy:** points of the Brighton build's mesh, projected into the photo that sees them and placed back: median
  1 mm from where they were; 88 % within 5 cm. The rest were hidden from that photo behind something nearer: their
  ray rightly stops at what the camera saw. 400 findings on a 470,000-triangle mesh in 4 s.

Checked by `dev/smoke/model_findings_smoke.py` (14 checks, public Brighton data): placed by itself after a camera
import, in the viewer's frame (median 1 mm, 82 % within 10 cm), with class, severity and outline; a later finding
counted as newer and placed on request; refused to people who can't see the asset; the line, the markers and Open in
Review in the app.

## Ground control (C4c)

Points surveyed on the ground (GNSS) and marked on the photos put a model where it really is (centimetres instead
of the drone's few metres of GPS) and check its scale. The Build form in Review takes a file with it; the API reads
it before queuing (`functions/src/ground-control.ts`), so a file that can't be used is refused with why.

- **Accepted:** ODM's `gcp_list.txt` (first line the coordinate system: `EPSG:32631`, `WGS84 UTM 31N` or a proj
  string; then `x y z px py image [name]`; WebODM's GCP Interface writes it), or a table (CSV/TSV) with a header
  naming name, x/easting/lon, y/northing/lat, z/elevation, image, px, py, and its EPSG code given in the form (WGS 84
  when the columns are longitude and latitude). Pixel positions are from the photo's top-left corner, as taken.
- **Checked:** marks matched to the data set's photos by file name (marks on other photos left out and counted); at
  least 3 points marked on 2 or more photos each; longitude and latitude in range for WGS 84. Up to 1 MB.
- **Kept:** `models-source/{id}/ground-control/gcp_list.txt` in the build's photo names, sent with the job; the
  service scales the marks with the photos and drops marks on photos left out to fit the memory.
- **Shown:** "5 ground control points on 25 photos, 0.3 m off on average" on the model (ODM's ground control error).
- Ground control in an OPF (Pix4D's marked points) or Metashape's markers can be added as further formats when
  asked for.

## A model built elsewhere, with its cameras (C4b)

```
Models & drawings › Add 3D model (mesh + optional camera file, Built in, Photos)  or  a model's "Add its camera file"
   │ POST /v1/models/:id/cameras {fileName, size, dataSet?, software?, shift?}  → upload link (models-source/{id}/cameras/upload/…)
   │ POST /v1/models/:id/cameras/stored                                         → work kind import-cameras (light, pool cameras)
   ▼
platform API (functions/src/api/model-cameras.ts) ── signed job ──▶ photogrammetry service POST /cameras (camera_import.py,
   │                                                                   two light workers of its own: never behind a build)
   │ ◀── reports (processing: step; ready: path, count, frame, notes, summary; failed: why), with the job's own token
   ▼
models/{id}.cameras {status, software, dataSet, count, frame, notes, summary {matched, photos, alignment}}
```

- **The camera file:** an OPF project, Agisoft XML or a COLMAP model, zipped or as it is, up to 5 GB; from a zip only
  the camera files are unpacked (no photos, depth maps or point clouds; paths outside the folder refused).
- **Matched** to the photos of the data set chosen (one of the asset's inspections), by file name (C4a); cameras
  for no photo are left out and said in the notes. With no data set the cameras are kept as named.
- **Put in the model's frame:** the mesh's shift from what its files say: Pix4D's `offset.xyz` beside the OBJ; none
  when the mesh is in full map coordinates; the cameras' own frame when they are local (COLMAP); otherwise the shift
  typed with the upload (Metashape writes its export shift nowhere), else the cameras' own, marked as assumed. Then
  checked: at least half the cameras over the mesh's footprint, or the model says "not over the model" (a camera
  file of another project, most often). The mesh's extent is read from its OBJ vertices or glTF accessors; a tiled
  model's (3D Tiles) is not, and its cameras stay in their own frame.
- **Who may:** the asset's editors, on a model they uploaded (a model built here has its cameras); those who can see
  the asset open `cameras.json` (`GET /v1/models/:id/cameras/file`, for built models too).
- **In the app:** the model's line "Cameras from Pix4D · 18 of 18 photos in Brighton flight matched · lined up with
  the model · Cameras (JSON) · Replace the camera file"; the import is followed in the top bar.

Checked by `dev/smoke/model_cameras_smoke.py` (19 checks, public Brighton data): our Brighton build's mesh with a
Pix4D-style offset.xyz and its cameras written as an OPF project: 18 of 18 matched, lined up by the offset.xyz,
each camera where the build had it (0.0 mm); the same file with its shift 3 km off said not over the model; a zip
with no camera file refused with what to upload; refusals; the line and form in the app. On real exports: two Pix4D
OPFs read (all cameras matched); Pix4D's industrial-zone OBJ and OPF are of different flights (the cameras ~1.2 km
from that mesh), which the check reports as not over the model.

## The engine contract

`services/photogrammetry/engines.py`: an engine takes a folder of photos and options and returns the mesh folder,
the cameras, the quality figures, other files and the mesh's frame. ODM is the first implementation; others (a
COLMAP route, a commercial engine over HTTP) fit the same contract. After C3's bake-off ODM stays the engine for both
mapping flights and structures (below).

## C3: the bake-off

On the dev machine (8 cores, 6 GB for the engine, an NVIDIA RTX 4060 with 8 GB).

**ODM 3.6.2 on the GPU (its GPU build) against the CPU**, the Sheffield cross set at Fast (172 photos):

| Build | Time | Peak memory | Placed | Reprojection error | Ground control |
|---|---|---|---|---|---|
| ODM 3.5.5, CPU | 18.5 min | 4.9 GB | 172 / 172 | 1.39 px | 0.30 m |
| ODM 3.6.2, CPU | 18.9 min | 3.7 GB | 172 / 172 | 1.39 px | 0.30 m |
| ODM 3.6.2, GPU | 10.4 min | 3.9 GB | 172 / 172 | 1.39 px | 0.30 m |

The GPU build is 1.8 times faster with the same result: the service runs on it where the machine has an NVIDIA GPU
(`dev/docker-compose.gpu.yml`), on the CPU build otherwise.

**Camera solving on an orbit around a structure**: an offshore flare survey (customer data, kept on the machine
only), 930 photos of 21 MP flown around the structure from sea level to 117 m, the gimbal from 30° down to 20° up,
at 2,000 px:

| Solver | Photos in one model | Pieces | Reprojection error | Time |
|---|---|---|---|---|
| ODM (OpenSfM) | 842 of 930 | 1 | 1.34 px | 12.5 min |
| COLMAP, incremental, matching by GPS (50 neighbours) | 110 of 930 | 12 | 0.59 px | 22 min |
| COLMAP, global (GLOMAP), the same matching | 110 of 930 | 12 | 0.74 px | similar |

COLMAP placed nearly every photo but in twelve separate pieces, with either solver: its GPS-guided matching never
linked the orbits to each other. The matching, not the solver, decides an orbit; ODM's linked them out of the box.
A COLMAP route would need heavier matching (a vocabulary tree, or every pair), so **ODM stays the engine** and COLMAP
is not added. The COLMAP GPU image is also built on NVIDIA's CUDA image, under NVIDIA's container licence.

**What changed in the service from it:**

- **Features at the right size:** ODM's "medium" feature quality looks for features at a quarter of the photo's
  size, 500 px on a 2,000 px photo; every preset now uses "high" (half), on photos already shrunk for the preset.
  Reprojection error on the Brighton set went from 0.90 to 0.60 px.
- **Fitting the memory:** about 100 megapixels of photos per GB the engine may use (`PHOTO_MP_PER_GB`). Over that,
  photos are shrunk down to 1,600 px, then an even spread in capture order is kept (every orbit and height
  represented); the model says so ("312 of 930 photos used, thinned to fit the memory"). ODM's split-merge was not
  used: it merges maps and point clouds, not one textured mesh.
- **A structure opens facing it:** the service works out where the photos were taken from (the direction from the
  mesh's middle to the cameras, or the first photo's when they surround it) and the viewer's first view looks from
  there (`view` on the model, the viewer's `view` attribute).

## Licences

- **OpenDroneMap is AGPL-3.0.** We run it unmodified, as a separate program in its own image
  (`opendronemap/odm:3.6.2`, or `3.6.2-gpu`); the service's own code only starts it and reads its outputs. Its source is in the image
  (`/code`) and at https://github.com/OpenDroneMap/ODM. If we ever change ODM itself, we must offer the changed source
  to its network users; on-prem installations ship the source or an offer of it.
- **Sample data** for the bake-off and tests is public, open-licence, kept outside the repository
  (`~/bakeoff-data/photogrammetry`), never customer data:

| Set | What | Licence |
|---|---|---|
| Brighton beach (OpenDroneMap) | 18 photos, mapping flight over a park | BSD-2-Clause |
| Sheffield cross (OpenDroneMap) | 172 photos, mapping flight over a park, 5 ground control points (25 marks) | Unlicense (public domain) |
| Flatås brick facades (Mendeley Data r2yz9b8cfs) | close-range drone photos of facades, 3–6 m | CC BY 4.0 (credit the authors) |

## The bake-off

`dev/bakeoff/photogrammetry.sh <engine> <name> <images> <out>` runs one engine on one set in a container with a
memory and CPU cap and records time, peak memory and the engine's quality figures
(`dev/bakeoff/photogrammetry_summary.py`). Results so far are in the table below (8 cores, 6 GB cap, Fast).

| Set | Photos | Placed | Reprojection error | GSD | Ground control | Time | Peak memory |
|---|---|---|---|---|---|---|---|
| Brighton beach (full size) | 18 | 18 | 1.08 px | 1.65 cm | none | 2 min | under 6 GB |
| Brighton beach (Fast, via the service) | 18 | 18 | 0.90 px | 3.34 cm | none | 2.5 min | under 6 GB |
| Sheffield cross (full size) | 172 | 172 | | | 5 points | out of memory at texturing (6 GB) | 6 GB |
| Sheffield cross (Fast) | 172 | 172 | 1.39 px | 5.24 cm | 0.30 m | 18.5 min | 4.9 GB |

Next for the bake-off (C3): ODM's GPU build (the dev machine's RTX 4060, 8 GB, is reachable from containers through
Docker's NVIDIA runtime), Standard and High detail on a larger machine, a COLMAP/GLOMAP camera solve, and the
close-range facade set as the structure case. Ground control from uploads comes with C4.

| Set | Photos | Placed | Reprojection error | GSD | Time |
|---|---|---|---|---|---|
| Flatås facade 002 (Standard, structure, via the service) | 10 | 10 | 0.49 px | 0.3 mm | 2 min |

The facade's mesh stands as the wall does (6.9 m wide, 9.4 m tall, georeferenced from the photos' GPS), but the
viewer opens looking down on it: a model of a structure should open facing its main surface (C3).

## A sample to look at

`dev/seed/photogrammetry_samples.py` makes the asset "Photogrammetry samples (public data)" in the demo organisation
with the three public sets as data sets of one inspection, and builds each through the API. Open it under Models &
drawings; `--remove` takes it away.

## Tests

`dev/smoke/photogrammetry_smoke.py`: refusals, a build end to end with the Brighton beach photos (quality, cameras,
files, tiling), the model and its quality line in the app, the Build form in Review, and a build cancelled.
