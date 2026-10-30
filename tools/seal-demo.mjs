#!/usr/bin/env node
/* Edit the sealed Scot Shop demo.
 *
 *   node tools/seal-demo.mjs unseal    -> writes demo-plain.json so you can edit the numbers
 *   node tools/seal-demo.mjs seal      -> reads demo-plain.json and rewrites demo-vault.js
 *
 * demo-plain.json is gitignored on purpose: the whole point is that the readable copy never
 * lands in the repo, and never ends up on the web server next to the site.
 * The password is asked for, never stored. Set SP_PASSWORD to skip the prompt.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VAULT_JS = path.join(ROOT, 'demo-vault.js');
const PLAIN = path.join(ROOT, 'demo-plain.json');
const ITER = 310000;

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = b => Buffer.from(b).toString('base64');
const unb64 = s => Uint8Array.from(Buffer.from(s, 'base64'));

async function keyFrom(password, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function readVault() {
  const src = fs.readFileSync(VAULT_JS, 'utf8');
  const m = src.match(/const DEMO_VAULT = (\{[\s\S]*\});?\s*$/);
  if (!m) throw new Error('could not find DEMO_VAULT in demo-vault.js');
  return JSON.parse(m[1]);
}

function askPassword() {
  if (process.env.SP_PASSWORD) return Promise.resolve(process.env.SP_PASSWORD);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question('Shared password: ', a => { rl.close(); res(a); }));
}

// The site forgives case and stray spaces, so the tool has to seal with the same normalised form.
const normalize = pw => String(pw || '').trim().toLowerCase();

async function unseal(password) {
  const vault = readVault();
  const key = await keyFrom(normalize(password), unb64(vault.salt));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(vault.iv) }, key, unb64(vault.ct));
  const data = JSON.parse(dec.decode(pt));
  fs.writeFileSync(PLAIN, JSON.stringify(data, null, 2) + '\n');
  console.log(`Wrote demo-plain.json (${data.ledger.length} ledger rows).`);
  console.log('Edit it, then run:  node tools/seal-demo.mjs seal');
}

async function seal(password) {
  if (!fs.existsSync(PLAIN)) throw new Error('demo-plain.json not found. Run "unseal" first.');
  const data = JSON.parse(fs.readFileSync(PLAIN, 'utf8'));
  const pw = normalize(password);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFrom(pw, salt);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(data)));
  const vault = { app: 'silent-partner', v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) };

  fs.writeFileSync(VAULT_JS,
    '/* The Scot Shop demo, sealed with the shared password.\n' +
    ' * AES-GCM 256, key stretched from the password by PBKDF2-SHA256 (310k rounds).\n' +
    ' * The numbers are NOT readable in this file. Without the password there is nothing to see.\n' +
    ' * Regenerate with tools/seal-demo.mjs if the demo data changes.\n' +
    ' */\n' +
    'const DEMO_VAULT = ' + JSON.stringify(vault) + ';\n');

  // Prove it opens before anyone ships it.
  const check = await keyFrom(pw, unb64(vault.salt));
  const back = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(vault.iv) }, check, unb64(vault.ct))));
  if (JSON.stringify(back) !== JSON.stringify(data)) throw new Error('round-trip check failed');
  console.log(`Sealed demo-vault.js and verified the password reopens it (${back.ledger.length} ledger rows).`);
  console.log('Remember: demo-plain.json stays out of git and off the server.');
}

const mode = process.argv[2];
if (mode !== 'seal' && mode !== 'unseal') {
  console.error('Usage: node tools/seal-demo.mjs unseal | seal');
  process.exit(1);
}
const pw = await askPassword();
await (mode === 'seal' ? seal(pw) : unseal(pw));
