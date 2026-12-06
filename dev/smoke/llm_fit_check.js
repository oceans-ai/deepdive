/*
 * The language model's GPU sizes (functions/src/llm-catalogue.ts fitOf), without the stack: on its own, recommended
 * with everything else in the edition, and the share of the GPU it takes.
 *
 *   docker run --rm -v "$PWD:/r:ro" node:22 node /r/dev/smoke/llm_fit_check.js
 */
const c = require('/r/functions/lib/llm-catalogue');
let ok = 0, all = 0;
const check = (what, pass) => { all++; if (pass) { ok++; } console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${what}`); };
const m = id => c.llmEntry(id);
const gpu = (gb, n = 1) => ({ name: 'Made-up GPU', count: n, memoryMB: Array(n).fill(gb * 1024) });
const M3B = 'mistralai/Ministral-3-3B-Instruct-2512', M8B = 'mistralai/Ministral-3-8B-Instruct-2512', M14B = 'mistralai/Ministral-3-14B-Instruct-2512';

let f = c.fitOf(m(M3B), gpu(16), 'community');
check(`16 GB, Community, Ministral 3B: fits with everything (${f.level}, ${f.recommendedGB} GB, share ${f.share})`, f.level === 'all' && f.recommendedGB === 16 && f.share < 0.85);
f = c.fitOf(m(M8B), gpu(16), 'community');
check(`16 GB, Community, Ministral 8B: only on its own, the warning says what moves to the processor (${f.level}: ${f.why.slice(0, 60)}…)`,
  f.level === 'alone' && f.fits === true && f.share === 0.85 && /processor/.test(f.why) && f.recommendedGB === 24);
f = c.fitOf(m(M14B), gpu(16), 'community');
check(`16 GB, Ministral 14B: doesn't fit (${f.level})`, f.level === 'no' && f.fits === false);
f = c.fitOf(m(M8B), gpu(24), 'community');
check(`24 GB, Community, Ministral 8B: with everything (${f.level}, share ${f.share})`, f.level === 'all' && f.share > 0.6 && f.share < 0.85);
f = c.fitOf(m(M8B), gpu(24), 'professional');
check(`24 GB, Professional (training too), Ministral 8B: only on its own (${f.level}, ${f.recommendedGB} GB recommended); training named`,
  f.level === 'alone' && f.recommendedGB === 32 && /training/.test(f.why));
f = c.fitOf(m(M8B), gpu(16, 2), 'professional');
check(`2 × 16 GB, Professional, Ministral 8B: with everything (${f.level}, ${f.gpus} GPU)`, f.level === 'all');
f = c.fitOf(m(M8B), null, 'community');
check(`no GPU known: unknown, not refused (${f.level})`, f.fits === null && f.level === null);
console.log(`\n${ok}/${all} checks passed`); console.log(ok === all ? 'RESULT: PASS' : 'RESULT: FAIL'); process.exit(ok === all ? 0 : 1);
