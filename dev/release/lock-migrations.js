#!/usr/bin/env node
// Released migrations never change (docs/DATA-CHANGES.md, rule 2). Each one's fingerprint (its id, description, batched,
// code and the definitions it uses (inputs), whitespace folded) is kept in functions/src/migrations/released.json.
//   node dev/release/lock-migrations.js           when releasing: adds the migrations not locked yet; refuses if a
//                                                  locked one changed or disappeared
//   node dev/release/lock-migrations.js --check   (the release workflow, the checks): fails if one isn't locked or changed
// Needs functions/lib built (npx tsc -p functions).
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..', '..');
const FILE = path.join(root, 'functions', 'src', 'migrations', 'released.json');
const { MIGRATIONS } = require(path.join(root, 'functions', 'lib', 'migrations', 'list.js'));
const fingerprint = m => crypto.createHash('sha256')
  .update(JSON.stringify([m.id, m.description, !!m.batched, String(m.run).replace(/\s+/g, ' ').trim(),
                         ...(m.inputs ? m.inputs() : []).map(x => String(x).replace(/\s+/g, ' ').trim())])).digest('hex');
const locked = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
const now = Object.fromEntries(MIGRATIONS.map(m => [m.id, { description: m.description, fingerprint: fingerprint(m) }]));
const problems = [];
for (const [id, l] of Object.entries(locked)) {
  if (!now[id]) { problems.push(`${id} was released and is gone: released migrations are never removed`); }
  else if (now[id].fingerprint !== l.fingerprint) { problems.push(`${id} was released and has changed: write a new migration instead`); }
}
const fresh = Object.keys(now).filter(id => !locked[id]);
if (process.argv.includes('--check')) {
  if (fresh.length) { problems.push(`not locked for release: ${fresh.join(', ')} (node dev/release/lock-migrations.js)`); }
  if (problems.length) { console.error(problems.map(p => `✗ ${p}`).join('\n')); process.exit(1); }
  console.log(`✓ ${Object.keys(now).length} migrations, all locked and unchanged`);
  process.exit(0);
}
if (problems.length) { console.error(problems.map(p => `✗ ${p}`).join('\n')); process.exit(1); }
for (const id of fresh) { locked[id] = now[id]; }
fs.writeFileSync(FILE, JSON.stringify(locked, null, 2) + '\n');
console.log(fresh.length ? `locked: ${fresh.join(', ')}` : 'nothing new to lock');
