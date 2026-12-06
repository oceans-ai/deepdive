# Changing the data model

For developers. How deepdive changes the shape of its data without anyone losing data, whichever version they update
from. The machinery is in `functions/src/migrations/` (the runner, the list, the API's gate); this page is the rules.

## How data changes reach an installation

- **Migrations** (`functions/src/migrations/list.ts`) are numbered, forward-only steps. Each installation runs each one
  once, in order, when the API or the jobs worker starts; `schema_migrations` records what ran, when, by which version.
- While they run the API answers 503 "Updating your data (step n of m)" and the app shows it. A failed one stops there
  and says why; the operator restores the backup `./deepdive update` took first.
- An older version started on data a newer one converted refuses to start and touches nothing (it doesn't know a
  migration recorded in `schema_migrations`).
- Nothing changes data at start-up outside a migration. The fix-ups the API ran at every start up to 0.9 (organisations'
  industry packs, the industries list, the process pack split, assets' industries) are migrations 0002–0005.
- The commercial module's few tables are still created by the module itself (`if not exists`); its first change to
  them adds a migration list of its own, run the same way.
- Each part's own tables, indexes and triggers (the records, the jobs' outbox, the change log, the audit log, events,
  environmental data, the module's) are made at start only when that part's SQL changed since it last ran in this
  database (`functions/src/schema.ts`, recorded in `schema_applied`): even an `if not exists` index or column locks
  its table, so run at every start it made the API and the jobs worker wait on (or deadlock with) live writes.

## The rules

1. **Expand, migrate, contract.** Never change a shape in one step.
   - *Expand* (release N): add the new field, table or column. The code writes the new shape and reads both old and new.
   - *Migrate* (release N, as a migration): convert the existing data to the new shape.
   - *Contract* (a later release, normally the next MAJOR): stop reading the old shape, and remove it with another
     migration if it must go.
   Never rename or remove something in the release that introduces its replacement: someone may restore a backup from
   before it, or run the release before on the same data while deciding to roll back.
2. **A released migration never changes.** Not its id, not its code, not its order; never removed. Installations have it
   recorded as done and won't run it again. A fix is a new migration. `functions/src/migrations/released.json` holds each
   released migration's fingerprint; the checks fail if one changes, and a release fails if one isn't in it
   (`node dev/release/lock-migrations.js` adds the new ones when releasing).
3. **Numbered in order:** `NNNN-what-it-does`, the next number, at the end of the list, with a description people can
   read (the app shows it while it runs).
4. **Safe to run twice.** Write it so a second run changes nothing: `create … if not exists`, `add column if not exists`,
   updates that only touch records still in the old shape. The checks run every migration twice on a fresh database.
5. **Whole, or in batches that resume.** A migration runs in one transaction unless marked `batched`. Anything that
   goes through many records (findings, images, readings) is `batched` and uses `eachRecord`: each batch commits with
   how far it got, so a stop (a restart, a full disk) carries on where it stopped.
6. **Read old shapes tolerantly until the contract release.** For example an asset's kind is `classOfAsset` (its
   `assetClass`, else the older `assetType`); seed the old shape in tests too.
7. **Stored files keep their keys.** A file's path in the file store never changes once written. If files must be
   reorganised, a migration copies them to the new keys, checks them, switches the records, and only then (in a later
   release) removes the old ones.
8. **Third-party parts migrate themselves, one way.** Keycloak converts its own database when its version rises;
   Postgres stays on 16 (minor 16.x updates are safe). Moving Postgres to a new major version is its own planned step in
   `./deepdive update` (back up, dump, start the new version, restore, check), done when it's needed.

## Writing one

A migration works on the database (`db`, SQL) or on records (`records`: list, get, update by a change, create, the
store's shapes, on the migration's own connection), so it can reuse the app's code written for the store. One that uses
the app's current rules (an asset's industry from its kind) gives an installation catching up what this version would
write; when those rules later change in a way existing data must follow, that is a new migration. Put what it relies on
in `inputs` (0003 lists `INDUSTRIES`), so changing it fails the lock check and asks for that new migration.

```ts
// functions/src/migrations/list.ts, at the end
{
  id: '0002-finding-severity-scale',
  description: 'Findings: severity as a number from 1 to 5 (was a word)',
  batched: true,
  run: async ({ eachRecord }) => {
    const scale: Record<string, number> = { low: 1, medium: 3, high: 4, critical: 5 };
    await eachRecord('findings', async rows => rows
      .filter(r => typeof r.data.severity === 'string')            // only those still in the old shape: safe twice
      .map(r => ({ id: r.id, data: { ...r.data, severity: scale[r.data.severity] ?? 3, severityWord: r.data.severity } })));
  },
},
```

The code of that release reads both `severity` shapes; a later MAJOR stops reading words.

## Checking one

- `dev/smoke/migrations_check.js`: the runner, and every migration in the list run twice on a fresh database, with the
  released ones' fingerprints.
- `registry/test/version_upgrade.sh` (before every release, `FROM=<the previous release's tag>`): the previous
  version built and installed for real, seeded with records and stored files, updated with its own `./deepdive update`
  to this one plus a test-only migration, then rolled back, then updated again; every record (but the summaries the
  jobs worker recomputes) and every file compared at each step. It takes a while: it builds both versions' images.
- `registry/test/update_rollback_check.sh`: the same update and rollback steps quickly, with stand-ins for Docker.
