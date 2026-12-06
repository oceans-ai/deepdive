// A licence signed for the checks: node sign.mjs <PKCS#8 PEM file> '<payload JSON>'  (keys stay outside the repository)
import { readFileSync } from 'node:fs';
import { createPrivateKey, sign } from 'node:crypto';
const [file, json] = process.argv.slice(2);
const b64u = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const body = b64u(Buffer.from(json));
const key = createPrivateKey(readFileSync(file));
process.stdout.write(`deepdive-licence-1.${body}.${b64u(sign(null, Buffer.from(`deepdive-licence-1.${body}`), key))}`);
