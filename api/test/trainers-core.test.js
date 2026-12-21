/* The small modules under the trainer feature: scopes, consent records, the org store on disk,
   the sharing log, the OIDC role map, provenance and the budgets. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { privateFileCheck } from './file-modes.mjs';
import os from 'node:os';
import path from 'node:path';
import { cleanScopes, leadScopes, sharesNothing, TRAINER_DEFAULTS, CATEGORY_IDS } from '../trainers/scopes.js';
import { currentConsent, consentCurrent, consentRecord, CONSENT_KINDS } from '../consent.js';
import { createOrgStore, makeCode, normalizeCode, OrgError } from '../trainers/org-store.js';
import { createShareLog, shareLogDays, SHARE_LOG_DAYS_DEFAULT } from '../share-log.js';
import { parseRoleMap, rolesFromGroups } from '../role-claims.js';
import { cleanOrigin, originFor } from '../origin.js';
import { createBudgets, BUDGETS } from '../budgets.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gym-org-'));

test('scopes: unknown keys dropped, levels capped per category and per cap', () => {
  const s = cleanScopes({ workouts: 'apply', photos: 'apply', notes: 'suggest', evil: 'apply', plans: 'nonsense' });
  assert.deepEqual(Object.keys(s), CATEGORY_IDS);
  assert.equal(s.workouts, 'apply');
  assert.equal(s.photos, 'view', 'photos are read only');
  assert.equal(s.notes, 'view');
  assert.equal(s.plans, 'off');
  assert.equal(cleanScopes({ workouts: 'apply' }, 'view').workouts, 'view');
  assert.equal(sharesNothing(cleanScopes({})), true);
  assert.equal(sharesNothing(TRAINER_DEFAULTS), false);
});

test('scopes: the lead row is pre-filled from the trainer, read only, and can only be narrowed', () => {
  const trainer = { metrics: 'view', workouts: 'apply', plans: 'suggest', photos: 'off' };
  const pre = leadScopes('row', trainer);
  assert.equal(pre.workouts, 'view'); assert.equal(pre.plans, 'view'); assert.equal(pre.photos, 'off');
  const picked = leadScopes('row', trainer, { workouts: 'off', photos: 'view', plans: 'apply' });
  assert.equal(picked.workouts, 'off', 'deselected');
  assert.equal(picked.photos, 'off', 'never more than the trainer gets');
  assert.equal(picked.plans, 'view', 'never more than view');
  assert.equal(leadScopes('mirror', trainer, { workouts: 'off' }).workouts, 'view');
  assert.equal(sharesNothing(leadScopes('none', trainer)), true);
  assert.equal(leadScopes('row', null, { bodyweight: 'apply' }).bodyweight, 'view', 'a gym joined without a trainer');
});

test('consent: current text has a version and a stable hash, records carry both', () => {
  for (const k of CONSENT_KINDS) {
    const c = currentConsent(k);
    assert.ok(c.v >= 1 && /^[0-9a-f]{64}$/.test(c.hash) && c.text.length > 40, k);
    assert.equal(currentConsent(k).hash, c.hash);
    assert.doesNotMatch(c.text, /—/, 'no em dashes');
  }
  const cur = currentConsent('trainer');
  assert.equal(consentCurrent('trainer', { v: cur.v, hash: cur.hash }), true);
  assert.equal(consentCurrent('trainer', { v: cur.v, hash: 'x' }), false);
  assert.equal(consentCurrent('trainer', null), false);
  assert.equal(consentCurrent('library', { v: cur.v, hash: cur.hash }), false, 'a hash belongs to one kind');
  const r = consentRecord({ kind: 'trainer', memberId: 'm', subjectId: 'g', scopes: { workouts: 'view' }, lang: 'de', now: 5 });
  assert.equal(r.v, cur.v); assert.equal(r.hash, cur.hash); assert.equal(r.lang, 'de'); assert.equal(r.at, 5);
  assert.equal(consentRecord({ kind: 'trainer', memberId: 'm', subjectId: 'g', lang: '<script>' }).lang, 'en');
});

test('codes: 50 random bits, typed any way, only the hash stored, used up and expired', () => {
  const c = makeCode();
  assert.match(c, /^TR-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.equal(normalizeCode(c.toLowerCase().replace(/-/g, ' ')), c.replace(/^TR-|-/g, ''));
  assert.equal(normalizeCode('short'), null);
  let t = 1000;
  const org = createOrgStore({ file: null, now: () => t });
  org.setFreeTrainer('tr', true);
  const { code, row } = org.createCode({ ownerId: 'tr', maxUses: 2, days: 1 });
  assert.ok(!JSON.stringify(org.get()).includes(code.slice(3, 8)), 'the code itself is never stored');
  assert.equal(org.findCode(code).id, row.id);
  org.connect({ memberId: 'a', code: org.findCode(code), scopes: TRAINER_DEFAULTS });
  org.connect({ memberId: 'b', code: org.findCode(code), scopes: TRAINER_DEFAULTS });
  assert.equal(org.findCode(code), null, 'used up');
  const second = org.createCode({ ownerId: 'tr', days: 1 });
  t += 86400001;
  assert.equal(org.findCode(second.code), null, 'expired');
  const third = org.createCode({ ownerId: 'tr' });
  org.revokeCode('tr', third.row.id);
  assert.equal(org.findCode(third.code), null, 'revoked');
  assert.throws(() => org.revokeCode('someone-else', third.row.id), OrgError);
});

test('connect: never to yourself, never twice, never sharing nothing; a failed change writes nothing', () => {
  const dir = tmp();
  const file = path.join(dir, 'org.json');
  const org = createOrgStore({ file });
  const g = org.createGym({ name: 'FitBox' });
  org.setStaff(g.id, 'tr', 'trainer', true);
  const code = () => org.findCode(org.createCode({ ownerId: 'tr', gymId: g.id }).code);
  assert.throws(() => org.connect({ memberId: 'tr', code: code(), scopes: TRAINER_DEFAULTS }), e => e.code === 'self');
  assert.throws(() => org.connect({ memberId: 'm', code: code(), scopes: {} }), e => e.code === 'nothing-shared');
  const before = fs.readFileSync(file, 'utf8');
  assert.equal(JSON.parse(before).grants.length, 0, 'the refused ones left nothing behind');
  const { grant, lead } = org.connect({ memberId: 'm', code: code(), scopes: TRAINER_DEFAULTS, lang: 'de' });
  assert.equal(grant.status, 'pending'); assert.equal(lead.status, 'pending');
  assert.ok(org.membership(g.id, 'm'), 'a studio trainer brings the studio membership');
  assert.throws(() => org.connect({ memberId: 'm', code: code(), scopes: TRAINER_DEFAULTS }), e => e.code === 'already-connected');
  // Two consent records, one per row, with the scopes as agreed.
  const rec = org.memberRecord('m');
  assert.equal(rec.consents.length, 2);
  assert.equal(rec.consents.find(c => c.subjectId === lead.id).scopes.plans, 'view');
  // On disk, and the .bak beside it; a fresh store reads it back.
  const again = createOrgStore({ file });
  assert.equal(again.grant(grant.id).memberId, 'm');
  assert.ok(fs.existsSync(file + '.bak'));
  // A damaged org.json falls back to the .bak.
  fs.writeFileSync(file, '{ not json');
  const fallback = createOrgStore({ file });
  assert.equal(fallback.grant(grant.id).memberId, 'm');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('answer, update, end: the lead row follows the trainer down, consents are re-recorded', () => {
  const org = createOrgStore({ file: null });
  const g = org.createGym({ name: 'FitBox' });
  org.setStaff(g.id, 'tr', 'trainer', true);
  const { grant, lead } = org.connect({ memberId: 'm', code: org.findCode(org.createCode({ ownerId: 'tr', gymId: g.id }).code), scopes: { metrics: 'view', workouts: 'view', plans: 'apply' } });
  assert.throws(() => org.answer('other', grant.id, true), e => e.status === 404);
  org.answer('tr', grant.id, true);
  assert.equal(org.grant(lead.id).status, 'active');
  assert.throws(() => org.answer('tr', grant.id, true), e => e.code === 'no-request', 'answered once');
  org.updateScopes('m', grant.id, { metrics: 'view', workouts: 'off', plans: 'suggest' });
  assert.equal(org.grant(lead.id).scopes.workouts, 'off', 'down with the trainer');
  assert.equal(org.grant(lead.id).scopes.plans, 'view');
  org.updateScopes('m', lead.id, { metrics: 'off', plans: 'view' });
  assert.equal(org.grant(lead.id).scopes.metrics, 'off');
  org.updateScopes('m', grant.id, { metrics: 'view', workouts: 'view', plans: 'suggest' });
  assert.equal(org.grant(lead.id).scopes.metrics, 'off', 'what the member took from the lead stays taken');
  assert.equal(org.grant(lead.id).scopes.workouts, 'off', 'and the lead never climbs back up on its own');
  const live = org.memberRecord('m').consents.filter(c => !c.revokedAt);
  assert.equal(live.length, 2, 'one live consent per row, the older ones closed');
  assert.throws(() => org.updateScopes('intruder', grant.id, {}), e => e.status === 404);
  org.endGrant(grant.id, 'member');
  assert.equal(org.grant(lead.id).status, 'ended');
  assert.equal(org.memberRecord('m').consents.filter(c => !c.revokedAt).length, 0);
  // Declining a request ends it too.
  const second = org.connect({ memberId: 'n', code: org.findCode(org.createCode({ ownerId: 'tr', gymId: g.id }).code), scopes: TRAINER_DEFAULTS });
  org.answer('tr', second.grant.id, false);
  assert.equal(org.grant(second.grant.id).status, 'ended');
});

test('removeUser: a member leaves no trace, a trainer leaves ended grants and the members to anonymize', () => {
  const org = createOrgStore({ file: null });
  org.setFreeTrainer('tr', true);
  const a = org.connect({ memberId: 'a', code: org.findCode(org.createCode({ ownerId: 'tr' }).code), scopes: TRAINER_DEFAULTS });
  org.connect({ memberId: 'b', code: org.findCode(org.createCode({ ownerId: 'tr' }).code), scopes: TRAINER_DEFAULTS });
  org.answer('tr', a.grant.id, true);
  org.removeUser('a');
  assert.equal(JSON.stringify(org.memberRecord('a')), JSON.stringify({ memberships: [], grants: [], consents: [] }));
  const touched = org.removeUser('tr');
  assert.deepEqual(touched, ['b']);
  assert.equal(org.get().grants.every(g => g.status === 'ended'), true);
  assert.equal(org.isFreeTrainer('tr'), false);
  assert.equal(org.get().codes.length, 0);
});

test('OIDC claims: the role map, and syncing only what claims gave', () => {
  const org = createOrgStore({ file: null });
  const g = org.createGym({ name: 'FitBox' });
  const rules = parseRoleMap(`access=opengym, admin=ops, trainer=pt, lead@${g.id}=fb-leads, trainer@${g.id}=fb-staff, member@${g.id}=fb, lead=bad, member=bad, wizard@x=bad, junk`);
  assert.equal(rules.length, 6);
  const r = rolesFromGroups(['fb-staff', 'fb', 'pt'], rules);
  assert.deepEqual(r, { access: true, admin: false, freeTrainer: true, staff: [{ gymId: g.id, role: 'trainer' }], memberOf: [g.id] });
  assert.equal(rolesFromGroups('ops', rules).admin, true);
  assert.equal(rolesFromGroups([], rules).access, false);
  // A lead role given by hand stays when the claims say nothing about it.
  org.setStaff(g.id, 'u', 'lead', true);
  let roles = org.syncClaimRoles('u', r);
  assert.equal(roles.freeTrainer, true);
  assert.deepEqual(roles.staff.map(s => s.role).sort(), ['lead', 'trainer']);
  roles = org.syncClaimRoles('u', rolesFromGroups([], rules));
  assert.deepEqual(roles.staff.map(s => s.role), ['lead'], 'the claimed trainer role went, the manual lead stayed');
  assert.equal(roles.freeTrainer, false);
});

test('share log: append only, looks folded per day, newest first, retention, anonymize, remove', ctx => {
  const checkPrivate = privateFileCheck(ctx);
  const dir = tmp();
  let t = Date.parse('2026-11-05T10:00:00Z');
  const log = createShareLog({ dir, now: () => t, keepDays: 30, maxEntries: 50 });
  const marco = { kind: 'trainer', id: 'tr', name: 'Marco' };
  log.append('m', { ev: 'grant.create', actor: { kind: 'self', id: 'm', name: 'Lea' } });
  for (let i = 0; i < 5; i++) { t += 1000; log.noteAccess('m', marco, 'workouts'); }
  log.noteAccess('m', marco, 'plans');
  t += 86400000; log.noteAccess('m', marco, 'workouts');
  const { log: rows } = log.list('m');
  assert.equal(rows.length, 4);
  assert.equal(rows[0].ev, 'access'); assert.equal(rows[0].n, 1);
  assert.equal(rows.find(e => e.cat === 'workouts' && e.n === 5).day, '2026-11-05');
  // Paging.
  const p1 = log.list('m', { limit: 2 });
  assert.equal(p1.log.length, 2);
  assert.equal(log.list('m', { limit: 2, before: p1.nextBefore }).log.length, 2);
  // Read back from disk by a new instance.
  assert.equal(createShareLog({ dir, now: () => t }).all('m').length, 4);
  log.anonymize(['m'], 'tr');
  assert.equal(log.all('m').filter(e => e.actor?.name === 'Marco').length, 0);
  assert.equal(log.all('m').find(e => e.ev === 'grant.create').actor.name, 'Lea', 'the member keeps their own name');
  t += 31 * 86400000; log.append('m', { ev: 'grant.end' });
  assert.equal(log.all('m').length, 1, 'older than keepDays went');
  checkPrivate(path.join(dir, 'm.json'));
  log.remove('m');
  assert.equal(fs.existsSync(path.join(dir, 'm.json')), false);
  assert.equal(log.all('m').length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('share log: what is past its age is gone on a read too, not only on a write', () => {
  const dir = tmp();
  let t = Date.parse('2026-11-05T10:00:00Z');
  const log = createShareLog({ dir, now: () => t, keepDays: 30 });
  log.append('m', { ev: 'grant.create', actor: { kind: 'self', id: 'm', name: 'Lea' } });
  log.addUndo('m', { what: 'a plan of Marco’s' });
  // Forty days later, with nothing written since: both are past their age.
  t += 40 * 86400000;
  assert.deepEqual(log.list('m').log, [], 'the reader does not get an entry past its age');
  assert.deepEqual(log.all('m'), [], 'the export does not get it either');
  assert.deepEqual(log.undos('m'), [], 'the undo material goes as well');
  // And they are gone from the disk, not only hidden from the reader.
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'm.json'), 'utf8'));
  assert.deepEqual(onDisk.log, [], 'the file lost the entry too');
  assert.deepEqual(onDisk.undo, [], 'and the undo material');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('share log: the directory the server creates is 0700; one that was already there keeps its mode and is said out loud', t => {
  const checkPrivate = privateFileCheck(t);
  const root = tmp();
  // The directory the server makes: 0700, so only the person running the server reads the logs.
  const made = path.join(root, 'share');
  const said = [];
  const log = createShareLog({ dir: made, warn: m => said.push(m) });
  log.append('m', { ev: 'grant.create' });
  if (process.platform !== 'win32') assert.equal(fs.statSync(made).mode & 0o777, 0o700, 'the server creates it 0700');
  assert.deepEqual(said, [], 'nothing to say about a directory it made itself');
  checkPrivate(path.join(made, 'm.json'));
  // A directory that was already there keeps the mode the operator gave it (a backup of their own
  // may need it), but the server says so, because the promise of 0700 is for the one it creates.
  const there = path.join(root, 'there');
  fs.mkdirSync(there);
  fs.chmodSync(there, 0o755);
  const said2 = [];
  const log2 = createShareLog({ dir: there, warn: m => said2.push(m) });
  log2.append('m', { ev: 'grant.create' });
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(there).mode & 0o777, 0o755, 'the mode the operator set is left alone');
    assert.equal(said2.length, 1, JSON.stringify(said2));
    assert.match(said2[0], /0700/);
  } else {
    // Windows has no POSIX modes: the server says nothing about a promise that platform does not
    // make (share-log.js ensureDir), so there is nothing to hear here either.
    assert.deepEqual(said2, [], JSON.stringify(said2));
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('share log: a log that cannot be pruned away is still readable', t => {
  const root = tmp();
  const dir = path.join(root, 'share');
  let now = Date.parse('2026-11-05T10:00:00Z');
  const log = createShareLog({ dir, now: () => now, keepDays: 30 });
  log.append('m', { ev: 'grant.create', actor: { kind: 'self', id: 'm', name: 'Lea' } });
  // The write the prune does goes through a temporary file that is renamed over the log. That
  // temporary path is a directory now, so the rename cannot happen: the log cannot be pruned
  // away, while the log itself is still perfectly readable.
  fs.mkdirSync(path.join(dir, 'm.json.tmp'), { recursive: true });
  // Forty days later, with nothing written since: the entry is past its age, and the read
  // has to try to save that away.
  now += 40 * 86400000;
  const said = [];
  const loud = createShareLog({ dir, now: () => now, keepDays: 30, warn: m => said.push(m) });
  // The read does not fail because the cleanup could not be saved: the records that were
  // asked for are readable, and only the saving away of what is past its age is lost.
  const got = loud.list('m');
  assert.ok(Array.isArray(got.log), 'the log is readable: ' + JSON.stringify(got));
  assert.equal(got.log.length, 0, 'and the entry past its age is not handed out: ' + JSON.stringify(got));
  assert.ok(said.some(m => /could not be pruned/.test(m)), 'the failure is said out loud: ' + JSON.stringify(said));
  fs.rmSync(root, { recursive: true, force: true });
});

test('share log: failed writes leave cache unchanged (no inflated looks, no stale prune, no ghost entries)', () => {
  const root = tmp();
  const dir = path.join(root, 'share');
  let now = Date.parse('2026-11-05T10:00:00Z');
  const log = createShareLog({ dir, now: () => now, keepDays: 30 });
  const marco = { kind: 'trainer', id: 'tr', name: 'Marco' };
  const lea = { kind: 'self', id: 'm', name: 'Lea' };

  // 1. Failed noteAccess must not inflate the access count when retried.
  log.append('m', { ev: 'grant.create', actor: lea });
  const block1 = path.join(dir, 'm.json.tmp');
  fs.mkdirSync(block1, { recursive: true });
  assert.throws(() => log.noteAccess('m', marco, 'workouts'));
  fs.rmSync(block1, { recursive: true, force: true });
  log.noteAccess('m', marco, 'workouts');
  let accesses = JSON.parse(fs.readFileSync(path.join(dir, 'm.json'), 'utf8')).log.filter(e => e.ev === 'access');
  assert.equal(accesses.length, 1);
  assert.equal(accesses[0].n, 1, 'first persisted look has n=1 after failed attempt');
  // Also when incrementing an existing day line fails and retries:
  fs.mkdirSync(block1, { recursive: true });
  assert.throws(() => log.noteAccess('m', marco, 'workouts'));
  fs.rmSync(block1, { recursive: true, force: true });
  log.noteAccess('m', marco, 'workouts');
  accesses = JSON.parse(fs.readFileSync(path.join(dir, 'm.json'), 'utf8')).log.filter(e => e.ev === 'access');
  assert.equal(accesses[0].n, 2, 'second persisted look has n=2, not 3');

  // 2. Failed write after entries expire must not prune memory while leaving expired entries on disk.
  log.append('m2', { ev: 'comment', actor: marco });
  now += 40 * 86400000;
  const block2 = path.join(dir, 'm2.json.tmp');
  fs.mkdirSync(block2, { recursive: true });
  assert.throws(() => log.append('m2', { ev: 'note', actor: lea, msg: 'blocked' }));
  fs.rmSync(block2, { recursive: true, force: true });
  // A subsequent read must still see the unpruned cache and rewrite disk without the expired entry.
  assert.equal(log.list('m2').log.length, 0);
  const disk2 = JSON.parse(fs.readFileSync(path.join(dir, 'm2.json'), 'utf8'));
  assert.equal(disk2.log.length, 0, 'expired entry was pruned from disk on the next read');

  // 3. Failed append must not leave an unpersisted actor in memory that a later write flushes to disk.
  log.append('m3', { ev: 'grant.create', actor: lea });
  const block3 = path.join(dir, 'm3.json.tmp');
  fs.mkdirSync(block3, { recursive: true });
  assert.throws(() => log.append('m3', { ev: 'comment', actor: marco }));
  assert.equal(log.all('m3').filter(e => e.actor?.id === 'tr').length, 0);
  fs.rmSync(block3, { recursive: true, force: true });
  log.append('m3', { ev: 'note', actor: lea, msg: 'after' });
  const disk3 = JSON.parse(fs.readFileSync(path.join(dir, 'm3.json'), 'utf8'));
  assert.equal(disk3.log.filter(e => e.actor?.id === 'tr').length, 0);

  // 4. Anonymize redacts disk and refreshes cache cleanly.
  log.append('m4', { ev: 'comment', actor: marco });
  log.anonymize(['m4'], 'tr');
  assert.equal(log.all('m4').filter(e => e.actor?.name === 'Marco' || e.actor?.id === 'tr').length, 0);
  const disk4 = JSON.parse(fs.readFileSync(path.join(dir, 'm4.json'), 'utf8'));
  assert.equal(disk4.log.filter(e => e.actor?.name === 'Marco' || e.actor?.id === 'tr').length, 0);

  fs.rmSync(root, { recursive: true, force: true });
});

test('share log: how long it is kept, and a setting that is not a whole number of days', () => {
  assert.equal(shareLogDays(undefined), SHARE_LOG_DAYS_DEFAULT, 'the default is a year');
  assert.equal(shareLogDays(''), SHARE_LOG_DAYS_DEFAULT, 'and an empty setting says nothing');
  assert.equal(shareLogDays('30'), 30, 'a number of days is taken');
  assert.equal(shareLogDays('0'), 0, '0 is a deliberate choice: keep it all');
  const said = [];
  assert.equal(shareLogDays('abc', m => said.push(m)), SHARE_LOG_DAYS_DEFAULT, 'a mistyped setting falls back to the default');
  assert.equal(shareLogDays('-1', m => said.push(m)), SHARE_LOG_DAYS_DEFAULT, 'and so does a negative one');
  assert.equal(shareLogDays('30.5', m => said.push(m)), SHARE_LOG_DAYS_DEFAULT, 'and a fraction of a day');
  assert.equal(said.length, 3, JSON.stringify(said));
  assert.match(said[0], new RegExp(String(SHARE_LOG_DAYS_DEFAULT)));
});

test('origin: one shape for trainer and library copies, cleaned', () => {
  assert.equal(cleanOrigin({ kind: 'sideload', id: 'x' }), null);
  assert.equal(cleanOrigin({ kind: 'library' }), null);
  const o = cleanOrigin({ kind: 'library', id: 's_abc', sourceId: 'r1', version: 3, by: 'Anna‮', at: 5, server: 'https://gym.example', extra: 1 });
  assert.deepEqual(o, { kind: 'library', id: 's_abc', by: 'Anna', at: 5, sourceId: 'r1', version: 3, server: 'https://gym.example' });
  assert.equal(cleanOrigin({ kind: 'trainer', id: 'u1', server: 'javascript:alert(1)' }).server, undefined);
  assert.equal(originFor({ kind: 'trainer', id: 'u1', by: 'Marco', now: 9 }).at, 9);
});

test('budgets: per key, per name, and the configured numbers are sane', () => {
  let t = 0;
  const b = createBudgets({ budgets: { x: { max: 2, windowMs: 1000 } }, now: () => t });
  assert.equal(b.take('x', 'a'), 0); assert.equal(b.take('x', 'a'), 0);
  assert.ok(b.take('x', 'a') > 0);
  assert.equal(b.take('x', 'b'), 0, 'another account has its own');
  t += 1000; assert.equal(b.take('x', 'a'), 0);
  assert.throws(() => b.take('nope', 'a'));
  b.stop();
  assert.equal(BUDGETS['trainer.code'].max, 20);
  for (const [k, v] of Object.entries(BUDGETS)) assert.ok(v.max > 0 && v.windowMs >= 60000, k);
});
