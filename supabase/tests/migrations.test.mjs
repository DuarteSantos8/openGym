// The migration files must keep the version numbers the hosted project recorded when they were
// applied. Supabase's GitHub integration (and `supabase db push`) compares the project's
// `supabase_migrations.schema_migrations` with this folder and stops with "Remote migration
// versions not found in local migrations directory." when a recorded version has no file here.
// Renaming an applied migration is therefore never a cosmetic change.
//
// What this file proves is only that the FOLDER matches the hard-coded APPLIED list below. It
// never contacts a remote project, so a green run here is not proof of remote alignment — read
// the real history with `supabase migration list --remote` for that (README: "Migration versions
// and databases other than the hosted project"). It runs in CI through
// api/test/cloud-functions.test.js, which imports it into the API suite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

// Version and name of every migration applied to the hosted project, as its migration history
// lists them. Append a row when a new migration is applied; never edit one.
const APPLIED = [
  ['20261123013131', 'profiles'],
  ['20261123013140', 'billing'],
  ['20261123013144', 'content'],
  ['20261123031720', 'advisors'],
];

test('every migration file is <14-digit version>_<name>.sql with a unique version', () => {
  const versions = new Set();
  for (const f of files) {
    const m = /^(\d{14})_([a-z0-9_]+)\.sql$/.exec(f);
    assert.ok(m, `${f} is not <version>_<name>.sql`);
    assert.ok(!versions.has(m[1]), `version ${m[1]} is used twice`);
    versions.add(m[1]);
  }
});

test('every migration applied to the hosted project still has its file, under the same version', () => {
  for (const [version, name] of APPLIED) {
    assert.ok(files.includes(`${version}_${name}.sql`), `missing ${version}_${name}.sql`);
  }
});

test('no file sorts before the last applied migration unless it was applied', () => {
  const applied = new Set(APPLIED.map(([v, n]) => `${v}_${n}.sql`));
  const last = APPLIED[APPLIED.length - 1][0];
  for (const f of files) {
    if (f.slice(0, 14) <= last) assert.ok(applied.has(f), `${f} sorts among applied migrations but was never applied`);
  }
});
