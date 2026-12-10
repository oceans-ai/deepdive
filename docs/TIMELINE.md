# Timeline and compare (step B)

Users see how their assets' condition progresses across all their data over the assets' life. Agreed 2026-11-13.

| Slice | What | State |
|---|---|---|
| B1 | Schedule per source (inspections and maintenance) and lifecycle events | Done |
| B2 | The timeline over the asset's life: a lane per kind of data, due dates and overdue gaps, a condition summary | Done |
| B3 | Trends per tag: measurement charts with rates, defect histories, measurement limits in profiles | Done |
| B3b | Trends on the Timeline tab: a solar block's plant (modules by trend, roll-ups, the card), other assets' tag tree; measurements in the side panel | Done |
| B4 | Projections (to a limit, to the next severity class), with who sees them | Done |
| B5 | Compare any two dates: the nearest data sets of each kind; new / worse / same / better / cleared / not re-inspected | Done |
| later | 3D model change between visits (after step C) | |

## Decisions (2026-11-13)

- **Default frequencies.** Every asset class has a regulatory frequency by default. Organisations change it per source
  of data (inspections, maintenance, and later control-system data streams).
- **Who sees projections:**
  - **Straight away:** the working team, meaning people with a role on that inspection's team (inspectors, reviewers,
    the Accountable Owner) and the vendor's staff who analyse its data.
  - **Only once the data is reviewed and the report approved:** everyone else, including senior members without a team
    role, and clients.
- **Drafts.** Default intervals are drafted from the standards ("informed by") and marked for industry experts' review.

## B1: schedule and lifecycle events

**Where intervals come from** (`functions/src/schedule.ts`):

1. The profile's `schedule` (profiles/library/README.md): the organisation's own profile of the asset's class, else the
   library's.
2. The organisation's own interval per asset class (`organisations.schedules`).
3. The asset's own (`assets.schedule`). An asset with only the older `inspectionIntervalMonths` has every inspection
   item at that interval.

An interval of 0 means "not needed".

**Next due.** Each item is due its interval after its last time:

- **Inspection items:** the latest inspection of one of their types, or, for an inspection without a type, of their
  lead method.
- **Maintenance items:** the latest maintenance event recorded for them.
- **Before the first time:** due after commissioning.

The asset's summary keeps `schedule` (each item) and `nextDue` (the soonest). The weekly due list names each item due.

**Lifecycle events** (`api/lifecycle.ts`, `asset_events`):

- Kinds: commissioning, maintenance, repair, replacement, modification, storm, incident, decommissioning, other.
- Each has a date and an optional end date, a title, a note, and tags.
- A maintenance event can name the schedule item it was done for.
- Events are added on the asset's Timeline tab and appear in its event list.

**Screens:**

- The asset's **Schedule** panel on Overview: each item, how often and where that comes from, last time, next due,
  overdue. Editors can change an item's interval or mark it not needed.
- **Admin › Inspection schedule:** per asset class, the default and the organisation's own, with what it is informed
  by. Those who keep the standards change it.

**Endpoints:**

- `GET/POST /v1/assets/:id/events`, `PATCH/DELETE /v1/events/:id`
- `GET/PUT /v1/assets/:id/schedule`
- `GET/PUT /v1/orgs/:orgId/schedules`
- Live: `{type: 'asset', assetId, kind: 'events'}`

Test: `dev/smoke/lifecycle_smoke.py`.

## B2: the asset's life on one time axis

The Timeline tab opens with **Over its life** (`workspace/asset-lifeline.component.ts`), an SVG swimlane chart.

**Lanes:**

- **Condition:** after each inspection, the worst condition of the latest inspection of each kind (by inspection type,
  or by method for those without one), in the condition colours with their label. Consecutive inspections with the
  same condition join into one band. The tag filter scopes it to a tag.
- **One lane per schedule item:**
  - *When it was done:* inspections are coloured by their condition and open on click; maintenance is grey.
  - *Overdue stretches:* hatched, from when it fell due (after the last time, or after commissioning) to when it was
    next done, or to today.
  - *Next due:* a diamond when it lies ahead.
- **Other inspections:** those no item counts.
- **Lifecycle events** and **Reports.**

**Around the lanes:** the time ranges are Whole life, 5 years and 2 years (months along the top), with a today line.
Every mark and band has a tooltip and takes keyboard focus. The event list below the chart is its table view. The
schedule endpoint gives each item's `done` history and the asset's `commissioned` date.

Test: `dev/smoke/lifeline_smoke.py`.

## B3: trends per tag, and measurement limits

**Which way is worse.** Each condition measurement says which way is worse (`packs.ts` `worse`): wall thickness and
burial depth down; metal loss, pit depth, CP potential, marine growth, scour, free span, ΔT, sizes and damaged area up.
Measurements of where something is (KP, elevation, clock position, distance from root) have none and aren't trended.

**Limits** (`functions/src/limits.ts`):

- **Precedence:** a tag's own (absolute), else the organisation's for the asset class, else the profile's.
- **Relative limits:** a profile or organisation limit can be a percentage of the tag's nominal value (wall
  thickness: 80 % of nominal, warn at 90 %). The nominal comes from the tag, or else from the findings' nominal
  thickness.
- **Library drafts** (`dev/seed/b3_limits.py`), screening values only, for expert review:
  - CP potential −800 mV vs Ag/AgCl (warn −850);
  - wall thickness 80 % of nominal;
  - metal loss 20 % (warn 10 %);
  - marine growth 100 mm (a placeholder for the design allowance);
  - burial depth 0.6 m (a placeholder for the target burial).

  These are on the offshore, subsea and wind profiles. Everything else is set per organisation or tag.

**Trends** (`models/trends.ts`, `workspace/asset-trends.component.ts`, on the Timeline tab):

- **What's charted:** each condition measurement at each tag, the worst value of its findings at each inspection.
- **On each card:**
  - the rate per year (least squares) and whether it is getting worse;
  - the limit and warning lines;
  - the state: past its limit, past its warning, within its limit, or no limit set.
- **Order:** past limits first.
- **Where it's worked out:** in the app, from the findings the page already has, so sealed and blind inspections show
  as everywhere else.
- **Sizes:** the outline's length and area count as measurements.
- **Tag limits:** the asset's editors set a tag's own limit (and nominal) on its card.

**Defect histories:** same-defect chains (linked in Compare) with two or more visits. Each visit shows its severity and
size.

**Admin › Measurement limits:** per asset class, the profile's limit beside the organisation's own, with what it is
informed by.

**Endpoints:** `GET /v1/assets/:id/limits`, `PUT /v1/tags/:id/limits`, `GET/PUT /v1/orgs/:orgId/limits`.

Test: `dev/smoke/trends_smoke.py`.

## B3b: trends on the Timeline tab

The asset's **Timeline** tab holds all of its trends, across all its inspections, in this order:

1. **Over its life.**
2. **Trends:** two panes, the map on the left and the details on the right.
3. **Findings per inspection:** by severity (moved here from Overview), folded at first.
4. **Events** (see "Overview and Timeline" below).

Progression was retired with B5: the asset's Compare tab answers "what changed" between any two dates. The
Timeline links there ("Compare two dates").

**A solar block** (its kind has plant layouts) shows its plant (`workspace/asset-plant-trends.component.ts`):

- modules by trend, the parts of the plant as boxes, the trend card;
- for a module picked: its trend, its measurements over time with their limits (ΔT, sizes, others, from
  `asset-trends` in its side-panel form), its defect histories, and its findings inspection by inspection, each
  opening that inspection's plant map.

**Other assets** show their tag tree (`workspace/asset-tag-trends.component.ts`):

- each tag with the worst state of the measurements under it (past its limit, past its warning, getting worse);
- for the tag picked (or the whole asset): its measurement trends, limits (set a tag's own there) and defect histories.

There is no separate Plant trends tab: its old address opens the Timeline. An inspection's Plant map stays its condition
only.

**Each module's trend:**

- **What's tracked:** its ΔT (else its severity) across the asset's inspections.
- **Clean only when looked at:** an inspection "looked at" a module when it has findings on the module's row. A module
  abnormal before and clean in a later inspection that looked at it counts as clean then, so a repair shows as
  improving. A row not flown again tells nothing (compare's "not re-inspected", B5).
- **Worse / better / stable:**
  - getting worse is warm, improving cool, stable grey;
  - with ΔT, worse means more than 1 K a year; the colour steps go up at 3 and 6 K a year;
  - the colours are their own diverging pair (`--dd-trend-*`, light and dark, the first steps checked against the
    middle with the palette validator), not the status colours.
- **Recurring** (abnormal in 2+ inspections in a row): ringed.
- **Past the limit** (Admin › Measurement limits for ΔT; without one, severe): outlined in red.

**Roll-ups:**

- **The hierarchy:** the plant's structure (PDT, BJ, string), else stations and rows.
- **The boxes:** at each level, the parts one level down are drawn as boxes, coloured by their share of modules
  getting worse less those improving. Each has a badge ("6↑ !") and a red outline when something in it is past the
  limit. A click opens it.
- **The last two levels:** the boxes are only outlined and the modules show their own trend.

**The trend card:**

- **For a part:**
  - counts (getting worse, improving, recurring, past the limit);
  - worst ΔT and modules with findings, inspection by inspection;
  - a projection box (B4);
  - its parts or modules, worst trend first, each opening.
- **For a module:** its trend, recurring and past-limit badges, its ΔT inspection by inspection, and its findings
  inspection by inspection. Each finding opens that inspection's plant map at the module (`?module=`).
- **Breadcrumb:** back up the levels.

The plan's ground now follows light and dark (`--dd-viewer`).

Test: `dev/smoke/plant_trends_smoke.py`.

## B4: projections

**The maths** (`frontend/src/app/models/projection.ts`): a straight line through the points (least squares), from the
latest value at the fitted rate.

- **Measurements:** when it reaches its warning (while not yet past it), else its limit.
- **Defects** (a same-defect chain): when its severity becomes the next level.
- **Solar modules:** to the ΔT limit when one is set, else to severe.
- **Caveats:** two inspections make a rough projection, and it says so. One inspection makes none. Nothing is projected
  beyond ten years.
- **From older data:** a projection that lands before today says what it would have done ("would have reached its
  warning around Oct 2025").

**Who sees them** (decided 2026-11-13): a projection is worked out only from the inspections the viewer may project
from (`GET /v1/assets/:id/projection-access`):

- **The working team (from the latest data):** on the inspection's team (a role on it, or the older people list), or
  staff of the organisation doing it (`performedBy`, or its own organisation when that is a vendor).
- **Everyone else (senior members without a team role, clients): approved inspections only.** An inspection is approved
  when its final report is approved, which seals it.
  - Their projections say "Based on approved reports up to …".
  - With none approved, they read "A projection shows once a report with this data is approved".

**Where they show:**

- **Measurement trend cards:** a line under the rate, and a dashed extension on the chart to the limit.
- **Defect histories:** an "At this rate" column.
- **Plant trend card:** how many modules reach the limit (or severe) within about two years.
- **A module:** its own projection.

Tests: `dev/smoke/trends_smoke.py` (the working team, a client before and after approval) and
`dev/smoke/plant_trends_smoke.py`.

## Overview and Timeline: one place for each thing

Overview is "how is it now"; Timeline is "how did it get here".

**Overview** keeps:

- the tiles: Condition, Findings in latest, Last inspection and Next due;
  - Next due names the schedule item due soonest (from the asset summary's `schedule`) and says when it is overdue,
    and how many more are;
- the Schedule panel, Worst findings, the data map and the latest inspections.

Its "Findings per inspection" chart moved to Timeline.

**Events on Timeline** are one row per inspection, report or lifecycle event, newest first, grouped by year:

- the newest year is open and older years are folded; each year's header says what it holds;
- an inspection row shows its condition and its findings counted by severity, at the tag chosen in the filter;
  - "Worst 5" opens its five worst findings, each opening in Review, plus "Open in Review" for the whole inspection;
- there is no longer a row per finding; the type filter is Everything, inspections, reports or lifecycle events.

**Collapsible panels** (`shared/panel.component.ts`, `<app-panel key=…>`):

- every large panel on both tabs folds from its title;
  - Overview: Schedule, Worst findings, Data map;
  - Timeline: Over its life, Trends, Findings per inspection, Events;
- whether a panel is open is remembered per browser (`localStorage panel.<key>`);
- a folded panel shows a one-line summary beside its title ("2 overdue", "6 in 3 years");
- folded content stays in place, so a map or a chart keeps its state when it is opened again.

Tests: `dev/smoke/lifeline_smoke.py` (years, counts, worst findings, folding remembered) and
`dev/smoke/lifecycle_smoke.py` (the Next due tile, the Schedule panel folded and remembered).

## B5: compare any two dates

The asset's **Compare** tab (`compare/asset-compare.component.ts`, logic in `compare/asset-compare.ts`) shows the asset
at two dates and what changed between them.

**Which data each side uses.** For each kind of data (inspection method: visual, thermal, X-ray, UT, PAUT, PEC), the latest
inspection of that kind on or before the side's date. The "Data compared" panel lists them, and people can choose
another inspection for any side (marked "chosen").

- A kind whose latest inspection on the later date is the same one as on the earlier date was **not re-inspected**
  in between. What it showed then is reported as "Not re-inspected", never as "No change".
- **Default dates:** to the latest inspection, from the latest date some kind was re-inspected since (each kind's
  one-before-last inspection, the latest of those). So at least one kind shows a real change.
- **Quick choices:** Latest two, A year back, Whole life. The dates are kept in the address (`?from=…&to=…`).

**What changed**, per kind and overall (the most telling change across kinds):

| Change | Meaning |
|---|---|
| New | nothing at the earlier date (looked at, clean), something now |
| Worse | its worst condition went up |
| Not inspected before | the earlier side had no data of that kind there |
| Better | its worst condition went down, still something there |
| Cleared | something before, looked at again and nothing found |
| Not re-inspected | something before, not looked at again |
| No change | the same worst condition |

**Shown as:**

- **Tiles** with a count per change; a tile filters the table and the map.
- **On the plant** (solar blocks): the modules with a finding on either side, coloured by change on the trend scale
  (warm worse, cool better), not re-inspected as a ring. An inspection looked at a module when it has findings of that
  kind on the module's row, as the plant trends count it. Parts of the plant by level (PDT, BJ, string, or station,
  row) with their counts; a part outlines its modules, a module lists its findings on both sides.
- **By tag:** each tag's state on each side per kind, and its change ("Only changes" by default; on a solar block only
  the tags people made, since its own tags are the plant's parts). A tag opens the two inspections side by side, tag
  by tag (the inspection's Compare page).
- **Measurements:** each tag's value on each side, the change (worse or better by the measurement's worse way), and
  its limit state; "Not re-measured" when both sides are the same inspection.
- **Between the dates:** lifecycle events and inspections (those not compared say so).

The classic side-by-side viewer was retired before 1.0; its old address, `assets/:id/compare-classic`, opens Compare.

Tests: `dev/smoke/compare_dates_smoke.py`.
