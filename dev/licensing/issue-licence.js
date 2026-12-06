#!/usr/bin/env node
/**
 * Issue a deepdive licence (functions/src/licence.ts; docs/EDITIONS.md). Oceans.ai only: it needs Oceans.ai's private
 * signing key, which is never in this repository (keep it in a password manager or a vault, with a backup).
 *
 *   node dev/licensing/issue-licence.js --key <private key .pem> --kid oceans-2026-12 \
 *     --edition professional|enterprise --kind subscription|evaluation --customer "Northwind Inspection Ltd" \
 *     [--email ops@northwind.example] --expires 2027-12-31 [--installation inst-…] [--organisations 5]
 *
 * Prints the licence: one line, deepdive-licence-1.<payload>.<signature>. The customer's operator adds it on
 * Operator › Installation › Licence. A trial is the same with --kind evaluation, the installation's id and an
 * expiry 30 days away (no self-serve trials: Oceans.ai issues them on request, after a conversation).
 */
const fs = require('fs');
const { createPrivateKey, sign, randomUUID } = require('crypto');

const args = {};
for (let i = 2; i < process.argv.length; i += 2) { args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1]; }
const need = (k) => { if (!args[k]) { console.error(`--${k} is needed`); process.exit(2); } return args[k]; };
const edition = need('edition'), kind = args.kind || 'subscription';
if (!['professional', 'enterprise'].includes(edition)) { console.error('--edition professional or enterprise'); process.exit(2); }
if (!['subscription', 'evaluation'].includes(kind)) { console.error('--kind subscription or evaluation'); process.exit(2); }
const expires = need('expires');
if (!/^\d{4}-\d{2}-\d{2}$/.test(expires)) { console.error('--expires YYYY-MM-DD'); process.exit(2); }

const payload = {
  id: randomUUID(), kid: need('kid'), edition, kind,
  customer: { name: need('customer'), ...(args.email ? { email: args.email } : {}) },
  issued: new Date().toISOString().slice(0, 10), expires,
  ...(args.installation ? { installation: args.installation } : {}),
  ...(args.organisations ? { limits: { organisations: Number(args.organisations) } } : {}),
};
const b64u = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const body = b64u(Buffer.from(JSON.stringify(payload)));
const key = createPrivateKey(fs.readFileSync(need('key')));
const head = `deepdive-licence-1.${body}`;
console.log(`${head}.${b64u(sign(null, Buffer.from(head), key))}`);
console.error(`issued ${payload.id}: ${edition} (${kind}) for ${payload.customer.name}, until ${expires}`);
