// The legacy reader is a reference fixture, not a shipped application entry.
// Check raw ESM too: a bundler may remove an unused import before parsing it.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { fingerprint } from './legacy-activity-preview.js'

it('the legacy activity reference is valid raw ESM', () => {
  const source = fileURLToPath(new URL('./legacy-activity-preview.js', import.meta.url))
  const result = spawnSync(process.execPath, ['--check', source], { encoding: 'utf8' })
  expect(result.error).toBeUndefined()
  expect(result.status, result.stderr).toBe(0)
})

it('keeps the original fingerprint for text and binary files', () => {
  expect(fingerprint('abc')).toBe('7aigaz:3')
  expect(fingerprint(new Uint8Array([97, 98, 99]).buffer)).toBe('7aigaz:3')
})
