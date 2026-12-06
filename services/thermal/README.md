# Thermal

Thermal images: temperatures, placing images on a PV plant layout, and the PV and visual scans.

## API Endpoints

- **/pv_scan/ (POST)** : PV thermography of a data set (`utils/pv_scan.py`, following IEA-PVPS T13-10:2018): the functions' `scanDataSet` sends the images' map paths with the profile's settings and the data set's irradiance (and, for images placed on the plant layout, their placements and the layout: those are judged module by module, `utils/module_scan.py`, `tests/test_module_scan.py`); returns each image's reference temperature, notes and abnormalities (pattern, ΔT and projected ΔT, action, level, class) and a summary. `tests/test_pv_scan.py` checks it on made-up flights. Placed images are judged module by module (`utils/module_scan.py`), each module against the modules around it, so ground, vegetation and racking are never judged (and a "hot cell" at a module's edge no warmer, by minDeltaT, than the ground just beyond the layout's modules is the ground's heat through a placement a little out, and is not filed: summer ground is warmer than the panels); with `extractPath` (the layout's drawing extract) and `settings.componentMaxTemp`, equipment outlines on station or inverter layers are judged on that limit instead.
- **/visual_scan/ (POST)** : visual inspection of a visual data set placed on the plant layout, module by module (`utils/visual_scan.py`, `tests/test_visual_scan.py`): the functions' `scanDataSet` sends the images' originals (`imageUrl`) with their placements and the layout. Each image's module outlines are first laid onto the modules it shows (the whole drawing turned, sized and shifted onto the glass, then each table along its frames: placement is decimetres out and raised tables have their own parallax); each module's glass is then compared with its neighbours' for a patch (droppings, dirt, an impact), lines (cracks), a different tone, and plants over it. Returns the modules unlike their neighbours, for a person to classify, filed once from the image nearest the centre and only when at least two images see it so. Each image's alignment to the modules it shows comes back with it (align: turned, sized and shifted about its centre, each table's shift; `utils/visual_scan.py aligned`), kept as images/{id}.visualAlign for the module card's outlines. Originals are needed: at the medium copy's size a module is some 20 by 40 pixels.
- **/place_on_layout/ (POST)** : a data set's nadir images placed on the asset's PV plant layout (`utils/layout_place.py`): the functions' `placeDataSet` sends the layout file's path and the images' metadata and map paths; each image starts at its GPS and heading, its module surface (from its temperatures, or from a visual image's pixels) is fitted to the layout drawn there, with the camera calibrated per flight (scale, panels' width seen for turned trackers, lens distortion), overlapping images tied to each other by their ground's pattern so a flight moves as one block, and one GPS correction per flight (a constant shift plus one that turns with the drone) picks between look-alike positions. A dual camera's images are placed camera by camera, the visual ones first: each thermal image starts from its visual twin (the same capture, in the call or given as `twin` from the paired data set) and the aim between the two cameras measured per flight, and is fitted to its own modules only near there. Each image is fitted on its central part (its edges, where lenses bend and the ground leans, left out; the camera is calibrated on whole images). Returns each image's pose on the layout, how it was found (snapped, twin, flight, gps) and how sure, and each flight's correction, camera aim and overlap (forward and side). `tests/test_layout_place.py` checks it on made-up flights (`tests/made_up_flight.py`).
- **/temperature_map/ (POST)** :  Reads one image's temperatures with its camera's library (the DJI Thermal SDK, see PLUGINS.md; flyr for FLIR; or a radiometric TIFF export), applying the data set's capture conditions (emissivity, distance, humidity, reflected and air temperature; the camera's own for any not given), and records the parameters used and the reader's version and stores the map (`thermal/{imageId}.i16`, °C x 100 as Int16); returns the summary, which the platform API writes on the image (`POST /v1/images/:id/temperatures`, `functions/src/api/temperatures.ts`: it sends the image's record and its inspection's camera) and the jobs then scan for hotspots (`utils/temperature_map.py`, `functions/src/jobs/thermal.ts`).

- **/supported_cameras/ (GET)** :  The camera models this service reads, by make.

## Long jobs

Placing (`/place_on_layout/`) and scanning (`/pv_scan/`) a data set of thousands of images take minutes: the service
reads each image when it is needed, several ahead in threads, and tells the caller how far it has got: with
`"stream": true` the answer is lines of JSON (`{"progress": text}` at most every 3 s, a blank line while quiet, last
`{"status", ...answer}`; `respond()` in main.py), which the platform API records on the data set (`progress: {text, at}`,
`functions/src/api/streamed.ts`).

The routes (`/place_on_layout/`, `/pv_scan/`, `/visual_scan/`, `/temperature_map/`) read and write no records: the
API sends what they need and writes what they return, and they take only calls the API signed (`service_auth.py`).
Only files are read and written here, on the S3 store (`files.py`). The API waits up to an hour for a placing or
scanning job; give the service at least 4 GiB and keep the number of such jobs at a time low (2,500 images held
1.45 GB while they were placed).

## Running it

The image is Python 3.12 with the DJI Thermal SDK (PLUGINS.md) and exiftool. Its tests run in the image:

    docker compose -f dev/docker-compose.yml run --rm --no-deps --entrypoint "" thermal-process python tests/test_pv_scan.py

(likewise `test_module_scan.py`, `test_layout_place.py`, `test_visual_scan.py`, and `verify_dji.py` against DJI's own
tool). OpenCV stays on 5.x: the visual scan's thresholds were set on it, and 4.x misses its planted defects
(`dev/smoke/visual_scan_smoke.py`).
