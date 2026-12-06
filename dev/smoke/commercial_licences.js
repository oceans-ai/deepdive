// The commercial module's third-party imports, and their licences (decided 2026-12-01: the module may only use what
// permits proprietary use): every package the module's files import must be
// under a permissive licence. A copyleft (GPL, AGPL, LGPL, MPL, EPL, SSPL, EUPL, CDDL) or unclear licence fails,
// unless it is offered "OR" a permissive one (jszip: MIT or GPL-3.0, taken as MIT).
// Run from functions/:   node ../dev/smoke/commercial_licences.js
const fs = require('fs'), path = require('path');
const MOD = path.join('src', 'commercial');
if (!fs.existsSync(MOD)) { console.log('no commercial module: nothing to check'); process.exit(0); }
const PERMISSIVE = /^(MIT|MIT-0|ISC|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|0BSD|Unlicense|CC0-1\.0|Zlib|Artistic-2\.0|BlueOak-1\.0\.0|Python-2\.0)$/;
const BUILTIN = new Set(require('module').builtinModules);
const imports = new Set();
for (const f of fs.readdirSync(MOD).filter(n => n.endsWith('.ts'))) {
  const s = fs.readFileSync(path.join(MOD, f), 'utf8');
  for (const m of s.matchAll(/(?:from\s+|require\()\s*'([^'.][^']*)'/g)) {
    const spec = m[1];
    const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
    if (!BUILTIN.has(name) && !name.startsWith('node:')) { imports.add(name); }
  }
}
// a package's own licence, and every package it pulls in (what the module's use brings along)
const seen = new Map();
function visit(name, from) {
  if (seen.has(name)) { return; }
  let dir = null;
  for (let d = from; ; d = path.dirname(d)) {
    const p = path.join(d, 'node_modules', name);
    if (fs.existsSync(path.join(p, 'package.json'))) { dir = p; break; }
    if (d === path.dirname(d)) { break; }
  }
  if (!dir) { seen.set(name, 'NOT INSTALLED'); return; }
  const j = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  seen.set(name, typeof j.license === 'string' ? j.license : JSON.stringify(j.license || j.licenses || 'UNKNOWN'));
  for (const dep of Object.keys(j.dependencies || {})) { visit(dep, dir); }
}
for (const n of imports) { visit(n, process.cwd()); }
const ok = l => l.replace(/[()]/g, '').split(/\s+OR\s+/).some(x => x.split(/\s+AND\s+/).every(y => PERMISSIVE.test(y.trim())));
const bad = [...seen.entries()].filter(([, l]) => !ok(l));
console.log(`the module imports ${imports.size} packages (${[...imports].join(', ')}), ${seen.size} with what they pull in`);
if (bad.length) { console.log('FAIL  not permissive or unclear:', bad.map(([n, l]) => `${n} (${l})`).join('; ')); process.exit(1); }
console.log('PASS  every one under a permissive licence');
