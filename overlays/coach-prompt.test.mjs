import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { applyCoachPrompt, captureCoachPrompt, coachPrompt } from './coach-prompt.mjs'

const edit = JSON.parse(readFileSync(new URL('./training.json', import.meta.url), 'utf8'))[coachPrompt]
const target = readFileSync(new URL('../' + coachPrompt, import.meta.url), 'utf8')

test('replays the 26-week rule once and preserves adjacent upstream edits', () => {
  const source = target.replace(edit.after, edit.before)
  assert.deepEqual(captureCoachPrompt(source, target), edit)
  assert.match(edit.after, /26 weeks.*phaseSince.*allTimeBest/)
  assert.equal(applyCoachPrompt('new intro\n' + source, edit), 'new intro\n' + target)
  assert.equal(applyCoachPrompt(target, edit), target)
})

test('stops on missing, duplicate, or changed records entries and unrelated capture edits', () => {
  assert.throws(() => applyCoachPrompt('', edit), /exactly one/)
  assert.throws(() => applyCoachPrompt(target + '\n' + target, edit), /exactly one/)
  assert.throws(() => applyCoachPrompt(edit.before + ' changed', edit), /changed upstream/)
  assert.throws(() => captureCoachPrompt(edit.before, edit.after + '\nextra'), /outside/)
})
