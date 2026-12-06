# Assess: one view to decide what to do about each defect

Plan of 2026-11-24 (the user's decisions): one place where whoever decides on actions sees everything known about each defect, then records what to do (recommendations), sends it to maintenance (a generic API), and hears back what was done (which also teaches the AI). Order:

1. **Assess view and the evidence providers** (wind turbines first, then every asset by place). Done.
2. **Recommendations**: action, urgency, reason (prefilled from the profile level's action), scope, who decided, status. Anyone given the permission may decide (an Accountable Owner, a named engineer, or someone else). Done.
3. **Maintenance out**: a generic work-request API and signed webhooks; the maintenance system's references on assets and tags. Connectors for named systems later. Done (docs/MAINTENANCE.md).
4. **Maintenance in**: `POST /v1/maintenance/updates` (service accounts) and "Record what was done" in Assess; lifecycle events; a defect seen again after its repair flagged "came back". Done (docs/MAINTENANCE.md).
5. **Outcomes as labels** for the AI and for growth (repairs, "no defect found", "worse than reported"). Done (docs/MAINTENANCE.md, "What it teaches").
6. Data streams, as one more evidence provider.

## The Assess tab (asset › Assess; every asset)

Built around the defect, not the data source (`functions/src/api/assess.ts`, `frontend/src/app/workspace/assess.component.ts`).

- **A case** is one defect over time: findings linked as the same defect across visits (`defectId`), joined with those linked across methods (`together`, e.g. a thermal and a visual finding of one defect); other views of it (`duplicateOf`) are counted once.
- **Its place** comes from the finding's values: on a wind turbine the blade, distance from root, side and chord, the tower height and facing, the nacelle location, however they were set (by a person, from a photo's place on the blade, or from the 3D model: `blade-places.ts`); on a jacket its member, face and elevation; on a substructure its elevation and clock position. Else its module on a solar plant, else its tags.
- **Its flags**: worse or better than at the visit before, new at the last visit, seen by more than one method, only an AI's so far (no one accepted it), not reviewed, not placed, not seen at the last visit (repaired, or out of view?). Cases are ordered most urgent first: the worst condition now, then getting worse, then new, then seen by two methods, then undecided; those not seen at the last visit last.
- **The screen**:
  - on the left, the cases with filters (getting worse, new, severe, needs review, not seen last visit, not placed) and by part of the turbine;
  - in the middle, for a wind turbine, the turbine drawn flat (three blades by distance from root, with the leading edge on top and the trailing edge below; the tower by height; the nacelle), each case pinned in its condition's colour as at the visit chosen on the slider (hollow when not recorded at that visit); for a solar plant with a plant layout, the **plant map**: the layout's modules, each with a defect in the colour of its worst as at the visit chosen, the chosen defect's module outlined, a click on a module opening its most urgent defect (again: the next one); for any other asset, its defects **by place** (each tag, module or jacket member with its worst condition and a pin per defect; a plant's modules grouped by station); or the 3D model when the asset has one;
  - on the right, the case's evidence.
- **Sizes**: the turbine's 3D model's, else estimated from the farthest finding (as the blade and tower maps do).

## Evidence providers

Each source answers the same question: what do you have for this defect, here, over this time? A provider is `{ key, title, collect(context) }` in `assess.ts` (`EVIDENCE`); data streams are added as one more.

| Provider | What it gives |
|---|---|
| `findings` | each finding of the case: its picture, outline, method, level, measurements, place, note, AI confidence, checker, ΔT, other views |
| `pictures` | **other pictures of this place**, marked or not, from every visit (`assess-pictures.ts`). Solar: every picture placed on the plant layout that shows the defect's module, its outline drawn and the picture cropped around it (cut from the original at full resolution in the background, kept in `assess-crops/`: the page asks again while they are made), the most centred view first; and the wide (visual) twin of each of its thermal pictures, whole when not placed. Wind: the photos whose place on the blade (or tower) a person said with two marks (`zoom-grids.ts` bladePlace) that reach the defect's distance from the root (its height), give or take 3 m, the spot between the marks boxed and the photo cropped around it, its side first; and the photos placed on the turbine's 3D model (each visit's posed copy, its `cameras.json`): the defect's place put on the model (`turbine-frame.ts`, the same axes as the service's `geometry.py`: on the blade's pitch axis at its distance from the root, on the tower's surface at its height and facing) and projected through each photo's camera; offered when it lands inside the photo, the fit put that photo on the model (within 2°), the tower isn't in the way and a metre there is at least half a percent of the photo's width; boxed as wide as the blade's chord there; photos that see its side first, close-ups before photos of much of the turbine, a photo placed by hand wins over the model's. The box is as good as the fit: a blade's width off in a distant shot is usual. What tells why: soiling, shading, broken glass, erosion around a crack, or nothing to see |
| `standard` | what the inspection's class says: its description, the level's description and action, the standard it is from |
| `events` | what happened to the asset since the defect was first seen (repairs, replacements, maintenance, storms), at its tags when both have them |
| `alerts` | growth alerts on its findings (for the people working on the asset) |

## Recommendations (functions/src/api/recommendations.ts)

What to do about a defect, or several that one job deals with, proposed from a case in Assess.

| Field | Values |
|---|---|
| action | `none` (record only), `monitor`, `repair`, `replace`, `inspect` (further inspection, with its method), `assess` (engineering assessment), `make-safe` (now) |
| urgency | `immediate`, `by` (a date), `next-outage` (the next planned maintenance), `next-inspection` |
| reason | why; Assess prefills it, and the action and urgency, from what the class's level says (the profile's action) |
| status | `proposed` → `approved` → `sent` (to maintenance) → `in-progress` → `done`; `deferred` (with why) from approved, sent or in progress, and back to approved; `rejected` when decided; `cancelled` by its proposer before a decision |

- **Who**: anyone who may add data on the asset proposes; anyone who may approve there decides (an Accountable Owner, a named engineer, anyone given the role: the user's decision of 2026-11-24). On organisations not yet on grants, the asset's editors decide.
- **Critical** (make safe now, or a defect at its class's highest level, as the signing tier counts it): decided with the second-signature permission (`approve-critical`), by someone other than its proposer.
- **Qualifications**: when the organisation asks for qualifications to sign, the decider needs one valid today for the tier (T2, or T3 when critical); it is kept with the decision.
- **History**: each step is kept on the record (`history`: who, when, note).
- **In Assess** each case shows its decision (the newest standing one), with the "No decision yet" filter; the evidence panel shows the recommendation and its next steps, or the form. **One job for several defects**: tick them in the list, then "Recommend one job" (with a scope, e.g. "Blade A leading edge, 10–20 m"); each of them shows the recommendation, which names the others.
- **In the findings export** the Recommendation columns (action, when, status, why, decided by) carry the decided recommendation of each finding's defect.
- **A client** sees decided ones only (approved and after), never proposals or rejections.

    GET   /v1/assets/:id/recommendations         the asset's, newest first
    POST  /v1/assets/:id/recommendations         { caseIds, action, method?, urgency: { kind, date? }, reason, scope? }
    PATCH /v1/recommendations/:id                the same fields, while proposed
    POST  /v1/recommendations/:id/decide         { decision: approve | reject, note? }
    POST  /v1/recommendations/:id/status         { status, note? }

- **In reports**: the section "Recommendations" (report templates' section catalogue, for client and internal reports) tables the decided recommendations about the inspection's defects (the `recommendations` collection: findings' references, defects, where, action, when, why, status, decided by, work order, what was done), the most urgent first.

## Who sees what

A client sees only the findings people stood behind (`client-view.ts`, docs/IDENTITY.md "What clients see of findings"); the AI's alerts are for the people working on the asset.

## API

    GET /v1/assets/:id/assess                 its cases (most urgent first), visits, sizes (a turbine's), places, kind (wind or other): its people
    GET /v1/assets/:id/assess/cases/:caseId   one case's evidence, by provider

## Checks

`dev/smoke/recommendations_smoke.py`: proposing, refusals, deciding (critical ones), the steps after, Assess and the export, a client's view, recommending and approving in the browser.

`dev/smoke/assess_plant_smoke.py`: a made-up plant's layout: cases on modules, the plant map, places grouped by station, By place.

`dev/smoke/assess_smoke.py`: cases on a made-up turbine (a chain over visits with its thermal finding and another view, flags, order, place, sizes), a case's evidence by provider, and the tab in the browser (the list, the pins, a filter, the evidence).
