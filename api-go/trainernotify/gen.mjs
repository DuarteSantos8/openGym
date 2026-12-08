#!/usr/bin/env node
// Writes trainer-copy.json, this package's copy of api/trainers/push-copy.js. That file is itself
// generated from frontend/src/lib/trainer-notices.js and the locale packs by
// api/scripts/build-trainer-copy.mjs; Go cannot import it, so the data is embedded instead. The Go
// test runs this with --check, so a string changed on one side only fails there.
//
//   node gen.mjs          # rewrite trainer-copy.json
//   node gen.mjs --check  # exit 1 if it is out of date
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', '..', 'api', 'trainers', 'push-copy.js');
const OUT = path.join(HERE, 'trainer-copy.json');

const { TRAINER_COPY } = await import(pathToFileURL(SRC));
const text = JSON.stringify(TRAINER_COPY, null, 2) + '\n';
// Compare without line endings so a CRLF checkout does not fail the check.
const norm = s => s.replace(/\r\n/g, '\n');

if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (norm(cur) !== norm(text)) {
    console.error('api-go/trainernotify/trainer-copy.json is out of date: run node gen.mjs in api-go/trainernotify/');
    process.exit(1);
  }
  console.log('api-go/trainernotify/trainer-copy.json is up to date.');
} else {
  fs.writeFileSync(OUT, text);
  console.log('wrote', path.relative(process.cwd(), OUT));
}
