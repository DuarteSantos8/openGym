// The migration files must keep the version numbers the hosted project recorded when they were
// applied. Supabase's GitHub integration (and `supabase db push`) compares the project's
// `supabase_migrations.schema_migrations` with this folder and stops with "Remote migration
// versions not found in local migrations directory." when a recorded version has no file here.
// Renaming an applied migration is therefore never a cosmetic change.
//
// What this file proves is only that the FOLDER matches the hard-coded APPLIED list below. It
// never contacts a remote project, so a green run here is not proof of remote alignment — read
// the real history with `supabase migration list --linked` (CLI v3 also takes `--remote`) for
// that (README: "Migration versions and databases other than the hosted project"). It runs in CI through
// api/test/cloud-functions.test.js, which imports it into the API suite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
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

// The versions these files had before 2026-11-29, when they were renamed to the hosted project's.
const RENAMED = [
  ['20261122000001', '20261123013131'],
  ['20261122000002', '20261123013140'],
  ['20261122000003', '20261123013144'],
  ['20261123000004', '20261123031720'],
];

// `repair --status applied` records a version from its LOCAL file and `reverted` deletes a row, so
// a database that ran the old versions must record the new version and drop the old row; recording
// an old version cannot even run (its file is gone), and dropping it alone lets `db push` replay SQL.
// Recording first keeps a row for the SQL at every moment: dropping first leaves a gap with neither.
test('the README repairs a renamed migration by recording the new version, then reverting the old one', () => {
  const readme = readFileSync(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8');
  const repairs = readme.split('\n').filter((l) => l.trim().startsWith('supabase migration repair'));
  const record = repairs.findIndex((l) => /repair <new-version> --status applied <target>/.test(l));
  const drop = repairs.findIndex((l) => /repair <old-version> --status reverted <target>/.test(l));
  assert.ok(record >= 0, 'records the new version');
  assert.ok(drop >= 0, 'drops the old row');
  assert.ok(record < drop, 'records the new version before dropping the old row');
  // The database to repair is named, never assumed: CLI v2's default is the linked project, which
  // is not the local stack or another database whose history is wrong.
  assert.ok(repairs.every((l) => /<target>/.test(l)), 'every repair names its target');
  assert.match(readme, /`supabase db push <target>`/, 'the push after a repair names its target too');
  const section = readme.slice(readme.indexOf('### Migration versions'), readme.indexOf('### Test users'));
  for (const flag of ['--local', '--db-url', '--linked', '--remote']) assert.ok(section.includes(`\`${flag}`), `explains ${flag}`);
  assert.ok(!repairs.some((l) => /<old-version>.*--status applied|--status applied.*<old-version>/.test(l)), 'never records an old version');
  for (const [from, to] of RENAMED) assert.match(readme, new RegExp(`\`${from}\` \\| \`${to}\``), `maps ${from} to ${to}`);
  for (const [, to] of RENAMED) assert.ok(APPLIED.some(([v]) => v === to), `${to} is an applied version`);
});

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
