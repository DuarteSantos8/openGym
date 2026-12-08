#!/usr/bin/env node
// Writes library-data.json, this package's copy of api/coach/core/library-data.js, for go:embed.
// That file is generated from the frontend dataset by api/scripts/build-coach-assets.mjs; this
// only carries the data into Go. `node gen.mjs --check` fails when the two have drifted (the Go
// test runs it).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', '..', 'api', 'coach', 'core', 'library-data.js');
const OUT = path.join(HERE, 'library-data.json');

if (!fs.existsSync(SRC)) {
  if (process.argv.includes('--check')) {
    console.log('no api/coach/core/library-data.js next to api-go, nothing to check.');
    process.exit(0);
  }
  console.error('missing', SRC);
  process.exit(1);
}

const { EXERCISES, COUNT, TIER_STARTS, GENERATED_FROM } = await import(pathToFileURL(SRC));
const data = { count: COUNT, generatedFrom: GENERATED_FROM, tierStarts: TIER_STARTS, exercises: EXERCISES };
const text = JSON.stringify(data) + '\n';

if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (cur !== text) {
    console.error('api-go/coachlib/library-data.json is out of date: run `go generate ./coachlib`');
    process.exit(1);
  }
  console.log('api-go/coachlib/library-data.json is up to date.');
} else {
  fs.writeFileSync(OUT, text);
  console.log('wrote', path.relative(process.cwd(), OUT));
}
