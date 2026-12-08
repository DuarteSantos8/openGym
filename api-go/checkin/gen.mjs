#!/usr/bin/env node
// Writes copy.json, this package's copy of api/checkin-copy.js, for go:embed. The text itself is
// generated from the frontend packs by api/scripts/build-checkin-copy.mjs; this only carries the
// data into Go. `node gen.mjs --check` fails when the two have drifted (the Go test runs it).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API = path.join(HERE, '..', '..', 'api');
const OUT = path.join(HERE, 'copy.json');
const SRC = path.join(API, 'checkin-copy.js');

if (!fs.existsSync(SRC)) {
  if (process.argv.includes('--check')) {
    console.log('no api/checkin-copy.js next to api-go, nothing to check.');
    process.exit(0);
  }
  console.error('missing', SRC);
  process.exit(1);
}

const { CHECKIN_COPY } = await import(pathToFileURL(SRC));
const text = JSON.stringify(CHECKIN_COPY, null, 2) + '\n';

if (process.argv.includes('--check')) {
  // Windows checkouts carry CRLF; the generators always write LF.
  const lf = s => s.replace(/\r\n/g, '\n');
  const cur = fs.existsSync(OUT) ? lf(fs.readFileSync(OUT, 'utf8')) : '';
  if (cur !== text) {
    console.error('api-go/checkin/copy.json is out of date: run `go generate ./checkin`');
    process.exit(1);
  }
  // The JS test's drift check: the api copy still matches the frontend strings.
  const script = path.join(API, 'scripts', 'build-checkin-copy.mjs');
  if (fs.existsSync(script) && fs.existsSync(path.join(API, '..', 'frontend', 'src', 'lib', 'checkin-reminder.js'))) {
    const { buildCheckinCopy } = await import(pathToFileURL(script));
    if (lf(fs.readFileSync(SRC, 'utf8')) !== await buildCheckinCopy()) {
      console.error('api/checkin-copy.js is out of date: run node scripts/build-checkin-copy.mjs in api/');
      process.exit(1);
    }
  }
  console.log('api-go/checkin/copy.json is up to date.');
} else {
  fs.writeFileSync(OUT, text);
  console.log('wrote', path.relative(process.cwd(), OUT));
}
