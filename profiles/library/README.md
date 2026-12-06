# Profile library

Starting asset class profiles that Oceans AI publishes to every organisation (the `profile_library` records), each belonging to an industry pack (`functions/src/packs.ts`). An
organisation's owners and admins choose which to add and adjust their own copies; see
`frontend/src/app/models/profile.ts` for the shape.

The profiles are informed by the standards they list but do not reproduce them. Review them with the engineers who
use them before publishing a new version.

To publish (raises the version when the content changed):

    python3 dev/seed/publish_profiles.py                 # the dev stack, as the platform administrator (signed in through Keycloak)

The Offshore and floating wind profiles (industry packs P8, 2026-11-12) are first versions awaiting review by industry
experts: see `docs/P8-LIBRARY-PROFILES.md`.

## Schedules (timeline plan B1, 2026-11-13)

Each profile's `schedule` says how often each kind of data is due for assets of its classes:

- **Inspection items** name the inspection types that count for them (`inspectionTypes`). An older inspection without
  a type counts by its method (`methods`).
- **Maintenance items** are counted by maintenance events recorded for them on the asset's timeline.
- **Intervals** are `everyMonths`. An organisation can set its own per asset class (Admin › Inspection schedule), and
  an asset its own on its page.

Every item is a **draft** (`draft: true`), drafted from the standards the profile references and from common practice,
with its `basis` written as "informed by". None is a claim of compliance. They await review by industry experts, as the
P8 profiles do.

The drafts are written by `dev/seed/b1_schedules.py`. That script also added the inspection types the schedules need:

- tanks: routine visual, formal external, internal;
- vessels: external, internal;
- piping: external visual, thickness survey;
- offshore substations: topside visual, thermal of electrical, ROV foundation;
- general assets: general visual;
- wind turbines: tower and foundation visual;
- jackets: above-water visual.

## Measurement limits (timeline plan B3, 2026-11-13)

A profile's `limits` give screening values for condition measurements: `limit`, an earlier `warn`, and optionally
`relativeTo: "nominal"` (percentages of a tag's nominal value). They are drafted only where the referenced standards
give a common one (`dev/seed/b3_limits.py`), each marked `draft` with its "informed by" `basis`. Organisations set
their own per asset class (Admin › Measurement limits), and a tag its own.
