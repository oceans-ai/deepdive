/**
 * Every migration, in order (runner.ts; the rules: docs/DATA-CHANGES.md). Add new ones at the end with the next
 * number; never change, renumber or remove one that has been released (installations have it recorded as done).
 */
import { Migration } from './runner';

const packs = () => require('../api/packs');
/** A function's code, for a migration's fingerprint (released.json): changing it is changing the migration. */
const packsFn = (name: string): string => String(packs()[name]);

const BASELINE = (): string[] => [
  require('../api/pg-store').SCHEMA,
  require('../jobs/worker').JOBS_SCHEMA,
  require('../events').SCHEMA,
  require('../audit').SCHEMA,
  require('../changes').SCHEMA,
  require('../environment/env-db').ENV_SCHEMA,
  require('../environment/sensor-store').STORE_SCHEMA,
  `create table if not exists sensor_unknown_sources (org text not null, source text not null, via text not null, readings bigint not null default 0,
     first_at timestamptz not null default now(), last_at timestamptz not null default now(), primary key (org, source))`,
];

export const MIGRATIONS: Migration[] = [
  {
    id: '0001-baseline',
    description: 'The tables as of 0.9: records, the jobs outbox, the API events, the audit log, the change feed, weather and sensor readings',
    // every statement is "if not exists": installations made before migrations existed pass through it unchanged.
    // These definitions are released with it: changing one in place is changing this migration (released.json): a
    // change to a table is a new migration instead.
    inputs: () => BASELINE(),
    run: async ({ db }) => { for (const q of BASELINE()) { await db.query(q); } },
  },
  // The start-up fix-ups up to 0.9 (api/packs.ts), run once each now. Each uses the app's current rules (a pack from a
  // word set, an asset's industry from its kind): an installation catching up gets what this version would write.
  {
    id: '0002-organisation-packs',
    description: 'Organisations: their industry packs, from their role names and word sets (for those made before packs)',
    inputs: () => [packsFn('backfillPacks')],
    run: async ({ records, log }) => { const n = await packs().backfillPacks({ records }); if (n) { log(`packs given to ${n} organisations`); } },
  },
  {
    id: '0003-industries-list',
    description: 'The industries people and report templates choose from: the packs\' industries',
    inputs: () => [packsFn('ensureIndustries'), JSON.stringify(require('../packs').INDUSTRIES)],
    run: async ({ records, log }) => { const m = await packs().ensureIndustries({ records }); if (m.length) { log(`industries added: ${m.join(', ')}`); } },
  },
  {
    id: '0004-process-pack',
    description: 'Organisations with process plant: the Oil & gas and process pack beside Generic',
    inputs: () => [packsFn('splitProcessPack'), JSON.stringify(packs().MOVED_TO_PROCESS)],
    run: async ({ records, log }) => { const n = await packs().splitProcessPack({ records }); if (n) { log(`the Oil & gas and process pack given to ${n} organisations`); } },
  },
  {
    id: '0005-asset-industries',
    description: 'Assets: their industry from their kind of asset (for those written before the server set it)',
    inputs: () => [packsFn('fixAssetIndustries')],
    run: async ({ records, log }) => { const n = await packs().fixAssetIndustries({ records }); if (n) { log(`industry corrected on ${n} assets`); } },
  },
  {
    id: '0006-organisations-on-grants',
    description: 'Organisations: every one on roles and grants (the older member roles retired); work that belonged to no organisation given one',
    // its code and the conversion it reuses (identity/migrate.ts moveToGrants) are in its fingerprint: changing either
    // is a new migration
    inputs: () => [String(require('./m0006-grants').organisationsOnGrants), String(require('../identity/migrate').moveToGrants)],
    run: async ({ records, log }) => { await require('./m0006-grants').organisationsOnGrants({ records, log }); },
  },
];
