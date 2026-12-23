// Compares two answers of docs/deployment/restore-tests/accounts-fingerprint-readonly.sql.
//
//   node api/scripts/compare-accounts.mjs production.json copy.json --backup-at 2026-12-23T06:25:44Z
//   node api/scripts/compare-accounts.mjs copy-before.json copy-after.json --updates
//
// First form: production against a project restored from its backup. A row may differ only when
// production changed or added it after the backup was taken; a row that only the copy has is one
// deleted since, which nothing here can date, so it is reported for a person to explain.
// Second form: the copy before and after the database updates. Every row must be the same. The
// structure is expected to change there, so only row security is checked.
// Exit 0 passed, 1 failed, 2 could not compare. Prints counts, never a hash.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function compareAccounts(a, b, { backupAt = null, updates = false } = {}) {
  const problems = [], notes = [], tables = {};
  for (const [x, name] of [[a, 'first'], [b, 'second']]) {
    if (!x?.tables || !x.schema) throw new Error(`the ${name} file is not a fingerprint`);
    if (x.timeZone !== 'UTC') throw new Error(`the ${name} project's time zone is not UTC, so its hashes cannot be compared`);
    if (!x.tables['auth.users']?.length) throw new Error(`the ${name} project has no accounts`);
  }
  if (!updates && !(backupAt instanceof Date && !Number.isNaN(+backupAt))) throw new Error('--backup-at needs the time of the backup, in UTC');
  const since = at => !updates && at != null && Date.parse(at) >= +backupAt;
  for (const name of new Set([...Object.keys(a.tables), ...Object.keys(b.tables)])) {
    const A = a.tables[name], B = b.tables[name];
    if (!A || !B) { problems.push(`${name}: missing on one side`); continue; }
    const other = new Map(B.map(([k, h]) => [k, h])), mine = new Set(A.map(([k]) => k));
    const t = tables[name] = { first: A.length, second: B.length, same: 0, changedSinceBackup: 0, addedSinceBackup: 0, unexplained: 0 };
    for (const [k, h, at] of A) {
      if (other.get(k) === h) t.same++;
      else if (since(at)) t[other.has(k) ? 'changedSinceBackup' : 'addedSinceBackup']++;
      else t.unexplained++;
    }
    const extra = B.filter(([k]) => !mine.has(k)).length;
    t.unexplained += extra;
    if (t.unexplained) problems.push(`${name}: ${t.unexplained} row(s) differ without a change since the backup${extra ? `, ${extra} of them only in the second file` : ''}`);
  }
  for (const [k, v] of Object.entries(a.schema)) {
    if (k === 'rowSecurityOff') { if (b.schema[k] !== 0) problems.push('row security is off on a table'); }
    else if (!updates && b.schema[k] !== v) problems.push(`structure differs: ${k}`);
  }
  if (a.server !== b.server) notes.push(`the PostgreSQL versions differ: ${a.server} and ${b.server}`);
  return { pass: !problems.length, tables, problems, notes };
}

// The SQL editor and the connector wrap the value in different ways; take it out of any of them.
export function readFingerprint(text) {
  let v = JSON.parse(text);
  for (let i = 0; i < 5 && v && !v.tables; i++) v = Array.isArray(v) ? v[0] : v.fingerprint ?? v;
  return typeof v === 'string' ? JSON.parse(v) : v;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [first, second, mode, at] = process.argv.slice(2);
    if (!second || !['--backup-at', '--updates'].includes(mode)) throw new Error('usage: compare-accounts.mjs <a.json> <b.json> --backup-at <UTC time> | --updates');
    if (mode === '--backup-at' && !/(Z|[+-]\d\d:?\d\d)$/.test(at || '')) throw new Error('--backup-at needs a time with its zone, such as 2026-12-23T06:25:44Z');
    const [a, b] = [first, second].map(f => readFingerprint(fs.readFileSync(f, 'utf8')));
    const r = compareAccounts(a, b, mode === '--updates' ? { updates: true } : { backupAt: new Date(at) });
    console.table(r.tables);
    for (const p of [...r.problems, ...r.notes]) console.log('- ' + p);
    console.log(r.pass ? 'PASS' : 'FAIL');
    process.exitCode = r.pass ? 0 : 1;
  } catch (e) { console.error(e.message); process.exitCode = 2; }
}
