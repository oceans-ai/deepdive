/**
 * Run the store checks (store-conformance.ts) on Postgres:
 *
 *   docker run --rm --network container:deepdive-dev-service-net-1 -v "$PWD/functions:/f:ro" -w /f \
 *     -e DATABASE_URL=postgres://deepdive:local-dev-password@postgres:5432/deepdive node:22-bookworm-slim node lib/api/conformance-main.js
 */
import { pgStore } from './pg-store';
import { conformance } from './store-conformance';

async function main() {
  let failed = 0, total = 0;
  const check = (what: string, ok: any) => { total++; if (!ok) { failed++; } console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`); };
  const store = await pgStore(String(process.env.DATABASE_URL));
  try {
    await conformance(store, check, path => store.records.remove('datasets' as any, path));
  } finally { await store.close(); }
  console.log(`\n${total - failed}/${total} checks passed\nRESULT: ${failed ? 'FAIL' : 'PASS'}`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
