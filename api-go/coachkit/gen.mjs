/* Writes api-go/coachkit/prompts.json from the module the Node server and the phones share
 * (api/coach/core/prompts.js, itself generated from api/coach/prompts/*.md).
 *
 *   go generate ./coachkit           # write
 *   node gen.mjs --check             # fail if stale (the Go test runs this)
 *
 * The prompt texts must reach the model byte-identical, so they are copied, never retyped.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '..', '..', 'api', 'coach', 'core', 'prompts.js');
const out = join(here, 'prompts.json');

const { PROMPTS } = await import(pathToFileURL(src).href);
const keys = Object.keys(PROMPTS).sort();
const body = JSON.stringify(Object.fromEntries(keys.map(k => [k, PROMPTS[k]])), null, 2) + '\n';

if (process.argv.includes('--check')) {
  let current = null;
  try { current = readFileSync(out, 'utf8').replace(/\r\n/g, '\n'); } catch { /* missing counts as stale */ }
  if (current !== body) {
    console.error('coachkit/prompts.json is out of date — run: go generate ./coachkit');
    process.exit(1);
  }
  console.log(`coachkit/prompts.json in sync (${keys.length} prompts).`);
} else {
  writeFileSync(out, body);
  console.log(`Wrote coachkit/prompts.json — ${keys.length} prompts, ${(body.length / 1024).toFixed(0)} KB.`);
}
