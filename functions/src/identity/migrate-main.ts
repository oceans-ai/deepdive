/**
 * Move an organisation from the older member roles to grants (migrate.ts). A dry run unless --apply; prints what it makes.
 *
 *   docker run --rm --network host -v "$PWD/functions:/f:ro" -w /f \
 *     -e DATABASE_URL=postgres://deepdive:local-dev-password@localhost:5434/deepdive node:22-bookworm-slim \
 *     node lib/identity/migrate-main.js --org <orgId> [--apply]
 *     node lib/identity/migrate-main.js --all [--apply]     every organisation not on grants yet (the cut-over)
 */
import { pgStore } from '../api/pg-store';
import { moveToGrants } from './migrate';
import { useStoreIdentity } from '../access';

async function main() {
  const args = process.argv.slice(2);
  const all = args.includes('--all');
  const orgId = args[args.indexOf('--org') + 1];
  if (!all && (!args.includes('--org') || !orgId)) { throw new Error('Say which organisation: --org <orgId>, or --all'); }
  const apply = args.includes('--apply');
  if (!process.env.DATABASE_URL) { throw new Error('DATABASE_URL: the Postgres database'); }
  const store = await pgStore(process.env.DATABASE_URL), close = () => store.close();
  useStoreIdentity(store);
  try {
    const ids = all ? (await store.records.list('organisations', {})).filter((o: any) => o.accessModel !== 'grants').map((o: any) => o.id) : [orgId];
    for (const id of ids) {
      const report = await moveToGrants(store, id, { apply });
      console.log(all ? `${id}: ${JSON.stringify(report)}` : JSON.stringify(report, null, 2));
    }
    if (all) { console.log(`${ids.length} organisation(s)`); }
    console.log(apply ? 'APPLIED' : 'DRY RUN (nothing written; --apply to move)');
  } finally { await close(); }
}
main().then(() => process.exit(0)).catch(e => { console.error(e.message || e); process.exit(1); });
