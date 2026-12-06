# plant-layout

PV plant layouts from DXF drawings or map files (KMZ, KML, zipped shapefiles), for filing findings against named
modules. Called only by the platform API, which checks access first.

    POST /analyse/ { layoutId, layout, settings?, images, asset }     signed by the platform API (service_auth.py)

It reads no records of its own: the platform API (`functions/src/api/plantlayouts.ts` analyseLayout) sends the layout
(`assetId`, `source`, `extractPath`, `settings`), the asset's images with GPS (`{id, projectId, file, meta, w, h}`) and
the asset's position, and writes what comes back. It reads the uploaded DXF (`layout.source.path`; once: the extract is kept beside it in
`plant-layouts/{id}/extract.json`), then:

- **Modules** (`layout/extract.py`): every rectangle, drawn directly or inside blocks (nested too), grouped by
  size; module-like sizes first. Units come from `$INSUNITS`, or from the scale at which the commonest rectangle is a
  module.
- **Rows and stations** (`layout/build.py`): modules within `tableGap` of each other are a table; tables in line
  are a row (a tracker, or a row of fixed tables) when the gap between them is under `rowGap`. Without a `rowGap`
  it is set between the two commonest gaps (a tracker's drive gap and the gap between trackers). When the drawing's
  blocks hold whole rows, rows don't cross from one block reference to another. Stations come from a numbered word
  that varies between the module layers (`VAL-STI-PDT2-4T` → PDT2).
- **Labels**: block attributes on the blocks that hold modules, and text inside a module or beside a row. Survey
  attributes and measurements are ignored. Used as names only when asked for, and only where they are complete.
- **Names** (`layout/naming.py`): `{station}-T{row:03}-M{module:02}` by default, with `{string}` and `{smodule}` for
  strings. Numbering can run either way on both axes, snake, restart per station or carry on through the plant, and
  start anywhere; modules count from either end of their row. Strings are N modules along each row, or drawn. Changes
  by hand are kept as edits, found again by position: renumber rows, name a row, draw a string, name a module and
  carry its row on from it, IDs from a CSV. A confirmed layout can be renamed: the draft is reviewed while the
  confirmed version stays in use, and confirming makes the next version.
- **Where it is** (`layout/georef.py`): the DXF's latitude/longitude header fields are ignored (usually AutoCAD's
  defaults). The projected coordinate systems whose area of use contains the asset's images' GPS (or the asset's
  position) are tried, and those that put the drawing there are offered, with hints from layer names (L93, UTM31,
  ...). A drawing in local coordinates is placed with two or more control points. The asset's nadir images are
  drawn on it from GPS, height, heading and the camera's 35 mm equivalent focal length.

It writes the draft (`plant-layouts/{id}/draft.json`, the format is in `frontend/src/app/models/plant-layout.ts`)
and returns the analysis (`analysis`, `settings`, `extractPath`), which the API stores under `plant_layouts/{id}`. `confirmPlantLayout` copies the draft to `v{n}.json`.

**Map files** (`layout/vector.py`): a KMZ or KML (Google Earth, GIS exports) or a zipped shapefile (.shp with its
.dbf, .shx and .prj) gives the same extract as a DXF, so modules, rows, stations and names are found the same way.
Its shapes are projected into the UTM zone at the plant's centre, and the layout is placed exactly in that system
(no guessing). Layers are the KML folders, or a shapefile's layer field (else its file name), so stations are found
from them as from DXF layers; shapes' names and named points are texts. A shapefile without its .prj is refused unless
its coordinates are latitude and longitude. (This replaces the older `dxf-drawing` service, which needed a QGIS
machine.)

DWG files are refused: we ask for DXF (LibreDWG doesn't read every DWG, and the ODA converter's terms for server
use haven't been checked).

## Tests

Made-up plants (`tests/make_plant.py`: blocks or plain outlines, metres or millimetres, text or attribute labels,
Lambert-93 or local coordinates):

    cd dev && docker compose run --rm --no-deps --entrypoint "" -v "$PWD/../services/plant-layout:/app" plant-layout python tests/test_layout.py
    cd dev && docker compose run --rm --no-deps --entrypoint "" -v "$PWD/../services/plant-layout:/app" plant-layout python tests/test_naming.py
    cd dev && docker compose run --rm --no-deps --entrypoint "" -v "$PWD/../services/plant-layout:/app" plant-layout python tests/test_vector.py

The browser test is `dev/smoke/plant_layout_smoke.py`. Never commit customer drawings.
