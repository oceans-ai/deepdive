# Environmental data

Weather, air quality and sea conditions at every placed asset, hourly, for its timeline and inspections and for
learning why assets degrade (the plan: steps E1–E6). This page covers E1 (the source, fetching and storage, an asset's
data, how often it is fetched), E2 (events, disasters reported near assets, and what an asset went through between
its inspections), E2b (an organisation's own licensed weather provider) and E2c (the installation's licensed provider). [Community + Professional + Enterprise]

## The source (Operator page › Environmental data)

The installation's operators choose where public data comes from. Every option speaks Open-Meteo's interface:

| Choice | What it is | Use |
|---|---|---|
| Off | Nothing is fetched (the default) | |
| Open-Meteo, free | Its hosted free API | **Evaluation and non-commercial use only** (its terms): not for use by a business, not even internally or at small scale. Choosing it asks the operator to say so, and the statement is recorded |
| Open-Meteo, subscription | Its hosted API with the installation's key (sealed, never shown again) | Business use (the subscription includes a commercial licence) |
| Your own Open-Meteo server | Open source (AGPLv3); the data CC BY 4.0 | Business use without a fee; no limits; nothing leaves the network; on-premises |

The data is CC BY 4.0 (Open-Meteo, from ECMWF ERA5 and IFS, Copernicus CAMS, marine models, DWD and NOAA) and is
credited wherever it is shown. ERA5 directly from Copernicus (CC-BY since July 2025) may come later.

Other providers (Meteomatics, Visual Crossing, a national weather service, any JSON API) can be added on top, licensed
by whoever holds the licence (Professional and Enterprise; the connectors are described below):

| Where | Licence held by | Used for |
|---|---|---|
| Operator page › Environmental data › A licensed weather provider | the organisation running the installation (named on the form) | every organisation's assets |
| Admin › Organisation › Environmental data › Your own weather provider | that organisation | its own assets |

For an asset, values come in layers, hour by hour and measurement by measurement: its organisation's provider, then the
installation's provider, then Open-Meteo for the rest (air quality and the sea, which most weather providers don't
give). Each layer is kept apart (`env_days` source `org:<orgId>`, `provider`, `open-meteo`), each value says which it
came from, and each is credited (`functions/src/environment/merge.ts`).

The operator also sets the most often any organisation's data may be fetched, how far back a newly placed asset's data
goes (default 730 days) and how long hourly values are kept (default 2 years; daily summaries are kept for good).

## What is collected

A broad core set for every asset, whatever its kind, because what degrades an asset is to be learned, not assumed
(`functions/src/environment/variables.ts`):

- heat and cold: air temperature; moisture: humidity, dew point; rain and snow: precipitation, rain, snowfall, snow depth;
- wind: speed at 10 m and 100 m, gusts, direction; weather code, pressure, cloud; ground: soil moisture;
- sun: solar radiation, UV index; dust and air: dust, PM10, PM2.5, aerosol optical depth;
- chemical attack: sulphur dioxide, nitrogen dioxide, ozone;
- sea (where there is sea): wave height, period and direction, sea surface temperature.

Wind is in m/s; units are given with every series.

## Where it is kept, and how big it gets

- An asset's place is its own latitude and longitude, else its site's. An asset with neither has no data, and its
  page says how to get some.
- Placed assets are grouped by **weather cell** (0.1°, about 11 km): a wind farm's turbines share one series.
- **One row per cell and day** (`env_days`, beside the records): 24 hourly values per measurement and the day's
  summary (min, max, mean, and the total for rain and snow). About 1–2 KB a day; 200 cells come to roughly 100–150 MB
  a year.
- The last 7 days are **preliminary** and fetched again; older days are **final**. Today holds only the hours gone by.
- After the retention, hourly values are dropped and the daily summary stays. An older window can be fetched again
  from the source when it is needed.

## How often (Admin › Organisation › Environmental data)

The jobs worker looks every hour (`environment-pull`) and fetches the cells that are due, a few dozen at a time so a
large backfill spreads out.

| Tier | Fetched |
|---|---|
| Community | Once a day (fixed) |
| Professional, Enterprise | The organisation's choice: every 1, 3, 6 or 24 hours |

A cell follows the most frequent of its assets' organisations, never more often than the operator's ceiling. The tier
comes from the installation's edition (`editionTier`, `functions/src/api/install-checks.ts`).

## Licensed providers (Operator page and Admin › Organisation › Environmental data) [Professional + Enterprise]

An organisation that licenses weather data (a provider with stations near its sites, a national weather service, its
own Open-Meteo subscription) can have it used for its assets first; the organisation running the installation can do
the same for everyone's (`functions/src/commercial/weather-providers.ts`, the commercial module). The installation's provider is fetched like an
organisation's, as the "organisation" `*` (source `provider`), for every placed asset:

| Connector | Needs | Gives |
|---|---|---|
| Open-Meteo (its own subscription or server) | key, or its server's address | everything the installation's source gives |
| Meteomatics | username and password | temperature, humidity, dew point, precipitation, snow depth, pressure, cloud, wind (10 m, 100 m), direction, gusts, solar, UV |
| Visual Crossing | key | the same without wind at 100 m, with snowfall |
| Another provider (any JSON API) | its address with `{lat}` `{lon}` `{start}` `{end}` (and `{key}`), how the key is sent (address, header, bearer, username and password), whether its answer is a list of hours or a list per measurement, and where each measurement is, with a factor to the unit here | what is mapped |

- **Licence.** An administrator (an operator, for the installation's) confirms that the organisation holds a licence
  from the provider allowing its data to be fetched, stored and shown here for its assets (every organisation's, for the
  installation's); the words, who and when are recorded. Changing the provider asks
  again. The key is sealed and never shown again (its last characters only).
- **Kept apart.** Its data is kept as the organisation's own rows (`env_days` source `org:<orgId>`; `env_org_cells`
  says what is fetched for whom), shown only on that organisation's assets. Another organisation's asset in the same
  weather cell sees only the installation's data.
- **First, then the rest.** On its assets, hour by hour and measurement by measurement, its provider's values come
  first; what it doesn't give (or days it has no data for) comes from the installation's source. Each day says where
  each measurement came from (`from`), the charts mark the provider's, and its credit is shown. Weather events, and what
  an asset went through between inspections, are worked out from the merged data (`functions/src/environment/merge.ts`).
- **Fetched** in the same hourly run (`functions/src/commercial/weather-org-pull.ts`, the commercial module), as often as the organisation chose,
  even when the installation has no source of its own; history only as far as it chose (none, 30 days, a year, two
  years: history usually counts against the provider's quota). A failing provider is tried again an hour later; the
  card shows the error, and the assets keep the installation's data meanwhile.
- **Addresses.** A provider is somewhere on the internet: https only, never a private or local address (the
  installation's own network), no redirects; `PROVIDERS_ALLOW_PRIVATE=1` allows a provider's on-premises server.
- **Switched off**, its data stays but isn't shown; **removed**, its data is deleted with it.

The connectors are checked against made-up answers in each provider's documented format
(`dev/smoke/weather_providers_unit.js`); the custom connector end to end by `dev/smoke/weather_provider_smoke.py`.

## Conditions during the inspection (Review, Setup, the report) [Community + Professional + Enterprise]

The weather each data set was captured in, at the asset, checked against the inspection's limits
(`functions/src/environment/capture.ts`):

- **When.** From its images' capture times. Cameras record local time without a zone, so the place's zone turns it
  into UTC (`@photostructure/tz-lookup`, CC0; summer time included); at sea, the nearest coast's zone, as crews keep
  shore time. An image that says its offset (`OffsetTimeOriginal`) is taken as it says.
- **What.** In the capture hours: air temperature, wind and gusts, cloud, irradiance (the hour's mean on a horizontal
  surface: indicative only, as the minute of capture and the modules' plane differ), humidity, rain (and the 24 hours
  before), UV, waves; the weather events and disasters of the three days before. From the asset's layers of sources
  (an organisation's provider first).
- **Older inspections.** Days not held yet (before the backfill) are fetched from the installation's source when the
  conditions are first asked for, and the capture days keep their hourly values past the retention (`data.keep`).
- **Limits.** In the inspection's Setup, by method (Visual, Thermal): wind, gusts, rain (mm/h), cloud cover, waves at
  most; for thermal also irradiance at least. None are built in: the organisation's procedure, its equipment's limits
  or the standard it holds decide them. Thermal's irradiance, left empty, falls back on the asset's PV rule set
  (IEA-PVPS T13 by default: 600 W/m²). Values recorded on site with the data set (Review › its capture conditions:
  irradiance, wind) come before the weather data in the checks.
- **Review.** Under each data set: a strip (temperature, wind, cloud, irradiance for thermal, rain, waves), what is
  outside its limits marked, a tick when all are within; the whole on hover.
- **The report.** "Conditions during the inspection" (a ready-made section, in client reports by default): each data
  set's capture time (local), weather and whether it was within the limits; the data's credit below
  (`conditions` list, `inspection.conditionsCredit`).

Route: `GET /v1/inspections/:id/conditions` (those who may see the inspection; `?fetch=0` not to fetch missing days).
Checked by `dev/smoke/capture_conditions_smoke.py`.

## After-event alerts (Home, the asset, Admin › Organisation) [Professional + Enterprise]

An asset hit by severe weather, or a disaster reported near it, since it was last inspected is raised to look at
(`functions/src/commercial/weather-event-alerts.ts`, the commercial module; records kind `event_alerts`):

- **Which events.** Those at the asset (its layers of sources) at or above its organisation's level: high and severe
  by default; Admin › Organisation › Environmental data › "Alert after" (severe only, moderate too, or nothing).
  Freeze-thaw cycles and gales never raise one on their own.
- **One per episode.** Events within 3 days of each other make one alert, extended as more come; its headline is the
  worst ("Storm, gusts 34 m/s", "Tropical cyclone MELISSA-25, winds over 120 km/h"), with the asset's last inspection.
- **When.** Checked after every fetch and every disaster read (the jobs worker), over the last 10 days only: reading
  the past (a backfill, GDACS's history) raises nothing for long ago. An asset already inspected since gets none.
- **Status.** open → acknowledged or dismissed (the asset's editors, with a note); **planned** when an inspection
  dated after the event is set up, **inspected** (closed) once one is dated on or after it, by themselves.
- **Where.** Home: an attention card ("N assets hit by severe weather") opening the list (Plan an inspection, which
  opens the asset's new inspection; Acknowledge; Dismiss); the asset's card ("Severe weather"), its client's or
  site's card (a count) and its map pin (an amber ring). The asset's Overview › Conditions: its open alerts on top.
  For the people working on the asset, not its clients.
- **Told.** A new alert is a notification to the asset's people who may edit it (not its clients): in the bell, and
  by email as each person chose (the daily summary by default, or at once); an alert extended later isn't told again.

## On the Timeline, in Compare and in a defect's history [Community + Professional + Enterprise]

What the asset went through, said the same way everywhere (`frontend/src/app/models/exposure.ts`: "2 storms · 1 flood ·
41 freeze-thaw cycles · 2,100 h wet · 1,840 mm rain · gusts to 31 m/s", with how many days had data when not all):

- **Timeline › Events.** Each inspection says what the asset went through since the previous one (the first: in the
  year before), from its kept exposure periods. Severe and high weather events and disasters reported near it are
  rows of their own (moderate ones only counted in those lines), filtered on their own ("Weather and disasters"),
  counted in each year's summary.
- **Compare › What it went through between them.** The figures between the two dates (rain, gusts and storm hours,
  freeze-thaw, time of wetness, sun and UV, dust, waves), each kind of event counted, the worst listed.
- **Review › a finding › Defect history.** Since the defect was first seen (to this inspection), or, for one not
  linked to another inspection, since it was found (to today).

Routes: `GET /v1/assets/:id/exposure?from=&to=` (a span) and `GET /v1/assets/:id/environment/events?from=&to=` (events
only). Checked by `dev/smoke/weather_timeline_smoke.py`.

## Good times to inspect (the inspection form) [Professional + Enterprise]

Beside a new inspection's dates (and an inspection still to come), the next 7 days at the asset
(`functions/src/commercial/weather-forecast.ts`, the commercial module: hourly from the installation's source, Open-Meteo's forecast service, the
sea's where there is sea; kept per weather cell and fetched again after 3 hours; shown in the place's local time):

- for each method of the inspection, the **windows**: runs of 2 or more daylight hours (irradiance above 50 W/m²)
  within every capture limit in its Settings (the same limits as the conditions check: wind, gusts, rain, cloud,
  waves; thermal's irradiance, else the PV rule set's), worked out as the limits are typed
  (`frontend/src/app/models/forecast.ts`); choosing one sets the inspection's date;
- day by day, how many daylight hours are within the limits, with the wind, rain and waves;
- without limits, the forecast by day and where to set them (none are built in).

Settings (the capture limits) can now be set on a new inspection too. An organisation's or the installation's
licensed provider isn't used for the forecast yet: the installation's source is.

## Which assets live hardest (Home's list and map, the asset) [Professional + Enterprise]

Each placed asset of an organisation over the last 12 months, ranked against the organisation's other placed assets
(`functions/src/commercial/weather-fleet.ts`, the commercial module). Relative, not absolute: no standard's categories are built in (ISO 9223's
corrosivity classes are the standard's to give), so it says "harsher than most of your assets", and why.

- **Drivers.** Gale hours, rain, intense-rain hours, freeze-thaw cycles, time of wetness, UV dose, hot days, dust days,
  hours of waves over 4 m (where there is sea), mean sulphur dioxide: each from the asset's exposure profile.
- **Rank.** Each driver's percentile among the assets that have it (none of it at all ranks 0). The **score** is the
  mean of its three highest; **Harsh** from 75, **Above average** from 50, **Average** from 25, else **Mild**. With
  fewer than 3 placed assets there is nothing to compare: no band.
- **Where.** Home › List: an Exposure column (its drivers and values on hover), the harshest first when its heading
  is clicked. Home › Map: "Colour by: Condition | Exposure" (each pin by its harshest asset). The asset's Overview ›
  Conditions: its band among the organisation's assets and the drivers that make it so.
- Kept for 6 hours, until the assets or their places change or new data is fetched. Weather data for part of the
  year only (a recent backfill) is said in the details.

Relating exposure to how assets degrade is step E6, below.

## Weather and wear: what defects go with (E6: Home's map, the asset's Conditions) [Enterprise]

Whether an organisation's defects come sooner, or grow faster, in periods its assets went through more of something
(`functions/src/commercial/weather-degradation.ts`, the commercial module; the page `/dashboard/weather-and-wear`, linked from Home's map coloured by
exposure and from the asset's Conditions):

- **Periods.** Each gap between two of an asset's inspections (What it went through, below), with weather data for at
  least half its days.
- **New defects.** For each kind of asset and defect class: the defects of that class first seen at the inspection
  that ends the period (not linked to one before), per year of the period. Every period of that kind of asset counts
  (none is a 0), on kinds where the class has ever been found.
- **Growth.** For each defect class and measure: each step along a defect track (the same defect at two visits, not
  across a repair: docs/AI.md, progression), its worse-way change per year, against the weather of that step.
- **Drivers.** The fleet drivers above, per year of the period (the mean sulphur dioxide as it is).
- **How strong.** Spearman's rank correlation ρ between each driver and the outcome, with how many periods or steps;
  **clear** when |ρ| > 1.96/√(n−1) (unlikely by chance alone at about 5 %), else "may be chance"; strong from 0.5,
  moderate from 0.3; the outcome where the driver is at or above its median and where below. Fewer than 8: nothing is
  said. A driver that didn't vary is left out. A driver chosen draws its periods (the asset's own marked on its page;
  assets the person can't see are counted, not named).
- **What it is not.** An association in the organisation's own history, not a cause: assets that went through more of
  one thing often went through more of another, and older assets can be both more exposed and more worn. It says what
  to look at. Worked out again after an hour, or with "Work it out again".

### Forecast warnings [Professional + Enterprise]

Severe weather coming to an asset with defects open (found at its latest inspection), said before it comes
(`commercial/weather-forecast-warnings.ts`, every 3 hours with the forecasts): storms (gusts 24.5 m/s or more, severe from 32.7), heavy
rain (50 mm in a day or 20 mm in an hour, severe from 100 mm), high waves (6 m, severe from 9 m), heat (40 °C), hard
frost (−15 °C). [Enterprise] also what its own history links its open defects with (clear and at least moderate):
gales (3 h or more), intense rain, rain (20 mm), freeze-thaw, a long wet spell (18 h humid above 0 °C), a hot day,
waves over 4 m (3 h): high when the link is strong, else moderate; and the warning names the defects and the link.
Only at or above the organisation's alert level. Kept with the after-event alerts (`forecast: true`), marked
**Coming**; Home has its own card ("with severe weather coming"); a new one is a notification to the asset's editors;
**passed** when its days are gone, **cleared** when no longer forecast.

### Storm-triggered recommendations [Professional + Enterprise]

After an event at or above the organisation's level (Admin › Organisation › Environmental data, "Propose an inspection
after": severe events (the default), high and severe, or nothing), looking again at the asset's open defects is
proposed: those seen at its latest visit that nobody has decided to repair or replace (undecided, to monitor, or a
record only), action **inspect** by 30 days after the event, a recommendation like any other (docs/ASSESS.md) proposed
by deepdive, which someone who may approve decides in Assess. [Enterprise] the defects its history links with that
weather come first and its reason says so. One per alert; none without such defects (the alert's "Plan an inspection"
is there). The alert shows "Inspection of N open defects proposed" (to Assess).

The `weather.alert` event (docs/INTEGRATIONS-PLAN.md) carries `alert.forecast` (and then `openDefects`, `related`) and
`alert.recommendation` (`{ id, cases }`).

Checked by `dev/smoke/degradation_smoke.py` (five made-up turbines, made-up weather and findings; an outside system
following the event feed).

## An asset's own sensors (Details › Sensors; read on the Overview and at tags) [Community + Professional + Enterprise]

An asset's own measurements, on the asset or one of its tagged parts (`functions/src/environment/sensors.ts`,
`api/sensors.ts`). They are set up with the asset (**Details › Sensors**, grouped by where they are: the asset as a
whole, then each tag in the tree's order with the way to it) and read where they matter (step E3a):

- **Overview › On-site sensors**: each with its latest reading and its recent hours, by where they are (read only;
  "Manage sensors in Details").
- **Tags & data map** (a tag chosen) and **Timeline › Trends** (a tag chosen; tags with sensors are listed, marked):
  "Sensors here", the tag's and those of the parts under it.
- **Review**, a finding at a tag: the sensors at its tags and the parts they are in, read at the image's capture (the
  camera's local time read in the asset's time zone), its hours around it charted with the moment marked.
- **At** a tag: chosen with the tag picker (the tree, folded; a search over every tag).
- **Many at once from a mapping file**: a CSV with a header row and a sensor a row, `name`, `measure` (a core
  measurement) or `label` and `unit`, and `factor`, `tag` (its name, code or id), `serial` if wanted; values with a
  comma in double quotes. Every row is checked first (an unknown tag or measurement, a name twice or already on the
  asset, said by line); nothing is added while one is wrong or the allowance would be passed; Details previews before
  adding (`POST /v1/assets/:id/sensors/bulk`, `dryRun`).

More on them:

- **Weather sensors** measure one of the core measurements (an anemometer: wind; a rain gauge: rain; a pyranometer:
  irradiance…), in its unit (a factor turns the sensor's own into it, e.g. km/h to m/s 0.27778). On the asset itself,
  they are its **top source**, hour by hour (merge.ts: on-site sensors, then the organisation's provider, the
  installation's provider, Open-Meteo): its Conditions, what it went through, capture checks and exposure ranking use
  them, and say so. Weather events are still worked out from the grid sources.
- **Condition sensors** measure anything else, named with their unit (vibration, strain, a corrosion probe's metal
  loss): charted on the asset.
- **Readings** come in batches through the API, from a person who may edit the asset or a service account given a
  role on it (up to 10,000 at a time; each time with its offset, or epoch; one sent again with another value is a
  correction, the value before kept in `sensor_corrections`; the future, older than `SENSOR_MAX_AGE_DAYS` (400), no
  offset, no time and not-a-number are refused, the rest kept), or as a CSV file (a time column, then a column per
  sensor named as on the asset; or rows of time, sensor, value; times without an offset taken as UTC, any age). Raw readings are kept 90 days (`sensor_raw`; two years with
  TimescaleDB), then in the archive; hourly summaries (min, max, mean, sum, count) for good (`sensor_hours`). docs/SENSOR-STORAGE.md.
- **Allowance:** Community 5 sensors per organisation, Professional 500, Enterprise unlimited.
- **Details › Sensors:** each sensor with its latest reading and its recent hours charted; adding one; many from a
  mapping file; readings from a CSV file; how a script sends readings (a `curl` example with the sensor's address).
- A weather sensor at a tag is kept and charted; it becomes that part's own source once tags have places (E4).

Alarms on a sensor's readings: docs/SENSOR-ALARMS.md (integrations plan I3). MQTT: docs/MQTT.md. Readings by source tag and mapping templates: docs/SENSOR-FEEDS.md. How readings are kept over the years (the archive, TimescaleDB): docs/SENSOR-STORAGE.md.

Routes: `GET/POST /v1/assets/:id/sensors` (with the asset's time zone), `POST /v1/assets/:id/sensors/bulk`,
`PATCH/DELETE /v1/sensors/:id`, `POST/GET /v1/sensors/:id/readings`, `POST /v1/assets/:id/sensors/csv`. Checked by
`dev/smoke/sensors_smoke.py`, `sensors_tags_smoke.py` and `tag_picker_smoke.py`.

## Tags with their own place (E4: Tags & data map, the asset's Conditions) [Community + Professional + Enterprise]

A solar park's blocks, a wind farm modelled as one asset, or a pipeline's sections can lie kilometres apart, in different weather grid cells. A tag can have its own place, and then its own weather (`functions/src/environment/tag-places.ts`).

**Where a tag is**, the first of:
1. **its own place**, which comes from one of:
   - **set on the map** in the Tags & data map (Place › Set on the map, Move, Clear);
   - **from a file**: a CSV of `tag` (its name, code or id), `lat` and `lon`, all rows checked first;
   - **from the plant layout**: each tag drawn on a georeferenced plant layout at its point (the layout's coordinate system, converted by the layout service), and each tag above them at the middle of theirs. Hand and file places are kept;
2. the nearest tag above it with a place;
3. the asset's place, else its site's.

**What follows from a tag's place:**
- **Weather pulls:** every placed tag's grid cell is fetched like an asset's, as often as its organisation may.
- **Conditions:** the asset's Conditions panel has an **At** choice (the whole asset, or each tag with its own place), and "Its conditions" on the tag opens it there. The weather is that place's cell's. Weather sensors on the tag, and on the tags up to the one giving the place, come first; the asset's own sensors only where the place is the asset's.
- **Alerts:** after-event alerts look at every placed tag's cell too. An alert on the asset names the tag hit ("Storm, gusts 34 m/s at Block B").
- **Forecast:** `GET /v1/assets/:id/forecast?tag=` gives a tag's forecast.
- **Capture conditions:** these use the cell where the photos were taken (their GPS), else the asset's.

**Routes:**

    GET  /v1/assets/:id/places                 its place and each placed tag's (cell, own weather or not); geoLayouts
    PUT  /v1/tags/:id/place                    { lat, lon } | { clear: true }
    POST /v1/assets/:id/tag-places             { csv, dryRun? } | { fromLayout: true }
    GET  /v1/tags/:id/environment?from=&to=&vars=   as an asset's, at the tag's place

Checked by `dev/smoke/tag_places_smoke.py`.

## API (`functions/src/api/environment.ts`)

| Route | What |
|---|---|
| `GET /v1/operator/environment` | Operators: the source, its limits, what is held, the last run |
| `PUT /v1/operator/environment` | Operators: `{ mode, baseUrl?, apiKey?, minHours?, backfillDays?, retentionYears?, nonCommercial? }` |
| `POST /v1/operator/environment/test` | Operators: `{ lat, lon }` one day at a place |
| `POST /v1/operator/environment/run` | Operators: fetch now (`{ all: true }`: every cell) |
| `GET /v1/orgs/:orgId/environment` | Its members: how often, what the tier allows |
| `PUT /v1/orgs/:orgId/environment` | Its administrators: `{ pullHours?, alertLevel?, recommendAfter? }` (Professional, Enterprise) |
| `GET /v1/assets/:id/environment?from=&to=&vars=` | Those who may see the asset: its place and cell, the credits, its days (hourly values for up to 92 days, else daily summaries) and the events in the range |
| `GET /v1/assets/:id/exposure` | Those who may see the asset: what it went through, period by period between its inspections, and since the last |
| `POST /v1/operator/environment/disasters` | Operators: start reading GDACS now (else nightly) |
| `GET /v1/orgs/:orgId/event-alerts?status=` | Its staff: its assets' after-event alerts (open and planned by default) that they can see |
| `GET /v1/orgs/:orgId/exposure-fleet` | Its staff: its placed assets' drivers, ranks, scores and bands (those they can see) |
| `GET /v1/assets/:id/exposure-rank` | Those who may see the asset: its own rank only |
| `GET /v1/assets/:id/forecast` | Those who may see the asset: the next 7 days, hourly (Professional, Enterprise) |
| `GET /v1/assets/:id/event-alerts` | Its editors and the organisation's staff: its alerts |
| `PATCH /v1/event-alerts/:id` | Its asset's editors: `{ status: open, acknowledged, dismissed, note? }` |
| `POST /v1/orgs/:orgId/event-alerts/check` | Its administrators: checked now (else after each fetch); `?forecast=1` the forecast warnings too (`{ assetIds }` for some) |
| `GET /v1/orgs/:orgId/degradation?refresh=` | Its staff: what its defects go with (E6; Enterprise) |
| `GET /v1/assets/:id/degradation` | The organisation's staff: the groups of its defect classes, its points marked |
| `GET /v1/orgs/:orgId/weather-provider` | Its members: the connectors, its provider (never the key), what it has given |
| `PUT /v1/orgs/:orgId/weather-provider` | Its administrators: `{ connector, label, attribution?, baseUrl?, user?, apiKey?, custom?, historyDays?, enabled?, licensed: true }` |
| `POST /v1/orgs/:orgId/weather-provider/test` | Its administrators: the same body (or the saved provider): yesterday at its first placed asset, or `{ lat, lon }` |
| `POST /v1/orgs/:orgId/weather-provider/run` | Its administrators: fetch now |
| `DELETE /v1/orgs/:orgId/weather-provider` | Its administrators: the provider removed, with all its data |
| `GET/PUT/DELETE /v1/operator/environment/provider`, `POST …/test`, `POST …/run` | Operators: the installation's provider, the same (with `holder`: who holds the licence) |
| `PUT /v1/operator/edition` | Operators: `{ level: community, professional, enterprise }` (a plain switch until licence keys) |

## Events (E2)

Each day gone by is checked for **weather events** as it is fetched (`functions/src/environment/events.ts`; worked
out again while the day is preliminary). One row per cell, day and kind (`env_events`):

| Event | When | Severity |
|---|---|---|
| Gale | a gust of 17.2 m/s or more (Beaufort 8), and no storm | minor |
| Storm | a gust of 24.5 m/s or more (Beaufort 10) | moderate; 28.5 high; 32.7 severe |
| Heavy rain | 10 mm in an hour, or 50 mm in the day | moderate; 20 mm/h high; 30 mm/h severe |
| Heavy snow | 10 cm in the day | moderate; 30 cm high |
| Heat | 35 °C | moderate; 40 °C high |
| Hard frost | −15 °C | moderate; −25 °C high |
| Freeze-thaw | below and above 0 °C the same day | minor |
| Dust episode | dust 300 µg/m³ in an hour, or PM10 150 µg/m³ on the day's average | moderate; dust 1000 high |
| High waves | 6 m significant wave height | moderate; 9 m high |

**Disasters reported near assets** come from [GDACS](https://www.gdacs.org) (the Global Disaster Alert and
Coordination System: the European Commission's JRC and the United Nations; free, no key, credit asked;
`functions/src/environment/gdacs.ts`). Its alerts are automatic and unconfirmed, so they are shown as "reported near",
never as damage.

- **Tropical cyclones**: the cells inside the cyclone's swath, the areas its winds reached 60, 90 or 120 km/h over its
  life (GDACS's geometry; severity moderate, high, severe). GDACS's own point for a cyclone is only where it was last
  reported, often thousands of km from where it struck. The event is dated to the cyclone's first day.
- **Earthquakes, floods, volcanoes, wildfires, droughts**: the cells within a distance of where it was reported, by
  kind and alert level (for example earthquakes 50/150/300 km for green/orange/red), with the distance kept.
- Read nightly by the jobs worker (`environment-disasters`, 03:40 UTC) in 30-day windows, back to the oldest data the
  first time and again when new cells appear, ten minutes a night at most (it goes on the next night); then the last
  3 days again, as alerts change. GDACS answers the same request in seconds or not for minutes, so each request has
  short waits and several tries. A cyclone's track (minutes to come for a big one) is kept once fetched (`env_tracks`);
  a cyclone whose track GDACS won't give, or that the night had no time left for, waits and is tried again on the
  next runs (given up after 5 tries; listed on the Operator card; `installation/environment-gdacs`).

## What an asset went through (E2)

For each period between two of an asset's inspections, the year before its first, and since its last, an **exposure
profile** from its cell's days and events (`functions/src/environment/exposure.ts`):

| | |
|---|---|
| Rain | total mm, wet hours (0.1 mm or more), intense hours (10 mm or more), the most in an hour |
| Wind | highest gust, gale hours (17.2 m/s), storm hours (24.5 m/s) |
| Temperature | lowest and highest, frost days, freeze-thaw cycles, hot days (35 °C) |
| Time of wetness | hours with humidity 80 % or more above 0 °C (as ISO 9223 counts them for atmospheric corrosion) |
| Sun | solar energy (kWh/m²), UV dose (the sum of the hourly UV index) |
| Dust and air | dust days, the most dust, mean sulphur dioxide |
| Sea | highest waves, hours over 4 m |
| Events | each kind's count, the ten worst |
| Coverage | the period's days, days with data, days known only as daily summaries (hour counts then partial) |

Each closed period is kept (records kind `exposure`, id the inspection that ends it) once it is final, more than 8 days
before the newest data, so it outlives the hourly values; until then it is worked out again (nightly,
`environment-exposure`, 04:10 UTC, and when asked). The period since the last inspection is worked out when asked. This
is what step E6 relates to how assets degrade.

## On the asset

Overview › **Conditions**: the last 7 days, 30 days or year: the highest gust, rain in all (and wet hours), coldest to
warmest, most dust, highest UV and waves, and charts (hourly up to a month, daily for a year); the period's events,
newest first (severity, peak, hours, a disaster's distance and GDACS report); and **What it went through**, since the
last inspection by default, any earlier period chosen from a list; with the credits.

Checked by `dev/smoke/environment_smoke.py` (against Open-Meteo's free API with made-up assets, inspections and events).
