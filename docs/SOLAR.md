# Solar: plant layouts, placing images, scans and defects

How a PV plant inspection goes from a drawing and a drone flight to findings filed against named modules. Each part's
own detail is in the file named; this page is the map.

```
DXF drawing ──► plant layout (modules, rows, stations, names)          services/plant-layout, api/plantlayouts.ts
                     │
drone flight ──► data sets (thermal + visual, paired by capture)        upload sorting, review/cameras.ts
                     │
                     ▼
              images placed on the layout                               services/thermal/utils/layout_place.py
                     │
          ┌──────────┴───────────┐
   thermal module scan     visual module scan                           utils/module_scan.py, utils/visual_scan.py
          └──────────┬───────────┘
                     ▼
       findings on modules (one defect, many views)                     api/scans.ts, plantmodules.ts
                     │
     plant map · module card · one defect by two methods · Excel        workspace/plant-map, api/defects.ts
```

After an upload the pipeline runs these steps on its own (`api/pipeline.ts`: temperatures, placing, scanning), and
confirming a new layout places the asset's data sets on it again (`/v1/layouts/:id/place-all`).

## 1. The plant layout

Uploaded as **DXF** under the asset's References › 2D › Plant layout (DWG is refused: convert it first). The layout
service (`services/plant-layout/README.md`) reads the drawing into modules (rectangles of a module's size), tables,
rows (trackers) and stations, finds where it is on the earth (projected coordinate systems tried against the flight's
GPS; local drawings by two or more control points) and writes a **draft** to review. Confirming makes it the asset's
layout (`v{n}.json`); renaming a confirmed layout makes a draft while the confirmed one stays in use.

- **Names**: `{station}-T{row:03}-M{module:02}` by default (e.g. `PDT2-T146-M01`); numbering direction, snake,
  restart per station, strings and edits by hand are settings (`layout/naming.py`).
- **The customer's own naming** (columns A–G of an O&M report: station, junction box, string, tracker, table, module,
  module row): a spreadsheet matched to the layout, with presets per tracker make (EXOSUN, AMPEX) —
  `functions/src/plantstructure.ts`. Stations, trackers, tables, junction boxes and strings become the asset's tags
  (Tags & data map shows them as a tree); a module's own tag is made when a finding lands on it.
- **Tags placed by hand** on the layout: `api/layouts.ts`.

## 2. Thermal and visual data sets

One inspection per site visit; thermal and visual are separate data sets in it, paired image by image (DJI `_T` /
`_W` by capture number, times within 3 s). Zoom shots (`_Z`) come in marked as zoom, shown from their capture's wide
image, and are neither placed nor scanned. Review shows one entry per capture with a Thermal / Visual / Side by side
switch.

## 3. Placing images on the layout

`services/thermal/utils/layout_place.py`, through `/v1/inspections/:id/placement`:

- **Nadir images only.** Each is drawn on the layout from GPS, height, heading and the lens, then **snapped**: its
  panels (thermal: module mask; visual: blue/dark even surfaces) fitted to the rendered layout. Rows look alike at the
  tracker pitch, so the row comes from GPS with the smallest correction, and such placements are marked *medium*.
- **Per flight**: a correction (offset, along-track, scale, lens) fitted over the whole flight; images that don't snap
  (turns) take it. A thermal image takes its visual twin's pose plus the camera offset when its own fit is weaker.
- **By hand**: a whole data set moved or turned on the plant map (`placement/adjust`), one image placed by hand
  (`/v1/images/:id/placement`), the layout adjusted over thermal images in Review.
- **Align to the plan** (Review, a display choice): placed images turned so the drawing's up is up; both panes of
  side by side then match.
- **Overlap** per flight is shown in Review; about 70 % forward overlap lets every module be seen in some image's
  central zone. Images with no panels are listed under "No panels" for deletion.
- **Its tags.** A placed image is at the plant's tags it shows (`functions/src/jobs/plantmodules.ts` imagePlantTags, kept
  on its evidence by `jobs/evidence.ts`): for every module its frame covers, the station, tracker, table, junction box
  and string, the areas drawn by hand that hold it, and the module at its centre where that module has a tag. Not every
  module's own tag (an image shows a hundred). So an image and its findings are at the same tables and stations; placed
  again, its tags follow. Tags taken off it by hand stay off. Existing images: `POST /v1/admin/backfill/evidence`.

## 4. Scans

`/v1/inspections/:id/scan` (`api/scans.ts`), run by the pipeline and from Review › Scan data set. Scan findings replace
the scan's own unconfirmed ones; what people confirmed or edited stays.

**Thermal, module by module** (`utils/module_scan.py`): only modules and equipment are looked at (roads, soil,
racking never are). Each module is judged against its neighbours within 8 m; the hot pixels' shape against the
module's outline gives the pattern (cells, substring, whole module, string). Each module is judged once, from the
image where it is nearest the centre; the other images that see it confirm it and are kept as the finding's **other
views** (one defect shown on every image that sees it). Equipment outlines are judged on their own limit
(`componentMaxTemp`).

- **Severity bands** are inspection settings: `monitorFrom` / `abnormalFrom` / `severeFrom` (aerial thermography
  defaults 5 / 10 / 20 K), named Monitor / Thermal abnormality / Safety-relevant abnormality.
- **Rule sets** (`functions/src/rulesets.ts`): the scan's thresholds are a versioned rule set in the asset class
  profile. Shipped: `pv-iea-t13` (IEA-PVPS T13-10:2018, freely published) and `iec-62446-3-template`, whose values are
  empty: an organisation holding a licensed copy of IEC TS 62446-3 enters them in its own profile (Profiles ›
  thermal › Start from a published rule set). A rule set with empty values refuses to scan. **Never put the standard's
  values in code or the library**; findings cite the rule set, never claim IEC compliance. A scanned data set can be
  judged again under another rule set (`/rejudge`, from stored candidates).
- **Irradiance**: ΔT is projected to nominal irradiance only when the irradiance is given; otherwise not projected.

**Visual, module by module** (`utils/visual_scan.py`): each module cut out, straightened and compared with its
neighbours in the same image (tone, patch, texture, vegetation). The drawing is first snapped onto the glass (whole
image, then each table); that alignment is stored per image (`images/{id}.visualAlign`) so the module card draws the
outline where the scan found it. A module is filed only when it differs in at least two images (glare moves, a defect
doesn't). The scan points at modules that look unlike their neighbours; a person names the defect.

Both scans read the **originals**, never the medium copies (a module is ~20×40 px in a medium copy).

## 5. Findings on modules

- Every finding on a placed image gets its module (`findings.module`, `plantmodules.ts`), or *outside*; the scans
  don't file abnormalities off the panels, and `/v1/inspections/:id/off-panel-findings` removes older ones.
- **Plant map** (asset › Plant map): modules coloured by their worst finding — All / Thermal / Visual / Both — with
  trends against earlier inspections.
- **Module card**: the best thermal and visual cut-outs of a module (step through its other views), its findings by
  method and its history in earlier inspections.
- **One defect by two methods**: on the module card, a thermal finding and a visual finding of the same module are
  linked as one defect (`/v1/defects/together`; `findings.together`). The plant map counts them once, the Excel export
  writes them on one line, and Review's finding panel names the other method's finding — so a hot spot shows the
  cause a person gives the visual one. Unlink takes a finding back out. Linking is a person's call; nothing links
  automatically.
- **Same defect across inspections**: Compare suggests same-module links (`/v1/defects/same`).

## Tests

All on made-up plants and images:

| Test | What |
|---|---|
| `services/plant-layout/tests/test_layout.py`, `test_naming.py` | reading drawings, naming |
| `services/thermal/tests/test_module_scan.py` | thermal module scan, other views |
| `dev/smoke/plant_layout_smoke.py` | upload, draft, confirm, rename (browser) |
| `dev/smoke/layout_placement_smoke.py` | placing a flight, by hand, adjusting |
| `dev/smoke/pv_scan_smoke.py` | PV thermography scan; judged again under other rule sets (the empty IEC template refused, an adjusted copy, the published set) |
| `dev/smoke/visual_scan_smoke.py` | visual module scan, stored alignment |
| `dev/smoke/plant_map_smoke.py` | plant map, colouring, module card, linking two methods |
| `dev/smoke/plant_structure_smoke.py` | customer naming, tags |

Customer drawings and flights stay local: never commit them.
