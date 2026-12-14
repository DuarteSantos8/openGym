/* The generated prompt module is what both runtimes read; the .md files are what people edit.
 * If they disagree, a prompt change silently never reaches the model. The generator's --check
 * makes the same assertion in CI; this one fails faster, inside the unit suite. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { PROMPTS } = await import('../coach/core/prompts.js');
const { buildPrompt } = await import('../coach/core/prompt.js');

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'coach', 'prompts');

test('core/prompts.js matches api/coach/prompts/*.md byte for byte', () => {
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort();
  assert.deepEqual(Object.keys(PROMPTS).sort(), files.map(f => f.replace(/\.md$/, '')));
  for (const f of files) {
    assert.equal(PROMPTS[f.replace(/\.md$/, '')], fs.readFileSync(path.join(dir, f), 'utf8'), `${f} is stale — run node scripts/build-coach-assets.mjs`);
  }
});

test('buildPrompt picks the task by kind and refine, and only adds the repair block when asked', () => {
  const payload = { coach_contract: 1, plan: { routines: [], week: {} } };
  const review = buildPrompt('review', payload, null);
  assert.ok(review.startsWith(PROMPTS.common));
  assert.ok(review.includes(PROMPTS.review));
  assert.ok(!review.includes(PROMPTS.repair.slice(0, 40)));

  const debrief = buildPrompt('debrief', payload, null);
  assert.ok(debrief.includes(PROMPTS.debrief) && !debrief.includes(PROMPTS.review) && !debrief.includes(PROMPTS.create));

  const create = buildPrompt('create', payload, null);
  assert.ok(create.includes(PROMPTS.create) && !create.includes(PROMPTS.refine));
  const refine = buildPrompt('create', { ...payload, refine: { text: 'x' } }, null);
  // A revision answers in the plan's format, so it carries create.md's rules and Output section
  // ahead of its own (#471); a create never sees the refine task.
  assert.ok(refine.includes(PROMPTS.refine) && refine.includes(PROMPTS.create));
  assert.ok(refine.indexOf(PROMPTS.create) < refine.indexOf(PROMPTS.refine));

  const repaired = buildPrompt('review', payload, { previous: '{"bad": true}', errors: ['first', 'second'] });
  assert.ok(repaired.includes('{"bad": true}'));
  assert.ok(repaired.includes('- first\n- second'));
  assert.ok(!repaired.includes('{{PREVIOUS}}') && !repaired.includes('{{ERRORS}}'));
});

test('the stages rule (GZCLP, N14) is described where the other policies are, with what the validator takes', async () => {
  const { STAGE_SCHEMES } = await import('../domain/validate.js');
  const line = PROMPTS.common.split('\n').find(l => l.startsWith('- Progression policies:'));
  assert.ok(line, 'common.md lists the progression policies');
  // Described, not only named: the Coach may pick a rule it can explain.
  assert.match(line, /`stages` \(/);
  // And offered for rep-mode exercises, like the others.
  const repList = line.match(/Rep-mode exercises take ([^;]+);/)?.[1] || '';
  assert.ok(repList.includes('`stages`'), repList);
  // The two default ladders it starts from, read from the validator's copy so they cannot drift,
  // and the field that carries a ladder of its own.
  const scheme = list => list.map(s => `${s.sets} × ${s.reps}`).join(', ');
  assert.ok(line.includes(scheme(STAGE_SCHEMES.t1)), 'T1: ' + scheme(STAGE_SCHEMES.t1));
  assert.ok(line.includes(scheme(STAGE_SCHEMES.t2)), 'T2: ' + scheme(STAGE_SCHEMES.t2));
  assert.match(line, /`stages: \[\{ sets, reps \}/);
});

test('the ladder and distance rules are described where the other policies are, with what the validator takes', () => {
  // The accepted set is read from the plan validator's own source (api/domain/validate.js): a
  // policy added there without a description in the prompt fails here.
  const src = fs.readFileSync(path.join(dir, '..', '..', 'domain', 'validate.js'), 'utf8');
  const list = src.match(/const POLICIES = \[([^\]]+)\]/)?.[1] || '';
  const policies = list.match(/'([^']+)'/g)?.map(s => s.slice(1, -1)) || [];
  assert.ok(policies.includes('ladder') && policies.includes('distance'), 'the validator still accepts both: ' + policies.join(', '));

  const line = PROMPTS.common.split('\n').find(l => l.startsWith('- Progression policies:'));
  assert.ok(line, 'common.md lists the progression policies');
  // Every policy the validator accepts is named, so none can be picked blind.
  for (const p of policies) assert.ok(line.includes('`' + p + '`'), p + ' is not named in the policies line');
  // Described, not only named: the Coach may pick a rule it can explain.
  assert.match(line, /`ladder` \(/);
  assert.match(line, /`distance` \(/);
  // Offered for the modes the engine applies them to.
  const repList = line.match(/Rep-mode exercises take ([^;]+);/)?.[1] || '';
  assert.ok(repList.includes('`ladder`'), repList);
  assert.match(line, /distance-mode exercises[^.]*`distance`/);
  // The fields each takes, and the ones the app supplies itself.
  assert.match(line, /`repsMin`/);
  assert.match(line, /`inc`/);
  assert.match(line, /never send `m` or `mUnit`/);
});
